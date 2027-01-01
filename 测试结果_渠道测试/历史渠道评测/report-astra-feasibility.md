<!--
doc-meta
类别: 测试结果_渠道测试 / 历史渠道评测
原始路径: git 42ee070^:docs/research/report-astra-feasibility.md（原仓库路径，2026-12-27 随 42ee070 删除）
日期: 2026-12-25
方案相关性: 与方案无关（新增渠道可行性调查）
备注: 历史归档（来自 42ee070^）；正文未改动
-->
# Platypus 新增搜索渠道可行性调查

2026-12-25 · 以当前 `platypus/source-code/src/`、官方文档和本机实测为准。仅调查，未改 Platypus、账号配置或付费资源。

|渠道|可否接入|建议调用形式|主要坑|粗估工作量¹|
|---|---|---|---|---|
|LangSearch|**可，建议第一个做**|显式单家、点名 RRF；验证日额和日期策略后可放优先级末档；先不进 `all`|中文片段较完整，但按 token 消耗；指定一天仍可能全无日期，严筛后会空榜|中小，约 225–350 行，1–2 人日|
|TinyFish / TinySearch|**技术可，先确认用途许可**|个人/内部获准场景先单家，适合点名 RRF；明确额度后可试 `all`，优先级先低档|有新闻和双端日期，无条数参数；日期混合格式，免费额度口径冲突；禁止用服务或输出来开发竞品|中小，约 250–390 行，1–2 人日|
|Parallel Search v1|**可，须控费、核准用途**|仅显式单家，明确选 `fast`；不默认加入 `all` 或优先级|绑卡超额按量扣费，省略模式更贵；只有发布日期下界；嵌套参数冲突和竞品限制|中，约 270–420 行，1.5–2.5 人日|
|Bright Data SERP|**有现成 zone，但暂缓常规接入**|若必须取 Google 排名，仅显式单家试验 `parsed_light`；不进 `all` 或优先级|9 次真实 SERP 均 HTTP 200，仅 2 次有自然结果数组，各仅 4 条绝对链接；余额读取被拒，超额不停|中大，Google 单引擎约 350–560 行，2–4 人日|

¹ 含原生 adapter、统一映射与注册、references 和测试，不含公用候选拆分、预算服务、法律确认及长期稳定性验证。具体分项见各节。**四家本轮都不宜直接并入当前共享的默认六家列表**。先拆开“可点名”与“默认会请求”，否则仅注册新名字也可能意外花钱。若主要需求是中文新闻，在许可明确后优先 TinySearch；若要覆盖长片段和日期区间，先做 LangSearch，但须接受有时筛完无结果。

### 证据和统计口径

- [26 份脱敏样本](samples-feasibility/)：TinyFish 6 真搜 + 1 假凭据，LangSearch 4 + 1，Parallel **1 + 1**，Bright Data 9 + 1，另 2 次只读管理查询。无自动重试、补页、抓取落地页、AI 清洗或压测。Parallel 成功响应计 1 个搜索单位，按价目约 **$0.001**，不是实扣账单；未查卡或账单。Bright Data 未创建或更改 zone，也未提权。
- 统一中文词为“嫦娥六号 月背样品 返回地球”；Bright Data 英文对照为 `python tutorial`。`web` 和 `repeat` 同参比较原 URL 和位置，间隔约半分钟，可能命中缓存；不是长期稳定性或质量榜。时延为本机单请求到读完正文，含联网开销；片段长度为未截断 Unicode 码点数，按最小 / 中位 / 最大报告。
- 每份 JSON 含 UTC、端点、无凭据参数、HTTP、耗时、字节数及响应选段；`root_fields` 是原始顶层字段名，`response_selection` 是摘录而非完整响应。未保留鉴权头、请求/会话 ID 值、代理响应头或跳转参数；`fields`、`*_fields`、`body_type`、`html` 等是采样说明，不是上游必返字段。Bright Data 字符串内层 JSON 已解开供检查。仅作内部诊断，不作为可再分发的数据集。
- 表中“原生”指有专门字段；“本地”需统一层实现或复用；“无”指未见等价接口，不以拼关键词冒充。`A/B` 是用户排除当日的 after/before，`L=A+1 日`，`U=B−1 日`；`N` 是单次候选目标，普通 `min(limit,10)`、有本地淘汰条件 `min(2×limit,10)`，最终 `limit` 默认 5、允许 1–50。域名始终在本地复核自身及子域，排除优先；路径精确主机、按路径段匹配。新闻是额外能力，不是第十二个公共参数。

## 1. LangSearch — 推荐先验证接入

**接口。** [Web Search API](https://docs.langsearch.com/api/web-search-api.md) · [结果与筛选](https://docs.langsearch.com/reference/search-api-guide.md)。`POST https://api.langsearch.com/v1/web-search`，`Authorization: Bearer` 鉴权，JSON。最小请求为 `query`；[实测](samples-feasibility/langsearch-web.json) 另传 `count:5`。成功为 `code:200`、`msg:null`、`log_id`、`data.webPages.value[]`、`usage.{input_tokens,output_tokens}`。逐项读 `name → title`、`url`、`snippet`、`datePublished → published_at`。不默认启用 `contents.text`（`text` 取代 snippet）或 `contents.highlights`（额外计量）；单选透传改变内容后须处理 `text` 和 `highlights[]`。

|字段|能力及建议映射|
|---|---|
|`--search`|原生 `query`，原词。|
|`--limit`|原生 `count=N`，1–50，默认 10，不保证给满；实测 5 和 2。|
|`--include_domains`|原生 `includeDomains` 字符串数组 + 本地。|
|`--exclude_domains`|原生 `excludeDomains` 数组，可同传 + 本地。|
|`--snippet_max_chars`|本地逐条截断。`contents.text.maxCharacters` 限全文而非普通摘要，不能等价替换。|
|`--after`|双端原生 `freshness:"L..U"` 含两端，L=U 可传单日；单下界本地按 UTC 日 `>A`。|
|`--before`|双端同上；单上界本地 `<B`。没有文档化的开放端点，单日不是“从这天起”。|
|`--title_contains`|本地，查 `name`。|
|`--url_contains`|本地，查序列化 URL。|
|`--site_path`|原生先用 `includeDomains` 缩至主机，本地精确主机和路径。|
|`--max_per_host`|本地合榜后限额。|
|新闻|无专用新闻榜；`oneDay/oneWeek/oneMonth/oneYear` 是新鲜度，不是新闻类型。|

**实测。** 普通和[复查](samples-feasibility/langsearch-repeat.json) 3195 / 2090 ms，标题、URL、摘要、带时区发布日期均 5/5，同位置 URL 5/5。摘要 312 / 386 / 837 字，能读到着陆时间、地点和背景，也混入后续研究、分发消息，不能把事件日当页面发布日期。普通一次 18 + 3044 = 3062 tokens，CLI 事后截断不能退还额度。

- [双端 + 域名](samples-feasibility/langsearch-window.json)：`2024-06-25..2024-06-26`，包含四域排除一域，5 条主机均在范围内，但只有 2 条有日期，分别落两端；3 条为 null，其中两条 URL 路径含 `202507`，不能凭路径补日期。[单日 + 排除](samples-feasibility/langsearch-day.json)：`count:2`，两条日期均 null，且不同站标题相同。
- **建议双端也复核**：指定时间时按 `datePublished` 严格比 UTC 日，缺失记 `unknown_date`，双端本样本保留 2/5、单日 0/2。比当前部分渠道“只下推”更保守，须在文档注明；如果维持只下推，则不可承诺逐条日期。单边不虚构 1970 或今天为另一端。日期查询在优先级里尤其容易空榜截停，初期不要首选。

**失败。** [假凭据](samples-feasibility/langsearch-bad.json) HTTP 401，`{log_id,code:"401",message:"Invalid API KEY"}`，是 `http_error`，注意错误码为字符串、字段是 `message` 而成功用 `msg`。200 显式非成功业务码判 `upstream_error`，缺成功结构或缺 `value` 数组为 `invalid_response`；合法 `[]` 成功。未见凭据回显，但动态消息不可假设安全，不返回正文或 log_id 原值。

**额度、条款与工程。** [定价](https://langsearch.com/pricing) · [限额](https://docs.langsearch.com/limits/api-limits.md) · [条款 §§3–5](https://langsearch.com/terms-of-service)。免费计划 $0，账号各 key/MCP 共用，按查询 + 返回文本/摘要/高亮计 token，标题、URL、日期不计。新号 5 RPS，另有并发、TPM、TPD；实际日 token 数需看面板，无独立每日请求数。429 拒绝，日额耗尽等 UTC 00:00；无证据表明免费超额自动转付费。4 次真搜均成功，合计 10,397 tokens；免费服务不保证连续提供，条款禁止 scraping/mining/harvesting，不把调用权或结果库打包转售。建议点名融合，默认并发会持续消耗日额；核对日额再放降级后段。估算适配与注册 95–145 行、文档 40–65、测试 90–140；覆盖业务码类型、空榜、单边、缺日期、全文替代摘要。

## 2. TinyFish — 使用 TinySearch，不跑浏览器 Agent

**接口。** [Search 参考](https://docs.tinyfish.ai/tinysearch/api/search.md) · [日期窗口](https://docs.tinyfish.ai/tinysearch/how-to/date-window.md) · [错误](https://docs.tinyfish.ai/tinysearch/reference.md)。`GET https://api.search.tinyfish.ai/`，`X-API-Key` 头；参数 URL 编码，不追加 `/search`。中文[普通请求](samples-feasibility/tinyfish-web.json) 传 `query`、`language=zh&location=CN`，不指定两者时文档默认 US/en。返回 `{query,total_results,page,results:[{position,site_name,title,url,snippet,date?}]}`。不要默认 `fetch` 联抓全文；`purpose`、`domain_type`、语言、地区留给单家。

|字段|能力及建议映射|
|---|---|
|`--search`|原生 `query`，最多 2000 字符。|
|`--limit`|本地。只有 `page=0..10` 分页，无文档化条数参数；[传 `limit=2`](samples-feasibility/tinyfish-limit.json) 仍给 10。只取第一页，先过滤再按最终 limit 截。|
|`--include_domains`|原生同名，数组转逗号串 + 本地。|
|`--exclude_domains`|原生同名，逗号串 + 本地；两串合计最多 1000 字符，超限退回全本地并标明，不截断域名。|
|`--snippet_max_chars`|本地，逐条按码点。|
|`--after`|原生 `after_date=L`，支持单边；样本表现为含当日。|
|`--before`|原生 `before_date=U`，支持单边；样本表现为含当日。与 `recency_minutes` 互斥。|
|`--title_contains`|本地，查 `title`。|
|`--url_contains`|本地，查 `url`。|
|`--site_path`|主机可下推 `include_domains`，精确主机和路径本地。|
|`--max_per_host`|本地合榜。|
|新闻|原生 `domain_type=news`；另有 `research_paper`，仅 `pub_year_min/max`，不能冒充日精度；当与公共日期冲突应预检拒绝。|

**实测。** 普通与[同参复查](samples-feasibility/tinyfish-repeat.json) 1666 / 588 ms，URL 同位 10/10，标题、链接、摘要均齐，片段 54 / 109.5 / 197 字，简繁都有，新华社、人民网和百科并存；有些是图注、摘句。日期 9/10，5 条 ISO UTC、4 条中文日期，1 条缺失。不能直接套 AnySearch 的带时区校验。

- [双端 + 两组域名](samples-feasibility/tinyfish-window.json) 传 2024-06-25 至 26，10 条均在允许域或子域，两个日期均出现；[上下界同为 25 日](samples-feasibility/tinyfish-day.json) 10/10 均为当日 UTC，支持按闭区间映射，仍不证明所有时区一致。单日中也有跳转提示页，不宜仅以命中数量判质量。排除测例中未出现设为排除的三域。默认建议沿用原生下推，保留 `date` 原值，不从中文相对时间推算发布日期。
- [新闻](samples-feasibility/tinyfish-news.json) 2356 ms，10/10 带 `publisher` 和 `date`，有一条“6天前”；片段 15 / 164.5 / 196 字，多为近期展览、研究进展，不是着陆当天报道。6 次真搜均有结果，588–3621 ms，单次快不代表稳定低延迟。

**失败。** [假凭据](samples-feasibility/tinyfish-bad.json) HTTP 401，`{error:{code:"INVALID_API_KEY",message:"Invalid or expired API key"},request_id}` → `http_error`。未见回显；错误详情可能含输入，建议不读错误正文，安全请求标识仅从头取。200 顶层 `error` 为 `upstream_error`，缺 `results[]` 为 `invalid_response`，单项 `fetch_error` 不应否决整榜。

**额度、条款与工程。** [价格及 FAQ](https://www.tinyfish.ai/pricing) · [Limits](https://docs.tinyfish.ai/account-billing/limits.md) · [条款 License Grant / Restrictions (h) / Customer Data](https://www.tinyfish.ai/terms)。Hobby 标 **500 次/小时、30 次/分钟**，实测响应头 limit=30；同页和 Limits 又写每日额度、UTC 00:00 重置，不能据小时数承诺每天 12,000 次。Hobby 超限 429，即使钱包有钱也不自动转付费。主动切 Builder 后 150 次/分钟、从首笔 $0.005/搜，余额不足 402；付费 FastPass 也有超量计费。本轮未查钱包、未切计划。先按账号面板确认再开默认并发。

仅授权个人/内部业务使用，不得转售、转授权，且明确禁止以服务或 Outputs 开发、训练、改进竞争产品。即使是聚合 CLI，也应先判断用途；对外搜索服务须先取得明确授权。条款还涉及输入输出用于改进和训练，勿送敏感查询。适配与注册 105–165 行、文档 45–75、测试 100–150；重点是根路径 GET、域名串编码、无条数参数、闭区间、新闻与论文互斥。

## 3. Parallel — 一次真实 Search v1 验证，付费只显式启用

**接口。** [v1 Web](https://docs.parallel.ai/api-reference/search/web.md) · [高级设置](https://docs.parallel.ai/search/advanced-search-settings.md) · [来源策略](https://docs.parallel.ai/resources/source-policy.md)。`POST https://api.parallel.ai/v1/search`，`x-api-key` 头，JSON。不要混用旧版 v1beta。唯一一次[真实请求及返回](samples-feasibility/parallel-web.json)：

```json
{
  "search_queries": ["嫦娥六号 月背样品 返回地球"],
  "mode": "fast",
  "max_chars_total": 3000,
  "advanced_settings": {
    "max_results": 5,
    "source_policy": {"after_date":"2024-06-25","exclude_domains":["wikipedia.org","baidu.com"]}
  }
}
```

顶层 `search_id/results/warnings/usage/metadata/session_id`。每条 `url`、可空 `title`、可空的估计 `publish_date` 和 Markdown `excerpts[]`。用非空片段按原顺序拼接为 snippet，无片段给 null；不用模型生成补齐。下表 `AS` = `advanced_settings`、`SP` = `AS.source_policy`。

|字段|能力及建议映射|
|---|---|
|`--search`|原生 `search_queries:[原词]`，至少一项。`objective` 可选，勿把同一串复制两遍；原生命令 `--query` 也需转数组。|
|`--limit`|原生 `AS.max_results=N`，正整数，默认 10，公开模式目前最多 20，超出会压到 20 并警告；统一模式不超过 10。|
|`--include_domains`|原生 `SP.include_domains` + 本地。|
|`--exclude_domains`|原生 `SP.exclude_domains` + 本地，两表合计上限 200。|
|`--snippet_max_chars`|逐条本地；顶层 `max_chars_total` 只限整次总量，可做软预算，不等价。v1 标 `AS.excerpt_settings` 弃用且忽略。|
|`--after`|原生 `SP.after_date=L`，含下界；建议有日期要求时本地复核并剔除未知。|
|`--before`|本地按有效 `publish_date` 比较 `<B`，没有普通发布日期上界。`AS.fetch_policy.as_of` 是另需权限的页面快照截止，不是发布日期。|
|`--title_contains`|本地，缺标题不命中。|
|`--url_contains`|本地。|
|`--site_path`|`fast/basic/advanced` 原生支持 `SP.include_domains` 中的域名/路径前缀，再本地核准精确主机、大小写和段界；`turbo` 只能先缩主机。|
|`--max_per_host`|本地合榜。|
|新闻|Web v1 无新闻类型开关；日期或媒体域名只能近似缩小范围。|

**实测。** 853 ms，5 条不同绝对 URL，标题及摘录均 5/5，`publish_date` 4/5，其中三条恰在下界，另一条为 6 月 28 日，一条 null；未命中排除域。若严格复核下界仅留 4 条。每条 1 段，481 / 551 / 800 字，合计 2954 字。首条是英文政府网，其余有央视、国家空间科学数据中心、国家航天局等中文来源，既有返回时间，也有样品交接细节，但夹有链接、图片说明和空白，同一主机占两席。`warnings:null`，`usage` 显示 `sku_search` 数量 1。**未为测排序再次付费**：可按数组顺序投票，不知道跨请求稳定性。[官方状态页](https://status.parallel.ai/) 调查时显示 fully operational，不能代替长期延迟数据。

**失败。** [假凭据](samples-feasibility/parallel-bad.json) HTTP 401，`{code:16,message:"Invalid API key (C.1)"}`，而文档 422 为 `{type:"error",error:{ref_id,message}}`；两者先按 HTTP 归 `http_error`。未观察到回显，但校验消息可能带输入，禁用错误正文输出。200 明示错误走 `upstream_error`，无 `results[]` 走 `invalid_response`，仅 warnings 不能判失败。

**额度、条款与工程。** [Build](https://parallel.ai/pricing) · [计价](https://docs.parallel.ai/getting-started/pricing.md) · [模式](https://docs.parallel.ai/search/modes.md) · [限速](https://docs.parallel.ai/getting-started/rate-limits.md) · [客户条款 §2(b)/(c)](https://parallel.ai/customer-terms)。绑卡 Build 每月 $5，注册最高 $80 不计入固定预算；免额用完继续按量收费，不能当硬停。Search 默认 600 次/分钟，与费用独立。前 10 条内 `fast/turbo` 每千次 $1，`basic/advanced` 每千次 $5，每超出 10 条的额外结果 $0.001/条；若独占 $5 约 5000 / 1000 次。**不传 mode 默认 advanced**，官方参考约 3 s，fast 约 700 ms。`turbo` 限英、日查询；中文 fast 本次可用但非中文限定，官方更广多语建议 basic/advanced，不能静默升级。不要默认打开 live fetch。

条款允许按约集成进客户应用，但另限制竞品用途、转售/分发、建库、数据经纪与合成训练数据；对外提供聚合搜索须先确认授权边界。只给显式单家，预算不足时不发，超时不补。适配与注册 120–190 行、文档 50–80、测试 100–150。现有顶层冲突检查会拦截整块 `advanced_settings`；可先整块保留，若要透传嵌套专属项，须逐叶检查冲突，不让其覆盖数量、来源或日期。

## 4. Bright Data — zone 可见，HTTP 200 不能证明 SERP 可用

**账号只读检查。** 使用 Bearer 鉴权，[GET `/zone/get_all_zones`](https://docs.brightdata.com/api-reference/account-management-api/get-all-zones.md) [返回 200](samples-feasibility/brightdata-zones.json)，当前凭据可见 **1 个 `serp_api1`，`type=serp`，`status=active`**。无需新建。另查 [GET `/trials/free_tier`](https://docs.brightdata.com/api-reference/account-management-api/Get_free_tier_credits.md) [返回 403](samples-feasibility/brightdata-credits.json)，正文指权限不足，**不是余额为零，也不能据此确认本月余量或实际扣费**。两个管理端点均在 `https://api.brightdata.com`；不扩大令牌权限，后续由账户持有人在面板核对。

**同步接口。** [SERP API](https://docs.brightdata.com/api-reference/rest-api/serp/serp-api.md) · [引擎与示例](https://docs.brightdata.com/products/serp-api/introduction.md) · [解析格式](https://docs.brightdata.com/products/serp-api/parsed-json-results.md) · [覆盖选项](https://docs.brightdata.com/products/serp-api/features.md)。`POST https://ub.api.brightdata.com/request`，`Authorization: Bearer`，JSON。实测能出榜的形式如下（`q` 需 URL 编码）：

```json
{"zone":"serp_api1","format":"raw","data_format":"parsed_light","url":"https://www.google.com/search?q=python+tutorial&hl=en&gl=us"}
```

**分清外层和目标内容。** `format:"raw"` 可直返已解析 JSON，并非必为 HTML；`format:"json"` 实测是 `{status_code,headers,body}`，`body` 是字符串，需再解一次并检查内层状态。目标侧可用 `brd_json=1` 请求全解析，或用上例轻解析。不要只设置外层 `json` 就假设有 `organic`。全解析文档明确 Google/Bing；引擎支持表含百度，不代表支持其结构化解析。以下是本次实际表现，并非断言某引擎永久不可用。

|引擎与请求|HTTP 200 实际结果|对接判断|
|---|---|---|
|Google 全解析，[中文](samples-feasibility/brightdata-google.json) / [同参](samples-feasibility/brightdata-repeat.json) / [英文外层 JSON](samples-feasibility/brightdata-google-en.json)|中文 `general,input`，复查 0 字节；英文内层 200 仍仅 `general,input`|都不能当正常空榜。|
|Google 轻解析，[英文](samples-feasibility/brightdata-light.json) / [同参](samples-feasibility/brightdata-light-repeat.json) / [中文](samples-feasibility/brightdata-light-zh.json)|2800 / 2660 / 2456 ms；依次 8 条、0 字节、8 条；中英文各 4 条是 `/goto?…` 相对跳转|唯一出榜路径，复查失败，不能比较排名。格式、地区和查询也有差别，无法单独归因。|
|Bing 全解析，[中文](samples-feasibility/brightdata-bing.json) / [英文](samples-feasibility/brightdata-bing-en.json)|分别直返和内层都只有 `general`，无 `organic`|文档有解析，当前未跑通，不注册为备用。|
|Baidu，[中文 `wd` + `brd_json=1`](samples-feasibility/brightdata-baidu.json)|`text/plain` 28 字节，非 JSON、未检出 HTML 页，未保留正文|不能证明有自然结果，更不能复用 Google 解析器。暂不接；原始 HTML 若可得仍需独立模板维护。|

|字段|能力及建议映射（以 Google 为主）|
|---|---|
|`--search`|原生目标 URL 的 `q`，Google/Bing `/search`；百度 `/s?wd=…` 只作探测。限定引擎和路径，不允许任意目标 URL 覆盖。|
|`--limit`|本地。[Google `num`](https://docs.brightdata.com/products/serp-api/query-parameters/google.md) 自 2025-09-11 弃用，[Bing `count`](https://docs.brightdata.com/products/serp-api/query-parameters/bing.md) 也标弃用；轻解析取前约 10 个自然结果，不保证 10。|
|`--include_domains`|本地，依有效绝对链接核验；不拼 `site:`。|
|`--exclude_domains`|本地，不拼 `-site:`。|
|`--snippet_max_chars`|本地截断 `description`。|
|`--after`|理论可本地比可靠绝对日期；**实测 light 无可用独立日期，不支持可靠下界**。|
|`--before`|同上，不支持可靠上界。Google `tbs=qdr:…` 为相对窗口，未证实等价绝对范围；`general.timestamp` 是请求时间。|
|`--title_contains`|本地 `title`。|
|`--url_contains`|本地 `link → url`，先验绝对 HTTP(S)。|
|`--site_path`|本地精确主机与路径。|
|`--max_per_host`|本地合榜。|
|新闻|Google 原生 `tbm=nws`，仅文档确认，新闻榜须另验结构；轻解析 `top_stories` 不当自然榜合票。其他引擎未验证。|

**字段与解析成本。** 两次有榜均 `organic[]`，8/8 有 `title/link/description`，无独立发布日期。中英文片段分别 72 / 92.5 / 97、120 / 135 / 159 字，适合发现网页，可能有日期前缀、截断、视频结果，不从描述猜日期。中文有中科院、航天局，也有视频；中文 `global_rank` 为 1、2、3、8、9、10、11、12，混有其他模块，应按原 organic 数组位置投票，不使用跨模块名次。两榜各丢 4 个相对跳转，不解码、不跟踪、不以 Google 主机冒充目标。能稳定拿到轻解析时只需 JSON 层和字段转换，无需 HTML 解析；否则不宜在无第三方运行时依赖的 CLI 中维护多引擎 HTML 解析。日期条件建议显式单选预检拒绝，不能静默忽略；以后若开放默认候选须先能按能力跳过。

**失败。** [假凭据](samples-feasibility/brightdata-bad.json) HTTP 401，`text/html`，实际短文本 `Invalid credentials`；管理接口 403 也为文本，均 `http_error`。200 空体/纯文本 → `invalid_json`；200 只有元数据、约定内层不可解析或全无有效 URL → `invalid_response`；外 200 内明确错误状态 → `upstream_error`，保留外层 HTTP 200。错误及成功包装都可能携带代理头、标识和跳转查询；不记录原头、不直接透出包装或错误正文。9 次真搜 1041–3500 ms，**2/9** 有自然榜，两次同参复查均未取得可比榜单；[产品状态页](https://brightdata.com/network-status) 不能替代结果结构检查。

**额度、条款与工程。** [免费池](https://docs.brightdata.com/general/account/billing-and-pricing/free-tier.md) · [限速](https://docs.brightdata.com/general/usage-monitoring/serp-rate-limit.md) · [SERP 价格](https://brightdata.com/products/serp-api) · [协议 §3](https://brightdata.com/license) · [AUP](https://brightdata.com/acceptable-use-policy)。新账号每月 1 日续 5000 共享点，SERP 1 点/请求；未充值默认 1000 次/分钟，超限 429，以 zone 面板为准。超额转预付钱包 PAYG，公开价 $1.50/千次；无余额可能负账后停用，开自动充值还会扣款，不是免费硬停。协议区分 Proxy Services 转售需书面授权和 Data Services 不得为同类/竞争产品分发、出售数据；具体 SERP 订单归类须确认。只用自有配置、公开目标，勿转售代理或搜索数据。

Google 单引擎适配、zone 校验与注册 155–250 行、文档 55–90、测试 140–220。用显式 zone 配置，不把本次名称写死，不在搜索时列举/创建 zone。重点覆盖二次 JSON、内外状态、空体、仅元数据、相对链接与筛后原位次。未解决复查失败和超额止损前不建议上线。

## 5. 对 Platypus 现有契约的共同影响

1. **先拆候选集。** `source-code/src/index.ts` 的 `providers`、`requiredProviderConfig` 管原生注册与 `list`；`search/options.ts:6–54` 的 `candidates` 同时决定统一合法名字、`all` 和优先级。只加原生注册不会得到统一单家，直接加 `candidates` 又会默认调用。应区分可点名单家、可点名融合、默认融合、默认优先级。未拆前付费家宁可只注册原生命令。`PLATYPUS_PRIORITY` 和 RRF 系数必须为正，调低不等于禁用；同权随机，并非固定按文档列举顺序。
2. **请求和归一。** 参考 `providers/exa.ts` 的 `BuildRequest` 和 `SearchProvider`，端点不能全用 `providers/request.ts` 的追加 `/search`。统一入口还需改 `search/adapters.ts` 请求表、`plan.ts` 数量/日期/透传冲突、`results.ts` 的 `rows/fields/collect/reject`。特别是现有 `row.url` 在 `fields` 前校验，Bright 必须先把 `link` 映成 `url`。当前 `utcDay` 只认带时区时间戳，Parallel 要另验日历日；本地日期过滤和倍取目前只为 AnySearch 特判。无原生条数的两家要注明 `requested` 为计划值，`received` 才是实收。RRF 用 `系数/(60+原数组位次)`，先验 URL、过滤，再同家去重，最后合榜限主机，不用上游分数、不补页。
3. **失败与跳过。** 按 `search/adapters.ts`、`search/run.ts`，四家无需新增失败 kind。非 200（含 3xx 不跟随、401/403/422/429/5xx）→ `http_error`；发起或读体超过本家预算 → `timeout`，连接/DNS/TLS 异常 → `network_error`，本地构造请求失败 → `request_error`；200 非 JSON → `invalid_json`，显式业务错 → `upstream_error`，结构错/全部 URL 无效 → `invalid_response`。`failures[]` 仅放 `{provider,kind,http_status,reason}`，未获响应时状态 null。未配置、未轮到、规划失败分别进 `skipped[]` 的 `not_configured/not_needed/plan_failed`，单家规划冲突预检报错。Bright 缺 zone 应在配置检查时识别，不要等上游报错。
4. **不读错误正文。** 四次假凭据均 401，未见凭据回显，不代表其他状态安全。统一和原生都建议沿用 AnySearch/Keenable 的非 200 取消正文、仅状态及可选安全头 ID；200 业务错只输出固定原因或白名单码。不要直接复用原生 `requestJson` 拼接原文抛错，不让原文进入 stderr、AI 或诊断文件。样本是本次受控调查的字段摘取，不是生产日志建议。
5. **回归门槛。** `search/search.test.ts` 补三种调用、一次请求、缺配置、同名字段、恶意回显脱敏、合法空数组与缺数组、重复链接原排名、单/双边日期；同步 `SKILL.md`、`references/{config,search}.md`、各渠道 `common.md/advanced.md`。统一搜索每家仅一次，默认超时 30 秒，并发等最慢一家，优先级在首个适配成功时停止，**合法空榜或后筛全空也停止**。收费渠道要在请求前有显式授权和预算限制，不能指望低权重、超时或 429 防止扣费。
