/**
 * @module config
 * 负责加载 `--env` 指定的本地 `.env` 文件并提供统一的配置读取闭包。
 * 设计原则：显式传入的 `--env` 文件按传入顺序后者覆盖前者，且优先级高于进程 `process.env`，
 * 以便调用方在不污染全局环境变量的前提下隔离多套密钥与代理地址。
 */
import { readFile } from 'node:fs/promises';
import { parseEnv } from 'node:util';

/** 统一配置查询函数签名：按环境变量名读取字符串值。 */
export type GetConfig = (name: string) => string | undefined;

/**
 * 依次读取所有 `--env` 文件并构造配置查找器。
 * 使用 `Object.create(null)` 作为字典容器，避免 `toString`/`constructor` 等原型属性被误读为配置项。
 */
export async function loadConfig(paths: string[]): Promise<GetConfig> {
  const fileVariables: Record<string, string | undefined> = Object.create(null);
  for (const path of paths) {
    Object.assign(fileVariables, parseEnv(await readFile(path, 'utf8')));
  }
  return (name) => fileVariables[name] ?? process.env[name];
}
