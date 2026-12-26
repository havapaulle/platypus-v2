# Platypus 审查问题修复报告（P1-1、P1-2、P2-6）｜2026-12-25

按 `task-agy-fix-integrate5.md` 与审查报告 `report-astra-review-integrate5.md` 要求，**仅修复 P1 两项与 P2-6**，未改动其他 P2/P3 项及旧渠道行为。已完成类型检查、lint、全部单元测试、重建 `scripts/platypus.js` 及真实 key 抽测。报告与代码均不含任何 `.env` 凭据值。

## 一、三项修复内容

### 1. P1-1：统一入口五家新渠道 HTTP 200 业务错误正文透传

- **改动文件：**
  - `source-code/src/search/results.ts`
  - `source-code/src/search/adapters.ts`
- **具体修改：**
  - 新增 `REDACT_UPSTREAM_ERROR_PROVIDERS`（覆盖 `epochal`、`parallel`、`you`、`tinyfish`、`linkup` 五家新渠道）。
  - 在 `results.ts` 的 `rows()` 中，五家新渠道遇到 HTTP 200 业务错误（含通用 `root.error` 分支以及 Parallel 的 `root.type === 'error'` 分支）时，**不再调用 `extractErrorMessage(root)` 提取上游错误详情**，仅抛出不带正文详情的 `ResponseError('upstream_error', undefined, { requestId })`，其中 `requestId` 经 `safeRequestId` 校验。
  - 在 `adapters.ts` 捕获 `ResponseError` 时，五家新渠道的 `upstream_error` 固定输出 `upstream_error (HTTP 200)`（若响应头或响应体存在经校验的追踪 ID，则追加 `; request_id=<id>`），不再透传上游错误文本到 `failures[].reason`、`providers.*.reason` 或后续 `--ai` 清洗环节。
  - 结构错误（如 `missing results array`、`unexpected response body`、`all result URLs invalid`）保留本地生成的固定诊断信息（`invalid_response: <固定诊断>` 及可选的经校验 `request_id`）。

### 2. P1-2：Epochal 域名部分重叠导致 HTTP 400

- **改动文件：**
  - `source-code/src/search/plan.ts`
- **具体修改：**
  - 在 `plan.ts` 的 `epochal` 分支引入 `matches`（复用 `options.ts` 的主域/子域匹配语义）：规划时先从下推的 `domains` 中过滤掉已被 `s.exclude` 完全覆盖的包含项（精确相同或属于排除域的子域）。
  - 若过滤后白名单为空（防止绕过 `parseSearch` 直接调用 `plan` 时将空白名单退化成全网搜索），直接抛出 `域名或站点路径条件互斥`。
  - 保留合法父域下的子域排除（如包含 `gov.cn`、排除 `sz.gov.cn` 时两表均保留）以及 `results.ts` 中的本地复核逻辑。

### 3. P2-6：五家旧式 `search <provider>` 错误处理与统一入口对齐

- **改动文件：**
  - 新增共享模块 `source-code/src/providers/safe-http.ts`
  - 更新 `source-code/src/providers/{epochal,parallel,you,tinyfish,linkup}.ts`
  - 复用至 `source-code/src/search/{results,adapters}.ts`
- **具体修改：**
  - 在 `safe-http.ts` 中抽取 `safeRequestId`、`extractHeaderRequestId`、`isRedirectStatus`、`formatHttpError` 与 `fetchStrictJson`，由统一入口与五家原生命令共享：
    - 统一使用 `redirect: 'manual'` 发起请求，3xx 重定向不跟随且取消响应体，固定报错 `<Provider> HTTP <status> (redirect not followed)`。
    - 统一判断 `response.status !== 200`（替换原 `!response.ok`），其他 2xx（如 201/204）同样取消正文而不读取。
    - 响应头 `X-Request-ID` / `X-Request-Id` 统一经 `safeRequestId`（`/^[\w.:-]{1,64}$/u`）校验，含空格或非法字符的请求 ID 予以丢弃，不再写入 stderr。
    - 五家原生命令对 HTTP 200 业务错误统一抛出固定错误 `<Provider> 上游业务错误 (HTTP 200)`（附经校验的 `request_id`），不输出上游错误正文。

## 二、测试与构建验证

### 1. 静态检查、单元测试与构建

在 `~/workspace/platypus/source-code` 执行：

- `npm run typecheck`（`tsc --noEmit`）：**通过**
- `npm run lint`（`biome check src build.mjs`）：**通过**（检查 33 个文件，0 告警/错误）
- `npm test`：**29/29 通过**（0 失败、0 跳过），新增 3 组专项测试覆盖：
  1. **P1-1**：五家新渠道 HTTP 200 业务错误（含/不含 `type: "error"`、无效请求 ID 头、合法请求 ID）、结构错误（保留本地固定诊断）、融合模式部分成功（5 家失败 + Exa 成功）、优先级模式降级成功（5 家依次失败后 Exa 成功），断言完整序列化 JSON 输出不含上游正文标记与非法请求 ID。
  2. **P1-2**：Epochal 完全互斥（`parseSearch` 与直接 `plan()` 均拒绝，不退化为全网）、部分重复（精确重复与排除父域覆盖包含子域）、父子域（包含父域 + 排除子域保留并经本地 `collect()` 复核）。
  3. **P2-6**：五家原生命令（`epochal` / `parallel` / `you` / `tinyfish` / `linkup`）在 401（非法/合法请求 ID）、非 200 的 2xx（201）、302 重定向（校验 `redirect: 'manual'` 与取消正文）、HTTP 200 业务错误下的固定错误输出与零正文读取/透传。
- `npm run build`：**通过**，已重建 `scripts/platypus.js`，SHA-256：
  `e6db6cb4ab18c2f1fc257eb60cb69bb7ce802796a7e4d9e836329adc19d6eeb6`

### 2. 真实 key 抽测

使用重建后的 `scripts/platypus.js` 与 `.env`（经 `node --env-file=.env` 注入，命令行与输出均无 key 值）：

| 抽测场景 | 参数摘要 | 结果 |
| --- | --- | --- |
| **Epochal 部分重叠域名**（P1-2 原 400 复现场景） | `--provider epochal --search "Node.js fetch" --limit 2 --include_domains '["nodejs.org","github.com"]' --exclude_domains '["github.com"]'` | **HTTP 200**，`status: ok`，`received: 4 / accepted: 4`，返回 2 条 `nodejs.org` 结果，`failures: []` |
| **Epochal 父子域排除** | `--provider epochal --search "Node.js" --limit 2 --include_domains '["nodejs.org"]' --exclude_domains '["ci.nodejs.org"]'` | **HTTP 200**，`status: ok`，`received: 4 / accepted: 4`，返回 2 条 `nodejs.org` 结果（无 `ci.nodejs.org`），`failures: []` |
| **Parallel 最小抽测**（单次 `fast` 请求，无重试） | `--provider parallel --search "Node.js fetch" --limit 2` | **HTTP 200**，`status: ok`，`requested: 2 / received: 2 / accepted: 2`，返回 2 条结果，`failures: []` |

### 3. 凭据安全复核

执行本机内存比对脚本，扫描 `source-code/src/`、`scripts/platypus.js` 与本报告，确认 `.env` 中所有 API key 明文值均为 **0 命中**。
