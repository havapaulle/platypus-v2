/**
 * @module command
 * 定义帮助文案与错误提示中统一引用的 CLI 调用命令占位模板。
 * 使用 `{skill_path}` 占位符，避免将本机绝对路径硬编码进发布产物。
 */
export const CLI_COMMAND = 'node {skill_path}/scripts/platypus.js';
