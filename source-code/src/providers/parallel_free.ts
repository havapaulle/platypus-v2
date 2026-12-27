/**
 * @module providers/parallel_free
 * Parallel Free MCP 统一网页搜索适配器（C 档免 Key 免费兜底，POST `/mcp`，JSON-RPC 2.0 over SSE/JSON）。
 * 关键设计：
 * 1. 流式 SSE 增量消费：MCP HTTP 端点可能保持长连接并在发送 `tools/call` 终态响应后不立即 EOF；
 *    因此 `readResponse` 逐行增量解析 `text/event-stream`，一旦匹配 `jsonrpc: "2.0"` 且 `id === 1` 的终态消息
 *    即立刻取消底层流并返回，避免干等超时。
 * 2. 跨块 CR/CRLF 处理：遇到块尾 `\r` 时立即派发当前行并置 `skipLeadingLf`，兼顾纯 CR 换行即时派发与跨块 CRLF 合并。
 * 3. 错误优先校验：同时检查 `structuredContent` 与所有 `content[].text` 载荷，只要任一载荷显式报错即抛 `upstream_error`，
 *    防止空结果列表掩盖工具级错误。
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
import { asRecord, asText, endpointUrl } from './helpers.js';
import { safeRequestId } from './safe-http.js';

const OPTIONS: readonly OptionSpec[] = [
  {
    flag: 'objective',
    path: ['objective'],
    kind: 'text',
    help: '自然语言检索目标描述（默认与 --search 相同）',
  },
  {
    flag: 'client_model',
    path: ['client_model'],
    kind: 'text',
    maxLength: 100,
    help: '可选调用方模型标识',
  },
];

const PROTECTED_PATHS = ['search_queries'] as const;

const MCP_REQUEST_ID = 1;

type ParallelFreeExtra = ProviderExtra<
  'parallel_free',
  {
    readonly objective?: string;
    readonly client_model?: string;
  }
>;

interface ParallelFreeParams extends JsonObject {
  readonly objective: string;
  readonly search_queries: readonly string[];
  readonly client_model?: string;
}

/**
 * 判断解析出的 JSON 对象是否为目标请求 `expectedId` 的 JSON-RPC 2.0 终态响应：
 * 必须不含 `method`（排除服务端通知/反向请求），且至少包含 `result` 或非空 `error`。
 */
function isMatchingRpcTerminal(
  value: unknown,
  expectedId: number,
): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  if (record.jsonrpc !== '2.0') return false;
  if (record.id !== expectedId) return false;
  if ('method' in record) return false;
  const hasError = record.error !== undefined && record.error !== null;
  const hasResult = 'result' in record && record.result !== undefined;
  return hasError || hasResult;
}

function parseMatchingRpcPayload(
  payload: string,
  expectedId: number,
): Record<string, unknown> | undefined {
  const trimmed = payload.trim();
  if (!trimmed || trimmed === '[DONE]') return undefined;
  try {
    const parsed: unknown = JSON.parse(trimmed);
    return isMatchingRpcTerminal(parsed, expectedId) ? parsed : undefined;
  } catch {
    return undefined;
  }
}

/**
 * 增量按行读取 SSE 字节流：
 * - 绑定 `AbortSignal` 立即触发 `reader.cancel()`，防止挂起连接在超时后泄漏；
 * - 遇到块尾 `\r` 时立刻产出当前行并通过 `skipLeadingLf` 吸收下一块首字节的 `\n`，
 *   避免纯 CR 分隔的 MCP 事件被误卡在缓冲区直到连接关闭。
 */
async function* readSseLines(
  body: ReadableStream<Uint8Array>,
  signal: AbortSignal,
): AsyncGenerator<string> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  const onAbort = (): void => {
    void reader.cancel().catch(() => {});
  };
  let buffer = '';
  let skipLeadingLf = false;
  let ended = false;
  let pendingCancel = true;

  if (signal.aborted) {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
    signal.throwIfAborted();
  }
  signal.addEventListener('abort', onAbort, { once: true });

  try {
    while (!ended) {
      signal.throwIfAborted();
      const { done, value } = await reader.read();
      signal.throwIfAborted();
      ended = done;
      const chunk = done ? decoder.decode() : decoder.decode(value, { stream: true });
      if (chunk.length > 0) {
        let chunkStart = 0;
        if (skipLeadingLf) {
          skipLeadingLf = false;
          if (chunk[0] === '\n') {
            chunkStart = 1;
          }
        }
        buffer += chunkStart > 0 ? chunk.slice(chunkStart) : chunk;
      }

      let start = 0;
      for (let index = 0; index < buffer.length; index++) {
        const character = buffer[index];
        if (character !== '\r' && character !== '\n') continue;
        yield buffer.slice(start, index);
        if (character === '\r') {
          if (index + 1 < buffer.length) {
            if (buffer[index + 1] === '\n') {
              index++;
            }
          } else {
            // 收到 CR 立即结束当前行；若下一块首字符为 LF 则作为同一 CRLF 消费。
            skipLeadingLf = true;
          }
        }
        start = index + 1;
      }
      buffer = buffer.slice(start);
    }
    pendingCancel = false;
    if (buffer) yield buffer;
  } finally {
    signal.removeEventListener('abort', onAbort);
    if (pendingCancel) {
      await reader.cancel().catch(() => {});
    }
    reader.releaseLock();
  }
}

/**
 * 构造单次响应的 SSE 行状态机：累计 `data:` 行，仅在遇到空行事件边界时拼合并尝试匹配目标 JSON-RPC 终态，
 * 严格遵循 SSE 事件边界语义，避免把未闭合的截断帧误判为有效载荷。
 */
function createSseRpcMatcher(
  expectedId: number,
): (line: string) => Record<string, unknown> | undefined {
  let dataLines: string[] = [];
  return (line: string): Record<string, unknown> | undefined => {
    if (line === '') {
      if (dataLines.length > 0) {
        const matched = parseMatchingRpcPayload(dataLines.join('\n'), expectedId);
        if (matched) return matched;
        dataLines = [];
      }
      return undefined;
    }
    if (line.startsWith(':')) return undefined;
    const colon = line.indexOf(':');
    const field = colon === -1 ? line : line.slice(0, colon);
    if (field !== 'data') return undefined;
    let value = colon === -1 ? '' : line.slice(colon + 1);
    if (value.startsWith(' ')) value = value.slice(1);
    dataLines.push(value);
    return undefined;
  };
}

function splitSseLines(text: string): string[] {
  const lines: string[] = [];
  let start = 0;
  for (let index = 0; index < text.length; index++) {
    const character = text[index];
    if (character !== '\r' && character !== '\n') continue;
    lines.push(text.slice(start, index));
    if (character === '\r' && text[index + 1] === '\n') {
      index++;
    }
    start = index + 1;
  }
  if (start < text.length) {
    lines.push(text.slice(start));
  }
  return lines;
}

async function readMcpSseResponse(
  body: ReadableStream<Uint8Array>,
  signal: AbortSignal,
  expectedId: number,
): Promise<Record<string, unknown> | undefined> {
  const consumeLine = createSseRpcMatcher(expectedId);
  for await (const line of readSseLines(body, signal)) {
    const matched = consumeLine(line);
    if (matched) return matched;
  }
  signal.throwIfAborted();
  return undefined;
}

function parseMcpSseText(text: string, expectedId: number): Record<string, unknown> | undefined {
  const consumeLine = createSseRpcMatcher(expectedId);
  for (const line of splitSseLines(text)) {
    const matched = consumeLine(line);
    if (matched) return matched;
  }
  return undefined;
}

/**
 * 非标准 MIME 回退解析：部分代理/网关可能未返回 `text/event-stream` 或 `application/json`，
 * 此处优先按 `{` 开头尝试 JSON-RPC，否则仍按严格空行边界的 SSE 文本解析。
 */
function parseMcpFallbackText(
  text: string,
  expectedId: number,
): Record<string, unknown> | undefined {
  const trimmed = text.trim();
  if (!trimmed) return undefined;
  if (trimmed.startsWith('{')) {
    return parseMatchingRpcPayload(trimmed, expectedId);
  }
  return parseMcpSseText(text, expectedId);
}

function isExplicitToolError(payload: Record<string, unknown>): boolean {
  if (payload.type === 'error' || payload.status === 'error' || payload.ok === false) return true;
  if (payload.isError === true || payload.is_error === true) return true;
  if (
    payload.error !== undefined &&
    payload.error !== null &&
    payload.error !== false &&
    payload.error !== ''
  ) {
    return true;
  }
  return false;
}

function extractMcpToolResults(
  payload: Record<string, unknown>,
  fallbackRequestId?: string,
): readonly unknown[] | undefined {
  const reqId = safeRequestId(payload.search_id) ?? fallbackRequestId;
  if (isExplicitToolError(payload)) {
    throw new ResponseError('upstream_error', undefined, { requestId: reqId });
  }
  if (Array.isArray(payload.results)) {
    return payload.results;
  }
  return undefined;
}

export const parallelFreeDescriptor: WebProviderDescriptor<
  'parallel_free',
  ParallelFreeExtra,
  ParallelFreeParams
> = {
  name: 'parallel_free',
  kind: 'web',
  tier: 'C',
  fusionOrder: 11,
  requiredConfig: [],
  options: OPTIONS,
  protectedPaths: PROTECTED_PATHS,
  summary: 'Parallel Free MCP Web Search (POST /mcp)',
  platypusProviderDescription:
    'C 档免费兜底免 Key（默认 RRF 0.8，完全免费/无需配置 API Key）。走 Parallel 托管免 Key MCP HTTP 端点（https://mcp.parallel.ai/mcp），与付费 parallel 为两个独立渠道（all 模式分别计票）。优势：零配置开箱可用，实测 8/8 成功、摘要均长约 828 字、长摘录信息密度高，支持 site: 裸域名下推与本地日期复核。劣势：匿名限流较严格且固定 fast 档，依赖厂商免费策略，无法原生下推排除域名或日期范围。',
  web: {
    capabilities: {
      coefficient: 0.8,
      transport: 'POST',
      count: 'local',
      dates: 'local',
      include: 'siteQuery',
      exclude: 'local',
      pathPush: false,
      responseKinds: ['mcp_web_search'],
      requestId: 'safe',
      responseFormat: 'text',
    },
    decode(tokens) {
      return decodeExtensionArgs<'parallel_free', ParallelFreeExtra>(
        'parallel_free',
        OPTIONS,
        PROTECTED_PATHS,
        tokens,
      );
    },
    plan(common, extra, coefficient, patch) {
      const hasDates = Boolean(common.dates.lower || common.dates.upper);
      const count = computeCandidateCount(common, hasDates);

      const domains = common.domains.site ? [common.domains.site.host] : common.domains.include;
      // Parallel MCP web_search 允许裸域名 site:（不含路径），1-3 个域拆成对应查询，更多域退回本地过滤。
      const searchQueries =
        domains.length >= 1 && domains.length <= 3
          ? domains.map((domain) => `${common.query} site:${domain}`)
          : [common.query];

      const defaults: JsonObject = {
        objective: common.query,
      };
      const generated: Record<string, Json> = {
        search_queries: searchQueries,
      };

      const params = mergeProviderParams(
        'parallel_free',
        OPTIONS,
        defaults,
        generated,
        extra,
        patch,
      ) as ParallelFreeParams;

      const time: AuditTime = hasDates ? 'local' : {};
      return {
        ready: true,
        plan: {
          provider: 'parallel_free',
          params,
          count,
          coefficient,
          time,
          dateCheck: hasDates ? 'calendarDay' : 'none',
          filters: common,
          responseKind: 'mcp_web_search',
        },
      };
    },
    buildRequest(plan, ctx) {
      const url = endpointUrl(
        ctx.getConfig('PLATYPUS_PARALLEL_FREE_BASE_URL'),
        'https://mcp.parallel.ai',
        '/mcp',
      );
      const rpcPayload = {
        jsonrpc: '2.0',
        id: MCP_REQUEST_ID,
        method: 'tools/call',
        params: {
          name: 'web_search',
          arguments: plan.params,
        },
      };
      return [
        url,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json, text/event-stream',
          },
          body: JSON.stringify(rpcPayload),
          signal: ctx.signal,
        },
      ];
    },
    async readResponse(response, ctx) {
      const contentType = (response.headers.get('content-type') ?? '').toLowerCase();
      if (contentType.includes('text/event-stream')) {
        if (!response.body) {
          throw new ResponseError('invalid_response', 'empty MCP SSE response', {
            requestId: ctx.safeRequestId,
          });
        }
        const message = await readMcpSseResponse(response.body, ctx.signal, MCP_REQUEST_ID);
        if (!message) {
          throw new ResponseError('invalid_response', 'missing matching MCP response', {
            requestId: ctx.safeRequestId,
          });
        }
        return message;
      }

      const text = await response.text();
      ctx.signal.throwIfAborted();
      const trimmed = text.trim();
      if (!trimmed) {
        throw new ResponseError('invalid_response', 'empty MCP response payload', {
          requestId: ctx.safeRequestId,
        });
      }
      const message =
        contentType.includes('application/json') || contentType.includes('+json')
          ? parseMatchingRpcPayload(trimmed, MCP_REQUEST_ID)
          : parseMcpFallbackText(text, MCP_REQUEST_ID);
      if (!message) {
        throw new ResponseError('invalid_response', 'invalid MCP response payload', {
          requestId: ctx.safeRequestId,
        });
      }
      return message;
    },
    extractRows(raw) {
      const rpc =
        typeof raw.body === 'string'
          ? parseMcpFallbackText(raw.body, MCP_REQUEST_ID)
          : isMatchingRpcTerminal(raw.body, MCP_REQUEST_ID)
            ? raw.body
            : undefined;
      if (!rpc) {
        throw new ResponseError('invalid_response', 'invalid MCP response payload', {
          requestId: raw.safeRequestId,
        });
      }
      if (rpc.error !== undefined && rpc.error !== null) {
        const errObj = asRecord(rpc.error);
        const code =
          typeof errObj.code === 'number' && Number.isFinite(errObj.code) ? errObj.code : undefined;
        throw new ResponseError('upstream_error', undefined, {
          code,
          requestId: raw.safeRequestId,
        });
      }
      if (!rpc.result || typeof rpc.result !== 'object' || Array.isArray(rpc.result)) {
        throw new ResponseError('invalid_response', 'invalid MCP result payload', {
          requestId: raw.safeRequestId,
        });
      }
      const result = rpc.result as Record<string, unknown>;
      if (result.isError === true) {
        throw new ResponseError('upstream_error', undefined, {
          requestId: raw.safeRequestId,
        });
      }
      const payloads: Record<string, unknown>[] = [];
      if (
        result.structuredContent !== undefined &&
        result.structuredContent !== null &&
        typeof result.structuredContent === 'object' &&
        !Array.isArray(result.structuredContent)
      ) {
        payloads.push(result.structuredContent as Record<string, unknown>);
      }
      const content = Array.isArray(result.content) ? result.content : [];
      for (const item of content) {
        const entry = asRecord(item);
        if (isExplicitToolError(entry)) {
          payloads.push(entry as Record<string, unknown>);
          continue;
        }
        const text = typeof entry.text === 'string' ? entry.text.trim() : '';
        if (!text) continue;
        let parsed: unknown;
        try {
          parsed = JSON.parse(text);
        } catch {
          continue;
        }
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          continue;
        }
        payloads.push(parsed as Record<string, unknown>);
      }

      let resolvedResults: readonly unknown[] | undefined;
      for (const payload of payloads) {
        const extracted = extractMcpToolResults(payload, raw.safeRequestId);
        if (resolvedResults === undefined && extracted !== undefined) {
          resolvedResults = extracted;
        }
      }
      if (resolvedResults !== undefined) {
        return resolvedResults;
      }
      throw new ResponseError('invalid_response', 'missing MCP results array', {
        requestId: raw.safeRequestId,
      });
    },
    extractOriginPayload(raw) {
      const rpc =
        typeof raw.body === 'string'
          ? parseMcpFallbackText(raw.body, MCP_REQUEST_ID)
          : isMatchingRpcTerminal(raw.body, MCP_REQUEST_ID)
            ? raw.body
            : undefined;
      if (!rpc) return raw.body;
      if (rpc.error !== undefined && rpc.error !== null) return rpc;
      if (!rpc.result || typeof rpc.result !== 'object' || Array.isArray(rpc.result)) return rpc;
      const result = rpc.result as Record<string, unknown>;
      // 优先落盘单份 structuredContent，避免同时保存 JSON-RPC 协议壳与 content[].text 重复内容。
      if (
        result.structuredContent !== undefined &&
        result.structuredContent !== null &&
        typeof result.structuredContent === 'object' &&
        !Array.isArray(result.structuredContent)
      ) {
        return result.structuredContent;
      }
      const content = Array.isArray(result.content) ? result.content : [];
      for (const item of content) {
        const entry = asRecord(item);
        const text = typeof entry.text === 'string' ? entry.text.trim() : '';
        if (!text) continue;
        try {
          const parsed: unknown = JSON.parse(text);
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            return parsed;
          }
        } catch {
          // 忽略非 JSON 文本块
        }
      }
      return result;
    },
    mapHit(row, maxChars) {
      const excerpts = Array.isArray(row.excerpts)
        ? row.excerpts.map(asText).filter(Boolean).join('\n\n')
        : '';
      const rawSnippet = excerpts || asText(row.snippet);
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
