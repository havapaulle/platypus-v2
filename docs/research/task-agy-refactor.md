# 任务：Platypus 涅槃重构实施（agy）

设计文档 `~/workspace/platypus/design.md`（gpt astra 审核版），按它实施，叠加用户 2026-12-25 18:39 的最终决策（与 design.md 冲突处以本任务书为准）：

## 用户最终决策
- **D1**：强制指定 --provider（单渠道精准 / 多渠道逗号 / all），不指定报错。
- **D2 改**：全部闭区间好记——`--after` 含当天、`--before` 含当天、`--between` 含首尾。旧开区间语义废弃。
- **D3 改**：不保留兼容。唯一用户是作者本人，不要防御性编程，过时代码该删就删。原生单渠道命令是否保留由结构整洁决定：若统一接口的单渠道模式已覆盖专属参数透传，原生命令直接删除，SKILL.md/references 同步改写为新用法。
- **D4**：专属参数 `--渠道.字段` CLI 转 JSON 融合层，多渠道只开放安全参数。
- **D5**：统一响应 JSON v2，成功/失败/跳过三态，失败含原因。
- **D6 改**：AI 清洗在 RRF 之后，只清洗最终结果 content，不改变排序；清洗失败返回原始值；失败时把错误写入 `$TMPDIR/platypus/ai-errors-log-<uuid>.txt`（目录不存在则建），每条格式 `时间戳 : 渠道 : 上游返回的原始错误内容`；响应体加字段 `ai_error_log`：有错误日志时为文件路径，无则 null。注意：AI 清洗是全局一步，「渠道」字段填清洗服务标识（如 ai-clean 或模型名），格式不变。
- **删除**：ollama、jina 彻底删除（adapter/注册/文档/配置残留）；优先级模式与权重配置彻底删除，只保留 RRF 系数；zhihu/doubao 保持特殊显式渠道不进 all。
- **分层**：CLI 解析层 → 渠道原生参数转 JSON 融合层 → 适配器层（统一接口+能力声明+二次筛选）→ RRF 融合层（规范化 URL 去重）→ AI 清洗层 → 统一响应 DTO。DTO/VO 分层健壮，接口像 Java 一样明确。

## 实施要求
- 分步小步落盘：先骨架与接口，再逐渠道迁移，最后删旧代码；每步 typecheck/lint/测试过再下一步。渠道 500 中断时从已落盘状态续。
- 测试同步重写到新语义（闭区间、强制 provider、三态响应、ai_error_log 字段、专属参数融合），不保留旧语义测试。
- 真实 key 实测：all 11 家、单渠道专属参数、between 闭区间边界、AI 清洗成功与故意失败（日志文件与字段验证）；Parallel 少而精。key 在 .env，绝不出现在代码/文档/报告/日志样例中（ai-errors-log 里也不许写 key）。
- SKILL.md、references/、detail.md 同步新架构（detail 金标准更新：删 ollama/jina、去优先级、闭区间、ai_error_log）；tasks/ 归档本任务书。
- 重建 scripts/platypus.js。

## 报告
`~/workspace/platypus-analysis/report-agy-refactor.md`：新结构说明、删除清单、决策落地逐项、测试与实测证据。
