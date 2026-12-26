# Platypus 优化 1 第四轮审查修复报告

> **完成日期**：2026-12-26  
> **工作目录**：`~/platypus-work/platypus`  
> **对照依据**：`~/platypus-bench/report-opt1-rereview3.md`  
> **修复范围**：保持已关闭的 **M2、M3（标准 SSE 与非标准 MIME 回退）、M4、B1、G1、G2** 逻辑不动；引入轻量正规 WHATWG HTML5 解析器 `parse5` 与 ECMAScript AST 解析器 `acorn`（打包进单文件 `scripts/platypus.js` 并附全部第三方 LICENSE），从结构上彻底关闭三轮复审发现的全部 **M1** 问题，补齐回归测试并完成产物独立运行校验、离线回环 CLI 复验与三家 C 档真实抽测（禁用 `--sanitized_by_ai`）。

---

## 1. 解析器选型评估与单文件打包说明

针对前三轮手写正则/词法扫描器反复出现边界遗漏（属性空白、无引号、脚本结束空白、非活动模板/文本框、分组括号与相对跳转）的问题，对候选方案进行评估：

| 候选依赖 | 依赖树与体积 | 能力与契合度 | 结论 |
|---|---|---|---|
| **`parse5@8.1.1`**（MIT） | 仅依赖 `entities@^9.0.0`（项目已有，同步升至 `9.0.0`，无重复打包） | 完整 WHATWG HTML5 规范树构造：`<template>` 内容严格隔离于 `template.content`（不出现在 `childNodes`）；`<textarea>`/`<title>` 按 RCDATA 解析为纯文本节点；`<script>`/`<style>`/`<noscript>`/`<iframe>`/`<xmp>` 按脚本/RAWTEXT 状态解析；原生处理属性空白、单双/无引号、实体单次解码与隐式闭合 | **采用**（替代手写 HTML 扫描器） |
| **`acorn@8.19.2`**（MIT） | 零依赖 | 标准 ESTree ECMAScript AST 解析器：分组括号（`({"action":"captcha"})`、`((...))`）在 AST 中透明展开；精准区分对象属性、赋值表达式、明确跳转调用/属性赋值（`location.replace/assign/href/search/pathname`）与查询回显字符串；静态分析不执行任何页面脚本 | **采用**（替代 Quark 手写 JS token 扫描器） |
| `linkedom@0.18.15` | 5 个传递依赖（`htmlparser2` / `css-select` 等），未压缩 1.19 MB | 模拟完整 DOM API，非严格 WHATWG 树构造，体量偏重 | 弃用 |
| `cheerio@1.2.0` | 11 个传递依赖（含 `undici` 等），未压缩 1.01 MB | 依赖重且多余网络层 | 弃用 |

**单文件交付验证**：
- `source-code/build.mjs` 将 `acorn`、`entities`、`marked`、`parse5` 全部通过 esbuild 内联打包进 `scripts/platypus.js`（489 KiB / 500,400 字节），并在文件尾附全部 4 个包的 `LICENSE` 原文。
- 构建阶段断言产物外部导入仅允许 `node:*` 内置模块；已将 `scripts/platypus.js` 复制到脱离仓库与 `node_modules` 的临时目录独立执行 `list` 与 13 组离线回环 CLI 回放，全部正常通过。

---

## 2. 逐项修复对照表（M1）

| 编号 | 三轮复审发现 | 修复方案与代码落点 | 回归测试与复验 |
|---|---|---|---|
| **M1-1** | Quark 给 `_config_` 对象加分组括号（`window._config_=({"action":"captcha"});`）后漏判挑战；`location.replace("?x5secdata=abc")` 因 URL 前缀限制未被识别（而等价的 `/s?x5secdata=abc` 报错） | `source-code/src/providers/quark.ts`：<br>1. 使用 `acorn.parse()` 解析可执行 JS 脚本为标准 ESTree AST（支持 `script`/`module` 与注释回调 `onComment`），不执行页面脚本、不跟随跳转；<br>2. 分组括号在 AST 中透明展开，统一识别 `_config_` 赋值/声明/`Object.assign`/`Object.freeze`、成员赋值及本地变量引用；<br>3. 对明确导航调用与赋值（`location.replace/assign`、`location` / `location.href` / `location.search` / `location.pathname`）按当前页基址 `https://quark.sm.cn/s` 解析相对引用（含 `?x5secdata=abc`、`_____tmd_____/punish` 等）；<br>4. 保留查询回显字段（`query`/`q`/`title` 等）与编码辅助调用（`encodeURIComponent` 等）的排除规则，不误杀含相同文本的正常搜索页。 | 新增 `Opt1-Fix4 M1-1`：覆盖直接赋值、单/多层分组括号、括号左值、方括号键、`Object.freeze`、相对/根相对 `location.replace/assign/href/search` 与单卡、8 卡、空榜及 `--provider all` 共存均报 `upstream_error` 退出 1；保留查询字段回显相同文本的 8 卡成功对照。 |
| **M1-2** | 共享扫描器把 `<template>` 非活动内容和 `<textarea>` 文本当作活动页面节点，导致模板/文本框中的 `li.b_algo` 或 Quark 卡片 JSON 计票，以及模板/文本框中的 `cf-turnstile` / `baxia-dialog` 误报挑战（`textarea.se-input` 原始尖括号与 `&lt;/&gt;` 行为不一致） | 1. `source-code/src/providers/helpers.ts`：完全替换为基于 `parse5` 的活动 DOM 辅助函数（`parseHtmlDocument`、`walkActiveNodes`、`walkActiveElements`、`findTopLevelActiveElements`、`findFirstActiveElement`、`extractVisibleText`、`stripHtmlTags`）。遍历严格跳过 `<template>`（不进入 `template.content`）及外部命名空间（`<svg>`/`<math>`）；按 HTML5 规范 `<textarea>`/`<script>`/`<style>`/`<noscript>`/`<iframe>`/`<title>`/`<xmp>` 内仅含文本节点且排除于可见页面正文；文本提取不再二次调用 `decodeHTML`，保持 G1 单次实体解码。<br>2. `source-code/src/providers/bing_web.ts` 与 `source-code/src/providers/quark.ts`：挑战判定、卡片提取、空榜判定与可见正文全部共享同一 `parse5` 活动文档上下文。 | 新增 `Opt1-Fix4 M1-2`：两家均验证 `<template>` 与 `<textarea>` 内放卡片+外部空榜得成功 0 条（单家与 `all`）、去外部空榜得 `invalid_response`、仅放非活动空榜得 `invalid_response`、内放 `cf-turnstile`/`baxia-dialog`/挑战脚本/注释+外部真卡仍保留真卡；验证 Quark `textarea.se-input` 原始尖括号与 `&lt;/&gt;` 写法均保留 8 张卡。 |
| **M1-3** | Bing `BING_CHALLENGE_ACTION_RE` 中 `.*__cf_chl_` 扫描整个 `action`，把搜索词参数值 `/search?q=__cf_chl_tk` 误判为挑战参数名 | `source-code/src/providers/bing_web.ts`：以 `URL.parse(action, 'https://www.bing.com/search')` 结构化解析 `form[action]`（及 `script/iframe[src]`），分别检查 `pathname`（含安全百分比解码）是否命中挑战路径、`searchParams.keys()` 参数名是否以 `__cf_chl_` 开头，不再把查询参数值误判为挑战参数名。 | 新增 `Opt1-Fix4 M1-3`：固定 `<input name=q value="__cf_chl_tk">`，验证 `/search`、`/search?q=__cf_chl_tk`、`/search?q=__cf_chl_tk=demo` 加卡片成功 1 条、加 `b_no` 成功 0 条；`/search?__cf_chl_tk=demo`、`?__cf_chl_tk=demo`、`/turing/captcha/` 等与卡片、空榜及 `all` 共存均报 `upstream_error`。 |

---

## 3. 变更文件清单

- `source-code/package.json`、`source-code/package-lock.json`（新增 devDependencies `parse5@8.1.1`、`acorn@8.19.2`，同步 `entities@9.0.0`）
- `source-code/build.mjs`（随单文件打包附 `acorn`、`entities`、`marked`、`parse5` 四份 LICENSE）
- `source-code/src/providers/helpers.ts`（基于 `parse5` 重写活动 DOM 与可见文本辅助）
- `source-code/src/providers/bing_web.ts`（迁移至 `parse5` 活动 DOM + 结构化 `form[action]` / `src` 校验）
- `source-code/src/providers/quark.ts`（迁移至 `parse5` 活动 DOM + `acorn` AST 挑战配置与相对跳转识别）
- `source-code/src/search/search.test.ts`（新增 3 组 `Opt1-Fix4` 回归测试，总计 41 项）
- `detail.md`（同步公共解析器说明）
- `scripts/platypus.js`（`npm run build` 重新生成单文件产物）

---

## 4. 工程检查与构建产物

在 `~/platypus-work/platypus/source-code` 执行：

```bash
npm run typecheck && npm run lint && npm test && npm run build
```

| 检查项 | 结果 | 详情 |
|---|---|---|
| `npm run typecheck` | 通过（退出 0） | `tsc --noEmit` 0 错误 |
| `npm run lint` | 通过（退出 0） | `biome check src build.mjs`，37 个文件 0 错误 |
| `npm test` | 通过（退出 0） | **41 / 41 通过**，0 失败、0 跳过、0 取消（含 3 组新增 `Opt1-Fix4` 测试与全部历史回归测试） |
| `npm run build` | 通过（退出 0） | 生成单文件 `scripts/platypus.js`（500,400 字节，仅依赖 `node:*`，内嵌 4 份 LICENSE）<br>SHA-256：`fbf1b43e1f8bb7f83579dd6a53a7a2a317f4d02c2e4d234a1eb33fd6bf565449` |

---

## 5. 产物独立运行复验与真实抽测（禁用 `--sanitized_by_ai`）

### 5.1 脱离仓库独立运行 + 13 组离线回环 CLI 回放
将 `scripts/platypus.js` 复制到临时目录（无源码、无 `node_modules`、无 `.env`），通过本机 HTTP 回环服务端逐项回放三轮复审全部反例：
- `list` 正常输出 14 家渠道 JSON（退出 0，stderr 为空）。
- **M1-1**：`--provider all` 下 `window._config_=({"action":"captcha"});`（配卡片与配空榜）与 `location.replace("?x5secdata=abc")`（配卡片）均退出 1、`ok=false`、`successful_providers=[]`、`upstream_error`；查询字段回显对照退出 0、保留卡片。
- **M1-2**：`--provider all` 下 Bing `<template>` 卡片+`b_no` 与 Quark `<template>` 卡片+`暂无搜索结果` 均退出 0、`received=0`；单独 `<textarea>` 卡片均退出 1、`invalid_response`；Bing `<template><div class="cf-turnstile">` 与 Quark `<textarea class="se-input"><div class=baxia-dialog></div></textarea>` 配外部真卡均退出 0、保留真卡。
- **M1-3**：Bing `/search?q=__cf_chl_tk` 配卡片退出 0（1 条）、配 `b_no` 退出 0（0 条）；`--provider all` 下 `/search?__cf_chl_tk=demo` 配卡片退出 1、`upstream_error`。

### 5.2 三家 C 档真实外网抽测（无 `--env`，禁用 `--sanitized_by_ai`）

| 渠道 | 实测命令 | 结果 |
|---|---|---|
| `parallel_free` | `node scripts/platypus.js --provider parallel_free --search "WHATWG HTML template element inert content" --limit 3 --provider-timeout 15` | `ok: true`，HTTP 200，**865 ms**，`received: 10`，返回 Top 3（`html.spec.whatwg.org/multipage/scripting.html`、`html.spec.whatwg.org/multipage/syntax.html`、`developer.mozilla.org/.../template`），`ai.status: "disabled"` |
| `bing_web` | `node scripts/platypus.js --provider bing_web --search "TypeScript 5.8 release notes" --limit 3 --provider-timeout 15` | `ok: true`，HTTP 200，**341 ms**，`received: 10`，返回 Top 3（`www.typescriptlang.org/`、`en.wikipedia.org/wiki/TypeScript`、`www.w3schools.com/typescript/index.php`），`ai.status: "disabled"` |
| `quark` | `node scripts/platypus.js --provider quark --search "Node.js fetch 使用教程" --limit 3 --provider-timeout 15` | `ok: true`，HTTP 200，**1422 ms**，`received: 9`，返回 Top 3（`juejin.cn/post/7443822567977713699`、`m.blog.csdn.net/gusushantang/...`、`m.blog.csdn.net/gitblog_00269/...`，均带精确 `published_at`），`ai.status: "disabled"` |
