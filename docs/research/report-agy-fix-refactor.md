# Platypus v2 验收问题修复报告

日期：2026-12-25 · 依据：`platypus-analysis/report-astra-accept-refactor.md`（F1–F6 全部逐项修复）

## 一、修复汇总

| 编号 | 级别 | 修复内容 | 涉及文件 |
|---|---|---|---|
| **F1** | 阻断 | `writeAIErrorLog()` 捕获目录创建与写文件 I/O 异常并返回 `string \| null`；目录不可建/文件不可写（如 `TMPDIR` 指向普通文件 `ENOTDIR`）时不再抛出，统一搜索仍返回完整原始榜单、退出 0、`ai.status="failed"`、`ai_error_log=null`；特殊渠道（`zhihu`/`doubao`）同样安全降级提示并输出原始响应。可写时仍按 0600 权限落盘。 | `source-code/src/ai/failure.ts`、`source-code/src/ai/clean.ts`、`source-code/src/index.ts` |
| **F2** | 阻断 | 统一脱敏逻辑至 `providers/safe-http.ts`（`sanitizeSecretText`、`sanitizeRequestId`、`extractHeaderRequestId`），并在 `providers/registry.ts` 新增 `collectConfiguredSecrets()` 收集全部已配置渠道密钥与 AI 密钥；增强字段脱敏规则以覆盖带引号的 JSON 属性名（如 `"api_key": "..."`、`"token": "..."`、`"authorization": "..."` 等）；AI 日志与统一失败 DTO（含响应头与响应体 `request_id`）均经过全量密钥与模式脱敏，保留非敏感诊断信息。 | `source-code/src/providers/safe-http.ts`、`source-code/src/providers/registry.ts`、`source-code/src/search/executor.ts`、`source-code/src/ai/clean.ts`、`source-code/src/ai/failure.ts`、`source-code/src/index.ts` |
| **F3** | 必修 | ① 配合 AI 清洗去 `rank` 改造，输出严格限定为纯字符串数组，拒绝任何对象/多余字段、条数不匹配、空串、超长及新增原片段不存在的链接（URL / Markdown 链接），违规整批回退并写日志；② `ai/client/openai.ts` 在 HTTP 200 携带 `error` 对象时完整序列化原始错误对象（保留 `code`/`type`/`message` 等非敏感结构，由日志层脱敏）；③ 引入 `AIFailureError` 与显式分类 `AIFailureCategory`，替换脆弱字符串匹配，`--ai-timeout 0` 等配置错误准确归为 `ai_config_error` 而非 `ai_timeout`。 | `source-code/src/ai/failure.ts`、`source-code/src/ai/client/openai.ts`、`source-code/src/ai/clean.ts` |
| **F4** | 必修 | ① 全部 11 家网页渠道 `references/provider/*/common.md` 更新为 v2 统一入口（`--provider <渠道> --search` 与 `--<渠道>.<字段>`），移除 `--query`、旧 `search <网页渠道>` 示例及 `tinyfish`/`linkup` 的“优先级权重 1”；更新 `anysearch/advanced.md`、`perplexity/advanced.md` 的过时描述；② Exa 补齐 `--exa.type deep`、`--exa.category people`、`--exa.userLocation <2位国家码>`；AnySearch 明确说明不开放任意 JSON `--anysearch.params`，Linkup 明确说明固定 `outputType=searchResults`；③ `references/install.md` 与 `source-code/README.md` 发布白名单补齐 `detail.md`、`tasks/README.md`，修正渠道数为 13 家（11 网页 + 2 特殊）；④ 清理 `SKILL.md`、`detail.md`、`references/config.md`、`references/search.md` 中已退役渠道的残留点名。 | `source-code/src/providers/exa.ts`、`references/provider/*/common.md`、`references/provider/{anysearch,perplexity}/advanced.md`、`references/{install,config,search,ai-troubleshooting}.md`、`SKILL.md`、`detail.md`、`source-code/README.md` |
| **F5** | 一般 | ① `providers/tavily.ts` 预检拦截 `--tavily.days` 在 `topic !== "news"` 时的组合；② `providers/perplexity.ts` 对 `last_updated_after_filter` / `last_updated_before_filter` 做真实日历日期校验（如 `02/31/2024` 即使缺配置也在预检阶段抛 `PreflightError`）；③ `providers/helpers.ts` 的 `endpointUrl()` 及 `providers/brave.ts` 在构包阶段校验 URL 合法性与 `http:`/`https:` 协议，非法服务根地址统一归类为 `request_error`（`http_status=null`，零网络请求）。 | `source-code/src/providers/tavily.ts`、`source-code/src/providers/perplexity.ts`、`source-code/src/providers/helpers.ts`、`source-code/src/providers/brave.ts` |
| **F6** | 一般 | ① `WebId` 与 `SpecialId` 改为直接从 `providers/registry.ts` 的 `WEB_DESCRIPTORS` / `SPECIAL_DESCRIPTORS` 常量元组推导，实现单一类型来源；② 11 家网页适配器各自声明具体载荷类型（`ExaParams`、`TavilyParams` 等）并绑定到 `WebProviderDescriptor`；③ `Stats` 改为只读接口，`executor.ts` 与 `run.ts` 通过 `freezeStats()` 输出冻结快照，`fuseVotes()` 返回 `host_limit_drops` 增量由 `applyHostLimitDrops()` 生成不可变终态，不再原地修改 `stats`。 | `source-code/src/search/types.ts`、`source-code/src/providers/registry.ts`、`source-code/src/providers/*.ts`、`source-code/src/search/filter.ts`、`source-code/src/search/fuse.ts`、`source-code/src/search/executor.ts`、`source-code/src/search/run.ts` |

## 二、验证结果

- **类型检查 / Lint / 单测 / 构建**（`source-code/`）：
  - `npm run typecheck`：退出 0
  - `npm run lint`：Biome 35 文件通过，退出 0
  - `npm test`：**10 passed / 0 failed / 0 skipped**（覆盖 F1 `ENOTDIR` 不丢结果、F2 JSON 属性名与多密钥/请求 ID 脱敏、F3 HTTP 200 结构错误保留/新增 URL 拒绝/多余字段拒绝/`--ai-timeout 0` 归类 `ai_config_error`、F4 Exa 新增选项、F5 Tavily 跨字段/Perplexity 坏日期/非法 Base URL `request_error`、F6 冻结统计快照）
  - `npm run build`：已重建 `scripts/platypus.js`
- **文档与零残留核验**：
  - `SKILL.md`、`detail.md`、`references/`、`scripts/platypus.js` 检索 `ollama` / `jina` / `优先级权重`：0 命中
  - `references/provider/` 检索旧 `search <11家网页渠道>`：0 命中
  - 11 家网页 `--provider <p> --help` 与 2 家特殊 `search <p> --help` 全部正常输出
- **交付产物真实 CLI 抽测**：
  - `TMPDIR=<普通文件> node scripts/platypus.js --env .env --ai --ai-timeout 0 --provider tavily --search "Node.js 22 LTS" --limit 1`：`ok=true`、`results_len=1`、`ai={status:"failed",reason:"ai_config_error"}`、`ai_error_log=null`、退出 0（F1 + F3 复验通过）
  - `node scripts/platypus.js --env .env --ai --provider tavily --search "Node.js 22 LTS" --limit 2`：`ok=true`、`ai={status:"ok",reason:null}`、`ai_error_log=null`、2 条均成功产出 `cleaned_snippet`
- **凭据安全**：未读取或输出 `.env` 中任何密钥值，所有测试使用合成占位符。
