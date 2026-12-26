/**
 * @module providers/bing_web
 * Bing Web HTML 统一网页搜索适配器（C 档免 Key 免费兜底，GET `/search`）。
 * 关键设计：
 * 1. 基于 `parse5`（WHATWG HTML5 标准解析器）提取活性 DOM 中的 `li.b_algo` 结果卡片，
 *    自动隔离 `<template>`、`<textarea>`、`<script>` 等非活性内容，避免注释或脚本模板误报结果或反爬。
 * 2. `/ck/a` 重定向本地解码：Bing 网页常把真实外链编码在 `/ck/a?u=a1<base64url>` 中，
 *    本模块执行严格 Base64URL 填充校验与致命 UTF-8 解码还原真实直链，绝不对 `/ck/a` 包装链接本身计票。
 * 3. 分层反爬与空结果判定：强 DOM 挑战信号优先于卡片；空结果页通过按块级边界切分内联文本流
 *    精确剔除"无结果提示后回显的用户查询词"，防止用户搜索"verify you are human"等词时被误判为反爬。
 */
import { decodeHTML } from 'entities';
import { validDay } from '../search/date.js';
import { computeCandidateCount, truncateSnippet } from '../search/filter.js';
import { decodeExtensionArgs, mergeProviderParams } from '../search/schema.js';
import {
  type Json,
  type JsonObject,
  type OptionSpec,
  type ProviderExtra,
  ResponseError,
  type WebProviderDescriptor,
} from '../search/types.js';
import {
  type HtmlDocument,
  type HtmlElement,
  type HtmlParentNode,
  asText,
  endpointUrl,
  extractVisibleText,
  findFirstActiveElement,
  findTopLevelActiveElements,
  getElementAttr,
  getElementTokens,
  hasElementClass,
  isHtmlElement,
  isTextNode,
  normalizeHtmlText,
  parseHtmlDocument,
  walkActiveElements,
} from './helpers.js';

const OPTIONS: readonly OptionSpec[] = [
  {
    flag: 'mkt',
    path: ['mkt'],
    kind: 'text',
    pattern: /^[A-Za-z]{2}-[A-Za-z]{2}$/u,
    patternHint: '必须为区域代码（如 en-US, zh-CN）',
    help: '市场区域代码（默认按是否含汉字自动选 zh-CN 或 en-US）',
  },
  {
    flag: 'setlang',
    path: ['setlang'],
    kind: 'text',
    help: '界面与检索语言（如 en, zh-Hans）',
  },
  {
    flag: 'cc',
    path: ['cc'],
    kind: 'text',
    pattern: /^[A-Za-z]{2}$/u,
    patternHint: '必须为 2 位国家代码',
    help: '国家代码（如 US, CN）',
  },
];

const PROTECTED_PATHS = ['q', 'count'] as const;

const BING_BASE_URL = 'https://www.bing.com/search';

const BING_CHALLENGE_TAGS = new Set(['div', 'form', 'section', 'main', 'iframe', 'span']);

const BING_CHALLENGE_CLASS_TOKENS = new Set([
  'b_captcha',
  'captcha-container',
  'cf-turnstile',
  'cf-challenge',
  'challenge-form',
  'challenge-platform',
  'turnstile-widget',
]);

const BING_CHALLENGE_IDENT_RE =
  /(?<![\w-])(?:b_captcha|captcha-container|cf-turnstile|cf-challenge|challenge-form|challenge-platform|turnstile-widget)(?![\w-])/iu;

const BING_CHALLENGE_PATH_RE = /(?:captcha|challenge)/iu;

const BING_CHALLENGE_PARAM_NAME_RE = /^__cf_chl_/iu;

const BING_CHALLENGE_SRC_PATH_RE = /\/cdn-cgi\/challenge-platform\/|\/turing\/captcha\//iu;

const BING_TURNSTILE_PATH_RE = /\/turnstile(?:\/|$)/iu;

const BING_VISIBLE_CHALLENGE_RE =
  /\b(?:please solve the challenge|verify you are human|complete the security check|unusual traffic from your computer|are you a robot)\b|请完成(?:安全|人机)验证|请验证您是人类/iu;

const BING_EMPTY_TEXT_RE =
  /there\s+are\s+no\s+results\s+for|没有与此相关的结果|没有找到与此相关的结果/iu;

const BING_ECHO_PREFIX_DELIM_RE = /^[\s:："'“‘「『【（(]*$/u;

const BING_SENTENCE_BREAK_RE = /[.。!！?？](?=\s|$)/u;

const BING_NON_VISIBLE_TAGS = new Set([
  'iframe',
  'noembed',
  'noframes',
  'noscript',
  'script',
  'style',
  'template',
  'textarea',
  'title',
  'xmp',
]);

const BING_INLINE_TAGS = new Set([
  'a',
  'abbr',
  'b',
  'bdi',
  'bdo',
  'cite',
  'code',
  'data',
  'del',
  'dfn',
  'em',
  'font',
  'i',
  'ins',
  'kbd',
  'mark',
  'q',
  's',
  'samp',
  'small',
  'span',
  'strong',
  'sub',
  'sup',
  'time',
  'u',
  'var',
  'wbr',
]);

type BingInlineLeaf = {
  readonly text: string;
  readonly inlines: readonly HtmlElement[];
};

function safeDecodePath(pathname: string): string {
  if (!pathname.includes('%')) return pathname;
  try {
    return decodeURIComponent(pathname);
  } catch {
    return pathname;
  }
}

/**
 * 判定 `<form action>` 是否指向验证码/挑战端点：
 * 分别检查原始路径与解码后路径中的挑战关键字，并仅检查查询参数**键名**（如 `__cf_chl_*`），
 * 避免普通搜索表单把用户输入的查询词放进 `?q=__cf_chl_tk` 值中引发误报。
 */
function isBingChallengeFormAction(rawAction: string): boolean {
  const action = rawAction.trim();
  if (!action) return false;
  const parsed = URL.parse(action, BING_BASE_URL);
  if (!parsed || (parsed.protocol !== 'http:' && parsed.protocol !== 'https:')) return false;

  const decodedPath = safeDecodePath(parsed.pathname);
  if (BING_CHALLENGE_PATH_RE.test(parsed.pathname) || BING_CHALLENGE_PATH_RE.test(decodedPath)) {
    return true;
  }

  // Distinguish query parameter names (e.g. ?__cf_chl_tk=demo) from ordinary search query values (e.g. ?q=__cf_chl_tk).
  for (const paramName of parsed.searchParams.keys()) {
    if (BING_CHALLENGE_PARAM_NAME_RE.test(paramName)) {
      return true;
    }
  }
  return false;
}

function isBingChallengeSrc(rawSrc: string): boolean {
  const src = rawSrc.trim();
  if (!src) return false;
  const parsed = URL.parse(src, BING_BASE_URL);
  if (!parsed || (parsed.protocol !== 'http:' && parsed.protocol !== 'https:')) return false;

  const host = parsed.hostname.replace(/\.$/u, '').toLowerCase();
  if (host === 'challenges.cloudflare.com' && BING_TURNSTILE_PATH_RE.test(parsed.pathname)) {
    return true;
  }
  return BING_CHALLENGE_SRC_PATH_RE.test(parsed.pathname);
}

function isBingChallengeElement(el: HtmlElement): boolean {
  if (el.tagName === 'script') {
    const src = getElementAttr(el, 'src');
    return Boolean(src && isBingChallengeSrc(src));
  }
  if (BING_CHALLENGE_TAGS.has(el.tagName)) {
    for (const cls of getElementTokens(el, 'class')) {
      if (BING_CHALLENGE_CLASS_TOKENS.has(cls)) return true;
    }
    for (const attrName of ['id', 'name'] as const) {
      const value = getElementAttr(el, attrName);
      if (value && BING_CHALLENGE_IDENT_RE.test(value)) return true;
    }
  }
  if (el.tagName === 'form') {
    const action = getElementAttr(el, 'action');
    if (action && isBingChallengeFormAction(action)) return true;
  }
  if (el.tagName === 'iframe') {
    const src = getElementAttr(el, 'src');
    if (src && isBingChallengeSrc(src)) return true;
  }
  return false;
}

function hasBingDomChallenge(doc: HtmlDocument): boolean {
  for (const el of walkActiveElements(doc)) {
    if (isBingChallengeElement(el)) return true;
  }
  return false;
}

function hasBingEmptyDom(doc: HtmlDocument): boolean {
  for (const el of walkActiveElements(doc)) {
    if ((el.tagName === 'li' || el.tagName === 'div') && hasElementClass(el, 'b_no')) {
      return true;
    }
  }
  return false;
}

// Collects visible inline runs split at block-element boundaries so outer layout containers
// never absorb sibling challenge text into an empty-results sentence.
function collectBingVisibleRuns(root: HtmlParentNode): BingInlineLeaf[][] {
  const runs: BingInlineLeaf[][] = [];
  let current: BingInlineLeaf[] = [];

  const flush = (): void => {
    if (current.length > 0) {
      runs.push(current);
      current = [];
    }
  };

  const visit = (parent: HtmlParentNode, inlines: readonly HtmlElement[]): void => {
    for (const child of parent.childNodes) {
      if (isTextNode(child)) {
        if (child.value.length > 0) {
          current.push({ text: child.value, inlines });
        }
        continue;
      }
      if (!isHtmlElement(child)) {
        if ('tagName' in child) flush();
        continue;
      }
      if (BING_NON_VISIBLE_TAGS.has(child.tagName)) {
        flush();
        continue;
      }
      if (BING_INLINE_TAGS.has(child.tagName)) {
        visit(child, [...inlines, child]);
      } else {
        flush();
        visit(child, []);
        flush();
      }
    }
  };

  visit(root, []);
  flush();
  return runs;
}

function stripLeadingEchoedPhrase(text: string): string {
  const breakMatch = BING_SENTENCE_BREAK_RE.exec(text);
  if (!breakMatch) return '';
  return text.slice(breakMatch.index + breakMatch[0].length);
}

// Strips only the echoed search fragment immediately following the empty-results prefix
// within its own inline run, keeping any text before the prefix or after the echoed term.
function sanitizeBingEmptyRun(run: readonly BingInlineLeaf[]): { isEmpty: boolean; text: string } {
  const joined = run.map((leaf) => leaf.text).join('');
  const match = BING_EMPTY_TEXT_RE.exec(joined);
  if (!match) {
    return { isEmpty: false, text: normalizeHtmlText(joined) };
  }

  const matchEnd = match.index + match[0].length;
  let offset = 0;
  let endLeafIdx = run.length - 1;
  let endOffset = run[endLeafIdx]?.text.length ?? 0;

  for (let i = 0; i < run.length; i += 1) {
    const leaf = run[i];
    if (!leaf) continue;
    const nextOffset = offset + leaf.text.length;
    if (matchEnd - 1 < nextOffset) {
      endLeafIdx = i;
      endOffset = matchEnd - offset;
      break;
    }
    offset = nextOffset;
  }

  const endLeaf = run[endLeafIdx];
  if (!endLeaf) {
    return { isEmpty: true, text: normalizeHtmlText(joined) };
  }

  const beforeParts: string[] = [];
  for (let i = 0; i < endLeafIdx; i += 1) {
    beforeParts.push(run[i]?.text ?? '');
  }
  const restInSameLeaf = endLeaf.text.slice(endOffset);

  if (!BING_ECHO_PREFIX_DELIM_RE.test(restInSameLeaf)) {
    const kept = [
      ...beforeParts,
      endLeaf.text.slice(0, endOffset),
      stripLeadingEchoedPhrase(restInSameLeaf),
    ];
    for (let i = endLeafIdx + 1; i < run.length; i += 1) {
      kept.push(run[i]?.text ?? '');
    }
    return { isEmpty: true, text: normalizeHtmlText(kept.join('')) };
  }

  const kept = [...beforeParts, endLeaf.text];
  let nextIdx = endLeafIdx + 1;
  while (nextIdx < run.length && BING_ECHO_PREFIX_DELIM_RE.test(run[nextIdx]?.text ?? '')) {
    kept.push(run[nextIdx]?.text ?? '');
    nextIdx += 1;
  }

  const echoLeaf = run[nextIdx];
  if (!echoLeaf) {
    return { isEmpty: true, text: normalizeHtmlText(kept.join('')) };
  }

  const prefixInlines = new Set(endLeaf.inlines);
  const echoWrapper = echoLeaf.inlines.find((el) => !prefixInlines.has(el)) ?? null;
  if (echoWrapper) {
    let skipIdx = nextIdx;
    while (skipIdx < run.length && run[skipIdx]?.inlines.includes(echoWrapper)) {
      skipIdx += 1;
    }
    for (let i = skipIdx; i < run.length; i += 1) {
      kept.push(run[i]?.text ?? '');
    }
  } else {
    kept.push(stripLeadingEchoedPhrase(echoLeaf.text));
    for (let i = nextIdx + 1; i < run.length; i += 1) {
      kept.push(run[i]?.text ?? '');
    }
  }

  return { isEmpty: true, text: normalizeHtmlText(kept.join('')) };
}

function analyzeBingVisibleText(doc: HtmlDocument): {
  hasEmptyMessage: boolean;
  sanitizedVisibleText: string;
} {
  const runs = collectBingVisibleRuns(doc);
  let hasEmptyMessage = false;
  const parts: string[] = [];

  for (const run of runs) {
    const result = sanitizeBingEmptyRun(run);
    if (result.isEmpty) hasEmptyMessage = true;
    if (result.text) parts.push(result.text);
  }

  return {
    hasEmptyMessage,
    sanitizedVisibleText: normalizeHtmlText(parts.join(' ')),
  };
}

const MONTH_MAP: Readonly<Record<string, string>> = {
  jan: '01',
  january: '01',
  feb: '02',
  february: '02',
  mar: '03',
  march: '03',
  apr: '04',
  april: '04',
  may: '05',
  jun: '06',
  june: '06',
  jul: '07',
  july: '07',
  aug: '08',
  august: '08',
  sep: '09',
  sept: '09',
  september: '09',
  oct: '10',
  october: '10',
  nov: '11',
  november: '11',
  dec: '12',
  december: '12',
};

function buildBingQuery(
  query: string,
  include: readonly string[],
  exclude: readonly string[],
): string {
  let out = query;
  if (include.length) {
    const includeClause =
      include.length === 1
        ? `site:${include[0]}`
        : `(${include.map((d) => `site:${d}`).join(' OR ')})`;
    if (`${out} ${includeClause}`.length <= 400) {
      out = `${out} ${includeClause}`;
    }
  }
  if (exclude.length) {
    const excludeClause = exclude.map((d) => `-site:${d}`).join(' ');
    if (`${out} ${excludeClause}`.length <= 400) {
      out = `${out} ${excludeClause}`;
    }
  }
  return out;
}

function isBingRedirectUrl(url: URL): boolean {
  const host = url.hostname.replace(/\.$/u, '').toLowerCase();
  return (
    (host === 'bing.com' || host.endsWith('.bing.com')) &&
    (url.pathname === '/ck/a' || url.pathname.startsWith('/ck/a/'))
  );
}

const UTF8_FATAL_DECODER = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

/**
 * 严格 Base64URL + 致命 UTF-8 解码：
 * 校验字符集、填充对齐、重编码一致性（防非规范尾位）与合法 UTF-8 字节序列，
 * 避免被截断或损坏的 `/ck/a` 参数解出乱码 URL。
 */
function decodeStrictBase64UrlUtf8(payload: string): string | null {
  if (!/^[A-Za-z0-9_-]+={0,2}$/u.test(payload)) return null;
  if (payload.includes('=') && payload.length % 4 !== 0) return null;
  const unpadded = payload.replace(/=+$/u, '');
  if (!unpadded || unpadded.length % 4 === 1) return null;
  const bytes = Buffer.from(unpadded, 'base64url');
  if (bytes.toString('base64url') !== unpadded) return null;
  try {
    return UTF8_FATAL_DECODER.decode(bytes);
  } catch {
    return null;
  }
}

/**
 * 解码 Bing 结果链接：
 * - 非 `/ck/a` 直链直接返回；
 * - `/ck/a`（含相对路径）提取 `u=a1...` 并严格解码为外部 `http(s)` URL，且拒绝嵌套回 `/ck/a` 与内联凭据。
 */
function decodeBingDecodedHref(href: string): string {
  const trimmed = href.trim();
  if (!trimmed) return '';

  const directParsed = URL.parse(trimmed);
  const candidate =
    directParsed ??
    (/^\/ck\/a(?:[/?#]|$)/iu.test(trimmed) || trimmed.startsWith('//')
      ? URL.parse(trimmed, 'https://www.bing.com')
      : null);

  if (!candidate) return '';
  if (!isBingRedirectUrl(candidate)) {
    return directParsed ? trimmed : '';
  }

  const u = candidate.searchParams.get('u');
  if (!u?.startsWith('a1') || u.length <= 2) return '';
  const decoded = decodeStrictBase64UrlUtf8(u.slice(2));
  if (decoded === null) return '';

  const target = decoded.trim();
  const targetUrl = URL.parse(target);
  if (
    targetUrl &&
    (targetUrl.protocol === 'https:' || targetUrl.protocol === 'http:') &&
    !targetUrl.username &&
    !targetUrl.password &&
    Boolean(targetUrl.hostname.replace(/\.$/u, '')) &&
    !isBingRedirectUrl(targetUrl)
  ) {
    return targetUrl.href;
  }
  return '';
}

export function decodeBingTargetUrl(rawHref: string): string {
  return decodeBingDecodedHref(decodeHTML(rawHref));
}

function parseBingDate(raw: string): string | null {
  const text = normalizeHtmlText(raw);
  if (!text) return null;
  if (validDay(text)) return text;

  const ymd = text.match(/^(\d{4})[年/.-](\d{1,2})[月/.-](\d{1,2})日?$/u);
  if (ymd) {
    const iso = `${ymd[1]}-${ymd[2]?.padStart(2, '0')}-${ymd[3]?.padStart(2, '0')}`;
    return validDay(iso) ? iso : null;
  }

  const mdyText = text.match(/^([A-Za-z]{3,9})\.?\s+(\d{1,2}),?\s+(\d{4})$/u);
  if (mdyText) {
    const mm = MONTH_MAP[mdyText[1]?.toLowerCase() ?? ''];
    const dd = mdyText[2]?.padStart(2, '0');
    if (mm && dd) {
      const iso = `${mdyText[3]}-${mm}-${dd}`;
      return validDay(iso) ? iso : null;
    }
  }
  return null;
}

export type BingWebExtra = ProviderExtra<
  'bing_web',
  {
    readonly mkt?: string;
    readonly setlang?: string;
    readonly cc?: string;
  }
>;

export interface BingWebParams extends JsonObject {
  readonly q: string;
  readonly count: number;
  readonly mkt?: string;
  readonly setlang?: string;
  readonly cc?: string;
}

export const bingWebDescriptor: WebProviderDescriptor<'bing_web', BingWebExtra, BingWebParams> = {
  name: 'bing_web',
  kind: 'web',
  tier: 'C',
  fusionOrder: 12,
  requiredConfig: [],
  options: OPTIONS,
  protectedPaths: PROTECTED_PATHS,
  summary: 'Bing Web HTML Search (GET /search)',
  platypusProviderDescription:
    'C 档免费兜底免 Key（默认 RRF 0.5，完全免费/无需配置 API Key）。直连 Bing 网页搜索并基于 WHATWG HTML5 解析器（parse5）解析结果页（本地解码 /ck/a 参数还原真实直链）。优势：零配置开箱可用、实测 8/8 连通，支持 site: / -site: 域名查询下推。劣势：摘要较短（均长约 127 字），不支持精确日期筛选（传日期参数时单家预检报错、多渠道自动跳过），且易受机房 IP 反爬/验证码影响（遇拦截如实报 failure，不绕过）。',
  web: {
    capabilities: {
      coefficient: 0.5,
      transport: 'GET',
      count: 'mapped',
      dates: 'unsupported',
      include: 'siteQuery',
      exclude: 'push',
      pathPush: false,
      responseKinds: ['html'],
      requestId: 'safe',
      responseFormat: 'text',
    },
    patchScalarOnly: true,
    decode(tokens) {
      return decodeExtensionArgs<'bing_web', BingWebExtra>(
        'bing_web',
        OPTIONS,
        PROTECTED_PATHS,
        tokens,
      );
    },
    plan(common, extra, coefficient, patch) {
      if (common.dates.lower || common.dates.upper) {
        return {
          ready: false,
          issue: {
            kind: 'unsupportedRange',
            skipReason: 'date_not_supported',
            reason: 'bing_web 不支持日期范围筛选（上游无精确日期参数且网页摘要缺少可靠发布日期）',
          },
        };
      }

      const count = computeCandidateCount(common, false);
      const domains = common.domains.site ? [common.domains.site.host] : common.domains.include;
      const defaults: JsonObject = {
        mkt: /[\p{Script=Han}]/u.test(common.query) ? 'zh-CN' : 'en-US',
      };
      const generated: Record<string, Json> = {
        q: buildBingQuery(common.query, domains, common.domains.exclude),
        count,
      };

      const params = mergeProviderParams(
        'bing_web',
        OPTIONS,
        defaults,
        generated,
        extra,
        patch,
      ) as BingWebParams;

      return {
        ready: true,
        plan: {
          provider: 'bing_web',
          params,
          count,
          coefficient,
          time: null,
          dateCheck: 'none',
          filters: common,
          responseKind: 'html',
        },
      };
    },
    buildRequest(plan, ctx) {
      const url = new URL(
        endpointUrl(ctx.getConfig('PLATYPUS_BING_WEB_BASE_URL'), 'https://www.bing.com', '/search'),
      );
      for (const [name, value] of Object.entries(plan.params)) {
        if (value !== undefined && value !== null) {
          url.searchParams.set(name, typeof value === 'string' ? value : JSON.stringify(value));
        }
      }
      const isZh = typeof plan.params.mkt === 'string' && /^zh/iu.test(plan.params.mkt);
      return [
        url.toString(),
        {
          method: 'GET',
          headers: {
            'User-Agent':
              'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
            Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
            'Accept-Language': isZh ? 'zh-CN,zh;q=0.9,en;q=0.8' : 'en-US,en;q=0.9',
          },
          signal: ctx.signal,
        },
      ];
    },
    extractRows(raw) {
      if (typeof raw.body !== 'string') {
        throw new ResponseError('invalid_response', 'unexpected HTML body', {
          requestId: raw.safeRequestId,
        });
      }
      const doc = parseHtmlDocument(raw.body);
      if (hasBingDomChallenge(doc)) {
        throw new ResponseError('upstream_error', 'blocked by anti-bot or captcha', {
          requestId: raw.safeRequestId,
        });
      }

      const blocks = findTopLevelActiveElements(doc, 'li', (el) => hasElementClass(el, 'b_algo'));
      const rows: Array<Record<string, string | null>> = [];

      for (const block of blocks) {
        const h2 = findFirstActiveElement(block, 'h2');
        if (!h2) continue;
        const anchor = findFirstActiveElement(h2, 'a', (el) =>
          Boolean(getElementAttr(el, 'href')?.trim()),
        );
        const decodedHref = anchor ? getElementAttr(anchor, 'href') : undefined;
        if (!anchor || !decodedHref) continue;

        const targetUrl = decodeBingDecodedHref(decodedHref);
        const title = extractVisibleText(anchor);

        const dateEl = findFirstActiveElement(block, 'span', (el) =>
          hasElementClass(el, 'news_dt'),
        );
        const publishedAt = dateEl ? parseBingDate(extractVisibleText(dateEl)) : null;

        const captionEl = findFirstActiveElement(block, 'div', (el) =>
          hasElementClass(el, 'b_caption'),
        );
        const pEl = captionEl
          ? findFirstActiveElement(captionEl, 'p')
          : findFirstActiveElement(block, 'p');
        const snippet = pEl
          ? extractVisibleText(pEl, (el) => el.tagName === 'span' && hasElementClass(el, 'news_dt'))
              .replace(/^[·•\-–—|]\s*/u, '')
              .replace(/\s*Read more$/iu, '')
              .trim()
          : '';

        rows.push({
          url: targetUrl,
          title: title || null,
          snippet: snippet || null,
          published_at: publishedAt,
        });
      }

      if (rows.length === 0) {
        if (hasBingEmptyDom(doc)) return [];
        const { hasEmptyMessage, sanitizedVisibleText } = analyzeBingVisibleText(doc);
        if (hasEmptyMessage) {
          if (BING_VISIBLE_CHALLENGE_RE.test(sanitizedVisibleText)) {
            throw new ResponseError('upstream_error', 'blocked by anti-bot or captcha', {
              requestId: raw.safeRequestId,
            });
          }
          return [];
        }
        const visibleText = extractVisibleText(doc);
        if (BING_VISIBLE_CHALLENGE_RE.test(visibleText)) {
          throw new ResponseError('upstream_error', 'blocked by anti-bot or captcha', {
            requestId: raw.safeRequestId,
          });
        }
        throw new ResponseError('invalid_response', 'missing b_algo results', {
          requestId: raw.safeRequestId,
        });
      }
      return rows;
    },
    mapHit(row, maxChars) {
      const { snippet, truncated } = truncateSnippet(asText(row.snippet), maxChars);
      return {
        title: asText(row.title) || null,
        snippet,
        truncated,
        published_at: asText(row.published_at) || null,
      };
    },
  },
};
