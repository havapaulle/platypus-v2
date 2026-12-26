# Platypus 优化 1 第二轮审查修复报告

> **完成日期**：2026-12-26  
> **工作目录**：`~/platypus-work/platypus`  
> **对照依据**：`~/platypus-bench/report-opt1-rereview.md`  
> **修复范围**：保持已关闭的 **B1 / G1 / G2 原问题**不动；逐项修复影响验收的 **M1、M4、M2、M3** 以及一般发现的 **G2 日期下界偏差**，补齐报告全部反例回归测试，重建单文件产物 `scripts/platypus.js`，并完成离线 CLI 复验与 `parallel_free` / `bing_web` 真实抽测（禁用 `--sanitized_by_ai`）。

---

## 1. 逐项修复对照表

| 编号 | 复审问题 | 修复方案与代码落点 | 回归测试与复验 |
|---|---|---|---|
| **M1** | 强挑战与结果并存时误判成功；Bing 直接扫原文把注释/脚本模板里的 `li.b_algo` 当结果；Quark 在全文正则中命中孤立 `baxia-dialog` 导致正常空榜误判失败 | 1. `source-code/src/providers/helpers.ts`：`stripScriptAndStyleBodies()` 与 `stripHtmlTags()` 改为单次联合正则按文档顺序剥离 `<script>`/`<style>` 正文与 `<!-- ... -->` 注释，避免跨块嵌套错剥。<br>2. `source-code/src/providers/bing_web.ts`：先执行 `stripScriptAndStyleBodies(html)`；在提取卡片**前**先判 `BING_DOM_CHALLENGE_RE`（并将 `<form action>` 的 `captcha|challenge` 匹配限定在路径段而非查询串，避免正常搜索页 `?q=captcha` 误报），确保明确挑战表单/Turnstile 组件不会因并存卡片失效；随后仅在剥离脚本正文和注释后的 `markupWithoutScripts` 上提取 `li.b_algo`，彻底杜绝注释与脚本模板产出票。<br>3. `source-code/src/providers/quark.ts`：先在 `markupWithoutScripts` 上判 `QUARK_DOM_BLOCKED_RE`（真实挑战 DOM/form/外部 punish 脚本）；随后单遍词法扫描 HTML 注释与 `<script>` 块：仅从 `type="application/json"` 提取结果卡片，对非 JSON/LD+JSON 脚本正文检 `QUARK_PUNISH_SCRIPT_RE`（`_____tmd_____/punish`、`x5secdata`、`_config_={...action:"captcha|punish|deny"}`、`rgv587_flag:`），对注释检 `^\s*rgv587_flag\s*:`；移除了对孤立 `baxia-dialog` 文本/JS 字符串的误杀。有强挑战即报 `upstream_error`，不会因并存卡片被跳过。 | 新增 `Opt1-Fix2 M1` 覆盖：Bing 挑战表单+注释/脚本模板卡片、仅注释/脚本模板卡片（`invalid_response`）、Turnstile 组件+真实 `b_algo`、正常 `?q=captcha` 表单；Quark punish 脚本+正常卡片（双顺序）、`baxia-dialog` DOM+卡片、反向测试 `<title>baxia-dialog</title>` / `<script>var cls="baxia-dialog"</script>` 加空榜（正常空榜）、以及 8 张正常卡片首标题与页标题改为“人机验证”保留 8 条。保留原 `Opt1-Fix M1` 对照。 |
| **M4** | 同一 MCP 响应中，先出现的 `results: []` 直接返回并遮蔽后续显式工具错误，在 `--provider all` 其余渠道失败/跳过时误报 `ok=true` | `source-code/src/providers/parallel_free.ts`：`extractRows()` 不再在首个有效 `results` 处提前返回，而是收集 `result.structuredContent` 与所有可解析的 `result.content[]`（含直接显式错误项与 `content[].text` JSON 对象）统一遍历：每个载荷均先经 `extractMcpToolResults()` 执行 `isExplicitToolError()` 检查，记录首个 `results` 数组但继续检查全部剩余载荷；只要任一载荷包含显式工具错误即抛出 `ResponseError('upstream_error')`（不泄露错误正文）。 | 新增 `Opt1-Fix2 M4` 覆盖：`structuredContent` 空数组 + `content[].text` 显式错误（正反双顺序）、两个 `content[].text` 块正反双顺序、纯文本路径合法空数组与缺数组对照，以及 `--provider all`（无 Key、11 跳过、Bing/Quark 503、Parallel Free 双载荷冲突）断言 `ok=false`、`successful_providers=[]`、无错误正文泄露。 |
| **M2** | Bing `/ck/a` 解码使用宽松 `Buffer.from(..., 'base64').toString('utf8')`，截断 UTF-8 会被替换为 U+FFFD（`%EF%BF%BD`）或忽略非法填充尾部（如 `A=`）并入榜 | `source-code/src/providers/bing_web.ts`：新增 `decodeStrictBase64UrlUtf8()`：校验 Base64URL 字符集、带 `=` 填充时总长必须为 4 的倍数、去填充后长度余数不为 1、往返比对 `bytes.toString('base64url') === unpadded` 拦截多余尾比特/非法填充，再使用 `new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })` 严格解码 UTF-8，任何损坏字节或非法填充均返回 `null` 并由执行器记为 `invalid_url`（全无效时触发 `invalid_response: all result URLs invalid`），同时保留合法非 ASCII 目标。 | 新增 `Opt1-Fix2 M2` 覆盖：截断 UTF-8（含报告反例 `test中` 末字符截断与规范 Base64URL 封装 `e4 b8`）、合法编码追加 `A=` 非法尾部、规范填充 Base64URL 及合法中文目标 `test中`；验证单坏行失败且无 `%EF%BF%BD`、混合坏行与合法非 ASCII 仅保留合法目标并准确计 `invalid_url`。 |
| **M3** | `readSseLines()` 为兼容跨块 CRLF 把块尾 `\r` 留待下一块，导致合法 CR-only 空行（`\r\r`）在连接未关闭时等待后续字节而超时 | `source-code/src/providers/parallel_free.ts`：`readSseLines()` 改为收到 `\r` 立即 `yield` 结束当前行；若 `\r` 位于块尾则置 `skipLeadingLf = true`，当下一块到达且首字符为 `\n` 时将其作为同一 CRLF 换行消费。既满足 WHATWG SSE 规范对单独 CR 行结束符的要求，又保持跨块 CRLF 不重复分派及匹配后立即 `cancel()` + `releaseLock()`。 | 新增 `Opt1-Fix2 M3` 启动真实本机 HTTP 流服务器，覆盖 `\r\r` 保持连接 1800ms（600ms 超时内快速返回并验证服务端观察到连接提前关闭）、跨块 `\r` + `\r` 保持连接、跨块 CRLF 空行边界后接 `id:1`、以及单行未终止事件至 EOF 报 `invalid_response`。 |
| **G2 偏差** | `parseUnixTimestamp()` 使用 `value <= 0`，接受了 `(0, 1)` 区间小数秒（如 `0.5` 输出 `1970-01-01T00:00:00.500Z`），早于文档披露的下界 `1970-01-01T00:00:01Z` | `source-code/src/providers/quark.ts`：定义 `MIN_UNIX_SECONDS = 1`，将下界判断收紧为 `value < MIN_UNIX_SECONDS \|\| value > MAX_UNIX_SECONDS`，严格对齐 `references/search.md` 与 `detail.md` 披露的 `[1, 4102444800]`（`1970-01-01T00:00:01Z` 至 `2100-01-01T00:00:00Z`）。 | 新增 `Opt1-Fix2 G2` 验证 `time=0.5`、`time=0.999` 均归为 `null` / `unknown_date`，`time=1` 仍精确解析为 `1970-01-01T00:00:01.000Z` 并命中 `1970-01-01` 同日窗口。 |

---

## 2. 变更文件清单

- `source-code/src/providers/helpers.ts`
- `source-code/src/providers/bing_web.ts`
- `source-code/src/providers/quark.ts`
- `source-code/src/providers/parallel_free.ts`
- `source-code/src/search/search.test.ts`（新增 5 组 `Opt1-Fix2` 回归测试，总计 34 项）
- `scripts/platypus.js`（`npm run build` 重新构建）

> 未修改已关闭的 B1 / G1 相关逻辑与文档契约。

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
| `npm test` | 通过（退出 0） | **34 / 34 通过**，0 失败、0 跳过、0 取消 |
| `npm run build` | 通过（退出 0） | 重新生成 `scripts/platypus.js`，SHA-256：`8f3b8dceed67775456f4340fccc50bb69bd185aba84f1d94ccc4c7d4f7f57a42` |

---

## 4. 产物端到端复验与真实抽测（禁用 `--sanitized_by_ai`）

### 4.1 离线回环 CLI 复验（实跑 `scripts/platypus.js`）
对构建产物执行本机回环 HTTP 端到端回放，全部通过：
- **M1**：Bing 挑战表单 + 注释 `b_algo` → 退出 1、`upstream_error`；Quark punish 脚本 + 正常卡片 → 退出 1、`upstream_error`；Quark `<title>baxia-dialog</title>` 与 `<script>var cls="baxia-dialog"</script>` + 空榜 → 均退出 0、`results=[]`。
- **M2**：Bing `/ck/a` 截断 UTF-8（`test中` 截末字符）与合法编码追加 `A=` → 均退出 1、`invalid_response`、`invalid_url: 1`、无 `%EF%BF%BD`。
- **M3**：Parallel Free SSE `\r\r` 结尾且连接保持 1800ms、`--provider-timeout 1` → 退出 0、`ok=true`、`elapsed_ms=57`。
- **M4**：`--provider all`（无 Key、Bing/Quark 503、Parallel Free `structuredContent:{results:[]}` + `content[].text` 显式错误）→ 退出 1、`ok=false`、`successful_providers=[]`、`parallel_free.reason="upstream_error"`、无错误正文泄露。
- **G2 偏差**：Quark `time=0.5` 配合 `--between 1970-01-01,1970-01-01` → 退出 0、`results=[]`、`unknown_date: 1`。

### 4.2 真实抽测 1：`parallel_free`（无 `--env`，禁用 `--sanitized_by_ai`）
- **命令**：`node /home/dev/platypus-work/platypus/scripts/platypus.js --provider parallel_free --search "Node.js TextDecoder fatal utf8" --limit 3`
- **结果**：`ok: true`，HTTP 200，耗时 **832 ms**，`received: 10`，`accepted: 10`，返回 Top 3（首条 `https://nodejs.org/download/release/latest-v27.x/docs/api/globals/TextDecoder.html`），`ai.status: "disabled"`。

### 4.3 真实抽测 2：`bing_web`（无 `--env`，禁用 `--sanitized_by_ai`）
- **命令**：`node /home/dev/platypus-work/platypus/scripts/platypus.js --provider bing_web --search "TypeScript 5.8 release notes" --limit 3`
- **结果**：`ok: true`，HTTP 200，耗时 **269 ms**，`received: 10`，`accepted: 10`，返回 Top 3（`https://www.typescriptlang.org/`、`https://en.wikipedia.org/wiki/TypeScript`、`https://www.w3schools.com/typescript/index.php`），`ai.status: "disabled"`。
