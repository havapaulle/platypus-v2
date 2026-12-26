# Platypus v2 重构第四轮修复复验

2026-12-25 · 对照[第三轮复验](report-astra-reaccept-refactor3.md)、[第四轮修复](report-agy-fix-refactor4.md)及 `platypus/detail.md:18`。下文 `.ts` 路径相对 `platypus/source-code/src/`。

**结论：不通过。** 第三轮点名的反例都已关闭，第四轮报告的 F2、F3 两组 18/18 可以复现。阻断签收的是 **F3 仍允许模型改写合法链接目标**：路径含英文撇号，或 Markdown 行内链接含合法换行时，两种传输共 14 次误放行，改址文本实际写入 `cleaned_snippet`。另有 **F6 类型约束边界**：适配器已能拒绝跨渠道错配，合并辅助函数仍不能；未观察到运行时串参。

**亲跑结果：** 类型检查、Lint、12/12 单测和构建通过，重建、原交付、独立解包三份 JS 逐字节相同。线上 `all` **11 家成功、0 失败、0 跳过**，Parallel 仅 1 次默认 `fast`，未重试。项目 613 个文件验收前后路径与内容摘要一致。

## 逐项判定

| 验收项 | 判定 | 本轮证据 |
|---|---|---|
| 只提交待清洗正文 | 通过 | 统一入口逐字比对最终非空片段数组；知乎、豆包两种传输与有无元数据回显共 8/8。 |
| F1 日志 I/O | 通过 | 建目录失败、写文件失败均不丢结果；特殊入口保留原响应。 |
| F2 错误脱敏 | 通过本轮验收 | 直接对象、单层与双层序列化共 18/18；补测嵌套、转义单引号、短配置、模型标签和请求标识通过。 |
| F3 链接、输出、诊断、超时 | **部分通过，阻断** | 平衡括号原例通过。另两类完整目标仍未被正确比对；结构、长度、超时及错误回退通过。 |
| F4 / D4 范围与计费 | 通过 | 57 个字段 × 3 种范围，放行数 57 / 24 / 0。Exa 5 种显式类型均限单家。 |
| F4 / D3 交付与维护说明 | 通过 | 三份说明已写明两个登记点及执行器分支；独立包、相对链接、网页示例和帮助均验证。 |
| F5 日期、参数、构包 | 通过 | 11 家闰日两种写法构包一致，跨字段与非法日历日期先拒绝，6 组无效地址零传输。 |
| F6 注册表、类型、统计 | **适配器与统计通过，合并层部分通过** | 11 处具体类型绑定正确；计划和扩展各 110 组跨渠道传递均报错。直接调用合并函数的 110 组错配均可编译。 |

## 1. F3：原括号问题已修，仍有两类完整目标误判

使用独立包中的现有 `scripts/platypus.js`，在本机回环服务提供两条 Exa 结果和模型响应。第一条链接后附说明，第二条固定为合法清洗结果。先禁用 AI 取得原榜；再各跑 JSON、SSE，核对模型的整个 user 字符串、响应状态、日志路径、清洗内容和去除清洗字段后的原榜。下列链接仅作测试文本，未访问站点。

**第四轮原矩阵 18/18。** 裸地址 `https://site.test/wiki/Foo_(Bar)` 原样或包在外层括号内均通过；修改括号内、截短、改前缀、追加括号段均拒绝。`[源](/wiki/Foo_(Bar)/v1)` 原样通过，改变括号后路径或前缀均拒绝。合计 6 次合法保留、12 次整批 `ai_invalid_output`，拒绝时有日志且原榜不变。逗号参数、引用式新增链接、三种标题、尖括号目标、反斜杠转义与嵌套圆括号也做了回归。

**未通过的独立对照。** 表中 `\n` 表示实际换行，不是反斜杠加字母。每个输出都比原片段短。

| 原链接 | 被接受的模型输出 | JSON + SSE 误放行 |
|---|---|---:|
| `https://site.test/wiki/O'Brien` | 末段改成 `O'Neil` 或截到 `O` | 4/4 |
| `<https://site.test/wiki/O'Brien>` | `<https://site.test/wiki/O'Neil>` 或 `<https://site.test/wiki/O>` | 4/4 |
| `[源](/wiki/Foo_(Bar)/v1)` | `[源](\n/wiki/Foo_(Bar)/v2)` | 2/2 |
| 同上 | `[源](/wiki/Foo_(Bar)/v2\n"标题")` | 2/2 |
| 同上 | `[来\n源](/wiki/Foo_(Bar)/v2)` | 2/2 |

14 次全部退出 0、`ai.status=ok`、`ai_error_log=null`，两条清洗结果均回填，原始 `results` 去掉新增字段后与基线深比一致。这不是“搜索成功但 AI 已回退”。

- **撇号对照。** Node `URL` 保留路径内部的撇号。再用 Bun 1.4.4 `Bun.markdown.html` 独立渲染尖括号自动链接，三者得到不同的 `href`，排除句尾标点歧义。原样保留通过；改动撇号前的 `O` 则被拒绝。`ai/clean.ts:196–205` 的裸地址字符集排除英文单引号，三者只比较到同一个前缀。
- **换行对照。** 独立渲染表中后三行均得到 `/wiki/Foo_(Bar)/v2`。同样换行、保留 `/v1` 的 6 次通过；单行改成 `/v2` 的两次均被拒绝。`ai/clean.ts:107–117,134–160,186–191` 排除跨行标签，目标前和标题前仅跳过空格、制表符。相对目标没有被收集，`:216` 起的比较不会拒绝空集合。
- **复验关闭条件。** 合法换行、原路径保留应通过；表中改址或截短均应整批 `ai_invalid_output`、保留原榜，不应有任何清洗字段。判据来自 `detail.md:18` 的“不新增或篡改链接目标”，并非要求所有链接都必须保留。

**其他 F3 与 F1 对照。** 对象含额外字段、少项、多项、空白、按 Unicode 码点超长均整批拒绝。超时设 0 得 `ai_config_error`、模型 0 次；设 1 秒、本机响应延迟 1.4 秒得 `ai_timeout`、模型 1 次。均保留原榜。正常日志核对 UUID 形式文件名、单行时间戳及标签、0600 权限；普通文件充当 `TMPDIR` 与仅对子进程设文件大小上限为 0 分别触发目录和写入失败，两次路径均为 null、搜索退出 0。

## 2. F2：第三轮阻断例关闭

`providers/safe-http.ts:11–70` 已分开处理转义双引号、转义单引号和普通字段，再做配置值替换并保护遮蔽占位符。`ai/failure.ts:39–45` 对标签和消息分别处理。`search/search.test.ts:1204` 起新增 Refactor4；随库测试覆盖直接对象和单层序列化，双层另用交付 CLI 验证。

每轮生成两个独立合成值填入 `api_key` 与 `token` 字段，不配置给程序；另放已配置的对照值，模型标签也包含已选和未选渠道的对照信息。只做精确命中计数，不回显内容。

| `error.message` 表示 | HTTP 400 命中次数 | HTTP 200 业务错命中次数 |
|---|---:|---:|
| 对象 | 0/3 | 0/3 |
| 序列化一次的字符串 | 0/3 | 0/3 |
| 连续序列化两次的字符串 | 0/3 | 0/3 |

18 次每次模型请求 1 次、搜索退出 0、原榜深比相同。两组分类分别为 `ai_upstream_http_error`、`ai_upstream_error`，日志保留类型、错误码和非敏感说明；日志整行、stdout、stderr 均未命中独立值或配置对照。另测带缩进、嵌套消息对象、普通及转义单引号文本，均未命中。短配置与字段名重合、两端空白及模型标签共 10 组符合预期。403 响应头与 200 业务错正文的请求标识各测 5 种含配置的复合标识和 1 个普通标识，12/12 符合预期，`failures` 与渠道原因相同。

## 3. F6：适配器错配已拒绝，合并函数仍可推断成联合类型

- `search/types.ts:107–121,269–299` 引入品牌扩展与带渠道字面量的计划。用 TypeScript 5.9.3 编译器 API 读取 `search/executor.ts:299–332` 的 11 个 `prepareProvider` 调用，实参均为对应渠道的 `WebProviderDescriptor<Name, Extra, Params>`，与各 `case` 一致，默认分支为 `never`。`providers/registry.ts:24–36,97–109` 的列表和映射一致。
- 在临时副本按项目严格选项独立编译，无类型断言、无错误抑制。对 11 × 11 有序组合，`ready` 后计划交 `buildRequest`、`decode` 结果交 `plan` 的同家各 11 组通过，跨家各 110 组均为 TS2345。Tavily 到 Exa 和同形 Perplexity 的四个原负例全部关闭。
- **声明边界。** `search/schema.ts:87–96` 的解码入口具备品牌约束，但 `:229–235` 的 `mergeProviderParams` 可从首参和末参共同推断 `Name`。相同矩阵直接调用该函数，同家 11 组和跨家 110 组都没有诊断。下例单独运行 `tsc --strict --noUncheckedIndexedAccess --skipLibCheck --module NodeNext --target ES2022 --noEmit merge.ts` 退出 0，编译器解析到的首参类型为 `"exa" | "tavily"`：

```ts
import { getWebProvider } from './src/providers/registry.js';
import { mergeProviderParams } from './src/search/schema.js';
const exa = getWebProvider('exa');
const e = getWebProvider('tavily').web.decode([], 'single');
mergeProviderParams('exa', exa.options, {}, {}, e);
```

这说明修复报告的“全链路绑定”不能外推到辅助函数独立调用。它是维护时的静态约束不足，不是现有执行器已把两家参数混发的证据。

**统计。** 两家各 3 票，3 个唯一候选，主机上限 1、总上限 4，返回 2、缺 2。每家接收/接受/过滤/重复为 3/2/1/0，主机限额扣 1。融合前后执行结果深比相同；两份执行统计和两份最终统计的外层、原因、非空时间对象均冻结，严格模式改写已有日期均抛 TypeError。

## 4. 清洗输入、范围、日期与交付回归

- **统一入口。** Exa 和 Tavily 各 3 行，融合成 5 个候选取 3，第一条截到 1000 个 Unicode 码点，第二条为空。JSON、SSE 各 1 次；正文顶层仅 `model/messages/stream`，只有 system 和 user，定制指令在 system。整个 user 逐字等于最终第 1、3 条片段数组的序列化，只回填这两条，原榜不变。`no_success`、`no_results`、`no_snippets`、`input_too_large` 均 0 次模型请求。
- **特殊入口。** 交付 CLI 回环实测知乎只收集非空消息正文并以空行连接，豆包只投影图片地址、说明、数字宽高或文本项；两协议 × 有无查询及排名回显，逐字相等。不开 AI 原样输出；无正文不调模型，日志正常或 I/O 失败均回退原响应，失败模型标签也未命中配置对照。本轮特殊入口仅离线验证。
- **F4 / D4。** 对注册表每个选项给合法样本，执行真实解析和 `prepareBatch`，Tavily 的 days 配 news。单家、点名、all 分别允许 57、24、0，与声明一致。交付 CLI 另测 Exa 五种类型配分类与地区，单家构包成功，点名及 all 共 10 组均预检拒绝、无 stdout、零请求。不指定类型时仅 Exa 收到默认 auto、分类及地区。点名模式下 Parallel、Tavily、Linkup 的升档参数均被拒。缺 provider、无效地区、AnySearch 任意参数、Linkup 非榜单输出也拒绝。
- **F5。** Tavily 默认或 general 配 days、news 加 days 再配公共日期均拒绝，news 加 days 单独可用。缺配置时 Perplexity 两个更新日期各测两种非法日期先报日历错误，合法闰日才 `not_configured`。11 家 `2024-02-29` 同日 `--between` 与 `--after` 加 `--before` 的 URL 及正文一致。Exa、Brave、Tavily 各测无效根地址和非 HTTP(S) 地址，6 次均为 `request_error`、`http_status=null`、无请求。
- **F4 / D3。** `design.md:172,421`、`detail.md:66`、`references/install.md:45–46` 已明确 `WEB_DESCRIPTORS`、`WEB_PROVIDER_REGISTRY` 以及 `prepareForWebId` 的 `case`，上轮维护偏差关闭。按 `SKILL.md detail.md references scripts/platypus.js` 解包到空目录，32 份 Markdown、1 份 JS，2 个相对链接存在。退役渠道名未见于独立包，旧优先级变量在文档仅说明已移除。任务书归档与原件 `cmp` 一致。11 份网页 `common.md` 示例替换路径、配置来源和传输目的地后均返回 1 条；13 家帮助可用，57 个专属选项均在对应手册中。旧网页命令和两家退役入口被拒。离线 `all` 11 次请求、同一网址融合为 1 条、11 个来源。

## 5. 亲跑与线上抽测记录

Node v24.22.1。私有临时目录复制 `source-code/` 和现有依赖，独立 `TMPDIR`，依次执行 `npm run typecheck`、`npm run lint`、`npm test`、`npm run build`，均退出 0。Biome 35 文件，测试 12 passed / 0 failed / 0 skipped。以 `cmp` 核对重建与交付。离线脚本仅在子进程将传输指向回环服务，使用合成配置；独立类型与统计探针在副本执行，未改原项目。

线上从独立包显式指定原项目 `.env` 运行交付 JS，真实 fetch 透传。观察器限制 Parallel 至多一次、默认 fast、单查询且候选上限不超过 3。以下四次均退出 0；除第一行外均未选择 Parallel。

| 实测场景 | 结果 |
|---|---|
| `--provider all --search "Node.js 22 LTS release" --limit 3` | 11 请求、11 成功，Parallel 1 次 fast 且成功；26 个唯一候选，返回 3 条。按来源名次复算 RRF 相符，接收数等于接受、过滤与重复之和。 |
| Exa、Tavily 搜索 `Node.js v22.11.0 release`，同日 `--between 2024-10-29,2024-10-29`，Exa 地区 US，取 2 | 两家成功，4 个唯一候选，返回 2 条均为当天。 |
| Exa、Tavily 搜索 `Node.js fetch stable API documentation`，AI 超时 25 秒，取 2，片段上限 300 | 模型 1 次、非流式 HTTP 200、assistant 非空，user 逐字等于最终片段数组。`ai.status=ok`，两条由 300 码点分别清洗至 110、178，日志 null。 |
| 单家 Tavily，`--tavily.topic general --ai --ai-timeout 0`，取 1 | 搜索成功，模型 0 次，`ai_config_error`；保留 456 码点原片段，没有清洗字段。日志存在，单行格式正确、权限 0600。 |

**只读与保密。** 线上只汇总计数、状态及比对结果，不记录请求头、原始响应或错误样本。线上 stdout、stderr、AI 日志和本报告按已配置凭据做精确比对，均未命中。临时验证文件和日志不交付；仅新增本报告。
