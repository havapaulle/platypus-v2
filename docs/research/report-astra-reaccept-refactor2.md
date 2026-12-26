# Platypus v2 重构第二轮修复复验

2026-12-25 · 对照[上轮复验](report-astra-reaccept-refactor.md)和[二次修复报告](report-agy-fix-refactor2.md)，验收 `~/workspace/platypus/` 实际源码、交付 JS 和独立发布范围。下文 `.ts` 路径相对 `source-code/src/`。

**结论：不通过。统一网页清洗的核心要求已通过：JSON 和 SSE 均只提交最终非空片段数组，不附加 rank、搜索词或结果元数据。** 仍阻断签收的是 F2：短配置值与敏感字段名重合时，AI 日志会留下独立字段的值；模型标签也未脱敏。F3 原有三例已修，但仍接受改写后的链接。两项均用本机合成数据复现，不是发现真实凭据外泄。

**亲跑结果：** 10/10 测试通过，独立构建与交付 JS 字节一致。真实 `all` 11/11 成功，Parallel 仅这一次、默认 fast。真实 AI 清洗 1 次成功、2 次上游响应校验失败后回退；没有把搜索退出 0 算成清洗成功。

## 逐项判定

| 验收项 | 判定 | 实测结论 |
|---|---|---|
| 新增：只发待清洗内容 | **统一入口通过；特殊入口有限制** | 旧的搜索词前缀已消失。统一入口按最终片段投影；知乎、豆包不再主动拼查询，但仍整包转发原始响应，不能保证只发正文。 |
| F1 日志 I/O | **通过** | 建目录失败、写文件失败均保留原榜，日志路径为 null；特殊入口也能回退。 |
| F2 脱敏 | **未通过，阻断** | 上轮短值原例、头与正文的敏感请求标识均修好；新增两组日志对照仍能精确匹配敏感值。 |
| F3 输出、诊断、超时 | **部分通过** | 原反例均回退，诊断与超时正确。带逗号的查询参数、两种相对 Markdown 链接仍漏判。 |
| F4 / D4 计费边界 | **通过** | Exa 五种显式类型全部限单家；点名多家及 all 在网络调用前拒绝。 |
| F4 / D3 文档、发布 | **通过** | 11 份示例、13 家帮助、57 个字段核对通过；独立包 33 文件、2 个相对 Markdown 链接均可达。 |
| F5 参数、日期、构包 | **通过** | 非法跨字段与日历日期预检拒绝；6 组坏根地址均为构包错误，零传输。 |
| F6 注册表类型、统计 | **上轮两例通过** | 字面量取 Exa 已拒绝 Tavily 计划；执行及最终统计含时间对象均不可写。动态批处理仍有显式宽化，不等于全链路都受专属类型约束。 |

## 1. AI 接收端到底收到了什么

用独立发布包中的 `scripts/platypus.js` 连本机 HTTP 服务，分别提供 Exa、Tavily 与兼容 Chat Completions 的响应。仅核对 JSON 正文，不记录请求头。先不启用 AI 生成基线，再启用普通 JSON 和 SSE；搜索词、标题、结果网址、合并掉的片段与落选项各有独立标记。

- **融合主例**：两家各 3 行，合并成 5 个候选，取前 3 条；第 2 条无片段，第 1 条经截断。两种模式各收 1 次清洗请求。请求体仅 `model/messages/stream`，消息只有 system、user。**整个 user 字符串逐字等于 `JSON.stringify([原榜第1条.snippet, 原榜第3条.snippet])`**，长度分别为 1000、61 个码点。完整请求无查询标记、`rank`、`source_ranks`、分数、渠道、标题、结果地址、合并弃文、截断尾部或落选项。不是仅从提示词中截出数组再比较。
- **本地映射**：只给第 1、3 条附加清洗字段；去掉该字段后与禁用 AI 的 `results` 深比相等。单家加自定义清洗要求，JSON/SSE 同样通过，要求位于 system。无成功、空榜、无片段分别为 `no_success`、`no_results`、`no_snippets`，模型请求均为 0。依据 `search/run.ts:106–111`、`ai/clean.ts:170–247`、`ai/client/openai.ts:191–209`。
- **边界**：不传查询参数不等于从正文抹掉同文。把查询字样放进片段，它仍作为正文保留。另对 `search zhihu`、`search doubao` 在固定搜索端点离线回放，两种协议各做无回显和含回显两组，共 8 次。无回显时查询和排名均不在请求中；在响应顶层增加查询、排名字段后，两者都进入清洗请求，且两组 user 均逐字等于原始响应，包含响应标识等元数据。`index.ts:179–195`、`ai/clean.ts:258–275` 确实移除了独立查询参数，但没有提取正文。**如要求覆盖所有入口，不能给特殊渠道签“只发内容”。** 这是合成回显测试，不断言真实上游会返回这些字段。

## 2. 尚未关闭的问题

### F2：正文脱敏顺序会破坏字段识别，日志标签另有遗漏

所有失败回放均使用临时合成值，只记录匹配与否。对照只改变一个配置条件；没有引用请求头、原始错误或任何凭据样本。

| 对照 | 实际观察 |
|---|---|
| 同一错误含 1、2、3、4、12 字符的跨渠道配置值，另有两个独立带引号的敏感字段 | HTTP 400 和 HTTP 200 业务错均遮蔽全部目标；保留非敏感诊断。3 字符值另覆盖配置两端空白。 |
| HTTP 403 头标识、HTTP 200 业务错正文标识 | 每种各测上述 5 个长度的复合标识和 1 个普通标识；敏感标识全丢弃，普通标识保留，两处原因一致。 |
| **同一独立敏感字段，只改未选渠道的短配置** | 常规配置下两种错误均未命中。短值与其中一个字段名内部连续两字符重合后，400 和 200 的日志都精确命中该字段的独立随机值；另一字段仍被遮蔽，stdout/stderr 未命中。另测一字符重合，400 日志两个独立字段的值均命中。 |
| **同一业务错，只改模型标签** | 普通模型名不命中。模型名含某个已配置长值时，日志标签原样匹配，而错误正文没有放入该值，stdout/stderr 未命中。此例需配置重合，不是普通模型名必然泄露。 |

`providers/registry.ts:143–162` 已收集原始及去空白值；`providers/safe-http.ts:11–32` 的长度门槛已删除，但先全局替换已知值，后匹配敏感字段名。短值可能先改坏字段名，导致后一步漏掉独立字段值。`safe-http.ts:35–50` 与 `search/executor.ts:121,208` 的请求标识拦截通过。`ai/failure.ts:39–43` 只处理错误消息，随后直接拼入 `channel`。**验收应检查最终整行，而不只是已知值替换函数。**

### F3：原链接反例修好，完整目标校验仍有漏判

两条原片段，第二条输出始终合法，第一条只改变链接，所有链接样本都短于原文。以下均为本机回放，非在线访问。

| 原文／模型变化 | 观察 |
|---|---|
| 原网址不变、仅变主机大小写 | 正确接受。 |
| 截断路径、改变路径大小写、`[download](path)` | 上轮 3 例均整批 `ai_invalid_output`，日志存在，原榜深比一致。 |
| 新增独立 HTTPS、Markdown 外链、尖括号带标题链接、改 `www.` 路径、改查询或片段大小写 | 正确拒绝。 |
| `https://site.test/t?tags=a,b` 的参数改为 `tags=x,b` / `tags=a,c` | 逗号前变化被拒；**逗号后变化被接受**，改写链接进入 `cleaned_snippet`，无失败日志。 |
| 原文无对应相对路径；模型返回 `[下载](/new)` / `[下载](/new (标题))` | 普通形式拒绝；**圆括号标题形式接受**。 |
| 模型返回 `[下载][doc]`，空一行后定义 `[doc]: /new` | **引用式新增相对链接接受**。 |

后面三例均为 `ai.status=ok`，不是失败后回显原文。`ai/clean.ts:64–106` 已从整段子串比较改为提取后集合比较，但裸地址正则在逗号处分割，Markdown 匹配未覆盖上述两种语法。`detail.md:18` 承诺“不新增或篡改链接目标”，目前不能签收。

## 3. 其他复验记录

<details><summary>F1 / F3：回退、错误保真、超时及日志</summary>

- 本机搜索成功后令 AI 返回 HTTP 400。分别将 `TMPDIR` 指向普通文件、仅对子进程设文件大小上限 0。两次均退出 0，AI 失败、路径 null，`results` 与基线完全一致。新可写目录会创建日志，文件名、单行时间戳和渠道分隔正确，权限 0600。知乎和豆包各测 AI 配置失败叠加目录不可写，均返回原始响应并在 stderr 提示写入失败。
- HTTP 400 → `ai_upstream_http_error`；HTTP 200 含业务错误 → `ai_upstream_error`，诊断消息、码和类型均可辨。超时设 0 → `ai_config_error`、0 次模型请求；上限 1 秒、延迟 1.5 秒 → `ai_timeout`、1 次请求。四例均退出 0、原榜未变。
- 对象含多余字段、项数少、多、纯空白、Unicode 码点超长共 5 组全部整批 `ai_invalid_output`，无部分写回。

</details>

<details><summary>F4 / F5：作用域、发布包、日期与故障归类</summary>

- `providers/exa.ts:12–21`、`references/provider/exa/common.md:20` 和实际帮助都限单家。5 种显式类型逐个单家构包成功，点名与 all 共 10 组均退出 1、无 stdout、零请求。上轮 `--provider exa,tavily --exa.type deep --exa.category people --exa.userLocation US --search x` 等价参数也被预检拦截；去掉类型后 Exa 收到默认 auto、分类和地区，Tavily 未收到这些字段。Tavily、Linkup、Parallel 的升档参数另测点名均被拒；未在线调用升档模式。
- 直接跑解析和规划，每个专属字段取合法样本，`days` 配 news；57 × 3 组中单家、点名、all 分别允许 **57、24、0**，符合声明。上轮点名为 25，差值正是 Exa 类型。非法地区、AnySearch 任意参数、Linkup 非榜单模式预检拒绝，合法 Linkup 实发 `searchResults`。
- 在根目录按 `tar -cf "$T/package.tar" SKILL.md detail.md references scripts/platypus.js` 打包并解到空目录。32 份 Markdown 和 1 份 JS，内部相对链接指向 `references/search.md` 和 `detail.md`，均存在。任务索引已移出包，`SKILL.md:115` 仅文本说明，原任务书本机归档 `cmp` 相同。`references/install.md`、源码 README 的白名单一致；Parallel 高级手册旧措辞已删除。退役渠道名不在包内；旧优先级配置只见删除说明。
- 从包内 11 家网页 `common.md` 取 bash 示例，替换路径和配置来源，固定端点仅替代传输，逐个执行实际 CLI，均单家成功返回 1 条。13 家帮助均可用；57 个专属选项在对应手册均有名称。旧网页入口和两家退役命令均退出 1。
- Tavily 默认或 general 配 days、news 配 days 再加公共日期均拒绝；单独 news 加 days 正常构包。Perplexity 缺配置时，对两个更新日期字段各测 2 个非法日历日期，4 次均先拒绝；合法闰日才进入 `not_configured`。11 家同一闰日的双边界与 `--between` 构包 URL 和正文相同。Exa、Tavily、Brave 各测非 URL 及非 HTTP(S) 地址，6/6 `request_error`、`http_status=null`，零调用。

</details>

<details><summary>F6：独立编译探针与内存写入测试</summary>

- 在私有副本运行 `node_modules/.bin/tsc --noEmit --strict --noUncheckedIndexedAccess --skipLibCheck --module NodeNext --target ES2022 typeprobe.ts`，不写预期错误抑制。正确计划通过；对 `getWebProvider('exa').web.buildRequest` 传 Tavily 计划，唯一错误为 TS2345，缺少 `numResults`，符合预期。`search/types.ts:299–303`、`providers/registry.ts:97–109,131–135` 的映射有效。但 `search/executor.ts:305–310` 在进入泛型函数前仍断言为通用 JSON 描述符；照此宽化的探针编译通过。不是观察到运行时串参。
- 两家各 3 票，3 个唯一候选、同主机最多 1 条、上限 4，最终返回 2 条、缺 2。每家主机限额扣 1，`received/accepted/filtered=3/2/1`。融合前后原始 outcome 深比相同。两家执行结果和最终 DTO 共 4 份统计，外层、原因和非空 `time` 均冻结，严格模式改已有日期属性均抛 TypeError。见 `search/filter.ts:140–165`、`search/run.ts:80–97`。

</details>

## 4. 实际命令与线上抽样

Node v24.22.1；`T` 为私有临时目录。复制 `source-code` 和现有依赖后在副本运行 `npm run typecheck && npm run lint && npm test && npm run build`，再 `cmp` 独立构建和原 `scripts/platypus.js`。整链退出 0，Biome 35 文件，测试 10 passed / 0 failed / 0 skipped。解包 JS 也逐字节一致。上文离线验证使用临时探针 `python3 qa.py ai url safe`、`python3 qa.py doc cli control`、`python3 qa.py extra` 和 `node stats.mjs`、`node scope.mjs`，固定端点转至回环地址；均不计入线上次数。

线上共用前缀 `node scripts/platypus.js --env .env`，均退出 0。最后一行用同一交付 JS 进程内调用并透传真实 fetch，内存检查序列化请求和响应结构，不改写请求或响应。

| 参数 | 实际结果 |
|---|---|
| `--provider all --search "Node.js 22 LTS" --limit 3` | 11 成功、0 失败、0 跳过，30 个唯一候选，返回 3 条。逐条按来源排名和系数复算 RRF 一致，计数守恒。Parallel 仅此一次。 |
| `--provider exa,tavily --search "Node.js v22.11.0 release" --exa.userLocation US --between 2024-10-29,2024-10-29 --limit 2` | 两家成功，4 个唯一候选，返回两条日期均为当天。 |
| `--ai --provider tavily --search "Node.js 22 LTS" --limit 2`，另将上限改为 `1` | 两次搜索都成功，清洗均 `ai_upstream_error`；日志指向 `choices[0].message.role` 未通过 assistant 校验（`ai/client/openai.ts:212–215`）。分别保留 2 条和 1 条原片段，无清洗字段。未取得这两次上游原始响应，不能断定是渠道或本次修改导致。 |
| `--ai --provider exa --search "Node.js fetch stable API docs" --limit 1 --snippet_max_chars 300` | 模型 HTTP 200，非流式，`ai.status=ok`，原片段 300 码点、清洗 110，日志 null。实际发送的 user 与最终片段数组序列化相等，完整正文未命中本次查询字串或 rank。 |

**操作与脱敏边界。** 首次相对路径复制失败后，检查命令误在原项目运行，重新生成了测试缓存及交付 JS；随即与事前全文件清单比对，内容无差异。之后改用绝对路径在私有副本独立重跑。未编辑项目源码、配置、测试或手册，最终 **613 个文件路径和内容摘要与验收前一致**，不声称文件时间戳未变。真实抽测输出、对应日志和本报告均按本机配置凭据精确核对，未命中。临时副本、探针和日志清理，仅交付此报告。
