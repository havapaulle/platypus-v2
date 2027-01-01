# Platypus 架构与决策金标准（v2 / rust_v2 分支）

**适用范围：`rust_v2` 分支（HEAD `ecc591d`，2027-01-01），方案2 实现（最小集 + DTO 对齐文档 + extra CLI 转 JSON）。最后更新：2027-01-02。**

本文档是 `rust_v2` 分支的架构金标准、渠道矩阵与 Rust 代码地图，全部口径以 `rust/src/`、`rust/tests/integration.rs` 与 `.github/workflows/build.yml` 为准。运行时为 Rust 二进制 `platypus`（`rust/`）；仓库中的 `source-code/` 与 `scripts/platypus.js` 是遗留 TypeScript 源码/产物，不是本分支运行时。

---

## 1. 决策金标准（D1–D8）

| 编号 | 决策 | rust_v2 实施标准 |
|---|---|---|
| **D1** | 单渠道与多渠道入口分离 | `--provider <渠道>` 仅接受**单个已注册渠道**（传逗号、`all`、`alevel`/`blevel`/`clevel` 直接预检报错）；`--providers <渠道1,渠道2\|alevel\|blevel\|clevel\|all>` 用于多渠道并发融合，仅接受 `supports_unified_dto=true` 的渠道。二者互斥且必填其一（`list`/`--help` 除外）。旧 `search <渠道>` 与 `--ai` 给出迁移报错；`PLATYPUS_PRIORITY` 等优先级模式已彻底移除。 |
| **D2** | 全部闭区间日期 | `--after A`（含 A）、`--before B`（含 B）、`--between S,E`（含 S 与 E，允许 `S=E`）；`--between` 不得与 `--after`/`--before` 混用，`--after` 不得晚于 `--before`，`--between` 起点不得晚于终点。排他日期上游按需派生：Perplexity 上界 `U+1`；Tavily `start_date=L-1`、`end_date=U+1`；Brave 缺失边补哨兵 `1970-01-01`/今天 UTC。日期溢出/不可表示在单家预检报错，多渠道跳过并记 `date_range_unrepresentable`（Brave/Linkup 分别为 `brave_date_range`/`linkup_date_range`，Bing 为 `date_not_supported`）。 |
| **D3** | 注册表与四档 | 注册表 `all_descriptors()` 实际注册 **15 家**：A 档 5（`exa`/`keenable`/`perplexity`/`epochal`/`parallel`）、B 档 6（`brave`/`tavily`/`you`/`anysearch`/`tinyfish`/`linkup`）、C 档 2（`parallel_free`/`bing_web`）、Z 档 2（`zhihu`/`doubao`）。其中 13 家 `supports_unified_dto=true`（A+B+C），Z 档 2 家 `supports_unified_dto=false`，不出现在 `--providers` 候选中、不可用于 `--providers`。`quark` 仅有源码模块/`WebId` 变体/L2 YAML，**未注册**（不在 `all_descriptors()`、不在 `list`，`--provider quark` 报未知渠道）。Z 档当前为占位适配器：传标准 DTO 字段会先在预检报错“不支持统一搜索 DTO 标准字段”，不传标准字段时执行期返回“暂未接入主程序统一执行流”。 |
| **D4** | 方案2 参数模型（通用 CLI→JSON 融合层） | 各渠道 `static OPTIONS: &[OptionSpec] = &[];`（已清空历史手写选项）。单渠道下，公共交集（标准 DTO）字段由代码适配；其余任意 `--foo val` / `--a.b.c val` 由 `search/patch.rs::cli_args_to_json()` 自动推断类型、展开嵌套、重复聚合为数组，然后进入与 `--extra-json` **同一套**安全校验与合并管线（受保护路径、敏感字段、64 KiB、16 层、GET 标量）。`--extra-json` / `--extra-json-file` 保留为显式精确 JSON 通道，与上游参数透传互斥，仅单渠道可用。多渠道只收公共交集与全局控制，携带任何上游参数或 `--extra-json` 整批预检失败。 |
| **D5** | 统一响应 JSON v2 与原始响应落盘 | `schema_version: 2`；`mode` 为 `single`/`fusion`；三态 `providers` 统计 + `successful_providers` + `failures[]` + `skipped[]`；`ok = 至少一家成功`；`results[]` 带 `score`（单渠道为 `null`）、`url`（无协议头展示形式）、`providers`、`source_ranks`。有落盘载荷的成功渠道（JSON API 与 `parallel_free`；`bing_web` 成功不写文件）与失败渠道的原始响应按 `$TMPDIR/platypus/origin-responses/<uuid>/<provider>.json` 落盘（默认 2 MiB/文件，`PLATYPUS_ORIGIN_RESPONSE_MAX_BYTES` 可配）；`bing_web`（及未注册 `quark`）的 200 反爬/解析失败仅保存错误摘要对象、不落 HTML；`skipped` 渠道不写；stdout 的 `failures[].reason` 严格脱敏，超过 160 字符时取前 160 字符并追加 `…`（最长 161 字符）。 |
| **D6** | 强制轻量清洗 + RRF 后 AI 清洗与错误日志 | 不可见 Unicode 清洗始终启用（`title`/`snippet` 在截断与 `--title_contains` 匹配前执行）；保留 `\t`/`\n`/`\r`、ZWNJ/ZWJ/LRM/RLM 与 `U+FE0F`。AI 清洗（`--sanitized_by_ai`）在融合排序之后，仅向模型发送非空 `snippet` 的 JSON 字符串数组（不发搜索词、标题、URL、`rank`、分数、渠道），靠数组顺序本地对应；严格校验条数、纯字符串、非空、长度不超过原文、不新增链接；不改变排序、不覆盖原 `snippet`，成功写 `cleaned_snippet`，失败回退原结果并写 `$TMPDIR/platypus/ai-errors-log-<uuid>.txt`（`ai_error_log` 为路径或 `null`）。搜索成功仍退出 0。 |
| **D7** | L1/L2 双层渠道文档 | **L1**：`platypus --provider <渠道> --help`（或 `help`）动态格式化分档、环境变量、默认 RRF/传输/日期支持、适配器默认参数、常用上游参数、受保护路径、DTO 映射与 L2 路径。**L2**：`references/provider-cli/<渠道>.yaml` 共 **16 份**（15 注册 + `quark`），含 `standard_dto_flags` 与 `provider_flags`，由 `scripts/gen-provider-docs.py`（Python 标准库，联网抓 9 家 OpenAPI + 7 家手工字典）生成，**只写 YAML**，不生成/更新 `references/providers.md`。`references/providers.md` 为人工维护的 16 行索引与官方文档 URL 表。 |
| **D8** | 安全与信任边界 | 上游参数透传（`cli_args_to_json`）与 `--extra-json` 共用受保护路径（含标准 DTO 生成字段的祖先/后代）、原型污染键（`__proto__`/`constructor`/`prototype`）、传输/鉴权/请求控制字段（`api_key`、`token`、`authorization`、`cookie`、`headers`、`url`、`endpoint`、`baseurl`、`method`、`stream`、`timeout`、`retries` 等）与含点号键拦截；**保留参数名（`RESERVED_FLAGS`）只在 CLI 上游参数透传（`cli_args_to_json`）与注册表校验中检查，`parse_patch_text`/`apply_patch` 不检查**（与保留名同名的上游字段需改用 `--extra-json` 显式传入）；`--extra-json-file` 仅普通本地文件（拒绝 URL/`file:`/`/dev/`，≤64 KiB，UTF-8）；GET 渠道补丁仅顶层标量且编码长度受限（1024 字符，合并后 4096）。`--provider-timeout` 默认 30 秒；请求不跟随重定向；上游错误与日志脱敏；LLM 输入被视为不可信网页文本，输出校验防新增链接。 |

---

## 2. 渠道矩阵（15 家已注册）

### 2.1 总表

> `RRF` = 默认 RRF 系数（`list.default_rrf_coefficient`）；单渠道模式 `providers[x].coefficient` 统计值固定为 `1.0`，仅融合模式使用上表默认值或环境变量覆写。`Key` 为 `required_config`（C 档为空=`free: true`）。`默认参数` 为 `plan()` 写入上游请求的默认值。

| 渠道 | 档 | Key | RRF | 传输/响应 | 默认参数与端点 | 日期策略（全部闭区间） | 域名/路径下推 |
|---|---|---|---|---|---|---|---|
| `exa` | A | `PLATYPUS_EXA_API_KEY` | 1.5 | POST / JSON (`/search`) | `type=auto`；`contents.highlights=true`（遇到 `--contents.highlights.*` 自动升级为对象） | `startPublishedDate=L T00:00:00.000Z`、`endPublishedDate=U T23:59:59.999Z`；无本地日期复核 | 仅单域（`site_path` 仅取主机，或 1 个 include）下推 `includeDomains`；多域包含与排除本地后筛 |
| `keenable` | A | `PLATYPUS_KEENABLE_API_KEY` | 1.5 | POST / JSON (`/v1/search`) | `mode=pro`；`snippet_max_length=<snippet_max_chars>`（仅 180–10000 时写入） | `published_after=L`、`published_before=U`（`YYYY-MM-DD`）；无本地复核 | 1 域下推 `site`；`exclude_domains` 下推；多域包含本地后筛 |
| `perplexity` | A | `PLATYPUS_PERPLEXITY_API_KEY` | 1.5 | POST / JSON (`/search`) | `search_type=web` | `search_after_date_filter=MM/DD/YYYY(L)`、`search_before_date_filter=MM/DD/YYYY(U+1)`（次日排他；溢出 `date_range_unrepresentable`）；无本地复核 | `search_domain_filter` 多域包含下推；排除本地后筛 |
| `epochal` | A | `PLATYPUS_EPOCHAL_API_KEY` | 1.5 | POST / JSON (`/v1/search`) | `include_text=false`；`max_snippet_characters=<snippet_max_chars>`（1–10000） | `published_after=L T00:00:00Z`、`published_before=U T23:59:59Z`；无本地复核 | `domains`（先剔除被排除命中的域名）+ `exclude_domains` 下推；多域包含 |
| `parallel` | A | `PLATYPUS_PARALLEL_API_KEY` | 1.5 | POST / JSON (`/v1/search`) | `mode=fast`；`search_queries=[query]`；`advanced_settings.max_results=count` | 下推 `advanced_settings.source_policy.after_date=L`；存在上界时本地 `calendarDay` 复核 `[L,U]`（`dates: lowerOnly`） | `source_policy.include_domains`（支持 `site_path` 的 `host+path`）、`exclude_domains` 下推 |
| `brave` | B | `PLATYPUS_BRAVE_API_KEY` | 1.0 | GET / JSON (`/res/v1/web/search`) | `result_filter=web`（护栏：仅 `web\|news`） | `freshness=LtoU`（缺 L 补 `1970-01-01`，缺 U 补今天 UTC；`from>to` → `brave_date_range`）；无本地复核 | `q` 追加 `site:`（多域用 `(site:a OR site:b)`，总长 ≤400 否则回退原查询）；排除本地后筛 |
| `tavily` | B | `PLATYPUS_TAVILY_API_KEY` | 1.0 | POST / JSON (`/search`) | `search_depth=basic`（`--help` 的默认提示写有 `topic=general`，但 `plan()` 只写入 `search_depth=basic`，`topic` 缺省由上游决定） | `start_date=L-1`、`end_date=U+1`、`filter_by_published_date=true`（边界不可表示 → `date_range_unrepresentable`）；无本地复核 | `include_domains` 多域下推；排除本地后筛 |
| `you` | B | `PLATYPUS_YOU_API_KEY` | 0.8 | POST / JSON (`/v1/search`) | `extraction.extraction_mode=highlights`；查询含汉字自动加 `language=ZH-HANS` | 双边 `freshness=LtoU`；仅单边时本地 `calendarDay` 复核（`time: "local"`，`dates: pairOnly`） | `include_domains` 多域下推；无包含时才下推 `exclude_domains`（二者互斥）；`exclude` 仍本地过滤 |
| `anysearch` | B | `PLATYPUS_ANYSEARCH_API_KEY` | 0.5 | POST / JSON (`/v1/search`) | `format=markdown` | 纯本地 `utcDay` 复核（`time: "local"`，`dates: local`） | 无下推（`include: none`），全部本地后筛 |
| `tinyfish` | B | `PLATYPUS_TINYFISH_API_KEY` | 0.5 | GET / JSON (`/`) | 无强制默认参数；GET 顶层标量；无原生条数参数；`count: local` | `after_date=L`、`before_date=U`；无本地复核 | `include_domains`/`exclude_domains` 逗号 CSV 下推（CSV 合计长度 ≤1000，否则不下推） |
| `linkup` | B | `PLATYPUS_LINKUP_API_KEY` | 0.5 | POST / JSON (`/v1/search`) | `depth=standard`；`outputType=searchResults`（护栏：必须保持 `searchResults`） | 任一日期 `≤1970-01-01` → `linkup_date_range`；同日（`L==U`）仅传 `toDate=U` 并本地 `ExactDay`；否则 `fromDate=L`、`toDate=U`；`dates: strictPair` | `includeDomains` + `excludeDomains` 下推 |
| `parallel_free` | C | 无（免 Key） | 0.8 | POST / MCP (`/mcp`, JSON/SSE) | JSON-RPC `tools/call web_search`；`objective=query`；`search_queries=[query]`（1–3 个包含域名时改为逐域 `query site:d`）；`count: local` | 纯本地 `calendarDay` 复核（`time: "local"`，`dates: local`） | 1–3 个包含域名按 `site:` 写入 `search_queries`；排除本地后筛 |
| `bing_web` | C | 无（免 Key） | 0.5 | GET / HTML (`/search`) | `mkt=zh-CN`（查询含汉字）否则 `en-US`；HTTP 客户端不跟随重定向；解析 HTML 结果页 | **不支持**：任何日期参数 → 单家预检报错，多渠道跳过 `date_not_supported`（`dates: unsupported`） | `q` 追加 `site:` / `-site:` 子句（每步追加后总长 ≤400 字符） |
| `zhihu` | Z | `PLATYPUS_ZHIHU_API_KEY` | 0.0 | POST（占位） | 占位适配器；`decode`/`plan`/`build_request`/`extract_rows` 均返回 `UNSUPPORTED_REASON` | 不支持（`dates: unsupported`） | 占位 |
| `doubao` | Z | `PLATYPUS_DOUBAO_API_KEY` | 0.0 | POST（占位） | 同 `zhihu`（占位，返回“暂未接入主程序统一执行流”） | 不支持（`dates: unsupported`） | 占位 |

**`quark`（未注册）**：`rust/src/providers/quark.rs` 有完整 C 档适配器定义（GET `https://quark.sm.cn/s`、免 Key、RRF 0.5、`count: local`、本地 `utcDay` 日期复核、HTML 卡片解析、`patch_scalar_only=true`、`PLATYPUS_QUARK_BASE_URL`），但未加入 `all_descriptors()`。`references/provider-cli/quark.yaml` 已存在但不对应任何可调用路径；`list` 只有 15 行。

### 2.2 认证与上游根地址

- 默认上游根地址与固定后缀（`PLATYPUS_<PROVIDER>_BASE_URL` 前缀覆写，去尾斜杠后拼后缀）：
  - `exa` `https://api.exa.ai` + `/search`；`keenable` `https://api.keenable.ai` + `/v1/search`；`perplexity` `https://api.perplexity.ai` + `/search`；`epochal` `https://api.epochal.com` + `/v1/search`；`parallel` `https://api.parallel.ai` + `/v1/search`；`brave` `https://api.search.brave.com` + `/res/v1/web/search`；`tavily` `https://api.tavily.com` + `/search`；`anysearch` `https://api.anysearch.com` + `/v1/search`；`you` `https://ydc-index.io` + `/v1/search`；`tinyfish` `https://api.search.tinyfish.ai` + `/`；`linkup` `https://api.linkup.so` + `/v1/search`；`parallel_free` `https://mcp.parallel.ai` + `/mcp`；`bing_web` `https://www.bing.com` + `/search`；`quark`（未注册）`https://quark.sm.cn` + `/s`。
  - 环境变量名：`PLATYPUS_EXA_BASE_URL`、`PLATYPUS_KEENABLE_BASE_URL`、`PLATYPUS_PERPLEXITY_BASE_URL`、`PLATYPUS_EPOCHAL_BASE_URL`、`PLATYPUS_PARALLEL_BASE_URL`、`PLATYPUS_BRAVE_BASE_URL`、`PLATYPUS_TAVILY_BASE_URL`、`PLATYPUS_ANYSEARCH_BASE_URL`、`PLATYPUS_YOU_BASE_URL`、`PLATYPUS_TINYFISH_BASE_URL`、`PLATYPUS_LINKUP_BASE_URL`、`PLATYPUS_PARALLEL_FREE_BASE_URL`、`PLATYPUS_BING_WEB_BASE_URL`（以及未注册代码中的 `PLATYPUS_QUARK_BASE_URL`）。
- 鉴权头：`exa` `x-api-key`；`keenable` `X-API-Key`（另附 `X-Keenable-Title: Platypus`）；`perplexity` `Authorization: Bearer`；`epochal` `x-api-key`；`parallel` `x-api-key`；`brave` `Accept: application/json` + `X-Subscription-Token`；`tavily` `Authorization: Bearer`；`anysearch` `Authorization: Bearer`；`you` `X-API-Key`；`tinyfish` `Accept: application/json` + `X-API-Key`；`linkup` `Authorization: Bearer`；`parallel_free` `Content-Type` + `Accept: application/json, text/event-stream`；`bing_web` 浏览器 UA + `Accept` + `Accept-Language`。
- 基础地址校验（`providers/helpers.rs::endpoint_url`）：只允许 `http`/`https`，拒绝含 `user:pass` 内联凭据的 URL；非法地址在发包阶段报 `request_error`，错误中不回显输入值。

### 2.3 分档、免 Key 与 `list` 字段

- **A 档（5）**：需 Key 高质量，RRF 1.5；**B 档（6）**：需 Key 高性价比，RRF 1.0/0.8/0.5；**C 档（2）**：免 Key（`free: true, configured: true`），RRF 0.8/0.5；**Z 档（2）**：需 Key、占位、`supports_unified_dto=false`、RRF 0.0。
- `list` 输出为 JSON 数组，按 `tier`（A→B→C→Z）再按 `name` 升序；每项字段：
  - `name`（`WebId` snake_case 字符串）、`tier`（`"A"`/`"B"`/`"C"`/`"Z"`）、`tier_label`（`需 Key 高质量`/`需 Key 高性价比`/`免费兜底免 Key`/`专属参数特殊渠道`）、`free`（`tier == C`）、`supports_unified_dto`、`configured`（`required_config` 全部非空）、`required_config`、`default_rrf_coefficient`、`dates_support`、`summary`、`platypus_provider_description`。
  - `dates_support` 取值：`bounds`（exa/keenable/perplexity/epochal/tavily/tinyfish）、`lowerOnly`（parallel）、`sentinel`（brave）、`pairOnly`（you）、`local`（anysearch/parallel_free）、`strictPair`（linkup）、`unsupported`（bing_web/zhihu/doubao）。

### 2.4 RRF 与语言权重

- 半衰期公式：每条投票 `contribution = coefficient / (60 + source_rank)`（`source_rank` 从 1 开始，为渠道原始结果序号）。
- 融合模式：按 `canonical_url` 聚合投票求和为 `score`；排序键依次为 `score` 降序、组内最佳 `source_rank` 升序、`canonical_url` 字典序。单渠道模式：按最佳 `source_rank` 排序，`score` 序列化为 `null`。
- 查询语言判定 `detect_query_language()`：忽略空白字符后，汉字码点占比 ≥51% → 中文；ASCII 字母占比 ≥51% → 英文；否则 Other。
- 系数覆写（仅融合模式）：中文优先 `PLATYPUS_RRF_COEFFICIENTS_ZH`，英文优先 `PLATYPUS_RRF_COEFFICIENTS_EN`，非空才生效；否则回退 `PLATYPUS_RRF_COEFFICIENTS`。值必须是 JSON 对象，键必须是 `supports_unified_dto=true` 的渠道名，值为有限正数；非法整体预检报错（不回退）。未在对象中出现的渠道保留其默认系数。

### 2.5 候选数与限额

- 单家候选数 `count = min(limit × (1 或 2), 10)`，写入被执行渠道的 `providers[x].requested`（`skipped` 渠道使用空统计，`requested: 0`）；当存在任一通用本地过滤条件（`--title_contains`、`--url_contains`、`--site_path`、`--max_per_host`、非空 include/exclude）或该渠道本次启用本地日期复核（`you` 单边、`parallel` 有上界、`anysearch`/`parallel_free`/`linkup` 同日、未注册的 `quark`）时倍数取 2，否则取 1。
- `--limit` 允许 1–50，因此 `--limit > 10` 时单家上游请求仍最多 10 条候选，最终结果可能不足 `limit`（`shortfall > 0`，`shortfall_reason` 说明“候选经筛选、去重及主机限额后不足；未补发请求”）。
- `count: local` 渠道（`tinyfish`、`parallel_free`；未注册的 `quark`）不向上游发送条数参数；`count` 只用于执行渠道的 `requested` 统计（`skipped` 渠道为 0）与本地候选规划，不会裁剪上游返回的行列表，最终 `results` 始终由融合阶段按 `--limit` 截断。
- `--max_per_host` 在融合排序后按结果最佳命中主机（精确主机名，子域另计）限额；超限整组丢弃，并把丢弃数回写到组内各渠道统计：`filtered += n`、`accepted -= n`、`dropped_by_reason.max_per_host += n`。

---

## 3. 方案2 参数机制（通用 CLI→JSON 融合层）

### 3.1 管线位置与关键代码

1. `search/options.rs::parse_search_request()` 把顶层包装参数解析为 `SearchRequestDTO`：公共标志进入 `CommonDTO`；其余非公共 `--xxx` token（含 `=` 写法）作为 `CliArgument { path, raw }` 收集到 `extension`；`--extra-json`/`--extra-json-file` 解析为 `patch`。多渠道模式下 `extension` 非空或带 `patch` 直接预检报错。
2. `search/executor.rs::prepare_batch()` 对每个渠道按 `desc.options` 中注册的 `flag` 划分出 `registered_tokens` 与 `unregistered_tokens`，**先**调用 `desc.adapter.decode(&registered_tokens, ...)`（当前 16 个渠道模块的 `OPTIONS` 均为空数组，注册集为空，普通渠道返回 `{}`；Z 档 `decode` 无视 token 直接返回 `UNSUPPORTED_REASON`，整批预检失败），**再**对非空 `unregistered_tokens` 调用 `search/patch.rs::cli_args_to_json(&unregistered_tokens, desc.protected_paths)` 生成 `JsonObject`。因此 Z 档即使带上游标志也会先在 `decode` 阶段返回占位错误。
3. 生成的 patch 对象与 `plan()` 的 `defaults`、公共交集 `generated` 一起交给 `search/schema.rs::merge_provider_params()`，最后经 `search/patch.rs::apply_patch()` 与显式 `--extra-json` 走同一套校验/合并逻辑。`--extra-json`/`--extra-json-file` 与上游透传同时出现时在 `options.rs`（预检）与 `prepare_batch()` 两处均报“与渠道专属参数互斥”。
4. `schema.rs::decode_extension_args()` 仍保留给未来注册 `OptionSpec` 的路径（常规类型解码、互斥、重复校验），当前因 `OPTIONS` 为空不会产生注册项；`--provider <渠道> --help` 中“内置强校验专属选项”段落仅在 `options` 非空时出现。

### 3.2 CLI 参数直传规则（`cli_args_to_json`）

| 规则 | 行为 |
|---|---|
| 取值方式 | `--foo val`、`--foo=val`；无值开关 → `true`；值不能以 `--` 开头（否则视为无值并把下一个 token 当新参数） |
| 类型推断 `infer_cli_value` | `true`/`false` → 布尔；`null` → null；`^-?(?:0\|[1-9]\d*)$` 且绝对值 ≤ `9007199254740991` → 整数；`^-?(?:0\|[1-9]\d*)\.\d+$` 且有限 → 浮点；以 `[`…`]` 或 `{`…`}` 包裹且能解析为 JSON 数组/对象 → 对应结构；其余 → 字符串（不支持科学计数、前导零、`+` 号等） |
| 点号嵌套 | `--a.b.c val` → `{"a":{"b":{"c":val}}}`；最多 16 段；空段与 `__proto__`/`constructor`/`prototype` 非法 |
| 重复标志 | 同一叶子重复出现：首次标量 → 第二次起聚合成数组 `[v1,v2,...]`；已是数组则继续追加 |
| 对象合并 | 同路径已有对象且新值也是对象 → 递归合并；已有布尔且新值是对象 → 升级为对象（用于覆盖 `contents.highlights: true` 等默认开关）；对象与非对象互相覆盖 → 报错；中间父路径为布尔时会自动升级为对象再写入子键；中间父路径为字符串/数字/数组等其他非对象值 → 报“参数路径冲突” |
| 保留与受保护 | 路径全名或首段命中 `RESERVED_FLAGS`（`provider`/`providers`/`search`/`limit`/`include_domains`/`exclude_domains`/`snippet_max_chars`/`title_contains`/`url_contains`/`site_path`/`max_per_host`/`after`/`before`/`between`/`help`/`list`/`env`/`ai`/`sanitized_by_ai`/`prompt`/`ai-timeout`/`provider-timeout`/`extra-json`/`extra-json-file`）拒绝；路径与渠道 `protected_paths` 相等/为祖先/为后代均拒绝 |
| 安全字段 | 生成对象再经 `assert_patch_safe_fields`：禁止空键、点号键、原型键及 `FORBIDDEN_FIELD_NAMES`（归一化小写去 `-`/`_` 后匹配：`apikey`、`accesstoken`、`refreshtoken`、`authtoken`、`token`、`secret`、`clientsecret`、`password`、`passwd`、`authorization`、`auth`、`bearer`、`credential(s)`、`cookie`、`setcookie`、`xapikey`、`xsubscriptiontoken`、`proxy`、`proxyurl`、`endpoint`、`baseurl`、`baseuri`、`url`、`uri`、`method`、`httpmethod`、`headers`、`header`、`redirect(s)`、`followredirect(s)`、`callback`、`callbackurl`、`webhook`、`webhookurl`、`notifyurl`、`stream`、`streaming`、`timeout`、`timeoutms`、`retries`、`retry`、`maxretries`；另有大小写不敏感正则 `(?i)^(?:.*[_-])?api[_-]?key$`） |
| 大小限制 | 序列化后 JSON ≤ 64 KiB（65536 字节） |
| GET 渠道限制 | `patch_scalar_only()` 为真的渠道（`brave`、`tinyfish`、`bing_web`；未注册的 `quark`）走 `apply_patch` 标量校验：顶层只允许字符串、有限数、布尔（不允许 null/对象/数组）；补丁自身 URL 编码后 ≤1024 字符，合并后整条 GET 查询串 ≤4096 字符 |
| 合并顺序 | `defaults` ← 公共交集 `generated`（顶层对象做一层浅合并）← 历史 `extra`（当前为空）← 显式 `--extra-json` 或 CLI 生成 patch（`apply_patch` 深合并） |

> 由于自动类型推断会把形如 `"true"`、`"123"`、`"[a]"` 的字符串转成非字符串，需要精确字符串类型（如数字 ID、布尔样字符串）时请使用 `--extra-json` 显式传入 JSON。

### 3.3 `--extra-json` / `--extra-json-file` 规则

- 仅 `--provider` 单渠道可用；与上游参数直传、以及 `--extra-json` 与 `--extra-json-file` 两两互斥；同一标志只能出现一次。
- 输入限制：必须是**单一**合法 JSON 对象（严格解析：拒绝重复成员名、未转义控制字符、非有限数字、JSON 后多余内容、根非对象）；≤64 KiB；嵌套深度 ≤16；键不得为空、不得含 `.`、不得为 `__proto__`/`constructor`/`prototype`、不得命中上述禁止字段。\n- `--extra-json` **不做保留参数名（`RESERVED_FLAGS`）检查**（保留名仅在上游参数透传与注册表校验中拦截）；请自行避免写入 `provider` 等保留字段。
- `--extra-json-file <路径>`：路径不得有首尾空白、不得为空；拒绝 `://`、`file:`、`/dev/`；必须是已存在的普通文件（非目录/设备/符号链接目标按 `metadata` 判定为普通文件）；≤64 KiB；必须为合法 UTF-8。
- 合并约束（`apply_patch`）：保护集合 = 渠道 `protected_paths` + `generated`（标准 DTO 生成参数）的所有叶子路径；补丁不能命中保护路径本身或其后代，也不能用非对象整体替换保护路径的祖先（允许在非空对象祖先下写入非保护兄弟字段）；布尔→对象升级与对象/非对象覆盖规则同 3.2；GET 渠道额外执行标量/长度校验。

### 3.4 渠道护栏（通过任何入口传入都会在 `plan()` 校验）

- `brave`：`result_filter` 仅 `web` 或 `news`。
- `linkup`：`outputType` 必须为 `searchResults`（否则统一解析失败）。
- `keenable`：`disable_cards=true` 不能与 `moderation=moderate|strict` 或 `safety_mode`（非 `off`/非空）同用。
- `perplexity`：`last_updated_after_filter` / `last_updated_before_filter` 必须是合法 `MM/DD/YYYY`；`search_recency_filter` 不能与公共日期参数同用。
- `tavily`：`days` 仅 `topic=news` 时有效；`days` 或 `time_range` 不能与公共日期参数同用。
- `tinyfish`：`recency_minutes` 不能与公共日期参数同用；有日期时 `domain_type=research_paper` 报错。
- `epochal`：下推 `domains` 前剔除被 `exclude_domains` 命中的域名；若全部被剔除则返回输入错误“域名或站点路径条件互斥”。
- 通用（`options.rs`）：`--include_domains`/`--exclude_domains` 匹配均含子域（`host == d` 或 `host` 以 `.d` 结尾）；仅当 ① include 非空且全部被 exclude 覆盖、② `--site_path` 主机命中 exclude、③ include 非空且 `--site_path` 主机不在 include 内时预检报“域名或站点路径条件互斥”，部分重叠仍允许并由本地后筛同时执行。`--site_path` 主机为精确匹配（不含子域）。`--after`/`--before`/`--between` 关系校验。

### 3.5 Z 档（`zhihu`/`doubao`）与未注册 `quark` 的真实行为

- `zhihu`/`doubao` 的 `OPTIONS` 为空、`supports_unified_dto=false`、`required_config` 各需一个 Key。
- `parse_search_request`：单渠道模式下若出现任何标准 DTO 字段（`--search`/`--limit`/`--snippet_max_chars`/`--max_per_host`/`--title_contains`/`--url_contains`/`--site_path`/`--after`/`--before`/`--between`/`--include_domains`/`--exclude_domains`）→ 预检报错“仅支持渠道专属参数模式，不支持统一搜索 DTO 标准字段”；不传标准字段时（可传 `--extra-json` 或上游标志，也可不传）`query` 为空串，可通过对 `parse_search_request` 的解析。
- `prepare_batch` 先调用 `ZhihuAdapter::decode()` / `DoubaoAdapter::decode()`（早于 `cli_args_to_json`），固定返回 `UNSUPPORTED_REASON`：“渠道 <id> 仅支持渠道专属参数模式，不支持统一搜索 DTO 模型（关键字/域名/时间等标准字段），暂未接入主程序统一执行流”，因此执行期必失败（stderr + 退出 1）。`plan`/`build_request`/`extract_rows` 同样返回该错误。
- `--providers` 列表中含 Z 档 → 预检报错“不支持统一搜索 DTO 模型……不能作为 --providers 多渠道并发搜索成员”；`--providers all/档位` 不含 Z 档。
- `quark`：`WebId::from_name("quark")` 可解析，但 `find_web_provider(WebId::Quark)` 为 `None`，`parse_provider_selection` 将其判为“--provider 未知渠道”/“--providers 仅支持 ...”，`--provider quark --help` 报“未知网页渠道: quark（支持: …）”。`WebId::ALL` 静态列表含 16 项，但注册表实际 15 项。

---

## 4. 文档体系（L1 / L2 / 索引 / 生成器）

- **L1（动态速查）**：`platypus --provider <渠道> --help` 或 `platypus --provider <渠道> help` → `search/schema.rs::format_provider_help(desc)`，输出：渠道名与 `summary`、分档、是否支持统一 DTO、`platypus_provider_description`、用法模板、环境变量、`默认 RRF 系数/传输/日期支持`、`适配器默认参数`（`default_params_hint`）、通用 CLI→JSON 说明与 GET/POST 限制、常用上游参数速查（`common_flags_hint`）、受保护路径（`protected_paths`）、DTO 对齐映射（`dto_mapping_hint`）、L2 路径（`doc_file`）。Z 档用法模板明确“不支持统一 DTO 标准字段，且不可用于 --providers”。
- **L2（DTO 对齐 YAML，16 份）**：`references/provider-cli/<id>.yaml`，首行均为 `# Platypus DTO-Aligned CLI Parameter Reference (Scheme 2: auto CLI-to-JSON -> --extra-json pipeline)`；字段为 `provider`、`endpoint`、`spec_source`、`platypus_defaults`、`cli_usage`、`standard_dto_flags`（12 个标准标志的说明；Z 档为 `[]`）、`provider_flags`（上游参数；受保护字段被改写为标准 DTO 说明，嵌套展开深度 2，`description` 等字符串值超过 320 字符时截断为 317 字符加 `...`）。当前 `provider_flags` 条目数：exa 51、brave 15、tavily 18、you 17、perplexity 11、tinyfish 10、keenable 8、linkup 8、parallel 6、anysearch 5、epochal 4、bing_web 3、parallel_free 2、quark 1、zhihu 0、doubao 0（合计 159）。
- **`references/providers.md`**：人工维护的 16 行索引（档位、YAML 链接、官方文档/OpenAPI URL、注册说明）+ 通用 CLI→JSON 机制摘要 + 生成器维护说明。
- **生成器**：`python3 scripts/gen-provider-docs.py`（Python 3 标准库，`ROOT = 脚本目录/..`，输出 `references/provider-cli/`）。
  - **联网**抓取 9 家 OpenAPI JSON（exa、keenable、perplexity、parallel、brave、tavily、you、tinyfish、linkup）+ 7 家硬编码 `MANUAL_PROVIDERS`（epochal、anysearch、parallel_free、bing_web、quark、zhihu、doubao；`parallel_free` 实际也在手工字典中，并未实时调用 MCP `tools/list`，尽管脚本 docstring 如此描述）。
  - 过滤规则：跳过 `GLOBAL_EXCLUDED`（`stream`/`streaming`/`session_id`/`userIdentifier`/`include_usage`）、schema 中 `deprecated: true` 的字段、各渠道 `protected` 字段（改写为 `# Upstream fields rewritten to Standard DTO flags above: ...` 注释）。
  - **只覆盖写 YAML**：不生成/更新 `references/providers.md`，不读取或同步 Rust `protected_paths`/默认参数（与描述符存在重复维护）。
  - 任一 OpenAPI 抓取异常 → 打印 `ERROR ...` 并 `sys.exit(1)`，此前已生成的 YAML 会保留（可能留下半套文件）；手工修改 YAML 后再运行脚本会被覆盖。
  - 已知问题（维护注意，不修改脚本）：Z 档 YAML 的 `cli_usage` 仍是通用直传文案（与 Z 档不可用/不支持统一 DTO 的事实不符）；`quark.yaml` 存在但渠道未注册；仅按 OpenAPI 的 `deprecated: true` 标记过滤，**按 description 文本标注的 Deprecated 字段未过滤**（`exa.yaml` 中仍有多处 “Deprecated.”）；`tinyfish.yaml` 的 `endpoint` 写作 `GET https://agent.tinyfish.ai/v1/search`，与 Rust 默认地址 `https://api.search.tinyfish.ai/` 不一致；`bing_web.yaml` 写作完整 URL `https://www.bing.com/search`（与 Rust 基址+后缀等价）。

---

## 5. Rust 代码地图

```
rust/
├── Cargo.toml / Cargo.lock          # 包名 platypus 2.0.0（edition 2021）；release: lto、codegen-units=1、opt-level="z"、strip
├── src/
│   ├── main.rs                      # 二进制入口：parse_wrapper、help_text、--provider <id> --help/help、list、统一搜索、退出码
│   ├── lib.rs                       # 库入口：导出 ai/config/providers/safe_http/search 与 CLI_COMMAND="platypus"
│   ├── config.rs                    # parse_env_content（兼容 Node util.parseEnv 语义）、load_config（--env 文件优先于进程环境）
│   ├── safe_http.rs                 # request_id 校验、敏感文本脱敏、HTTP 错误格式、重定向状态判断
│   ├── providers/
│   │   ├── mod.rs                   # WebAdapter trait、WebProviderDescriptor、BuiltRequest
│   │   ├── registry.rs              # 15 家 all_descriptors、validate_registry、tier/unified 列表、format_provider_list、密钥收集
│   │   ├── helpers.rs               # as_text/require_api_key/build_headers/endpoint_url/build_get_url/extract_results_array/HTML 文本工具
│   │   ├── exa.rs keenable.rs perplexity.rs epochal.rs parallel.rs
│   │   ├── brave.rs tavily.rs you.rs anysearch.rs tinyfish.rs linkup.rs
│   │   ├── parallel_free.rs bing_web.rs
│   │   ├── zhihu.rs doubao.rs       # Z 档占位适配器（UNSUPPORTED_REASON）
│   │   └── quark.rs                 # 未注册的 C 档适配器模块
│   └── search/
│       ├── flags.rs                 # COMMON_FLAGS / RESERVED_FLAGS
│       ├── types.rs                 # 全部 DTO/VO/枚举与 OptionSpec/Capabilities 定义
│       ├── options.rs               # parse_search_request：选择解析、公共参数、extension 收集、日期/域名校验、语言与 RRF 系数
│       ├── patch.rs                 # cli_args_to_json、parse_patch_text、load_patch_file_sync、apply_patch、安全字段与 GET 限制
│       ├── schema.rs                # format_provider_help、merge_provider_params、decode_extension_args（当前无注册项）
│       ├── date.rs                  # valid_day/shift_day/mdy/parse_date_window/utc_day/calendar_day
│       ├── filter.rs                # strip_unsafe_invisible、sanitize_hit_fields、display、域名/站点路径、canonical_url、reject_row、统计工具
│       ├── executor.rs              # prepare_batch、ReadySearch::execute（HTTP、超时、错误、解析、过滤、去重、投票、timeout）
│       ├── run.rs                   # execute_search：并发执行、三态归并、融合、AI 与落盘并行、UnifiedResponseDTO 组装
│       ├── fuse.rs                  # fuse_votes：URL 分组、RRF/单家排序、max_per_host
│       └── origin.rs                # 原始响应序列化/截断/落盘/权限/TTL/清理
│   └── ai/
│       ├── clean.rs                 # clean_unified_results：前置条件、提示词、超时、输出校验、状态与日志
│       ├── openai.rs                # OpenAI Chat Completions（非流式/SSE、重试、基址规范化）
│       ├── links.rs                 # 链接提取与 find_newly_added_link（Markdown/HTML/srcset/自动链接）
│       └── failure.rs               # AIFailureCategory、write_ai_error_log（0o600，脱敏）
├── tests/integration.rs             # 13 项集成/单元测试（mock HTTP，不访问真实上游）
scripts/gen-provider-docs.py         # L2 YAML 生成器（联网 9 + 手工 7；只写 YAML）
.github/workflows/build.yml          # 手动 workflow_dispatch，5 平台构建 + 部分平台 cargo test --locked
references/provider-cli/*.yaml       # 16 份 L2 文档（15 注册 + quark）
source-code/ + scripts/platypus.js   # 遗留 TypeScript 源码/产物，非 rust_v2 运行时
```

关键符号对照：`SearchRequestDTO`/`CommonDTO`/`Selection`/`CliArgument`/`PatchInput`（`search/types.rs`）；`parse_search_request`（`options.rs`）；`cli_args_to_json`/`apply_patch`（`patch.rs`）；`merge_provider_params`/`format_provider_help`（`schema.rs`）；`prepare_batch`/`ReadySearch::execute`（`executor.rs`）；`execute_search`（`run.rs`）；`fuse_votes`（`fuse.rs`）；`clean_unified_results`（`ai/clean.rs`）；`write_origin_responses`（`origin.rs`）。

---

## 6. 环境变量总表

| 变量 | 作用 | 默认/规则 |
|---|---|---|
| `PLATYPUS_<PROVIDER>_API_KEY` | 各商业渠道 Key | 11 家商业统一 DTO 渠道 + `zhihu`/`doubao`（`exa`/`keenable`/`perplexity`/`epochal`/`parallel`/`brave`/`tavily`/`you`/`anysearch`/`tinyfish`/`linkup`/`zhihu`/`doubao`）；C 档免 Key |
| `PLATYPUS_<PROVIDER>_BASE_URL` | 上游基址前缀覆写 | 13 家支持统一 DTO 的已注册渠道（A+B+C；Z 档 `zhihu`/`doubao` 占位不支持）+ 未注册代码中的 `quark`；默认官方地址；仅 http/https、无内联凭据 |
| `PLATYPUS_RRF_COEFFICIENTS_ZH` / `_EN` / `PLATYPUS_RRF_COEFFICIENTS` | 按语言/通用覆盖融合 RRF 系数 | 均为可选 JSON 对象；ZH/EN 非空优先，否则回退通用；键必须是 13 家 unified 渠道之一，值为有限正数；非法预检报错 |
| `PLATYPUS_ORIGIN_RESPONSE_MAX_BYTES` | 原始响应单文件上限 | 默认 `2097152`（2 MiB）；非空纯数字且 ≥1 才生效，否则回退默认 |
| `PLATYPUS_AI_FORMAT` | AI 协议 | 启用 AI 时必须严格等于 `openai`（无默认值） |
| `PLATYPUS_AI_API_KEY` | AI API Key | 启用 AI 时必填（缺失 → `ai_config_error`） |
| `PLATYPUS_AI_MODEL` | 模型名 | 启用 AI 时必填；也用于错误日志的 `ai-clean(<model>)` 标签 |
| `PLATYPUS_AI_BASE_URL` | OpenAI 兼容基址 | 默认 `https://api.openai.com/v1`；非空时规范化：取路径段、弹出最后一段、追加 `v1`，再拼接 `/chat/completions`；仅 http/https、无内联凭据 |
| `PLATYPUS_AI_TIMEOUT` | AI 整体超时（秒） | 默认 `120`；`--ai-timeout` 优先；正整数且 `×1000 ≤ 2147483647` |
| `PLATYPUS_AI_STREAM` | 是否启用 SSE 流式 | 等于字符串 `"true"` 才启用；否则非流式 |
| `PLATYPUS_AI_STREAMBLE` | 旧流式开关（回退） | 仅当 `PLATYPUS_AI_STREAM` 未设置时读取；等于 `"true"` 才启用 |
| `TMPDIR` | 临时根目录（`<TMPDIR>/platypus/...`） | 由进程环境读取（不受 `--env` 文件影响）；未设置或空白时用系统临时目录 |

> 配置加载：`--env` 文件键优先于进程环境变量，空值遮蔽环境变量；`PLATYPUS_AI_*`、`PLATYPUS_*_API_KEY`、`PLATYPUS_*_BASE_URL`、RRF 系数均通过统一 `GetConfig` 读取；`TMPDIR` 由 `std::env::var` 直接读取。移除项：`PLATYPUS_PRIORITY` 不再被读取；`--ai` 已改名为 `--sanitized_by_ai`。

---

## 7. 构建与验收

在仓库根目录：

```bash
cd rust
cargo check --all-targets
cargo test --locked                     # 13 项集成测试（tests/integration.rs，mock HTTP，无需外网/真实 Key）
cargo build --release --locked          # 产物 rust/target/release/platypus（Windows: platypus.exe）
./target/release/platypus --help
./target/release/platypus list
./target/release/platypus --provider exa --help
```

- `rust/tests/integration.rs` 共 13 项：`registry_and_help_invariants`、`env_parsing_and_language_detection`、`date_window_and_options_preflight`、`strict_patch_and_protected_paths`、`invisible_unicode_canonical_url_and_bing_ck_decode`、`secret_redaction_and_ai_link_guard`、`end_to_end_fusion_origin_files_failure_and_ai_clean`、`p1_p2_regression_unit_checks`、`p2_1_body_timeout_preserves_http_status_200`、`p2_2_openai_sse_bare_cr_eof_and_retry`、`p2_5_remaining_eight_providers_end_to_end_mock`、`provider_split_and_zhihu_doubao_exclusive_dto_errors`、`v2_cli_to_json_generator_and_bool_to_object_merge`。覆盖注册表不变量（15/13、quark 未注册、Z 档）、`--provider`/`--providers` 拆分、日期/域名/补丁/脱敏/落盘、AI 清洗成功路径与 SSE 重试、通用 CLI→JSON 与渠道护栏（未覆盖 AI 失败/错误日志分支）。
- CI（`.github/workflows/build.yml`）：仅 `workflow_dispatch` 手动触发（明确禁止 push/PR 自动触发），`contents: read`；矩阵 5 个目标：`x86_64-unknown-linux-gnu`（跑测试）、`aarch64-unknown-linux-gnu`（交叉编译，不跑测试）、`x86_64-apple-darwin`（仅构建）、`aarch64-apple-darwin`（跑测试）、`x86_64-pc-windows-msvc`（跑测试）；产物名 `platypus-linux-x86_64`、`platypus-linux-aarch64`、`platypus-macos-x86_64`、`platypus-macos-aarch64`、`platypus-windows-x86_64`，内容为 `dist/platypus`（Windows 为 `platypus.exe`）。
- 验收口径：`cargo test --locked` 全绿；`--help`/`list`/`--provider <id> --help` 输出与第 2、4 节一致；`15` 注册 / `13` unified / `2` C 档免 Key / `2` Z 档占位 / 16 份 YAML 数量核对一致。

---

## 8. 已知边界与维护注意（代码现状，供后续修复）

1. **`quark` 未注册**：`WebId::Quark`、`quark.rs`、`quark.yaml`、`PLATYPUS_QUARK_BASE_URL` 均存在，但不在 `all_descriptors()`；`WebId::ALL` 含 16 项而注册表 15 项。文档统一按“15 注册 / 13 unified / quark 未注册”表述。
2. **Z 档为占位**：`zhihu`/`doubao` 已注册；传标准 DTO 字段会先在预检报“不支持统一搜索 DTO 标准字段”，不传标准字段时执行期返回 `UNSUPPORTED_REASON`；`references/provider-cli/{zhihu,doubao}.yaml` 为空占位且带通用 `cli_usage` 文案。
3. **生成器局限**：见第 4 节（联网、只写 YAML、失败退出、覆盖手改、描述中的 Deprecated 未过滤、与 Rust 描述符/默认参数重复维护、`tinyfish.yaml` endpoint 与 Rust 默认不一致）。
4. **帮助/命令位置细节**：顶层帮助为 `platypus --help`（无参数或 `platypus help` 会报错退出 1）；单渠道帮助要求 `--help`/`help` 位于参数末尾，且包装层截获全局选项后剩余 `provider_args` 恰为 `["--provider", "<id>"]` 或 `["--provider=<id>"]`（全局选项可穿插：`--provider exa --env .env --help` 仍有效；而 `--provider exa --search x --help` 因 `provider_args` 含 `--search x` 输出顶层帮助）；`list` 必须在末尾且只接受放在其前的 `--env`。
5. **仅 HTTP 200 视为成功**：非 200（含 201/204/3xx）都按 `http_error` 处理；3xx 显示 `HTTP <code> (redirect not followed)`；客户端禁用重定向（`reqwest::redirect::Policy::none()`）。
6. **`tinyfish`/`parallel_free` 无上游条数参数**：`count: local` 仅用于执行渠道的 `requested` 统计（`skipped` 渠道为 0），不裁剪返回行；最终由 `--limit` 截断。
7. **GET 且仅接受顶层标量的渠道为 `brave`/`tinyfish`/`bing_web`（以及未注册代码中的 `quark`）**：这些渠道的上游参数透传与 `--extra-json` 仅支持顶层标量，`--a.b` 嵌套或数组/对象会被拒；`linkup` 是 POST JSON 渠道、非 `patch_scalar_only`，支持嵌套/数组参数。
8. **占位描述文案残留**：`bing_web`/`quark` 的 `platypus_provider_description` 仍写“parse5”等旧实现措辞，Rust 实际使用 `scraper`（WHATWG HTML5 解析）；`tavily` 的 `default_params_hint` 写有 `topic=general` 但 `plan()` 未写入该默认值；`Cargo.toml` 的 `description` 仍含“Rust LTS”字样。这些不影响运行，但修改描述/帮助时需同步文档。
9. **统计口径**：`providers[x].coefficient` 在单渠道模式恒为 `1.0`；`received` 为上游返回行数（含后续被判 `invalid_url` 的行，随后计入 `filtered`/`dropped_by_reason`）；`unique_candidates` 为所有渠道通过行按规范化 URL 分组后的组数。
