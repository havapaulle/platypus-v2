<!--
doc-meta
类别: 测试结果_渠道测试 / 历史渠道评测
原始路径: git 42ee070^:docs/research/report-astra-2.md（原仓库路径，2026-12-27 随 42ee070 删除）
日期: 2026-12-25
方案相关性: 与方案无关（六家渠道筛选字段实测与能力边界）
备注: 历史归档（来自 42ee070^）；正文未改动
-->
# Platypus 二次筛选：统一输出约束，不承诺等价召回

**建议把域名白名单、黑名单和片段限长从 C 提到 A；不要把时间提到 A。** A 的契约是「对每个已接入的网页榜都能执行」，不是「九家 API 都会按条件搜全库」。本轮六家共 19 次调用全部成功，194 条原始榜位均有可解析 URL。另三家没有本地响应样例，**九家是适配目标，六家有逐条证据**；三家必须通过解析验收才放行。没有 URL 的来源不算已接入，不能以全部丢弃冒充支持。

|决策|从原生到扩展后（分母 9）|最有用的证据|
|---|---|---|
|可进 A|`query` 9；`limit` 8→9；单站 `include_domains` 4→目标 9，多站保守 2→目标 9；`exclude_domains` 1→目标 9；`snippet_max_chars` 1→目标 9（只限长）|同词搜 `nodejs.org`，Exa、Keenable、Perplexity、Tavily 普通首批各 10 条，本地只留下 **5、1、4、0** 条；下推后各有 **10** 条。能保证留下的站点对，不能保证找得够。|
|只进 B|双端日期 5→6；近期检索常用四档 5→6，若计实例限定的 month 则 6→7；候选日期排序 0→最多 6|新增时间来源是 AnySearch，但 `published_at` **20/24 为空**。Brave 的页面时间、Perplexity 的日期及 Tavily 的通用榜都不能无条件当作发布时间。|
|不能靠模拟扩围|语言偏好 5、国家偏好 5、新闻入口 5、正文请求 2、原生页码 2|可读的句子不是语种标签，域名不是国家，最近发布不是新闻，截取摘要不能还原全文。|

分层对应上一轮 `report-astra.md`。本轮只分析九家网页渠道，不含知乎、豆包；未改代码。以下均是建议契约，不是现有 CLI 新功能。

## 1. 样本与响应结构

按采样机 UTC 2026-12-24，通过既有 CLI 指定配置文件，未用 AI、未补页、未手动重试。每次都请求 10 条。G = `Node.js fetch API documentation`，N = `NASA Artemis mission latest news`，W = `world news today`，D = G 加单站 `nodejs.org`。N 是新闻意图，不等于调用新闻频道。下表依文件内顺序，各次均解析出结果列表，未遇需摘录状态码的失败。

|渠道|G → N → 第三次（→ 第四次）的附加参数|各次实际条数|各次 CLI 墙钟秒（约）|
|---|---|---|---|
|anysearch|G、N、W 均 `format=json`，无 tag|10 / 6 / 8|9.30 / 2.91 / 2.01|
|brave|G `result_filter=web`；N `web,news` + `freshness=pm`；W `news`；N `web` + `freshness=pw`|10 web / 10 web / **20 news** / 10 web|4.12 / 1.17 / 1.51 / 1.17|
|exa|G `contents.highlights=true`；N `category=news` + `contents.text=true`；D `includeDomains` 单元素数组 + 同 G|10 / 10 / 10|6.52 / 1.12 / 1.25|
|keenable|G 默认；N `published_after=30d`；D `site`|10 / 10 / 10|8.29 / 1.30 / 1.29|
|perplexity|G 默认；N `search_recency_filter=month`；D `search_domain_filter` 单元素数组|10 / 10 / 10|5.99 / 1.65 / 1.79|
|tavily|G `topic=general`；N `topic=news` + `time_range=month` + `include_raw_content=true`；D `general` + `include_domains` 单元素数组|10 / 10 / 10|4.91 / 1.71 / 1.48|

**读表。** 路径相对上游 JSON；条目字段相对 `[]`，文本默认 string。缺失含无键、null、空白；括号内按上表顺序列缺失数。`Z` = ISO 8601 UTC 秒，`Zms` 带毫秒，`D日` = YYYY-MM-DD。发布指供应商标为发布的时间，不代表核过原网页。`—` 表示本样本未见可用字段，`?` 表示没有证据。六家均见非空 `title`、`url`；未见可靠逐条国家码，除 Brave web 外未见可用逐条语种，除 Tavily 外未见条目 `score`。

|渠道 / 依据|列表；标题 / 链接|片段 / 内容|日期：类型、语义、缺失|其他可筛字段和局限|
|---|---|---|---|---|
|anysearch · [样本](samples/anysearch.json)|`data.results[]`；`title` / `url`，先验 `code=0`|`snippet` / `content`；后者仅 108–185 字符，不认全文|`published_at` Z，按名作发布候选，**缺 20/24**（7/5/8，空串）；4 个值全为 UTC 零点，如 `2026-06-08T00…`，疑似日精度|条目 `metadata` 全空，不能据此分语种/频道；文档允许空标题、缺片段|
|brave · [样本](samples/brave.json)|`web.results[]` 30、`news.results[]` 20；均 `title` / `url`|`description`、`extra_snippets` 字符串数组 / —|`page_age` 如 `2026-12-23T13:33…` **无时区**，页面时间、发布或更新未定；`age` 展示串如 `1 day ago`，两者各缺 **5/50**（5/0/0/0）。`article.date` 字符串缺 **41/50**（10/6/20/5），格式未确证，不解析|web `language` 30/30 为 en，`type`、`subtype`（如 article/video）；news 无 language，见 `source`。两榜有 `family_friendly`、`is_live`、`is_source_local` 布尔量；本地性不是国家|
|exa · [样本](samples/exa.json)|`results[]`；`title` / `url`|G、D `highlights` 字符串数组；N `text` 正文 10/10；无固定 `snippet`|`publishedDate` Zms 发布，**缺 19/30**（9/0/10）|N 有 `author` 8/10；新闻由请求指定，未见逐条新闻标签；顶层 `costDollars` 不是分数|
|keenable · [样本](samples/keenable.json)|`results[]`；`title` / `url`|`snippet` 正文片段 / —，不用 description|`published_at` Z 发布，**缺 14/30**（4/0/10）；`acquired_at` Z 采集/索引，**缺 0/30**，不可代发布|`id`；`usage` 在顶层，不是相关度或分类|
|perplexity · [样本](samples/perplexity.json)|`results[]`；`title` / `url`|`snippet` / —，长片段也非完整正文|`date` D日，疑似发布、文档未明定，**缺 14/30**（5/1/8）；`last_updated` D日更新，**缺 0/30**|无其他已验语言、国家、类别或排序分；请求日期格式不同于返回值|
|tavily · [样本](samples/tavily.json)|`results[]`；`title` / `url`|`content` 是摘要；`raw_content` 正文仅 N 开启后 10/10 有值，其余 20 为 null|`published_date` 新闻发布，RFC 形式如 `Thu, 17 Dec 2026 … GMT`，**缺 20/30**（10/0/10）；general 本次完全无键|`score` 浮点数 30/30，仅本榜可解释；`topic` 是请求条件|
|jina · **未实测** [常用](../platypus/references/provider/jina/common.md) / [进阶](../platypus/references/provider/jina/advanced.md)|?；? / ?|? / ?|字段、格式、语义 ?；缺失率不可算|只知 `type`、`hl`、`gl` 等请求参数，返回分类、语言、地区、分数均 ?|
|ollama · **未实测** [常用](../platypus/references/provider/ollama/common.md) / [进阶](../platypus/references/provider/ollama/advanced.md)|?；? / ?|? / ?|同上，不能记作零缺失|只知 `query` 与 `max_results`；其他返回字段均 ?|
|searxng · **未实测** [常用](../platypus/references/provider/searxng/common.md) / [进阶](../platypus/references/provider/searxng/advanced.md)|?；? / ?|? / ?|同上，不能推定有发布时间|强制 JSON 不等于已知列表；`categories`、`language`、`engines` 是请求项，逐条字段、分数均 ?|

样本文件是**白名单结构投影**，不是原包。数组按调用顺序，`args`、`utc`、`wall_ms` 为采样信息，`root` 为部分顶层键类型；如 `web.results` 是投影中的路径字符串，内部条目顺序不变。`fields` 记录选定键类型，`dates` 只收通过格式检查的值，缺失计数看 `fields` 和嵌套 `article_fields`，不以 `dates` 未收录等同缺失。`valid_url`、`host_group`（两种指定域及其子域或 other）、长度均为本地计算；未收录的键不展开。不存响应原文、完整 URL、请求 ID 值或错误正文，写前筛查敏感模式。条数含重复榜位，不是独立网页数。

## 2. 扩展矩阵

**原**＝原生参数可表达该意图（含单位转换，不保证严格）；**模**＝模拟，后列所依赖的字段或榜序；**不**＝不可达，指没有足够本地依据安全实现，并非断言上游永久不支持。有原生优先记原，不重复计数。末列为原生 + 模拟 = 覆盖，分母均为 9。`*` 仅为**条件设计**：未实测三家须先验有序网页列表 L、可解析链接 U，涉及片段还须有可用文本 S；不是猜测其原始键名。除这三家，U 均为条目 `url`，L 见结构表。原生依据为 `source-code/src/providers/<渠道>.ts`（含 help）、`references/provider/<渠道>/{common,advanced}.md` 及上述实测，不凭自由透传推定能力。

|统一意图|anysearch|brave|exa|jina|keenable|ollama|perplexity|searxng|tavily|原+模=覆盖|
|---|---|---|---|---|---|---|---|---|---|---|
|`query`|原 query|原 q|原 query|原 q|原 query|原 query|原 query|原 q|原 query|9+0=9|
|`limit` 最终最多 N|原 max_results|原 count|原 numResults|原 num|原 max_results|原 max_results|原 max_results|模 L*|原 max_results|8+1=9；仍统一截断|
|`recency` 近期|模 published_at|原 freshness|原 startPublishedDate|不|原 published_after|不|原 search_recency_filter|原 time_range¹|原 time_range|6+1=7¹|
|`since` + `until` 双端|模 published_at|原 freshness 区间|原发布起止|不|原发布起止|不|原发布起止|不|原 start_date/end_date|5+1=6|
|单边 `since` 或 `until`（发布意图）|模 published_at|不²|原发布单端|不|原发布单端|不|原发布单端|不|原单端日期|4+1=5|
|`include_domains` 单站|模 U|模 U|原 includeDomains³|模 U*|原 site|模 U*|原 search_domain_filter|模 U*|原 include_domains|4+5=9*|
|`include_domains` 多站 OR|模 U|模 U|模 U³|模 U*|模 U|模 U*|原 search_domain_filter|模 U*|原 include_domains|2+7=9*|
|`exclude_domains`|模 U|模 U|模 U|模 U*|原 exclude_domains|模 U*|模 U|模 U*|模 U|1+8=9*|
|`language` 偏好|原 language|原 search_lang|不|原 hl|不|不|原 search_language_filter|原 language¹|不|5+0=5|
|`country` 偏好|不|原 country|原 userLocation|原 gl|不|不|原 country|不|原 country（general）|5+0=5|
|`category=news`|不|原 result_filter|原 category|原 type|不|不|不|原 categories¹|原 topic|5+0=5|
|`sort=date_desc` 返回池日期排序²|模 published_at|模 page_age|模 publishedDate|不|模 published_at|不|模 date|不|模 published_date（news）|0+6=6；通用最多 5|
|`snippet_max_chars` 已有文本截断|模 snippet|模 description|模 highlights/text|模 S*|原 snippet_max_length|模 S*|模 snippet|模 S*|模 content|1+8=9*|
|`include_content` 请求正文|不|不|原 contents.text|不|不|不|不|不|原 include_raw_content|2+0=2|
|`offset` 单次融合池内跳过 N 条|模 L|模 L|模 L|模 L*|模 L|模 L*|模 L|模 L*|模 L|0+9=9*|
|继续取候选（页码）|不|不|不|原 page|不|不|不|原 pageno¹|不|2+0=2|
|稳定跨请求的全局 `offset`|不|不|不|不|不|不|不|不|不|0+0=0|

¹ SearXNG 依实例和引擎，近期值本地只示例 month，另三档按 5+1=6；语言、新闻、翻页也须验证目标实例。上表统计至少有一档映射，不等于所有取值、所有类别可组合。Brave `count` 是网页数量，news 只按 L 模拟上限。

² 日期排序是**尽力按每条可解释的日期排**，不等于最晚发布检索。若只认明示发布字段，候选上限为 AnySearch、Exa、Keenable、Tavily news 四家，通用三家；若还要求逐页核真，本轮未做。Brave 单边若放宽成「按页面标示日」，可用 `page_age` 模拟至 6 家，不把它写成发布过滤。Perplexity `date` 也只进宽松排序。原生时间参数可用于限定检索，但不保证每条返回日期能做复核。

³ Exa 的 `includeDomains` 在 `SKILL.md` 仅为无归属示例；此处以 G/D 对照将**单站**列为原生实测迹象，非多站契约。若只认专页明文，单站回退 3 原 + 6 模。未据此类推 `excludeDomains`，也不猜 Perplexity 负号、Tavily 排除或 Brave 翻页参数。Keenable 多站可改写 `site:` 与 OR，但与保留原 query 冲突，未计入。

**如何读 9。** 不把未验返回字段计作证据时，域名两向、片段限长和池内跳过均为 **6 家有实测基础 + 3 家待验**；`limit` 八家有条数入口，第九家需解析列表。若三家只返回链接，域名仍可做，片段只能返回 null 而不能算有片段供给。九家目前能无条件确认的是搜索词请求，不是九个可直接上生产的解析器。

## 3. 模拟的实际代价

### 3.1 域名：输出可以严格，检索范围不能倒推

同一个 G 查询，在第一批 10 条上做主机名匹配；D 为独立的原生限定请求。未去重，计条目而非不同文档。没有做 D 的记未测。

|`nodejs.org` 及子域|本地 include 留下（原位次）|本地 exclude 留下|D 中匹配条数|
|---|---|---|---|
|anysearch|0|10|未测|
|brave|1（8）|9|未测|
|exa|5（1–5）|5|10/10|
|keenable|1（1）|9|10/10|
|perplexity|4（1、2、3、5）|6|10/10|
|tavily|0|10|10/10|

- **include**：以 `limit=5` 看，六个单家只一家首批够数；Tavily 首批滤空但限定请求拿回十条。上游可在截取前于索引中找目标站，后滤没机会看到第 11 条之后的同站页面。四个 D 是对照，不是全库查全率，不能将 10/40 与 40/40 解读为找回了同一组文档的四分之一。筛选越窄，越应优先下推；不支持多站时不得只下推第一个站，也不默认分站收费查询。
- **exclude**：在「输出链接不含该主机」上等价，不能等价补回被删名额或复原原生排名。若前十全在黑名单，删后为零；也不能保证上游没处理这些站点、摘要没引用它们。隐私或合规要求禁止上游检索时，模拟不合格。
- **一致规则**：统一字段为非空主机名数组，各自去重，建议首版每组至多 20 项、每项转 ASCII 后至多 253 字符。拒绝协议、端口、路径、通配符和纯公共后缀；按 URL 解析 HTTP(S)，拒绝含用户信息或无效链接。主机转小写、IDNA、去末点；只认 `host == d` 或以 `.` 加 d 结尾，不认 `badexample.com` 命中 `example.com`。组内 OR，组间先包含再排除，排除优先；明显互斥预检报错。只看返回 URL，不跟跳转，不猜镜像、短链终点。**即使下推也本地复核**，上游子域规则更窄时可能少收，标注差异。

### 3.2 候选预算、延迟与不足

`query` 原样传，不加翻译、站点或“最新”等词。设 `L=limit`（默认 5，允许 1–50，是最终上限）；普通榜目标 `L`，本地有淘汰条件或要按日期重排时目标 `2L`，首版每家取 `min(目标, 10, 已验证请求量)`，首批只发一次。请求 10 不承诺恰好回 10；若一次回得更多，建议最多检查前 20 条，记录额外截断。这样既可利用 Brave news 的 20 条，又避免无限扫描；若追求等深投票可改为统一只查前 10 条。

|渠道|原生条数；本地可确认的上限|首版请求帽 / 继续取数|再多取的代价与证据界限|
|---|---|---|---|
|anysearch|`max_results` 1–10|10，无已证分页|一次已在网关内路由融合，G/N/W 实回 10/6/8；无法靠再加条数补回，网关另耗额度|
|brave|`count`，web 请求 10 成功，硬上限未知|10，未证分页|news 可超请求数，需本地截；未证增加 count 的价差|
|exa|`numResults`，10 成功，上限未知|10，未证分页|留意 `costDollars`；优先 highlights，text 本次单条最多 10706 字符，非免费扩容承诺|
|jina|`num`，只有 5 的示例，上限未知|验收后先 5；`page`|下一页是额外请求，页大小、重复率、计价未知|
|keenable|`max_results` 1–50|10；可显式放宽到 20，未证分页|`usage` 可供后续核算；长 snippet 增载。源码 429/5xx 可能自动再试，402 不重试，不能把 CLI 调用数一概当计费次数|
|ollama|`max_results` 默认 5，最大 10|验收后最多 10，未证分页|到顶后没有已知扩池参数；单价未知|
|perplexity|`max_results` web/fast 1–20，people 50 不适用|10；可显式放宽到 20，未证分页|`fast` 文档称更快且成本更低，但换模式改变结果，不能当透明补页；长片段增加传输|
|searxng|本地无数量键，实例定页长|首页本地截；`pageno`|每页可能再扇出多个引擎，占实例资源且受限流，未必存在下一页|
|tavily|`max_results`，10 成功，上限未知|10，未证分页|保持 basic；advanced 可能增加费用、延迟，正文另增体积，非翻页|

**不足默认接受。** 若一条通过概率约为 p，单榜凑 L 条的粗略期望池为 `L/p`，还没扣重复；p=0.1、L=5 就需约 50 条，`2L` 仅足以应对约一半通过的情形，相关性和同站聚集会使估计失准。标 `shortfall`、`pool_limited` 和原因，不放松约束，不把重复发同一请求当作翻页。显式扩容优先**首请求**加量；只有 Jina/SearXNG 在验证页码后可选再补一页，需有剩余费用与总时限，遇空页、重复页或无新有效 URL 停止，按原始页长累计位次。额外页参与后重算整榜，不能直接追加到最终列表。

每家多拿几条通常增加传输、解析和内存，可能拖慢最慢一家的返回；**本轮固定请求量，未测数量边际价格或时延曲线**。表 1 是不同词、不同选项、不同连接状态的单次墙钟，不能推导“多取更快”或“按次固定价”。一次拉多条与额外付费请求分开预算；本地截断省的是输出，不退上游额度。`limit=1` 也可能每家各花一次。

### 3.3 时间：先定义在筛什么

|统一条件|下推与本地判定|降级|
|---|---|---|
|`recency=day/week/month/year`|固定一次 UTC 基准日，回看含当天的 1/7/31/365 个自然日；Brave `pd/pw/pm/py`，Perplexity、Tavily 对应名称，SearXNG 只验后用 month；Exa、Keenable 退到发布起点；AnySearch 筛 `published_at`|厂商可能按滚动小时、自然月或更新信号；记录 `window_basis`。不是“最近 24 小时”必然等价，也不以当前时间逐条回推|
|`since` / `until`|校验真实日历、起止顺序，与 recency 互斥；内部 `[since 00:00Z, until 次日 00:00Z)`，单端另一侧无界。Brave 只拼 `YYYY-MM-DDtoYYYY-MM-DD`；Exa `startPublishedDate` / `endPublishedDate` 转 UTC 日首/日末毫秒；Keenable `published_after` / `published_before` 用日期；Perplexity `search_after_date_filter` / `search_before_date_filter` 转 MM/DD/YYYY；Tavily 传 YYYY-MM-DD|Keenable 日期型 before 明确含 UTC 当天，其余开闭边界待验。能复核时可适度放宽上游边界再本地收紧；否则标边界近似，不自行补假日期|
|`sort=date_desc`|保留原位次，融合去重后、最终截断前按可信日降序，同日按 RRF。未知或冲突置尾，日期全空就报告 `sort_unavailable`|只能重排候选，不是索引最新。宽松模式可另标 `date_kind=page/unspecified` 用 Brave 页面日、Perplexity `date`；不自动以更新/采集日补位|

**建议两种时间语义，不混在同一“严格”开关里。**

1. 默认 `time_policy=search`：时间是选源硬条件。原生可表达就下推；可比较的同口径日期明显越界仍剔除。原生已筛但返回日期缺失、语义不明时保留并标 `native_unverified`，只承诺发出了相应限制。**纯模拟必须有可用日期才保留**；未知、不可解析或越界均丢弃，不能用 `unknown` 绕过条件。无原生也无合格字段则跳过。AnySearch 从必跳变为可选参与，网关仍建议显式开启。
2. `time_policy=published_verified`：要求返回记录有可复核的发布字段且在窗口内，不是已访问原站核真。原生和模拟都要过本地检查，缺失、口径未验、冲突、非法日期均不入榜。按字段名接受供应商发布标签时最多上述四家，Tavily 只放新闻；要求厂商文档明确时，应先验证 AnySearch 等字段语义。无合格解析器的家预检跳过；解析器合格但实际缺日期是筛空，不是服务错误。

**实测回放。** 固定 2026-12-18 至 24 日，按各家第二次调用 N逐条比较显示日，未知丢弃：AnySearch 0/6，Exa 3/10，Keenable 5/10，Tavily 3/10；若只作宽松参考，Brave `page_age` 7/10、Perplexity `date` 5/10。样本原始检索条件不同，不能据此给供应商排优劣。四个 D 共 40 条，按发布候选字段非空只剩 Perplexity 2 条，且它的 `date` 口径尚未坐实。站点与日期同时要求时，即使域名全命中也可能一条不剩。

**解析与偏差。** Z/显式偏移转 UTC；GMT 按固定英文月份格式解析；纯日期保留原日，绝不虚构时分秒。无时区 `page_age` 只作标示日，不套用服务器本地时区或擅补 Z；`age` 可能相对且取整，不反推。校验闰日、越界、未来值，保留 `date_raw`、`date_kind`、`precision`、`timezone_known` 与失败原因。Perplexity G 同一条 `date` 在 2023-11、`last_updated` 在 2026-12；Keenable G 也有 2023-11 发布、2026-12 才采集的条目。替换会把旧文误判为突发新闻；严格丢弃则系统性压低无日期的文档站。两者都应可量化。

### 3.4 语言、国家、新闻与文本

|能力|可用信号|不可声称的能力|
|---|---|---|
|`language`|首版 en 下推至五家，Perplexity 用两位码数组；简中可映 AnySearch `zh-CN`、Brave `zh-hans`，SearXNG 待验。仅 Brave web 可按 `language` 再查，新闻无此字段|`hl` 或语言偏好不保证纯度，`zh` 不等于简中。标题、代码、短片段及多语页面会误导文本判别；即使另加检测器也只宜标估计，不计新增覆盖|
|`country`|US/CN 映 Brave、Jina、Exa、Perplexity；Tavily general 转 united states/china|用户位置、目标市场、出版国、服务器国家不同；`zone=cn/intl`、本地标志、顶级域和语言不能推出来源国家，硬按出版国过滤无可靠全员方案|
|`category=news`|只认指定新闻入口或独立新闻榜；Brave 只取 `news.results`，混合请求本次只有 web；Exa、Tavily 按请求类别记出处；Jina、SearXNG 验后开|不从 article、近期日期、媒体域、新闻词或网关自动路由推定。混合返回无新闻块不回退 web；区分已知空榜与结构异常|
|`snippet_max_chars`|优先真实片段；Exa 选 highlights，只有 text 时从正文截取并记 derived；Brave 清理展示标记。Keenable 可下推 180–10000，超出适用范围用本地裁剪；最后统一按 Unicode 码点截断、记 `truncated`|上限不是最小长度，缺失为 null，不拿标题填；裁短可能丢上下文，不能因此推断正文或节省已收到的流量|
|`include_content`|仅 Exa `contents.text`、Tavily `include_raw_content` 确认正文路径；默认关闭|AnySearch `content`、Tavily `content` 与长 snippet 都不是全文保证；不额外抓页、不拼接多来源充正文|

### 3.5 RRF、原位次和 offset

1. **先逐家标原位，再逐条筛，再融合。** 数组从 1 编 `source_rank`，保留页码和榜型；校验 URL、频道、主机、日期等，记录拒绝原因。相同规范 URL 在同一家只取最靠前的**合格**记录投票。不要先去重拿到一个缺日期的代表就丢掉其余证明。
2. 仅合格出处贡献 `1/(60+source_rank)`，各家等权；不按内部引擎重复投票，不用 Tavily 原分补权。Brave G 的目标站在第 8 位，留下唯一一条仍计 `1/68`，不能升成 `1/61`。下推后的第 1 名确是受限榜第 1 名，和后滤第 8 名有结构性差异，保留 `rank_scope` 供解释。扩池还会增加投票机会，故默认限深。
3. **不先融合再统一删。** 否则某家缺日期的同 URL 会借另一家日期投票，甚至把不合格摘要带入结果。字段只取合格出处并记 `field_sources`；同口径日期冲突标记并置空，严格模式在最终一致性检查时拒绝冲突项并记账。普通排序按 RRF、最佳原位、规范 URL 稳定破同分；日期排序见上表。
4. 最后才对统一榜做 `slice(offset, offset+limit)`。它是单次内存切片，不是让每家先跳 N 条；若内部使用，应把 `L` 换成 `offset+limit` 估池，仍受预算帽限制，越界返回空和原因。跨请求会因候选、相对时间、去重和投票变化而重叠或漏项，稳定翻页须缓存同一融合快照与游标，两个上游页码替代不了。

## 4. 修订后的 A/B/C 契约

|层|统一命名与默认|执行规则|
|---|---|---|
|A · 所有合格网页适配器|`query` 非空必填、`limit=5`、`include_domains` / `exclude_domains` 缺省不限制、`snippet_max_chars=1000`|原生能无损表达就优先下推，域名始终逐条复核；无原生用本地筛。片段可空、不可超长。融合后限量，允许 0 条。要求检索阶段就限定站点的另用 `require_native` 策略，不复用输出保证|
|B · 按能力协商|`recency` 或 `since` / `until`，默认无；`time_policy=search`；`category=general/news` 默认 general|硬条件按取值、组合与解析器选源；原生优先，时间可由合格字段补，新闻不能猜。例：新闻且双端日期可选 Brave、Exa、Tavily；AnySearch 有日期却无新闻入口，Jina 反之|
|B · 偏好与排序|`language`、`country` 默认省略；`sort=rrf/date_desc` 默认 rrf|偏好无法映射记 `ignored`，所有参与者都不认则预检提示冲突。日期排序只看已取池、未知置尾；显式要日期排序却无人可供日期则预检拒绝|
|C · 原生或暂缓|`include_content`、原生检索深度、`page` / `pageno`、跨请求 `offset`、安全模式、更新/索引时间、快照、垂类标签|不给统一入口兜底，报不支持并指向原生入口；稳定翻页等快照方案。池内切片算法虽可进 A，首版不公开同名 offset，免被误解为深翻页|

**选择与审计。** 先验配置、渠道/榜型解析器和硬条件交集。自动模式跳过者给 `not_configured`、`schema_unverified`、`unsupported_filter` 或 `gateway_opt_in`；显式点名与硬条件冲突先报错，不先花钱。原生组合未验时，能单独保证的约束可退本地，不能保证就跳过。AnySearch 仍显式加入，避免重复网关投票和付费。

|元数据位置|建议字段与可验证关系|
|---|---|
|`providers[].filters[]`|逐条件 `name`、`mode=native/simulated/unsupported`、`native_param`、`field`、`postcheck`、`scope=index/candidate/output`、`date_kind`、`checked`、`removed`、`unknown_kept`、`reason`；原生加复核仍只记一次 native。`removed` 只计能看到的本地剔除数，上游删了多少不可知|
|`providers[]`|`requested_limit`、`pages`、`received`、`unscanned`、`dropped_by_reason`、`duplicates`、`accepted`、`elapsed_ms`、`status`。按固定顺序只计首个拒因：无效链接→频道→包含→排除→日期缺失/越界。`received = unscanned + Σ本地拒绝 + 同榜重复 + accepted`|
|`results[].provenance[]` 与顶层|记原链接、`source_rank`、`source_score`、`rank_scope`、日期原值与验证状态、`rrf_contribution`；顶层分开记跨源合并、日期冲突、切片与 `shortfall=max(0,limit-returned)`。按条件筛空为 `empty_filtered`；非空榜全是无效链接、结构变更或业务失败为 `error`，不冒充筛空|

例如 Brave G 只要求 `include_domains=[nodejs.org]` 时，`mode=simulated`、`field=url`、`checked=10`、`removed=9`，剩原第 8 位；Tavily D 同条件 `mode=native`、`postcheck=true`、`checked=10`、`removed=0`，不是说上游没排掉其他网站。

## 5. 对上一轮结论的逐条修正

|上一轮|本轮修正|
|---|---|
|六家连列表路径都未知，另有 Keenable 缺链接|六家中补齐 **Brave、Exa、Tavily 三家**，另补齐 Keenable 标题与链接；AnySearch、Perplexity 复核。九家中六家可据样本写提取规则，仍缺 Jina、Ollama、SearXNG，不是六个未知全解|
|正向最多三家、排除一家，均留 C|单站加 Exa 对照，原生有四家证据；两向**输出限制** C→A。多站与原生召回不等价；严格原生检索范围不升 A|
|无时间参数必跳过|改为无参数**且**无合格时间字段才跳过。AnySearch 可按发布候选筛，双端 5→6；近期至多 7，仍非全员。Tavily general 有下推未见回传日期，严格复核反而要缩源|
|正文、片段长度都留 C，未确认各家分数|片段输出限长 C→A，正文仍 C；Tavily 有原分，不改等权 RRF；日期排序可新增 B，不用采集/更新填发布日期|
|Brave、Tavily 首版仅敢取示例 5；逐家最多取 limit 与 10 的较小者|两家请求 10 成功，Brave news 还超出请求量；有后滤时建议到 `2L`，默认请求帽 10，不能称厂商上限|
|语言、国家、新闻属 B，分页留 C|维持；Brave web 多了可复核的语言字段但新闻榜缺失。池内跳过可算，跨请求分页仍不成立|
|同 URL 每家一票|保留公式，明确只让合格出处投票和供字段，不按后滤顺序重编号；最终才排序、切片|

## 6. 风险与待验证项

- **样本选择偏差**：只有英文技术文档、航天与新闻词，G/N 还同时改变了参数，D 偏向同站。AnySearch 缺 83.3% 只是本次 20/24，不是长期概率。零点集中、时区和 `date` 含义应通过已知发布日期的网页交叉核对。需另验中文、稀有词、空榜、字段为 null、错误包、卡片及混合榜。
- **未实测渠道**：本地三份 advanced 仅指向外链，本轮未据外部格式补空。后续分别验证 Jina 网页与新闻及次页、Ollama 链接与文本、SearXNG 指定实例的 JSON、引擎类别、日期与页码。若仅部分榜有字段，按榜降级，不把成功样例推广到全渠道。
- **参数和成本**：单站对照不证明白名单严格性、多站并集、子域、排除或时间边界。需另获预算做同词同模式不同条数的配对计量，核账单、延迟分位、重复率及每新增合格 URL 的成本。监控过取、补页、重试和网关重叠；日志只存安全状态和计数，尤其不能回显 AnySearch 错误正文。

## 7. 请主人拍板

|选项|推荐及理由|
|---|---|
|不足时接受、补页，还是放宽条件？|**接受不足并报原因**。不放宽；需要高召回时优先选可下推渠道，避免空转扣费|
|`include_domains` 是否进统一层？|**与 exclude 一起进 A**，明确承诺输出主机，不承诺检索范围；要求上游限定时仅选可原生表达者|
|日期缺失丢弃还是保留？|**纯模拟丢弃；默认原生筛后保留并标未复核；可核验发布模式一律丢弃未知**。兼顾搜索召回和逐条可审计性|
|默认过取多少、是否补页？|**普通 L，有后滤或日期重排取 2L，默认每家请求不超 10**；超额模式另授权，默认不补页、不升级深度|
|日期排序和 offset 是否开放？|**开放 B 层候选日期排序，不开放跨请求 offset**。前者可解释，后者没有稳定快照|
|现在是否宣布九家可用？|**否。** 六家按榜验收推进，另三家先取样；网关保持显式选择。把“九家可设计”与“已验收上线”分开显示|
