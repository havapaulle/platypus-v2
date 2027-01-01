<!--
doc-meta
类别: 测试结果_渠道测试 / 历史渠道评测
原始路径: git 42ee070^:docs/research/report-free-search-subagent.md（原仓库路径，2026-12-27 随 42ee070 删除）
日期: 2026-12-25
方案相关性: 与方案无关（免费额度渠道调研）
备注: 历史归档（来自 42ee070^）；正文未改动
-->
# 免费额度 Web 搜索 API 调研报告（子代理）

日期：2026-12-25。范围：排除已适配 anysearch/brave/exa/keenable/perplexity/tavily/zhihu/doubao 与已废弃 ollama/jina/searxng。接受绑卡与学生优惠。未注册、未绑卡、未实测调用；结论来自官方定价/文档页与第三方对官方页的转述核查，来源性质逐项标注，查不到的标「未确认」，不编数字。

## 结论先行：推荐排序

1. **Diffbot** — 每月 10,000 credits 免费 recurring、免绑卡，Web Search 1 credit/次，即约 10,000 次搜索/月；学生/学术研究者免费给 Startup 档（250,000 credits/月）。交集字段几乎全原生（site: 域名、after:/before: 日期、size 条数），响应有标题/链接/摘要/日期。短板：索引目前仅英文。
2. **Linkup** — 专业邮箱注册每月补回 $20 recurring，标准搜索 $0.005/次，约 4,000 次/月；域名/日期/条数全原生，响应含 publishedAt。短板：需专业邮箱，绑卡要求未确认。
3. **Bright Data SERP API** — 每月 5,000 free credits recurring、免绑卡（第三方转述），SERP 1 credit/次，多引擎（Google/Bing/DuckDuckGo/Yandex/Baidu）。短板：共享额度池，SERP 是否需企业邮箱未确认，参数细节未逐项核实。
4. **Valyu** — 每月免费 credits recurring：工作邮箱 2,000/月免绑卡，个人/大学邮箱 1,000/月（首月免绑卡、之后需绑卡）；网页搜索 0.1 credit/条结果，10 条搜索 = 1 credit，即约 1,000–2,000 次 10 条搜索/月。域名/日期原生，响应字段全。
5. **You.com** — 免 key MCP 100 次/天 recurring（无账号无卡）；注册一次性送 $10、验证再送 $90（过期口径官方两处不一致 60/90 天），搜索 $5/1,000、单次最多 100 条，一次性约 20,000 次。域名/日期区间原生。
6. **Parallel** — Build 计划每月 $5 免费额度 recurring（需绑卡），搜索 $1–$5/1,000，即约 1,000–5,000 次/月；另有免费托管 MCP。超额从绑卡扣费，需设上限防扣。
7. **Firecrawl** — Free 1,000 credits/月 recurring、免绑卡，搜索 2 credits/10 条结果，约 500 次/月；域名/日期（tbs）/新闻源原生。
8. **百度千帆·百度搜索** — 每月免费 1,500 次（按天发约 50 次/天、不结转），中文搜索补位；需百度智能云实名开通，超额默认扣费（后付费优先抵扣免费资源），要设防扣。
9. **SerpApi** — Free 250 次/月 recurring、多引擎；绑卡要求未确认。额度小，只适合补位。
10. **Zenserp** — Free 50 次/月 recurring（官方定价页），仅 Google；额度太小，只够冒烟测试。

一次性试用里最值得薅的是 **Serper**（注册送 2,500 次、免绑卡），其次 SearchApi.io / ValueSERP 各 100 次。

不推荐/拿不到：Google Custom Search 已对新客户关闭；Bing Search API 2025-08-11 已退役；Yandex、Kagi、DeepSeek Search 无免费层；GitHub 学生包无专门搜索 API 额度；Common Crawl 不是关键词搜索；Marginalia 免费但非商用许可 + 独立小索引，只适合特殊补位。

## 一、每月 recurring 免费额度

### Diffbot（官方文档/定价页核实）
- 链接：https://www.diffbot.com/docs/web-search ；定价 https://www.diffbot.com/pricing
- 额度：Free 计划 10,000 credits/月 recurring，免绑卡，超额返回 429 Quota Exceeded 停机不扣费；Web Search 1 credit/次，约 10,000 次搜索/月。免费 token 限速口径官方两处不一致：Web Search 文档写 60 QPM 无并发，限速文档第三方转述为 5 次/分钟，未确认以哪个为准。开源项目可申请升到 1,000,000 次/月（官方文档）。
- 学生：Diffbot for Students 给学生和学术研究者免费 Startup 档（250,000 credits/月），官方定价页 FAQ 明示；认证方式未确认。
- 能力：POST llm.diffbot.com/api/v1/web_search，`text` 查询数组（支持 `site:` 域名、`after:`/`before:` 日期、`url:` 精确网址运算符）、`size` 条数（默认 10，上限未确认）、`maxTokens` 限摘要长度。语言/国家/新闻类别参数未确认；官方明示索引目前仅英文、排除 robots.txt opt-out 与 Reddit 等平台门控内容。
- 响应：`search_results[]` 含 score、pageUrl、title、content（相关段落摘录）、date（RFC 1123，已知时才有）。
- 适配性：高。query/limit/域名/日期全原生，排除域名可用后筛（`-site:` 是否支持未确认），标题/网址后筛可做。英文索引是主要限制，中文查询效果需实测。

### Linkup（官方文档定价页）
- 链接：https://docs.linkup.so/api-reference/search/search
- 额度：专业邮箱注册送 $20，每月补回 $20 recurring（余额下限式补齐、不叠加）；标准搜索 $0.005/次，约 4,000 次/月；失败/空结果不扣费，余额耗尽返回 429 停机。初创可申请 $5,000 免费额度（第三方转述，未确认）。
- 绑卡/门槛：需专业邮箱；绑卡要求未确认（预付余额制）。学生优惠未确认。
- 能力：`q`、`maxResults` 1–20（默认 10）、`includeDomains`（最多 100）/`excludeDomains`、`fromDate`/`toDate`（ISO 日期，设日期过滤时无日期结果被排除）、`depth`（flash/fast/standard/deep）、`maxTokensPerSnippet`。语言/国家/新闻类别参数未确认。
- 响应：`results[]` 含 name、url、content，检测到时含 publishedAt（YYYY-MM-DD）。
- 适配性：高。交集字段全原生，日期字段规范。

### Bright Data SERP API（第三方转述官方定价页，2026-11/12 多源核查）
- 额度：新账号每月 5,000 free credits recurring，月初重置不结转，免绑卡（另有「卡仅作验证」说法并存，未确认）；与 Web Unlocker/Web Scraper/Scraper Studio/Browser API 共享额度池，SERP 请求 1 credit/次，免费额度用完硬停；付费 $1.50/1,000 成功请求。
- 绑卡/门槛：SERP 本身是否需企业邮箱未确认（Web Unlocker 有企业邮箱+支付方式说法）。学生优惠未确认。
- 能力：支持 Google/Bing/DuckDuckGo/Yandex/Baidu 等引擎，JSON/HTML 输出。条数上限、域名限定、日期筛选、语言/国家参数未逐项核实（SERP 类通常靠引擎参数透传，标未确认）。
- 响应：结构化 SERP JSON，标题/链接/摘要应有，日期字段未确认。
- 适配性：中高。额度大、多引擎（含 Baidu/Yandex 补位），但参数与响应结构需注册后实测才能写适配器；共享池注意别被其他产品吃掉。

### Valyu（官方文档定价页）
- 链接：https://docs.valyu.ai/api-reference/endpoint/search
- 额度：无套餐账号每月免费 credits recurring、未用完不结转：工作邮箱 2,000/月免绑卡；个人/大学邮箱 1,000/月、首月免绑卡、之后需绑卡才继续发放。网页搜索 0.1 credit/条结果，10 条 = 1 credit，即约 1,000–2,000 次 10 条搜索/月；余额不足返回 402 不扣费。
- 学生：大学邮箱归入 1,000/月档，无额外学生优惠（未确认有无）。
- 能力：`query`、`max_num_results` 1–20、`included_sources`/`excluded_sources`（域名/数据集/预设）、`start_date`/`end_date`、`search_type`（all/web/proprietary/news）、`country_code`。语言参数未确认。
- 响应：`results[]` 含 title、url、content、description、publication_date、source_type 等。
- 适配性：高。域名/日期/新闻/国家原生；注意 included_sources 默认 advisory（多数据集时可能只搜最相关者），纯域名限定效果需实测。

### You.com（官方文档/定价页，含不一致标注）
- 额度：免 key MCP 100 次/天 recurring（无账号无卡）；注册送 $10、验证账号再送 $90 为一次性，免费 credits 过期官方文档称 90 天、定价页 FAQ 称 60 天，两处不一致。搜索 $5/1,000 次、单次最多 100 条，一次性约 20,000 次；余额耗尽返回 402。
- 绑卡/门槛：免 key 层无门槛；注册层绑卡要求未确认。学生优惠未确认。
- 能力：`query`（支持 site:/filetype: 运算符）、`count` 1–100（web/news 每区）、`offset` 0–9、`freshness`（day/week/month/year 或 YYYY-MM-DDtoYYYY-MM-DD 区间）、`include_domains`/`exclude_domains`/`boost_domains`（各最多 500，include 不能与另两者同用、否则 422）、country/language（第三方转述）。
- 响应：`results.web[]`/`results.news[]` 含 url、title、description、snippets、page_age。
- 适配性：高。交集字段全原生，单边日期需用哨兵区间拼（同 brave 思路）；include 与 exclude 不能同传，适配器要处理冲突（后筛兜底）。

### Parallel（官方定价页）
- 额度：Build 计划每月 $5 免费额度 recurring，需绑卡；注册最高送 $80 一次性，合格初创最高 $250。搜索 turbo/fast $1/1,000、basic/advanced $5/1,000，免费额度约 1,000–5,000 次/月。另有免费托管 MCP（免账号、限额可变、个人用途）。超额先扣免费额度、再从绑卡扣费——有真扣风险，接入前设消费上限。
- 能力/响应：参数细节（域名/日期/条数上限）与响应字段未逐项核实，标未确认。
- 适配性：待实测。额度与价格不错，但绑卡扣费 + 参数未核实，排在免绑卡硬停的几家之后。

### Firecrawl（第三方转述官方定价页 + 官方文档参数）
- 额度：Free 1,000 credits/月 recurring、免绑卡，重置不结转，10 请求/分钟；搜索 2 credits/10 条结果，约 500 次搜索/月。另有免 key 层（按 IP 每日上限，具体数未确认）。
- 能力：`query`（≤500 字符，支持 site:/intitle:/inurl:/filetype: 运算符）、`limit` 1–100（默认 5）、`sources`（web/images/news）、`includeDomains`/`excludeDomains`、`tbs`（qdr:h/d/w/m/y 或 cdr 自定义日期区间）、`location`/`country`、categories（github/research/pdf）。
- 响应：`data.web[]` 含 title、description、url，可选 markdown 全文与 metadata；日期字段未确认。
- 适配性：高。交集字段基本原生，单边日期用 cdr 区间拼；额度中等，胜在还能抓正文。

### 百度千帆·百度搜索（官方文档）
- 额度：每月免费 1,500 次 recurring，按天发放约 50 次/天、不结转；标准版 ¥0.036/次、增强版 ¥0.04/次、旗舰版 ¥0.072/次。默认 3 QPS。注意与「智能搜索生成」（每日免费 100 次、¥0.06/次另加大模型费用）是两个产品，口径不同。
- 绑卡/门槛：需百度智能云实名用户开通；后付费默认优先抵扣免费资源、超额扣费，有真扣风险，需设防扣/告警。学生优惠未确认。
- 能力：指定条数、指定站点搜索（最多 100 站）、内容发布时间筛选；语言/国家/新闻类别未逐项核实。
- 响应：URL、标题、摘要、发布时间及多模态字段。
- 适配性：中高，定位是中文搜索补位（现有 6 家中文覆盖弱）。实名 + 超额扣费是主要摩擦。

### Google Vertex AI Search / Agent Search（第三方转述 Google 定价页）
- 额度：每月 10,000 次免费查询（官方称 free trial，是否长期 recurring 未确认）；Standard $1.50/1,000、Enterprise $4.00/1,000（网站搜索需 Enterprise），另有索引存储费（10 GiB 免费后 $5/GiB-月）。
- 门槛：需 Google Cloud 项目与计费账号（绑卡）。
- 适配性：低。本质是搜自有数据/自建索引站点（site search 最多 50 域名），非全网搜索，不适合交集模型。Gemini Grounding with Google Search（Gemini 3 每月 5,000 次免费 grounding、之后 $14/1,000）返回模型答案+引用而非结果列表，同样不适合。

### SerpApi（第三方转述官方定价页）
- 额度：Free 250 次/月 recurring，50 次/小时，仅成功搜索计数；绑卡要求官方页未写明，未确认。
- 能力：Google/Bing/DuckDuckGo/Baidu/Yandex 等多引擎 SERP；参数/响应细节未逐项核实。
- 适配性：中。额度小，适合做多引擎补位或故障降级末位。

### Zenserp（官方定价页）
- 链接：https://zenserp.com/pricing-plans/
- 额度：Free $0/月、50 次/月 recurring「free forever」，仅成功请求计数；免费档仅 Google（Bing/Yandex/DuckDuckGo 在付费档），AI Overview 需付费档且 3 倍计数。绑卡要求未明示，未确认。
- 适配性：低。50 次/月只够验证响应结构，不值得单独写适配器，除非顺手。

### Marginalia（官方 API 页）
- 链接：https://about.marginalia-search.com/article/api/
- 额度：免费。共享 `public` key 无需注册但全局共享限速、经常 429/503；自有免费 key 需发邮件申请，仅非商用（结果 CC-BY-NC-SA 4.0），商用需付费 key。免费额度具体数值官方未公布（第三方有 1,000 次/天说法，未确认）。
- 能力：`query`、`count` 1–100、`dc` 每域名上限（原生对应 max_per_host）、page、自定义过滤器（public key 不可）。域名限定/日期筛选未确认。
- 响应：URL、标题、描述等（第三方转述）。
- 适配性：特殊补位。独立小索引偏个人站点/博客/纯文本页，与主流引擎结果差异大；非商用许可 + 限速决定了只能当可选渠道，不能进默认 all。

## 二、一次性试用额度（不 recurring，标注清楚）

### Serper
- 注册送 2,500 次免费查询、免绑卡，一次性不续；之后预付包 $50/50,000 credits 起，credits 6 个月有效。
- 能力：Google 搜索/新闻/图片等端点，参数 q/gl/hl/num（语言/国家原生）；域名限定靠 site: 运算符、日期筛选参数未确认。
- 响应：organic 结果含标题/链接/摘要，日期字段未确认。
- 适配性：中高。2,500 次够用一阵子，Google 结果质量是卖点；用完即止，适配器写一次、额度耗尽后靠失败透传降级。

### SearchApi.io
- 注册送 100 次免费请求、免绑卡，一次性；付费 $40/月 10,000 次起。Google 等多引擎。参数/响应未逐项核实。
- 适配性：低。100 次只够冒烟。

### ValueSERP（第三方转述）
- 注册送 100 次免费 trial，一次性；之后 Pay As You Go $25/10,000 次起，月包 $56/25,000 次起。Google SERP，含 web/news/images/videos/local。
- 适配性：低。额度太小。

### ScrapingDog
- Free 100 credits、免绑卡，一次性试用性质（是否每月刷新未确认，多源称 trial）；标准 Google 搜索 5 credits/次，即 20 次；付费 $40/月起。
- 适配性：低。

### Mojeek
- 无免费计划；Startup 计划注册送 free credit（金额官方未公布），需绑银行卡开户、无自动扣款；£2/1,000 次（Startup，最多 10 条/请求）、£3/1,000（Business，最多 40 条）。自有独立索引，支持地区/语言/日期/域名控制（第三方转述）。
- 适配性：中。独立索引有差异化价值，但免费额度金额不明、需绑卡，优先级低。

## 三、无免费额度 / 已退役 / 不推荐

- **Google Custom Search JSON API**（官方）：100 次/天免费、之后 $5/1,000，但已对新客户关闭，现有客户 2027-01-01 停服。新用户拿不到，不推荐。
- **Bing Search API**：2025-08-11 已退役，实例全部下线、新注册关闭。替代 Grounding with Bing 只在 Azure AI Agent 内返回答案、无原始结果、需付费 Azure 订阅；Microsoft Web IQ $7/1,000、无免费层、需付费 Azure 订阅、条款禁存结果。均不适合。
- **Yandex Search API**（官方定价页）：无免费额度，白天同步 $4.00/1,000、夜间 $3.00/1,000、夜间延迟 $0.21/1,000（未含 VAT）；需 Yandex Cloud 账号与计费账号，可能有地区/KYC 门槛；返回 XML/HTML。
- **Kagi Search API**：无免费额度，$12/1,000 次，需账号+支付方式先行；2026-05-21 公开预览时订阅用户曾得 $5 一次性 credit，非新用户通用。
- **DeepSeek Search API**：直接调用无免费层，$0.75/1,000 成功请求（中文文档 ¥5/1,000），失败/空结果不计费，count 1–50 同价，query 上限 128 字符；响应含标题/URL/摘要/长 summary/可选全文/相关性与权威分。2026-10-31 前经特定工具的服务端调用曾免费，现已结束。需充值余额的 DeepSeek API key。
- **Common Crawl**：免费、无 key，但 CDX 索引是按 URL/域名查抓取记录（timestamp、WARC 位置），不是关键词搜索，无标题/摘要排序，不适合交集模型。
- **GitHub 学生包**（2026-12-15/19 公开清单快照转述）：含 Azure $100 credit（18+、免绑卡）、Heroku $13/月×24 个月、MongoDB $50、Stripe $25 等，未发现专门的搜索 API 额度；Azure credit 不能用于已退役 Bing API，Grounding with Bing 明确免费/赞助订阅不可用。结论：学生包对搜索 API 基本无直接帮助。真正的学生渠道是 Diffbot for Students（见上）。

## 四、接入建议（给 Zen 拍板）

- 第一批值得接：**Diffbot**（额度最大、免绑卡硬停、学生档更夸张，先确认学生认证方式）、**Linkup**（字段最规范，需专业邮箱）、**Valyu**（大学邮箱 1,000/月起步，绑卡后持续）。
- 第二批：**Bright Data**（5,000/月多引擎，但参数/企业邮箱门槛要注册实测）、**You.com**（免 key 100/天先行 + 一次性 $100）、**Firecrawl**（500/月 + 抓正文）。
- 中文补位：**百度千帆**（1,500/月，实名+防扣费设置是前提）。
- 顺手薅一次性：**Serper** 2,500 次。
- 绑卡真扣类（Parallel、百度、Valyu 个人邮箱续发）接入前先设消费上限/告警；免绑卡硬停类（Diffbot、Linkup、Bright Data、Firecrawl、SerpApi、Zenserp）可直接进优先级降级链，失败透传已有机制兜底。
- 每家正式写适配器前需注册实测：真实响应结构、域名/日期过滤是否真生效、中文查询质量（尤其 Diffbot 英文索引）、免费额度计数口径。本报告未做任何注册与实测。
