/**
 * @module search/flags
 * 集中声明公共交集参数集合与 CLI 保留字集合。
 * 作用：在注册表启动校验期禁止任何渠道专属参数与公共参数或全局选项重名，
 * 防止单渠道短名参数劫持核心控制流。
 */

/** 公共交集参数（单渠道与多渠道共享），禁止渠道专属选项复用这些名字。 */
export const COMMON_FLAGS: ReadonlySet<string> = new Set([
  'provider',
  'search',
  'limit',
  'include_domains',
  'exclude_domains',
  'snippet_max_chars',
  'title_contains',
  'url_contains',
  'site_path',
  'max_per_host',
  'after',
  'before',
  'between',
]);

/** 主 CLI 保留的全局选项、命令、补丁与帮助入口，禁止渠道专属选项复用。 */
export const RESERVED_FLAGS: ReadonlySet<string> = new Set([
  ...COMMON_FLAGS,
  'help',
  'list',
  'search',
  'env',
  'ai',
  'sanitized_by_ai',
  'prompt',
  'ai-timeout',
  'provider-timeout',
  'extra-json',
  'extra-json-file',
]);
