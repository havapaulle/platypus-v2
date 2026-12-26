# Platypus 优化 1 · 六轮复审（2026-12-26）

**评价：good（良好）。结论：可验收。** 五轮复审提出的 4 处 Fix5 新引入 M1 逻辑缺陷均已彻底关闭，且经过额外对抗性边界用例与源码逐行审查，未发现新的漏报、误报或回归。工程检查（`typecheck` / `lint` / `test` 49/49 / `build` 逐字节复现）、新增测试在 Fix5 快照上的判别力（45 通过 / 4 失败）、单文件独立运行与 4 份第三方许可内嵌、以及已关闭项（B1、M2–M4、G1–G2）离线回环抽验全部通过。

审查对象为 `/home/dev/platypus-work/platypus` 当前快照（无 `.git`）。对照 `/home/dev/platypus-bench/report-opt1-rereview5.md`、`/home/dev/platypus-bench/report-opt1-fix6.md` 与 Fix5 快照（`/home/dev/platypus-bench/platypus-rev5.tgz`）。逐文件 `diff -rq --exclude=node_modules --exclude=.env` 确认本轮相对 `platypus-rev5.tgz` **仅改动 4 个文件**：`source-code/src/providers/bing_web.ts`、`source-code/src/providers/quark.ts`、`source-code/src/search/search.test.ts` 与发布产物 `scripts/platypus.js`（未动依赖、`build.mjs`、文档及其他渠道）。以下 TS 路径均相对 `source-code/src/`，全程只审查不改代码、未加载 `.env`、未使用 `--sanitized_by_ai`。

---

## 一、五轮 M1 反例逐项关闭复验

以下均使用脱离仓库复制出的发布版 `scripts/platypus.js`（空 `HOME`，不传 `--sanitized_by_ai`）在本地 HTTP 回环下执行，每组用例均覆盖**单家模式**与 **`--provider all`**（仅被测 C 档返回 HTTP 200，另两家 C 档返回 503，11 家 A/B 档因无 Key 自动跳过）。全部实测 `stderr` 为空、`ai.status="disabled"`。

### 1. Bing 空榜回显剥离（对应五轮 §1，`providers/bing_web.ts:87–141, 226–367`）

- **代码核查**：已移除按外层标签前序匹配 `findBingEmptyMessageElement` / `findBingEchoedTerm` 的旧逻辑；改为 `collectBingVisibleRuns()` 按块级元素与不可见标签边界（含 `<br>`）切分可见行内段，`sanitizeBingEmptyRun()` 仅在命中 `BING_EMPTY_TEXT_RE` 的单个行内段内，精确剥离紧随前缀之后的回显片段（`echoWrapper` 仅匹配相对前缀新增的内层行内包裹标签；纯文本则按 `BING_SENTENCE_BREAK_RE` 保留句末后续内容），整页拼合后再由 `BING_VISIBLE_CHALLENGE_RE` 检测。`hasBingDomChallenge` 与 `hasBingEmptyDom`（`b_no`）优先级保持不变。
- **离线回环实测（11 组 × 单家/`all` = 22 次 + 4 组额外边界 = 26 次）**：

| 用例 | 回放 HTML（HTTP 200，无 `b_algo` / `b_no`） | 查询词 | 单家 / `all` 实测 | 判定 |
|---|---|---|---|---|
| 外层 `div` 含独立 `<strong>` 挑战（无回显） | `<div id="page"><p><strong>Please solve the challenge</strong></p><div class="empty"><h1>There are no results for your search</h1></div></div>` | `test` | `upstream_error`、退出 1 | 关闭 |
| 外层 `div` 含独立 `<strong>` 挑战（有回显） | `<div id="page"><p><strong>verify you are human</strong></p><div class="empty"><h1>There are no results for <strong>typescript</strong></h1></div></div>` | `typescript` | `upstream_error`、退出 1 | 关闭 |
| 空榜块后跟独立 `<strong>` 挑战 | `<div id="page"><div class="empty"><h1>There are no results for <strong>verify you are human</strong></h1><p><strong>Please solve the challenge</strong></p></div></div>` | `verify you are human` | `upstream_error`、退出 1 | 关闭 |
| 同段句号后 / `<br>` 后 / 前缀前独立挑战 | `There are no results for test. Please solve the challenge`、`...test<br>verify you are human`、`Please solve the challenge. There are no results for test` | `test` | 均 `upstream_error`、退出 1 | 关闭 |
| 同行兄弟 `<span>` / `<strong>` 后句号挑战（追加对抗） | `<div><span>There are no results for <strong>verify you are human</strong></span> <span>Please solve the challenge</span></div>` 等 | `verify you are human` | `upstream_error`、退出 1 | 无新问题 |
| 页眉 `<strong>Bing</strong>` + 空榜回显 | `<div id="b_content"><div id="b_header"><strong>Bing</strong></div><div class="empty"><h1>There are no results for <strong>verify you are human</strong></h1></div></div>` | `verify you are human` | 成功 0 条、退出 0 | 关闭 |
| 纯文本 / `<span>` / `<main>` / 嵌套 `<span><strong>` / 引号 / 中文空榜回显 | 覆盖纯文本、`<span>`、`<main>`、`<span><strong>`、双引号及中文 `没有找到与此相关的结果：“<strong>请完成安全验证</strong>”` | `verify you are human` / `请完成安全验证` | 均成功 0 条、退出 0 | 关闭 |

### 2. Quark 字符串数据上下文边界（对应五轮 §2，`providers/quark.ts:199–232, 667–738`）

- **代码核查**：已清理未使用死代码 `QUARK_DATA_HELPER_RE`。`isDataStringContext()` 将 `String`、`Number`、`Boolean`、`decodeURIComponent`、`encodeURI`、`decodeURI`、`escape`、`unescape` 归为透明包装（`child = parent; continue;`），不再直接豁免，必须沿祖先链确认最终归属 `QUARK_QUERY_FIELD_RE` 查询字段；仅保留 `encodeURIComponent` 作为 URL 参数编码豁免。对 `DATA_STRING_METHODS`（`.trim()` / `.replace()` / `.toLowerCase()` 等）严格校验 `parent.callee === child && parent.callee.type === 'MemberExpression'`（且 `isTransparentDataWrapper` 仅放行 `MemberExpression` 的 `object`），确保只透传方法接收者、绝不豁免方法参数位。
- **离线回环实测（9 组 × 单家/`all` = 18 次 + 2 组追加对抗 = 20 次，均配单卡）**：

| 回放 JS（查询词 `test`） | 单家 / `all` 实测 | 判定 |
|---|---|---|
| `const nextUrl="//quark.sm.cn/s/_____tmd_____/punish?x5secdata=abc";`（对照） | `upstream_error`、退出 1 | 关闭 |
| `const nextUrl="...punish?x5secdata=abc".trim();` / `.replace("a","b")` / `.toLowerCase()` | `upstream_error`、退出 1 | 关闭 |
| `const nextUrl=String("...punish?x5secdata=abc");` | `upstream_error`、退出 1 | 关闭 |
| `window.open("...punish?x5secdata=abc".trim());` | `upstream_error`、退出 1 | 关闭 |
| `router.replace("...punish?x5secdata=abc");` | `upstream_error`、退出 1 | 关闭 |
| `window.state={query:"...punish?x5secdata=abc".trim()};` / `String(...)` / `.toLowerCase()` / `encodeURIComponent(...)` | 成功 1 条、退出 0 | 关闭 |

### 3. Quark 词法作用域、形参遮蔽、读写顺序与局部修改（对应五轮 §3，`providers/quark.ts:302–370, 817–1083`）

- **代码核查**：已移除预扫描式 `buildAstScopes`，改为单趟前序检查 + 后序更新的动态词法作用域链（区分 `var` 函数作用域与 `let`/`const` 块作用域）。进入函数/箭头函数/`catch` 时由 `registerScopeEntryBindings()` 登记普通形参、解构模式、默认参数与 `catch` 参数（IIFE 按外部作用域求值绑定实参；非 IIFE 函数体执行前后保存/恢复外层绑定快照，避免未调用函数体污染外层绑定）。`applyPostVisitBindingUpdates()` 按语句执行顺序更新声明、重赋值（回溯写回最近声明该变量的外层作用域）、局部属性写入（`cfg.action = ...`）及局部 `Object.assign(cfg, ...)`；自包装 `cfg = Object.freeze(cfg)` / `Object.seal(cfg)` 先读旧绑定再写回新绑定，彻底消除自环；`IfStatement` 对分支前后做快照并在汇合点合并候选集。
- **离线回环实测（12 组 × 单家/`all` = 24 次 + 6 组追加对抗 = 30 次，均配单卡、查询词 `captcha`）**：

| 回放 JS | 单家 / `all` 实测 | 判定 |
|---|---|---|
| `const q="captcha"; ((q)=>{ window._config_={action:q}; })("search");` | 成功 1 条、退出 0 | 关闭 |
| 解构形参 `({q})`、默认形参 `(q="search")`、`catch (q)` 遮蔽外层 `q="captcha"` | 均成功 1 条、退出 0 | 关闭 |
| 反向对照：`const q="search"; ((q)=>{ window._config_={action:q}; })("captcha");` | `upstream_error`、退出 1 | 关闭 |
| `let act="captcha"; window._config_={action:act}; act="search";` | `upstream_error`、退出 1 | 关闭 |
| `let act="search"; window._config_={action:act}; act="captcha"; window.state={query:act};` | 成功 1 条、退出 0 | 关闭 |
| `let cfg={action:"captcha"}; cfg=Object.freeze(cfg); window._config_=cfg;`（含 `Object.seal`） | `upstream_error`、退出 1 | 关闭 |
| `const cfg={}; Object.assign(cfg,{action:"captcha"}); window._config_=cfg;` 与 `cfg.action="captcha"` | `upstream_error`、退出 1 | 关闭 |
| `const cfg={action:"captcha"}; Object.assign(cfg,{action:"search"}); window._config_=cfg;` | 成功 1 条、退出 0 | 关闭 |
| 追加对抗：`if (flag) { act="captcha"; }`、未调用 `function unused(){ cfg={action:"captcha"}; }`、`var` 跨块提升 vs `const` 块级隔离、闭包内直接赋 `_config_` | 全部符合 JS 语义与预期 | 无新问题 |

### 4. Quark `Object.assign(window._config_, ...)` 与条件/逻辑分支候选集语义（对应五轮 §4，`providers/quark.ts:557–645, 791–803`）

- **代码核查**：`evalStaticObjects()` 重构为返回候选对象集合 `StaticObject[] | null`。`Object.assign(window._config_, ...)` 与 `window._config_ = Object.assign({}, ...)` 统一走 `evalObjectAssign()` 按源参数顺序做笛卡尔合并后由 `isPunishStaticObject()` 取每个键最终值判定；`ConditionalExpression`（`?:`）与 `LogicalExpression`（`||` / `??`）通过 `unionObjectCandidates()` 保留各可达分支为独立候选对象，任一分支为 punish 即失败（与分支左右顺序无关），且左侧为字面量对象时 `||`/`??` 直接取恒真左侧，`&&` 取右侧。
- **离线回环实测（7 组 × 单家/`all` = 14 次 + 3 组追加对抗 = 17 次，均配单卡、查询词 `captcha`）**：

| 回放 JS | 单家 / `all` 实测 | 判定 |
|---|---|---|
| `window._config_={}; Object.assign(window._config_,{action:"captcha"},{action:"search"});` | 成功 1 条、退出 0 | 关闭 |
| `window._config_=Object.assign({},{action:"captcha"},{action:"search"});`（与上式语义一致） | 成功 1 条、退出 0 | 关闭 |
| `window._config_={}; Object.assign(window._config_,{action:"search"},{action:"captcha"});` | `upstream_error`、退出 1 | 关闭 |
| `window._config_=flag ? {action:"captcha"} : {action:"search"};` 与左右互换写法 | 均 `upstream_error`、退出 1 | 关闭 |
| `window._config_={action:"captcha"} \|\| {action:"search"};` 与 `maybeCfg \|\| {action:"captcha"}` | 均 `upstream_error`、退出 1 | 关闭 |
| 追加对抗：`{action:"captcha"} ?? {action:"search"}`、`flag && {action:"captcha"}`、变量源 `Object.assign(window._config_, a, b)` | 全部符合预期 | 无新问题 |

---

## 二、工程检查、测试判别力与产物核验

为避免测试与构建写入工作区，将 `source-code/` 与 `scripts/` 复制到独立临时目录执行（Node `v26.15.1` / npm `12.2.3`）：

| 检查项 | 结果 | 详情 |
|---|---|---|
| `npm run typecheck` | 通过（退出 0） | `tsc --noEmit` 0 错误 |
| `npm run lint` | 通过（退出 0） | `biome check src build.mjs`，37 文件 0 错误，未应用自动修复 |
| `npm test` | 通过（退出 0） | **49 / 49 通过**，0 失败、0 取消、0 跳过（含新增 4 组 `Opt1-Fix6`） |
| `npm run build` | 通过（退出 0） | 临时副本生成产物与发布版 `scripts/platypus.js` 经 `cmp` 逐字节一致 |
| 新增测试判别力（`platypus-rev5.tgz`） | 通过 | 将本轮 `search.test.ts` 放入 Fix5 快照运行：**45 通过 / 4 失败**，4 项失败精确对应新增的 4 组 `Opt1-Fix6` 测试 |

- **单文件产物与第三方许可**：`scripts/platypus.js` 大小 `508,644` 字节，权限 `0755`，SHA-256 `124a692695761cf2621939a32ae7a4b4951de451ecea4eb0f1dc9e0e2b2bdd79`（与 Fix6 报告一致）。逐字节核验 `acorn`（1,098 B）、`entities`（1,259 B）、`marked`（2,941 B）、`parse5`（1,108 B）4 份 `LICENSE` 正文在单文件中各精确出现 1 次。
- **脱离仓库独立运行**：将 `scripts/platypus.js` 复制到空临时目录并以 `env -i PATH=... HOME=<empty>` 运行 `node platypus.js list`，退出 0、`stderr` 为空，输出 14 家渠道（A 5 / B 6 / C 3）。

---

## 三、已关闭项无回归抽验与工作区完整性

使用脱离仓库的发布版 `scripts/platypus.js`（空 `HOME`，未传 `--sanitized_by_ai`）在离线回环下复验历史已关闭项（5 / 5 全部通过，`stderr` 均为空）：

- **B1**：Quark `PLATYPUS_QUARK_BASE_URL=http://local:s3cr3tval@127.0.0.1:1` 立即报 `request_error`、退出 1，stdout/stderr 均不回显凭据；
- **M2**：Bing 相对 `/ck/a` 混合截断 UTF-8 与有效中文目标时，丢弃截断项并仅返回 `https://docs.example.org/%E4%B8%AD%E6%96%87`；
- **M3**：Parallel Free SSE 跨块 `\r\n\r` + `\n` 在服务端保活 3 秒条件下约 **137 ms** 提前完成并返回 1 条；
- **M4**：MCP `structuredContent` 同时含 `type:"error"`、`message:"SECRET_UPSTREAM_MSG"` 与 `results:[]` 时报 `upstream_error`、退出 1，且不回显错误正文；
- **G1 / G2**：Quark 标题单次实体解码保留 `&lt;tag&gt; Guide` 且 `--title_contains "&amp;lt;tag&amp;gt;"` 命中 1 条；`1970-01-01` 同日窗口丢弃 `time: 0.5`、保留 `time: 1`。

**工作区完整性**：全程未修改仓库源码或产物。审查前后 `scripts/platypus.js` SHA-256 均为 `124a692695761cf2621939a32ae7a4b4951de451ecea4eb0f1dc9e0e2b2bdd79`，工作区非 `node_modules` 文件聚合 SHA-256 均为 `033b51fa6d27c640d4be4d03282ea783187b450b1cc02ed948b003c0a9662231`，完全一致。

---

## 四、[RISK ASSESSMENT]

**[Overall PR] 🟢 LOW · 可验收。** 优化 1 的全部缺陷（B1、M1–M4、G1–G2 及前五轮复审提出的所有 M1 边界反例）均已闭环修复并由 49 组自动化测试与独立离线回环验证覆盖；本轮变更严格收敛在 `bing_web.ts`、`quark.ts`、`search.test.ts` 与单文件产物 `scripts/platypus.js`，无新增逻辑缺陷或回归，满足交付与合入验收标准。
