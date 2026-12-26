# Platypus 文档整理复核｜2026-12-25

**结论：需修正，暂不能直接作为“外部行为不变”的重构验收依据。** 24 份任务书完整，13 家渠道的评分、梯队和当前配置有据，代码分层及主要耦合点可信。阻断项是 **4 张时序图中 3 张无法解析**。此外，本机 27 个报告链接全部失效，部分图示分支和重构步骤会误导实现。未发现本轮文档泄漏凭据。

建议先修图并核对各分支，再把重构与产品决策拆开验收。以下 `detail.md`、`tasks/`、`SKILL.md` 相对 `platypus/`，`src/` 相对 `platypus/source-code/`，任务书及报告文件名相对 `platypus-analysis/`。行号对应本次 512 行原稿。

## P1｜直接阻断文档交付

**P1-1　三张统一搜索图使用了 Mermaid 保留字。** 用 Mermaid 11.12.2 的 `mermaid.parse` 逐块解析原文：

| 图 | 结果 | 首个报错点 |
|---|---|---|
| 3.1 all 并发融合 | 失败 | `detail.md:224`，参与者声明在 213 |
| 3.2 优先级降级 | 失败 | `:282`，声明在 275 |
| 3.3 单渠道 | 失败 | `:330`，声明在 322 |
| 3.4 原生命令 | 通过 | `:362–415` |

前三张在 `RUN->>OPT` 处均报 `Expecting '+', '-', 'ACTOR', got 'opt'`。只在内存中把参与者标识 `OPT` 及引用统一换成 `OptsParser`，复验 **4/4 通过**。建议按此改名，并把原 Markdown 代码块直接送入解析器验收。解析通过不代表分支正确，见下。

## P2｜影响查阅、流程或兼容性的错误

### P2-1　任务书链接有效，但本机报告链接 0/27 可用

`tasks/README.md:3,11–57` 的 27 个 `../docs/research/…` 目标在本机实际指向不存在的 `platypus/docs/`。同名文件在 `platypus-analysis/` 与 `platypus-github/docs/research/` 均存在且逐字节一致，是路径问题，不是报告丢失。`report-agy-docs.md:49–50` 已提及同步前提，但同步目录目前也没有 `tasks/` 和 `detail.md`。本机没有 `docs/README.md`，按原任务第 33 行不必新建；同步目录的 `docs/README.md:1–21` 尚无这两个入口，不能当作已经同步。

建议按 `task-agy-docs.md:7` 在本机用报告文件名加明确目录说明，或用本机可达链接，发布时按镜像目录生成链接并复查。`SKILL.md:70–71,122` 的 4 个相对链接均有效，去掉新增入口后正文与同步副本一致。

### P2-2　三张统一搜索图没有准确表达成功、失败和跳过

- **融合**（`:205,216,225–249`）：`all` 选 11 家，点名多家只选指定子集；候选数不等于实际请求数。`prepare` 先读配置，仍做规划，最后未配置可覆盖跳过原因；单家规划异常则先抛。图中跳过之后仍画了请求，`collect` 异常后仍返回成功。应画互斥分支：跳过不构包，构包失败不发请求，网络/超时、HTTP、JSON、业务或结构错误各返回失败，只有 `collect` 正常返回才成功。见 `src/search/options.ts:84–91`、`adapters.ts:167–184,211–235,241–310`、`run.ts:23–38`。
- **优先级**（`:287–312`）：图中每轮固定首家失败或跳过、第二家成功，只能算示例。实际每轮只尝试一家，任一家成功即停，可能首家成功或全部耗尽；未执行者保留预判的缺配置、日期越界等原因，非一律 `not_needed`。无成功时 `used_provider=null`，输出状态 JSON、退出 1、不调用 AI。见 `src/search/run.ts:8–38`、`adapters.ts:173–189`、`src/index.ts:190–196`。
- **单渠道**（`:331–356`）：默认值可覆盖、生成字段冲突预检报错、`score` 和 `used_provider` 为 null 均正确。但预检通过后也可能缺配置而跳过，或执行失败。`:351` 的本地日期核验并非通用；仅 AnySearch 有日期、Parallel 有上界、You 单边、Linkup 同日触发。图举例的 Brave 不在其中。摘录是截断而非拒收。见 `src/search/plan.ts:71–86,185–215`、`results.ts:157–163,210–231`、`search.test.ts:536–562`。
- **共同输出**（`:46–47`）：“互斥”指同一渠道不能既失败又跳过，并非两个数组不能同时非空。`src/search/search.test.ts:667–692` 同一响应含 Exa 超时和 Brave 跳过。合法空榜、正常后筛全空算成功，但非空榜全部 URL 无效属于 `invalid_response`（`results.ts:317–321`）。预检抛错不走统一 JSON。

### P2-3　原生命令重试次数和响应契约有误

`detail.md:112,395` 把 Keenable 写成“最多重试 3 次”。`src/providers/keenable.ts:26,136,143,174–180` 是**最多尝试 3 次，即首次加最多 2 次重试**；仅 429 或 5xx 进入退避，402 立即停止。统一层不走原生重试。按图实现会多发请求。

`:393,442` 也不能把新五家统一为校验顶层 `results` 数组。You 检查 `results.web`（`you.ts:67–77`），Linkup 仅在 `searchResults` 模式要求数组（`linkup.ts:93–108`），Parallel 还识别 `type === 'error'`（`parallel.ts:84–93`）。豆包调用旧 HTTP 工具后还检查业务结构（`doubao.ts:84–119`）。可复用传输与安全报错，不能合并掉各渠道的响应判定。

### P2-4　“零行为变更”与部分优化步骤冲突

- `detail.md:494,501–512` 建议一次性前置超时校验。实际原生帮助先退出，provider 超时在 `main` 校验，AI 超时只在搜索成功并启用 AI 后校验，失败走保存原始响应的分支（`src/index.ts:163–185,190–221`、`src/ai/clean.ts:43–60`）。前移会改变是否发请求、错误优先级、输出流和落盘行为。可抽取校验函数，但保留调用时机。
- `:443,506` 称两套退避近乎一致。分段等待可共享，但 Keenable 回退为 1 秒起指数延迟，AI 有毫秒响应头、重试指令、网络异常重试和随机抖动（`src/providers/keenable.ts:93–110,143–180`、`src/ai/client/openai.ts:33–88`）。保留独立策略、次数和总超时；引入新域名判定也不应混入工具提取。
- `:511–512` 的日期开闭、`--between`、权重调度、数字透传、参数下推及移除渠道都可能改变外部行为。把 Step 5 改为独立决策事项，不纳入等价重构。先固化 CLI 对照用例，逐步比较请求次数与载荷、退出码、stdout/stderr、AI 故障路径、JSON 字段、排序及统计；耗时和同权随机顺序按约束比较。

### P2-5　单一注册表方案需补齐原生入口和类型边界

`detail.md:453–486` 的 `UnifiedAdapter.name` 使用当前 `Provider`，只覆盖 11 家；接口没有 `SearchProvider` 的 `help/run`，仅靠 `unified: false` 无法生成原生 14 家的 `list`、帮助及调用表（`src/search/options.ts:6–19`、`src/index.ts:25–58,157–174`）。建议以全体注册名为基础，描述符必含原生入口和配置元数据，统一能力作为可选分支；由有统一能力的条目推导候选及权重，保持原生列表和统一候选各自顺序。

保留 `unknown` 在外部输入边界合理，但 `extractRows(): unknown[]` 到 `mapHit(Record<…>)` 之间须明确行校验，不能把现有单行无效变成整家失败。`BuildRequest` 仍为宽类型，可用按渠道关联的载荷类型逐步收窄。原生 `validateOptions` 也不能无条件套到统一透传。统计改纯返回值时，主机超限要按组内每张票回写对应渠道，取满即停，不扣除仅因最终条数限制而未展示的票（`src/search/results.ts:279–321,343–367`）。

## P3｜索引和事实表述校准

1. `tasks/README.md:24` 将 P2-1 验收写进二次复核目的，但 `task-agy-review2.md:21` 明确排除，`report-agy-review2.md:101` 仍列为未修。应标为后续关联材料。索引 `:13` 所述无独立报告符合现存文件，建议注明 `task-agy-time.md:3` 原要求的文件未找到；`:64` 可补本次报告文件名。
2. `detail.md:128–136,426,445` 的“7 处源码 + 3 处文档/测试”不便复算。清单实际列 6 个生产源码文件、1 个测试文件，文档另列；定义 `validateOptions` 的 provider 文件有 **9** 个而非 8 个（AnySearch、豆包、Keenable、Perplexity、新五家）。`:444` 的 `results.ts` 主要提取错误和标识，非统一拼接 HTTP 文案（`src/search/results.ts:1–13,42–104`）。
3. `detail.md:39–44` 宜区分拍板的分档原则与实现选值。`report-consolidated.md:150–160` 仅列建议，You 的 0.8 等最终值见 `report-agy-integrate-5.md:23–33` 和源码。Epochal `include_text=false` 表示不抓全文，并非选择 Markdown 的开关（`references/provider/epochal/common.md:21–24`）。Brave 拼接 `site:` 超过 400 字符会退回原查询（`src/search/plan.ts:61–69`）。

## 已核实可沿用的部分

- **归档**：源与归档的 `task-*.md` 各 24 份，同名逐字节相同，7 组覆盖 24 个唯一任务链接，无漏项、重复或多余文件。任务书完整与产出报告链接失效是两件事。
- **金标准**：逐行对照 `detail.md:13–55` 与 `report-consolidated.md:9–27`，13 家 AA 分数、分模式分数及缺测标记均有依据。旧汇总对五家的调用建议已被 `platypus-TODO.md:35–43` 和后续 `task-agy-integrate-5.md:9–21` 更新。`all` 和默认优先级均为 11 家；5 家主力权重 2、系数 1.5，其余权重 1，Brave/Tavily 1.0、You 0.8、AnySearch/TinyFish/Linkup 0.5。后两家是备选但仍进 `all`。知乎、豆包仅原生显式；另有旧 Ollama，Jina 未注册。当前严格降序、同权随机，RRF 独立按原位次计票（`src/search/options.ts:6–47,71–91,227–232`、`results.ts:303–315,324–340`）。不移除、三条默认参数原则、凭据不入库及三项未决事项与 TODO 第 3、8–25、45–51 行相符。
- **结构与数据流**：源码 4,353 行，含测试 1,191 行。`src/providers/types.ts:3–21` 定义原生入口及请求构造契约；统一层直接复用 11 个构造函数，不调用原生 `run`（`src/search/adapters.ts:29–41,167–175,221–232`）。规划、归一、计票、融合和编排分散在多文件，按渠道收拢差异、保留公共融合逻辑可行。`src/config.ts:6–12` 的文件覆盖和环境回退描述正确；按 `build.mjs` 配置在内存打包，与 `scripts/platypus.js` 逐字节相同。
- **DTO/VO**：用项目 TypeScript 编译器核验，`Search.mode` 确为 `string`，`extra` 和 `Plan.params` 是字符串索引到 `unknown`，`Plan.time` 为 `unknown`（`options.ts:164–236`、`plan.ts:87–88,190–217`）。实测同一纯数字 `query_time` 在统一单家规划为数字，原生白名单解析为字符串（`src/providers/arguments.ts:16–40`、`keenable.ts:6–17,137–140`）。`info` 由 `adapters.ts:184–193` 展开计数器，经 `run.ts:8–9,38` 共享，`collect/fuse` 原地改写；最终结果与顶层输出依赖对象推导（`results.ts:279–321,343–367`、`run.ts:40–56`）。分层补显式类型、拆分统计职责有充分依据。
- **验证与保密**：原有搜索测试在临时目录打包执行，**29/29 通过**。另用空环境离线核对 8 个 CLI 路径，包括点名子集、全部跳过、单家冲突、日期越界、帮助及 AI 校验顺序；未请求真实搜索或 AI 服务。对归档、索引、`detail.md`、`SKILL.md`、agy 报告和本报告做本地敏感模式检查及配置值精确比对，未发现命中。本结论限于所查文档，不是对所有上游响应的安全保证。除本报告外未改动项目或调研材料。
