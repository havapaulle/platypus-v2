<!--
doc-meta
类别: 测试结果_渠道测试 / 历史渠道评测
原始路径: git 42ee070^:docs/research/report-astra-fields.md（原仓库路径，2026-12-27 随 42ee070 删除）
日期: 2026-12-25
方案相关性: 与方案无关（渠道筛选字段能力调查）
备注: 历史归档（来自 42ee070^）；正文未改动
-->
# Platypus 筛选交集：哪些条件能对每一条结果兑现？

**建议先加四项：标题含词、网址含词、限定站点下的路径、每个主机最多留几条。** 它们只看返回的标题和网址，不用改搜索词。比如“只看 `example.org/docs`，每个主机最多两条”，可以保证留下的链接符合要求，不能保证平台原本能找到的都拿到了。网址去重和按原排名合榜继续默认做，不用再给两个开关。

**六家有样本，六家都能做；第七家 Jina 还没验过。** 这四项适合做所有接入渠道的共同要求，但今天不能写“七家已验证”。语言、地区只做偏好，新闻只选有新闻入口的渠道。不要把“摘要里没有这个词”说成“全文排除了这个词”，也不要把 `.pdf` 后缀说成文件格式已核实。

**采纳 Zen 的 Brave 哨兵日期。** 普通日期下，单边和区间现在都是 **5 家能交给上游搜**；显式加 AnySearch 后可再靠返回日期筛 1 家，共 **6/7**。只留 `--after`、`--before`，一起写就是区间。若确实需要填“含首尾的两天”，再考虑一个互斥的简写，不能让两个写法各管一套日期逻辑。

## 1. 候选总表

覆盖依次写 **七家候选 / 去掉网关的六家 / 再去掉未验 Jina 的五家**，三列分母固定为 **7 / 6 / 5**。末列五家是 Brave、Exa、Keenable、Perplexity、Tavily，指有样本的默认候选，不代表当前配置或全部参数已经实测。AnySearch 通用网关仅显式加入，不按内部数据源拆票。Jina 有本地明文的**请求**参数可计入前两列；**需要返回结构**的能力一律不计它。新闻等请求即使有参数，放行仍须能解析对应榜。

- **A**：每个合格网页渠道都必须能执行，不允许跳过或无条件清空。**A 候选**表示能作为同样的接入要求，但仍差 Jina 的字段验收；若以当前七家证据严格分级，这些是 **B，验齐再升 A**。不改已定的 `query`、`limit`、`include_domains`、`exclude_domains`、`snippet_max_chars`。
- **B**：只能按渠道、参数值或榜型选用。**不抽象**：保留原生、沿用默认或没有可信判据。表中 0 是“按所述语义没有已确认的映射”，不是断言所有上游都没有。数字计可执行的渠道，不计同一家重复手段。

|候选（按实际承诺计）|覆盖数 7 / 6 / 5|建议|一句话理由|
|---|---:|---|---|
|标题含词 `--title_contains`|6 / 5 / 5|A 候选|只检查返回标题，标题缺失不能算命中。|
|网址含词 `--url_contains`|6 / 5 / 5|A 候选|只检查返回链接，不追踪跳转。|
|站点路径 `--site_path`|6 / 5 / 5|A 候选|Keenable 可下推单站路径，其余按 URL 分段比对。|
|每主机上限 `--max_per_host`|6 / 5 / 5|A 候选|合榜后全局限额；每家各限一次会超额。|
|去重粒度：规范 URL / 同主机 / 同文转载|前两种各 6 / 5 / 5；同文 0 / 0 / 0|A 候选，固定规则|同主机只留一条用上限 1；不同 URL 的相同内容没有可靠指纹。|
|相关性排序（原位次融合）|6 / 5 / 5|A 候选，固定默认|只需要有序列表，不混用各家分值。|
|日期排序（通用榜已取池，宽松日期）|最多 5 / 4 / 4|B 可算，暂不公开|日期来源混杂、缺失多；不是全库按首发日倒排。|
|语言 `--language en`；`zh-Hans`|4 / 3 / 2；2 / 1 / 1|B 偏好|代码有差异，能传语言不等于只返回该语言。|
|国家/地区 `--country US` 或 `CN`|5 / 5 / 4|B 偏好|只表达检索市场或用户位置，不能保证出版国。|
|新闻 `--category news`|4 / 4 / 3|B 选源|只认新闻入口，不按新闻词或新近日期猜。|
|安全搜索（原生分级）|1 / 1 / 1|不抽象|仅 Keenable 有明确分级；Brave 条目标志不是同一策略。|
|文件类型 `filetype`（真实格式）|0 / 0 / 0|不抽象|未见可靠 MIME；网址后缀另算，可做 6 / 5 / 5。|
|排除词（整页不得含词）|0 / 0 / 0|不抽象|摘要没出现不能证明整页没有。|
|精确短语（原网页必须连续命中）|0 / 0 / 0|不抽象|命中摘要不等于命中原文，未见可依赖的全页匹配契约。|
|仅在展示文本排除词 / 匹配短语|各 6 / 5 / 5|A 候选，按需再开|换成检查最终可见标题和片段才有共同判据。|
|时间单边 / 区间（修正）|各 6 / 5 / 5|B|含显式网关后筛，不含 Jina；Brave 单边有日期上下限。|

若必须**七家现在都已证实**，本轮没有可直接升 A 的新字段。反过来，不能因当前可默认采用的五家都能下推时间，就把时间宣布为全员支持。

## 2. 逐家证据：能发送什么、能读到什么

依据同名的 [本地参数说明](../platypus/references/provider/)（各家 `common.md`、`advanced.md`）、[适配器](../platypus/source-code/src/providers/)及[初轮矩阵](report-astra.md#1-输入能力矩阵)。下列是统一入口设计，不是已上线参数。**表内 `?` 均为「未确认」**。AnySearch、Keenable、Perplexity 有白名单，未列的独立参数在现有入口会被拒；Brave、Jina 透传 URL 参数，Exa、Tavily 透传 JSON，能发出去不等于生效。仅有官方文档链接而无参数说明的，不据链接推断。

### 2.1 原生参数与 B 层映射

每列只负责其标题的意图。省略语言、国家则不发；`--category general`（默认）指普通网页入口，不是排除所有新闻。新闻列和通用列是二选一。

|渠道（常用 / 进阶 / 源码）|`--language en` / `zh-Hans`|`--country US` / `CN`|`--category general` → `news`|安全模式；站点路径|
|---|---|---|---|---|
|AnySearch [常](../platypus/references/provider/anysearch/common.md) [进](../platypus/references/provider/anysearch/advanced.md) [源](../platypus/source-code/src/providers/anysearch.ts)|`language=en` / `zh-CN`，非空串|?；`zone=cn/intl` 不是国家码|省略 `tag,params` → ?；需发现合法 `domain.sub_domain` 和专用 JSON，不能猜新闻标签|?；?|
|Brave [常](../platypus/references/provider/brave/common.md) [进](../platypus/references/provider/brave/advanced.md) [源](../platypus/source-code/src/providers/brave.ts)|`search_lang=en` / `zh-hans`|`country=US` / `CN`|`result_filter=web` → `result_filter=news`，单选|?；?|
|Exa [常](../platypus/references/provider/exa/common.md) [进](../platypus/references/provider/exa/advanced.md) [源](../platypus/source-code/src/providers/exa.ts)|? / ?|`userLocation=US` / `CN`|省略 `category` → `category=news`|?；?|
|Jina [常](../platypus/references/provider/jina/common.md) [进](../platypus/references/provider/jina/advanced.md) [源](../platypus/source-code/src/providers/jina.ts)|`hl=en` / ?|`gl=US` / `CN`|`type=web` → `type=news`，响应未确认|?；?|
|Keenable [常](../platypus/references/provider/keenable/common.md) [进](../platypus/references/provider/keenable/advanced.md) [源](../platypus/source-code/src/providers/keenable.ts)|? / ?|?|默认 → ?|`safety_mode=off/moderate/strict`；`site` 单个站点字符串支持路径|
|Perplexity [常](../platypus/references/provider/perplexity/common.md) [进](../platypus/references/provider/perplexity/advanced.md) [源](../platypus/source-code/src/providers/perplexity.ts)|`search_language_filter=["en"]` / ?；JSON 数组最多 20 个两位 ISO 639-1 码|`country=US` / `CN`，两位 ISO 3166-1|`search_type=web` → ?|?；?|
|Tavily [常](../platypus/references/provider/tavily/common.md) [进](../platypus/references/provider/tavily/advanced.md) [源](../platypus/source-code/src/providers/tavily.ts)|? / ?|`country="united states"` / `china`，仅 general|`topic=general` → `topic=news`|?；?|

**约束与不能换算的地方：**

- `--language` 单值首版只给 `en`、`zh-Hans`。后者映 `zh-CN` 是常用地区偏好近似，不是文字系统等价；只接受明示简体则只剩 Brave（1 / 1 / 1）。Brave 历史 `zh`、`zh-cn` 返回 422。Perplexity 的 `zh` 只表达中文，不擅自降级；Jina 只证 `en` 示例。即使是 Perplexity 的 filter 也不把其他家的偏好宣传成硬过滤。
- 国家只取表中两值，不从 `.cn`、IP、语言或 `is_source_local` 推出版国。语言、国家无法映射时报告忽略及原因；若全部不能映射，请求前提示改值，不默默照常搜。新闻是硬条件：自动选源跳过不支持者，显式点名冲突或无人可用则预检报错。例：新闻加国家偏好，已采样的三家新闻渠道中只有 Brave、Exa 有对应地区入口，Tavily 不能传 `country`。各参数可独立发送不证明组合已实测。
- Brave 新闻只读 `news.results[]`。既有混合 `web,news` 请求只见 web；新闻单选曾回 20 条，不能拿 `count` 保证新闻条数。缺新闻块不拿网页凑数。Exa、Tavily 按指定请求识别新闻，不是逐条核实报道性质。
- 其他类别只留原生：Exa `category="research paper"/company/people`、Jina `type=images`、Tavily `topic=finance`；人物虽有 Exa 和 Perplexity `search_type=people` 两家入口，人物榜结构与可组合条件未确认。Exa `type=auto/fast/deep`、Keenable `mode=pro/realtime`、Perplexity `search_type=fast`、Tavily `search_depth=basic/advanced` 是模式或深度，不是类别或排序。
- Keenable `safety_mode` 默认 `off`，`moderate/strict` 与 `disable_cards=true` 互斥；不发参数不代表其他渠道也关闭安全过滤。若用户要求安全策略，不应用普通搜索或事后删几条代替。

**其余候选的逐家原生核对**（不把后筛当原生）：

|渠道|相关性 / 日期排序参数|文件类型|标题 / URL 含词|排除词 / 精确短语|每域名上限 / 去重粒度|
|---|---|---|---|---|---|
|AnySearch|? / ?|?|? / ?|? / ?|? / ?|
|Brave|? / ?|?|? / ?|? / ?|? / ?|
|Exa|? / ?|?|? / ?|? / ?|? / ?|
|Jina|? / ?|?|? / ?|? / ?|? / ?|
|Keenable|? / ?|?|? / ?|? / ?|? / ?|
|Perplexity|? / ?|?|? / ?|? / ?|? / ?|
|Tavily|? / ?|?|? / ?|? / ?|? / ?|

这些 `?` 也涵盖**具体运算符的可靠语义未确认**。Keenable 的 `exclude_domains` 排除的是域名，不是词；普通榜有顺序不等于暴露 `sort`。Exa `includeDomains`、Perplexity `search_domain_filter`、Tavily `include_domains` 的单站迹象不证明能传路径。

### 2.2 返回字段、缺失率及统一后筛映射

按[上轮样本说明](report-astra-2.md#1-样本与响应结构)复算 [六份 JSON](samples/)：19 次、194 个原始榜位，包含重复和不同请求条件。下表数字为**缺失数 / 榜位数**，按投影 `fields` 缺键、空值或 null 计；布尔 false 不算缺。`U` 为条目 `url` 且 `valid_url=true`，`T` 为非空 `title`，`S` 为片段来源，`R` 为对应列表从 1 起的原位次。每行同时给出下节所有本地参数的取数映射。

|渠道 / 列表（R）|U / T 各缺|S 取值及缺失|可用于宽松排序的日期及缺失|其余可判别信号|
|---|---:|---|---|---|
|[AnySearch](samples/anysearch.json) `data.results[]`，先验 `code=0`|0/24|`snippet` 0/24|`published_at` 20/24（83.3%）|`metadata` 空 24/24；文档允许空标题、缺片段|
|[Brave](samples/brave.json) `web.results[]`|0/30|`description` 0/30|`page_age` 5/30（16.7%）|`language`、`type`、`subtype`、`family_friendly` 各缺 0/30|
|Brave `news.results[]`|0/20|`description` 0/20|`page_age` 0/20|`language` 缺 20/20，`family_friendly` 缺 0/20|
|[Exa](samples/exa.json) `results[]`|0/30|`highlights[]` 缺 10/30；这 10 条有 `text`，后者本身缺 20/30；二选一缺 0/30|`publishedDate` 19/30（63.3%）|`author` 不是语言或频道|
|Jina|未确认|未确认|未确认|无样本，列表、位次、所有缺失率未确认|
|[Keenable](samples/keenable.json) `results[]`|0/30|`snippet` 0/30|`published_at` 14/30（46.7%）|`acquired_at` 缺 0/30，属采集时间|
|[Perplexity](samples/perplexity.json) `results[]`|0/30|`snippet` 0/30|`date` 14/30（46.7%）|`last_updated` 缺 0/30，非发布日|
|[Tavily](samples/tavily.json) `results[]`|0/30|`content` 0/30；`raw_content` 缺 20/30|`published_date` 20/30（general 20/20，news 0/10）|`score` 缺 0/30，不与别家混分|

**投影限制。** `U`、`T` 和按上述取法的 `S` 各缺 0/194，说明有基础，不能推出每次都齐。Exa 需请求 `contents={"highlights":true}` 或已有 `contents={"text":true}`；Tavily 正文另需 `include_raw_content=true`。样本未保留完整网址和文本，不能回放路径、后缀、短语命中率、同主机分布或去重率。Jina 须先验现有 [请求路径](../platypus/source-code/src/providers/request.ts)、网页和新闻列表、有效链接、标题与片段；可分项放行，能读链接不代表能按标题筛。

- 投影中逐条 `language` 仅 Brave web 有，合计未见 164/194；若只按返回语言标签做硬筛，只有 Brave web（1 / 1 / 1），且只保证标签相符，不能靠自动识别短摘要扩围。`family_friendly` 仅 Brave 两榜有，其他 144/194 未见，最多做 Brave 单家布尔后筛，不能换成三级安全模式。`score` 除 Tavily 外 164/194 未见。
- 可靠出版国、统一新闻标志、MIME、正文指纹在投影中均未见可用字段（各 194/194 无可用证据）。这是白名单投影，**原响应真实缺失率未确认**；同理不能用 `article`、媒体域名、近七天或摘要语言判定新闻。`host_group=other` 不是一个共同主机。

## 3. 推荐的输出约束怎么做

### 3.1 统一参数及逐家执行

首版四项均可省略，省略就不限制；同时给出取交集。不改 `query`，保留既定域名排除优先规则。下表使用 §2.2 的逐家 `T/U/S/R`，**本地**指不发送对应新参数。`H` 是 U 的完整主机名，`P` 是 U 的路径，`K` 是用于合并的规范 URL；均由本地计算，不是上游字段。

|渠道|`--title_contains`|`--url_contains`|`--site_path`|`--max_per_host`|默认去重 / 排序|若加展示文本条件|
|---|---|---|---|---|---|---|
|AnySearch|本地 T|本地 U|本地 H+P|全局 H|K / R|T、`snippet`|
|Brave web、news|本地 T|本地 U|本地 H+P|全局 H|K / R|T、`description`|
|Exa|本地 T|本地 U|本地 H+P|全局 H|K / R|T、`highlights` 或 `text` 摘取|
|Jina|未确认|未确认|未确认|未确认|未确认|未确认|
|Keenable|本地 T|本地 U|可传 `site=example.org/docs`，再验 H+P|全局 H|K / R|T、`snippet`|
|Perplexity|本地 T|本地 U|本地 H+P|全局 H|K / R|T、`snippet`|
|Tavily|本地 T|本地 U|本地 H+P|全局 H|K / R|T、`content`|

1. **`--title_contains "fetch API"`**：一个非空字面串，不解析正则或分词。清除展示标记、还原实体，标题和输入同做 Unicode NFC、忽略大小写、合并连续空白，再查连续子串。缺标题丢弃。不是查网页 HTML 的 `<title>`。
2. **`--url_contains '/api/'`**：一个非空字面串。在返回的有效 HTTP(S) URL 序列化值上查连续子串，主机按 URL 规则小写，路径和查询区分大小写，保留百分号编码；不在已去跟踪参数的去重键上查。查询参数带 `example.org` 也可能命中，不能用它代替站点限定。
3. **`--site_path example.org/docs`**：单个 `主机/路径`，不要混入 `include_domains`。不收协议、端口、通配符、查询、片段及歧义点段。主机转小写、IDNA、去末点后精确相等，不自动含子域。路径按 URL 解析后区分大小写，去输入末尾斜杠，根路径匹配全站；其他只匹配相等或以该路径加 `/` 开头。不把 `%2F` 展开成层级。`/docs` 和 `/docs/a` 命中，`/docs-old`、`/x?next=/docs` 不命中。Keenable 文档确认可含路径，示例是拟传值，精确边界未确认，仍本地验；其他家可独立做已证单域预筛，不能把整个路径发给域名参数。
4. **`--max_per_host 2`**：正整数，按合并后的全榜依次接纳，超额跳过并继续取，直到 `limit` 或池尽。按 H 计，忽略端口，`www.example.org` 与 `docs.example.org` 分开。若产品要“整个注册域共 N 条”，六家同样有 URL 基础，但需约定公共后缀表版本及私有后缀策略，不能直接取最后两段（如 `co.uk`）；首版不混用两种口径。

**可做但不急着加的弱化版**（均为本地、缺字段不猜）：

- `--display_phrase "climate change"` 或 `--display_exclude '["广告","推广"]'`：前者单个非空短语，后者非空字符串数组，任一词出现即剔除。只检查最终可见 T 和截到 `snippet_max_chars` 的 S，按标题规则逐字段匹配，不跨字段、不跨不连续摘录。缺一个只查另一个，两个都缺不参与。若只关心标题，用 `--title_contains` 即可。**不要命名为全文精确或全文排除**。Exa、Tavily 虽可另取正文，现有样本也各只有 10/30 取得，完整性未确认。
- 如果确有下载链接场景，`--url_ext pdf` 可单收一个不带点的 ASCII 字母数字后缀，在所有已验渠道用 P 最后一段末尾的 `.pdf` 忽略大小写匹配，忽略查询和锚点。`/report.pdf?v=2` 命中，`/download?id=2` 即使真是 PDF 也不命中。重定向、动态路径和伪后缀使它不能充当 `filetype`。Jina 同样待验 U。

### 3.2 去重、排序和不足时的处理

- **先逐条验，再合榜，再限额。** 标原位次 → 验 URL、频道、域名、路径、标题及其他条目条件 → 同一渠道同一 K 只留最靠前的合格票 → 跨渠道同 K 合并并排序 → 全局 H 配额 → `limit`。只让合格出处供字段；启用展示条件时先按最终展示规则截片段，保留同一合格记录的标题、片段和链接作为展示组，避免合并换字段后失去命中。不能先按主机合票，否则同站不同页面会互相抬分。
- **粒度固定。** 沿用[首轮 §4](report-astra.md#4-rrf-与去重)：保留原链接，K 规范协议、主机、默认端口，去普通页内锚点和明确跟踪参数，保留哈希路由、疑似签名查询、其他查询顺序、路径大小写、非根尾斜杠。不要合并 HTTP/HTTPS、裸域/www、同标题、同摘要或近似正文。若只想同站少占位置，用 `--max_per_host 1`，仍然是各页独立计分。
- **相关性沿用顺位融合**：每家每 K 一票，累计 `1/(60+R)`，分高在前，同分按最佳原位次、K 字典序。删掉前七条，第八条仍是 `1/68`。没有必要为唯一默认行为加 `--sort relevance`。
- **日期排序不随时间筛选一起上线。** 仅论已取池，§2.2 五家通用榜有过至少一个日期候选；若跨不同榜型数渠道，上限是 6/7（加 Tavily news），真正限定新闻则仅 Brave、Exa、Tavily 三家有对应榜和日期样本。Brave `page_age` 无时区，可能是更新；Tavily 返回日期也可能是估计。六家混合样本缺日期共 **92/194**，有值不等于口径相同。无日期放末尾也会系统性压低部分来源；不能用采集日、更新日补发布日，时间下推更不能换算成排序。
- **不足就少返，不撤条件。** 可沿用[上轮 §3.1–3.2](report-astra-2.md)一次取候选的预算，有淘汰时目标 `min(2 × limit, 10, 已验证请求量)`；不按条件个数叠乘，不自动追加付费查询。已有普通榜各取 10 条，限定 `nodejs.org` 后 Exa、Keenable、Perplexity、Tavily 分别剩 5、1、4、0；改成原生单站请求各有 10 条。路径只会更窄。这是召回代价的例子，不是路径实测。记录逐家动作、缺字段/不匹配/去重/超额数、最终不足；错误或结构未验不冒充零结果。

### 3.3 拼查询运算符不是通用适配

[公共解析](../platypus/source-code/src/providers/arguments.ts)保留查询字符串，Brave、Jina 发 `q`，其余发 `query`。**字符串送达与搜索引擎按运算符执行是两回事。** 本地仅 Keenable 明写搜索运算符，并举 `site:` 加 `OR` 的多站例子；单站路径优先独立 `site`。没有据此确认它或其他六家对 `filetype:`、`intitle:`、`inurl:`、`-词`、双引号短语的逐项语义。

引号转义、负号、原查询中的 OR 优先级、分词、查询长度和上游改写都可能改变请求；网关还可能换检索渠道。拼接既可能被当普通词，也可能漏掉本来合格的结果，后筛补不回来。不要自动拼，不增加覆盖数。未来只有逐家证实语法、组合与边界，且不破坏原查询时，才考虑作为召回优化；可验输出仍复核。不同于它，Brave 哨兵填的是已知结构化区间的缺端，有给定实测且能说清截断在哪一天。

## 4. 修正 Brave 时间覆盖与区间语法

### 4.1 从「单边跳过」改为「把缺的一端补齐」

修正[上次时间复查 §1、§4](report-astra-time.md)。依据是[任务中给出的 CLI 实测](task-astra-fields.md)，不是本次重新调用：`2018-01-01to2018-12-31` 返回的 3 条 `page_age` 都在当年；以 1970、1900、1000、0001 年元旦为起点到 2020 年底的范围均被接受，见 1998、2017、2020 年结果；截至实测当天 2026-12-25 及截至未来 2027-12-31 的两次范围也被接受。**证明可用区间表达常见单边请求，不证明无限边界、首尾日必含、时区、同日范围或全部年份组合。**

|普通网页时间条件|上轮 → 修正后的上游覆盖|加显式 AnySearch 后筛|排除网关 / 再排除未验 Jina|
|---|---|---|---|
|只给 `--after`|4 → 5（4 直接单边 + Brave 补终点）|5/7 → **6/7**|5/6；5/5|
|只给 `--before`|4 → 5（4 直接单边 + Brave 补起点）|5/7 → **6/7**|5/6；5/5|
|同时给两项|5 → 5（均原生区间）|6/7 → **6/7**|5/6；5/5|

保持“晚于 / 早于”**不含输入日**。设 `A` 是 after，`B` 是 before，`L=A+1 日`，`U=B−1 日`，`D` 是请求开始时固定的系统 UTC 日期。接受补零的 `YYYY-MM-DD`，按真实日历跨月、闰年运算；非法日期、溢出、两端同时给出且 `L>U` 预检拒绝。`L=U` 是合法的一整天，不代表所有上游都确认接受。

|渠道|只给 after|只给 before|两者都给及注意事项|
|---|---|---|---|
|Brave|`freshness=LtoD`|`freshness=1970-01-01toU`|`freshness=LtoU`，日期都展开为 `YYYY-MM-DD`，不加空格；页面时间非纯首发|
|Exa|`startPublishedDate=L` UTC 日首|`endPublishedDate=U` UTC 日末|两项并传，ISO `T00:00:00.000Z` / `T23:59:59.999Z`；相等时刻未确认|
|Keenable|`published_after=L`|`published_before=U`|两项并传，日期型含收到的两端，依据上轮时间复查|
|Perplexity|`search_after_date_filter=MDY(L)`|`search_before_date_filter=MDY(B)`|两项并传，`MDY` 是 `MM/DD/YYYY`；after 含日，before 边界未确认|
|Tavily|`start_date=A`|`end_date=B`|两项并传，是否含端点未确认；上轮建议同时发 `filter_by_published_date=true`，本地专页未写，组合未确认，不用它增加覆盖|
|AnySearch|`d>A`|`d<B`|`A<d<B`；仅显式加入时从 `data.results[].published_at` 取有时区的绝对时间转 UTC 日，未知剔除；样本仅 4/24 可比|
|Jina|未确认|未确认|原生及可比日期都未确认，跳过|

**实际发什么。** 按实测日 `D=2026-12-25` 举例：`--after 2026-11-30` 给 Brave `2026-12-01to2026-12-25`；`--before 2021-01-01` 给 `1970-01-01to2020-12-31`。不要把示例日期写死。Brave 只有缺一端才补，用户给的双端不裁到 1970 或今天。

**有限哨兵必须说明。** Brave 只给 after 不含未来页，只给 before 默认不覆盖 1970 年以前；返回实际下推区间。若单独传 after 且 `L>D`，或单独传 before 且 `U<1970-01-01`，不倒置、不悄悄丢条件，首版视该家不适用；自动模式说明跳过，显式点名或无可用渠道则预检报错。更早起点已有接受样例，但不把 `0001` 当无限过去。起止同日能否被 Brave 接受未确认，若请求被拒记该家失败，不放宽重搜。这些边界情况下 5 家下推不是无条件保证。**凡已下推，一律不以返回日期再筛一次**，包括 Brave；只对未下推的 AnySearch 做上述日期后筛。

### 4.2 要不要 `--range` 或 `--between`？

**推荐只保留 `--after A --before B`**。它已经完整表达开区间 `A < 日 < B`，允许任一端省略。上游是一个字段还是两个字段，应由适配器处理，不必让用户学两种等价输入。比如要 2018 全年，写 `--after 2017-12-31 --before 2019-01-01`，Brave 发 `2018-01-01to2018-12-31`。

- 如果 `--range 起:止` 也是开区间，纯重复，容易误以为含首尾；`--range` 还没有说明范围指日期。`--between 起 止` 两个值又不符合[现有解析器](../platypus/source-code/src/providers/arguments.ts)每个选项取一个值的方式。
- **只有为免用户自己推前后一天才值得加**：备选 `--between 2018-01-01:2018-12-31`，单个值，明确闭区间 `[起,止]`，允许同日，不能留空或倒序，与 `--after`、`--before` 任一项互斥，混用或重复直接报错。统一入口解析后令 `L=起、U=止`，需开边界时再算 `A=起−1 日、B=止+1 日`，溢出报错；复用同一张映射表，不直接把 `between` 送上游，不提高覆盖。首版不同时推出这两套写法。

---

本次仅核查指定本地文档、适配器、历史报告、脱敏样本和任务所附实测；未调用搜索 API，未读取环境配置，未修改代码或旧报告。
