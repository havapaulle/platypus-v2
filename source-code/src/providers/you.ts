/**
 * @module providers/you
 * You.com Web Search 统一网页搜索适配器（B 档高性价比，POST `/v1/search`）。
 * 关键适配策略：
 * - 成对日期下推（`dates: 'pairOnly'`）：仅同时提供 `lower` 与 `upper` 时下推 `freshness`，单边日期走本地 `calendarDay` 复核。
 * - 域名互斥下推（`exclude: 'exclusive'`）：上游禁止同传 `include_domains` 与 `exclude_domains`，同存时优先下推包含域，排除域本地后筛。
 * - 中文自动语言提示：查询含汉字时默认附带 `language: 'ZH-HANS'` 提升中文相关性（单家可由专属 `--language` 覆盖）。
 */
import { computeCandidateCount, display, truncateSnippet } from '../search/filter.js';
import { decodeExtensionArgs, mergeProviderParams } from '../search/schema.js';
import {
  type AuditTime,
  type Json,
  type JsonObject,
  type OptionSpec,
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
    help: '国家/地区代码（如 CN, US）',
  },
  {
    flag: 'language',
    path: ['language'],
    kind: 'text',
    help: '语言代码（汉字查询默认 ZH-HANS）',
  },
  {
    flag: 'safesearch',
    path: ['safesearch'],
    kind: 'enum',
    choices: ['off', 'moderate', 'strict'],
    help: '安全搜索过滤',
  },
  {
    flag: 'extraction.extraction_mode',
    path: ['extraction', 'extraction_mode'],
    kind: 'enum',
    choices: ['highlights', 'full'],
    help: '片段提取模式',
    defaultHint: 'highlights',
  },
];

const PROTECTED_PATHS = [
  'query',
  'count',
  'freshness',
  'include_domains',
  'exclude_domains',
] as const;

export type YouExtra = ProviderExtra<
  'you',
  {
    readonly country?: string;
    readonly language?: string;
    readonly safesearch?: string;
    readonly 'extraction.extraction_mode'?: string;
  }
>;

export interface YouParams extends JsonObject {
  readonly query: string;
  readonly count: number;
  readonly freshness?: string;
  readonly country?: string;
  readonly language?: string;
  readonly safesearch?: string;
  readonly include_domains?: readonly string[];
  readonly exclude_domains?: readonly string[];
  readonly extraction?: JsonObject;
}

export const youDescriptor: WebProviderDescriptor<'you', YouExtra, YouParams> = {
  name: 'you',
  kind: 'web',
  tier: 'B',
  fusionOrder: 8,
  requiredConfig: ['PLATYPUS_YOU_API_KEY'],
  options: OPTIONS,
  protectedPaths: PROTECTED_PATHS,
  summary: 'You.com Web Search (POST /v1/search)',
  platypusProviderDescription:
    'B 档需 Key 高性价比兜底（默认 RRF 0.8，需 PLATYPUS_YOU_API_KEY）。优势：响应延迟低，新闻与双边日期区间表现好，汉字查询自动附加 language=ZH-HANS 提升中文相关性，默认返回 highlights 摘录。劣势：单边日期走本地复核，包含与排除域名互斥（同存只推包含）。',
  web: {
    capabilities: {
      coefficient: 0.8,
      transport: 'POST',
      count: 'mapped',
      dates: 'pairOnly',
      include: 'many',
      exclude: 'exclusive',
      pathPush: false,
      responseKinds: ['results.web'],
      requestId: 'safe',
    },
    decode(tokens) {
      return decodeExtensionArgs<'you', YouExtra>('you', OPTIONS, PROTECTED_PATHS, tokens);
    },
    plan(common, extra, coefficient, patch) {
      const hasBothDates = Boolean(common.dates.lower && common.dates.upper);
      const hasAnyDate = Boolean(common.dates.lower || common.dates.upper);
      const localTime = hasAnyDate && !hasBothDates;
      const count = computeCandidateCount(common, localTime);

      const time: Record<string, string> = {};
      if (hasBothDates) {
        time.freshness = `${common.dates.lower}to${common.dates.upper}`;
      }

      const domains = common.domains.site ? [common.domains.site.host] : common.domains.include;
      const defaults: Record<string, Json> = {
        extraction: { extraction_mode: 'highlights' },
      };
      if (/[\p{Script=Han}]/u.test(common.query)) {
        // 实测 You.com 对纯汉字查询默认偏英文结果，自动附加 ZH-HANS 可显著改善中文命中质量。
        defaults.language = 'ZH-HANS';
      }

      const generated: Record<string, Json> = {
        ...time,
        query: common.query,
        count,
      };
      // You.com include_domains 与 exclude_domains 互斥，同存时只下推 include_domains，排除本地处理。
      if (domains.length) generated.include_domains = [...domains];
      else if (common.domains.exclude.length)
        generated.exclude_domains = [...common.domains.exclude];

      const params = mergeProviderParams(
        'you',
        OPTIONS,
        defaults,
        generated,
        extra,
        patch,
      ) as YouParams;
      const auditTime: AuditTime = localTime ? 'local' : time;
      return {
        ready: true,
        plan: {
          provider: 'you',
          params,
          count,
          coefficient,
          time: auditTime,
          dateCheck: localTime ? 'calendarDay' : 'none',
          filters: common,
          responseKind: 'results.web',
        },
      };
    },
    buildRequest(plan, ctx) {
      const apiKey = requireApiKey(ctx.getConfig, 'PLATYPUS_YOU_API_KEY');
      const headers = buildHeaders(
        { 'Content-Type': 'application/json', 'X-API-Key': apiKey },
        'PLATYPUS_YOU_API_KEY',
      );
      return [
        endpointUrl(ctx.getConfig('PLATYPUS_YOU_BASE_URL'), 'https://ydc-index.io', '/v1/search'),
        {
          method: 'POST',
          headers,
          body: JSON.stringify(plan.params),
          signal: ctx.signal,
        },
      ];
    },
    extractRows(raw) {
      const root = assertObjectBody(raw.body, raw.safeRequestId);
      if (root.error) {
        throw new ResponseError('upstream_error', undefined, {
          requestId: safeRequestId(root.request_id) ?? raw.safeRequestId,
        });
      }
      const list = asRecord(root.results).web;
      if (!Array.isArray(list)) {
        throw new ResponseError('invalid_response', 'missing results array', {
          requestId: safeRequestId(root.request_id) ?? raw.safeRequestId,
        });
      }
      return list;
    },
    mapHit(row, maxChars) {
      const contents = asRecord(row.contents);
      const highlights = Array.isArray(contents.highlights)
        ? contents.highlights.map(asText).filter(Boolean).join('\n\n')
        : '';
      const snippets = Array.isArray(row.snippets)
        ? row.snippets.map(asText).filter(Boolean).join(' … ')
        : '';
      const rawSnippet = highlights || snippets || asText(row.description);
      const { snippet, truncated } = truncateSnippet(rawSnippet, maxChars);
      return {
        title: display(asText(row.title)) || null,
        snippet,
        truncated,
        published_at: asText(row.page_age) || null,
      };
    },
  },
};
