# 任务：复审 P1 两项 + P2-6 修复（OpenHands gpt-6.3-astra）

agy 已按审查报告修复三项，报告 `~/workspace/platypus-analysis/report-agy-fix-integrate5.md`，原审查 `report-astra-review-integrate5.md`，任务书 `task-agy-fix-integrate5.md`。项目 `~/workspace/platypus/`，key 在 .env 可实测（Parallel 少而精），报告绝不出现 key 值。不要改代码，只复审。

复审范围（只看这三项 + 回归）：
1. P1-1：五家 200 业务错误正文不再进入 failures[].reason/providers.*.reason/--ai 清洗输入；亲自用本地响应复现验证（含/不含 type、部分成功、降级成功）。
2. P1-2：Epochal 包含/排除部分重叠不再 400；完全互斥、父子域、空白名单不退化全网；真实 key 抽测部分重叠场景。
3. P2-6：五家原生 search <provider> 错误处理与统一入口一致（追踪 ID 校验、status 判断、固定错误输出、重定向处理）。
4. 回归：typecheck/lint/全部测试亲自跑，all 11 家、权重系数、brave 域名修复未被破坏，scripts/platypus.js 与源码一致，全仓无 key 泄漏。
其余原 P2/P3 用户已决定不修，不要重复报为缺陷。

输出报告 `~/workspace/platypus-analysis/report-astra-rereview-integrate5.md`：结论先行（可发布/仍需修），三项逐项通过与否 + 证据。
