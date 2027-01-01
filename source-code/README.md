# 遗留 lts TypeScript 源码（非 Rust 运行时）

> **定位警告**：在 `rust` 分支中，本目录与同级 `../scripts/platypus.js` 是**遗留的 lts 实现资产**，与 `lts` 分支逐字节相同、未参与 `rust` 分支的任何开发或 CI。当前可执行运行时是 `rust/` 下的 Rust 二进制（`rust/target/release/platypus`）。**不要用 `node ../scripts/platypus.js` 当作 Rust 版运行时**；其参数、渠道与行为均落后于 Rust 实现（例如没有 `--providers` 拆分、没有 `supports_unified_dto` 与 Z 档，渠道注册表为旧口径：含 `quark`、无 `zhihu`/`doubao`，也不支持 `rust` 版新增的测试与安全修复）。当前 CLI 用法请以 [../SKILL.md](../SKILL.md)、[../detail.md](../detail.md) 与 [../rust/README.md](../rust/README.md) 为准。

本目录保存 TypeScript 源码和构建工具，仅供历史对照与（如确需复现 lts 行为时的）本机维护，不随闭源 skill 发布。运行环境要求 Node.js `>=22.21`，使用内置 fetch、`util.parseEnv`、TextDecoder 和计时器，无第三方运行时依赖；只保留 OpenAI Chat Completions 协议清洗。

## 目录内容

- `src/`：lts 版 TypeScript 源码（`index.ts`、`command.ts`、`config.ts`、`search/*.ts`、`providers/*.ts`、`ai/**/*.ts`、`search/search.test.ts`）。
- `build.mjs`：esbuild 单文件构建脚本；输出 `../scripts/platypus.js`（CommonJS、`target: node22`、压缩、无 source map、`#!/usr/bin/env node` 头，并内联 acorn/entities/marked/parse5 的 LICENSE）；构建时校验产物只导入 `node:` 内置模块且只生成一个 JS 文件，最后 `chmod 0o755`。
- `package.json`、`package-lock.json`、`tsconfig.json`、`biome.json`：依赖与检查配置；`devDependencies` 含 `@biomejs/biome`、`@types/node`、`acorn`、`entities`、`esbuild`、`marked`、`parse5`、`typescript`。
- `src/search/search.test.ts`：基于 Node 内置 `node:test` 与本地 HTTP Stub 的旧版测试套件（40 个 `test(...)` 用例，覆盖旧 lts 行为）。

## 构建与检查（仅针对遗留 lts 资产）

在本 README 所在目录执行：

```bash
npm ci
npm run typecheck
npm run lint
npm test
npm run build
```

- `npm test` 等价于用 esbuild 打包 `src/search/search.test.ts` 到 `node_modules/.cache/platypus-search.test.cjs` 后用 `node` 执行。
- `npm run build` 等价于 `node build.mjs`，重新生成 `../scripts/platypus.js`。
- npm 与 `node_modules` 只用于维护构建；发布 lts 用户直接执行 `node scripts/platypus.js`，无需安装依赖。

> 提醒：这些命令与测试反映的是 lts 旧行为（旧渠道集合、`--provider exa,you` 旧语法等），**不代表 `rust` 分支当前行为**；`rust` 分支的构建与测试是 `cd rust && cargo test --locked && cargo build --release --locked`，CI 也只运行 Rust 流程。

## 与 Rust 版的关键差异（避免误用）

- 运行时：Rust 二进制成品是 `rust/target/release/platypus`；本目录构建出的 `../scripts/platypus.js` 只是历史产物。
- 渠道：Rust 注册 15 家（13 家 unified + Z 档 `zhihu`/`doubao`；`quark` 未注册）；旧 TS 注册表含 `quark`、无 Z 档。
- 参数：Rust 使用 `--provider`（单渠道）/ `--providers`（多渠道与档位/`all`）拆分，并有 `--provider <渠道> --help` 的 schema 化帮助；旧 TS 为 `--provider` 单入口。
- 安全与解析：Rust 的补丁沙箱、HTML 解析（`scraper`/html5ever）、链接守卫（`pulldown-cmark`）与密钥脱敏为独立实现，与旧 TS（`parse5`/`acorn`/`marked`）不是同一份代码。

## 历史发布范围（lts 时期，仅存档参考）

以下为 lts 时期的发布白名单与打包命令，保留供历史对照：主 skill 发布内容限定为 `SKILL.md`、`detail.md`、`references/`（`providers.md`、`ai-troubleshooting.md`）和 `scripts/platypus.js`；本机 `.env` 必须保留在本机，不发布 `source-code/`、`node_modules`、source maps、备份或错误响应文件，不创建 `.env.example`。

```bash
tar -czf /tmp/platypus-skill.tgz -C .. \
  platypus/SKILL.md platypus/detail.md platypus/references platypus/scripts/platypus.js
tar -tzf /tmp/platypus-skill.tgz
```

JS 可以被阅读和分析，压缩不提供源码保密保证；发布时不提供 TS 源码和 source maps。当前 `rust` 分支的产物与发布方式见 [../rust/README.md](../rust/README.md)。
