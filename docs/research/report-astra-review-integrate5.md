# Platypus 五渠道接入审查｜2026-12-25

**修完再发（需改进）。P0 0 项，P1 2 项，P2 4 项，P3 3 项。** 五家在统一入口遇到 HTTP 200 业务错误时仍会输出上游消息；Epochal 会把合法的部分重叠域名条件发成 HTTP 400。前者用无敏感信息的本地响应复现，后者由真实接口正反对照确认。未观察到真实凭据泄漏。

11 家候选、默认分档与 RRF、配置覆盖、Brave `site:` 修复均通过。类型检查、lint、26/26 测试和隔离重建通过，脚本逐字节一致。**本轮 Parallel 真实请求仅 1 次，`fast`，请求 6 条，无重试**；其余 Parallel 检查使用已保存样本或离线响应。未改项目代码、配置或发布产物。

审核对象为 `~/workspace/platypus/` 实际文件（非 Git 工作树）；对照同级 `platypus-github` 干净快照 `ea252d7`，不把镜像当成本次交付。下文 `src/` 相对 `source-code/`。按 `task-agy-integrate-5.md:7–26` 的最新明确口径验收，覆盖 `report-consolidated.md:148–171` 较早的准入建议；`platypus-TODO.md` 尚未决定的概率抽样、日期闭区间不作为缺陷。保留当前同档随机、权重降序和日期开区间。

## 分级问题与修复建议

### P0：未发现

### P1：发布前必须修复

**1. 统一入口的业务错误正文仍进入正常输出，降级成功也会携带。** `src/search/adapters.ts:38–45,238–259` 的禁止读取正文名单只覆盖非 200；`src/search/results.ts:37–57,77–81` 在通用 `error` 分支提取上游字符串，`adapters.ts:190–204,296–297` 经有限替换后同时写入 `failures[].reason` 和 `providers.*.reason`。本地让五家依次返回 200、`error.message` 含普通测试标记，再由 Exa 成功：五家均正确归 `upstream_error`，但 **5/5 的 reason 仍含标记**。Parallel 另带 `type:"error"` 时不回传，不能覆盖通用分支。结果还可能随 `--ai` 交给清洗环节（`src/index.ts:190–214`）。这是错误文本透传，不是说本次实测泄露了真实凭据。现有 `src/search/search.test.ts:833–863` 只验证了 403。

**建议：** 五家统一丢弃上游业务错误详情，只留固定类别、HTTP 状态和经校验的追踪 ID；结构错误保留本地生成的固定诊断。补 200 业务错误、含/不含 `type`、部分成功及降级成功测试，断言完整输出不含正文标记，而不只查 `kind`。

**2. Epochal 域名交集部分重叠会导致整家不可用。** `src/search/options.ts:197–205` 只在包含域全部被排除时拒绝；`src/search/plan.ts:89,102–109` 将两表原样下推。[Epochal 参考](https://docs.epochal.com/reference/search.md) 规定同一条目不能出现在两表。实测单选 `Node.js fetch`，`limit=2`，包含 `[nodejs.org, github.com]`、排除 `[github.com]`，返回 **HTTP 400 / http_error / 退出 1**；仅从包含表删掉 `github.com`，排除表不动，**200，收到 4 条、返回 2 条**。两者按公共语义等价。本地复核不能挽救已被拒绝的请求；融合会少一家来源，优先级会无谓降级。

**建议：** Epochal 规划时先移除被排除域完全覆盖的包含项，保留合法父域下的子域排除和本地复核；不可将空白名单退化成全网。补完全互斥、部分重复和父子域用例。

### P2：局部错误、召回与计费边界

**3. Epochal `site_path` 只推主机，浪费有限候选。** agy §3.1 如实描述了代码，但不满足“原生优先”。[官方 Search 指南](https://docs.epochal.com/docs/search.md) 支持 `domains` 传主机加路径；`src/search/plan.ts:89,107` 仅用主机。实测 `Next.js App Router hydration`、路径 `nextjs.org/docs/app/getting-started`，统一 `limit=3` 上游取 6，**5 条因路径丢弃，最终仅 1 条**。对照用单家原生字段 `--domains '["nextjs.org/docs/app/getting-started"]'`、`limit=6`，上游同取 6，**6/6 均命中该路径**。建议在上游长度许可时下推规范主机加路径，仍执行精确主机和路径段复核，超长退回主机。

**4. Epochal `before` 少覆盖最后一秒。** `src/search/options.ts:208–212` 令 U=B−1 日，`plan.ts:18–21` 生成 `U T23:59:59Z`；[官方参考](https://docs.epochal.com/reference/search.md) 明确 `published_after` 含端点、`published_before` 严格早于端点。离线捕获 `--before 2024-06-26` 发出 `2024-06-25T23:59:59Z`，会排除该秒及其小数部分。`search.test.ts:723–724` 和 `references/search.md:41` 也固定了该写法。建议上界传 **B 当天 UTC 零点**，下界保留 L 当天零点；这不改变用户开区间语义。

**5. Parallel 控费只对自动模式有硬保证，单家有未校验的覆盖，原生费用说明不完整。** `src/search/options.ts:192–196` 禁止自动模式额外参数，`plan.ts:86,133–145,180–206` 则把单家的 `mode` 当可覆盖默认值；`src/providers/parallel.ts:7–16,44–62,69–74` 仅原生命令调用校验器。离线捕获 `--provider parallel --mode null` 确实发出 JSON `null`，显式 `advanced` 也能发出，原生 `advanced_settings.max_results=20` 照发。[接口参考](https://docs.parallel.ai/api-reference/search/web.md) 允许空模式且说明省略时默认 `advanced`，**未实扣、不能断言 null 的计费档位**。另 `--mode turbo --site_path docs.python.org/3` 仍发路径，而[来源策略](https://docs.parallel.ai/resources/source-policy.md) 明确该档不支持路径。`references/provider/parallel/common.md:5,14–17` 提示绑卡但列出 1–20 条时没说明[前 10 条以外每条另收 $0.001](https://docs.parallel.ai/getting-started/pricing.md)。

**建议：** 区分“默认”与“锁定”；统一入口按锁档要求固定 `fast`，至少拒绝 `null` 和非法档位，明确主动高价覆盖是否仅允许原生命令。保留 `turbo` 时只下推主机并本地验路径；原生提示超 10 条加价，对超预算参数要求显式确认。自动模式没有发现升档或补发。

**6. 五家旧式 `search <provider>` 的错误处理不等同于统一入口。** `src/providers/epochal.ts:113–125`、`parallel.ts:77–89`、`you.ts:51–63`、`tinyfish.ts:81–93`、`linkup.ts:85–97` 直接拼入响应头，判断 `!response.ok` 而不是 `status !== 200`。本地 401 回放：五家均未输出正文，但 **5/5 将含空格的无效请求 ID 写入 stderr**；统一入口会用 `src/search/results.ts:31–35` 剔除。`report-agy-integrate-5.md:119` 所称两入口均安全校验且所有非 200 均取消正文不成立，其他 2xx 还会继续读取。建议共享追踪 ID 校验、状态判断和固定错误输出，明确重定向处理，给原生命令补异常响应测试。

### P3：可观察差异和文档

**7. TinyFish `requested` 容易被理解为实际向上游请求的条数。** `src/search/plan.ts:84–86,159–168,204–209` 并未发送数量字段，但 `adapters.ts:214` 记录通用候选数。实测 `--limit 1`，`requested=1 / received=10 / accepted=10`，最终 1 条；单日融合记录 6、实收 9。截断正确。建议在 `references/search.md:56,63` 说明该值是规划数、TinyFish 固定取一页；需要真实出站数量时另表无此参数。

**8. 旧渠道同名次合票的展示来源改变。** `src/search/options.ts:6–18` 改了候选顺序，`src/search/run.ts:24–28,37` 和 `results.ts:319–322,344–351` 使等原位次时先出现者提供标题、链接与片段。相同输入离线对照，只配置 Tavily/Keenable、同 URL 同为第 1：旧 `all` 展示 Tavily，新版展示 Keenable。并非 RRF 算错，但“旧六家行为不变”不能无条件成立。建议明确并测试等名次取源规则；如要求兼容，保留旧源相对顺序或独立定义展示次序。

**9. 帮助文档有相互矛盾处。** `references/search.md:22` 仍说查询不拼运算符，与同页 :32 的 Brave 例外冲突；`references/provider/linkup/common.md:15` 写统一模式固定 `searchResults`，但 `references/search.md:15–16`、`plan.ts:125–132,206` 允许单选覆盖。离线捕获单选 `sourcedAnswer` 已发出，统一解析仍要求 `results[]`（`results.ts:65,89–91`）。`references/install.md:50` 和 `source-code/README.md:18` 仍列旧十家；`SKILL.md:32`、`references/provider/you/common.md:19` 不宜把普通 snippet 或 highlights 保证为 Markdown。建议修正例外、数量和格式承诺；不同响应结构引导走原生命令或在统一入口预检拒绝。发布白名单实际为整个 `references/`，不是已证实漏打包。

## 九项验收记录

### 1. 渠道与调用形式：通过（特殊参数见 P2/P3）

`src/index.ts:25–58,157–196` 注册；`src/search/options.ts:6–18,71–92` 选择；`adapters.ts:24–36` 执行。`list` 实列 13 家已配置；`all` 与默认优先级均为下表 11 家网页源，不含 Zhihu、Doubao；二者仅原生显式调用，Ollama 仍仅旧入口，Jina 未注册。统一入口点名上述四者都退出 1。点名四家、单家、默认降级和 `all` 均实跑。原生 `search … --query` 实测 Epochal、You、TinyFish、Linkup 分别返回 2、2、10、2 条带 URL 的记录；Parallel 原生命令离线捕获 `search_queries:[query]`、`mode:fast`，回放 `samples-feasibility/parallel-web.json` 得 5 条，未再联网。五家统一单选回放各输出 2 条带摘要结果。

### 2–3. 权重与模式默认参数：通过，非自动入口见问题 5

`src/search/options.ts:21–47,54–91,227–233`、`plan.ts:91–178`、`results.ts:95–152,296–303,319–322`。离线捕获实际发布 CLI 的请求，逐一把每家提至优先级第一，**11/11 与 `all` 同词默认参数一致**。下表只列努力程度、格式与摘录；除 AnySearch 外未见硬塞 `format`。统一输出使用校验后的来源 URL 序列化值，去追踪项只用于去重，片段按码点截断，不输出整页字段。

|渠道|优先级 / RRF|自动模式请求与实际取值|
|---|---|---|
|Exa|2 / 1.5|`type=auto`、`contents.highlights=true`，取高亮；缺时可读 `text`，默认不要求全文。|
|Keenable|2 / 1.5|`mode=pro`，180–10000 内同步 `snippet_max_length`，取 snippet。|
|Perplexity|2 / 1.5|`search_type=web` 常规网页档，取 snippet，未强改 fast。|
|Epochal|2 / 1.5|Live Search 无独立 effort，`include_text=false`，1–10000 内设 `max_snippet_characters`，取 snippet。|
|Parallel|2 / 1.5|`mode=fast`，取 Markdown `excerpts[]`，最多请求 10 条。|
|Brave|1 / 1.0|`result_filter=web` 为榜型，不是力度；description 去标签。|
|Tavily|1 / 1.0|`search_depth=basic` 标准档，取 content；[Markdown 选项属于 raw content](https://docs.tavily.com/documentation/api-reference/endpoint/search.md)，不开全文。|
|You.com|1 / 0.8|POST、`extraction_mode=highlights`，含汉字加 `language=ZH-HANS`；[格式开关仅属 full_page](https://you.com/docs/guides/search/retrieve-page-content.md)。|
|AnySearch|1 / 0.5|通用路由、`format=markdown`；按 `references/provider/anysearch/advanced.md` 这改变 content，统一层仍取 snippet，不等于输出 Markdown 正文。|
|TinyFish|1 / 0.5|普通 Web GET，只取 snippet；[可选格式属于页面抓取](https://docs.tinyfish.ai/tinysearch/api/search.md)，不联抓。|
|Linkup|1 / 0.5|[`standard` 单轮搜索](https://docs.linkup.so/pages/documentation/endpoints/search/reference.md)、`outputType=searchResults`，取 content 摘录。|

**覆盖验证：** 同权随机、按权重降序尝试，非 2:1 概率抽样。真实优先级设 You 9、Epochal 8、Brave 7，依次失败、成功、未需要；点名融合只把 Linkup 系数改为 3，其他三家仍用内置值。真实 `all` 使用空串系数，离线另验纯空白，均恢复全表；返回结果按 `Σ 系数/(60+原始排名)` 复算一致。单选和优先级不计 RRF。agy 报告 :146 首家即成功，且优先级本不读系数，单凭该例不能证明降级或空串修复；本次分开验证。

### 4. 五家交集字段：实现大体符合 agy §3，Epochal 未完全满足上游契约

A、B 为用户 `after`、`before`，L=A+1 日、U=B−1 日。N 为普通 `min(limit,10)`、有本地淘汰条件 `min(2×limit,10)`；公共 `limit` 1–50 是最终总数，不补页。下表“本地”表示没有使用等价原生选项，不代表无限召回。`SP` 指 `advanced_settings.source_policy`。

|渠道|`search` / `limit`|`include_domains` / `exclude_domains` / `site_path`|`after` / `before`|结果映射与 `snippet_max_chars`|
|---|---|---|---|---|
|Epochal|`query` / `num_results=N`|`domains` / `exclude_domains`，路径仅推主机；见 2、3|`published_after=L 00:00:00Z` / `published_before=U 23:59:59Z`，见 4|`title,url,snippet,published_at`；原生控长加本地。|
|Parallel|`search_queries:[原词]` / `advanced_settings.max_results=N`|SP 同名两表，fast 推主机和路径前缀|SP `after_date=L`；无原生上界，有 B 则按 `publish_date` 本地验上下界|`title,url,excerpts[]` 空行连接、`publish_date`；逐条本地控长。|
|You.com|`query` / `count=N`|同名数组互斥，两表并存只推包含；路径推主机|双边 `freshness=LtoU`；任一单边本地按 `page_age`，无时区取日历日|`results.web[]` 取 `title,url,contents.highlights`，回退 `snippets`、`description`；`page_age`，本地控长。|
|TinyFish|GET `query` / 无条数参数，首页本地截断|同名 CSV，合计超过 1000 字符两表均不推，离线已验证；路径推主机|`after_date=L` / `before_date=U`|`title,url,snippet,date`，本地控长，日期保留上游原值。|
|Linkup|`q` / `maxResults=N`|`includeDomains` / `excludeDomains`；路径推主机|`fromDate=L` / `toDate=U`；同日仅推 U，本地验 `publishedAt`；有效端点须晚于 1970-01-01|`name→title,url,content→snippet,publishedAt`，本地控长。|

五家 `title_contains`、`url_contains` 和路径段、包含/排除域均在本地复核，`max_per_host` 合榜后按完整主机限制；本地验日缺失/越界记 `unknown_date` / `outside_dates`，纯原生时间下推不承诺逐项复核。见 `plan.ts:7–58,77–89,185–210`、`results.ts:60–151,167–220,267–355`。原生命令的参数校验不等于统一单家透传校验。

**实测：**

- `all`：`Node.js v22 release`，限 `nodejs.org`，开区间 `(2023-12-31, 2026-01-01)`，`limit=3`、片段上限 220。11 家均进计划，TinyFish 刻意配假凭据。7 家 HTTP 200；Exa、Keenable、Epochal、TinyFish 发生连接超时（`UND_ERR_CONNECT_TIMEOUT`，`network_error`，状态 null，**不算鉴权结果**）。24 个去重候选，返回 3/3，均符合域名、时间和长度，退出 0。Parallel 收 6 留 4，未知日期、越界各 1；Linkup 合法空榜。四家超时源另测均可连接，本次不声称复现 agy 的一次 11/11 全 200。
- 点名 `tinyfish,epochal,linkup,you`：`嫦娥六号 返回`，限 `gov.cn / cnsa.gov.cn / news.cn / cctv.com`，开区间 `(2024-06-24, 2024-06-26)`，`limit=3`。四家全 200，收/留分别 **9/9、6/6、6/2、6/6**；Linkup 剔除越界 3、域外 1。21 个候选，前 3 均属允许域且为 6 月 25 日。
- You 单边 `after=2024-12-01`、含 `gov.cn` 排 `sz.gov.cn`：6 收 4 留，丢越界 2，返回 3；另双边单日 2024-04-24 返回 3/5，日期均匹配。Linkup 单选 `limit=2`、控长 200，两条均为 200 码点；TinyFish 和 Epochal 对照见问题 2、3、7。

### 5. 失败透传：分类和隔离通过，正文控制不通过（1、6）

- 假凭据实测：Epochal、TinyFish、Linkup 均 401，三家同时失败退出 1；You 403。均为 `http_error`，仅状态或状态加 ID。Parallel 用历史 `samples-feasibility/parallel-bad.json` 离线回放 401，未另发请求。`failures[]` 为 `{provider,kind,http_status,reason}`，与 `providers` 对应项一致；`skipped[]` 仅 `{provider,reason}`，未混入失败项。
- 另跑 `all` 只配置 Exa、Keenable、假凭据 You：**2 成功 + 1 失败 + 8 not_configured**，返回 2 条，退出 0。真实优先级 You 403 → Epochal 200 出 2 条，Brave `not_needed`、其余 8 家 `not_configured`。离线 Linkup `before=1970-01-02`：单家预检退出 1，多家仅该家 `linkup_date_range`。
- 不为制造业务错误消耗配额：仅在隔离进程替换网络响应，实际参数解析、请求构造、解析、降级、融合及输出均走发布脚本。五家 200 缺数组均 `invalid_response`，显式业务错误和 Parallel `type:error` 均 `upstream_error` 并可降级；401 均不带正文。项目测试另覆盖 `invalid_json`、`timeout` 等；构造请求出错映射 `request_error`（`adapters.ts:206–230`）。有效空榜和过滤全空仍成功不换家（`run.ts:13–35`）。

### 6. Brave：通过

`src/search/plan.ts:61–69,89,97–101`、`results.ts:187–194`。实测 `Next.js App Router hydration` 限 `nextjs.org`，**10 收 10 留**；同词 `site_path=nextjs.org/docs/app`、`limit=5`，主机下推后 10 收 6 留、路径拒绝 4，最终 **5/5** 合规。`fetch documentation` 限 `nodejs.org` 与 `developer.mozilla.org` 两域，**10/10** 合规且两域均有结果。离线核验合并 400 字符带 `site:`，401 回退原词，仍本地核验。

### 7. 文档：核心提示齐全，需修正问题 5、6、9

`SKILL.md:27–49,59–72`、`references/config.md:39–42,50–64` 与五家 `references/provider/<渠道>/{common,advanced}.md` 已核对。TinyFish、Linkup 的 `common.md:3` 明确约 70 分档、额度尚可、主力不可用时兜底；并非 `all` 中按需调用。Parallel、Epochal、You 的 `common.md:5` 分别提示绑卡超额自动扣费、额度及计费未确认、赠金限时一次性。旧“英文优先 AnySearch”“只在非 200 降级”已去除。未验证账户实际余额、续赠及账单。

### 8. 回归与产物：构建通过，非零行为差异见问题 8

Node v24.22.1，复制 `source-code/` 到临时目录，亲跑 `npm run typecheck`、`npm run lint`（32 文件）、`npm test`（26 通过，0 失败/跳过）、`npm run build`，全部成功。`cmp` 与在用 `scripts/platypus.js` 完全相同，SHA-256 `222894734ef4d496aa228833941dc99840fa6b45ac3c386d1b1bf21b12ab9131`。没有在项目原目录运行重建或改动源码、依赖清单和发布脚本。

对照镜像，旧六家 `src/providers/*.ts` 未变；固定响应下逐家单选的 `results` 一致。统一规划新增显式 Exa auto、Keenable pro、Perplexity web、Tavily basic、AnySearch markdown 及 Brave 限域拼词，另有计划内排名变化。旧六家分批均实得 HTTP 200；未将动态搜索结果当作可逐字复现的快照。

### 9. 本地凭据比对：通过

用与 CLI 相同的 `parseEnv` 只在内存读取 `.env` 内 19 个非空且互异的 API 凭据。以 `.env` 为命中正对照，排除该文件本身，递归逐字节比对项目其余 **585 个普通文件，82,938,791 字节，0 命中**，含源码、文档、脚本、依赖、缓存与二进制；5 个 `.bin` 链接目标均在扫描范围。结论限定当前项目树完整明文值，不代表外部历史或运行时错误处理无风险。报告另行做相同比对。

## [RISK ASSESSMENT]

**高风险，修完再发，不建议自动合并。** 请维护者先复核错误输出和 Epochal 过滤，再由计费负责人确认 Parallel 单家覆盖边界。关键在于：统一规划器与旧式入口只共享请求构造，不共享全部校验和错误策略；仅靠原生命令成功、非 200 测试通过，不能证明自动融合输出安全。修复后应重跑以上反例与构建比对，Parallel 可继续离线回放。

> **Improve this review?** If feedback seems incorrect or irrelevant, update the repository's `.agents/skills/custom-codereview-guide.md` (with the `/codereview` trigger), then re-request review. The reviewer reads the guide from the PR head.
>
> **Resolve with AI?** Install the [iterate skill](https://github.com/OpenHands/extensions/tree/main/skills/iterate) and run `/iterate`.
>
> Was this review helpful? React with 👍 or 👎.
