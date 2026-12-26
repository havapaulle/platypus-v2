# Platypus 优化 1 · 五轮复审（2026-12-26）

**评价：needs improvement（需改进）。结论：不可验收。** 四轮复审提出的 4 组 M1 具体反例均已按原样关闭，工程检查（`typecheck` / `lint` / `test` 45/45 / `build`）、依赖许可、单文件独立运行及已关闭项（B1、M2–M4、G1–G2）抽验均无回归。但 **Fix5 在 `bing_web.ts` 与 `quark.ts` 中新引入的 4 处逻辑缺陷仍导致 M1 未关闭**：Bing 会在常见外层容器结构下把真实挑战提示当成回显词剔除而误判成功（同时把页眉 `<strong>` 当成回显词而误报失败）；Quark 会因 `.trim()` / `String()` / `.replace()` 放行非查询上下文的独立 punish 跳转，且存在形参遮蔽失效、赋值顺序覆盖及分支覆盖方向不一致问题。上述问题均会直接改变 `--provider all` 的 `successful_providers` 与退出码。

审查对象为 `/home/dev/platypus-work/platypus` 当前快照（无 `.git`）。对照 `report-opt1-rereview4.md`、`report-opt1-fix5.md`、Fix4 快照（`platypus-fix5.tgz`）、初审 `report-opt1-review.md` 与 `detail.md`。逐文件比对确认本轮相对 Fix4 仅改动 `source-code/src/providers/bing_web.ts`、`source-code/src/providers/quark.ts`、`source-code/src/search/search.test.ts` 与产物 `scripts/platypus.js`（未动依赖、`build.mjs`、文档及其他渠道）。以下 TS 路径均相对 `source-code/src/`，全程未修改代码、未使用 `--sanitized_by_ai`。

## 四轮反例复验

| 项目 | 发布版 CLI 离线回环实测（Node v26.15.1） | 判定 |
|---|---|---|
| 四轮 M1-1 Quark `Object.assign` / `Object.freeze` / 本地引用 | 直接赋值、`Object.assign(window._config_, ...)`、`Object.assign({}, ...)`、`Object.freeze(...)`、本地 `cfg` 引用及 `{action:"search"}→{action:"captcha"}` 覆盖，在空榜/单卡/8 卡下（含 `all`）共 24 次均 `upstream_error`、退出 1；反向覆盖 `{action:"captcha"}→{action:"search"}` 成功 1 条。 | 原例关闭 |
| 四轮 M1-2 Quark 跨块同名变量隔离 | 独立块同名/异名 `const q`、独立 IIFE 同名 `const t` 在空榜/单卡/8 卡下 9 次均成功 0/1/8 条；同作用域正对照 `{ const q="captcha"; window._config_={action:q} }` 仍 `upstream_error`、退出 1。 | 原例关闭 |
| 四轮 M1-3 Quark 查询字段等值表达式 | `query` 字段使用字面量、`.trim()`、`String(...)`、`|| ""` 在空榜/8 卡下 8 次均成功 0/8 条；同 URL 用于 `location.replace` / `location.href` 仍失败。 | 原例关闭 |
| 四轮 M1-4 Bing 纯文本空榜回显 | 独立 `<div class="empty"><h1>There are no results for <strong>{q}</strong></h1></div>` 对 4 个词均成功 0 条；叠加真实 `div.cf-turnstile` 仍 `upstream_error`、退出 1。 | 原例关闭 |

## 本轮新发现（仍属 M1，阻塞验收）

以下均使用发布版 `scripts/platypus.js` 脱离仓库副本回放 HTTP 200 响应；`all` 模式下仅被测 C 档返回 200，另两家 C 档返回 503，11 家 A/B 档因无 Key 跳过。因此成功代表 `ok=true`、`successful_providers=[被测渠道]`、退出 0；失败代表 `ok=false`、`successful_providers=[]`、退出 1。`stderr` 均为空，`ai.status="disabled"`。

### 1. Bing：`findBingEmptyMessageElement` 前序命中外层容器且仅排除首个 `<strong>`，同时导致真实挑战漏报与正常页面误报

**位置**：`providers/bing_web.ts:169–184, 498–512`。

`walkActiveElements(doc)` 按深度优先**前序**（由外向内）遍历，而 `BING_EMPTY_MESSAGE_TAGS` 包含 `div`、`section` 等常见页面外层容器。只要空榜句位于任意外层 `div`/`section` 内，`findBingEmptyMessageElement` 会返回**最外层容器**而非空榜句元素本身；随后 `findBingEchoedTerm` 用 `findFirstActiveElement(emptyEl, 'strong')` 仅摘除容器内**第一个 `<strong>`**。

| 回放 HTML（HTTP 200，无 `b_algo` / `b_no`） | 查询词 | 单家 / `all` 实测 | 预期 |
|---|---|---|---|
| `<div id="page"><p><strong>Please solve the challenge</strong></p><div class="empty"><h1>There are no results for your search</h1></div></div>` | `test` | **成功 0 条、退出 0**（漏报） | `upstream_error`、退出 1 |
| `<div id="page"><p><strong>verify you are human</strong></p><div class="empty"><h1>There are no results for <strong>typescript</strong></h1></div></div>` | `typescript` | **成功 0 条、退出 0**（漏报） | `upstream_error`、退出 1 |
| `<div id="b_content"><div id="b_header"><strong>Bing</strong></div><div class="empty"><h1>There are no results for <strong>verify you are human</strong></h1></div></div>` | `verify you are human` | **`upstream_error`、退出 1**（误报） | 成功 0 条、退出 0 |
| `<div class="empty"><h1>There are no results for verify you are human</h1></div>`（或回显词用 `<span>` / 位于 `<main>`） | `verify you are human` | **`upstream_error`、退出 1**（误报） | 成功 0 条、退出 0 |

前两例中，独立的挑战提示位于 `<strong>` 内，被误当成空榜回显词从可见文本中移除，导致挑战页在单家与 `all` 中均返回成功空榜；第三例仅给四轮原反例套上带页眉 `<strong>Bing</strong>` 的标准外层 `<div id="b_content">`，即重新误报失败。

**复验门槛**：应匹配**最内层**承载空榜句的元素（而非外层布局容器），仅剔除该空榜句内部紧随无结果前缀的回显片段；空榜句之外的任何独立挑战文案（无论是否在 `<strong>` 内）均须返回 `upstream_error`。

### 2. Quark：`isDataStringContext` 遇 `String()` / `.trim()` / `.replace()` 即无条件豁免，非查询场景的独立 punish URL 被绕过

**位置**：`providers/quark.ts:91–92, 194–222, 606–640, 743–751`。

Fix5 在 `isDataStringContext` 中遇到 `CallExpression` 命中 `DATA_HELPER_NAMES`（含 `String`）或 `DATA_STRING_METHODS`（含 `trim`、`replace`、`slice` 等）时，**直接 `return true`**，既未继续沿祖先链核验是否属于查询字段，也未区分字符串是方法接收者（`callee.object`）还是方法参数。另外 `QUARK_DATA_HELPER_RE`（第 91–92 行）已成未使用死代码。

以下脚本配单卡（查询词 `test`，非查询字段），对照 `const nextUrl = "//quark.sm.cn/s/_____tmd_____/punish?x5secdata=abc";`（单家与 `all` 均 `upstream_error`、退出 1，`search.test.ts:5793` 亦断言独立 punish URL 必须失败）：

| 回放 JS（配单卡） | 单家 / `all` 实测 |
|---|---|
| `const nextUrl="//quark.sm.cn/s/_____tmd_____/punish?x5secdata=abc";`（对照） | `upstream_error`、退出 1 |
| `const nextUrl="//quark.sm.cn/s/_____tmd_____/punish?x5secdata=abc".trim();` | **成功 1 条、退出 0** |
| `const nextUrl=String("//quark.sm.cn/s/_____tmd_____/punish?x5secdata=abc");` | **成功 1 条、退出 0** |
| `window.open("//quark.sm.cn/s/_____tmd_____/punish?x5secdata=abc".trim());` | **成功 1 条、退出 0** |
| `router.replace("//quark.sm.cn/s/_____tmd_____/punish?x5secdata=abc");` | **成功 1 条、退出 0** |

最后两例为真实跳转调用（`window.open`、`router.replace`），其中 `router.replace(...)` 甚至只是因为方法名命中 `DATA_STRING_METHODS` 里的 `'replace'`，其参数字符串便被直接豁免。

**复验门槛**：`String(...)`、`.trim()` 等应仅作为**透明包装**继续沿祖先链向上核验是否落入查询字段（且字符串方法包装仅限 `child === callee.object`，不能豁免参数位）；非查询上下文中的独立 punish URL 仍须失败。

### 3. Quark：作用域构建遗漏函数形参、重赋值顺序及就地修改，导致跨作用域污染与明确挑战漏报

**位置**：`providers/quark.ts:292–329, 359–365, 444–450`。

1. `buildAstScopes` 为函数/箭头函数创建作用域但**未登记 `params`**（及 `CatchClause.param`），导致内层同名形参未能遮蔽外层查询变量；
2. `buildAstScopes` 在检查前全树遍历并用 `scope.declarations.set(name, ...)` 覆盖为**同作用域最后一次赋值**，无视读写先后顺序；且 `let cfg={action:"captcha"}; cfg=Object.freeze(cfg);` 因覆盖原绑定导致 `evalStaticObject` 触发 `seen` 自环返回 `null`；
3. 对局部配置对象的 `Object.assign(cfg, {action:"captcha"})` 或子块内对外部变量的重赋值未反映到外部绑定。

| 回放 JS（配单卡，查询词 `captcha`） | 单家 / `all` 实测 | 预期 |
|---|---|---|
| `const q="captcha"; ((q)=>{ window._config_={action:q}; })("search");` | **`upstream_error`、退出 1**（改形参名 `q→a` 则成功 1 条） | 成功 1 条、退出 0 |
| `let act="captcha"; window._config_={action:act}; act="search";` | **成功 1 条、退出 0**（先用后改导致漏报） | `upstream_error`、退出 1 |
| `let act="search"; window._config_={action:act}; act="captcha"; window.state={query:act};` | **`upstream_error`、退出 1**（后文查询赋值污染前文配置） | 成功 1 条、退出 0 |
| `let cfg={action:"captcha"}; cfg=Object.freeze(cfg); window._config_=cfg;` | **成功 1 条、退出 0**（自包装环漏报） | `upstream_error`、退出 1 |
| `const cfg={}; Object.assign(cfg,{action:"captcha"}); window._config_=cfg;` | **成功 1 条、退出 0**（局部 `assign` 漏报） | `upstream_error`、退出 1 |

**复验门槛**：形参（含解构/默认参数、`catch` 参数）必须在对应作用域登记遮蔽绑定；按位置顺序解析同作用域的先读后写与同名自包装，不因后文赋值污染前文配置或漏判前文明确挑战。

### 4. Quark：`Object.assign(window._config_, ...)` 与条件/逻辑表达式对象合并语义不一致

**位置**：`providers/quark.ts:458–473, 535–553, 730–741`。

1. `checkQuarkPunishNode` 在 `Object.assign(window._config_, a, b)` 分支中对每个源参数**单独**调用 `configValueIsPunish(arg)`，没有合并后按最终属性判定，与 `window._config_ = Object.assign({}, a, b)` 行为矛盾；
2. `evalStaticObject` 对 `ConditionalExpression` / `LogicalExpression` 用 `combineStaticObjects` 顺序拼接两分支属性表，随后 `isPunishStaticObject` 只取每个键的**最后一次出现**，导致后分支的 `action:"search"` 静默覆盖前分支的 `action:"captcha"`。

| 回放 JS（配单卡，查询词 `captcha`） | 单家 / `all` 实测 | 对照 |
|---|---|---|
| `window._config_={}; Object.assign(window._config_,{action:"captcha"},{action:"search"});` | **`upstream_error`、退出 1** | 等价写法 `window._config_=Object.assign({},{action:"captcha"},{action:"search"});` 成功 1 条 |
| `window._config_=flag ? {action:"captcha"} : {action:"search"};` | **成功 1 条、退出 0** | 仅互换分支顺序 `flag ? {action:"search"} : {action:"captcha"}` 则 `upstream_error`、退出 1 |
| `window._config_={action:"captcha"} \|\| {action:"search"};` | **成功 1 条、退出 0** | JS 中左侧非空对象恒为真，最终值实为 `captcha` |

**复验门槛**：`Object.assign(window._config_, ...)` 与返回值赋值走同一套按源顺序合并后的最终值判定；条件/逻辑分支应作为候选集合分别判定，不可用后分支键覆盖前分支。

## 工程检查、产物与已关闭项抽验

为避免测试与构建写入工作区，将 `source-code/` 与 `scripts/` 复制到独立临时目录执行（Node v26.15.1 / npm 12.2.3）：

| 检查项 | 结果 | 详情 |
|---|---|---|
| `npm run typecheck` | 通过（退出 0） | `tsc --noEmit` 0 错误 |
| `npm run lint` | 通过（退出 0） | `biome check src build.mjs`，37 文件 0 错误，未应用修复 |
| `npm test` | 通过（退出 0） | **45 / 45 通过**，0 失败、0 取消、0 跳过（含 4 组 `Opt1-Fix5` 测试） |
| `npm run build` | 通过（退出 0） | 副本生成单文件与发布版 `cmp` 逐字节一致 |

- **单文件产物与许可**：`scripts/platypus.js` 为 503,157 字节，权限 `0755`，SHA-256 `c67288aafeafba8d0c1116551d414ef2a61e52b85d5f4e4cdff3194568e430a4`（与 Fix5 报告一致）。逐字节核对内嵌 4 份 `LICENSE`（`acorn` 1,099B、`entities` 1,260B、`marked` 2,942B、`parse5` 1,109B）各出现 1 次。脱离仓库复制至空临时目录运行 `list`，退出 0，输出 14 家渠道（A 5 / B 6 / C 3）。
- **已关闭项抽验**（均通过脱离仓库的发布版 CLI 离线回环验证）：
  - **B1**：Quark 虚构 userinfo `http://local:s3cr3tval@127.0.0.1:1` 立即 `request_error`、退出 1，stdout/stderr 均不回显凭据；
  - **M2**：Bing 相对 `/ck/a` 混合截断 UTF-8 与有效中文目标时，仅输出有效中文目标 `https://docs.example.org/%E4%B8%AD%E6%96%87`；
  - **M3**：Parallel Free SSE 跨块 `\r\n\r\n` 在服务端保持连接 3 秒下约 167 ms 提前完成并返回 1 条；
  - **M4**：MCP `structuredContent` 同时含 `type:"error"` 与 `results:[]` 时失败（`upstream_error`、退出 1）且不回显错误正文；
  - **G1 / G2**：Quark 标题单次实体解码保留 `&lt;tag&gt; Guide` 且 `--title_contains "&amp;lt;tag&amp;gt;"` 命中 1 条；`1970-01-01` 同日窗口丢弃 `time: 0.5`、保留 `time: 1`。
- **工作区完整性**：全程未修改仓库源码或产物，工作区非 `node_modules` 文件聚合校验和与 `scripts/platypus.js` SHA-256 审查前后一致；未加载 `.env`，未启用 AI 清洗。

## [RISK ASSESSMENT]

**[Overall PR] 🔴 HIGH · 不可验收，不建议自动合入。** 本轮 4 组原反例虽已关闭，但 Fix5 的修补方式在 Bing 空榜元素定位与 Quark AST 数据上下文/作用域/分支合并上引入了直接可复现的漏报与误报（尤其 Bing 外层 `div` 吞掉 `<strong>` 挑战文案、Quark `router.replace`/`.trim()` 豁免非查询 punish URL）。在 `search/run.ts:62–73` 与 `index.ts:180–184` 的成功语义下，单家误判成功即导致 `--provider all` 整批退出 0。请修复上述 4 项并补充回归测试后再行复审。
