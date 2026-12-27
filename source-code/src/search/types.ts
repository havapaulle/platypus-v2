/**
 * @module search/types
 * 全系统核心领域模型、DTO/VO 数据契约、适配器接口（`WebAdapter` / `WebProviderDescriptor`）
 * 以及统一异常类型（`ResponseError` / `PreflightError`）定义。
 * 所有跨层流转数据结构均为只读（`Readonly`），避免执行期意外共享可变状态。
 */
import type { GetConfig } from '../config.js';
import type { WEB_DESCRIPTORS } from '../providers/registry.js';
import type { PatchMergeOptions } from './patch.js';

export type Day = string;

export type Json = null | boolean | number | string | readonly Json[] | JsonObject;

export type JsonObject = { readonly [field: string]: Json | undefined };

export type WebId = (typeof WEB_DESCRIPTORS)[number]['name'];

/** 渠道档位：A（需 Key 高质量主力）/ B（需 Key 高性价比）/ C（免 Key 免费兜底）。 */
export type ProviderTier = 'A' | 'B' | 'C';

/** 适配器期望的 HTTP 200 响应体读取模式：`json` 走 `response.json()`，`text` 走 `response.text()`。 */
export type ResponseFormat = 'json' | 'text';

/** 统一闭区间日期窗值对象；`today` 为 UTC 当天日期，供 Brave 等哨兵型渠道补齐开放上界。 */
export type DateWindowVO = Readonly<{
  source: 'none' | 'bounds' | 'between';
  lower?: Day;
  upper?: Day;
  today: Day;
}>;

export type DomainFilterVO = Readonly<{
  include: readonly string[];
  exclude: readonly string[];
  site?: Readonly<{ host: string; path: string }>;
}>;

export type Selection =
  | Readonly<{ mode: 'single'; names: readonly [WebId] }>
  | Readonly<{
      mode: 'fusion';
      names: readonly WebId[];
      coefficients: ReadonlyMap<WebId, number>;
    }>;

export type CommonDTO = Readonly<{
  query: string;
  limit: number;
  snippetMaxChars: number;
  maxPerHost?: number;
  titleContains?: string;
  urlContains?: string;
  domains: DomainFilterVO;
  dates: DateWindowVO;
}>;

export type CliArgument = Readonly<{
  path: string;
  raw: string | undefined;
}>;

export type AIRequestDTO = Readonly<{
  enabled: boolean;
  prompt?: string;
  timeoutRaw?: string;
}>;

export type SingleSearchRequestDTO = Readonly<{
  selection: Readonly<{ mode: 'single'; names: readonly [WebId] }>;
  common: CommonDTO;
  extension?: readonly CliArgument[];
  patch?: Readonly<{ source: 'inline' | 'file'; value: JsonObject }>;
  providerTimeoutMs: number;
  ai: AIRequestDTO;
}>;

export type FusionSearchRequestDTO = Readonly<{
  selection: Readonly<{
    mode: 'fusion';
    names: readonly WebId[];
    coefficients: ReadonlyMap<WebId, number>;
  }>;
  common: CommonDTO;
  extension?: never;
  patch?: never;
  providerTimeoutMs: number;
  ai: AIRequestDTO;
}>;

export type SearchRequestDTO = SingleSearchRequestDTO | FusionSearchRequestDTO;

export type OptionKind = 'text' | 'int' | 'number' | 'bool' | 'enum' | 'day';

export interface OptionSpec {
  readonly flag: string;
  readonly path: readonly string[];
  readonly kind: OptionKind;
  readonly many?: boolean;
  readonly switch?: boolean;
  readonly choices?: readonly string[];
  readonly min?: number;
  readonly max?: number;
  readonly maxItems?: number;
  readonly maxLength?: number;
  readonly pattern?: RegExp;
  readonly patternHint?: string;
  readonly excludes?: readonly string[];
  readonly help: string;
  readonly defaultHint?: string;
}

export interface Capabilities {
  readonly coefficient: number;
  readonly transport: 'GET' | 'POST';
  readonly count: 'mapped' | 'local';
  readonly dates:
    | 'bounds'
    | 'sentinel'
    | 'lowerOnly'
    | 'pairOnly'
    | 'strictPair'
    | 'local'
    | 'unsupported';
  readonly include: 'none' | 'one' | 'many' | 'siteQuery' | 'csv';
  readonly exclude: 'local' | 'push' | 'exclusive' | 'csv';
  readonly pathPush: boolean;
  readonly responseKinds: readonly string[];
  readonly requestId: 'safe' | 'alwaysSafe';
  readonly responseFormat?: ResponseFormat;
}

export type AuditTime = null | 'local' | Readonly<Record<string, string | boolean>>;

export type DateCheckMode = 'none' | 'utcDay' | 'calendarDay' | 'exactDay';

/**
 * 渠道专属参数的名义品牌类型（Nominal Brand），
 * 在编译期防止将 A 渠道解码出的 `extra` 误传给 B 渠道的 `plan()`。
 */
declare const PROVIDER_EXTRA_BRAND: unique symbol;

export type ProviderExtra<
  Name extends string,
  Fields extends JsonObject = JsonObject,
> = Readonly<Fields> & {
  readonly [PROVIDER_EXTRA_BRAND]: (name: Name) => Name;
};

export interface ProviderPlan<Name extends string = WebId, P extends JsonObject = JsonObject> {
  readonly provider: Name;
  readonly params: P;
  readonly count: number;
  readonly coefficient: number;
  readonly time: AuditTime;
  readonly dateCheck: DateCheckMode;
  readonly filters: CommonDTO;
  readonly responseKind: string;
}

export interface RawResponseVO {
  readonly status: number;
  readonly safeRequestId?: string;
  readonly contentType?: string;
  readonly body: unknown;
}

export interface PlanningIssue {
  readonly kind: 'input' | 'unsupportedRange' | 'plan';
  readonly skipReason?: SkipReason;
  readonly field?: string;
  readonly reason: string;
}

export type PlanResult<Name extends string = WebId, P extends JsonObject = JsonObject> =
  | Readonly<{ ready: true; plan: ProviderPlan<Name, P> }>
  | Readonly<{ ready: false; issue: PlanningIssue }>;

export interface TransportContext {
  readonly getConfig: GetConfig;
  readonly signal: AbortSignal;
  readonly fetch: typeof globalThis.fetch;
}

export interface HitFields {
  readonly title: string | null;
  readonly snippet: string | null;
  readonly truncated: boolean;
  readonly published_at: string | null;
}

export interface NormalizedHitVO extends HitFields {
  readonly url: string;
}

export interface VoteVO {
  readonly canonicalUrl: string;
  readonly host: string;
  readonly hit: NormalizedHitVO;
  readonly provider: WebId;
  readonly source_rank: number;
  readonly contribution: number;
}

export interface ResultVO extends NormalizedHitVO {
  readonly rank: number;
  readonly score: number | null;
  readonly providers: readonly WebId[];
  readonly source_ranks: Partial<Record<WebId, number>>;
  readonly cleaned_snippet?: string;
}

export type FailureKind =
  | 'request_error'
  | 'network_error'
  | 'timeout'
  | 'http_error'
  | 'invalid_json'
  | 'upstream_error'
  | 'invalid_response';

export interface FailureVO {
  readonly provider: WebId;
  readonly kind: FailureKind;
  readonly http_status: number | null;
  readonly reason: string;
}

export type SkipReason =
  | 'not_configured'
  | 'brave_date_range'
  | 'linkup_date_range'
  | 'date_range_unrepresentable'
  | 'date_not_supported'
  | 'plan_failed';

export interface SkipVO {
  readonly provider: WebId;
  readonly reason: SkipReason;
}

export interface Stats {
  readonly requested: number;
  readonly received: number;
  readonly filtered: number;
  readonly dropped_by_reason: Readonly<Record<string, number>>;
  readonly duplicates: number;
  readonly accepted: number;
  readonly elapsed_ms: number;
  readonly http_status: number | null;
  readonly coefficient: number;
  readonly time: AuditTime;
}

export interface MutableStats {
  requested: number;
  received: number;
  filtered: number;
  dropped_by_reason: Record<string, number>;
  duplicates: number;
  accepted: number;
  elapsed_ms: number;
  http_status: number | null;
  coefficient: number;
  time: AuditTime;
}

export type ExecutedVO =
  | Readonly<{
      status: 'ok';
      provider: WebId;
      votes: readonly VoteVO[];
      stats: Stats;
      originPayload?: unknown;
    }>
  | Readonly<{
      status: 'failed';
      provider: WebId;
      failure: FailureVO;
      stats: Stats;
      originPayload?: unknown;
    }>;

export type OutcomeVO =
  | ExecutedVO
  | Readonly<{ status: 'skipped'; provider: WebId; skip: SkipVO; stats: Stats }>;

export interface ProviderStatsVO extends Stats {
  readonly status: OutcomeVO['status'];
  readonly reason: string | null;
}

export type AIStatusKind = 'disabled' | 'skipped' | 'ok' | 'failed';

export interface AIStatusVO {
  readonly status: AIStatusKind;
  readonly reason: string | null;
}

export interface UnifiedResponseDTO {
  readonly schema_version: 2;
  readonly mode: 'single' | 'fusion';
  readonly ok: boolean;
  readonly successful_providers: readonly WebId[];
  readonly failures: readonly FailureVO[];
  readonly skipped: readonly SkipVO[];
  readonly providers: Partial<Record<WebId, ProviderStatsVO>>;
  readonly limit: number;
  readonly unique_candidates: number;
  readonly results: readonly ResultVO[];
  readonly shortfall: number;
  readonly shortfall_reason: string | null;
  readonly ai: AIStatusVO;
  readonly ai_error_log: string | null;
  readonly provider_origin_response_file_path: Partial<Record<WebId, string>>;
}

export interface WebAdapter<
  Name extends string = WebId,
  E = ProviderExtra<Name, JsonObject>,
  P extends JsonObject = JsonObject,
> {
  readonly capabilities: Capabilities;
  decode(tokens: readonly CliArgument[]): E;
  plan(
    common: CommonDTO,
    extra: E,
    coefficient: number,
    patch?: PatchMergeOptions,
  ): PlanResult<Name, P>;
  buildRequest(plan: ProviderPlan<Name, P>, ctx: TransportContext): [string, RequestInit];
  readResponse?(
    response: Response,
    ctx: Readonly<{ signal: AbortSignal; safeRequestId?: string }>,
    plan: ProviderPlan<Name, P>,
  ): Promise<unknown>;
  extractRows(raw: RawResponseVO, plan: ProviderPlan<Name, P>): readonly unknown[];
  /** 可选：自定义成功响应的落盘原始载荷（如 MCP 解包单份 payload；未提供时 JSON 渠道默认取 `raw.body`，HTML 渠道不落盘）。 */
  extractOriginPayload?(raw: RawResponseVO, plan: ProviderPlan<Name, P>): unknown;
  mapHit(row: Readonly<Record<string, unknown>>, maxChars: number): HitFields;
  /** GET 渠道仅接受可确定编码的补丁叶子值。 */
  readonly patchScalarOnly?: boolean;
}

export interface WebProviderDescriptor<
  Name extends string = WebId,
  E = ProviderExtra<Name, JsonObject>,
  P extends JsonObject = JsonObject,
> {
  readonly name: Name;
  readonly kind: 'web';
  readonly tier: ProviderTier;
  readonly fusionOrder: number;
  readonly requiredConfig: readonly string[];
  readonly options: readonly OptionSpec[];
  readonly protectedPaths: readonly string[];
  readonly summary: string;
  readonly platypusProviderDescription: string;
  readonly web: WebAdapter<Name, E, P>;
}

export interface ProviderListItemDTO {
  readonly name: WebId;
  readonly tier: ProviderTier;
  readonly tier_label: string;
  readonly free: boolean;
  readonly configured: boolean;
  readonly required_config: readonly string[];
  readonly default_rrf_coefficient: number;
  readonly dates_support: Capabilities['dates'];
  readonly summary: string;
  readonly platypus_provider_description: string;
}

export type AnyWebProviderDescriptor = (typeof WEB_DESCRIPTORS)[number];

export type WebDescriptorById = {
  readonly [D in AnyWebProviderDescriptor as D['name']]: D;
};

export interface ReadySearch {
  readonly provider: WebId;
  search(ctx: TransportContext): Promise<ExecutedVO>;
}

export interface SearchService {
  search(
    req: SearchRequestDTO,
    getConfig: GetConfig,
    fetchImpl?: typeof globalThis.fetch,
  ): Promise<UnifiedResponseDTO>;
}

/**
 * 渠道响应解析期异常：由适配器的 `readResponse`/`extractRows` 抛出，
 * 经执行层统一转换为脱敏的 `FailureVO`（区分上游错误/反爬 `upstream_error` 与结构异常 `invalid_response`）。
 */
export class ResponseError extends Error {
  readonly kind: 'upstream_error' | 'invalid_response';
  readonly detail?: string;
  readonly code?: number;
  readonly requestId?: string;

  constructor(
    kind: 'upstream_error' | 'invalid_response',
    detail?: string,
    extra?: { code?: number; requestId?: string },
  ) {
    super(detail ?? kind);
    this.kind = kind;
    this.detail = detail;
    this.code = extra?.code;
    this.requestId = extra?.requestId;
  }
}

/**
 * 预检失败异常：表示用户输入、配置格式、专属参数或单渠道能力约束不满足，
 * 在发出任何网络请求前即整批终止并以非零退出码向 stderr 报错。
 */
export class PreflightError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PreflightError';
  }
}
