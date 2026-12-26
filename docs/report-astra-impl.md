# Platypus 统一搜索：实现与实测（2026-12-25）

**三种调用方式都已接入并重建单文件 CLI。** 六家渠道分别测了四个新条件，24 次查询全部 HTTP 200，且每次都至少返回一条。191 个上游榜位中，本地筛掉 80 条，最终数量上限再截掉 33 条。实际输出的 **78 条逐条检查，全部符合所测条件**。这是对这批输出的验证，不代表能搜全或一定够数。

**两种权重已分开。** 不指定渠道时只用首个返回 HTTP 200 的渠道；实测 Exa 返回 401 后自动切到 Tavily。并发时用原始名次计分，同一网址可以得到不同渠道的票。真实六家区间查询中，第一名同时获 Exa 和 Perplexity 的第一票，得分 `2/61`。旧 `search exa --query` 仍返回上游原始格式。

## 1. 直接使用

在 `/home/hatch/workspace/platypus` 运行。以下示例使用已有配置；每家调用可能计费。

```bash
# 并发融合：六家，或仅列出的两家
node scripts/platypus.js --env .env --provider all --search "NASA Artemis mission" --after 2023-12-31 --before 2026-01-01 --limit 3
node scripts/platypus.js --env .env --provider exa,tavily --search "Python tutorial for beginners" --limit 3

# 优先级：不写 --provider
node scripts/platypus.js --env .env --search "Python tutorial for beginners" --limit 3

# 单家：可透传原生 --topic；也可组合公共条件
node scripts/platypus.js --env .env --provider tavily --search "NASA Artemis mission" --topic news --limit 3
node scripts/platypus.js --env .env --provider exa --search "Python tutorial" --site_path docs.python.org/3 --title_contains Python --max_per_host 2

# 旧路由器命令
node scripts/platypus.js --env .env search exa --query "Python tutorial" --numResults 2
```

只显式选一家时，CLI 将额外字段按原生参数名合并发送，不为专属字段维护白名单。重复字段或与生成的查询、取数、日期等参数重名时在请求前报错，如 Exa 的 `--numResults`；默认选项 `contents`、`result_filter`、`snippet_max_length` 可被原生值替换。本地条件仍然生效。改变榜型或响应结构的原生请求不保证能转成统一结果，需要完整原包时用旧命令。

## 2. 配置与输出

示例配置（无需改真实配置即可用默认值）：

```dotenv
PLATYPUS_PRIORITY='{"exa":10,"tavily":20}'
PLATYPUS_RRF_COEFFICIENTS='{"exa":1.25,"anysearch":0.8}'
```

- `PLATYPUS_PRIORITY` 仅管不指定渠道时的选择和降级。默认 Exa 6、Tavily 5、Keenable 4、Perplexity 3、AnySearch 2、Brave 1。高优先，同分按此顺序。示例中首选变为 Tavily。
- `PLATYPUS_RRF_COEFFICIENTS` 仅管融合，每家默认 1。未写的渠道保留各自默认值，两种配置都要求有限正数。文件优先于系统变量；重复 `--env` 时后文件按变量覆盖前文件。降级实测采用一次性覆盖文件，只写随机无效占位值，真实配置始终只经 CLI `--env .env` 使用，未复制或修改。
- `--limit` 默认 5，允许 1–50。每家首批普通取 `min(limit,10)`，有本地淘汰条件取 `min(2×limit,10)`。先标原位次、验逐条条件，再同家同规范 URL 留最早合格票；跨渠道按 `Σ 系数/(60+原位次)` 排序，同分按最佳原位次、规范 URL 排。合榜后限主机，再截总数。不放宽条件，不补发请求。
- `results[]` 给最终位次、分数、链接、标题、片段、日期、出处及各家原位次。单家和优先级 `score=null`。`providers` 记录每家状态、HTTP 状态、安全原因、耗时、请求量、实回量、筛掉原因与计数；`used_provider` 标优先级选中者。`shortfall` 表示还差几条。无成功渠道退出 1。只要有成功渠道，空榜也正常退出。`--ai` 在成功后只清洗最终 JSON 一次。
- 详见 [公共字段与日期映射](../platypus/references/search.md)、[配置](../platypus/references/config.md) 和 [用法](../platypus/SKILL.md)。

## 3. 真实 CLI 验证

### 3.1 四个新字段：24/24 通过

每格为 **实回 / 本地淘汰 / 最终输出**，不把 `limit` 截断算作筛掉；本组同家 URL 重复均为 0。每次显式单家、独立使用一个新条件，`--limit 4 --snippet_max_chars 80`，每家请求 8 条。所有输出均核对了出处、排名、分数类型、片段上限、缺口及计数平衡。

|渠道|标题含词|网址含词|站点路径|每主机 1 条|判断|
|---|---:|---:|---:|---:|---|
|AnySearch|7 / 2 / 4|8 / 1 / 4|8 / 7 / 1|8 / 5 / 3|通过|
|Brave|8 / 1 / 4|8 / 0 / 4|8 / 4 / 4|8 / 6 / 2|通过|
|Exa|8 / 3 / 4|8 / 2 / 4|8 / 0 / 4|8 / 7 / 1|通过|
|Keenable|8 / 2 / 4|8 / 4 / 4|8 / 3 / 4|8 / 7 / 1|通过|
|Perplexity|8 / 5 / 3|8 / 0 / 4|8 / 1 / 4|8 / 6 / 2|通过|
|Tavily|8 / 1 / 4|8 / 2 / 4|8 / 6 / 2|8 / 5 / 3|通过|
|合计|47 / 14 / 23|48 / 9 / 24|48 / 21 / 19|48 / 36 / 12|78/78 条符合|

- 前两列搜 `Python tutorial for beginners`。分别用 `--title_contains TuToRiAl`（归一化展示标题后忽略大小写检查）和 `--url_contains python`（区分大小写逐条查序列化 URL）。
- 后两列搜 `Python 3 documentation official docs.python.org tutorial`。`--site_path docs.python.org/3` 独立解析 URL，要求精确主机且路径为 `/3` 或以 `/3/` 开头；`--max_per_host 1` 重新按完整主机计数，均未超额。部分格未发生淘汰，不推断上游本身已严格筛选。

### 3.2 融合、降级、透传和回归

|项目|结论|证据摘要|
|---|---|---|
|`--provider all` 并发、区间、RRF 与总量|通过|同一次区间实测六家均 200，墙钟约 6.03 秒，最慢一家 5.90 秒。合并后 14 个候选取 3；分数 0.032786885、0.016393443、0.016393443。逐条按 `source_ranks` 和系数复算，名次连续、非升序。|
|`--provider exa,tavily`|通过|两家均 200，各回 3，去重后 6 取 3。临时将 Exa 系数设为 1.25，前三名分数 0.020491803、0.020161290、0.019841270，分别为 1.25/61、1.25/62、1.25/63。|
|正常优先级|通过|只请求 Exa，200，返回 3，`used_provider=exa`。|
|最高优先级非 200|通过|Exa 401（737 ms）→ Tavily 200（647 ms），返回 3，`used_provider=tavily`，退出 0。|
|更改优先级、筛空不降级|通过|临时设 Tavily 20、Exa 10，Tavily 200，6 条被不可能命中的标题条件全筛掉；其余未请求，`shortfall=3`，退出 0。|
|部分失败、全部失败|通过|Exa 401 与 Tavily 200 并发，保留 3 条、退出 0；仅选失效的 Exa 时无结果、缺 3、退出 1。|
|单家原生 `--topic news`|通过|Tavily 200，3 条中 2 条有发布日期；另用请求规划测试确认 `topic` 原样进入发送参数。不是对每篇内容新闻属性的认定。|
|多家及优先级拒绝专属参数|通过|两种模式追加 `--topic news` 均在发送前退出 1，提示只可显式单家透传。`--numResults` 与数量映射冲突也被拒绝。|
|旧命令 `search exa --query`|通过|`--numResults 2` 返回含链接的 2 条原始结果，无统一 `mode`，退出 0。|

### 3.3 时间实测

`NASA Artemis mission`，`--after 2023-12-31 --before 2026-01-01`。两端都给出时 **不填哨兵**；另做 Brave 两个单边请求验证补端点。

|渠道|实际发送或本地动作|结果|
|---|---|---|
|Brave|`freshness=2024-01-01to2025-12-31`|200，3 条，通过|
|Exa|2024-01-01 UTC 日首至 2025-12-31 UTC 日末毫秒|200，3 条，通过|
|Keenable|`published_after=2024-01-01`、`published_before=2025-12-31`|200，3 条，通过|
|Perplexity|`01/01/2024` 至 `01/01/2026`|200，3 条，通过|
|Tavily|`start_date=2023-12-31`、`end_date=2026-01-01`、`filter_by_published_date=true`|200，3 条，通过|
|AnySearch|按有时区的 `published_at` 转 UTC 日后筛|200，6 条中日期未知 5、越界 1，全部剔除，无投票，通过|
|Brave 仅 before 2021-01-01|`1970-01-01to2020-12-31`|200，2 条，通过|
|Brave 仅 after 2025-12-31|`2026-01-01to2026-12-25`，后端点为运行日 UTC|200，2 条，通过|

前五家验证的是请求映射、上游接受与返回结构，不再按返回日期删项。不能据此断言上游严格排除边界日，或所有页面都在窗口内首发。AnySearch 本次没有正例；本地另验了带时区跨日的保留和剔除。

### 3.4 本地验证

Node.js v24.22.1，在 `source-code/` 运行 `npm run typecheck`、`npm run lint`、`npm test`、`npm run build` 全通过。9 个自动化测试覆盖权重隔离、参数冲突、闰日与哨兵、日期未知、Unicode 和 IDNA、路径边界、签名查询、同家去重与原位次、跨家主机限额、无配置失败等。另跑 CLI 非法输入 10 项、旧渠道帮助 5 项、无配置启用 AI 1 项均通过。未实调 AI 服务；验证了没有成功渠道时不调用 AI，未验证模型输出质量。

## 4. 假设和待 Zen 确认

1. 按明确要求，AnySearch 与其他五家一样进入 `all` 和优先级，只算一票。沿用任务中的范围假设：知乎、豆包、Ollama 仅旧命令；Jina 关闭。请确认继续维持这一范围。
2. 默认顺序按通用覆盖优先、Tavily 备用、Brave 兜底设定，不是按本次延迟排名。请确认顺序及是否保留等系数默认值。
3. 连接失败或收到状态前超时按不可用处理；一旦收到 200 就不再选下一家。无效结构或业务错误标失败但不换家，正常空榜是成功。请确认这一异常边界。
4. 默认只取一批，每家请求最多 10 条；`limit` 允许到 50，不足就说明原因。Brave 单边仅覆盖至今天或从 1970 年起；补后倒置时自动跳过，显式点名（含 `all`）预检拒绝。请确认是否长期保留这些预算和日期边界。

## 5. 改动文件

以下相对于 `/home/hatch/workspace/platypus`。工作区已有未接入 CLI 的搜索模块及请求构造器，本次在其上完成接线和调整，没有重写旧适配器。

- `source-code/src/index.ts`、`source-code/src/config.ts`：命令分流、配置叠加、帮助、退出码及融合后 AI 清洗。
- `source-code/src/search/options.ts`、`plan.ts`、`results.ts`、`run.ts`：六家及权重、透传合并、过滤计数和非 200 处理。
- `source-code/src/search/search.test.ts`、`source-code/package.json`：可复跑的本地测试及 `npm test` 入口。
- `SKILL.md`、`references/search.md`、`references/config.md`、`references/install.md`：用法、字段表、配置与发布清单。
- `scripts/platypus.js`：重建的可执行单文件，226612 字节。
- 本报告：`/home/hatch/workspace/platypus-analysis/report-astra-impl.md`。
