/**
 * @module providers/epochal
 * Epochal Live Search 统一网页搜索适配器（A 档需 Key 主力，POST `/v1/search`）。
 * 关键适配策略：
 * - 默认 `include_text: false` 控费，并支持将 `[1, 10000]` 范围内的 `snippetMaxChars` 下推为 `max_snippet_characters`。
 * - 同时支持多域包含与排除下推；下推前先从 `domains` 中剔除被 `exclude_domains` 覆盖的域名，避免上游冲突报错。
 */
import {
  computeCandidateCount,
  display,
  matchesDomain,
  truncateSnippet,
} from '../search/filter.js';
import { decodeExtensionArgs, mergeProviderParams } from '../search/schema.js';
import type {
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
    flag: 'languages',
    path: ['languages'],
    kind: 'text',
    many: true,
    maxItems: 8,
    help: '语言代码过滤（最多 8 项，重复传参）',
  },
  {
    flag: 'location',
    path: ['location'],
    kind: 'text',
    help: '地区代码（如 CN, US）',
  },
  {
    flag: 'categories',
    path: ['categories'],
    kind: 'enum',
    many: true,
    maxItems: 7,
    choices: ['news', 'finance', 'legal', 'publications', 'companies', 'people', 'maps'],
    help: '内容分类（最多 7 项，重复传参）',
  },
  {
    flag: 'include_text',
    path: ['include_text'],
    kind: 'bool',
    help: '是否抓取全文（默认 false）',
    defaultHint: 'false',
  },
];

const PROTECTED_PATHS = [
  'query',
  'num_results',
  'domains',
  'exclude_domains',
  'published_after',
  'published_before',
  'max_snippet_characters',
] as const;

export type EpochalExtra = ProviderExtra<
  'epochal',
  {
    readonly languages?: readonly string[];
    readonly location?: string;
    readonly categories?: readonly string[];
    readonly include_text?: boolean;
  }
>;

export interface EpochalParams extends JsonObject {
  readonly query: string;
  readonly num_results: number;
  readonly languages?: readonly string[];
  readonly location?: string;
  readonly categories?: readonly string[];
  readonly include_text?: boolean;
  readonly max_snippet_characters?: number;
  readonly domains?: readonly string[];
  readonly exclude_domains?: readonly string[];
  readonly published_after?: string;
  readonly published_before?: string;
}

export const epochalDescriptor: WebProviderDescriptor<'epochal', EpochalExtra, EpochalParams> = {
  name: 'epochal',
  kind: 'web',
  tier: 'A',
  fusionOrder: 3,
  requiredConfig: ['PLATYPUS_EPOCHAL_API_KEY'],
  options: OPTIONS,
  protectedPaths: PROTECTED_PATHS,
  summary: 'Epochal Live Search (POST /v1/search)',
  platypusProviderDescription:
    'A 档需 Key 高质量主力（默认 RRF 1.5，付费/需 PLATYPUS_EPOCHAL_API_KEY）。优势：一手权威来源、中文政策与 7 类垂直筛选能力强，原生支持多域包含/排除与双边秒级日期，默认 include_text=false 控费。劣势：付费额度较紧，开启全文抓取会显著增加成本。',
  web: {
    capabilities: {
      coefficient: 1.5,
      transport: 'POST',
      count: 'mapped',
      dates: 'bounds',
      include: 'many',
      exclude: 'push',
      pathPush: false,
      responseKinds: ['results'],
      requestId: 'safe',
    },
    decode(tokens) {
      return decodeExtensionArgs<'epochal', EpochalExtra>(
        'epochal',
        OPTIONS,
        PROTECTED_PATHS,
        tokens,
      );
    },
    plan(common, extra, coefficient, patch) {
      const count = computeCandidateCount(common, false);
      const time: Record<string, string> = {};
      if (common.dates.lower) time.published_after = `${common.dates.lower}T00:00:00Z`;
      if (common.dates.upper) time.published_before = `${common.dates.upper}T23:59:59Z`;

      const domains = common.domains.site ? [common.domains.site.host] : common.domains.include;
      const defaults: Record<string, Json> = { include_text: false };
      if (common.snippetMaxChars >= 1 && common.snippetMaxChars <= 10000) {
        defaults.max_snippet_characters = common.snippetMaxChars;
      }
      const generated: Record<string, Json> = {
        ...time,
        query: common.query,
        num_results: count,
      };
      if (domains.length) {
        // 预先过滤已被 exclude_domains 命中的包含域名，防止同时下推矛盾规则导致上游 400。
        const effectiveDomains = domains.filter((d) => !matchesDomain(d, common.domains.exclude));
        if (!effectiveDomains.length) {
          return {
            ready: false,
            issue: {
              kind: 'input',
              reason: '域名或站点路径条件互斥',
            },
          };
        }
        generated.domains = effectiveDomains;
      }
      if (common.domains.exclude.length) generated.exclude_domains = [...common.domains.exclude];

      const params = mergeProviderParams(
        'epochal',
        OPTIONS,
        defaults,
        generated,
        extra,
        patch,
      ) as EpochalParams;
      return {
        ready: true,
        plan: {
          provider: 'epochal',
          params,
          count,
          coefficient,
          time,
          dateCheck: 'none',
          filters: common,
          responseKind: 'results',
        },
      };
    },
    buildRequest(plan, ctx) {
      const apiKey = requireApiKey(ctx.getConfig, 'PLATYPUS_EPOCHAL_API_KEY');
      const headers = buildHeaders(
        { 'Content-Type': 'application/json', 'x-api-key': apiKey },
        'PLATYPUS_EPOCHAL_API_KEY',
      );
      return [
        endpointUrl(
          ctx.getConfig('PLATYPUS_EPOCHAL_BASE_URL'),
          'https://api.epochal.com',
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
