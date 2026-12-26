# Platypus 失败信息透传增强报告

**结论：已完成实现、自动化测试、文档同步与单文件 CLI 重建，全部检查和实测通过。**

现在无论走并发融合、优先级降级还是显式单渠道，只要有渠道在适配器侧判定失败，统一响应的顶层 `failures[]` 都会把**失败的平台名、错误分类、HTTP 状态码和安全原因摘要**原样透传给调用方；未发请求即跳过的渠道单独放在 `skipped[]`，不再和真正的失败混在一起，也不会吞掉降级或部分失败的记录。旧命令 `search <provider> --query` 行为完全不变。

---

## 一、改了哪些地方

| 文件 | 改动说明 |
|---|---|
| `source-code/src/search/results.ts` | 新增 `ResponseError` 区分「上游业务错误（`upstream_error`）」和「响应结构无效（`invalid_response`）」；新增 `extractErrorMessage()` 提取常见上游 JSON 错误字段（`error` / `error.message` / `detail` / `message`）与 `safeRequestId()` 校验安全的 `request_id` 格式；AnySearch 路径不提取上游错误正文，只留 `code` 与 `request_id`。 |
| `source-code/src/search/adapters.ts` | 延续适配器返回成功标志的设计，将 `run()` 返回值扩展为 `{ ok, votes, fail, skipped }`。失败时由适配器产出结构化 `ProviderFailure`（含 `provider`、`kind`、`http_status`、`reason`）并同步写入 `providers[name].reason`。具体安全边界：<br>1. **绝不读错误正文**：AnySearch、Keenable 非 200 时直接 `body.cancel()`，仅输出 HTTP 状态和 `request_id`；HTTP 3xx 重定向直接取消正文，不暴露 `Location`。<br>2. **脱敏限长**：其他 4 家非 200 只读前 4KB 并仅提取 JSON 错误消息字段，经过密钥/Bearer/Token 模式脱敏（替换为 `[REDACTED]`）、去控制字符、按 160 字符截断；非 JSON 正文不原样透传，只保留 `HTTP <status>`。<br>3. **细化错误分类**：区分 `http_error`、`timeout`、`network_error`（带 `ECONNREFUSED` 等错误码）、`invalid_json`、`upstream_error`、`invalid_response`、`request_error`。 |
| `source-code/src/search/run.ts` | 聚合三种模式的适配器返回，新增顶层 `failures: ProviderFailure[]` 和 `skipped: ProviderSkip[]`（无对应记录时为空数组 `[]`）：<br>- 并发融合：部分失败时正常返回 `results` 且退出码 `0`，`failures` 列出失败家；全部失败时 `failures` 列全、退出码 `1`。<br>- 优先级降级：沿顺序尝试，失败家逐条记入 `failures`，最终成功家正常返回且退出码 `0`；未尝试或未配置的记入 `skipped`。<br>- 单渠道：失败时 `failures` 含该家及原因、退出码 `1`；未配置时进 `skipped`（`not_configured`）、`failures` 为 `[]`、退出码 `1`。 |
| `source-code/src/search/search.test.ts` | 补充并更新自动化测试至 21 项，新增覆盖：并发部分失败与全部失败、单渠道失败 vs 未配置跳过、密钥脱敏与 AnySearch/Keenable 402 错误流不被读取、超时与 Brave 日期越界跳过的分离、优先级降级链路失败透传。 |
| `references/search.md` | 更新输出字段说明，文档化顶层 `failures[]`、`skipped[]` 结构、错误 `kind` 枚举、安全脱敏规则及三模式行为。 |
| `scripts/platypus.js` | 通过 `npm run build` 重建单文件 CLI（86531 字节，`sha256: fcc2a1cb29762b118e6bddf804f61d1cfd615716c5b49db590bb7219e5d9659b`）。 |

---

## 二、统一响应形态示例（脱敏）

### 1. 并发融合：部分失败（退出码 0）

Exa 返回 HTTP 429，Tavily 正常返回，Brave 因单边日期越界跳过：

```json
{
  "mode": "fusion",
  "used_provider": null,
  "failures": [
    {
      "provider": "exa",
      "kind": "http_error",
      "http_status": 429,
      "reason": "HTTP 429: rate limit exceeded"
    }
  ],
  "skipped": [
    {
      "provider": "brave",
      "reason": "brave_date_range"
    }
  ],
  "limit": 2,
  "unique_candidates": 1,
  "results": [
    {
      "rank": 1,
      "score": 0.01639344262295082,
      "url": "https://example.com/ok",
      "title": "OK",
      "snippet": null,
      "truncated": false,
      "published_at": null,
      "providers": ["tavily"],
      "source_ranks": { "tavily": 1 }
    }
  ],
  "shortfall": 1,
  "shortfall_reason": "候选经筛选、去重及主机限额后不足；未补发请求"
}
```

### 2. 并发融合：全部失败（退出码 1）

```json
{
  "mode": "fusion",
  "used_provider": null,
  "failures": [
    {
      "provider": "exa",
      "kind": "http_error",
      "http_status": 503,
      "reason": "HTTP 503: upstream unavailable"
    },
    {
      "provider": "tavily",
      "kind": "http_error",
      "http_status": 401,
      "reason": "HTTP 401: unauthorized"
    }
  ],
  "skipped": [],
  "limit": 2,
  "unique_candidates": 0,
  "results": [],
  "shortfall": 2,
  "shortfall_reason": "没有成功渠道，请检查 failures 和 skipped"
}
```

### 3. 优先级降级：前序失败、后备成功（退出码 0）

Exa 返回 HTTP 200 业务错误，自动降级到 Tavily 成功，未配置渠道归入 `skipped`：

```json
{
  "mode": "priority",
  "used_provider": "tavily",
  "failures": [
    {
      "provider": "exa",
      "kind": "upstream_error",
      "http_status": 200,
      "reason": "upstream_error: quota_exceeded"
    }
  ],
  "skipped": [
    { "provider": "keenable", "reason": "not_configured" },
    { "provider": "anysearch", "reason": "not_configured" },
    { "provider": "perplexity", "reason": "not_configured" },
    { "provider": "brave", "reason": "not_configured" }
  ],
  "results": [{ "rank": 1, "score": null, "url": "https://example.com/ok", "title": "OK" }]
}
```

### 4. 单渠道失败 vs 未配置跳过（均为退出码 1）

- **上游鉴权失败**（含密钥脱敏验证）：`failures` 为 `[{"provider":"exa","kind":"http_error","http_status":401,"reason":"HTTP 401: Invalid key [REDACTED]"}]`，`skipped` 为 `[]`。
- **未配置 API Key**：`failures` 为 `[]`，`skipped` 为 `[{"provider":"exa","reason":"not_configured"}]`。

### 5. AnySearch 错误安全形态（单测验证，不含错误正文）

- HTTP 402：`{"provider":"anysearch","kind":"http_error","http_status":402,"reason":"HTTP 402; request_id=as-req-402"}`（响应流直接 `cancel()`，从未读取正文）。
- HTTP 200 业务错误：`{"provider":"anysearch","kind":"upstream_error","http_status":200,"reason":"upstream_error (code=1); request_id=req-as-1"}`（忽略响应体 `message` 字段）。

---

## 三、验证证据

### 1. 静态检查、单元测试与构建

在 `/home/hatch/workspace/platypus/source-code` 执行：

| 检查项 | 命令 | 结果 |
|---|---|---|
| TypeScript 类型检查 | `npm run typecheck` | 通过（0 错误） |
| Biome Lint/格式检查 | `npm run lint` | 通过（27 文件 0 问题） |
| 单元测试 | `npm test` | 通过（21/21，0 失败，0 跳过） |
| 单文件 CLI 构建 | `npm run build` | 通过，重建 `/home/hatch/workspace/platypus/scripts/platypus.js` |

### 2. 重建后 CLI 端到端实测（本地 Mock HTTP 服务）

使用构建产物 `scripts/platypus.js` 对接本机回环 HTTP 服务，验证全部 5 种失败/跳过场景与密钥脱敏：

| 场景 | 退出码 | `results` | `failures` | `skipped` | 密钥泄露 |
|---|---:|---:|---|---|---|
| `fusion_partial`（Exa 429 + Tavily 200） | `0` | 1 | `exa` (`http_error`, 429, `HTTP 429: rate limit exceeded`) | `[]` | 否 |
| `fusion_all_fail`（Exa 503 + Tavily 401） | `1` | 0 | `exa` (503) + `tavily` (401) | `[]` | 否 |
| `priority_fallback`（Exa 200 业务错 → Tavily 200） | `0` | 1 | `exa` (`upstream_error`, 200, `upstream_error: quota_exceeded`) | 其余 4 家 `not_configured` | 否 |
| `single_fail`（Exa 401 返回含 key 的报错） | `1` | 0 | `exa` (`http_error`, 401, `HTTP 401: Invalid key [REDACTED]`) | `[]` | 否 |
| `single_unconfigured`（无 `--env` 查 Exa） | `1` | 0 | `[]` | `exa` (`not_configured`) | 否 |

### 3. 真实 `.env` CLI 验证与旧命令回归

在 `/home/hatch/workspace/platypus` 通过 `--env .env` 实跑（未读取或输出任何 key）：

1. **统一搜索（并发 + Brave 日期跳过）**：
   `node scripts/platypus.js --env .env --provider all --search "Node.js fetch" --after 2026-12-25 --limit 2`
   - 退出码 `0`，`mode: "fusion"`，`results: 2`，`failures: []`，`skipped: [{"provider":"brave","reason":"brave_date_range"}]`，其余 5 家（`exa`、`tavily`、`keenable`、`perplexity`、`anysearch`）全部 `ok`。
2. **旧命令回归**：
   `node scripts/platypus.js --env .env search exa --query "TypeScript handbook" --numResults 2`
   - 退出码 `0`，返回原始 Exa JSON（`results` 含 2 条），不包含统一入口的 `mode` 或 `failures` 字段，行为保持不变。
