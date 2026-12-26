# Platypus v2 涅槃重构独立验收

2026-12-25 · 验收对象：`~/workspace/platypus/` 的源码、交付脚本与使用文档。以 `platypus-analysis/task-agy-refactor.md` 18:39 最终决策为准，其余按 `platypus/design.md` 核对；`report-agy-refactor.md` 仅作待核声明。下文 `.ts` 路径相对 `source-code/src/`。

**结论：不通过，修复后复验。** 主搜索链路可用，原有 9 项测试全过，交付脚本与独立重建逐字节一致，真实 `all` 11/11 成功。但 **AI 日志写不出时成功搜索也无输出**，且 **AI 日志和搜索失败摘要均存在脱敏缺口**。此外，模型输出校验、专属参数覆盖和渠道手册没有达到验收要求。以下泄漏风险均用本地随机占位符验证，不代表观察到了真实凭据泄漏。

## 一、逐项结论

| 决策 | 判定 | 核验依据 |
|---|---|---|
| D1 强制 `--provider` | 通过 | `search/options.ts:73–130,234–254`。无渠道、重复、空项、`all` 混用、特殊渠道均预检退出 1，无 stdout。单家、点名和 `all` 独立验证；单家 `score=null`。 |
| D2 全闭区间 | 通过 | `search/date.ts:23–63` 直接取 L、U，`search/filter.ts:107–124` 本地仅排除窗外日。11 家闰日同窗发包相同，真实同日有命中。非法日期、混写、倒序被拒；极值反算按单家报错、批量隔离。未把本地映射当作所有上游精度保证。 |
| D3 删除旧入口和配置 | 运行时通过，交付面不通过 | `index.ts:141–176,211–235`、`providers/registry.ts:24–43`。11 个旧网页命令及两个退出渠道命令均报错；`zhihu/doubao` 仍能用显式帮助且不进 `all`。原生命令删除后仍有文档和参数断档，见 F4。 |
| 删除 ollama、jina、优先级与权重 | 核心通过，文档有残留 | 两家 adapter 和专属文档目录已删除；运行源码和产物未见旧名、优先级调度、旧权重、`used_provider`、`not_needed`，本机配置未见相应旧变量名。畸形旧优先级配置不影响融合；只在融合读取 RRF 系数。两份手册仍宣称存在优先级权重；另有删除说明仍点名旧渠道，并非可用入口。历史设计、任务归档及否定测试不计为运行残留。 |
| D4 专属参数融合 | 部分通过 | `search/schema.ts:86–163,225–303`、`search/executor.ts:245–314`。已声明的 56 个选项逐个跑单家、点名、`all`，168 组作用域结果符合声明。定向、嵌套、数组、非法覆盖和整批预检正常；不等于覆盖旧专属能力或完成跨字段校验，见 F4、F5。 |
| D5 JSON v2 三态 | 主体通过，错误契约不通过 | `search/run.ts:25–127`。成功、失败、跳过名单与 `providers` 一致，失败有原因；允许空榜成功，零成功仍输出 JSON 并退出 1。非 200 正文被丢弃，但请求标识未完整脱敏，部分构包错误分错类，见 F2、F5。 |
| D6 RRF 后 AI 与 `ai_error_log` | 主路径通过，异常路径不通过 | `search/run.ts:74–126`、`ai/clean.ts:119–192`。统一内容是 `snippet`；只清洗最终非空片段，成功附加字段、保留原值和原序。常规失败回退，正常建目录写日志；无日志时字段为 `null`。落盘异常、错误保真、脱敏及输出约束见 F1–F3。 |
| 分层、二筛与 RRF | 骨架通过，类型约束部分通过 | CLI → `SearchRequestDTO` → schema 解码与适配器规划 → `ReadySearch` / 公共二筛 → URL 去重及 RRF → AI → `UnifiedResponseDTO` 均有实际调用。`WebAdapter`、`Capabilities`、`OutcomeVO` 明确；并非完整的单一类型来源与不可变快照，见 F6。 |
| 交付与测试 | 构建、归档通过；文档和覆盖不完整 | 任务书与 `tasks/task-agy-refactor.md` 逐字节一致，索引已登记。`SKILL.md`、`detail.md`、`references/search.md` 主流程已改。实施报告所称“references 已同步”不成立。最终快照无法证明每一迁移步骤都跑过检查。 |

## 二、需修复项及复验条件

### F1 · 阻断：日志 I/O 失败会抹掉搜索结果

- 交付 CLI 接本地 Exa、Tavily 和 AI HTTP 服务。两家搜索成功，AI 返回 HTTP 400。正常临时目录下退出 0，原榜完整；仅将 `TMPDIR` 指向临时普通文件，再跑得到 `ENOTDIR`、**退出 1、stdout 为空**，没有 v2 JSON。
- `ai/clean.ts:185–191` 在 catch 中直接等待 `ai/failure.ts:17–25` 的建目录和写文件；异常穿过 `search/run.ts:104`，到 `index.ts:251–254` 才被接住。特殊渠道 `index.ts:197–206` 也先写日志后回退（静态核对）。
- 复验：目录不可建或文件不可写时仍返回原始榜单、搜索成功退出 0、`ai.status=failed`、`ai_error_log=null`，不得返回不存在的路径。正常可写时仍须落盘。

### F2 · 阻断：两个错误出口没有兑现“绝不出现凭据”

- **AI 日志**：本地 HTTP 400 错误 JSON 同时含诊断文字、当前 AI 配置占位符和另一个独立的 `api_key` 字段占位符。前者配置值被遮蔽，后者在文件中仍可精确匹配。`ai/clean.ts:149–152` 仅传当前 AI 配置值；`search/executor.ts:30–41` 的字段规则未覆盖 JSON 属性名结束引号；`ai/failure.ts:21–24` 直接落盘处理后的字符串。现有测试只验证已知值及常见前缀。
- **统一失败 DTO**：本地 Exa HTTP 403，响应头 `X-Request-ID` 使用与本次合成渠道配置相同的占位符，stdout 仍能匹配该占位符。`providers/safe-http.ts:1–9,15–30` 只检查字符与长度，`search/executor.ts:130–158,216–233` 将标识拼进原因。丢弃 HTTP 正文不能代替标识脱敏。
- 复验：日志保留可诊断的非敏感错误信息，但凭据字段、已知配置值和含敏感值的标识均不可原样出现在日志、stdout、stderr 或 `providers.reason`。使用合成样本，不记录任何样本值。

### F3 · 必修：AI 校验和原始错误保留不完整

- `ai/clean.ts:56–100` 校验编号、数量、非空和长度，但未拒绝多余字段、未检查新增链接。对两个排名项分别测试额外字段、片段中新出现的 URL，均得到 `ai.status=ok`、无日志；额外字段虽未透出，新增链接却成了清洗文本。按设计 §8，两者均应整批回退并按任务书写日志。
- `ai/client/openai.ts:82–100`：HTTP 400 的原始 JSON 能保留诊断码；HTTP 200 携带 `error` 对象且同时有 `message/code/type` 时，只剩消息，实测诊断码丢失。非敏感的原始错误结构应在脱敏后保留。
- `ai/clean.ts:103–110` 用文本判别原因。真实搜索配 `--ai-timeout 0`，未发模型请求，却分类为 `ai_timeout` 而非配置错误。应区分配置无效和实际超时。

### F4 · 必修：渠道手册仍指向旧命令，删除前的能力覆盖未证实

- `SKILL.md:102` 指示先读各家 `common.md`。**11/11** 网页手册仍写 `--query`，其中 **9/11** 直接示范已删除的 `search <网页渠道>`；其余 Exa、Tavily 仍列裸字段。`references/provider/{tinyfish,linkup}/common.md:3` 仍写“统一模式优先级权重 1”。`references/provider/anysearch/advanced.md:16` 还说返回原始 JSON、不统一结构。
- 不是只改命令前缀即可：`references/provider/exa/common.md:5,7`、`anysearch/common.md:15` 所列能力改为 `--exa.type deep`、`--exa.userLocation US`、`--anysearch.params {}`，均预检拒绝。`providers/exa.ts:12–77`、`providers/anysearch.ts:13–47` 无对应枚举或字段。不能据此断言历史所有参数都必须恢复，但也不能说单家已全覆盖。应逐项说明支持、替代或明确舍弃；动态参数仅按已知能力声明，不应开放任意 JSON。无需恢复旧命令。
- 发布白名单 `references/install.md` 未含 `detail.md`、`tasks/README.md`，但 `SKILL.md:115` 链接这两项；按白名单发布将断链。`source-code/README.md` 仍称十个渠道。`SKILL.md:24`、`detail.md:15`、`references/{config,search}.md` 仍有两家已删除渠道的退役说明，严格按零残留口径也应清理。复验应逐家跑新版示例、比对帮助与发布链接。

### F5 · 一般：专属参数校验与请求失败分类

- `providers/tavily.ts:39–44,104–110` 声明 `days` 仅 news 有效，但 `--tavily.topic general --tavily.days 3` 仍发出 1 次本地请求。`providers/perplexity.ts:52–68` 对专属更新日期只验形状，`02/31/2024` 在缺配置时进入 `not_configured` 而非预检拒绝。此处不影响公共闭区间结论。
- 相同无效服务根地址下，Brave 为 `request_error`，Exa、Tavily 为 `network_error`。`providers/helpers.ts:29–35` 只拼接字符串，`providers/exa.ts:152`、`tavily.ts:176` 到 fetch 才发现地址无效。设计 §5.3 要求本地构包错误归 `request_error`，状态码为空，不进入网络阶段。

### F6 · 一般：分层存在，但类型和不可变性弱于设计

- `search/types.ts:15–30` 手写渠道联合，`providers/registry.ts:24–43` 另列描述符；并非 §5.1 的注册项推导。各网页适配器普遍绑定宽泛 `Record<string, Json>` / `JsonObject`，未用渠道独有载荷类型约束错配。
- `search/types.ts:213–238` 的终态只读是浅层；`search/run.ts:62–80` 传出原 `stats` 引用，`search/fuse.ts:44–50` 直接原地扣票，而非 §7 所述返回增量。抽测统计守恒，不判作已发生计分错误，但实施报告“不可变三态归并”表述过强。

## 三、亲跑记录与证据边界

**环境与构建。** Node v24.22.1。将 `source-code/` 连同已有依赖复制到临时目录，隔离 `TMPDIR`，执行 `npm run typecheck && npm run lint && npm test && npm run build`：全部退出 0；Biome 35 文件，Node 测试 **9 passed / 0 failed / 0 skipped**。`cmp` 独立产物与 `scripts/platypus.js` 一致。原测试 `search/search.test.ts:507–595` 的 AI 成功案例只有单家一条，不能独立证明多家不重排，故另测如下。

**真实上游。** 直接执行交付脚本，显式读取本机配置，只记录汇总。`list` 为 13 家，不等同于连通性。**Parallel 仅真实请求 1 次，随 `all` 默认 fast，无单独补测。**

| 查询 / 关键参数 | 实测结果 |
|---|---|
| `all` · `Node.js 22 LTS` · `--limit 3` | v2 fusion，11 成功、0 失败、0 跳过；28 个唯一候选，返回 3 条。首分约 0.081571，逐条按来源排名复算相符，计数守恒；AI disabled，日志字段为 null。 |
| `exa` · `TypeScript 5.8` · `--exa.type neural --exa.contents.highlights true --limit 2` | single 成功，2 条，分数均 null。 |
| `exa,tavily` · `Node.js v22.11.0 release` · `--between 2024-10-29,2024-10-29 --limit 3` | 两家成功，6 个唯一候选，前三条日期均为当天。Exa UTC 当天 00:00:00.000 至 23:59:59.999；Tavily 下推 10-28 至 10-30 并启用发布日期过滤。 |
| `tavily` · `Node.js 22 LTS` · `--ai --limit 2` | 搜索和实际模型调用成功，2 条均保留原片段并附清洗字段，日志字段为 null。 |
| 同查询 · `--ai --ai-timeout 0 --limit 1` | 真实搜索成功，故意在 AI 配置校验阶段失败；退出 0，1 条原片段、无清洗字段，日志存在、格式正确、权限 0600。分类见 F3。 |

**可重复的离线抽测。** 真实 CLI 子进程接本机 HTTP 服务；固定端点渠道另用源码提供的传输注入点，仅替换上游响应，实际执行解析、规划、构包、解码、筛选和融合。均使用隔离环境、合成数据，不计入线上调用。

- 27 组非法或不支持输入均退出 1、无 stdout、未触达本地服务；11 家网页帮助、2 家特殊帮助可达。56 个专属选项各取一值：单家允许 56，点名允许 24、拒绝 32，`all` 拒绝 56；拒绝时传输计数为 0。此检查验证实现与声明一致，不替代每个上游的实际收费或枚举验证。Exa 新增 `contents.text` 不抹掉默认 `highlights`；Epochal 数字查询保留字符串，重复语言按序成数组；点名 Exa/Tavily 不串参；Brave news 读对应榜并去标签。
- 11 家对闰日 `--after 2024-02-29 --before 2024-02-29` 与同日 `--between` 的实际逻辑请求逐一深比相同。另测无界、两种单边、跨日双边。含首末时刻、相邻日、跨时区、缺日期及坏日期的 7 行中，同日 AnySearch、Parallel、Linkup 各留 3 行；You 双端只下推、不做额外本地删行，符合矩阵。
- 三态同场：Exa 合法空榜、Tavily HTTP 403、Brave 未配置；仅 2 次请求，`ok=true`、退出 0、`shortfall=2`、AI `skipped/no_results`。全部缺配置时 11 跳过、零失败、退出 1、AI `no_success`。11 家分别注入正常榜、空榜、业务错、错结构、HTTP 201，分别为成功、成功、`upstream_error`、`invalid_response`、`http_error`。另验 302 不跟随、坏 JSON、全无效 URL、超时、无片段分支。
- RRF：无效首行不前移名次，追踪参数和普通锚点合并，Exa 重复 1 票。两家原位次均 2 的首条得 `2.5/62 ≈ 0.040323`，覆盖 Tavily 系数后变为 `3.5/62`。5 个唯一候选截至 2 条，AI 只收到最终两条的 `{rank,snippet}` 列表及搜索指令。模型反序返回时按编号挂回；剔除 `cleaned_snippet` 后与禁用 AI 的完整 `results` 深比相等。
- 重号、超长、HTTP 400、HTTP 200 业务错均整批回退、原榜深比相同、退出 0。逐次核验目录自动创建、响应路径指向实际文件、`$TMPDIR/platypus/ai-errors-log-<uuid>.txt` 命名、权限 0600、单行 ISO 时间戳与 ` : ai-clean(模型名) : ` 分隔；禁用、跳过和成功时字段为 null。反例见 F1–F3。

**只读与脱敏。** 未改项目代码、产物、配置、文档或既有测试；临时副本和抽测日志已清理，项目全文件内容摘要前后一致。对源码、产物、主要手册、实施报告共 68 个文件及真实抽测输出按本机配置值精确检查，命中 0；这不等价于所有错误路径都能脱敏。仅交付本验收报告。
