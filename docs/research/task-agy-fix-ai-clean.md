# 任务：AI 清洗不发 rank（agy）

用户 2026-12-25 18:55 纠正：AI 清洗时不应该把 rank 发给清洗模型，只发需要被清洗的内容。

现状：`source-code/src/ai/clean.ts` 输入项为 {rank, snippet}，提示词要求输出 {rank, cleaned_snippet} 一一对应。

改法：
- 发给清洗模型的输入只含待清洗内容本身（snippet 数组或逐条），不含 rank、不含 score、不含渠道等无关字段。
- 对应关系靠数组顺序在本地维护：输出按序对应输入，本地校验条数一致、非空、长度不超原文；条数对不上视为清洗失败，走既有回退+ai_error_log 逻辑。
- rank 只留在本地结果对象里，清洗不改变排序（既有决策不变）。
- 同步更新测试与 SKILL.md/detail.md 相关描述。
- typecheck/lint/测试过，重建 scripts/platypus.js，真实 AI 清洗抽测一次。
- key 绝不出现。报告 `~/workspace/platypus-analysis/report-agy-fix-ai-clean.md`。
