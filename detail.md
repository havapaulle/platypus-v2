# Platypus 架构与决策金标准（v2）

**最后更新：2026-12-26（优化 2：按查询语言切分 RRF 权重 + 优化 5：强制轻量化不可见 Unicode 清洗 + 优化 7：全渠道可配置 `PLATYPUS_<PROVIDER>_BASE_URL`）**

本文档是 Platypus 项目的架构金标准与代码结构说明，与 `source-code/src/` 及构建产物 `scripts/platypus.js` 严格同步。

---

## 1. 决策金标准（D1–D6）

| 编号 | 决策 | v2 实施标准 |
|---|---|---|
| **D1** | 强制 `--provider` | `--provider` 必填（单渠道 `--provider exa` / 多渠道逗号 `--provider exa,you` / 全渠道 `--provider all`）。省略直接 `PreflightError` 写 stderr 退出 1，零请求。彻底移除优先级降级模式与 `PLATYPUS_PRIORITY`。 |
| **D2** | 全部闭区间日期 | `--after A`（含 A）、`--before B`（含 B）、`--between S,E`（含 S 与 E，允许 `S=E`）。旧开区间语义彻底废弃。禁止 `--between` 与 `--after`/`--before` 混写。排他上游（Perplexity `B'=U+1`、Tavily `A'=L-1, B'=U+1`）按需派生，溢出在单家预检报错、多渠道跳过并记 `date_range_unrepresentable`。 |
| **D3** | 彻底清理不留兼容 | 14 家网页渠道（A/B/C 三档）全部统一归口 `--provider`，移除旧 `search <web_provider>` 原生命令；`zhihu`、`doubao` 已移出主程序并拆至独立工具目录独立交付，不随主 skill 发布，也不进 `list` 与 `all`（不引入 Z 档回流主程序）。 |
| **D4** | 专属参数 CLI→JSON 融合层 | 统一入口单渠道使用 `--<field>[.<leaf>]` 语法（去掉渠道前缀，字段名即上游路径），按渠道 `OptionSpec` schema 严格类型解码（不从字符串猜类型，纯数字文本保字符串），支持嵌套叶子合并与重复数组传参。禁止覆盖公共交集生成的受保护路径；旧 `--<provider>.<field>` 前缀不再接受。逗号多渠道与 `all` 只收公共交集与全局控制，携带任何专属参数整批预检失败。单渠道另有 JSON 补丁 `--extra-json` / `--extra-json-file` 作非常规逃生通道。`--provider <渠道> --help` 由 schema 自动生成。 |
| **D5** | 统一响应 JSON v2（三态） | `schema_version: 2`，字段含 `mode`、`ok`、`successful_providers`、`failures[]`、`skipped[]`、`providers`、`limit`、`unique_candidates`、`results[]`、`shortfall`、`shortfall_reason`、`ai`、`ai_error_log`、`provider_origin_response_file_path`。移除 `used_provider` 与 `not_needed`。stdout 中非 200 错误摘要严格脱敏不回显正文；原始响应（成功 JSON/MCP 及失败渠道错误体）按单文件上限（默认 2 MiB，`PLATYPUS_ORIGIN_RESPONSE_MAX_BYTES` 可配）落盘至 `$TMPDIR/platypus/origin-responses/<uuid>/<provider>.json`，跳过渠道与成功 HTML 渠道不写文件。 |
| **D6** | 强制轻量清洗 + RRF 后 AI 清洗与错误日志 | **强制轻量化不可见 Unicode 清洗**（始终启用，发生在 AI 清洗之前）：在 `mapHit` 后、`truncateSnippet` 与 `--title_contains` 匹配前对 `title` 和 `snippet` 强制清除 `U+202A–U+202E`、`U+2066–U+2069`、`U+E0000–U+E007F`、`U+200B`、`U+2060`、`U+FEFF`、`U+00AD` 及 C0/C1 控制符（保留 `\t`/`\n`/`\r`）；明确保留 `U+200C`（ZWNJ）、`U+200D`（ZWJ）、`U+200E`/`U+200F`（LRM/RLM）与 `U+FE0F`（VS16），确保 AI 清洗长度校验以清洗后 `snippet` 为一致基准。**AI 清洗**在 RRF 之后，用户消息仅向模型发送最终非空 `results[].snippet` JSON 字符串数组（不发搜索词、`rank`、分数或渠道），靠数组顺序在本地一一对应；严格校验条数一致、纯字符串（拒绝对象/多余字段）、非空、长度不超原文且不新增或篡改链接目标，不改变排序、不覆盖原 `snippet`，成功附加 `cleaned_snippet`（`ai.status="ok"`, `ai_error_log=null`）。失败回退原结果（搜索成功仍退出 0），将脱敏错误写入 `$TMPDIR/platypus/ai-errors-log-<uuid>.txt`（目录不存在则创建；I/O 不可写时返回 `ai_error_log=null` 且不丢失搜索结果），每条格式 `时间戳 : 渠道 : 脱敏后的上游原始错误内容`（渠道填 `ai-clean(<model>)` 或 `ai-clean`）。 |

---

## 2. 渠道矩阵（14 家网页渠道，分 A/B/C 三档）

- **A 档（需 Key 高质量，5 家）**：主力级商业搜索 API，默认 RRF 系数 `1.5`。
- **B 档（需 Key 高性价比，6 家）**：成本友好/额度充裕的商业搜索 API，默认 RRF 系数 `1.0` / `0.8` / `0.5`。
- **C 档（免费兜底免 Key，3 家）**：无需配置 API Key 即可开箱使用；`--provider all` 包含 A+B+C 全部 14 家（`parallel` 与 `parallel_free` 为独立渠道分别计票）。遇反爬/验证码如实报 `failure`（`upstream_error`），不做绕过。
- `list` 命令输出全部 14 家的结构化 JSON 数组，每项含 `name`、`tier`、`tier_label`、`free`、`configured`、`required_config`、`default_rrf_coefficient`、`dates_support`、`summary`、`platypus_provider_description`（介绍优劣、性价比、是否免费，辅助 AI 选渠道）。
- **全渠道可配置上游根地址（优化 7）**：全部 14 家网页渠道（A/B/C 三档）均取消硬编码上游地址，统一采用可选 `PLATYPUS_<PROVIDER>_BASE_URL`（前缀语义，去尾斜杠后拼接每家固定后缀；默认官方地址），程序内保持完全无状态不做多 Key 调度（多 Key/限流/熔断由外部网关承担）。统一经 `endpointUrl()` 校验：仅允许 `http`/`https`、拒绝含 `user:pass` 内联凭据的 URL、非法 URL 在发包前报 `request_error` 且不回显输入值。每家固定后缀：`exa`/`perplexity`/`bing_web`/`tavily` 为 `/search`，`keenable`/`epochal`/`parallel`/`you`/`anysearch`/`linkup` 为 `/v1/search`，`brave` 为 `/res/v1/web/search`，`tinyfish` 为 `/`，`parallel_free` 为 `/mcp`，`quark` 为 `/s`。

| 渠道 | 分档 | 需 Key | 默认 RRF 系数 | 传输 / 响应 | 日期策略 | 域名下推 |
|---|---|---|---|---|---|---|
| `exa` | A 档 | 是 | 1.5 | POST / JSON | `startPublishedDate`/`endPublishedDate` (UTC ms) | 单域 `includeDomains` |
| `keenable` | A 档 | 是 | 1.5 | POST / JSON | `published_after`/`published_before` | 单域 `site` + `exclude_domains` |
| `perplexity` | A 档 | 是 | 1.5 | POST / JSON | `search_after_date_filter=L`, `search_before_date_filter=U+1` (MM/DD/YYYY) | `search_domain_filter` |
| `epochal` | A 档 | 是 | 1.5 | POST / JSON | `published_after`/`published_before` (UTC s) | `domains`（剔除被排除覆盖者）+ `exclude_domains` |
| `parallel` | A 档 | 是 | 1.5 | POST / JSON | 下推 `after_date=L`；有 `U` 时本地 `calendarDay` 复核 `[L,U]` | `source_policy.include_domains`（支持 `site_path`）+ `exclude_domains` |
| `brave` | B 档 | 是 | 1.0 | GET / JSON | `freshness=LtoU`（缺 L 补 `1970-01-01`，缺 U 补今天 UTC） | `q` 追加 `site:`（总长 ≤400） |
| `tavily` | B 档 | 是 | 1.0 | POST / JSON | `start_date=L-1`, `end_date=U+1`, `filter_by_published_date=true` | `include_domains` |
| `you` | B 档 | 是 | 0.8 | POST / JSON | 双边 `freshness=LtoU`；单边本地 `calendarDay` 复核 | `include_domains` / `exclude_domains` 互斥（同存只推包含） |
| `anysearch` | B 档 | 是 | 0.5 | POST / JSON | 本地 `utcDay` 复核 `[L,U]` | 本地过滤 |
| `tinyfish` | B 档 | 是 | 0.5 | GET / JSON | `after_date=L`, `before_date=U` | `include_domains`/`exclude_domains` CSV（合计 ≤1000） |
| `linkup` | B 档 | 是 | 0.5 | POST / JSON | `fromDate=L`, `toDate=U`（须 > `1970-01-01`）；同日仅传 `toDate` + 本地 `exactDay` | `includeDomains` + `excludeDomains` |
| `parallel_free` | C 档 | 否 | 0.8 | POST / MCP SSE·JSON | 本地 `calendarDay` 复核 `[L,U]` | `search_queries` 裸域 `site:`（1–3 域） |
| `bing_web` | C 档 | 否 | 0.5 | GET / HTML | 不支持（`dates: 'unsupported'`；单家预检报错，多渠道记 `date_not_supported`） | `q` 追加 `site:` / `-site:`（总长 ≤400） |
| `quark` | C 档 | 否 | 0.5 | GET / HTML 卡片 JSON | 本地 `utcDay` 复核 `[L,U]`（由卡片 `sourceProps.time` 正 Unix 秒解析，`1970-01-01T00:00:01Z` 至 `2100-01-01T00:00:00Z`） | 本地过滤 |

> 注：知乎、豆包已移出主程序，不随主 skill 发布，也不回流为 Z 档。

---

## 3. 分层架构与代码地图

```mermaid
flowchart LR
    CLI["CLI 解析层\nindex.ts + search/options.ts"] --> FUSE_ARGS["专属参数融合层\nsearch/schema.ts"]
    FUSE_ARGS --> REG["静态注册表 + 适配器层\nproviders/registry.ts + providers/*.ts\n(WebAdapter + Capabilities)"]
    REG --> EXEC["并发执行 + 二次筛选层\nsearch/executor.ts + search/filter.ts + search/date.ts"]
    EXEC --> RRF["RRF 融合层\nsearch/fuse.ts\n(规范化 URL 去重 + 主机限额)"]
    RRF --> AI["AI 清洗层\nai/clean.ts + ai/failure.ts\n(片段投影 + 脱敏错误日志)"]
    AI --> DTO["统一响应 DTO v2\nsearch/run.ts + search/types.ts"]
```

核心源码清单（`source-code/src/`）：

- `index.ts`：CLI 入口、全局选项（`--env` / `--sanitized_by_ai` / `--prompt` / `--ai-timeout` / `--provider-timeout`）、`--help` / `--provider <name> --help` / `list` / 统一搜索路由；旧 `search <渠道>` 与 `--ai` 会给出迁移提示。
- `config.ts`：显式 `--env`（多文件后覆盖前，空值遮蔽环境）与 `process.env` 配置加载。
- `search/types.ts`：全量 DTO/VO 与 Java 式接口契约（`SearchRequestDTO`、`CommonDTO`、`DateWindowVO`、`DomainFilterVO`、`OptionSpec`、`Capabilities`、`ProviderPlan`、`WebAdapter`、`WebProviderDescriptor`、`ReadySearch`、`SearchService`、`UnifiedResponseDTO`）。
- `search/date.ts`：闭区间日期解析与 UTC 日历运算（`parseDateWindow`、`shiftDay`、`utcDay`、`calendarDay`）。
- `search/filter.ts`：强制轻量化不可见 Unicode 清洗（`stripUnsafeInvisible`、`sanitizeHitFields`，整合进 `display` 与 `truncateSnippet`）、域名规范化、站点路径、规范化去重 Key（`canonicalUrl`，去协议头与尾斜杠、不折 `www.` 与子域、保留非默认端口与路径大小写、非签名链接剥离扩展跟踪参数黑名单并按参数名稳定排序、签名链接豁免、去普通锚点留 `#/`/`#!`）与无协议头展示 URL（`formatDisplayUrl`）、逐行后筛（`rejectRow`）、统计守恒工具。
- `search/schema.ts`：专属参数 `--<field>[.<leaf>]` 严格类型解码、受保护路径冲突拦截、叶子级合并及 schema 帮助生成。
- `search/patch.ts`：单渠道 JSON 补丁 `--extra-json` / `--extra-json-file` 的严格解析、字段安全、受保护路径与 GET 标量限制。
- `search/options.ts`：统一搜索 CLI 解析为 `SearchRequestDTO`（强制 `--provider`、公共参数、专属 token 分组、按非空白 Unicode 码点 `≥51%` 阈值判定查询语言并解析 `PLATYPUS_RRF_COEFFICIENTS_ZH` / `PLATYPUS_RRF_COEFFICIENTS_EN` → `PLATYPUS_RRF_COEFFICIENTS` → 默认系数）。
- `search/executor.ts`：批次预检与 `ReadySearch` 工厂（本地构包异常捕获 `request_error`、独立超时、禁止重定向、支持 `json`/`text` 响应读取以承载 MCP SSE 与网页 HTML 渠道、stdout 非 200 摘要脱敏、受限采集成功/失败原始载荷供落盘）。
- `search/origin.ts`：原始响应临时文件落盘模块（`$TMPDIR/platypus/origin-responses/<uuid>/<provider>.json`、`0o700`/`0o600`+`wx`、不可见 Unicode 清洗、默认 2 MiB/`PLATYPUS_ORIGIN_RESPONSE_MAX_BYTES` 上限截断标记、24h TTL 惰性清理、I/O 失败静默降级）。
- `search/fuse.ts`：规范化 URL 聚票、单家原序 / 多家 RRF 计分、全局 `max_per_host` 限额及统计扣减。
- `search/run.ts`：`UnifiedSearchService` 编排并发执行、三态归并、RRF 融合与 AI 清洗，产出 `UnifiedResponseDTO`。
- `providers/registry.ts`：14 家网页渠道（A/B/C 三档）静态注册表（`WEB_DESCRIPTORS`、自动派生的 `WEB_PROVIDER_REGISTRY`、单点存在类型边界 `withWebProvider`、`formatProviderList`），启动期自检唯一性、分档合法性、描述非空、C 档零 `requiredConfig` 与正系数；新增网页渠道只需新建 `providers/<id>.ts` 并在 `providers/registry.ts` 注册，无需改动 `search/executor.ts`。
- `providers/*.ts`：各网页渠道 `WebProviderDescriptor` 实现（含新增 C 档 `parallel_free.ts`、`bing_web.ts`、`quark.ts`）与公共 `helpers.ts`（基于 WHATWG HTML5 解析器 `parse5` 的活动 DOM 遍历、文本清洗与 `acorn` 静态脚本 AST 识别，打包内联进单文件产物并附 LICENSE） / `safe-http.ts`。
- `ai/clean.ts`、`ai/links.ts`、`ai/failure.ts`、`ai/client/openai.ts`、`ai/client/sse.ts`：RRF 后片段清洗、基于 CommonMark/GFM 词法、HTML 标签/`srcset` 解析与双协议合成基准 WHATWG URL 的按上下文链接篡改校验、严格 JSON 校验、失败回退及 `$TMPDIR/platypus/ai-errors-log-<uuid>.txt` 脱敏日志写入。
- `search/search.test.ts`：v2 全契约测试套件。

---

## 4. 构建与验收标准

在 `source-code/` 执行：

```bash
npm run typecheck && npm run lint && npm test && npm run build
```

构建产物为单文件 CJS `scripts/platypus.js`（仅依赖 Node >= 22.21 内置模块，无第三方运行时依赖）。
