# 任务：整理 Platypus 文档（agy）

项目 `~/workspace/platypus/`，调研材料 `~/workspace/platypus-analysis/`。目标：为后续架构优化（高内聚低耦合、保持适配器模式、更健壮的 DTO/VO 设计）准备文档地基。只整理文档，不改代码。绝不出现任何 key 值。

## 1. tasks/ 目录：过去的 task 归档
- 在项目根建 `tasks/`，把 platypus-analysis 下全部 `task-*.md` 任务书复制进去（原文件保留不动）。
- 写 `tasks/README.md` 索引：按时间/主题分组（交集模型设计、实现与复核、渠道调研、质量评估、可行性、接入与修复、文档整理），每份一句话说明目的与产出报告链接（报告在 docs/research/，用相对路径或注明文件名）。

## 2. detail.md：金标准 + 代码结构设计 + 时序图
在项目根写 `detail.md`，内容：
### a. 决策金标准（浓缩自 report-consolidated.md 与 platypus-TODO.md）
- 渠道梯队表：13 家状态、AA 跑分、权重、RRF 系数、调用边界（all=11 家只排除 zhihu/doubao；zhihu/doubao 特殊显式；tinyfish/linkup 备选）
- 已拍板决策清单：不移除、权重 2/1、系数分档、adapter 默认参数三条（中级努力/markdown 优先没有不传/高亮+URL）、失败透传原则、密钥永不入库
- 未决问题：日期边界含不含当天、--between、权重概率 vs 严格分档
### b. 当前代码结构设计（读源码如实描述）
- 目录树与每模块职责（source-code/src/ 下 index/command/config/providers/search/ai 等）
- 适配器模式现状：provider 原生层与 search 统一层如何分工、adapter 接口形状、注册方式、新渠道接入要改哪几处
- 数据流：请求进来 → 规划（plan）→ 适配器调用 → 结果归一（results）→ RRF 融合/降级 → 输出；DTO/VO 现状（有哪些类型、散落在哪、弱类型/any/字符串拼凑之处如实指出）
- 配置与环境变量、构建产物 scripts/platypus.js 关系
### c. 时序图（Mermaid sequenceDiagram，至少四张）
1. all 并发融合模式
2. 优先级降级模式（含失败降级）
3. 单渠道模式（交集字段+透传融合）
4. 旧命令 search <provider> 原生模式
图要与代码实际流程一致，标注关键函数/文件。
### d. 架构优化方向（为下一阶段准备，只写分析不改代码）
- 高内聚低耦合：当前耦合点清单（哪几个文件职责过重、跨层引用、重复逻辑如错误处理/域名校验/日期转换）
- 适配器模式强化：统一 adapter 接口契约建议（能力声明、字段映射、失败分类）
- DTO/VO 设计建议：请求 DTO、渠道原始响应 VO、归一结果 VO、失败 VO 的分层与校验点
- 优化分步建议（小步可验证、每步不改变外部行为）

## 3. 同步引用
- SKILL.md / docs/README.md 若有文档索引，补上 tasks/ 与 detail.md 入口（只加链接，不改其他内容）。

## 报告
`~/workspace/platypus-analysis/report-agy-docs.md`：建了什么、detail.md 章节概览、发现的文档与代码不一致处。无 key 值。
