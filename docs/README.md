# 决策依据（金标准）

本目录保存 Platypus 渠道取舍、权重与接入决策的全部依据。改代码前先读这里，结论以实测报告为准，不凭介绍推断。

## research/ 调查与测试报告
- `report-free-search-{agy,subagent,astra}.md` — 免费搜索 API 三路调研
- `report-astra.md` / `report-astra-2.md` — 交集模型分析（原生交集 + 二次筛选扩展实测）
- `report-astra-time.md` / `report-astra-fields.md` — 时间筛选简化、其他可抽象字段
- `report-astra-impl.md` / `report-agy-review.md` / `report-astra-fix.md` / `report-agy-review2.md` — 抽象层实现与两轮复核修复
- `explain-p2-1.md` / `report-agy-fix-p21.md` / `report-astra-accept-p21.md` — 域名限制移除
- `report-agy-fail.md` / `report-astra-accept-fail.md` — 失败透传增强与验收（含响应形态）
- `report-agy-quality.md` / `report-astra-feasibility.md` — TinyFish/BrightData/LangSearch/Parallel 质量与可行性
- `report-agy-quality-existing.md` — 已接入八家质量评估
- `report-agy-quality-3.md` / `report-astra-feasibility-3.md` — Linkup/Firecrawl/You.com 质量与可行性
- `task-*.md` — 各轮派活任务书（评估标准与口径）
- `samples*/` — 各轮实测样本（已脱敏，无密钥）
- `platypus-TODO.md` — 已拍板决策与待办

## 上游 API 文档
- `../references/provider/<渠道>/` — 各已接入渠道的 API 文档整理（参数、响应、坑）
- `../references/search.md`、`config.md`、`install.md` — 抽象层调用、配置与安装说明

## 密钥
所有真实 key 只存在本地 `.env`（不入库）。推送前用 .env 真实值全仓扫描，零命中才推。
