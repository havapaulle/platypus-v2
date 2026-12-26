# 任务：按复核意见修正文档（agy）

复核报告 `~/workspace/platypus-analysis/report-astra-review-docs.md`，逐项修 P1+P2+P3。只改文档（`~/workspace/platypus/detail.md`、`tasks/README.md`、必要时 SKILL.md），不改代码。绝不出现 key 值。

要点（以复核报告为准）：
- P1：时序图参与者 OPT 改名 OptsParser，四张图用 Mermaid 解析器实测 4/4 通过（本地无 mermaid 就 npx/临时装，验证完不留垃圾）。
- P2-1：tasks/README 报告链接改为本机可达（报告在 platypus-analysis/，用明确目录说明或可达相对路径），发布镜像链接由同步时处理并注明。
- P2-2：三张统一搜索图按代码实况重画互斥分支（跳过不构包、构包失败不发请求、各类错误返回失败、collect 正常才成功；优先级每轮一家任一成功即停、无成功 used_provider=null 退出1 不调 AI；单渠道缺配置跳过/执行失败、本地日期核验仅特定渠道、摘录截断非拒收；failures/skipped 互斥指同一渠道）。
- P2-3：keenable 最多尝试 3 次（首次+2 重试，仅 429/5xx 退避，402 立停）；五家响应契约逐家写实，不合并判定。
- P2-4：重构建议拆分——等价重构（保留调用时机/独立退避策略）与独立决策事项（日期开闭、--between、权重调度等）分开，Step 5 移出等价重构；补 CLI 对照验收清单。
- P2-5：注册表方案补原生入口与类型边界（全体注册名、描述符含原生 help/run 与配置元数据、统一能力可选分支、两套顺序各自保持）。
- P3：按报告逐项修。

报告 `~/workspace/platypus-analysis/report-agy-fix-docs.md`：逐项改了什么、Mermaid 解析验证证据。
