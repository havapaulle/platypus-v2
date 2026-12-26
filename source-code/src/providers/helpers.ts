/**
 * @module providers/helpers
 * 14 家渠道适配器共享的基础工具库：
 * 1. JSON 安全类型收窄、API Key 校验、请求头构建与 `BASE_URL` 安全校验（拒绝非法协议与内联凭据）。
 * 2. 统一 JSON `results` 数组提取与错误检查。
 * 3. 基于 WHATWG HTML5 解析器 `parse5` 的活性 DOM 遍历与可见文本提取工具（供 `bing_web` / `quark` 共用），
 *    严格隔离 `<template>`、`<script>`、`<style>`、`<textarea>` 及外部命名空间节点。
 */
import { type DefaultTreeAdapterTypes, parse, parseFragment } from 'parse5';
import type { GetConfig } from '../config.js';
import { type ProviderTier, ResponseError } from '../search/types.js';
import { safeRequestId } from './safe-http.js';

export type Row = Readonly<Record<string, unknown>>;

export const TIER_LABELS: Readonly<Record<ProviderTier, string>> = {
  A: '需 Key 高质量',
  B: '需 Key 高性价比',
  C: '免费兜底免 Key',
};

export function asRecord(value: unknown): Row {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Row) : {};
}

export function asText(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

export function requireApiKey(getConfig: GetConfig, envName: string): string {
  const key = getConfig(envName)?.trim();
  if (!key) throw new Error(`缺少配置: ${envName}`);
  return key;
}

export function buildHeaders(init: Record<string, string>, envName: string): Headers {
  try {
    return new Headers(init);
  } catch {
    throw new Error(`${envName} 不是有效的鉴权值`);
  }
}

/**
 * 拼接并严格校验上游服务端点 URL（支持通过 `PLATYPUS_<PROVIDER>_BASE_URL` 覆盖默认根地址）。
 * 对根地址与拼接后的完整地址均做协议白名单（仅 `http:`/`https:`）与无内联凭据检查，
 * 防止恶意配置触发 SSRF 或在 URL 中夹带账号密码并在报错时泄漏。
 */
export function endpointUrl(
  baseUrl: string | undefined,
  fallback: string,
  suffix = '/search',
): string {
  const base = baseUrl?.trim() || fallback;
  let parsedBase: URL;
  try {
    parsedBase = new URL(base);
  } catch {
    throw new Error('上游服务根地址不是有效 URL');
  }
  if (parsedBase.protocol !== 'http:' && parsedBase.protocol !== 'https:') {
    throw new Error('上游服务根地址必须使用 http 或 https');
  }
  if (parsedBase.username || parsedBase.password) {
    throw new Error('上游服务根地址不允许包含内联凭据');
  }
  const raw = `${base.replace(/\/+$/u, '')}${suffix}`;
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error('上游服务根地址不是有效 URL');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('上游服务根地址必须使用 http 或 https');
  }
  if (parsed.username || parsed.password) {
    throw new Error('上游服务根地址不允许包含内联凭据');
  }
  return parsed.toString();
}

export function assertObjectBody(body: unknown, safeReqId?: string): Row {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new ResponseError('invalid_response', 'unexpected response body', {
      requestId: safeReqId,
    });
  }
  return body as Row;
}

/** 校验响应体为对象且未返回顶层 `error` 字段，并提取 `results` 数组；异常时统一抛 `ResponseError`。 */
export function extractResultsArray(
  body: unknown,
  safeReqId?: string,
  options?: { checkErrorField?: boolean },
): readonly unknown[] {
  const root = assertObjectBody(body, safeReqId);
  if (options?.checkErrorField !== false && root.error) {
    throw new ResponseError('upstream_error', undefined, {
      requestId: safeRequestId(root.request_id) ?? safeReqId,
    });
  }
  if (!Array.isArray(root.results)) {
    throw new ResponseError('invalid_response', 'missing results array', {
      requestId: safeRequestId(root.request_id) ?? safeReqId,
    });
  }
  return root.results;
}

export const HTML_NAMESPACE = 'http://www.w3.org/1999/xhtml';

export type HtmlDocument = DefaultTreeAdapterTypes.Document;
export type HtmlDocumentFragment = DefaultTreeAdapterTypes.DocumentFragment;
export type HtmlElement = DefaultTreeAdapterTypes.Element;
export type HtmlComment = DefaultTreeAdapterTypes.CommentNode;
export type HtmlText = DefaultTreeAdapterTypes.TextNode;
export type HtmlNode = DefaultTreeAdapterTypes.Node;
export type HtmlParentNode = DefaultTreeAdapterTypes.ParentNode;

const INLINE_TAG_NAMES = new Set([
  'a',
  'abbr',
  'b',
  'bdi',
  'bdo',
  'cite',
  'code',
  'data',
  'del',
  'dfn',
  'em',
  'font',
  'i',
  'ins',
  'kbd',
  'mark',
  'q',
  's',
  'samp',
  'small',
  'span',
  'strong',
  'sub',
  'sup',
  'time',
  'u',
  'var',
  'wbr',
]);

// Non-visible / inert / rawtext / RCDATA / form-input containers excluded from visible SERP copy.
const NON_VISIBLE_HTML_TAGS = new Set([
  'iframe',
  'noembed',
  'noframes',
  'noscript',
  'script',
  'style',
  'template',
  'textarea',
  'title',
  'xmp',
]);

export function parseHtmlDocument(html: string): HtmlDocument {
  return parse(html);
}

export function isHtmlElement(node: HtmlNode): node is HtmlElement {
  return 'tagName' in node && node.namespaceURI === HTML_NAMESPACE;
}

export function isCommentNode(node: HtmlNode): node is HtmlComment {
  return node.nodeName === '#comment';
}

export function isTextNode(node: HtmlNode): node is HtmlText {
  return node.nodeName === '#text';
}

export function getElementAttr(el: HtmlElement, name: string): string | undefined {
  const target = name.toLowerCase();
  for (const attr of el.attrs) {
    if (attr.name === target) return attr.value;
  }
  return undefined;
}

export function getElementTokens(el: HtmlElement, name: string): string[] {
  const value = getElementAttr(el, name);
  if (!value) return [];
  return value
    .trim()
    .split(/[\t\n\f\r ]+/u)
    .filter(Boolean)
    .map((token) => token.toLowerCase());
}

export function hasElementClass(el: HtmlElement, expected: string): boolean {
  const target = expected.toLowerCase();
  return getElementTokens(el, 'class').includes(target);
}

export function getElementRawText(el: HtmlElement): string {
  const parts: string[] = [];
  for (const child of el.childNodes) {
    if (isTextNode(child)) {
      parts.push(child.value);
    }
  }
  return parts.join('');
}

/**
 * Depth-first traversal of active HTML elements and comments.
 * Strictly ignores inert <template> content (template.content) and foreign namespaces (<svg>/<math>).
 * Per WHATWG HTML5 parsing, <textarea>, <script>, <style>, <noscript>, <iframe>, <title>, <xmp>
 * contain only text children, so their inner text never produces active elements or comments.
 */
export function* walkActiveNodes(root: HtmlParentNode): Generator<HtmlElement | HtmlComment> {
  for (const child of root.childNodes) {
    if (isCommentNode(child)) {
      yield child;
      continue;
    }
    if (isHtmlElement(child)) {
      if (child.tagName === 'template') {
        // <template> itself is inert; do not descend into template.content or childNodes.
        continue;
      }
      yield child;
      yield* walkActiveNodes(child);
    }
  }
}

export function* walkActiveElements(root: HtmlParentNode): Generator<HtmlElement> {
  for (const node of walkActiveNodes(root)) {
    if (isHtmlElement(node)) {
      yield node;
    }
  }
}

export function findTopLevelActiveElements(
  root: HtmlParentNode,
  tagName: string,
  predicate: (el: HtmlElement) => boolean,
): HtmlElement[] {
  const target = tagName.toLowerCase();
  const matches: HtmlElement[] = [];

  const visit = (parent: HtmlParentNode): void => {
    for (const child of parent.childNodes) {
      if (!isHtmlElement(child) || child.tagName === 'template') continue;
      if (child.tagName === target && predicate(child)) {
        matches.push(child);
        continue;
      }
      visit(child);
    }
  };

  visit(root);
  return matches;
}

export function findFirstActiveElement(
  root: HtmlParentNode,
  tagName: string,
  predicate?: (el: HtmlElement) => boolean,
): HtmlElement | null {
  const target = tagName.toLowerCase();
  for (const el of walkActiveElements(root)) {
    if (el.tagName === target && (!predicate || predicate(el))) {
      return el;
    }
  }
  return null;
}

export function normalizeHtmlText(text: string): string {
  return text.normalize('NFC').replace(/\s+/gu, ' ').trim();
}

/**
 * Extracts normalized visible text from an already-parsed WHATWG HTML node.
 * Does NOT re-decode HTML entities (parse5 decodes entities once during parsing, preserving G1).
 */
export function extractVisibleText(
  root: HtmlParentNode,
  skipElement?: (el: HtmlElement) => boolean,
): string {
  const parts: string[] = [];

  const visit = (parent: HtmlParentNode): void => {
    for (const child of parent.childNodes) {
      if (isTextNode(child)) {
        parts.push(child.value);
        continue;
      }
      if (!isHtmlElement(child)) {
        if ('tagName' in child) {
          parts.push(' ');
        }
        continue;
      }
      if (NON_VISIBLE_HTML_TAGS.has(child.tagName) || skipElement?.(child)) {
        parts.push(' ');
        continue;
      }
      if (INLINE_TAG_NAMES.has(child.tagName)) {
        visit(child);
      } else {
        parts.push(' ');
        visit(child);
        parts.push(' ');
      }
    }
  };

  visit(root);
  return normalizeHtmlText(parts.join(''));
}

export function stripHtmlTags(html: string): string {
  return extractVisibleText(parseFragment(html));
}
