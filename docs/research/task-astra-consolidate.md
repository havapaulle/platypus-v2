# 任务：Platypus 渠道评估单篇汇总报告（OpenHands gpt-6.3-astra）

把 `~/workspace/platypus-analysis/` 下全部调查/测试报告整理成**单篇**汇总报告。用户只关心核心数据：能否接入、能力如何（含跑分分数）、每个渠道的优点缺点。不要堆过程，不要复述方法细节到喧宾夺主。

## 输入材料（全部读）
- report-agy-quality.md（TinyFish/BrightData/LangSearch/Parallel 质量）
- report-astra-feasibility.md（上四家可行性）
- report-agy-quality-existing.md（已接入八家质量）
- report-agy-quality-3.md / report-astra-feasibility-3.md（Linkup/Firecrawl/You.com）
- report-agy-quality-2.md（Valyu/Epochal 质量）
- report-free-search-{agy,subagent,astra}.md（免费额度调研，取额度核心数字）
- platypus-TODO.md（Zen 已拍板决策：已接入不移除、zhihu/doubao 特殊保留、权重第一档 2 降级 1、主力系数加大、adapter 默认参数三条）
- 必要时核对 samples*/ 原始数据，但以报告结论为准；报告间冲突处（如 LangSearch/Linkup 可行性说好、质量判死）明确标注并以质量结论为准。

## 覆盖渠道（全部 17 家 + 3 家状态说明）
已接入：perplexity、exa、keenable、brave、tavily、anysearch、zhihu、doubao
新评估：parallel、epochal、you.com、tinyfish、langsearch、brightdata、linkup、firecrawl、valyu
状态说明：jina（beta 关闭）、ollama（未来移除）、searxng（已全删）

## 输出结构
报告写到 `~/workspace/platypus-analysis/report-consolidated.md`：
1. **一页总表**：渠道 | 状态（已接入主力/兜底/特殊/待接入/不接入）| AA 跑分 | 中位延迟 | 摘要均长 | 日期覆盖 | 免费额度 | 一句话结论。数字缺失标 —，不要编。
2. **每家一小节**（17 家，顺序按梯队：第一梯队 → 兜底 → 特殊 → 不接入）：能力定位一句话、优点（3–5 条，带核心数据）、缺点（3–5 条，带核心数据）、接入结论与建议调用形式（all/优先级/点名/显式单渠道/不接）。
3. **最终梯队与配置建议**：主力档、降级档、特殊渠道名单，权重 2/1 与系数建议落到具体渠道，待接入三家（parallel/epochal/you.com）的接入顺序与前置条件。
全文中文，数据准确可溯源（关键数字可标注出自哪份报告），不出现任何 key 值。
