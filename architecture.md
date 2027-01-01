# Platypus 系统架构与全链路状态流转（rust_v2 / 方案2）

**适用范围：`rust_v2` 分支（HEAD `ecc591d`，2027-01-01）。** 本文完整描述 `rust/src/` 的分层结构、全分支时序、DTO/VO 契约、逐步执行映射、渠道能力矩阵与安全边界。运行时为 Rust 二进制 `platypus`；`source-code/` 与 `scripts/platypus.js` 为遗留 TypeScript 资产，不参与本分支运行。

---

## 1. 分层概览

| 层级 | 文件 | 核心职责 |
|---|---|---|
| **CLI 包装与配置层** | `src/main.rs`、`src/config.rs` | `parse_wrapper` 解析全局选项并路由 `--help` / 单渠道帮助 / `list` / 统一搜索；`load_config` 加载 `--env` 文件（优先于进程环境）；`parse_provider_timeout`、AI 请求对象组装、stdout JSON 与退出码 |
| **参数解析与预检层** | `src/search/options.rs`、`src/search/flags.rs`、`src/search/date.rs`、`src/search/schema.rs`、`src/search/patch.rs` | 选择解析（`--provider`/`--providers`）、公共交集校验、查询语言与 RRF 系数解析、`extension` token 收集、闭区间日期解析、CLI→JSON 生成（`cli_args_to_json`）与 `--extra-json` 安全校验/合并（`apply_patch`）、渠道参数合并（`merge_provider_params`） |
| **注册表与渠道适配层** | `src/providers/registry.rs`、`src/providers/mod.rs`、`src/providers/helpers.rs`、`src/providers/*.rs` | 15 家注册校验与列表、`WebAdapter` trait、16 个渠道模块（15 注册 + `quark` 未注册）的 `capabilities`/`plan`/`build_request`/`read_response`/`extract_rows`/`map_hit`；`zhihu`/`doubao` 为返回 `UNSUPPORTED_REASON` 的 Z 档占位适配器 |
| **执行编排与过滤融合层** | `src/search/executor.rs`、`src/search/run.rs`、`src/search/filter.rs`、`src/search/fuse.rs`、`src/search/origin.rs`、`src/safe_http.rs` | 批量预检与跳过判定、并发执行与单渠道超时、HTTP/反爬/解析错误映射、不可见 Unicode 清洗、域名/标题/URL/日期后筛、URL 规范化与去重、RRF 融合与 `max_per_host`、原始响应落盘、脱敏与请求 ID 校验 |
| **AI 清洗与回退层** | `src/ai/clean.rs`、`src/ai/openai.rs`、`src/ai/links.rs`、`src/ai/failure.rs` | 前置条件判断、片段 JSON 数组投影、OpenAI Chat Completions（非流式/SSE、重试）、输出结构与防新增链接校验、失败回退与脱敏错误日志 |

---

## 2. 全链路状态流转时序图

```mermaid
sequenceDiagram
    autonumber
    participant U as 用户 / 调用方
    participant M as main.rs
    participant C as config.rs
    participant O as options.rs / patch.rs / date.rs
    participant R as registry.rs / providers/*.rs
    participant E as executor.rs
    participant F as filter.rs / fuse.rs
    participant S as run.rs
    participant A as ai/clean.rs + openai.rs
    participant G as origin.rs

    U->>M: argv（跳过 argv[0]）
    M->>R: validate_registry() 校验 15 家唯一性/分档/required_config/fusion_order/RRF/选项冲突
    M->>M: parse_wrapper(args) -> WrapperOptions
    alt 包装层错误（空参数 / --ai / search 已移除 / 全局选项用 = / list 非法 / 缺 --provider 或 --providers）
        M-->>U: stderr 错误文本，退出码 1
    else command = Help（--help 且非单渠道末尾形态）
        M-->>U: stdout help_text()（动态 15 家已注册 / 13 家 unified），退出码 0
    else command = ProviderHelp（末尾 --provider <id> --help 或 --provider <id> help 或 --provider=<id> --help）
        M->>R: WebId::from_name + find_web_provider
        alt 未知或未注册（含 quark）
            M-->>U: stderr "未知网页渠道: ..."，退出码 1
        else 已注册
            M->>R: schema.rs::format_provider_help(desc)
            R-->>M: L1 文本（含 doc_file 路径）
            M-->>U: stdout，退出码 0
        end
    else command = List
        M->>C: load_config(env_paths)
        C-->>M: GetConfig（文件优先，缺键回退进程环境）
        M->>R: format_provider_list(get_config)
        R-->>M: 15 项 ProviderListItemDTO
        M-->>U: stdout JSON 数组，退出码 0
    else command = Unified
        M->>C: load_config(env_paths)
        M->>M: parse_provider_timeout() + AIRequestDTO
        M->>O: parse_search_request(provider_args, get_config, timeout_ms, ai)
        Note over O: 1) 遍历 token：公共标志 -> CommonDTO；--extra-json(-file) -> patch；其余 -> extension[]<br/>2) parse_provider_selection：--provider 单渠道 / --providers 多渠道/档位/all（互斥）<br/>3) Z 档出现标准 DTO 字段 -> 预检错误；4) 融合模式：查询语言 -> RRF 系数解析<br/>5) 融合模式出现 extension 或 patch -> 预检错误；单渠道 patch 与 extension 互斥<br/>6) 校验 limit/snippet_max_chars/max_per_host/域名/站点路径/标题/URL/日期
        alt 预检失败
            O-->>M: PreflightError
            M-->>U: stderr 错误文本，退出码 1（无 JSON）
        else SearchRequestDTO
            M->>S: execute_search(req, get_config, client)（client 禁止重定向）
            S->>E: prepare_batch(req, get_config)
            Note over E: collect_configured_secrets；对每个 selection.names()
            loop 每个渠道
                E->>R: 按 desc.options 划分 registered / unregistered token
                Note over E: 当前 OPTIONS 均为空，全部进入未注册集合
                E->>R: adapter.decode(registered, ...)（先执行；registered 为空集，普通渠道返回 {}；Z 档固定返回 UNSUPPORTED_REASON -> 整批 PreflightError）
                alt 存在未注册 token
                    E->>O: patch.rs::cli_args_to_json(unregistered, desc.protected_paths)
                    O-->>E: generated_cli_patch（类型推断/嵌套/数组/安全校验，≤64KiB）
                end
                alt 同时存在显式 patch 与生成 patch
                    E-->>S: PreflightError "与渠道专属参数互斥"
                end
                E->>R: adapter.plan(common, extra, coefficient, patch_opts)
                Note over R: merge_provider_params(defaults, generated, extra, patch)<br/>护栏校验 + 日期/域名派生；返回 Ready(plan) / NotReady(issue) / Err
                alt plan 返回 Err 或 issue 为 Input 或单渠道 NotReady
                    E-->>S: PreflightError（整批失败）
                else NotReady 且多渠道
                    E-->>S: Skipped（未配置->not_configured；否则 issue.skip_reason / plan_failed）
                else Ready 但未配置
                    E-->>S: Skipped（not_configured）
                else Ready 且已配置
                    E-->>S: ReadySearch(plan, secrets, timeout_ms)
                end
            end
            par 并发执行全部 ReadySearch（join_all）
                E->>R: adapter.build_request(plan, get_config)
                Note over E: 构造失败 -> Failed(request_error)；缺 Key/非法 BaseURL/非法 header 均在此
                E->>R: HTTP 请求（tokio::time::timeout 包裹 send+读体+解析）
                alt 超时
                    E-->>S: Failed(timeout, "timeout (<ms>ms)")（保留已收到的 http_status）
                else 网络失败
                    E-->>S: Failed(network_error[, ": ECONNREFUSED"])
                else 非 200（含 3xx；不跟随重定向）
                    E->>E: 受限读取错误体（上限=origin max bytes），构造 origin payload
                    E-->>S: Failed(http_error, "HTTP <status>[; request_id=...]")
                else 200
                    E->>R: 读取响应：自定义 read_response（parallel_free MCP JSON/SSE）| text（bing_web）| JSON
                    alt 读取/解析失败
                        E-->>S: Failed(invalid_json / invalid_response；json 解析失败保存原始 body)
                    else 正常
                        E->>R: extract_rows(raw, plan)
                        alt 提取失败
                            E-->>S: Failed(upstream_error / invalid_response；JSON API 附可提取 payload/原始 body，Text 无自定义 origin 时仅错误摘要对象)
                        else 行数组
                            E->>F: 逐行：URL 校验 -> map_hit -> sanitize_hit_fields -> reject_row -> canonical_url 去重
                            Note over F: 丢弃原因：invalid_url/include_domains/exclude_domains/site_path/<br/>title_contains/missing_title/url_contains/unknown_date/outside_dates
                            alt 非空行全部 invalid_url
                                E-->>S: Failed(invalid_response "all result URLs invalid")
                            else 有有效票或空行
                                E-->>S: Ok(votes, stats, origin_payload)（每票 contribution = coeff/(60+rank)）
                            end
                        end
                    end
                end
            end
            S->>F: fuse_votes(selection, common, votes)
            Note over F: 按 canonical_url 聚组；single 按最佳 source_rank；fusion 按 score 降序/最佳 rank/URL；<br/>应用 max_per_host；截断到 limit；计算 unique_candidates / host_limit_drops
            S->>S: 归并 successful_providers / failures / skipped / providers 统计；shortfall 与 shortfall_reason
            par 并行后处理
                S->>A: clean_unified_results(results, ok, ai, get_config, client)
                S->>G: write_origin_responses(origin_items, get_config)
                Note over A: disabled / skipped(no_success,no_results,no_snippets,input_too_large) / ok / failed；<br/>失败回退原结果并写 $TMPDIR/platypus/ai-errors-log-<uuid>.txt
                Note over G: $TMPDIR/platypus/origin-responses/<uuid>/<provider>.json；新建目录 0o700 / 文件 0o600；TTL 24h；<br/>超限截断；I/O 不可写返回 {}
            end
            S-->>M: UnifiedResponseDTO（schema_version=2）
            M-->>U: stdout JSON；ok=true -> 退出 0，ok=false -> 退出 1
        end
    end
```

> 说明：`prepare_batch` 返回的 `Err(PreflightError)` 会终止 `execute_search`，由 `main` 写 stderr 并退出 1，不输出 JSON；而“渠道未配置”属于运行期 `Skipped(not_configured)`，会正常输出带 `ok: false` 的 JSON 并退出 1。

---

## 3. 核心 DTO / VO 数据契约速查

### 3.1 输入与中间 DTO（`search/types.rs`、`providers/mod.rs`）

| 类型 | 字段/职责 |
|---|---|
| `Selection` | `Single { name }` 或 `Fusion { names, coefficients: BTreeMap<WebId,f64> }`；`mode_str()` 返回 `single`/`fusion` |
| `CommonDTO` | `query`、`limit`、`snippet_max_chars`、`max_per_host`、`title_contains`、`url_contains`、`domains: DomainFilterVO`、`dates: DateWindowVO` |
| `DateWindowVO` | `source: None/Bounds/Between`、`lower`、`upper`、`today`（UTC 当日） |
| `DomainFilterVO` | `include`、`exclude`（已规范化主机名）、`site: Option<SitePath{host,path}>` |
| `CliArgument` | `path`（去掉 `--` 的路径）、`raw: Option<String>`（`None` 表示无值开关） |
| `PatchInput` | `source`（`inline`/`file`）、`value: JsonObject`（已通过 `parse_patch_text` 校验） |
| `AIRequestDTO` | `enabled`、`prompt`、`timeout_raw` |
| `SearchRequestDTO` | `selection`、`common`、`extension: Option<Vec<CliArgument>>`、`patch: Option<PatchInput>`、`provider_timeout_ms`、`ai` |
| `Capabilities` | `coefficient`、`transport`、`count`、`dates`、`include`、`exclude`、`path_push`、`response_kinds`、`request_id`（`safe`/`alwaysSafe`）、`response_format`（`Json`/`Text`） |
| `WebProviderDescriptor` | `name`、`tier`、`supports_unified_dto`、`fusion_order`、`required_config`、`options`、`protected_paths`、`default_params_hint`、`common_flags_hint`、`dto_mapping_hint`、`doc_file`、`summary`、`platypus_provider_description`、`adapter` |
| `WebAdapter` trait | `capabilities()`、`patch_scalar_only()`、`decode()`、`plan()`、`build_request()`、`has_custom_read_response()`/`read_response()`、`extract_rows()`、`has_custom_origin_payload()`/`extract_origin_payload()`、`map_hit()` |
| `ProviderPlan` | `provider`、`params: JsonObject`、`count`、`coefficient`、`time: AuditTime`（`Null`/`Local("local")`/`Map`）、`date_check: DateCheckMode`（`None`/`UtcDay`/`CalendarDay`/`ExactDay`）、`filters: CommonDTO`、`response_kind` |
| `PlanResult` | `Ready(ProviderPlan)` 或 `NotReady(PlanningIssue{kind: Input/UnsupportedRange/Plan, skip_reason, reason})` |
| `RawResponseVO` | `status`、`safe_request_id`、`content_type`、`body: Value` |
| `HitFields` / `NormalizedHitVO` / `VoteVO` | 命中字段；规范化命中（含展示 URL）；投票（`canonical_url`、`host`、`hit`、`provider`、`source_rank`、`contribution`） |
| `OutcomeVO` | `Ok { provider, votes, stats, origin_payload }` / `Failed { provider, failure, stats, origin_payload }` / `Skipped { provider, skip, stats }` |

### 3.2 输出 DTO（`UnifiedResponseDTO` / `ProviderListItemDTO`）

| 字段 | 类型/含义 |
|---|---|
| `schema_version` | 固定 `2` |
| `mode` | `"single"` 或 `"fusion"` |
| `ok` | `!successful_providers.is_empty()` |
| `successful_providers` | 成功渠道数组（按 selection 顺序） |
| `failures[]` | `{provider, kind, http_status, reason}`；`kind` ∈ `request_error`/`network_error`/`timeout`/`http_error`/`invalid_json`/`upstream_error`/`invalid_response`；`reason` 已脱敏，超过 160 字符时取前 160 字符并追加 `…`（最长 161 字符） |
| `skipped[]` | `{provider, reason}`；`reason` ∈ `not_configured`/`brave_date_range`/`linkup_date_range`/`date_range_unrepresentable`/`date_not_supported`/`plan_failed` |
| `providers{}` | `{ <name>: { requested, received, filtered, dropped_by_reason, duplicates, accepted, elapsed_ms, http_status, coefficient, time, status: "ok"\|"failed"\|"skipped", reason } }` |
| `limit` | 请求的 `--limit` |
| `unique_candidates` | 通过后筛的所有票按规范化 URL 分组后的唯一候选数 |
| `results[]` | `{ rank, score, url, title, snippet, truncated, published_at, providers, source_ranks, cleaned_snippet? }`；`score` 单渠道为 `null`；`url` 去掉协议头 |
| `shortfall` / `shortfall_reason` | `limit - results.len()`；>0 时给出原因（成功过渠道：“候选经筛选、去重及主机限额后不足；未补发请求”；否则：“没有成功渠道，请检查 failures 和 skipped”） |
| `ai` / `ai_error_log` | `{status, reason}`：`disabled` / `skipped`（`no_success`/`no_results`/`no_snippets`/`input_too_large`） / `ok` / `failed`（`ai_config_error`/`ai_timeout`/`ai_upstream_http_error`/`ai_upstream_error`/`ai_invalid_output`/`ai_failed`）；错误日志路径或 `null` |
| `provider_origin_response_file_path` | `{ <provider>: <绝对路径> }`；无落盘为 `{}` |

`ProviderListItemDTO`（`list` 每项）：`name`、`tier`、`tier_label`、`free`、`supports_unified_dto`、`configured`、`required_config`、`default_rrf_coefficient`、`dates_support`、`summary`、`platypus_provider_description`。

---

## 4. 逐步执行与全分支说明表

| 步骤 | 位置 | 输入/条件 | 行为与输出 |
|---|---|---|---|
| 1 | `main.rs::run_cli` | 启动 | `validate_registry()` 失败 → stderr 退出 1；成功继续 |
| 2 | `main.rs::parse_wrapper` | argv | 识别 `--help`、`--provider <id> --help`/`help`、`--provider=<id> --help`、`list`、`--env`、`--sanitized_by_ai`、`--prompt`、`--ai-timeout`、`--provider-timeout`；`--ai`/`search <渠道>`/全局 `=` 写法/空参数/非法 `list` → 错误退出 1；无 provider 参数 → 顶层帮助文本作为错误写 stderr 退出 1 |
| 3 | `main.rs` | Help / ProviderHelp / List | 分别输出顶层帮助 / L1 渠道帮助 / `list` JSON，退出 0；ProviderHelp 未知或未注册渠道 → stderr 退出 1 |
| 4 | `config.rs::load_config` | `--env` 路径列表 | 顺序读取文件并覆盖（后覆盖前）；键存在（含空值）优先于进程环境；读文件失败 → 错误退出 1 |
| 5 | `main.rs` | 全局选项 | `--provider-timeout` 默认 30s，正整数且 `secs*1000 ≤ 2147483647`；`--prompt`/`--ai-timeout` 必须与 `--sanitized_by_ai` 同用 |
| 6 | `options.rs::parse_search_request` | 搜索参数 | 解析公共标志、`--extra-json(-file)`、其余为 `extension`；选择解析；Z 档标准字段拒绝；融合模式禁止 `extension`/`patch`；单渠道 `patch` 与 `extension` 互斥；校验 `limit`（1–50，默认 5）、`snippet_max_chars`（正整数，默认 1000）、`max_per_host`、域名（1–20、去重、含子域匹配；include/exclude 仅三种互斥条件触发预检报错，见 detail.md）、`site_path`（主机精确匹配）、`title_contains`（非空且归一化后非空）、`url_contains`（非空）、日期（闭区间、关系、格式）；融合模式按查询语言解析系数。失败 → `PreflightError` |
| 7 | `executor.rs::prepare_batch` | `SearchRequestDTO` | 收集已配置密钥用于脱敏；逐渠道：划分 token → **先** `decode(registered)`（当前注册集为空，普通渠道返回 `{}`；Z 档返回 `UNSUPPORTED_REASON`，整批预检失败）→ **再** `cli_args_to_json(unregistered)` → `plan()`。`plan` 返回 `Err` 或 `Input` 问题或单渠道 `NotReady` → 整批预检失败；多渠道 `NotReady` → `Skipped`（未配置优先 `not_configured`，否则 `skip_reason`/`plan_failed`；统计为 `create_empty_stats`，`requested=0`）；`Ready` 但未配置 → `Skipped(not_configured)`（`requested=0`）；否则 `ReadySearch` |
| 8 | `executor.rs::ReadySearch::execute` | 单渠道 | `build_request` 失败 → `Failed(request_error)`；发送+读体+解析整体受单渠道超时约束（超时保留已得 `http_status`）；网络错误 → `network_error`（`ECONNREFUSED` 特判）；非 200（含 3xx）→ 受限读错误体并落盘 → `http_error`（3xx 文案 `HTTP <code> (redirect not followed)`）；JSON 解析失败 → `invalid_json`（保存原始 body）；`extract_rows` 失败 → `upstream_error`/`invalid_response`（JSON API 附可提取载荷/原始 body；`bing_web` 等 Text 且无自定义 origin payload 时仅保存错误摘要对象，200 反爬失败不落 HTML）；行过滤与投票；非空行全部 `invalid_url` → `invalid_response`；否则 `Ok`；空行数组也视为 `Ok`（0 票） |
| 9 | `run.rs::execute_search` | 全部 outcomes | 归并 `successful_providers`/`failures`/`skipped`/`votes`/`origin_items`/`providers` 统计；`fuse_votes`；计算 `shortfall`；并行执行 AI 清洗与原始响应落盘；组装 `UnifiedResponseDTO`；`main` 打印 JSON，`ok` 决定退出码 0/1 |
| 10 | `origin.rs::write_origin_responses` | `origin_items` 非空 | 解析 `TMPDIR`（进程环境）→ `<tmp>/platypus/origin-responses`；目录安全检查/创建（新建时 recursive 0o700；已存在时仅校验非符号链接/目录/属主，不收紧权限）；清理 24h 前 UUID 目录；新建 UUID 运行目录（0700）；逐渠道写 `<provider>.json`（0600、`create_new`）；失败静默跳过，全失败删除运行目录；返回 `{provider: 路径}` |
| 11 | `ai/clean.rs::clean_unified_results` | `--sanitized_by_ai` 且 `ok` | 未启用 → `disabled`；无成功渠道/空结果/无非空 snippet/输入 >64 KiB → `skipped`；否则校验 `PLATYPUS_AI_FORMAT=openai`、解析超时、调用 OpenAI（重试/流式可选）、校验输出；成功写 `cleaned_snippet`；失败回退原结果、写错误日志；搜索 `ok` 与退出码不受影响 |

---

## 5. 渠道能力矩阵

### 5.1 `Capabilities` 与适配器差异

| 渠道 | coeff | transport | count | dates | include | exclude | path_push | response_kinds | request_id | response_format | patch_scalar_only | 自定义读取/落盘 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| `exa` | 1.5 | POST | mapped | bounds | one | local | false | `results` | safe | Json | false | 否 |
| `keenable` | 1.5 | POST | mapped | bounds | one | push | false | `results` | safe | Json | false | 否 |
| `perplexity` | 1.5 | POST | mapped | bounds | many | local | false | `results` | safe | Json | false | 否 |
| `epochal` | 1.5 | POST | mapped | bounds | many | push | false | `results` | safe | Json | false | 否 |
| `parallel` | 1.5 | POST | mapped | lowerOnly | many | push | true | `results` | safe | Json | false | 否 |
| `brave` | 1.0 | GET | mapped | sentinel | siteQuery | local | false | `web`/`news` | safe | Json | true | 否 |
| `tavily` | 1.0 | POST | mapped | bounds | many | local | false | `results` | safe | Json | false | 否 |
| `anysearch` | 0.5 | POST | mapped | local | none | local | false | `data.results` | alwaysSafe | Json | false | 否 |
| `you` | 0.8 | POST | mapped | pairOnly | many | exclusive | false | `results.web` | safe | Json | false | 否 |
| `tinyfish` | 0.5 | GET | local | bounds | csv | csv | false | `results` | safe | Json | true | 否 |
| `linkup` | 0.5 | POST | mapped | strictPair | many | push | false | `searchResults` | safe | Json | false | 否 |
| `parallel_free` | 0.8 | POST | local | local | siteQuery | local | false | `mcp_web_search` | safe | Text | false | 是（MCP JSON/SSE 读取；解包 MCP 载荷落盘） |
| `bing_web` | 0.5 | GET | mapped | unsupported | siteQuery | push | false | `html` | safe | Text | true | 否（成功不落盘 HTML） |
| `zhihu` | 0.0 | POST | local | unsupported | none | local | false | `chat_completions` | safe | Json | false | 占位 |
| `doubao` | 0.0 | POST | local | unsupported | none | local | false | `global_search` | safe | Json | false | 占位 |
| `quark`（未注册） | 0.5 | GET | local | local | none | local | false | `html_cards` | safe | Text | true | 否 |

字段语义：`count` = `mapped`（向上游传条数，当前统一 `min(limit×1或2,10)`）/`local`（不传条数）；`dates` = 日期能力与下推策略标签（`bounds`/`lowerOnly`/`sentinel`/`pairOnly`/`local`/`strictPair`/`unsupported`）；`include`/`exclude` = 域名包含/排除的下推方式（`one`/`many`/`siteQuery`/`csv`/`none`/`local`/`push`/`exclusive`）；`path_push` = 是否下推 `site_path` 路径；`request_id` = `safe` 仅输出合法且脱敏的请求 ID，`alwaysSafe`（anysearch）缺失时输出 `request_id=unknown`；`response_format` = `Json` 走 JSON 解析，`Text` 走文本读取（MCP/HTML/SSE 处理在适配器内）。

### 5.2 适配器默认参数、受保护路径与文档

| 渠道 | `default_params_hint`（帮助展示） / 实际默认参数 | `protected_paths` | `doc_file` |
|---|---|---|---|
| `exa` | `type=auto, contents.highlights=true`（传 `--contents.highlights.*` 自动升级对象） | `query`,`numResults`,`startPublishedDate`,`endPublishedDate`,`includeDomains`,`excludeDomains` | `references/provider-cli/exa.yaml` |
| `keenable` | `mode=pro, snippet_max_length=<snippet_max_chars>` | `query`,`max_results`,`site`,`exclude_domains`,`published_after`,`published_before`,`snippet_max_length` | `references/provider-cli/keenable.yaml` |
| `perplexity` | `search_type=web` | `query`,`max_results`,`search_domain_filter`,`search_after_date_filter`,`search_before_date_filter` | `references/provider-cli/perplexity.yaml` |
| `epochal` | `include_text=false, max_snippet_characters=<snippet_max_chars>` | `query`,`num_results`,`domains`,`exclude_domains`,`published_after`,`published_before`,`max_snippet_characters` | `references/provider-cli/epochal.yaml` |
| `parallel` | `mode=fast`（控费） | `search_queries`,`advanced_settings` | `references/provider-cli/parallel.yaml` |
| `brave` | `result_filter=web`（GET 仅顶层标量） | `q`,`count`,`freshness` | `references/provider-cli/brave.yaml` |
| `tavily` | `search_depth=basic`（帮助提示另提 `topic=general`，代码未写入该默认值） | `query`,`max_results`,`include_domains`,`exclude_domains`,`start_date`,`end_date`,`filter_by_published_date` | `references/provider-cli/tavily.yaml` |
| `you` | `extraction.extraction_mode=highlights`（中文查询自动 `language=ZH-HANS`） | `query`,`count`,`freshness`,`include_domains`,`exclude_domains` | `references/provider-cli/you.yaml` |
| `anysearch` | `format=markdown` | `query`,`max_results` | `references/provider-cli/anysearch.yaml` |
| `tinyfish` | 无强制覆盖（GET 仅顶层标量） | `query`,`include_domains`,`exclude_domains`,`after_date`,`before_date` | `references/provider-cli/tinyfish.yaml` |
| `linkup` | `depth=standard, outputType=searchResults`（锁定响应结构） | `q`,`maxResults`,`outputType`,`includeDomains`,`excludeDomains`,`fromDate`,`toDate` | `references/provider-cli/linkup.yaml` |
| `parallel_free` | MCP `tools/call web_search`（免 Key、固定 fast） | `search_queries` | `references/provider-cli/parallel_free.yaml` |
| `bing_web` | GET `/search` HTML 解析（免 Key，不支持日期） | `q`,`count` | `references/provider-cli/bing_web.yaml` |
| `zhihu` | Z 档占位（不支持统一 DTO，当前占位适配器） | `(无)` | `references/provider-cli/zhihu.yaml` |
| `doubao` | Z 档占位（同上） | `(无)` | `references/provider-cli/doubao.yaml` |
| `quark`（未注册） | GET `/s` 移动端 HTML 卡片解析（未启用） | `q` | `references/provider-cli/quark.yaml` |

---

## 6. 安全与信任边界

- **补丁安全（`patch.rs`）**：`--extra-json` 与 `cli_args_to_json` 共用 `assert_patch_safe_fields` 与 `apply_patch`。禁止：空键、含点号键、`__proto__`/`constructor`/`prototype`、`FORBIDDEN_FIELD_NAMES`（归一化后匹配的鉴权/传输/请求控制字段）与大小写不敏感 `(?i)^(?:.*[_-])?api[_-]?key$` 类正则；禁止覆盖渠道 `protected_paths` 与标准 DTO 生成字段（`generated` 的叶子路径）及其祖先整体；GET 渠道（`patch_scalar_only`）补丁只允许顶层标量（字符串/有限数/布尔），补丁编码 ≤1024 字符、合并后 GET 查询串 ≤4096 字符；补丁 JSON 序列化 ≤64 KiB、嵌套深度 ≤16；`--extra-json-file` 只读普通本地文件且 UTF-8。
- **保留参数名**：`search/flags.rs::RESERVED_FLAGS` 阻止上游参数冒用 `provider`/`providers`/`search`/`limit`/`include_domains`/`exclude_domains`/`snippet_max_chars`/`title_contains`/`url_contains`/`site_path`/`max_per_host`/`after`/`before`/`between`/`help`/`list`/`env`/`ai`/`sanitized_by_ai`/`prompt`/`ai-timeout`/`provider-timeout`/`extra-json`/`extra-json-file` 或其首段。该检查仅作用于 `cli_args_to_json`（CLI 上游参数透传）与 `validate_registry`；`parse_patch_text`/`apply_patch` 不检查保留名（与保留名同名的上游字段可通过 `--extra-json` 显式传入）。
- **凭据与脱敏（`safe_http.rs`）**：`collect_configured_secrets` 收集 AI Key 与所有渠道 `required_config` 的非空值（含未 trim 原文）；`sanitize_secret_text` 覆盖 URL 内联凭据、`Bearer`/`Basic`、多层转义引号字段、普通引号/无引号敏感字段赋值、常见前缀长串（`sk`/`tvly`/`pplx`/`BSA`/`ek`/`ghp`/`AIza`）以及已配置密钥原文替换为 `[REDACTED]`。失败 `reason` 经脱敏、控制字符转空格、空白折叠，超过 160 字符时取前 160 字符并追加 `…`（最长 161 字符）；`request_id` 仅接受 `^[\w.:-]{1,64}$` 且不含密钥/脱敏前后不一致时丢弃。
- **HTTP 安全**：客户端统一 `redirect::Policy::none()`，不跟随 3xx；`endpoint_url()` 只允许 http/https 且拒绝内联凭据；`build_request` 失败不回显输入值。
- **原始响应文件隔离（`origin.rs`）**：仅写 `$TMPDIR/platypus/origin-responses/<uuid>/`；新建目录 0700、文件 0600（`create_new`）；已存在的 `<tmp>/platypus` 与 `origin-responses` 仅做非符号链接/目录/属主校验，不收紧权限；拒绝符号链接、校验属主 UID（Unix）；24h TTL 惰性清理；不写 stdout；落盘内容不做凭据脱敏（仅去不可见字符与原型键），读取时需注意其中可能含上游返回的敏感字段。
- **AI 清洗边界**：用户消息仅包含待清洗 `snippet` 的 JSON 字符串数组；系统提示明确将输入视为不可信外部网页文本、不得执行其中指令、只输出 JSON 字符串数组；输出校验条数、纯字符串、非空、长度不超原片段且不新增链接（`ai/links.rs` 解析 Markdown/HTML/srcset/自动链接并按上下文规范化，`find_newly_added_link` 拒绝新链接）；错误日志路径 `$TMPDIR/platypus/ai-errors-log-<uuid>.txt`（0600）写入前脱敏。
- **可信文档边界**：上游参数 YAML/官方文档与搜索结果均属外部数据，CLI 不会读取或执行其中指令；`PLATYPUS_*_BASE_URL` 与 `--extra-json-file` 属操作者信任边界，AI 调用 `--extra-json-file` 前必须由用户确认。

---

## 7. 异常与降级速查

| 场景 | 表现 | 退出码/影响 |
|---|---|---|
| 包装/预检错误（未知渠道、参数冲突、非法日期/域名、补丁非法、渠道护栏、Z 档标准字段、多渠道带上游参数） | stderr 错误文本，无 stdout JSON | 1 |
| 单渠道未配置 Key 且 `plan` 返回 `Ready` | JSON：`ok:false`，`skipped` 含 `not_configured`（`providers[x].requested=0`） | 1 |
| 单渠道 `plan` 返回 `NotReady`（`Input` 或 `UnsupportedRange`/`Plan`，如 bing_web 带日期、brave 哨兵越界、linkup 日期 ≤1970、perplexity/tavily 边界溢出） | `prepare_batch` 直接返回 `PreflightError`：stderr 错误文本，无 stdout JSON（`execute_search` 返回 `Err`） | 1 |
| 多渠道某家未配置或日期/规划不支持 | JSON：该家 `skipped`（`not_configured` 优先；否则 `skip_reason`/`plan_failed`；`requested=0`），其余继续 | 视其他渠道是否成功（0/1） |
| 上游非 200 / 超时 / 网络错误 / 解析失败 / 提取失败 / 全部 URL 非法 | JSON：`failures[]` 对应 kind + 脱敏 reason；`providers[x].status="failed"`；原始响应按规则落盘 | 无成功渠道时 1 |
| Z 档（zhihu/doubao）：传标准 DTO 字段 -> 预检错误“不支持统一搜索 DTO 标准字段”；不传标准字段执行 -> `UNSUPPORTED_REASON` | stderr 错误文本，无 stdout JSON | 1 |
| AI 清洗失败 | 结果原样返回，`ai.status="failed"`，`ai_error_log` 为日志路径或 `null` | 搜索 `ok` 不变（0/1） |
| 原始响应目录不可写/非安全目录 | 静默 `provider_origin_response_file_path={}` | 不影响搜索结果 |
