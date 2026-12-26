# Platypus 优化 1 第六轮审查修复报告

> **完成日期**：2026-12-26
> **工作目录**：`/home/dev/platypus-work/platypus`
> **对照依据**：`/home/dev/platypus-bench/report-opt1-rereview5.md`
> **修复范围**：仅修复五轮复审指出的 Fix5 新引入的 **4 处 M1 逻辑缺陷**（Bing 外层容器吞挑战文案与页眉 `<strong>` 误报、Quark `String()`/`.trim()`/`.replace()` 无条件豁免非查询 punish URL、Quark 作用域形参遮蔽/赋值顺序/自包装/局部 `Object.assign`、Quark `Object.assign(_config_, ...)` 与条件/逻辑分支合并方向不一致）。**已关闭的 B1、M2–M4、G1–G2 及其他渠道/打包配置/文档一律未改动**，全程未启用 `--sanitized_by_ai`。

---

## 1. 结论摘要

五轮复审给出的 4 组 M1 反例已逐一修复并补充 4 组 `Opt1-Fix6` 回归测试（总测试数 45 → 49）。

- **新增测试判别力**：将更新后的 `search.test.ts` 放到 `platypus-rev5.tgz`（Fix5 快照）中执行，49 项中 45 通过、**新增 4 组 `Opt1-Fix6` 全部失败**；在 Fix6 代码上 **49 / 49 全部通过**。
- **工程检查**：`npm run typecheck`、`npm run lint`、`npm test`、`npm run build` 四项全过；连续两次 `build` 产物逐字节一致（SHA-256 `124a692695761cf2621939a32ae7a4b4951de451ecea4eb0f1dc9e0e2b2bdd79`，508,644 字节，`0755`，内嵌 4 份第三方 `LICENSE` 各 1 次）。
- **离线回环与真实抽测**：脱离仓库的发布版 `scripts/platypus.js` 在离线回环下完成全部 21 组场景 × 单家/`all` 共 **42 / 42** 次 CLI 回放（全部 `stderr` 为空、`ai.status="disabled"`）；真实公网抽测 `bing_web` 与 `quark`（均未启用 AI 清洗）均正常返回结果并退出 0。

---

## 2. 逐项修复落盘（对应 `report-opt1-rereview5.md` 4 处缺陷）

### 2.1 Bing：外层容器吞挑战提示漏报与页眉 `<strong>`/非 `<strong>` 回显误报

- **对应缺陷**：`report-opt1-rereview5.md` §1（原 `providers/bing_web.ts:169–184, 498–512`）。
- **根因**：`findBingEmptyMessageElement` 前序遍历 `walkActiveElements` 且允许匹配 `div`/`section` 等布局容器，导致返回页面最外层 `<div>`；随后 `findBingEchoedTerm` 用 `findFirstActiveElement(emptyEl, 'strong')` 仅摘除容器内第一个 `<strong>`，既会在 `<div id="page"><p><strong>Please solve the challenge</strong></p>...` 中把独立挑战提示当回显词删掉，又会在 `<div id="b_content"><div id="b_header"><strong>Bing</strong></div>...` 中错删页眉 `<strong>Bing</strong>` 留下真正回显词，且无法处理纯文本回显、`<span>` 包裹回显或 `<main>` 容器。
- **修复**（`source-code/src/providers/bing_web.ts`）：
  - 移除按外层标签前序匹配 `findBingEmptyMessageElement` / `findBingEchoedTerm` 的做法；
  - 新增 `collectBingVisibleRuns()`、`sanitizeBingEmptyRun()`、`analyzeBingVisibleText()`：按块级元素与不可见标签边界切分可见行内文本段（inline runs），保证兄弟块与外层布局容器中的独立文案绝不会混入空榜句所在行内段；
  - 仅在命中无结果前缀（`there are no results for` / `没有与此相关的结果` / `没有找到与此相关的结果`）的那个行内段内，精确剥离**紧随前缀之后**的回显片段（支持 `<strong>`/`<span>` 等行内元素包裹及无标签纯文本回显，并保留前缀前与回显句后的其余内容），随后在整页去回显后的可见文本上执行 `BING_VISIBLE_CHALLENGE_RE` 检测。
  - DOM 级真实挑战（`hasBingDomChallenge`）与 `b_no` 逻辑保持原有优先级不变。
- **验证结果（单家 + `--provider all` 离线回环 & 单元测试）**：

| 回放 HTML（HTTP 200，无 `b_algo` / `b_no`） | 查询词 | 修复后实测（单家 / `all`） | 判定 |
|---|---|---|---|
| `<div id="page"><p><strong>Please solve the challenge</strong></p><div class="empty"><h1>There are no results for your search</h1></div></div>` | `test` | `upstream_error`、退出 1 | ✅ |
| `<div id="page"><p><strong>verify you are human</strong></p><div class="empty"><h1>There are no results for <strong>typescript</strong></h1></div></div>` | `typescript` | `upstream_error`、退出 1 | ✅ |
| `<div id="b_content"><div id="b_header"><strong>Bing</strong></div><div class="empty"><h1>There are no results for <strong>verify you are human</strong></h1></div></div>` | `verify you are human` | 成功 0 条、退出 0 | ✅ |
| `<div class="empty"><h1>There are no results for verify you are human</h1></div>` | `verify you are human` | 成功 0 条、退出 0 | ✅ |
| `<div class="empty"><h1>There are no results for <span>verify you are human</span></h1></div>` | `verify you are human` | 成功 0 条、退出 0 | ✅ |
| `<main><h1>There are no results for <strong>verify you are human</strong></h1></main>` | `verify you are human` | 成功 0 条、退出 0 | ✅ |

---

### 2.2 Quark：`String()` / `.trim()` / `.replace()` 放行非查询上下文独立 punish URL

- **对应缺陷**：`report-opt1-rereview5.md` §2（原 `providers/quark.ts:91–92, 194–222, 606–640, 743–751`）。
- **根因**：`isDataStringContext` 遇到 `DATA_HELPER_NAMES`（含 `String`）或 `DATA_STRING_METHODS`（含 `trim`/`replace` 等）直接 `return true`，未继续沿祖先链核验是否落入查询字段，也未区分字符串是方法接收者还是调用参数（导致 `router.replace("…punish…")` 参数位也被豁免）；同时 `QUARK_DATA_HELPER_RE` 已成未使用死代码。
- **修复**（`source-code/src/providers/quark.ts`）：
  - 删除未使用死代码 `QUARK_DATA_HELPER_RE`；
  - 将 `String`/`Number`/`Boolean`/`decodeURIComponent`/`encodeURI`/`decodeURI`/`escape`/`unescape` 归入 `TRANSPARENT_DATA_HELPER_NAMES`，在 `isDataStringContext` 中仅作**透明包装**（更新 `child = parent; continue;`），必须继续沿祖先链核验最终是否落入 `QUARK_QUERY_FIELD_RE` 查询字段；仅保留 `encodeURIComponent(...)` 作为明确 URL 参数编码豁免（兼容已有 `pageUrl: "https://quark.sm.cn/s?q=" + encodeURIComponent(...)` 回显）；
  - 对 `DATA_STRING_METHODS`（`.trim()`/`.replace()`/`.slice()` 等）严格校验 `parent.callee === child && parent.callee.type === 'MemberExpression'`（配合 `isTransparentDataWrapper` 中 `MemberExpression` 仅允许 `parent.object === child`），即只透传**方法接收者**，绝不豁免方法参数位（如 `router.replace(punishUrl)`、`window.open(punishUrl.trim())`），且同样必须继续向上确认最终归属查询字段。
- **验证结果（单家 + `--provider all` 离线回环 & 单元测试，均配单卡）**：

| 回放 JS（查询词 `test`） | 修复后实测（单家 / `all`） | 判定 |
|---|---|---|
| `const nextUrl="//quark.sm.cn/s/_____tmd_____/punish?x5secdata=abc";`（对照） | `upstream_error`、退出 1 | ✅ |
| `const nextUrl="//quark.sm.cn/s/_____tmd_____/punish?x5secdata=abc".trim();` | `upstream_error`、退出 1 | ✅ |
| `const nextUrl=String("//quark.sm.cn/s/_____tmd_____/punish?x5secdata=abc");` | `upstream_error`、退出 1 | ✅ |
| `window.open("//quark.sm.cn/s/_____tmd_____/punish?x5secdata=abc".trim());` | `upstream_error`、退出 1 | ✅ |
| `router.replace("//quark.sm.cn/s/_____tmd_____/punish?x5secdata=abc");` | `upstream_error`、退出 1 | ✅ |
| `window.state={query:"//quark.sm.cn/s/_____tmd_____/punish?x5secdata=abc".trim()};`（查询字段对照） | 成功 1 条、退出 0 | ✅ |

---

### 2.3 Quark：形参遮蔽失效、赋值先后顺序覆盖、自包装自环与局部对象就地修改

- **对应缺陷**：`report-opt1-rereview5.md` §3（原 `providers/quark.ts:292–329, 359–365, 444–450`）。
- **根因**：旧 `buildAstScopes` 在检查前整树扫描并覆盖 `scope.declarations.set(name, ...)`，既未登记函数形参（含解构/默认参数）与 `catch` 参数，又抹平了语句读写顺序导致后文赋值覆盖前文配置或自包装 `cfg = Object.freeze(cfg)` 触发 `seen` 环返回 `null`，且忽略局部对象 `Object.assign(cfg, ...)` 及子块对外部变量的重赋值。
- **修复**（`source-code/src/providers/quark.ts`）：
  - 移除预扫描式 `buildAstScopes`，改为在 AST **单趟前序求值 + 后序状态更新**的过程中动态维护词法作用域链（`AstScope` 区分 `declared` 与已求值 `BindingValue`：`strings` / `objects` / `opaque`，并区分 `var` 函数作用域与 `let`/`const` 块作用域）；
  - 进入函数/箭头函数/Catch 作用域时，通过 `registerScopeEntryBindings()` 登记全部形参（包括普通形参、解构模式、剩余参数、默认参数、`catch (e)` 参数，IIFE 实参按外部作用域求值绑定，非 IIFE 具名/匿名函数定义不会污染外层作用域状态），确保内层同名形参可靠遮蔽外层变量；
  - 节点检查时直接读取该位置之前的绑定快照，节点遍历完成后由 `applyPostVisitBindingUpdates()` 更新声明、重赋值（回溯写回最近声明该变量的外层作用域）、局部属性写入及局部 `Object.assign(cfg, ...)`；自包装 `cfg = Object.freeze(cfg)` 在右值求值时读取旧绑定再写回新绑定，彻底消除自环；对 `IfStatement` 做分支前后快照并在汇合处合并候选绑定。
- **验证结果（单家 + `--provider all` 离线回环 & 单元测试，均配单卡、查询词 `captcha`）**：

| 回放 JS | 修复后实测（单家 / `all`） | 判定 |
|---|---|---|
| `const q="captcha"; ((q)=>{ window._config_={action:q}; })("search");` | 成功 1 条、退出 0 | ✅ |
| `const q="captcha"; (({q})=>{ window._config_={action:q}; })({q:"search"});` | 成功 1 条、退出 0 | ✅ |
| `const q="captcha"; ((q="search")=>{ window._config_={action:q}; })();` | 成功 1 条、退出 0 | ✅ |
| `const q="captcha"; try { throw new Error("x"); } catch (q) { window._config_={action:q}; }` | 成功 1 条、退出 0 | ✅ |
| `let act="captcha"; window._config_={action:act}; act="search";` | `upstream_error`、退出 1 | ✅ |
| `let act="search"; window._config_={action:act}; act="captcha"; window.state={query:act};` | 成功 1 条、退出 0 | ✅ |
| `let cfg={action:"captcha"}; cfg=Object.freeze(cfg); window._config_=cfg;` | `upstream_error`、退出 1 | ✅ |
| `const cfg={}; Object.assign(cfg,{action:"captcha"}); window._config_=cfg;` | `upstream_error`、退出 1 | ✅ |

---

### 2.4 Quark：`Object.assign(window._config_, ...)` 与条件/逻辑表达式分支覆盖方向不一致

- **对应缺陷**：`report-opt1-rereview5.md` §4（原 `providers/quark.ts:458–473, 535–553, 730–741`）。
- **根因**：`Object.assign(window._config_, a, b)` 对每个源参数分别调用 `configValueIsPunish(arg)` 而未按源顺序合并后判定最终属性，与 `window._config_ = Object.assign({}, a, b)` 矛盾；同时 `evalStaticObject` 对 `ConditionalExpression` / `LogicalExpression` 顺序拼接两分支属性数组，致使 `isPunishStaticObject` 中后分支的 `action:"search"` 覆盖前分支的 `action:"captcha"`。
- **修复**（`source-code/src/providers/quark.ts`）：
  - 将对象静态求值重构为候选集合 `evalStaticObjects(): StaticObject[] | null`：
    - `Object.assign`（含 `Object.assign(window._config_, ...)` 与返回值赋值）统一调用 `evalObjectAssign()`，按源参数顺序做候选对象的笛卡尔合并，再由 `isPunishStaticObject()` 取每个键的最终属性值判定；
    - `ConditionalExpression`（`flag ? a : b`）与 `LogicalExpression`（`a || b` / `a ?? b`）使用 `unionObjectCandidates()` 保留各分支为独立候选对象，任一可达候选为 punish 即判失败（与分支左右顺序无关）；对左侧为字面量对象的 `a || b` 直接取恒真左侧，对 `a && b` 取右侧。
- **验证结果（单家 + `--provider all` 离线回环 & 单元测试，均配单卡、查询词 `captcha`）**：

| 回放 JS | 修复后实测（单家 / `all`） | 判定 |
|---|---|---|
| `window._config_={}; Object.assign(window._config_,{action:"captcha"},{action:"search"});` | 成功 1 条、退出 0 | ✅ |
| `window._config_=Object.assign({},{action:"captcha"},{action:"search"});` | 成功 1 条、退出 0 | ✅ |
| `window._config_={}; Object.assign(window._config_,{action:"search"},{action:"captcha"});` | `upstream_error`、退出 1 | ✅ |
| `window._config_=flag ? {action:"captcha"} : {action:"search"};` | `upstream_error`、退出 1 | ✅ |
| `window._config_=flag ? {action:"search"} : {action:"captcha"};` | `upstream_error`、退出 1 | ✅ |
| `window._config_={action:"captcha"} \|\| {action:"search"};` | `upstream_error`、退出 1 | ✅ |

---

## 3. 变更文件清单（相对 `platypus-rev5.tgz` 核对）

通过 `diff -rq --exclude=node_modules` 逐文件比对，本轮仅改动以下 4 个文件（未触碰已关闭项 B1、M2–M4、G1–G2、依赖、`build.mjs`、文档或其他渠道）：

- `source-code/src/providers/bing_web.ts`（改为基于块级边界的行内段空榜回显精确剥离）
- `source-code/src/providers/quark.ts`（清理 `QUARK_DATA_HELPER_RE` 死代码、收紧 `isDataStringContext` 透明包装边界、改为单趟顺序求值作用域与形参/局部修改追踪、统一 `Object.assign` 合并与分支候选集合求值）
- `source-code/src/search/search.test.ts`（新增 4 组 `Opt1-Fix6` 回归测试，总测试数 45 → 49）
- `scripts/platypus.js`（`npm run build` 重新生成单文件发布产物）

---

## 4. 工程检查与产物核验

执行环境：Node `v26.15.1` / npm `12.2.3`，工作目录 `/home/dev/platypus-work/platypus/source-code`。

| 检查项 | 结果 | 详情 |
|---|---|---|
| `npm run typecheck` | 通过（退出 0） | `tsc --noEmit` 0 错误 |
| `npm run lint` | 通过（退出 0） | `biome check src build.mjs`，37 文件 0 错误，未应用自动修复 |
| `npm test` | 通过（退出 0） | **49 / 49 通过**，0 失败、0 取消、0 跳过（含新增 4 组 `Opt1-Fix6`） |
| `npm run build` | 通过（退出 0） | 连续两次构建 SHA-256 一致：`124a692695761cf2621939a32ae7a4b4951de451ecea4eb0f1dc9e0e2b2bdd79` |

- **单文件产物**：`scripts/platypus.js` 大小 `508,644` 字节，权限 `0755`；内嵌 4 份第三方 `LICENSE`（`acorn`、`entities`、`marked`、`parse5`）均精确出现 1 次。
- **脱离仓库独立运行**：复制到空临时目录以清空非必要环境变量方式运行 `node platypus.js list`，退出 0，输出 14 家渠道（A 5 / B 6 / C 3）。

---

## 5. 真实公网抽测（禁止 AI 清洗）

使用脱离仓库复制出的发布版 `scripts/platypus.js`，清空 `.env` 关联目录（`HOME` 指向空临时目录），不传 `--sanitized_by_ai`：

| 渠道 | 查询词 | 退出码 | 耗时 | `ok` | `ai.status` | `stderr` | `received` / `results` | 样例命中 |
|---|---|---:|---:|---|---|---|---|---|
| `bing_web` | `TypeScript handbook` | 0 | 419 ms | `true` | `disabled` | 空 | 10 / 5 | `TypeScript: JavaScript With Syntax For Types.` (`https://www.typescriptlang.org/`)；`TypeScript - Wikipedia` (`https://en.wikipedia.org/wiki/TypeScript`) |
| `quark` | `Node.js fetch 教程` | 0 | 1,688 ms | `true` | `disabled` | 空 | 8 / 5 | `前后端数据交互(四)——fetch 请求详解-腾讯云` (`https://cloud.tencent.com.cn/developer/article/1884235?policyId=1003`)；`Node.js直接用Fetch，真香-稀土掘金` (`https://juejin.cn/post/7443822567977713699`) |

---

## 6. 范围与未改动声明

- 本轮仅针对五轮复审指出的 4 处 M1 缺陷做修复与回归补测；已关闭的 B1、M2、M3、M4、G1、G2 源码路径未触碰，既有全部 45 组历史测试继续 100% 通过。
- 全程未启用 `--sanitized_by_ai`，未改动依赖、许可清单与构建脚本。
