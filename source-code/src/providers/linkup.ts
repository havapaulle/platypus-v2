/**
 * @module providers/linkup
 * Linkup Search API 统一网页搜索适配器（B 档备选，POST `/v1/search`）。
 * 关键适配策略：
 * - 严格日期下界（`dates: 'strictPair'`）：上游拒绝 `<= 1970-01-01` 的日期，触限时返回 `linkup_date_range`。
 * - 同日窗口补偿：上游要求 `fromDate < toDate`（不支持同日相等），因此同日查询仅下推 `toDate` 并启用 `exactDay` 本地精筛。
 */
import { computeCandidateCount, display, truncateSnippet } from '../search/filter.js';
import { decodeExtensionArgs, mergeProviderParams } from '../search/schema.js';
import type {
  AuditTime,
  Json,
  JsonObject,
  OptionSpec,
  ProviderExtra,
  WebProviderDescriptor,
} from '../search/types.js';
import {
  asText,
  buildHeaders,
  endpointUrl,
  extractResultsArray,
  requireApiKey,
} from './helpers.js';

const OPTIONS: readonly OptionSpec[] = [
  {
    flag: 'depth',
    path: ['depth'],
    kind: 'enum',
    choices: ['flash', 'fast', 'standard', 'deep'],
    help: '检索深度（deep 费用较高，仅单家可用）',
    defaultHint: 'standard',
  },
  {
    flag: 'includeImages',
    path: ['includeImages'],
    kind: 'bool',
    help: '是否包含图片结果',
  },
];

const PROTECTED_PATHS = [
  'q',
  'maxResults',
  'outputType',
  'includeDomains',
  'excludeDomains',
  'fromDate',
  'toDate',
] as const;

export type LinkupExtra = ProviderExtra<
  'linkup',
  {
    readonly depth?: string;
    readonly includeImages?: boolean;
  }
>;

export interface LinkupParams extends JsonObject {
  readonly q: string;
  readonly maxResults: number;
  readonly outputType: string;
  readonly depth?: string;
  readonly includeImages?: boolean;
  readonly includeDomains?: readonly string[];
  readonly excludeDomains?: readonly string[];
  readonly fromDate?: string;
  readonly toDate?: string;
}

export const linkupDescriptor: WebProviderDescriptor<'linkup', LinkupExtra, LinkupParams> = {
  name: 'linkup',
  kind: 'web',
  tier: 'B',
  fusionOrder: 10,
  requiredConfig: ['PLATYPUS_LINKUP_API_KEY'],
  options: OPTIONS,
  protectedPaths: PROTECTED_PATHS,
  summary: 'Linkup Search API (POST /v1/search)',
  platypusProviderDescription:
    'B 档需 Key 高性价比备选（默认 RRF 0.5，需 PLATYPUS_LINKUP_API_KEY）。优势：额度尚可，默认 depth=standard + searchResults，原生支持多域包含/排除与日期筛选（同日自动本地精筛）。劣势：质量约 70 分档，中文覆盖偏弱且偶见内容农场，deep 档费用较高，日期须晚于 1970-01-01。',
  web: {
    capabilities: {
      coefficient: 0.5,
      transport: 'POST',
      count: 'mapped',
      dates: 'strictPair',
      include: 'many',
      exclude: 'push',
      pathPush: false,
      responseKinds: ['searchResults'],
      requestId: 'safe',
    },
    decode(tokens) {
      return decodeExtensionArgs<'linkup', LinkupExtra>('linkup', OPTIONS, PROTECTED_PATHS, tokens);
    },
    plan(common, extra, coefficient, patch) {
      const { lower, upper } = common.dates;
      if ((lower && lower <= '1970-01-01') || (upper && upper <= '1970-01-01')) {
        return {
          ready: false,
          issue: {
            kind: 'unsupportedRange',
            skipReason: 'linkup_date_range',
            reason: 'Linkup 日期必须晚于 1970-01-01',
          },
        };
      }
      const sameDay = Boolean(lower && upper && lower === upper);
      const time: Record<string, string> = {};
      if (sameDay && upper) {
        // Linkup 要求 fromDate 严格早于 toDate，同日窗口只下推 toDate 并本地精筛。
        time.toDate = upper;
      } else {
        if (lower) time.fromDate = lower;
        if (upper) time.toDate = upper;
      }

      const count = computeCandidateCount(common, sameDay);
      const domains = common.domains.site ? [common.domains.site.host] : common.domains.include;
      const defaults: JsonObject = {
        depth: 'standard',
        outputType: 'searchResults',
      };
      const generated: Record<string, Json> = {
        ...time,
        q: common.query,
        maxResults: count,
      };
      if (domains.length) generated.includeDomains = [...domains];
      if (common.domains.exclude.length) generated.excludeDomains = [...common.domains.exclude];

      const params = mergeProviderParams(
        'linkup',
        OPTIONS,
        defaults,
        generated,
        extra,
        patch,
      ) as LinkupParams;
      const auditTime: AuditTime = sameDay && upper ? { toDate: upper, single_day: 'local' } : time;
      return {
        ready: true,
        plan: {
          provider: 'linkup',
          params,
          count,
          coefficient,
          time: auditTime,
          dateCheck: sameDay ? 'exactDay' : 'none',
          filters: common,
          responseKind: 'searchResults',
        },
      };
    },
    buildRequest(plan, ctx) {
      const apiKey = requireApiKey(ctx.getConfig, 'PLATYPUS_LINKUP_API_KEY');
      const headers = buildHeaders(
        { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
        'PLATYPUS_LINKUP_API_KEY',
      );
      return [
        endpointUrl(
          ctx.getConfig('PLATYPUS_LINKUP_BASE_URL'),
          'https://api.linkup.so',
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
      return extractResultsArray(raw.body, raw.safeRequestId);
    },
    mapHit(row, maxChars) {
      const { snippet, truncated } = truncateSnippet(asText(row.content), maxChars);
      return {
        title: display(asText(row.name)) || null,
        snippet,
        truncated,
        published_at: asText(row.publishedAt) || null,
      };
    },
  },
};
