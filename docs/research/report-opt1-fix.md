# Platypus 优化 1 审查问题修复报告

> **完成日期**：2026-12-26  
> **工作目录**：`~/platypus-work/platypus`  
> **对照依据**：`~/platypus-bench/report-opt1-review.md`  
> **修复范围**：阻断 **B1**（1 项）、必修 **M1–M4**（4 项）、一般 **G1–G2**（2 项）全部落盘修复，并补充回归测试、重建单文件产物 `scripts/platypus.js` 及完成真实抽测（禁用 `--sanitized_by_ai`）。

---

## 1. 逐项修复对照表

| 编号 | 级别 | 审查问题 | 修复方案与代码落点 | 回归验证 |
|---|---|---|---|---|
| **B1** | 阻断 | 自定义 `BASE_URL` 含 `user:pass` 内联凭据时，失败 JSON 明文回显凭据与完整地址 | 1. `source-code/src/providers/helpers.ts` 的 `endpointUrl()` 与 `source-code/src/ai/client/openai.ts` 的 `openAIBaseURL()` 在构包前检测 `parsed.username \|\| parsed.password`，直接拒绝并抛出不含输入值的固定错误（在执行器侧归类为 `request_error`、`http_status=null`、零请求发出）。<br>2. `source-code/src/search/executor.ts` 的 `safeNetworkReason()` 改为仅输出安全错误码（`safeErrorCode`）或安全异常类名（如 `TypeError`）或固定 `network_error`，不再复制可能含完整 URL/查询词的原始 `error.message`。<br>3. `source-code/src/providers/safe-http.ts` 的 `sanitizeSecretText()` 新增 URL userinfo 兜底脱敏规则（`scheme://[REDACTED]@`）。 | 单测 `Opt1-Fix B1` 覆盖 `parallel_free`/`bing_web`/`quark` 单家、混合成功融合、`network_error` 含凭据异常消息及 `sanitizeSecretText`；另对构建产物 `scripts/platypus.js` 执行离线 CLI 复现，确认退出码 1、`request_error`、零泄露。 |
| **M1** | 必修 | 反爬判断把页面 `<title>`、正常卡片或前端脚本（如 `cf-turnstile-wrapper`）误判为挑战页 | 1. `source-code/src/providers/helpers.ts` 新增 `stripScriptAndStyleBodies()`（剥离 `<script>`/`<style>` 正文与注释，保留标签属性以便识别外部挑战脚本/DOM）。<br>2. `source-code/src/providers/quark.ts` 改为先提取 `<script type="application/json">` 结果卡片；仅在 0 卡片时按顺序判定：强反爬特征（`_____tmd_____/punish`、`x5secdata`、`rgv587_flag`、`"action":"captcha"`、baxia/captcha DOM）→ 显式空榜文案 → 挑战页标题/验证提示 → 不可识别页报 `invalid_response`。<br>3. `source-code/src/providers/bing_web.ts` 先提取 `<li class="b_algo">`；仅在 0 结果时在剥离脚本正文后的 DOM 上先判强挑战结构（精确 token 边界，不误伤 `cf-turnstile-wrapper`），再判 `li.b_no` 空榜结构、可见挑战提示、可见空榜文案，最后不可识别页报 `invalid_response`。 | 单测 `Opt1-Fix M1` 分别覆盖 Quark 与 Bing 的正常卡片（含验证字样/脚本）、明确空榜（含查询词/脚本干扰）、强挑战页（含同时带空榜干扰）与不可识别 200 页面（断言 `invalid_response`）。 |
| **M2** | 必修 | Bing 未还原的 `/ck/a` 跳转地址被当成目标 URL 计票；相对 `/ck/a` 有效链接无法解析 | `source-code/src/providers/bing_web.ts` 重写 `decodeBingTargetUrl()`：新增 `isBingRedirectUrl()`（识别绝对、相对 `/ck/a` 与协议相对 `//*.bing.com/ck/a`）；对已识别跳转路径仅接受本地 `a1` Base64URL 解码且通过 HTTP(S)/无 userinfo/非嵌套跳转校验的目标 URL，任何无法还原情况一律返回 `''`，由执行器计入 `dropped_by_reason.invalid_url`（全无效时触发 `invalid_response: all result URLs invalid`），绝不跟跳、绝不拿包装地址投票。 | 单测 `Opt1-Fix M2` 覆盖相对/绝对有效 `/ck/a`、`a1bad`、非 `a1` 编码、缺 `u`、嵌套 `/ck/a`、全无效失败、混合有效/无效配合 `--exclude_domains` / `--site_path` 及跨渠道 RRF URL 合并。 |
| **M3** | 必修 | Parallel Free 等待 EOF 才处理 SSE，且未校验 JSON-RPC `jsonrpc:"2.0"` 与请求 `id` | 1. `source-code/src/search/types.ts` 在 `WebAdapter` 扩展可选 `readResponse()`；`source-code/src/search/executor.ts` 在存在 `readResponse()` 时委托其增量读流并复用统一的 `ResponseError`/超时处理，不影响普通 JSON 与 HTML 渠道。<br>2. `source-code/src/providers/parallel_free.ts` 实现 `readSseLines()` + `readMcpSseResponse()`：对 `text/event-stream` 按完整空行事件边界增量读取（支持跨块 CRLF、多行 `data:` 与 `AbortSignal` 立即取消），匹配到 `jsonrpc === "2.0"`、`id === 1`（非 `method` 通知/请求）且含 `result`/`error` 的终态事件后立即返回并在 `finally` 中 `cancel()` + `releaseLock()`。<br>3. SSE 与普通 JSON 路径共用 `isMatchingRpcTerminal()` / `parseMatchingRpcPayload()` 校验信封与请求 ID。 | 单测 `Opt1-Fix M3` 起真实本机 HTTP 流服务器，回归结果到达后服务端保持连接超过超时（验证提前成功返回）、通知与错误 `id:2` 跳过、跨块多行 CRLF 重组、仅收到无关事件 EOF（`invalid_response`）、无终态超时（`timeout`）及普通 JSON 版本/ID 校验。 |
| **M4** | 必修 | MCP `structuredContent` 含工具错误但附带 `results: []` 时误变成功空榜 | `source-code/src/providers/parallel_free.ts` 抽出共享的 `isExplicitToolError()` 与 `extractMcpToolResults()`，`result.structuredContent` 与 `result.content[].text` 共用“先判显式错误（`type === 'error'` / `status === 'error'` / `ok === false` / `isError` / 非空 `error`）、再取 `results` 数组”规则；错误抛出 `ResponseError('upstream_error', undefined, { requestId })`，上游错误正文绝不进入 `reason`。 | 单测 `Opt1-Fix M4` 对比两条路径在显式错误+`results:[]`、合法空数组、缺失数组三种场景下的表现，断言错误正文未泄露到输出。 |
| **G1** | 一般 | Bing 与 Quark 标题在 `stripHtmlTags` 和 `mapHit` 各调用一次 `display()` 造成二次实体解码，导致 `--title_contains` 漏匹配 | `source-code/src/providers/bing_web.ts` 与 `source-code/src/providers/quark.ts` 的 `mapHit()` 改为直接使用已由 `stripHtmlTags()` 单次解码后的 `asText(row.title) \|\| null`，与 `options.ts` 中 `--title_contains` 的单次 `display()` 解码保持一致。 | 单测 `Opt1-Fix G1 + G2` 使用展示 HTML 实体的技术文档标题（含 `&amp;lt;tag&amp;gt;`）验证 Bing 与 Quark 输出及 `--title_contains` 精准命中。 |
| **G2** | 一般 | Quark `parseUnixTimestamp` 将 `< 2000-01-01` 的合法历史时间戳静默截断为 `null` 且未披露范围 | `source-code/src/providers/quark.ts` 将 `parseUnixTimestamp()` 调整为区分无效哨兵值（`<= 0`、非有限数、超 `2100-01-01T00:00:00Z` / 毫秒级值）与有效正 Unix 秒（`1970-01-01T00:00:01Z` 至 `2100-01-01T00:00:00Z`），使 `1999-12-31`（`946684799`）等历史时间戳可正常解析与日期筛选；同步在 `references/search.md` 与 `detail.md` 明确披露范围。 | 单测 `Opt1-Fix G1 + G2` 验证 `946684799`（1999-12-31 同日窗口命中）、`946684800`、`1`、`4102444800` 有效解析，以及 `0`、`-1`、`4102444801` 归为 `null` / `unknown_date`。 |

---

## 2. 变更文件清单

- `source-code/src/providers/helpers.ts`
- `source-code/src/providers/safe-http.ts`
- `source-code/src/ai/client/openai.ts`
- `source-code/src/search/types.ts`
- `source-code/src/search/executor.ts`
- `source-code/src/providers/parallel_free.ts`
- `source-code/src/providers/bing_web.ts`
- `source-code/src/providers/quark.ts`
- `source-code/src/search/search.test.ts`（新增 7 组回归测试，含 B1、M1–M4、G1–G2 及 14 家 RRF 默认/覆盖系数合并回归，总计 29 项）
- `references/search.md`、`detail.md`
- `scripts/platypus.js`（`npm run build` 重新构建）

---

## 3. 工程检查结果

在 `~/platypus-work/platypus/source-code` 执行：

```bash
npm run typecheck && npm run lint && npm test && npm run build
```

| 检查项 | 结果 | 详情 |
|---|---|---|
| `npm run typecheck` | 通过（退出 0） | `tsc --noEmit` 0 错误 |
| `npm run lint` | 通过（退出 0） | `biome check src build.mjs`，37 个文件 0 错误 |
| `npm test` | 通过（退出 0） | **29 / 29 通过**，0 失败、0 跳过 |
| `npm run build` | 通过（退出 0） | 成功生成 `scripts/platypus.js`（仅依赖 `node:*` 内置模块） |

---

## 4. 离线 CLI 复验与真实抽测（禁用 `--sanitized_by_ai`）

### 4.1 B1 离线 CLI 复验
分别设置 `PLATYPUS_PARALLEL_FREE_BASE_URL`、`PLATYPUS_BING_WEB_BASE_URL`、`PLATYPUS_QUARK_BASE_URL` 为 `http://local:DUMMY_SECRET_999@127.0.0.1:1`，运行 `node scripts/platypus.js --provider <p> --search "secret_query_test"`：
- 三家均退出 1、`kind: "request_error"`、`http_status: null`、`reason: "request_error: 上游服务根地址不允许包含内联凭据"`；
- `stdout`、`stderr`、`failures[].reason`、`providers.<p>.reason` 均不含占位凭据、地址或查询词。

### 4.2 真实抽测 1：`parallel_free`（无 `--env`，无 `--sanitized_by_ai`）
- **命令**：`node scripts/platypus.js --provider parallel_free --search "Node.js ReadableStream getReader cancel" --limit 3`
- **结果**：`ok: true`，HTTP 200，耗时 **936 ms**，`received: 10`，`accepted: 10`，返回 Top 3（首条 `https://nodejs.org/api/webstreams.html`），`ai.status: "disabled"`。

### 4.3 真实抽测 2：`bing_web`（无 `--env`，无 `--sanitized_by_ai`）
- **命令**：`node scripts/platypus.js --provider bing_web --search "TypeScript 5.8 release notes" --limit 3`
- **结果**：`ok: true`，HTTP 200，耗时 **248 ms**，`received: 10`，`accepted: 10`，返回 Top 3（`https://www.typescriptlang.org/`、`https://en.wikipedia.org/wiki/TypeScript`、`https://www.w3schools.com/typescript/index.php`），`ai.status: "disabled"`。
