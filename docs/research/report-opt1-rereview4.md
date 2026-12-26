# Platypus 优化 1 · 四轮复审（2026-12-26）

**评价：needs improvement（需改进）。结论：不可验收。** 三轮报告的三组具体反例均已修复，依赖、许可、单文件运行和工程检查通过。**M1 整项仍未关闭**：Quark 会把明确的挑战配置当作成功响应，也会把普通查询当成挑战；Bing 在纯文本空榜中仍可能误判查询回显。这些差异会改变 `all` 的成功列表和退出码。其他已关闭项的抽验未发现回归。

审查对象为 `~/workspace/platypus` 当前快照。对照 `report-opt1-rereview3.md`、`report-opt1-fix4.md`、初审 `report-opt1-review.md:21–28` 和 `detail.md:26`。工作区无 Git 元数据，以下“新发现”指本轮证实，不代表都由 Fix4 引入。TS 路径相对 `source-code/src/`。

## 三轮反例复验

| 项目 | 发布版 CLI 实测 | 判定 |
|---|---|---|
| M1-1 Quark 分组括号、相对跳转 | `_config_` 直接赋值和加括号、`location.replace` 的 `/s?x5secdata=abc` 和 `?x5secdata=abc`，分别置于单卡、空榜、8 卡存档前后，24 次均 `upstream_error`、退出 1。把六种文本仅放入存档 `query` 字段，配原始标题或“人机验证”，12 次均保留原 8 条 URL 及顺序。 | 原例关闭 |
| M1-2 活动页面上下文 | Bing、Quark 分别用 `template`、`textarea`，并扩展至 `noscript`、`title`、`iframe`。内部卡片加外部空榜成功 0 条；仅内部卡片、空榜或挑战均 `invalid_response`；内部挑战不影响外部真卡，外部挑战仍失败。存档 `textarea.se-input` 中原始与转义尖括号均保留 8 条。共 62 次符合预期。 | 关闭 |
| M1-3 Bing 表单 | 13 种 `action` 分别配真卡、`b_no`。`/search?q=__cf_chl_tk` 与 `/search` 均成功 1/0 条；挑战参数名、挑战路径（含百分比编码）均 `upstream_error`。查询值和片段不触发。 | 关闭 |

## 仍影响验收的发现（均属 M1）

以下使用 HTTP 200 页面；`all` 中除被测渠道外，另两家 C 档返回 503，11 家 A/B 档跳过。因此下文成功表示只有被测渠道成功、`ok=true`、退出 0；失败表示 `successful_providers=[]`、`ok=false`、退出 1。单卡采用三轮报告的 `application/json` 外链卡片，空榜为 `<div>暂无搜索结果</div>`，8 卡为 `freekey-eval/quark-sample.html`。脚本片段分别置于独立的 `<script>…</script >` 中，不执行页面脚本。

### 1. Quark 漏判直接赋给 `_config_` 的 `Object.assign` 返回值

**位置**：`providers/quark.ts:226–264,396–409,487–490,596–609,836–849`。Fix4 声明覆盖 `Object.assign`、`Object.freeze` 和本地变量引用。实际只对 `Object.assign` 的**首参本身是配置目标**做专项检查；当调用结果赋给配置时，右值解析只展开 `freeze` / `seal`，不展开 `assign`。而本地对象表仅收录直接对象字面量。

| 分别回放的 JS | 空榜 / 单卡 / 存档的实际结果 |
|---|---|
| `window._config_={action:"captcha"};` | 全部 `upstream_error` |
| `window._config_={}; Object.assign(window._config_,{action:"captcha"});` | 全部 `upstream_error` |
| `window._config_=Object.assign({},{action:"captcha"});` | **成功 0 / 1 / 8 条** |
| `window._config_=Object.freeze({action:"captcha"});` | 全部 `upstream_error` |
| `const cfg=Object.freeze({action:"captcha"}); window._config_=cfg;` | **成功 0 / 1 / 8 条** |

所有示例中最终 `action` 都是 `captcha`。漏报的存档结果与原件 8 条 URL 及顺序相同。把脚本放在单卡后，单家和 `all` 也能复现。另以 `Object.assign({action:"search"},{action:"captcha"})` 和反向覆盖作对照，两者都返回 1 条，只有最终值为 `search` 时才应成功。

**复验门槛**：对以上可静态确定的配置，直接赋值、调用返回值和局部引用应同判，按最终属性值区分覆盖方向。明确挑战不能因共存卡片或空榜而成功。无需执行 JS 或跟随跳转。

### 2. Quark 将互不相关的局部变量合并，查询值污染配置判断

**位置**：`providers/quark.ts:183–194,304–315,374–414`。`collectAstBindings` 用整个脚本共享的 `Map` 按变量名汇总候选值，不区分词法作用域。请求词为 `captcha`，以下是同一段脚本里的两个独立块：

```js
{ const q="captcha"; window.state={query:q} }
{ const q="search"; window._config_={action:q} }
```

第二块的 `action` 只能是 `search`。仅把第二块的 `q` 声明及引用改名为 `a`，JS 含义不变。**同名时**，空榜、单卡、存档全部 `upstream_error`，`received=0`；**改名后**分别成功 0、1、8 条。改用两个立即调用的独立箭头函数、各自声明 `const t`，也只在同名时误报。两种 Node 版本均复现独立块对照。

**复验门槛**：按引用位置解析可见绑定，不能把另一作用域里的查询值当作配置值。保留同一作用域真正引用 `captcha` 的正对照。

### 3. Quark 只排除查询字段的直接字面量，等值表达式仍误报

**位置**：`providers/quark.ts:416–440,612–621`。`isQueryEchoContext` 仅看直接父节点。取 `search/search.test.ts:5133–5190` 已认可的查询文本，在存档内存副本只替换 `query: 'Node.js fetch'`，并将请求 `q` 设为相同 URL 字符串：

```js
query: "//quark.sm.cn/s/_____tmd_____/punish?x5secdata=abc"
query: "//quark.sm.cn/s/_____tmd_____/punish?x5secdata=abc".trim()
```

第一种成功 8 条，第二种 **`upstream_error`、0 条**。字符串两端没有空白，没有配置赋值或跳转。改用 `String(字面量)` 或 `字面量 || ""` 也误报。单独放在 `window.state={query:…}` 后接空榜，仍由成功 0 条变为失败。Node 22 单家复现 `.trim()` 存档对照。

**复验门槛**：识别查询字段中纯数据表达式的上下文，避免内层字符串被再次判作独立跳转；仍需独立检查真正的导航调用和配置赋值。

### 4. Bing 纯文本空榜把回显的搜索词识别为挑战

**位置**：`providers/bing_web.ts:80–83,158–165,431–436,479–488`。无 `b_no` 时，全文挑战文案先于文本空榜规则执行。以下响应只有明确空榜句，没有挑战组件、表单或脚本：

```html
<div class="empty"><h1>There are no results for <strong>verify you are human</strong></h1></div>
```

请求词与 `strong` 内文本一致。`typescript` 成功 0 条；`verify you are human`、`are you a robot`、`please solve the challenge` 均 **`upstream_error`**。只把 `empty` 改为 `b_no`，四者均成功 0 条。固定前两种触发词，只把整句改成 `There are no results for your search` 也成功 0 条；增加真实 `div.cf-turnstile` 仍失败。Node 22 单家与 `all` 均复现首组差异。

**复验门槛**：在明确的空榜句中区分回显词和独立挑战提示，保留真实组件优先；不能把任意出现空榜字样的页面一律提前判成功。

## 依赖、LICENSE 与单文件交付

- `source-code/package.json`、`package-lock.json`、`npm ls` 一致。`parse5@8.1.1` 仅依赖 `entities@^9.0.0`，实际与项目共用 `entities@9.0.0`；`acorn@8.19.2` 无依赖。构建需开发依赖，**用户运行不需要 npm 安装**。
- 对照 npm 官方元数据和 tarball，四包 SHA-512 与锁文件一致，目标版本未标记 deprecated。此次新增/升级的 `acorn`、`parse5`、`entities` 发布日分别为 2026-12-11、11-07、10-29，均超过 7 天；核对了上游版本标签及 CHANGELOG / Release，无 `preinstall/install/postinstall`。`marked` 为既有依赖。工作区 `entities` 目录比官方包多 103 个文件（含 `dist/esm`、`dist/commonjs`），官方 43 个文件内容均一致；临时目录干净安装后仍生成完全相同的 JS，未发现对额外文件的依赖。
- `source-code/build.mjs:9–39`：独立用相同选项内存打包并检查 metafile，恰好一个输出，第三方输入只有下列四包，外部导入去重后为 8 个 `node:*` 内置模块。逐字节核对文件尾，四份 `LICENSE` 各完整出现一次，包括 `marked` 里的 Markdown 声明；没有仅附许可证简称或漏附传递依赖。

| 包 | 许可 | LICENSE 字节数 |
|---|---|---:|
| acorn 8.19.2 | MIT | 1,099 |
| entities 9.0.0 | BSD-2-Clause | 1,260 |
| marked 18.4.4 | MIT，含 Markdown 附加声明 | 2,942 |
| parse5 8.1.1 | MIT | 1,109 |

- 发布版 `scripts/platypus.js` 为 500,400 字节，权限 0755，SHA-256 `fbf1b43e1f8bb7f83579dd6a53a7a2a317f4d02c2e4d234a1eb33fd6bf565449`，与 Fix4 报告、两次独立构建及内存构建逐字节一致。仅复制此文件到空目录，父目录链也无 `node_modules`。Node **22.21.0**（声明下限）及 **24.22.1** 的 `list` 都输出 14 家（5/6/3），Node 24 可用 shebang 直接启动；两版均实际运行三家 C 档搜索路径。

## 工程检查、抽验与可复核性

为避免测试和构建重写工作区，在 `source-code` 临时副本分别用原有依赖和 `npm ci --ignore-scripts --no-audit --no-fund` 干净安装的依赖各跑一遍，Node v24.22.1 / npm 10.9.4：

| 命令 | 两次结果 |
|---|---|
| `npm run typecheck` | 退出 0，`tsc --noEmit` 通过 |
| `npm run lint` | 退出 0，Biome 检查 37 文件，未应用修复 |
| `npm test` | 退出 0，均 **41/41** 通过，失败、取消、跳过均 0，含 `search/search.test.ts:5269,5369,5511` 起的 Fix4 三组 |
| `npm run build` | 退出 0，仅在副本输出，`cmp` 与发布版相同 |

**其他关闭项抽验**：B1 三家虚构 userinfo 均 `request_error`、零请求且不回显；M2 截断 UTF-8 目标单独 `invalid_response`，混合时 `invalid_url:1` 且仅保留正确中文目标；M3 `text/plain` 和标准 SSE 均拒绝无行尾和单 LF/CR/CRLF，双行尾均成功，标准流跨块 CR、CRLF 在计划保持 3.2 秒时分别约 224、240 ms 完成（超时 2 秒）；M4 结构化与文本载荷的空数组/错误互换均失败且不回显错误正文；G1 两家标题与筛选仅解码一次；G2 在 1970-01-01 窗口 `0.5` 秒记 `unknown_date:1`，保留第 1 秒。

**独立回放**：计入完成判定的搜索 245 次（Node 24：224，Node 22：21，含跨版本及重复对照，不含 `list`、预检和工程测试）。运行 `node --no-global-search-paths platypus.js --provider <单家或all> --search <词> --limit 10 --provider-timeout 2`，仅注入三家 C 档回环基址，核对请求路径与查询、状态、结果、退出码，stderr 为空，`ai.status=disabled`。未加载 `.env`、未访问外网搜索上游；依赖核验使用 npm 与上游 GitHub API。样本变体为受控对照，不代表线上发生率。工作区 `source-code/`（含依赖和测试缓存）、`scripts/`、`references/`、`SKILL.md`、`detail.md` 及存档共 674 个文件的路径和内容摘要前后一致，未修改代码或发布产物。

## [RISK ASSESSMENT]

**[Overall PR] 🔴 HIGH · 不可验收，不建议自动合入。** 请由 Quark 脚本解析与 Bing 页面适配维护者复核上述四组 M1 对照。关键边界是 `search/run.ts:62–73` 和 `index.ts:180–184`：只要一家报成功，即使 0 条也会整批退出 0。parse5 和 acorn 解决了语法边界，但适配器仍须确认字符串属于查询、配置还是导航，以及引用指向哪个绑定；合榜层无法纠正这些误判。

> **Improve this review?** If feedback seems incorrect or irrelevant, update the
> repository's `.agents/skills/custom-codereview-guide.md` (with the `/codereview`
> trigger), then re-request review. The reviewer reads the guide from the PR head.
>
> **Resolve with AI?** Install the
> [iterate skill](https://github.com/OpenHands/extensions/tree/main/skills/iterate)
> and run `/iterate`.
>
> Was this review helpful? React with 👍 or 👎.
