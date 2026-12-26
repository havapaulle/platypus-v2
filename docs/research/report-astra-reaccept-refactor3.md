# Platypus v2 重构第三轮修复复验

2026-12-25 · 对照[第二轮复验](report-astra-reaccept-refactor2.md)及[第三轮修复报告](report-agy-fix-refactor3.md)，核验 `~/workspace/platypus/` 源码、现有交付 JS 和独立发布包。下文 `.ts` 路径相对 `source-code/src/`。

**结论：不通过。** 上轮列明的短配置重合、模型标签、三种链接反例及特殊渠道整包转发均已修复。但 **F2 仍阻断**：当上游把含敏感字段的对象序列化到错误消息中时，两个字段的值都能在日志里精确匹配。**F3 仍需修复**：含成对圆括号的合法链接被改写或截短后，清洗仍报成功。两项均以本机合成数据在交付版复现，未观察到真实凭据泄漏。

**亲跑结果：** TypeScript、Biome、11/11 测试和构建全过，重建 JS 与交付版逐字节一致。线上另有十家融合、同日闭区间、两家网页清洗及知乎、豆包正文投影成功记录。Parallel 仅随一次 `all` 尝试，未重跑；该次线上汇总未留存，不计作 11/11 成功。

## 逐项判定

| 验收项 | 判定 | 证据摘要 |
|---|---|---|
| 仅发待清洗内容（修复 §1.3） | **通过** | 统一入口只发最终非空片段；知乎、豆包按声明投影。JSON、SSE 均对比整个 user 字符串；特殊入口没有正文时不调用模型。 |
| F1 日志 I/O | **通过** | 建目录和写文件分别失败，原榜不变、路径为 null。特殊入口仍输出原响应。 |
| F2 脱敏（§1.1） | **原例通过，仍阻断** | 结构化字段先处理、模型标签已脱敏；嵌在字符串中的 JSON 仍漏，HTTP 400 和 200 业务错均复现。 |
| F3 链接、输出、诊断及超时（§1.2） | **部分通过** | 上轮三例关闭，其余结构校验、诊断和超时通过。圆括号路径仍可改写，JSON、SSE 共 6 次误放行。 |
| F4 / D4 计费与专属参数 | **通过** | 57 个字段 × 3 种范围逐一验证；Exa 五种显式类型均仅限单家。 |
| F4 / D3 文档与交付 | **发布与用法通过，维护说明有偏差** | 33 文件、2 个相对链接，11 条网页示例和 13 家帮助通过。新增网页渠道还须改执行器，见 F6。 |
| F5 日期、参数与构包 | **通过** | 跨字段及非法日历日期先拒绝；6 组无效根地址均为构包错误，零传输。 |
| F6 注册表、类型与统计（§1.4） | **宽化已去除，专属类型声明过强** | 11 处分发均保留具体载荷类型，统计不可改；扩展类型仍共用，同形计划仍可交叉传入。未观察到运行时串参。 |

## 1. F2：整行日志仍有未遮蔽的独立敏感字段

**原例复验。** `providers/safe-http.ts:11–46` 先处理结构化字段再替换配置值，`ai/failure.ts:39–45` 对标签和消息分别处理。以 Exa 搜索成功、两条原片段为基线，对两个独立带引号字段分别做常规配置、未选渠道值与字段名重合 2 字符、重合 1 字符三组对照。HTTP 400 与 HTTP 200 业务错共 6 次，日志均未命中独立值，诊断仍在。另测 1、2、3、4、12 字符的跨渠道配置（含两端空白），以及模型名内嵌已选或未选渠道长值，目标位置均被遮蔽。知乎、豆包失败标签也通过。

**仍失败的对照。** 用两个独立随机值填入 `api_key`、`token` 字段，不把它们配置给程序。另在错误对象中放一个已配置的对照值。固定其他内容，仅改变 `error.message` 的类型。每轮换一组随机值，重复 3 轮；检查最终日志文件、stdout、stderr，不输出样本值。

| `error.message` 形式 | HTTP 400 日志 | HTTP 200 业务错日志 |
|---|---|---|
| 直接放含两个字段的对象 | 0/3 命中 | 0/3 命中 |
| 同一对象先经 `JSON.stringify`，作为字符串放入 | **3/3 均命中两个独立值** | **3/3 均命中两个独立值** |

12 次均只调用模型一次，搜索退出 0，分类分别为 `ai_upstream_http_error`、`ai_upstream_error`，保留诊断码和类型，`results` 与禁用 AI 的基线深比相同。已配置的对照值均未命中，stdout、stderr 均未命中独立值。问题是**独立字段在日志里未遮蔽**，不是已配置值替换整体失效。

`ai/client/openai.ts:94–99,116–120` 分别保留 HTTP 错误原文、序列化业务错误对象。内嵌 JSON 字符串的字段引号因而带转义；`providers/safe-http.ts:19–25` 的字段匹配按普通引号处理，未识别这一层。新增测试 `search/search.test.ts:962` 起覆盖直接属性，未覆盖上述两层表示的对照。**关闭条件：** 两种状态、两种表示下整行均不包含独立值，且非敏感诊断仍可辨。

**请求标识回归。** `providers/safe-http.ts:48–64`、`search/executor.ts:121,208`：403 头标识和 200 业务错正文标识各测 5 个长度的复合标识和 1 个普通标识。12/12 符合预期，敏感标识丢弃、普通标识保留，`failures` 与 `providers` 原因一致。

## 2. F3：已修逗号及标题语法，仍未比较完整路径

沿用两条片段，第一条原链接后有说明文字，第二条输出始终合法。先禁用 AI 固定原榜，再验证模型请求与原片段数组相等。以下链接仅为字符串，不访问目标站点。

- `https://site.test/t?tags=a,b` 保留原址或仅改主机大小写可接受；改变逗号前、后参数及分号后内容均拒绝。新增 `[下载](/new (标题))`、`[下载][doc]` 加空行和 `[doc]: /new` 均整批拒绝。此前的截断普通路径、路径大小写、相对链接、`www.` 路径、查询和片段大小写、Markdown 外链也均拒绝。
- **新对照：** 以下每行分别跑 JSON 和 SSE。所有输出短于对应原片段。每次均为 `ai.status=ok`、`ai_error_log=null`，改动后的文字实际写入 `cleaned_snippet`；去掉清洗字段，原榜仍深比相同。

| 原片段中的目标或链接 | 被错误接受的输出 | 错误性质 |
|---|---|---|
| `https://site.test/wiki/Foo_(Bar)` | `https://site.test/wiki/Foo_(Baz)` | 括号内路径改变 |
| `https://site.test/wiki/Foo_(Bar)` | `https://site.test/wiki/Foo_` | 路径被截短 |
| `[源](/wiki/Foo_(Bar)/v1)` | `[源](/wiki/Foo_(Bar)/v2)` | 平衡括号后的路径改变 |

三行各配两组控制：原样保留 6/6 成功；在错误输出上再把括号前的 `Foo` 改为 `Foo2`，6/6 整批 `ai_invalid_output`、日志存在、原榜不变。`ai/clean.ts:78–116` 的裸地址匹配排除圆括号，行内 Markdown 非尖括号目标在首个右括号处停止，集合比较取得的是相同前缀。`detail.md:18` 要求不新增或篡改链接目标，不能仅按上轮三个样例签收。

**其余回归。** 对象带额外字段、少项、多项、空白、按 Unicode 码点超长 5 组均整批 `ai_invalid_output`。超时 0 → `ai_config_error`、0 次模型请求；超时 1 秒而本机延迟 1.5 秒 → `ai_timeout`、1 次。两者均保留原榜。F1 另用普通文件充当 `TMPDIR`、仅对子进程设文件大小上限为 0，分别触发建目录与写文件失败，退出 0 且 `ai_error_log=null`。正常日志核对了 UUID 文件名、单行时间戳、标签和 0600 权限。

## 3. 清洗端实际输入

交付 CLI 连接本机回环 HTTP 服务。固定地址仅在离线子进程改道；搜索解析、融合、模型客户端、输出和写日志均走交付代码。仅检查请求体，不记录请求头。

- **统一网页。** Exa、Tavily 各 3 行，融合成 5 个候选，取 3 条；第一条截到 1000 个 Unicode 码点，第二条为空。JSON、SSE 各请求 1 次，正文顶层仅 `model/messages/stream`，只有 system 和 user，定制要求在 system。整个 user 逐字等于原榜第 1、3 条片段组成的数组序列化，未带查询、标题、结果地址、rank、合并弃文、截断尾部及落选标记。只回填第 1、3 条，去清洗字段后深比等于基线。`no_success`、`no_results`、`no_snippets`、`input_too_large` 均 0 次模型请求。见 `search/run.ts:106–111`、`ai/clean.ts:181–265`。
- **知乎、豆包。** 两入口 × 两协议 × 有无顶层查询及排名回显，共 8/8 通过。知乎只取非空 `choices[].message.content`，去首尾空白、以空行连接；不带推理、用量、模型及标识。豆包仅投影图片地址、说明、数字宽高或文本项，未带缩略图、排名、请求标识、总数及错误码。正文与预期逐字相等。此处“仅正文”按修复报告定义，豆包是含图片信息的 JSON 数组，并非只发自然语言；不保证抹去正文自身含有的查询字样。
- **特殊入口回退。** 不开 AI 原样输出；空白或无可用正文均不调模型，正常写日志、stderr 提示、stdout 原样回退。目录不可用及 AI 配置失败叠加日志失败也保留原响应。见 `search/types.ts:290–298`、`providers/zhihu.ts:10–27`、`providers/doubao.ts:186–227`、`index.ts:179–213`、`ai/clean.ts:269–287`。

## 4. F6：显式宽化已消除，不等于所有错配都能被拒绝

- 用 TypeScript 编译器 API 读取 `search/executor.ts:299–346` 的 11 个 `prepareProvider` 调用签名。每个分支的渠道字面量与 case 一致，`P` 为对应的具体参数接口，`default` 用 `never` 穷举。上轮的显式宽化断言已消失。但 11 个 `E` 都是同一 `Record<string, Json>`。
- 独立严格编译，不用类型断言或错误抑制。对 Tavily 的 `plan` 结果判定 `ready` 后，传给自身能编译，传给 Exa 得到唯一 TS2345（缺少 `numResults`）。**传给 Perplexity 仍能编译**，将 Tavily 的 `decode` 结果交给 Exa 的 `plan` 也能编译。删除 Exa 构包负例后整个探针退出 0。`search/types.ts:107–116,260–283` 的计划标识是 `WebId`，不是与参数绑定的渠道字面量；Tavily、Perplexity 必填字段结构相同。因此修复报告的“全链路专属 E/P”不成立，不代表当前分发实际发错请求。
- **维护说明偏差：** `design.md:172,421`、`detail.md:66`、`references/install.md:43–47` 指向单一登记点。实际上 `providers/registry.ts:24–36,97–109` 有描述符列表与映射，新增网页渠道还须同步执行器的逐家分支，否则 `never` 检查不通过。属维护一致性问题，不影响现有 11 家运行。
- **统计通过。** 两家各 3 票，3 个唯一候选，主机上限 1、总上限 4，返回 2、缺 2。每家主机限额扣 1，接收/接受/过滤为 3/2/1。融合前后原 outcome 深比一致；两份执行统计和两份最终统计的外层、原因、非空时间对象均冻结，严格模式写既有日期均抛 TypeError。

## 5. 其他回归与亲跑记录

**F4 / F5。** 对 57 个专属字段各取合法样本，单家、点名、all 允许数分别为 57、24、0，与声明一致。Exa 五种类型各配分类及地区，单家均构包成功，点名及 all 共 10 组均退出 1、无 stdout、零请求。去掉类型仅 Exa 收到默认 auto、分类和地区；Tavily、Linkup、Parallel 升档参数在点名模式均被拒，未在线升档。缺 provider、无效地区、AnySearch 任意参数、Linkup 非榜单输出均被拒。

Tavily 默认或 general 配 days、news 加 days 再配公共日期均被拒，单独 news 加 days 正常。缺配置时 Perplexity 两个更新日期各测两种非法日期均先报日历错误，合法闰日才进入 `not_configured`。11 家闰日同日 `--between` 与 `--after` 加 `--before` 构包 URL、正文一致。Exa、Tavily、Brave 各测无效地址及非 HTTP(S) 地址，共 6 次 `request_error`、`http_status=null`，零请求。

**独立交付。** 按 `SKILL.md detail.md references scripts/platypus.js` 打包解到空目录，32 份 Markdown、1 份 JS，2 个相对链接目标存在。无已退役渠道名；任务书本机归档与原件 `cmp` 相同。提取 11 份网页 `common.md` 的 bash 示例，只换路径、配置来源和传输目的地，逐条实跑 CLI 均单家返回 1 条。13 家帮助可用，57 个专属选项均在对应手册找到，旧网页命令和两家退役入口均拒绝。离线 `all` 收到 11 次请求、11 家成功，同一网址融合成 1 条、11 个来源，Parallel 请求体为 fast。

**环境与命令。** Node v24.22.1；私有临时目录内复制 `source-code/` 及现有依赖，独立 `TMPDIR`。副本执行 `npm run typecheck && npm run lint && npm test && npm run build` 全部退出 0；Biome 35 文件，11 passed / 0 failed / 0 skipped（含新增 Refactor3）。`cmp` 核对独立重建、现有交付及解包 JS 一致。临时验证另跑 `python3 qa.py privacy safe urls`、`python3 extra.py controls doc cli`、`node verify.mjs`、`node inspect.mjs` 及 `tsc --strict --noUncheckedIndexedAccess --skipLibCheck --module NodeNext --target ES2022 --noEmit typeprobe.ts`。上述离线验证不消耗线上额度。

**线上抽样。** 显式指定原项目 `.env`，在独立包中执行交付 JS，真实 fetch 透传，进程内只汇总状态、计数和内容比对。除首批汇总丢失外，以下有效记录均退出 0；AI 成功另查模型响应和清洗结果，不以退出码代替。

| 参数或场景 | 结果 |
|---|---|
| `--provider all --search "Node.js 22 LTS release" --limit 3` | 仅启动一次；观察器只允许 Parallel 默认 fast、至多 1 次。首批终端未保留汇总，不能确认该次各家状态。为控费未重跑 Parallel。 |
| 同查询点名其余 10 家，`--limit 3` | 10 成功、0 失败、0 跳过，25 个唯一候选，返回 3 条。按来源排名复算 RRF 相符，各渠道接收数等于接受、过滤及重复之和。 |
| `--provider exa,tavily --search "Node.js v22.11.0 release" --between 2024-10-29,2024-10-29 --exa.userLocation US --limit 2` | 两家成功，4 个唯一候选，返回 2 条均为当天。 |
| `--ai --ai-timeout 25 --provider exa,tavily --search "Node.js fetch stable API documentation" --limit 2 --snippet_max_chars 300` | 首批仅留一条模型 role 校验错误日志，不作成功计数。相同参数复测两家成功，模型 HTTP 200，非流式，user 与最终片段数组逐字相等，无查询字串或排名字段。`ai.status=ok`，两条 300 码点分别清洗为 297、291，日志 null。 |
| `--ai --ai-timeout 25 search zhihu` 及 `search doubao`（豆包 `--DocCount 1`） | 各一次。分别从真实上游响应独立投影，与实际模型 user 逐字相等；模型均 HTTP 200、assistant，输出非空，无错误提示和日志。 |
| `--ai --ai-timeout 0 --provider tavily --tavily.topic general --search "Node.js 22 LTS" --limit 1` | 搜索成功，模型 0 次，`ai_config_error`，日志存在，保留 1 条原片段，无清洗字段。 |

**只读与脱敏。** 所有构建、测试探针和日志均隔离在临时目录；原项目验收前后 613 个文件的相对路径、内容摘要一致。合成值仅作精确命中判断，不列样本、请求头、原始错误或任何凭据。留存的线上汇总对应输出、临时 AI 日志及报告按本机配置值精确检查，未命中。仅交付本报告。
