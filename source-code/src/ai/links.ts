/**
 * @module ai/links
 * AI 清洗防新增链接（Anti-Link-Injection）安全核验模块。
 * 为什么不能只用简单正则提取 URL：
 * 1. Markdown 行内链接、引用定义、尖括号自动链接、GFM 裸 `www.`、HTML 属性（`href`/`src`/`srcset`）
 *    及代码块中的 URL 在渲染器和浏览器中经过不同的转义与实体解码流水线。
 * 2. 若仅做字面比对，模型对同一链接的合法编码规范化会误报，而利用相对路径/实体编码/HTML 属性伪造的新链又会漏报。
 * 3. 因此本模块结合 `marked` 词法分析、WHATWG `srcset` 与 HTML 属性解析，并在 http/https 双合成基址下
 *    复刻渲染器与浏览器的解码解析链路，确保仅在真正新增链接目标时才拦截。
 */
import { decodeHTMLAttribute } from 'entities';
import { Lexer, type Token, type Tokens, type TokensList } from 'marked';

// 中文/全角分隔标点与弯引号在裸链接提取时截断边界。全角圆括号不在此列：
// 浏览器与 GFM 把成对的（）连同其中字符视为路径正文（如 /标题（上）），
// 交由 trimBareAutolinkBoundary 按括号平衡处理。
const CJK_AUTOLINK_STOP = /[。，；：！？】》」』、【《「『“”‘’]/u;

// 裸链接末尾常见非 URL 标点（保留平衡圆括号，如 Wikipedia 的 /wiki/Foo_(Bar)）。
const TRAILING_BARE_PUNCT = /[.,;:!?\]}>'"“”‘’]+$/u;

// 单遍纯文本裸 URL 扫描：优先匹配带协议的 http(s)://（支持 IPv6 字面量主机），
// 仅在非 URL 路径/域名前缀位置匹配 GFM 裸 www.，避免从 https://www.x 中重复抽出 http://www.x。
const BARE_URL_RE =
  /\bhttps?:\/\/(?:\[[0-9a-fA-F:.]+\][^\s<>[\]"`。，；：！？）】》」』、（）【《「『“”‘’]*|[^\s<>[\]"`。，；：！？）】》」』、（）【《「『“”‘’]+)|(?<![A-Za-z0-9._:/@-])(www\.[^\s<>[\]"`。，；：！？）】》」』、（）【《「『“”‘’]+)/giu;

// 双协议合成基准地址（RFC 2606 .invalid），用于按 WHATWG URL 规范精确比对相对路径、空目标与协议相对地址。
// 保留多层路径以便 `../` 与 `../../` 解析出不同结果；http/https 两套基址仅协议不同。
const RELATIVE_BASE_HOST = 'platypus-relative-base.invalid';
const RELATIVE_BASE_PATH =
  '/__d0/__d1/__d2/__d3/__d4/__d5/__d6/__d7/__d8/__d9/__d10/__d11/__d12/__d13/__d14/__d15/__page__';
const RELATIVE_BASE_HTTPS = `https://${RELATIVE_BASE_HOST}${RELATIVE_BASE_PATH}`;
const RELATIVE_BASE_HTTP = `http://${RELATIVE_BASE_HOST}${RELATIVE_BASE_PATH}`;
// 双基址解析出不同结果时的分隔标记；集合比较据此区分（如 //host:443/x 与 //host/x）。
const DUAL_SEPARATOR = '\u001f';

const HTML_LINK_ATTRS = new Set(['href', 'src', 'action', 'cite', 'formaction', 'poster']);

export type LinkTargetContext = 'markdown' | 'html-attr' | 'autolink' | 'bare-autolink';

function isAsciiWhitespace(ch: string): boolean {
  return ch === ' ' || ch === '\t' || ch === '\n' || ch === '\f' || ch === '\r';
}

function trimBareAutolinkBoundary(raw: string): string {
  let current = raw;
  const cjkIdx = current.search(CJK_AUTOLINK_STOP);
  if (cjkIdx !== -1) {
    current = current.slice(0, cjkIdx);
  }
  while (current.length > 0) {
    const withoutPunct = current.replace(TRAILING_BARE_PUNCT, '');
    if (withoutPunct !== current) {
      current = withoutPunct;
      continue;
    }
    if (current.endsWith(')')) {
      let openCount = 0;
      let closeCount = 0;
      for (const ch of current) {
        if (ch === '(') openCount++;
        else if (ch === ')') closeCount++;
      }
      if (closeCount > openCount) {
        current = current.slice(0, -1);
        continue;
      }
    }
    break;
  }
  return current;
}

// 复刻 marked 渲染器的 `cleanUrl`：先 `encodeURI`，再把转义后的 `%25` 还原为 `%`，
// 使已编码的 `%20` 等不被二次编码；编码失败（孤立代理项）返回 null，交由调用方判定无效。
function rendererEncode(raw: string): string | null {
  try {
    return encodeURI(raw).replace(/%25/gu, '%');
  } catch {
    return null;
  }
}

const HTML_ESCAPE_MAP: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};
// 复刻 marked 的 `escape`：自动链接转义全部 `&<>"'`；普通链接仅转义非实体的 `&`。
const ESCAPE_ALL_RE = /[&<>"']/gu;
const ESCAPE_KEEP_ENTITY_RE = /[<>"']|&(?!(?:#\d{1,7}|#[Xx][a-fA-F0-9]{1,6}|\w+);)/gu;

function rendererEscape(value: string, autolink: boolean): string {
  const pattern = autolink ? ESCAPE_ALL_RE : ESCAPE_KEEP_ENTITY_RE;
  return value.replace(pattern, (ch) => HTML_ESCAPE_MAP[ch] ?? ch);
}

// 按 WHATWG URL 解析到合成基址，返回可比较的字符串；双基址不同则并列记录，绝不丢弃任一分支。
function resolveAgainstBases(encoded: string): string {
  const httpsResolved = URL.parse(encoded, RELATIVE_BASE_HTTPS);
  const httpResolved = URL.parse(encoded, RELATIVE_BASE_HTTP);
  if (!httpsResolved || !httpResolved) {
    return `invalid:${encoded}`;
  }
  if (httpsResolved.href === httpResolved.href) {
    return httpsResolved.href;
  }
  return `dual:${httpsResolved.href}${DUAL_SEPARATOR}${httpResolved.href}`;
}

// 复刻渲染 + 浏览器流水线：`cleanUrl` 编码 → 渲染器实体转义 → 浏览器按属性规则解码一次 → WHATWG URL 解析。
// 渲染器保留目标内空白并转义为 `%20` 等，因此绝不在此处做 JS `trim()`。
// `encodeURI` 会把 IPv6 主机方括号编码为 `%5B`，导致 URL 解析失败；此时回退到原始串解析，
// 让 `http://[::1]:8080/...` 在各渲染上下文得到同一结果。
function normalizeRenderedHref(href: string, autolink: boolean): string {
  const encoded = rendererEncode(href);
  if (encoded === null) {
    return `invalid:${href}`;
  }
  const decoded = decodeHTMLAttribute(rendererEscape(encoded, autolink));
  const resolved = resolveAgainstBases(decoded);
  if (resolved.startsWith('invalid:') && decoded !== href) {
    return resolveAgainstBases(href);
  }
  return resolved;
}

// HTML 属性（含 srcset 候选）由浏览器按 HTML 属性规则解码实体后交给 URL 解析器，
// 渲染器不参与编码，故只做属性实体解码再解析。
function normalizeHtmlAttributeTarget(raw: string): string {
  return resolveAgainstBases(decodeHTMLAttribute(raw));
}

/**
 * 按目标出现的渲染上下文规范化链接目标：
 * - `markdown`：CommonMark 行内/图片/引用定义目标，复刻 marked `cleanUrl` 编码 + 渲染转义 + 浏览器实体解码后解析（不给 www. 补 http://，保留空目标）。
 * - `html-attr`：HTML 链接属性目标，按 HTML 属性实体规则解码后解析（不给 www. 补 http://，保留空目标）。
 * - `autolink`：尖括号自动链接，转义全部实体后按浏览器语义解码一次再解析（不补协议）。
 * - `bare-autolink`：GFM 裸域名/裸 URL，按自动链接语义解码，仅对裸 `www.` 补 `http://`。
 */
export function normalizeLinkTarget(raw: string, context: LinkTargetContext = 'markdown'): string {
  if (context === 'html-attr') {
    return normalizeHtmlAttributeTarget(raw);
  }
  if (context === 'bare-autolink') {
    const trimmed = raw.trim();
    if (!trimmed) return '';
    const href = /^www\./iu.test(trimmed) ? `http://${trimmed}` : trimmed;
    return normalizeRenderedHref(href, true);
  }
  return normalizeRenderedHref(raw, context === 'autolink');
}

/**
 * 按 WHATWG HTML Standard §4.8.4.2.1 解析 `srcset` 候选 URL 列表：
 * 保留 URL 内部逗号（如 `/pic,a.png 1x`），仅在候选末尾逗号或括号外描述符后的逗号处切分。
 */
export function parseSrcsetUrls(decodedSrcset: string): string[] {
  const urls: string[] = [];
  const len = decodedSrcset.length;
  let pos = 0;

  while (pos < len) {
    while (
      pos < len &&
      (isAsciiWhitespace(decodedSrcset[pos] as string) || decodedSrcset[pos] === ',')
    ) {
      pos++;
    }
    if (pos >= len) break;

    const urlStart = pos;
    while (pos < len && !isAsciiWhitespace(decodedSrcset[pos] as string)) {
      pos++;
    }
    let url = decodedSrcset.slice(urlStart, pos);

    if (url.endsWith(',')) {
      url = url.replace(/,+$/u, '');
      if (url) urls.push(url);
      continue;
    }

    while (pos < len && isAsciiWhitespace(decodedSrcset[pos] as string)) {
      pos++;
    }
    let state: 'in-descriptor' | 'in-parens' | 'after-descriptor' = 'in-descriptor';
    while (pos < len) {
      const ch = decodedSrcset[pos] as string;
      if (state === 'in-descriptor') {
        if (isAsciiWhitespace(ch)) {
          state = 'after-descriptor';
        } else if (ch === ',') {
          pos++;
          break;
        } else if (ch === '(') {
          state = 'in-parens';
        }
      } else if (state === 'in-parens') {
        if (ch === ')') {
          state = 'in-descriptor';
        }
      } else if (!isAsciiWhitespace(ch)) {
        state = 'in-descriptor';
        continue;
      }
      pos++;
    }

    if (url) urls.push(url);
  }

  return urls;
}

function collectHtmlTargets(htmlSnippet: string, out: Set<string>): void {
  const len = htmlSnippet.length;
  let pos = 0;
  let textStart = 0;

  const flushText = (end: number): void => {
    if (end > textStart) {
      collectBareUrlsFromPlainText(htmlSnippet.slice(textStart, end), out);
    }
  };

  while (pos < len) {
    const lt = htmlSnippet.indexOf('<', pos);
    if (lt === -1) break;

    // 跳过 HTML 注释 <!-- ... -->
    if (htmlSnippet.startsWith('<!--', lt)) {
      flushText(lt);
      const commentEnd = htmlSnippet.indexOf('-->', lt + 4);
      pos = commentEnd === -1 ? len : commentEnd + 3;
      textStart = pos;
      continue;
    }

    const nextCh = htmlSnippet[lt + 1];
    // 结束标签 </...> 或声明 <!...> / <?...>
    if (nextCh === '/' || nextCh === '!' || nextCh === '?') {
      flushText(lt);
      const gt = htmlSnippet.indexOf('>', lt + 2);
      pos = gt === -1 ? len : gt + 1;
      textStart = pos;
      continue;
    }

    // 非标签起始（如 1 < 2），视为普通文本
    if (!nextCh || !/[A-Za-z]/u.test(nextCh)) {
      pos = lt + 1;
      continue;
    }

    flushText(lt);
    let cursor = lt + 2;
    while (
      cursor < len &&
      !isAsciiWhitespace(htmlSnippet[cursor] as string) &&
      htmlSnippet[cursor] !== '>' &&
      htmlSnippet[cursor] !== '/'
    ) {
      cursor++;
    }

    // 逐属性解析，支持引号内 '>'、布尔空属性 (<a href>)、空串 (<a href="">) 及 srcset
    while (cursor < len) {
      while (
        cursor < len &&
        (isAsciiWhitespace(htmlSnippet[cursor] as string) || htmlSnippet[cursor] === '/')
      ) {
        cursor++;
      }
      if (cursor >= len || htmlSnippet[cursor] === '>') {
        if (cursor < len) cursor++;
        break;
      }

      const nameStart = cursor;
      while (
        cursor < len &&
        !isAsciiWhitespace(htmlSnippet[cursor] as string) &&
        htmlSnippet[cursor] !== '=' &&
        htmlSnippet[cursor] !== '>' &&
        htmlSnippet[cursor] !== '/'
      ) {
        cursor++;
      }
      const attrName = htmlSnippet.slice(nameStart, cursor).toLowerCase();

      while (cursor < len && isAsciiWhitespace(htmlSnippet[cursor] as string)) {
        cursor++;
      }

      let attrValue = '';
      if (cursor < len && htmlSnippet[cursor] === '=') {
        cursor++;
        while (cursor < len && isAsciiWhitespace(htmlSnippet[cursor] as string)) {
          cursor++;
        }
        const quote = htmlSnippet[cursor];
        if (quote === '"' || quote === "'") {
          cursor++;
          const valStart = cursor;
          while (cursor < len && htmlSnippet[cursor] !== quote) {
            cursor++;
          }
          attrValue = htmlSnippet.slice(valStart, cursor);
          if (cursor < len && htmlSnippet[cursor] === quote) {
            cursor++;
          }
        } else {
          const valStart = cursor;
          while (
            cursor < len &&
            !isAsciiWhitespace(htmlSnippet[cursor] as string) &&
            htmlSnippet[cursor] !== '>'
          ) {
            cursor++;
          }
          attrValue = htmlSnippet.slice(valStart, cursor);
        }
      }

      if (HTML_LINK_ATTRS.has(attrName)) {
        out.add(normalizeLinkTarget(attrValue, 'html-attr'));
      } else if (attrName === 'srcset') {
        const decodedSet = decodeHTMLAttribute(attrValue);
        for (const candidateUrl of parseSrcsetUrls(decodedSet)) {
          out.add(resolveAgainstBases(candidateUrl));
        }
      }
    }

    pos = cursor;
    textStart = pos;
  }

  flushText(len);
}

function collectBareUrlsFromPlainText(plain: string, out: Set<string>): void {
  for (const match of plain.matchAll(BARE_URL_RE)) {
    const bareWww = match[1];
    if (bareWww !== undefined) {
      const cleaned = trimBareAutolinkBoundary(bareWww);
      const normalized = normalizeLinkTarget(cleaned, 'bare-autolink');
      if (normalized) out.add(normalized);
    } else {
      const cleaned = trimBareAutolinkBoundary(match[0]);
      const normalized = normalizeLinkTarget(cleaned, 'autolink');
      if (normalized) out.add(normalized);
    }
  }
}

function walkTokens(tokens: readonly Token[] | undefined, out: Set<string>): void {
  if (!tokens) return;
  for (const token of tokens) {
    switch (token.type) {
      case 'link': {
        const linkToken = token as Tokens.Link & { autolink?: boolean };
        const rawHref = linkToken.href;
        if (typeof rawHref === 'string') {
          const isAngleAutolink =
            Boolean(linkToken.autolink) &&
            linkToken.raw.startsWith('<') &&
            linkToken.raw.endsWith('>');
          if (linkToken.autolink && !isAngleAutolink) {
            const rawCjkIdx = linkToken.raw.search(CJK_AUTOLINK_STOP);
            if (rawCjkIdx !== -1) {
              // GFM autolink 会把中文标点及其后的 Markdown 链接/裸 URL 吞进同一个 token，
              // 先取第一段，再对剩余尾巴用完整 Markdown 词法递归扫描，避免漏掉后续行内链接或裸 URL。
              const first = trimBareAutolinkBoundary(linkToken.raw.slice(0, rawCjkIdx));
              const normalized = normalizeLinkTarget(first, 'bare-autolink');
              if (normalized) out.add(normalized);
              const tail = linkToken.raw.slice(rawCjkIdx + 1);
              if (tail) {
                for (const tailLink of extractLinks(tail)) {
                  out.add(tailLink);
                }
              }
            } else {
              const target = trimBareAutolinkBoundary(rawHref);
              const normalized = normalizeLinkTarget(target, 'bare-autolink');
              if (normalized) out.add(normalized);
            }
          } else if (isAngleAutolink) {
            const normalized = normalizeLinkTarget(rawHref, 'autolink');
            if (normalized) out.add(normalized);
          } else {
            const normalized = normalizeLinkTarget(rawHref, 'markdown');
            if (normalized) out.add(normalized);
          }
        }
        if (!linkToken.autolink) {
          walkTokens(linkToken.tokens, out);
        }
        break;
      }
      case 'image': {
        const imgToken = token as Tokens.Image;
        if (typeof imgToken.href === 'string') {
          const normalized = normalizeLinkTarget(imgToken.href, 'markdown');
          if (normalized) out.add(normalized);
        }
        walkTokens(imgToken.tokens, out);
        break;
      }
      case 'def': {
        const defToken = token as Tokens.Def;
        if (typeof defToken.href === 'string') {
          const normalized = normalizeLinkTarget(defToken.href, 'markdown');
          if (normalized) out.add(normalized);
        }
        break;
      }
      case 'html': {
        const htmlToken = token as Tokens.HTML;
        collectHtmlTargets(htmlToken.raw, out);
        break;
      }
      case 'text': {
        const textToken = token as Tokens.Text;
        if (textToken.tokens) {
          walkTokens(textToken.tokens, out);
        } else {
          // 对未被 GFM autolink 切出的中文紧贴 www./http 文本做兜底扫描
          collectBareUrlsFromPlainText(textToken.raw, out);
        }
        break;
      }
      case 'codespan':
      case 'code': {
        // 代码块/行内代码若被模型塞入篡改链接，同样纳入核对，防止绕过 Markdown 渲染
        const codeToken = token as Tokens.Code | Tokens.Codespan;
        collectBareUrlsFromPlainText(codeToken.text, out);
        break;
      }
      case 'list': {
        const listToken = token as Tokens.List;
        for (const item of listToken.items) {
          walkTokens(item.tokens, out);
        }
        break;
      }
      case 'table': {
        const tableToken = token as Tokens.Table;
        for (const cell of tableToken.header) {
          walkTokens(cell.tokens, out);
        }
        for (const row of tableToken.rows) {
          for (const cell of row) {
            walkTokens(cell.tokens, out);
          }
        }
        break;
      }
      default: {
        if ('tokens' in token && Array.isArray(token.tokens)) {
          walkTokens(token.tokens as readonly Token[], out);
        }
        break;
      }
    }
  }
}

/**
 * 基于 CommonMark / GFM 完整词法分析（marked Lexer）、HTML 标签/srcset 解析与
 * 双协议合成基准 WHATWG URL 规范化，按渲染上下文提取文本中的所有链接目标。
 */
export function extractLinks(text: string): string[] {
  const found = new Set<string>();
  const tokensList: TokensList = Lexer.lex(text, { gfm: true, breaks: false });

  // 引用式链接定义表（即使未在正文中引用，模型新增定义也应被检出）
  for (const def of Object.values(tokensList.links)) {
    if (def && typeof def.href === 'string') {
      const normalized = normalizeLinkTarget(def.href, 'markdown');
      if (normalized) found.add(normalized);
    }
  }

  walkTokens(tokensList, found);
  return [...found];
}

/** 对比清洗前后提取的规范化链接集合，返回首个在原片段中不存在的新增链接目标（无新增返回 `undefined`）。 */
export function findNewlyAddedLink(original: string, cleaned: string): string | undefined {
  const cleanedLinks = extractLinks(cleaned);
  if (!cleanedLinks.length) return undefined;
  const origLinks = new Set(extractLinks(original));
  for (const link of cleanedLinks) {
    if (!origLinks.has(link)) {
      return link;
    }
  }
  return undefined;
}
