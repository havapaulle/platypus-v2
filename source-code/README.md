# Platypus 遗留 TypeScript 源码与构建说明（非 rust_v2 运行时）

## 重要定位

本目录保存的是 Platypus **历史 TypeScript 实现**的源码与构建工具，随 `rust_v2` 分支保留作历史参考；它与仓库根目录的 `scripts/platypus.js` 一样，**不是本分支的运行时**，也不随本分支的 Rust 文档更新。

- 当前运行时是 `rust/` 构建的 Rust 二进制 `platypus`（详见 [../rust/README.md](../rust/README.md)）。本分支的用法、参数、渠道数量（15 家已注册 / 13 家支持统一 DTO / 2 家免 Key / 2 家 Z 档占位 / `quark` 未注册）、`--provider` 与 `--providers` 拆分、通用 CLI→JSON 机制与 `references/provider-cli/*.yaml` 文档体系，均以 `rust/src/` 和 [../SKILL.md](../SKILL.md)、[../detail.md](../detail.md)、[../architecture.md](../architecture.md) 为准。
- **不要用 `node scripts/platypus.js` 作为本分支的调用方式**，也不要从本目录的 TypeScript 源码推断当前 CLI 行为（例如本目录仍按旧版 TypeScript 的 14 渠道与旧 `--provider` 语法实现）。
- 本目录的代码不参与 Rust 编译与 CI；`scripts/platypus.js` 是遗留单文件产物（与历史 TypeScript 版本一致），保留可用但已不再是现行实现。

## 目录内容

- `src/`：TypeScript 源码（旧版统一网页搜索 CLI、AI 清洗、渠道适配器等）。
- `build.mjs`、`package.json`、`package-lock.json`、`tsconfig.json`、`biome.json`：本机构建/检查工具（Node.js >= 22.21，`esbuild`、`typescript`、`biome` 等仅作为开发依赖；运行时使用 Node 内置 `fetch`、`util.parseEnv`、`TextDecoder` 与计时器）。
- 构建产物为单文件 CommonJS `../scripts/platypus.js`（压缩、无 chunks/source maps）。

## 遗留构建与检查

仅在本目录执行（需要 Node.js >= 22.21 与 npm）：

```bash
npm ci
npm run typecheck
npm run lint
npm run build      # 输出 ../scripts/platypus.js
```

构建脚本会校验产物只存在 `node:` 内置模块导入。修改本目录源码后必须重新构建 `../scripts/platypus.js`；但请注意，本分支的正式功能变更应改在 `rust/`，而不是本目录。

## 与 rust_v2 现状的已知差异

- 渠道与档位：遗留 TS 实现按旧版渠道集合（A/B/C 三档，含 `quark`、不含 `zhihu`/`doubao`）编写；`rust_v2` 注册表实际为 15 家（A 5 / B 6 / C 2 / Z 2，其中 13 家统一 DTO + Z 档 `zhihu`/`doubao` 占位），`quark` 未注册、不可调用。
- CLI 入口：遗留 TS 使用 `node scripts/platypus.js` 与旧 `--provider <渠道|渠道1,渠道2|all>` 语法；`rust_v2` 使用 `platypus` 二进制与 `--provider`（单渠道）/`--providers`（多渠道、`alevel`/`blevel`/`clevel`/`all`）拆分。
- 参数机制：遗留 TS 使用手写渠道参数表；`rust_v2` 已清空各渠道手写选项，改用通用 CLI→JSON 生成器 + `--extra-json` 安全管线，并新增 16 份 L2 YAML 与 `scripts/gen-provider-docs.py`。
- 错误响应：本 README 早期版本曾写“所有统一网页渠道在非 200 响应时均丢弃正文”，这与实现不符；无论遗留 TS 还是 `rust_v2`，非 200 响应体都会被受限读取并用于排错。在 `rust_v2` 中，有落盘载荷的成功渠道（JSON API 与 `parallel_free`；`bing_web` 成功不落盘）与失败渠道的原始响应会写入 `$TMPDIR/platypus/origin-responses/<uuid>/<provider>.json`（`bing_web` 的 200 反爬/解析失败仅写错误摘要对象；默认 2 MiB/文件，详见 `rust/src/search/origin.rs` 与 [../detail.md](../detail.md)）。
- 文档：`rust_v2` 的渠道文档是 `references/providers.md` + `references/provider-cli/*.yaml`（L1 为 `platypus --provider <渠道> --help`）；本目录 README 不再作为现行使用文档。

## 发布范围（遗留说明，非当前发布清单）

以下是历史 TypeScript 发布包的说明，保留仅作参考：旧发布内容严格限定为 `SKILL.md`、`detail.md`、`references/`（`providers.md`、`ai-troubleshooting.md`）和 `scripts/platypus.js`；本机 `.env` 必须保留在本机，不发布 `source-code/`、`node_modules`、source maps、备份或错误响应文件，不创建 `.env.example`。

`rust_v2` 的发布形态已不同：应发布 Rust 二进制（`rust/target/release/platypus` 或 CI 产物 `dist/platypus`）、`SKILL.md`、`detail.md`、`architecture.md`、`references/`（含 `providers.md` 与 `provider-cli/*.yaml`）以及维护用的 `scripts/gen-provider-docs.py`；不发布 `source-code/`、`scripts/platypus.js`、`rust/target/`、`.env` 或临时落盘文件。具体构建产物与 CI 见 [../rust/README.md](../rust/README.md)。
