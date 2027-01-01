<!--
doc-meta
类别: 方案与调研/方案评估与选型
原始路径: ~/platypus-bench/report-origin-response.md
日期: 2026-12-27
方案相关性: 两方案共用（方案1 时期单渠道原始响应内联方案评估，已被 report-origin-file 取代）
-->
# Platypus 单渠道 `origin_response` 方案评估报告

> **评估范围与约束**：基于 `/home/dev/platypus-work/platypus` 当前 LTS 源码只读审计，**未修改任何代码或文档**。
> **核心背景**：多渠道（`mode: "fusion"`）保持现状，统一映射为标准 DTO 并去除多余信息；评估单渠道（`mode: "single"`）采用扩展 DTO——保留基础信息（`schema_version`/`mode`/`ok`/`successful_providers`/`failures`/`skipped` 等）+ 请求入参标准 DTO 回显 + `origin_response` 承载标准 DTO 放不下的渠道独有信息。

---

## 一、现状盘点：单渠道丢弃了哪些上游独有信息（14 家逐家审计）

当前 `UnifiedResponseDTO.results[]`（`ResultVO`）每条仅保留：`rank`、`score`（单渠道恒为 `null`）、`url`（去协议）、`title`、`snippet`（经 `truncateSnippet` 默认 1000 码点截断）、`truncated`、`published_at`、`providers`、`source_ranks`、`cleaned_snippet?`。

逐家审计 `source-code/src/providers/*.ts` 后，发现一个**高痛点现状**：**有 6 家渠道已经在 CLI 暴露了专属参数（甚至需要用户额外付费），但上游返回的对应字段在 `mapHit()` 中被直接丢弃或截断**。

### 1.1 14 家渠道上游字段 vs 统一 DTO 逐家对照表

| # | 渠道（档位） | 上游返回形态 | 当前已映射字段 | 被丢弃的上游独有字段 | 信息价值 | 典型痛点（源码实证） |
|---|---|---|---|---|---|---|
| 1 | `exa` (A) | POST JSON | `url`, `title`, `highlights \|\| text`(截断), `publishedDate` | **条目级**：`text`（全文）、`summary`（摘要）、`score`、`author`、`id`、`highlightScores`、`image`/`favicon`、`subpages`<br>**顶层**：`autopromptString`、`resolvedSearchType`、`costDollars`、`requestId` | **高** | `exa.ts:219-222`：`rawSnippet = highlights \|\| asText(row.text)`；因默认开 `contents.highlights=true`，单渠道即使付费传 `--contents.text true` 或 `--contents.summary true`，`text` 被短路、`summary` 未读取，**花钱买的数据全丢** |
| 2 | `tavily` (B) | POST JSON | `url`, `title`, `content`(截断), `published_date` | **条目级**：`raw_content`（原始网页全文）、`score`（相关性分）、`favicon`<br>**顶层**：`answer`、`images`、`response_time`、`usage`、`request_id` | **高** | `tavily.ts:66-70, 232`：CLI 暴露了 `--include_raw_content true`，但 `mapHit` 只读 `row.content`，**`raw_content` 100% 丢弃** |
| 3 | `epochal` (A) | POST JSON | `url`, `title`, `snippet`(截断), `published_at` | **条目级**：`text`（抓取全文）、`score`、`author`、`domain`/`category`/`language`<br>**顶层**：`request_id`/计费元信息 | **高** | `epochal.ts:57-62, 206`：CLI 暴露了 `--include_text true`（付费抓全文），但 `mapHit` 只读 `row.snippet`，**`text` 全文 100% 丢弃** |
| 4 | `you` (B) | POST JSON | `url`, `title`, `contents.highlights \|\| snippets \|\| description`(截断), `page_age` | **条目级**：`contents.markdown`/`contents.html`（`full` 模式全文）、`authors`、`favicon_url`、`thumbnail_url`<br>**顶层**：`results.news`（新闻区块）、`metadata` | **高** | `you.ts:53-59, 203-211`：CLI 暴露了 `--extraction.extraction_mode full`，但 `mapHit` 未读 `contents.markdown`/`html`，且强制按 `snippetMaxChars` 截断 |
| 5 | `brave` (B) | GET JSON | `url`, `title`, `description`(去标签截断), `page_age` | **条目级**：`extra_snippets`（多段额外摘录）、`profile`、`meta_url`、`thumbnail`、`language`、`age`<br>**顶层**：`query`（拼写纠偏 `altered`/`more_results_available`）、`infobox`（知识卡片）、`discussions`/`faq`/`videos` | **中高** | Brave `description` 常仅 120–200 字，高价值信息大多在 `extra_snippets` 与顶层 `infobox` 中，当前全丢 |
| 6 | `linkup` (B) | POST JSON | `url`, `name`, `content`(截断), `publishedAt` | **条目级**：`type`（`text`/`image`）、图片元数据、`favicon`、超长 `content` 原文<br>**顶层**：其他 `outputType` 扩展字段 | **中** | `linkup.ts:36-41`：CLI 暴露了 `--includeImages true`，但未区分图片条目元数据 |
| 7 | `keenable` (A) | POST JSON | `url`, `title`, `snippet`(截断), `published_at` | **条目级**：`score`、`acquired_at`、`metadata`<br>**顶层**：结构化卡片（`cards`，默认未禁用）、`session_id` 相关元数据 | **中** | CLI 有 `--disable_cards` 与 `--acquired_after/before`，但卡片区与 `acquired_at` 均未透出 |
| 8 | `perplexity` (A) | POST JSON | `url`, `title`, `snippet`(截断), `date` | **条目级**：`last_updated`（最后更新时间）、未截断 `snippet`<br>**顶层**：`id` | **中** | `perplexity.ts:62-75` 暴露了 `last_updated_after/before_filter`，但响应里的 `last_updated` 被丢弃 |
| 9 | `parallel` (A) | POST JSON | `url`, `title`, `excerpts.join('\n\n')`(截断), `publish_date` | **条目级**：原始多段 `excerpts[]` 分段结构与超 1000 字长摘录<br>**顶层**：`search_id`、`usage`、`warnings` | **中低** | 主要损失在长摘录截断与顶层 `search_id`/`warnings` |
| 10 | `anysearch` (B) | POST JSON | `url`, `title`, `snippet`(截断), `published_at` | **条目级**：`--tag` 垂直子域特有扩展字段、评分/来源<br>**顶层**：`data` 内扩展统计与 `request_id` | **中低** | 单家使用 `--tag` 垂直搜索时，垂直特有字段被丢弃 |
| 11 | `tinyfish` (B) | GET JSON | `url`, `title`, `snippet`(截断), `date` | **条目级**：`score`/站点元信息<br>**顶层**：分页信息（配合 `--page 0-10`） | **低** | 独有字段很少，主要为分页上下文 |
| 12 | `parallel_free` (C) | POST MCP (SSE/JSON) | `url`, `title`, `excerpts.join('\n\n')`(截断), `publish_date` | **条目级**：原始 `excerpts[]` 分段与超 1000 字长摘录<br>**顶层**：`search_id`、`warnings`（外层 JSON-RPC 2.0 协议壳无业务价值） | **中低** | 注意 MCP 响应常同时含 `structuredContent` 与 `content[].text` 两份重复内容，绝不能原样双份透传 |
| 13 | `bing_web` (C) | GET HTML | `url`(解码 `/ck/a`), `title`, `snippet`, `published_at` | 仅原始网页 HTML（150–500 KB），结构化附加价值极低（面包屑/相关搜索） | **极低** | **原始 HTML 严禁进入 `origin_response`** |
| 14 | `quark` (C) | GET HTML + 内嵌 JSON 卡片 | `url`, `title`, `snippet`, `published_at` | 卡片内 `sourceProps.source`（来源站名）、卡片类型；外层为 100–400 KB 移动端 HTML 与反爬脚本 | **极低** | **原始 HTML 严禁进入 `origin_response`** |

### 1.2 价值分层结论
- **核心收益集中在 A/B 档商业 JSON API（尤其是 `exa`、`tavily`、`epochal`、`you`、`brave`、`keenable`、`perplexity`、`linkup`）**：单渠道场景下，用户往往就是为了拿到某家独有能力（全文 `text`/`raw_content`/`markdown`、摘要 `summary`、相关性 `score`、额外摘录 `extra_snippets`、知识卡片 `infobox`/`cards`、计费 `costDollars`、`last_updated`、`answer`），统一 DTO 无法容纳这些异构字段，引入 `origin_response` **有明确且高的产品价值**。
- **C 档 HTML 渠道（`bing_web`/`quark`）无透传原始响应价值**：原始 HTML 体积巨大且含大量无关 DOM/JS，应直接返回 `origin_response: null`（或仅极简提取元数据）。

---

## 二、`origin_response` 形态、体积/Token 成本与脱敏风险评估

### 2.1 三种候选形态对比

| 维度 | 形态 A：上游原始 JSON 全量透传 | 形态 B（**推荐**）：结构化差集裁剪 `{ meta, items }` | 形态 C：14 家逐一强类型 Schema 白名单 |
|---|---|---|---|
| **具体结构** | 直接把 `raw.body` 塞进 `origin_response` | `origin_response: { meta: JsonObject \| null, items: (JsonObject \| null)[] }`：`meta` 放顶层非 `results` 元数据；`items` 与最终 `results[]` **按索引 1:1 对齐**，每项仅放“去掉已映射核心字段后的剩余独有字段” | 为 14 家各自维护 `ExaOriginDTO`、`BraveOriginDTO`… 14 套接口与白名单提取器 |
| **信息完整度** | 100%（但混杂大量噪音与重复数据） | **~98% 有效信息**（保留所有上游新增/垂直/`--extra-json` 触发的未知字段，仅剔除重复与敏感/协议壳字段） | 易漏字段：上游新增字段或 `--extra-json` 触发的字段会被白名单静默丢弃 |
| **口径一致性** | **差**：含已被本地过滤/去重/`max_per_host`/`limit` 淘汰的脏条目（预取最多 10 条） | **强一致**：`items.length === results.length`，只保留最终胜出条目的独有字段，与 `results[i]` 一一对应 | 强一致 |
| **HTML / MCP 适配** | **灾难**：`bing_web`/`quark` 150–500 KB HTML 直接爆上下文；`parallel_free` 双份重复 | **优雅**：`bing_web`/`quark` 返回 `null`（无原始 HTML）；`parallel_free` 解包 MCP 只取单份 `structuredContent` | 同左 |
| **维护成本** | 最低 | **低**（集中在 `executor.ts` 统一差集裁剪 + 少数渠道声明已映射键名与顶层容器路径） | **高**（14 家强耦合上游响应演进，违背 LTS 精简原则） |

### 2.2 体积与 Token 成本定量估算

| 场景 | 现有单渠道 DTO（`limit=5`） | 形态 A（原始全量） | 形态 B（差集裁剪 `{ meta, items }`） |
|---|---:|---:|---:|
| 常规 JSON API（Exa highlights / Tavily basic / Perplexity） | 3–6 KB（~1k–2k tokens） | 10–25 KB（**×2.5–4**） | **+0.8–2.5 KB**（仅增 `score`/`author`/`costDollars`/`last_updated` 等，增量极小） |
| 开启全文参数（Exa `--contents.text true` / Tavily `--include_raw_content true` / Epochal `--include_text true`） | 3–6 KB（全文被丢） | 60–300 KB（~20k–100k tokens） | **50–250 KB**（用户主动付费请求全文，应受控返回并设总上限如 256 KiB + `origin_truncated` 标记） |
| C 档 HTML（`bing_web` / `quark`） | 2–4 KB | **150–500 KB（灾难，~50k–150k tokens）** | **0 KB**（`origin_response: null`） |
| C 档 MCP（`parallel_free`） | 4–6 KB | 15–30 KB（JSON-RPC + 双份重复） | **+0.2–1 KB**（`search_id` + 超长分段） |

> **成本控制建议**：即使采用形态 B，仍应对 `origin_response` 实施**双保险限流**：
> 1. **总字节硬上限**（如默认 `256 KiB`，防止单家开启全文抓到 5 MB 网页拖垮 stdout/AI 上下文）；超限时裁剪大字符串字段并置顶层标记 `origin_truncated: true`（或在 `origin_response` 内标 `truncated: true`）。
> 2. **可选控制开关**（二选一，见第五节拍板项）：默认对单渠道开启（依赖差集形态保证常规查询增量 <2 KB），或增加 `--no-origin` / `--include-origin` 显式开关。

### 2.3 安全与脱敏风险（4 项必须兜底）

1. **非 200 响应体铁律绝不可破（D5）**：所有非 200 HTTP 响应继续直接 `response.body?.cancel()` 丢弃正文，`origin_response` 恒为 `null`（防 `anysearch` 402 等错误体泄露凭据）。
2. **HTTP 200 响应体凭据脱敏与敏感键剥离**：自建代理网关（`PLATYPUS_<PROVIDER>_BASE_URL`）或异常上游可能在 200 响应中回显请求头或密钥。在构造 `origin_response` 时，必须对对象树递归执行：
   - **敏感键名剔除**：剔除 `api_key`/`authorization`/`token`/`secret`/`password`/`cookie`/`headers`/`x-api-key`/`x-subscription-token` 等键（可复用 `patch.ts` 的规范化敏感键判定）；
   - **字符串凭据脱敏**：对所有字符串值运行 `sanitizeSecretText(str, secrets)`；
   - **`request_id` 净化**：顶层 `request_id`/`search_id` 走 `sanitizeRequestId(val, secrets)` 校验，不合格则剔除。
3. **D6 不可见 Unicode Prompt 注入防绕过**：`origin_response` 中的 `text`/`raw_content`/`summary`/`answer`/`extra_snippets` 直接来自不可信外部网页，若跳过清洗，Bidi 覆盖符（`U+202A–U+202E`/`U+2066–U+2069`）与 Unicode Tags（`U+E0000–U+E007F`）会绕过 D6 进入 AI 上下文。**必须对 `origin_response` 递归所有字符串执行 `stripUnsafeInvisible()`**。
4. **原型安全与循环/深度保护**：递归净化时用 `Object.create(null)` 或忽略 `__proto__`/`constructor`/`prototype`，并限制递归深度（如 ≤16 层），避免畸形上游 JSON 引发栈溢出。

---

## 三、与现有契约的兼容性评估

### 3.1 `schema_version` 是否升级？
- **若采用“保留 `results` + 单渠道增量新增 `request` 与 `origin_response`”**：
  - 既有字段名称、类型、语义 **100% 不变**，所有读取 `results[]` 的消费方零破坏。
  - **建议保持 `schema_version: 2`**（增量向后兼容）；仅当下游需要靠版本号严格断言“单渠道必含 `request` 与 `origin_response` 键”时，再升为 `schema_version: 3`。
- **若单渠道删除 `results`、改用完全不同的顶层结构**：
  - 属于破坏性变更，**必须**升 `schema_version: 3`，且会破坏 AI 清洗、测试套件、以及统一消费逻辑——**强烈不建议**。

### 3.2 `results` 是否保留？
- **必须保留 `results`**，原因有三：
  1. **后筛、去重与统计守恒的核心载体**：`rejectRow`（域名/路径/标题/URL/本地日期复核）、`canonicalUrl` 去重、`max_per_host` 限额、`providers[id]` 统计账目守恒、`shortfall` 计算全部基于 `VoteVO -> fuseVotes -> ResultVO[]` 完成。
  2. **AI 清洗的唯一安全入口**：`cleanUnifiedResults` 仅提取 `results[].snippet`（≤64 KiB）送给模型并回填 `cleaned_snippet`，确保清洗不超限且防链接篡改校验不失效。
  3. **单/多渠道消费统一**：Agent 平时读 `results[]` 即可完成通用检索；需要渠道独有字段（如 Exa `score`/`text`、Tavily `raw_content`/`answer`、Brave `infobox`）时，再读 `origin_response.meta` 和 `origin_response.items[i]`。

### 3.3 对 AI 清洗与去重的影响
- **单渠道去重（`canonicalUrl`）与本地后筛**：
  - 在 `executor.ts` 处理每条 `row` 时，同时提取该条目的“独有字段对象”挂载到 `VoteVO.originExtra`（仅单渠道模式计算，多渠道模式为 `undefined`，零额外开销）。
  - 经过 `rejectRow` 过滤、`canonicalUrl` 去重、`fuseVotes` 排序、`max_per_host` 限额与 `limit` 截断后，最终存活的每条 `ResultVO` 对应的 `originExtra` 按相同顺序组装为 `origin_response.items[]`。
  - 结果：**去重、过滤、限额、截断 100% 同步生效**，不会泄露被淘汰候选。
- **AI 清洗（`--sanitized_by_ai`）**：
  - **完全不受影响**。`cleanUnifiedResults` 继续只清洗 `results[].snippet`，不向模型发送 `origin_response`，既不增加清洗 token 成本，也不触发 64 KiB 上限或链接校验误报。

---

## 四、请求入参标准 DTO 回显评估

### 4.1 推荐回显字段（`request: SingleRequestEchoDTO`）
单渠道模式下，顶层新增 `request` 字段，完整、清晰地回显“标准化公共参数 + 实际发往上游的渠道参数”：

```ts
export interface SingleRequestEchoDTO {
  readonly provider: WebId;
  readonly common: Readonly<{
    query: string;
    limit: number;
    snippet_max_chars: number;
    max_per_host: number | null;
    title_contains: string | null;
    url_contains: string | null;
    domains: Readonly<{
      include: readonly string[];
      exclude: readonly string[];
      site: Readonly<{ host: string; path: string }> | null;
    }>;
    dates: Readonly<{
      source: 'none' | 'bounds' | 'between';
      lower: string | null;
      upper: string | null;
    }>;
  }>;
  /** 经 defaults + generated + extension/patch 合并后实际发往上游的参数对象（跳过或规划失败时为 null） */
  readonly provider_params: JsonObject | null;
  /** 是否使用了 JSON 补丁及其来源类型（仅 'inline' | 'file' | null，绝不回显本地路径） */
  readonly patch_source: 'inline' | 'file' | null;
  readonly provider_timeout_ms: number;
  readonly ai: Readonly<{
    enabled: boolean;
    has_custom_prompt: boolean;
  }>;
}
```

### 4.2 敏感参数防泄露核查清单

| 字段 / 来源 | 是否回显 | 安全理由 |
|---|---|---|
| `--env <path>` 文件路径 | **绝不回显** | 暴露本机目录结构 |
| `--extra-json-file <path>` 文件路径 | **绝不回显** | 暴露本机目录结构；仅回显 `patch_source: "file"` |
| `PLATYPUS_*_API_KEY` / `PLATYPUS_AI_API_KEY` | **绝不回显** | 核心凭据 |
| `PLATYPUS_*_BASE_URL` / 实际请求 URL | **绝不回显** | 可能暴露内网代理网关地址或自定义拓扑 |
| HTTP `headers`（`Authorization`/`X-API-Key` 等） | **绝不回显** | 含鉴权凭据 |
| `--prompt` 原始文本 | **不回显原文** | 可能含私有指令或长文本，仅回显 `has_custom_prompt: boolean` |
| `common.query`、`provider_params`（含 `--extra-json` 合并项） | **脱敏后回显** | 虽 `patch.ts` 已拦截鉴权键名，但用户可能在普通值中误写密钥，回显前统一过 `sanitizeSecretText(str, secrets)` |
| `dates.today` | **不回显或可选** | 内部哨兵计算辅助字段，非用户入参，可省略以保持简洁 |

---

## 五、推荐方案、改动清单、工作量与风险

### 5.1 推荐方案总结（方案 B：渐进式双态 DTO + 差集 `origin_response`）

1. **类型拆分**：将 `UnifiedResponseDTO` 演进为可区分联合类型：
   - `FusionResponseDTO`（`mode: 'fusion'`）：**与现状 100% 一致，零改动**。
   - `SingleResponseDTO`（`mode: 'single'`）：保留全部现有基础字段（含 `results`、`providers`、`ai`、`ai_error_log` 等），额外增加：
     - `request: SingleRequestEchoDTO`（脱敏后的标准入参 + 最终 `provider_params` 回显）
     - `origin_response: SingleOriginResponseVO | null`（失败/跳过/HTML 渠道为 `null`；成功 JSON/MCP 渠道为 `{ meta: JsonObject | null, items: readonly (JsonObject | null)[], truncated: boolean }`，其中 `items` 与最终 `results` 1:1 对齐，仅放差集独有字段，且经过凭据脱敏 + 敏感键剔除 + `stripUnsafeInvisible` 不可见字符清洗 + 256 KiB 总字节上限保护）。
2. **关于 `schema_version` 与触发开关的 2 个拍板点**：
   - **拍板点 1（版本号）**：建议保持 `schema_version: 2`（因为 `SingleResponseDTO` 严格是现契约的超集，零破坏）；若希望下游靠版本号强制区分新结构，则升 `schema_version: 3`。
   - **拍板点 2（默认开启 vs 显式开关）**：因差集形态对常规查询仅增 0.8–2.5 KB，**推荐单渠道默认开启 `origin_response`**（开箱即解决 Exa/Tavily/Epochal/You 付费字段被丢的痛点）；若对极简 token 消耗有硬要求，可补充全局/单渠道开关 `--no-origin`（或改为 `--include-origin` 默认关闭）。

### 5.2 改动清单

| # | 文件 | 具体改动 |
|---|---|---|
| 1 | `source-code/src/search/types.ts` | 1. 拆分 `FusionResponseDTO` 与 `SingleResponseDTO`（`UnifiedResponseDTO = FusionResponseDTO \| SingleResponseDTO`）；新增 `SingleRequestEchoDTO`、`SingleOriginResponseVO`。<br>2. `VoteVO` 增加可选 `originExtra?: JsonObject \| null`；`ExecutedVO`（`status: 'ok'`）增加可选 `originMeta?: JsonObject \| null`、`requestParams?: JsonObject`。<br>3. `WebAdapter` 增加两个可选钩子（均有默认行为，**非必填，不破坏“1 文件 + 1 处注册”**）：<br>   - `extractOriginMeta?(raw: RawResponseVO, plan: ProviderPlan<Name, P>): JsonObject \| null`（默认剔除 `results` 数组键后返回顶层剩余键；HTML 渠道返回 `null`；`parallel_free` 解包后剔除 `results` 返回 `search_id`/`warnings`；`brave`/`you`/`anysearch` 剔除对应嵌套结果键）<br>   - `mappedRowKeys?: readonly string[]`（声明已映射入标准 `ResultVO` 的字段名，如 `['url', 'title', 'snippet', 'published_at']`，由 `executor.ts` 统一自动计算差集 `originExtra`，14 家适配器无需各自手写提取器！） |
| 2 | `source-code/src/search/origin.ts`（新建，约 110 行） | 集中实现 `sanitizeOriginValue(value, secrets, budget)`（敏感键剔除 + `sanitizeSecretText` + `stripUnsafeInvisible` + 深度/256 KiB 字节上限与截断标记）以及 `pickRowOriginExtra(row, mappedKeys)`、`buildSingleRequestEcho(req, planParams, secrets)`。 |
| 3 | `source-code/src/search/executor.ts` | 仅当 `req.selection.mode === 'single'` 时：<br>1. 记录 `plan.params` 供 `request.provider_params` 回显；<br>2. 在 `status === 'ok'` 时调用 `extractOriginMeta` / 默认顶层差集，并在逐行处理时计算 `originExtra` 写入 `VoteVO`（统一走 `sanitizeOriginValue`）；<br>3. `fusion` 模式完全跳过上述计算，零性能损耗。 |
| 4 | `source-code/src/search/fuse.ts` | `FuseOutput` 在单渠道模式下同步返回与最终 `results[]` 按索引对齐的 `origin_items: readonly (JsonObject \| null)[]`（自动继承过滤、去重、`max_per_host` 与 `limit` 裁剪）。 |
| 5 | `source-code/src/search/run.ts` | 按 `req.selection.mode` 组装返回 `FusionResponseDTO` 或 `SingleResponseDTO`（附带脱敏后的 `request` 与 `origin_response`）。 |
| 6 | `source-code/src/providers/*.ts`（按需声明，改动极小） | 仅需在各适配器补 1 行 `mappedRowKeys`（如 `exa` 声明 `['url', 'title', 'publishedDate']`——**刻意不排除 `highlights`/`text`/`summary`**，或仅在 `truncated === false` 时排除 `highlights` 从而保留全文 `text` 与 `summary`）；在 `bing_web`/`quark` 声明 `extractOriginMeta: () => null`（禁透传 HTML）；在 `brave`/`you`/`anysearch`/`parallel_free` 声明各自嵌套结果容器路径。 |
| 7 | `source-code/src/search/search.test.ts` + 文档（`SKILL.md` / `detail.md` / `architecture.md`） | 补充单渠道 `request` 回显脱敏、`origin_response` 差集对齐、过滤/去重同步、HTML 渠道返回 `null`、256 KiB 截断、凭据/Bidi 清洗、以及多渠道零回归测试；同步更新文档契约说明。 |

### 5.3 工作量估算
- **核心代码实现**（`types.ts` + `origin.ts` + `executor.ts` + `fuse.ts` + `run.ts` + 14 家轻量元数据声明）：约 **250–350 行净增代码**，**0.5–1 人日**。
- **契约测试与真实单渠道抽测**（覆盖 Exa 全文/score、Tavily `raw_content`、Brave `extra_snippets`/`infobox`、C 档 HTML 返回 `null`、脱敏与不可见字符防注入）：**0.5 人日**。
- **合计**：约 **1–1.5 人日**，改动边界清晰、对多渠道零侵入、不增加任何第三方依赖。

### 5.4 风险与缓解措施

| 风险 | 严重度 | 缓解措施 |
|---|---|---|
| **全文模式（Exa/Tavily/Epochal/You）响应过大撑爆 AI 上下文** | 高 | 对 `origin_response` 设 256 KiB 总字节硬上限 + `truncated: true` 标记；在文档中明确提示开启全文参数会显著增大输出体积 |
| **上游 200 响应体含 Bidi/Unicode Tags 绕过 D6 清洗** | 高 | `origin.ts` 递归对所有字符串强制执行 `stripUnsafeInvisible()`，纳入单测回归门禁 |
| **自建代理/上游 200 响应体或用户 `--extra-json` 值中含密钥泄露** | 高 | 递归剥离敏感键名 + 全量 `sanitizeSecretText(str, secrets)`；绝不回显 `.env`/`--extra-json-file` 路径、`BASE_URL` 与 HTTP Headers |
| **HTML 渠道（`bing_web`/`quark`）误透传几百 KB 原始 HTML** | 中 | `executor.ts` 按 `responseFormat === 'text'` 且无自定义 `extractOriginMeta` 时默认 `origin_response = null`，双保险拦截原始 HTML |
| **上游字段名变动导致差集出现轻微重复** | 低 | `mappedRowKeys` 仅为去重优化，上游新增字段默认自动透出不丢失，无需因上游加字段频繁发版 |
