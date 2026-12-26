/**
 * @module search/patch
 * 单渠道 `--extra-json` / `--extra-json-file` 逃生通道的安全解析与沙箱合并模块。
 * 设计原则（纵深防御）：
 * 1. 自研严格递归下降 JSON 解析器，拒绝重复键（防止 `JSON.parse` 静默覆盖绕过受保护字段校验）、
 *    超深嵌套（>16 层）、超大体积（>64KB）及尾随垃圾文本。
 * 2. 拒绝任何传输、鉴权、回调、流控类敏感字段，且报错信息绝不回显用户输入的字段名或值，防止密钥外泄。
 * 3. 在 `Object.create(null)` 无原型沙箱中合并补丁，阻止原型污染，并对 GET 渠道强制标量与总长度上限。
 */
import { closeSync, openSync, readSync, statSync } from 'node:fs';
import { type Json, type JsonObject, PreflightError } from './types.js';

const MAX_PATCH_BYTES = 64 * 1024;
const MAX_PATCH_DEPTH = 16;
const MAX_GET_ENCODED_CHARS = 1024;
const MAX_GET_TOTAL_ENCODED_CHARS = 4096;

const FORBIDDEN_KEY_SEGMENTS = new Set(['__proto__', 'constructor', 'prototype']);

// 传输、鉴权与请求控制的字段名，规范化后比较（忽略大小写、连字符、下划线）。
const FORBIDDEN_FIELD_NAMES = new Set([
  'apikey',
  'accesstoken',
  'refreshtoken',
  'authtoken',
  'token',
  'secret',
  'clientsecret',
  'password',
  'passwd',
  'authorization',
  'auth',
  'bearer',
  'credential',
  'credentials',
  'cookie',
  'setcookie',
  'xapikey',
  'xsubscriptiontoken',
  'proxy',
  'proxyurl',
  'endpoint',
  'baseurl',
  'baseuri',
  'url',
  'uri',
  'method',
  'httpmethod',
  'headers',
  'header',
  'redirect',
  'redirects',
  'followredirect',
  'followredirects',
  'callback',
  'callbackurl',
  'webhook',
  'webhookurl',
  'notifyurl',
  'stream',
  'streaming',
  'timeout',
  'timeoutms',
  'retries',
  'retry',
  'maxretries',
]);

function normalizeFieldName(name: string): string {
  return name.toLowerCase().replace(/[-_]/gu, '');
}

function isForbiddenFieldName(name: string): boolean {
  return (
    FORBIDDEN_KEY_SEGMENTS.has(name) ||
    name.includes('.') ||
    FORBIDDEN_FIELD_NAMES.has(normalizeFieldName(name)) ||
    /^(?:.*[_-])?api[_-]?key$/iu.test(name)
  );
}

/** 拒绝把补丁写进传输、鉴权或请求控制字段，覆盖大小写与连字符/下划线变体。错误信息不回显输入字段名或内容。 */
export function assertPatchSafeFields(value: Json, depth = 1): void {
  if (value === null || typeof value !== 'object') return;
  if (Array.isArray(value)) {
    for (const item of value) assertPatchSafeFields(item, depth + 1);
    return;
  }
  for (const [key, child] of Object.entries(value)) {
    if (!key) {
      throw new PreflightError(`--extra-json 不允许空字段名（第 ${depth} 层）`);
    }
    if (FORBIDDEN_KEY_SEGMENTS.has(key)) {
      throw new PreflightError(`--extra-json 禁止使用保留原型字段名（第 ${depth} 层）`);
    }
    if (key.includes('.')) {
      throw new PreflightError(`--extra-json 不允许含点号的字段名（第 ${depth} 层）`);
    }
    if (isForbiddenFieldName(key)) {
      throw new PreflightError(`--extra-json 禁止设置传输、鉴权或请求控制字段（第 ${depth} 层）`);
    }
    if (child !== undefined) assertPatchSafeFields(child, depth + 1);
  }
}

class PatchSyntaxError extends Error {}

/**
 * 严格 JSON 对象解析器：相比内置 `JSON.parse`，额外强制检查对象成员名唯一性与最大嵌套深度，
 * 避免恶意构造 `{"query":"a","query":"b"}` 或超深对象在校验与序列化之间产生语义偏差。
 */
function parseStrictJsonObject(text: string): JsonObject {
  let index = 0;

  const fail = (reason: string): never => {
    throw new PatchSyntaxError(reason);
  };

  const skipWhitespace = (): void => {
    while (index < text.length) {
      const ch = text[index];
      if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') index++;
      else break;
    }
  };

  const parseString = (): string => {
    if (text[index] !== '"') fail('期望字符串');
    const start = index;
    index++;
    while (index < text.length) {
      const ch = text[index];
      if (ch === '\\') {
        index += 2;
        continue;
      }
      if (ch === '"') {
        index++;
        try {
          return JSON.parse(text.slice(start, index)) as string;
        } catch {
          fail('字符串转义无效');
        }
      }
      if (ch !== undefined && ch.charCodeAt(0) < 0x20) fail('字符串包含未转义控制字符');
      index++;
    }
    return fail('字符串未闭合');
  };

  const parseNumber = (): number => {
    const match = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/u.exec(text.slice(index));
    if (!match || match.index !== 0) return fail('无效数字');
    index += match[0].length;
    const value = Number(match[0]);
    if (!Number.isFinite(value)) fail('数字必须有限');
    return value;
  };

  const parseValue = (depth: number): Json => {
    skipWhitespace();
    const ch = text[index];
    if (ch === '{') {
      const nextDepth = depth + 1;
      if (nextDepth > MAX_PATCH_DEPTH) fail(`嵌套超过 ${MAX_PATCH_DEPTH} 层`);
      return parseObject(nextDepth);
    }
    if (ch === '[') {
      const nextDepth = depth + 1;
      if (nextDepth > MAX_PATCH_DEPTH) fail(`嵌套超过 ${MAX_PATCH_DEPTH} 层`);
      return parseArray(nextDepth);
    }
    if (ch === '"') return parseString();
    if (ch === '-' || (ch !== undefined && ch >= '0' && ch <= '9')) return parseNumber();
    if (text.startsWith('true', index)) {
      index += 4;
      return true;
    }
    if (text.startsWith('false', index)) {
      index += 5;
      return false;
    }
    if (text.startsWith('null', index)) {
      index += 4;
      return null;
    }
    return fail('无法识别的值');
  };

  const parseArray = (depth: number): Json[] => {
    index++;
    const items: Json[] = [];
    skipWhitespace();
    if (text[index] === ']') {
      index++;
      return items;
    }
    for (;;) {
      items.push(parseValue(depth));
      skipWhitespace();
      if (text[index] === ',') {
        index++;
        continue;
      }
      if (text[index] === ']') {
        index++;
        return items;
      }
      fail('数组缺少逗号或结束符');
    }
  };

  const parseObject = (depth: number): JsonObject => {
    index++;
    const out: Record<string, Json> = Object.create(null) as Record<string, Json>;
    const seen = new Set<string>();
    skipWhitespace();
    if (text[index] === '}') {
      index++;
      return out;
    }
    for (;;) {
      skipWhitespace();
      const key = parseString();
      if (seen.has(key)) fail('存在重复成员名');
      seen.add(key);
      skipWhitespace();
      if (text[index] !== ':') fail('对象缺少冒号');
      index++;
      out[key] = parseValue(depth);
      skipWhitespace();
      if (text[index] === ',') {
        index++;
        continue;
      }
      if (text[index] === '}') {
        index++;
        return out;
      }
      fail('对象缺少逗号或结束符');
    }
  };

  const result = parseValue(0);
  skipWhitespace();
  if (index !== text.length) fail('JSON 之后存在多余内容');
  if (result === null || typeof result !== 'object' || Array.isArray(result)) {
    fail('根节点必须为 JSON 对象');
  }
  return result as JsonObject;
}

/** 严格解析单份补丁文本：单一 UTF-8 JSON 对象，拒绝重复成员、非有限数、过深结构与尾随内容。 */
export function parsePatchText(text: string): JsonObject {
  if (Buffer.byteLength(text, 'utf8') > MAX_PATCH_BYTES) {
    throw new PreflightError(`--extra-json 不能超过 ${MAX_PATCH_BYTES} 字节`);
  }
  let value: JsonObject;
  try {
    value = parseStrictJsonObject(text);
  } catch (error) {
    if (error instanceof PatchSyntaxError) {
      throw new PreflightError(`--extra-json 不是合法的单一 JSON 对象: ${error.message}`);
    }
    throw error;
  }
  assertPatchSafeFields(value);
  return value;
}

/** 校验并读取本地请求文件，拒绝 URL、设备文件、非法 UTF-8 与超限内容。 */
export function loadPatchFileSync(rawPath: string): string {
  if (!rawPath || rawPath.trim() !== rawPath) {
    throw new PreflightError('--extra-json-file 需要本地文件路径');
  }
  if (rawPath.includes('://') || rawPath.startsWith('file:') || rawPath.startsWith('/dev/')) {
    throw new PreflightError('--extra-json-file 只接受普通本地文件，不支持 URL 或设备文件');
  }
  let stat: ReturnType<typeof statSync>;
  try {
    stat = statSync(rawPath);
  } catch {
    throw new PreflightError('--extra-json-file 指定的文件不存在或不可读');
  }
  if (!stat.isFile()) {
    throw new PreflightError('--extra-json-file 只接受普通本地文件');
  }
  if (stat.size > MAX_PATCH_BYTES) {
    throw new PreflightError(`--extra-json 文件不能超过 ${MAX_PATCH_BYTES} 字节`);
  }
  const buffer = Buffer.alloc(MAX_PATCH_BYTES + 1);
  let total = 0;
  try {
    const fd = openSync(rawPath, 'r');
    try {
      while (total < buffer.length) {
        const bytes = readSync(fd, buffer, total, buffer.length - total, null);
        if (bytes === 0) break;
        total += bytes;
      }
    } finally {
      closeSync(fd);
    }
  } catch {
    throw new PreflightError('--extra-json-file 指定的文件不可读');
  }
  if (total > MAX_PATCH_BYTES) {
    throw new PreflightError(`--extra-json 文件不能超过 ${MAX_PATCH_BYTES} 字节`);
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buffer.subarray(0, total));
  } catch {
    throw new PreflightError('--extra-json-file 文件不是合法 UTF-8 编码');
  }
}

function isPlainObject(value: Json | undefined): value is Record<string, Json> {
  return (
    value !== null && value !== undefined && typeof value === 'object' && !Array.isArray(value)
  );
}

function collectLeafPaths(obj: Record<string, Json>, prefix = ''): string[] {
  const out: string[] = [];
  for (const [key, value] of Object.entries(obj)) {
    const next = prefix ? `${prefix}.${key}` : key;
    if (isPlainObject(value)) {
      const nested = collectLeafPaths(value, next);
      if (nested.length > 0) out.push(...nested);
      else out.push(next);
    } else {
      out.push(next);
    }
  }
  return out;
}

function isAncestorOf(candidate: string, target: string): boolean {
  return target.startsWith(`${candidate}.`);
}

/** 单渠道 GET 传输：只接受可确定编码的顶层标量，限制编码后长度。错误信息不回显输入字段名或内容。 */
export function assertPatchScalarOnly(patch: JsonObject): void {
  const params = new URLSearchParams();
  let entryIndex = 0;
  for (const [key, value] of Object.entries(patch)) {
    entryIndex++;
    if (value === null || typeof value === 'object') {
      throw new PreflightError(
        `--extra-json GET 渠道仅接受顶层字符串、有限数或布尔（第 ${entryIndex} 个成员）`,
      );
    }
    params.set(key, typeof value === 'string' ? value : JSON.stringify(value));
  }
  if (params.toString().length > MAX_GET_ENCODED_CHARS) {
    throw new PreflightError(`--extra-json GET 渠道编码后长度不能超过 ${MAX_GET_ENCODED_CHARS}`);
  }
}

function assertMergedGetLength(merged: Record<string, Json>): void {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(merged)) {
    if (value === undefined || value === null) continue;
    params.set(key, typeof value === 'string' ? value : JSON.stringify(value));
  }
  if (params.toString().length > MAX_GET_TOTAL_ENCODED_CHARS) {
    throw new PreflightError(
      `--extra-json 合并后 GET 查询串长度不能超过 ${MAX_GET_TOTAL_ENCODED_CHARS}`,
    );
  }
}

function toNullProtoJson(value: Json): Json {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map(toNullProtoJson);
  const out: Record<string, Json> = Object.create(null) as Record<string, Json>;
  for (const [key, child] of Object.entries(value)) {
    if (child !== undefined) out[key] = toNullProtoJson(child);
  }
  return out;
}

function toPlainJson(value: Json): Json {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map(toPlainJson);
  const out: Record<string, Json> = {};
  for (const [key, child] of Object.entries(value)) {
    if (child !== undefined) {
      Object.defineProperty(out, key, {
        value: toPlainJson(child),
        enumerable: true,
        writable: true,
        configurable: true,
      });
    }
  }
  return out;
}

/**
 * 将补丁递归合并入目标对象；禁止用对象覆盖非对象（或反向覆盖），
 * 防止补丁静默破坏上游接口既定的嵌套结构。
 */
function mergeObjectInto(target: Record<string, Json>, source: JsonObject, depth = 1): void {
  for (const [key, value] of Object.entries(source)) {
    if (value === undefined) continue;
    const existing = Object.hasOwn(target, key) ? target[key] : undefined;
    if (existing !== undefined) {
      const existingIsObj = isPlainObject(existing);
      const valueIsObj = isPlainObject(value);
      if (existingIsObj && valueIsObj) {
        mergeObjectInto(existing, value, depth + 1);
      } else if (existingIsObj !== valueIsObj) {
        throw new PreflightError(`--extra-json 不能用对象与非对象互相覆盖（第 ${depth} 层）`);
      } else {
        target[key] = toNullProtoJson(value);
      }
    } else {
      target[key] = toNullProtoJson(value);
    }
  }
}

export interface PatchMergeOptions {
  readonly patch: JsonObject;
  readonly protectedPaths: readonly string[];
  readonly scalarOnly: boolean;
}

/** 把补丁写入未受保护区域：默认值可覆盖，公共交集与受保护路径不可覆盖。错误信息不回显输入字段名或内容。 */
export function applyPatch(
  merged: Record<string, Json>,
  generated: Record<string, Json>,
  options: PatchMergeOptions,
): Record<string, Json> {
  assertPatchSafeFields(options.patch);
  if (options.scalarOnly) assertPatchScalarOnly(options.patch);

  const generatedLeafPaths = collectLeafPaths(generated);
  const allProtected = [...new Set([...options.protectedPaths, ...generatedLeafPaths])];

  const visit = (value: Json, path: readonly string[], depth: number): void => {
    if (!isPlainObject(value)) return;
    for (const [key, child] of Object.entries(value)) {
      const full = [...path, key].join('.');
      if (allProtected.some((p) => p === full || isAncestorOf(p, full))) {
        throw new PreflightError(`--extra-json 禁止覆盖公共交集或受保护字段（第 ${depth} 层）`);
      }
      if (allProtected.some((p) => isAncestorOf(full, p))) {
        if (!isPlainObject(child) || Object.keys(child).length === 0) {
          throw new PreflightError(`--extra-json 禁止整体替换受保护字段的祖先（第 ${depth} 层）`);
        }
      }
      if (child !== undefined) visit(child, [...path, key], depth + 1);
    }
  };
  visit(options.patch, [], 1);

  const sandbox = toNullProtoJson(merged) as Record<string, Json>;
  mergeObjectInto(sandbox, options.patch);
  if (options.scalarOnly) assertMergedGetLength(sandbox);
  return toPlainJson(sandbox) as Record<string, Json>;
}
