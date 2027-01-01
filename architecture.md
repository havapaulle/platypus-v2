# Platypus 系统架构与全链路状态流转（Rust 版）

本文档完整描述 Platypus 统一网页搜索 CLI 的 **Rust 实现**（`rust/src/`）的分层结构、全分支状态流转时序、数据契约（DTO/VO）、逐步执行说明与渠道能力矩阵。最后更新：2027-01-02，对应 `rust` 分支 HEAD `d502132`。

相关文档：[detail.md](detail.md)（决策金标准与代码地图）、[SKILL.md](SKILL.md)（Agent 使用入口）、[rust/README.md](rust/README.md)（构建/测试/CI）、[references/providers.md](references/providers.md)、[references/ai-troubleshooting.md](references/ai-troubleshooting.md)。

> 运行时说明：二进制名为 `platypus`（`rust/src/lib.rs` 的 `CLI_COMMAND`）。`source-code/` 与 `scripts/platypus.js` 是遗留 lts TypeScript 资产，与本文描述的 Rust 实现无关。

## 1. 分层概览

| 层级 | 文件 | 核心职责 |
| :--- | :--- | :--- |
| **CLI 入口与配置层** | `main.rs`, `config.rs`, `lib.rs` | 启动期注册表自检；`parse_wrapper()` 解析全局选项并路由 `help` / `provider-help` / `list` / 统一搜索；加载 `--env` 文件与进程环境变量；输出 JSON 与设置退出码 |
| **参数解析与预检层** | `search/options.rs`, `search/flags.rs`, `search/date.rs`, `search/schema.rs`, `search/patch.rs` | 解析 `--provider` / `--providers` 选择模式、查询语言检测与 RRF 系数、公共交集参数与域名/日期校验、专属参数严格解码、`--extra-json*` 安全补丁 |
| **注册表与渠道适配层** | `providers/registry.rs`, `providers/mod.rs`, `providers/helpers.rs`, `providers/*.rs`（15 家已注册 + `quark.rs` 未注册） | 启动期注册校验、A/B/C/Z 分档管理、凭据收集与脱敏、`WebAdapter` 适配器实现（JSON API / HTML / SSE·JSON MCP / Z 档占位） |
| **执行编排与过滤融合层** | `search/run.rs`, `search/executor.rs`, `search/filter.rs`, `search/fuse.rs`, `search/origin.rs`, `search/types.rs` | 批量预检与跳过判定、并发执行与单渠道超时、三类响应读取、不可见字符清洗、交集后筛、单渠道 URL 规范化去重、多渠道 RRF 融合与 `max_per_host` 回写、原始响应临时文件落盘与 TTL 清理 |
| **AI 清洗与兜底回退层** | `ai/clean.rs`, `ai/openai.rs`, `ai/links.rs`, `ai/failure.rs`, `ai/mod.rs` | 按开关与前置条件调用 OpenAI Chat Completions（JSON 或 SSE 流式）、重试与超时、严格输出与防新增链接校验、失败脱敏落盘并回退原结果 |
| **传输与安全辅助层** | `safe_http.rs` | `request_id` 合法性校验、`x-request-id` 提取、密钥与凭据脱敏、HTTP 错误摘要格式化 |

---

## 2. 全链路状态流转时序图（Mermaid）

> 说明：图中每条消息尽量标注 **`文件:函数名`** 与流转的 DTO/VO 类型，覆盖正常、跳过、预检失败、运行时失败与 AI 回退分支。

```mermaid
sequenceDiagram
    autonumber
    participant User as 用户 / 调用方
    participant Main as main.rs (CLI入口)
    participant Config as config.rs (配置加载)
    participant Registry as providers/registry.rs (注册表)
    participant Options as search/options.rs (参数解析)
    participant Schema as schema.rs + patch.rs (专属参数与补丁)
    participant Executor as search/executor.rs (批量预检与执行)
    participant Adapter as providers/*.rs (15家适配器)
    participant Filter as search/filter.rs + date.rs (清洗与后筛)
    participant Fuse as search/fuse.rs (去重与RRF融合)
    participant AI as ai/clean.rs + openai.rs + links.rs (AI清洗)
    participant Origin as search/origin.rs (原始响应落盘)

    Note over Registry: main.rs:run_cli 首行 validate_registry() 校验15家唯一性、分档、required_config、fusion_order、RRF系数与选项冲突

    User->>Main: 启动进程 argv
    Main->>Main: parse_wrapper(args) -> WrapperOptions

    alt 包装参数非法或缺少搜索参数 (无参数 / 仅全局选项 / search已移除 / --ai已改名 / 全局选项用等号 / list带非法选项或不在末尾 / --prompt或--ai-timeout缺--sanitized_by_ai)
        Main-->>User: stderr 错误文本（无参数或仅全局选项时为 help_text()），exitCode = 1
    else command == Help (--help)
        Main-->>User: stdout 输出 help_text()，exitCode = 0
    else command == ProviderHelp (--provider <渠道> --help)
        Main->>Registry: WebId::from_name(name).and_then(find_web_provider)
        alt 未知或未注册渠道 (如 quark)
            Main-->>User: stderr「未知网页渠道: ...」，exitCode = 1
        else 已注册渠道 (含 Z 档)
            Main->>Schema: schema.rs:format_provider_help(desc) -> String
            Schema-->>Main: 渠道帮助文本
            Main-->>User: stdout，exitCode = 0
        end
    else command == List (--env <文件>... list)
        Main->>Config: config.rs:load_config(envPaths) -> GetConfig
        Main->>Registry: registry.rs:format_provider_list(getConfig) -> Vec<ProviderListItemDTO>
        Registry-->>Main: 15 家渠道结构化状态（按档位+名字排序）
        Main-->>User: stdout 输出 JSON 数组，exitCode = 0
    else command == Unified
        Main->>Config: config.rs:load_config(envPaths) -> GetConfig
        Note right of Config: --env 文件按序覆盖，文件键优先于进程环境变量，空值遮蔽
        Main->>Main: parse_provider_timeout(--provider-timeout) -> providerTimeoutMs (默认30000)
        Main->>Options: parse_search_request(provider_args, getConfig, providerTimeoutMs, AIRequestDTO)

        Options->>Options: 遍历 token：识别公共交集 / 专属 token / --extra-json*
        Options->>Options: parse_provider_selection(--provider, --providers) -> RawSelection

        alt --provider 与 --providers 同时传入，或缺失/非法
            Options-->>Main: Err(PreflightError)
            Main-->>User: stderr，exitCode = 1
        else 单渠道 --provider <渠道>
            Note right of Options: Single(name)，须为已注册渠道；传逗号/all/档位直接报错
        else 多渠道 --providers
            alt 逗号列表
                Note right of Options: 逐项校验已注册且 supports_unified_dto=true，禁重复/空项/混入 all 或档位
            else alevel / blevel / clevel
                Options->>Registry: get_web_providers_by_tier(tier) 过滤 unified
            else all
                Options->>Registry: unified_web_provider_ids() -> 13 家
            end
            Note right of Options: Selection::Fusion { names, coefficients }
        end

        alt 单渠道且 supports_unified_dto=false (Z 档 zhihu/doubao)
            Options->>Options: 检查标准 DTO 字段（--search/--limit/域名/日期等）
            alt 含任一标准字段
                Options-->>Main: Err「渠道 x 仅支持渠道专属参数模式，不支持统一搜索 DTO 标准字段」
                Main-->>User: stderr，exitCode = 1
            else 仅专属参数 / --extra-json / 空参数
                Note right of Options: query 置空，交由适配器 decode 报错
            end
        else 统一 DTO 渠道
            Options->>Options: 校验 --search 非空，否则「缺少搜索词」
        end

        opt Fusion 模式 (语言切分 RRF 系数)
            Options->>Options: detect_query_language(query)：非空白码点中汉字≥51%→zh、ASCII字母≥51%→en、否则 other
            Options->>Options: resolve_coefficients_config：zh 优先 _ZH，en 优先 _EN，回退 PLATYPUS_RRF_COEFFICIENTS
            Options->>Options: parse_coefficients -> BTreeMap<WebId, f64>（未覆盖渠道取默认系数）
        end

        alt 专属参数与补丁矩阵校验
            alt Fusion 且存在专属 token 或 --extra-json*
                Options-->>Main: Err (多渠道不支持专属参数 / 补丁仅单渠道)
            else Single 且补丁与专属 token 并存
                Options-->>Main: Err (二者互斥)
            else Single 含 --extra-json 或 --extra-json-file
                Options->>Schema: patch.rs:parse_patch_text / load_patch_file_sync -> PatchInput
            else Single 含专属 token
                Note right of Options: 保留 extension: Vec<CliArgument> 交由适配器 decode
            end
        end

        Options->>Options: 校验 limit(1-50)、snippet_max_chars、max_per_host、域名/站点互斥、title_contains(display)、url_contains、date.rs:parse_date_window -> CommonDTO
        alt 任一预检失败
            Options-->>Main: Err(PreflightError)
            Main-->>User: stderr，exitCode = 1（零请求）
        else 预检通过
            Options-->>Main: SearchRequestDTO
        end

        Main->>Main: build_http_client() (redirect=Policy::none())
        Main->>Executor: run.rs:execute_search(req, getConfig, client)
        Executor->>Executor: prepare_batch(req, getConfig) -> Result<Vec<PlannedEntry>, PreflightError>
        Executor->>Registry: collect_configured_secrets(getConfig)（AI Key + 各渠道 required_config 值）
        Note right of Executor: 清理后用于失败原因与 AI 错误日志脱敏

        loop 按 selection.names 顺序逐渠道 prepare
            Executor->>Adapter: adapter.decode(tokens, options, protected_paths, name) -> extra
            Note right of Schema: schema.rs:decode_extension_args 校验路径段/受保护路径/类型/范围/枚举/重复/互斥/父子冲突
            Executor->>Adapter: adapter.plan(common, extra, coefficient, patchOpts) -> PlanResult
            Note right of Schema: schema.rs:merge_provider_params（defaults←generated←extra←patch）与 patch.rs:apply_patch

            alt decode 或 plan 返回 PreflightError
                Executor-->>Main: Err(PreflightError) 终止整批
                Main-->>User: stderr，exitCode = 1
            else PlanResult::NotReady(issue) 且 (issue.kind==Input 或 Single 模式)
                Executor-->>Main: Err(PreflightError(issue.reason))
                Main-->>User: stderr，exitCode = 1
            else PlanResult::NotReady(issue) 且 Fusion 模式
                Note right of Executor: 产出 Skipped，reason = 未配置 Key ? not_configured : issue.skip_reason ?? plan_failed
            else PlanResult::Ready(plan) 且 !configured
                Note right of Executor: 产出 Skipped(not_configured)，不发网络请求（单渠道同样记为 skipped）
            else PlanResult::Ready(plan) 且 configured（C 档 required_config 为空恒为真）
                Executor->>Executor: PlannedEntry::Ready(ReadySearch{plan, secrets, timeoutMs})
            end
        end

        Executor-->>Main: Ok(PlannedEntry[])
        Executor->>Executor: futures_util::future::join_all：Skipped 直接产出，Ready 并发执行

        par 每个 Ready 渠道独立执行（整体包裹 tokio::time::timeout(providerTimeoutMs)）
            Executor->>Adapter: adapter.build_request(plan, getConfig) -> BuiltRequest
            alt build_request 返回 Err(String) (如 BASE_URL 非法/内联凭据/鉴权头非法)
                Executor-->>Executor: OutcomeVO::Failed(kind=request_error, reason 脱敏)
            else 请求构建成功
                Executor->>Executor: client.request(method,url).headers(...).body? send()
                alt send 错误
                    alt err.is_timeout()
                        Executor-->>Executor: Failed(kind=timeout, reason="timeout (Nms)")
                    else 连接被拒绝
                        Executor-->>Executor: Failed(kind=network_error, reason="network_error: ECONNREFUSED")
                    else 其他网络错误
                        Executor-->>Executor: Failed(kind=network_error, reason="network_error")
                    end
                else status != 200
                    Note right of Executor: 受限读取响应体（上限 origin 配置，默认 2 MiB）；stdout 摘要绝不含正文
                    Executor-->>Executor: Failed(kind=http_error, http_status, reason=HTTP N[; request_id=...])
                    Note right of Executor: 3xx 原因固定 "HTTP N (redirect not followed)"；anysearch 无 id 时补 unknown
                else status == 200
                    alt 适配器有自定义读取 (parallel_free)
                        Executor->>Adapter: read_response(response, safeReqId, plan)
                        Note right of Adapter: SSE 按行匹配 JSON-RPC id=1 终态立即返回；非 SSE 支持 JSON 或文本回退
                    else response_format == Text (bing_web / 未注册 quark)
                        Executor->>Executor: response.text() -> Value::String
                    else response_format == Json (11 家商业 API)
                        Executor->>Executor: response.text() -> serde_json::from_str
                    end
                    alt 读取/解析失败
                        Executor-->>Executor: Failed(kind=invalid_response 或 invalid_json, 记 http_status)
                    else 得到 RawResponseVO {status, safe_request_id, content_type, body}
                        Executor->>Adapter: adapter.extract_rows(raw, plan) -> Vec<Value>
                        alt extract_rows 返回 ResponseError
                            Adapter-->>Executor: upstream_error 或 invalid_response（含 detail/request_id/code）
                            Executor-->>Executor: Failed(...；成功 HTML 渠道无 origin 载荷，JSON/MCP 落原始载荷)
                        else 提取到候选行（合法空列表 [] 正常通过）
                            loop 遍历每一行 index → source_rank = index + 1
                                Executor->>Filter: 校验 URL: http/https、无 userinfo、主机非空 -> 否则 drop invalid_url
                                Executor->>Adapter: map_hit(row, snippetMaxChars) -> HitFields（内部 strip_unsafe_invisible + truncate_snippet）
                                Executor->>Filter: sanitize_hit_fields(hit)（再次清洗 title/snippet 不可见字符）
                                Executor->>Filter: reject_row(common, date_check, url, host, hit)
                                alt 命中拒绝条件 (include_domains / exclude_domains / site_path / title_contains / missing_title / url_contains / unknown_date / outside_dates)
                                    Filter-->>Executor: drop_stat(stats, reason)
                                else 通过后筛
                                    Executor->>Filter: canonical_url(url)
                                    alt 单渠道内 canonical_url 已存在
                                        Note right of Executor: stats.duplicates += 1
                                    else 新候选
                                        Note right of Executor: VoteVO {canonical_url, host, hit(url=去协议头展示), provider, source_rank, contribution=coefficient/(60+source_rank)}
                                    end
                                end
                            end
                            alt list 非空且全部行因 invalid_url 被丢弃
                                Executor-->>Executor: Failed(kind=invalid_response, "all result URLs invalid")
                            else 正常完成
                                Executor-->>Executor: Ok(OutcomeVO::Ok{votes, stats, origin_payload})
                            end
                        end
                    end
                end
            end
        end

        Executor-->>Main: Ok(OutcomeVO[])

        Main->>Main: 按 selection 顺序归并：successful_providers / failures / skipped / votes；ok = successful_providers 非空
        Main->>Fuse: fuse.rs:fuse_votes(&selection, &common, votes) -> FuseOutput
        Note right of Fuse: 按 canonical_url 分组；Fusion 按 score 降序→best.source_rank 升序→canonical_url 升序；Single 按 best.source_rank 升序且 score=null
        Note right of Fuse: 顺序应用 max_per_host（超限整组丢弃并按渠道累计 host_limit_drops），截断至 common.limit
        Fuse-->>Main: FuseOutput { results, unique_candidates, host_limit_drops }
        Main->>Filter: apply_host_limit_drops(stats, drops) -> 各渠道 ProviderStatsVO（filtered/accepted/dropped_by_reason.max_per_host）
        Main->>Main: shortfall = limit.saturating_sub(results.len()) 与 shortfall_reason

        par 并发执行 AI 清洗与原始响应落盘 (tokio::join!)
            Main->>AI: clean.rs:clean_unified_results(results, ok, aiReq, getConfig, client)
            alt !ai.enabled
                AI-->>Main: 原结果 + ai={status:"disabled", reason:null}
            else !ok / results 为空 / 无非空 snippet / 序列化输入 > 64 KiB
                AI-->>Main: 原结果 + ai={status:"skipped", reason:"no_success"|"no_results"|"no_snippets"|"input_too_large"}
            else 进入清洗
                AI->>AI: 校验 PLATYPUS_AI_FORMAT=="openai"、resolve_ai_timeout（--ai-timeout 优先于 PLATYPUS_AI_TIMEOUT，默认120秒）
                AI->>AI: openai.rs:clean_with_openai（PLATYPUS_AI_STREAMBLE=="true" 走 SSE，否则 JSON；408/409/429/5xx/网络错最多重试2次）
                AI->>AI: parse_cleaned_snippets（JSON 数组、条数一致、纯字符串非空、字数不增、links.rs:find_newly_added_link 无新增链接）
                alt 校验通过
                    AI-->>Main: 附加 cleaned_snippet + ai={status:"ok", reason:null}, ai_error_log=null
                else 配置/超时/HTTP/上游/输出校验失败
                    AI->>AI: failure.rs:write_ai_error_log（脱敏后写 $TMPDIR/platypus/ai-errors-log-<uuid>.txt，0o600）
                    AI-->>Main: 回退原 results + ai={status:"failed", reason:<分类>} + ai_error_log
                end
            end
            Main->>Origin: origin.rs:write_origin_responses(origin_items, getConfig)
            Note right of Origin: 成功 JSON/MCP 与所有失败渠道写入 $TMPDIR/platypus/origin-responses/<uuid>/<provider>.json；跳过与成功 HTML 不写
            Origin-->>Main: BTreeMap<provider, path>
        end

        Main->>Main: 组装 UnifiedResponseDTO (schema_version=2)
        Main-->>User: stdout 输出 JSON；response.ok ? exitCode=0 : exitCode=1
    end
```

---

## 3. 核心 DTO / VO 数据契约速查

| 类型 | 定义文件 | 角色与关键字段 |
| :--- | :--- | :--- |
| `WrapperOptions` | `main.rs` | 顶层包装解析结果：`command`（`Help`/`ProviderHelp(String)`/`List`/`Unified`）、`sanitized_by_ai`、`prompt`、`ai_timeout`、`provider_timeout`、`env_paths`、`provider_args` |
| `GetConfig` | `config.rs` | `Arc<dyn Fn(&str) -> Option<String> + Send + Sync>`；`--env` 文件值优先于 `std::env::var`，空值同样遮蔽 |
| `AIRequestDTO` | `search/types.rs` | `enabled`、`prompt`、`timeout_raw` |
| `SearchRequestDTO` | `search/types.rs` | `selection: Selection`、`common: CommonDTO`、`extension: Option<Vec<CliArgument>>`、`patch: Option<PatchInput>`、`provider_timeout_ms: u64`、`ai: AIRequestDTO` |
| `CommonDTO` | `search/types.rs` | `query`、`limit`、`snippet_max_chars`、`max_per_host`、`title_contains`、`url_contains`、`domains: DomainFilterVO`、`dates: DateWindowVO` |
| `Selection` | `search/types.rs` | `Single { name }` 或 `Fusion { names, coefficients: BTreeMap<WebId, f64> }`；`mode_str()` 返回 `single` / `fusion` |
| `OptionSpec` / `OptionKind` | `search/types.rs` | 专属参数 schema：`flag`、`path`、`kind`（`Text`/`Int`/`Number`/`Bool`/`Enum`/`Day`）、`many`、`switch`、`choices`、`min`、`max`、`max_items`、`max_length`、`pattern`、`pattern_hint`、`excludes`、`help`、`default_hint` |
| `Capabilities` | `search/types.rs` | 适配器能力声明：`coefficient`、`transport`、`count`、`dates`、`include`、`exclude`、`path_push`、`response_kinds`、`request_id`、`response_format`（`Json`/`Text`） |
| `WebProviderDescriptor` | `providers/mod.rs` | 渠道描述符：`name: WebId`、`tier`、`supports_unified_dto`、`fusion_order`、`required_config`、`options`、`protected_paths`、`summary`、`platypus_provider_description`、`adapter` |
| `WebAdapter` trait | `providers/mod.rs` | `capabilities()`、`patch_scalar_only()`、`decode()`、`plan()`、`build_request()`、`has_custom_read_response()`、`read_response()`、`extract_rows()`、`has_custom_origin_payload()`、`extract_origin_payload()`、`map_hit()` |
| `BuiltRequest` | `providers/mod.rs` | `method: reqwest::Method`、`url: String`、`headers: http::HeaderMap`、`body: Option<String>` |
| `ProviderPlan` | `search/types.rs` | 适配器纯规划产物：`provider`、`params: JsonObject`、`count`、`coefficient`、`time: AuditTime`、`date_check: DateCheckMode`、`filters: CommonDTO`、`response_kind` |
| `RawResponseVO` | `search/types.rs` | HTTP 200 读取后的原始载荷：`status`、`safe_request_id`、`content_type`、`body: Value` |
| `HitFields` / `NormalizedHitVO` | `search/types.rs` | 规范化命中：`title`、`snippet`、`truncated`、`published_at`；`NormalizedHitVO` 另含去协议头展示 `url` |
| `VoteVO` | `search/types.rs` | 单渠道去重后的投票：`canonical_url`、`host`、`hit`、`provider`、`source_rank`、`contribution`（`coefficient / (60 + source_rank)`） |
| `OutcomeVO` | `search/types.rs` | 渠道三态：`Ok { provider, votes, stats, origin_payload }`、`Failed { provider, failure, stats, origin_payload }`、`Skipped { provider, skip, stats }` |
| `Stats` / `ProviderStatsVO` | `search/types.rs` | `requested`、`received`、`filtered`、`dropped_by_reason: BTreeMap<String, usize>`、`duplicates`、`accepted`、`elapsed_ms`、`http_status`、`coefficient`、`time: Value`；`ProviderStatsVO` 另加 `status`（`ok`/`failed`/`skipped`）与 `reason` |
| `FailureVO` / `FailureKind` | `search/types.rs` | `provider`、`kind`（`request_error`/`network_error`/`timeout`/`http_error`/`invalid_json`/`upstream_error`/`invalid_response`）、`http_status`、`reason` |
| `SkipVO` / `SkipReason` | `search/types.rs` | `provider`、`reason`（`not_configured`/`brave_date_range`/`linkup_date_range`/`date_range_unrepresentable`/`date_not_supported`/`plan_failed`） |
| `ResultVO` | `search/types.rs` | `rank`、`score`（Fusion 数值 / Single `null`）、`url`、`title`、`snippet`、`truncated`、`published_at`、`providers: Vec<WebId>`、`source_ranks: BTreeMap<String, usize>`、可选 `cleaned_snippet`（`None` 时不序列化） |
| `AIStatusVO` | `search/types.rs` | `status`、`reason` |
| `UnifiedResponseDTO` | `search/types.rs` | 统一输出：`schema_version: 2`、`mode`、`ok`、`successful_providers`、`failures`、`skipped`、`providers: BTreeMap<String, ProviderStatsVO>`、`limit`、`unique_candidates`、`results`、`shortfall`、`shortfall_reason`、`ai`、`ai_error_log`、`provider_origin_response_file_path: BTreeMap<String, String>` |
| `ProviderListItemDTO` | `search/types.rs` | `list` 输出项：`name`、`tier`、`tier_label`、`free`、`supports_unified_dto`、`configured`、`required_config`、`default_rrf_coefficient`、`dates_support`、`summary`、`platypus_provider_description` |
| `PreflightError` / `ResponseError` | `search/types.rs` | 预检错误（终止整批、写 stderr、退出 1）与适配器响应错误（转为 `FailureVO`） |

**序列化约定**：`WebId` 与 `FailureKind` 使用 `snake_case`；`ProviderTier` 序列化为 `"A"`/`"B"`/`"C"`/`"Z"`；`SkipReason` 使用 `snake_case`；`ResultVO.cleaned_snippet` 为 `None` 时省略；其余 `Option` 字段（如 `title`、`snippet`、`published_at`、`score`、`http_status`）为 `None` 时序列化为 `null`。

---

## 4. 逐步执行与全分支说明表

| 阶段 | 文件与函数 | 输入 → 输出 DTO/VO | 分支与关键行为 |
| :--- | :--- | :--- | :--- |
| **1. 注册表启动自检** | `providers/registry.rs` `validate_registry()` | 静态 `all_descriptors()` → `Result<(), String>` | 校验 15 家渠道名唯一、`platypus_provider_description` 非空、C 档 `required_config` 必须为空而非 C 档必须非空、`fusion_order` 唯一、RRF 系数（unified 须有限且 `> 0`，非 unified 须有限且 `>= 0`）、选项 `flag` 唯一且等于 `path.join(".")`、路径段非空且不含 `__proto__`/`constructor`/`prototype`、选项不得与 `RESERVED_FLAGS` 或受保护路径冲突。失败直接写 stderr 退出 1。 |
| **2. CLI 包装解析** | `main.rs` `parse_wrapper()` | `argv[1..]` → `WrapperOptions` | 识别 `--help`（当位于参数末尾且前面恰为 `--provider <渠道>` 或 `--provider=<渠道>` 时进入渠道帮助，否则总帮助）；`list` 仅在无前置 `provider_args`、位于参数末尾且未带 `--sanitized_by_ai`/`--prompt`/`--ai-timeout`/`--provider-timeout` 时合法；`search` 给出迁移错误；`--ai`/`--ai=` 给出改名错误；全局选项禁用 `=` 写法；`--prompt`/`--ai-timeout` 必须伴随 `--sanitized_by_ai`；`--env` 可重复；其余 token 原样进入 `provider_args`。 |
| **3. 帮助与列表快捷分支** | `main.rs` `help_text()` / `schema.rs` `format_provider_help()` / `registry.rs` `format_provider_list()` | 路由结果 → stdout 文本或 JSON | `Help`：stdout 输出总帮助（含已注册数量、13 家 unified、A/B/C/Z 档名单与用法），退出 0；无参数时同一文本写 stderr，退出 1。`ProviderHelp`：校验渠道已注册（Z 档合法、`quark` 报「未知网页渠道」），由 `OptionSpec` 动态生成帮助。`List`：加载配置后输出 15 家 `ProviderListItemDTO` 数组（`configured` 只查必需环境变量 trim 后非空，不探活），退出 0。 |
| **4. 配置加载** | `config.rs` `load_config()` / `parse_env_content()` | `envPaths: &[String]` → `GetConfig` | 顺序读取 `--env` 指定文件（后覆盖前）；文件键（含空值）遮蔽进程环境变量；未给 `--env` 时仅用进程环境变量；读取失败即 `无法读取配置文件 <path>: ...`。解析规则对齐 Node `util.parseEnv`：`export ` 前缀、注释行、单/双/反引号（支持多行）、双引号转义 `\n`/`\r`/`\t`/`\"`/`\\`、未加引号时在任意 `#` 处截断。 |
| **5. 渠道选择与模式判定** | `search/options.rs` `parse_provider_selection()` | `--provider` / `--providers` → `RawSelection` | 互斥校验；`--provider` 仅 1 家已注册渠道，传逗号或 `all`/档位给出改用 `--providers` 的提示，`quark` 报「未知渠道」；`--providers` 支持 `all`（13 家 unified，按 `fusion_order` 顺序）、`alevel`/`blevel`/`clevel`（对应档位内按名字序，仅 unified）、逗号列表（≥1 家、禁重复/空项、禁与 `all`/档位混用、禁 `zhihu`/`doubao`/未注册渠道）；单成员 `--providers exa` 仍为 `Fusion` 模式。 |
| **6. RRF 系数与语言切分** | `search/options.rs` `detect_query_language()` / `resolve_coefficients_config()` / `parse_coefficients()` | `(query, GetConfig)` → `BTreeMap<WebId, f64>` | 仅 `Fusion` 触发。统计非空白字符：汉字（含扩展区）占比 `>= 51%` 判 `zh`；否则 ASCII 字母占比 `>= 51%` 判 `en`；否则 `other`。`zh` 优先 `PLATYPUS_RRF_COEFFICIENTS_ZH`，`en` 优先 `_EN`，未配置或 `other` 回退 `PLATYPUS_RRF_COEFFICIENTS`；值为 JSON 对象，键必须是 unified 已注册渠道、值必须为有限正数，否则 `PreflightError`。未覆盖渠道保留默认系数。`Single` 模式不读系数配置，执行阶段系数固定 `1.0`。 |
| **7. 专属参数与补丁预检** | `search/options.rs` `parse_search_request()` / `patch.rs` `parse_patch_text()` & `load_patch_file_sync()` | `args` → `SearchRequestDTO` | `Fusion` 模式出现任何专属 token 或 `--extra-json*` 整批拒绝；`Single` 模式专属 token 与补丁互斥。补丁文本 ≤64 KiB、单一 JSON 对象、嵌套 ≤16 层、禁重复键、禁未转义控制字符、数字必须有限、禁空字段名、禁 `__proto__`/`constructor`/`prototype`、禁含点号键、禁传输/鉴权/请求控制字段（规范化小写去 `-_` 后匹配字段黑名单与 `api_key` 正则）；补丁文件拒绝 `://`、`file:`、`/dev/`、非普通文件、非 UTF-8 与超限。 |
| **8. 公共交集参数解析** | `search/options.rs`、`search/filter.rs`、`search/date.rs` | `scalars` / `include_raws` / `exclude_raws` → `CommonDTO` | 重复标量报「重复参数」；`--include_domains`/`--exclude_domains` 可重复或传 JSON 数组（不可混用），最多 20 项，逐项经 `normalize_domain()`（IDNA→ASCII、小写、去尾点、总长 ≤253、标签合法，拒绝协议/端口/路径/通配符）并去重；域名与 `site_path` 互斥校验；`--limit` 1–50 默认 5；`--snippet_max_chars` 默认 1000、`--max_per_host` 可选，均限 `1..=9007199254740991`；`--title_contains` 经 `display()` 归一化后转小写；`--url_contains` 原文子串；`--site_path` 校验 `host/path` 并规范化；日期窗由 `parse_date_window()` 生成（`today` 默认当前 UTC 日期）。 |
| **9. 批量预检与跳过判定** | `search/executor.rs` `prepare_batch()` | `SearchRequestDTO` → `Vec<PlannedEntry>` | 逐渠道 `decode()` → `plan()`；`decode`/`plan` 返回的 `PreflightError` 以及 `NotReady(Input)`、`Single` 模式的任何 `NotReady` 都终止整批并报错；`Fusion` 模式的 `NotReady` 在未配置 Key 时打 `not_configured`，否则用 `issue.skip_reason`（缺省 `plan_failed`）。`Ready` 且未配置必需 Key → `Skipped(not_configured)`（单渠道同样如此，最终 `ok=false` 退出 1）。`Skipped` 的 `Stats` 为 `requested=0`、`coefficient` 取当前渠道系数（Single 为 1.0）、`time` 为 `null`（若来自 Ready 后缺 Key 则保留计划时间）。 |
| **10. 并发执行与 HTTP 传输** | `search/run.rs` `execute_search()` / `executor.rs` `ReadySearch::execute()` | `Vec<PlannedEntry>` → `Vec<OutcomeVO>` | `join_all` 并发；每个 `Ready` 整体受 `tokio::time::timeout(provider_timeout_ms)` 限制（默认 30 秒）。`build_request` 同步失败 → `request_error`（原因脱敏）；`send` 超时 → `timeout`，连接拒绝 → `network_error: ECONNREFUSED`，其他 → `network_error`；HTTP 客户端禁止重定向；非 200 → `http_error`，受限读取响应体作为 `origin_payload`（截断时附 `_platypus_truncated: true`），`reason` 由 `format_http_error()` 生成（3xx → `HTTP N (redirect not followed)`；有 `x-request-id` → `HTTP N; request_id=...`；`anysearch` 的 `alwaysSafe` 无 id 时补 `request_id=unknown`）。 |
| **11. 三类适配器响应解析** | `providers/*.rs` `read_response()` / `extract_rows()` | `reqwest::Response` → `RawResponseVO` → `Vec<Value>` | **① JSON API（11 家）**：`response.text()` 后 `serde_json` 解析；`extract_results_array` 要求根为对象，`error` 非空即 `upstream_error`，缺 `results` 数组为 `invalid_response`；`anysearch` 额外校验 `code == 0`，`parallel` 校验 `type == "error"`，`brave` 按 `web`/`news` 区块并归一化空信封，`you` 取 `results.web`。**② HTML（`bing_web`；`quark` 未注册）**：`response.text()` 后用 `scraper`（html5ever）解析文档；Bing 检测挑战 DOM/文本、解析 `li.b_algo`、严格 Base64URL+UTF-8 解码 `/ck/a`、识别空结果页；Quark 检测拦截节点、`rgv587_flag` 注释、可执行脚本 punish 特征与 interstitial 标题，提取 `script[type="application/json"]` 中 `initialData` 卡片。**③ MCP（`parallel_free`）**：`text/event-stream` 按行匹配 `jsonrpc:"2.0"`、`id=1`、无 `method` 的终态消息后立即结束流；非 SSE 按 `application/json` 或文本回退解析；`extract_rows` 依次解析 `structuredContent` 与 `content[].text` 中的 JSON 对象，`error` 非空或 `result.isError=true` → `upstream_error`。 |
| **12. 清洗、后筛与单渠道去重** | `search/executor.rs` / `search/filter.rs` | `Vec<Value>` → `Vec<VoteVO>` + `Stats` | 行必须是对象（否则按空对象处理）；`url` 取字符串 trim 后校验 `http`/`https`、无内联凭据、主机去尾点后非空，否则 `drop_stat("invalid_url")`；`map_hit(row, snippet_max_chars)` 内部清洗并截断 snippet；`sanitize_hit_fields` 再清洗 title/snippet；`reject_row` 顺序执行 `include_domains` → `exclude_domains` → `site_path` → `title_contains`（无标题记 `missing_title`）→ `url_contains` → 日期复核（`utcDay`/`calendarDay`/`exactDay`，无可靠日期记 `unknown_date`，越界记 `outside_dates`）；`canonical_url` 做单渠道去重（重复记 `duplicates`）；生成 `VoteVO`，`source_rank` 取原始行号（从 1 起，不受前面丢弃影响），`contribution = coefficient / (60 + source_rank)`。若列表非空且全部因 `invalid_url` 丢弃 → 整渠道 `invalid_response("all result URLs invalid")`。 |
| **13. 融合排序与主机限额** | `search/fuse.rs` `fuse_votes()` / `filter.rs` `apply_host_limit_drops()` | `Vec<VoteVO>` → `FuseOutput` → `ProviderStatsVO` | 按 `canonical_url` 分组；`unique_candidates = 分组数`；每组 `score = 组内 contribution 求和`，`best` 取 `source_rank` 最小者（同值取先出现者）。`Fusion` 排序：`score desc → best.source_rank asc → best.canonical_url asc`；`Single` 排序：`best.source_rank asc` 且 `score = null`。按序应用 `max_per_host`：以 `best.host` 计数，超限整组丢弃并给组内每个投票的 provider 记 1 次 `host_limit_drops`；未超限则保留并生成 `ResultVO`（`published_at` 取 `best` 值，缺失时取组内首个非空；`providers` 按投票顺序；`source_ranks` 为 provider→rank 映射）；达到 `limit` 提前停止。之后把 `host_limit_drops` 回写到各渠道 `Stats`：`filtered += drops`、`accepted -= drops`（饱和）、`dropped_by_reason.max_per_host += drops`。 |
| **14. AI 清洗与失败回退** | `ai/clean.rs` / `openai.rs` / `links.rs` / `failure.rs` | `Vec<ResultVO>` → `CleanUnifiedOutput` | 未启用 → `disabled`；`!ok` → `skipped/no_success`；空结果 → `skipped/no_results`；无非空 snippet → `skipped/no_snippets`；输入 JSON 字节数 > 64 KiB → `skipped/input_too_large`。进入清洗后校验 `PLATYPUS_AI_FORMAT=openai`、超时（`--ai-timeout` 优先，其次 `PLATYPUS_AI_TIMEOUT`，默认 120 秒）、`PLATYPUS_AI_API_KEY` 与 `PLATYPUS_AI_MODEL`、`PLATYPUS_AI_BASE_URL`；仅发送 snippet 字符串 JSON 数组。OpenAI 客户端对网络错误与可重试状态（`x-should-retry` 优先，否则 408/409/429/≥500）最多重试 2 次（总计 3 次尝试）；流式需完整 `role=assistant`、`finish_reason`、`[DONE]`。输出校验失败或任何异常：回退原结果、`ai.status=failed`、`reason` 为分类名，脱敏日志写入 `$TMPDIR/platypus/ai-errors-log-<uuid>.txt`（不可写则 `ai_error_log=null`）。 |
| **15. 原始响应落盘与结果输出** | `search/origin.rs` `write_origin_responses()` / `main.rs` | `OriginWriteItem[]` → `provider_origin_response_file_path` → stdout / stderr + exitCode | 与 AI 清洗并发写入 `$TMPDIR/platypus/origin-responses/<uuid>/<provider>.json`：只做不可见 Unicode 清洗（不做凭据脱敏），单文件默认上限 2 MiB（`PLATYPUS_ORIGIN_RESPONSE_MAX_BYTES`），超限按字符上限逐步收缩并附 `_platypus_truncated`/`_platypus_original_bytes`/`_platypus_max_bytes` 标记；目录 `0o700`、文件 `0o600`+`create_new`、unix 校验属主 UID 与拒绝符号链接；写入前清理超过 24 小时的 uuid 目录；I/O 失败静默返回 `{}`。最终 stdout 输出 `UnifiedResponseDTO` JSON（`ok=false` 退出 1），`PreflightError` 时 stderr 输出错误文本且不输出 JSON，退出 1。 |

---

## 5. 15 家已注册适配器能力矩阵（含未注册 `quark` 对照）

| 分档 | 渠道 | 传输 / 协议 | 默认 RRF | `dates` 能力 | `include` / `exclude` 下推 | `count` | 响应读取 |
| :---: | :--- | :--- | :---: | :--- | :--- | :---: | :--- |
| **A** | `exa` | POST JSON API（`x-api-key`） | 1.5 | `bounds`（UTC 毫秒，双边闭区间） | `one` / `local` | `mapped` | `response.text()` + JSON |
| **A** | `keenable` | POST JSON API（`X-API-Key` + `X-Keenable-Title: Platypus`） | 1.5 | `bounds`（`YYYY-MM-DD` 双边） | `one` / `push` | `mapped` | `response.text()` + JSON |
| **A** | `perplexity` | POST JSON API（Bearer） | 1.5 | `bounds`（`MM/DD/YYYY`，上界 `U+1` 日） | `many` / `local` | `mapped` | `response.text()` + JSON |
| **A** | `epochal` | POST JSON API（`x-api-key`） | 1.5 | `bounds`（UTC 秒，双边） | `many` / `push` | `mapped` | `response.text()` + JSON |
| **A** | `parallel` | POST JSON API（`x-api-key`） | 1.5 | `lowerOnly`（下界下推，上界本地 `calendarDay`） | `many`（+`path_push`）/ `push` | `mapped` | `response.text()` + JSON |
| **B** | `brave` | GET JSON API（`X-Subscription-Token`） | 1.0 | `sentinel`（`1970-01-01`/今天 UTC 哨兵） | `siteQuery`（≤400 字符）/ `local` | `mapped` | `response.text()` + JSON |
| **B** | `tavily` | POST JSON API（Bearer） | 1.0 | `bounds`（`L-1` / `U+1` 排他） | `many` / `local` | `mapped` | `response.text()` + JSON |
| **B** | `you` | POST JSON API（`X-API-Key`） | 0.8 | `pairOnly`（双边下推，单边本地 `calendarDay`） | `many` / `exclusive` | `mapped` | `response.text()` + JSON |
| **B** | `anysearch` | POST JSON API（Bearer） | 0.5 | `local`（`utcDay`） | `none` / `local` | `mapped` | `response.text()` + JSON |
| **B** | `tinyfish` | GET JSON API（`X-API-Key`） | 0.5 | `bounds`（`after_date`/`before_date`） | `csv` / `csv`（合计 ≤1000） | `local` | `response.text()` + JSON |
| **B** | `linkup` | POST JSON API（Bearer） | 0.5 | `strictPair`（须 `> 1970-01-01`；同日 `toDate` + `exactDay`） | `many` / `push` | `mapped` | `response.text()` + JSON |
| **C** | `parallel_free` | POST MCP（JSON-RPC `tools/call web_search`） | 0.8 | `local`（`calendarDay`） | `siteQuery`（1–3 域）/ `local` | `local` | 自定义 `read_response`（SSE/JSON/文本） |
| **C** | `bing_web` | GET HTML（`scraper`/html5ever） | 0.5 | `unsupported`（单家预检报错 / 多家跳过） | `siteQuery` / `push`（`-site:`，≤400） | `mapped` | `response.text()` + DOM |
| **Z** | `zhihu` | POST JSON（占位，未接入） | 0.0 | `unsupported` | `none` / `local` | `local` | `decode`/`plan`/`build_request`/`extract_rows` 返回 `UNSUPPORTED_REASON`（`capabilities` 正常、`map_hit` 返回空字段） |
| **Z** | `doubao` | POST JSON（占位，未接入） | 0.0 | `unsupported` | `none` / `local` | `local` | `decode`/`plan`/`build_request`/`extract_rows` 返回 `UNSUPPORTED_REASON`（`capabilities` 正常、`map_hit` 返回空字段） |
| — | `quark`（**未注册**） | GET HTML（`scraper`） | 0.5 | `local`（`utcDay`） | `none` / `local` | `local` | `response.text()` + 卡片 JSON 提取 |

补充：`request_id` 能力除 `anysearch` 为 `alwaysSafe` 外均为 `safe`；`response_kinds` 分别为 `results`（exa/keenable/perplexity/epochal/parallel/tavily/tinyfish 共 7 家）、`searchResults`（linkup）、`web`/`news`（brave）、`data.results`（anysearch）、`results.web`（you）、`mcp_web_search`（parallel_free）、`html`（bing_web）、`html_cards`（quark）、`chat_completions`（zhihu）、`global_search`（doubao）。`patch_scalar_only` 为真（`--extra-json` 仅接受顶层标量 + GET 查询串长度限制）的渠道是 `brave`、`tinyfish`、`bing_web` 与未注册的 `quark`。Z 档 `zhihu`/`doubao` 的 `capabilities()` 正常返回声明值，`map_hit()` 返回全空 `HitFields`，`patch_scalar_only()` 为默认 `false`，`extract_origin_payload()` 为默认 `None`；仅 `decode`/`plan`/`build_request`/`extract_rows` 返回 `UNSUPPORTED_REASON` 错误。

---

## 6. 关键算法细则

### 6.1 候选条数计算

`filter.rs:compute_candidate_count(common, has_local_time)`：`limit × multiplier` 后与 `10` 取最小；`multiplier = 2` 当存在任一筛选（`has_local_time`、`title_contains`、`url_contains`、`site_path`、`max_per_host`、非空 `include` 或 `exclude`），否则 `1`。各渠道传入的 `has_local_time`：`parallel`（有上界）、`anysearch`（有日期）、`you`（单边日期）、`linkup`（同日）、`parallel_free`（有日期）、未注册的 `quark`（有日期），其余为 `false`。`count` 写入 `stats.requested`，并由 `plan()` 用于生成上游条数参数（`exa`、`keenable`、`perplexity`、`epochal`、`parallel`、`brave`、`tavily`、`anysearch`、`you`、`linkup` 与 `bing_web`；`tinyfish`、`parallel_free` 与未注册的 `quark` 不传条数）；最终结果由融合阶段按 `limit` 截断。

### 6.2 不可见 Unicode 清洗（D6）

`filter.rs:strip_unsafe_invisible` 删除的码点：`U+0000–U+0008`、`U+000B`、`U+000C`、`U+000E–U+001F`、`U+007F–U+009F`、`U+00AD`、`U+200B`、`U+202A–U+202E`、`U+2060`、`U+2066–U+2069`、`U+FEFF`、`U+E0000–U+E007F`；保留 `\t`（`U+0009`）、`\n`（`U+000A`）、`\r`（`U+000D`）、`U+200C`、`U+200D`、`U+200E`、`U+200F`、`U+FE0F`。清洗发生在 `map_hit` 内 `truncate_snippet`（按 Unicode 标量字符截断）之前、`sanitize_hit_fields` 以及 `display()`（HTML 实体解码 → 清洗 → NFC → 空白折叠）中；`--title_contains` 也在 `display()` 后转小写。原始响应落盘（`search/origin.rs`）与 `search/filter.rs` 使用 `strip_unsafe_invisible`（落盘对 JSON 字符串与键递归清洗，深度 ≥32 时替换为 `"[depth_truncated]"`，并跳过 `__proto__`/`constructor`/`prototype` 键）；AI 错误日志（`ai/failure.rs`）不做不可见字符清洗，只做密钥/字段脱敏、把换行替换为空格并 `trim`。

### 6.3 日期闭区间与本地复核

- `valid_day()` 要求 `YYYY-MM-DD`、非 `0000` 开头、年份 `1..=9999`、真实日历日期；`between` 必须恰好两段且 `S <= E`；`after` 与 `before` 不可与 `between` 混用；`after > before` 报错。
- `utc_day()` 仅接受带时区（`Z` 或 `±HH:MM`/`±HHMM`，可缺秒）的 ISO 8601 时间并换算为 UTC 日期；`calendar_day()` 依次尝试 `utc_day()`、纯 `YYYY-MM-DD`、无时区本地 ISO（取前 10 位）。
- `reject_row()` 的日期复核：`date_check == None` 时不做本地日期过滤（日期已下推或上游保证）；`UtcDay` 用 `utc_day`；`CalendarDay` 用 `calendar_day`；`ExactDay` 要求 `calendar_day == lower`（单日）。`lower`/`upper` 均为闭区间比较（字符串字典序即日期序），缺失日期记 `unknown_date`，越界记 `outside_dates`。

### 6.4 规范化去重 Key 与展示 URL

`canonical_url(url)` 输出 `host[port]path[?query][#fragment]`（不含协议）：

- `host`：去尾部 `.`；非默认端口才保留（`url` crate 对默认端口返回 `None`）；保留 `www.` 与子域。
- `path`：去除尾部 `/`（根路径变空串），保留大小写。
- `fragment`：仅当以 `!` 或 `/` 开头时保留（如 `#!`、`#/`），普通锚点丢弃。
- `query`：若任一参数名匹配签名正则 `(?i)signature|^(?:sig|token|policy|expires|auth|x-amz-.+|x-goog-.+)$`，则保留原始查询串不排序、不过滤；否则按 `&` 拆分，剔除空项与跟踪参数（`utm_.*`、`gclid`、`fbclid`、`spm`、`spm_id_from`、`from_spmid`、`vd_source`、`msclkid`、`twclid`、`ttclid`、`yclid`、`li_fat_id`、`igshid`、`gclsrc`、`dclid`、`wbraid`、`gbraid`、`mc_cid`、`mc_eid`、`mkt_tok`、`srsltid`、`ef_id`、`s_kwcid`、`ref_src`、`ref_url`、`hsCtaTracking`、`__hsfp`、`__hssc`、`__hstc`、`_ga`、`_gl`，大小写不敏感），剩余项按解码后的参数名排序，保留原始编码对。
- `format_display_url(url)`：仅去掉开头的 `https://` 或 `http://`，其余（含未剔除的跟踪参数与顺序）原样保留，作为 `ResultVO.url`。

### 6.5 失败原因格式与脱敏

- 失败原因并非全部走同一函数：`executor.rs:sanitize_reason` 仅用于 `request_error` 的构建/鉴权错误消息与 `invalid_response` 的 `detail`——先经 `sanitize_secret_text`（替换已配置的 AI Key 与所有渠道必需 Key 值、URL 内联凭据、`Bearer`/`Basic` 令牌、敏感字段赋值、多层转义引号字段、`sk`/`tvly`/`pplx`/`BSA`/`ek`/`ghp`/`AIza` 前缀令牌），再把 C0 控制符与 `0x7F` 替换为空格、空白折叠，超过 160 字符取前 160 字符并追加 `…`（最长 161 字符）。`http_error` 原因由 `safe_http.rs:format_http_error` 生成；`invalid_json`、响应读体失败、超时（`timeout (<ms>ms)`）与网络错误（`network_error` / `network_error: ECONNREFUSED`）使用固定模板；`request_id` 统一经 `sanitize_request_id` / `extract_header_request_id` 校验（合法格式 `^[\w.:-]{1,64}$` 且不含已配置密钥，`alwaysSafe` 缺失时补 `unknown`），适配器响应体自带的 `request_id` 在 `fail_from_response_error` 中同样先过 `sanitize_request_id`。
- 原因模板：`request_error: <detail>` / `request_error`；`network_error: ECONNREFUSED` / `network_error`；`timeout (<ms>ms)`；`HTTP <status> ...`；`invalid_json[; request_id=...]`；`invalid_response[: <detail>][; request_id=...]`；`upstream_error[ (code=<n>)][; request_id=...]`。`request_id` 取自响应头 `x-request-id` 或适配器响应体，须匹配 `^[\w.:-]{1,64}$` 且不含已配置密钥；`anysearch`（`alwaysSafe`）在缺失时输出 `request_id=unknown`。
- 失败落盘载荷：非 200 时为 `{ "provider", "http_status", "content_type", "body" }`（响应体超过落盘上限时 `body` 为截断文本并加 `_platypus_truncated: true`）；`invalid_json` 时为 `{ "provider", "http_status", "content_type", "error_kind": "invalid_json", "body": <原始文本> }`；上游/响应解析失败时优先适配器 `extract_origin_payload`，否则原始响应体（成功 HTML 渠道与无载荷时退回 `{ "provider", "http_status", "error_kind", "reason" }`）。

### 6.6 原始响应落盘

- 路径：`$TMPDIR/platypus/origin-responses/<uuid>/<provider>.json`；`TMPDIR` 仅读进程环境变量（trim 后非空），否则使用系统临时目录。
- 权限与安全：目录 `0o700`、文件 `0o600` + `create_new`；Unix 下校验目录属主等于当前 euid、拒绝符号链接；不安全或不可写时静默返回 `{}`；每次写入前清理基目录下名字为 UUID、mtime 超过 24 小时的普通目录。
- 写入对象：所有 `Ok` 且带 `origin_payload` 的渠道（11 家商业 JSON 渠道的完整上游 JSON、`parallel_free` 解包后的业务载荷；成功 HTML `bing_web` 不写）；所有 `Failed` 渠道（HTTP 错误体、`invalid_json` 原始文本、上游/响应解析失败载荷、以及网络错误/超时/请求构建失败时的合成失败对象）；`Skipped` 渠道不写。
- 大小限制：默认 `2 * 1024 * 1024` 字节，`PLATYPUS_ORIGIN_RESPONSE_MAX_BYTES` 仅在 trim 后为纯数字且解析值 ≥1 时覆盖。超限时依次尝试把字符串截断到 `8192/2048/512/128/32` 字符并写入 `_platypus_truncated: true`、`_platypus_original_bytes`、`_platypus_max_bytes`（非对象载荷放入 `data`）；仍超限则生成 `preview` 信封或最小截断标记。落盘内容不做凭据脱敏，读取时须按不可信数据处理。

### 6.7 AI 清洗

- 输入：仅最终 `results` 中非空 `snippet`（trim 后非空）原样组成的 JSON 字符串数组；序列化后字节数 `> 64 * 1024` 则 `skipped/input_too_large`。
- 请求：`POST {base}/chat/completions`；`PLATYPUS_AI_BASE_URL` 路径归一化规则为「取路径段、去掉最后一段、追加 `v1`、清空 query/fragment」；请求头 `content-type: application/json`、`accept: text/event-stream`（流式）或 `application/json`、`authorization: Bearer <key>`；请求体 `{ model, messages: [system, user], stream }`。
- 重试：`MAX_RETRIES = 2`（最多 3 次尝试）；`should_retry` 先看 `x-should-retry`（`true`/`false`），其次 `408`/`409`/`429`/`>=500`；重试等待优先 `retry-after-ms`、其次 `retry-after`（秒或 RFC2822 日期）、否则 `min(500 × 2^attempt, 8000) ms × [0.75, 1.0]` 抖动。流式在响应开始后不重放。
- 输出校验：剥离 Markdown 的 json 代码围栏（三个反引号包裹的 `json` 块）→ JSON 数组 → 条数一致 → 每项为纯字符串、trim 后非空 → 字符数不超过对应原 `snippet` → `find_newly_added_link(orig, cleaned)` 为空。任一失败记 `ai_invalid_output`。
- 链接守卫（`ai/links.rs`）：用 `pulldown-cmark` 解析 Markdown 链接/图片/引用定义（代码块内的引用定义不进入白名单）、解析 HTML 属性（`href`/`src`/`action`/`cite`/`formaction`/`poster`）与 `srcset`、识别自动链接与裸 URL；分别以 https 与 http 两个固定基准按 WHATWG URL 归一化并做 HTML 实体解码比对，检测清洗后是否出现原文不存在的目标链接或目标被改写。
- 错误日志：`$TMPDIR/platypus/ai-errors-log-<uuid>.txt`，`0o600`+`create_new`，单行 `<UTC ISO8601 毫秒> : <渠道> : <脱敏消息>`；渠道为 `ai-clean` 或 `ai-clean(<脱敏后的模型名>)`；目录创建失败或写入失败返回 `null`。

---

## 7. 输出、退出码与错误通道

| 场景 | stdout | stderr | 退出码 |
| :--- | :--- | :--- | :--- |
| `--help` / `--provider <渠道> --help` / `--env ... list` | 帮助或 JSON 数组 | 空 | 0 |
| 无参数，或仅有全局包装选项（解析后 `provider_args` 为空且路由为 `Unified`） | 空 | `help_text()` | 1 |
| 参数/预检错误、未知渠道、`list` 非法参数、`provider-help` 未知渠道 | 空 | 错误文本 | 1 |
| 统一搜索且 `ok=true`（即使有部分 `failures`/`skipped`，或 AI 清洗失败） | `UnifiedResponseDTO` JSON | 空 | 0 |
| 统一搜索且 `ok=false`（全部失败/跳过/未配置） | `UnifiedResponseDTO` JSON | 空 | 1 |
| Z 档占位错误或适配器 `decode`/`plan` 返回 `PreflightError` | 空 | 错误文本 | 1 |

> 注：Z 档 `zhihu`/`doubao` 的 `decode()` 直接返回 `PreflightError(UNSUPPORTED_REASON)`，因此在 `prepare_batch` 阶段终止整批：stdout 为空、stderr 输出「渠道 x 仅支持渠道专属参数模式，不支持统一搜索 DTO 模型（关键字/域名/时间等标准字段），暂未接入主程序统一执行流」、退出码 1。单渠道未配置 Key 属于 `Skipped(not_configured)` 而非预检错误，此时会输出 `ok=false` 的 JSON 并退出 1。
