<!--
doc-meta
类别: 上游文档
原始路径: ~/platypus-bench/report-openapi.md
日期: 2026-12-28
方案相关性: 两方案共用（OpenAPI/DTO 对齐与代码生成可行性调查）
-->
# Platypus 已注册渠道上游官方 OpenAPI 规格调查与 CLI 参数代码生成可行性评估报告

- **调查日期**：2026-12-28
- **调查范围**：以 Platypus Rust 主线注册表（[registry.rs](file:///home/dev/platypus-work/platypus/rust/src/providers/registry.rs)）已注册的 **15 家渠道**为主体（A 档 5 家 + B 档 6 家 + C 档 2 家 + Z 档 2 家），并同步覆盖 TS 基线已注册、Rust 版暂未注册的 **`quark`**（[registry.ts](file:///home/dev/platypus-work/platypus/source-code/src/providers/registry.ts)），合计 **16 家渠道**。
- **验证方法**：对每家渠道官方 API 域名、文档站、`llms.txt` 及官方 GitHub 仓库进行实时 HTTP 探测与规格下载，逐一解析搜索端点的请求参数 Schema，并与 Platypus 现有 `OptionSpec`、`PROTECTED_PATHS` 及 `plan()` 校验逻辑做字段级比对。

---

## 一、核心结论与 16 家渠道总览表

### 1. 关键发现摘要

1. **OpenAPI 覆盖率高（商业 API 9/11）**：11 家 A/B 档商业搜索 API 中，有 **9 家**提供公开免鉴权、可直接拉取的官方 OpenAPI 3.0/3.1 规格文件（JSON 9 家，其中 `exa`、`parallel`、`you` 同时提供 YAML，但 `parallel` 的 YAML 已滞后）。仅 `epochal` 与 `anysearch` 无公开 OpenAPI 文件。
2. **非 OpenAPI 渠道结构化程度分化**：C 档 `parallel_free` 虽无 OpenAPI，但通过 MCP `tools/list` 可实时拉取标准 JSON Schema（`inputSchema`）；`bing_web`、`quark` 为网页 HTML 解析，Z 档 `zhihu`、`doubao` 为国内封闭/控制台接口，均无公开 OpenAPI。
3. **程序生成 CLI 参数定义可行，但绝大多数商业渠道只能做到「半自动」而非「纯全自动」**：
   - 仅从 OpenAPI 无法自动推导出 Platypus 强依赖的 5 类业务语义：**公共 DTO 受保护路径映射（`PROTECTED_PATHS`）**、**控费/默认行为锁定**（如 Parallel 锁 `mode=fast`、Exa 默认 `contents.highlights=true`）、**跨字段与公共日期互斥校验**（如 Tavily `days` 仅限 `topic=news`、Perplexity `search_recency_filter` 与公共日期互斥）、**多态联合类型裁剪**（`oneOf`/`anyOf` 如 `boolean | object` 或 `boolean | string`），以及 **中文 CLI 帮助与计费风险提示**。
   - **分级结论**：在引入「OpenAPI 解析器 + 极简声明式覆写清单（`overrides`）」后，**4 家可近乎全自动（仅需受保护路径清单）**（`keenable`、`perplexity`、`parallel`、`tinyfish`），**6 家适合半自动生成（需额外处理联合类型裁剪/响应结构耦合/MCP Schema 适配）**（`exa`、`brave`、`tavily`、`you`、`linkup`、`parallel_free`），**6 家只能手写**（`epochal`、`anysearch`、`bing_web`、`quark`、`zhihu`、`doubao`）。
4. **实测已暴露多处手写 `OptionSpec` 与上游最新 OpenAPI 的漂移**：
   - `exa`：现有 `--useAutoprompt` 已从 OpenAPI 移除；`--livecrawl` 已移至 `contents.livecrawl` 且标记为 `deprecated`（推荐 `contents.maxAgeHours`）；`--type` 新增 `lite`/`deep-lite`/`instant`/`deep-reasoning`，`--category` 已精简并标为 `legacy`；`contents.summary` 在 OpenAPI 中仅接受对象而非 `boolean`。
   - `you`：现有 `extraction.extraction_mode` 枚举写了 `full`，而上游 OpenAPI 3.1.0 定义为 `["highlights", "full_page"]`。
   - `tavily`：现有 `--days` 已从官方 OpenAPI 移除；`search_depth` 新增 `fast`、`ultra-fast`；`include_raw_content` 现支持 `boolean | "markdown" | "text"`。
   - `keenable`：存在两份官方 OpenAPI，其中 `docs.keenable.ai/openapi.json` 严重过期（仅 6 个字段），`api.keenable.ai/openapi.json` 才是真实生产规格（18 个字段），且 `safety_mode` 已标记 `deprecated`（由 `moderation` 替代）。

### 2. 16 家渠道官方 OpenAPI 与代码生成可行性总览

| 渠道 | 档位 | 注册状态 | 协议 / 搜索端点 | 官方 OpenAPI (JSON / YAML) | 权威 OpenAPI / Schema 地址 | OAS 版本 | 规格覆盖完整度 | 现有 CLI 参数覆盖 (已适配 / 规格非受保护叶字段) | 代码生成分级 |
| :--- | :---: | :---: | :--- | :---: | :--- | :---: | :---: | :---: | :---: |
| `exa` | A | Rust+TS | POST `/search` | **有 JSON + YAML** | `https://api.exa.ai/openapi.json`<br>`https://exa.ai/docs/exa-spec.yaml` | 3.1.0 | **极高**（24 顶层 / 41 叶字段，含弃用与计费扩展） | 8 / 35（含 2 个已过期字段） | **半自动** |
| `keenable` | A | Rust+TS | POST `/v1/search` | **有 JSON**（无 YAML） | `https://api.keenable.ai/openapi.json`（生产）<br>⚠️ `docs.keenable.ai/openapi.json` 过期 | 3.0.3 | **高**（18 Body + 4 Header，全标量/数组） | 8 / 11 | **全自动*** |
| `perplexity` | A | Rust+TS | POST `/search` | **有 JSON**（无 YAML） | `https://docs.perplexity.ai/openapi.json` | 3.1.0 | **高**（16 顶层字段，无复杂嵌套） | 6 / 11 | **全自动*** |
| `epochal` | A | Rust+TS | POST `/v1/search` | **无**（仅 `.md` + Rust SDK） | 无公开 OpenAPI（参考 `docs.epochal.com/reference/search.md` 与 `github.com/epochal-org/epochal`） | — | 无 OpenAPI（文档与 SDK 完整，11 字段） | 4 / 4（手工对齐） | **只能手写** |
| `parallel` | A | Rust+TS | POST `/v1/search` | **有 JSON + YAML**（YAML 滞后） | `https://docs.parallel.ai/public-openapi.json`（推荐）<br>⚠️ `public-openapi.yaml` 停留在 `/v1beta/search` | 3.1.0 | **高**（9 顶层 / 18 叶字段，含 `advanced_settings`） | 3 / 7（不含受保护的 `advanced_settings`） | **全自动*** |
| `brave` | B | Rust+TS | GET `/res/v1/web/search` | **有 JSON**（无 YAML） | `https://api-dashboard.search.brave.com/openapi.json` | 3.1.0 | **极高**（19 Query + 12 Header，含完整国家/语言枚举） | 6 / 16 | **半自动** |
| `tavily` | B | Rust+TS | POST `/search` | **有 JSON**（无 YAML） | `https://docs.tavily.com/documentation/api-reference/openapi.json` | 3.0.3 | **高**（26 顶层字段，含 200+ 国家枚举） | 6 / 19（含 1 个已移除字段 `days`） | **半自动** |
| `you` | B | Rust+TS | POST `/v1/search` | **有 JSON + YAML** | `https://you.com/docs/openapi/web-search.json`<br>`https://you.com/docs/openapi/web-search.yaml` | 3.1.0 | **高**（14 顶层 / 18 叶字段，含嵌套对象） | 4 / 13（`extraction_mode` 枚举值已漂移） | **半自动** |
| `anysearch` | B | Rust+TS | POST `/v1/search` | **无**（运行时动态发现） | 无公开 OpenAPI（`GET /v1/sub-domains` 动态下发 39 个 `tag` 的 `params`） | — | 无 OpenAPI（7 固定字段 + 动态 `params`） | 4 / 5（不含动态 `params`） | **只能手写** |
| `tinyfish` | B | Rust+TS | GET `/` | **有 JSON**（无 YAML） | `https://agent.tinyfish.ai/v1/openapi/search` | 3.0.0 | **高**（15 Query 字段，全扁平标量） | 6 / 10 | **全自动*** |
| `linkup` | B | Rust+TS | POST `/v1/search` | **有 JSON**（无 YAML） | `https://api.linkup.so/v1/openapi.json` | 3.1.0 | **中高**（14 Body + 1 误标必填 Header） | 2 / 7 | **半自动** |
| `parallel_free` | C | Rust+TS | POST `/mcp` (JSON-RPC) | **无 OpenAPI**（有 MCP JSON Schema） | `POST https://mcp.parallel.ai/mcp` (`method: "tools/list"`) | JSON Schema | **高**（`web_search` 共 4 字段，与服务端强一致） | 2 / 3（缺 `session_id`） | **半自动**（MCP Schema） |
| `bing_web` | C | Rust+TS | GET `/search` (HTML) | **无** | 无（网页抓取，非公开 API） | — | 无 | 3 / N/A | **只能手写** |
| `quark` | C | 仅 TS 注册 | GET `/s` (HTML 卡片) | **无** | 无（网页抓取，非公开 API） | — | 无 | 1 / N/A | **只能手写** |
| `zhihu` | Z | 仅 Rust 注册 | POST (直答接口) | **无** | 无公开 OpenAPI（`developer.zhihu.com` 为 SPA 文档，无 spec） | — | 无（暂未接入主执行流） | 0 / N/A | **只能手写** |
| `doubao` | Z | 仅 Rust 注册 | POST (Global Search) | **无** | 无公开免登录 OpenAPI（租户控制台私有文档） | — | 无（暂未接入主执行流） | 0 / N/A | **只能手写** |

> **注**：标有「**全自动***」的 4 家渠道，是指**其 OpenAPI 搜索端点中的所有非受保护字段均为 Platypus `OptionSpec` 原生支持的标量/标量数组类型（无 `oneOf`/`anyOf` 多态冲突或 `array<object>`），在配置极简的 `protected_paths` 白名单/排除表后，即可 100% 自动生成可直接编译使用的 `OptionSpec` 定义**；但跨字段业务约束（如 `plan()` 中互斥校验）与控费默认值仍属适配器业务逻辑，不在纯 OpenAPI 覆盖范围内。

---

## 二、逐家渠道官方 OpenAPI 调查明细：A 档（5 家高质量商业 API）

### 2.1 `exa`（Exa Public API）

- **OpenAPI 规格**：**有 JSON + YAML**（OpenAPI `3.1.0`，`info.version: 2.0.0`，两份内容结构一致）
  - JSON：`https://api.exa.ai/openapi.json`（HTTP 200，`application/json`，约 664 KB）
  - YAML：`https://exa.ai/docs/exa-spec.yaml`（HTTP 200，`text/yaml`，约 492 KB；官方文档 `search.md` 明确声明其为 source of truth）
- **搜索端点**：`POST https://api.exa.ai/search`（`#/components/schemas/SearchRequest`）
- **参数覆盖完整度**：**极高**。顶层 24 个字段，展开嵌套对象（`contents`、`decisions` 等）后共 **41 个叶字段**，含 `x-exa-lifecycle`、`x-exa-replacement`、`deprecated` 及 `x-payment-info` 扩展元数据。
- **与 Platypus 现有实现（[exa.rs](file:///home/dev/platypus-work/platypus/rust/src/providers/exa.rs)）比对与漂移发现**：
  - 受保护路径（6 个）：`query`、`numResults`、`startPublishedDate`、`endPublishedDate`、`includeDomains`、`excludeDomains`（全部与规格对齐）。
  - 现有 8 个专属参数中的 **5 处明显漂移**：
    1. `--useAutoprompt`：**已从官方 OpenAPI `/search` 中彻底移除**。
    2. `--livecrawl`：在官方规格中**不在顶层**，而位于 `contents.livecrawl`（枚举 `never|always|fallback|preferred`，无 `auto`），且已被标为 `deprecated`（推荐使用 `contents.maxAgeHours`）。
    3. `--type`：手写枚举 `auto|neural|keyword|fast|deep`，而最新 OpenAPI 定义为 `anyOf` 常量集 `auto|lite|deep-lite|deep|instant|fast|deep-reasoning`（外加兼容任意 `string`）。
    4. `--category`：手写 10 项，而最新 OpenAPI 仅剩 6 项（`company|publication|news|personal site|financial report|people`；`research paper` 改为 `publication`，`pdf`/`github`/`tweet`/`linkedin profile` 移除），且标有 `x-exa-lifecycle: legacy`（文档提示 `company`/`people` 不支持日期过滤，传参会 400）。
    5. `--contents.summary`：手写 `Bool`，但 OpenAPI 中 `contents.summary` 为 `object | null`（含 `query`、`schema`），不接受布尔值。
  - 规格新增、尚未覆盖的高价值参数（14 个顶层 + 多个 `contents.*` 子字段）：`additionalQueries`、`objective`、`moderation`、`compliance`、`userIdentifier`、`systemPrompt`、`contents.maxAgeHours`、`contents.snapshotAsOf`、`contents.extras.links`、`contents.text.{maxCharacters,includeHtmlTags,verbosity}`、`contents.highlights.{maxCharacters,query,numSentences,highlightsPerUrl}` 等；此外 `stream: true` 若暴露会直接破坏 Platypus 的 `response.json()` 响应解析。
- **代码生成可行性**：**半自动**。虽然规格极其完整，但 35 个非受保护叶字段中有 **9 个复杂/多态字段**（如 `contents.text` 与 `contents.highlights` 为 `boolean | object`、`userLocation` 为 `string | object`、`outputSchema` 与 `decisions.questions` 为自由 JSON Schema 对象），且必须黑名单屏蔽 `stream` 与 5 个 `deprecated` 字段，并保留默认 `contents.highlights = true` 控费/摘要策略。

---

### 2.2 `keenable`（Keenable API）

- **OpenAPI 规格**：**有 JSON（无 YAML）**，且**存在两份内容截然不同的官方地址**：
  - 生产权威地址：`https://api.keenable.ai/openapi.json`（HTTP 200，OpenAPI `3.0.3`，`Keenable API v0.1.93`，约 347 KB）
  - ⚠️ 文档站过期地址：`https://docs.keenable.ai/openapi.json`（HTTP 200，OpenAPI `3.0.0`，`keenable-backend v1.0.2`，约 13 KB；`/v1/search` 仅含 `query`/`site`/4 个日期共 **6 个字段**，缺失 12 个核心参数，**严禁用于生成**）
- **搜索端点**：`POST https://api.keenable.ai/v1/search`
- **参数覆盖完整度**：**高**。权威规格包含 **18 个 Body 字段 + 4 个可选 Header 参数**（`X-Keenable-Title`、`X-Keenable-Session-Id`、`X-Keenable-Client-Model`、`X-Keenable-Data-Policy`），全部为扁平标量或标量数组，**0 个复杂嵌套对象或联合类型**。
- **与 Platypus 现有实现（[keenable.rs](file:///home/dev/platypus-work/platypus/rust/src/providers/keenable.rs)）比对与漂移发现**：
  - 受保护路径（7 个）：`query`、`max_results`、`site`、`exclude_domains`、`published_after`、`published_before`、`snippet_max_length`（全部与规格对齐）。
  - 现有 8 个专属参数全部命中权威规格，但发现 2 处漂移与 3 个遗漏：
    1. `--safety_mode` 在最新规格中已标为 `deprecated: true`，由新字段 `moderation`（`enum: ["moderate", "strict", "", null]`）替代。
    2. `--objective` 在 Platypus 中限长 `5000`，而最新规格中 `maxLength: 1000`。
    3. 规格中尚未适配的 Body 字段：`moderation`、`client_model`（以及已弃用的 `enable_wizards`）；Header 中的 `X-Keenable-Data-Policy`（如 `zero-data-retention`）也无法直接通过 Body `OptionSpec` 映射。
- **代码生成可行性**：**全自动***（Body 专属参数 11/11 直接契合 `OptionSpec` 模型，无多态/嵌套）。仅需配置 `protected_paths`、过滤 `deprecated` 字段（或做别名兼容），并保留 `plan()` 中一条跨字段校验（`safety_mode=moderate|strict` 与 `disable_cards=true` 互斥）及默认 `mode=pro`。

---

### 2.3 `perplexity`（Perplexity AI API）

- **OpenAPI 规格**：**有 JSON（无 YAML）**（OpenAPI `3.1.0`，`info.version: 1.0.0`，约 828 KB）
  - JSON：`https://docs.perplexity.ai/openapi.json`（HTTP 200，`application/json`）
  - YAML：`https://docs.perplexity.ai/openapi.yaml` 返回 404。
- **搜索端点**：`POST https://api.perplexity.ai/search`（通过 `allOf` 组合出 16 个扁平属性）
- **参数覆盖完整度**：**高**。全部 **16 个字段**均为标量或一维字符串数组（仅受保护字段 `query` 为 `string | string[]`），无嵌套对象，无 `deprecated` 字段。
- **与 Platypus 现有实现（[perplexity.rs](file:///home/dev/platypus-work/platypus/rust/src/providers/perplexity.rs)）比对**：
  - 受保护路径（5 个）：`query`、`max_results`、`search_domain_filter`、`search_after_date_filter`、`search_before_date_filter`。
  - 现有 6 个专属参数（`search_type`、`country`、`search_language_filter`、`search_recency_filter`、`last_updated_after_filter`、`last_updated_before_filter`）**100% 匹配规格**。
  - 规格有、Platypus 尚未覆盖的 5 个字段：`max_tokens_per_page`（`int 1..1000000`）、`latitude`（`number -90..90`）、`longitude`（`number -180..180`）、`display_server_time`（`bool`）、`snapshot_as_of`（`string`）。
  - 细微缺口：规格中 `last_updated_after_filter` / `last_updated_before_filter` 仅声明为 `type: string`（未写正则 `pattern`），Platypus 手动补充了 `^\d{2}/\d{2}/\d{4}$` 格式校验及 `search_recency_filter` 与公共日期参数的互斥检查。
- **代码生成可行性**：**全自动***。11 个非受保护字段全部 1:1 映射为 `OptionSpec`（需解析 `allOf`），仅 `MM/DD/YYYY` 额外正则、`search_recency_filter` 与公共日期互斥校验，以及默认 `search_type=web` 需在轻量规则层保留。

---

### 2.4 `epochal`（Epochal API Platform）

- **OpenAPI 规格**：**无公开 OpenAPI JSON / YAML**。
  - 实测 `https://docs.epochal.com/openapi.json`、`/openapi.yaml`、`/swagger.json` 等全部命中 SPA 前端路由回退返回 `text/html`。
  - `https://api.epochal.com/openapi.json` 及 `/docs`、`/swagger.json` 均返回 HTTP `403`（`url_not_allowed`：服务按地域限制为仅美国可用，且未暴露公开 spec 路径）。
  - 检查官方开源仓库 `https://github.com/epochal-org/epochal`（含 Rust/Python/TS SDK、CLI 与 MCP）：其 `spec/` 目录仅有 `entities.json`（世界实体响应 Schema），无 OpenAPI 文件；但提供了高结构化 Markdown 文档 `https://docs.epochal.com/reference/search.md` 与强类型 Rust SDK `api/src/web.rs`（`pub struct SearchRequest`）。
- **参数覆盖完整度（基于官方 Markdown 与 Rust SDK 核对）**：`POST /v1/search` 共 **11 个字段**：`query`、`num_results`、`domains`、`exclude_domains`、`languages`、`location`、`published_after`、`published_before`、`categories`、`include_text`、`max_snippet_characters`。
- **与 Platypus 现有实现（[epochal.rs](file:///home/dev/platypus-work/platypus/rust/src/providers/epochal.rs)）比对**：
  - 7 个受保护路径 + 4 个专属参数（`languages`、`location`、`categories`、`include_text`）已实现 **11/11 全覆盖**。
  - 唯一未展开的能力：`location` 在官方文档与 Rust SDK（`enum Location { Country(String), Point { latitude, longitude, country } }`）中支持国家码或经纬度对象，Platypus 当前仅映射为国家码文本。
- **代码生成可行性**：**只能手写**（无机器可读 OpenAPI；若强行解析 Markdown 或第三方 Rust SDK AST，脆弱性远高于手工维护 4 个字段的收益）。

---

### 2.5 `parallel`（Parallel API）

- **OpenAPI 规格**：**有 JSON + YAML，但 YAML 严重滞后**（OpenAPI `3.1.0`，`info.version: 0.1.2`）
  - 权威 JSON：`https://docs.parallel.ai/public-openapi.json`（HTTP 200，`application/json`，约 487 KB，包含 GA 端点 `POST /v1/search`）
  - ⚠️ 滞后 YAML：`https://docs.parallel.ai/public-openapi.yaml`（HTTP 200，`text/yaml`，仅 56.5 KB，仍停留在旧版 `POST /v1beta/search`，**不可作为主信源**）
  - 注：`https://docs.parallel.ai/openapi.json` 返回 404，真实路径藏在文档页引用中的 `/public-openapi.json`。
- **搜索端点**：`POST https://api.parallel.ai/v1/search`
- **参数覆盖完整度**：**高**。顶层 9 个字段，展开嵌套对象 `advanced_settings`（含 `source_policy`、`fetch_policy`、`excerpt_settings`、`location`、`max_results`）后共 **18 个叶字段**，全部为规整标量/字符串数组（经 `anyOf: [T, null]` 表示可空），无多态冲突。
- **与 Platypus 现有实现（[parallel.rs](file:///home/dev/platypus-work/platypus/rust/src/providers/parallel.rs)）比对**：
  - 受保护路径（2 个）：`search_queries` 与整个 `advanced_settings`。
  - 现有 3 个专属参数：`mode`（`fast|turbo|basic|advanced`，默认锁定 `fast` 控费）、`objective`、`max_chars_total`（100% 匹配规格）。
  - 规格有、Platypus 尚未覆盖的字段：
    - 顶层 4 个：`session_id`、`client_model`、`include_image_url`、`include_favicon_url`；
    - `advanced_settings` 子字段中非公共交集管理的 6 个：`advanced_settings.fetch_policy.{max_age_seconds,timeout_seconds,disable_cache_fallback,as_of}`、`advanced_settings.excerpt_settings.max_chars_per_result`、`advanced_settings.location`（目前因 `PROTECTED_PATHS` 粗粒度锁死了整个 `advanced_settings` 而无法通过专属参数触达；若将受保护路径收窄为 `advanced_settings.source_policy` 与 `advanced_settings.max_results`，即可安全开放）。
- **代码生成可行性**：**全自动***。全部非受保护字段（无论当前 7 个顶层还是收窄保护路径后的 13 个叶字段）均无联合类型冲突，直接可生成 `OptionSpec`；唯一需人工锁定的是 `defaults.mode = "fast"` 的控费策略与 `protected_paths` 边界。

---

## 三、逐家渠道官方 OpenAPI 调查明细：B 档（6 家高性价比商业 API）

### 3.1 `brave`（Brave Search API）

- **OpenAPI 规格**：**有 JSON（无 YAML）**（OpenAPI `3.1.0`，`info.version: 1.0.0`，约 443 KB）
  - JSON：`https://api-dashboard.search.brave.com/openapi.json`（HTTP 200，`application/json`）
  - YAML：`https://api-dashboard.search.brave.com/openapi.yaml` 返回 404；`https://api.search.brave.com/openapi.json` 返回 403。
- **搜索端点**：`GET https://api.search.brave.com/res/v1/web/search`（规格中 `servers[0].url = https://api.search.brave.com/res`，path 为 `/v1/web/search`）
- **参数覆盖完整度**：**极高**。共 **19 个 Query 参数 + 12 个 Header 参数**（含 `x-loc-lat`/`x-loc-long`/`x-loc-city`/`x-loc-country` 等地理定位 Header 与 `api-version`），并且 `country`（38 项）、`search_lang`（52 项）、`ui_lang`（39 项）均有完整官方枚举。
- **与 Platypus 现有实现（[brave.rs](file:///home/dev/platypus-work/platypus/rust/src/providers/brave.rs)）比对**：
  - 受保护路径（3 个）：`q`、`count`、`freshness`。
  - 现有 6 个专属参数全部命中规格，但存在 **1 个关键业务收窄**：
    - `result_filter`：在 OpenAPI 中定义为 `array<string> | null`（文档说明可逗号拼接或重复传入 `web,news,discussions,videos,infobox,...`）；但 Platypus 的 `extract_rows()` 仅支持解析 `web.results` 或 `news.results`，因此必须在 CLI 层与 `plan()` 中**强行将其收窄为单值枚举 `web | news`**，不能按 OpenAPI 原样开放成自由数组。
  - 规格有、Platypus 尚未覆盖的 Query 参数（10 个）：`spellcheck`、`text_decorations`、`units`（`imperial|metric`）、`goggles`（`string | string[]`）、`goggles_id`（已标 deprecated）、`extra_snippets`、`enable_rich_callback`、`include_fetch_metadata`、`operators`、`operators_fallback`；此外 12 个 Header 参数目前 `OptionSpec` 架构不支持直通。
  - 细节补充：`helpers.rs::build_get_url` 会将 JSON 数组序列化为逗号拼接（`a,b`），但 `goggles` 为 `string | array<string>` 多态，且若对 `country`/`search_lang`/`ui_lang` 全量导入 38–52 项枚举会大幅拉长 `--help` 输出（当前手写正则 `^[A-Za-z]{2}$` 更紧凑，但也漏掉了官方允许的 `ALL` 全球码）。
- **代码生成可行性**：**半自动**。虽然 16 个非受保护 Query 参数中有 15 个标量/数组可直接映射，但 `result_filter` 必须由人工覆写为 `enum[web,news]` 以保护响应解析器，`goggles` 需折叠联合类型，`goggles_id` 需过滤弃用，且需决定是否将超长国家/语言枚举折叠或截断帮助展示。

---

### 3.2 `tavily`（Tavily Search and Extract API）

- **OpenAPI 规格**：**有 JSON（无 YAML）**（OpenAPI `3.0.3`，`info.version: 1.0.0`，约 160 KB）
  - JSON：`https://docs.tavily.com/documentation/api-reference/openapi.json`（HTTP 200，`application/json`）
  - YAML：`https://docs.tavily.com/documentation/api-reference/openapi.yaml` 及根目录 `/openapi.json` 均返回 404。
- **搜索端点**：`POST https://api.tavily.com/search`
- **参数覆盖完整度**：**高**。共 **26 个扁平顶层字段**，无嵌套对象，包含近 200 个国家名完整枚举。
- **与 Platypus 现有实现（[tavily.rs](file:///home/dev/platypus-work/platypus/rust/src/providers/tavily.rs)）比对与漂移发现**：
  - 受保护路径（7 个）：`query`、`max_results`、`include_domains`、`exclude_domains`、`start_date`、`end_date`、`filter_by_published_date`。
  - 现有 6 个专属参数发现 **3 处显著漂移**：
    1. `--days`：**已从官方 OpenAPI 规格中移除**（当前 Platypus 仍在 `plan()` 中手写 `--days 仅在 --topic news 时有效`）。
    2. `--search_depth`：手写枚举仅 `basic | advanced`，而最新 OpenAPI 已扩展为 `["advanced", "basic", "fast", "ultra-fast"]`。
    3. `--include_raw_content`：手写 `Bool`，而最新 OpenAPI 为 `oneOf: [boolean, enum("markdown"|"text")]`。
  - 规格新增、尚未覆盖的 14 个字段：`chunks_per_source`（`1..3`）、`max_age_hours`（`-1..720`）、`include_published_date`、`include_answer`（`oneOf: bool | string`）、`include_images`、`include_image_descriptions`、`include_favicon`、`include_domains_mode`（`restrict|prefer`）、`language`、`filter_by_language`、`auto_parameters`、`exact_match`、`include_usage`、`safe_search`。
- **代码生成可行性**：**半自动**。19 个非受保护字段中 17 个为纯标量，但：
  1. `include_raw_content` 与 `include_answer` 为 `boolean | string` 联合类型（现有 `OptionKind` 无法原样表示，需扩展联合类型或拆解/降级为枚举）；
  2. `country` 枚举含约 190 项，直接展开到 `--help` 文本可读性差，需要帮助折叠策略；
  3. `auto_parameters: true` 在上游会自动覆盖 `search_depth`/`topic` 等参数，且 `time_range` 需与公共日期参数保持互斥校验（OpenAPI 未机器编码该互斥关系），同时需保留控费默认值 `search_depth=basic`。

---

### 3.3 `you`（You.com Web Search API）

- **OpenAPI 规格**：**有 JSON + YAML**（OpenAPI `3.1.0`，`info.version: 1.1.0`）
  - ⚠️ 陷阱提示：`https://you.com/docs/llms.txt` 中标注的 `https://you.com/docs/openapi.json` 与 `.yaml` 实际返回 **HTML 索引页**（`Available APIs`），列出各产品子规格链接。
  - 真实 JSON：`https://you.com/docs/openapi/web-search.json`（HTTP 200，`application/json`，约 28 KB）
  - 真实 YAML：`https://you.com/docs/openapi/web-search.yaml`（HTTP 200，`application/x-yaml`，约 34 KB；与 JSON 内容一致）
- **搜索端点**：`POST https://ydc-index.io/v1/search`（规格中仅含此单端点）
- **参数覆盖完整度**：**高**。顶层 14 个字段，展开两层嵌套对象（`knowledge`、`extraction` 及其子对象 `highlights`、`full_page`）后共 **18 个叶字段**，全部叶字段均为规整标量/枚举/字符串数组（除已受保护的 `freshness` 为 `oneOf: [enum, date-range-string]` 外，其余 **0 个联合类型**）。
- **与 Platypus 现有实现（[you.rs](file:///home/dev/platypus-work/platypus/rust/src/providers/you.rs)）比对与实测 Bug**：
  - 受保护路径（5 个）：`query`、`count`、`freshness`、`include_domains`、`exclude_domains`。
  - **发现一处手写枚举漂移 Bug**：`you.rs` 中 `--extraction.extraction_mode` 手写枚举为 `["highlights", "full"]`，但官方 OpenAPI 3.1.0 明确定义为 `["highlights", "full_page"]`（同时对应子对象 `extraction.full_page.extraction_formats`）。
  - 规格新增、尚未覆盖的 9 个叶字段：`boost_domains`、`strict_operators`、`crawl_timeout`（`1..60`）、`offset`（`0..9`）、`knowledge.mode`（`standard|pro`）、`knowledge.count`（`1..25`）、`extraction.extraction_source`（`blend|cache|fetch`）、`extraction.highlights.total_max_tokens`、`extraction.full_page.extraction_formats`。
- **代码生成可行性**：**半自动**。虽然 13 个非受保护叶字段均可直接扁平化为 `--a.b.c` 形式的 `OptionSpec`（无多态冲突），但划为半自动的原因有三：(1) 需将 38 项 `country`、48 项 `language` 枚举做帮助展示治理；(2) `extraction` 下存在条件联动（如 `extraction.highlights.*` 仅对 `highlights` 模式有意义、`extraction.full_page.*` 仅对 `full_page` 模式有意义，且 `extraction.extraction_mode` 默认需锁定 `highlights` 控费/控体）；(3) `plan()` 中含中文查询自动注入 `language = "ZH-HANS"` 的动态默认逻辑。

---

### 3.4 `anysearch`（AnySearch API）

- **OpenAPI 规格**：**无公开 OpenAPI JSON / YAML**。
  - 实测 `www.anysearch.com` 与 `api.anysearch.com` 的 `/openapi.json`、`/openapi.yaml`、`/swagger.json`、`/docs` 全部返回 404；官方 `llms.txt`、`llms-full.txt`（116 KB）及 GitHub 仓库 `anysearch-ai/anysearch-skill` 中均无 OpenAPI 文件。
- **参数覆盖完整度与架构特殊性**：
  - 官方 Markdown 文档（`https://www.anysearch.com/docs/api-endpoints/v1-search.md`）定义 `POST /v1/search` 有 **7 个固定顶层字段**：`query`、`max_results`、`tag`、`zone`、`language`、`format`、`params`。
  - **核心特殊性——动态能力发现机制**：AnySearch 提供 `GET /v1/domains` 与 `GET /v1/sub-domains`，用于**运行时动态拉取 39 个垂直 `tag`（金融、代码、法律、学术等）各自对应的 `params` 字段定义**（含 `required` 标志与自然语言约束，甚至部分参数文档明言存在条件必填语义）。因此静态 OpenAPI 本质上也无法穷举其垂直 `params`。
- **与 Platypus 现有实现（[anysearch.rs](file:///home/dev/platypus-work/platypus/rust/src/providers/anysearch.rs)）比对**：
  - 2 个受保护路径（`query`、`max_results`）+ 4 个专属参数（`zone`、`language`、`format`、`tag`）覆盖了除动态对象 `params` 外的全部 6 个固定字段；垂直搜索的 `params` 当前需借助 `--extra-json` 透传。
- **代码生成可行性**：**只能手写**（无 OpenAPI，且 `params` 为随 `tag` 变化的动态 Schema；未来若要支持垂直参数，也只能走 `--extra-json` 或运行时拉取 `/v1/sub-domains` 缓存）。

---

### 3.5 `tinyfish`（TinyFish Search API / TinySearch）

- **OpenAPI 规格**：**有 JSON（无 YAML）**（OpenAPI `3.0.0`，`info.version: 1.0.0`，约 53 KB）
  - JSON：`https://agent.tinyfish.ai/v1/openapi/search`（HTTP 200，`application/json`；入口发现于 `https://docs.tinyfish.ai/llms.txt` 的 `## OpenAPI Specs` 节）
  - 注：无 `.json`/`.yaml` 后缀（加后缀返回 404 `Unknown API`）；`api.search.tinyfish.ai/openapi.json` 需鉴权返回 401。
- **搜索端点**：`GET https://api.search.tinyfish.ai/`
- **参数覆盖完整度**：**高**。全部 **15 个 Query 参数**均为扁平标量，无嵌套对象、无联合类型。
- **与 Platypus 现有实现（[tinyfish.rs](file:///home/dev/platypus-work/platypus/rust/src/providers/tinyfish.rs)）比对与漂移发现**：
  - 受保护路径（5 个）：`query`、`include_domains`、`exclude_domains`、`after_date`、`before_date`。
  - 现有 6 个专属参数全部命中规格，发现 2 处细微漂移：
    1. `--domain_type`：手写枚举 `["news", "research_paper"]`，遗漏官方默认枚举值 `"web"`。
    2. `--recency_minutes`：手写仅限 `>= 1`，遗漏官方上限 `maximum: 5256000`。
  - 规格新增、尚未覆盖的 4 个字段：`pub_year_min`（`int 0..9999`，仅 `research_paper` 生效）、`pub_year_max`（`int 0..9999`）、`include_thumbnail`（`enum: ["true", "false"]`，注意是字符串枚举而非布尔！）、`fetch`（`string maxLength: 256`，接收 JSON 编码字符串）。
- **代码生成可行性**：**全自动***。10 个非受保护 Query 参数全部可 1:1 映射为 `OptionSpec`；但 `plan()` 中 2 条跨字段语义约束（`recency_minutes` 与公共日期互斥、`domain_type=research_paper` 不支持公共日期及 `pub_year_*` 仅限 `research_paper`）在 OpenAPI 中仅写在 `description` 文本里，需继续由手写 `plan()` 校验兜底。

---

### 3.6 `linkup`（Linkup API）

- **OpenAPI 规格**：**有 JSON（无 YAML）**（OpenAPI `3.1.0`，`info.version: 1.0`，约 84 KB）
  - JSON：`https://api.linkup.so/v1/openapi.json`（HTTP 200，`application/json`）
  - YAML：`https://api.linkup.so/v1/openapi.yaml` 及 `docs.linkup.so/openapi.*` 均返回 404。
- **搜索端点**：`POST https://api.linkup.so/v1/search`
- **参数覆盖完整度**：**中高**，但**规格存在明显建模瑕疵**：
  - Body 共 **14 个属性** + 1 个 Header 参数 `x-linkup-cache`（⚠️ 规格误将其标为 `required: true`，实际调用并不强制，自动生成客户端时若盲信会导致误报必填）。
  - `includeImages`、`includeInlineCitations`、`includeSources` 三个布尔开关被异常建模为 `anyOf: [boolean, string]`。
  - `tune` 为嵌套对象数组 `tune.rules[].{action: "buff"|"nerf", pattern: string, value: ...}`（Beta 功能）。
- **与 Platypus 现有实现（[linkup.rs](file:///home/dev/platypus-work/platypus/rust/src/providers/linkup.rs)）比对**：
  - 受保护路径（7 个）：`q`、`maxResults`、`outputType`、`includeDomains`、`excludeDomains`、`fromDate`、`toDate`。
  - ⚠️ **响应契约强耦合**：Platypus 必须将 `outputType` 锁死为 `"searchResults"` 并列入 `PROTECTED_PATHS`；因此规格中另外 3 个与 `sourcedAnswer`/`structured` 绑定的参数（`structuredOutputSchema`、`includeInlineCitations`、`includeSources`）**绝对不能盲目生成为 CLI 选项**，否则在 `searchResults` 模式下无效或改变响应结构。
  - 现有 2 个专属参数（`depth`、`includeImages`）准确对齐规格；真正值得补充的标量字段只有 1 个：`maxTokensPerSnippet`（`int >= 1`）。
- **代码生成可行性**：**半自动**。仅 7 个非受保护字段中就有 4 个为联合类型或对象数组（`tune.rules` 无法用 `OptionSpec` 表示），且必须人工黑名单屏蔽 `x-linkup-cache` 及依赖其他 `outputType` 的 3 个字段，同时折叠 `boolean | string` 联合类型并锁定默认 `depth=standard`。

---

## 四、逐家渠道官方 OpenAPI 调查明细：C 档（免费兜底）与 Z 档（特殊渠道）

### 4.1 `parallel_free`（Parallel 托管免 Key MCP — C 档）

- **OpenAPI 规格**：**无 OpenAPI，但具备机器可读的 MCP JSON Schema**。
  - 端点：`POST https://mcp.parallel.ai/mcp`（Streamable HTTP / SSE JSON-RPC 2.0）
  - 实时调用 `{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}` 返回 200（`text/event-stream`，约 34 KB），内置 6 个工具，其中 Platypus 对接的 `web_search` 工具暴露了完整 `inputSchema`（JSON Schema）：
    - `objective`（`string`，必填）
    - `search_queries`（`string[]`，必填；Platypus 列入 `PROTECTED_PATHS`）
    - `client_model`（`string | null`，`maxLength: 100`，可选）
    - `session_id`（`string | null`，`maxLength: 1000`，可选）
- **与 Platypus 现有实现（[parallel_free.rs](file:///home/dev/platypus-work/platypus/rust/src/providers/parallel_free.rs)）比对**：
  - 现有 2 个专属参数（`objective`、`client_model`）完全吻合 MCP `inputSchema`；规格中多出 1 个 `session_id`（`maxLength: 1000`）尚未适配。
- **代码生成可行性**：**半自动**。虽然不是 OpenAPI 协议，但只要代码生成器支持一个极小的「MCP `tools/list` -> JSON Schema」适配器（约 30 行脚本），即可直接抽取 `web_search.inputSchema` 生成 `OptionSpec`（同样仅需配置 `protected_paths: ["search_queries"]` 与 `objective` 默认回退至 `common.query`）。

### 4.2 `bing_web`（Bing 网页直连解析 — C 档）

- **OpenAPI 规格**：**无**。微软已于 2025 年 8 月退役官方 Bing Web Search API v7，且 Platypus 当前直连消费级网页 `GET https://www.bing.com/search` 并用 DOM 解析 HTML（[bing_web.rs](file:///home/dev/platypus-work/platypus/rust/src/providers/bing_web.rs)）。
- **参数现状**：2 个受保护路径（`q`、`count`）+ 3 个经验性网页查询参数（`mkt`、`setlang`、`cc`，带自定义正则与中文自动设 `mkt=zh-CN`）。
- **代码生成可行性**：**只能手写**。

### 4.3 `quark`（夸克/神马移动网页卡片解析 — C 档，仅 TS 基线注册）

- **注册状态说明**：已注册于 TS 基线（[registry.ts](file:///home/dev/platypus-work/platypus/source-code/src/providers/registry.ts)），Rust 版保留了模块源码（[quark.rs](file:///home/dev/platypus-work/platypus/rust/src/providers/quark.rs)）但当前未列入 [registry.rs](file:///home/dev/platypus-work/platypus/rust/src/providers/registry.rs) 的 `ALL` 注册切片。
- **OpenAPI 规格**：**无**。直连移动端搜索页 `GET https://quark.sm.cn/s` 提取内嵌卡片 JSON，仅 1 个受保护路径（`q`）和 1 个专属参数（`page: 1..10`）。
- **代码生成可行性**：**只能手写**。

### 4.4 `zhihu`（知乎直答 — Z 档，仅 Rust 注册，`supports_unified_dto = false`）

- **注册状态说明**：已注册于 Rust 主线（[zhihu.rs](file:///home/dev/platypus-work/platypus/rust/src/providers/zhihu.rs)），当前为占位适配器（`OPTIONS = []`），尚未接入统一执行流。
- **OpenAPI 规格**：**无公开 OpenAPI JSON / YAML**。实测 `https://developer.zhihu.com/docs?key=zhida` 为 UmiJS 单页前端应用（检查前端主包 `umi.js` 558 KB 无公开 `openapi`/`swagger` 规格引用）；`https://developer.zhihu.com/openapi.json` 回退返回 HTML，`https://openapi.zhihu.com/openapi.json` 返回 404。
- **代码生成可行性**：**只能手写**。

### 4.5 `doubao`（豆包搜索 Global 版 — Z 档，仅 Rust 注册，`supports_unified_dto = false`）

- **注册状态说明**：已注册于 Rust 主线（[doubao.rs](file:///home/dev/platypus-work/platypus/rust/src/providers/doubao.rs)），当前为占位适配器（`OPTIONS = []`），尚未接入统一执行流。
- **OpenAPI 规格**：**无公开免登录 OpenAPI JSON / YAML**。项目历史调研已核实其接口文档位于火山引擎/租户控制台内，不提供公开免鉴权的 OpenAPI JSON/YAML 文件（实测 `ark.cn-beijing.volces.com/api/v3/openapi.json` 不可达，火山引擎 API Explorer 为控制台交互页面）。
- **代码生成可行性**：**只能手写**。

---

## 五、专属参数适配程序生成（Codegen）可行性评估

### 5.1 Platypus 现有 Schema 引擎与 OpenAPI 的结构契合度

审查 Platypus Rust 版 [types.rs](file:///home/dev/platypus-work/platypus/rust/src/search/types.rs)、[schema.rs](file:///home/dev/platypus-work/platypus/rust/src/search/schema.rs)、[flags.rs](file:///home/dev/platypus-work/platypus/rust/src/search/flags.rs) 与 [registry.rs](file:///home/dev/platypus-work/platypus/rust/src/providers/registry.rs) 的实现后，可见现有声明式 CLI 引擎具备极佳的代码生成基础，但也存在明确的表达能力边界：

**天然契合的 4 个特性：**
1. **声明式结构体直出**：每个渠道的专属参数本质上就是一个静态 `&'static [OptionSpec]` 数组，字段（`flag`、`path`、`kind`、`many`、`choices`、`min`、`max`、`max_items`、`max_length`、`pattern`、`excludes`、`help`、`default_hint`）与 OpenAPI Schema 关键字（`type`、`enum`、`minimum`/`maximum`、`maxItems`、`maxLength`、`pattern`、`default`、`description`）高度同构。
2. **原生点路径嵌套展开**：`set_leaf_path()` 支持任意深度嵌套对象写入，且当默认值是标量布尔（如 `contents.highlights = true`）而用户传入子路径（如 `--contents.highlights.maxCharacters 1000`）时，`set_leaf_path()` 会自动将标量替换为嵌套对象；同时 `decode_extension_args()` 已内置父子路径运行时互斥拦截（禁止同时传 `--a` 与 `--a.b`），天然适合承载 OpenAPI 中常见的 `boolean | object` 多态展开。
3. **保留字零冲突**：经脚本全量核验，9 家带 OpenAPI 的渠道所有非受保护叶字段与 `RESERVED_FLAGS`（24 个全局/公共保留字）**碰撞数为 0**，无需做参数重命名。
4. **逃生通道完备**：`--extra-json` / `--extra-json-file`（[patch.rs](file:///home/dev/platypus-work/platypus/rust/src/search/patch.rs)）天然承担极端复杂结构（如自由 JSON Schema、对象数组）的兜底，代码生成器无需为 5% 的极端类型强行把 CLI 语法复杂化。

**阻碍「零配置纯全自动」的 6 大结构性鸿沟：**

| 鸿沟类别 | 具体表现（基于本次实测证据） | 为什么纯 OpenAPI 无法自动解决 |
| :--- | :--- | :--- |
| **1. 公共 DTO 受保护边界** | 各家对查询词/条数/域名/日期命名完全不同（`query`/`q`/`search_queries`、`numResults`/`max_results`/`count`、`freshness`/`fromDate` 等），且如 `parallel` 需对 `advanced_settings` 做子树级保护 | 属于 Platypus 自身统一抽象契约，OpenAPI 不可能知道哪些字段已被统一 DTO 接管 |
| **2. 响应格式耦合与危险开关** | `exa.stream=true`（切流式破坏 `response.json()`）、`linkup.outputType != "searchResults"` 及其连带的 3 个参数、`brave.result_filter` 传入 `videos`/`discussions`（`extract_rows` 无法提取） | 在上游规格中完全合法，但会破坏 Platypus 的响应解析器，必须人工黑名单或收窄枚举 |
| **3. 控费与安全默认值锁定** | `parallel.mode` 在 OpenAPI 中无默认值，Platypus 强锁 `fast` 控费；`exa` 默认 `contents.highlights=true`；`tavily` 默认 `search_depth=basic`；`you` 中文查询动态注入 `language=ZH-HANS` | 属于业务成本与效果权衡，上游规格默认值往往偏贵或缺失 |
| **4. 跨字段与公共日期互斥** | `perplexity.search_recency_filter` 与公共日期互斥；`tavily.time_range` 与公共日期互斥；`tinyfish.domain_type=research_paper` 不支持公共日期；`keenable.safety_mode` 与 `disable_cards` 互斥 | OpenAPI 3.0/3.1 缺乏标准机器可读跨字段约束，仅存在于自然语言 `description` 中 |
| **5. 多态联合类型与复杂集合** | `tavily.include_raw_content` / `include_answer`（`bool \| string`）、`linkup.includeImages`（`bool \| string`）、`exa.userLocation`（`string \| object`）、`brave.goggles`（`string \| string[]`）、`linkup.tune.rules`（`array<object>`）、`exa.outputSchema`（自由 Schema） | `OptionKind` 仅支持 6 种单态类型（`Text/Int/Number/Bool/Enum/Day`），多态类型需声明折叠策略，对象数组只能交由 `--extra-json` |
| **6. 规格质量瑕疵与 Agent 帮助噪音** | Keenable `docs` 与 `api` 两份规格冲突、Parallel YAML 滞后、Linkup 误将可选 Header `x-linkup-cache` 标 `required: true`、Brave/Tavily/You 枚举含 40–190 项且英文描述冗长 | 盲信上游规格会导致编译/预检误杀，且直接把 190 项国家枚举与大段英文塞进 `--help` 会严重污染 AI Agent 的上下文窗口 |

---

### 5.2 三档分类：全自动 vs 半自动 vs 只能手写

> **判定口径**：由于 Platypus 统一搜索架构要求所有统一 DTO 渠道均声明 `PROTECTED_PATHS` 边界，「零配置纯全自动」客观上为 0 家。下文按**「在一次性声明渠道基础契约（URL、端点、`protected_paths`）之后，日常同步上游专属参数是否还需人工介入类型裁剪/规则覆写」**严格划分为三档：

#### A 档：全自动（4 家：`keenable`、`perplexity`、`parallel`、`tinyfish`）

- **共性特征**：
  - 拥有稳定公开、机器可读的官方 OpenAPI 3.0/3.1 JSON 规格；
  - 剔除 `protected_paths` 后，**100% 的非受保护字段均为规整标量或一维标量数组**（复杂/联合字段数均为 `0`：`keenable` 11/11、`perplexity` 11/11、`parallel` 7/7 或收窄后 13/13、`tinyfish` 10/10）；
  - 不存在会破坏响应解析结构的危险切换开关。
- **自动化程度**：配置好「权威 URL + 端点 + `protected_paths` + `skip_deprecated: true`」后，生成器可**直接输出完整可编译的 `OPTIONS: &[OptionSpec]`**，上游每次增删字段或调整范围/枚举均可自动更新。
- **残留手工部分（极少，位于 `plan()` 而非 `OptionSpec`）**：
  - `keenable`：默认 `mode=pro`，以及若继续保留弃用字段 `safety_mode` 时保留其与 `disable_cards` 的互斥校验（建议迁移至 `moderation` 后可移除）；
  - `perplexity`：默认 `search_type=web`、`search_recency_filter` 与公共日期互斥、以及两个 `last_updated_*` 字段的 `MM/DD/YYYY` 额外正则；
  - `parallel`：默认锁定 `mode=fast` 控费；建议将 `protected_paths` 从整个 `advanced_settings` 细化为 `advanced_settings.source_policy` 与 `advanced_settings.max_results`，即可全自动解锁 `fetch_policy.*`、`excerpt_settings.*` 与 `location`；
  - `tinyfish`：`recency_minutes` / `domain_type=research_paper` 与公共日期的 `plan()` 互斥校验。

#### B 档：半自动（6 家：`exa`、`brave`、`tavily`、`you`、`linkup`、`parallel_free`）

- **共性特征**：具备权威机器可读 Schema（5 家 OpenAPI JSON + 1 家 MCP `tools/list` JSON Schema），但**不能直接按原始 Schema 一键生成**，必须配合一份渠道级声明式覆写清单（每家约 10–30 行配置）完成过滤、折叠与收窄；配置完成后，日常枚举与标量参数变更仍由程序自动同步。
- **各家需人工覆写的具体规则**：
  1. **`exa`**：黑名单剔除 `stream`、5 个 `deprecated` 字段及自由对象 `outputSchema`/`decisions.questions`；利用 `schema.rs` 原生父子路径机制将 `contents.text`/`contents.highlights` 的 `boolean | object` 拆分为「布尔开关 + 对象子路径」；对 `userLocation` 选择保留标量国家码或拆分子字段；保留默认 `contents.highlights=true`。
  2. **`brave`**：人工将 `result_filter` 强行收窄为 `enum[web, news]`（保护 `extract_rows`）；屏蔽 `goggles_id`（已弃用）并将 `goggles` 的 `string | string[]` 折叠为可重复 `Text(many=true)`；对 `country`/`search_lang`/`ui_lang`（38–52 项）启用帮助折叠；Header 地理参数按需单独声明或忽略。
  3. **`tavily`**：将 `include_raw_content` 与 `include_answer` 的 `boolean | string` 联合类型折叠（例如扩展 `OptionKind` 或提供 `true|false|markdown|text` 映射器）；对约 190 项的 `country` 枚举启用校验保留 + `--help` 折叠展示；屏蔽或标注 `auto_parameters` 风险；保留 `time_range` 与公共日期互斥及默认 `search_depth=basic`。
  4. **`you`**：锁定 `extraction.extraction_mode` 默认 `highlights`，修复当前手写的 `full` -> `full_page` 漂移；对 38 项 `country` 与 48 项 `language` 枚举启用 `--help` 折叠；保留 `plan()` 中中文自动设 `language=ZH-HANS` 的动态默认逻辑。
  5. **`linkup`**：黑名单剔除误标必填的 Header `x-linkup-cache`、依赖其他 `outputType` 的 3 个字段（`structuredOutputSchema`、`includeInlineCitations`、`includeSources`）以及对象数组 `tune.rules`（交由 `--extra-json`）；将 `includeImages` 的 `boolean | string` 规范化为 `Bool`；保留默认 `depth=standard`。
  6. **`parallel_free`**：生成器需增加一个极轻量的 MCP 协议拉取器（调用 `POST /mcp` 的 `tools/list` 提取 `web_search.inputSchema`）；过滤 `search_queries` 受保护路径即可自动同步 `objective`、`client_model` 与新增的 `session_id`。

#### C 档：只能手写（6 家：`epochal`、`anysearch`、`bing_web`、`quark`、`zhihu`、`doubao`）

- **原因归类**：
  - **无公开 OpenAPI 规格的商业 API（2 家）**：`epochal`（仅 Markdown + Rust SDK，API 地域 403，且仅 4 个专属参数，手写成本极低）、`anysearch`（无 OpenAPI，且核心垂直能力 `params` 由 `GET /v1/sub-domains` 运行时动态下发，静态代码生成天生不适用）。
  - **无 API 的网页 HTML 抓取（2 家）**：`bing_web`、`quark`（纯逆向/经验参数）。
  - **国内封闭/控制台接口（2 家，Z 档）**：`zhihu`、`doubao`（无公开 OpenAPI；后续实现「仅专属参数模式」时也只能手写 `OptionSpec` 并依赖 `--extra-json` 承接长尾参数）。
- **维护成本评估**：这 6 家手写渠道当前合计仅 **12 个专属参数**，变动频率低；而前述 10 家可进入自动/半自动管线的渠道合计覆盖 **150+ 非受保护叶字段**，占据了 Platypus 90% 以上的参数维护与漂移风险。

---

## 六、面向 Platypus Rust 版的工程落地建议

### 6.1 推荐架构：离线锁快照 + 声明式 Manifest + 构建前代码生成

> **关键约束**：绝不可在 `build.rs` 中实时联网拉取 OpenAPI（会破坏 `cargo build --locked` 离线可复现构建，且上游一次 403/HTML 回退或改版就会直接打断编译）。

推荐采用 **「三层分离、离线生成、Git 审阅 Diff」** 的轻量化管线：

```text
rust/
├── specs/
│   ├── lock/<provider>.json          # 离线锁定的上游 OpenAPI / MCP Schema 快照（人工触发 sync 更新）
│   └── manifests/<provider>.toml     # 渠道级极简业务覆写清单（仅 10–30 行/家）
├── tools/
│   └── sync_options.py (或 xtask)    # 1) sync: 拉取校验并更新快照；2) diff: 输出漂移审计；3) gen: 生成 Rust 代码
└── src/providers/
    ├── generated/<provider>_options.rs   # 自动生成的 pub static OPTIONS: &[OptionSpec]（严禁手改）
    └── <provider>.rs                     # 手写适配器：引用 generated::OPTIONS，仅专注 DTO 映射/plan 互斥/响应解析
```

**Manifest（`specs/manifests/<provider>.toml`）最小必要字段示例：**
- `source`：`url`、`kind`（`openapi` | `mcp_tool`）、`endpoint`（`POST /search` 或工具名 `web_search`）、`content_type_assert = "application/json"`（防 HTML 假 200 回退）
- `protected_paths`：与 `rust/src/providers/<id>.rs` 共享单一信源，生成期自动剔除
- `skip_deprecated = true` & `exclude = ["stream", ...]`：屏蔽弃用与破坏响应结构的字段
- `overrides.<field>`：支持 `narrow_choices`（如 `brave.result_filter = ["web", "news"]`）、`union_strategy`（`bool_plus_children` | `bool_only` | `many_text`）、`collapse_help_enum = 12`（枚举超 12 项时校验保留全量，但 `--help` 只展示示例 + 总数，节约 AI Agent token）、`default_hint`、`help_zh`（可选精简中文说明，未配则回退截取上游英文首句）

### 6.2 分阶段实施路线图（按 ROI 排序）

1. **阶段 0（立即执行，0 架构改动，最高 ROI）：基于本次实测修复 5 家渠道的现存参数漂移**
   - `you.rs`：将 `extraction.extraction_mode` 枚举由 `["highlights", "full"]` 修正为 `["highlights", "full_page"]`（真实线上 Bug）。
   - `exa.rs`：移除已失效的 `useAutoprompt`；更新 `type` 枚举补齐 `lite`/`deep-lite`/`instant`/`deep-reasoning`；修正 `category` 枚举（`research paper` -> `publication`，移除失效项）；将顶层 `livecrawl` 迁至 `contents.maxAgeHours`（或 `contents.livecrawl`）；修正 `contents.summary` 为对象子路径（如 `contents.summary.query`）。
   - `tavily.rs`：移除已从 OpenAPI 删除的 `days`（及对应 `plan()` 校验）；将 `search_depth` 扩展为 `basic|advanced|fast|ultra-fast`。
   - `keenable.rs`：新增 `moderation`（`moderate|strict`）替代已弃用的 `safety_mode`，将 `objective` 的 `max_length` 从 `5000` 校准为 `1000`。
   - `tinyfish.rs`：为 `domain_type` 补齐 `"web"`，为 `recency_minutes` 补齐 `max: 5256000`。
2. **阶段 1（轻量 MVP，半天工作量）：落地「OpenAPI + MCP 漂移巡检脚本（只读不改代码）」**
   - 覆盖 9 家 OpenAPI JSON + `parallel_free` MCP 共 10 家渠道，定期拉取并与当前 `rust/src/providers/*.rs` 的 `OPTIONS` / `PROTECTED_PATHS` 对比，自动输出「已移除 / 已弃用 / 枚举变更 / 范围变更 / 上游新增字段」清单。
   - **收益**：即便暂不自动改写 Rust 代码，也能彻底杜绝「手写参数悄悄过期」问题，且零维护负担。
3. **阶段 2（演进增强，1–2 天工作量）：引入 Manifest 驱动的 `OptionSpec` 代码生成**
   - 先对 **A 档全自动 4 家**（`keenable`、`perplexity`、`parallel`、`tinyfish`）上线代码生成，并在 `format_provider_help()` 中支持超长枚举折叠展示（避免 `--help` 膨胀）；
   - 再扩展 `OptionKind`（如新增 `BoolOrEnum` 支持 Tavily `include_raw_content` / `include_answer`，或直接复用 `schema.rs` 现有父子路径互斥机制支持 Exa `contents.text.*` / `contents.highlights.*`），将 **B 档半自动 6 家**纳入同一生成管线；
   - **C 档 6 家**继续保持极简手写，不做过度抽象。

---

## 附录：实测权威规格地址速查清单（核验日期：2026-12-28）

| 渠道 | 可拉取权威地址 | 格式 | 实测 HTTP / 体积 | 避坑备注 |
| :--- | :--- | :---: | :---: | :--- |
| `exa` | `https://api.exa.ai/openapi.json`<br>`https://exa.ai/docs/exa-spec.yaml` | JSON / YAML | 200 / 664 KB<br>200 / 492 KB | 两份一致，文档称 YAML 为 source of truth |
| `keenable` | `https://api.keenable.ai/openapi.json` | JSON | 200 / 347 KB | ⚠️ 勿用 `docs.keenable.ai/openapi.json`（过期仅 6 字段） |
| `perplexity` | `https://docs.perplexity.ai/openapi.json` | JSON | 200 / 828 KB | `/search` 请求体使用 `allOf`，解析器需支持合并 |
| `parallel` | `https://docs.parallel.ai/public-openapi.json` | JSON | 200 / 487 KB | ⚠️ 勿用 `public-openapi.yaml`（滞后于 `/v1beta/search`） |
| `brave` | `https://api-dashboard.search.brave.com/openapi.json` | JSON | 200 / 443 KB | `api.search.brave.com/openapi.json` 返回 403 |
| `tavily` | `https://docs.tavily.com/documentation/api-reference/openapi.json` | JSON | 200 / 160 KB | 根目录 `/openapi.json` 返回 404 |
| `you` | `https://you.com/docs/openapi/web-search.json`<br>`https://you.com/docs/openapi/web-search.yaml` | JSON / YAML | 200 / 28 KB<br>200 / 34 KB | ⚠️ `you.com/docs/openapi.json` 为 HTML 索引页，非纯 JSON |
| `tinyfish` | `https://agent.tinyfish.ai/v1/openapi/search` | JSON | 200 / 53 KB | ⚠️ URL 无 `.json` 后缀，加后缀返回 404 |
| `linkup` | `https://api.linkup.so/v1/openapi.json` | JSON | 200 / 84 KB | ⚠️ Header `x-linkup-cache` 被误标 `required: true` |
| `parallel_free` | `POST https://mcp.parallel.ai/mcp` (`tools/list`) | MCP JSON Schema | 200 SSE / 34 KB | 需按 SSE 帧解析 `result.tools[name="web_search"].inputSchema` |
| `epochal` / `anysearch` / `bing_web` / `quark` / `zhihu` / `doubao` | 无公开 OpenAPI 规格 | — | — | 全部归入「只能手写」 |
