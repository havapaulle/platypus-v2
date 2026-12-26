/**
 * @module providers/keenable
 * Keenable 统一网页搜索适配器（A 档需 Key 主力，POST `/v1/search`）。
 * 关键适配策略：
 * - 原生支持双边闭区间日期（`published_after`/`published_before`）、单域 `site` 与多域 `exclude_domains`。
 * - 仅当 `snippetMaxChars` 落在上游合法区间 `[180, 10000]` 内时才下推 `snippet_max_length`，避免触发上游 400 校验错。
 * - 预检拦截上游已知互斥约束：`safety_mode` 为 `moderate`/`strict` 时不能与 `disable_cards: true` 同用。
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
    flag: 'mode',
    path: ['mode'],
    kind: 'enum',
    choices: ['pro', 'realtime'],
    help: '搜索模式',
    defaultHint: 'pro',
  },
  {
    flag: 'safety_mode',
    path: ['safety_mode'],
    kind: 'enum',
    choices: ['off', 'moderate', 'strict'],
    help: '安全过滤级别（moderate/strict 不能与 --disable_cards true 同用）',
  },
  {
    flag: 'disable_cards',
    path: ['disable_cards'],
    kind: 'bool',
    help: '是否禁用卡片结果（为 true 时不能与 --safety_mode moderate/strict 同用）',
  },
  {
    flag: 'acquired_after',
    path: ['acquired_after'],
    kind: 'text',
    help: '抓取起始时间',
  },
  {
    flag: 'acquired_before',
    path: ['acquired_before'],
    kind: 'text',
    help: '抓取截止时间',
  },
  {
    flag: 'query_time',
    path: ['query_time'],
    kind: 'text',
    help: '查询基准时间（支持 Unix 秒字符串）',
  },
  {
    flag: 'session_id',
    path: ['session_id'],
    kind: 'text',
    maxLength: 128,
    help: '会话标识',
  },
  {
    flag: 'objective',
    path: ['objective'],
    kind: 'text',
    maxLength: 5000,
    help: '检索目标说明',
  },
];

const PROTECTED_PATHS = [
  'query',
  'max_results',
  'site',
  'exclude_domains',
  'published_after',
  'published_before',
  'snippet_max_length',
] as const;

export type KeenableExtra = ProviderExtra<
  'keenable',
  {
    readonly mode?: string;
    readonly safety_mode?: string;
    readonly disable_cards?: boolean;
    readonly acquired_after?: string;
    readonly acquired_before?: string;
    readonly query_time?: string;
    readonly session_id?: string;
    readonly objective?: string;
  }
>;

export interface KeenableParams extends JsonObject {
  readonly query: string;
  readonly max_results: number;
  readonly mode?: string;
  readonly safety_mode?: string;
  readonly disable_cards?: boolean;
  readonly acquired_after?: string;
  readonly acquired_before?: string;
  readonly query_time?: string;
  readonly session_id?: string;
  readonly objective?: string;
  readonly site?: string;
  readonly exclude_domains?: readonly string[];
  readonly published_after?: string;
  readonly published_before?: string;
  readonly snippet_max_length?: number;
}

export const keenableDescriptor: WebProviderDescriptor<'keenable', KeenableExtra, KeenableParams> =
  {
    name: 'keenable',
    kind: 'web',
    tier: 'A',
    fusionOrder: 1,
    requiredConfig: ['PLATYPUS_KEENABLE_API_KEY'],
    options: OPTIONS,
    protectedPaths: PROTECTED_PATHS,
    summary: 'Keenable Web Search (POST /v1/search)',
    platypusProviderDescription:
      'A 档需 Key 高质量主力（默认 RRF 1.5，付费/需 PLATYPUS_KEENABLE_API_KEY）。优势：官方标准原文、精确数字与可引用上下文质量高，默认 mode=pro，原生支持单域 site、多域排除与双边闭区间日期。劣势：多域包含需本地后筛，需关注付费调用额度。',
    web: {
      capabilities: {
        coefficient: 1.5,
        transport: 'POST',
        count: 'mapped',
        dates: 'bounds',
        include: 'one',
        exclude: 'push',
        pathPush: false,
        responseKinds: ['results'],
        requestId: 'safe',
      },
      decode(tokens) {
        return decodeExtensionArgs<'keenable', KeenableExtra>(
          'keenable',
          OPTIONS,
          PROTECTED_PATHS,
          tokens,
        );
      },
      plan(common, extra, coefficient, patch) {
        const count = computeCandidateCount(common, false);
        const time: Record<string, string> = {};
        if (common.dates.lower) time.published_after = common.dates.lower;
        if (common.dates.upper) time.published_before = common.dates.upper;

        const domains = common.domains.site ? [common.domains.site.host] : common.domains.include;
        const defaults: Record<string, Json> = { mode: 'pro' };
        if (common.snippetMaxChars >= 180 && common.snippetMaxChars <= 10000) {
          defaults.snippet_max_length = common.snippetMaxChars;
        }
        const generated: Record<string, Json> = {
          ...time,
          query: common.query,
          max_results: count,
        };
        if (domains.length === 1) generated.site = domains[0] as string;
        if (common.domains.exclude.length) generated.exclude_domains = [...common.domains.exclude];

        const params = mergeProviderParams(
          'keenable',
          OPTIONS,
          defaults,
          generated,
          extra,
          patch,
        ) as KeenableParams;
        if (
          params.safety_mode !== undefined &&
          params.safety_mode !== 'off' &&
          params.disable_cards === true
        ) {
          // 上游明确禁止安全过滤开启时同时禁用卡片结果，提前在预检期报错节省无效请求。
          throw new PreflightError(
            '--safety_mode moderate/strict 不能与 --disable_cards true 同用',
          );
        }
        return {
          ready: true,
          plan: {
            provider: 'keenable',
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
        const apiKey = requireApiKey(ctx.getConfig, 'PLATYPUS_KEENABLE_API_KEY');
        const headers = buildHeaders(
          {
            'Content-Type': 'application/json',
            'X-API-Key': apiKey,
            'X-Keenable-Title': 'Platypus',
          },
          'PLATYPUS_KEENABLE_API_KEY',
        );
        return [
          endpointUrl(
            ctx.getConfig('PLATYPUS_KEENABLE_BASE_URL'),
            'https://api.keenable.ai',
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
