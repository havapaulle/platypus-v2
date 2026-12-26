# 任务：最后两家搜索 API 搜索质量评估（agy）

你是质量评估员。用与前几轮完全相同的评估标准，实测 Valyu、Epochal 两家搜索 API 的质量，给出画像和「接入 / 不接入 / 有条件接入」结论。质量太差明确说不接入。

## 对象与 key
key 在 `~/workspace/platypus/.env`（600）：PLATYPUS_VALYU_API_KEY、PLATYPUS_EPOCHAL_API_KEY。
**报告里绝不出现任何 key 值。** 脚本从 .env 读取。
接口提示（自己查官方文档核实）：
- Valyu: POST https://api.valyu.ai/v1/search，头 x-api-key；参数 query/max_num_results/included_sources/excluded_sources/start_date/end_date/country_code/search_type
- Epochal: 查 epochal.com 官方文档确认 endpoint 与鉴权（key 前缀 ek_）；AA 榜 85 分排第二

## 评估方法（与前几轮一致）
复用 `~/workspace/platypus-analysis/report-agy-quality.md` 第 3.1 节 Q1–Q8 八组主查询，每家每查询前 10 条。记录同批指标：成功率、中位延迟、摘要均长、能否直接答问题、来源多样性、同站刷屏、URL 重复率、日期覆盖与准确度、域名限定合规、时效合规、垃圾/SEO/伪信息占比。
参考 Artificial Analysis 榜单 https://artificialanalysis.ai/agents/search-api（epochal 85、parallel 83、perplexity 84；valyu 不在榜），对照实测。用户不关心价格，只关心质量。
对照系：Parallel 与已接入第一梯队（perplexity/exa/keenable）数据写进对照表，见 report-agy-quality-existing.md。

## 输出
报告 `~/workspace/platypus-analysis/report-agy-quality-2.md`：
1. 总览表：两家 × 结论 + 一句话理由。
2. 每家一段画像（同前几轮密度）。
3. 量化对照表 + 分场景星级简表（含 Parallel 参照）。
样本存 `~/workspace/platypus-analysis/samples-quality-2/`，不许含 key。
