# AI 清洗不发 rank 改造报告

日期：2026-12-25 · 依据：`platypus-analysis/task-agy-fix-ai-clean.md`

## 一、改动内容

1. **输入载荷去 `rank`（`source-code/src/ai/clean.ts`）**
   - 仅提取最终 `results` 中非空 `snippet` 的纯文本，组成 JSON 字符串数组 `string[]` 发给清洗模型（例如 `["片段1", "片段2"]`）。
   - 不再发送 `rank`、`score`、`providers` 或任何其他元数据字段。
   - 在本地通过 `targets: { index, snippet }[]` 记录非空片段在 `results` 中的下标顺序。
2. **输出本地按序对应与严格校验（`source-code/src/ai/clean.ts`）**
   - 系统提示词要求模型严格返回与输入等长、同序的 JSON 字符串数组，禁止输出对象、编号、多余字段或解释文本。
   - `parseCleanedSnippets()` 本地严格校验：合法 JSON 数组、条目数与输入完全一致、每项为非空纯字符串（拒绝对象/多余字段）、Unicode 码点数不超过对应原 `snippet`、不得新增原片段中不存在的链接。
   - 校验通过后按本地下标顺序将结果写回 `results[idx].cleaned_snippet`，原 `snippet` 与 `rank` 保持不变，不改变排序；空片段条目自动跳过。
   - 任一校验失败抛出 `AIFailureError('ai_invalid_output', ...)`，整批回退原结果并走既有脱敏 `ai_error_log` 逻辑（若日志目录不可写则 `ai_error_log=null` 且不丢失搜索结果）。
3. **测试与文档同步**
   - `source-code/src/search/search.test.ts`：校验发往模型的请求体不含 `"rank"` / `"score"` 且为纯字符串数组；验证跳过空片段的按序映射、对象/多余字段拒绝、新增链接拒绝、条数不匹配拒绝及回退日志。
   - 同步更新 `SKILL.md`、`detail.md`、`references/search.md`、`references/ai-troubleshooting.md`、`source-code/README.md` 中的 AI 清洗描述。

## 二、验证结果

- `cd source-code && npm run typecheck && npm run lint && npm test && npm run build`：全部通过（Biome 35 文件 0 错误，单测 10 passed / 0 failed，已重建 `scripts/platypus.js`）。
- **真实 AI 清洗抽测**：执行 `node scripts/platypus.js --env .env --ai --provider tavily --search "Node.js 22 LTS" --limit 2`：
  - `ok: true`，`successful_providers: ["tavily"]`，`ai: { status: "ok", reason: null }`，`ai_error_log: null`。
  - 返回 2 条结果，顺序与 `rank`（1、2）不变，原 `snippet` 完整保留，均附带 `cleaned_snippet`（长度分别从 456→225、1000→344 字符）。
- **凭据安全**：全程未输出或记录 `.env` 中任何密钥。
