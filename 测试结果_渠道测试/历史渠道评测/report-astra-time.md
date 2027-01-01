<!--
doc-meta
类别: 测试结果_渠道测试 / 历史渠道评测
原始路径: git 42ee070^:docs/research/report-astra-time.md（原仓库路径，2026-12-27 随 42ee070 删除）
日期: 2026-12-25
方案相关性: 与方案无关（渠道时间筛选能力复查）
备注: 历史归档（来自 42ee070^）；正文未改动
-->
# Platypus 时间筛选复查：只留 `--after` 和 `--before`

建议采纳 Zen 的简化方案，**时间仍放 B 层**。七家里，四家能直接搜“早于”或“晚于”，给出起止两天时再加 Brave，共五家。能交给平台筛的就只筛一次，不因返回结果没写日期而再删。AnySearch 被选中时用返回日期筛，但样本里 24 条只有 4 条可比；Jina 暂跳过，Brave 单边也跳过，不编一个起止日。这样能说清“按哪些日期搜过”，不能保证每条都是这段时间首次发表的文章。

## 1. 逐家执行表

建议按“早于、晚于”的字面意思，**用户给的两天都不算**。记 `A` 为 `--after`，`B` 为 `--before`，目标是 `A < 日期 < B`。`L` 为 A 的下一天，`U` 为 B 的前一天。以下是拟议映射，不是现有 CLI 已支持的统一开关。表中“含当天”指**上游收到的日期**，不是用户原始边界。

|渠道|只给 `--after A`|只给 `--before B`|两者都给|原生格式、边界与依据|
|---|---|---|---|---|
|Exa|`startPublishedDate=L` 的 UTC 日首|`endPublishedDate=U` 的 UTC 日末毫秒|同时传两项|ISO 8601 时间戳；文档只写 after / before，恰好等于时间戳是否保留**未确认**。[本地 8–13 行](../platypus/references/provider/exa/common.md) · [适配器](../platypus/source-code/src/providers/exa.ts) · [官方 Search](https://exa.ai/docs/reference/search.md)|
|Keenable|`published_after=L`|`published_before=U`|同时传两项|用 `YYYY-MM-DD`。**两端均含当天**：UTC 00:00:00 至 23:59:59.999。本地只明写 before，官方 “Date and time filters” 补齐 after。[本地 17–19 行](../platypus/references/provider/keenable/common.md) · [适配器 6–38 行](../platypus/source-code/src/providers/keenable.ts) · [官方说明](https://docs.keenable.ai/api-reference/search#date-and-time-filters)|
|Perplexity|`search_after_date_filter=MDY(L)`|`search_before_date_filter=MDY(B)`|同时传两项|`MM/DD/YYYY`。官方专项指南明确 **after 含当天**；before 是否含当天、日界时区**未确认**。不从区间示例反推。[本地 15–17 行](../platypus/references/provider/perplexity/common.md) · [适配器 21–26、76–84 行](../platypus/source-code/src/providers/perplexity.ts) · [官方专项指南](https://docs.perplexity.ai/docs/search/filters/date-time-filters.md)|
|Tavily|`start_date=A`|`end_date=B`|同时传两项|`YYYY-MM-DD`；两端是否含当天、时区**未确认**。三种请求均建议附原生 `filter_by_published_date=true`，见下文。[本地 6–8 行](../platypus/references/provider/tavily/common.md) · [适配器](../platypus/source-code/src/providers/tavily.ts) · [官方 Search](https://docs.tavily.com/documentation/api-reference/endpoint/search.md)|
|Brave|无已证单边写法，跳过|同左|`freshness=<L>to<U>`，替换两端，不带尖括号或空格|只确认 `YYYY-MM-DDtoYYYY-MM-DD`；是否含首尾日、时区、同日区间是否接受均**未确认**。按页面时间而非纯首发日。[本地 7、10 行](../platypus/references/provider/brave/common.md) · [适配器](../platypus/source-code/src/providers/brave.ts) · [官方 GET 参数表](https://api-dashboard.search.brave.com/api-reference/web/search/get/index.html.md)|
|AnySearch|无原生；本地 `d > A`|无原生；本地 `d < B`|本地 `A < d < B`|`d` 取 `data.results[].published_at` 的 UTC 日，无法确定就丢弃；仅在已选用该网关时执行。[本地进阶 6–18 行](../platypus/references/provider/anysearch/advanced.md) · [适配器 5–22 行](../platypus/source-code/src/providers/anysearch.ts) · [官方通用搜索](https://www.anysearch.com/docs/api-endpoints/v1-search)|
|Jina|跳过|跳过|跳过|无已证原生参数；可比较日期的路径、格式、口径与缺失率均**未确认**。[本地](../platypus/references/provider/jina/common.md) · [适配器](../platypus/source-code/src/providers/jina.ts) · [官方 Reader / Search](https://jina.ai/reader/#search)|

**统一入口。** 两项都省略就不做时间处理。只接受补零的 `YYYY-MM-DD`，校验真实日历，按 UTC 自然日跨月、跨年和闰日进退，拒绝非法日、计算溢出和没有可选整日的区间（如同日、倒序或相邻日）。只传有值的一端，不补另一端。自动选源时说明跳过原因；显式点名不支持该条件的渠道，或没有一家能执行时，请求前报错。上游拒绝参数时报告该家失败，不撤条件重搜。范围限普通网页搜索，例如 Exa 官方另列 `company`、`people` 不支持这两个时间参数。

**转换示例。** `--after 2024-02-28 --before 2024-03-03` 想要 2 月 29 日至 3 月 2 日：

- Exa 发 `2024-02-29T00:00:00.000Z` 和 `2024-03-02T23:59:59.999Z`，不经本机时区。取目标日内的两个端点，避免把被排除的整天带入；若上游严格排除相等时刻，端点记录可能漏掉，尤其是恰好标零点的页面。
- Keenable 发 `2024-02-29`、`2024-03-02`。Perplexity 发 `02/29/2024`、`03/03/2024`：只对明确包含的 after 前进一天，再把年、月、日重排为两位月、两位日、四位年，用 `/` 分隔。不要按语言环境解析；[本地校验](../platypus/references/provider/perplexity/advanced.md)只查格式，不能排除不存在的日期。
- Tavily 发 `2024-02-28`、`2024-03-03`；Brave 发 `2024-02-29to2024-03-02`。**映射取舍**：上游只写“之后/之前”而未说明相等时，按字面传原日，若实际包含则可能多出边界日；Brave 只收范围，给它希望保留的首末日，若实际排除则可能少一天或两天。这是实现建议，不是对未知边界的确认。

### Brave 为什么不补另一头

[官方 `freshness` 说明](https://api-dashboard.search.brave.com/api-reference/web/search/get/index.html.md)列出相对档和完整区间，没有证据支持 `to日期` 或 `日期to`。只给 before 若拼成 `极早日toU`，那一天以前的结果必然不在所请求范围；只给 after 若拼成 `Lto今天`，今天不是无穷远，还引入运行日、时区和未来起点倒置问题。换成极远未来也仍是有限上界。可接受年份、最大跨度、未来日期、是否报错或截断都**未确认**，不能把这些风险写成已观察到的故障。故不填哨兵日期，也不改写搜索词或用 `page_age` 补做单边。历史 2018 年例子只证明普通双端形式有先例。

## 2. 没有原生筛选的两家

**AnySearch：选中就筛，不为凑数重复请求。** 官方通用搜索说明明确不支持发布日期过滤，查询词中的日期也不是硬条件。`params` 属于专用能力，不能借它假定通用支持。成功响应只看 `data.results[].published_at`；官方说它也可能是相对时间。简单规则是：**只留能从带时区的绝对时间确定 UTC 日且命中条件的条目**。缺键、空串、非法值、相对串都不留，不猜摘要日期或借用别家的日期。先筛再合并，筛空是有效的零条，不是接口故障。

- 沿用[上轮 §3.2、§4](report-astra-2.md)的网关显式加入与单次预算：`max_results=min(2 × limit, 10)`，默认要 5 条就取 10，不翻页、不补发；10 是[接口上限](../platypus/references/provider/anysearch/common.md)。原生渠道不因时间单独加量，跳过者请求 0 次。
- [样本](samples/anysearch.json)三次都请求 10 条，实回 10、6、8；空日期 7、5、8；能比较的只有 **3、1、0**。共缺 `20/24=83.3%`，可比 `4/24=16.7%`。若有日期者落在窗口内的比例为 `p`，按这个样本比例，**实回 10 条约留 `1.67 × p` 条**；按这三次实际回量，每次平均 `4/3 × p` 条。即便日期全命中，通常也只应按一两条预算，不保证有一条。
- 具体回放：四个有效日为 2026-06-08、2025-01-07、2024-02-23、2026-04-10。`--after 2025-12-31` 留 2/24；`--after 2026-12-17 --before 2026-12-25` 留 **0/24**。这是三次英文查询的榜位，不是长期命中率。

**Jina：不请求，不猜字段。** [jina.ts 9–18 行](../platypus/source-code/src/providers/jina.ts)将 query 映成 q，[request.ts 10–12 行](../platypus/source-code/src/providers/request.ts)追加 `/search`，所以默认是 `GET https://s.jina.ai/search?q=…`；[本地进阶](../platypus/references/provider/jina/advanced.md)所链官方示例是 `GET https://s.jina.ai/?q=…`。路径确有差异，是否兼容**未确认**，不能断言现有请求一定失败。官方 JSON 说明仅称可用时含时间戳，未据此确认逐条字段或它代表发布时间。没有本地样本；先确认端点及日期含义再谈后筛，不能用“全丢”冒充支持。

## 3. 原生只筛一次的代价

**五家凡已下推，返回后一律不按日期删条目**，包括缺日期、看似越界或同 URL 在不同来源日期不一致。平台检索用的日期未必随结果返回，拿另一个日期再筛既可能误删，也找不回平台漏掉的页面。保留普通响应校验、域名过滤和最终限量。若上游忽略条件、判断错日期或用另一时区，越界项可能进榜；不能对外标成“已逐条验证首发日”。

|样本复算：候选字段缺失|为什么不能用返回字段代替上游判断|
|---|---|
|[Brave](samples/brave.json) `page_age` 5/50（web 5/30，news 0/20）|[官方](https://api-dashboard.search.brave.com/api-reference/web/search/get/index.html.md)说页面时间可取发布或最后修改；样本 `page_age` 无时区。旧文新修可能进入近期结果，`age` 展示串也不能反推精确日。|
|[Exa](samples/exa.json) `publishedDate` 19/30；[Keenable](samples/keenable.json) `published_at` 14/30|两份站点限定榜各 10 条均缺发布字段。Keenable 的 `acquired_at` 是采集日，`query_time` 是索引快照，不能代替发布日。|
|[Perplexity](samples/perplexity.json) `date` 14/30|[官方响应定义](https://docs.perplexity.ai/api-reference/search-post.md)确认 `date` 是可省略的发布日期，返回 `YYYY-MM-DD`，修正上轮“疑似发布”；`last_updated` 是更新日，不能补位。|
|[Tavily](samples/tavily.json) `published_date` 20/30（general 缺 20/20，news 缺 0/10）|[官方参数说明](https://docs.tavily.com/documentation/api-reference/endpoint/search.md)称仅传起止日默认可能保留无可检测日期的结果；建议固定加 `filter_by_published_date=true`，由上游排除未知和越界，并自动开启日期返回。该日期可能是发布或更新的估计值；[适配器](../platypus/source-code/src/providers/tavily.ts)可传布尔值，这一组合本地**未确认**，不另设用户开关。|

**证据范围。** 只读核对七家的 `common.md`、`advanced.md`、适配器和公开静态文档；未调用搜索 API。六份样本是[上轮 §1](report-astra-2.md)的脱敏投影，按 `fields` 的缺键或空值计缺失，用 `dates` 做回放。19 次共 194 个榜位，混有普通、新闻、相对时间和站点条件，**没有一组是本次绝对日期边界测试**。这些数字说明字段可得性，不是下推后的误筛率。原生支持指文档有对应参数，不是只凭适配器能透传，更不是已实测所有组合。

## 4. 分层与删减清单

按[上轮 §2、§4](report-astra-2.md)，A 层要求七家对每种合法用法都能实际执行，允许筛完为零，不允许跳过、不加条件搜索或无判据地清空后算支持。按上表，单边 **4 原生 + 1 后筛 = 5/7**，区间 **5 原生 + 1 后筛 = 6/7**，均计入显式启用的 AnySearch；若它也跳过，则是 4/7 和 5/7。即便将来 Jina 能后筛，Brave 单边仍需解决。**保留 B，不与 A 的 `query`、`limit`、`include_domains`、`exclude_domains`、`snippet_max_chars` 并列。** 统一入口可以简单，覆盖面不能靠缩小分母提高。

对照[上轮 §3.2–3.5、§4、§7](report-astra-2.md)，只删统一时间设计的复杂度，不改各家原生入口：

1. 删 `recency`、相对档映射、滚动窗口基准、`window_basis` 和互斥分支。
2. 删 `since` / `until` 及其含首尾日的旧契约，只留 `--after` / `--before`，区间不设第三个参数。
3. 删 `time_policy`、`search` / `published_verified` 双模式、严格模式的额外选源和冲突拒绝。
4. 删原生先放宽再收紧、逐条日期复核、`native_unverified` 标记和为复核而建的跨平台日期解析、精度与时区字段；仅 AnySearch 要解析并统计本地淘汰。
5. 不把 `sort=date_desc`、未知日期置尾、`sort_unavailable` 和为日期重排扩池带进这次筛选。原榜位、去重和默认融合照旧。
6. 时间选源只查上表，不做多模式协商或降级重试。保留输入校验、每家实际动作、跳过或失败原因和不足提示；不引入“忽略时间继续搜”的分支。
