/**
 * @module providers/tinyfish
 * TinyFish TinySearch 统一网页搜索适配器（B 档备选，GET `/`）。
 * 关键适配策略：
 * - 无原生返回条数参数（`count: 'local'`），由融合/截断层按 `limit` 本地裁剪。
 * - 域名下推采用逗号拼接 CSV，且总长受 1000 字符上限保护，超长时退回本地后筛防止 URL 过长被上游拒绝。
 * - 预检拦截上游约束：`recency_minutes` 与 `domain_type=research_paper` 均不支持与公共绝对日期混用。
 */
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
    flag: 'language',
    path: ['language'],
    kind: 'text',
    help: '语言代码（如 zh, en）',
  },
  {
    flag: 'location',
    path: ['location'],
    kind: 'text',
    help: '地区代码（如 CN, US）',
  },
  {
    flag: 'page',
    path: ['page'],
    kind: 'int',
    min: 0,
    max: 10,
    help: '页码 (0-10)',
  },
  {
    flag: 'domain_type',
    path: ['domain_type'],
    kind: 'enum',
    choices: ['news', 'research_paper'],
    help: '垂直类型（research_paper 不能与公共日期同用）',
  },
  {
    flag: 'recency_minutes',
    path: ['recency_minutes'],
    kind: 'int',
    min: 1,
    help: '最近分钟数（不能与公共日期同用）',
  },
  {
    flag: 'purpose',
    path: ['purpose'],
    kind: 'text',
    help: '检索目的说明',
  },
];

const PROTECTED_PATHS = [
  'query',
  'include_domains',
  'exclude_domains',
  'after_date',
  'before_date',
] as const;

export type TinyFishExtra = ProviderExtra<
  'tinyfish',
  {
    readonly language?: string;
    readonly location?: string;
    readonly page?: number;
    readonly domain_type?: string;
    readonly recency_minutes?: number;
    readonly purpose?: string;
  }
>;

export interface TinyFishParams extends JsonObject {
  readonly query: string;
  readonly language?: string;
  readonly location?: string;
  readonly page?: number;
  readonly domain_type?: string;
  readonly recency_minutes?: number;
  readonly purpose?: string;
  readonly include_domains?: string;
  readonly exclude_domains?: string;
  readonly after_date?: string;
  readonly before_date?: string;
}

export const tinyfishDescriptor: WebProviderDescriptor<'tinyfish', TinyFishExtra, TinyFishParams> =
  {
    name: 'tinyfish',
    kind: 'web',
    tier: 'B',
    fusionOrder: 9,
    requiredConfig: ['PLATYPUS_TINYFISH_API_KEY'],
    options: OPTIONS,
    protectedPaths: PROTECTED_PATHS,
    summary: 'TinyFish TinySearch (GET /)',
    platypusProviderDescription:
      'B 档需 Key 高性价比备选（默认 RRF 0.5，需 PLATYPUS_TINYFISH_API_KEY）。优势：额度尚可，原生支持双边日期与 CSV 域名包含/排除。劣势：质量约 70 分档，摘要偏短、延迟偏高，无原生条数参数（本地截断），条款含竞品用途限制。',
    web: {
      capabilities: {
        coefficient: 0.5,
        transport: 'GET',
        count: 'local',
        dates: 'bounds',
        include: 'csv',
        exclude: 'csv',
        pathPush: false,
        responseKinds: ['results'],
        requestId: 'safe',
      },
      patchScalarOnly: true,
      decode(tokens) {
        return decodeExtensionArgs<'tinyfish', TinyFishExtra>(
          'tinyfish',
          OPTIONS,
          PROTECTED_PATHS,
          tokens,
        );
      },
      plan(common, extra, coefficient, patch) {
        const hasDates = Boolean(common.dates.lower || common.dates.upper);
        const time: Record<string, string> = {};
        if (common.dates.lower) time.after_date = common.dates.lower;
        if (common.dates.upper) time.before_date = common.dates.upper;

        const count = computeCandidateCount(common, false);
        const domains = common.domains.site ? [common.domains.site.host] : common.domains.include;
        const generated: Record<string, Json> = {
          ...time,
          query: common.query,
        };
        const includeCsv = domains.join(',');
        const excludeCsv = common.domains.exclude.join(',');
        // GET 查询串长度受限，域名 CSV 总长超过 1000 字符时放弃下推，改由本地后筛兜底。
        if (includeCsv.length + excludeCsv.length <= 1000) {
          if (includeCsv) generated.include_domains = includeCsv;
          if (excludeCsv) generated.exclude_domains = excludeCsv;
        }

        const params = mergeProviderParams(
          'tinyfish',
          OPTIONS,
          {},
          generated,
          extra,
          patch,
        ) as TinyFishParams;
        if (hasDates && params.recency_minutes !== undefined) {
          throw new PreflightError('--recency_minutes 不能与公共日期参数同用');
        }
        if (hasDates && params.domain_type === 'research_paper') {
          throw new PreflightError('--domain_type research_paper 不支持公共日期参数');
        }
        return {
          ready: true,
          plan: {
            provider: 'tinyfish',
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
        const apiKey = requireApiKey(ctx.getConfig, 'PLATYPUS_TINYFISH_API_KEY');
        const headers = buildHeaders(
          { Accept: 'application/json', 'X-API-Key': apiKey },
          'PLATYPUS_TINYFISH_API_KEY',
        );
        const url = new URL(
          endpointUrl(
            ctx.getConfig('PLATYPUS_TINYFISH_BASE_URL'),
            'https://api.search.tinyfish.ai',
            '/',
          ),
        );
        for (const [name, value] of Object.entries(plan.params)) {
          if (value !== undefined && value !== null) {
            url.searchParams.set(
              name,
              Array.isArray(value)
                ? value.map((item) => String(item)).join(',')
                : typeof value === 'string'
                  ? value
                  : JSON.stringify(value),
            );
          }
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
      extractRows(raw) {
        return extractResultsArray(raw.body, raw.safeRequestId);
      },
      mapHit(row, maxChars) {
        const { snippet, truncated } = truncateSnippet(asText(row.snippet), maxChars);
        return {
          title: display(asText(row.title)) || null,
          snippet,
          truncated,
          published_at: asText(row.date) || null,
        };
      },
    },
  };
