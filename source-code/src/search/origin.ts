/**
 * @module search/origin
 * 上游原始响应临时文件落盘模块。
 * 设计原则：
 * 1. 仅执行不可见 Unicode 清洗（`stripUnsafeInvisible`）与体积上限截断（默认 2 MiB，可通过
 *    `PLATYPUS_ORIGIN_RESPONSE_MAX_BYTES` 调整），不对第三方上游响应做凭据脱敏或敏感键剔除。
 * 2. 落盘目录固定在 `$TMPDIR/platypus/origin-responses/<run-uuid>/`（目录 `0o700`，文件 `wx` + `0o600`），
 *    避免并发冲突与符号链接劫持；任何磁盘 I/O 异常均静默降级，不破坏搜索主结果。
 * 3. 每次落盘附带 best-effort 24 小时 TTL 惰性清理，回收过期 UUID 子目录。
 */
import { randomUUID } from 'node:crypto';
import { lstat, mkdir, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { GetConfig } from '../config.js';
import { stripUnsafeInvisible } from './filter.js';
import type { WebId } from './types.js';

export const DEFAULT_ORIGIN_RESPONSE_MAX_BYTES = 2 * 1024 * 1024;
const ORIGIN_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_SANITIZE_DEPTH = 32;
const UUID_DIR_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

export interface OriginWriteItem {
  readonly provider: WebId;
  readonly payload: unknown;
}

/** 解析单文件最大字节上限（默认 2 MiB；环境变量 `PLATYPUS_ORIGIN_RESPONSE_MAX_BYTES` 合法正整数时覆盖）。 */
export function resolveOriginResponseMaxBytes(getConfig: GetConfig): number {
  const raw = getConfig('PLATYPUS_ORIGIN_RESPONSE_MAX_BYTES')?.trim();
  if (!raw) return DEFAULT_ORIGIN_RESPONSE_MAX_BYTES;
  if (!/^\d+$/u.test(raw)) return DEFAULT_ORIGIN_RESPONSE_MAX_BYTES;
  const parsed = Number(raw);
  if (!Number.isSafeInteger(parsed) || parsed < 1) return DEFAULT_ORIGIN_RESPONSE_MAX_BYTES;
  return parsed;
}

export function resolveOriginResponsesBaseDir(): string {
  const base = process.env.TMPDIR?.trim() || tmpdir();
  return join(base, 'platypus', 'origin-responses');
}

function sanitizeInvisibleValue(value: unknown, depth = 0, maxStringChars?: number): unknown {
  if (typeof value === 'string') {
    const cleaned = stripUnsafeInvisible(value);
    if (maxStringChars !== undefined) {
      const points = Array.from(cleaned);
      if (points.length > maxStringChars) {
        return `${points.slice(0, maxStringChars).join('')}…`;
      }
    }
    return cleaned;
  }
  if (value === null || typeof value !== 'object') {
    if (typeof value === 'number' && !Number.isFinite(value)) return null;
    if (typeof value === 'bigint') return value.toString();
    return value;
  }
  if (depth >= MAX_SANITIZE_DEPTH) {
    return '[depth_truncated]';
  }
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeInvisibleValue(item, depth + 1, maxStringChars));
  }
  const out: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') continue;
    if (child === undefined) continue;
    out[stripUnsafeInvisible(key)] = sanitizeInvisibleValue(child, depth + 1, maxStringChars);
  }
  return out;
}

function withTruncatedMarker(
  value: unknown,
  originalBytes: number,
  maxBytes: number,
): Record<string, unknown> {
  if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
    const obj = value as Record<string, unknown>;
    return {
      _platypus_truncated: true,
      _platypus_original_bytes: originalBytes,
      _platypus_max_bytes: maxBytes,
      ...obj,
    };
  }
  return {
    _platypus_truncated: true,
    _platypus_original_bytes: originalBytes,
    _platypus_max_bytes: maxBytes,
    data: value,
  };
}

function truncateUtf8ByBytes(text: string, maxBytes: number): string {
  if (maxBytes <= 0) return '';
  if (Buffer.byteLength(text, 'utf8') <= maxBytes) return text;
  let lo = 0;
  let hi = text.length;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    let candidate = text.slice(0, mid);
    // 避免在 UTF-16 高代理项中间截断产生孤立代理项
    if (candidate.length > 0) {
      const lastCode = candidate.charCodeAt(candidate.length - 1);
      if (lastCode >= 0xd800 && lastCode <= 0xdbff) {
        candidate = candidate.slice(0, -1);
      }
    }
    if (Buffer.byteLength(candidate, 'utf8') <= maxBytes) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }
  let out = text.slice(0, lo);
  if (out.length > 0) {
    const lastCode = out.charCodeAt(out.length - 1);
    if (lastCode >= 0xd800 && lastCode <= 0xdbff) {
      out = out.slice(0, -1);
    }
  }
  return out;
}

/**
 * 序列化原始响应载荷为 JSON 字符串：
 * - 执行不可见 Unicode 清洗；
 * - 未超过 `maxBytes` 时原样输出；
 * - 超过 `maxBytes` 时逐步裁剪长字符串并附带 `_platypus_truncated: true` 标记，必要时回退为截断预览 JSON，
 *   确保输出始终为合法 JSON 且字节数不超限（极小上限时保底合法标记）。
 */
export function serializeOriginPayload(payload: unknown, maxBytes: number): string {
  const cleaned = sanitizeInvisibleValue(payload);
  const fullJson = JSON.stringify(cleaned);
  const originalBytes = Buffer.byteLength(fullJson, 'utf8');
  if (originalBytes <= maxBytes) {
    return fullJson;
  }

  for (const stringCap of [8192, 2048, 512, 128, 32]) {
    const shrunk = sanitizeInvisibleValue(payload, 0, stringCap);
    const marked = withTruncatedMarker(shrunk, originalBytes, maxBytes);
    const candidate = JSON.stringify(marked);
    if (Buffer.byteLength(candidate, 'utf8') <= maxBytes) {
      return candidate;
    }
  }

  const envelopeBase = {
    _platypus_truncated: true,
    _platypus_original_bytes: originalBytes,
    _platypus_max_bytes: maxBytes,
    preview: '',
  };
  const overhead = Buffer.byteLength(JSON.stringify(envelopeBase), 'utf8');
  const previewBudget = maxBytes - overhead;
  if (previewBudget > 16) {
    // 预留 JSON 转义开销后二分裁剪 preview，保证最终 JSON 不超过 maxBytes
    let budget = previewBudget;
    while (budget > 0) {
      const preview = truncateUtf8ByBytes(fullJson, budget);
      const candidate = JSON.stringify({
        ...envelopeBase,
        preview,
      });
      if (Buffer.byteLength(candidate, 'utf8') <= maxBytes) {
        return candidate;
      }
      budget = Math.floor(budget * 0.75);
    }
  }

  const minimal = JSON.stringify({
    _platypus_truncated: true,
    _platypus_original_bytes: originalBytes,
    _platypus_max_bytes: maxBytes,
  });
  if (Buffer.byteLength(minimal, 'utf8') <= maxBytes) {
    return minimal;
  }
  return JSON.stringify({ _platypus_truncated: true });
}

async function ensureSafeDirectory(dirPath: string): Promise<boolean> {
  try {
    const existing = await lstat(dirPath);
    if (existing.isSymbolicLink() || !existing.isDirectory()) return false;
    if (typeof process.getuid === 'function' && existing.uid !== process.getuid()) return false;
    return true;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== 'ENOENT') return false;
  }
  try {
    await mkdir(dirPath, { recursive: true, mode: 0o700 });
    const created = await lstat(dirPath);
    if (created.isSymbolicLink() || !created.isDirectory()) return false;
    if (typeof process.getuid === 'function' && created.uid !== process.getuid()) return false;
    return true;
  } catch {
    return false;
  }
}

/** Best-effort 清理超过 24 小时 TTL 的历史 UUID 子目录；任何异常均静默忽略。 */
export async function cleanupExpiredOriginDirs(
  baseDir: string,
  ttlMs = ORIGIN_TTL_MS,
  nowMs = Date.now(),
): Promise<void> {
  try {
    const entries = await readdir(baseDir, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isDirectory() || !UUID_DIR_RE.test(entry.name)) continue;
      const target = join(baseDir, entry.name);
      try {
        const info = await stat(target);
        if (nowMs - info.mtimeMs > ttlMs) {
          await rm(target, { recursive: true, force: true });
        }
      } catch {
        // 忽略并发已被删除或无权访问的条目
      }
    }
  } catch {
    // 清理失败绝不影响主流程
  }
}

/**
 * 将本次搜索各渠道的原始响应写入 `$TMPDIR/platypus/origin-responses/<uuid>/<provider>.json`。
 * 返回 `{ [provider]: absolutePath }` 映射；无落盘项或磁盘不可写时返回 `{}`。
 */
export async function writeOriginResponses(
  items: readonly OriginWriteItem[],
  getConfig: GetConfig,
): Promise<Partial<Record<WebId, string>>> {
  if (!items.length) return {};

  const maxBytes = resolveOriginResponseMaxBytes(getConfig);
  const baseDir = resolveOriginResponsesBaseDir();
  const rootDir = join(process.env.TMPDIR?.trim() || tmpdir(), 'platypus');

  try {
    if (!(await ensureSafeDirectory(rootDir))) return {};
    if (!(await ensureSafeDirectory(baseDir))) return {};

    await cleanupExpiredOriginDirs(baseDir);

    const runDir = join(baseDir, randomUUID());
    await mkdir(runDir, { mode: 0o700 });

    const written: Partial<Record<WebId, string>> = {};
    for (const item of items) {
      const filePath = join(runDir, `${item.provider}.json`);
      const content = serializeOriginPayload(item.payload, maxBytes);
      try {
        await writeFile(filePath, content, { flag: 'wx', mode: 0o600, encoding: 'utf8' });
        written[item.provider] = filePath;
      } catch {
        // 单个文件写入失败不影响其余渠道或搜索结果
      }
    }

    if (Object.keys(written).length === 0) {
      await rm(runDir, { recursive: true, force: true }).catch(() => {});
    }
    return written;
  } catch {
    return {};
  }
}
