# Platypus 架构与决策金标准（Rust 版）

**最后更新：2027-01-02（按 `rust` 分支 HEAD `d502132` 代码重写）**

本文档是 Platypus **Rust 版（方案1 的 Rust 实现）** 的架构金标准与代码结构说明，与 `rust/src/` 严格同步；旧 `source-code/` 与 `scripts/platypus.js` 为遗留的 lts TypeScript 资产（见第 6 节），**不是本分支运行时**。

相关文档：Agent 使用入口 [SKILL.md](SKILL.md)、全链路时序 [architecture.md](architecture.md)、渠道官方文档 [references/providers.md](references/providers.md)、AI 清洗排错 [references/ai-troubleshooting.md](references/ai-troubleshooting.md)、构建与测试 [rust/README.md](rust/README.md)。

---

## 1. 决策金标准（D1–D6，Rust 实现）

| 编号 | 决策 | Rust 版实施标准 |
|---|---|---|
| **D1** | 强制显式选择渠道，单/多渠道语法分离 | `--provider <单个渠道>` 与 `--providers <表达式>` 二选一必填且互斥。`--provider` **严格只接受 1 个已注册渠道**（传逗号、`all`、`alevel`/`blevel`/`clevel` 均预检报错并提示改用 `--providers`）；`--providers` 接受 `>= 1` 个支持统一 DTO 的渠道（逗号分隔）、档位 `alevel`/`blevel`/`clevel` 或 `all`。两者皆缺时输出多行用法提示，写 stderr 退出 1、零请求。旧 `search <渠道>` 子命令与 `--ai` 开关已移除并给出迁移提示；不保留优先级降级模式。 |
| **D2** | 全部闭区间日期 | `--after A`（含 A）、`--before B`（含 B）、`--between S,E`（含 S 与 E，允许 `S=E`）。`--between` 不能与 `--after`/`--before` 混用，且 `S <= E`、`--after <= --before`。排他上游按需派生（Perplexity `before = U+1` 日、Tavily `start = L-1` 日、`end = U+1` 日）；无法表示的日期区间在**单渠道预检报错**（`plan` 返回 `NotReady` → `PreflightError`），**多渠道跳过**并记 `date_range_unrepresentable` / `brave_date_range` / `linkup_date_range` / `date_not_supported`。 |
| **D3** | 渠道注册表与 Z 档隔离，不留旧兼容 | 注册表实际注册 **15 家**：13 家 `supports_unified_dto=true`（A 档 5 家 + B 档 6 家 + C 档免 Key 2 家：`parallel_free`、`bing_web`）+ Z 档 2 家（`zhihu`、`doubao`，`supports_unified_dto=false`）。`--providers` 的 `all` 与档位展开**只包含** `supports_unified_dto=true` 的渠道；显式在 `--providers` 中写 `zhihu`/`doubao` 直接预检拒绝。`quark` 源码模块保留（`rust/src/providers/quark.rs`）但**未注册**，CLI 中按未知渠道拒绝。 |
| **D4** | 渠道专属参数严格 schema 解码 + 单渠道 JSON 逃生通道 | 单渠道使用 `--<上游字段路径>`（无渠道前缀，嵌套用点号，如 `--type neural`、`--contents.text true`），按该渠道 `OptionSpec` 严格类型解码（`text`/`int`/`number`/`bool`/`enum`/`day`，不从字符串猜类型）；未知参数、重复非数组参数、越界/枚举非法、互斥冲突、受保护路径一律预检报错。`--provider <渠道> --help` 由 schema 自动生成。多渠道只收公共交集与全局控制，携带任何专属参数或 `--extra-json*` 整批预检失败。单渠道另有 `--extra-json` / `--extra-json-file` 作为非常规逃生通道，与专属参数互斥，禁止覆盖公共交集/受保护/上游自动生成字段与传输、鉴权、请求控制字段。 |
| **D5** | 统一响应 JSON v2（三态） | `schema_version: 2`，15 个顶层键：`schema_version`、`mode`、`ok`、`successful_providers`、`failures`、`skipped`、`providers`、`limit`、`unique_candidates`、`results`、`shortfall`、`shortfall_reason`、`ai`、`ai_error_log`、`provider_origin_response_file_path`。`ok = 至少一个渠道执行成功`；`ok=false` 时退出码 1。stdout 中失败原因严格脱敏，超长时取前 160 字符并追加 `…`（最长 161 字符）；原始响应（成功 JSON/MCP 与失败渠道载荷）按单文件上限（默认 2 MiB，`PLATYPUS_ORIGIN_RESPONSE_MAX_BYTES` 可配）落盘到 `$TMPDIR/platypus/origin-responses/<uuid>/<provider>.json`；跳过渠道与成功 HTML 渠道不写文件。 |
| **D6** | 强制轻量不可见 Unicode 清洗 + RRF 后 AI 清洗 | **强制轻量化不可见 Unicode 清洗**始终启用：在 `map_hit`（`truncate_snippet`/`display`）与 `sanitize_hit_fields`、`--title_contains` 匹配前清除 `U+0000–U+0008`、`U+000B`、`U+000C`、`U+000E–U+001F`、`U+007F–U+009F`、`U+00AD`、`U+200B`、`U+202A–U+202E`、`U+2060`、`U+2066–U+2069`、`U+FEFF`、`U+E0000–U+E007F`；保留 `\t`/`\n`/`\r` 以及 `U+200C`、`U+200D`、`U+200E`、`U+200F`、`U+FE0F`。**AI 清洗**在 RRF 之后，仅向模型发送最终非空 `results[].snippet` 的 JSON 字符串数组；严格校验条数一致、纯字符串、非空、字符数不增、不新增链接，不改变排序、不覆盖原 `snippet`，成功附加 `cleaned_snippet`。失败回退原结果（搜索仍退出 0），脱敏错误写入 `$TMPDIR/platypus/ai-errors-log-<uuid>.txt`（`0o600`），路径记入 `ai_error_log`（不可写时为 `null`）。 |

---

## 2. 渠道矩阵（15 家已注册 + `quark` 未注册）

- **A 档（需 Key 高质量，5 家）**：默认 RRF 系数 `1.5`。
- **B 档（需 Key 高性价比，6 家）**：默认 RRF 系数 `1.0` / `0.8` / `0.5`。
- **C 档（免费兜底免 Key，2 家）**：`required_config` 为空，零配置可用；`bing_web` 与 `parallel_free`。
- **Z 档（专属参数特殊渠道，2 家）**：`zhihu`、`doubao`，`supports_unified_dto=false`，默认 RRF 系数 `0.0`；当前为**占位实现**，所有统一执行流调用在适配器层返回「暂未接入主程序统一执行流」错误，不参与 `--providers`，但会出现在 `list`、`--help` 与 `--provider <渠道> --help` 中。
- **`quark`**：有完整源码模块（C 档、系数 0.5、GET HTML 卡片），但**未加入 `registry.rs`**，不在 `list`/`--help`/`--provider`/`--providers`/RRF 系数配置的合法渠道集合中。

`list` 输出按「档位（A→B→C→Z）+ 渠道名字母序」排序，每项字段为：`name`、`tier`、`tier_label`、`free`、`supports_unified_dto`、`configured`、`required_config`、`default_rrf_coefficient`、`dates_support`、`summary`、`platypus_provider_description`。

### 2.1 渠道能力总表

| 渠道 | 档位 | 需 Key / 环境变量 | 默认 RRF | 传输 / 响应类型 | 日期策略（`dates`）与上游字段 | 域名下推（`include` / `exclude`） |
|---|---|---|---|---|---|---|
| `exa` | A | `PLATYPUS_EXA_API_KEY` | 1.5 | POST / JSON | `bounds`：`startPublishedDate=L T00:00:00.000Z`、`endPublishedDate=U T23:59:59.999Z` | `one`（单域下推 `includeDomains`）/ `local` |
| `keenable` | A | `PLATYPUS_KEENABLE_API_KEY` | 1.5 | POST / JSON | `bounds`：`published_after=L`、`published_before=U` | `one`（`site`）/ `push`（`exclude_domains`） |
| `perplexity` | A | `PLATYPUS_PERPLEXITY_API_KEY` | 1.5 | POST / JSON | `bounds`：`search_after_date_filter=MM/DD/YYYY(L)`、`search_before_date_filter=MM/DD/YYYY(U+1)` | `many`（`search_domain_filter`）/ `local` |
| `epochal` | A | `PLATYPUS_EPOCHAL_API_KEY` | 1.5 | POST / JSON | `bounds`：`published_after=L T00:00:00Z`、`published_before=U T23:59:59Z` | `many`（`domains`，剔除被排除覆盖者）/ `push`（`exclude_domains`） |
| `parallel` | A | `PLATYPUS_PARALLEL_API_KEY` | 1.5 | POST / JSON | `lowerOnly`：下推 `after_date=L`；有上界时本地 `calendarDay` 复核 `[L,U]` | `many`（`source_policy.include_domains`，支持 `site_path` 前缀）/ `push`（`exclude_domains`） |
| `brave` | B | `PLATYPUS_BRAVE_API_KEY` | 1.0 | GET / JSON | `sentinel`：`freshness=LtoU`，缺 L 补 `1970-01-01`、缺 U 补今天 UTC；`from > to` 时单家预检报错/多渠道跳过（`brave_date_range`） | `siteQuery`（`q` 追加 `site:`，总长 ≤400 字符）/ `local` |
| `tavily` | B | `PLATYPUS_TAVILY_API_KEY` | 1.0 | POST / JSON | `bounds`（排他）：`start_date=L-1`、`end_date=U+1`、`filter_by_published_date=true`；移位溢出时单家预检报错/多渠道跳过（`date_range_unrepresentable`） | `many`（`include_domains`）/ `local` |
| `you` | B | `PLATYPUS_YOU_API_KEY` | 0.8 | POST / JSON | `pairOnly`：双边下推 `freshness=LtoU`；单边本地 `calendarDay` 复核；汉字查询默认 `language=ZH-HANS` | `many`（`include_domains`）/ `exclusive`（与包含互斥，同存只推包含） |
| `anysearch` | B | `PLATYPUS_ANYSEARCH_API_KEY` | 0.5 | POST / JSON | `local`：本地 `utcDay` 复核 `[L,U]` | `none` / `local` |
| `tinyfish` | B | `PLATYPUS_TINYFISH_API_KEY` | 0.5 | GET / JSON | `bounds`：`after_date=L`、`before_date=U` | `csv` / `csv`（逗号拼接，合计 ≤1000 字符） |
| `linkup` | B | `PLATYPUS_LINKUP_API_KEY` | 0.5 | POST / JSON | `strictPair`：`fromDate=L`、`toDate=U`（须 `> 1970-01-01`）；同日仅传 `toDate` + 本地 `exactDay`；不满足时单家预检报错/多渠道跳过（`linkup_date_range`） | `many`（`includeDomains`）/ `push`（`excludeDomains`） |
| `parallel_free` | C | 无（免 Key） | 0.8 | POST / MCP（SSE 或 JSON） | `local`：本地 `calendarDay` 复核 `[L,U]` | `siteQuery`（1–3 个域拼 `site:` 到 `search_queries`）/ `local` |
| `bing_web` | C | 无（免 Key） | 0.5 | GET / HTML（`scraper`/html5ever） | `unsupported`：传任何日期参数单家预检报错、多渠道跳过（`date_not_supported`） | `siteQuery`（`q` 追加 `site:`）/ `push`（`q` 追加 `-site:`，总长 ≤400 字符） |
| `zhihu` | Z | `PLATYPUS_ZHIHU_API_KEY` | 0.0 | POST / JSON（占位，未接入） | `unsupported` | `none` / `local`（占位，不发请求） |
| `doubao` | Z | `PLATYPUS_DOUBAO_API_KEY` | 0.0 | POST / JSON（占位，未接入） | `unsupported` | `none` / `local`（占位，不发请求） |
| `quark`（**未注册**） | C（源码） | 无 | 0.5（源码） | GET / HTML 卡片 | `local`：本地 `utcDay` 复核 `[L,U]` | `none` / `local` |

> 说明：本地后筛始终生效（`reject_row` 对每个渠道统一执行域名、站点路径、标题/URL 包含、日期复核）；上表的「下推」只是为减少候选量而生成的上游参数。`site_path` 仅在 `parallel` 的 `include_domains` 中按 `host+path` 前缀下推；`anysearch` 不做任何域名下推（`include` 能力为 `none`），其余渠道只下推主机、路径由本地过滤。

### 2.2 默认参数、响应解析与约束（按代码）

| 渠道 | 默认参数（plan 生成的 defaults） | 响应读取与关键约束 |
|---|---|---|
| `exa` | `type=auto`、`contents={highlights:true}`；`query`、`numResults=count` | `results[]`；顶层 `error` 非空即 `upstream_error`；`highlights` 以 ` … ` 拼接，回退 `text`；发布日期取 `publishedDate` |
| `keenable` | `mode=pro`；`snippet_max_length=snippet_max_chars`（仅当 `snippet_max_chars` 在 180–10000） | `results[]`；`--safety_mode moderate/strict` 与 `--disable_cards true` 同用预检报错 |
| `perplexity` | `search_type=web`；`query`、`max_results=count` | `results[]`；`--search_recency_filter` 不能与公共日期参数同用；`--last_updated_after_filter`/`--last_updated_before_filter` 仅在 CLI 专属参数路径（`decode`）校验为真实 `MM/DD/YYYY` 日历日期，`--extra-json`/`--extra-json-file` 补丁路径不校验；发布日期取 `date` |
| `epochal` | `include_text=false`；`max_snippet_characters=snippet_max_chars`（仅当在 1–10000） | `results[]`；下推域名剔除被排除项后为空 → `Input` 预检报错「域名或站点路径条件互斥」；`published_at` |
| `parallel` | `mode=fast`；`search_queries=[query]`、`advanced_settings={max_results, source_policy?}` | `results[]`；`type=="error"` 或 `error` 非空 → `upstream_error`；`excerpts` 以 `\n\n` 拼接；`publish_date` |
| `brave` | `result_filter=web`；`q`、`count`、`freshness` | 按 `response_kind`（`web` 或 `news`）取对应区块；`news` 区块缺失且 `type="search"`、`query` 为非空对象时归一化为空列表；`web` 区块缺失且 `query.more_results_available=false` 时归一化为空列表；`description` 去 HTML 标签；`page_age` |
| `tavily` | `search_depth=basic`；`query`、`max_results` | `results[]`；`--days` 仅 `--topic news` 有效；`--days`/`--time_range` 不能与公共日期混用；`content`、`published_date` |
| `anysearch` | `format=markdown`；`query`、`max_results` | `code` 缺失或 `!= 0` 即 `upstream_error`（存在整型 `code` 时附 `code=<n>`）；`data.results[]`；请求 ID 能力为 `alwaysSafe`；`snippet`、`published_at` |
| `you` | `extraction.extraction_mode=highlights`；汉字查询加 `language=ZH-HANS`；`query`、`count` | `results.web[]`；`contents.highlights`（`\n\n` 拼接）→ `snippets`（` … ` 拼接）→ `description`；`page_age` |
| `tinyfish` | 无额外默认；`query`、日期、域名 CSV | `results[]`；`--recency_minutes` 不能与公共日期同用；`--domain_type research_paper` 不能与公共日期同用；`snippet`、`date` |
| `linkup` | `depth=standard`、`outputType=searchResults`；`q`、`maxResults` | `results[]`；`content`、`name`（标题）、`publishedAt` |
| `parallel_free` | `objective=query`；`search_queries` | 自定义 `read_response`：`text/event-stream` 流式按行匹配 JSON-RPC 2.0 `id=1` 终态后立即返回；非 SSE 支持 JSON / 文本回退解析；解包 `structuredContent` 或 `content[].text` JSON；`excerpts` / `snippet`、`publish_date`；原始响应落盘为解包后的业务载荷 |
| `bing_web` | `mkt=zh-CN`（查询含汉字）或 `en-US`；`q`、`count` | HTML 文档（`scraper`）；挑战 DOM（`b_captcha`、`captcha-container`、`cf-turnstile`、`cf-challenge`、`challenge-form`、`challenge-platform`、`turnstile-widget` 等）或挑战文本 → `upstream_error`；解析 `li.b_algo`，`/ck/a` 链接严格 Base64URL+UTF-8 解码；空结果页返回 `[]`；`news_dt`、`b_caption p` |
| `zhihu` / `doubao` | 无（占位） | `decode`/`plan`/`build_request`/`extract_rows` 全部返回 `Err(UNSUPPORTED_REASON)`，不发起网络请求 |

> 已知文案滞后：`bing_web`、`quark` 的 `platypus_provider_description` 文本仍写「parse5」，Rust 实际使用 `scraper`（html5ever）；该文本仅用于 `list`/`--help` 展示。

### 2.3 可选上游根地址（全部已注册统一渠道 + 未注册 `quark`）

全部采用前缀语义：`PLATYPUS_<PROVIDER>_BASE_URL`（去尾斜杠）+ 固定后缀；统一经 `endpoint_url()` 校验（仅 `http`/`https`、拒绝内联 `user:pass`、非法值在发包前报 `request_error` 且不回显输入值）。Z 档 `zhihu`/`doubao` 当前**不读取** `BASE_URL`。

| 环境变量 | 默认根地址 | 固定后缀 |
|---|---|---|
| `PLATYPUS_EXA_BASE_URL` | `https://api.exa.ai` | `/search` |
| `PLATYPUS_KEENABLE_BASE_URL` | `https://api.keenable.ai` | `/v1/search` |
| `PLATYPUS_PERPLEXITY_BASE_URL` | `https://api.perplexity.ai` | `/search` |
| `PLATYPUS_EPOCHAL_BASE_URL` | `https://api.epochal.com` | `/v1/search` |
| `PLATYPUS_PARALLEL_BASE_URL` | `https://api.parallel.ai` | `/v1/search` |
| `PLATYPUS_BRAVE_BASE_URL` | `https://api.search.brave.com` | `/res/v1/web/search` |
| `PLATYPUS_TAVILY_BASE_URL` | `https://api.tavily.com` | `/search` |
| `PLATYPUS_ANYSEARCH_BASE_URL` | `https://api.anysearch.com` | `/v1/search` |
| `PLATYPUS_YOU_BASE_URL` | `https://ydc-index.io` | `/v1/search` |
| `PLATYPUS_TINYFISH_BASE_URL` | `https://api.search.tinyfish.ai` | `/` |
| `PLATYPUS_LINKUP_BASE_URL` | `https://api.linkup.so` | `/v1/search` |
| `PLATYPUS_PARALLEL_FREE_BASE_URL` | `https://mcp.parallel.ai` | `/mcp` |
| `PLATYPUS_BING_WEB_BASE_URL` | `https://www.bing.com` | `/search` |
| `PLATYPUS_QUARK_BASE_URL`（模块未注册） | `https://quark.sm.cn` | `/s` |

---

## 3. 分层架构与 Rust 代码地图

```mermaid
flowchart LR
    CLI["CLI 包装与路由层\nmain.rs + config.rs"] --> OPT["参数解析与预检层\nsearch/options.rs + flags.rs + date.rs"]
    OPT --> SCHEMA["专属参数与补丁层\nsearch/schema.rs + patch.rs"]
    SCHEMA --> REG["注册表与适配器层\nproviders/registry.rs + providers/*.rs\n(WebAdapter + Capabilities + OptionSpec)"]
    REG --> EXEC["并发执行与后筛层\nsearch/executor.rs + filter.rs + date.rs"]
    EXEC --> FUSE["RRF 融合层\nsearch/fuse.rs"]
    FUSE --> AI["AI 清洗层\nai/clean.rs + openai.rs + links.rs + failure.rs"]
    FUSE --> ORIGIN["原始响应落盘层\nsearch/origin.rs"]
    AI --> DTO["统一响应 DTO v2\nsearch/run.rs + types.rs"]
    ORIGIN --> DTO
```

核心源码清单（`rust/src/`，共 40 个源文件 + `rust/tests/integration.rs`）：

- `main.rs`：CLI 入口。`validate_registry()` 启动自检；`parse_wrapper()` 解析全局选项并路由 `Help` / `ProviderHelp` / `List` / 统一搜索；`help_text()` 生成总帮助；`parse_provider_timeout()` 解析 `--provider-timeout`（默认 30 秒）；最后调用 `parse_search_request` → `execute_search` → stdout 输出 `UnifiedResponseDTO`，按 `response.ok` 设置退出码。
- `lib.rs`：导出 `ai`、`config`、`providers`、`safe_http`、`search` 模块与 `CLI_COMMAND = "platypus"`。
- `config.rs`：`parse_env_content()`（对齐 Node `util.parseEnv`：`export` 前缀、单/双/反引号与多行、双引号转义、未加引号值时在任意 `#` 截断、空值遮蔽）、`load_config()`（多个 `--env` 顺序覆盖，文件键优先于进程环境变量，空值同样遮蔽；不自动读取 `.env`）。
- `safe_http.rs`：`safe_request_id()`（`^[\w.:-]{1,64}$`）、`sanitize_request_id()` / `extract_header_request_id()`（读取 `x-request-id`）、`sanitize_secret_text()`（脱敏已配置密钥、URL 内联凭据、Bearer/Basic、敏感字段赋值、多层转义引号字段与 `sk`/`tvly`/`pplx`/`BSA`/`ek`/`ghp`/`AIza` 前缀令牌）、`is_redirect_status()`、`format_http_error()`。
- `search/types.rs`：全量 DTO/VO 与契约类型：`WebId`（16 个变体，含未注册的 `Quark`）、`ProviderTier`（`A`/`B`/`C`/`Z`）、`CommonDTO`、`DateWindowVO`、`DomainFilterVO`、`SearchRequestDTO`、`Selection`、`OptionSpec`（`OptionKind`：`Text`/`Int`/`Number`/`Bool`/`Enum`/`Day`）、`Capabilities`、`ProviderPlan`、`RawResponseVO`、`HitFields`、`NormalizedHitVO`、`VoteVO`、`OutcomeVO`、`Stats`、`FailureVO`/`FailureKind`、`SkipVO`/`SkipReason`、`ResultVO`、`ProviderStatsVO`、`AIRequestDTO`、`AIStatusVO`、`UnifiedResponseDTO`、`ProviderListItemDTO`、`PreflightError`、`ResponseError`。
- `search/flags.rs`：`COMMON_FLAGS`（公共交集 14 个含 `provider`/`providers`/`search`）与 `RESERVED_FLAGS`（额外含 `help`/`list`/`env`/`ai`/`sanitized_by_ai`/`prompt`/`ai-timeout`/`provider-timeout`/`extra-json`/`extra-json-file`）。
- `search/options.rs`：`parse_search_request()` 全量预检：`--provider`/`--providers` 选择与互斥、Z 档标准字段拦截、查询语言检测（`detect_query_language`，非空白码点中汉字或 ASCII 字母 ≥51%）、RRF 系数读取（`PLATYPUS_RRF_COEFFICIENTS_ZH` / `_EN` / `PLATYPUS_RRF_COEFFICIENTS`）、公共参数校验、专属 token 收集、`--extra-json*` 互斥规则。
- `search/date.rs`：`valid_day()`（`YYYY-MM-DD`，`0000` 拒绝、真实日历日期）、`shift_day()`、`mdy()`、`today_utc()`、`parse_date_window()`、`utc_day()`（带时区 ISO 转 UTC 日）、`calendar_day()`（带时区 ISO → UTC 日；纯日期原样；无时区 ISO 取前 10 位）。
- `search/filter.rs`：`strip_unsafe_invisible()`、`sanitize_hit_fields()`、`display()`（HTML 实体解码 → 去不可见字符 → NFC → 空白折叠）、`normalize_domain()`、`matches_domain()`、`parse_site_path()`、`format_display_url()`、`canonical_url()`、`truncate_snippet()`、`reject_row()`、`compute_candidate_count()`（`limit × (有本地筛选时 2，否则 1)`，上限 10）、统计守恒辅助（`create_empty_stats`/`drop_stat`/`apply_host_limit_drops`）。
- `search/schema.rs`：`decode_extension_args()`（专属参数严格解码）、`merge_provider_params()`（defaults ← generated ← extra ← patch）、`format_provider_help()`（渠道帮助生成）。
- `search/patch.rs`：`parse_patch_text()`（手写严格 JSON 解析：≤64 KiB、嵌套 ≤16 层、禁重复键、禁 `__proto__`/`constructor`/`prototype`、禁含点号键、禁传输/鉴权/请求控制字段）、`load_patch_file_sync()`、`apply_patch()`（受保护路径与生成叶子路径校验、对象/非对象互斥、GET 渠道标量限制 + 单次 ≤1024 编码字符 + 合并后 ≤4096）。
- `search/executor.rs`：`prepare_batch()`（逐渠道 `decode` → `plan`，生成 `ReadySearch` 或 `Skipped`）、`ReadySearch::execute()`（构建请求、独立超时、禁止重定向、响应读取、行提取、URL 校验、`map_hit`、后筛、单渠道去重、投票、错误分类与脱敏）、`read_bounded_response_text()`。
- `search/run.rs`：`build_http_client()`（`redirect(Policy::none())`）、`execute_search()`（`prepare_batch` → `join_all` 并发执行 → 三态归并 → `fuse_votes` → 更新主机限额统计 → `shortfall` → 并发执行 AI 清洗与原始响应落盘 → 组装 `UnifiedResponseDTO`）。
- `search/fuse.rs`：`fuse_votes()`（按规范化 URL 聚票、单家按 `source_rank` 排序、多家 RRF 排序、`max_per_host` 限额与统计回写）。
- `search/origin.rs`：`resolve_origin_response_max_bytes()`、`resolve_platypus_tmp_root()`（直接读取进程环境变量 `TMPDIR`）、`serialize_origin_payload()`、`cleanup_expired_origin_dirs()`（24h TTL）、`write_origin_responses()`（目录 `0o700`、文件 `0o600`、`create_new`、属主与符号链接校验、不可写静默降级）。
- `ai/mod.rs`、`ai/clean.rs`：`clean_unified_results()`（开关/前置条件、输入 ≤64 KiB、system prompt 构造、整体超时、结果回填、失败日志）。
- `ai/openai.rs`：`openai_base_url()`（路径归一化为末段 `v1`）、`should_retry()`、`retry_delay_ms()`、`clean_with_openai()`（OpenAI Chat Completions，非流式与 SSE 流式）、`read_completion_stream()`（SSE 行解析，CR/LF/CRLF）。
- `ai/links.rs`：`find_newly_added_link()`（基于 `pulldown-cmark` 的 Markdown 链接/图片/引用定义、HTML `href/src/action/cite/formaction/poster`、`srcset`、裸自动链接、双基准 https/http WHATWG URL 归一化与 HTML 实体解码校验，忽略代码块内引用定义）。
- `ai/failure.rs`：`AIFailureCategory`（`ai_config_error`/`ai_timeout`/`ai_upstream_http_error`/`ai_upstream_error`/`ai_invalid_output`/`ai_failed`）、`write_ai_error_log()`。
- `providers/mod.rs`：`WebAdapter` trait（核心方法：`capabilities`、`patch_scalar_only`、`decode`、`plan`、`build_request`、`has_custom_read_response`、`read_response`、`extract_rows`、`has_custom_origin_payload`、`extract_origin_payload`、`map_hit`；除 `capabilities`/`plan`/`build_request`/`extract_rows`/`map_hit` 外均有默认实现）与 `WebProviderDescriptor`（`name`/`tier`/`supports_unified_dto`/`fusion_order`/`required_config`/`options`/`protected_paths`/`summary`/`platypus_provider_description`/`adapter`）、`BuiltRequest`。
- `providers/registry.rs`：`all_descriptors()`（15 家注册顺序）、`validate_registry()`（唯一性、非空描述、C 档零 `required_config`、非 C 档必须配置、`fusion_order` 唯一、系数校验：unified 须 `> 0`、非 unified 须 `>= 0`、选项与保留名/受保护路径冲突校验）、`find_web_provider()`、`all_web_provider_ids()`、`unified_web_provider_ids()`、`get_web_providers_by_tier()`、`default_rrf_coefficient()`、`format_provider_list()`、`collect_configured_secrets()`。
- `providers/helpers.rs`：`as_text()`/`as_object()`、`require_api_key()`、`build_headers()`、`endpoint_url()`、`assert_object_body()`、`extract_results_array()`、`build_get_url()`（覆盖 base URL 中同名查询键）、基于 `scraper` 的 HTML 活动 DOM 遍历与可见文本提取（跳过 `template`、非 HTML 命名空间与不可见标签）。
- `providers/<id>.rs`：15 个已注册适配器（`exa`/`keenable`/`perplexity`/`epochal`/`parallel`/`brave`/`tavily`/`anysearch`/`you`/`tinyfish`/`linkup`/`parallel_free`/`bing_web`/`zhihu`/`doubao`）与未注册的 `quark.rs`。
- `rust/tests/integration.rs`：12 个集成测试函数（7 个 `#[test]` + 5 个 `#[tokio::test]`）。

---

## 4. 构建与验收标准（Rust）

在 `rust/` 目录执行：

```bash
cargo test --locked
cargo build --release --locked
```

- 测试：`rust/tests/integration.rs` 共 12 个测试函数，覆盖注册表/帮助/列表不变量（15 注册、13 unified、Z 档、`quark` 未注册）、`.env` 解析与查询语言检测、日期与预检规则、补丁安全沙箱、不可见 Unicode / URL 规范化 / Bing `/ck/a` 解码、密钥脱敏与 AI 链接守卫、多渠道路由与 MCP/HTML/失败落盘/AI 清洗端到端、超时保留 HTTP 200 状态、OpenAI SSE 与重试、其余 8 家渠道端到端 Mock、`--provider`/`--providers` 与 Z 档错误边界。其中 `p2_2_openai_sse_bare_cr_eof_and_retry` 设置的环境变量名为 `PLATYPUS_AI_STREAM`，而实现读取 `PLATYPUS_AI_STREAMBLE`，静态核对存在不一致。测试逐项说明与已知事项见 [rust/README.md](rust/README.md)。
- 构建：release 配置为 `lto = true`、`codegen-units = 1`、`opt-level = "z"`、`strip = true`，产物 `rust/target/release/platypus`（Windows 为 `platypus.exe`）。
- CI：`.github/workflows/build.yml` 仅 `workflow_dispatch` 手动触发，5 个目标（linux x86_64 / linux aarch64 / macos x86_64 / macos aarch64 / windows x86_64），原生目标执行 `cargo test --locked`。详见 [rust/README.md](rust/README.md)。

---

## 5. 环境变量总表（按源码 `get_config()` / `env::var()` 核对）

| 变量 | 默认值 | 说明 |
|---|---|---|
| `PLATYPUS_AI_FORMAT` | 无（必须为 `openai`） | 启用 `--sanitized_by_ai` 且进入清洗阶段时校验，缺失或不等于 `openai` 记 `ai_config_error` |
| `PLATYPUS_AI_API_KEY` | 无（必需） | AI 清洗密钥，同时纳入失败原因/错误日志的密钥脱敏集合 |
| `PLATYPUS_AI_MODEL` | 无（必需） | 模型名；同时用于错误日志渠道标签 `ai-clean(<model>)` |
| `PLATYPUS_AI_BASE_URL` | `https://api.openai.com/v1` | 仅 `http`/`https`、禁内联凭据；路径归一化为「去掉最后一段后补 `/v1`」，再拼 `/chat/completions` |
| `PLATYPUS_AI_TIMEOUT` | `120`（秒） | 整数秒，`1..=2147483`；`--ai-timeout` 优先于它；非法值在清洗阶段记 `ai_config_error` |
| `PLATYPUS_AI_STREAMBLE` | 未设置 | **仅当严格等于 `"true"`** 时启用 SSE 流式（代码只读此名，`PLATYPUS_AI_STREAM` 不被读取） |
| `PLATYPUS_<PROVIDER>_API_KEY` | 无 | A/B 档 11 家与 Z 档 2 家必需；名称见 2.1 表 |
| `PLATYPUS_<PROVIDER>_BASE_URL` | 见 2.3 表 | 前缀覆写；Z 档当前不读取 |
| `PLATYPUS_RRF_COEFFICIENTS_ZH` | 无 | `--providers` 融合模式下，查询语言为中文时优先；否则回退通用值 |
| `PLATYPUS_RRF_COEFFICIENTS_EN` | 无 | 查询语言为英文时优先；否则回退通用值 |
| `PLATYPUS_RRF_COEFFICIENTS` | 无 | 通用回退；JSON 对象 `{ "<unified渠道>": 正数 }`，非法直接 `PreflightError` |
| `PLATYPUS_ORIGIN_RESPONSE_MAX_BYTES` | `2097152`（2 MiB） | 仅纯数字且 ≥1 生效，否则回退默认；同时用作非 200 错误体读取上限 |
| `TMPDIR` | 系统临时目录 | **仅从进程环境变量读取**（不经 `--env` 文件）；落盘根为 `$TMPDIR/platypus` |

`--env <文件>` 的键只通过 `get_config()` 参与上述所有 `PLATYPUS_*` 配置，且文件键优先、空值遮蔽进程环境变量；`TMPDIR` 例外。

---

## 6. 遗留 TS 资产说明

- `source-code/`（TypeScript 源码与构建脚本）与 `scripts/platypus.js`（esbuild 单文件 CJS 产物）与 `lts` 分支逐字节相同，是 lts 实现的历史资产；`rust` 分支的运行时是 `rust/target/release/platypus`，CI 只构建 Rust，不构建也不测试 TS。
- 遗留 TS 的渠道集合为旧口径（含 `quark`、无 `zhihu`/`doubao`/Z 档，也无 `--providers` 拆分），不能作为当前 CLI 行为依据；其定位与命令见 [source-code/README.md](source-code/README.md)。
