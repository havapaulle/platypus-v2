/**
 * @module providers/parallel
 * Parallel Search v1 统一网页搜索适配器（A 档需 Key 主力，POST `/v1/search`）。
 * 关键适配策略：
 * - 唯一支持 `pathPush: true` 的渠道：可直接将 `--site_path` 的 `host/path` 写入 `advanced_settings.source_policy.include_domains`。
 * - 日期仅支持下界 `after_date` 下推（`dates: 'lowerOnly'`），若用户指定上界 `upper`，则自动开启 `calendarDay` 本地复核并加倍预取。
 * - 默认锁定 `mode: 'fast'` 控费，升级高价档位仅允许单渠道显式指定。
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
import { asText, assertObjectBody, buildHeaders, endpointUrl, requireApiKey } from './helpers.js';
import { safeRequestId } from './safe-http.js';

const OPTIONS: readonly OptionSpec[] = [
  {
    flag: 'mode',
    path: ['mode'],
    kind: 'enum',
    choices: ['fast', 'turbo', 'basic', 'advanced'],
    help: '计费档位（默认 fast 控费，升级档位仅限单家）',
    defaultHint: 'fast',
  },
  {
    flag: 'objective',
    path: ['objective'],
    kind: 'text',
    help: '检索目标描述',
  },
  {
    flag: 'max_chars_total',
    path: ['max_chars_total'],
    kind: 'int',
    min: 1,
    help: '总摘要字符数上限',
  },
];

const PROTECTED_PATHS = ['search_queries', 'advanced_settings'] as const;

export type ParallelExtra = ProviderExtra<
  'parallel',
  {
    readonly mode?: string;
    readonly objective?: string;
    readonly max_chars_total?: number;
  }
>;

export interface ParallelParams extends JsonObject {
  readonly search_queries: readonly string[];
  readonly mode?: string;
  readonly objective?: string;
  readonly max_chars_total?: number;
  readonly advanced_settings: JsonObject;
}

export const parallelDescriptor: WebProviderDescriptor<'parallel', ParallelExtra, ParallelParams> =
  {
    name: 'parallel',
    kind: 'web',
    tier: 'A',
    fusionOrder: 4,
    requiredConfig: ['PLATYPUS_PARALLEL_API_KEY'],
    options: OPTIONS,
    protectedPaths: PROTECTED_PATHS,
    summary: 'Parallel Search v1 (POST /v1/search)',
    platypusProviderDescription:
      'A 档需 Key 高质量主力（默认 RRF 1.5，付费/需 PLATYPUS_PARALLEL_API_KEY）。优势：中英文质量与长摘录均处第一梯队，原生支持多域包含/排除、站点路径前缀及日期下界（上界本地复核），速率上限远高于免 Key 版 parallel_free。劣势：默认锁定 fast 档控费，升级 basic/advanced 或超额按量扣费较高。',
    web: {
      capabilities: {
        coefficient: 1.5,
        transport: 'POST',
        count: 'mapped',
        dates: 'lowerOnly',
        include: 'many',
        exclude: 'push',
        pathPush: true,
        responseKinds: ['results'],
        requestId: 'safe',
      },
      decode(tokens) {
        return decodeExtensionArgs<'parallel', ParallelExtra>(
          'parallel',
          OPTIONS,
          PROTECTED_PATHS,
          tokens,
        );
      },
      plan(common, extra, coefficient, patch) {
        const hasUpper = Boolean(common.dates.upper);
        const count = computeCandidateCount(common, hasUpper);

        const sourcePolicy: Record<string, Json> = {};
        // Parallel 原生支持 host/path 前缀过滤，因此 site_path 可直接下推提升召回精准度。
        if (common.domains.site) {
          sourcePolicy.include_domains = [`${common.domains.site.host}${common.domains.site.path}`];
        } else if (common.domains.include.length) {
          sourcePolicy.include_domains = [...common.domains.include];
        }
        if (common.domains.exclude.length) {
          sourcePolicy.exclude_domains = [...common.domains.exclude];
        }
        if (common.dates.lower) {
          sourcePolicy.after_date = common.dates.lower;
        }

        const defaults: JsonObject = { mode: 'fast' };
        const generated: Record<string, Json> = {
          search_queries: [common.query],
          advanced_settings: {
            max_results: count,
            ...(Object.keys(sourcePolicy).length ? { source_policy: sourcePolicy } : {}),
          },
        };

        let time: AuditTime;
        if (common.dates.lower && common.dates.upper) {
          time = { after_date: common.dates.lower, before: 'local' };
        } else if (common.dates.lower) {
          time = { after_date: common.dates.lower };
        } else if (common.dates.upper) {
          time = 'local';
        } else {
          time = {};
        }

        const params = mergeProviderParams(
          'parallel',
          OPTIONS,
          defaults,
          generated,
          extra,
          patch,
        ) as ParallelParams;
        return {
          ready: true,
          plan: {
            provider: 'parallel',
            params,
            count,
            coefficient,
            time,
            dateCheck: hasUpper ? 'calendarDay' : 'none',
            filters: common,
            responseKind: 'results',
          },
        };
      },
      buildRequest(plan, ctx) {
        const apiKey = requireApiKey(ctx.getConfig, 'PLATYPUS_PARALLEL_API_KEY');
        const headers = buildHeaders(
          { 'Content-Type': 'application/json', 'x-api-key': apiKey },
          'PLATYPUS_PARALLEL_API_KEY',
        );
        return [
          endpointUrl(
            ctx.getConfig('PLATYPUS_PARALLEL_BASE_URL'),
            'https://api.parallel.ai',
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
        if (root.type === 'error' || root.error) {
          throw new ResponseError('upstream_error', undefined, {
            requestId: safeRequestId(root.request_id) ?? raw.safeRequestId,
          });
        }
        if (!Array.isArray(root.results)) {
          throw new ResponseError('invalid_response', 'missing results array', {
            requestId: safeRequestId(root.request_id) ?? raw.safeRequestId,
          });
        }
        return root.results;
      },
      mapHit(row, maxChars) {
        const rawSnippet = Array.isArray(row.excerpts)
          ? row.excerpts.map(asText).filter(Boolean).join('\n\n')
          : '';
        const { snippet, truncated } = truncateSnippet(rawSnippet, maxChars);
        return {
          title: display(asText(row.title)) || null,
          snippet,
          truncated,
          published_at: asText(row.publish_date) || null,
        };
      },
    },
  };
