# Platypus 系统架构与全链路状态流转

本文档完整描述 Platypus 统一网页搜索 CLI（`source-code/src`）的分层结构、全分支状态流转时序、数据契约（DTO/VO）与逐步说明。

## 1. 分层概览

| 层级 | 目录 / 文件 | 核心职责 |
| :--- | :--- | :--- |
| **CLI 入口与配置层** | `src/index.ts`, `src/command.ts`, `src/config.ts` | 解析顶层包装参数、路由 `help`/`provider-help`/`list`/统一搜索、加载 `--env` 文件与环境变量、格式化输出与设置退出码 |
| **参数解析与预检层** | `src/search/options.ts`, `src/search/flags.ts`, `src/search/date.ts`, `src/search/schema.ts`, `src/search/patch.ts` | 解析 `--provider` 选择模式、查询语言检测与 RRF 系数解析、公共交集参数与域名/日期校验、专属参数解码与 `--extra-json` 安全补丁 |
| **注册表与渠道适配层** | `src/providers/registry.ts`, `src/providers/helpers.ts`, `src/providers/safe-http.ts`, `src/providers/*.ts` (14 家) | 启动期注册校验、A/B/C 分档管理、凭据收集与脱敏、14 家适配器（JSON API / HTML / SSE MCP）的 `decode`/`plan`/`buildRequest`/`readResponse`/`extractRows`/`mapHit` |
| **执行编排与过滤融合层** | `src/search/run.ts`, `src/search/executor.ts`, `src/search/filter.ts`, `src/search/fuse.ts`, `src/search/origin.ts`, `src/search/types.ts` | 批量预检与跳过判定、并发执行与单渠道超时、HTTP/反爬错误处理、不可见字符清洗、交集后筛、单渠道 URL 标准化去重、多渠道 RRF 融合与 `max_per_host` 限额回写、原始响应临时文件落盘与过期清理 |
| **AI 清洗与兜底回退层** | `src/ai/clean.ts`, `src/ai/client/openai.ts`, `src/ai/client/sse.ts`, `src/ai/links.ts`, `src/ai/failure.ts` | 按开关与前置条件决定是否调用 OpenAI（JSON 或 SSE 流式）、严格输出与防新增链接校验、失败脱敏落盘并回退原结果 |

---

## 2. 全链路状态流转时序图（Mermaid）

> 说明：图中每条消息均标注 **`文件:函数名`** 与流转的 **DTO/VO 类型**，完整覆盖所有正常、跳过、预检失败、运行时失败与 AI 回退分支。

```mermaid
sequenceDiagram
    autonumber
    participant User as 用户 / 调用方
    participant CLI as index.ts (CLI入口)
    participant Config as config.ts (配置加载)
    participant Registry as providers/registry.ts (注册表)
    participant Options as search/options.ts (参数解析)
    participant Schema as schema.ts / patch.ts (专属与补丁)
    participant Service as search/run.ts (搜索编排)
    participant Executor as search/executor.ts (批量预检与执行)
    participant Adapter as providers/*.ts (14家适配器)
    participant Filter as search/filter.ts (清洗与后筛)
    participant Fuse as search/fuse.ts (去重与RRF融合)
    participant AI as ai/clean.ts + openai.ts + sse.ts (AI清洗)

    Note over Registry: 模块加载期 registry.ts:validateRegistry() 校验14家渠道唯一性、分档、requiredConfig、fusionOrder、RRF系数与选项冲突

    User->>CLI: 启动进程 argv (string[])
    CLI->>CLI: index.ts:parseWrapper(args) -> WrapperOptions

    alt 包装参数非法 (空参数 / search已移除 / --ai已改名 / 全局选项用等号 / list带非法选项 / --prompt或--ai-timeout缺--sanitized_by_ai)
        CLI-->>User: main().catch 写 stderr 错误文本，process.exitCode = 1
    else command === 'help'
        CLI-->>User: stdout 输出 HELP_TEXT，exitCode = 0
    else command === 'provider-help'
        CLI->>Registry: registry.ts:isWebProvider(name) / getWebProvider(name)
        alt 未知渠道名
            CLI-->>User: 抛 Error -> stderr，process.exitCode = 1
        else 合法渠道
            CLI->>Schema: schema.ts:formatProviderHelp(AnyWebProviderDescriptor)
            Schema-->>CLI: 渠道帮助文本 (string)
            CLI-->>User: stdout 输出渠道帮助，exitCode = 0
        end
    else command === 'list' 或 'unified'
        CLI->>Config: config.ts:loadConfig(envPaths) -> GetConfig
        Note right of Config: --env 文件按序覆盖，再回退 process.env

        alt command === 'list'
            CLI->>Registry: registry.ts:formatProviderList(getConfig) -> ProviderListItemDTO[]
            Registry-->>CLI: 14家渠道结构化状态列表
            CLI-->>User: stdout 输出 JSON，exitCode = 0
        else command === 'unified'
            CLI->>CLI: index.ts:parseProviderTimeout(raw) -> providerTimeoutMs (默认30000ms)
            CLI->>Options: options.ts:parseSearchRequest(providerArgs, getConfig, {providerTimeoutMs, ai: AIRequestDTO})

            Options->>Options: options.ts:parseProviderSelection(raw) -> RawProviderSelection
            alt 单渠道 (--provider exa)
                Note right of Options: mode='single', names=[WebId]
            else 逗号多渠道 (--provider exa,tavily)
                Note right of Options: mode='fusion', names=[...WebId] (禁重复/空项/混用all或档位)
            else 档位选择 (--provider alevel / blevel / clevel)
                Options->>Registry: registry.ts:getWebProvidersByTier('A'|'B'|'C')
                Note right of Options: mode='fusion', 展开对应分档全部渠道
            else 全渠道 (--provider all)
                Note right of Options: mode='fusion', names=WEB_PROVIDER_IDS (14家)
            else 缺少或非法 --provider / 缺少 --search
                Options-->>CLI: 抛 PreflightError
                CLI-->>User: stderr 输出预检错误，process.exitCode = 1
            end

            opt selection.mode === 'fusion' (系数语言切分)
                Options->>Options: options.ts:detectQueryLanguage(query) -> 'zh' | 'en' | 'other' (51%非空白Unicode码点阈值)
                Options->>Options: options.ts:resolveCoefficientsConfig(config, queryLang)
                Note right of Options: zh优先 _ZH，en优先 _EN，未设或other回退 PLATYPUS_RRF_COEFFICIENTS，最后回退 DEFAULT_RRF_COEFFICIENTS
                Options->>Options: options.ts:parseCoefficients(config, queryLang) -> Map<WebId, number>
            end

            alt 专属参数与 extra-json 分支校验
                alt fusion模式传入专属参数或 --extra-json / --extra-json-file
                    Options-->>CLI: 抛 PreflightError (多渠道仅允许公共交集参数)
                    CLI-->>User: stderr，process.exitCode = 1
                else single模式同时传专属参数与 --extra-json / --extra-json-file
                    Options-->>CLI: 抛 PreflightError (二者互斥)
                    CLI-->>User: stderr，process.exitCode = 1
                else single模式含 --extra-json
                    Options->>Schema: patch.ts:parsePatchText(raw) -> JsonObject (64KB/16层/禁重复键/禁传输鉴权敏感字段)
                else single模式含 --extra-json-file
                    Options->>Schema: patch.ts:loadPatchFileSync(path) + parsePatchText() -> JsonObject (禁URL与/dev/设备文件/校验UTF-8)
                else single模式含专属参数或仅公共参数
                    Note right of Options: 保留 extension: CliArgument[] 交由适配器解码
                end
            end

            Options->>Options: 校验 limit(1-50)、snippet_max_chars、max_per_host、域名互斥、title_contains(display)、url_contains、date.ts:parseDateWindow() -> CommonDTO
            alt 任意公共参数校验失败
                Options-->>CLI: 抛 PreflightError
                CLI-->>User: stderr，process.exitCode = 1
            else 预检通过
                Options-->>CLI: SearchRequestDTO (SingleSearchRequestDTO | FusionSearchRequestDTO)
            end

            CLI->>Service: run.ts:searchService.search(SearchRequestDTO, getConfig)
            Service->>Executor: executor.ts:prepareBatch(req, getConfig) -> PlannedEntry[]
            Executor->>Registry: registry.ts:collectConfiguredSecrets(getConfig) -> secrets[]

            loop 按 req.selection.names 逐渠道调用 executor.ts:prepareProvider()
                Executor->>Adapter: adapter.decode(CliArgument[]) -> ProviderExtra
                Note right of Schema: schema.ts:decodeExtensionArgs() 校验路径段、受保护路径、类型/范围/枚举、互斥组
                Executor->>Adapter: adapter.plan(CommonDTO, ProviderExtra, coefficient, PatchMergeOptions) -> PlanResult
                Note right of Schema: schema.ts:mergeProviderParams() 合并默认+公共生成+专属参数；若有patch则调用 patch.ts:applyPatch() (保护路径、GET标量与4096长度限制)

                alt planResult.ready === false
                    alt issue.kind === 'input' 或 selection.mode === 'single'
                        Executor-->>CLI: 抛 PreflightError (如单渠道日期不支持或跨字段冲突)
                        CLI-->>User: stderr，process.exitCode = 1
                    else fusion模式 且 缺必需环境变量 (!configured)
                        Note right of Executor: 产出 PlannedEntry(skipped, reason='not_configured')
                    else fusion模式 且 日期不支持或范围不可表示
                        Note right of Executor: 产出 PlannedEntry(skipped, reason='date_not_supported' | 'brave_date_range' | 'linkup_date_range' | 'date_range_unrepresentable' | 'plan_failed')
                    end
                else planResult.ready === true 且 !configured (缺必需 API Key)
                    Note right of Executor: 产出 PlannedEntry(skipped, reason='not_configured')，不发网络请求
                else planResult.ready === true 且 configured (或C档免Key)
                    Executor->>Executor: executor.ts:createReadySearch(descriptor, ProviderPlan, secrets, timeoutMs) -> ReadySearch
                end
            end

            Executor-->>Service: PlannedEntry[] (ready 与 skipped 混合列表)

            par 并发执行所有 ready 渠道 (Promise.all，每渠道独立 AbortSignal.timeout(providerTimeoutMs))
                Service->>Executor: ready.search(TransportContext) -> ExecutedVO
                Executor->>Adapter: adapter.buildRequest(ProviderPlan, TransportContext) -> [url, RequestInit]

                alt buildRequest 抛错 (如 BASE_URL 含内联凭据或非法协议)
                    Executor-->>Service: ExecutedVO(failed, kind='request_error', reason脱敏)
                else 请求构建成功
                    Executor->>Adapter: ctx.fetch(url, {...init, redirect: 'manual'})

                    alt fetch 抛错
                        alt signal.aborted (超时)
                            Executor-->>Service: ExecutedVO(failed, kind='timeout')
                        else 网络连接失败
                            Executor-->>Service: ExecutedVO(failed, kind='network_error', 安全错误码)
                        end
                    else response.status !== 200
                        Note right of Executor: stdout 摘要仍不回显正文（3xx 标 redirect not followed，其余附脱敏 request_id）；受限读取响应体作为 originPayload 供落盘
                        Executor-->>Service: ExecutedVO(failed, kind='http_error', http_status, originPayload)
                    else response.status === 200
                        alt 适配器类型1: SSE MCP (parallel_free, 有 readResponse)
                            Executor->>Adapter: parallel_free.readResponse(response, ctx)
                            Note right of Adapter: text/event-stream 流式按行解析JSON-RPC id=1 终态立即返回；JSON或回退文本按空行事件边界解析
                        else 适配器类型2: HTML网页 (bing_web / quark, responseFormat='text')
                            Executor->>Executor: await response.text()
                        else 适配器类型3: JSON API (11家 POST/GET, responseFormat='json')
                            Executor->>Executor: await response.json()
                        end

                        alt 响应读取或 JSON 解析异常
                            Executor-->>Service: ExecutedVO(failed, kind='timeout' | 'invalid_json' | 'invalid_response')
                        else 读取成功 -> RawResponseVO
                            Executor->>Adapter: adapter.extractRows(RawResponseVO, ProviderPlan) -> unknown[]
                            alt JSON API 上游错误/缺results 或 MCP isError/rpc.error 或 HTML 反爬/验证码拦截 (Bing DOM/挑战文本, Quark DOM/注释/Acorn AST punish脚本)
                                Adapter-->>Executor: 抛 ResponseError('upstream_error' | 'invalid_response')
                                Executor-->>Service: ExecutedVO(failed, kind='upstream_error' | 'invalid_response', 脱敏request_id)
                            else 提取到候选行列表 (含合法空结果页返回 [])
                                loop 遍历每条 row (index -> source_rank = index + 1)
                                    Executor->>Executor: URL.parse 校验协议(http/https)、禁内联凭据、非空主机 -> 失败记 invalid_url
                                    Executor->>Adapter: adapter.mapHit(row, snippetMaxChars) -> HitFields
                                    Note right of Filter: 内部调用 filter.ts:truncateSnippet() -> stripUnsafeInvisible() 清洗不可见/控制字符并按码点截断
                                    Executor->>Filter: filter.ts:sanitizeHitFields(HitFields) -> 再次清洗 title/snippet 不可见字符
                                    Executor->>Filter: filter.ts:rejectRow(CommonDTO, dateCheck, url, host, HitFields)
                                    alt 命中任一交集后筛拒绝条件 (include_domains / exclude_domains / site_path / title_contains / missing_title / url_contains / unknown_date / outside_dates)
                                        Filter-->>Executor: dropStat(stats, reason) 丢弃该条
                                    else 通过后筛 -> 单渠道去重
                                        Executor->>Filter: filter.ts:canonicalUrl(url) (去追踪参数、排序查询串、保留签名参数)
                                        alt 单渠道 votes Map 已存在该 canonicalUrl
                                            Note right of Executor: stats.duplicates++ 跳过重复项
                                        else 新候选
                                            Note right of Executor: 写入 VoteVO (url=formatDisplayUrl去协议, contribution=coefficient/(60+source_rank))
                                        end
                                    end
                                end
                                alt 全部行均因 invalid_url 丢弃 (list.length > 0)
                                    Executor-->>Service: ExecutedVO(failed, kind='invalid_response', 'all result URLs invalid')
                                else 正常完成
                                    Executor-->>Service: ExecutedVO(ok, votes: VoteVO[], stats: Stats)
                                end
                            end
                        end
                    end
                end
            end

            Service->>Service: 按选择顺序归并 OutcomeVO[] 为 successful_providers / failures / skipped / votes[]，ok = successful_providers.length > 0

            Service->>Fuse: fuse.ts:fuseVotes(Selection, CommonDTO, VoteVO[]) -> FuseOutput
            Note right of Fuse: 按 canonicalUrl 分组；多渠道累加 RRF score 并按 score降序/best.source_rank升序/canonicalUrl升序；单渠道按 source_rank升序且 score=null
            Note right of Fuse: 顺序遍历应用 max_per_host 限额，超限记录 host_limit_drops，截断至 common.limit，产出 ResultVO[]
            Fuse-->>Service: {results: rawResults, unique_candidates, host_limit_drops}

            Service->>Filter: filter.ts:applyHostLimitDrops(stats, dropCount) -> 不可变回写各渠道 ProviderStatsVO
            Service->>Service: 计算 shortfall 与 shortfall_reason

            Service->>AI: ai/clean.ts:cleanUnifiedResults(rawResults, ok, AIRequestDTO, getConfig) -> CleanUnifiedOutput
            alt !ai.enabled (AI清洗关闭)
                AI-->>Service: 原结果 + ai={status:'disabled', reason:null}
            else !ok / rawResults为空 / 无非空snippet / JSON字节数 > 64KB
                AI-->>Service: 原结果 + ai={status:'skipped', reason:'no_success'|'no_results'|'no_snippets'|'input_too_large'}
            else 开启且满足清洗条件
                AI->>AI: 校验 PLATYPUS_AI_FORMAT==='openai'、resolveAITimeout()、仅序列化 snippet 字符串数组
                AI->>AI: ai/client/openai.ts:cleanWithOpenAI() -> requestCompletion() (连接/408/409/429/5xx 最多重试2次)
                alt PLATYPUS_AI_STREAMBLE === 'true' (流式 SSE)
                    AI->>AI: openai.ts:readCompletionStream() + sse.ts:readServerSentEvents() (需完整 role/finish_reason/[DONE])
                else 非流式 JSON
                    AI->>AI: openai.ts:parseChatResponse() 校验 role==='assistant' 与 string content
                end
                AI->>AI: clean.ts:parseCleanedSnippets() (JSON数组、条目数一致、非空、码点长度不增、links.ts:findNewlyAddedLink 防新增链接)
                alt 校验全部通过
                    AI-->>Service: 附加 cleaned_snippet 的 ResultVO[] + ai={status:'ok', reason:null}
                else 配置错/超时/HTTP错/上游错/输出校验失败
                    AI->>AI: ai/failure.ts:writeAIErrorLog() (脱敏凭据后 0o600 写入临时目录，I/O失败返回null)
                    AI-->>Service: 回退原始 rawResults + ai={status:'failed', reason:AIFailureCategory} + ai_error_log
                end
            end

            Service->>Service: origin.ts:writeOriginResponses() 并发与 AI 清洗执行，将成功 JSON/MCP 与失败渠道原始响应写入 $TMPDIR/platypus/origin-responses/<uuid>/<provider>.json (0o700/0o600, 默认2MiB可配, 24h TTL清理)
            Service-->>CLI: UnifiedResponseDTO (schema_version: 2, 含 provider_origin_response_file_path)
            CLI-->>User: stdout 输出 JSON.stringify(UnifiedResponseDTO)
            alt response.ok === false
                CLI-->>User: process.exitCode = 1
            else response.ok === true
                CLI-->>User: exitCode = 0
            end
        end
    end
```

---

## 3. 核心 DTO / VO 数据契约速查

| 类型名 | 定义文件 | 角色与关键字段 |
| :--- | :--- | :--- |
| `WrapperOptions` | `src/index.ts` | CLI 顶层解析结果：`command` (`help`/`provider-help`/`list`/`unified`)、`envPaths`、`sanitizedByAI`、`prompt`、`aiTimeout`、`providerTimeout`、`providerArgs` |
| `GetConfig` | `src/config.ts` | 配置读取函数 `(name: string) => string \| undefined`，`--env` 文件值优先于 `process.env` |
| `ProviderListItemDTO` | `src/search/types.ts` | `list` 子命令输出项：`name`, `tier`, `tier_label`, `free`, `configured`, `required_config`, `default_rrf_coefficient`, `dates_support`, `summary`, `platypus_provider_description` |
| `SearchRequestDTO` | `src/search/types.ts` | 联合类型 `SingleSearchRequestDTO \| FusionSearchRequestDTO`，承载 `selection`、`common: CommonDTO`、单渠道专属 `extension`/`patch`、`providerTimeoutMs`、`ai: AIRequestDTO` |
| `CommonDTO` | `src/search/types.ts` | 公共交集参数：`query`, `limit`, `snippetMaxChars`, `maxPerHost`, `titleContains`, `urlContains`, `domains: DomainFilterVO`, `dates: DateWindowVO` |
| `ProviderPlan<Name, P>` | `src/search/types.ts` | 适配器纯规划产物：`provider`, `params`, `count`, `coefficient`, `time: AuditTime`, `dateCheck: DateCheckMode`, `filters: CommonDTO`, `responseKind` |
| `RawResponseVO` | `src/search/types.ts` | HTTP 200 读取后的原始载荷：`status`, `safeRequestId`, `contentType`, `body` |
| `HitFields` / `NormalizedHitVO` | `src/search/types.ts` | 规范化单条命中：`url` (去协议展示形式), `title`, `snippet`, `truncated`, `published_at` |
| `VoteVO` | `src/search/types.ts` | 单渠道去重后的投票对象：`canonicalUrl`, `host`, `hit`, `provider`, `source_rank`, `contribution` (`coefficient / (60 + source_rank)`) |
| `ExecutedVO` / `OutcomeVO` | `src/search/types.ts` | 渠道三态执行结果：`ok`（含 `votes` 与冻结 `Stats`）、`failed`（含 `FailureVO`）、`skipped`（含 `SkipVO`） |
| `ResultVO` | `src/search/types.ts` | 融合排序后的最终条目：`rank`, `score`（多渠道数值 / 单渠道 `null`）, `url`, `title`, `snippet`, `truncated`, `published_at`, `providers`, `source_ranks`, 可选 `cleaned_snippet` |
| `UnifiedResponseDTO` | `src/search/types.ts` | `schema_version: 2` 统一输出契约：`mode`, `ok`, `successful_providers`, `failures`, `skipped`, `providers`, `limit`, `unique_candidates`, `results`, `shortfall`, `shortfall_reason`, `ai: AIStatusVO`, `ai_error_log`, `provider_origin_response_file_path` |

---

## 4. 逐步执行与全分支说明表

| 阶段 | 文件与函数 | 输入 -> 输出 DTO/VO | 分支与关键行为 |
| :--- | :--- | :--- | :--- |
| **1. 注册表静态自检** | `src/providers/registry.ts` `validateRegistry()` | `WEB_DESCRIPTORS` -> 静态初始化完成 | 模块导入时校验 14 家渠道名唯一、分档合法（A/B 必填 `requiredConfig`，C 档必须为空）、`fusionOrder` 唯一、RRF 系数为正有限数、选项不与 `RESERVED_FLAGS` 或 `protectedPaths` 冲突。 |
| **2. CLI 包装解析** | `src/index.ts` `parseWrapper()` | `process.argv.slice(2)` -> `WrapperOptions` | 识别 `--help`（单独或 `--provider <id> --help`）、`list`、已移除的 `search` / `--ai`、禁止全局选项 `=` 写法、强制 `--prompt` / `--ai-timeout` 依赖 `--sanitized_by_ai`；其余参数原样透传为 `providerArgs`。 |
| **3. 帮助与列表快捷分支** | `src/index.ts` `main()` / `src/search/schema.ts` `formatProviderHelp()` / `src/providers/registry.ts` `formatProviderList()` | `WrapperOptions` -> stdout 文本或 `ProviderListItemDTO[]` | `help` 直接输出总帮助；`provider-help` 校验渠道存在后基于 `OptionSpec[]` 动态生成专属参数帮助；`list` 加载 `--env` 后输出 14 家渠道的 `configured`（仅查非空，不探活）与分档描述，退出码 `0`。 |
| **4. 配置加载** | `src/config.ts` `loadConfig()` | `envPaths: string[]` -> `GetConfig` | 依次读取 `--env` 指定的 `.env` 文件并用 `node:util` 的 `parseEnv` 解析到无原型对象，查询时文件变量优先于 `process.env`。 |
| **5. 渠道选择与模式判定** | `src/search/options.ts` `parseProviderSelection()` | `raw: string \| undefined` -> `RawProviderSelection` | `--provider` 必填；`all` -> 全 14 家 `fusion`；`alevel`/`blevel`/`clevel` -> 按分档展开为 `fusion`；逗号分隔 -> 禁止空项/重复/混用 `all` 或档位，1 家为 `single`，多家为 `fusion`。 |
| **6. 系数语言切分** | `src/search/options.ts` `detectQueryLanguage()` / `resolveCoefficientsConfig()` / `parseCoefficients()` | `(query, GetConfig)` -> `Map<WebId, number>` | 仅 `fusion` 模式触发。统计非空白 Unicode 码点：汉字 `\p{Script=Han}` ≥ 51% 判 `zh`，ASCII 字母 ≥ 51% 判 `en`，其余判 `other`。`zh` 优先读 `PLATYPUS_RRF_COEFFICIENTS_ZH`，`en` 优先读 `PLATYPUS_RRF_COEFFICIENTS_EN`，未配置或 `other` 回退 `PLATYPUS_RRF_COEFFICIENTS`，再回退各渠道默认系数；JSON 格式或值非法抛 `PreflightError`。 |
| **7. 专属参数与补丁预检** | `src/search/options.ts` `parseSearchRequest()` / `src/search/patch.ts` `parsePatchText()` & `loadPatchFileSync()` | `args` -> `SearchRequestDTO` | `fusion` 模式传专属参数或 `--extra-json*` 直接整批抛 `PreflightError`。`single` 模式下专属参数与 `--extra-json*` 互斥；补丁文本限 64KB/16 层、拒绝重复键与传输/鉴权敏感字段；补丁文件拒绝 URL、`/dev/`、非普通文件与非法 UTF-8。 |
| **8. 公共交集参数解析** | `src/search/options.ts` / `src/search/filter.ts` / `src/search/date.ts` | `scalars` -> `CommonDTO` | 校验 `limit` (1-50, 默认 5)、`snippet_max_chars` (默认 1000)、`max_per_host`、域名规范化与互斥（`include` 全被 `exclude` 覆盖或 `site_path` 冲突抛 `PreflightError`）、`title_contains`（经 `display()` 清洗并转小写）、`after`/`before`/`between` 闭区间日期窗。 |
| **9. 批量预检与跳过判定** | `src/search/executor.ts` `prepareBatch()` & `prepareProvider()` | `SearchRequestDTO` -> `PlannedEntry[]` | 逐渠道执行 `decode()` -> `plan()`（内含 `mergeProviderParams()` 与 `applyPatch()`）。① `decode` 或 `input` 类错或 `single` 模式任意规划失败 -> 抛 `PreflightError` 终止全批；② `fusion` 模式规划失败 -> 若缺配置标 `not_configured`，否则标具体日期跳过码（`date_not_supported` / `brave_date_range` / `linkup_date_range` / `date_range_unrepresentable` / `plan_failed`）；③ 规划通过但缺 API Key -> 标 `not_configured` 跳过（单渠道亦返回 `ok: false` + `skipped`）。 |
| **10. 并发执行与 HTTP 传输** | `src/search/run.ts` `search()` / `src/search/executor.ts` `createReadySearch()` | `PlannedEntry[]` -> `OutcomeVO[]` | `Promise.all` 并发执行所有 `ready` 渠道，每渠道独立 `AbortSignal.timeout(providerTimeoutMs)`。`buildRequest` 异常 -> `request_error`；`fetch` 强制 `redirect: 'manual'`，超时 -> `timeout`，网络错 -> `network_error`；非 200 时 stdout 摘要仍报 `http_error`（3xx 标 `redirect not followed`，其余附脱敏 `request_id`，绝不在 stdout 回显正文），同时受限读取响应体挂入 `originPayload` 供临时文件落盘排查。 |
| **11. 三类适配器响应解析** | `src/providers/*.ts` `readResponse()` & `extractRows()` | `Response` -> `RawResponseVO` -> `unknown[]` | **① JSON API (11家)**：`response.json()` 后校验顶层 `error`/`code` 与结果数组；Brave 对 `result_filter=news` 空信封做合法空榜归一化。<br>**② HTML (`bing_web` / `quark`)**：`response.text()` 后用 `parse5` 构建 WHATWG DOM。Bing 检查 DOM 挑战节点、解析 `li.b_algo` 并严格 Base64URL+UTF-8 解码 `/ck/a` 重定向链、区分空结果页查询回显与可见挑战文本；Quark 检查 DOM 拦截节点、HTML 注释 `rgv587_flag`、提取 `script[type=application/json]` 卡片，并用 `acorn` AST 静态作用域分析可执行 JS 中的 `_config_` / `location` 惩罚重定向，遇反爬均诚实抛 `ResponseError('upstream_error')`。<br>**③ SSE MCP (`parallel_free`)**：`readResponse` 按 `Content-Type` 流式消费 `text/event-stream`（支持 CR/LF/CRLF 跨块与即时派发），匹配 `jsonrpc: "2.0"` 且 `id === 1` 的终态消息后立即取消流并返回；`extractRows` 对 `structuredContent` 与 `content[].text` 执行错误优先校验。 |
| **12. 清洗、后筛与单渠道去重** | `src/search/executor.ts` / `src/search/filter.ts` | `unknown[]` -> `VoteVO[]` + `Stats` | 逐行校验 HTTP(S) URL（禁内联凭据）-> `mapHit` 内 `truncateSnippet` 去不可见字符并按码点截断 -> `sanitizeHitFields` 再次清洗 `title`/`snippet` -> `rejectRow` 执行交集后筛（域名、路径前缀、标题/URL 包含、`utcDay`/`calendarDay`/`exactDay` 日期复核）-> `canonicalUrl` 去追踪参数并排序查询串（保留签名链接）做单渠道去重（计 `duplicates`）-> 生成 `VoteVO` 并计算 `contribution = coefficient / (60 + source_rank)`。若全部行均为 `invalid_url` 则整渠道判 `invalid_response`。 |
| **13. 融合排序与主机限额** | `src/search/fuse.ts` `fuseVotes()` / `src/search/filter.ts` `applyHostLimitDrops()` | `VoteVO[]` -> `FuseOutput` -> `ProviderStatsVO` | 按 `canonicalUrl` 分组；多渠道累加 RRF 分数并按 `score desc -> best.source_rank asc -> canonicalUrl asc` 稳定排序，单渠道按 `source_rank asc` 且 `score: null`。按序执行 `max_per_host` 限额（超限计入 `host_limit_drops` 并不可变回写对应渠道 `filtered`/`accepted`/`dropped_by_reason.max_per_host`），取前 `limit` 条。 |
| **14. AI 清洗与失败回退** | `src/ai/clean.ts` / `openai.ts` / `sse.ts` / `links.ts` / `failure.ts` | `ResultVO[]` -> `CleanUnifiedOutput` | 关闭返回 `disabled`；无成功渠道/无结果/无非空 snippet/超 64KB 返回 `skipped`。开启时仅发送待清洗 `snippet` 字符串 JSON 数组（不发 query/rank/元数据）；OpenAI 客户端在首字节前对网络错与 408/409/429/5xx 最多重试 2 次（流式正文开始后不重放）；返回后校验 JSON 数组、条目数一致、纯字符串非空、码点长度不增、经 `marked`+HTML+`srcset`+双基址 WHATWG URL 校验无新增链接；任意失败脱敏写入 `$TMPDIR/platypus/ai-errors-log-<uuid>.txt`（权限 `0o600`，I/O 失败降级 `null`）并无损回退原始 `results`。 |
| **15. 原始响应落盘与结果输出** | `src/search/origin.ts` `writeOriginResponses()` / `src/index.ts` `main()` | `OriginWriteItem[]` -> `provider_origin_response_file_path` -> stdout / stderr + exitCode | 与 AI 清洗并行将成功 JSON/MCP 渠道（11 家商业 API + `parallel_free` 解包单份）及所有失败渠道原始载荷写入 `$TMPDIR/platypus/origin-responses/<uuid>/<provider>.json`（跳过渠道与成功 HTML 渠道不写文件）；仅做不可见 Unicode 清洗与 `PLATYPUS_ORIGIN_RESPONSE_MAX_BYTES`（默认 2 MiB）截断标记，不做凭据脱敏；目录 `0o700`/文件 `0o600`+`wx`，I/O 失败静默返回 `{}`，附带 best-effort 24h TTL 清理。最终向 stdout 输出 `UnifiedResponseDTO` JSON；`response.ok === false` 或未捕获异常置 `process.exitCode = 1`。 |

---

## 5. 14 家适配器能力矩阵

| 分档 | 渠道 | 传输 / 协议 | 默认 RRF | 日期能力 (`capabilities.dates`) | 域名下推 (`include` / `exclude`) | 响应读取方式 |
| :---: | :--- | :--- | :---: | :--- | :--- | :--- |
| **A** | `exa` | POST JSON API | 1.5 | `bounds`（双边 ISO UTC） | `one` / `local` | `response.json()` |
| **A** | `keenable` | POST JSON API | 1.5 | `bounds`（双边 YYYY-MM-DD） | `one` / `push` | `response.json()` |
| **A** | `perplexity` | POST JSON API | 1.5 | `bounds`（MM/DD/YYYY，上界 +1 日排他） | `many` / `local` | `response.json()` |
| **A** | `epochal` | POST JSON API | 1.5 | `bounds`（双边秒级 UTC） | `many` / `push` | `response.json()` |
| **A** | `parallel` | POST JSON API | 1.5 | `lowerOnly`（下界下推，上界 `calendarDay` 本地复核） | `many` (+`pathPush`) / `push` | `response.json()` |
| **B** | `brave` | GET JSON API | 1.0 | `sentinel`（`1970-01-01`/`today` 哨兵拼接） | `siteQuery` (≤400字) / `local` | `response.json()` |
| **B** | `tavily` | POST JSON API | 1.0 | `bounds`（下界 -1 日 / 上界 +1 日排他） | `many` / `local` | `response.json()` |
| **B** | `you` | POST JSON API | 0.8 | `pairOnly`（双边下推，单边 `calendarDay` 本地复核） | `many` / `exclusive`（互斥） | `response.json()` |
| **B** | `anysearch` | POST JSON API | 0.5 | `local`（`utcDay` 本地复核） | `none` / `local` | `response.json()` |
| **B** | `tinyfish` | GET JSON API | 0.5 | `bounds`（双边 YYYY-MM-DD） | `csv` / `csv`（总长≤1000） | `response.json()` |
| **B** | `linkup` | POST JSON API | 0.5 | `strictPair`（须 >1970-01-01，同日下推上界+`exactDay`） | `many` / `push` | `response.json()` |
| **C** | `parallel_free` | POST SSE/JSON MCP | 0.8 | `local`（`calendarDay` 本地复核） | `siteQuery` (1-3域) / `local` | 自定义 `readResponse` (SSE/JSON) |
| **C** | `bing_web` | GET HTML (`parse5`) | 0.5 | `unsupported`（传日期单家报错/多家跳过） | `siteQuery` / `push` (`-site:`) | `response.text()` + DOM |
| **C** | `quark` | GET HTML (`parse5`+`acorn`) | 0.5 | `local`（Unix 秒 -> `utcDay` 本地复核） | `none` / `local` | `response.text()` + JSON 卡片 + AST |
