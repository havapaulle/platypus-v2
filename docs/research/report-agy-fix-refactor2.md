# Platypus v2 重构二次修复报告

2026-12-25 · 对照复验报告 `~/workspace/platypus-analysis/report-astra-reaccept-refactor.md` 逐项修复并重新构建验证。本报告不含任何真实或配置凭据。

## 1. 逐项修复明细

| 复验项 | 问题根因 | 修复内容 | 涉及文件 |
|---|---|---|---|
| **F2 阻断：短凭据脱敏缺口** | `sanitizeSecretText` 存在 `secret.length >= 4` 门槛，1–3 字符非空配置值可在 AI 错误日志及统一失败原因中原样出现。 | 移除长度门槛，改用按长度降序去重的单趟正则替换（避免短凭据与 `[REDACTED]` 互扰），同步加强 `sanitizeRequestId` 含敏感子串拦截与 `collectConfiguredSecrets` 原始/去空白值收集。 | `source-code/src/providers/safe-http.ts`<br>`source-code/src/providers/registry.ts` |
| **新增：AI 清洗仍发送原始搜索词** | 统一清洗在 `userInput` 前拼接 `搜索词: <query>`，特殊渠道 `cleanSpecialResponse` 亦拼接搜索词，不符合“只发待清洗内容、不发搜索词”要求。 | 从 `cleanUnifiedResults` 与 `cleanSpecialResponse` 签名中彻底移除 `query` 参数；统一清洗的 user 消息仅发送纯待清洗 `snippet` 字符串 JSON 数组（`payloadJson`），非流式与 SSE 均不发搜索词或任何元数据；同步更新默认提示词与文档表述。 | `source-code/src/ai/clean.ts`<br>`source-code/src/search/run.ts`<br>`source-code/src/index.ts`<br>`SKILL.md`<br>`detail.md`<br>`source-code/README.md` |
| **F3 必修：新增链接漏判** | `hasNewlyAddedLink` 对整段原文做不区分大小写子串匹配，导致截断 URL、改路径大小写及相对 Markdown 链接（如 `[download](path)`）被误判为原链接。 | 改为分别提取原文与清洗结果中的完整链接目标（支持独立 URL、`www.` 与 Markdown 链接含尖括号/标题语法），按协议/主机不区分大小写、路径/查询/片段区分大小写规范化后做精确集合比对，任一目标不在原文链接集合中即整批拒绝（`ai_invalid_output`）。 | `source-code/src/ai/clean.ts` |
| **F4 / D4：Exa 多渠道付费升档** | `exa.type`（含 `deep` 付费升档）被放入 `scopes: ['single', 'named']`，多渠道模式可启用 `type=deep`。 | 将 `exa.type` 收紧为 `scopes: ['single']`（与 Tavily `search_depth`、Parallel `mode`、Linkup `depth` 一致），多渠道传入 `--exa.type` 预检直接拒绝；同步更新 `exa/common.md`。 | `source-code/src/providers/exa.ts`<br>`references/provider/exa/common.md` |
| **F4 文档与独立发布包死链** | `parallel/advanced.md:12` 仍写“统一模式与原生”；`tasks/README.md` 纳入发布白名单后其内部 55 个任务书与报告链接在独立发布包内全部不可达。 | 修正 `parallel/advanced.md:12` 措辞；将 `tasks/` 移出独立发布白名单（归入本机维护归档不随发布包分发），并将 `SKILL.md` 末尾 `tasks/README.md` 改为纯文本引用，确保发布白名单内全部相对 Markdown 链接 100% 可达。 | `references/provider/parallel/advanced.md`<br>`SKILL.md`<br>`references/install.md`<br>`source-code/README.md` |
| **F6 一般：注册表类型约束与 `time` 深度冻结** | `getWebProvider` 返回放宽为通用 `JsonObject` 的 `AnyWebProviderDescriptor`，经注册表取用时丢失渠道专属载荷类型约束；`freezeStats` / `applyHostLimitDrops` 未冻结嵌套 `time` 对象。 | 将 `AnyWebProviderDescriptor` 定义为 `(typeof WEB_DESCRIPTORS)[number]` 精确联合，新增 `WebDescriptorById` 映射与泛型 `getWebProvider<K extends WebId>(name: K): WebDescriptorById[K]`，并将 `createReadySearch` / `prepareProvider` 泛型化；在 `filter.ts` 新增 `freezeAuditTime` 深度冻结 `stats.time`。 | `source-code/src/search/types.ts`<br>`source-code/src/providers/registry.ts`<br>`source-code/src/search/executor.ts`<br>`source-code/src/search/filter.ts` |

## 2. 验证记录

### 2.1 类型检查、代码规范、单测与构建

在 `~/workspace/platypus/source-code/` 执行：

```bash
npm run typecheck && npm run lint && npm test && npm run build
```

- `tsc --noEmit`：退出 0（含 `@ts-expect-error` 负向类型断言，证实经 `getWebProvider('exa').web.buildRequest` 传入 `TavilyParams` 编译报错）。
- `biome check src build.mjs`：35 文件全部通过，0 错误。
- `npm test`：**10 passed / 0 failed / 0 skipped**，新增覆盖：
  - 2–3 字符短凭据在 AI 错误日志与上游 `X-Request-ID` 脱敏，且不破坏 `[REDACTED]`；
  - 非流式 JSON 与 SSE 流式模式下 AI user 消息严格等于 `JSON.stringify(snippets)`，系统与用户消息均不含搜索词；
  - 截断 URL、改路径大小写、相对 Markdown 链接 3 组反例均整批回退 `ai_invalid_output`，主机大小写归一化原链接通过；
  - `--provider exa,tavily --exa.type deep` 预检抛出 `PreflightError`，单家 `--provider exa --exa.type deep` 通过；
  - `providers.exa.time` 经 `Object.isFrozen` 为 `true` 且严格模式写入抛 `TypeError`。
- `npm run build`：已重建单文件产物 `~/workspace/platypus/scripts/platypus.js`。

### 2.2 交付脚本端到端抽测（离线本机服务，无线上调用）

- `node scripts/platypus.js --provider exa --help`：`--exa.type` 已显示 `[仅单家]`。
- `node scripts/platypus.js --provider exa,tavily --exa.type deep --search test`：预检退出 1，零请求。
- 本机模拟 Exa + OpenAI 兼容端点（非流式 + SSE）：实测交付脚本 `scripts/platypus.js` 出站 AI 请求体无搜索词、user 消息为纯片段 JSON 数组；3 字符短凭据日志脱敏；3 组 URL 反例均回退 `ai_invalid_output`。
- 发布白名单（`SKILL.md`、`detail.md`、`references/**`、`scripts/platypus.js`）内全部相对 Markdown 链接均指向白名单内已有文件，零死链。
