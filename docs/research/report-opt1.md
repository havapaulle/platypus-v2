# Platypus 优化 1 实现与验收报告

> **完成日期**：2026-12-26  
> **工作目录**：`~/platypus-work/platypus`  
> **实现范围**：渠道 A/B/C 三档分类（不引入 Z 档回流）+ 结构化 JSON `list` 输出（含 `platypus_provider_description`）+ 新增 3 家 C 档免 Key 渠道（`parallel_free`、`bing_web`、`quark`）+ `--provider all` 纳入 A+B+C 全量 14 家 + 文档与测试同步更新。  
> **第三方运行时依赖**：**零新增依赖**（复用既有内置 `entities` 解码与纯 Node.js >= 22.21 标准库，单文件产物 `scripts/platypus.js` 脱离 `node_modules` 独立可运行）。

---

## 1. 用户拍板项逐条对照落盘

| # | 要求 | 实现方式与代码落点 | 状态 |
|---|---|---|---|
| 1 | 渠道分三档：A 需 Key 高质量、B 需 Key 高性价比、C 免费兜底免 Key；Z 档不进入主程序 | `source-code/src/search/types.ts` 新增 `ProviderTier = 'A' \| 'B' \| 'C'`；`providers/registry.ts` 启动期强校验分档合法性与 C 档 `requiredConfig: []`；`zhihu`/`doubao` 保持在 `standalone/` 不回流。 | 已完成 |
| 2 | Adapter 层新增分档字段；CLI `--help` 和 `list` 展示分档 | `WebProviderDescriptor` 新增 `tier` 与 `platypusProviderDescription`；`index.ts` 的 `HELP_TEXT` 按 A/B/C 三档分组列出 14 家；`search/schema.ts` 的 `formatProviderHelp()` 展示分档、简介与免 Key 状态。 | 已完成 |
| 3 | `list` 改结构化 JSON 输出，含 `platypus_provider_description`、`tier`、`configured` 等 | `providers/registry.ts` 导出 `formatProviderList(getConfig)`，`index.ts` `list` 输出 14 家对象数组，每项含 `name`、`tier`、`tier_label`、`free`、`configured`、`required_config`、`default_rrf_coefficient`、`dates_support`、`summary`、`platypus_provider_description`。 | 已完成 |
| 4 | 新增 3 家 C 档免 Key 渠道：`parallel_free`、`bing_web`、`quark` | 新增 `providers/parallel_free.ts`、`providers/bing_web.ts`、`providers/quark.ts` 并注册到 `WEB_DESCRIPTORS` / `WEB_PROVIDER_REGISTRY` 与 `executor.ts` 的 `prepareForWebId`；三者 `requiredConfig: []`，无需配置 Key 即开箱可用。 | 已完成 |
| 5 | `--provider all` 包含 A+B+C 全部 14 家；`parallel` 与 `parallel_free` 独立计票 | `WEB_PROVIDER_IDS` 包含全部 14 家，`--provider all` 并发调用全部 14 家；`parallel`（系数 1.5）与 `parallel_free`（系数 0.8）作为独立渠道分别计票。 | 已完成 |
| 6 | 优先零依赖，保持单文件 `scripts/platypus.js` 可运行 | 零新增 npm 依赖；在 `providers/helpers.ts` 实现零依赖内联/块级标签清洗 `stripHtmlTags()` 与嵌套平衡标签提取 `extractBalancedElements()`，配合既有 `entities`（已由 `build.mjs` 打包并附 LICENSE）完成 HTML 解析。 | 已完成 |
| 7 | 3 家免 Key 渠道按实测方式接入；交集字段原生下推/本地后筛/不支持如实标；反爬如实报 failure | `executor.ts` 扩展 `capabilities.responseFormat: 'json' \| 'text'` 承载 SSE/HTML；`parallel_free` 走 `POST https://mcp.parallel.ai/mcp`（JSON-RPC 2.0，兼容 `text/event-stream` 与 JSON，裸域 `site:` 下推、本地 `calendarDay` 日期复核）；`bing_web` 直连 `GET https://www.bing.com/search`（本地解码 `/ck/a` `u=a1...` Base64URL 直链、`site:`/`-site:` 下推、日期如实标 `dates: 'unsupported'` 并在单家预检报错/多渠道记 `date_not_supported` 跳过）；`quark` 直连 `GET https://quark.sm.cn/s`（提取 `script[type="application/json"]` 卡片、`sourceProps.time` 支持本地 `utcDay` 日期复核、遇 `_____tmd_____/punish` / `"action":"captcha"` 如实报 `upstream_error`）。 | 已完成 |
| 8 | 现有 11 家按质量/性价比划入 A/B 档，并在 `platypus_provider_description` 写清理由 | A 档（5 家，系数 1.5）：`exa`、`keenable`、`perplexity`、`epochal`、`parallel`；B 档（6 家，系数 1.0/0.8/0.5）：`brave`、`tavily`、`you`、`anysearch`、`tinyfish`、`linkup`；C 档（3 家，系数 0.8/0.5）：`parallel_free`、`bing_web`、`quark`。 | 已完成 |
| 9 | 更新文档、跑通并新增测试、全链路构建、真实抽测（禁 `--sanitized_by_ai`） | 更新 `SKILL.md`、`detail.md`、`references/config.md`、`references/search.md`；全部 22 项单测通过；`typecheck`/`lint`/`build` 全过；完成 4 项真实 CLI 抽测。 | 已完成 |

---

## 2. 变更文件清单

- **源码改动（`source-code/src/`）**：
  - `search/types.ts`：新增 `ProviderTier`、`ResponseFormat`、`ProviderListItemDTO`；扩展 `Capabilities`（`dates` 支持 `'unsupported'`、新增 `responseFormat`）、`RawResponseVO.contentType`、`SkipReason`（新增 `'date_not_supported'`）、`WebProviderDescriptor`（新增 `tier` 与 `platypusProviderDescription`）。
  - `search/executor.ts`：支持 `responseFormat === 'text'` 文本响应读取（保留非 200 丢弃响应体与脱敏保证），`prepareForWebId` 新增 `parallel_free`、`bing_web`、`quark` 穷举分支。
  - `search/schema.ts`：`formatProviderHelp` 展示渠道分档、简介、日期支持及免 Key 提示。
  - `providers/helpers.ts`：新增 `TIER_LABELS`、零依赖 `stripHtmlTags()`（保留内联标签拼接紧凑性、避免 `<strong>Node.js</strong>®` 产生多余空格）与 `extractBalancedElements()`（处理含嵌套 `<ul><li>` 的 `<li class="b_algo">` 块）。
  - `providers/parallel_free.ts`（新增）：Parallel 免 Key MCP 远程端点适配器。
  - `providers/bing_web.ts`（新增）：Bing 网页搜索 HTML 适配器与 `/ck/a` 本地 URL 解码器。
  - `providers/quark.ts`（新增）：夸克搜索内嵌卡片 JSON 适配器与反爬检测。
  - `providers/{exa,keenable,perplexity,epochal,parallel,brave,tavily,you,anysearch,tinyfish,linkup}.ts`：补齐 `tier`、`listOrder`（A→B→C 有序）与 `platypusProviderDescription`。
  - `providers/registry.ts`：注册 14 家渠道，启动期校验分档/描述/免 Key 约束，导出 `getWebProvidersByTier`、`formatProviderList`。
  - `index.ts`：`--help` 按 A/B/C 分档展示；`list` 升级为结构化 JSON 数组输出。
  - `search/search.test.ts`：更新注册表/选项表/零 Key 全渠道断言，新增 4 组 Opt1 契约测试（结构化 `list`、`parallel_free` SSE+独立计票、`bing_web` 嵌套 HTML+URL 解码+日期跳过+反爬、`quark` 卡片提取+日期筛选+反爬）。
- **构建产物与文档**：
  - `scripts/platypus.js`：通过 `npm run build` 重新构建单文件 CJS（验证仅含 `node:*` 外部依赖）。
  - `SKILL.md`、`detail.md`、`references/config.md`、`references/search.md`：同步更新为 14 家 A/B/C 三档矩阵、结构化 `list` 说明与 C 档免 Key 用法。

---

## 3. 工程校验结果

在 `~/platypus-work/platypus/source-code` 执行：

```bash
npm run typecheck && npm run lint && npm test && npm run build
```

- **Typecheck (`tsc --noEmit`)**：通过（0 错误）。
- **Lint (`biome check src build.mjs`)**：通过（37 files checked，0 错误）。
- **Unit & Integration Tests (`npm test`)**：**22 / 22 全部通过**（含新增 4 组 Opt1 专项测试与既有全部 D1–D6/F1–F6/Refactor3–7 回归测试）。
- **Build (`node build.mjs`)**：通过，成功产出 `scripts/platypus.js`（仅依赖 Node 内置模块，通过非 Node 依赖拦截检查）。

---

## 4. 真实搜索抽测结果（全部禁用 `--sanitized_by_ai`）

### 4.1 结构化 `list` 输出
- **命令 1（带 `--env .env`）**：`node scripts/platypus.js --env .env list`
  - 返回 14 项结构化 JSON 对象（A 档 5 家、B 档 6 家、C 档 3 家），全部含 `name`、`tier`、`tier_label`、`free`、`configured`、`required_config`、`default_rrf_coefficient`、`dates_support`、`summary`、`platypus_provider_description`；`.env` 中已配齐 A+B 档，全部 14 家 `configured: true`。
- **命令 2（无 `--env`、零 Key）**：`node scripts/platypus.js list`
  - 仅 C 档 3 家 `["parallel_free", "bing_web", "quark"]` 显示 `configured: true, free: true`，A+B 档 11 家显示 `configured: false, free: false`。

### 4.2 `--provider parallel_free` 单渠道抽测（无 `--env`，零 Key）
- **命令**：`node scripts/platypus.js --provider parallel_free --search "Node.js AbortSignal.timeout fetch" --limit 5`
- **结果**：`ok: true`，HTTP 200，耗时 **725 ms**，收到 10 条、命中 10 条、输出 Top 5（全部为高质量文档：`nodejs.org/api/globals.html`、`kamol.dev`、`extenify.app`、`codewithnodejs.com`、`developer.mozilla.org`，单条摘要均达 1000 字截断上限）。

### 4.3 `--provider bing_web` 单渠道抽测（无 `--env`，零 Key）
- **命令**：`node scripts/platypus.js --provider bing_web --search "TypeScript 5.8 release" --limit 5`
- **结果**：`ok: true`，HTTP 200，耗时 **244 ms**，收到 10 条、本地解码 `/ck/a` 后命中 10 条、输出 Top 5（`typescriptlang.org`、`en.wikipedia.org/wiki/TypeScript`、`w3schools.com`、`typescriptlang.org/docs/`、`runoob.com`，摘要长度 71–137 字）。
- **实测修复说明**：首次抽测发现 Bing 正常 200 SERP 页面的前端脚本元数据中包含 `cf-turnstile-wrapper` 字符串，导致前置正则误报反爬；已修正为“先提取 `<li class="b_algo">` 有效结果，仅在 0 结果时再判定反爬/空榜”，修复后实测稳定通过。

### 4.4 `--provider all` 全渠道抽测（含 A+B+C 全部 14 家）
- **命令**：`node scripts/platypus.js --env .env --provider all --search "TypeScript 5.8 release" --limit 5`
- **结果**：
  - `ok: true`，`unique_candidates: 47`，**12 / 14 家成功**：`exa`、`keenable`、`perplexity`、`parallel`、`brave`、`tavily`、`anysearch`、`you`、`tinyfish`、`linkup`、`parallel_free`（719ms，收 8 条）、`bing_web`（213ms，收 10 条）。
  - `parallel` 与 `parallel_free` 在结果 #5（`devblogs.microsoft.com/typescript/announcing-typescript-5-8`）中各自独立计票（`source_ranks: { keenable: 1, parallel: 1, parallel_free: 1 }`）。
  - 2 家如实记入 `failures`：`epochal`（HTTP 403，账号/配额受限）、`quark`（HTTP 200 触发机房 IP `_____tmd_____/punish` 验证码挑战，按约定如实报 `upstream_error`，未做绕过）。
