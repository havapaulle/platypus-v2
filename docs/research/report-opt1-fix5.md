# Platypus 优化 1 第五轮审查修复报告

> **完成日期**：2026-12-26
> **工作目录**：`~/workspace/platypus`
> **对照依据**：`~/workspace/platypus-bench/report-opt1-rereview4.md`
> **修复范围**：仅处理四轮复审中仍影响验收的 **M1** 四组问题（Quark 明确挑战配置当成功、Quark 跨作用域变量合并、Quark 查询等值表达式误报、Bing 纯文本空榜误判回显）。**已关闭的 M2、M3、M4、B1、G1、G2 逻辑一律未改动**，也未修改本轮未涉及的其他项。全程未使用 `--sanitized_by_ai`。

---

## 1. 结论摘要

四轮复审的 4 组 M1 反例逐条回放，全部按“明确挑战必须失败、等价查询回显必须成功”的预期修复；并补齐 4 组回归测试（总测试数 41 → 45）。`typecheck / lint / test / build` 四项全过，单文件产物可脱离仓库独立运行，离线回环 CLI 回放与发布版行为一致。

四组反例在本修复前**全部失败**（用旧 `quark.ts`/`bing_web.ts` 跑新增测试为 4 失败），修复后**全部通过**，可对照复现。

---

## 2. 逐项修复对照表（M1）

### 2.1 Quark 漏判直接赋给 `_config_` 的 `Object.assign` / `Object.freeze` 返回值与本地引用

**发现（四轮复审）**：`providers/quark.ts:226–264,396–409,487–490,596–609,836–849`。右值解析只展开 `freeze`/`seal`，不展开 `assign` 的返回值；本地对象表只收录直接对象字面量，`const cfg=Object.freeze({...}); window._config_=cfg;` 之类的引用被漏判，导致明确挑战变成“成功 0/1/8 条”。

**根因**：对象求值把“首参本身是配置目标”的 `Object.assign(_config_, {...})` 与“调用结果为配置值”的 `_config_ = Object.assign({}, {...})` 当成两条互不相通的路径，且绑定收集只覆盖字面量初始化，未做递归对象求值，也未比较覆盖方向。

**修复**（`source-code/src/providers/quark.ts`）：
- 新增 `evalStaticObject()`：递归展平对象字面量、`Object.freeze/seal`、`Object.assign` 多个源，产出**有序**属性表；`Object.assign` 后续源覆盖先前源。
- `isPunishStaticObject()` 以“每个键的最后一次出现”为准判定 `action`/`x5secdata`/`rgv587_flag`，因此能按**最终属性值**区分覆盖方向：`Object.assign({action:"search"},{action:"captcha"})` 失败，`Object.assign({action:"captcha"},{action:"search"})` 成功。
- `configValueIsPunish()` 对 `_config_` 赋值右值、变量声明初始化、`Object.assign(_config_, ...)` 的源统一走同一套对象求值，直接赋值、调用返回值、本地引用同判。
- 全程不执行页面脚本、不跟随跳转（纯静态 AST + URL 解析）。

**修复后实测**（`—` 表示不适用；空榜/单卡/8 卡均按对应断言）：

| 回放 JS（最终 `action` 均为 `captcha`） | 空榜 | 单卡 | 8 卡存档 | 判定 |
|---|---|---|---|---|
| `window._config_={action:"captcha"};` | upstream_error | upstream_error | upstream_error | ✅ 失败 |
| `window._config_={}; Object.assign(window._config_,{action:"captcha"});` | upstream_error | upstream_error | upstream_error | ✅ 失败 |
| `window._config_=Object.assign({},{action:"captcha"});` | upstream_error | upstream_error | upstream_error | ✅ 失败 |
| `window._config_=Object.freeze({action:"captcha"});` | upstream_error | upstream_error | upstream_error | ✅ 失败 |
| `const cfg=Object.freeze({action:"captcha"}); window._config_=cfg;` | upstream_error | upstream_error | upstream_error | ✅ 失败 |
| `const base={}; const cfg=Object.assign(base,{action:"captcha"}); window._config_=cfg;` | upstream_error | upstream_error | upstream_error | ✅ 失败 |
| `window._config_=Object.assign({action:"search"},{action:"captcha"});` | upstream_error | upstream_error | upstream_error | ✅ 失败 |
| `window._config_=Object.assign({action:"captcha"},{action:"search"});`（对照，最终 `search`） | 成功 0 | 成功 1 | 成功 8 | ✅ 成功 |

`--provider all`（仅 Quark 200，另两家 503）下 `Object.assign`/本地引用挑战均 `successful_providers=[]`、退出 1；存档结果与原件 8 条 URL 及顺序相同。

### 2.2 Quark 将互不相关的局部变量合并，查询值污染配置判断

**发现（四轮复审）**：`providers/quark.ts:183–194,304–315,374–414`。`collectAstBindings` 用整个脚本共享的 `Map` 按变量名汇总候选值，不区分词法作用域；两个独立块中的同名 `const q` 被合并，导致第二块 `action:"search"` 被第一块查询值 `captcha` 污染。

**根因**：绑定解析是“按名字的全局多值集合”，既无作用域概念，也无引用位置解析。

**修复**（`source-code/src/providers/quark.ts`）：
- 新增 `buildAstScopes()`：按 `Program/BlockStatement/Function*/Arrow*/CatchClause/For*/Switch` 建立**词法作用域树**，变量声明与 `=` 赋值登记到**其所在作用域**。
- `lookupBinding(name, scope)` 沿作用域链**向上**解析，同名绑定不会跨块泄漏。
- `evalStrings()` / `evalStaticObject()` 收到当前作用域并从**引用位置**解析可见绑定，因此“第二块的 `action` 只能是 `search`”，与是否改名无关。

**修复后实测**（请求词 `captcha`）：

| 脚本 | 同名块 | 改名块 | 判定 |
|---|---|---|---|
| 两个独立块 `{const q="captcha";...}` / `{const q="search";...}` | 成功 0/1/8 | 成功 0/1/8 | ✅ 不污染 |
| 两个独立 IIFE 各自 `const t` | 成功 0/1/8 | 成功 0/1/8 | ✅ 不污染 |
| 同作用域正对照 `{const q="captcha"; window._config_={action:q}}` | upstream_error | — | ✅ 失败 |
| 同作用域 `{const q="captcha"; window.state={query:q}; window._config_={action:q}}` | upstream_error | — | ✅ 失败 |
| 同作用域 `{let action="captcha"; window._config_={action}; }`（简写属性） | upstream_error | — | ✅ 失败 |

简写属性 `{action}` 依赖 `acorn` 的 property/value 节点；解析按引用位置取到真实 `captcha`，正对照成立。

### 2.3 Quark 只排除查询字段的直接字面量，等值表达式仍误报

**发现（四轮复审）**：`providers/quark.ts:416–440,612–621`。`isQueryEchoContext` 只看直接父节点；查询字段里的 `"...".trim()`、`String("...")`、`"... " || ""` 等纯数据表达式的内层字符串仍被当作独立跳转。

**根因**：回显判定仅看“直接父节点是不是查询字段”，未穿透 `.trim()`/`String()`/`||`/拼接 等包装层。

**修复**（`source-code/src/providers/quark.ts`）：
- 把 `isQueryEchoContext` 替换为 `isDataStringContext()`：沿**祖先链**向上，遇到查询字段（`Property`/`VariableDeclarator`/`AssignmentExpression` 的键名命中查询字段正则）、`encodeURIComponent/decodeURIComponent` 等数据辅助调用、`.trim()/.slice()/...` 等字符串方法、以及 `Member/Chain/Binary/Logical/Conditional/Sequence/Unary/Array/Template` 等透明包装，均判为“数据值”；一旦遇到真正的导航/配置节点即停止。
- 真正导航调用（`location.replace/assign`、`location.href/search/pathname` 赋值）与配置赋值仍独立检查，不受回显排除影响。

**修复后实测**（`freekey-eval/quark-sample.html` 内存副本仅替换 `query: 'Node.js fetch'`，并让请求 `q` 等于该 URL 字符串）：

| 查询字段写法 | 结果 | URL 与顺序 |
|---|---|---|
| `query: "//…/punish?x5secdata=abc"` | 成功 8 | 与原件一致 |
| `query: "//…/punish?x5secdata=abc".trim()` | 成功 8 | 与原件一致 |
| `query: String("//…/punish?x5secdata=abc")` | 成功 8 | 与原件一致 |
| `query: "//…/punish?x5secdata=abc" \|\| ""` | 成功 8 | 与原件一致 |
| `query: (" " + "//…/punish?x5secdata=abc" + " ").trim()` | 成功 8 | 与原件一致 |

置于 `window.state={query:…}` + 空榜时为成功 0 条（不再误判失败）。同文本作为真正的 `location.replace(...)`/`location.href=...`/独立跳转字符串时仍失败。

### 2.4 Bing 纯文本空榜把回显的搜索词识别为挑战

**发现（四轮复审）**：`providers/bing_web.ts:80–83,158–165,431–436,479–488`。无 `b_no` 时，全文挑战文案先于文本空榜规则执行，`<div class="empty"><h1>There are no results for <strong>verify you are human</strong></h1></div>` 被误判为挑战。

**根因**：文本空榜与挑战判定都在整页可见文本上做，没有把“空榜句里回显的搜索词”与“独立出现的挑战提示”区分开。

**修复**（`source-code/src/providers/bing_web.ts`）：
- 抽出 `isBingChallengeElement()`，`hasBingDomChallenge()` 复用，DOM 级挑战判定逻辑不变（真实组件仍优先）。
- 新增 `findBingEmptyMessageElement()`：只在候选句子元素（`h1/h2/h3/p/div/li/span/section`）上命中“无结果”句，避免“整页任意出现空榜字样就判成功”。
- 命中空榜句后，取其中的 `<strong>` 回显词 `findBingEchoedTerm()`，在扫描挑战文案时**排除该回显元素**；只有空榜句以外的挑战提示（或真实组件）才继续失败。

**修复后实测**：

| 响应 | `typescript` | 回显词=挑战触发词 | 判定 |
|---|---|---|---|
| `<div class="empty"><h1>There are no results for <strong>{q}</strong></h1></div>`（q=`verify you are human`/`are you a robot`/`please solve the challenge`） | 成功 0 | 成功 0 | ✅ 不误判 |
| 同上但 class 改为 `b_no` | 成功 0 | 成功 0 | ✅ 不误判 |
| `There are no results for your search`（无回显） | 成功 0 | — | ✅ 空榜 |
| 空榜句 + 真实 `div.cf-turnstile` / 挑战表单 / turnstile 脚本 | 失败 | 失败 | ✅ 真实组件优先 |
| 空榜句 + 句外独立 `Please solve the challenge` / `verify you are human` | — | 失败 | ✅ 独立提示仍失败 |

---

## 3. 变更文件清单

- `source-code/src/providers/quark.ts`（新增作用域感知绑定解析、统一对象求值、覆盖方向判定、回显表达式上下文识别；`parseJsAst` 迁移保留）
- `source-code/src/providers/bing_web.ts`（抽出挑战元素判定，新增上下文感知的纯文本空榜识别与回显排除）
- `source-code/src/search/search.test.ts`（新增 4 组 `Opt1-Fix5` 回归测试，总测试数 41 → 45）
- `scripts/platypus.js`（`npm run build` 重新生成单文件产物）

未改动：`package.json`/`package-lock.json`（依赖无增减）、`build.mjs`、`helpers.ts`、`detail.md`（其解析器说明仍准确）。已关闭项相关代码路径未触碰。

---

## 4. 工程检查

在 `~/workspace/platypus/source-code` 执行（Node v24.22.1 / npm 10.9.4）：

| 命令 | 结果 | 详情 |
|---|---|---|
| `npm run typecheck` | 通过（退出 0） | `tsc --noEmit` 0 错误 |
| `npm run lint` | 通过（退出 0） | `biome check src build.mjs`，37 个文件 0 错误，未应用修复 |
| `npm test` | 通过（退出 0） | **45 / 45 通过**，0 失败、0 跳过、0 取消（含 4 组新增 `Opt1-Fix5` 与全部历史回归） |
| `npm run build` | 通过（退出 0） | 生成单文件 `scripts/platypus.js`（503,157 字节 / 权限 0755 / 仅 `node:*` 外部依赖 / 内嵌 4 份 LICENSE） |

**新增测试对旧代码的判别力**：用修复前的 `quark.ts`、`bing_web.ts` 跑新增 4 组测试，结果为 4 组全部失败；恢复修复后全部通过——证明测试确实覆盖了本轮四组反例，而非仅靠现有行为。

**构建可复现**：连续两次 `npm run build` 产物逐字节一致；SHA-256：`c67288aafeafba8d0c1116551d414ef2a61e52b85d5f4e4cdff3194568e430a4`。

---

## 5. 产物独立运行与离线回环 CLI 回放（未使用 `--sanitized_by_ai`）

### 5.1 脱离仓库独立运行
把 `scripts/platypus.js` 复制到无源码、无 `node_modules`、无 `.env` 的临时目录 `/tmp/plat/standalone`：`list` 正常输出 14 家渠道 JSON（退出 0），可执行权限 0755。

### 5.2 离线回环 CLI 回放
用本机 HTTP 回环服务（`q` 参数选择固定样页，仅注入三家 C 档回环基址、`env -i` 清空 A/B Key），逐项回放四组反例，运行 `node platypus.js --provider <单家|all> --search <词> --limit 10 --provider-timeout 2`：

| 样页 | 命令范围 | 期望 | 实测 |
|---|---|---|---|
| Quark `Object.assign({},{action:"captcha"})` + 空榜 | `quark` / `all` | 失败、退出 1、`successful_providers=[]` | ✅ |
| Quark `const cfg=Object.freeze({action:"captcha"}); window._config_=cfg;` + 8 卡 | `quark` / `all` | 失败、退出 1 | ✅ |
| Quark 两个独立块（`captcha` 查询 + `search` 配置）+ 空榜 | `all` | 成功 0 条、退出 0 | ✅ |
| Quark `query:"…punish?x5secdata=abc".trim()` + 8 卡 | `quark` / `all` | 成功 8 条、退出 0 | ✅ |
| Quark `Object.assign({action:"captcha"},{action:"search"})` + 单卡 | `all` | 成功 1 条、退出 0 | ✅ |
| Bing 回显空榜 `verify you are human` | `bing_web` / `all` | 成功 0 条、退出 0 | ✅ |
| Bing 空榜 + `cf-turnstile` | `bing_web` / `all` | 失败、退出 1 | ✅ |

（A/B 无 Key 在 `all` 中按设计跳过，故上表 `all` 结果只有被测 C 档成功/失败，与复审判定口径一致。）

### 5.3 真实存档对照
以 `freekey-eval/quark-sample.html` 为基线（保留 8 条外链），仅替换 `query` 字段为 `"//quark.sm.cn/s/_____tmd_____/punish?x5secdata=abc"`，分别用字面量、`.trim()`、`String()`、`|| ""` 四种写法，均成功 8 条且 URL 与顺序与原件完全一致。

---

## 6. 范围与未改动声明

- 本轮仅修复 M1 的 4 组反例；M2（Bing `/ck/a` 严格解码）、M3（SSE 边界/非标准 MIME）、M4（MCP 错误优先级）、B1（userinfo 拒绝）、G1（单次实体解码）、G2（Unix 秒下界）的代码路径与测试均未改动，回归测试仍全部通过。
- 未使用 `--sanitized_by_ai`，未修改依赖版本、`build.mjs` 打包规则或 LICENSE 附带的四个第三方包。
