# Platypus 简化复审尾项修复报告

日期：2026-12-25  
项目路径：`/home/dev/platypus-work/platypus`  
复审依据：`/home/dev/platypus-work/report-astra-rereview-simplify.md`

---

## 1. 修复概要

针对复审报告中唯一未闭环项（P2：Brave 新闻缺榜时仍可能误判成功），已完成源码修复、单测补齐、发布脚本重建及本机回环验证。全程未读取、打印或记录 `platypus/.env` 中的任何密钥。

- **旧发布脚本 SHA-256 前 12 位**：`be3818593090`
- **新发布脚本 SHA-256 前 12 位**：`1ad29447df91`（完整：`1ad29447df916ec9df28908ee6e5b3e599113321ae5dc4b00bb09a7ce058a3f5`）

---

## 2. 修改内容

### 2.1 `source-code/src/providers/brave.ts`
- 在 `extractRows` 处理 `root[block] === undefined` 时，改为先按 `plan.responseKind` 分支（第 217–228 行）：
  - **新闻榜（`plan.responseKind === 'news'`）**：仅当满足合法搜索信封条件 `root.type === 'search' && Object.keys(queryObj).length > 0` 时返回空数组 `[]`；顶层 `type` 缺失或非 `'search'`、或 `query` 为空对象时，即使 `query.more_results_available === false` 也不再提前返回空数组，而是统一落入后续校验抛出 `ResponseError('invalid_response', 'missing results array')`。
  - **网页榜（`web`）**：保留原有分页规则（`queryObj.more_results_available === false` 时返回 `[]`）。

### 2.2 `source-code/src/search/search.test.ts`
- 引入 `ResponseError` 并补齐 `braveDesc.web.extractRows` 交叉条件覆盖（第 921–1047 行）：
  - 保留并扩展新闻榜合法空榜用例（`type: 'search'` + 非空 `query`，分别测 `more_results_available: true` 与 `false`）及有结果混榜用例。
  - 新增新闻榜反例：缺失 `type` 且 `more_results_available: false`、错误 `type: 'error'` 且 `more_results_available: false`、错误 `type: 'error'` 且 `more_results_available: true`、`type: 'search'` 但 `query: {}`，均断言抛出 `ResponseError`（`kind === 'invalid_response'`，消息匹配 `/missing results array/u`）。
  - 保留并验证网页榜原有分页规则（含缺 `type` 但 `more_results_available: false` 返回 `[]`，以及 `more_results_available: true` 抛 `invalid_response`）。

---

## 3. 验证结果

### 3.1 源码检查、单测与构建（`platypus/source-code/`，Node v26.15.1 / npm 12.2.3）

| 命令 | 结果 |
|---|---|
| `npm run typecheck` | 退出 0（`tsc --noEmit` 0 错误） |
| `npm run lint` | 退出 0（`biome check src build.mjs`，34 文件通过） |
| `npm test` | 退出 0（18/18 通过，0 失败，0 跳过） |
| `npm run build` | 退出 0（重建 `/home/dev/platypus-work/platypus/scripts/platypus.js`） |

### 3.2 发布 CLI 本机 HTTP 回环验证（`scripts/platypus.js`）

使用本机回环 HTTP 服务（返回 200，仅配置临时模拟密钥与 `PLATYPUS_BRAVE_BASE_URL`），分别通过短参数（`--result_filter`）和 JSON 补丁（`--extra-json`）两入口实跑 10 组响应 × 2 入口 = **20/20 全部通过**：

| 榜型 | 响应形态（均缺目标区块，除有结果例） | 预期与实测（短参数 / JSON 一致） |
|---|---|---|
| `news` | `type: "search"`，非空 `query`，`more_results_available: true` | 退出 0，`ok: true`，0 条，成功渠道含 `brave`，`failures: []` |
| `news` | `type: "search"`，非空 `query`，`more_results_available: false` | 退出 0，`ok: true`，0 条，成功渠道含 `brave`，`failures: []` |
| `news` | **缺失 `type`**，非空 `query`，`more_results_available: false` | 退出 1，`ok: false`，`successful_providers: []`，`failures[0].kind === "invalid_response"` |
| `news` | **错误 `type: "error"`**，非空 `query`，`more_results_available: false` | 退出 1，`ok: false`，`successful_providers: []`，`failures[0].kind === "invalid_response"` |
| `news` | **错误 `type: "error"`**，非空 `query`，`more_results_available: true` | 退出 1，`ok: false`，`successful_providers: []`，`failures[0].kind === "invalid_response"` |
| `news` | `type: "search"`，`query: {}` | 退出 1，`ok: false`，`successful_providers: []`，`failures[0].kind === "invalid_response"` |
| `news` | `type: "search"`，含合法 `news.results`（1 条） | 退出 0，`ok: true`，1 条，成功渠道含 `brave`，`failures: []` |
| `web` | `type: "search"`，`more_results_available: false` | 退出 0，`ok: true`，0 条，保留网页榜原分页规则 |
| `web` | 缺失 `type`，`more_results_available: false` | 退出 0，`ok: true`，0 条，保留网页榜原分页规则 |
| `web` | `type: "search"`，`more_results_available: true` | 退出 1，`ok: false`，`failures[0].kind === "invalid_response"` |
