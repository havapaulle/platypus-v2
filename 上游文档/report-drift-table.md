<!--
doc-meta
类别: 上游文档
原始路径: ~/platypus-bench/report-drift-table.md
日期: 2026-12-28
方案相关性: 两方案共用（16 家 CLI 专属参数缺失/漂移全量核查底稿）
-->
# Platypus CLI 专属参数缺失与漂移全量核查表

- **依据来源**：[report-openapi.md](file:///home/dev/platypus-bench/report-openapi.md) 及 2026-12-28 实测拉取的 9 家官方 OpenAPI 3.0/3.1 JSON 规格、1 家 MCP `tools/list` JSON Schema、2 家官方 Markdown/SDK 文档（`epochal`、`anysearch`），对照 Platypus Rust 主线 [providers/*.rs](file:///home/dev/platypus-work/platypus/rust/src/providers/registry.rs)（15 家）及 TS 基线 `quark`（[registry.ts](file:///home/dev/platypus-work/platypus/source-code/src/providers/registry.ts)），合计覆盖**全部 16 家渠道**。
- **统计口径**：
  - **已由公共 DTO 接管的受保护字段（`PROTECTED_PATHS`）** 及 **当前与上游完全一致且无漂移的已适配专属参数** 不重复计入缺失/漂移明细行；
  - 对 **既存在缺失又存在漂移** 或 **仅部分形态适配（如仅支持 `bool`、缺 `object` 子字段）** 的参数，均在「是否缺失」「是否漂移」两列明确标出；
  - 对无公开 OpenAPI 规格的渠道（`bing_web`、`quark`、`zhihu`、`doubao`）亦单列核查行，确保 **16/16 全覆盖**。

---

## 一、全部 16 家渠道 CLI 参数缺失与漂移明细总表

| 渠道 | 参数 | 上游 JSON 字段 | 字段含义 | 是否缺失 | 是否漂移 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `exa` | `--useAutoprompt` | `—`（上游已移除） | 旧版自动优化查询词开关 | 否 | **是**（已从 `/search` OpenAPI 彻底移除） |
| `exa` | `--livecrawl` | `contents.livecrawl`（原顶层已失效） | 实时抓取策略（`never\|always\|fallback\|preferred`），上游已弃用并推荐改用 `contents.maxAgeHours` | 否 | **是**（路径漂移至 `contents.livecrawl`、枚举 `auto` 实为 `preferred` 且已标 `deprecated`） |
| `exa` | `--type` | `type` | 搜索模式选择（平衡/轻量/深度/极速/深度推理等） | 否 | **是**（CLI 为 `auto\|neural\|keyword\|fast\|deep`；上游最新为 `auto\|lite\|deep-lite\|deep\|instant\|fast\|deep-reasoning` 等） |
| `exa` | `--category` | `category` | 内容类别过滤（上游标为 `legacy`，建议改在 `query` 中描述；`company`/`people` 不支持日期过滤） | 否 | **是**（CLI 含 10 项；上游精简为 6 项：`research paper`→`publication`，移除 `pdf`/`github`/`tweet`/`linkedin profile`） |
| `exa` | `--contents.summary` | `contents.summary`（含 `query`/`schema`） | 生成页面 LLM 摘要的配置对象 | 否（顶层名已定义；对象子字段缺失） | **是**（CLI 定义为 `bool`；上游仅接受 `object\|null`，传布尔不符规格） |
| `exa` | `--contents.text` | `contents.text`（`bool \| object`） | 返回全文开关或精细抽取配置（含 `maxCharacters`/`includeHtmlTags`/`linkStyle`/`verbosity`/`includeSections`/`excludeSections` 6 项） | **是**（仅适配布尔开关，缺失对象形态 6 个子字段） | **是**（CLI 单态 `bool`，未覆盖上游 `boolean\|object` 联合类型） |
| `exa` | `--contents.highlights` | `contents.highlights`（`bool \| object`） | 返回高亮片段开关或精细配置（含 `query`/`verbosity`/`dynamic`/`maxCharacters`/`numSentences`/`highlightsPerUrl` 6 项） | **是**（仅适配布尔开关，缺失对象形态 6 个子字段） | **是**（CLI 单态 `bool`，未覆盖上游 `boolean\|object` 联合类型） |
| `exa` | `--userLocation` | `userLocation`（`string \| object`） | 用户地理位置（2 字母 ISO 国家码，或含 `country`/`latitude`/`longitude` 的对象） | **是**（缺失经纬度对象形态） | **是**（CLI 正则 `^[A-Za-z]{2}$` 仅允许国家码字符串） |
| `exa` | `—`（未定义） | `additionalQueries` | 深度搜索模式的补充查询变体列表（`string[]`，1–10 条） | **是** | 否 |
| `exa` | `—`（未定义） | `objective` | 超越关键词本身的自然语言检索目标说明（`string`，≤4096 字符） | **是** | 否 |
| `exa` | `—`（未定义） | `moderation` | 启用内容审核过滤不安全搜索结果（`boolean`） | **是** | 否 |
| `exa` | `—`（未定义） | `compliance` | 企业合规模式（`enum: ["hipaa"]`，要求仅查缓存） | **是** | 否 |
| `exa` | `—`（未定义） | `userIdentifier` | 终端用户不透明标识（1–64 字符，用于按用户归因用量） | **是** | 否 |
| `exa` | `—`（未定义） | `systemPrompt` | 指导生成结果或来源偏好的系统级附加指令（`string`） | **是** | 否 |
| `exa` | `—`（未定义） | `outputSchema` | 合成结构化输出的 JSON Schema（自由对象，建议走 `--extra-json`） | **是**（复杂结构） | 否 |
| `exa` | `—`（未定义） | `decisions`（`questions`/`decisionPrompt`） | 基于搜索结果回答多条结构化判定问题（复杂对象，建议走 `--extra-json`） | **是**（复杂结构） | 否 |
| `exa` | `—`（未定义） | `stream` | 启用 SSE 流式返回合成输出（`boolean`） | **是**（不建议暴露，切 SSE 会破坏 `response.json()`） | 否 |
| `exa` | `—`（未定义） | `contents.maxAgeHours` | 缓存页面最大有效期（小时，`-1..720`，官方用以替代 `livecrawl`） | **是** | 否 |
| `exa` | `—`（未定义） | `contents.snapshotAsOf` | 返回截至指定 ISO 日期/时间戳的页面历史快照（`string`） | **是** | 否 |
| `exa` | `—`（未定义） | `contents.livecrawlTimeout` | 实时抓取超时时间（毫秒，`1..90000`，默认 10000） | **是** | 否 |
| `exa` | `—`（未定义） | `contents.extras`（`links`/`imageLinks`/`richImageLinks`/`richLinks`/`codeBlocks`） | 附加抽取页面链接、图片链接与代码块数量配置 | **是** | 否 |
| `exa` | `—`（未定义） | `startCrawlDate` / `endCrawlDate` | 按页面抓取时间范围过滤（ISO date-time） | **是**（上游已标 `deprecated`，不建议补） | 否 |
| `exa` | `—`（未定义） | `includeText` / `excludeText` | 要求页面正文必须包含或排除的词列表（最多 50 项） | **是**（上游已标 `deprecated`，不建议补） | 否 |
| `exa` | `—`（未定义） | `context` / `contents.context` | 将所有结果合并返回单一上下文字符串（`bool\|object`） | **是**（上游已标 `deprecated`，不建议补） | 否 |
| `exa` | `—`（未定义） | `contents.crawledBeforeDate` | `contents.snapshotAsOf` 的旧别名 | **是**（上游已标 `deprecated`，不建议补） | 否 |
| `exa` | `—`（未定义） | `contents.subpages` / `contents.subpageTarget` | 顺带抓取子页面数量与目标关键词 | **是**（上游已标 `deprecated`，不建议补） | 否 |
| `keenable` | `--safety_mode` | `safety_mode` | 旧版内容安全过滤级别（`off\|moderate\|strict`） | 否 | **是**（上游已标 `deprecated`，将于 `2027-03-01` 停用并返回 400，改用 `moderation`） |
| `keenable` | `--objective` | `objective` | 自然语言检索意图描述（鼓励 2–3 句） | 否 | **是**（CLI 限长 `5000` 字符；上游 OpenAPI 上限为 `1000` 字符） |
| `keenable` | `—`（未定义） | `moderation` | 新版内容安全审核级别（`enum: ["moderate", "strict", ""]`，替代 `safety_mode`） | **是** | 否 |
| `keenable` | `—`（未定义） | `client_model` | 发起调用的模型精确版本 ID（`string`，≤100 字符） | **是** | 否 |
| `keenable` | `—`（未定义） | `enable_wizards` | 旧版向导卡片开关（服务端已退役并忽略） | **是**（上游已标 `deprecated`，不建议补） | 否 |
| `keenable` | `—`（未定义） | `X-Keenable-Data-Policy`（header） | 数据留存策略（`zero-data-retention\|no-train\|standard`） | **是**（Header 参数，当前 `OptionSpec` 未支持） | 否 |
| `keenable` | `—`（未定义） | `X-Keenable-Title` / `X-Keenable-Session-Id` / `X-Keenable-Client-Model`（header） | 调用方应用名、会话 ID 与模型 ID 请求头（后两者优先级高于同名 Body 字段） | **是**（Header 参数） | 否 |
| `perplexity` | `—`（未定义） | `max_tokens_per_page` | 单页摘录最大 token 数（`integer`，`1..1000000`，不影响计费） | **是** | 否 |
| `perplexity` | `—`（未定义） | `latitude` | 用户位置纬度（`number`，`-90..90`，需与 `longitude` 成对传入） | **是** | 否 |
| `perplexity` | `—`（未定义） | `longitude` | 用户位置经度（`number`，`-180..180`，需与 `latitude` 成对传入） | **是** | 否 |
| `perplexity` | `—`（未定义） | `display_server_time` | 是否在响应中返回服务端时间戳 `server_time`（`boolean`） | **是** | 否 |
| `perplexity` | `—`（未定义） | `snapshot_as_of` | 历史时间点网页快照检索（RFC 3339 时间戳字符串） | **是** | 否 |
| `epochal` | `--location` | `location`（无 OpenAPI；据官方 `.md` 与 Rust SDK） | 用户定位：支持 2 字母国家码或 `{latitude, longitude, country?}` 坐标对象 | **是**（缺失坐标对象形态；其余 10 字段已全覆盖） | **是**（CLI 仅支持国家码文本，未覆盖 SDK 的经纬度对象形态） |
| `parallel` | `—`（未定义） | `session_id` | 跨检索/抽取调用的会话关联 ID（`string`，≤1000 字符） | **是** | 否 |
| `parallel` | `—`（未定义） | `client_model` | 调用方模型名称，用于上游优化默认检索策略（`string`） | **是** | 否 |
| `parallel` | `—`（未定义） | `include_image_url` | 每条结果附带 `og:image`/`twitter:image` 预览图 URL（`boolean`） | **是** | 否 |
| `parallel` | `—`（未定义） | `include_favicon_url` | 每条结果附带站点图标 `favicon_url`（`boolean`） | **是** | 否 |
| `parallel` | `—`（受保护阻断） | `advanced_settings.fetch_policy.max_age_seconds` | 触发实时抓页的缓存最大时长（`integer`，≥600 秒） | **是**（被粗粒度保护整个 `advanced_settings` 阻断） | 否 |
| `parallel` | `—`（受保护阻断） | `advanced_settings.fetch_policy.timeout_seconds` | 缓存未命中时实时抓页超时秒数（`number`） | **是**（同上） | 否 |
| `parallel` | `—`（受保护阻断） | `advanced_settings.fetch_policy.disable_cache_fallback` | 实时抓页失败时禁止回退旧缓存（`boolean`） | **是**（同上） | 否 |
| `parallel` | `—`（受保护阻断） | `advanced_settings.fetch_policy.as_of` | 截至指定 ISO 日期/时间戳的历史索引快照（`string`） | **是**（同上） | 否 |
| `parallel` | `—`（受保护阻断） | `advanced_settings.location` | 地域定向 2 字母 ISO 国家码（`string`） | **是**（同上） | 否 |
| `parallel` | `—`（受保护阻断） | `advanced_settings.excerpt_settings.max_chars_per_result` | 单条结果最大字符数（上游已标 `deprecated`/忽略，推荐改用顶层 `max_chars_total`） | **是**（已弃用，不建议补） | 否 |
| `brave` | `--result_filter` | `result_filter`（query） | 逗号分隔或重复传入的结果区块类型列表（如 `web,news,videos,discussions`） | 否 | **是（有意收窄）**（上游为 `array<string>`，CLI 强制收窄为单值 `web\|news` 以兼容 `extract_rows`） |
| `brave` | `--country` | `country`（query） | 搜索国家/地区码（38 项官方枚举，含 `ALL` 表示全球） | 否 | **是（校验过窄）**（CLI 正则 `^[A-Za-z]{2}$` 拒绝官方合法值 `ALL`） |
| `brave` | `--search_lang` / `--ui_lang` | `search_lang` / `ui_lang`（query） | 搜索内容语言（52 项枚举）与界面语言（39 项枚举） | 否 | **是（校验偏松）**（CLI 为无约束 `Text`，未校验官方枚举表） |
| `brave` | `—`（未定义） | `spellcheck`（query） | 是否启用查询拼写纠错（`boolean`，默认 `true`） | **是** | 否 |
| `brave` | `—`（未定义） | `text_decorations`（query） | 摘要中是否保留高亮装饰标记（`boolean`，默认 `true`） | **是** | 否 |
| `brave` | `—`（未定义） | `units`（query） | 度量衡单位制（`enum: ["imperial", "metric"]`） | **是** | 否 |
| `brave` | `—`（未定义） | `goggles`（query） | 自定义重排 Goggle 的 URL 或规则文本（`string \| string[]`） | **是** | 否 |
| `brave` | `—`（未定义） | `goggles_id`（query） | 旧版 Goggle URL 参数（已被 `goggles` 替代） | **是**（上游已标 `deprecated`，不建议补） | 否 |
| `brave` | `—`（未定义） | `extra_snippets`（query） | 每条结果额外返回最多 5 条备选摘录（`boolean`） | **是** | 否 |
| `brave` | `—`（未定义） | `enable_rich_callback`（query） | 启用富结果回调 URL（`boolean`，需特定套餐） | **是** | 否 |
| `brave` | `—`（未定义） | `include_fetch_metadata`（query） | 每条结果附带最后抓取时间戳 `fetched_content_timestamp`（`boolean`） | **是** | 否 |
| `brave` | `—`（未定义） | `operators`（query） | 是否解析并应用搜索运算符（`boolean`，默认 `true`） | **是** | 否 |
| `brave` | `—`（未定义） | `operators_fallback`（query） | 运算符匹配失败时是否自动放宽回退（`boolean`，默认 `false`） | **是** | 否 |
| `brave` | `—`（未定义） | `x-loc-lat` / `x-loc-long` / `x-loc-timezone` / `x-loc-city` / `x-loc-state` / `x-loc-state-name` / `x-loc-country` / `x-loc-postal-code`（header） | 8 个客户端地理定位请求头（经纬度/时区/省市/国家/邮编） | **是**（Header 参数） | 否 |
| `brave` | `—`（未定义） | `api-version` / `cache-control` / `accept` / `user-agent`（header） | API 版本日期（`YYYY-MM-DD`）、禁缓存（`no-cache`）等 4 个传输控制请求头 | **是**（Header 参数） | 否 |
| `tavily` | `--days` | `—`（上游已移除） | 旧版新闻检索回溯天数 | 否 | **是**（已从官方 OpenAPI `/search` 移除，且 `plan()` 仍残留校验） |
| `tavily` | `--search_depth` | `search_depth` | 检索深度与速度/相关性档位 | 否 | **是**（CLI 仅 `basic\|advanced`；上游新增 `fast`、`ultra-fast`） |
| `tavily` | `--include_raw_content` | `include_raw_content` | 是否返回清洗后的网页正文及输出格式 | 否 | **是**（CLI 仅 `bool`；上游为 `bool \| "markdown" \| "text"`） |
| `tavily` | `--country` | `country` | 按国家优先加权排序（仅 `topic=general` 生效） | 否 | **是（校验偏松）**（CLI 为自由 `Text`，未校验上游 166 项英文国名枚举） |
| `tavily` | `—`（未定义） | `chunks_per_source` | 每个来源最多抽取的片段块数（`integer`，`1..3`，默认 3） | **是** | 否 |
| `tavily` | `—`（未定义） | `include_published_date` | 每条结果附带发布/更新日期估计值 `published_date`（`boolean`） | **是** | 否 |
| `tavily` | `—`（未定义） | `max_age_hours` | 缓存结果最大小时数（`integer`，`-1..720`） | **是** | 否 |
| `tavily` | `—`（未定义） | `include_answer` | 返回 LLM 生成的综合答案（`bool \| "basic" \| "advanced"`） | **是** | 否 |
| `tavily` | `—`（未定义） | `include_images` | 结果中附带相关图片列表（`boolean`） | **是** | 否 |
| `tavily` | `—`（未定义） | `include_image_descriptions` | 开启 `include_images` 时为图片生成文字说明（`boolean`） | **是** | 否 |
| `tavily` | `—`（未定义） | `include_favicon` | 每条结果附带站点图标 URL（`boolean`） | **是** | 否 |
| `tavily` | `—`（未定义） | `include_domains_mode` | `include_domains` 生效方式：`restrict`（严格限制）或 `prefer`（优先加权） | **是** | 否 |
| `tavily` | `—`（未定义） | `language` | 按语言加权（ISO 639-1 码或英文语言名） | **是** | 否 |
| `tavily` | `—`（未定义） | `filter_by_language` | 将 `language` 从加权升级为严格过滤（`boolean`，需先设 `language`） | **是** | 否 |
| `tavily` | `—`（未定义） | `auto_parameters` | 由上游按查询意图自动配置检索参数（`boolean`，可能覆盖默认控费档位） | **是** | 否 |
| `tavily` | `—`（未定义） | `exact_match` | 强制引号短语精确匹配，禁用同义改写（`boolean`） | **是** | 否 |
| `tavily` | `—`（未定义） | `include_usage` | 在响应中附带本次请求的额度消耗统计（`boolean`） | **是** | 否 |
| `tavily` | `—`（未定义） | `safe_search` | 过滤成人或不安全内容（`boolean`，不支持 `fast`/`ultra-fast`） | **是** | 否 |
| `you` | `--extraction.extraction_mode` | `extraction.extraction_mode` | 内容抽取模式：返回相关高亮片段或完整正文 | 否 | **是（真实 Bug）**（CLI 枚举写 `highlights\|full`；上游 OpenAPI 3.1.0 为 `highlights\|full_page`） |
| `you` | `--country` / `--language` | `country` / `language` | 结果地区（36 项枚举）与语言（51 项 BCP 47 枚举） | 否 | **是（校验偏松）**（CLI 未校验官方完整枚举，`language` 无格式约束） |
| `you` | `—`（未定义） | `boost_domains` | 排名加权域名列表（非硬过滤，`string[]`） | **是** | 否 |
| `you` | `—`（未定义） | `strict_operators` | 严格执行引号/`site:` 运算符，无结果时不自动放宽（`boolean`） | **是** | 否 |
| `you` | `—`（未定义） | `crawl_timeout` | `full_page` 模式抓页最大超时秒数（`integer`，`1..60`，默认 10） | **是** | 否 |
| `you` | `—`（未定义） | `offset` | 分页偏移量，按 `count` 倍数翻页（`integer`，`0..9`） | **是** | 否 |
| `you` | `—`（未定义） | `knowledge.mode` | 同步检索授权知识库模式（`enum: ["standard", "pro"]`） | **是** | 否 |
| `you` | `—`（未定义） | `knowledge.count` | `knowledge.mode=pro` 时人物/公司卡片最大返回行数（`integer`，`1..25`） | **是** | 否 |
| `you` | `—`（未定义） | `extraction.extraction_source` | `full_page` 正文来源策略（`blend\|cache\|fetch`，`highlights` 模式下传此项报 422） | **是** | 否 |
| `you` | `—`（未定义） | `extraction.highlights.total_max_tokens` | `highlights` 模式下共享高亮池最大 token 预算（`integer`，`1024..8192`） | **是** | 否 |
| `you` | `—`（未定义） | `extraction.full_page.extraction_formats` | `full_page` 正文返回格式（`array<enum: "markdown" \| "html">`） | **是** | 否 |
| `anysearch` | `—`（未定义） | `params`（无 OpenAPI；据官方 `.md` 与 `/v1/sub-domains`） | 39 个垂直 `tag` 各自对应的动态能力参数对象（运行时经 `GET /v1/sub-domains` 发现；其余 6 个固定字段已全覆盖无漂移） | **是**（动态 Schema，当前需靠 `--extra-json` 透传） | 否 |
| `tinyfish` | `--domain_type` | `domain_type`（query） | 检索类型：常规网页、新闻或学术论文 | 否 | **是**（CLI 仅 `news\|research_paper`；遗漏上游默认枚举值 `web`） |
| `tinyfish` | `--recency_minutes` | `recency_minutes`（query） | 仅返回过去 N 分钟内发布的结果（`1..5256000`） | 否 | **是**（CLI 仅校验 `>=1`；遗漏上游上限 `5256000`） |
| `tinyfish` | `—`（未定义） | `pub_year_min`（query） | 学术论文最早发表年份（`integer`，`0..9999`，仅 `domain_type=research_paper`） | **是** | 否 |
| `tinyfish` | `—`（未定义） | `pub_year_max`（query） | 学术论文最晚发表年份（`integer`，`0..9999`，仅 `domain_type=research_paper`） | **是** | 否 |
| `tinyfish` | `—`（未定义） | `include_thumbnail`（query） | 结果是否附带缩略图 `thumbnail_url`（字符串枚举 `"true"\|"false"`） | **是** | 否 |
| `tinyfish` | `—`（未定义） | `fetch`（query） | JSON 编码的顺带抓页配置字符串（`string`，≤256 字符） | **是** | 否 |
| `linkup` | `--includeImages` | `includeImages` | 是否在搜索结果中包含图片 | 否 | **是（规格瑕疵）**（CLI 为 `bool`；上游 OpenAPI 异常建模为 `boolean\|string`，实测传布尔兼容） |
| `linkup` | `—`（未定义） | `maxTokensPerSnippet` | 单条摘要最大近似 token 预算（`integer`，`≥1`） | **是** | 否 |
| `linkup` | `—`（未定义） | `tune.rules` | Beta 内联域名/路径加权降权规则数组（`array<object>`，最多 1000 条，不能与 `includeDomains` 同用） | **是**（复杂对象数组，建议走 `--extra-json`） | 否 |
| `linkup` | `—`（未定义） | `structuredOutputSchema` | `outputType=structured` 时的响应 JSON Schema | **是**（不建议暴露，与 Platypus 锁定的 `outputType=searchResults` 冲突） | 否 |
| `linkup` | `—`（未定义） | `includeInlineCitations` | `outputType=sourcedAnswer` 时内联引用开关（`bool\|string`） | **是**（不建议暴露，同上） | 否 |
| `linkup` | `—`（未定义） | `includeSources` | `outputType=structured` 时是否附带来源（会改变响应结构） | **是**（不建议暴露，同上） | 否 |
| `linkup` | `—`（未定义） | `x-linkup-cache`（header） | 缓存控制请求头（⚠️ 上游 OpenAPI 误标 `required: true`） | **是**（不建议暴露，规格误标） | 否 |
| `parallel_free` | `—`（未定义） | `session_id`（MCP `web_search` tool args） | 跨多轮检索关联上下文的会话 ID（`string\|null`，≤1000 字符；`objective`/`client_model` 已对齐无漂移） | **是** | 否 |
| `bing_web` | `--mkt` / `--setlang` / `--cc` | `—`（无公开 OpenAPI，直连网页 HTML） | 市场区域、界面语言、国家代码等经验性查询参数 | 无法判定（无公开规格） | 无法判定（无公开规格） |
| `quark` | `--page`（仅 TS 注册，Rust 未注册） | `—`（无公开 OpenAPI，直连移动端 HTML 卡片） | 分页页码（`1..10`） | 无法判定（无公开规格；且 Rust 注册表暂未启用） | 无法判定（无公开规格） |
| `zhihu` | `—`（Z 档占位，`OPTIONS` 为空） | `—`（无公开 OpenAPI，`developer.zhihu.com` 为 SPA 文档） | 知乎直答专属参数（当前未接入主执行流） | **是**（专属参数尚未接入，且无公开规格可自动比对） | 无法判定（无公开规格） |
| `doubao` | `—`（Z 档占位，`OPTIONS` 为空） | `—`（无公开免登录 OpenAPI，租户控制台私有文档） | 豆包 Global Search 专属参数（当前未接入主执行流） | **是**（专属参数尚未接入，且无公开规格可自动比对） | 无法判定（无公开规格） |

---

## 二、按渠道汇总统计与修复优先级速览

| 渠道 | 档位 | 规格来源 | 实质漂移项（需优先修正/对齐） | 缺失项（活跃可考虑补齐） | 缺失项（已弃用 / 不建议暴露 / Header / 复杂对象） | 建议优先级 |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| `exa` | A | OpenAPI 3.1.0 | **8**（`useAutoprompt` 已删、`livecrawl` 路径/弃用、`type`/`category`/`contents.summary` 漂移、3 项多态仅适配单态） | 10（含 `contents.maxAgeHours`/`snapshotAsOf`/`objective`/`additionalQueries` 等） | 8（5 组 `deprecated` + `stream` + `outputSchema`/`decisions`） | **P0** |
| `you` | B | OpenAPI 3.1.0 | **2**（`extraction.extraction_mode` `full`→`full_page` 真实 Bug；国家/语言未验枚举） | 9（`boost_domains`/`strict_operators`/`knowledge.*`/`extraction.*` 等） | 0 | **P0** |
| `tavily` | B | OpenAPI 3.0.3 | **4**（`days` 已删、`search_depth` 缺两档、`include_raw_content` 缺格式枚举、`country` 未验枚举） | 14（`chunks_per_source`/`include_answer`/`include_domains_mode`/`language` 等） | 0 | **P0** |
| `keenable` | A | OpenAPI 3.0.3 | **2**（`safety_mode` 将于 2027-03-01 停用、`objective` 限长 5000 vs 1000） | 2（`moderation`、`client_model`） | 3（`enable_wizards` 弃用 + 2 组 Header） | **P0** |
| `tinyfish` | B | OpenAPI 3.0.0 | **2**（`domain_type` 缺 `web`、`recency_minutes` 缺上限 `5256000`） | 4（`pub_year_min`/`pub_year_max`/`include_thumbnail`/`fetch`） | 0 | **P1** |
| `brave` | B | OpenAPI 3.1.0 | **3**（`result_filter` 有意收窄、`country` 误拒 `ALL`、语言未验枚举） | 9（`spellcheck`/`units`/`goggles`/`extra_snippets`/`operators` 等） | 3（`goggles_id` 弃用 + 2 组 12 个 Header） | **P1** |
| `parallel` | A | OpenAPI 3.1.0 | **0** | 9（4 顶层 + 5 个被粗保护阻断的 `advanced_settings` 子项） | 1（`excerpt_settings` 弃用） | **P1** |
| `perplexity` | A | OpenAPI 3.1.0 | **0** | 5（`max_tokens_per_page`/`latitude`/`longitude`/`display_server_time`/`snapshot_as_of`） | 0 | **P1** |
| `linkup` | B | OpenAPI 3.1.0 | **1**（`includeImages` 上游规格多态瑕疵，实测兼容） | 1（`maxTokensPerSnippet`） | 5（`tune.rules` 复杂数组 + 3 个模式冲突字段 + 误标必填 Header） | **P2** |
| `parallel_free` | C | MCP Schema | **0** | 1（`session_id`） | 0 | **P2** |
| `epochal` | A | 文档 + Rust SDK | **1**（`location` 仅支持国家码，缺坐标对象形态） | 0（其余 10 字段已全覆盖） | 0 | **P2** |
| `anysearch` | B | 官方文档 | **0** | 0（固定字段全覆盖） | 1（动态垂直 `params` 走 `--extra-json`） | **P2** |
| `bing_web` / `quark` | C | 无公开规格 | 无法判定 | 无法判定（注：`quark` 仅 TS 注册、Rust 未注册） | — | 保持手写 |
| `zhihu` / `doubao` | Z | 无公开规格 | 无法判定 | 专属参数尚未接入主执行流（占位） | — | 待单独设计 |
