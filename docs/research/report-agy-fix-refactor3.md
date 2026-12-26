# Platypus v2 重构第三轮修复报告

2026-12-25 · 对照第二轮复验报告 [`report-astra-reaccept-refactor2.md`](/home/hatch/workspace/platypus-analysis/report-astra-reaccept-refactor2.md) 逐项修复阻断项与其余遗留问题，完成源码修改、测试补充与产物重构建。

## 1. 修复清单与变更明细

### 1.1 F2（阻断）：AI 错误日志脱敏顺序缺口与模型标签脱敏

- **根因**：
  1. `source-code/src/providers/safe-http.ts` 中 `sanitizeSecretText` 原先先做全局已知配置值替换、再做敏感字段名匹配；当某未选渠道的 1–2 字符短配置值与敏感字段名（如 `api_key` 中的 `pi`、`k`）重合时，会先破坏字段名，导致后一步漏脱敏独立字段值。
  2. `source-code/src/ai/failure.ts` 中 `writeAIErrorLog` 仅脱敏 `error` 消息，随后直接拼接 `channel`（即 `ai-clean(<model>)`），当模型名包含已配置敏感值时，日志标签会原样落盘。
- **修复**：
  - `source-code/src/providers/safe-http.ts`：调整 `sanitizeSecretText` 顺序——**先**执行结构化凭据与敏感字段（`Bearer`/`Basic`、`api_key`/`token`/`secret` 等键值对、已知前缀令牌）脱敏，**再**执行已知配置值替换；并在第二步中保护已生成的 `[REDACTED]` / `[REDACTED_KEY]` 占位符不被短配置值二次破坏。
  - `source-code/src/ai/failure.ts`：对 `channel` 同样执行 `sanitizeSecretText(channel, secrets)` 与换行清洗后再拼装日志行。

### 1.2 F3（部分通过）：新增/篡改链接目标校验漏判

- **根因**：`source-code/src/ai/clean.ts` 的 `extractLinks` 存在三处漏判：
  1. 裸 URL 正则排除了逗号 `,` 与分号 `;`，导致 `https://site.test/t?tags=a,b` 被截断在逗号处，逗号后参数改写（如 `tags=a,c`）漏判。
  2. Markdown 行内链接标题匹配仅支持双引号/单引号，未覆盖 CommonMark 圆括号标题语法 `[下载](/new (标题))`。
  3. 未覆盖 Markdown 引用式链接定义（`[doc]: /new`）。
- **修复**：
  - `source-code/src/ai/clean.ts`：
    - 裸 URL 正则允许 URL 内部合法的逗号/分号，仅由 `trimTrail` 剔除末尾标点。
    - Markdown 行内链接正则补充圆括号标题 `(?:"[^"\r\n]*"|'[^'\r\n]*'|\([^)\r\n]*\))`。
    - 新增 Markdown 引用式链接定义提取正则 `^\s*\[[^\]]+\]:\s*(?:<([^>\r\n]+)>|(\S+))(?:\s+(?:"[^"\r\n]*"|'[^'\r\n]*'|\([^)\r\n]*\)))?\s*$`（`gmu`）。

### 1.3 特殊入口（知乎、豆包）：AI 清洗仅提取正文，不再整包转发原始响应

- **根因**：`source-code/src/index.ts` 在 `search zhihu` / `search doubao` 启用 `--ai` 时直接将 `rawResponse` 传给 `cleanSpecialResponse`，上游响应中的 `id`、`ResponseMetadata.RequestId`、`TotalDocCount`、`ErrorCode` 或顶层回显字段（如 `query`、`rank`）会随原始 JSON 一并进入清洗请求。
- **修复**：
  - `source-code/src/search/types.ts`：在 `SpecialProviderDescriptor` 接口新增 `extractCleanableContent(rawResponse: string): string | null`。
  - `source-code/src/providers/zhihu.ts`：实现 `extractZhihuCleanableContent`，仅提取 `choices[].message.content` 非空正文，剥离 `id`、`model`、`usage` 及任意顶层元数据。
  - `source-code/src/providers/doubao.ts`：实现 `extractCleanableContent`，仅从 `Result.Documents[].Snippet` 投影图片/文本正文项（`image_url`、`alt`、`width`、`height` 或 `text`），剥离 `ResponseMetadata`、`ErrorCode`、`TotalDocCount`、`Rank` 及任意顶层元数据。
  - `source-code/src/index.ts` & `source-code/src/ai/clean.ts`：特殊入口启用 `--ai` 时先调用 `special.extractCleanableContent(rawResponse)`，仅将提取后的正文交给 `cleanSpecialResponse`；若响应无有效正文则抛出 `AIFailureError('ai_invalid_output', ...)` 并按既有回退逻辑写脱敏日志、输出原始响应。

### 1.4 F6（补充完善）：消除 `prepareBatch` 显式宽化断言

- **根因**：`source-code/src/search/executor.ts` 在 `prepareBatch` 中对 `getWebProvider(name)` 使用了 `as WebProviderDescriptor<WebId, unknown, JsonObject>` 宽化断言。
- **修复**：
  - `source-code/src/search/executor.ts`：新增带穷举检查（`never`）的 `prepareForWebId` 分发函数，按字面量渠道 ID 调用 `getWebProvider('<id>')` 后直接传入泛型 `prepareProvider`，全链路保持各渠道专属 `E` / `P` 类型约束，移除宽化类型断言。

## 2. 验证结果

在 `source-code/` 依次执行 `npm run typecheck && npm run lint && npm test && npm run build`：

- `tsc --noEmit`：通过（0 错误）。
- `biome check src build.mjs`：35 个文件通过（0 告警/错误）。
- `npm test`：**11 passed / 0 failed / 0 skipped**（新增 `Refactor3` 专项测试，覆盖：1–2 字符短配置与敏感字段名重合的 HTTP 400 / 200 脱敏、模型标签含配置值脱敏、`tags=a,b` 逗号前后参数改写与保留、圆括号标题 Markdown 链接、引用式 Markdown 链接、知乎与豆包正文提取及元数据剥离）。
- `npm run build`：已重新生成交付产物 `scripts/platypus.js`。
- **端到端 CLI 验证**：使用合成数据与本机回环 HTTP 服务直接运行交付产物 `scripts/platypus.js --ai search zhihu` 与 `scripts/platypus.js --ai search doubao`，确认发往 AI 清洗端点的 `user` 消息仅包含提取后的纯正文，不含 `query`、`rank`、`id`、`ResponseMetadata.RequestId`、`TotalDocCount` 等元数据。

> **安全边界**：本轮修改与验证全程使用合成测试值，未读取、未输出、未记录 `~/workspace/platypus/.env` 中的任何凭据。
