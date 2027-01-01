<!--
doc-meta
类别: 方案与调研/方案评估与选型
原始路径: ~/platypus-bench/report-struct-eval.md
日期: 2026-12-28
方案相关性: 两方案共用（Rust 渠道适配器目录结构与 OpenAPI 代码生成结构评估）
-->
# Platypus 渠道适配器代码结构优化评估报告

> 评估对象：将 `rust/src/providers/` 下每个渠道适配器从单文件（`<provider>.rs`）拆分为目录模块，包含 `client.rs`（上游原生参数对接）、`adapter.rs`（协议解析与 DTO 映射）、`return.rs`（结果处理与封装标准响应 DTO / 进入 RRF 阶段的 DTO）。
>
> 评估维度：现有 Rust 代码结构、OpenAPI 代码生成可行性、`quark`/`zhihu`/`doubao` 特殊渠道适配、利弊权衡、迁移成本、是否过度拆分，以及最终结论与推荐形态。

---

## 一、核心结论（TL;DR）

1. **结论：不推荐全量一刀切拆分。** 将全部 16 个渠道强制拆为 `client.rs` + `adapter.rs` + `return.rs` 属于**明显的过度拆分（Over-engineering）**，投入产出比为负，且存在三处与现有 Rust 架构的直接冲突。
2. **三大硬伤**：
   - **语言层冲突**：`return` 是 Rust 严格保留关键字，文件命名为 `return.rs` 必须使用 `mod r#return;` 原始标识符，违背 Rust 工程习惯。
   - **职责边界错位**：当前进入 RRF 阶段的 `VoteVO` 构造、URL 安全校验、不可见字符清洗、交集后筛（`reject_row`）、单渠道去重（`canonical_url`）和 `Stats` 统计守恒全部集中收口在 `rust/src/search/executor.rs`。若将“封装进入 RRF 的 DTO”下放至各渠道 `return.rs`，会破坏全局不变量或退化为 20–35 行的空壳薄封装。
   - **体量极度失衡**：11 家标准商业 JSON API 渠道单文件仅 212–337 行（剔除静态 `OPTIONS` 声明后有效逻辑仅 100–170 行），强制拆为 4 文件目录（`mod.rs` + 3 子文件）会让文件数从 16 膨胀至 64+，制造大量 20–35 行的碎片文件。
3. **推荐形态：按复杂度分层演进（Hybrid 混合结构）**：
   - **11 家标准 JSON API 渠道**：保持单文件，并抽离 `helpers.rs` 公共构建模板以进一步瘦身；
   - **3 家重协议/重解析渠道（`bing_web` / `parallel_free` / 若保留的 `quark`）**：升级为目录模块，但按**真实复杂度**拆分为 `mod.rs` + `parser.rs` / `anti_bot.rs` / `mcp.rs`，而非机械套用 `client/adapter/return`；
   - **2 家 Z 档原生专属渠道（`zhihu` / `doubao`）**：在 trait 层与统一搜索 `WebAdapter` 解耦（拆出独立 `NativeProvider` 路径），目录内采用 `client.rs` + `mod.rs` 承载原生参数直连与原生响应，不强行塞入 RRF 管线；
   - **OpenAPI 代码生成**：不建议全量引入，仅可对少数规范稳定的商业 API 作为离线 schema 校验或局部类型辅助。

---

## 二、现有 Rust 代码结构实测盘点

通过对 `rust/src/providers/` 与 `rust/src/search/` 的实测统计，16 个渠道模块呈现明显的**三极分化**：

| 分类 | 渠道（实测总行数） | 有效逻辑行数（去 `OPTIONS` 声明） | 上游对接（`build_request`） | 结果映射（`extract_rows` + `map_hit`） | 当前状态 |
| :--- | :--- | :---: | :---: | :---: | :--- |
| **A/B 档标准 JSON API（11 家）** | `linkup` (212), `anysearch` (223), `parallel` (247), `epochal` (251), `tinyfish` (276), `tavily` (286), `you` (290), `perplexity` (299), `keenable` (306), `exa` (318), `brave` (337) | ~100–170 行 | ~20–26 行 | ~20–55 行（7 家直接复用 `extract_results_array`） | 稳定运行，接入统一 DTO 与 RRF |
| **C 档非标准协议（3 家）** | `quark` (546), `parallel_free` (570), `bing_web` (880) | ~480–800 行 | ~30–40 行 | HTML 解析/反爬或 SSE 流式占 75%–85% | `parallel_free`/`bing_web` 在线；**`quark` 已从 `registry.rs` 移除未注册，仅留源码与 `WebId::Quark`** |
| **Z 档专属特殊渠道（2 家）** | `zhihu` (96), `doubao` (96) | ~20 行（占位 stub） | 返回 `UNSUPPORTED_REASON` | 返回 `UNSUPPORTED_REASON` | 已注册为 `ProviderTier::Z` (`supports_unified_dto=false`)，暂未接入执行流 |

**关键架构特征**：
- **传输与治理集中化**：`rust/src/search/executor.rs`（570 行）统一负责 `reqwest::Client`（禁止重定向）、单渠道独立超时、非 200 状态码受限读取与脱敏摘要、原始响应落盘（`origin_payload`）、逐行 URL 安全校验、不可见字符清洗、`reject_row` 交集后筛、`canonical_url` 去重、`VoteVO` 生成以及 `Stats` 守恒。
- **动态参数融合**：`rust/src/search/schema.rs` + `patch.rs` 通过 `OptionSpec` 静态元数据与 `JsonObject`（`serde_json::Map<String, Value>`）实现单渠道专属参数校验、受保护路径拦截以及 `--extra-json` / `--extra-json-file` 逃生通道。
- **单二进制精简导向**：`rust/Cargo.toml` Release 配置启用了 `lto = true`、`codegen-units = 1`、`opt-level = "z"`、`strip = true`，明确追求低依赖与小体积产物。

---

## 三、提案方案（`client.rs` / `adapter.rs` / `return.rs`）利弊分析

### 3.1 潜在收益（Pros）

1. **原生客户端独立复用的可能性**：若 `client.rs` 封装上游原生强类型请求/响应 struct，未来当 Platypus 作为 Rust library 被外部服务调用，或为 `zhihu`/`doubao` 这类非统一 DTO 渠道提供原生调用能力时，调用方可直接复用 `client.rs`，无需绕道 `CommonDTO`。
2. **大文件职责隔离（仅对 3 家重协议渠道成立）**：`bing_web.rs`（880 行）、`parallel_free.rs`（570 行）、`quark.rs`（546 行）内部混杂了大量协议解析与反爬检测逻辑，拆分后单测粒度更细、代码导航更清晰。
3. **编译期字段类型安全**：相比当前全链路 `serde_json::Map<String, Value>`，强类型请求/响应 struct 能在编译期拦截部分字段名拼写错误。

### 3.2 显著弊端与架构冲突（Cons）

1. **对占主体（11/16）的商业 JSON API 构成严重过度拆分**
   - 以 `exa.rs`（318 行）和 `linkup.rs`（212 行）为例：`build_request` 仅 25 行，`extract_rows` 仅 6 行（一行调用 `extract_results_array`），`map_hit` 仅 15–30 行。
   - 拆成 `mod.rs` + `client.rs` + `adapter.rs` + `r#return.rs` 后，全项目渠道文件从 16 个暴增至 **64+ 个**，绝大多数 `client.rs` 和 `return.rs` 只有 20–40 行，充斥大量 `use super::...` 跨文件胶水代码，修改一个字段需要在 3–4 个文件间来回跳转。
2. **`return.rs` 存在命名与职责双重缺陷**
   - **命名缺陷**：`return` 是 Rust 关键字，无法直接 `mod return;`，必须写 `mod r#return;`。
   - **职责冲突**：进入 RRF 阶段的 `VoteVO` 并非简单的字段映射，而是强依赖 `executor.rs` 的 7 项全局不变量（URL 安全校验、`sanitize_hit_fields`、`reject_row` 后筛、`canonical_url` 去重、`all result URLs invalid` 整渠道失败判定、RRF 计分公式 `coefficient / (60 + source_rank)`、`Stats` 统计守恒）。把结果封装下放到各渠道 `return.rs`，要么导致 16 份重复逻辑与统计漂移，要么退化为毫无信息量的透传壳。
3. **与 `--extra-json` 逃生通道及 `OptionSpec` 体系存在设计张力**
   - Platypus 决策 D4 要求 `--extra-json` 能透传上游新增、尚未写入 schema 的任意合法字段，并由 `merge_provider_params` 对 `JsonObject` 做受保护路径与 GET 标量校验。
   - 若 `client.rs` 改为强类型 struct，则必须为每个请求 struct 额外挂载 `#[serde(flatten)] pub extra: JsonObject`，且要在 `JsonObject -> NativeRequest -> JSON` 之间多做一次反序列化与序列化转换——既增加运行期与维护期开销，又削弱了强类型本身的约束意义。
4. **削弱 `executor.rs` 统一传输安全治理的风险**
   - 若 `client.rs` 自行持有 HTTP 调用、错误解析或重试逻辑，极易绕过 `executor.rs` 对禁止重定向、非 200 受限读体（`origin_payload` 落盘）、凭据脱敏（`sanitize_secret_text`）以及 `http_status` 统计的统一管控。

---

## 四、OpenAPI 代码生成专项评估

| 评估维度 | 实际情况与影响 |
| :--- | :--- |
| **上游 Spec 覆盖度** | **覆盖残缺**：`bing_web`、`quark` 为网页 HTML 抓取无任何 API Spec；`parallel_free` 为 MCP JSON-RPC 2.0 over SSE 非 REST OpenAPI；`zhihu`/`doubao` 通常无公开标准 OpenAPI 3.x 文档。即便 11 家商业 API，部分仅提供 Markdown 文档（见 `references/providers.md`），或 OpenAPI Spec 与真实响应存在字段可空性、错误信封不一致的问题。 |
| **Rust 工具链现状** | `openapi-generator`（Java 生成器）产出的 Rust 代码冗长、依赖重，严重违背项目 `opt-level = "z"` 精简二进制目标；`progenitor` 对 OpenAPI 3.0 支持较好但对 3.1/复杂 `oneOf` 敏感，且强绑定自有 `Client` 包装，与 `executor.rs` 的安全 HTTP 治理（禁重定向、原始响应落盘、脱敏）难以融合。 |
| **双源维护成本** | CLI 专属参数校验与帮助（`--provider <id> --help`）强依赖 `OptionSpec`（中文 help、`pattern_hint`、`excludes` 互斥组、受保护路径），OpenAPI 无法替代这份元数据；强类型生成代码还会与 `--extra-json` 动态透传冲突。 |
| **结论** | **不推荐引入 OpenAPI Client 代码生成**。仅在未来某个商业渠道字段极其复杂且官方稳定维护干净 OpenAPI 3.0 Spec 时，可考虑用 `typify` 做**纯类型生成（types-only）**或在 CI 中做离线 Spec 变更检测（drift check），绝不将生成 client 耦合进核心执行流。 |

---

## 五、`quark` / `zhihu` / `doubao` 特殊渠道专项评估

### 5.1 `quark`（C 档，546 行，HTML + 内嵌 JSON 卡片 + 阿里系反爬检测）
- **现状核查**：`rust/src/providers/quark.rs` 实现完整，但**已在 `registry.rs` 的 `all_descriptors()` 中下线**（`tests/integration.rs` 明确断言 `find_web_provider(WebId::Quark).is_none()`），目前属于编译但不可达的“休眠代码”。
- **拆分适配度**：**极低**。`quark` 无 OpenAPI、无复杂请求参数（GET `/s?q=...&page=...`），其 `build_request` 仅 33 行、`map_hit` 仅 14 行，真正占 80% 篇幅的是 **HTML DOM 遍历、`<script type="application/json">` 卡片提取与 baxia/punish 脚本反爬识别**。套用 `client/adapter/return` 三分法完全切不到痛点，反而留下一个 450 行的巨型 `adapter.rs` 和两个 15–30 行的空壳文件。
- **建议**：若确认长期下线，应从默认编译中移除（或挂到 Cargo `feature = "quark"` 后）；若保留，应与 `bing_web` 一致，按 `mod.rs` + `parser.rs`（含反爬检测）拆分。

### 5.2 `zhihu` & `doubao`（Z 档，各 96 行，`supports_unified_dto = false`）
- **现状核查**：两家在 `registry.rs` 注册为 `ProviderTier::Z`，`options.rs` 已拦截其使用统一 DTO 标志（`--search`/`--limit`/域名/日期），但目前两家适配器仍是 96 行占位 stub，所有 `WebAdapter` 方法均返回错误。
- **拆分适配度**：**部分契合 `client.rs`，但与 `adapter.rs`/`return.rs` 根本冲突**。
  - 这两家渠道**天生需要独立的 `client.rs`**（用上游原生参数发请求，返回原生或渠道专属响应 DTO）；
  - 但它们**不支持统一搜索 DTO，也不进入 RRF 融合阶段**，强行保留 `WebAdapter` trait 并拆出 `adapter.rs` + `return.rs`（RRF DTO）是典型的伪抽象。
- **建议**：在架构层将 `WebAdapter`（统一搜索）与 `NativeProvider`（原生专属渠道）拆分为两种 trait 或枚举分发，让 `zhihu/` 和 `doubao/` 只实现 `client.rs`（原生调用）+ `mod.rs`（专属 CLI/JSON 参数入口与原生输出封装），彻底摆脱无意义的 6 个报错 stub 方法。

---

## 六、迁移成本与维护成本评估

| 维度 | 方案 A：全量目录化（`client`/`adapter`/`r#return`） | 方案 B：混合分层演进（推荐） |
| :--- | :--- | :--- |
| **一次性改造量** | **高**：16 渠道 → 64+ 文件，改动 ~5,000 行；若叠加原生强类型 struct + 重构 `executor.rs` + 测试适配，约 **5–8 人日**（若加 OpenAPI 生成管道增至 **8–12 人日**）。 | **低**：仅拆分 `bing_web` / `parallel_free`（2 个大文件）+ 抽离 `helpers.rs` 公共构建模板 + 为 Z 档拆分 `NativeProvider` trait，约 **1.5–3 人日**。 |
| **破坏性影响** | 改动 `executor.rs` 核心执行链与 `providers` 全部模块，需全面回归 1,000+ 行集成测试，存在统计守恒与 `--extra-json` 回归风险。 | 对外模块路径 `crate::providers::<name>` 保持 100% 兼容，不动 `executor.rs` 的 RRF 与过滤核心不变量，回归风险极低。 |
| **新增标准渠道边际成本** | 每次新增需建目录 + 写 4 个文件 + 维护内部 `pub(super)` DTO 契约，工作量 **2–3 倍**于现状。 | 新增标准 JSON 渠道仍为 **1 个 ~200 行文件 + `registry.rs` 1 行 + `WebId` 1 行**。 |
| **长期可读性** | 大量 20–35 行微文件分散上下文，排查单渠道问题需频繁跨文件跳转。 | 小渠道单文件一眼看全，大渠道按真实职责拆文件，心智负担最低。 |

---

## 七、推荐的目标代码形态

Rust 的模块系统天然支持「单文件 `foo.rs`」与「目录 `foo/mod.rs`」对外暴露**完全一致的模块路径**（`crate::providers::foo`），因此完全不需要为了“形式统一”而牺牲简洁性。建议采用以下**分层混合形态**：

```text
rust/src/providers/
├── mod.rs                # 区分 WebAdapter（统一搜索）与 NativeProvider（Z 档原生专属）
├── registry.rs           # 静态注册表与启动期自检
├── helpers.rs            # 补充通用 JSON POST/GET 请求构建辅助，进一步消除 11 家样板代码
│
├── # 1) 标准 JSON API 渠道（11 家，保持单文件，200-320 行）
├── exa.rs
├── keenable.rs
├── perplexity.rs
├── epochal.rs
├── parallel.rs
├── brave.rs
├── tavily.rs
├── you.rs
├── anysearch.rs
├── tinyfish.rs
├── linkup.rs
│
├── # 2) 重协议 / 重解析渠道（>450 行，按真实复杂度拆目录）
├── bing_web/
│   ├── mod.rs            # BingWebAdapter + OPTIONS + DESCRIPTOR
│   ├── parser.rs         # b_algo 提取、/ck/a Base64URL 解码、日期解析
│   └── anti_bot.rs       # DOM/文本挑战识别、空结果查询回显剥离
├── parallel_free/
│   ├── mod.rs            # ParallelFreeAdapter + OPTIONS + DESCRIPTOR
│   └── mcp.rs            # JSON-RPC 2.0 封包/解包、SseRpcMatcher 流式读取
│   # (注：quark 若确认下线则清理死代码；若保留则同 bing_web 拆为 quark/{mod.rs, parser.rs})
│
└── # 3) Z 档原生专属渠道（不走统一 DTO 与 RRF，独立原生客户端）
    ├── zhihu/
    │   ├── mod.rs        # NativeProvider 接入 + CLI 专属参数/输出封装
    │   └── client.rs     # 知乎直答上游原生强类型请求/响应与调用
    └── doubao/
        ├── mod.rs        # NativeProvider 接入 + CLI 专属参数/输出封装
        └── client.rs     # 豆包 Global Search 上游原生强类型请求/响应与调用
```

### 配套演进守则（4 条原则）
1. **目录化触发阈值**：仅当单渠道文件超过 **450 行**、或存在独立子协议/反爬引擎/原生非统一执行流时，才升级为目录模块；否则坚持单文件。
2. **严守 RRF 入口收口**：进入 RRF 阶段的 `VoteVO` 构造、清洗、后筛、去重与 `Stats` 守恒**继续由 `search/executor.rs` 唯一负责**，渠道侧只暴露 `extract_rows` + `map_hit`（绝不引入 `return.rs`）。
3. **不强绑 OpenAPI 代码生成**：维持 `OptionSpec` + `merge_provider_params` + `--extra-json` 机制的单一事实源；仅在确有需求时用 OpenAPI 做离线契约比对。
4. **明确 `quark` 生命周期**：当前 `quark.rs` 未注册但仍随主工程编译，建议尽快二选一——要么彻底删除（含 `WebId::Quark`），要么加 `#[cfg(feature = "quark")]` 隔离，避免成为维护盲区。
