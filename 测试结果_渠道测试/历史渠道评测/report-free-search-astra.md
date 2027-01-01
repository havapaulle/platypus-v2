<!--
doc-meta
类别: 测试结果_渠道测试 / 历史渠道评测
原始路径: git 42ee070^:docs/research/report-free-search-astra.md（原仓库路径，2026-12-27 随 42ee070 删除）
日期: 2026-12-25
方案相关性: 与方案无关（免费额度渠道调研）
备注: 历史归档（来自 42ee070^）；正文未改动
-->
# Platypus 可新增的免费 Web 搜索 API：额度、接口与接入顺序

核查日期：**2026-12-25**。仅查看公开的官方定价、帮助中心、接口规范和样例，未注册、绑卡或发起带密钥的搜索。按任务排除已有和已废弃渠道。以下是文档适配评估，不是实测的召回质量或开户承诺。

## 先接哪几家

**通用搜索先做 Valyu 和 Firecrawl；需要中文国内网页时优先做百度千帆，英文查询量大时优先做 Diffbot。** 有合格工作邮箱且确认每月补额时，把 Linkup 提到第二位。需要 Google 原榜时只接一个网关，避免多个相似榜单重复投票。

|顺位|平台|决定排序的理由|
|---|---|---|
|1|Valyu|域名、发布日两端、标题、链接、内容和日期均有字段；按结果计费，余额不足拒绝。公司邮箱收益最好，个人长期使用需卡。|
|2|Firecrawl|不绑卡即可按月用，日期和域名都能下推，适合先实现无需企业身份的版本。普通网页缺稳定日期，不能靠后筛补救日期失效。|
|3|百度千帆·百度搜索|补中文来源；原生日期开闭边界和站点控制少见。先核实实名、后付费状态与每日可用量。|
|4|Linkup|符合资格时月容量大、字段齐；职业邮箱、续赠资格和单日边界是主要不确定性。|
|5|Diffbot Web Search|英文独立索引、免卡、免费量大且超额停，但只覆盖英文，域名和日期运算符不符合原样查询约束。|
|6–8|LangSearch → WebSearchAPI.ai → Parallel|分别适合按日免费检索、免卡基础搜索、能接受绑卡及按量计费的场景。前两者分别缺可预算的日量、严格日期证据；后者缺普通日期上界。|
|9–14|SerpApi → Bright Data → serpstack → Zenserp → ScraperAPI → Scrapingdog|按低扣费风险、文档清晰度、可用量综合排序。能严格控制用量且要大批 Google 结果，Bright Data 可排在 SerpApi 前。最后几家仅建议按需备用。|

**试用验证顺序**：You.com → 博查 → SearchAPI.io → Serper → ScrapingBee。额度大小未确认的另看第 3 节，不列入月预算。学生先看第 5 节。

**预算示例**：个人开发者不绑卡、不开自动充值，英文用 Diffbot（约 10,000 次/月），需要原生日期范围时用 Firecrawl（普通搜索约 500 次/月）。若每条查询都并发两家，整月能保持双源的只有约 **500 条查询**，不能把两家的次数相加。计算依据见第 1 节。

### 读表口径

- 「月」指每月续赠（recurring），不是把试用折算成月量。**≈** 是将这一家的余额全部用于普通网页搜索的算术估算，不是厂商另赠的次数。除另注明外按一次取 10 条、不开正文抓取/生成答案/深度选项、不翻页计算；金额用美元，另标币种除外。共享池被其他 API 使用会减量。各行链接即该行证据。
- **卡未确认**指公开页面没明确免费开户是否需要支付卡；不把「免费注册」当免卡。各行未另写的实名/KYC 均为**未确认**，普通计划均未见学生认证前置要求；无明确特殊门槛时按注册账户取得 API key/token 理解，非匿名接口。学生专案单列。不能以公开页面判断具体地区或邮箱一定能过审。
- 接口表「未确认」简写 **?**；不是“确定不支持”。语言、国家、新闻按该顺序列，`hl` 多为界面语言，地区定位不保证结果来自该国。新闻专用端点不等于免费方案一定包含。返回按 **数组：标题 / URL / 摘要或片段 / 日期** 排列，`?` 表示未确认，`可缺` 表示样例或文档列出但不保证每条都有。凡有标题和目标 URL，均可做本地标题、URL、路径与主机过滤；表中只写额外风险。
- 适配基准：[仓库统一搜索说明](../platypus/references/search.md)。`--search` 原样发送，不拼 `site:`、`after:` 等；每家只请求一次，通常取 `min(limit,10)`，本地淘汰时取 `min(2×limit,10)`，最终 `limit` 为 1–50（默认 5）。域名包含/排除各最多 20 个，含子域，排除优先，始终本地复核。`after=A`、`before=B` 为开区间，闭边界 API 用 **L=A+1 日、U=B−1 日**，只传有值的端点。下文「本地」不是上游限定。

## 1. 有周期性免费量的 API

### 1.1 通用、AI 检索与独立索引

|平台及计费证据|免费量、条件及换算|开户与耗尽后的动作|
|---|---|---|
|Valyu · [计费明细](https://docs.valyu.ai/pricing.md)、[定价](https://www.valyu.ai/pricing)|公司邮箱 **2,000 credits/月**；个人或大学邮箱首月 **1,000**，此后符合条件仍为 **1,000/月**。Web 每个返回结果 0.1 credit；每次 10 条≈2,000 / 1,000 次，5 条则≈4,000 / 2,000 次。每月清零，首月扩展数据源体验不是额外赠额。|公司邮箱免卡；个人/大学邮箱首月免卡，续赠需卡，一卡一户，不收预付卡。先用月额再用充值余额，不足 402；可选自动充值和支出上限。|
|Firecrawl · [定价](https://www.firecrawl.dev/pricing)、[Search 计量](https://docs.firecrawl.dev/features/search.md)、[错误码](https://docs.firecrawl.dev/api-reference/errors.md)|**1,000 credits/月**。Instant 普通搜索每 10 条向上取整收 2 credits，1–10 条都是 2，≈**500 次/月**。Ultra、正文、PDF 等另计。|免卡；不开 PAYG 不足报 402。单团队 Free 可开 PAYG，开后按每次 5 美元追加至所设上限。另有[免 key 日限](https://docs.firecrawl.dev/rate-limits.md)，按 IP 限请求与积分，具体日量未确认，不叠加预算。|
|百度智能云千帆 · [百度搜索计费](https://cloud.baidu.com/doc/qianfan/s/1mh4sv6c4)、[接口](https://cloud.baidu.com/doc/qianfan/s/2mh4su4uy)、[平台入门](https://cloud.baidu.com/doc/qianfan/s/1mh4su5jg)|标准版国内内容按 **1,500 次/月，按天约 50 次**规划，默认 3 QPS。官方称限时体验，终止日及日额结转未确认；不是月初整发，不外推到增强/旗舰。|百度云账号、千帆平台指引要求实名；卡未确认。免费先抵，已开按量后付费后标准版国内 0.036 元/次。FAQ 排障要求检查后付费，未开能否仅用免费额、超额错误码未确认。|
|Linkup · [计费规则](https://docs.linkup.so/pages/documentation/platform/pricing.md)、[价格](https://www.linkup.so/pricing)|职业邮箱注册入账 **20 美元**，**符合条件**的账户每月补回 20 美元，不是每月累加。`searchResults` 的 flash/fast/standard 每次 0.005 美元，≈**4,000 次/月**；deep 0.05 美元，≈400 次。|卡未确认；个人/学校邮箱及后续 eligible 判定未确认。预付余额用完 429；不把首页 4,000 次视作人人每月保证。|
|Diffbot · [套餐和超额](https://www.diffbot.com/pricing)、[Web Search 限制](https://www.diffbot.com/docs/web-search/)|**10,000 credits/月**共享，1 credit/次，≈**10,000 次/月**。60 次/分、单线程。不是知识图谱实体额度。|免卡，Free 碰到额度或速率上限返回 429，周期重置；主动充值/升级另计。仅英文索引，明确不收录部分受限内容。|
|LangSearch · [价格](https://langsearch.com/pricing)、[用量规则](https://docs.langsearch.com/limits/api-limits)|**每日续**，UTC 00:00 重置。输入 query 与输出片段/正文按 token 合计，标题、URL、日期不计；新账户 5 RPS。每日 token 数、固定次数均未确认；官方无另设每日请求数。|卡未确认，按账户共享，受 TPM/TPD 等限制。429，日额尽需等重置。不能按 5 RPS 推免费次数。|
|WebSearchAPI.ai · [定价](https://websearchapi.ai/pricing)、[免卡](https://websearchapi.ai/)、[扣点表](https://websearchapi.ai/docs/search-api)|**2,000 search credits/月**。基本搜索 1 点≈**2,000 次/月**，带正文 2 点，生成答案再加 1；定价页提醒深度也影响耗用。|免卡，注册取 Bearer key；文档列 429，但未明确余额耗尽即停还是扣款，**超额未确认**。|
|Parallel · [Build 套餐](https://parallel.ai/pricing)、[模式单价](https://docs.parallel.ai/getting-started/pricing.md)|Build **5 美元/月**，另有注册**最高 80 美元**（不保证、非月额）。含 10 条时 turbo/fast 每千次 1 美元，≈**5,000 次/月**；basic/advanced 每千次 5 美元，≈**1,000 次/月**。|套餐卡写明月额须留卡；FAQ 写 every account，按较严条件预算。免费先用，之后按公布费率付费，可自动充值，不能假定停机。免账户 Launch 是 MCP，不算 REST 额度。|

|接口及证据|query、单次条数|域名、日期下推|语言 / 国家 / 新闻|结果字段和适配要点|
|---|---|---|---|---|
|[Valyu Search](https://docs.valyu.ai/api-reference/endpoint/search.md)|`query`，指定 `search_type=web`；`max_num_results` 默认 5，规范上限 20，具体账户可能下调上限，申请可至 100。|`included_sources` / `excluded_sources` 可填域名；`start_date` / `end_date` 含首尾，传 L/U。只给下界时上界默认今天，只给上界时下界默认 1900-01-01。|? / `country_code` / `search_type=news`，续赠对独立 news 的覆盖未确认。|`results`：`title / url / content / publication_date`，日期可能空。**高**；不要将用于数据集的 strict 模式套到域名。|
|[Firecrawl v2 Search](https://docs.firecrawl.dev/api-reference/endpoint/search.md)、[用法](https://docs.firecrawl.dev/features/search.md)|`query`，`limit` 每源最多 100；只取 `sources=["web"]`。|`includeDomains` / `excludeDomains`；`date.from/to` 闭区间支持单边，不能与 `tbs` 并用。|? / `country`、`location` / `sources` 支持 news。|`data.web`：`title / url / description / ?`，`data.news` 有 `date`。**高**；参考页导语称域名两表互斥，schema 和指南说可合用但不能完全重复。未验证前只推包含或单独排除，余下本地做。|
|[百度搜索标准版](https://cloud.baidu.com/doc/qianfan/s/2mh4su4uy)|`messages` 单轮 user 的 `content`，`resource_type_filter` 只取 web，`top_k` 最多 50。输入上限 72 字符，汉字按 2 计，超长会截断。|`search_filter.match.site` 最多 100 站（付费功能限时免费）、`block_websites` 最多 20；`search_filter.range.page_time.gt/lt` 直接传 A/B，或 `gte/lte` 传 L/U。|? / 标准可按城市，非精确国家；turbo 才有境内外控制 / 未列新闻类型。|`references`：`title / url / snippet / date`。**高**；筛选名是 `page_time`，响应示例是 `date`，未注明时区，不按 UTC 处理。长查询预检，勿静默截词。|
|[Linkup Search](https://docs.linkup.so/pages/documentation/endpoints/search/reference.md)|`q`，`maxResults` 默认 10、上限 20，`outputType=searchResults`，不用生成答案。|`includeDomains` 最多 100、`excludeDomains`；`fromDate/toDate`，须晚于 1970-01-01，双边要求前者严格早于后者，端点包含性 ?。|? / ? / 可检索新闻，专用分类 ?。|`results` 文本项：`name / url / content / publishedAt` 可缺。**高**；单日窗口不能传两个相同日期，先验证边界。|
|[Diffbot POST](https://www.diffbot.com/docs/web-search/post)|`text:[原词]`，`size` 默认 10，硬上限 ?，`maxTokens` 可控片段总量。|`site:`、`after:`、`before:` 是查询运算符，统一入口均按本地处理。|仅英文 / ? / ?|`search_results`：`title / pageUrl / content / date`，可缺，RFC 1123。**英文高、严格筛选中**；日期解析后本地比 UTC 日。|
|[LangSearch Web](https://docs.langsearch.com/api/web-search-api.md)、[字段指南](https://docs.langsearch.com/reference/search-api-guide)|`query`，`count` 1–50。|`includeDomains/excludeDomains`；`freshness` 支持 UTC 单日或 `L..U` 闭区间，单边语法 ?。|? / ? / ?|`data.webPages.value`：`name / url / snippet / datePublished` 可缺；开全文则 `text` 替代片段。**高**；默认用 snippet 节省日额。|
|[WebSearchAPI.ai](https://websearchapi.ai/docs/search-api)|`query`、`maxResults`，硬上限 ?；`includeContent`、`includeAnswer` 关。|`includeDomains/excludeDomains`、`siteSearch`；`timeframe` 相对时段，绝对范围 ?。|`language` / `country` / ?|`organic`：`title / url / description / ?`，可选 `content`。**中高**；普通检索和站点检索合适，严格日期不优先。|
|[Parallel v1](https://docs.parallel.ai/api-reference/search/web.md)、[层级](https://docs.parallel.ai/search/search-quickstart.md)、[模式](https://docs.parallel.ai/search/modes.md)|`search_queries:[原词]`，`advanced_settings.max_results` 默认 10，硬上限 ?。|`advanced_settings.source_policy` 内 `include_domains/exclude_domains` 合计最多 200，支持路径；`after_date` 含当天传 L，普通发布日期上界 ?。|turbo 限英/日查询，语言筛选 ? / `advanced_settings.location` 国家码 / ?|`results`：`title / url / excerpts[] / publish_date`，估计日期可空。**中高**；有 before 需本地筛，历史快照并非发布日期上界。|

### 1.2 按月提供额度的 SERP 网关

下表以 Google 网页榜为准。不要拿旧示例的 `num=100` 估容量；无可靠数量参数时只取首页再截断。引擎域名选择不是检索站点限定。所有这些网关均只解析自然结果，不混入广告、知识卡或站内子链接。

|平台及依据|免费量与开户|超额处理|
|---|---|---|
|SerpApi · [定价](https://serpapi.com/pricing)、[计数](https://serpapi.com/pricing.md)、[注册](https://serpapi.com/users/sign_up)、[状态码](https://serpapi.com/api-status-and-error-codes)|**250 次/月**，50 次/小时。缓存、失败不计。可用 GitHub/Google 登录；卡、手机验证未确认。|次数耗尽或小时超限 429；有提前续订功能，不假定免费账户自动升档。|
|Bright Data SERP · [Free tier](https://docs.brightdata.com/general/account/billing-and-pricing/free-tier.md)、[产品页](https://brightdata.com/products/serp-api)、[接入概览](https://docs.brightdata.com/llms.txt)|符合条件的新账户 **5,000 credits/月**共享，每月 1 日更新，SERP 1 次 1 点，≈**5,000 次/月**。免卡，需 key 和 SERP zone。其他产品的企业邮箱、支付验证和住宅代理 KYC 不能套给 SERP。|**用尽不停**，按 PAYG 从预付钱包扣；无款可出现负余额并停户，停户不续赠。定制 PAYG 和预承诺套餐不享周期免费量。|
|serpstack · [定价](https://serpstack.com/pricing)、[注册页](https://serpstack.com/signup/free/)、[错误](https://docs.apilayer.com/serpstack/docs/getting-started)、[超量表](https://serpstack.com/billing-overages-documentation)|**100 次/月**，Free 仅限非商业用途。注册页模板含带星号的卡字段，是否对 Free 强制**未确认**。|错误文档有 `usage_limit_reached`，FAQ 称超量收费，价格表仅列付费档。Free 究竟拒绝还是计费**未确认**，须自限。|
|Zenserp · [套餐对照](https://zenserp.com/pricing-plans/)、[注册](https://app.zenserp.com/register?plan=free)|**50 次/月**，只按成功请求计，Free 包含 Google 核心搜索，明确不含 News 等类型。注册页含卡表单，免费档是否必填未确认。|有用量邮件提醒；到顶停机还是扣款未确认。|
|ScraperAPI · [定价与 FAQ](https://www.scraperapi.com/pricing/)、[积分表](https://docs.scraperapi.com/getting-started/quick-start/credits-and-requests-costs.md)|**1,000 credits/月**；另列 **7 天 5,000 credits 试用**，不相加。Google/Bing 基础 SERP 按 25 点≈**40 次/月**，试用≈**200 次**。试用免卡，转长期 Free 是否另需卡未确认。|默认暂停到刷新；部分付费档可自动升级。若启用额外处理，先核对扣点。|
|Scrapingdog · [价格、Monthly credits 及 FAQ](https://www.scrapingdog.com/pricing/)|套餐对照表 Free 列为 **100 credits/月**，不是 100 次 Google。Light 5 点≈**20 次/月**，Advance 10 点≈**10 次/月**。免卡。FAQ 也称首次 100 为 trial，不能再加一份。|用尽返回超限，等下个账期重置或升级。建议首次续期核对入账。|

|接口及依据|查询和条数|域名与日期|语言 / 国家 / 新闻|结果及适配|
|---|---|---|---|---|
|[SerpApi Google](https://serpapi.com/search-api)、[自然结果](https://serpapi.com/organic-results)|`q`，`start` 是偏移量，未核到可用硬上限。|`site:` 仅运算符；`tbs` 可筛日期，精确端点 ?。|`hl/lr` / `gl/cr` / `tbm=nws`，新闻不能配 `site:`。|`organic_results`：`title / link / snippet / date` 可缺。**中**，通用 SERP 备选。|
|[Bright Data](https://docs.brightdata.com/api-reference/rest-api/serp/serp-api.md)、[Google 参数](https://docs.brightdata.com/products/serp-api/query-parameters/google.md)|目标搜索 URL 内 `q`，同步解析 JSON；`num` 已失效，约 10 条，`parsed_light` 仅前 10。|域名本地；`tbs=qdr:…` 相对时间，绝对区间 ?。|`hl` / `gl` / `tbm=nws`。|`organic`：`title / link / description / ?`。`general.timestamp` 不是发布日期。**中**，不使用异步轮询。|
|[serpstack 快速入门](https://docs.apilayer.com/serpstack/docs/quickstart-guide)、[样例](https://serpstack.com/)、[文档](https://docs.apilayer.com/serpstack/docs/api-documentation)|`query`，上限 ?。|域名本地；日期 ?。|语言可配 / 国家和定位可配 / 有新闻，免费权限 ?。|`organic_results`：`title / url / snippet / ?`。**中低**，仅作非商业、无日期条件的备选。|
|[Zenserp 示例](https://zenserp.com/)、[文档](https://app.zenserp.com/documentation)|`q`，当前单页上限 ?。|域名本地；日期 ?。|`hl` / `gl` / 产品有 `tbm=nws`，免费不含。|`organic`：`title / url / description / ?`；新闻 `date_parsed` 不能套给网页。**中低**。|
|[ScraperAPI Google](https://docs.scraperapi.com/structured-data-endpoints/search-and-insights/google/google-serp-api.md)、[新闻等端点](https://docs.scraperapi.com/llms.txt)|`query`，`start` 仅偏移，单页上限 ?。|域名本地；`tbs` 相对窗口。|`hl` / `gl`、`country_code` / 独立 News。|`organic_results`：`title / link / snippet / date` 可缺。**中低**，先核 Free 的国家权限。|
|[Scrapingdog Google](https://www.scrapingdog.com/documentation/google-search-api/)、[结构](https://www.scrapingdog.com/documentation/organic-result/)|`query`，`results` 已废弃，最多 10 条/页。|`site:` 仅运算符；`tbs` 时间筛选，绝对边界 ?。|`language/lr` / `country/cr` / 独立 News。|`organic_results`：`title / link / snippet / ?`。**中低**，容量只够偶用。|

## 2. 有明确数量的注册赠额或试用（不计入 recurring）

有些官网写「注册赠送」但未明确“仅限一次”。表中区分**明示期限**与**只按一次预算**，后者不代表已证实永不续赠。Parallel 注册奖励、ScraperAPI 试用已在第 1 节拆出。

|平台与证据|赠额、卡与注册|超额|
|---|---|---|
|You.com · [计费](https://you.com/docs/administration/billing.md)、[账户](https://you.com/docs/administration/account.md)、[错误](https://you.com/docs/using-the-api/error-code-reference.md)|注册 **10 美元**，完成账户验证**另加 90 美元**，每笔自发放起 **90 天**失效，免卡。验证具体是否需实名/手机未确认。基础 Web 每千次 5 美元，≈**2,000 次**，验证后合计≈**20,000 次**，非月送。|不够 402。可选自动充值；不启用、不要抓全文。|
|博查 Bocha · [定价](https://docs.bocha.cn/pricing)、[认证](https://docs.bocha.cn/guides/faq.md)、[错误](https://docs.bocha.cn/error-codes.md)|Web Search **0 元 1,000 次，3 个月有效**，试用资源包而非月送；与付费体验包不同。手机号/微信注册；企业账户须企业实名和对公打款验证；个人试用资格、实名及卡未确认。|包用尽按 **0.036 元/次**从余额扣，余额不足 403。Tier 0 的每日 1,000 请求是限流，不是日赠。|
|SearchAPI.io · [定价](https://www.searchapi.io/pricing)、[账户 API](https://www.searchapi.io/docs/account-api)|注册 **100 次**，免卡。`remaining_credits` 是月套餐以外的免费次数，不作月送；有效期未确认。|可用量为 0 拒绝，除非已开启提前自动续订等。|
|Serper · [官方首页与 FAQ](https://serper.dev/)、[注册](https://serper.dev/signup)|**2,500 次**，姓名、邮箱注册，免卡。按充值模式，无月订阅；只按首次一次预算，赠额有效期未确认，不套用购买套餐期限。|余额为 0 停止接受查询。|
|ScrapingBee · [价格](https://www.scrapingbee.com/pricing/)、[Google 计量](https://www.scrapingbee.com/documentation/google-api/)|免卡 **1,000 credits**，刷新和期限未确认，按试用计。Google Light 每次 10 点≈**100 次**；常规 15 点≈**66 次**，不是 1,000 次 Google。|余额用尽行为未确认。|

|接口及依据|query、条数|域名与日期|语言 / 国家 / 新闻|结果及适配|
|---|---|---|---|---|
|[You.com POST v1](https://you.com/docs/openapi/web-search.json)、[参数](https://you.com/docs/guides/search/request-controls.md)、[新闻](https://you.com/docs/guides/search/live-news.md)|`query`，`count` 最大 100。|`include_domains/exclude_domains`，`freshness=YYYY-MM-DDtoYYYY-MM-DD`；若词中含时间，可能取较宽窗口。|`language` / `country` / 新闻按意图混入 web，不假定有独立新闻榜。|`results.web`：`title / url / snippets[]` 或 `description` / `page_age` 可缺。**高**；优先试用，日期冲突要测。|
|[博查 Web Search](https://docs.bocha.cn/api/web-search)|`query`，`count` 1–50。|`include/exclude` 各最多 100 域，逗号分隔；`freshness` 支持单日、`YYYY-MM-DD..YYYY-MM-DD` 和相对日期，包含性 ?。|? / ? / ?|`data.webPages.value`：`name / url / snippet` 或 `summary` / `datePublished`。**高**；优先带时区的字段，官方警示 `dateLastCrawled` 的 Z 实为北京时间。|
|[SearchAPI.io Google](https://www.searchapi.io/docs/google)|`q`，`num` 已停，最多 10 条/页。|`site:` 仅运算符；`time_period_min/max` 可单边，`MM/DD/YYYY`，勿同开 `verbatim`。|`hl/lr` / `gl/cr` / 另有 Google News。|`organic_results`：`title / link / snippet / date` 可缺。**中**；部分 `google.com/goto` 需再解析，不应当目标 URL 投票。|
|[Serper 首页演示、FAQ](https://serper.dev/)|有查询输入，公开页未核到请求字段名及当前上限。|域名本地；日期 ?。|可指定 / 可指定 / 有 News。|`organic`：`title / link / snippet / date` 可缺。**中**；未获完整请求 schema，先查控制台再写适配器。|
|[ScrapingBee Google](https://www.scrapingbee.com/documentation/google-api/)|`search`，单页上限 ?。|域名本地；`date_range` 或 `extra_params` 内 `tbs` 相对时间。|`locale` 为界面 / `country_code` / `search_type=news`。|`organic_results`：`title / url / description / date` 或 `date_utc`，后两类可空。**中低**。|

## 3. 有免费入口，但无可确认的固定次数

|平台及证据|额度、门槛和超额|查询、数量、域名、日期、语言/地区、新闻|字段与取舍|
|---|---|---|---|
|阿里云 IQS / CleverSee · [初始额度](https://help.aliyun.com/zh/document_detail/3057228.html)、[开通](https://help.aliyun.com/zh/document_detail/3057186.html)、[价格](https://help.aliyun.com/zh/document_detail/3061214.html)、[UnifiedSearch](https://help.aliyun.com/zh/document_detail/3062218.html)|开通初始体验赠额，**数额、期限和适用引擎未确认**，按一次性处理。阿里云账号须实名，卡未确认；按量后付费日结，不能默认赠额用尽即停。|`query`；Generic 返回 10 条，不支持站点列表。优先核 `CNLiteBasic` 或 `GlobalBasic`，`advancedParams` 内 `numResults` 1–50、`includeSites/excludeSites`、`startPublishedDate/endPublishedDate`；具体日期优先于 `timeRange`。语种/精确国家 ?，有全球引擎；`category` 可选 `news_center/news_province`。|`pageItems`：`title / link / snippet / publishedTime`。**技术适配高**，确认赠额可用引擎及封顶再接。增强 `summary` 另收费。|
|ValueSERP · [官方迁移后产品页](https://trajectdata.com/serp/value-serp-api/)、[参数](https://docs.trajectdata.com/valueserp/search-api/searches/google/search)、[结果](https://docs.trajectdata.com/valueserp/search-api/results/google/search)、[错误](https://docs.trajectdata.com/valueserp/response-codes)|标有 Try for free、免卡。**次数、是否月送、有效期均未确认**。余额不足 402，可开启 Overage，不建议开。|`q`，`page`/`max_page`，单页硬上限 ?；域名本地；`time_period=custom` 配 `time_period_min/max`。`hl/lr`、`gl/cr`，[另有 News](https://docs.trajectdata.com/valueserp)。|`organic_results`：`title / link / snippet / date` 或 `date_utc` 可缺。**中**，不启用多页。|
|Mojeek · [Startup 与 FAQ](https://www.mojeek.com/services/search/web-search-api/)、[条款](https://www.mojeek.com/about/legal/api-terms.html)、[请求](https://docs.mojeek.com/request-parameters)、[响应](https://docs.mojeek.com/json-response)|Startup 可申领测试 credit，**金额/次数未确认**，无续赠承诺。须年满 18 岁、绑银行卡，不自动付款；耗尽后是否直接拒绝未确认。|`q`，`t` 在 Startup 最多 10；`site` 或 `fi/fe` 各最多 25，子域按点前缀规则；`since/before` 支持 `YYYYMMDD`，before 不含当天。`lr/lb`、`reg/rb`，新闻 ?。|指定 `fmt=json`，`response.results`：`title / url / desc / pdate`（Unix），`date` 是修改日。**技术适配高**，允许混排，但 Startup 仅可缓存 1 小时；检查响应内 `status`。|
|Marginalia · [API 与许可](https://about.marginalia-search.com/article/api/)|非商业可邮件申请免费 key，非固定月包；另有易限流的 public 开发 key，**次数、重置和超限细则未确认**。免费申请未列绑卡，是否强制未确认。许可 CC BY-NC-SA 4.0，商业用途另购。|`query`，`count` 1–100，`dc` 控单域数量。自定义 XML 过滤器可含/拒域名、估计年份及时间偏好；public 不可创建，不等价于单次日期区间。语言、国家、新闻 ?。|`results`：`title / url / description / ?`。**仅非商实验**；动态建过滤器破坏一次请求约束，许可也不宜默认并入通用结果。|

## 4. 不计入可新增免费渠道的候选

|平台|免费与准入结论|接口能力、字段及不推荐原因|
|---|---|---|
|Google Custom Search JSON API · [官方状态与价格](https://developers.google.com/custom-search/v1/overview)、[请求](https://developers.google.com/custom-search/v1/reference/rest/v1/cse/list)、[响应](https://developers.google.com/custom-search/v1/reference/rest/v1/Search)|**已关闭新客**。存量用户 100 次/日，开账单后额外每千次 5 美元；未开账单超额具体错误未确认。**2027-01-01 停服**。老户须配置搜索引擎 ID 和 API key，免费绑卡/实名未确认。|`q`、`num` 1–10；`siteSearch` 加 `siteSearchFilter`，`dateRestrict` 相对时段，`lr/hl`、`gl/cr`，新闻 ?。`items`：`title / link / snippet / ?`。技术上可后筛，也不值得新接。|
|Azure / Bing · [退役公告](https://learn.microsoft.com/en-us/lifecycle/announcements/bing-search-api-retirement)、[Grounding 限制](https://learn.microsoft.com/en-us/azure/foundry-classic/agents/how-to/tools-classic/bing-grounding)|**Bing Search APIs 已于 2025-08-11 退役**，存量实例也停，新注册、免费次数、超额均不适用。|替代 Grounding with Bing Search 向开发者给模型回答和引用，不给原始工具输出；不能当作可控制数量、域名、日期、语言/国家和新闻的原始网页榜，无法稳定取得逐条摘要、日期、原排名。|
|Yandex · [搜索价格入口](https://yandex.cloud/en/docs/search-api/pricing)、[云免费目录](https://yandex.cloud/en/docs/billing/concepts/serverless-free-tier)、[企业试用](https://yandex.cloud/en/docs/billing/concepts/trial-period)、[搜索协议](https://raw.githubusercontent.com/yandex-cloud/cloudapi/master/yandex/cloud/searchapi/v2/search_service.proto)、[查询协议](https://raw.githubusercontent.com/yandex-cloud/cloudapi/master/yandex/cloud/searchapi/v2/search_query.proto)|搜索定价页本次返回人机验证；**Search 专属额度、卡、实名和超额未确认**。英文云试用页仅写新企业首次账单账户、电汇、一次性 grant，试用结束未升级则停；未核实可用于搜索，不作抵扣。|`query.query_text`，平铺 `groups_on_page` 1–100 组；`period` 相对日期，按域分组不是限域。`region`、`search_type`，`l10n` 仅通知语言，新闻 ?。返回 `raw_data` XML/HTML 字节，四字段路径未确认，需另解析，**低**。|
|Kagi · [产品与计费](https://help.kagi.com/kagi/api/overview.html)、[激活](https://help.kagi.com/kagi/api/quick-start.html)、[OpenAPI](https://kagi.com/api/docs/_bundle/openapi.yaml?download)|v1 搜索按使用付费，Kagi 账户另设 API 支付方式；旧 v0 余额可用到耗尽。未确认新用户免费搜索 API 次数，免费 Small Web RSS 不是搜索。|`query`，`limit` 1–1,024 只是限制输出而不增加召回，`lens.sites_included/sites_excluded`、`filters.after/before`（发布或更新）、`filters.region`、`workflow=news`；语言筛选 ?。`data.search`：`title / url / snippet / time`。技术合适，预算不合。|
|Common Crawl · [CDXJ](https://commoncrawl.org/cdxj-index)、[URL Index](https://commoncrawl.org/url-index)|公共抓取索引，不是按次赠送的关键词搜索。无相应月包；查询限额、超额、注册卡要求未确认。|按 URL/域名和抓取批次找归档，返回 `url`、抓取 `timestamp`、存储位置等，不提供关键词相关性网页榜、可直接用的标题摘要和发布日期。语言/国家、新闻与条数均非同类可比字段。需另建索引，**不适合**。|

## 5. 学生、开源及其他优惠

- **Firecrawl**：[官方学生计划](https://www.firecrawl.dev/student-program)写明 **10,000 credits，每名学生仅可兑换一次**，免卡。需有效学校邮箱、就读高校或认可项目、兑换后完成 ID 核验，限教育或个人项目。若全用于普通 1–10 条 Search，按第 1 节单价≈**5,000 次一次性**。有效期和能否与月额同时使用未确认。
- **Diffbot**：[学生及学术申请](https://www.diffbot.com/resources/students)要求提交项目；学生须至少 16 岁且在高校或更高阶段就读，学术研究者亦有申请入口。[定价 FAQ](https://www.diffbot.com/pricing)称可免费获 Startup 级别，常规 Startup 为 **250,000 credits/月**；学生页没单独承诺相同积分、期限、绑卡或超额策略，**不能把该数视为学生保底**。另据[Web Search 文档](https://www.diffbot.com/docs/web-search/)，开源项目可按其列出的仓库流程申请 **1,000,000 queries/月**，这是申请升级，不是普通注册即得，亦未替用户申请。
- **GitHub Student Developer Pack**：[官方清单](https://education.github.com/pack)本次未发现明确送通用 Web SERP API 调用量的条目。Zyte 给的是 Scrapy Cloud 爬虫运行资源；Azure 学生云金也不能复活已退役的 Bing API。[资格](https://docs.github.com/en/education/about-github-education/github-education-for-students/apply-to-github-education-as-a-student)要求个人 GitHub 账号、年满 13 岁、在读及证明材料，合作方可另设门槛。**不把云金、爬虫或 IDE 权益算成搜索次数。**
- **Valyu**：[学术页](https://www.valyu.ai/academia-research)说明无独立学术套餐，且其注册赠额仍用美元描述；与当前[详细计费文档](https://docs.valyu.ai/pricing.md)和[价格页](https://www.valyu.ai/pricing)口径不同，采用后两处一致的 Web 积分规则，不叠加。大学邮箱不等同公司邮箱。

## 6. 接入时最值得先验证的三件事

1. **先验证严格日期。** 优先验证只有 after、只有 before、恰好一天、缺日期、相对日期及无时区日期。原生区间确认语义后按现有下推模式处理；只有部分下推能力时本地核验其余边界，缺可靠日期不算命中。若两者都做不到，应将该条件标为不可执行，不能悄悄去掉日期。正常空榜不是失败，现有优先级模式不会为其补查。
2. **保留可投票的原始 URL。** 仅收 HTTP(S) 目标链接，保留上游原位次；缺标题时有标题条件就拒绝，缺摘要/日期按 `null`，数组片段合并后按字符截断。用子域、路径、URL 大小写和重定向样例检查本地后筛，不跟跳转、不为解析 URL 多发一次。共享同一 Google 榜的网关应互为备份，不默认并发多票。
3. **额度先于请求检查。** 对按结果付费者按计划取数预留，不按最后保留数结算；对有钱包、后付费和自动充值者，关闭非必要增购，设置账户及本地预算。限流、余额不足、HTTP 200 内的业务错误与合法空榜分开记录。先用显式单家验证，再决定是否加入自动降级和并发候选。
