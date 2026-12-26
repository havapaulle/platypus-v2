# Platypus v2 第四轮修复报告

2026-12-25 · 对照第三轮复验报告 [`report-astra-reaccept-refactor3.md`](/home/hatch/workspace/platypus-analysis/report-astra-reaccept-refactor3.md) 逐项修复 `~/workspace/platypus/` 源码、文档与交付产物 `scripts/platypus.js`。

---

## 1. 修复项总览

| 编号 | 复验问题 | 修复内容 | 涉及文件 |
|---|---|---|---|
| **F2** | 上游将含敏感字段（如 `api_key`、`token`）的对象经 `JSON.stringify` 序列化嵌入 `error.message` 字符串时，带转义引号的敏感键值对未被脱敏（HTTP 400 与 HTTP 200 业务错均复现） | 在 `sanitizeSecretText` 的结构化脱敏阶段新增转义双引号（`\"` / `\\\"` 等多层转义）与转义单引号（`\'`）敏感字段匹配规则，并在普通引号值匹配中正确处理转义字符，同时保留非敏感诊断字段与错误码；仍保持“先结构化字段脱敏、后配置值替换并保护 `[REDACTED]`/`[REDACTED_KEY]` 占位符”顺序 | `source-code/src/providers/safe-http.ts` |
| **F3** | 含成对圆括号的合法裸链接（如 `https://site.test/wiki/Foo_(Bar)`）与行内 Markdown 链接（如 `[源](/wiki/Foo_(Bar)/v1)`）在括号内被篡改、被截短或括号后路径被改写时误放行 | 重构 `extractLinks`：裸链接允许 URL 内部合法圆括号并通过 `trimBareUrlTrailing` 按圆括号平衡计数仅剥离末尾多余闭括号与标点；行内 Markdown 链接改用支持平衡圆括号、反斜杠转义、尖括号目标及三种标题语法（双引号/单引号/圆括号）的词法扫描器 `extractMarkdownInlineLinks` | `source-code/src/ai/clean.ts` |
| **F6（类型约束）** | 11 家网页渠道的 `E` 仍共用 `Record<string, Json>`，且 `ProviderPlan.provider` 宽化为 `WebId`，导致同形计划（如 Tavily 与 Perplexity）及解码扩展仍可交叉传入 | 引入品牌化扩展类型 `ProviderExtra<Name, Fields>`，将 `ProviderPlan<Name, P>`、`PlanResult<Name, P>`、`WebAdapter<Name, E, P>`、`WebProviderDescriptor<Name, E, P>` 与渠道字面量 `Name` 全链路绑定；为全部 11 家网页渠道分别声明专属 `Extra` 类型（`ExaExtra`、`KeenableExtra`、`PerplexityExtra`、`EpochalExtra`、`ParallelExtra`、`BraveExtra`、`TavilyExtra`、`AnySearchExtra`、`YouExtra`、`TinyFishExtra`、`LinkupExtra`）；`decodeScopedArgs` 与 `mergeProviderParams` 同步按 `Name` 约束 | `source-code/src/search/types.ts`、`source-code/src/search/schema.ts`、`source-code/src/search/executor.ts`、`source-code/src/providers/{exa,keenable,perplexity,epochal,parallel,brave,tavily,anysearch,you,tinyfish,linkup}.ts` |
| **F4/D3 & F6（维护说明偏差）** | `design.md`、`detail.md`、`references/install.md` 仍写“只在 `registry.ts` 登记一次”，与实际需同步 `WEB_DESCRIPTORS`、`WEB_PROVIDER_REGISTRY` 及 `search/executor.ts` 的 `prepareForWebId` `never` 穷举分支不符 | 同步修正三份文档的维护接入说明，明确登记点与执行器 `prepareForWebId` 分支的对应关系 | `design.md`、`detail.md`、`references/install.md` |

---

## 2. 自动化测试与交付产物验证

### 2.1 单元测试、类型检查、Lint 与构建

在 `~/workspace/platypus/source-code/` 执行：

```bash
npm run typecheck && npm run lint && npm test && npm run build
```

- `tsc --noEmit`：0 错误退出。
- `biome check src build.mjs`：35 个文件全部通过。
- `npm test`：**12/12 通过（0 失败，0 跳过）**，新增 `Refactor4` 用例覆盖：
  - F2：HTTP 400 与 HTTP 200 业务错下，直接对象与 `JSON.stringify` 内嵌字符串两种形式均 0 泄漏，且保留 `type`、`code` 与非敏感诊断文本。
  - F3：裸链接 `https://site.test/wiki/Foo_(Bar)` 原样保留通过，括号内篡改、截短、前缀篡改拒绝；行内 Markdown 链接 `[源](/wiki/Foo_(Bar)/v1)` 原样保留通过，括号后路径改写、前缀改写拒绝；JSON 与 SSE 两种传输均覆盖。
  - F6：编译期 `@ts-expect-error` 负例断言 Tavily 计划不可传入 Exa 及同形 Perplexity 的 `buildRequest`，Tavily 解码扩展不可传入 Exa 与 Perplexity 的 `plan`。
- `npm run build`：已重新生成 `scripts/platypus.js`。

### 2.2 TypeScript 编译器 API 与独立负例探针验证

- 读取 `search/executor.ts` 中全部 11 处 `prepareProvider` 调用的实参类型，确认为逐家独立的 `(Name, E, P)` 组合：
  - `"exa" | ExaExtra | ExaParams`
  - `"keenable" | KeenableExtra | KeenableParams`
  - `"perplexity" | PerplexityExtra | PerplexityParams`
  - `"epochal" | EpochalExtra | EpochalParams`
  - `"parallel" | ParallelExtra | ParallelParams`
  - `"brave" | BraveExtra | BraveParams`
  - `"tavily" | TavilyExtra | TavilyParams`
  - `"anysearch" | AnySearchExtra | AnySearchParams`
  - `"you" | YouExtra | YouParams`
  - `"tinyfish" | TinyFishExtra | TinyFishParams`
  - `"linkup" | LinkupExtra | LinkupParams`
- 独立严格类型探针（无类型断言、无错误抑制）：Tavily `plan` 传给自身通过；传给 Exa、Perplexity 均报 `TS2345`；Tavily `decode` 结果传给 Exa、Perplexity 的 `plan` 均报 `TS2345`。

### 2.3 交付产物 `scripts/platypus.js` 离线端到端复现验证

在独立临时目录以本机回环 HTTP 服务直接执行构建后的 `scripts/platypus.js`：

- **F2（18/18 通过）**：覆盖 HTTP 400 与 HTTP 200 业务错 × 直接对象 / 单层 `JSON.stringify` / 双层嵌套 `JSON.stringify` × 每组 3 轮随机值；每次仅调模型 1 次、退出 0、日志/stdout/stderr 均 0 命中独立敏感值与配置对照值，且非敏感错误码与诊断保留。
- **F3（18/18 通过）**：覆盖 JSON 与 SSE 两种协议 × 裸链接保留、外层括号包裹保留、括号内篡改、截短、前缀篡改、追加额外括号段，以及行内 Markdown 链接保留、括号后路径改写、前缀改写；全部符合预期。

---

## 3. 安全与凭据边界

- 未读取或输出 `~/workspace/platypus/.env` 中的任何真实凭据；所有测试与报告均仅使用合成占位数据。
- 所有离线测试临时目录与临时日志均在验证结束后清理完毕。
