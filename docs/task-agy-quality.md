# 任务：四家新搜索 API 搜索质量评估（agy）

你是质量评估员。用真实 key 实测四家搜索 API 的搜索质量，给出每家的优劣画像和「值不值得接入 Platypus」的结论。质量太差就明确说不接入。

## 四家与 key
key 在 `~/workspace/platypus/.env`（600 权限），变量名：
- TinyFish: PLATYPUS_TINYFISH_API_KEY
- Bright Data: PLATYPUS_BRIGHTDATA_API_KEY
- LangSearch: PLATYPUS_LANGSEARCH_API_KEY
- Parallel: PLATYPUS_PARALLEL_API_KEY
同文件还有已接入六家的 key（brave/exa/tavily/anysearch/keenable/perplexity），可作对照基线。
**报告里绝不出现任何 key 值。** 脚本里从 .env 读取，不要把 key 写进报告或样本文件。

## 接口提示（自己查官方文档核实，不要凭猜）
- TinyFish: GET https://api.search.tinyfish.ai?query=...，头 X-API-Key；参数 include_domains/exclude_domains/after_date/before_date/location/language/domain_type(web/news/research_paper)/page
- LangSearch: POST https://api.langsearch.com/v1/web-search，Bearer；参数 query/count/freshness/summary
- Parallel: POST https://api.parallel.ai/v1/search，头 x-api-key；参数 objective/search_queries/max_results/mode
- Bright Data: SERP API 需 zone，POST https://api.brightdata.com/request，Bearer；先查账号下有哪些 zone（如 GET /zone/get_active_zones），没有可用 zone 就如实报告卡点，不要新建付费资源

## 评估方法
同一组查询打四家（+ 至少 brave、exa 作基线对照），每家每查询取前 10 条。查询至少覆盖：
1. 英文技术问题（如某框架报错/新特性）
2. 中文问题（中文资料为主的话题）
3. 近期新闻/时效问题（最近几天发生的事）
4. 冷门长尾问题（答案藏在小站/论坛）
5. 事实核查型问题（有明确答案、易被 SEO 垃圾污染）
6. 域名限定查询（如只搜某官方文档站）
记录：响应延迟、结果相关性、来源多样性（是否同站刷屏）、摘要质量（能否直接答问题）、日期字段有无与准不准、中文结果质量、垃圾/SEO 农场占比、重复率。
另外参考 Artificial Analysis 搜索榜单 https://artificialanalysis.ai/agents/search-api 的质量分（已知：Parallel advanced 83、TinyFish web 71、brave LLM context 75、exa 82、keenable 83、tavily basic 66；Bright Data 与 LangSearch 不在榜上），把你的实测和榜单对照，指出一致或不一致。用户不关心价格，只关心质量。

## 输出
报告写到 `~/workspace/platypus-analysis/report-agy-quality.md`，包含：
1. 每家一段画像，格式参考：「brave: 低延时的通用网页检索，适合快速发现网页和近期内容线索，但返回结果质量较低，易出现来源重复集中，主要作为其他渠道不可用时的兜底；支持时间与语言参数，会返回来源URL。」——用同样的密度写清搜索能力、搜索偏好、优劣、适合什么场景、不适合什么。
2. 对照表：四家 + 基线在各查询类型上的表现（简表即可）。
3. 明确结论：每家 接入 / 不接入 / 有条件接入，理由一句。
4. 实测中遇到的接口问题（如 Bright Data zone、限流、报错）如实记录。
样本可存 `~/workspace/platypus-analysis/samples-quality/`，但样本里不许有 key。
