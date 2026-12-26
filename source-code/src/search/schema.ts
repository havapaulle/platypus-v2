/**
 * @module search/schema
 * 单渠道专属参数的声明式 Schema 引擎。
 * 职责：
 * 1. 基于 `OptionSpec[]` 解码单渠道专属参数（标量类型、范围、正则、枚举、可重复数组、互斥组）。
 * 2. 将默认值、公共交集生成参数、专属参数与 `--extra-json` 补丁按受保护路径安全合并。
 * 3. 在注册表加载期校验所有渠道 Schema 定义的合法性，并动态生成 `--provider <id> --help` 文档。
 */
import { CLI_COMMAND } from '../command.js';
import { TIER_LABELS } from '../providers/helpers.js';
import { validDay } from './date.js';
import type { PatchMergeOptions } from './patch.js';
import { applyPatch } from './patch.js';
import {
  type AnyWebProviderDescriptor,
  type CliArgument,
  type Json,
  type JsonObject,
  type OptionSpec,
  PreflightError,
  type ProviderExtra,
} from './types.js';

/** 禁止出现在点路径中的原型污染关键段。 */
const FORBIDDEN_SEGMENTS = new Set(['__proto__', 'constructor', 'prototype']);

/** 切分并校验点路径每一段，防止空段或原型链污染注入。 */
function validatePathSegments(path: string): readonly string[] {
  const segments = path.split('.');
  if (!segments.length || segments.some((s) => !s || FORBIDDEN_SEGMENTS.has(s))) {
    throw new PreflightError(`非法专属参数路径: --${path}`);
  }
  return segments;
}

function decodeScalar(spec: OptionSpec, raw: string | undefined, fullFlag: string): Json {
  if (raw === undefined) {
    if (spec.kind === 'bool' && spec.switch) return true;
    throw new PreflightError(`缺少参数值: ${fullFlag}`);
  }
  switch (spec.kind) {
    case 'text': {
      if (!raw.trim()) throw new PreflightError(`${fullFlag} 必须为非空文本`);
      if (spec.maxLength !== undefined && Array.from(raw).length > spec.maxLength) {
        throw new PreflightError(`${fullFlag} 长度不能超过 ${spec.maxLength} 字符`);
      }
      if (spec.pattern && !spec.pattern.test(raw)) {
        throw new PreflightError(
          spec.patternHint ? `${fullFlag} ${spec.patternHint}` : `${fullFlag} 格式无效`,
        );
      }
      return raw;
    }
    case 'int': {
      if (!/^-?\d+$/u.test(raw)) throw new PreflightError(`${fullFlag} 必须为整数`);
      const value = Number(raw);
      if (!Number.isSafeInteger(value)) throw new PreflightError(`${fullFlag} 超出安全整数范围`);
      if (spec.min !== undefined && value < spec.min) {
        throw new PreflightError(`${fullFlag} 不能小于 ${spec.min}`);
      }
      if (spec.max !== undefined && value > spec.max) {
        throw new PreflightError(`${fullFlag} 不能大于 ${spec.max}`);
      }
      return value;
    }
    case 'number': {
      if (!/^-?(?:0|[1-9]\d*)(?:\.\d+)?$/u.test(raw)) {
        throw new PreflightError(`${fullFlag} 必须为有限数字`);
      }
      const value = Number(raw);
      if (!Number.isFinite(value)) throw new PreflightError(`${fullFlag} 必须为有限数字`);
      if (spec.min !== undefined && value < spec.min) {
        throw new PreflightError(`${fullFlag} 不能小于 ${spec.min}`);
      }
      if (spec.max !== undefined && value > spec.max) {
        throw new PreflightError(`${fullFlag} 不能大于 ${spec.max}`);
      }
      return value;
    }
    case 'bool': {
      if (raw === 'true') return true;
      if (raw === 'false') return false;
      throw new PreflightError(`${fullFlag} 必须为 true 或 false`);
    }
    case 'enum': {
      if (!spec.choices?.includes(raw)) {
        throw new PreflightError(`${fullFlag} 必须为: ${spec.choices?.join(', ') ?? ''}`);
      }
      return raw;
    }
    case 'day': {
      if (!validDay(raw)) {
        throw new PreflightError(`${fullFlag} 必须为有效日期 YYYY-MM-DD`);
      }
      return raw;
    }
  }
}

/**
 * 解码单个渠道的专属命令行参数并输出带名义品牌的 `ProviderExtra`。
 * 校验顺序：路径段合法性 -> 受保护路径拦截 -> Schema 存在性 -> 类型/范围解码 -> 互斥组与父子路径冲突检查。
 */
export function decodeExtensionArgs<
  Name extends string,
  E extends ProviderExtra<Name, JsonObject> = ProviderExtra<Name, JsonObject>,
>(
  provider: Name,
  specs: readonly OptionSpec[],
  protectedPaths: readonly string[],
  tokens: readonly CliArgument[],
): E {
  if (!tokens.length) return {} as E;
  const specMap = new Map<string, OptionSpec>(specs.map((spec) => [spec.flag, spec]));
  const protectedSet = new Set(protectedPaths);
  const values = new Map<string, Json[]>();

  for (const token of tokens) {
    validatePathSegments(token.path);
    const fullFlag = `--${token.path}`;
    if (
      protectedSet.has(token.path) ||
      protectedPaths.some((p) => token.path.startsWith(`${p}.`) || p.startsWith(`${token.path}.`))
    ) {
      throw new PreflightError(`${fullFlag} 由公共交集参数管理，禁止通过专属参数覆盖`);
    }
    const spec = specMap.get(token.path);
    if (!spec) {
      throw new PreflightError(
        `未知专属参数: ${fullFlag}（可用 --provider ${provider} --help 查看）`,
      );
    }
    const decoded = decodeScalar(spec, token.raw, fullFlag);
    const list = values.get(spec.flag);
    if (list) {
      if (!spec.many) {
        throw new PreflightError(`重复专属参数: ${fullFlag}`);
      }
      list.push(decoded);
      if (spec.maxItems !== undefined && list.length > spec.maxItems) {
        throw new PreflightError(`${fullFlag} 最多允许 ${spec.maxItems} 项`);
      }
    } else {
      values.set(spec.flag, [decoded]);
    }
  }

  // 检查父子路径冲突与互斥组
  const presentFlags = new Set(values.keys());
  for (const flag of presentFlags) {
    const spec = specMap.get(flag);
    if (spec?.excludes) {
      for (const excluded of spec.excludes) {
        if (presentFlags.has(excluded)) {
          throw new PreflightError(`--${flag} 与 --${excluded} 互斥`);
        }
      }
    }
    for (const other of presentFlags) {
      if (other !== flag && other.startsWith(`${flag}.`)) {
        throw new PreflightError(`--${flag} 与 --${other} 不能同时传入`);
      }
    }
  }

  const result: Record<string, Json> = {};
  for (const [flag, list] of values.entries()) {
    const spec = specMap.get(flag);
    if (!spec) continue;
    result[flag] = spec.many ? list : (list[0] as Json);
  }
  return result as E;
}

function deepCloneJson(value: Json): Json {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map(deepCloneJson);
  const out: Record<string, Json> = {};
  for (const [k, v] of Object.entries(value)) {
    if (v !== undefined) {
      Object.defineProperty(out, k, {
        value: deepCloneJson(v),
        enumerable: true,
        writable: true,
        configurable: true,
      });
    }
  }
  return out;
}

function setLeafPath(target: Record<string, Json>, path: readonly string[], value: Json): void {
  let current: Record<string, Json> = target;
  for (let i = 0; i < path.length - 1; i++) {
    const seg = path[i] as string;
    const next = Object.hasOwn(current, seg) ? current[seg] : undefined;
    if (next !== null && typeof next === 'object' && !Array.isArray(next)) {
      current = next as Record<string, Json>;
    } else {
      const created: Record<string, Json> = {};
      Object.defineProperty(current, seg, {
        value: created,
        enumerable: true,
        writable: true,
        configurable: true,
      });
      current = created;
    }
  }
  const leaf = path[path.length - 1] as string;
  Object.defineProperty(current, leaf, {
    value: deepCloneJson(value),
    enumerable: true,
    writable: true,
    configurable: true,
  });
}

function hasPath(obj: Record<string, Json>, path: readonly string[]): boolean {
  let current: Json = obj;
  for (const seg of path) {
    if (current === null || typeof current !== 'object' || Array.isArray(current)) return false;
    if (!Object.hasOwn(current, seg)) return false;
    current = (current as Record<string, Json>)[seg] as Json;
  }
  return true;
}

function isProtectedPath(pathStr: string, generatedPaths: readonly string[]): boolean {
  return generatedPaths.some(
    (p) => pathStr === p || pathStr.startsWith(`${p}.`) || p.startsWith(`${pathStr}.`),
  );
}

function collectLeafPaths(obj: Record<string, Json>, prefix = ''): string[] {
  const out: string[] = [];
  for (const [k, v] of Object.entries(obj)) {
    const next = prefix ? `${prefix}.${k}` : k;
    if (v !== null && typeof v === 'object' && !Array.isArray(v)) {
      out.push(...collectLeafPaths(v as Record<string, Json>, next));
    } else {
      out.push(next);
    }
  }
  return out;
}

/**
 * 合并单渠道最终请求参数：默认值 -> 公共交集生成字段 -> 专属参数 -> 可选 `--extra-json` 补丁。
 * 之所以对顶层对象做叶子级合并并追踪 `generatedPaths`，是为了在保留默认值中嵌套字段
 * （如 `advanced_settings`）的同时，绝对禁止专属参数或补丁覆盖公共交集管理的字段。
 */
export function mergeProviderParams<Name extends string>(
  provider: Name,
  specs: readonly OptionSpec[],
  defaults: JsonObject,
  generated: JsonObject,
  extra: ProviderExtra<NoInfer<Name>, JsonObject>,
  patch?: PatchMergeOptions,
): JsonObject {
  const merged = deepCloneJson(defaults) as Record<string, Json>;
  // 将公共生成的字段合并入默认对象（叶子级合并，保证嵌套对象如 advanced_settings 完整）
  for (const [k, v] of Object.entries(generated)) {
    if (v === undefined) continue;
    if (
      v !== null &&
      typeof v === 'object' &&
      !Array.isArray(v) &&
      merged[k] !== null &&
      typeof merged[k] === 'object' &&
      !Array.isArray(merged[k])
    ) {
      merged[k] = { ...(merged[k] as Record<string, Json>), ...(v as Record<string, Json>) };
    } else {
      merged[k] = deepCloneJson(v);
    }
  }

  const generatedPaths = collectLeafPaths(generated as Record<string, Json>);
  const specMap = new Map<string, OptionSpec>(specs.map((s) => [s.flag, s]));

  for (const [flag, value] of Object.entries(extra)) {
    if (value === undefined) continue;
    const spec = specMap.get(flag);
    if (!spec) continue;
    const dotPath = spec.path.join('.');
    if (isProtectedPath(dotPath, generatedPaths)) {
      throw new PreflightError(`--${flag} 与公共交集生成的上游参数冲突，请只使用交集参数`);
    }
    if (spec.excludes) {
      for (const excluded of spec.excludes) {
        const excludedSpec = specMap.get(excluded);
        const targetPath = excludedSpec ? excludedSpec.path : excluded.split('.');
        if (hasPath(merged, targetPath)) {
          // 仅撤销默认值中的互斥项；如果是公共生成则前面已拦截
          let parent: Record<string, Json> = merged;
          for (let i = 0; i < targetPath.length - 1; i++) {
            parent = parent[targetPath[i] as string] as Record<string, Json>;
          }
          delete parent[targetPath[targetPath.length - 1] as string];
        }
      }
    }
    setLeafPath(merged, spec.path, value);
  }

  if (patch) return applyPatch(merged, generated as Record<string, Json>, patch);
  return merged;
}

/** 注册期校验：短名唯一、逐段合法、不占用保留名，且不与受保护路径重叠。 */
export function validateProviderOptions(
  provider: string,
  specs: readonly OptionSpec[],
  protectedPaths: readonly string[],
  reservedFlags: ReadonlySet<string>,
): void {
  const seen = new Set<string>();
  const seenPaths = new Set<string>();
  for (const spec of specs) {
    if (seen.has(spec.flag)) {
      throw new Error(`渠道 ${provider} 重复定义选项: ${spec.flag}`);
    }
    seen.add(spec.flag);
    if (!spec.flag || spec.flag.startsWith('.') || spec.flag.endsWith('.')) {
      throw new Error(`渠道 ${provider} 选项名非法: ${spec.flag}`);
    }
    const segments = spec.path;
    if (!segments.length || segments.some((s) => !s || FORBIDDEN_SEGMENTS.has(s))) {
      throw new Error(`渠道 ${provider} 选项路径非法: ${spec.flag}`);
    }
    const dotPath = segments.join('.');
    if (dotPath !== spec.flag) {
      throw new Error(`渠道 ${provider} 选项名与路径不一致: ${spec.flag}`);
    }
    if (seenPaths.has(dotPath)) {
      throw new Error(`渠道 ${provider} 选项路径冲突: ${dotPath}`);
    }
    seenPaths.add(dotPath);
    const firstSegment = segments[0] as string;
    if (reservedFlags.has(spec.flag) || reservedFlags.has(firstSegment)) {
      throw new Error(`渠道 ${provider} 选项 ${spec.flag} 与保留名冲突`);
    }
    if (
      protectedPaths.some(
        (p) => p === dotPath || dotPath.startsWith(`${p}.`) || p.startsWith(`${dotPath}.`),
      )
    ) {
      throw new Error(`渠道 ${provider} 选项 ${spec.flag} 与受保护路径冲突`);
    }
  }
}

/** 根据渠道描述符与 `OptionSpec[]` 自动渲染单渠道帮助文本，保证文档与校验逻辑单一信源。 */
export function formatProviderHelp(descriptor: AnyWebProviderDescriptor): string {
  const envLine = descriptor.requiredConfig.length
    ? descriptor.requiredConfig.join(', ')
    : '(免 Key，无需环境变量)';
  const lines: string[] = [
    `渠道: ${descriptor.name} (${descriptor.summary})`,
    `分档: ${descriptor.tier} 档（${TIER_LABELS[descriptor.tier]}）`,
    `简介: ${descriptor.platypusProviderDescription}`,
    `用法: ${CLI_COMMAND} --provider ${descriptor.name} --search <关键词> [--limit 5] [公共交集选项] [专属选项]`,
    `环境变量: ${envLine}`,
    `默认 RRF 系数: ${descriptor.web.capabilities.coefficient} | 传输: ${descriptor.web.capabilities.transport} | 日期支持: ${descriptor.web.capabilities.dates}`,
    '',
    '专属选项（单渠道专用，自动从 schema 生成）:',
  ];
  if (!descriptor.options.length) {
    lines.push('  (无专属选项)');
  } else {
    for (const spec of descriptor.options) {
      const repeatParts: string[] = [];
      if (spec.many) {
        repeatParts.push(
          spec.maxItems !== undefined ? `重复传参，最多 ${spec.maxItems} 项` : '重复传参',
        );
      }
      const typeTag = spec.many ? `${spec.kind}[] (${repeatParts.join(', ')})` : spec.kind;
      const choiceTag = spec.choices ? ` (${spec.choices.join('|')})` : '';
      const rangeParts: string[] = [];
      if (spec.min !== undefined && spec.max !== undefined) {
        rangeParts.push(`范围:${spec.min}..${spec.max}`);
      } else if (spec.min !== undefined) {
        rangeParts.push(`>=${spec.min}`);
      } else if (spec.max !== undefined) {
        rangeParts.push(`<=${spec.max}`);
      }
      if (spec.maxLength !== undefined) rangeParts.push(`≤${spec.maxLength}字符`);
      const rangeTag = rangeParts.length ? ` [${rangeParts.join(', ')}]` : '';
      const defTag = spec.defaultHint ? ` 默认:${spec.defaultHint}` : '';
      const excludeTag = spec.excludes?.length
        ? ` 互斥:${spec.excludes.map((e) => `--${e}`).join(', ')}`
        : '';
      const switchTag = spec.kind === 'bool' && spec.switch ? ' (可省值表示 true)' : '';
      lines.push(
        `  --${spec.flag} <${typeTag}${choiceTag}>${rangeTag}${switchTag}${defTag}${excludeTag} — ${spec.help}`,
      );
    }
  }
  lines.push(
    '',
    `受保护路径（由公共交集管理，禁止专属参数或补丁覆盖）: ${descriptor.protectedPaths.join(', ')}`,
    '',
    '逃生通道（仅单渠道，与上述专属选项互斥）:',
    "  --extra-json '<对象>' | --extra-json-file <路径>",
    '  仅用于上游已变、schema 尚未覆盖的字段；不可覆盖公共交集字段或传输/鉴权字段。',
  );
  return lines.join('\n');
}
