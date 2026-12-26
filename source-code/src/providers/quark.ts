/**
 * @module providers/quark
 * 夸克/神马搜索 HTML 统一网页搜索适配器（C 档免 Key 免费兜底，GET `/s`）。
 * 关键设计：
 * 1. 基于 `parse5` 提取 `<script type="application/json">` 中的水合结果卡片（`data.initialData`），
 *    过滤站内跳转域名（`sm.cn`/`quark.cn`），并将有效 Unix 秒时间戳归一化为 ISO UTC 供本地 `utcDay` 复核。
 * 2. 多层反爬（阿里系 baxia/punish/captcha）精准判定：
 *    - 活性 DOM 拦截节点（class/id/form action/iframe & script src）与 HTML 注释 `rgv587_flag:`；
 *    - 对可执行 JS 脚本先做快速关键字预检，再使用 `acorn` 解析 AST 并维护词法作用域与条件分支快照，
 *      静态追踪 `_config_` / `location` 重定向及 `Object.assign`/`freeze` 合并后的最终属性，
 *      同时豁免落入查询回显字段（如 `query`/`wd`）或 `encodeURIComponent` 的数据字面量，
 *      既能识破变量间接引用与作用域遮蔽的真实 punish 脚本，又不会把用户搜索反爬关键词时的页面回显误判为拦截。
 */
import * as acorn from 'acorn';
import { computeCandidateCount, truncateSnippet } from '../search/filter.js';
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
import {
  type HtmlDocument,
  asRecord,
  asText,
  endpointUrl,
  extractVisibleText,
  findFirstActiveElement,
  getElementAttr,
  getElementRawText,
  getElementTokens,
  isCommentNode,
  isHtmlElement,
  normalizeHtmlText,
  parseHtmlDocument,
  stripHtmlTags,
  walkActiveElements,
  walkActiveNodes,
} from './helpers.js';

const OPTIONS: readonly OptionSpec[] = [
  {
    flag: 'page',
    path: ['page'],
    kind: 'int',
    min: 1,
    max: 10,
    help: '分页页码 (1-10)',
  },
];

const PROTECTED_PATHS = ['q'] as const;

const QUARK_BASE_URL = 'https://quark.sm.cn/s';

const QUARK_PUNISH_COMMENT_RE = /^\s*rgv587_flag\s*:/iu;

const QUARK_BLOCKED_TAGS = new Set(['div', 'form', 'iframe', 'section', 'main']);

const QUARK_BLOCKED_CLASS_TOKENS = new Set([
  'captcha',
  'captcha-box',
  'captcha-container',
  'punish',
  'baxia-dialog',
  'baxia-punish',
  'nc_1_wrapper',
  'nc_wrapper',
  'waf-nc',
]);

const QUARK_BLOCKED_IDENT_RE =
  /(?<![\w-])(?:captcha|captcha-box|captcha-container|punish|baxia-dialog|baxia-punish|nc_1_wrapper|nc_wrapper|waf-nc)(?![\w-])/iu;

const QUARK_BLOCKED_ACTION_PATH_RE = /(?:_____tmd_____\/punish|captcha|punish|challenge)/iu;

const QUARK_BLOCKED_SRC_PATH_RE = /_____tmd_____\/punish|nocaptcha|baxia-punish/iu;

const QUARK_INTERSTITIAL_TITLE_TEXT_RE =
  /^(?:安全验证|人机验证|滑动验证|访问验证|Captcha|Security Verification)$/iu;

const QUARK_VISIBLE_CHALLENGE_RE =
  /请完成(?:安全|人机)验证|请拖动滑块|人机身份验证|访问过于频繁[^。！\n]{0,20}验证|verify you are human|please solve the challenge/iu;

const QUARK_EMPTY_RE = /没有找到相关结果|抱歉[，,]?\s*没有找到|未找到相关结果|暂无搜索结果/iu;

const QUARK_INTERNAL_HOST_RE = /(?:^|\.)(?:sm\.cn|quark\.cn)$/iu;

const QUARK_SCRIPT_PRECHECK_RE =
  /_config_|_____tmd_____|x5secdata|rgv587_flag|captcha|punish|location|\\[xu]/iu;

const QUARK_PUNISH_ACTION_RE = /^(?:captcha|punish|deny)$/iu;

const QUARK_PUNISH_PATH_RE = /\/_____tmd_____\/punish(?:\/|$)/iu;

const QUARK_QUERY_FIELD_RE =
  /^(?:q|query|kw|keyword|keywords|wd|word|title|search|search_?word|search_?query|raw_?query|orig(?:in(?:al)?)?_?query|display_?query|input_?query|user_?query|q_?text|query_?text|query_?str|search_?text|text)$/iu;

const EXECUTABLE_JS_SCRIPT_TYPES = new Set([
  '',
  'module',
  'application/ecmascript',
  'application/javascript',
  'application/x-ecmascript',
  'application/x-javascript',
  'text/ecmascript',
  'text/javascript',
  'text/javascript1.0',
  'text/javascript1.1',
  'text/javascript1.2',
  'text/javascript1.3',
  'text/javascript1.4',
  'text/javascript1.5',
  'text/jscript',
  'text/livescript',
  'text/x-ecmascript',
  'text/x-javascript',
]);

const GLOBAL_LOCATION_HOSTS = new Set([
  'window',
  'document',
  'self',
  'top',
  'parent',
  'globalThis',
]);

type AstNode = acorn.AnyNode;

type BindingValue =
  | { readonly kind: 'opaque' }
  | { readonly kind: 'strings'; readonly values: readonly string[] }
  | { readonly kind: 'objects'; readonly objects: readonly StaticObject[] };

type AstScope = {
  readonly parent: AstScope | null;
  readonly isVarScope: boolean;
  readonly bindings: Map<string, BindingValue>;
  readonly declared: Set<string>;
};

type StaticProp = {
  readonly key: string;
  readonly values: readonly string[] | null;
  readonly nestedObjects: readonly StaticObject[] | null;
};

type StaticObject = {
  readonly props: readonly StaticProp[];
};
function isExecutableJsScriptType(mediaType: string): boolean {
  return EXECUTABLE_JS_SCRIPT_TYPES.has(mediaType);
}

function isQuarkPunishUrl(raw: string, allowRelative: boolean): boolean {
  const trimmed = raw.trim();
  if (!trimmed || /\s/u.test(trimmed)) return false;
  if (!allowRelative && !/^(?:https?:\/\/|\/\/|\/)/iu.test(trimmed)) return false;
  const parsed = URL.parse(trimmed, QUARK_BASE_URL);
  if (!parsed || (parsed.protocol !== 'http:' && parsed.protocol !== 'https:')) return false;
  if (QUARK_PUNISH_PATH_RE.test(parsed.pathname)) return true;
  const x5secdata = parsed.searchParams.get('x5secdata');
  return x5secdata !== null && x5secdata.trim().length > 0;
}

function isQuarkBlockedFormAction(rawAction: string): boolean {
  const action = rawAction.trim();
  if (!action) return false;
  const parsed = URL.parse(action, QUARK_BASE_URL);
  if (!parsed || (parsed.protocol !== 'http:' && parsed.protocol !== 'https:')) return false;
  if (QUARK_BLOCKED_ACTION_PATH_RE.test(parsed.pathname)) return true;
  const x5secdata = parsed.searchParams.get('x5secdata');
  return x5secdata !== null && x5secdata.trim().length > 0;
}

function isQuarkBlockedSrc(rawSrc: string): boolean {
  const src = rawSrc.trim();
  if (!src) return false;
  const parsed = URL.parse(src, QUARK_BASE_URL);
  if (!parsed || (parsed.protocol !== 'http:' && parsed.protocol !== 'https:')) return false;
  if (QUARK_BLOCKED_SRC_PATH_RE.test(parsed.pathname)) return true;
  const x5secdata = parsed.searchParams.get('x5secdata');
  return x5secdata !== null && x5secdata.trim().length > 0;
}

// 词法作用域边界：同名绑定不会跨块泄漏到兄弟块。
const SCOPE_NODE_TYPES = new Set([
  'Program',
  'BlockStatement',
  'StaticBlock',
  'FunctionDeclaration',
  'FunctionExpression',
  'ArrowFunctionExpression',
  'CatchClause',
  'ForStatement',
  'ForInStatement',
  'ForOfStatement',
  'SwitchStatement',
]);

const VAR_SCOPE_NODE_TYPES = new Set([
  'Program',
  'StaticBlock',
  'FunctionDeclaration',
  'FunctionExpression',
  'ArrowFunctionExpression',
]);

const URL_ENCODE_HELPER_NAMES = new Set(['encodeURIComponent']);

const TRANSPARENT_DATA_HELPER_NAMES = new Set([
  'String',
  'Number',
  'Boolean',
  'decodeURIComponent',
  'encodeURI',
  'decodeURI',
  'escape',
  'unescape',
  ...URL_ENCODE_HELPER_NAMES,
]);

const DATA_STRING_METHODS = new Set([
  'trim',
  'trimStart',
  'trimEnd',
  'toLowerCase',
  'toUpperCase',
  'toLocaleLowerCase',
  'toLocaleUpperCase',
  'slice',
  'substring',
  'substr',
  'replace',
  'replaceAll',
  'toString',
  'valueOf',
  'normalize',
]);

function evalStaticLiteralString(node: AstNode): string | null {
  if (node.type === 'Literal') {
    return typeof node.value === 'string' ? node.value : null;
  }
  if (node.type === 'TemplateLiteral') {
    if (node.expressions.length !== 0) return null;
    const quasi = node.quasis[0];
    if (!quasi) return null;
    return quasi.value.cooked ?? quasi.value.raw;
  }
  return null;
}

function getPropertyKeyName(prop: acorn.Property | acorn.AssignmentProperty): string | null {
  if (!prop.computed && prop.key.type === 'Identifier') return prop.key.name;
  return evalStaticLiteralString(prop.key);
}

function getMemberPropertyName(member: acorn.MemberExpression): string | null {
  if (!member.computed && member.property.type === 'Identifier') return member.property.name;
  return evalStaticLiteralString(member.property);
}

function isConfigTarget(node: AstNode): boolean {
  if (node.type === 'Identifier') return node.name === '_config_';
  if (node.type === 'MemberExpression') return getMemberPropertyName(node) === '_config_';
  return false;
}

function isGlobalHostChain(node: AstNode, depth = 0): boolean {
  if (depth > 4) return false;
  if (node.type === 'ThisExpression') return true;
  if (node.type === 'Identifier') return GLOBAL_LOCATION_HOSTS.has(node.name);
  if (node.type === 'MemberExpression') {
    const prop = getMemberPropertyName(node);
    return (
      prop !== null && GLOBAL_LOCATION_HOSTS.has(prop) && isGlobalHostChain(node.object, depth + 1)
    );
  }
  return false;
}

function isLocationObject(node: AstNode): boolean {
  if (node.type === 'Identifier') return node.name === 'location';
  if (node.type === 'MemberExpression' && getMemberPropertyName(node) === 'location') {
    return isGlobalHostChain(node.object);
  }
  return false;
}

function childAstNodes(node: AstNode): AstNode[] {
  const out: AstNode[] = [];
  for (const [key, value] of Object.entries(node)) {
    if (key === 'type' || key === 'start' || key === 'end' || key === 'loc' || key === 'range') {
      continue;
    }
    if (!value || typeof value !== 'object') continue;
    if (Array.isArray(value)) {
      for (const item of value) {
        if (item && typeof item === 'object' && 'type' in item) out.push(item as AstNode);
      }
    } else if ('type' in value) {
      out.push(value as AstNode);
    }
  }
  return out;
}

const MAX_STATIC_CANDIDATES = 16;

function createScope(parent: AstScope | null, isVarScope: boolean): AstScope {
  return { parent, isVarScope, bindings: new Map(), declared: new Set() };
}

function findVarScope(scope: AstScope): AstScope {
  let current: AstScope = scope;
  while (!current.isVarScope && current.parent) {
    current = current.parent;
  }
  return current;
}

function collectPatternIdentifiers(pattern: AstNode | null | undefined, out: string[]): void {
  if (!pattern) return;
  if (pattern.type === 'Identifier') {
    out.push(pattern.name);
    return;
  }
  if (pattern.type === 'AssignmentPattern') {
    collectPatternIdentifiers(pattern.left, out);
    return;
  }
  if (pattern.type === 'RestElement') {
    collectPatternIdentifiers(pattern.argument, out);
    return;
  }
  if (pattern.type === 'ArrayPattern') {
    for (const elem of pattern.elements) {
      if (elem) collectPatternIdentifiers(elem, out);
    }
    return;
  }
  if (pattern.type === 'ObjectPattern') {
    for (const prop of pattern.properties) {
      if (prop.type === 'RestElement') {
        collectPatternIdentifiers(prop.argument, out);
      } else {
        collectPatternIdentifiers(prop.value, out);
      }
    }
  }
}

function declareInScope(scope: AstScope, name: string, value: BindingValue): void {
  scope.declared.add(name);
  scope.bindings.set(name, value);
}

function assignInScope(scope: AstScope, name: string, value: BindingValue): void {
  let current: AstScope | null = scope;
  while (current) {
    if (current.declared.has(name)) {
      current.bindings.set(name, value);
      return;
    }
    current = current.parent;
  }
  scope.bindings.set(name, value);
}

function lookupBinding(name: string, scope: AstScope): BindingValue | null {
  let current: AstScope | null = scope;
  while (current) {
    const found = current.bindings.get(name);
    if (found) return found;
    current = current.parent;
  }
  return null;
}

function mergeStringSets(
  left: readonly string[] | null,
  right: readonly string[] | null,
): string[] | null {
  if (!left && !right) return null;
  const out = [...(left ?? []), ...(right ?? [])];
  return out.length > MAX_STATIC_CANDIDATES ? out.slice(0, MAX_STATIC_CANDIDATES) : out;
}

function unionObjectCandidates(
  left: readonly StaticObject[] | null,
  right: readonly StaticObject[] | null,
): StaticObject[] | null {
  if (!left && !right) return null;
  const out = [...(left ?? []), ...(right ?? [])];
  return out.length > MAX_STATIC_CANDIDATES ? out.slice(0, MAX_STATIC_CANDIDATES) : out;
}

function mergeObjectCandidates(
  left: readonly StaticObject[],
  right: readonly StaticObject[],
): StaticObject[] {
  const out: StaticObject[] = [];
  for (const l of left) {
    for (const r of right) {
      out.push({ props: [...l.props, ...r.props] });
      if (out.length >= MAX_STATIC_CANDIDATES) return out;
    }
  }
  return out;
}

// 静态求值表达式到所有可确定的字符串值；标识符按当前词法作用域读取已求值绑定。
function evalStrings(node: AstNode, scope: AstScope, depth: number): string[] | null {
  if (depth > 12) return null;
  if (node.type === 'Literal') {
    return typeof node.value === 'string' ? [node.value] : null;
  }
  if (node.type === 'TemplateLiteral') {
    if (node.expressions.length !== 0) return null;
    const quasi = node.quasis[0];
    if (!quasi) return null;
    return [quasi.value.cooked ?? quasi.value.raw];
  }
  if (node.type === 'Identifier') {
    const binding = lookupBinding(node.name, scope);
    return binding?.kind === 'strings' ? [...binding.values] : null;
  }
  if (node.type === 'BinaryExpression') {
    if (node.operator !== '+') return null;
    const left = evalStrings(node.left, scope, depth + 1);
    const right = evalStrings(node.right, scope, depth + 1);
    if (!left || !right || left.length * right.length > MAX_STATIC_CANDIDATES) return null;
    const out: string[] = [];
    for (const l of left) {
      for (const r of right) out.push(l + r);
    }
    return out;
  }
  if (node.type === 'LogicalExpression') {
    return mergeStringSets(
      evalStrings(node.left, scope, depth + 1),
      evalStrings(node.right, scope, depth + 1),
    );
  }
  if (node.type === 'ConditionalExpression') {
    return mergeStringSets(
      evalStrings(node.consequent, scope, depth + 1),
      evalStrings(node.alternate, scope, depth + 1),
    );
  }
  if (node.type === 'SequenceExpression') {
    const last = node.expressions.at(-1);
    return last ? evalStrings(last, scope, depth + 1) : null;
  }
  if (node.type === 'AssignmentExpression') {
    return evalStrings(node.right, scope, depth + 1);
  }
  if (node.type === 'CallExpression') {
    const arg = node.arguments[0];
    if (node.callee.type === 'Identifier' && TRANSPARENT_DATA_HELPER_NAMES.has(node.callee.name)) {
      return arg ? evalStrings(arg, scope, depth + 1) : null;
    }
    if (node.callee.type === 'MemberExpression') {
      const method = getMemberPropertyName(node.callee);
      if (method !== null && DATA_STRING_METHODS.has(method)) {
        const base = evalStrings(node.callee.object, scope, depth + 1);
        if (!base) return null;
        return method === 'trim' ? base.map((value) => value.trim()) : base;
      }
    }
    return null;
  }
  return null;
}

function evalObjectAssign(
  args: readonly AstNode[],
  scope: AstScope,
  depth: number,
): StaticObject[] | null {
  let acc: StaticObject[] | null = null;
  for (const arg of args) {
    const nested = evalStaticObjects(arg, scope, depth + 1);
    if (!nested) continue;
    acc = acc ? mergeObjectCandidates(acc, nested) : [...nested];
  }
  return acc;
}

// 展平对象字面量、Object.freeze/seal、Object.assign 为候选对象集合。
// Object.assign 按源顺序合并属性表（后继源覆盖先前源）；条件/逻辑分支保留为独立候选，互不覆盖。
function evalStaticObjects(node: AstNode, scope: AstScope, depth: number): StaticObject[] | null {
  if (depth > 12) return null;
  if (node.type === 'ObjectExpression') {
    let candidates: StaticObject[] = [{ props: [] }];
    for (const prop of node.properties) {
      if (prop.type === 'SpreadElement') {
        const nested = evalStaticObjects(prop.argument, scope, depth + 1);
        if (nested) candidates = mergeObjectCandidates(candidates, nested);
        continue;
      }
      const key = getPropertyKeyName(prop);
      if (key === null) continue;
      const staticProp: StaticProp = {
        key,
        values: evalStrings(prop.value, scope, depth + 1),
        nestedObjects: evalStaticObjects(prop.value, scope, depth + 1),
      };
      candidates = candidates.map((obj) => ({ props: [...obj.props, staticProp] }));
    }
    return candidates;
  }
  if (node.type === 'Identifier') {
    const binding = lookupBinding(node.name, scope);
    return binding?.kind === 'objects' ? [...binding.objects] : null;
  }
  if (node.type === 'AssignmentExpression') {
    return evalStaticObjects(node.right, scope, depth + 1);
  }
  if (node.type === 'SequenceExpression') {
    const last = node.expressions.at(-1);
    return last ? evalStaticObjects(last, scope, depth + 1) : null;
  }
  if (node.type === 'LogicalExpression') {
    if (node.operator === '&&') {
      return evalStaticObjects(node.right, scope, depth + 1);
    }
    const left = evalStaticObjects(node.left, scope, depth + 1);
    if (node.left.type === 'ObjectExpression' && left) {
      return left;
    }
    return unionObjectCandidates(left, evalStaticObjects(node.right, scope, depth + 1));
  }
  if (node.type === 'ConditionalExpression') {
    return unionObjectCandidates(
      evalStaticObjects(node.consequent, scope, depth + 1),
      evalStaticObjects(node.alternate, scope, depth + 1),
    );
  }
  if (
    node.type === 'CallExpression' &&
    node.callee.type === 'MemberExpression' &&
    node.callee.object.type === 'Identifier' &&
    node.callee.object.name === 'Object'
  ) {
    const method = getMemberPropertyName(node.callee);
    if ((method === 'freeze' || method === 'seal') && node.arguments[0]) {
      return evalStaticObjects(node.arguments[0], scope, depth + 1);
    }
    if (method === 'assign') {
      return evalObjectAssign(node.arguments, scope, depth);
    }
  }
  return null;
}

function evalBindingValue(node: AstNode, scope: AstScope): BindingValue {
  const strings = evalStrings(node, scope, 0);
  if (strings) return { kind: 'strings', values: strings };
  const objects = evalStaticObjects(node, scope, 0);
  if (objects) return { kind: 'objects', objects };
  return { kind: 'opaque' };
}

function hasNonEmptyString(node: AstNode, scope: AstScope): boolean {
  return evalStrings(node, scope, 0)?.some((value) => value.trim().length > 0) ?? false;
}

function locationTargetIsPunish(
  node: AstNode,
  scope: AstScope,
  mode: 'full' | 'search' | 'pathname',
): boolean {
  const values = evalStrings(node, scope, 0);
  if (!values) return false;
  return values.some((value) => {
    if (mode === 'search') {
      const trimmed = value.trim();
      return (
        trimmed.length > 0 &&
        isQuarkPunishUrl(trimmed.startsWith('?') ? trimmed : `?${trimmed}`, true)
      );
    }
    if (mode === 'pathname') {
      const trimmed = value.trim();
      return (
        trimmed.length > 0 &&
        isQuarkPunishUrl(trimmed.startsWith('/') ? trimmed : `/${trimmed}`, true)
      );
    }
    return isQuarkPunishUrl(value, true);
  });
}

function isPunishStaticObject(obj: StaticObject, depth: number): boolean {
  if (depth > 6) return false;
  // Resolve each distinct key to its final (last) occurrence so later
  // Object.assign sources / duplicate keys override earlier values.
  const finals = new Map<string, StaticProp>();
  for (const prop of obj.props) {
    finals.set(prop.key.toLowerCase(), prop);
  }
  for (const prop of finals.values()) {
    if (isPunishScalar(prop.key, prop.values, prop.nestedObjects, depth + 1)) {
      return true;
    }
  }
  return false;
}

function isPunishStaticObjects(objects: readonly StaticObject[] | null, depth = 0): boolean {
  return objects?.some((obj) => isPunishStaticObject(obj, depth)) ?? false;
}

function isPunishScalar(
  key: string,
  values: readonly string[] | null,
  nestedObjects: readonly StaticObject[] | null,
  depth: number,
): boolean {
  const lower = key.toLowerCase();
  if (lower === 'action') {
    return values?.some((value) => QUARK_PUNISH_ACTION_RE.test(value.trim())) ?? false;
  }
  if (lower === 'x5secdata' || lower === 'rgv587_flag') {
    return values?.some((value) => value.trim().length > 0) ?? false;
  }
  if (QUARK_QUERY_FIELD_RE.test(lower)) return false;
  if (values?.some((value) => isQuarkPunishUrl(value, true))) return true;
  return isPunishStaticObjects(nestedObjects, depth + 1);
}

function configValueIsPunish(node: AstNode, scope: AstScope): boolean {
  return isPunishStaticObjects(evalStaticObjects(node, scope, 0));
}

function isTransparentDataWrapper(parent: AstNode, child: AstNode): boolean {
  if (parent.type === 'MemberExpression') return parent.object === child;
  if (parent.type === 'ChainExpression') return parent.expression === child;
  if (parent.type === 'BinaryExpression' || parent.type === 'LogicalExpression') {
    return parent.left === child || parent.right === child;
  }
  if (parent.type === 'ConditionalExpression') {
    return parent.test === child || parent.consequent === child || parent.alternate === child;
  }
  if (parent.type === 'SequenceExpression') {
    return parent.expressions.some((item) => item === child);
  }
  if (
    parent.type === 'UnaryExpression' ||
    parent.type === 'AwaitExpression' ||
    parent.type === 'SpreadElement'
  ) {
    return parent.argument === child;
  }
  if (parent.type === 'ArrayExpression') {
    return parent.elements.some((item) => item === child);
  }
  if (parent.type === 'TemplateLiteral') {
    return parent.expressions.some((item) => item === child);
  }
  return false;
}

// 判断字符串是否落入查询字段回显或 URL 编码辅助调用。
// String()/Number()/Boolean() 与 .trim()/.replace() 等字符串方法仅作透明包装，
// 必须继续沿祖先链核验最终是否落入查询字段，且字符串方法仅限接收者（callee.object）而非参数位。
function isDataStringContext(node: AstNode, ancestors: readonly AstNode[]): boolean {
  let child: AstNode = node;
  for (let index = ancestors.length - 1; index >= 0; index -= 1) {
    const parent = ancestors[index];
    if (!parent) return false;
    if (parent.type === 'CallExpression') {
      if (parent.callee.type === 'Identifier' && parent.arguments.some((arg) => arg === child)) {
        if (URL_ENCODE_HELPER_NAMES.has(parent.callee.name)) {
          return true;
        }
        if (TRANSPARENT_DATA_HELPER_NAMES.has(parent.callee.name)) {
          child = parent;
          continue;
        }
      }
      if (parent.callee === child && parent.callee.type === 'MemberExpression') {
        const method = getMemberPropertyName(parent.callee);
        if (method !== null && DATA_STRING_METHODS.has(method)) {
          child = parent;
          continue;
        }
      }
      return false;
    }
    if (parent.type === 'Property' && parent.value === child) {
      const key = getPropertyKeyName(parent);
      return key !== null && QUARK_QUERY_FIELD_RE.test(key);
    }
    if (parent.type === 'VariableDeclarator' && parent.init === child) {
      return parent.id.type === 'Identifier' && QUARK_QUERY_FIELD_RE.test(parent.id.name);
    }
    if (parent.type === 'AssignmentExpression' && parent.right === child) {
      if (parent.left.type === 'Identifier') {
        return QUARK_QUERY_FIELD_RE.test(parent.left.name);
      }
      if (parent.left.type === 'MemberExpression') {
        const prop = getMemberPropertyName(parent.left);
        return prop !== null && QUARK_QUERY_FIELD_RE.test(prop);
      }
      return false;
    }
    if (!isTransparentDataWrapper(parent, child)) return false;
    child = parent;
  }
  return false;
}

/**
 * 检查单个 AST 节点是否构成夸克/阿里系反爬惩罚特征：
 * 覆盖 `_config_` 赋值与 `Object.assign(_config_, ...)`、`rgv587_flag`/`x5secdata` 非空声明、
 * `location` 赋值或 `.replace()`/`.assign()` 跳转到 punish 路径，以及非查询数据上下文中的 punish URL 字面量。
 */
function checkQuarkPunishNode(
  node: AstNode,
  scope: AstScope,
  ancestors: readonly AstNode[],
): boolean {
  const parent = ancestors.at(-1) ?? null;

  if (
    node.type === 'AssignmentExpression' &&
    (node.operator === '=' || node.operator === '||=' || node.operator === '??=')
  ) {
    if (isConfigTarget(node.left) && configValueIsPunish(node.right, scope)) {
      return true;
    }
    if (node.left.type === 'MemberExpression' && isConfigTarget(node.left.object)) {
      const propName = getMemberPropertyName(node.left);
      if (
        propName !== null &&
        isPunishScalar(
          propName,
          evalStrings(node.right, scope, 0),
          evalStaticObjects(node.right, scope, 0),
          0,
        )
      ) {
        return true;
      }
    }
    const targetName =
      node.left.type === 'Identifier'
        ? node.left.name
        : node.left.type === 'MemberExpression'
          ? getMemberPropertyName(node.left)
          : null;
    if (
      targetName !== null &&
      (targetName.toLowerCase() === 'rgv587_flag' || targetName.toLowerCase() === 'x5secdata') &&
      hasNonEmptyString(node.right, scope)
    ) {
      return true;
    }
    if (isLocationObject(node.left) && locationTargetIsPunish(node.right, scope, 'full')) {
      return true;
    }
    if (node.left.type === 'MemberExpression' && isLocationObject(node.left.object)) {
      const prop = getMemberPropertyName(node.left);
      if (prop === 'href' && locationTargetIsPunish(node.right, scope, 'full')) return true;
      if (prop === 'search' && locationTargetIsPunish(node.right, scope, 'search')) return true;
      if (prop === 'pathname' && locationTargetIsPunish(node.right, scope, 'pathname')) {
        return true;
      }
    }
  }

  if (node.type === 'VariableDeclarator' && node.id.type === 'Identifier' && node.init) {
    if (node.id.name === '_config_' && configValueIsPunish(node.init, scope)) return true;
    const lower = node.id.name.toLowerCase();
    if ((lower === 'rgv587_flag' || lower === 'x5secdata') && hasNonEmptyString(node.init, scope)) {
      return true;
    }
  }

  if (node.type === 'Property' && parent?.type === 'ObjectExpression') {
    const key = getPropertyKeyName(node);
    if (key !== null) {
      const lower = key.toLowerCase();
      if (
        (lower === 'rgv587_flag' || lower === 'x5secdata') &&
        hasNonEmptyString(node.value, scope)
      ) {
        return true;
      }
    }
  }

  if (node.type === 'CallExpression' && node.callee.type === 'MemberExpression') {
    const methodName = getMemberPropertyName(node.callee);
    if (
      (methodName === 'replace' || methodName === 'assign') &&
      isLocationObject(node.callee.object) &&
      node.arguments[0] &&
      locationTargetIsPunish(node.arguments[0], scope, 'full')
    ) {
      return true;
    }
    if (
      methodName === 'assign' &&
      node.callee.object.type === 'Identifier' &&
      node.callee.object.name === 'Object' &&
      node.arguments[0] &&
      isConfigTarget(node.arguments[0])
    ) {
      const merged = evalObjectAssign(node.arguments.slice(1), scope, 0);
      if (isPunishStaticObjects(merged)) return true;
    }
  }

  if (
    (node.type === 'Literal' && typeof node.value === 'string') ||
    (node.type === 'TemplateLiteral' && node.expressions.length === 0)
  ) {
    const str = evalStaticLiteralString(node);
    if (str !== null && !isDataStringContext(node, ancestors) && isQuarkPunishUrl(str, false)) {
      return true;
    }
  }

  return false;
}

function mergeBindingValues(
  a: BindingValue | undefined,
  b: BindingValue | undefined,
): BindingValue {
  if (!a && !b) return { kind: 'opaque' };
  if (!a || a.kind === 'opaque') return b ?? { kind: 'opaque' };
  if (!b || b.kind === 'opaque') return a;
  if (a.kind === 'strings' && b.kind === 'strings') {
    return { kind: 'strings', values: mergeStringSets(a.values, b.values) ?? [] };
  }
  if (a.kind === 'objects' && b.kind === 'objects') {
    return { kind: 'objects', objects: unionObjectCandidates(a.objects, b.objects) ?? [] };
  }
  return { kind: 'opaque' };
}

function snapshotScopeChain(scope: AstScope): Map<AstScope, Map<string, BindingValue>> {
  const snap = new Map<AstScope, Map<string, BindingValue>>();
  let current: AstScope | null = scope;
  while (current) {
    snap.set(current, new Map(current.bindings));
    current = current.parent;
  }
  return snap;
}

function restoreScopeChain(snap: ReadonlyMap<AstScope, ReadonlyMap<string, BindingValue>>): void {
  for (const [scope, entries] of snap) {
    scope.bindings.clear();
    for (const [k, v] of entries) {
      scope.bindings.set(k, v);
    }
  }
}

function mergeScopeChainSnapshots(
  first: ReadonlyMap<AstScope, ReadonlyMap<string, BindingValue>>,
  second: ReadonlyMap<AstScope, ReadonlyMap<string, BindingValue>>,
): void {
  for (const [scope, firstEntries] of first) {
    const secondEntries = second.get(scope);
    if (!secondEntries) continue;
    const keys = new Set([...firstEntries.keys(), ...secondEntries.keys()]);
    scope.bindings.clear();
    for (const key of keys) {
      const v1 = firstEntries.get(key);
      const v2 = secondEntries.get(key);
      if (v1 === v2 && v1) {
        scope.bindings.set(key, v1);
      } else {
        scope.bindings.set(key, mergeBindingValues(v1, v2));
      }
    }
  }
}

function registerScopeEntryBindings(
  node: AstNode,
  scope: AstScope,
  parent: AstNode | null,
  outerScope: AstScope,
): void {
  if (
    node.type === 'FunctionDeclaration' ||
    node.type === 'FunctionExpression' ||
    node.type === 'ArrowFunctionExpression'
  ) {
    const iifeArgs =
      parent?.type === 'CallExpression' && parent.callee === node ? parent.arguments : null;
    for (let i = 0; i < node.params.length; i += 1) {
      const param = node.params[i];
      if (!param) continue;
      if (param.type === 'Identifier') {
        const arg = iifeArgs?.[i];
        const value =
          arg && arg.type !== 'SpreadElement'
            ? evalBindingValue(arg, outerScope)
            : ({ kind: 'opaque' } as const);
        declareInScope(scope, param.name, value);
        continue;
      }
      if (param.type === 'AssignmentPattern' && param.left.type === 'Identifier') {
        const arg = iifeArgs?.[i];
        const isExplicitArg =
          arg !== undefined &&
          arg.type !== 'SpreadElement' &&
          !(arg.type === 'Identifier' && arg.name === 'undefined');
        const value = isExplicitArg
          ? evalBindingValue(arg, outerScope)
          : evalBindingValue(param.right, scope);
        declareInScope(scope, param.left.name, value);
        continue;
      }
      const paramNames: string[] = [];
      collectPatternIdentifiers(param, paramNames);
      for (const name of paramNames) {
        declareInScope(scope, name, { kind: 'opaque' });
      }
    }
  } else if (node.type === 'CatchClause' && node.param) {
    const paramNames: string[] = [];
    collectPatternIdentifiers(node.param, paramNames);
    for (const name of paramNames) {
      declareInScope(scope, name, { kind: 'opaque' });
    }
  }
}

function applyPostVisitBindingUpdates(
  node: AstNode,
  scope: AstScope,
  parent: AstNode | null,
): void {
  if (node.type === 'VariableDeclarator') {
    const targetScope =
      parent?.type === 'VariableDeclaration' && parent.kind === 'var' ? findVarScope(scope) : scope;
    if (node.id.type === 'Identifier') {
      const value = node.init ? evalBindingValue(node.init, scope) : { kind: 'opaque' as const };
      declareInScope(targetScope, node.id.name, value);
    } else {
      const names: string[] = [];
      collectPatternIdentifiers(node.id, names);
      for (const name of names) {
        declareInScope(targetScope, name, { kind: 'opaque' });
      }
    }
    return;
  }

  if (
    node.type === 'AssignmentExpression' &&
    (node.operator === '=' || node.operator === '||=' || node.operator === '??=')
  ) {
    if (node.left.type === 'Identifier') {
      const rhsValue = evalBindingValue(node.right, scope);
      const nextValue =
        node.operator === '='
          ? rhsValue
          : mergeBindingValues(lookupBinding(node.left.name, scope) ?? undefined, rhsValue);
      assignInScope(scope, node.left.name, nextValue);
      return;
    }
    if (node.left.type === 'MemberExpression' && node.left.object.type === 'Identifier') {
      const propName = getMemberPropertyName(node.left);
      const existing = lookupBinding(node.left.object.name, scope);
      if (propName !== null && existing?.kind === 'objects') {
        const nextProp: StaticProp = {
          key: propName,
          values: evalStrings(node.right, scope, 0),
          nestedObjects: evalStaticObjects(node.right, scope, 0),
        };
        assignInScope(scope, node.left.object.name, {
          kind: 'objects',
          objects: existing.objects.map((obj) => ({ props: [...obj.props, nextProp] })),
        });
      }
    }
    return;
  }

  if (
    node.type === 'CallExpression' &&
    node.callee.type === 'MemberExpression' &&
    node.callee.object.type === 'Identifier' &&
    node.callee.object.name === 'Object' &&
    getMemberPropertyName(node.callee) === 'assign' &&
    node.arguments[0]?.type === 'Identifier' &&
    !isConfigTarget(node.arguments[0])
  ) {
    const merged = evalObjectAssign(node.arguments, scope, 0);
    if (merged) {
      assignInScope(scope, node.arguments[0].name, { kind: 'objects', objects: merged });
    }
  }
}

function parseJsAst(
  scriptBody: string,
  isModule: boolean,
  onComment: (isBlock: boolean, text: string) => void,
): acorn.Program | null {
  const tryParse = (sourceType: 'script' | 'module'): acorn.Program | null => {
    try {
      return acorn.parse(scriptBody, {
        ecmaVersion: 'latest',
        sourceType,
        allowReturnOutsideFunction: true,
        allowHashBang: true,
        onComment,
      });
    } catch {
      return null;
    }
  };

  const primary = tryParse(isModule ? 'module' : 'script');
  if (primary) return primary;
  if (!isModule) return tryParse('module');
  return null;
}

/**
 * 使用 `acorn` 对内联可执行 JS 做词法作用域敏感的静态分析以识别反爬惩罚脚本：
 * - 先做正则快速预检，绝大多数普通业务脚本直接短路跳过 AST 解析以保证性能；
 * - 对 `IfStatement` 分别快照前后作用域并在分支结束后合并候选值，保证双分支均被审视且互不覆盖；
 * - 对非 IIFE 函数体在退出后恢复外层作用域快照，避免未执行函数的内部赋值污染外层绑定。
 */
function isQuarkPunishScript(scriptBody: string, isModule: boolean): boolean {
  if (!QUARK_SCRIPT_PRECHECK_RE.test(scriptBody)) return false;

  let commentHit = false;
  const program = parseJsAst(scriptBody, isModule, (_isBlock, text) => {
    if (QUARK_PUNISH_COMMENT_RE.test(text)) {
      commentHit = true;
    }
  });
  if (commentHit) return true;
  if (!program) return false;

  const rootScope = createScope(null, true);

  const visitChild = (
    child: AstNode,
    parent: AstNode,
    scope: AstScope,
    ancestors: AstNode[],
  ): boolean => {
    const isFunctionNode =
      child.type === 'FunctionDeclaration' ||
      child.type === 'FunctionExpression' ||
      child.type === 'ArrowFunctionExpression';
    const isNonIifeFunction =
      isFunctionNode && !(parent.type === 'CallExpression' && parent.callee === child);
    const savedOuter = isNonIifeFunction ? snapshotScopeChain(scope) : null;
    const childScope = SCOPE_NODE_TYPES.has(child.type)
      ? createScope(scope, VAR_SCOPE_NODE_TYPES.has(child.type))
      : scope;
    if (childScope !== scope) {
      registerScopeEntryBindings(child, childScope, parent, scope);
    }
    const hit = visit(child, childScope, [...ancestors, parent]);
    if (savedOuter) {
      restoreScopeChain(savedOuter);
    }
    return hit;
  };

  const visit = (node: AstNode, scope: AstScope, ancestors: AstNode[]): boolean => {
    if (checkQuarkPunishNode(node, scope, ancestors)) return true;

    if (node.type === 'IfStatement') {
      if (visitChild(node.test, node, scope, ancestors)) return true;
      const beforeBranch = snapshotScopeChain(scope);
      if (visitChild(node.consequent, node, scope, ancestors)) return true;
      const afterConsequent = snapshotScopeChain(scope);
      restoreScopeChain(beforeBranch);
      if (node.alternate) {
        if (visitChild(node.alternate, node, scope, ancestors)) return true;
      }
      const afterAlternate = snapshotScopeChain(scope);
      mergeScopeChainSnapshots(afterConsequent, afterAlternate);
      return false;
    }

    for (const child of childAstNodes(node)) {
      if (visitChild(child, node, scope, ancestors)) return true;
    }
    applyPostVisitBindingUpdates(node, scope, ancestors.at(-1) ?? null);
    return false;
  };

  return visit(program, rootScope, []);
}
function hasQuarkDomBlocked(doc: HtmlDocument): boolean {
  for (const el of walkActiveElements(doc)) {
    if (el.tagName === 'script') {
      const src = getElementAttr(el, 'src');
      if (src && isQuarkBlockedSrc(src)) return true;
      continue;
    }

    if (QUARK_BLOCKED_TAGS.has(el.tagName)) {
      for (const cls of getElementTokens(el, 'class')) {
        if (QUARK_BLOCKED_CLASS_TOKENS.has(cls)) return true;
      }
      for (const attrName of ['id', 'name'] as const) {
        const value = getElementAttr(el, attrName);
        if (value && QUARK_BLOCKED_IDENT_RE.test(value)) return true;
      }
    }

    if (el.tagName === 'form') {
      const action = getElementAttr(el, 'action');
      if (action && isQuarkBlockedFormAction(action)) return true;
    }

    if (el.tagName === 'iframe') {
      const src = getElementAttr(el, 'src');
      if (src && isQuarkBlockedSrc(src)) return true;
    }
  }
  return false;
}

function hasQuarkInterstitialTitle(doc: HtmlDocument): boolean {
  const titleEl = findFirstActiveElement(doc, 'title');
  if (!titleEl) return false;
  return QUARK_INTERSTITIAL_TITLE_TEXT_RE.test(normalizeHtmlText(getElementRawText(titleEl)));
}

const MIN_UNIX_SECONDS = 1; // 1970-01-01T00:00:01Z
const MAX_UNIX_SECONDS = 4_102_444_800; // 2100-01-01T00:00:00Z

/**
 * 将夸克卡片中的 Unix 秒级时间戳转为 ISO UTC 字符串。
 * 严格限定区间 `[1, 4102444800]`（1970-01-01T00:00:01Z 至 2100-01-01T00:00:00Z），
 * 排除 `0`/负数/小数哨兵值以及误传的毫秒级时间戳。
 */
function parseUnixTimestamp(value: unknown): string | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  // 排除 < 1（0/负数/小数秒等缺失哨兵或早于下界值）与毫秒/超界值，接受 [1, 4102444800] Unix 秒（1970-01-01T00:00:01Z 至 2100-01-01T00:00:00Z）
  if (value < MIN_UNIX_SECONDS || value > MAX_UNIX_SECONDS) return null;
  const date = new Date(value * 1000);
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

function isExternalHttpUrl(raw: string): boolean {
  const parsed = URL.parse(raw);
  if (!parsed || (parsed.protocol !== 'https:' && parsed.protocol !== 'http:')) return false;
  return !QUARK_INTERNAL_HOST_RE.test(parsed.hostname);
}

export type QuarkExtra = ProviderExtra<
  'quark',
  {
    readonly page?: number;
  }
>;

export interface QuarkParams extends JsonObject {
  readonly q: string;
  readonly page?: number;
}

export const quarkDescriptor: WebProviderDescriptor<'quark', QuarkExtra, QuarkParams> = {
  name: 'quark',
  kind: 'web',
  tier: 'C',
  fusionOrder: 13,
  requiredConfig: [],
  options: OPTIONS,
  protectedPaths: PROTECTED_PATHS,
  summary: 'Quark Web HTML Search (GET /s)',
  platypusProviderDescription:
    'C 档免费兜底免 Key（默认 RRF 0.5，完全免费/无需配置 API Key）。直连夸克/神马搜索网页端点并基于 WHATWG HTML5 解析器（parse5）提取内嵌 JSON 卡片。优势：零配置中文兜底，实测 7/8 成功、延迟约 2.6s，返回结果常带精确发布时间戳（支持本地 utcDay 日期复核）。劣势：偏移动端中文站点且社区博客占比高，无原生域名/日期下推（全部本地后筛），连续高频请求易触发反爬验证（遇 punish/captcha 如实报 failure，不绕过）。',
  web: {
    capabilities: {
      coefficient: 0.5,
      transport: 'GET',
      count: 'local',
      dates: 'local',
      include: 'none',
      exclude: 'local',
      pathPush: false,
      responseKinds: ['html_cards'],
      requestId: 'safe',
      responseFormat: 'text',
    },
    patchScalarOnly: true,
    decode(tokens) {
      return decodeExtensionArgs<'quark', QuarkExtra>('quark', OPTIONS, PROTECTED_PATHS, tokens);
    },
    plan(common, extra, coefficient, patch) {
      const hasDates = Boolean(common.dates.lower || common.dates.upper);
      const count = computeCandidateCount(common, hasDates);
      const generated: Record<string, Json> = {
        q: common.query,
      };
      const params = mergeProviderParams(
        'quark',
        OPTIONS,
        {},
        generated,
        extra,
        patch,
      ) as QuarkParams;
      const time: AuditTime = hasDates ? 'local' : {};
      return {
        ready: true,
        plan: {
          provider: 'quark',
          params,
          count,
          coefficient,
          time,
          dateCheck: hasDates ? 'utcDay' : 'none',
          filters: common,
          responseKind: 'html_cards',
        },
      };
    },
    buildRequest(plan, ctx) {
      const url = new URL(
        endpointUrl(ctx.getConfig('PLATYPUS_QUARK_BASE_URL'), 'https://quark.sm.cn', '/s'),
      );
      for (const [name, value] of Object.entries(plan.params)) {
        if (value !== undefined && value !== null) {
          url.searchParams.set(name, typeof value === 'string' ? value : JSON.stringify(value));
        }
      }
      return [
        url.toString(),
        {
          method: 'GET',
          headers: {
            'User-Agent':
              'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
            Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
            'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
          },
          signal: ctx.signal,
        },
      ];
    },
    extractRows(raw) {
      if (typeof raw.body !== 'string') {
        throw new ResponseError('invalid_response', 'unexpected HTML body', {
          requestId: raw.safeRequestId,
        });
      }
      const doc = parseHtmlDocument(raw.body);
      if (hasQuarkDomBlocked(doc)) {
        throw new ResponseError('upstream_error', 'blocked by anti-bot or captcha', {
          requestId: raw.safeRequestId,
        });
      }

      const rows: Array<Record<string, string | null>> = [];

      for (const node of walkActiveNodes(doc)) {
        if (isCommentNode(node)) {
          if (QUARK_PUNISH_COMMENT_RE.test(node.data)) {
            throw new ResponseError('upstream_error', 'blocked by anti-bot or captcha', {
              requestId: raw.safeRequestId,
            });
          }
          continue;
        }

        if (!isHtmlElement(node) || node.tagName !== 'script') continue;

        const mediaType = getElementAttr(node, 'type')?.split(';')[0]?.trim().toLowerCase() ?? '';
        const body = getElementRawText(node);

        if (mediaType === 'application/json') {
          const content = body.trim();
          if (!content) continue;
          let parsed: unknown;
          try {
            parsed = JSON.parse(content);
          } catch {
            continue;
          }
          const root = asRecord(parsed);
          const data = asRecord(root.data);
          const initialData = asRecord(data.initialData);
          const titleProps = asRecord(initialData.titleProps);
          const destUrl = asText(titleProps.dest_url);
          if (!destUrl || !isExternalHttpUrl(destUrl)) continue;

          const summaryProps = asRecord(initialData.summaryProps);
          const sourceProps = asRecord(initialData.sourceProps);

          const title = stripHtmlTags(asText(titleProps.content));
          const snippet = stripHtmlTags(asText(summaryProps.content));
          const publishedAt = parseUnixTimestamp(sourceProps.time);

          rows.push({
            url: destUrl,
            title: title || null,
            snippet: snippet || null,
            published_at: publishedAt,
          });
          continue;
        }

        if (
          isExecutableJsScriptType(mediaType) &&
          isQuarkPunishScript(body, mediaType === 'module')
        ) {
          throw new ResponseError('upstream_error', 'blocked by anti-bot or captcha', {
            requestId: raw.safeRequestId,
          });
        }
      }

      if (rows.length === 0) {
        const visibleText = extractVisibleText(doc);
        if (QUARK_EMPTY_RE.test(visibleText)) return [];
        if (hasQuarkInterstitialTitle(doc) || QUARK_VISIBLE_CHALLENGE_RE.test(visibleText)) {
          throw new ResponseError('upstream_error', 'blocked by anti-bot or captcha', {
            requestId: raw.safeRequestId,
          });
        }
        throw new ResponseError('invalid_response', 'missing quark result cards', {
          requestId: raw.safeRequestId,
        });
      }
      return rows;
    },
    mapHit(row, maxChars) {
      const { snippet, truncated } = truncateSnippet(asText(row.snippet), maxChars);
      return {
        title: asText(row.title) || null,
        snippet,
        truncated,
        published_at: asText(row.published_at) || null,
      };
    },
  },
};
