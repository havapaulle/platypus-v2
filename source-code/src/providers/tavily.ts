/**
 * @module providers/tavily
 * Tavily Search API 统一网页搜索适配器（B 档高性价比，POST `/search`）。
 * 关键适配策略：
 * - 日期排他转换：上游 `start_date`/`end_date` 实测为开区间（排他边界），
 *   因此下界 `lower` 平移 -1 天、上界 `upper` 平移 +1 天，并显式设置 `filter_by_published_date: true` 以对齐闭区间语义。
 * - 互斥预检：`--days` 仅限 `--topic news`，且 `--days`/`--time_range` 均禁止与公共绝对日期混用。
 */
import { shiftDay } from '../search/date.js';
import { computeCandidateCount, display, truncateSnippet } from '../search/filter.js';
import { decodeExtensionArgs, mergeProviderParams } from '../search/schema.js';
import {
  type Json,
  type JsonObject,
  type OptionSpec,
  PreflightError,
  type ProviderExtra,
  type WebProviderDescriptor,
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
    flag: 'search_depth',
    path: ['search_depth'],
    kind: 'enum',
    choices: ['basic', 'advanced'],
    help: '检索深度（advanced 消耗双倍额度，仅单家可用）',
    defaultHint: 'basic',
  },
  {
    flag: 'topic',
    path: ['topic'],
    kind: 'enum',
    choices: ['general', 'news', 'finance'],
    help: '检索主题',
    defaultHint: 'general',
  },
  {
    flag: 'days',
    path: ['days'],
    kind: 'int',
    min: 1,
    help: '仅 news 主题有效的最近天数（不能与公共日期混用）',
  },
  {
    flag: 'time_range',
    path: ['time_range'],
    kind: 'enum',
    choices: ['day', 'week', 'month', 'year', 'd', 'w', 'm', 'y'],
    help: '相对时间范围（不能与公共日期混用）',
  },
  {
    flag: 'country',
    path: ['country'],
    kind: 'text',
    help: '国家/地区优先',
  },
  {
    flag: 'include_raw_content',
    path: ['include_raw_content'],
    kind: 'bool',
    help: '是否返回原始网页内容',
  },
];

const PROTECTED_PATHS = [
  'query',
  'max_results',
  'include_domains',
  'exclude_domains',
  'start_date',
  'end_date',
  'filter_by_published_date',
] as const;

export type TavilyExtra = ProviderExtra<
  'tavily',
  {
    readonly search_depth?: string;
    readonly topic?: string;
    readonly days?: number;
    readonly time_range?: string;
    readonly country?: string;
    readonly include_raw_content?: boolean;
  }
>;

export interface TavilyParams extends JsonObject {
  readonly query: string;
  readonly max_results: number;
  readonly search_depth?: string;
  readonly topic?: string;
  readonly days?: number;
  readonly time_range?: string;
  readonly country?: string;
  readonly include_raw_content?: boolean;
  readonly include_domains?: readonly string[];
  readonly start_date?: string;
  readonly end_date?: string;
  readonly filter_by_published_date?: boolean;
}

export const tavilyDescriptor: WebProviderDescriptor<'tavily', TavilyExtra, TavilyParams> = {
  name: 'tavily',
  kind: 'web',
  tier: 'B',
  fusionOrder: 6,
  requiredConfig: ['PLATYPUS_TAVILY_API_KEY'],
  options: OPTIONS,
  protectedPaths: PROTECTED_PATHS,
  summary: 'Tavily Search API (POST /search)',
  platypusProviderDescription:
    'B 档需 Key 高性价比兜底（默认 RRF 1.0，需 PLATYPUS_TAVILY_API_KEY，月度免费/低价额度友好）。优势：面向 AI 优化的结构化摘要稳定，默认 search_depth=basic，原生支持多域包含与双边日期筛选。劣势：质量略逊 A 档主力，advanced 模式消耗双倍额度，排除域名仅本地后筛。',
  web: {
    capabilities: {
      coefficient: 1.0,
      transport: 'POST',
      count: 'mapped',
      dates: 'bounds',
      include: 'many',
      exclude: 'local',
      pathPush: false,
      responseKinds: ['results'],
      requestId: 'safe',
    },
    decode(tokens) {
      return decodeExtensionArgs<'tavily', TavilyExtra>('tavily', OPTIONS, PROTECTED_PATHS, tokens);
    },
    plan(common, extra, coefficient, patch) {
      const time: Record<string, string | boolean> = {};
      if (common.dates.lower || common.dates.upper) {
        if (common.dates.lower) {
          // Tavily start_date 为开区间下界，需前移 1 天才能包含 lower 当天。
          const exclusiveLower = shiftDay(common.dates.lower, -1);
          if (!exclusiveLower) {
            return {
              ready: false,
              issue: {
                kind: 'unsupportedRange',
                skipReason: 'date_range_unrepresentable',
                reason: 'Tavily 起始日期无法转换为前一日排他下界',
              },
            };
          }
          time.start_date = exclusiveLower;
        }
        if (common.dates.upper) {
          const exclusiveUpper = shiftDay(common.dates.upper, 1);
          if (!exclusiveUpper) {
            return {
              ready: false,
              issue: {
                kind: 'unsupportedRange',
                skipReason: 'date_range_unrepresentable',
                reason: 'Tavily 结束日期无法转换为次日排他上界',
              },
            };
          }
          time.end_date = exclusiveUpper;
        }
        time.filter_by_published_date = true;
      }

      const count = computeCandidateCount(common, false);
      const domains = common.domains.site ? [common.domains.site.host] : common.domains.include;
      const defaults: JsonObject = { search_depth: 'basic' };
      const generated: Record<string, Json> = {
        ...time,
        query: common.query,
        max_results: count,
      };
      if (domains.length) generated.include_domains = [...domains];

      const params = mergeProviderParams(
        'tavily',
        OPTIONS,
        defaults,
        generated,
        extra,
        patch,
      ) as TavilyParams;
      if (params.days !== undefined && params.topic !== 'news') {
        throw new PreflightError('--days 仅在 --topic news 时有效');
      }
      if (
        (params.days !== undefined || params.time_range !== undefined) &&
        (common.dates.lower || common.dates.upper)
      ) {
        throw new PreflightError('--days / --time_range 不能与公共日期参数混用');
      }
      return {
        ready: true,
        plan: {
          provider: 'tavily',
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
      const apiKey = requireApiKey(ctx.getConfig, 'PLATYPUS_TAVILY_API_KEY');
      const headers = buildHeaders(
        { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
        'PLATYPUS_TAVILY_API_KEY',
      );
      return [
        endpointUrl(ctx.getConfig('PLATYPUS_TAVILY_BASE_URL'), 'https://api.tavily.com'),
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
        title: display(asText(row.title)) || null,
        snippet,
        truncated,
        published_at: asText(row.published_date) || null,
      };
    },
  },
};
