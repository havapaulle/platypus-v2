/**
 * @module providers/safe-http
 * 凭据脱敏、`request_id` 净化与安全 HTTP 错误格式化模块。
 * 设计原则（防泄漏）：
 * 1. 两阶段脱敏：先基于结构特征屏蔽 URL 内联凭据、`Bearer/Basic` 令牌、嵌套转义 JSON 敏感键值与常见密钥前缀，
 *    再替换已知配置密钥，防止短密钥先破坏字段名识别，同时保护已生成的 `[REDACTED]` 占位符不被二次切碎。
 * 2. `request_id` 必须通过严格字符白名单且不得包含任何已知密钥，才允许暴露给调用方用于排查。
 */

/** 校验并裁剪 `request_id`：仅允许 1-64 位字母数字及 `._:-`，防止上游注入换行或超长脏数据。 */
export function safeRequestId(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return /^[\w.:-]{1,64}$/u.test(trimmed) ? trimmed : undefined;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
}

const SENSITIVE_FIELD_NAMES =
  '(?:api[_-]?key|access[_-]?token|refresh[_-]?token|auth[_-]?token|token|secret|password|passwd|authorization|x-api-key|x-subscription-token|private[_-]?key|client[_-]?secret)';

const ESCAPED_DOUBLE_QUOTE_FIELD_RE = new RegExp(
  `(\\\\+")${SENSITIVE_FIELD_NAMES}\\1\\s*([:=])\\s*(?:\\\\"(?:\\\\\\\\\\\\"|\\\\\\\\|\\\\[^"\\r\\n]|[^"\\\\\\r\\n])*\\\\"|\\1(?:(?!\\1)[^"\\r\\n])*\\1|[^\\s"',;}\\]\\\\]+)`,
  'giu',
);

const ESCAPED_SINGLE_QUOTE_FIELD_RE = new RegExp(
  `(\\\\+')${SENSITIVE_FIELD_NAMES}\\1\\s*([:=])\\s*(?:\\1(?:(?!\\1)[^'\\r\\n])*\\1|[^\\s"',;}\\]\\\\]+)`,
  'giu',
);

const PLAIN_FIELD_RE = new RegExp(
  `(["']?)${SENSITIVE_FIELD_NAMES}\\1\\s*([:=])\\s*(?:"(?:\\\\.|[^"\\\\\\r\\n])*"|'(?:\\\\.|[^'\\\\\\r\\n])*'|[^\\s"',;}\\]\\\\]+)`,
  'giu',
);

/**
 * 对任意错误文本或日志执行两阶段凭据脱敏：
 * 第一阶段按语法结构替换凭据与敏感字段（覆盖多层反斜杠转义的内嵌 JSON）；
 * 第二阶段按长度降序将已知密钥拼成单一正则替换，优先匹配含 `[REDACTED` 字样的特殊密钥并跳过占位符本身。
 */
export function sanitizeSecretText(raw: string, secrets: readonly string[] = []): string {
  // 先执行结构化凭据/敏感字段脱敏（含内嵌 JSON 转义引号层），再替换已知配置值，
  // 避免短配置值先破坏字段名识别；替换已知配置值时保护已生成的 [REDACTED] / [REDACTED_KEY] 占位符。
  const structurallyRedacted = raw
    .replace(/\b([a-z][a-z0-9+.-]*:\/\/)[^\s"'<>/?#@]+@/giu, '$1[REDACTED]@')
    .replace(/\b(?:Bearer|Basic)\s+[^\s"',;}\]\\]+/giu, (match) => {
      const scheme = match.split(/\s+/u)[0] ?? 'Bearer';
      return `${scheme} [REDACTED]`;
    })
    .replace(
      ESCAPED_DOUBLE_QUOTE_FIELD_RE,
      (_match, quote: string, sep: string) =>
        `${quote}[REDACTED_KEY]${quote}${sep}${quote}[REDACTED]${quote}`,
    )
    .replace(
      ESCAPED_SINGLE_QUOTE_FIELD_RE,
      (_match, quote: string, sep: string) =>
        `${quote}[REDACTED_KEY]${quote}${sep}${quote}[REDACTED]${quote}`,
    )
    .replace(PLAIN_FIELD_RE, (_match, quote: string, sep: string) =>
      quote ? `${quote}[REDACTED_KEY]${quote}${sep}"[REDACTED]"` : `[REDACTED_KEY]${sep}[REDACTED]`,
    )
    .replace(/\b(?:sk|tvly|pplx|BSA|ek|ghp|AIza)[-_A-Za-z0-9]{8,}\b/gu, '[REDACTED]');

  const nonEmpty = Array.from(new Set(secrets.filter((secret) => secret.length > 0))).sort(
    (a, b) => b.length - a.length,
  );
  if (nonEmpty.length === 0) {
    return structurallyRedacted;
  }
  const withPlaceholder = nonEmpty.filter((secret) => secret.includes('[REDACTED'));
  const withoutPlaceholder = nonEmpty.filter((secret) => !secret.includes('[REDACTED'));
  const patternTokens = [
    ...withPlaceholder.map(escapeRegExp),
    '\\[REDACTED_KEY\\]',
    '\\[REDACTED\\]',
    ...withoutPlaceholder.map(escapeRegExp),
  ];
  const pattern = new RegExp(patternTokens.join('|'), 'gu');
  return structurallyRedacted.replace(pattern, (match) =>
    match === '[REDACTED]' || match === '[REDACTED_KEY]' ? match : '[REDACTED]',
  );
}

/** 在字符白名单校验基础上，进一步确认 `request_id` 不含已知密钥且脱敏后未被改写。 */
export function sanitizeRequestId(
  value: unknown,
  secrets: readonly string[] = [],
): string | undefined {
  const id = safeRequestId(value);
  if (!id) return undefined;
  if (secrets.some((secret) => secret.length > 0 && id.includes(secret))) return undefined;
  if (sanitizeSecretText(id, secrets) !== id) return undefined;
  return id;
}

export function extractHeaderRequestId(
  headers: Headers,
  secrets: readonly string[] = [],
): string | undefined {
  return sanitizeRequestId(headers.get('X-Request-ID') ?? headers.get('X-Request-Id'), secrets);
}

export function isRedirectStatus(status: number): boolean {
  return status >= 300 && status < 400;
}

/** 格式化非 200 HTTP 错误消息：3xx 明确标注不跟随重定向，其余仅附安全 `request_id`，绝不拼接响应正文。 */
export function formatHttpError(
  status: number,
  requestId?: string,
  options?: { prefix?: string; alwaysIncludeRequestId?: boolean },
): string {
  const prefix = options?.prefix ? `${options.prefix} ` : '';
  if (isRedirectStatus(status)) {
    return `${prefix}HTTP ${status} (redirect not followed)`;
  }
  if (requestId) {
    return `${prefix}HTTP ${status}; request_id=${requestId}`;
  }
  if (options?.alwaysIncludeRequestId) {
    return `${prefix}HTTP ${status}; request_id=unknown`;
  }
  return `${prefix}HTTP ${status}`;
}

export async function fetchStrictJson(
  providerLabel: string,
  request: [string, RequestInit],
  signal: AbortSignal,
  secrets: readonly string[] = [],
): Promise<{ rawResponse: string; value: unknown; requestId?: string }> {
  let response: Response;
  try {
    const [url, init] = request;
    response = await fetch(url, { ...init, redirect: 'manual' });
  } catch {
    signal.throwIfAborted();
    throw new Error(`${providerLabel} 请求连接失败`);
  }
  const requestId = extractHeaderRequestId(response.headers, secrets);
  if (response.status !== 200) {
    await response.body?.cancel().catch(() => {});
    throw new Error(formatHttpError(response.status, requestId, { prefix: providerLabel }));
  }
  let rawResponse: string;
  let value: unknown;
  try {
    rawResponse = await response.text();
    value = JSON.parse(rawResponse);
  } catch {
    signal.throwIfAborted();
    throw new Error(
      requestId
        ? `${providerLabel} 响应读取或 JSON 解析失败; request_id=${requestId}`
        : `${providerLabel} 响应读取或 JSON 解析失败`,
    );
  }
  return { rawResponse, value, requestId };
}
