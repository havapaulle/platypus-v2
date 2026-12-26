# Platypus 优化 7 落地报告：全渠道可配置 `PLATYPUS_<PROVIDER>_BASE_URL`

> **完成时间**：2026-12-26  
> **工作目录**：`/home/dev/platypus-work/platypus`  
> **依据文档**：`detail.md`、`~/platypus-bench/report-review8.md` 第 7 节  
> **核心目标**：取消 8 家商业搜索渠道的硬编码官方地址，使全部 14 家（A/B/C 三档）网页搜索渠道统一采用无状态 `PLATYPUS_<PROVIDER>_BASE_URL` 前缀覆写（官方上游为默认值）+ 现有 `PLATYPUS_<PROVIDER>_API_KEY`；严格沿用 B1 内联凭据拒绝与非法 URL 不回显输入值的安全约束。

---

## 1. 代码改动清单

### 1.1 8 家原硬编码渠道接入 `endpointUrl()`

全部改用 `source-code/src/providers/helpers.ts` 中的 `endpointUrl(ctx.getConfig('PLATYPUS_<PROVIDER>_BASE_URL'), '<default_origin>', '<suffix>')`，与已有 `exa`/`tavily`/`brave` 及 C 档 3 家（`parallel_free`/`bing_web`/`quark`）保持完全一致的前缀 + 固定路径后缀语义：

| 渠道 | 文件 | 环境变量 | 默认根地址 | 固定拼接后缀 | 传输方式 |
| --- | --- | --- | --- | --- | --- |
| `anysearch` | `source-code/src/providers/anysearch.ts` | `PLATYPUS_ANYSEARCH_BASE_URL` | `https://api.anysearch.com` | `/v1/search` | POST |
| `epochal` | `source-code/src/providers/epochal.ts` | `PLATYPUS_EPOCHAL_BASE_URL` | `https://api.epochal.com` | `/v1/search` | POST |
| `keenable` | `source-code/src/providers/keenable.ts` | `PLATYPUS_KEENABLE_BASE_URL` | `https://api.keenable.ai` | `/v1/search` | POST |
| `linkup` | `source-code/src/providers/linkup.ts` | `PLATYPUS_LINKUP_BASE_URL` | `https://api.linkup.so` | `/v1/search` | POST |
| `parallel` | `source-code/src/providers/parallel.ts` | `PLATYPUS_PARALLEL_BASE_URL` | `https://api.parallel.ai` | `/v1/search` | POST |
| `perplexity` | `source-code/src/providers/perplexity.ts` | `PLATYPUS_PERPLEXITY_BASE_URL` | `https://api.perplexity.ai` | `/search` | POST |
| `tinyfish` | `source-code/src/providers/tinyfish.ts` | `PLATYPUS_TINYFISH_BASE_URL` | `https://api.search.tinyfish.ai` | `/` | GET（保留查询参数） |
| `you` | `source-code/src/providers/you.ts` | `PLATYPUS_YOU_BASE_URL` | `https://ydc-index.io` | `/v1/search` | POST |

已有 6 家保持一致（`exa`: `/search`、`tavily`: `/search`、`brave`: `/res/v1/web/search`、`parallel_free`: `/mcp`、`bing_web`: `/search`、`quark`: `/s`）。

### 1.2 `endpointUrl()` 安全校验加固（`source-code/src/providers/helpers.ts`）

- 在去尾斜杠拼接后缀前，先对原始 `base` 做 `new URL(base)` 解析与协议/内联凭据校验，修复裸 `http://` / `https://` 去斜杠后与后缀拼成 `http:/v1/search`（被 WHATWG URL 误解析为 `http://v1/search`）的边界漏洞。
- 维持 3 类明确错误且**绝不回显输入值**：
  - `上游服务根地址不是有效 URL`
  - `上游服务根地址必须使用 http 或 https`
  - `上游服务根地址不允许包含内联凭据`（沿用 B1 修复）

### 1.3 单元测试（`source-code/src/search/search.test.ts`）

新增测试 `Opt7: all 8 newly configurable providers honor PLATYPUS_<PROVIDER>_BASE_URL defaults, suffixes, and strict validation`：
- 覆盖全部 8 家默认地址回退（未设置 / 全空白）；
- 覆盖全部 8 家自定义 `BASE_URL`（带子路径前缀与多个尾斜杠 `///`），并校验 `tinyfish` GET 请求查询参数完整保留；
- 覆盖全部 8 家拒绝内联凭据（`user:pass@`、`user@`）、非法 URL（含裸 `http://`）与非 `http/https` 协议（`ftp://`），验证 `fetchCount === 0`、`kind === 'request_error'`、`http_status === null` 且响应中不回显敏感词或非法输入；
- 覆盖多渠道融合隔离：`keenable` 配非法凭据 `BASE_URL` 失败为 `request_error`（零发包、零泄露），同批 `perplexity` 配合法自定义 `BASE_URL` 正常成功；
- 覆盖 C 档 3 家（`parallel_free`/`bing_web`/`quark`）对裸 `http://` 的一致拒绝行为。

### 1.4 文档同步更新

- `references/config.md`：更新 14 家渠道总表，补齐每家 `PLATYPUS_<PROVIDER>_BASE_URL`、默认根地址、固定拼接后缀与默认请求目标，写明前缀语义、尾斜杠清理规则、B1 内联凭据拒绝与非法 URL 不回显规范。
- `detail.md`：更新标题版本号及第 2 节渠道矩阵，补充优化 7 全渠道可配置上游根地址及各家固定后缀说明。
- `SKILL.md`：在配置与提供商检查章节补充全渠道可选 `PLATYPUS_<PROVIDER>_BASE_URL` 覆写与安全约束指引。

---

## 2. 工程验证结果

在 `/home/dev/platypus-work/platypus/source-code` 执行：

```bash
npm run typecheck && npm run lint && npm test && npm run build
```

- `typecheck`（`tsc --noEmit`）：通过
- `lint`（`biome check src build.mjs`，37 files）：通过（0 errors）
- `test`：55/55 全部通过（含新增 Opt7 测试）
- `build`：成功生成 `/home/dev/platypus-work/platypus/scripts/platypus.js`

---

## 3. 真实抽测结果（严禁开启 `--sanitized_by_ai`）

使用构建后的 `scripts/platypus.js` + `.env` 实测（未传 `--sanitized_by_ai`）：

| 抽测项 | 环境变量覆盖 | 结果 |
| --- | --- | --- |
| 自定义等价 `BASE_URL`（带尾斜杠）— `keenable` | `PLATYPUS_KEENABLE_BASE_URL="https://api.keenable.ai/"` | `ok: true`, `http_status: 200`, 返回 2 条，耗时 996ms |
| 自定义等价 `BASE_URL`（带尾斜杠）— `you` | `PLATYPUS_YOU_BASE_URL="https://ydc-index.io/"` | `ok: true`, `http_status: 200`, 返回 2 条，耗时 1297ms |
| 默认值抽测 — `parallel` | 未设置 `PLATYPUS_PARALLEL_BASE_URL` | `ok: true`, `http_status: 200`, 返回 2 条，耗时 657ms |
| 默认值抽测 — `perplexity` | 未设置 `PLATYPUS_PERPLEXITY_BASE_URL` | `ok: true`, `http_status: 200`, 返回 2 条，耗时 1324ms |
| CLI 负例 — 内联凭据拒绝 | `PLATYPUS_KEENABLE_BASE_URL="https://user:TOP_SECRET_999@api.keenable.ai"` | `exit=1`, `kind: "request_error"`, `http_status: null`, `reason: "request_error: 上游服务根地址不允许包含内联凭据"`（零回显） |
| CLI 负例 — 非法 URL 拒绝 | `PLATYPUS_YOU_BASE_URL="not-a-valid-url-ECHO_TEST"` | `exit=1`, `kind: "request_error"`, `http_status: null`, `reason: "request_error: 上游服务根地址不是有效 URL"`（零回显） |
