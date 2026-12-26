/**
 * @module providers/anysearch
 * AnySearch 统一网页搜索适配器（B 档低权重补充源，POST `/v1/search`）。
 * 关键适配策略：
 * - 上游无原生域名/日期下推参数，日期交由本地 `utcDay` 复核、域名交由本地后筛。
 * - `requestId: 'alwaysSafe'`：排障高度依赖网关 `request_id`，失败时始终附带 `request_id`（缺失时填 `unknown`）。
 * - 响应采用信封格式 `{ code, data: { results } }`，仅 `code === 0` 视为业务成功。
 */
import { computeCandidateCount, display, truncateSnippet } from '../search/filter.js';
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
    flag: 'zone',
    path: ['zone'],
    kind: 'enum',
    choices: ['cn', 'intl'],
    help: '检索区域（cn 或 intl）',
  },
  {
    flag: 'language',
    path: ['language'],
    kind: 'text',
    help: '语言代码（如 zh-CN, en-US）',
  },
  {
    flag: 'format',
    path: ['format'],
    kind: 'enum',
    choices: ['json', 'markdown'],
    help: '返回正文格式',
    defaultHint: 'markdown',
  },
  {
    flag: 'tag',
    path: ['tag'],
    kind: 'text',
    pattern: /^[^.\s]+\.[^.\s]+$/u,
    patternHint: '必须为完整的 domain.sub_domain 标签',
    help: '垂直搜索标签',
  },
];

const PROTECTED_PATHS = ['query', 'max_results'] as const;

export type AnySearchExtra = ProviderExtra<
  'anysearch',
  {
    readonly zone?: string;
    readonly language?: string;
    readonly format?: string;
    readonly tag?: string;
  }
>;

export interface AnySearchParams extends JsonObject {
  readonly query: string;
  readonly max_results: number;
  readonly zone?: string;
  readonly language?: string;
  readonly format?: string;
  readonly tag?: string;
}

export const anysearchDescriptor: WebProviderDescriptor<
  'anysearch',
  AnySearchExtra,
  AnySearchParams
> = {
  name: 'anysearch',
  kind: 'web',
  tier: 'B',
  fusionOrder: 7,
  requiredConfig: ['PLATYPUS_ANYSEARCH_API_KEY'],
  options: OPTIONS,
  protectedPaths: PROTECTED_PATHS,
  summary: 'AnySearch Web Search (POST /v1/search)',
  platypusProviderDescription:
    'B 档需 Key 高性价比补充源（默认 RRF 0.5，需 PLATYPUS_ANYSEARCH_API_KEY）。优势：低成本通用与垂直搜索网关，适合多渠道融合时低权重补充长尾链接，默认 format=markdown。劣势：域名与日期均无原生下推，全部依赖本地后筛，单家精度较弱。',
  web: {
    capabilities: {
      coefficient: 0.5,
      transport: 'POST',
      count: 'mapped',
      dates: 'local',
      include: 'none',
      exclude: 'local',
      pathPush: false,
      responseKinds: ['data.results'],
      requestId: 'alwaysSafe',
    },
    decode(tokens) {
      return decodeExtensionArgs<'anysearch', AnySearchExtra>(
        'anysearch',
        OPTIONS,
        PROTECTED_PATHS,
        tokens,
      );
    },
    plan(common, extra, coefficient, patch) {
      const hasDates = Boolean(common.dates.lower || common.dates.upper);
      const count = computeCandidateCount(common, hasDates);
      const defaults: JsonObject = { format: 'markdown' };
      const generated: Record<string, Json> = {
        query: common.query,
        max_results: count,
      };
      const params = mergeProviderParams(
        'anysearch',
        OPTIONS,
        defaults,
        generated,
        extra,
        patch,
      ) as AnySearchParams;
      return {
        ready: true,
        plan: {
          provider: 'anysearch',
          params,
          count,
          coefficient,
          time: hasDates ? 'local' : {},
          dateCheck: hasDates ? 'utcDay' : 'none',
          filters: common,
          responseKind: 'data.results',
        },
      };
    },
    buildRequest(plan, ctx) {
      const apiKey = requireApiKey(ctx.getConfig, 'PLATYPUS_ANYSEARCH_API_KEY');
      const headers = buildHeaders(
        { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
        'PLATYPUS_ANYSEARCH_API_KEY',
      );
      return [
        endpointUrl(
          ctx.getConfig('PLATYPUS_ANYSEARCH_BASE_URL'),
          'https://api.anysearch.com',
          '/v1/search',
        ),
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
      const reqId = safeRequestId(root.request_id) ?? raw.safeRequestId;
      if (root.code !== 0) {
        // AnySearch 业务错误仍常返回 HTTP 200 并通过非零 code 表达，需显式识别为 upstream_error。
        const code =
          typeof root.code === 'number' && Number.isFinite(root.code) ? root.code : undefined;
        throw new ResponseError('upstream_error', undefined, { code, requestId: reqId });
      }
      if (root.error) {
        throw new ResponseError('upstream_error', undefined, { requestId: reqId });
      }
      const list = asRecord(root.data).results;
      if (!Array.isArray(list)) {
        throw new ResponseError('invalid_response', 'missing results array', { requestId: reqId });
      }
      return list;
    },
    mapHit(row, maxChars) {
      const { snippet, truncated } = truncateSnippet(asText(row.snippet), maxChars);
      return {
        title: display(asText(row.title)) || null,
        snippet,
        truncated,
        published_at: asText(row.published_at) || null,
      };
    },
  },
};
