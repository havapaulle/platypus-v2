# Platypus 优化 7 审查报告

**审查日期**：2026-12-26  
**审查对象**：`/home/dev/platypus-work/platypus`（对照 `~/platypus-bench/report-opt7.md` 及 `~/platypus-bench/report-review8.md` 第 7 节逐段核验）  
**审查约束**：只审查不改代码；全程禁用 `--sanitized_by_ai`

---

## 验收结论

**结论：通过（可验收）**

- **阻断项（Blocker / High）**：0
- **中危项（Medium）**：0
- **低危观察项 / 后续可选加固（Minor）**：1（`endpointUrl()` 未显式拒绝带 `?query` / `#hash` 的异常 `BASE_URL`，不影响安全目标与本次验收标准）

优化 7（取消 8 家商业搜索渠道硬编码地址、全 14 家统一接入 `PLATYPUS_<PROVIDER>_BASE_URL` + 安全校验加固）的源码实现、单测覆盖、文档同步及单文件产物 `scripts/platypus.js` 均与 `report-opt7.md` 描述完全一致；`typecheck`、`lint`、`test` 全量复跑通过，8 家渠道构建产物零发包负例实测通过。

---

## 逐段落盘（对照 `report-opt7.md`）

### 第 1.1 节：8 家原硬编码渠道接入 `endpointUrl()`

**核验文件**：`source-code/src/providers/{anysearch,epochal,keenable,linkup,parallel,perplexity,tinyfish,you}.ts` 及已有 6 家 `{exa,tavily,brave,parallel_free,bing_web,quark}.ts`

逐家核对源码中 `buildRequest()` 的环境变量名、官方默认根地址、固定拼接后缀与传输方式：

| 渠道 | 源码位置 | 环境变量 | 官方默认根地址 | 固定拼接后缀 | 传输方式 | 核验结论 |
| --- | --- | --- | --- | --- | --- | --- |
| `anysearch` | `anysearch.ts:146-150` | `PLATYPUS_ANYSEARCH_BASE_URL` | `https://api.anysearch.com` | `/v1/search` | POST | 通过 |
| `epochal` | `epochal.ts:181-185` | `PLATYPUS_EPOCHAL_BASE_URL` | `https://api.epochal.com` | `/v1/search` | POST | 通过 |
| `keenable` | `keenable.ts:210-214` | `PLATYPUS_KEENABLE_BASE_URL` | `https://api.keenable.ai` | `/v1/search` | POST | 通过 |
| `linkup` | `linkup.ts:158-162` | `PLATYPUS_LINKUP_BASE_URL` | `https://api.linkup.so` | `/v1/search` | POST | 通过 |
| `parallel` | `parallel.ts:156-160` | `PLATYPUS_PARALLEL_BASE_URL` | `https://api.parallel.ai` | `/v1/search` | POST | 通过 |
| `perplexity` | `perplexity.ts:217-221` | `PLATYPUS_PERPLEXITY_BASE_URL` | `https://api.perplexity.ai` | `/search` | POST | 通过 |
| `tinyfish` | `tinyfish.ts:182-188` | `PLATYPUS_TINYFISH_BASE_URL` | `https://api.search.tinyfish.ai` | `/` | GET（`new URL(endpointUrl(...))` 后写入 `searchParams`） | 通过 |
| `you` | `you.ts:169` | `PLATYPUS_YOU_BASE_URL` | `https://ydc-index.io` | `/v1/search` | POST | 通过 |

补充核验：
1. **已有 6 家一致性**：核对 `exa.ts:197`（默认后缀 `/search`）、`tavily.ts:210`（默认后缀 `/search`）、`brave.ts:191-195`（`/res/v1/web/search`）、`parallel_free.ts:330-334`（`/mcp`）、`bing_web.ts:612`（`/search`）、`quark.ts:1210`（`/s`），全部 14 家均统一走 `endpointUrl()` 前缀 + 固定路径后缀语义。
2. **硬编码残留排查**：全量检索 `source-code/src/providers/` 内所有 `http://` / `https://` 字面量，确认无任何遗漏的硬编码上游请求地址（仅 `bing_web.ts` 与 `quark.ts` 保留用于解析页面相对链接的 `BING_BASE_URL` / `QUARK_BASE_URL` 常量、`helpers.ts` 的 `HTML_NAMESPACE` 及 `parallel_free.ts` 的描述文本）。
3. **API Key 与信任边界**：8 家 `API_KEY` 全部沿用现有 `PLATYPUS_<PROVIDER>_API_KEY`；检索 `index.ts`、`search/options.ts`、`search/patch.ts`，确认 `PLATYPUS_*_BASE_URL` 仅经 `ctx.getConfig()` 由环境变量或 `--env` 注入，未暴露为 CLI 参数或 `--extra-json` 字段。

---

### 第 1.2 节：`endpointUrl()` 安全校验加固与非法 URL 不回显

**核验文件**：`source-code/src/providers/helpers.ts:36-68`、`source-code/src/search/executor.ts:112-119`

1. **前置解析加固（`helpers.ts:41-52`）**：**通过**
   - `const base = baseUrl?.trim() || fallback;`：未设置或全空白时准确回退官方默认根地址。
   - 在执行 `base.replace(/\/+$/u, '')` 去尾斜杠拼接后缀之前，先用 `new URL(base)` 校验原始 `base`，有效封堵裸 `http://` / `https://` 去斜杠后拼成 `http:/v1/search` 被 WHATWG URL 误解析为 `http://v1/search` 的边界漏洞。
2. **协议与 B1 内联凭据拒绝**：**通过**
   - 严格限制 `protocol === 'http:' || protocol === 'https:'`，拒绝 `ftp://` 等非 HTTP(S) 协议。
   - 严格检查 `parsedBase.username || parsedBase.password`（并在拼接后二次检查 `parsed.username || parsed.password`），完整拒绝 `user:pass@`、`user@`、`:pass@` 三种内联凭据形式。
3. **非法 URL 不回显与零发包（`executor.ts:112-119`）**：**通过**
   - 3 类错误均为静态中文提示（`上游服务根地址不是有效 URL`、`上游服务根地址必须使用 http 或 https`、`上游服务根地址不允许包含内联凭据`），不含任何原始输入片段。
   - `executor.ts` 在 `ctx.fetch(...)` 之前捕获 `adapter.buildRequest(plan, ctx)` 抛出的异常，返回 `kind: 'request_error'`、`http_status: null`、`reason: 'request_error: <脱敏静态消息>'`，确保零网络请求、零敏感词回显。

#### Minor 观察项（非阻断）

1. **`endpointUrl()` 未显式拒绝含 `?query` 或 `#hash` 的 `BASE_URL`**
   - 现象：若用户误将 `PLATYPUS_<PROVIDER>_BASE_URL` 配成带查询串或锚点的地址（如 `https://gw.example.com/proxy?x=1`），`parsedBase` 校验会放行，随后 `${base.replace(/\/+$/u, '')}${suffix}` 会拼出 `https://gw.example.com/proxy?x=1/v1/search`。
   - 评估：不涉及凭据泄露或 SSRF 绕过，也不影响正常前缀配置；后续如需进一步收紧，可在 `endpointUrl()` 中增加 `if (parsedBase.search || parsedBase.hash) throw new Error('上游服务根地址不允许包含查询参数或锚点')`。

---

### 第 1.3 节：单元测试核验

**核验文件**：`source-code/src/search/search.test.ts:6479-6669`

新增测试 `Opt7: all 8 newly configurable providers honor PLATYPUS_<PROVIDER>_BASE_URL defaults, suffixes, and strict validation` 逐项核对：
- 覆盖全部 8 家默认地址回退（`undefined` 与 `'   '` 全空白），断言目标 `origin + pathname` 与官方默认完全一致；
- 覆盖全部 8 家自定义路径前缀（`https://gw.example.internal/proxy`）与多尾斜杠清理（`https://gw.example.internal/proxy///`），并专门断言 `tinyfish` GET 请求的 `query=opt7` 参数完整保留；
- 覆盖全部 8 家 5 类非法输入（`alice:SECRET_PASS_7788@`、`onlyuser@`、`not-a-valid-url-TOKEN_9911`、`http://`、`ftp://bad-proto-TOKEN_2233.example.com`），断言 `fetchCount === 0`、`res.ok === false`、`kind === 'request_error'`、`http_status === null`，以及整个序列化响应中不包含泄露标记；
- 覆盖多渠道融合隔离（`keenable` 含内联凭据失败且零泄露，同批 `perplexity` 自定义前缀正常成功）；
- 覆盖 C 档 3 家（`parallel_free`、`bing_web`、`quark`）对裸 `http://` 的一致拒绝（零发包、不回显）。

核验结论：**通过**。

---

### 第 1.4 节：文档同步核验

**核验文件**：`references/config.md`、`detail.md`、`SKILL.md`

- `references/config.md`：14 家渠道总表完整列出每家的 `PLATYPUS_<PROVIDER>_BASE_URL`、默认根地址、固定拼接后缀与默认请求目标，逐行核对与源码完全一致；下方明示前缀语义、去尾斜杠规则、避免重复写固定后缀的警示、B1 内联凭据拒绝、非法 URL 零请求不回显以及仅由环境变量/`--env` 注入的信任边界。
- `detail.md`：标题最后更新行已补充优化 7；第 2 节完整说明全 14 家取消硬编码、无状态外部网关定位、校验规则及全部 14 家固定后缀分类，与代码一致。
- `SKILL.md`：配置与提供商检查章节已同步补充全 14 家可选 `PLATYPUS_<PROVIDER>_BASE_URL` 前缀覆写与内联凭据/非法 URL 校验说明。

核验结论：**通过**。

---

## 第 2 节：工程验证复跑结果

在 `/home/dev/platypus-work/platypus/source-code` 实测复跑（只读验证，未修改源码、未重新构建）：

| 检查项 | 执行命令 | 实测结果 | 与 `report-opt7.md` 一致性 |
| --- | --- | --- | --- |
| **typecheck** | `npm run typecheck` (`tsc --noEmit`) | 退出码 0，0 错误 | 一致 |
| **lint** | `npm run lint` (`biome check src build.mjs`) | 退出码 0，Checked 37 files，0 errors | 一致 |
| **test** | `npm test` | 退出码 0，**55 / 55** 全部通过（含 Opt7 专项测试，耗时 ~1.43s） | 一致 |
| **产物同步核验** | 检查 `scripts/platypus.js` 时间戳与符号 | 时间戳 `2026-12-26 22:21:50 +0800`（晚于全部修改源码），包含全部 14 家 `PLATYPUS_<PROVIDER>_BASE_URL` + `PLATYPUS_AI_BASE_URL` 共 15 个变量符号 | 一致 |

---

## 第 3 节：真实抽测与构建产物 CLI 负例复核（全程禁用 `--sanitized_by_ai`）

1. **核对 `report-opt7.md` 第 3 节真实抽测记录**：
   - 覆盖自定义等价带尾斜杠地址（`keenable`、`you`）、默认值抽测（`parallel`、`perplexity`）以及 2 组 CLI 负例，均未开启 `--sanitized_by_ai`，结果合理且符合任务要求。
2. **本次审查独立复测构建产物 `scripts/platypus.js`（覆盖全部 8 家新增渠道，零网络外发、零 `--sanitized_by_ai`）**：

| 渠道 | 注入非法 `BASE_URL` | 退出码 | `kind` / `http_status` | 实际返回 `reason` | 回显检查 |
| --- | --- | --- | --- | --- | --- |
| `keenable` | `https://user:TOP_SECRET_999@api.keenable.ai` | 1 | `request_error` / `null` | `request_error: 上游服务根地址不允许包含内联凭据` | 零回显 ✓ |
| `you` | `not-a-valid-url-ECHO_TEST` | 1 | `request_error` / `null` | `request_error: 上游服务根地址不是有效 URL` | 零回显 ✓ |
| `tinyfish` | `http://` | 1 | `request_error` / `null` | `request_error: 上游服务根地址不是有效 URL` | 零回显 ✓ |
| `parallel` | `ftp://secret-host.example.com` | 1 | `request_error` / `null` | `request_error: 上游服务根地址必须使用 http 或 https` | 零回显 ✓ |
| `anysearch` | `http://` | 1 | `request_error` / `null` | `request_error: 上游服务根地址不是有效 URL` | 零回显 ✓ |
| `epochal` | `https://:PASS_ONLY_888@api.epochal.com` | 1 | `request_error` / `null` | `request_error: 上游服务根地址不允许包含内联凭据` | 零回显 ✓ |
| `linkup` | `https://USER_ONLY_777@api.linkup.so` | 1 | `request_error` / `null` | `request_error: 上游服务根地址不允许包含内联凭据` | 零回显 ✓ |
| `perplexity` | `https://` | 1 | `request_error` / `null` | `request_error: 上游服务根地址不是有效 URL` | 零回显 ✓ |

所有 8 家均在构建产物中生效，预检拦截一致，`ai.status: "disabled"`，无任何代码改动。
