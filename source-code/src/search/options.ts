/**
 * @module search/options
 * 统一搜索请求参数解析与预检模块。
 * 职责：
 * 1. 解析 `--provider` 选择器（单渠道 / 逗号多渠道 / `alevel` / `blevel` / `clevel` / `all`）。
 * 2. 在多渠道融合模式下，按查询词语言（51% 非空白 Unicode 码点阈值）分流加载 RRF 权重系数。
 * 3. 解析公共交集过滤条件（域名、站点路径、日期窗、标题/URL 包含、`limit`、`max_per_host`），
 *    并执行互斥校验与 `--extra-json` / 专属参数的边界隔离，产出 `SearchRequestDTO`。
 */
import { CLI_COMMAND } from '../command.js';
import type { GetConfig } from '../config.js';
import {
  DEFAULT_RRF_COEFFICIENTS,
  WEB_PROVIDER_IDS,
  getWebProvidersByTier,
  isWebProvider,
} from '../providers/registry.js';
import { parseDateWindow } from './date.js';
import { display, matchesDomain, normalizeDomain, parseSitePath } from './filter.js';
import { COMMON_FLAGS } from './flags.js';
import { loadPatchFileSync, parsePatchText } from './patch.js';
import {
  type AIRequestDTO,
  type CliArgument,
  type CommonDTO,
  type JsonObject,
  PreflightError,
  type ProviderTier,
  type SearchRequestDTO,
  type Selection,
  type WebId,
} from './types.js';

function parsePositiveInt(raw: string, flag: string, max = Number.MAX_SAFE_INTEGER): number {
  if (!/^\d+$/u.test(raw)) {
    throw new PreflightError(`--${flag} 必须为 1-${max} 的整数`);
  }
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < 1 || value > max) {
    throw new PreflightError(`--${flag} 必须为 1-${max} 的整数`);
  }
  return value;
}

export type QueryLanguage = 'zh' | 'en' | 'other';

/**
 * 按非空白 Unicode 码点统计查询语言：
 * - 中文汉字（`\p{Script=Han}`）占非空白码点 >= 51% 判为 `'zh'`；
 * - ASCII 英文字母（`[A-Za-z]`）占非空白码点 >= 51% 判为 `'en'`；
 * - 其余（含空串、纯数字/标点、中英混写均未达 51%、其他语种）判为 `'other'`。
 */
export function detectQueryLanguage(query: string): QueryLanguage {
  let total = 0;
  let han = 0;
  let latin = 0;
  for (const ch of query) {
    if (/\s/u.test(ch)) continue;
    total++;
    if (/\p{Script=Han}/u.test(ch)) {
      han++;
    } else if (/^[A-Za-z]$/u.test(ch)) {
      latin++;
    }
  }
  if (total === 0) return 'other';
  if (han * 100 >= total * 51) return 'zh';
  if (latin * 100 >= total * 51) return 'en';
  return 'other';
}

/**
 * 按语言优先级查找 RRF 系数配置：
 * - 中文查询优先读 `PLATYPUS_RRF_COEFFICIENTS_ZH`，未设置或为空白时回退通用 `PLATYPUS_RRF_COEFFICIENTS`；
 * - 英文查询优先读 `PLATYPUS_RRF_COEFFICIENTS_EN`，未设置或为空白时回退通用 `PLATYPUS_RRF_COEFFICIENTS`；
 * - 混合/其他语种直接使用通用 `PLATYPUS_RRF_COEFFICIENTS`。
 * 这样允许用户分别为中文与英文检索调优渠道权重，同时保持零配置回退默认系数。
 */
function resolveCoefficientsConfig(
  config: GetConfig,
  queryLang: QueryLanguage,
): { envName: string; raw: string } | undefined {
  if (queryLang === 'zh') {
    const zhRaw = config('PLATYPUS_RRF_COEFFICIENTS_ZH');
    if (zhRaw?.trim()) {
      return { envName: 'PLATYPUS_RRF_COEFFICIENTS_ZH', raw: zhRaw };
    }
  } else if (queryLang === 'en') {
    const enRaw = config('PLATYPUS_RRF_COEFFICIENTS_EN');
    if (enRaw?.trim()) {
      return { envName: 'PLATYPUS_RRF_COEFFICIENTS_EN', raw: enRaw };
    }
  }
  const fallbackRaw = config('PLATYPUS_RRF_COEFFICIENTS');
  if (fallbackRaw?.trim()) {
    return { envName: 'PLATYPUS_RRF_COEFFICIENTS', raw: fallbackRaw };
  }
  return undefined;
}

/**
 * 解析并校验融合模式下的渠道 RRF 权重表。
 * 仅在多渠道模式触发校验，避免单渠道模式下因无关环境变量格式问题阻断查询。
 */
function parseCoefficients(config: GetConfig, queryLang: QueryLanguage): Map<WebId, number> {
  const map = new Map<WebId, number>();
  for (const id of WEB_PROVIDER_IDS) {
    map.set(id, DEFAULT_RRF_COEFFICIENTS[id]);
  }
  const resolved = resolveCoefficientsConfig(config, queryLang);
  if (!resolved) return map;
  const { envName, raw } = resolved;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new PreflightError(`${envName} 必须为支持的渠道名到正数的 JSON 对象`);
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new PreflightError(`${envName} 必须为支持的渠道名到正数的 JSON 对象`);
  }
  for (const [key, value] of Object.entries(parsed)) {
    if (!isWebProvider(key) || typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
      throw new PreflightError(`${envName} 必须为支持的渠道名到正数的 JSON 对象`);
    }
    map.set(key, value);
  }
  return map;
}

type RawProviderSelection =
  | Readonly<{ mode: 'single'; names: readonly [WebId] }>
  | Readonly<{ mode: 'fusion'; names: readonly WebId[] }>;

/**
 * 解析 `--provider` 参数并确定运行模式（`single` 或 `fusion`）。
 * 禁止将 `all`/`alevel`/`blevel`/`clevel` 与具体渠道名混用，避免语义模糊和重复计票。
 */
function parseProviderSelection(raw: string | undefined): RawProviderSelection {
  if (raw === undefined || !raw.trim()) {
    throw new PreflightError(
      [
        '缺少必填参数 --provider（单渠道 / 逗号多渠道 / alevel / blevel / clevel / all）。示例：',
        `  单渠道: ${CLI_COMMAND} --provider exa --search '关键词'`,
        `  多渠道: ${CLI_COMMAND} --provider exa,tavily --search '关键词'`,
        `  档位: ${CLI_COMMAND} --provider alevel --search '关键词'（alevel 高质量 / blevel 高性价比 / clevel 免费兜底）`,
        `  全渠道: ${CLI_COMMAND} --provider all --search '关键词'`,
        `支持的统一网页渠道: ${WEB_PROVIDER_IDS.join(', ')}`,
      ].join('\n'),
    );
  }
  const trimmed = raw.trim();
  if (trimmed === 'all') {
    return {
      mode: 'fusion',
      names: [...WEB_PROVIDER_IDS],
    };
  }
  const tierSelectors: Record<string, ProviderTier> = {
    alevel: 'A',
    blevel: 'B',
    clevel: 'C',
  };
  const tier = tierSelectors[trimmed];
  if (tier) {
    return {
      mode: 'fusion',
      names: getWebProvidersByTier(tier).map((desc) => desc.name),
    };
  }
  const parts = trimmed.split(',');
  const names: WebId[] = [];
  const seen = new Set<WebId>();
  for (const part of parts) {
    const item = part.trim();
    if (!item) {
      throw new PreflightError('--provider 包含空渠道名');
    }
    if (item === 'all' || item === 'alevel' || item === 'blevel' || item === 'clevel') {
      throw new PreflightError(`--provider ${item} 不能与其他渠道混用`);
    }
    if (!isWebProvider(item)) {
      throw new PreflightError(
        `--provider 仅支持 all 或以下网页渠道: ${WEB_PROVIDER_IDS.join(', ')}（zhihu/doubao 已移出主程序，请使用独立工具）`,
      );
    }
    if (seen.has(item)) {
      throw new PreflightError(`--provider 不允许重复渠道: ${item}`);
    }
    seen.add(item);
    names.push(item);
  }
  if (names.length === 1) {
    return { mode: 'single', names: [names[0] as WebId] };
  }
  return {
    mode: 'fusion',
    names,
  };
}

/**
 * 解析 `--include_domains` / `--exclude_domains`：支持重复传参或单个 JSON 数组，
 * 禁止两者混用，并限制最多 20 项主机名以匹配上游 API 上限与防滥用。
 */
function parseDomainInputs(raws: readonly string[], flag: string): readonly string[] {
  if (!raws.length) return [];
  const hasJson = raws.some((item) => item.trim().startsWith('['));
  if (hasJson) {
    if (raws.length > 1) {
      throw new PreflightError(`--${flag} 不能混用 JSON 数组与重复选项写法`);
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(raws[0] as string);
    } catch {
      throw new PreflightError(`--${flag} 无效的 JSON 数组`);
    }
    if (!Array.isArray(parsed) || !parsed.length || parsed.length > 20) {
      throw new PreflightError(`--${flag} 必须为 1-20 项主机名数组`);
    }
    if (parsed.some((item) => typeof item !== 'string')) {
      throw new PreflightError(`--${flag} 数组项必须为字符串主机名`);
    }
    return [...new Set((parsed as string[]).map(normalizeDomain))];
  }
  if (raws.length > 20) {
    throw new PreflightError(`--${flag} 最多支持 20 项主机名`);
  }
  return [...new Set(raws.map(normalizeDomain))];
}

/**
 * 将 CLI 参数数组解析并预检为强类型 `SearchRequestDTO`。
 * 所有输入错误在此阶段统一抛出 `PreflightError`，确保不会在参数非法时发起任何上游请求。
 */
export function parseSearchRequest(
  args: readonly string[],
  config: GetConfig,
  options: {
    providerTimeoutMs: number;
    ai: AIRequestDTO;
    today?: string;
  },
): SearchRequestDTO {
  const scalars = new Map<string, string>();
  const includeDomainRaws: string[] = [];
  const excludeDomainRaws: string[] = [];
  const extension: CliArgument[] = [];
  let patchInline: string | undefined;
  let patchFile: string | undefined;

  for (let i = 0; i < args.length; i++) {
    const token = args[i];
    if (!token || !token.startsWith('--') || token === '--') {
      throw new PreflightError(`无效参数: ${token ?? ''}`);
    }
    const eqIndex = token.indexOf('=');
    const name = eqIndex === -1 ? token.slice(2) : token.slice(2, eqIndex);
    if (!name || name === 'help') {
      throw new PreflightError(`无效参数: ${token}`);
    }

    const takeRaw = (): string | undefined => {
      if (eqIndex !== -1) return token.slice(eqIndex + 1);
      const next = args[i + 1];
      if (next !== undefined && !next.startsWith('--')) {
        i++;
        return next;
      }
      return undefined;
    };

    if (name === 'extra-json' || name === 'extra-json-file') {
      const raw = takeRaw();
      if (raw === undefined) throw new PreflightError(`缺少参数值: --${name}`);
      if (name === 'extra-json') {
        if (patchInline !== undefined) throw new PreflightError('--extra-json 只能出现一次');
        patchInline = raw;
      } else {
        if (patchFile !== undefined) throw new PreflightError('--extra-json-file 只能出现一次');
        patchFile = raw;
      }
      continue;
    }

    if (!COMMON_FLAGS.has(name)) {
      // 点路径与短名都归入单渠道专属选项，稍后按选定渠道统一校验。
      extension.push({ path: name, raw: takeRaw() });
      continue;
    }

    const raw = takeRaw();
    if (raw === undefined) {
      throw new PreflightError(`缺少参数值: --${name}`);
    }

    if (name === 'include_domains') {
      includeDomainRaws.push(raw);
    } else if (name === 'exclude_domains') {
      excludeDomainRaws.push(raw);
    } else {
      if (scalars.has(name)) {
        throw new PreflightError(`重复参数: --${name}`);
      }
      scalars.set(name, raw);
    }
  }

  const rawSelection = parseProviderSelection(scalars.get('provider'));

  const query = scalars.get('search');
  if (!query || !query.trim()) {
    throw new PreflightError('缺少搜索词: --search <文本>');
  }

  const selection: Selection =
    rawSelection.mode === 'fusion'
      ? {
          mode: 'fusion',
          names: rawSelection.names,
          coefficients: parseCoefficients(config, detectQueryLanguage(query)),
        }
      : rawSelection;

  if (patchInline !== undefined && patchFile !== undefined) {
    throw new PreflightError('--extra-json 与 --extra-json-file 不能同时使用');
  }
  const hasPatch = patchInline !== undefined || patchFile !== undefined;

  if (selection.mode === 'fusion') {
    if (extension.length > 0) {
      throw new PreflightError(
        `多渠道模式（逗号 / all）不支持渠道专属参数: --${extension[0]?.path ?? ''}；请拆成单渠道请求`,
      );
    }
    if (hasPatch) {
      throw new PreflightError('--extra-json / --extra-json-file 仅支持单渠道模式');
    }
  } else if (hasPatch && extension.length > 0) {
    throw new PreflightError('--extra-json / --extra-json-file 与渠道专属参数互斥');
  }

  let patch: Readonly<{ source: 'inline' | 'file'; value: JsonObject }> | undefined;
  if (patchInline !== undefined) {
    patch = { source: 'inline', value: parsePatchText(patchInline) };
  } else if (patchFile !== undefined) {
    patch = { source: 'file', value: parsePatchText(loadPatchFileSync(patchFile)) };
  }

  const limitRaw = scalars.get('limit');
  const limit = limitRaw === undefined ? 5 : parsePositiveInt(limitRaw, 'limit', 50);

  const snippetRaw = scalars.get('snippet_max_chars');
  const snippetMaxChars =
    snippetRaw === undefined ? 1000 : parsePositiveInt(snippetRaw, 'snippet_max_chars');

  const maxPerHostRaw = scalars.get('max_per_host');
  const maxPerHost =
    maxPerHostRaw === undefined ? undefined : parsePositiveInt(maxPerHostRaw, 'max_per_host');

  const include = parseDomainInputs(includeDomainRaws, 'include_domains');
  const exclude = parseDomainInputs(excludeDomainRaws, 'exclude_domains');
  const sitePathRaw = scalars.get('site_path');
  const site = sitePathRaw === undefined ? undefined : parseSitePath(sitePathRaw);

  if (
    (include.length && include.every((d) => matchesDomain(d, exclude))) ||
    (site &&
      (matchesDomain(site.host, exclude) || (include.length && !matchesDomain(site.host, include))))
  ) {
    throw new PreflightError('域名或站点路径条件互斥');
  }

  const titleRaw = scalars.get('title_contains');
  let titleContains: string | undefined;
  if (titleRaw !== undefined) {
    if (!titleRaw.trim()) throw new PreflightError('--title_contains 必须为非空文本');
    const normalized = display(titleRaw).toLowerCase();
    if (!normalized) throw new PreflightError('--title_contains 不能是空标题');
    titleContains = normalized;
  }

  const urlContains = scalars.get('url_contains');
  if (urlContains !== undefined && !urlContains.trim()) {
    throw new PreflightError('--url_contains 必须为非空文本');
  }

  const dates = parseDateWindow(
    {
      after: scalars.get('after'),
      before: scalars.get('before'),
      between: scalars.get('between'),
    },
    options.today,
  );

  const common: CommonDTO = {
    query,
    limit,
    snippetMaxChars,
    maxPerHost,
    titleContains,
    urlContains,
    domains: { include, exclude, site },
    dates,
  };

  if (selection.mode === 'fusion') {
    return {
      selection,
      common,
      providerTimeoutMs: options.providerTimeoutMs,
      ai: options.ai,
    };
  }

  return {
    selection,
    common,
    extension: extension.length > 0 ? extension : undefined,
    patch,
    providerTimeoutMs: options.providerTimeoutMs,
    ai: options.ai,
  };
}
