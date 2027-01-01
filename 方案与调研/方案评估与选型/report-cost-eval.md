<!--
doc-meta
类别: 方案与调研/方案评估与选型
原始路径: ~/platypus-bench/report-cost-eval.md
日期: 2026-12-28
方案相关性: 方案1 vs 方案2 选型对比（成本/维护/ROI；报告中的方案2 = 现行方案2）
-->
# Platypus 参数架构工程成本与性价比评估报告：渠道级 CLI 参数（方案 1） vs 文档 + `--extra-json` + 通用 CLI 转 JSON 生成器（方案 2）

- **评估日期**：2026-12-28
- **代码基线**：Platypus Rust 主线（`/home/dev/platypus-work/platypus/rust/src/`，实测共 `11,635` 行 Rust 源码 + `1,006` 行集成测试，16 家渠道模块）
- **配套实证依据**：
  - 官方 OpenAPI 覆盖度调研：[report-openapi.md](file:///home/dev/platypus-bench/report-openapi.md)
  - 16 渠道参数缺失与漂移实测审计：[report-drift-filtered.md](file:///home/dev/platypus-bench/report-drift-filtered.md)
  - 运行期正确率 / 轮数 / Token 实测：[report-cli-vs-doc.md](file:///home/dev/platypus-bench/report-cli-vs-doc.md)、[report-cli-gen.md](file:///home/dev/platypus-bench/report-cli-gen.md)

---

## 一、核心结论（TL;DR）

> **结论：方案 2（标准 DTO + DTO 对齐官方文档 + `--extra-json` + 内置通用 CLI 参数转 JSON 生成器）的工程性价比全面、显著高于方案 1。**
>
> **四个量化硬结论**：
> 1. **Rust 代码量净减 ~1,370 行（约 -11.8%）**：拆除 16 家渠道中 63 个手写 `OptionSpec`（`1,132` 行）及 `schema.rs` 中的强类型参数解码/帮助生成逻辑（约 `320` 行），换入一个约 `60` 行的通用 CLI-to-JSON 转换器 + `15` 行 `patch.rs` 合并修复，代码更精简、单二进制体积更小。若坚持方案 1 并补齐当前已查出的 50+ 缺失/漂移字段，`OPTIONS` 代码将反膨至 **2,400–2,800 行**，维护负担翻倍。
> 2. **上游漂移修复成本下降 85%–95%**：实测 16 家渠道中已有 **9/11 家商业 API 提供免鉴权官方 OpenAPI + 1 家 MCP JSON Schema**，当前手写 CLI 已积压 **15+ 处漂移/弃用/真实 Bug**（如 `you.rs` 枚举写错 `full` 而非 `full_page`、`exa.rs` 残留已移除的 `--useAutoprompt`、`tavily.rs` 残留已移除的 `--days`）。方案 1 每次修漂移需「改 Rust + 改单测 + 重编译发版」；方案 2 只需跑一次离线脚本刷新 YAML 文档，**0 行 Rust 代码改动、0 次发版**。
> 3. **新增渠道研发成本降低约 45%–55%**：新增一家标准商业 JSON API 渠道，方案 1 需手写 `250–350` 行代码（含 `80–150` 行 `OPTIONS` + 帮助 + 校验单测，约 `0.5–1.0` 人日）；方案 2 仅需 `120–160` 行核心协议/DTO 映射 + 自动生成 YAML 文档（约 `0.25–0.4` 人日）。
> 4. **运行期效果与 Token 同样占优**：结合前序 90 题次实测，方案 2（配合 DTO 对齐 YAML 与 CLI 转 JSON 生成器，即前序报告中的“方案 3”）取得了 **100% 剔除漂移正确率（27/27）、0% 参数语法报错（0/154）**，在 A 档主力渠道上比方案 1 **少 29.9% 搜索轮数、省 28.4% 等效计费 Token**。唯一短板（短查询文档 Token 基线偏高）可通过「按需加载 L2 YAML」彻底化解。

---

## 二、现有 Rust 代码实测盘点与两方案代码量对比

### 1. 现有 Rust 代码库实测拆解（方案 1 现状）

通过对 `rust/src/` 全量扫描统计，当前 `11,635` 行源码中，与“方案 1 渠道级 CLI 参数体系”强绑定的代码分布如下：

| 模块 / 文件 | 实测行数 | 与方案 1 渠道级 CLI 强相关部分 | 备注 |
|---|---:|---:|---|
| **16 家渠道 `OPTIONS: &[OptionSpec]`** | 1,132 行 | **1,132 行**（占 16 渠道 `5,233` 行的 **21.6%**） | 共手写 63 个参数，平均每参数 `18.0` 行 Rust 样板代码（`exa` 149 行、`keenable` 138 行、`brave`/`tavily`/`perplexity`/`tinyfish` 各 104 行） |
| `search/schema.rs` | 426 行 | **~320 行** | `decode_scalar`、`decode_extension_args`、`format_provider_help`、`merge_provider_params` 中针对 `OptionSpec` 的枚举/正则/范围/互斥校验 |
| `search/types.rs` | 582 行 | **~55 行** | `OptionSpec`（14 个字段）、`OptionKind`（5 个枚举）及静态元数据定义 |
| `providers/*/plan()` 专属互斥校验 | 约 800 行（总 `plan()`） | **~45 行** | 仅极少数跨字段校验（如 `tavily --days` 仅限 `news`、`keenable --safety_mode` 与 `--disable_cards` 互斥、`perplexity --search_recency_filter` 与日期互斥） |
| `tests/integration.rs` | 1,006 行 | **~180 行** | `registry_and_help_invariants` 等测试对 `OPTIONS` 帮助格式与专属参数预检的断言 |
| **方案 1 专属参数子系统合计** | — | **~1,732 行**（含测试） | 另并行维护了 `search/patch.rs`（508 行）作为 `--extra-json` 逃生通道，形成**双轨维护** |

### 2. 两方案代码量直接对比（含“方案 1 补齐漂移”后的真实对比）

| 评估维度 | 方案 1（现状：仅 63 参数，严重漂移） | 方案 1（补齐 `report-drift-filtered.md` 中 ~55 个有效缺失参数） | 方案 2（DTO + 文档 + `extra-json` + 通用 CLI 转 JSON 生成器） |
|---|---:|---:|---:|
| **渠道 `OPTIONS` 声明代码** | 1,132 行（63 参） | **~2,200–2,600 行**（~120 参，且仍缺多态对象） | **0 行**（彻底移除） |
| **参数解码 / 生成器核心代码** | `schema.rs` 426 行 + `patch.rs` 508 行 = **934 行** | 需扩展 `OptionKind` 支持 `BoolOrObject`/`StrOrEnum` 等联合类型，增至 **~1,200 行** | 精简 `schema.rs`（保留受保护路径/合并约 100 行）+ `patch.rs`（523 行，含 `bool->object` 修复）+ **通用 CLI 转 JSON 生成器 ~60 行** = **~683 行** |
| **文档生成工具链（离线脚本）** | 0 行（全靠人工改 Rust 字符串） | 0 行（或需写半自动 Rust codegen + override 清单，~600 行） | **~150 行 Python/TS 离线脚本**（从 OpenAPI/MCP 自动抽取并做 DTO 字段替换，输出精简 YAML） |
| **Rust 核心源码净体量变化** | 基线 `11,635` 行 | **+1,300 ~ +1,700 行**（增至 ~13,100 行） | **-1,370 行**（降至 **~10,265 行**，精简 11.8%） |
| **单二进制体积影响** | 基线 `5.84 MB` | 增加静态字符串与正则表（+150–300 KB） | 减少 1,132 行静态元数据与帮助模板（-100–200 KB） |

> **关键洞察**：Platypus 目前本来就已经写了 `508` 行的 `search/patch.rs` 来做 `--extra-json` 的安全校验、受保护路径拦截、GET 标量校验和深度合并。**方案 1 实际上是在同时维护两套平行的参数管线（`schema.rs` + `patch.rs`），而方案 2 只是把两套管线收口成一套（`cli_to_json` → `patch.rs`），代码量不仅不增，反而大幅下降！**

---

## 三、开发复杂度对比

| 复杂度维度 | 方案 1（渠道级 CLI 参数 + `--provider help`） | 方案 2（DTO + 文档 + `extra-json` + CLI 转 JSON 生成器） | 胜出 |
|---|---|---|---|
| **类型系统表达力** | **高摩擦**：`OptionKind` 仅支持 5 种标量/数组，**无法表达上游高频出现的联合类型**（Exa `contents.highlights: bool\|object`、`userLocation: str\|object`；Tavily `include_answer: bool\|enum`；Epochal `location: str\|object`；AnySearch 39 个动态 `tag.params`），每次遇到都要么硬阉割能力、要么给 `OptionSpec` 打补丁 | **零摩擦**：通用生成器按 `--a.b.c val` 自动推断 `bool/int/float/array/object/string` 并生成 JSON，天然 100% 表达任意深层嵌套、联合类型和动态对象 | **方案 2 完胜** |
| **受保护路径与安全治理** | 需在 `OPTIONS` 和 `patch.rs` 两处同时保证不与公共 DTO 冲突 | **单一收口**：所有非 DTO 参数统一经 CLI-to-JSON 后走 `patch.rs` 的 `PROTECTED_PATHS` + `FORBIDDEN_FIELD_NAMES` 拦截（禁传 `api_key`/`headers`/`stream`/`url` 等） | **方案 2 胜** |
| **错误反馈与前置拦截** | **优势所在**：枚举拼错、数字越界、正则不符可在发 HTTP 请求前本地拦截并给出中文提示 | 仅做通用语法/受保护路径/禁传字段预检；上游枚举值拼错会发出一次 HTTP 请求并由上游返回 `400`（经 `origin_payload` 落盘回显） | **方案 1 胜**（但实测方案 2 语法错率为 **0/154**，大语言模型对照 YAML 几乎不拼错枚举） |
| **控费与响应解析保护** | 在 `OPTIONS` 和 `plan()` 中硬编码限制（如 Brave `result_filter` 锁死 `web\|news`、Linkup 锁 `outputType=searchResults`、Parallel 锁 `mode=fast`） | 仍需在 `plan()` 中保留 **~30 行极简安全护栏**（黑名单屏蔽会破坏 `extract_rows` 的字段如 `stream`/`outputType`，以及对 `Brave.result_filter` 做值校验），但无需维护整套 `OptionSpec` | **基本持平** |
| **文档一致性与模型心智** | CLI `--help` 极短（~330 tok），但经常与上游真实能力脱节 | 通过离线脚本把官方文档中已被标准 DTO 接管的字段直接改写为标准 DTO 标志（如 `numResults -> --limit`），模型看到的是**单份统一 CLI 文档**，无任何“为何与官方文档不一致”的困惑 | **方案 2 胜**（短查询需配合按需加载） |

---

## 四、三大全生命周期成本量化对比（16 渠道）

### 1. 16 渠道现有维护成本与上游漂移修复成本

根据 [report-openapi.md](file:///home/dev/platypus-bench/report-openapi.md) 与 [report-drift-filtered.md](file:///home/dev/platypus-bench/report-drift-filtered.md) 的实时核查结果，16 家渠道分为三类：
- **A 类（10 家有机器可读规格）**：9 家商业 API 有公开免鉴权 OpenAPI 3.0/3.1（`exa`、`keenable`、`perplexity`、`parallel`、`brave`、`tavily`、`you`、`tinyfish`、`linkup`）+ 1 家 MCP JSON Schema（`parallel_free`）。
- **B 类（2 家无 OpenAPI 但有清晰文档）**：`epochal`（Markdown + Rust SDK）、`anysearch`（动态 `/v1/sub-domains`）。
- **C 类（4 家网页抓取或封闭接口）**：`bing_web`、`quark`、`zhihu`、`doubao`。

**现状实测账单**：仅从最初编写到 2026-12-28，16 家渠道的手写 `OPTIONS` 就已积累了 **15+ 处明确漂移/弃用/真实 Bug**（含 `you` 的 `full` vs `full_page` 报错 Bug、`exa` 已移除的 `useAutoprompt` 和错位 `livecrawl`、`tavily` 已移除的 `days`、`keenable` 将在 2027-03-01 返回 400 的 `safety_mode`、`brave` 拒收合法值 `ALL`）以及 **50+ 个有效缺失字段**。

| 维护事件（按年化估算，16 渠道平均每季度约 4–6 家上游有参数迭代） | 方案 1（手写 Rust `OPTIONS`） | 方案 2（DTO 对齐 YAML + 通用生成器） | 成本降幅 |
|---|---|---|---|
| **一次性清理当前 15 处漂移 + 50 处缺失** | 改 10+ 个 `.rs` 文件、扩 `OptionKind`、改单测、全量回归：约 **3–5 人日** | 跑一次自动脚本刷新 10 家 YAML + 手工微调 2 家（`epochal`/`anysearch`）YAML：约 **0.5 人日** | **-85% ~ -90%** |
| **日常单次上游新增/变更参数修复** | 查上游文档 → 改 Rust `OPTIONS`（+ 若有 TS 版同步改 TS）→ 改测试 → `cargo build --release` → 发版：**1–4 小时 / 次** | A 类 10 家：CI/脚本自动拉取 OpenAPI 重生成 YAML（**0 行代码、0 编译、5 分钟内**）；B/C 类：改几行 YAML（**15 分钟**） | **-90% ~ -95%** |
| **年度 16 渠道持续漂移维护总投入（按 20 次上游变动/年）** | **~5–10 人日 / 年**（且实际往往因懒得发版导致长期带病运行） | **~0.5–1 人日 / 年**（CI 每周定时 diff OpenAPI 自动提 PR 刷新 YAML） | **-90%** |

### 2. 新增 1 家渠道的边际成本对比

假设新增 1 家标准商业 JSON 搜索 API 渠道（类似 `tavily`/`keenable`/`perplexity`）：

| 开发步骤 | 方案 1 耗时与代码量 | 方案 2 耗时与代码量 |
|---|---|---|
| 1. 注册枚举与元数据（`WebId`、`registry.rs`、`capabilities`） | ~25 行（15 分钟） | ~25 行（15 分钟） |
| 2. 核心协议适配（`PROTECTED_PATHS`、`defaults`、`build_request`、`extract_rows`、`map_hit`） | ~110–140 行（1.5–2 小时） | ~110–140 行（1.5–2 小时） |
| 3. 渠道专属参数定义、中文 Help、正则/枚举校验、互斥逻辑 | **~80–150 行 `OPTIONS` + 校验（2–4 小时）** | **0 行 Rust 代码**；把 OpenAPI URL 加入脚本配置自动生成 DTO 对齐 YAML（**10–15 分钟**） |
| 4. 专属参数单测与 `--help` 不变量测试 | ~50–80 行（1–1.5 小时） | 仅测 1 条通用透传 + 受保护路径拦截（~15 行，15 分钟） |
| **单渠道新增合计** | **~265–395 行 / 0.6–1.0 人日** | **~150–180 行 / 0.25–0.4 人日** |

> **新增渠道结论**：方案 2 将新增一家商业 API 渠道的边际研发工作量直接砍半（**-50% ~ -60%**），且对于 Z 档原生专属渠道（如 `zhihu`/`doubao`）或动态参数渠道（如 `anysearch`），方案 2 更是唯一不陷入 `OptionSpec` 泥潭的解。

---

## 五、结合运行期 Token 成本的综合 ROI 评估

工程选型不能只看研发人日，还必须把**运行期 LLM Token 消耗与任务成功率**算进总账。综合前序 [report-cli-vs-doc.md](file:///home/dev/platypus-bench/report-cli-vs-doc.md) 与 [report-cli-gen.md](file:///home/dev/platypus-bench/report-cli-gen.md) 的 90 题次实测：

| 综合维度 | 方案 1（手写 CLI 参数） | 纯手写 `--extra-json`（旧方案 2） | 方案 2 完整态（DTO 对齐 YAML + CLI 转 JSON 生成器） |
|---|---|---|---|
| **研发 & 年化维护成本** | 高（`+1,370` 行 Rust，`5–10` 人日/年） | 低（但缺生成器） | **最低（`-1,370` 行 Rust，`0.5–1` 人日/年）** |
| **实测正确率（剔除 DS17 漂移）** | 96.3% (26/27) | 96.3% (26/27) | **100% (27/27)** |
| **参数语法 / 预检错误率** | 1.4% (3/214) | 2.7% (4/147，嵌套合并报错) | **0.0% (0/154)** |
| **A 档多轮实测等效计费 Token** | 1,029k | 956k | **737k（较方案 1 省 28.4%）** |
| **单次短查询（1–2 轮）静态 Token** | **~330 tok（占优）** | ~1,100–3,400 tok | ~1,200–3,600 tok（**可通过按需加载 L2 文档消除**） |

### 唯一短板的破解：双层文档（L1 极简速查 + L2 按需读取）
方案 2 唯一的成本劣势是「每次开对话都把 4–13 KB 的 YAML 文档全量塞进上下文」。但在 Agent Skill 架构下，这个短板**极易低成本化解**：
- **L1（始终常驻 / `--provider <id> --help` 输出，~150–250 tok）**：只列标准 DTO 标志 + 该渠道 2–4 个最高频常用上游标志（例如 Exa 提 `--objective`/`--type`，Tavily 提 `--search_depth`/`--chunks_per_source`/`--include_domains_mode`），外加一句“完整上游参数见 `references/provider-cli/<id>.yaml`，直接以 `--参数名 值` 传入”。
- **L2（按需读取）**：90% 的简单搜索直接用 L1 零额外 Token 完成；遇到复杂多跳、精确过滤或高级特性需求时，Agent 按需 `read_file` 对应渠道的 DTO 对齐 YAML，直接用 CLI 标志调用，由内置生成器无感转为 `--extra-json`。

---

## 六、最终结论与分阶段改造建议

### 最终选型结论
> **方案 2（标准 DTO + DTO 对齐精简 YAML 文档 + `--extra-json` + 内置通用 CLI 参数转 JSON 生成器）性价比完胜方案 1。**
> 它以 **不到 2 人日的一次性改造投入**，同时换回：
> - Rust 核心源码 **净减 ~1,370 行（-11.8%）**；
> - 16 渠道年化漂移维护成本 **降低 ~90%**；
> - 新增渠道边际成本 **降低 ~50%**；
> - 运行期复杂任务 **零语法报错、更高正确率、A 档省 28% Token**。

### 推荐落地路线（总投入约 1.5–2.0 人日）

1. **第 1 步（0.5 人日）：在 Rust 中内置通用 CLI-to-JSON 生成器并修复 `patch.rs`**
   - 在 `search/options.rs` / `search/schema.rs` 中新增 ~60 行通用解析函数：单渠道模式下，将标准 DTO 以外的所有 `--key val` / `--a.b.c val` 自动推断类型（`bool`/`int`/`float`/`array`/`object`/`string`）并组装为 `JsonObject`，统一走 `patch.rs::apply_patch`（复用受保护路径与安全字段黑名单校验）。
   - 修复 `patch.rs::merge_object_into` 中“禁止对象覆盖默认布尔值”的限制（允许 `bool -> object` 升级，保留 `object -> non-object` 拦截），彻底解决 `exa` 的 `contents.highlights` 冲突。
2. **第 2 步（0.5 人日）：编写 ~150 行离线文档生成脚本，产出 16 渠道 DTO 对齐 YAML**
   - 对 9 家 OpenAPI 渠道 + `parallel_free`（MCP Schema）自动拉取并生成 `references/provider-cli/<id>.yaml`（自动剔除 `deprecated` 与四类非搜索抓取字段，并将 `PROTECTED_PATHS` 改写为标准 DTO 标志映射说明）；其余 6 家（`epochal`/`anysearch`/`bing_web`/`quark`/`zhihu`/`doubao`）用同格式手工维护精简 YAML。
3. **第 3 步（0.5–1.0 人日）：清理 1,132 行 `OPTIONS` 样板代码与精简 `--provider <id> --help`**
   - 移除各渠道 `static OPTIONS: &[OptionSpec]`，仅在 `plan()` 中保留必要的响应结构/控费护栏（如 `brave.result_filter` 限 `web|news`、`linkup.outputType` 锁定 `searchResults`、`parallel.mode` 默认 `fast`）；
   - `--provider <id> --help` 改为输出 L1 极简速查（分档、受保护路径、默认控费行为、3–4 个推荐常用标志 + L2 YAML 路径），同步更新集成测试。
