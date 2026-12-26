# 任务：已接入渠道搜索质量评估（agy）

你是质量评估员。用与上一轮完全相同的评估标准，实测 Platypus 已接入的八家渠道，给出每家的优劣画像和「保留 / 降级 / 考虑移除」结论。

## 对象与 key
key 在 `~/workspace/platypus/.env`（600），变量名：
- 抽象层六家：PLATYPUS_ANYSEARCH_API_KEY、PLATYPUS_BRAVE_API_KEY、PLATYPUS_EXA_API_KEY、PLATYPUS_KEENABLE_API_KEY、PLATYPUS_PERPLEXITY_API_KEY、PLATYPUS_TAVILY_API_KEY
- 特殊渠道两家（不进抽象层、显式指定才用）：PLATYPUS_ZHIHU_API_KEY、PLATYPUS_DOUBAO_API_KEY
**报告里绝不出现任何 key 值。** 脚本从 .env 读取。
优先通过 Platypus 现有 CLI/适配器调用（`~/workspace/platypus/`，先读 SKILL.md 与 references 里各家文档），保证测的是实际接入形态；某家 CLI 形态与原生 API 差异大时注明。

## 评估方法（与上一轮一致，保证可比）
复用上一轮的 8 组主查询（见 `~/workspace/platypus-analysis/report-agy-quality.md` 第 3.1 节 Q1–Q8：英文技术报错、英文新特性、中文技术深度、中文政策、近期新闻、冷门长尾、事实核查、域名限定），每家每查询取前 10 条；zhihu/doubao 若某类查询明显不适用（如英文技术），照测并如实记录表现，不要跳过。
记录同样的指标：成功率、中位延迟、摘要均长、摘要能否直接答问题、来源多样性、同站刷屏、URL 重复率、日期覆盖率与格式准确度、域名限定合规、时效合规、垃圾/SEO/伪信息占比。
参考 Artificial Analysis 榜单 https://artificialanalysis.ai/agents/search-api 对照（已知：perplexity 84、keenable pro 83、exa 82、brave LLM context 75、tavily basic 66；anysearch/zhihu/doubao 不在榜），指出实测与榜单一致或不一致处。用户不关心价格，只关心质量。
上一轮 Parallel 的数据（第一梯队、1.44–1.58s、长摘录）作为参照系写进对照表。

## 输出
报告写到 `~/workspace/platypus-analysis/report-agy-quality-existing.md`：
1. 总览表：八家 × 结论（保留主力 / 保留兜底 / 降级 / 考虑移除）+ 一句话理由。
2. 每家一段画像，格式与上一轮一致（参考 brave 画像的密度：搜索能力、搜索偏好、优劣、适合/不适合场景、参数与日期情况）。
3. 量化对照表（同上一轮 3.2 指标，含 Parallel 参照列）+ 分场景星级简表。
4. 特别回答：anysearch 作为聚合上游与其它家结果重叠度如何、是否还有独立价值；tavily/brave 若质量垫底，靠什么保留（额度/速度/兜底）；zhihu/doubao 在中文场景是否不可替代。
样本存 `~/workspace/platypus-analysis/samples-quality-existing/`，不许含 key。
