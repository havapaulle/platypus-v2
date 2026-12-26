# Platypus v2 第五轮修复报告

2026-12-25 · 对照第四轮复验报告 [`report-astra-reaccept-refactor4.md`](/home/hatch/workspace/platypus-analysis/report-astra-reaccept-refactor4.md) 逐项修复 `~/workspace/platypus/` 源码、测试、文档与交付产物 `scripts/platypus.js`。

---

## 1. 修复项总览

| 编号 | 复验问题 | 修复内容 | 涉及文件 |
|---|---|---|---|
| **F3（链接解析架构重构）** | 原手写正则/行内扫描器在两类场景下漏检改址：1) 路径含英文撇号的裸链接与尖括号自动链接（如 `https://site.test/wiki/O'Brien` / `<https://site.test/wiki/O'Brien>`）截断到撇号前；2) 合法多行 Markdown 行内链接（如 `[源](\n/wiki/Foo_(Bar)/v2)`、`[源](/wiki/Foo_(Bar)/v2\n"标题")`、`[来\n源](/wiki/Foo_(Bar)/v2)`）未被识别 | 弃用手写 Markdown/URL 正则补丁，新增独立模块 `source-code/src/ai/links.ts`，基于 CommonMark/GFM 词法分析器 `marked`（`Lexer.lex(text, { gfm: true, breaks: false })`，固定版本 `18.4.4`）与 WHATWG `URL.parse` 规范化、严格 HTML 实体解码 `entities`（`decodeHTMLStrict`）统一提取并比对链接目标：<br>• 行内链接（跨行标签、跨行目标/标题、尖括号目标、平衡/转义圆括号、三种标题语法）<br>• 引用式链接与引用定义（含重复/未引用定义与块引用/列表内定义）<br>• 尖括号自动链接与 GFM 裸链接（保留路径内撇号与平衡圆括号；中文标点/弯引号边界递归回扫尾巴，防止吞掉后续链接）<br>• Markdown 图片链接、内联/块级 HTML 链接属性（`href`/`src`/`action`/`cite`/`formaction`/`poster`/`srcset`）与正文裸 URL、以及代码片段中的裸 URL（支持 IPv6 字面量主机）<br>• `build.mjs` 将 `marked` 与 `entities` 一起打包进单文件 CJS 产物并附带两者的 LICENSE 声明，继续强制零外部运行时依赖 | `source-code/src/ai/links.ts`、`source-code/src/ai/clean.ts`、`source-code/package.json`、`source-code/package-lock.json`、`source-code/build.mjs`、`detail.md` |
| **F6（合并辅助函数类型边界）** | 直接调用 `mergeProviderParams('exa', exa.options, {}, {}, tavilyExtra)` 时，TypeScript 将 `Name` 从首参和末参共同推断为联合类型 `"exa" \| "tavily"`，导致 110 组跨渠道错配均可编译通过 | 1) `source-code/src/search/schema.ts`：`mergeProviderParams` 的 `extra` 参数类型改为 `ProviderExtra<NoInfer<Name>, JsonObject>`，阻止末参参与 `Name` 的联合推断；<br>2) `source-code/src/search/types.ts`：`ProviderExtra` 品牌位由协变 `Name` 改为不变函数签名 `(name: Name) => Name`，同时阻断显式联合拓宽（如 `mergeProviderParams<'exa' \| 'tavily'>(...)` 或动态 `WebId` 传入单一渠道 `extra`）绕过检查 | `source-code/src/search/schema.ts`、`source-code/src/search/types.ts` |

---

## 2. 自动化测试与验证结果

### 2.1 类型检查、Lint、单元测试与构建

在 `~/workspace/platypus/source-code/` 执行：

```bash
npm run typecheck && npm run lint && npm test && npm run build
```

- `tsc --noEmit`：0 错误退出。
- `biome check src build.mjs`：36 个文件全部通过。
- `npm test`：**13/13 通过（0 失败，0 跳过）**，新增 `Refactor5` 属性测试与回归套件：
  - **报告反例逐条覆盖**：撇号裸链接、撇号尖括号自动链接、三种换行 Markdown 行内链接的合法保留与全部篡改/截短变体（含 JSON 与 SSE 回环端到端验证）。
  - **属性测试矩阵（>1000 组组合）**：5 类目标形态（路径撇号、平衡圆括号、带 `&reg=` 等易误解码查询参数、IPv6 字面量、相对路径）× 20 种 Markdown/HTML/自动链接/代码块/表格/引用/列表包装形式，双向校验“任意合法包装下保留原目标必通过，任意篡改或截短必拒绝”。
  - **F6 编译期负例**：新增 `@ts-expect-error` 断言直接调用 `mergeProviderParams('exa', ..., tavilyExtra)` 与显式联合拓宽 `mergeProviderParams<'exa' | 'tavily'>('exa', ..., tavilyExtra)` 均触发编译报错。
- `npm run build`：成功生成单文件产物 `scripts/platypus.js`（仅依赖 `node:` 内置模块，无第三方运行时依赖）。

### 2.2 F6 独立严格编译器探针（11 × 11 全矩阵）

使用 TypeScript 5.9.3 编译器 API 按项目严格选项（无类型断言、无错误抑制）独立验证 11 × 11 有序组合：

| 调用入口 | 同渠道通过 | 跨渠道报错 | 诊断码 |
|---|---:|---:|---|
| `mergeProviderParams("<id>", ...)` | 11/11 | 110/110 | `TS2345` |
| `mergeProviderParams(descriptor.name, ...)` | 11/11 | 110/110 | `TS2345` |
| `descriptor.web.plan(common, extra, 1)` | 11/11 | 110/110 | `TS2345` |
| `descriptor.web.buildRequest(plan, ctx)` | 11/11 | 110/110 | `TS2345` |
| `descriptor.web.extractRows(raw, plan)` | 11/11 | 110/110 | `TS2345` |

同时单独执行复验报告中的精确复现命令（`tsc --strict --noUncheckedIndexedAccess --skipLibCheck --module NodeNext --target ES2022 --noEmit`），退出码 `2` 并报 `TS2345`；显式联合拓宽与 `decodeScopedArgs` 错配亦均触发 `TS2345`/`TS2344`。

### 2.3 交付产物 `scripts/platypus.js` 独立离线端到端验证

将构建后的 `scripts/platypus.js` 复制到独立临时目录（脱离 `source-code/` 与 `node_modules`），使用本机回环 HTTP 服务和合成配置，覆盖 JSON 与 SSE 两种传输：

- **合法保留对照（14/14 通过）**：撇号裸链接、撇号尖括号自动链接、三种合法换行保留原路径、以及平衡圆括号回归，全部退出 0、`ai.status="ok"`、`ai_error_log=null` 且回填 `cleaned_snippet`。
- **篡改与截短反例（18/18 拦截）**：包含第四轮报告全部 14 次误放行场景与 4 组平衡圆括号回归，全部整批 `ai.status="failed"`、`ai.reason="ai_invalid_output"`、生成脱敏错误日志、原榜与无 AI 基线深比一致且无任何 `cleaned_snippet` 字段。

---

## 3. 安全与凭据边界

- 未读取、打印或写入 `~/workspace/platypus/.env` 中的任何真实凭据；所有验证均使用合成占位值。
- 临时验证目录与探针文件均已清理，无残留。
