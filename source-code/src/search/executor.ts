/**
 * @module search/executor
 * 批量渠道预检（`prepareBatch`）与单渠道运行时执行引擎（`createReadySearch`）。
 * 核心职责：
 * 1. 预检期完成专属参数解码、参数规划、配置完备性检查，区分整批中止（`PreflightError`）与单家跳过（`skipped`）。
 * 2. 执行期统一管控 HTTP 传输（禁用自动重定向 `redirect: 'manual'`）、超时与网络错误归类、
 *    非 200 响应丢弃正文并脱敏 `request_id`、三类响应读取（自定义 `readResponse` / `text` / `json`）、
 *    URL 校验、不可见字符清洗、交集后筛、单渠道去重及 RRF 票值计算。
 */
import type { GetConfig } from '../config.js';
import { asRecord, asText } from '../providers/helpers.js';
import { collectConfiguredSecrets, withWebProvider } from '../providers/registry.js';
import {
  extractHeaderRequestId,
  formatHttpError,
  isRedirectStatus,
  sanitizeRequestId,
  sanitizeSecretText,
} from '../providers/safe-http.js';
import {
  canonicalUrl,
  createEmptyStats,
  dropStat,
  formatDisplayUrl,
  freezeStats,
  rejectRow,
  sanitizeHitFields,
} from './filter.js';
import { resolveOriginResponseMaxBytes } from './origin.js';
import {
  type ExecutedVO,
  type FailureKind,
  type JsonObject,
  type MutableStats,
  type OutcomeVO,
  PreflightError,
  type ProviderPlan,
  type ReadySearch,
  ResponseError,
  type SearchRequestDTO,
  type SkipReason,
  type TransportContext,
  type VoteVO,
  type WebId,
  type WebProviderDescriptor,
} from './types.js';

const MAX_REASON_CHARS = 160;

/** 对错误原因文本执行凭据脱敏、控制字符替换与最大 160 码点截断，防止敏感信息或超长报错污染输出。 */
function sanitizeReason(raw: string, secrets: readonly string[]): string | undefined {
  const out = sanitizeSecretText(raw, secrets)
    // biome-ignore lint/suspicious/noControlCharactersInRegex: strip non-printable control characters
    .replace(/[\u0000-\u001F\u007F]+/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
  if (!out) return undefined;
  const points = Array.from(out);
  return points.length > MAX_REASON_CHARS ? `${points.slice(0, MAX_REASON_CHARS).join('')}…` : out;
}

/** 从错误对象及其 `cause`/`errors` 链中安全提取大写错误码（如 `ECONNRESET`），避免回显含凭据的原始 message。 */
function safeErrorCode(value: unknown): string | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const record = value as Record<string, unknown>;
  if (typeof record.code === 'string' && /^[A-Z0-9_]{2,40}$/u.test(record.code)) {
    return record.code;
  }
  if (Array.isArray(record.errors)) {
    for (const item of record.errors) {
      const nested = safeErrorCode(item);
      if (nested) return nested;
    }
  }
  return record.cause ? safeErrorCode(record.cause) : undefined;
}

function safeNetworkReason(error: unknown): string {
  const code = safeErrorCode(error);
  if (code) return `network_error: ${code}`;
  if (
    error instanceof Error &&
    /^[A-Za-z][A-Za-z0-9_]{0,39}$/u.test(error.name) &&
    error.name !== 'Error'
  ) {
    return `network_error: ${error.name}`;
  }
  return 'network_error';
}

/** 受限读取 HTTP 响应文本（最多读取 `maxBytes + 1` 字节并响应 `signal` 中止，防止超大或挂起错误响应撑爆内存）。 */
async function readBoundedResponseText(
  response: Response,
  maxBytes: number,
  signal: AbortSignal,
): Promise<{ text: string; truncated: boolean }> {
  if (!response.body || signal.aborted) {
    await response.body?.cancel().catch(() => {});
    return { text: '', truncated: false };
  }
  const reader = response.body.getReader();
  const onAbort = (): void => {
    void reader.cancel().catch(() => {});
  };
  signal.addEventListener('abort', onAbort, { once: true });
  const chunks: Uint8Array[] = [];
  let total = 0;
  let truncated = false;
  const limit = maxBytes + 1;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      if (total + value.byteLength > limit) {
        const remaining = limit - total;
        if (remaining > 0) {
          chunks.push(value.subarray(0, remaining));
          total += remaining;
        }
        truncated = true;
        await reader.cancel().catch(() => {});
        break;
      }
      chunks.push(value);
      total += value.byteLength;
    }
  } catch {
    await reader.cancel().catch(() => {});
  } finally {
    signal.removeEventListener('abort', onAbort);
    reader.releaseLock();
  }
  const merged = Buffer.concat(chunks, total);
  return { text: merged.toString('utf8'), truncated };
}

function tryParseJson(text: string): unknown {
  const trimmed = text.trim();
  if (!trimmed) return '';
  try {
    return JSON.parse(trimmed) as unknown;
  } catch {
    return text;
  }
}

/**
 * 为已通过预检的渠道构造可并发执行的 `ReadySearch` 闭包。
 * 所有网络、HTTP、解析与行校验异常都在闭包内收敛为不可变 `ExecutedVO`，保证并发批次中单家失败不影响其他渠道。
 */
function createReadySearch<Name extends WebId, E, P extends JsonObject>(
  descriptor: WebProviderDescriptor<Name, E, P>,
  plan: ProviderPlan<Name, P>,
  secrets: readonly string[],
  timeoutMs: number,
): ReadySearch {
  const name = descriptor.name;
  const adapter = descriptor.web;
  const alwaysIncludeReqId = adapter.capabilities.requestId === 'alwaysSafe';

  return {
    provider: name,
    async search(ctx: TransportContext): Promise<ExecutedVO> {
      const stats: MutableStats = createEmptyStats(plan.coefficient, plan.time);
      stats.requested = plan.count;
      const start = performance.now();

      const makeFailure = (
        kind: FailureKind,
        reason: string,
        originPayload?: unknown,
      ): ExecutedVO => {
        stats.elapsed_ms = Math.round(performance.now() - start);
        const failurePayload =
          originPayload !== undefined
            ? originPayload
            : {
                provider: name,
                http_status: stats.http_status,
                error_kind: kind,
                reason,
              };
        return {
          status: 'failed',
          provider: name,
          failure: {
            provider: name,
            kind,
            http_status: stats.http_status,
            reason,
          },
          stats: freezeStats(stats),
          originPayload: failurePayload,
        };
      };

      let request: [string, RequestInit];
      try {
        request = adapter.buildRequest(plan, ctx);
      } catch (error) {
        const detail = error instanceof Error ? sanitizeReason(error.message, secrets) : undefined;
        return makeFailure('request_error', detail ? `request_error: ${detail}` : 'request_error');
      }

      let response: Response;
      try {
        const [url, init] = request;
        // 强制 redirect: 'manual'：防止上游 3xx 将携带 API Key 的请求头重定向到第三方域名或内部地址（SSRF/凭据泄漏）。
        response = await ctx.fetch(url, { ...init, redirect: 'manual' });
      } catch (error) {
        if (ctx.signal.aborted) return makeFailure('timeout', `timeout (${timeoutMs}ms)`);
        return makeFailure('network_error', safeNetworkReason(error));
      }

      stats.http_status = response.status;
      const headerRequestId = extractHeaderRequestId(response.headers, secrets);

      const originMaxBytes = resolveOriginResponseMaxBytes(ctx.getConfig);

      if (response.status !== 200) {
        // 非 200 响应：stdout 错误摘要依然严格脱敏不回显正文；原始错误正文受限读取后写入临时文件供排查。
        const contentType = response.headers.get('content-type') ?? null;
        const { text: errorText, truncated: bodyTruncated } = await readBoundedResponseText(
          response,
          originMaxBytes,
          ctx.signal,
        );
        const parsedErrorBody = bodyTruncated ? errorText : tryParseJson(errorText);
        const errorOriginPayload: Record<string, unknown> = {
          provider: name,
          http_status: response.status,
          content_type: contentType,
          body: parsedErrorBody,
        };
        if (bodyTruncated) {
          errorOriginPayload._platypus_truncated = true;
        }
        if (isRedirectStatus(response.status)) {
          return makeFailure('http_error', formatHttpError(response.status), errorOriginPayload);
        }
        return makeFailure(
          'http_error',
          formatHttpError(response.status, headerRequestId, {
            alwaysIncludeRequestId: alwaysIncludeReqId,
          }),
          errorOriginPayload,
        );
      }

      const failFromResponseError = (error: ResponseError, originPayload?: unknown): ExecutedVO => {
        const reqId = sanitizeRequestId(error.requestId, secrets) ?? headerRequestId;
        const reqIdText = alwaysIncludeReqId ? (reqId ?? 'unknown') : reqId;
        if (error.kind === 'upstream_error') {
          const codePart = error.code !== undefined ? ` (code=${error.code})` : '';
          const base = `upstream_error${codePart}`;
          return makeFailure(
            'upstream_error',
            reqIdText ? `${base}; request_id=${reqIdText}` : base,
            originPayload,
          );
        }
        const detail = error.detail ? sanitizeReason(error.detail, secrets) : undefined;
        const base = detail ? `invalid_response: ${detail}` : 'invalid_response';
        return makeFailure(
          'invalid_response',
          reqIdText ? `${base}; request_id=${reqIdText}` : base,
          originPayload,
        );
      };

      let body: unknown;
      const responseFormat = adapter.capabilities.responseFormat ?? 'json';
      if (adapter.readResponse) {
        try {
          body = await adapter.readResponse(
            response,
            { signal: ctx.signal, safeRequestId: headerRequestId },
            plan,
          );
        } catch (error) {
          if (ctx.signal.aborted) return makeFailure('timeout', `timeout (${timeoutMs}ms)`);
          if (error instanceof ResponseError) return failFromResponseError(error);
          return makeFailure(
            'invalid_response',
            alwaysIncludeReqId
              ? `invalid_response; request_id=${headerRequestId ?? 'unknown'}`
              : headerRequestId
                ? `invalid_response; request_id=${headerRequestId}`
                : 'invalid_response',
          );
        }
      } else if (responseFormat === 'text') {
        try {
          body = await response.text();
        } catch {
          if (ctx.signal.aborted) return makeFailure('timeout', `timeout (${timeoutMs}ms)`);
          return makeFailure(
            'invalid_response',
            alwaysIncludeReqId
              ? `invalid_response; request_id=${headerRequestId ?? 'unknown'}`
              : headerRequestId
                ? `invalid_response; request_id=${headerRequestId}`
                : 'invalid_response',
          );
        }
      } else {
        let rawText: string;
        try {
          rawText = await response.text();
        } catch {
          if (ctx.signal.aborted) return makeFailure('timeout', `timeout (${timeoutMs}ms)`);
          return makeFailure(
            'invalid_json',
            alwaysIncludeReqId
              ? `invalid_json; request_id=${headerRequestId ?? 'unknown'}`
              : headerRequestId
                ? `invalid_json; request_id=${headerRequestId}`
                : 'invalid_json',
          );
        }
        try {
          body = JSON.parse(rawText);
        } catch {
          return makeFailure(
            'invalid_json',
            alwaysIncludeReqId
              ? `invalid_json; request_id=${headerRequestId ?? 'unknown'}`
              : headerRequestId
                ? `invalid_json; request_id=${headerRequestId}`
                : 'invalid_json',
            {
              provider: name,
              http_status: response.status,
              content_type: response.headers.get('content-type') ?? null,
              error_kind: 'invalid_json',
              body: rawText,
            },
          );
        }
      }

      const rawResponse = {
        status: response.status,
        safeRequestId: headerRequestId,
        contentType: response.headers.get('content-type') ?? undefined,
        body,
      };

      const buildFailureOriginPayload = (): unknown => {
        if (responseFormat === 'text' && !adapter.extractOriginPayload) {
          // HTML 渠道反爬或解析失败不倾倒整页原始 HTML，记录结构化错误元信息。
          return undefined;
        }
        if (adapter.extractOriginPayload) {
          const extracted = adapter.extractOriginPayload(rawResponse, plan);
          if (extracted !== undefined) return extracted;
        }
        return body;
      };

      try {
        const list = adapter.extractRows(rawResponse, plan);
        stats.received = list.length;
        const votes = new Map<string, VoteVO>();
        for (const [index, item] of list.entries()) {
          const row = asRecord(item);
          const url = URL.parse(asText(row.url));
          if (
            !url ||
            (url.protocol !== 'https:' && url.protocol !== 'http:') ||
            url.username ||
            url.password ||
            !url.hostname.replace(/\.$/u, '')
          ) {
            dropStat(stats, 'invalid_url');
            continue;
          }
          const host = url.hostname.replace(/\.$/u, '');
          const hitFields = sanitizeHitFields(adapter.mapHit(row, plan.filters.snippetMaxChars));
          const reason = rejectRow(plan.filters, plan.dateCheck, url, host, hitFields);
          if (reason) {
            dropStat(stats, reason);
            continue;
          }
          const key = canonicalUrl(url);
          if (votes.has(key)) {
            stats.duplicates++;
            continue;
          }
          const sourceRank = index + 1;
          votes.set(key, {
            canonicalUrl: key,
            host,
            hit: { url: formatDisplayUrl(url), ...hitFields },
            provider: name,
            source_rank: sourceRank,
            contribution: plan.coefficient / (60 + sourceRank),
          });
        }
        if (list.length > 0 && stats.dropped_by_reason.invalid_url === list.length) {
          // 上游返回了非空列表但没有任何合法 HTTP(S) URL，说明响应结构或字段映射已失效，不应误判为成功空榜。
          throw new ResponseError('invalid_response', 'all result URLs invalid', {
            requestId: headerRequestId,
          });
        }
        stats.accepted = votes.size;
        stats.elapsed_ms = Math.round(performance.now() - start);
        const originPayload = adapter.extractOriginPayload
          ? adapter.extractOriginPayload(rawResponse, plan)
          : responseFormat === 'text'
            ? undefined
            : body;
        return {
          status: 'ok',
          provider: name,
          votes: Array.from(votes.values()),
          stats: freezeStats(stats),
          originPayload,
        };
      } catch (error) {
        if (error instanceof ResponseError) {
          return failFromResponseError(error, buildFailureOriginPayload());
        }
        return makeFailure('invalid_response', 'invalid_response', buildFailureOriginPayload());
      }
    },
  };
}

export type PlannedEntry =
  | Readonly<{ kind: 'ready'; provider: WebId; ready: ReadySearch }>
  | Readonly<{ kind: 'skipped'; provider: WebId; outcome: OutcomeVO }>;

function prepareProvider<Name extends WebId, E, P extends JsonObject>(
  descriptor: WebProviderDescriptor<Name, E, P>,
  req: SearchRequestDTO,
  getConfig: GetConfig,
  secrets: readonly string[],
): PlannedEntry {
  const name = descriptor.name;
  const tokens = req.extension ?? [];
  // 1. 显式专属参数解码：输入错误始终中止全批
  const extra = descriptor.web.decode(tokens);
  const patch = req.patch
    ? {
        patch: req.patch.value,
        protectedPaths: descriptor.protectedPaths,
        scalarOnly: descriptor.web.patchScalarOnly === true,
      }
    : undefined;

  const coefficient =
    req.selection.mode === 'fusion' ? (req.selection.coefficients.get(name) ?? 1) : 1;

  let configured = true;
  for (const envName of descriptor.requiredConfig) {
    const val = getConfig(envName)?.trim();
    if (!val) {
      configured = false;
    }
  }

  // 2. 纯规划：单家模式下任何规划/范围错误先于缺配置抛 PreflightError
  const planResult = descriptor.web.plan(req.common, extra, coefficient, patch);
  if (!planResult.ready) {
    if (planResult.issue.kind === 'input' || req.selection.mode === 'single') {
      throw new PreflightError(planResult.issue.reason);
    }
    const skipReason: SkipReason = !configured
      ? 'not_configured'
      : (planResult.issue.skipReason ?? 'plan_failed');
    return {
      kind: 'skipped',
      provider: name,
      outcome: {
        status: 'skipped',
        provider: name,
        skip: { provider: name, reason: skipReason },
        stats: freezeStats(createEmptyStats(coefficient, null)),
      },
    };
  }

  if (!configured) {
    return {
      kind: 'skipped',
      provider: name,
      outcome: {
        status: 'skipped',
        provider: name,
        skip: { provider: name, reason: 'not_configured' },
        stats: freezeStats(createEmptyStats(coefficient, planResult.plan.time)),
      },
    };
  }

  return {
    kind: 'ready',
    provider: name,
    ready: createReadySearch(descriptor, planResult.plan, secrets, req.providerTimeoutMs),
  };
}

/**
 * 批量预检入口：先收集全部已配置密钥供后续错误脱敏使用，
 * 再按用户选择顺序逐一完成 `decode` -> `plan` -> 配置检查。
 */
export function prepareBatch(req: SearchRequestDTO, getConfig: GetConfig): readonly PlannedEntry[] {
  const secrets = collectConfiguredSecrets(getConfig);
  const entries: PlannedEntry[] = [];

  for (const name of req.selection.names) {
    entries.push(
      withWebProvider(name, (descriptor) => prepareProvider(descriptor, req, getConfig, secrets)),
    );
  }

  return entries;
}
