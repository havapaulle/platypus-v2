# AI 清洗与失败排查（Rust 版）

> 适用分支：`rust`（方案1 的 Rust 实现，HEAD `d502132`）。下文的 `platypus` 指 Rust 二进制（`rust/target/release/platypus`，可用 `cd rust && cargo build --release --locked` 构建）。

## 1. 何时进入 AI 清洗

只有同时满足以下条件才会调用模型；否则按顺序返回 `disabled` 或 `skipped`：

1. 命令行开启 `--sanitized_by_ai`（旧开关 `--ai` 已移除，会报「--ai 已改名为 --sanitized_by_ai」）。
2. 本次搜索 `ok=true`（至少一个渠道成功）；全失败/全跳过 → `skipped`，`reason="no_success"`。
3. `results` 非空；否则 `skipped`，`reason="no_results"`。
4. 至少一条结果有非空 `snippet`（trim 后非空）；否则 `skipped`，`reason="no_snippets"`。
5. 待清洗 `snippet` 组成的 JSON 字符串数组序列化后**不超过 64 KiB**；超限 → `skipped`，`reason="input_too_large"`。

只有进入清洗阶段后才会校验 `PLATYPUS_AI_FORMAT`、超时、Key/Model 与 Base URL；因此缺失配置不会阻止搜索本身成功，只在 `ai.status="failed"` 与 `ai.reason`/`ai_error_log` 中体现。

示例：

```bash
platypus --env .env --sanitized_by_ai --prompt "保留关键事实" \
  --provider exa --search "Node.js 22" --limit 5
# 多渠道（只收公共交集与全局控制）
platypus --env .env --sanitized_by_ai \
  --providers exa,tavily --search "Node.js 22" --limit 5
```

全局选项由包装层从参数中抽取（推荐放在前面）；`--prompt` 与 `--ai-timeout` **必须**与 `--sanitized_by_ai` 同时启用，否则预检报错退出 1；全局选项必须用空格分隔值（`--env .env`，不接受 `--env=.env`）。

## 2. 环境变量

| 变量 | 必需 | 默认值 | 说明 |
|---|---|---|---|
| `PLATYPUS_AI_FORMAT` | 是 | 无 | 进入清洗阶段时必须严格等于 `openai`（大小写敏感）；缺失或不符 → `ai_config_error` |
| `PLATYPUS_AI_API_KEY` | 是 | 无 | OpenAI 兼容密钥；需为非空字符串（实现只判 `is_empty()`，不做 trim）；同时参与失败原因与错误日志的密钥脱敏 |
| `PLATYPUS_AI_MODEL` | 是 | 无 | 模型名；需为非空字符串（实现只判 `is_empty()`，不做 trim）；用于请求体与错误日志渠道标签 `ai-clean(<model>)` |
| `PLATYPUS_AI_BASE_URL` | 否 | `https://api.openai.com/v1` | 仅 `http`/`https`，禁止内联 `user:pass`；路径归一化为「去掉最后一段后补 `/v1`」，实际请求 `{base}/chat/completions`（例如配置 `http://127.0.0.1:8080/ai/v1` → 请求 `/ai/v1/chat/completions`） |
| `PLATYPUS_AI_TIMEOUT` | 否 | `120`（秒） | 正整数秒，`1..=2147483`；`--ai-timeout` 优先于该环境变量；非法值在清洗阶段记 `ai_config_error` |
| `PLATYPUS_AI_STREAMBLE` | 否 | 未设置 | **仅当值严格等于 `true`** 时使用 SSE 流式（`stream: true` 且 `Accept: text/event-stream`）；其它值均走非流式 JSON。代码只读取此变量名，`PLATYPUS_AI_STREAM` 不被识别 |

> 注意：`rust/tests/integration.rs` 的 `p2_2_openai_sse_bare_cr_eof_and_retry` 用例设置的是 `PLATYPUS_AI_STREAM`，而 `rust/src/ai/clean.rs` 读取的是 `PLATYPUS_AI_STREAMBLE`，二者不一致（见 [rust/README.md](../rust/README.md) 已知事项）。实际使用与排错请以 `PLATYPUS_AI_STREAMBLE` 为准。

## 3. 输出状态与错误日志（D6）

AI 清洗在 RRF 融合之后执行，仅把最终榜单中非空 `snippet` 的**原文字符串数组**发给模型（不发送搜索词、`rank`、分数、标题、URL 或渠道，靠数组顺序在本地一一对应），不改变排序，也不覆盖原 `snippet`。

- **成功（`ai.status="ok"`）**：在 `results[].cleaned_snippet` 写入清洗文本；`ai: { "status": "ok", "reason": null }`；`ai_error_log: null`。
- **未启用（`ai.status="disabled"`）**：未开 `--sanitized_by_ai`；`ai.reason: null`；`ai_error_log: null`。
- **跳过（`ai.status="skipped"`）**：`ai.reason` 为 `no_success` / `no_results` / `no_snippets` / `input_too_large`；`ai_error_log: null`。
- **失败（`ai.status="failed"`）**：**回退原始 `results`**（搜索成功仍退出码 0），`ai.reason` 为下列分类之一；脱敏错误写入 `$TMPDIR/platypus/ai-errors-log-<uuid>.txt`（目录不存在自动创建，文件 `0o600` + `create_new`），路径写入 `ai_error_log`；若日志目录/文件不可写则 `ai_error_log` 为 `null`，仍返回完整搜索结果。

错误日志单行格式：

```text
<UTC ISO8601 毫秒时间戳，如 2027-01-02T03:04:05.678Z> : <渠道> : <脱敏后的错误消息>
```

`<渠道>` 为 `ai-clean(<模型名>)`（模型名非空时，且会脱敏换行）或 `ai-clean`。`TMPDIR` 仅从进程环境变量读取（不经 `--env` 文件）。

## 4. 失败分类与排查

| `ai.reason` | 触发条件（代码事实） | 排查与修复 |
|---|---|---|
| `ai_config_error` | `PLATYPUS_AI_FORMAT` 缺失或不等于 `openai`；超时值非纯数字/为 0/超过计时器上限；`PLATYPUS_AI_BASE_URL` 非合法 `http(s)` URL、含内联凭据；`PLATYPUS_AI_API_KEY` 含非法请求头字符；`PLATYPUS_AI_API_KEY` 或 `PLATYPUS_AI_MODEL` 为空 | 核对 `.env`/环境变量：`PLATYPUS_AI_FORMAT=openai`、Key、Model；检查 `--ai-timeout`/`PLATYPUS_AI_TIMEOUT` 为正整数秒；核对 Base URL 不含 `user:pass`。 |
| `ai_timeout` | 整个清洗调用（含最多 2 次重试等待与流式读取）超过 `--ai-timeout` / `PLATYPUS_AI_TIMEOUT`（默认 120 秒） | 增大 `--ai-timeout`，或检查网络/AI 网关延迟；日志消息为 `AI 清洗超时 (N 秒)`。 |
| `ai_upstream_http_error` | AI 端点返回非 2xx，且重试耗尽或状态不可重试（可重试：`x-should-retry: true`，或 408/409/429/≥500；`x-should-retry: false` 会强制不重试）；3xx 因客户端禁止重定向也不会成功 | 按日志中的 `AI 上游 HTTP <状态>` 排查：401/403 检查独立 AI Key 与 Base URL；404 核对 Base URL 路径归一化规则（末段被替换为 `v1`）；429 检查限流；5xx/超时检查网关状态。 |
| `ai_upstream_error` | 响应非合法 JSON 对象；`error` 字段非空；`choices` 非数组；非流式 `message.role != "assistant"` 或 `content` 非字符串；流式出现 `event: error`、`finish_reason="error"`、`role != "assistant"`、`content` 非字符串、缺少 `[DONE]`、缺少 `finish_reason` 或缺少 `role` | 检查返回体是否为 OpenAI Chat Completions 兼容格式；流式需完整 `role`、`finish_reason`、`[DONE]`；流式错误会在日志中携带上游错误文本（已脱敏）。 |
| `ai_invalid_output` | 模型输出不是单个 JSON 字符串数组（剥离 `json` 代码围栏后仍非法）；数组长度与输入 `snippet` 数不一致；某项不是纯字符串；某项为空；某项字符数超过对应原 `snippet`；某项新增了原片段中不存在的链接；流式/非流式返回空内容 | 检查模型是否遵循 system prompt；缩短输入（`--limit` 或 `--snippet_max_chars`）；调整 `--prompt`；确认模型支持严格 JSON 输出。 |
| `ai_failed` | 重试后仍存在网络发送失败（`AI 请求失败`）、响应读取失败（`AI 响应读取失败`）、流式读取失败（`AI 流读取失败`） | 检查网络、代理、TLS 与 AI 网关可达性；查看日志中的具体错误文本。 |

补充说明：

- **重试策略**：`MAX_RETRIES=2`，即首次请求失败后最多再试 2 次（总计 3 次尝试）。等待时间优先取响应头 `retry-after-ms`，其次 `retry-after`（秒或 RFC2822 日期），否则 `min(500 × 2^attempt, 8000)` 毫秒 × `[0.75, 1.0]` 随机抖动。流式响应开始传输后不会重放请求。
- **脱敏**：写入错误日志与 `failures[].reason` 前，会替换已配置的 AI Key 与所有渠道必需 Key、URL 内联凭据、`Bearer`/`Basic` 令牌、常见敏感字段赋值、多层转义引号字段以及 `sk`/`tvly`/`pplx`/`BSA`/`ek`/`ghp`/`AIza` 前缀令牌；不会写入真实密钥。
- **Z 档（知乎、豆包）** 当前为占位实现，不进入统一执行流，也不参与 AI 清洗；`--provider zhihu`/`doubao` 会直接报错（见第 5 节）。

## 5. 提供商失败与通用排查

统一响应 JSON v2 中：

- `ok`：至少一个渠道成功为 `true`；否则 `false` 且退出码 1。
- `failures[]`：`provider`、`kind`（`request_error` / `network_error` / `timeout` / `http_error` / `invalid_json` / `upstream_error` / `invalid_response`）、`http_status`、`reason`（严格脱敏，超长时取前 160 字符并追加 `…`，即最长 161 字符；非 200 响应不会在 stdout 回显正文）。
- `skipped[]`：`provider`、`reason`（`not_configured` / `brave_date_range` / `linkup_date_range` / `date_range_unrepresentable` / `date_not_supported` / `plan_failed`）。
- `providers.<名称>`：每个被选中渠道的统计与 `status`（`ok`/`failed`/`skipped`）、`reason`、`dropped_by_reason`（如 `invalid_url`、`include_domains`、`exclude_domains`、`site_path`、`title_contains`、`missing_title`、`url_contains`、`unknown_date`、`outside_dates`、`max_per_host`）。
- `provider_origin_response_file_path`：原始响应落盘路径映射；失败的渠道（含 HTTP 错误体、`invalid_json`、`upstream_error`、`invalid_response`、`network_error`、`timeout`、`request_error`）以及成功的 JSON/MCP 渠道会落盘；`skipped` 与成功的 HTML 渠道（`bing_web`）不写文件。落盘只做不可见 Unicode 清洗、**不做凭据脱敏**，默认单文件上限 2 MiB（`PLATYPUS_ORIGIN_RESPONSE_MAX_BYTES`），超限截断并带 `_platypus_truncated: true` 等标记；读取时须当作不可信数据。
- 常见预检错误（stderr、退出 1、零请求）：
  - `--provider` 传了逗号/`all`/档位 → 提示改用 `--providers`；`--provider quark` → 「未知渠道」；`--providers` 含 `zhihu`/`doubao` → 「不支持统一搜索 DTO 模型」。
  - `platypus list` 参数位置不对（如 `platypus list --env .env`）→ 「list 仅支持 `--env <路径>`」；正确写法是 `platypus --env .env list`（`list` 必须是最后一个参数）。
  - `--provider zhihu`/`doubao` 带 `--search`/`--limit`/日期/域名等标准字段 → 「渠道 x 仅支持渠道专属参数模式，不支持统一搜索 DTO 标准字段」；即使不带标准字段，执行阶段仍报「暂未接入主程序统一执行流」。
  - 多渠道 `--providers` 携带专属参数或 `--extra-json*` → 整批预检失败（提示使用 `--provider` 单渠道）。
  - 单渠道专属参数未知/类型错误/与受保护路径冲突 → 预检报错，可用 `platypus --provider <渠道> --help` 查看可用参数。
  - 单渠道未配置必需 Key → 不是预检错误，而是 `skipped`（`reason="not_configured"`），输出 `ok=false` JSON 并退出 1。
- 环境变量读取：仅显式 `--env <文件>`（可多次，后覆盖前；文件键优先并遮蔽进程环境变量，空值同样遮蔽）或进程环境变量；不自动读取 `.env`；`TMPDIR` 只从进程环境变量读取。
