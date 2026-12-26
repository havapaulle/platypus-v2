# Platypus 优化 1 第三轮审查修复报告

> **完成日期**：2026-12-26  
> **工作目录**：`~/platypus-work/platypus`  
> **对照依据**：`~/platypus-bench/report-opt1-rereview2.md`  
> **修复范围**：保持已关闭的 **M2、M3 标准 SSE、M4、B1、G1、G2** 逻辑与文档契约不动；逐项修复影响验收的 **M1（三组对照）** 以及一般发现的 **M3 非标准 MIME 回退路径**，补齐回归测试，重建单文件产物 `scripts/platypus.js`，并完成离线 CLI 回放复验与 `parallel_free` / `bing_web` 真实抽测（禁用 `--sanitized_by_ai`）。

---

## 1. 逐项修复对照表

| 编号 | 二轮复审问题 | 修复方案与代码落点 | 回归测试与复验 |
|---|---|---|---|
| **M1-1** | Bing 与 Quark 强挑战正则仅识别 `=` 无空白且带引号的属性写法；`action = "/turing/captcha/"`、`class = "baxia-dialog"`、`class = "cf-turnstile"` 或合法无引号属性值会导致挑战页被当成成功空榜或正常出卡，在 `--provider all` 下误退 0 | 1. `source-code/src/providers/helpers.ts`：新增零依赖 HTML 词法扫描器 `scanHtmlTokens()` 与属性解析器 `parseStartTagTail()`，按 WHATWG HTML 语义读取标签名与属性，支持 `=` 两侧任意 ASCII 空白（`\t\n\f\r `）、双引号/单引号/合法无引号属性值及实体解码（`getHtmlAttr`、`getHtmlTokens`、`hasHtmlClass`），并升级 `extractBalancedElements()` 与新增 `findFirstElement()` / `stripMatchingElements()`。<br>2. `source-code/src/providers/bing_web.ts`：以 `hasBingDomChallenge()`、`hasBingEmptyDom()` 替换属性正则；挑战判定覆盖 `<div/form/section/main/iframe/span>` 的 `id/class/name`、`<form>` 的 `action` 路径段（保留正常 `/search?q=captcha`）及 `<script/iframe>` 的 `src`。<br>3. `source-code/src/providers/quark.ts`：以 `hasQuarkDomBlocked()` 替换 `QUARK_DOM_BLOCKED_RE`，统一按 HTML 属性读取强挑战节点与 `form[action]` / `script/iframe[src]`。 | 新增 `Opt1-Fix3 M1-1`：覆盖 Bing `<form action = "/turing/captcha/">`（含空榜与卡片）、无引号 `action=/turing/captcha/`、`<div class = "cf-turnstile">` / `<div class=cf-turnstile>`、`--provider all` 隔离退出失败，以及正常 `<form id = "sb_form" action = "/search?q=captcha">` 对照；覆盖 Quark `<div class = "baxia-dialog">`、无引号 `class=baxia-dialog`、卡片共存及 `--provider all` 隔离失败。 |
| **M1-2** | 剥离与脚本扫描正则仅匹配紧贴 `>` 的 `</script>`；合法的 `</script >`（结束标签名后带 HTML 空白）导致 Bing 将脚本模板里的 `li.b_algo` 计票，Quark 漏掉 `window._config_={"action":"captcha"}` | 1. `source-code/src/providers/helpers.ts`：`scanHtmlTokens()` 与 `findRawTextCloseTag()` 统一识别 `<script>`/`<style>` 的结束边界 `</script` 后接 ASCII 空白、`/` 或 `>`（含未闭合脚本消费至 EOF），并供 `stripScriptAndStyleBodies()`、`stripHtmlTags()` 及两家适配器共用。<br>2. `source-code/src/providers/bing_web.ts` 与 `source-code/src/providers/quark.ts`：剥离、卡片提取与脚本扫描全部基于同一 `scanHtmlTokens()` 边界，消除解析分歧。 | 新增 `Opt1-Fix3 M1-2`：覆盖 Bing 脚本模板以 `</script >`、`</script\t\n>`、`</script>` 闭合（加 `b_no` 得成功空榜 0 条，去 `b_no` 得 `invalid_response` 零票）；覆盖 Quark 正常 JSON 卡片与 `<script>window._config_={"action":"captcha"};</script >` 前后双顺序均 `upstream_error`，以及 `type = "application/json"` + `</script >` 正常出卡对照。 |
| **M1-3** | Quark 对整个非 JSON 脚本正文做子串匹配（`QUARK_PUNISH_SCRIPT_RE`），导致查询回显（如 `query: 'rgv587_flag: 是什么'`、`query: '?x5secdata= 是什么'`）误杀正常 8 张卡片 | `source-code/src/providers/quark.ts`：移除全文子串正则 `QUARK_PUNISH_SCRIPT_RE`，新增 JS 词法感知的 `tokenizeJs()` + `isQuarkPunishScript()`（正确区分注释、正则字面量、模板字面量、字符串字面量与标识符/属性键）：<br>1. 仅在 JS 注释起始命中 `rgv587_flag:` 时判挑战；<br>2. 仅在真实 `_config_ = { ... }` / `window["_config_"] = { ... }` 赋值对象中出现 `action: "captcha"\|"punish"\|"deny"` 或非空 punish 配置项时判挑战；<br>3. 仅在真实对象属性键或变量赋值 `rgv587_flag` / `x5secdata`（非空值）时判挑战，不匹配字符串值内文本；<br>4. 仅在非查询回显字段（排除 `query`/`q`/`keyword`/`title` 等属性及 `encodeURIComponent` 等编码调用）且满足完整 URL/路径语法（无空白、以 `http(s)://`/`//`/`/` 开头、`pathname` 含 `/_____tmd_____/punish` 或顶层 query 含非空 `x5secdata`）时判 punish 跳转。 | 新增 `Opt1-Fix3 M1-3`：8 张正常卡片 + 含正则 `/['"]/g` 与查询回显脚本（`rgv587_flag: 是什么`、`?x5secdata= 是什么`、`_____tmd_____/punish 是什么`、`window._config_={"action":"captcha"}`、`//quark.sm.cn/s/_____tmd_____/punish?x5secdata=abc`），分别在原 `<title>` 与 `<title>人机验证</title>` 下均保留 8 条；6 类真实 punish 脚本/注释与 8 张卡片前后双顺序均报 `upstream_error`。 |
| **M3 回退** | `parallel_free.ts` 非标准 MIME（如 `text/plain`）回退路径使用 `text.split(/\r\n\|\n\|\r/u)`，把单行尾 LF 产生的末尾空串误当 SSE 事件空行，导致未完成事件提前成功 | `source-code/src/providers/parallel_free.ts`：抽离共享的 `createSseRpcMatcher()` 与 `splitSseLines()`，与流式 `readSseLines()` 保持一致的行终止语义（单行结尾 `\n`/`\r\n`/`\r` 仅结束当前数据行，不凭空补出空行事件分隔符；仅真实空行 `\n\n`/`\r\n\r\n`/`\r\r` 触发事件派发）。未改动标准 `text/event-stream` 的 `readSseLines()` 增量读取逻辑。 | 新增 `Opt1-Fix3 M3`：对 `text/event-stream` 与 `text/plain` 均验证无 LF、单 `\n`、单 `\r\n`、单 `\r` 全部报 `invalid_response`，双 `\n\n`、`\r\n\r\n`、`\r\r` 均成功空榜；验证 `--provider all` 下 `text/plain` 单 LF 返回 `ok=false`、`successful_providers=[]`；保留 `text/plain` 纯 JSON 正常成功对照。 |

---

## 2. 变更文件清单

- `source-code/src/providers/helpers.ts`
- `source-code/src/providers/bing_web.ts`
- `source-code/src/providers/quark.ts`
- `source-code/src/providers/parallel_free.ts`
- `source-code/src/search/search.test.ts`（新增 4 组 `Opt1-Fix3` 回归测试，总计 38 项）
- `scripts/platypus.js`（`npm run build` 重新构建）

> 未修改已关闭的 M2、M3 标准 SSE 流式读取、M4、B1、G1、G2 逻辑及文档契约。

---

## 3. 工程检查与构建产物

在 `~/platypus-work/platypus/source-code` 执行：

```bash
npm run typecheck && npm run lint && npm test && npm run build
```

| 检查项 | 结果 | 详情 |
|---|---|---|
| `npm run typecheck` | 通过（退出 0） | `tsc --noEmit` 0 错误 |
| `npm run lint` | 通过（退出 0） | `biome check src build.mjs`，37 个文件 0 错误 |
| `npm test` | 通过（退出 0） | **38 / 38 通过**，0 失败、0 跳过、0 取消 |
| `npm run build` | 通过（退出 0） | 重新生成 `scripts/platypus.js`，SHA-256：`b81fb148cf83cdae04a08fbfa241c900808a14e32aeb18c1b0021654876fce17` |

---

## 4. 产物端到端复验与真实抽测（禁用 `--sanitized_by_ai`）

### 4.1 离线回环 CLI 复验（实跑 `scripts/platypus.js`）
隔离进程环境（无 `.env`、仅注入三家本机回环基址）实跑产物全部通过：
- **M1-1**：`--provider all` 下 Bing `<form action = "/turing/captcha/">...<li class="b_no">` 与 Quark `<div class = "baxia-dialog"></div><div>暂无搜索结果</div>` 均退出 1、`ok=false`、`successful_providers=[]`、`upstream_error`；单跑带卡片及无引号写法均退出 1、`upstream_error`；正常 `<form action = "/search?q=captcha">` 加卡片退出 0、1 条。
- **M1-2**：Bing 脚本模板以 `</script >` 闭合加 `b_no` 退出 0、`received=0`，去 `b_no` 退出 1、`invalid_response`；Quark 卡片后接 `<script>window._config_={"action":"captcha"};</script >` 退出 1、`upstream_error`。
- **M1-3**：Quark 8 张卡片配合 `<title>人机验证</title>` 与脚本 `query: 'rgv587_flag: 是什么'`、`query: '?x5secdata= 是什么'` 均退出 0、`received=8`、返回 8 条。
- **M3 回退**：`--provider all` 下 `text/event-stream` 与 `text/plain` 对无 LF 和单 LF 均退出 1、`successful_providers=[]`、`invalid_response`，双 LF 均退出 0、`successful_providers=["parallel_free"]`。

### 4.2 真实抽测 1：`parallel_free`（无 `--env`，禁用 `--sanitized_by_ai`）
- **命令**：`node /home/dev/platypus-work/platypus/scripts/platypus.js --provider parallel_free --search "WHATWG HTML script end tag whitespace" --limit 3`
- **结果**：`ok: true`，HTTP 200，耗时 **797 ms**，`received: 10`，`accepted: 10`，返回 Top 3（`https://github.com/google/adk-js/pull/1713`、`https://html.spec.whatwg.org/multipage/syntax.html`、`https://html.spec.whatwg.org/multipage/parsing.html`），`ai.status: "disabled"`。

### 4.3 真实抽测 2：`bing_web`（无 `--env`，禁用 `--sanitized_by_ai`）
- **命令**：`node /home/dev/platypus-work/platypus/scripts/platypus.js --provider bing_web --search "TypeScript 5.8 release notes" --limit 3`
- **结果**：`ok: true`，HTTP 200，耗时 **408 ms**，`received: 10`，`accepted: 10`，返回 Top 3（`https://www.typescriptlang.org/`、`https://en.wikipedia.org/wiki/TypeScript`、`https://www.w3schools.com/typescript/index.php`），`ai.status: "disabled"`。
