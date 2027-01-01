<!--
doc-meta
类别: 测试结果_渠道测试 / 历史渠道评测
原始路径: git 42ee070^:docs/research/report-free-search-agy.md（原仓库路径，2026-12-27 随 42ee070 删除）
日期: 2026-12-25
方案相关性: 与方案无关（免费额度渠道调研）
备注: 历史归档（来自 42ee070^）；正文未改动
-->
# 还有免费额度的 Web 搜索 API 平台调研报告

> 核实日期：2026-12-25（所有额度、参数与状态均直接核查各平台官方文档/定价页，查不到一律标「未确认」，不推测不编造）。
> 已排除 Platypus 现有/废弃渠道：`anysearch`、`brave`、`exa`、`keenable`、`perplexity`、`tavily`、`zhihu`、`doubao`、`ollama`、`jina`、`searxng`。

---

## 一、结论先行：推荐接入排序

按 **「每月/每日可循环（Recurring）免费额度 + 与 Platypus 交集模型适配度 + 接入与合规门槛」** 综合排序：

| 推荐梯队 | 平台 | 免费额度（Recurring） | 绑卡/门槛 | 与 Platypus 交集模型适配度 | 一句话定位 |
|---|---|---|---|---|---|
| **T1 首选** | **LangSearch** | 每日免费 Token 额度（00:00 UTC 重置，$0/1M tokens，具体 TPD 数值未公开） | 免绑卡，注册拿 Key | **极高**：原生 `includeDomains`/`excludeDomains`、`YYYY-MM-DD..YYYY-MM-DD` 区间、`count≤50` | 全功能零成本 AI 搜索，参数最贴合 Platypus |
| **T1 首选** | **Diffbot Web Search** | **10,000 次/月**（普通免费）；**250,000 次/月**（学生认证免费） | 普通免绑卡；学生填 5 分钟申请表 | **高**：`site:`/`after:`/`before:` 运算符，返 `title`/`pageUrl`/`content`/`date` | 额度最大且学生权益极强；缺点是不含 Reddit 等封闭社区 |
| **T1 首选** | **Bright Data SERP API** | **5,000 次/月**（每月 1 日重置） | 免绑卡、API 免 KYC（企业邮箱要求未确认） | **高**：透传 Google/Bing/Baidu 等完整参数（`gl`/`hl`/`tbs`/`tbm=nws`），返结构化 JSON | 传统多引擎 SERP 免费额度天花板 |
| **T1 首选** | **Linkup** | **$20/月**（约 **4,000 次/月** `searchResults`） | 免绑卡，需**工作/专业邮箱**（公共邮箱是否可领未确认） | **极高**：原生 `includeDomains`/`excludeDomains`、`fromDate`/`toDate`、`maxResults≤20` | 若有学校/自定义域名邮箱，质量和额度双优 |
| **T2 强力备选** | **Parallel Search API** | **$5/月**（`turbo`/`fast` 模式 **5,000 次/月**）+ 注册最高 $80 | **需绑卡**（Build 档，可设消费上限） | **极高**：原生支持 `domain/path` 路径前缀过滤、`after_date`、`location` | 唯一原生对齐 `--site_path` 的候选，需注意绑卡与超额上限 |
| **T2 强力备选** | **Valyu Search API** | **2,000 credits/月**（工作邮箱，约 **2,000 次/月** @10条）；个人邮箱 1,000 起步，绑卡后转月度 | 工作邮箱免绑卡；个人邮箱持续月度需绑卡 | **高**：原生 `included_sources`/`excluded_sources`、`start_date`/`end_date`、`search_type=news` | 支持 `web`/`news`/学术源，超额自动暂停不扣费 |
| **T2 强力备选** | **Firecrawl Search** | **1,000 credits/月**（**500 次/月** @10条） | 免绑卡（10 req/min） | **高**：原生 `includeDomains`/`excludeDomains`、`tbs` 日期区间、`sources=["web","news"]` | 额度偏小但参数最全（含 `news` 与 `tbs`） |
| **T2 中文补充** | **百度千帆 AI 搜索** | **1,500 次/月**（按天发放，约 50 次/天） | 免外币卡，需**国内实名认证** | **中**：支持 `site`/`block_websites`/`page_time` 区间，但 **query 限 72 字符（36 汉字）** | 补中文生态（国内站/中文新闻），注意超短 query 限制 |
| **T3 特殊/轻量** | **You.com（MCP 免费）** | **100 次/天**（约 3,000 次/月，仅限 MCP 端点） | **免账号、免 Key、免绑卡** | **中（仅 MCP）**：REST API 只有 90 天一次性 $100，MCP 免认证可长期用 | 若 Platypus 愿意桥接 MCP，零门槛白嫖 100 次/天 |
| **T3 轻量 SERP** | **SerpApi / ScaleSERP / HasData** | **250 / 125 / 100–200 次/月** | 均免绑卡 | **高**：标准 Google SERP 参数与字段 | 单家额度小，适合做低频保底或轮询池 |
| **T3 爬虫补充** | **Apify Google Search** | **$5/月**（约 1,000+ 页/月） | 免绑卡 | **中**：Actor 异步/长延迟，偏抓取 | 延迟高（秒级以上），只宜做离线/容错补充 |

> **关键避坑结论**：
> 1. **Google Custom Search JSON API** 已**关闭新用户注册**，老用户也将于 **2027-01-01 全面停服**。
> 2. **Bing Web Search API** 已退役，替代品 **Grounding with Bing / Web IQ** 为 **$14/1k 次且无免费档**，且条款禁止将输出用于外部独立应用。
> 3. **GitHub Student Developer Pack**（核查全部 83 家合作伙伴）**无任何直接的 Web 搜索/SERP API 权益**；学生身份最值得薅的是 **Diffbot for Students（25 万次/月免费）**。

---

## 二、每月/每日 Recurring 免费额度平台（逐家核实）

### 1. LangSearch
- **官网/文档**：[定价](https://langsearch.com/pricing) ｜ [限额与计费](https://docs.langsearch.com/limits/api-limits.md) ｜ [Web Search API](https://docs.langsearch.com/api/web-search-api.md)
- **免费额度**：Free Plan `$0/月`，输入输出均 `$0 / 1M tokens`，**每日免费 Token 额度（00:00 UTC 自动重置，recurring）**；公开文档未写死具体 TPD 数值（需登录后在 Dashboard 查看，标**未确认**；邀请好友可额外解锁最高 10M tokens/天）。新账号速率限制 **5 RPS**，另有滚动 60 秒 TPM 限制。
- **超额策略**：返回 `429`，等待次日 00:00 UTC 重置，**停机不扣费**。
- **绑卡/注册门槛**：**无需绑卡**，无需实名/学生认证，注册即领 Key。
- **搜索 API 能力**：`POST https://api.langsearch.com/v1/web-search`
  - `query`：自然语言或关键词
  - 条数上限：`count` 1–50（默认 10）
  - 域名限定：`includeDomains[]`、`excludeDomains[]`（原生数组）
  - 日期筛选：`freshness` 支持 `noLimit`/`oneDay`/`oneWeek`/`oneMonth`/`oneYear`、单日 `YYYY-MM-DD`、双边闭区间 `YYYY-MM-DD..YYYY-MM-DD`
  - 语言/国家/新闻：文档未见独立参数（**未确认**）
- **响应字段**：`data.webPages.value[]` 含 `name`（标题）、`url`、`snippet`（开启 `contents.text` 时替换为 `text`，可配 `maxCharacters`）、`highlights[]`、`datePublished`（有则返）。
- **Platypus 适配性**：**极适合**。`query`/`limit`/`include_domains`/`exclude_domains`/单边及双边日期/标题网址后筛几乎 1:1 映射。

### 2. Diffbot Web Search API
- **官网/文档**：[定价](https://www.diffbot.com/pricing) ｜ [Web Search API](https://docs.diffbot.com/reference/web-search) ｜ [Diffbot for Students](https://www.diffbot.com/resources/students)
- **免费额度**：
  - 普通 Free 计划：**10,000 credits/月（recurring，每月刷新）**，Web Search 每次 1 credit → **10,000 次/月**（1 并发线程）。
  - **学生优惠（Diffbot for Students）**：在校大学生/学术研究者免费获 **Startup 级套餐（250,000 credits/月 = 25 万次/月，25 线程）**。
- **超额策略**：Free 计划返回 `429 Quota Exceeded`，**停机不扣费**。
- **绑卡/注册门槛**：普通 Free **无需绑卡**；学生版需年满 16 岁、在校高校学生，填 ~5 分钟申请表（个人/科研/商业项目均接受）。
- **搜索 API 能力**：`GET/POST https://llm.diffbot.com/api/v1/web_search`
  - `text`：支持 1–5 个 query；原生运算符 `site:`、`url:`、`after:YYYY-MM-DD`、`before:YYYY-MM-DD`
  - 条数上限：`size`（默认 10，最大上限文档未写明，**未确认**）
  - 域名限定：`site:` 运算符支持包含；原生排除域名未见文档说明（**未确认**，可本地后筛）
  - 语言/国家/新闻：无独立参数
- **响应字段**：`search_results[]` 含 `title`、`pageUrl`、`content`（切片高亮）、`date`（RFC 1123，缺失时省略）、`score`。
- **Platypus 适配性**：**非常适合**（尤其适合做主力免费源）。注意官方说明其自建索引**不包含 Facebook、Reddit、LinkedIn、Instagram 等封闭社区**。

### 3. Bright Data SERP API
- **官网/文档**：[SERP API 产品页](https://brightdata.com/products/serp-api) ｜ [总定价](https://brightdata.com/pricing) ｜ [Google 参数文档](https://docs.brightdata.com/products/serp-api/query-parameters/google) ｜ [JSON 结构](https://docs.brightdata.com/products/serp-api/parsed-json-results)
- **免费额度**：**5,000 credits/月（recurring，每月 1 日重置，不滚存）**，对应 **5,000 次 SERP 请求/月**；仅成功请求计费，无限并发。
- **超额策略**：未充值时停止；若后续充值，支持设置 `monthly spend limits` 消费上限。
- **绑卡/注册门槛**：**无需绑卡**；官方明确 API 产品**无需 KYC**（仅住宅代理需 KYC）。注意首页写有 `New free tier pricing for businesses`，个人邮箱是否能过注册**未实测/未确认**。
- **搜索 API 能力**：`POST https://ub.api.brightdata.com/request`（传目标搜索引擎 URL + `brd_json=1` 或 `data_format="parsed_light"`）
  - 支持引擎：Google、Bing、DuckDuckGo、Yandex、Baidu、Yahoo、Naver
  - 参数：透传 Google 原生参数 `q`（支持 `site:`/`-site:`）、`num`、`gl`（国家）、`hl`（语言）、`tbs`（时间）、`tbm=nws`（新闻）
- **响应字段**：`organic[]` 含 `title`、`link`、`description`、`global_rank`；`date` 视 Google 片段提供情况而定。
- **Platypus 适配性**：**非常适合**，相当于直接拿到免费 5,000 次/月的 Google/Bing/Baidu 结构化 SERP。

### 4. Linkup
- **官网/文档**：[定价页](https://www.linkup.so/pricing) ｜ [计费文档](https://docs.linkup.so/pages/documentation/platform/pricing.md) ｜ [POST /search 文档](https://docs.linkup.so/pages/documentation/api-reference/endpoint/post-search.md)
- **免费额度**：使用**工作/专业邮箱（professional email address）**注册自动送 **$20**，且官方承诺**每月自动补回至 $20（recurring top-up back to $20）**。`flash`/`fast`/`standard` + `outputType="searchResults"` 为 `$0.005`/次 → **4,000 次/月**（`deep` 为 `$0.05`/次 → 400 次/月）。默认 10 QPS。
- **超额策略**：预付费余额模式，余额用尽停止（不自动扣费）。
- **绑卡/注册门槛**：**无需绑卡**；关键门槛是「工作/专业邮箱」（个人公共邮箱如 Gmail 是否给每月 $20 官方未明说，标**未确认**；高校 `.edu` 或自建域名邮箱通常可尝试）。
- **搜索 API 能力**：`POST https://api.linkup.so/v1/search`
  - `q`：自然语言或关键词
  - 条数上限：`maxResults`（上限 **20**）
  - 域名限定：`includeDomains[]`、`excludeDomains[]`（原生）
  - 日期筛选：`fromDate`、`toDate`（`YYYY-MM-DD`，原生双边区间）
  - 语言/国家/新闻：无独立参数（内含 AFP 授权新闻源，但无单独 news 分类开关）
- **响应字段**：`results[]` 含 `name`（标题）、`url`、`content`（摘要/内容）、`date`（如有）、`favicon`。
- **Platypus 适配性**：**极适合**。除无语言/国家/新闻开关外，核心交集字段全原生支持。

### 5. Parallel Search API
- **官网/文档**：[定价页](https://parallel.ai/pricing) ｜ [定价文档](https://docs.parallel.ai/resources/pricing.md) ｜ [Search Quickstart](https://docs.parallel.ai/search/search-quickstart.md) ｜ [Source Policy](https://docs.parallel.ai/resources/source-policy.md)
- **免费额度**：
  - **Build 档（REST API）**：**$5/月 recurring 免费额度** + 注册最高 $80 一次性 credit（具体条件未细写）。`turbo`/`fast` 模式 `$1 / 1,000 次`（默认含 10 条）→ **$5/月 = 5,000 次/月**；`basic`/`advanced` 模式 `$5 / 1,000 次` → 1,000 次/月；单次超 10 条部分加收 `$1 / 1,000 条`。速率 600 req/min。
  - **Launch 档（MCP）**：免费、免账号，但仅限通过 Parallel MCP 个人使用（Variable limits），无 REST API Key。
- **超额策略**：Build 为 PAYG 模式，**超额会按公开费率从绑定的卡扣费**；但支持在控制台设置 `spend limits` 消费上限。
- **绑卡/注册门槛**：API（Build 档）**需要绑卡**，无需实名/学生认证。
- **搜索 API 能力**：`POST https://api.parallel.ai/v1/search`
  - `objective` + `search_queries[]`（最多 5 条关键词）
  - 条数上限：`max_results`（文档示例上限 20，更高上限**未确认**）
  - 域名/路径限定：`source_policy.include_domains`、`exclude_domains`——**原生支持 `domain/path` 路径前缀和 `*` 通配符**（注：`turbo` 模式不支持路径前缀，需用 `fast`/`basic`/`advanced`）
  - 日期筛选：`source_policy.after_date`（`YYYY-MM-DD`，仅支持下界，无 `before_date`）
  - 国家：`advanced_settings.location`（ISO 3166-1 两位国家码）
  - 语言/新闻：无独立参数
- **响应字段**：`results[]` 含 `title`、`url`、`excerpts[]`、`publish_date`。
- **Platypus 适配性**：**极适合**（特别适合 `--site_path` 下推）；唯一顾虑是需绑卡且必须配好消费上限防超额扣费。

### 6. Valyu Search API
- **官网/文档**：[定价页](https://www.valyu.ai/pricing) ｜ [Quickstart](https://docs.valyu.ai/quickstart.md) ｜ [调优与计费](https://docs.valyu.ai/search/tips-and-tricks.md) ｜ [日期筛选](https://docs.valyu.ai/search/filtering/date.md)
- **免费额度**：
  - **工作邮箱**：**2,000 credits/月（recurring）**，无需绑卡；
  - **个人邮箱**：起步 1,000 credits，**绑卡后转为每月 recurring**（个人邮箱绑卡后每月具体额度是 1,000 还是 2,000，定价页表述简略，标**未确认**）。
  - 换算次数：Web 与 News 按 **0.1 credit / 条结果** 计费（arXiv/PubMed 为 0.05 credit/条）。每次搜 10 条 = 1 credit → **2,000 credits/月 ≈ 2,000 次/月**。注：前 1,000 credits 可用全部标准数据源，之后每月免费额度限定 Web、arXiv、PubMed。
- **超额策略**：**余额归零自动暂停请求**（`new requests are paused until you add credits`），不产生意外扣费。
- **绑卡/注册门槛**：工作邮箱免绑卡；个人邮箱要持续月度免费需绑卡。
- **搜索 API 能力**：`POST https://api.valyu.ai/v1/search`
  - `query`、`search_type`（`web` / `news` / `all` / `proprietary`）
  - 条数上限：`max_num_results`（标准上限 20，申请可至 100）
  - 域名限定：`included_sources[]`、`excluded_sources[]`（支持域名、URL、数据集）
  - 日期筛选：`start_date`、`end_date`（`YYYY-MM-DD`，原生双边）
  - 国家：`country_code`；语言：无独立参数；新闻：原生 `search_type="news"`
- **响应字段**：`results[]` 含 `title`、`url`、`content`、`publication_date`。
- **Platypus 适配性**：**非常适合**，且原生支持 `news` 类别与 `start_date`/`end_date`。

### 7. Firecrawl Search API
- **官网/文档**：[定价页](https://www.firecrawl.dev/pricing) ｜ [Search 文档](https://docs.firecrawl.dev/features/search.md)
- **免费额度**：**1,000 credits/月（recurring，每月刷新）**。Search 消耗 **2 credits / 10 条结果** → **500 次/月**（每次 ≤10 条）。另：论文索引（`papers`）和政府索引（`gov`）免费。速率 10 req/min。
- **超额策略**：默认停止；仅当用户主动绑卡开启 Pay-as-you-go 时才会按 $5/2,500 credits 自动加购（可设月上限）。
- **绑卡/注册门槛**：**无需绑卡**，注册即可（文档还标注部分基础调用甚至无需 Key 但有更低限流）。
- **搜索 API 能力**：`POST https://api.firecrawl.dev/v2/search`
  - `query`、`limit`（每 10 条计 2 credits，上限未明确标死）
  - 域名限定：`includeDomains[]`、`excludeDomains[]`（原生）
  - 日期筛选：`tbs`（支持 `qdr:d/w/m/y` 及 `cdr:1,cd_min:M/D/YYYY,cd_max:M/D/YYYY` 自定义区间，支持 `sbd:1` 按时间排序）
  - 国家/地区：`location`、`country`；语言：未见独立参数（**未确认**）
  - 新闻类别：原生 `sources: ["news"]`（或 `["web", "news"]`）
- **响应字段**：按类型分组（`web[]`/`news[]`），含 `title`、`url`、`description`、`date`（`news` 含相对时间如 `"3 months ago"`，`web` 是否常返日期未确认）。
- **Platypus 适配性**：**非常适合**，除月额度偏小（500 次）外几乎无短板。

### 8. 百度千帆 AI 搜索（百度搜索 API）
- **官网/文档**：[千帆百度搜索 API 参考](https://cloud.baidu.com/doc/qianfan-api/s/Wmbq4z7e5)
- **免费额度**：**1,500 次/月（recurring，按天发放，约 50 次/天）**。
- **超额策略**：未开通后付费时返回 `429 QUOTA_USER_DAILY_FREE`（**停机不扣费**）；开通后付费则按量计费。
- **绑卡/注册门槛**：无需外币信用卡，但需百度智能云账号 + **国内实名认证**。
- **搜索 API 能力**：`POST https://qianfan.baidubce.com/v2/ai_search/web_search`
  - `messages[].content`：**强约束：query 限 72 字符（1 个汉字占 2 字符，即最多 36 个汉字），超长截断**
  - 条数上限：`resource_type_filter` 中 `web` 的 `top_k` 最大 **50**（默认 20）
  - 域名限定：`search_filter.match.site`（最多 100 站点，文档标注「付费功能，目前限时免费中」）；`block_websites[]`（排除站点）
  - 日期筛选：`search_filter.range.page_time` 支持 `YYYY-MM-DD` 区间（**要求起始与截止时间必须同时传入**），另有 `search_recency_filter`
  - 国内外：`compliance_scene`（`domestic`/`abroad`/`auto`，仅 `edition=turbo`）；无独立语言/新闻参数
- **响应字段**：`references[]` 含 `title`、`url`、`content`、`date`（如 `"2025-04-27 18:02:00"`）、`website`、`rerank_score`。
- **Platypus 适配性**：**中等**。中文内容和返回日期很好，但 **36 汉字的 query 长度上限**和日期必须双边同时传需要适配器特殊处理。

### 9. You.com（MCP 免费通道 — Recurring；REST API 为一次性，见下节）
- **官网/文档**：[定价](https://you.com/pricing/web-search-apis) ｜ [MCP 文档](https://you.com/docs/agents/mcp-server.md) ｜ [Search API 参考](https://you.com/docs/api-reference/search/v1-search.md)
- **免费额度**：通过无密钥 MCP 端点 `https://api.you.com/mcp/free` 调用 `you-search`，**100 次/天（约 3,000 次/月，每日 recurring）**。
- **超额策略**：限流停机，**不扣费**。
- **绑卡/注册门槛**：**免账号、免 API Key、免绑卡**。
- **搜索 API 能力**：`query`（支持 `site:` 等运算符）、`count`（1–100，默认 10）、`freshness`（`day`/`week`/`month`/`year` 或日期区间）、`country`、`language`（BCP 47）、`safesearch`；单次可含网页与新闻。
- **响应字段**：`results.web[]` 含 `url`、`title`、`description`、`snippets[]`、`page_age`。
- **Platypus 适配性**：若 Platypus 只走标准 REST API，则 You.com 属于一次性额度；若支持调 HTTP MCP（JSON-RPC over POST），则是零门槛高额度好源。

### 10. 传统 SERP API（月度 Recurring 小额池）

| 平台 | 官方依据 | 月度免费额度 | 超额策略 | 绑卡/门槛 | 核心参数与响应 | Platypus 适配性 |
|---|---|---|---|---|---|---|
| **SerpApi** | [定价](https://serpapi.com/pricing) / [Google API](https://serpapi.com/search-api) | **250 次/月**（50 req/h） | 未开自动续订则停机（不扣费） | 免绑卡（手机验证未实测） | `q`/`num`/`gl`/`hl`/`lr`/`cr`/`tbs`/`tbm=nws`；返 `organic_results[]`（`title`/`link`/`snippet`/`date`） | **高**，适合做低频保底源 |
| **ScaleSERP** | [官网](https://www.scaleserp.com/) / [定价](https://www.scaleserp.com/pricing) | **125 次/月** | 未绑卡则停机 | 免绑卡 | 标准 Google SERP 参数与 `organic_results[]` | **高**，额度较小 |
| **HasData** | [定价](https://hasdata.com/prices) / [Google SERP](https://hasdata.com/apis/google-serp-api) | **1,000 credits/月**（Google SERP 5–10 credits/次 → **100–200 次/月**，5 并发） | 未绑卡则停机 | 免绑卡 | 支持 Google SERP / Light / News API；结构化 JSON 含 `title`/`link`/`snippet` | **高**，额度较小 |
| **Serpstack** | [定价](https://serpstack.com/product) / [FAQ](https://serpstack.com/faq) | **100 次/月**（Free forever） | 未绑卡停机（付费档自动收 overage） | 免绑卡；**Free 档无 HTTPS（仅 HTTP）** | Google SERP 参数，支持新闻 | **不推荐**：无 HTTPS 且仅 100 次 |
| **Apify** (`google-search-scraper`) | [定价](https://apify.com/pricing) / [Actor](https://apify.com/apify/google-search-scraper) | **$5/月**（约 **1,000+ 页/月**） | 免费档用完停机 | 免绑卡 | `queries`/`maxPagesPerQuery`/`countryCode`/`languageCode`/`tbs`；返 `organicResults[]` | **中**：爬虫任务延迟较高，非实时首选 |

### 11. 特殊定位（Recurring 但不适合通用主源）
- **Gemini API — Grounding with Google Search**（[定价](https://ai.google.dev/gemini-api/docs/pricing.md.txt) ｜ [文档](https://ai.google.dev/gemini-api/docs/google-search.md.txt)）：
  - **Free Tier（免绑卡）**：Gemini 2.5 Flash / Flash-Lite 共享 **500 RPD（次/天）**，超额限流不扣费。
  - **Paid Tier（绑卡）**：Gemini 3+ 模型有 **5,000 次/月免费**（1,500 RPD 上限，超额 $14/1k），但**模型 Token 费照收**。
  - **适配性差**：它是 LLM 回答 + 少量 `url_citation`，不能控 `limit`/域名/精确日期，不适合接入 Platypus 结构化交集模型。
- **Marginalia Search**（[API 文档](https://about.marginalia-search.com/article/api/)）：
  - 免费非商业 Key（发邮件向 `contact@marginalia-search.com` 申请，CC-BY-NC-SA 4.0 协议；公共测试 Key `public` 共享限流易 503）。
  - 支持 `count`（1–100）、`dc`（每域名上限）、XML 域名过滤；但**只收录独立小众非商业网页（Small Web）**，无日期/国家/语言/新闻，不适合通用搜索。

---

## 三、一次性试用额度平台（One-Time，用完即止）

> 以下额度均为**一次性发放**，用完不会每月刷新，切勿与上节 Recurring 额度混为一谈。

| 平台 | 官方依据 | 一次性免费额度 | 有效期/超额 | 绑卡/门槛 | API 能力与字段 | 适合接入 Platypus？ |
|---|---|---|---|---|---|---|
| **You.com（REST API）** | [计费文档](https://you.com/docs/administration/billing.md) | **$100**（注册 $10 + 验证账号 $90；$5/1k 次 → **20,000 次**） | **90 天过期**；余额归零停机 | 免绑卡 | 完整 `count≤100`/`freshness`/`country`/`language`/web+news；返 `title`/`url`/`description`/`snippets`/`page_age` | 短期高额测试极佳；长期请改走其免费 MCP |
| **Serper.dev** | [官网](https://serper.dev/) | **2,500 次** | 用完停机（最低充值 $50） | 免绑卡 | 极快（1–2s）；支持 Google Search/News/Scholar，`q`/`num`/`gl`/`hl`/`tbs`；返 `organic[]`（`title`/`link`/`snippet`/`date`） | 极适合一次性压测或短期补充，非长期免费 |
| **SearchAPI.io** | [定价](https://www.searchapi.io/pricing) / [Google 文档](https://www.searchapi.io/docs/google) | **100 次** | 用完停机 | 免绑卡 | 支持 19 个引擎 + Google News，完整 `gl`/`hl`/`lr`/`cr`/`tbs`/`time_period` | 仅够验证接口，100 次太少 |
| **ScrapingDog** | [定价](https://www.scrapingdog.com/pricing) / [Google 文档](https://docs.scrapingdog.com/google-search-api) | **100 credits**（Google Search 5–10 credits/次 → **10–20 次**） | 用完停机 | 免绑卡 | `results` 参数已废弃（单页最多 10 条），支持 `country`/`language`/`cr` | 仅 10–20 次，不值得写适配器 |
| **ScraperAPI** | [定价](https://www.scraperapi.com/pricing/) | **5,000 credits** | **7 天过期**，用完停机 | 免绑卡 | 通用抓取 + Google SERP 结构化端点 | 仅 7 天试用，不适合长期 |
| **Mojeek** | [API 页](https://www.mojeek.com/services/search/web-search-api/) | Startup Plan 赠免费测试 credit（具体金额**未公开/未确认**） | 官方称不自动扣费，可设预算提醒 | **开户需绑银行卡** | 独立欧洲索引，支持国家/语言加权、站点聚类、最多 100 条 | 需绑卡且仅一次性测试，性价比低 |
| **ValueSERP** | [定价](https://www.valueserp.com/pricing) | 标注 `Try for free`，具体次数页面未写明（**未确认**） | 用完停机 | 免绑卡 | 标准 Google SERP 参数，付费 $2.50/1k 起 | 免费次数未公开，优先级低 |
| **Scrapeless / ScrapingBee / DataForSEO** | [Scrapeless](https://www.scrapeless.com/en/pricing) / [ScrapingBee](https://www.scrapingbee.com/pricing/) / [DataForSEO](https://dataforseo.com/pricing/serp) | 仅提供一次性试用，具体免费额度未在公开定价页写明（**未确认**） | 试用结束停机 | 免绑卡（DataForSEO 付费需预存） | 均含 Google SERP 端点 | 不适合长期免费接入 |

---

## 四、学生优惠与云信用渠道核查

1. **Diffbot for Students（强烈推荐）**：[官方页面](https://www.diffbot.com/resources/students)
   - 核实权益：高校在校生/学术研究者免费获 **Startup 档（250,000 credits/月 = 25 万次 Web Search/月，25 并发）**，免绑卡，个人/科研/商业项目均支持。
2. **GitHub Student Developer Pack**：[官方页面](https://education.github.com/pack)
   - 逐一核对页面全部 **83 家合作伙伴**，**无任何一家直接提供 Web 搜索 / SERP API 免费额度**。
   - 唯一间接相关的两项：
     - **Microsoft Azure for Students**（[官方页](https://azure.microsoft.com/en-us/free/students/)）：$100/年 Azure 额度（免绑卡、在校可年续）。**但无法直接当通用搜索 API 用**——旧 Bing Web Search API 已下线，现行 Grounding with Bing / Web IQ（$14/1k 次）条款禁止把输出结果直接暴露给外部独立程序，只能挂在微软 Foundry Agent 内部使用。
     - **Zyte**：1 Free Forever Scrapy Cloud Unit（仅爬虫托管，非现成 Web Search API）。
3. **Google Cloud Free Trial**：[官方页面](https://cloud.google.com/free/docs/free-cloud-features)
   - 新客 **$300 / 90 天一次性**（需绑卡，到期不自动扣费），可用于 Vertex AI Search 或 Gemini Grounding Paid Tier，不可用于已关闭新客的 Custom Search JSON API。

---

## 五、已退役 / 无免费档 / 未能核实清单（避坑）

| 平台 | 官方依据 | 状态与排除原因 |
|---|---|---|
| **Google Custom Search JSON API** | [官方文档](https://developers.google.com/custom-search/v1/overview)（2026-12-16 更新） | **已对新客户关闭**，老客户将于 **2027-01-01 全面停服**。 |
| **Azure / Bing Web Search API** | [Bing API 页](https://www.microsoft.com/en-us/bing/apis) / [Foundry 文档](https://learn.microsoft.com/en-us/azure/foundry/agents/how-to/tools/web-search) | 旧独立 API 页面 404；替代品 Grounding with Bing / Web IQ 为 **$14/1k 次、无免费档**，且条款禁止直接给外部应用使用。 |
| **Kagi Search API** | [API 定价](https://kagi.com/api/pricing) / [概览](https://help.kagi.com/kagi/api/overview.html) | **无免费额度**，纯按量付费 **$12 / 1,000 次**（v1 需绑支付方式）。 |
| **Common Crawl** | [官方文档](https://commoncrawl.org/get-started) | 免费离线网页归档（WARC/WET），**非实时关键词 Web 搜索 API**，不适合 Platypus。 |
| **智谱 Web Search API** | [官方文档](https://docs.bigmodel.cn/cn/guide/tools/web-search) | 明确收费（0.01–0.05 元/次），未见免费 Web Search 额度。 |
| **ZenRows** | [定价页](https://www.zenrows.com/pricing) | 虽有 5,000 credits/月免绑卡，但属于**网页反爬抓取代理**，并非搜索引擎 API。 |
| **阿里云 IQS 联网搜索** | [接口文档](https://help.aliyun.com/zh/document_detail/2883041.html) | API 能力完整（`timeRange`/`title`/`link`/`snippet`/`publishedTime`），但计费与免费额度页抓取 404，**免费额度未确认**（需国内实名）。 |
| **博查 AI / 秘塔 / Cloudsway** | [博查](https://open.bochaai.com/) / [秘塔](https://metaso.cn/) / [Cloudsway](https://www.cloudsway.ai/) | 定价页 404 或纯前端渲染未能抓取到公开免费额度数字，**未确认**。 |
| **Zenserp** | `https://zenserp.com/pricing/` | 官网启用人机验证拦截，未绕过，**未确认**。 |
| **Yandex Search API** | `https://yandex.cloud/en/docs/search-api/pricing` | 官网返回 307 重定向循环未能访问，**未确认**。 |

---

## 六、给 Platypus 的落地组合建议

1. **零绑卡最高性价比组合（立即接）**：**LangSearch**（每日刷新，全参数对齐）+ **Diffbot Web Search**（普通 1 万次/月，走学生认证直接 **25 万次/月**）+ **Bright Data SERP**（5,000 次/月，补 Google/Bing/新闻）。
2. **有工作/学校邮箱再加**：**Linkup**（4,000 次/月）+ **Valyu**（约 2,000 次/月，补 `news` 和学术）。
3. **愿意绑卡且看重 `--site_path` 下推**：加 **Parallel Search API**（5,000 次/月 `fast`/`turbo`，务必在后台设死 spend limit）。
4. **中文兜底**：**百度千帆 AI 搜索**（1,500 次/月，适配器里对超过 36 汉字的 query 做安全截断或跳过）。
