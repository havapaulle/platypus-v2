<!--
doc-meta
类别: 测试结果_渠道测试 / 历史渠道评测
原始路径: git 42ee070^:docs/research/report-astra-feasibility-3.md（原仓库路径，2026-12-27 随 42ee070 删除）
日期: 2026-12-25
方案相关性: 与方案无关（新增渠道可行性调查）
备注: 历史归档（来自 42ee070^）；正文未改动
-->
# Platypus 新增搜索渠道可行性调查：Linkup / Firecrawl / You.com

2026-12-25 · 依据当前 `platypus/source-code/src/`、官方文档和本机实测。仅调查，未改 CLI、配置或账号。

|渠道|可否接入|建议调用形式|主要坑|粗估工作量¹|
|---|---|---|---|---|
|Linkup|**技术可，确认用途和续赠后优先**|获准的内部检索先单家、点名 RRF；可选优先级末档；不进默认 `all`|普通榜 0/5 有日期，日期窗则 5/5 有；同日双端报 400，白名单漏出 1 条；条款限制内容分发和包装转售|中小，约 230–360 行，1–2 人日|
|Firecrawl|**可，先接 Instant 网页**|单家、点名网页 RRF；新闻仅显式单家；不进默认 `all` 或优先级|网页无日期，新闻有相对时间或空值；窄窗只回 1 条；按档计费，免费约 500 次/月|中，约 270–420 行，1.5–2.5 人日|
|You.com|**技术可，先限额及核准用途**|先仅显式单家；配好限额、退避和归因后再开放点名 RRF；不进默认 `all` 或优先级|赠金到期；域名两表互斥，日期无时区，新闻混排；有归因和竞品限制|中，约 250–400 行，1.5–2 人日|

¹ 含原生适配、统一入口、说明和测试；不含共用名单拆分、跨进程控费/缓存及许可确认。**有 key 不等于同意默认调用**。有独立新闻榜需求只选 Firecrawl 做进一步验证；要按发布日期筛选，先选 Linkup。未确认 Linkup 使用权或月额度时，可先做 Firecrawl 内部网页检索。三家都不应靠调低权重来限制费用。

### 证据和口径

- [17 份脱敏 JSON](samples-feasibility-3/)：Linkup 5 次真凭据（4 成功、1 日期校验失败）+ 1 假凭据；Firecrawl 5 + 1；You.com 4 + 1。共 **13 次 HTTP 200**。Linkup、You.com 各按标价估算 **$0.020**，Firecrawl 响应合计 **10 credits**。不是银行卡实扣；未查账户计划、余额、自动充值或账单，未耗尽额度验证。未开全文、生成答案、爬取、AI 清洗、重试、翻页或压测。
- 三家均 POST JSON。`web` / `repeat` 完全同参：`嫦娥六号 月背样品 返回地球`，取 5；`window` 再限 2024-06-25 至 26 日和六个域，Linkup、Firecrawl 同时排除 `finance.people.com.cn`。`bad` 各用一次无效凭据。另有单日、单边和新闻对照。时间为本机请求到读完响应；相邻复查可能命中缓存，不能推断 SLA 或长期排序。中文样本只证明可检索，不代表中文总体召回率。
- 每份保留 UTC、端点、无凭据参数、HTTP、耗时、解码后字节数和响应摘录。`root_fields` / `*_fields` / `fields` 是实际字段名，`response_selection` 是摘录；去除鉴权头、会话/请求 ID 值及结果 URL 查询串和片段。`url_sha256` 用于核对完整原 URL；`*_excerpt` 最多 115 个码点，`*_chars` 为截取前去首尾空白后的 Unicode 码点数，文中为最小 / 中位 / 最大。`echo_detected` 仅检查错误体是否含所用凭据原文。样本限本次内部分析，按需短留，不作公开数据集。
- 表中“原生”指有专门字段；“本地”指二次筛选或截断；“无”指没有等价能力，不改写查询冒充。设 `A/B` 为不含当日的 after/before，`L=A+1日`、`U=B−1日`。最终 `limit` 默认 5、1–50；上游单次候选 `N=min(limit,10)`，有本地淘汰条件时 `N=min(2×limit,10)`，不补页。域名按自身及子域本地复核、排除优先。新闻是额外能力，不是公共参数。

## 1. Linkup — 日期窗有用，域名必须复核

**接口。** [Search 参考](https://docs.linkup.so/pages/documentation/endpoints/search/reference.md) · [检索模式](https://docs.linkup.so/pages/documentation/endpoints/search/overview.md) · [域名过滤](https://docs.linkup.so/pages/documentation/tutorials/filtering.md)。`POST https://api.linkup.so/v1/search`，`Authorization: Bearer` 鉴权。[普通样本](samples-feasibility-3/linkup-web.json) 请求 `q`、`depth:"fast"`、`outputType:"searchResults"`、`maxResults:5`。返回 `results[]`，文本项 `type:"text"`，`name → title`、`url`、`content → snippet`、可选 `publishedAt → published_at`，另有 `favicon`。统一入口固定文本检索，不混图片或 `sourcedAnswer/structured`；不同形状留原生命令。

|字段|能力及建议映射|
|---|---|
|`--search`|原生 `q`，原词；原生命令 `--query` 也须改名。|
|`--limit`|原生 `maxResults=N`，1–20，默认 10；实测 5 和 2。|
|`--include_domains`|原生 `includeDomains`，最多 100 域 + 本地；不能只信上游。|
|`--exclude_domains`|原生 `excludeDomains`，文档未设数量上限，可与包含同传 + 本地。|
|`--snippet_max_chars`|本地截断 `content`；`maxTokensPerSnippet` 只是近似 token 预算，不等价。|
|`--after`|原生 `fromDate=L`（ISO 日）+ 本地验日；单下界据文档。|
|`--before`|原生 `toDate=U` + 本地验日；实测可单给上界。双边必须前者严格小于后者，单日另处理。|
|`--title_contains`|本地，查 `name`；注意真实标题有 `<br>`。|
|`--url_contains`|本地，查序列化 URL。|
|`--site_path`|原生 `includeDomains` 缩至该主机；本地精确主机与路径段。|
|`--max_per_host`|本地合榜后按完整主机限额。|
|新闻|无独立新闻类型；按时间或新闻站缩小范围不等于新闻榜。|

**实测。** 普通 / [复查](samples-feasibility-3/linkup-repeat.json) 为 11046 / 1367 ms，相隔约 35 秒，原 URL 同位 5/5。首轮标题、URL、内容均 5/5，日期 **0/5**。内容 465 / 753 / 838 字，能读到月地转移、返回过程，也混有嫦娥五号和后续综述。国家航天局占 3 条，同题跨主机转载不会被 URL 去重消掉。

- [双端与域名](samples-feasibility-3/linkup-window.json)：5 条均有 `YYYY-MM-DD`，25 日 4 条、26 日 1 条，两端均有命中，符合文档所述过滤时排掉未知日期。第 4 条 `news.fznews.com.cn` **不属于** `news.cn` 或其余五域；按 Platypus 主机规则只留 4/5。首条标题含换行标签，勿对全部渠道粗暴剥除尖括号文本。
- [同日](samples-feasibility-3/linkup-day.json) `fromDate=toDate=2024-06-25` → HTTP 400，`error.code=VALIDATION_ERROR`，`details[].field=fromDate`。[单上界并排除两域](samples-feasibility-3/linkup-before.json) 返回 2 条，日期为 25 日、12 日，未见被排主机。**单日建议**：规划时只发 `toDate=U`，本地严格留 `publishedAt=L=U`，无需先发必错请求。上述单上界实测用的是 26 日，若本地筛 25 日可留 1/2；不代表以 25 日为上界的实测结果。召回可能不足，不能补页。文档要求日期晚于 1970-01-01；超界不硬裁，单家预检报错、多家规划跳过。用 `validDay` 校验日期字符串，不加虚构时区。

**失败。** [假凭据](samples-feasibility-3/linkup-bad.json) HTTP 401，`{statusCode:401,error:{code:"UNAUTHORIZED",message:"Unauthorized action",details:[]}}`。与上述 400 均为 `http_error`。[错误表](https://docs.linkup.so/pages/documentation/platform/errors.md) 还把无结果列为可能的 400，不能将所有 400 改为空榜；200 显式 `error` 为 `upstream_error`，缺 `results[]` 为 `invalid_response`。不转发 `details` 或原文。

**额度与风险。** [计费](https://docs.linkup.so/pages/documentation/platform/pricing.md) · [速率](https://docs.linkup.so/pages/documentation/platform/rate-limits.md) · [条款 §§4、6.4](https://www.linkup.so/terms-of-use)。职业邮箱注册赠 $20，**符合资格**者每月补回 $20，非累加。`flash/fast/standard + searchResults` 每成功次 $0.005，约 4,000 次/月，`deep` $0.05；错误不扣。组织默认 10 QPS，预付余额耗尽和限速都可为 429，不能当成一定可重试。未确认本账号续赠。条款对 Open Web Content 未授再分发权，要求合法访问、限文本/数据挖掘目的和必要留存；Answers 另有限制，明确涉及竞争性包装。不能把原始来源列表和 Answers 混同，也不能据此认定转售 CLI 已获许可。对外包装前书面确认。

**落地。** 先供获准用户点名；核实月额度后可自选低频降级，勿让所有查询自动消耗。估算适配与注册 100–150 行、文档 40–65、测试 90–145；重点是同日、日期下限、域名漏出和 400 与空榜的区别。

## 2. Firecrawl — Instant 网页可用，新闻需单独解析

**接口。** [v2 Search 参考](https://docs.firecrawl.dev/api-reference/endpoint/search.md) · [搜索指南与计费](https://docs.firecrawl.dev/features/search.md)。`POST https://api.firecrawl.dev/v2/search`，`Authorization: Bearer` 鉴权。[普通样本](samples-feasibility-3/firecrawl-web.json) 传 `query`、`sources:["web"]`、`lane:"instant"`、`limit:5`，不传 `scrapeOptions`。成功有 `success:true`、`data.web[]`、`id`、`creditsUsed`、`lane`、`maxCredits`、`maxCreditsReached`；网页项 `title/url/description/position`，取 `description → snippet`。不将 `additionalResults` 等附加数据作独立投票。

|字段|能力及建议映射|
|---|---|
|`--search`|原生 `query`，最长 500 字符，超长预检，不静默截断。|
|`--limit`|原生 `limit=N`，1–100，默认 10，**每类源分别计数**。统一入口一次只选一类。|
|`--include_domains`|原生 `includeDomains` 主机数组 + 本地。|
|`--exclude_domains`|原生 `excludeDomains` + 本地。可排被包含父域的子域；精确重叠须先消解。|
|`--snippet_max_chars`|本地截断 `description` 或新闻 `snippet`；不为此开启抓取。|
|`--after`|原生 `date.from=L`，闭端点，可单边；网页只能下推。|
|`--before`|原生 `date.to=U`，闭端点，可单边或同日；无等价网页日期可供复核。|
|`--title_contains`|本地，查 `title`，注意占位标题。|
|`--url_contains`|本地，查序列化 URL。|
|`--site_path`|原生 `includeDomains` 缩至主机 + 本地精确主机、路径段。|
|`--max_per_host`|本地合榜后限制。|
|新闻|原生 `sources:["news"] → data.news[]`，取 `title/url/snippet/date/position`。仿 Brave 单选分支，不把两榜拼成一个排名。|

**实测。** 普通 / [复查](samples-feasibility-3/firecrawl-repeat.json) 9328 / 1321 ms，相隔约 24 秒，原 URL 同位 5/5。标题、URL、描述均 5/5，日期 **0/5**。描述 84 / 533 / 3480 字，既有新华社纪实，也有后续分发报道、分享提示和维基编辑链接等 Markdown 噪声。默认 1000 字会截断其中 1 条；长不代表开了全文。

- [日期 + 双域表](samples-feasibility-3/firecrawl-window.json) 10292 ms、HTTP 200，要求 5 条只回 1 条 `www.cnsa.gov.cn`，描述 83 字，仍无日期。参考页前文称域名两表互斥，但同页 OpenAPI、指南和本次成功请求均支持不同项同传；**完全重复**文档称会 400。建议先从包含中去掉已被排除覆盖的项，保留本地复核。`date` 与 `tbs` 互斥，亦拦截嵌套源里的冲突。日期按现有“只下推”策略记录 `providers.time`，不从摘要事件日猜 `published_at`；若必须逐条可验，应改选其他家。
- [新闻对照](samples-feasibility-3/firecrawl-news-control.json) `NASA`、3 条，`date` 为 16、9、7 小时前，片段 338、0、1989 字；[加排除 nasa.gov](samples-feasibility-3/firecrawl-news.json) 只回 1 条 `www.globe.gov`，标题 `Untitled`，日期和摘要为空，仍付 2 credits。两次不能证明因果，但不能承诺新闻质量或精确日期。相对时间只作上游原值展示，空串置 null；不要反算为确切 UTC 发布时间。

**失败。** [假凭据](samples-feasibility-3/firecrawl-bad.json) HTTP 401，`{success:false,error:"Unauthorized: Invalid token"}` → `http_error`。200 但 `success:false` 或显式错误为 `upstream_error`；成功标志或所选数组缺失为 `invalid_response`，不能因另一榜存在就视为成功。错误串不照抄。[官方错误表](https://docs.firecrawl.dev/api-reference/errors.md)。

**额度与风险。** [账单](https://docs.firecrawl.dev/billing.md) · [限速](https://docs.firecrawl.dev/rate-limits.md) · [条款 §§5.d、9–10](https://www.firecrawl.dev/terms-of-service)。免费每月 1,000 credits，不结转。Instant 普通搜索每 10 条向上取整收 2，1–10 条同价，本次五次均报 2；约 500 次/月仅在不共享消耗时成立。Ultra 搜索本身可至 20，`scrapeOptions` 另按页计费，不能用 `limit` 代替开关。免费无卡或按量未启用自动补额且余额用完 → 402；启用后可自动扣卡（按量 $2/千 credits，$5 一档，有月限额设置），付费订阅另有超额缓冲。免费/按量 `/search` **每团队 10 次/分钟**，超限 429；不是 10 QPS。商业用途须有明确授权，另核[第三方数据条款](https://www.firecrawl.dev/terms/third-party-data)。

**落地。** 点名网页 RRF 时锁 Instant 和单源；昂贵模式仅原生显式启用。若每天 20 次 `all`，30 天单此渠道约需 1,200 credits，已超免费额；优先级还可能因少量弱结果提前停止。估算适配与注册 120–180 行、文档 45–70、测试 105–170，重点覆盖两榜、域名重叠、嵌套冲突、计费开关和 `success:false`。

## 3. You.com — 选 POST，先显式单家

**接口。** [Web Search](https://you.com/docs/guides/search.md) · [OpenAPI](https://you.com/docs/openapi/web-search.json) · [过滤参数](https://you.com/docs/guides/search/request-controls.md) · [新闻](https://you.com/docs/guides/search/live-news.md)。`POST https://ydc-index.io/v1/search`，`X-API-Key` 请求头。[普通样本](samples-feasibility-3/you-web.json) 仅传 `query`、`count:5`，不启用 `extraction`、`knowledge`。GET 仍可用，但新能力转向 POST，后者直接传数组。实返 `results.web[]` 和 `metadata.{query,search_uuid,latency}`。从每项取 `title/url`、`snippets[]` 去空以 ` … ` 拼接，缺则退 `description`，可选 `page_age → published_at`。不消费额外卡片或图片字段。

|字段|能力及建议映射|
|---|---|
|`--search`|原生 `query`，不自动拼接搜索运算符。|
|`--limit`|原生 `count=N`，普通 1–100，默认 10，实测 5 和 2；用 highlights 时另限 50。|
|`--include_domains`|原生 `include_domains` 数组，最多 500 + 本地。|
|`--exclude_domains`|原生 `exclude_domains` 数组，最多 5000 + 本地。与包含互斥，组合时只下推包含，排除本地做。|
|`--snippet_max_chars`|本地拼接后按码点截断；高亮 token 参数不等价。|
|`--after`|双边原生 `freshness:"LtoU"` + 本地复核；仅下界无原生开放区间，本地 `>A`。|
|`--before`|双边同上，支持 L=U；仅上界本地 `<B`，不补虚构起点。|
|`--title_contains`|本地，查 `title`，被上游省略的尾部无法恢复。|
|`--url_contains`|本地，查序列化 URL。|
|`--site_path`|原生 `include_domains` 先收窄主机，再本地精确主机、路径段；排除本地做。|
|`--max_per_host`|本地合榜后限制。|
|新闻|原生按意图将新闻混排至 `results.web`；**无**保证只返回新闻的类型开关，不依赖旧式独立 `results.news`。|

**实测。** 普通 / [复查](samples-feasibility-3/you-repeat.json) 7781 / 1245 ms，相隔约 15 秒，原 URL 同位 5/5。标题、URL、描述和片段均 5/5，日期 **3/5**。每条 2–4 段，拼接 424 / 534 / 933 字，`description` 仅 62 / 103 / 166 字。中文片段比描述更完整，能看到发射、轨道修正和着陆过程；标题多处省略，结果含后续科研报道。

- [双边 + 包含](samples-feasibility-3/you-window.json) 5 条均为指定域及子域，25 日 3 条、26 日 2 条；前两条不同主机同题。[单日 + 排除](samples-feasibility-3/you-day.json) `2024-06-25to2024-06-25` 返回 2 条，均未落在两个排除域，`page_age` 均为 25 日，但首条报纸标题和路径显示 26 日。时间字段只能按上游标注理解，不能当作已经核实的首发日。
- 文档称查询含时间词时取较宽的时间范围；要守住公共边界，建议双边也复核。样本 `2024-06-26T09:56:00` 等**无时区**，直接用现有 `utcDay` 会全被视为未知。建议单独校验日期和时分秒后按原日历日比较，明确非 UTC；有时区才转 UTC，缺失/不可解析记 `unknown_date`，越界 `outside_dates`。单边只能在有限候选上筛，不声称等价召回；若要求严格 UTC，不把无时区值默认为 UTC。

**失败。** [假凭据](samples-feasibility-3/you-bad.json) 实测 HTTP **403**，`{message:"Forbidden"}` → `http_error`，不是必然 401。[错误表](https://you.com/docs/using-the-api/error-code-reference.md) 还列出 `401 detail`、权限 403、包含和排除同传 422；不凭 403 判定唯一原因。200 显式业务错误为 `upstream_error`，缺 `results.web[]` 为 `invalid_response`。不回传动态消息和元数据中的查询或追踪 ID。

**额度。** [计费](https://you.com/docs/administration/billing.md) · [限速](https://you.com/docs/rate-limits.md) · [按 key 限额](https://you.com/docs/administration/api-keys.md)。新户 $10，验证另加 $90，各自发放后 90 天失效，**不是月赠**。普通搜索 $5/千次，约 2,000 次，验证后共约 20,000 次；实时抓取全文另付 $1/千页。自助 `/v1/search` 默认 10 次/秒。余额耗尽 402；有默认支付方式且启用 Auto Top-Up 可自动扣卡，充值阈值不是总预算。单 key 账期上限默认未设，触顶 429 `spend_cap_exceeded`，与短期限速 429 不同，前者不应重试。建议单独配置硬限额后再考虑点名融合，不能把临时赠金当 `all` 或长期兜底资源。

**许可与工程。** [Search AUP §§3、9–10](https://you.com/aup) · [平台 MSA §§3.3–3.6](https://45321510.fs1.hubspotusercontent-na1.net/hubfs/45321510/Legal/You.com%20MSA%20%28Online%29%20%28December%202025%29.pdf)。API 授权调用不等于任意收集或转售；未经书面许可不得提供独立转售服务、开发实质类似或竞争产品；不沉淀大批可复用内容、独立数据集或训练集。须保留来源链接及归因，特别检查 RRF 选用其他家的展示字段、`--ai` 清洗可能丢引用；做不到时先禁用相关组合。AUP 要求指数退避和缓存，宜在调用方短时合并重复请求、跨调用冷却，避免永久存储。估算适配与注册 105–165 行、文档 45–70、测试 100–165；重点覆盖域表互斥、缺时间/无时区、混排和片段回退。

## 4. Platypus 共用接入点与验收门槛

1. **先拆名单，再注册。** `src/index.ts` 的 `providers`、`requiredProviderConfig` 管原生命令及 `list`；`src/search/options.ts` 的 `candidates` 同时被 `Provider`、名称校验、`all` 和省略渠道的优先级使用。只加前者不能统一点名，直接加后者会让已配置的 key 被默认调用。应拆为“可单选、可点名融合、默认融合、默认优先级”，后两者先保持现有六家；名单未拆前宁可只开放原生命令。`PLATYPUS_PRIORITY`、`PLATYPUS_RRF_COEFFICIENTS` 只接受正数，缺项默认 1，前者同权随机，后者只影响分数，都不是禁用机制。
2. **请求与出榜。** 参照 `providers/exa.ts` 的 `BuildRequest`，三家分别用 `linkup/firecrawl/you` 对应现有同名大写配置前缀。更新 `search/adapters.ts` 的请求表、`plan.ts` 的查询/数量/日期和域名分支，避免误发默认 `max_results`。仅单家透传，除同名冲突外预检语义冲突，如 `date` 与 `tbs`、包含与 `boost_domains`；锁定会改变响应或成本的公共路线。`results.ts` 的 `rows/fields/reject` 分别拆包、归一、复核。当前仅 AnySearch 本地验日及因此倍取；新增 Linkup、You.com 的本地判日需同步扩展倍取和时间说明。Firecrawl 只下推，不因无日期一刀切空榜。
3. **一次请求、一家一票。** 先验 URL 和筛选，再同家去重，票为 `系数/(60+原数组位次)`，不因过滤重排；合榜后限主机。实测三家普通榜都有国家航天局同一任务页面，位次分别 2、2、5；同 URL 能合票，同题异址仍占名额。`run.ts` 并发等待最慢一家，优先级仅失败或跳过才继续，**合法空数组或后筛全空也是成功**。保留 `shortfall`，不放宽最终条件、不补页；单家默认 30 秒，超时不代表厂商一定没计费。
4. **错误与脱敏。** 沿用 `failures[] = {provider,kind,http_status,reason}` 的逐项结构；无响应时状态 null。非 200 含 3xx（不跟随）、401/403/402/422/429/5xx → `http_error`；构造失败 `request_error`，连接/DNS/TLS `network_error`，请求或读体超时 `timeout`，200 非 JSON `invalid_json`，业务失败 `upstream_error`，结构错或全部 URL 非法 `invalid_response`。未配置、未轮到、规划失败分别到 `skipped[]` 的 `not_configured/not_needed/plan_failed`，显式单家参数冲突预检报错。三次假凭据均未见原值回显，但**都需要防泄漏**：建议仿 Keenable 非 200 取消正文，只保留状态，确需区分限额时经限长解析只取固定白名单错误码；不直接用原生 `providers/request.ts` 的 `requestJson` 拼原文抛错。不得向 stderr、AI 或诊断文件传原始错误体、请求头或凭据。
5. **回归与上线。** `search/search.test.ts` 覆盖显式单家、点名多家、`all` 与省略渠道的实际出站集合，尤其三家都有配置仍不默认请求；验证每家至多一次、合法空榜与缺数组、日期边界、冲突、付费字段、错误回显和部分失败。同步 `SKILL.md`、`references/{config,search}.md` 和各渠道 `common.md/advanced.md`。授权、账期预算、跨调用冷却和来源展示满足后，再单独决定是否扩大范围；本轮不改默认策略。
