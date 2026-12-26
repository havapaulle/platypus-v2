# Platypus v2 重构修复独立复验

2026-12-25 · 对象：`~/workspace/platypus/` 实际源码、交付脚本及文档。对照 [原验收](report-astra-accept-refactor.md)、[重构修复声明](report-agy-fix-refactor.md)、[AI 修复声明](report-agy-fix-ai-clean.md)。验收标准以 [重构任务书](task-agy-refactor.md) 和后续 [AI 纠正](task-agy-fix-ai-clean.md) 为先，未改口径沿用 `design.md`。下文 `.ts` 相对 `source-code/src/`。

**结论：不通过，需再修。** 原 F1 已关闭，F2 的两类原例已修，但“所有已配置值均脱敏”的阻断条件尚未满足。统一清洗**不发 rank 已证实，只发内容未达标**：非流式和流式都在片段数组外发送了原始搜索词。另有新增链接漏判、点名多渠道可启用付费升档等问题。**10/10 测试通过，独立构建与交付物字节一致；真实 `all` 11/11 成功，Parallel 仅此 1 次，默认 fast。**

## 1. 逐项判定

| 原项 | 判定 | 实测与剩余差距 |
|---|---|---|
| F1 阻断：日志 I/O 抹掉搜索结果 | **通过** | 建目录、写文件分别失败时仍有完整 v2 原榜，退出 0，日志路径为 null。两家特殊入口也能返回原响应。 |
| F2 阻断：AI 日志与统一失败摘要脱敏 | **原例通过，严格条件未关闭** | 带引号字段、常规长度的配置值、响应头及正文中的敏感请求标识均通过原例。配置允许非空短值，但脱敏存在长度门槛，合成短值仍能在两个出口原样匹配。未观察到真实凭据外泄。 |
| F3 必修：模型输出、原始错误、超时 | **部分通过** | 对象、多余字段、新增独立网址、数量与长度错误均回退；业务错误诊断和超时分类已修。不同链接仍可能被当作原链接。 |
| F4 必修：手册、能力、发布 | **主体通过，未完全关闭** | 11 家示例、13 家帮助通过；57 个专属字段均有说明，原点名能力已补或明确取舍。发布包第一层链接修复，但任务索引内 55 个链接不在白名单；新增 Exa 深度模式越过批量计费边界。 |
| F5 一般：跨字段、日期、构包 | **原项通过** | 非 news 的 days、非法更新日均在预检拒绝；3 家两类坏根地址均归 `request_error`，无 HTTP 状态、无传输。 |
| F6 一般：类型、不可变统计 | **部分通过** | ID 从注册表推导，11 家有专有载荷，限额返回增量、计数守恒。经注册表取用时仍丢失载荷约束，统计中的 `time` 对象仍可变。 |
| 新增：清洗只发内容 | **去排名通过；仅内容不通过** | 片段数组精确匹配最终非空片段，未发送结果元数据；完整用户消息还包括搜索词。 |

## 2. AI 到底收到什么

用交付 `scripts/platypus.js` 对接本机 Exa、Tavily 和兼容 Chat Completions 的 HTTP 服务，记录接收端 JSON 正文，不记录请求头。搜索词、标题、结果 URL、候选片段各用不同标记。两家 6 行，去重后 5 个候选，`--limit 3` 后第 2 条无片段。分别运行禁用 AI、普通 JSON、SSE。

- **结果投影正确。** 两种 AI 模式各收 1 次请求。外层仅 `model/messages/stream`，两条消息分别为系统指令和用户输入。数组逐项深比等于 `[第1条原片段, 第3条原片段]`，没有 `rank`、`score`、`source_ranks`、渠道、标题、结果 URL、落选候选或被合并的另一份片段。片段自身含有的网址仍是原文的一部分。
- **完整用户消息不是纯片段数组。** 两种模式都命中独立的搜索词标记。实际结构如下（内容替换为说明）：

```text
搜索词: <原始查询>
待清洗片段 JSON 数组:
["<片段一>","<片段三>"]
```

`search/run.ts:106–111` 传入查询，`ai/clean.ts:173–188,202–212` 先投影片段再拼接搜索词，`ai/client/openai.ts:200–207` 实际发送。旧设计 §8 允许查询上下文；本次明确要求“只发需要被清洗的内容”，不能把数组内部合规等同于整个输入合规。`search/search.test.ts:633–636` 用包含关系检查数组，未检查数组外文字，故测试能全绿。`SKILL.md:81`、`detail.md:18` 等的“只发”描述强于实现。特殊 `zhihu/doubao` 仍走原始响应清洗（`ai/clean.ts:242–259`），不属于统一榜单的去排名证明。

- **本地对应正确。** 成功只给第 1、3 条附加 `cleaned_snippet`，去掉附加字段后整份 `results` 与禁用 AI 的基线深比一致。无片段时跳过，未请求模型。另测模型返回两段对调但长度合法的文本，程序按返回位置挂回，榜单未重排；按位置映射无法检测模型是否把两段内容对调，不代表本地重排。

## 3. 阻断项与 AI 异常路径

**F1。** 两家搜索成功，AI 返回 HTTP 400。将 `TMPDIR` 指向普通文件复现旧 `ENOTDIR`；再单独限制子进程可写文件大小为 0，令建目录成功而写入失败。两次均 `ok=true`、`ai.status=failed`、`ai_error_log=null`、退出 0，原榜逐字段不变，不再出现空 stdout。后者可能留下 0 字节文件，但响应没有误报可用路径。可写时确认自动建目录、`ai-errors-log-<uuid>.txt`、0600、单行 ISO 时间戳及 ` : ai-clean(模型名) : ` 分隔。固定端点的两家特殊渠道以离线传输回放成功响应，再触发 AI 配置错误并阻断日志目录，均退出 0、stderr 提示写入失败、stdout 与原响应相同。见 `ai/failure.ts:30–47`、`index.ts:194–210`。

**F2。** F2 异常回放只用本地随机合成值，比较结果仅记是否命中，不展示值或错误原文。

- HTTP 400 及 200 业务错同时含诊断文字、AI/当前渠道/未选渠道配置值和独立带引号的凭据字段（含嵌套）。原例在日志、stdout、stderr 均未命中，非敏感 `message/code/type` 可辨。HTTP 403 的头标识和 HTTP 200 业务错的正文标识，覆盖整值、含配置值的复合标识及跨渠道值；`failures[].reason` 与 `providers[p].reason` 一致且不带敏感标识。普通诊断标识保留。见 `providers/registry.ts:128`、`search/executor.ts:121,208`。
- **边界仍失败。** `providers/safe-http.ts:7–10,27–41` 仅替换长度至少 4 的已知值，配置加载没有相同下限。对 12、4、3 字符合成配置做同样检查：前两组未命中，3 字符组在 AI 诊断消息、统一失败明细及渠道原因中精确命中，stderr 为空。不是本机实际凭据事件，也不是原长值案例回归；但按原验收“已知配置值不得原样出现”的硬条件仍不能签收。

**F3。** 普通 JSON 业务错误保留诊断码、类型和消息；AI HTTP 400 → `ai_upstream_http_error`，HTTP 200 带 `error` → `ai_upstream_error`，`--ai-timeout 0` → `ai_config_error`（模型请求 0 次），延迟响应配 1 秒上限 → `ai_timeout`（1 次）。均有可读日志，退出 0、原榜不变。见 `ai/client/openai.ts:115–121`、`ai/clean.ts:17–55,231–239`。

- 对象含额外字段、少一项、多一项、纯空白、Unicode 码点超长、新增独立 HTTPS 网址、新增 Markdown 外链共 7 组均整批 `ai_invalid_output`、写日志、原榜深比一致。原有网址原样保留通过。
- **反例：** 原片段含 `https://site.test/CaseSensitive/path`，模型改成 `https://site.test/CaseSensitive`、改路径大小写或输出 `[download](path)`，三组均 `ai.status=ok` 且写入清洗结果。`ai/clean.ts:64–90` 对整段原文作不区分大小写的子串判断，不是按完整链接目标核对。不同目标不应通过。

## 4. 参数、发布与分层

**F4 / D3。** 分别执行 11 份 `common.md` 的 bash 示例（只替换路径与配置来源，固定端点使用本地响应），全部单家成功并各返回 1 条。专属帮助字段数：AnySearch 4、Brave 6、Epochal 4、Exa 8、Keenable 8、Linkup 2、Parallel 3、Perplexity 6、Tavily 6、TinyFish 6、You 4。旧网页入口和两个退出渠道的旧命令均退出 1；两个特殊帮助可用。网页 `--query` 仅作旧字段说明，不再用于示例。AnySearch/Perplexity 高级手册已改为统一输出；TinyFish/Linkup 旧权重已删。原指定主文档、references 和脚本未见两家退役名或旧权重措辞；历史归档另计。`parallel/advanced.md:12` 仍写“统一模式与原生”，容易误解为仍有原生入口。

- Exa `deep`、`people`、`userLocation US` 均进入本地实际请求，三位地区码被拒，未串到 Tavily。AnySearch 任意 `params` 和 Linkup 非榜单 `outputType` 明确舍弃且预检拒绝；Linkup 实发 `searchResults`。这是对原点名能力与现行 schema 的核实，不是证明旧上游所有参数均等价支持。
- `references/install.md`、`source-code/README.md` 已对齐 13 家及发布白名单。按白名单枚举 34 个文件，`SKILL.md` 三个 Markdown 相对链接均可达；`tasks/README.md` 的 25 个任务书和 30 个报告链接在本机可达，但目标全部不在独立发布包。索引有镜像改链说明，不等于按当前白名单能访问。原重构任务书归档逐字节一致。

**D4 新回归。** 每个专属选项取一个合法样本，单家、点名、`all` 共 171 组：分别允许 57、25、0，符合声明。**声明本身有问题：** `providers/exa.ts:12–21` 将 `deep` 和普通模式放在同一批量白名单，`references/provider/exa/common.md:20` 也写多渠道可用。实跑 `--provider exa,tavily --exa.type deep --exa.category people --exa.userLocation US --search x`，本地 Exa 收到 `type=deep`。按 [Exa 官方定价](https://exa.ai/docs/reference/pricing.md)（复验当日），`auto/fast` 每千次 7 美元，`deep` 12 美元，违反 `design.md:256` 付费升档只准单家的要求。未在线调用 deep，非实际扣费结论。

**F5。** `providers/tavily.ts:122–131`：默认或显式 general 带 days、news 带 days 再混公共日期均预检拒绝；合法 news 示例本地及线上通过。`providers/perplexity.ts:79–85,128–129`：缺配置时 after 的 2 月 31 日和 before 的非闰年 2 月 29 日仍先拒绝，合法闰日才进入 `not_configured`。共 14 组非法 CLI 输入退出 1、无 stdout、未触达本地服务。Exa/Tavily/Brave 分别传非 URL 及非 HTTP(S) 根地址，6/6 均 `request_error`、`http_status=null`，源码传输计数为 0（`providers/helpers.ts:29–46`、`search/executor.ts:104–109`）。

**F6。** `search/types.ts:10–12` 已从描述符推导 ID。独立严格 TypeScript 编译探针中，直接给 `exaDescriptor.web.buildRequest` 传 Tavily 计划会被类型系统拒绝；经 `getWebProvider('exa')` 调用同一方法却编译通过。`providers/registry.ts:78–80,116`、`search/types.ts:299–303`、`search/executor.ts:72–73` 仍把类型放宽为通用 JSON。未发现运行时实际串参。

两家各 3 票，跨家合成 3 个唯一候选，`--max_per_host 1 --limit 4` 后留 2、缺 2。两家各扣 1，原始 outcome 深比未变，终态各 `received=3, accepted=2, filtered=1`。`search/fuse.ts:39–48,76` 与 `search/run.ts:74–97` 已用增量归并。`search/filter.ts:140–160` 冻结外层和 `dropped_by_reason`，但两家日期窗口 `time` 在执行结果及最终 DTO 均未冻结；内存探针对 Exa 最终 `time` 写入成功。不能称为深度不可变快照。

## 5. 亲跑记录与边界

Node v24.22.1，复制 `source-code/` 和已有依赖至私有临时目录，隔离 `TMPDIR`。执行 `npm run typecheck && npm run lint && npm test && npm run build` 全部退出 0，Biome 35 文件，Node **10 passed / 0 failed / 0 skipped**；`cmp` 比较重建脚本和原 `scripts/platypus.js` 退出 0。交付脚本另行抽测，未以单测替代实际调用。

以下真实命令共用前缀 `node scripts/platypus.js --env .env`，全部退出 0。`list` 为 13，不作连通性证据。

| 参数 | 观察 |
|---|---|
| `--provider all --search "Node.js 22 LTS" --limit 3` | v2 fusion，11 成功、0 失败、0 跳过，27 个唯一候选，返回 3 条，首分约 0.089507；按来源排名逐条复算一致，统计守恒。Parallel 仅此一次。 |
| `--provider exa,tavily --search "Node.js v22.11.0 release" --exa.userLocation US --between 2024-10-29,2024-10-29 --limit 2` | 两家成功，4 个唯一候选，返回两条日期均为当天。 |
| `--provider tavily --search "Node.js 22 LTS" --limit 5 --tavily.topic news --tavily.days 7` | 新版手册示例返回 5 条，分数均 null。 |
| `--ai --provider tavily --search "Node.js 22 LTS" --limit 2` | 真实模型成功，原片段保留，清洗前后码点数 456→424、1000→343，日志 null。 |
| `--ai --ai-timeout 0 --provider tavily --search "Node.js 22 LTS" --limit 1` | 搜索成功，AI 配置失败，原片段保留，无清洗字段，日志格式与 0600 权限正确。 |

额外回归：11 家闰日 `--after` 与 `--before` 同日组合对比同日 `--between`，构包 URL 与正文逐家一致；Exa 空榜、Tavily 403、Brave 缺配置同场仅两次传输，三态各一、AI 跳过 `no_results`；两家全失败时仍有 JSON，退出 1、AI `no_success`。离线仅替代上游传输或使用本机 HTTP 服务，均不计线上调用。实际出站结构结论来自本机接收端，真实模型成功本身不证明输入最小化。

**交付边界：** 项目全部 618 个文件内容摘要前后一致；未改代码、测试、配置、产物或已有文档。真实抽测输出、相关日志及本报告按本机配置值做精确匹配，不展示凭据、请求头、原始错误或任何合成凭据样本。临时副本、探针及日志清理，仅交付本报告。
