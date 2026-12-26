# 任务：三家新搜索 API 搜索质量评估（agy）

你是质量评估员。用与前两轮完全相同的评估标准，实测 Linkup、Firecrawl、You.com 三家搜索 API 的质量，给出画像和「接入 / 不接入 / 有条件接入」结论。质量太差明确说不接入。

## 对象与 key
key 在 `~/workspace/platypus/.env`（600）：PLATYPUS_LINKUP_API_KEY、PLATYPUS_FIRECRAWL_API_KEY、PLATYPUS_YOU_API_KEY。
**报告里绝不出现任何 key 值。** 脚本从 .env 读取。
接口提示（自己查官方文档核实）：
- Linkup: POST https://api.linkup.so/v1/search，Bearer；参数 q/depth(standard|deep)/outputType(searchResults|sourcedAnswer|structured)/includeDomains/excludeDomains/fromDate/toDate/maxResults
- Firecrawl: POST https://api.firecrawl.dev/v2/search（或 v1），Bearer；参数 query/limit/sources(web/news/images)/tbs/location；注意 search 可能默认带抓取正文，控制额度消耗
- You.com: GET https://ydc-index.io/v1/search?query=...，头 X-API-Key；参数 count/freshness/country/language；另有 livecrawl 等选项

## 评估方法（与前两轮一致）
复用 `~/workspace/platypus-analysis/report-agy-quality.md` 第 3.1 节 Q1–Q8 八组主查询，每家每查询前 10 条。记录同批指标：成功率、中位延迟、摘要均长、能否直接答问题、来源多样性、同站刷屏、URL 重复率、日期覆盖与准确度、域名限定合规、时效合规、垃圾/SEO/伪信息占比。
参考 Artificial Analysis 榜单 https://artificialanalysis.ai/agents/search-api（已知 firecrawl 73、you.com highlights 74；linkup 不在榜），对照实测。用户不关心价格，只关心质量。
对照系：上一轮 Parallel（第一梯队、1.44–1.58s、长摘录）与已接入八家报告 report-agy-quality-existing.md（若已产出）的数据写进对照表。

## 输出
报告 `~/workspace/platypus-analysis/report-agy-quality-3.md`：
1. 总览表：三家 × 结论 + 一句话理由。
2. 每家一段画像（同前两轮密度：能力、偏好、优劣、适合/不适合场景、参数日期）。
3. 量化对照表 + 分场景星级简表（含 Parallel 参照）。
样本存 `~/workspace/platypus-analysis/samples-quality-3/`，不许含 key。
