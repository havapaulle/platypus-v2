/**
 * @module providers/brave
 * Brave Web Search 统一网页搜索适配器（B 档高性价比，GET `/res/v1/web/search`）。
 * 关键适配策略：
 * - 哨兵日期窗：上游 `freshness` 要求 `YYYY-MM-DDtoYYYY-MM-DD` 成对出现，单边日期使用 `1970-01-01` / 当天 UTC 补齐；
 *   若补齐后出现 `from > to`（如查询未来区间），上报 `brave_date_range`（多渠道跳过、单渠道预检失败）。
 * - 域名下推：以 `site:` 语法拼入 `q`，但受 Brave 400 字符查询上限约束，超长时自动放弃下推改由本地后筛。
 * - 空榜归一化：针对 `result_filter=news` 无命中时上游省略 `news` 区块的特殊信封，严格校验 `type === 'search'` 后归一化为 `[]`。
 */
import { computeCandidateCount, display, truncateSnippet } from '../search/filter.js';
import { decodeExtensionArgs, mergeProviderParams } from '../search/schema.js';
import {
  type Json,
  type JsonObject,
  type OptionSpec,
  PreflightError,
  type ProviderExtra,
  ResponseError,
  type WebProviderDescriptor,
} from '../search/types.js';
import {
  asRecord,
  asText,
  assertObjectBody,
  buildHeaders,
  endpointUrl,
  requireApiKey,
} from './helpers.js';
import { safeRequestId } from './safe-http.js';

const OPTIONS: readonly OptionSpec[] = [
  {
    flag: 'country',
    path: ['country'],
    kind: 'text',
    pattern: /^[A-Za-z]{2}$/u,
    patternHint: '必须为 2 位国家代码',
    help: '国家/地区代码（如 US, CN）',
  },
  {
    flag: 'search_lang',
    path: ['search_lang'],
    kind: 'text',
    help: '搜索语言代码（如 en, zh-hans）',
  },
  {
    flag: 'ui_lang',
    path: ['ui_lang'],
    kind: 'text',
    help: '界面语言代码',
  },
  {
    flag: 'safesearch',
    path: ['safesearch'],
    kind: 'enum',
    choices: ['off', 'moderate', 'strict'],
    help: '安全搜索过滤',
  },
  {
    flag: 'result_filter',
    path: ['result_filter'],
    kind: 'enum',
    choices: ['web', 'news'],
    help: '结果区块类型（单家可切换 news）',
    defaultHint: 'web',
  },
  {
    flag: 'offset',
    path: ['offset'],
    kind: 'int',
    min: 0,
    max: 9,
    help: '分页偏移量 (0-9)',
  },
];

const PROTECTED_PATHS = ['q', 'count', 'freshness'] as const;

/** 将包含域名拼成 Brave `site:` 查询子句；超过上游 400 字符上限时退回原查询交由本地后筛。 */
function braveSiteQuery(query: string, domains: readonly string[]): string {
  if (!domains.length) return query;
  const clause =
    domains.length === 1
      ? `site:${domains[0]}`
      : `(${domains.map((d) => `site:${d}`).join(' OR ')})`;
  const combined = `${query} ${clause}`;
  return combined.length <= 400 ? combined : query;
}

export type BraveExtra = ProviderExtra<
  'brave',
  {
    readonly country?: string;
    readonly search_lang?: string;
    readonly ui_lang?: string;
    readonly safesearch?: string;
    readonly result_filter?: string;
    readonly offset?: number;
  }
>;

export interface BraveParams extends JsonObject {
  readonly q: string;
  readonly count: number;
  readonly freshness?: string;
  readonly country?: string;
  readonly search_lang?: string;
  readonly ui_lang?: string;
  readonly safesearch?: string;
  readonly result_filter?: string;
  readonly offset?: number;
}

export const braveDescriptor: WebProviderDescriptor<'brave', BraveExtra, BraveParams> = {
  name: 'brave',
  kind: 'web',
  tier: 'B',
  fusionOrder: 5,
  requiredConfig: ['PLATYPUS_BRAVE_API_KEY'],
  options: OPTIONS,
  protectedPaths: PROTECTED_PATHS,
  summary: 'Brave Web Search (GET /res/v1/web/search)',
  platypusProviderDescription:
    'B 档需 Key 高性价比兜底（默认 RRF 1.0，需 PLATYPUS_BRAVE_API_KEY，性价比高/带免费或低价配额）。优势：独立爬虫索引、延迟低，通用网页与英文新闻线索强（单家可切 --result_filter news），支持 freshness 日期区间与 site: 域名下推。劣势：摘要较短，域名排除走本地后筛，单边日期受 1970-01-01/今天哨兵约束。',
  web: {
    capabilities: {
      coefficient: 1.0,
      transport: 'GET',
      count: 'mapped',
      dates: 'sentinel',
      include: 'siteQuery',
      exclude: 'local',
      pathPush: false,
      responseKinds: ['web', 'news'],
      requestId: 'safe',
    },
    patchScalarOnly: true,
    decode(tokens) {
      return decodeExtensionArgs<'brave', BraveExtra>('brave', OPTIONS, PROTECTED_PATHS, tokens);
    },
    plan(common, extra, coefficient, patch) {
      const time: Record<string, string> = {};
      if (common.dates.lower || common.dates.upper) {
        const from = common.dates.lower ?? '1970-01-01';
        const to = common.dates.upper ?? common.dates.today;
        if (from > to) {
          return {
            ready: false,
            issue: {
              kind: 'unsupportedRange',
              skipReason: 'brave_date_range',
              reason: 'Brave 单边日期超过哨兵范围（1970-01-01 / 今天 UTC）',
            },
          };
        }
        time.freshness = `${from}to${to}`;
      }

      const count = computeCandidateCount(common, false);
      const domains = common.domains.site ? [common.domains.site.host] : common.domains.include;
      const defaults: JsonObject = { result_filter: 'web' };
      const generated: Record<string, Json> = {
        ...time,
        q: braveSiteQuery(common.query, domains),
        count,
      };

      const params = mergeProviderParams(
        'brave',
        OPTIONS,
        defaults,
        generated,
        extra,
        patch,
      ) as BraveParams;
      if (params.result_filter !== 'web' && params.result_filter !== 'news') {
        throw new PreflightError('Brave result_filter 仅支持 web 或 news');
      }
      const responseKind = params.result_filter;
      return {
        ready: true,
        plan: {
          provider: 'brave',
          params,
          count,
          coefficient,
          time,
          dateCheck: 'none',
          filters: common,
          responseKind,
        },
      };
    },
    buildRequest(plan, ctx) {
      const apiKey = requireApiKey(ctx.getConfig, 'PLATYPUS_BRAVE_API_KEY');
      const headers = buildHeaders(
        { Accept: 'application/json', 'X-Subscription-Token': apiKey },
        'PLATYPUS_BRAVE_API_KEY',
      );
      const url = new URL(
        endpointUrl(
          ctx.getConfig('PLATYPUS_BRAVE_BASE_URL'),
          'https://api.search.brave.com',
          '/res/v1/web/search',
        ),
      );
      for (const [name, value] of Object.entries(plan.params)) {
        url.searchParams.set(name, typeof value === 'string' ? value : JSON.stringify(value));
      }
      return [
        url.toString(),
        {
          method: 'GET',
          headers,
          signal: ctx.signal,
        },
      ];
    },
    extractRows(raw, plan) {
      const root = assertObjectBody(raw.body, raw.safeRequestId);
      if (root.error) {
        throw new ResponseError('upstream_error', undefined, {
          requestId: safeRequestId(root.request_id) ?? raw.safeRequestId,
        });
      }
      const block = plan.responseKind === 'news' ? 'news' : 'web';
      const list = asRecord(root[block]).results;
      const queryObj = asRecord(root.query);
      if (root[block] === undefined) {
        if (plan.responseKind === 'news') {
          // Brave 在 result_filter=news 且无新闻命中时，仍返回 HTTP 200 { type: "search", query: { ... } }
          // 并省略 news 区块，同时 query.more_results_available 可能反映全网结果而为 true。
          // 仅合法搜索信封可归一化为空榜，避免缺失或错误 type 在 more_results_available=false 时误判成功。
          if (root.type === 'search' && Object.keys(queryObj).length > 0) {
            return [];
          }
        } else if (queryObj.more_results_available === false) {
          return [];
        }
      }
      if (!Array.isArray(list)) {
        throw new ResponseError('invalid_response', 'missing results array', {
          requestId: safeRequestId(root.request_id) ?? raw.safeRequestId,
        });
      }
      return list;
    },
    mapHit(row, maxChars) {
      const cleanDesc = display(asText(row.description).replace(/<\/?[a-z][^<>]*>/giu, ''));
      const { snippet, truncated } = truncateSnippet(cleanDesc, maxChars);
      return {
        title: display(asText(row.title)) || null,
        snippet,
        truncated,
        published_at: asText(row.page_age) || null,
      };
    },
  },
};
