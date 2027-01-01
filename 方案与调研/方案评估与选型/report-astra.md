<!--
doc-meta
类别: 方案与调研 / 方案评估与选型
原始路径: git 42ee070^:docs/research/report-astra.md（原仓库路径，2026-12-27 随 42ee070 删除）
日期: 2026-12-25
方案相关性: 历史设计评估（最小交集抽象模型可行性；方案1/2 前身）
备注: 历史归档（来自 42ee070^）；正文未改动
-->
# Platypus 最小交集：统一网页结果，不统一原生 API

**建议做。** 保留 skill + 单文件 CLI 和原路由器。新入口只承诺「给一段搜索词，最多返回 N 条去重网页，能追到每家原排名」。`query` 是 9/9 的原生交集；条数有 8/9 能下推，作为**最终上限**可覆盖 9/9。时间、语言、地区、新闻放到可协商层，不承诺九家等价筛选。

**上线瓶颈是读响应，不是发请求。** 本地只有 AnySearch、Perplexity 两家写清了列表、标题及 URL 路径；Keenable 只确认列表和片段，另六家连列表路径都没写明。建议先定协议、用前两家验证整条管线，再逐家放行；不能把九个能发请求的 adapter 当作九个已可融合的来源。本次只读本地材料，未请求上游。下文矩阵为现状，其余为设计建议。

## 1. 输入能力矩阵

每行同名依据：`source-code/src/providers/<名称>.ts`（含 help）及 `references/provider/<名称>/{common,advanced}.md`。另核 `SKILL.md`、`references/config.md`。**不支持**指当前接入无足够本地依据，不断言上游没有；能透传任意键不等于支持。下表 `D` = YYYY-MM-DD，`T` = ISO 8601 UTC 时间戳，`M` = MM/DD/YYYY；条数均为整数，只列示例表示上限未确认。分两表横读同一行。

|渠道|query（非空字符串）|limit|新鲜度 / 起止时间|include_domains|exclude_domains|
|---|---|---|---|---|---|
|anysearch|`query`|`max_results` 1–10|不支持|不支持|不支持|
|brave|`q`|`count` 如 5|`freshness` pd/pw/pm/py（1/7/31/365 天）或 `DtoD` 两端日期|不支持|不支持|
|exa|`query`|`numResults` 如 5、10|`startPublishedDate` / `endPublishedDate` T，发布|不支持¹|不支持|
|jina|`q`|`num` 如 5|不支持|不支持|不支持|
|keenable|`query`|`max_results` 1–50|`published_after` / `published_before` 发布；`acquired_after` / `acquired_before` 索引；日期、ISO 或 `7d` 等|`site` 单站字符串，可含路径|`exclude_domains` 字符串数组或 null，≤2000 项、每项 ≤2048 字节，清理后 ≤1000 个不同项|
|ollama|`query`|`max_results` 默认 5、最大 10|不支持|不支持|不支持|
|perplexity|`query`（单串）|`max_results` 1–20，people 可至 50|`search_recency_filter` hour/day/week/month/year；`search_after_date_filter` / `search_before_date_filter` 发布，`last_updated_after_filter` / `last_updated_before_filter` 更新，均 M|`search_domain_filter` 域名数组 ≤20，每项 ≤253 字符²|不支持²|
|searxng|`q`|不支持|`time_range` 如 month，依实例和引擎|不支持|不支持|
|tavily|`query`|`max_results` 如 5|`time_range` day/week/month/year；`start_date` / `end_date` D|`include_domains` 字符串数组（adapter help）|不支持|

¹ `SKILL.md` 仅以 `--includeDomains '["example.com"]'` 示范 JSON 传参，未指明渠道；Exa 本地专页与 help 未确认，不据此计入。² Perplexity 仅明确域名数组和正向示例，白名单严格性待验；不推定负号代表排除。Keenable 可在搜索词写 `site:` 与 OR，不等于原生多站数组。

|渠道|language|country / region|类型 / 类别|正文、片段及深度|offset / 分页|安全搜索|
|---|---|---|---|---|---|---|
|anysearch|`language` 非空串，如 zh-CN、en|`zone` cn/intl，非国家|省略为通用；`tag` 已发现的 `domain.sub_domain` + `params` 对象|不支持深度；`format` json/markdown 只改 content 表示，片段和内容可缺|不支持|不支持|
|brave|`search_lang` en/zh-hans，偏好|`country` US/CN|`result_filter` web/news，可逗号多选|不支持|不支持|不支持|
|exa|不支持|`userLocation` US/CN，用户位置|`type` auto/fast/deep；`category` news、research paper、company、people 等|`contents` 对象，如 `{"highlights":true}` 摘录或 `{"text":true}` 正文|不支持|不支持|
|jina|`hl` 如 en|`gl` US/CN|`type` web/news/images|不支持|`page` 整数如 2|不支持|
|keenable|不支持|不支持|不支持类别；`mode` pro/realtime 是模式|`snippet_max_length` 180–10000 字符，返回正文片段|不支持|`safety_mode` off/moderate/strict|
|ollama|不支持|不支持|不支持切换，仅网页|不支持|不支持|不支持|
|perplexity|`search_language_filter` 两位 ISO 639-1 数组 ≤20|`country` 两位 ISO 3166-1|`search_type` web/fast/people|不支持调深度，有 snippet|不支持|不支持|
|searxng|`language` 如 en/zh-CN，待实例验证|不支持|`categories` general/news 等；`engines` 如 google,bing，依实例|不支持|`pageno` 整数如 2|不支持|
|tavily|不支持|`country` 如 united states/china，仅 general|`topic` general/news/finance|`include_raw_content` true 请求正文；`search_depth` basic/advanced 是检索深度|不支持|不支持|

## 2. 输入分层：不要让一个筛选条件悄悄失效

**A · 必备契约**（映射见上表）

|统一字段|类型、默认|执行规则|
|---|---|---|
|`query`（CLI `--search`）|必填字符串，无默认|拒绝空白；保留原文，不改写运算符、不自动翻译。Brave/Jina/SearXNG 用 `q`，其余用 `query`。|
|`limit`|整数，默认 5，建议允许 1–50，越界报错|最终列表上限，非每家保底。每家取前 `min(limit,10)` 作候选，控制开销和投票深度；按各家已验证上限再取小。AnySearch/Ollama 上限 10，Perplexity web 20，Keenable 50；Brave/Exa/Jina/Tavily 上限未知，初期只取至本地示例 5/10/5/5，非厂商上限。SearXNG 只取首页、本地截断。记录实际请求量及截断原因；去重后不足不补页。|

例如单家 Exa 请求 30 条，首版最多给 10 条，返回 `candidate_cap` 提示；想控制原生数量用路由器。通用检索默认走各家网页入口：Brave `result_filter=web`、Jina `type=web`、Perplexity `search_type=web`、SearXNG `categories=general`（实例支持时）、Tavily `topic=general`；其余不指定垂类。AnySearch 仍可能自动选源，不保证纯网页，只收有效网页链接。

**B · 可选协商**（均默认不传；家数是有对应请求能力的上界，不是已通过响应验收的家数）

|字段|覆盖与转换|无法满足时|
|---|---|---|
|`recency` day/week/month/year|5 家有基础映射：Brave pd/pw/pm/py，Perplexity、Tavily 同名值，Exa、Keenable 用同一 UTC 基准回推 1/7/31/365 天作发布下界；SearXNG 另有 month 示例，验后才开|属于近期检索要求，跳过不支持者；标注相对窗口近似，不能承诺发布时间。|
|`since` / `until` 日期 D，与 recency 互斥|双端 5 家：Brave 拼 `2025-01-01to2025-01-31`；Exa 转 UTC 日首/日末 T，Keenable 用发布日期 D，Perplexity 转发布 M，Tavily 用 D。单边仅后四家|跳过不支持者；校验真实日期、起止顺序。表达目标自然日范围，边界包不包含由上游决定，不用更新时间替代。|
|`language` 单串|5 家有入口；首版 en → AnySearch/Brave/Jina/SearXNG 的 en、Perplexity `["en"]`；简中 zh-CN → AnySearch、Brave zh-hans、SearXNG 示例待验。Perplexity 的 zh 仅代表中文，不等同简中|作为偏好，不能映射的家保留并列入 `ignored`；不保证语种纯度。|
|`country` US/CN|5 家：Brave、Exa、Jina、Perplexity 传代码；Tavily 转 united states/china，仅 general|偏好，同上；新闻下 Tavily 忽略并标注。不把 US 映成 intl。|
|`category` general/news|通用走 A；news 有 5 家：Brave、Exa、Jina、SearXNG、Tavily，按矩阵类别键传 news|新闻是类型约束，不用普通网页冒充；无新闻列表解析器或实例不支持则跳过。|

多约束取能力交集。自动模式按上述规则记录跳过；显式点名遇硬约束不兼容，或任一偏好在全体计划参与者中无人能用，**发请求前报错**并指出冲突。比如 Jina 可搜新闻但无日期参数，不能用它满足「上周新闻」。

**C · 留给路由器。** 正向域名最多 3 家（含单站），明确排除仅 1 家；不要把本地删链接等同于限制检索范围。正文请求 2 家、片段长度 1 家、页码 2 家、安全模式 1 家，均不统一；多榜翻页还需要跨请求的去重状态。保留 AnySearch 垂类发现与 Markdown、Exa deep、Perplexity people/更新日、Keenable 索引快照 `query_time` 和卡片控制等原生语义。`safety_mode` moderate/strict 还与 `disable_cards=true` 冲突。抽象层遇 C 层参数报错并提示原生入口，不静默丢弃。

## 3. 输出：稳定的是链接、顺位和出处

以下是**拟定输出**。表内 **? = 未在本地文档确认，需实测**，不是字段必然不存在。列名为统一字段，格内是相对列表条目的原生键。任何一家均不假设有可比原分或显式 rank；确认有序列表后按原数组位置从 1 编号。

|渠道|列表路径|title|url|snippet|content|published_at|原 score|依据 / 缺口|
|---|---|---|---|---|---|---|---|---|
|anysearch|`data.results[]`|`title` 可空串|`url`|`snippet` 可缺|`content` 可缺|?|?|advanced.md；先验 `code=0`|
|brave|?|?|?|?|?|?|?|common.md 仅参数；SKILL 说有 URL，web/news 分验|
|exa|?|?|?|?|?|?|?|common.md 的 contents 是请求，不是响应路径|
|jina|?|?|?|?|?|?|?|common.md 未列响应，web/news 分验|
|keenable|`results[]`|?|?|`snippet`|?|?|?|keenable.ts + config.md；不用废弃 description|
|ollama|?|?|?|?|?|?|?|common.md 仅 query 和数量|
|perplexity|`results[]`|`title`|`url`|`snippet`|?|`date` 可选，发布语义待验|?|advanced.md；另有 `last_updated`，不混用|
|searxng|?|?|?|?|?|?|?|searxng.ts 强制 JSON，不确认结构|
|tavily|?|?|?|?|?|?|?|common.md 的正文开关不能证明返回键|

上述六家列表未知的渠道，其 `advanced.md` 只给外链，通用 `request.ts` 只检查 HTTP 200 并读文本。不能套用别家的 `results[]`。Keenable 即使校验了数组，也还不能据此写 URL 提取器。

|层次|字段和约束|
|---|---|
|外壳|`version`、`query`、`limit`、`filters`、`status`（ok/partial/failed）、`elapsed_ms`、`providers[]`、`results[]`。总耗时为墙钟时间，不是各家相加。|
|每家|`provider`、`status`（ok/empty/skipped/timeout/error）、`elapsed_ms`（未发为 null）、`reason` 安全错误码、`http_status`、`request_id`、`applied`、`ignored`、`warnings`、`requested_limit`、`received`、`dropped`、`accepted`。可将 AnySearch `request_id`、Perplexity `id` 用于追踪；不把服务端耗时当本地耗时。|
|每条|`rank` 最终整数、`score` RRF 数值、`url` 可引用原链接、`canonical_url` 去重键、`title`、`snippet`、`content`、`published_at`、`provenance[]`、`field_sources`。可选文本缺失、空白或类型不符统一 null，不拿标题填摘要。发布日期仅在语义与格式已验后输出 ISO 日期或带时区时间，不虚构时分秒。|
|每个出处|`provider`、`source_rank`、`original_url`、`source_score`（未知为 null）、`date_raw`、`updated_raw`、`rrf_contribution`；`field_sources` 按字段引用出处。Perplexity 先原样保存 date 和 last_updated。|

已知列表为空是 `empty`；无合法 HTTP(S) URL 的项丢弃计数。列表缺失、业务错误、非 JSON 或非空列表全部无法解析为链接，记 `error`，不伪装零命中。默认不主动索取全文，已有内容只接收已确认类型，建议每条片段/内容分别截至 1000/5000 字符并标注截断，限制下游体积。

## 4. RRF 与去重

1. **保守合并。** 用 Node URL 解析绝对 HTTP(S) 地址，拒绝含用户凭据的链接；协议、主机小写，去默认端口和普通页内锚点，保留 `#/`、`#!` 路由。仅删明确跟踪键 `utm_*`、`gclid`、`fbclid`，疑似签名链接保留完整查询。其余参数含顺序、重复值、路径大小写、非根尾斜杠均保留；不合并 http/https、www/裸域，不联网跟跳转。原链接另存。
2. **每家每 URL 一票。** 同榜重复取最靠前的原位次，不因丢弃坏项重排。`score = Σ 1/(60 + source_rank)`，只加命中榜，等权、用未舍入值排序；同分依次看最佳原位次、规范 URL 字典序。单家也走同管线，去重后相对顺序不变。原分不参与，网关不按内部引擎拆票。
3. **明确偏好及代价。** 取常用基线 k=60，短榜偏向跨源一致：两家第 5 名约 0.03077，高于一家第 1 名约 0.01639。不是独立证据数或可信度；先积累标注查询再考虑调 k、权重。
4. **按字段选材。** 按原位次优先、同位次按渠道名字典序选代表 URL 及首个非空标题；片段和内容分别挑非空、未截断优先、再按原位次和渠道名，绝不跨站拼接。保留全部投票出处。已确认发布日期互相冲突时顶层置 null 并标注冲突。融合排序后再截 `limit`、编最终名次，不依赖异步完成顺序。

## 5. 谁参加，谁付费，谁失败

|问题|推荐策略|
|---|---|
|「所有可用」|从 `src/index.ts` 注册表取九家，依次检查配置、已验解析器、默认参与策略、能力。沿用 `list` 的必需变量非空白检查：除 SearXNG 要 `PLATYPUS_SEARXNG_BASE_URL` 外，其余八家要对应 `PLATYPUS_<大写渠道>_API_KEY`。只读一次配置；显式文件键优先、空值遮蔽系统值，未指定不自动找文件。`list` 不变，仍只表示已配置，不探活。|
|缺配置、未验收|自动模式不请求，记录 `not_configured` / `schema_unverified`；显式点名任一家不合格则整批预检失败，避免部分扣费。`SKILL.md` 漏列的 Jina、Ollama、SearXNG 在注册表和 config.md 均存在，验收后同等默认参与。SearXNG 须启用 JSON，实例可能再扇出，不能当作多个独立来源。|
|AnySearch|推荐默认不叠加，标 `gateway_opt_in`；用户可单选或放进子集。它已路由、融合、重排，再投票会放大重叠来源并另耗额度。若只有它可用，提示显式点名，不静默收费。代价是默认不含该英语强项；若产品坚持配置即参与，可改默认纳入并警示重叠。|
|并发和超时|并发池 4，每家出队时建独立 AbortController，默认 30 秒，覆盖响应读取、重试等待；超时不取消同伴。默认最多 8 家两波约 60 秒，显式九家三波约 90 秒，非全局 30 秒。调度器不重试；保留 Keenable 429/5xx 含首次最多 3 次，遵守 Retry-After，402 不重试（以源码和 config.md 为准，区别于 SKILL 总述）。|
|结果与退出|至少一家 ok/empty 即退出 0；有实际调用失败或已配置渠道因能力/未验跳过则 partial，未配置或策略排除不算故障。全空无故障仍 ok。无人能执行或全失败输出 failed、空列表、原因，退出 1；语法错误走 stderr、退出 1。|
|成本提示|发出前 stderr 列拟调用渠道、数量、网关和 AI 附加开销，stdout 留给结果。`limit=1` 也可能每家各计一次；重试另计，不臆估金额。控制费用和搜索词外发范围靠显式子集，不自动补搜或升级深度。|

## 6. CLI：以入口而非渠道名决定输出类型

- 原样保留 `[全局] search <provider> --query … [原生参数]` 及 `[--env 文件] list`。按选项元数从左到右解析，遇原生子命令即停止解析包装器，不全局扫描后面的 `--search`；`list` 仍仅允许 `--env`。
- 新形态 `[全局] [--provider 名称或逗号列表] --search "词" [统一选项]`。`--search` 必须且仅一次，不混用 `--query`、子命令或原生参数。建议首版支持子集，去两侧空格；空项、重复、未知名称报错。单家也返回相同 JSON。**`--provider zhihu` 或 `doubao` 无论单选混选都拒绝并指向原命令**，避免暗换输出类型。知乎返回 `choices[].message`，豆包固定 image，并非网页榜；即使 SKILL 概述提到域名/日期，豆包 adapter 白名单也没有这些键。
- `--env`、`--provider-timeout`（正整数秒、沿用计时器上限）、`--ai`、`--prompt`、`--ai-timeout` 都放在 `--search` 前，后两项依赖 `--ai`。新模式 AI 只对有结果的融合列表做一次清洗，发送搜索词与限长结果，不传失败正文或九份原始包；独立超时默认 120 秒，成功只出纯文本，部分失败提示走 stderr。无结果不调用 AI，输出文本状态；清洗失败退出 1，诊断只含安全摘要。要机器读取出处就不加 `--ai`。旧模式仍清洗单家原文。

以下为拟议用法，`platypus` 只是 `node {skill_path}/scripts/platypus.js` 的简写，并非新增全局安装；示例假设相应解析器已放行，配置路径仅示意。

```bash
platypus --search "开源搜索引擎"
platypus --provider exa --search "检索增强生成" --limit 5
platypus --provider exa,tavily,brave --search "芯片发布" --category news --recency week
platypus --env /path/to/config.env --provider-timeout 15 --provider perplexity --search "Node.js" --since 2025-01-01 --until 2025-01-31
platypus --ai --prompt "保留来源链接" --ai-timeout 60 --provider anysearch --search "fetch API" --language en
platypus search exa --query "网页检索" --contents '{"text":true}'
platypus search zhihu --query "如何选通勤自行车" --model zhida-fast-1p5
platypus search doubao --query "山东大学" --DocCount 5
```

## 7. 内部接口和改造量（不改变原生行为）

`source-code/src/providers/types.ts` 的 `SearchProvider` 只有 `help` 和 `run(args, getConfig, signal)`，后者回传 `query`、字符串 `rawResponse`。建议旁挂可选的归一化适配器，而不是把九家字段塞进 `run`。它声明就绪状态、能力（含取值与组合条件）、候选上限、默认策略，负责将统一请求规划为原生参数、调用共享发送器、解码为有序命中与诊断。融合器只看命中，不依赖厂商 JSON。

|预计文件（相对 source-code/src）|量级|边界|
|---|---|---|
|`index.ts`、`providers/types.ts`，新增 `search/cli.ts`、`search/plan.ts`|中|保留老分支与 `requiredProviderConfig`，增加判别式入口、类型校验、预检和协商。`config.ts` 不必改。|
|`providers/{brave,jina,searxng,exa,ollama,tavily}.ts`、`providers/request.ts`|中|前三家复用 GET 的 q、URL 编码及 SearXNG 强制 JSON；后三家复用 POST JSON、原端点和鉴权。把解析 argv 后的发送步骤抽成接收结构化参数的内部函数，抽象分支返回安全错误类别。|
|`providers/{anysearch,keenable,perplexity}.ts`|中|拆出并共用白名单校验与发送，前两家复用已解析对象同时保留原文，严守 AnySearch 错误隔离、Keenable 重试预算、Perplexity 组合限制。无需重写 HTTP。|
|新增 `search/adapters/` 九家映射与验收样本|大|逐渠道、逐类别确定数组路径、顺位、空值、业务错误；未知解析器默认关闭。`arguments.ts` 仍服务原生 CLI，避免把对象拼回 argv 再触发通用数字、布尔、JSON 转型。|
|新增 `search/{dispatch,normalize,rrf}.ts` 及本机测试|中至大|并发、独立超时、状态汇总、URL 键、稳定排序、出处与预算；验证单家顺序、重复 URL 只投一票、乱序返回、部分超时与全空。|
|`ai/clean.ts`、`ai/failure.ts` 接入点；帮助、新统一入口参考页、根目录 `scripts/platypus.js`|小至中|复用清洗客户端，隔离新诊断；按 `source-code/README.md` 做类型检查、lint、重建单文件 CJS，不加运行时依赖。原生 references、用户维护的 SKILL.md 及两个特殊 adapter 不动。|

## 8. 上线前需核实的风险

- **证据不足。** 本次九家均未实测。AnySearch、Perplexity 的 advanced.md 有历史成功记录，不等于全参数验收；Brave、Tavily 的迁移前记录也不能当新入口样本。优先补 Exa（目标单家示例）、Keenable（缺链接键），再补 Brave、Jina、Ollama、SearXNG、Tavily 的脱敏成功样本、空列表及错误形态。独立验收新闻分区、卡片与实例变体，不能靠递归找 URL 猜主榜。
- **格式与语义。** AnySearch 固定 `format=json`，省略 tag/params；markdown 只改变 `data.results[].content`，外壳仍是 JSON，勿从 Markdown 提取新投票。正文、摘要、摘录不是同类；发布日期、索引日、更新日不可互换，Keenable 日期型 before 含 UTC 当天，其他边界不可照搬。`score` 仅是本次参与集的融合值，不跨查询比较。
- **错误泄漏。** `requestJson` 可能把错误正文拼进异常，新外壳、stderr、AI 和诊断均不可直接复制异常文本。AnySearch 402 正文可能含完整凭据，必须保持不读正文、仅安全状态和请求 ID；HTTP 200 也须验业务码。对聚合输入限长，网页内容视作不可信数据。

## 9. 请项目主人逐项拍板

|选择|推荐及理由|
|---|---|
|九家齐发版，还是逐家放行？|逐家。先用两家已知路径验融合；Exa 验收作为兑现单家示例的发布条件。|
|`limit` 是每家数量还是最终数量？|最终最多 5 条为默认、允许至 50，每家最多取 10 且明示不足；费用与输出体积更可控。|
|时间、类别、语言、地区一律严格吗？|时间和新闻按硬约束选源；语言、国家按偏好并报告忽略。域名等少数能力留原生。|
|网关自动参加还是显式加入？|AnySearch 显式加入，避免重复付费与相关投票；SearXNG 等已配置且通过验收者不因 SKILL 漏列被排除。|
|是否首版就做子集和特殊渠道别名？|做逗号子集控制成本；不做特殊别名，统一入口永不意外返回直答或图片包。|
|排序和执行是否对用户开放调参？|先固定等权 k=60、并发 4、每家默认 30 秒可调；部分成功退出 0 并附状态，降低调用方重试整批的概率。|
|新模式是否支持 AI？|支持显式融合后清洗一次；默认仍为可审计 JSON，不为每家再付一次清洗成本。|
