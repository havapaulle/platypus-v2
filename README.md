# Platypus 文档（doc 分支）· 版本无关资料索引

> 本目录是 Platypus 仓库 **`doc` 分支**的内容：只收录**版本无关**的资料——性能/效果测评方法与结果、上游文档、方案调研与对比。
> 不含任何密钥、凭据或 `.env` 内容。

## 1. 本分支定位与两条路线

**两条参数路线尚未最终拍板，本分支不站队**，只沉淀两方案共用的测评数据、上游资料与方案评估依据。

| 路线 | 定义 | 对应代码分支 |
|---|---|---|
| **方案1** | 最小集（标准 DTO / 公共交集参数）+ 各渠道专属 CLI 参数（严格 schema，未知参数拒绝；`--extra-json` 仅作非常规逃生口） | `rust` 分支（Rust 版；`lts` 为其 TS 基线） |
| **方案2** | 最小集 + 文档（DTO 对齐 YAML）+ extra cli 转 json（未注册的 `--foo` / `--a.b` 参数自动推断类型，走 `--extra-json` 安全管线） | `rust_v2` 分支 |

### 历史术语对照（阅读旧报告前必读）

“方案2”一词在历史报告中含义漂移过：

- `report-cli-vs-doc.md`：**S1 = 方案1**；**S2 = 标准 DTO + 上游 YAML + 手写 `--extra-json`**（旧手写形态，**不是**现行方案2）。
- `report-cli-gen.md`：方案1 / 方案2（旧手写 `--extra-json`）/ **方案3（DTO 对齐文档 + CLI 参数转 JSON 生成器）**；其“方案3” = **现行方案2**。
- `report-cost-eval.md`、`report-rust-v2.md`：直接称完整形态为“方案2” = **现行方案2**。
- `M1/M2` 是方案1 内部 DTO 用法对比；`优化1–8` / `opt1–8` 是 lts 功能优化编号；`A/B/C/Z 档` 是渠道分档——均与“方案1/2”无关。

## 2. 版本文档去向

**版本文档随代码分支维护，不在本分支**：

- `SKILL.md`、`detail.md`、`architecture.md`、`references/providers.md`、`references/ai-troubleshooting.md`、`references/provider-cli/*.yaml` 等，分别位于 `rust`（方案1）与 `rust_v2`（方案2）分支，内容与该分支代码一致。
- `lts` 分支为 TS 基线，不单独维护文档。
- 本分支的 `上游文档/渠道官方文档索引.md` 只列 16 个渠道的档位与官方文档 / OpenAPI URL，不含分支专用命令与参数清单。

## 3. 目录结构

```
doc/
├── README.md                              # 本文件（总索引）
├── 测试方法/
│   ├── README.md
│   ├── plan-freekey.md                    # 免 Key 渠道评测方法与计划
│   └── 评测数据集/
│       ├── README.md
│       ├── questions.json                 # 50 题题库（未改动）
│       └── answers.json                   # 50 题标准答案（未改动）
├── 测试结果_渠道测试/
│   ├── README.md
│   ├── results-pick.jsonl                 # 早期逐题渠道择优记录（未改动）
│   └── 历史渠道评测/                       # 13 份，来自 42ee070^（历史归档）
│       ├── README.md
│       ├── report-agy-quality.md
│       ├── report-agy-quality-2.md
│       ├── report-agy-quality-3.md
│       ├── report-agy-quality-existing.md
│       ├── report-astra-feasibility.md
│       ├── report-astra-feasibility-3.md
│       ├── report-astra-fields.md
│       ├── report-astra-time.md
│       ├── report-astra-2.md
│       ├── report-consolidated.md
│       ├── report-free-search-agy.md
│       ├── report-free-search-astra.md
│       └── report-free-search-subagent.md
├── 测试结果_不同方法效果测试/
│   ├── README.md
│   ├── report-dto-ab.md
│   ├── report-dto-retest.md
│   ├── report-cli-vs-doc.md
│   └── report-cli-gen.md
├── 上游文档/
│   ├── README.md
│   ├── 渠道官方文档索引.md                 # 新写（版本无关索引）
│   ├── report-openapi.md
│   ├── report-drift-table.md
│   ├── report-drift-filtered.md
│   └── 历史渠道API文档/                    # 22 份，来自 42ee070^（历史归档）
│       ├── README.md
│       ├── anysearch/{common,advanced}.md
│       ├── brave/{common,advanced}.md
│       ├── epochal/{common,advanced}.md
│       ├── exa/{common,advanced}.md
│       ├── keenable/{common,advanced}.md
│       ├── linkup/{common,advanced}.md
│       ├── parallel/{common,advanced}.md
│       ├── perplexity/{common,advanced}.md
│       ├── tavily/{common,advanced}.md
│       ├── tinyfish/{common,advanced}.md
│       └── you/{common,advanced}.md
└── 方案与调研/
    ├── README.md
    ├── 调研/
    │   ├── README.md
    │   └── report-competitors.md
    └── 方案评估与选型/
        ├── README.md
        ├── report-cost-eval.md
        ├── report-struct-eval.md
        ├── report-rewrite-lang.md
        ├── report-origin-file.md
        ├── report-origin-response.md
        └── report-astra.md                # 历史归档（来自 42ee070^）
```

## 4. 文件导航表

| 文件 | 类别 | 原始路径 | 日期 | 一句话性质 | 方案相关性 |
|---|---|---|---|---|---|
| `测试方法/plan-freekey.md` | 测试方法 | `~/platypus-bench/plan-freekey.md` | 2026-12-26 | 免 Key 搜索渠道接入验证计划书（15 候选、6 指标、硬红线） | 无（两方案共用） |
| `测试方法/评测数据集/questions.json` | 测试方法 / 评测数据集 | `~/platypus-bench/questions.json` | 2026-12-28 | 50 题评测题库（DeepSearchQA 25 + BrowseComp 25） | 无 |
| `测试方法/评测数据集/answers.json` | 测试方法 / 评测数据集 | `~/platypus-bench/answers.json` | 2026-12-28 | 50 题标准答案 | 无 |
| `测试结果_渠道测试/results-pick.jsonl` | 测试结果_渠道测试 | `~/platypus-bench/results-pick.jsonl` | 2026-12-26 | 早期逐题渠道择优记录（49 条 / 242 次搜索） | 无 |
| `测试结果_渠道测试/历史渠道评测/report-agy-quality.md` | 测试结果_渠道测试 / 历史渠道评测 | `42ee070^:docs/research/report-agy-quality.md` | 2026-12-25 | 四家新 API 质量评估：Parallel、TinyFish、LangSearch、Bright Data | 与方案无关（历史归档） |
| `测试结果_渠道测试/历史渠道评测/report-agy-quality-2.md` | 同上 | `42ee070^:docs/research/report-agy-quality-2.md` | 2026-12-25 | 两家新 API 质量评估：Epochal、Valyu | 与方案无关（历史归档） |
| `测试结果_渠道测试/历史渠道评测/report-agy-quality-3.md` | 同上 | `42ee070^:docs/research/report-agy-quality-3.md` | 2026-12-25 | 三家新 API 质量评估：Linkup、Firecrawl、You.com | 与方案无关（历史归档） |
| `测试结果_渠道测试/历史渠道评测/report-agy-quality-existing.md` | 同上 | `42ee070^:docs/research/report-agy-quality-existing.md` | 2026-12-25 | 已接入八家质量评估（含 Zhihu、Doubao） | 与方案无关（历史归档） |
| `测试结果_渠道测试/历史渠道评测/report-astra-feasibility.md` | 同上 | `42ee070^:docs/research/report-astra-feasibility.md` | 2026-12-25 | 新增渠道可行性调查（LangSearch 等） | 与方案无关（历史归档） |
| `测试结果_渠道测试/历史渠道评测/report-astra-feasibility-3.md` | 同上 | `42ee070^:docs/research/report-astra-feasibility-3.md` | 2026-12-25 | 新增渠道可行性调查：Linkup / Firecrawl / You.com | 与方案无关（历史归档） |
| `测试结果_渠道测试/历史渠道评测/report-astra-fields.md` | 同上 | `42ee070^:docs/research/report-astra-fields.md` | 2026-12-25 | 筛选交集：哪些条件能对每条结果兑现 | 与方案无关（历史归档） |
| `测试结果_渠道测试/历史渠道评测/report-astra-time.md` | 同上 | `42ee070^:docs/research/report-astra-time.md` | 2026-12-25 | 时间筛选复查：只留 `--after` 和 `--before` | 与方案无关（历史归档） |
| `测试结果_渠道测试/历史渠道评测/report-astra-2.md` | 同上 | `42ee070^:docs/research/report-astra-2.md` | 2026-12-25 | 二次筛选：统一输出约束，不承诺等价召回（六家实测） | 与方案无关（历史归档） |
| `测试结果_渠道测试/历史渠道评测/report-consolidated.md` | 同上 | `42ee070^:docs/research/report-consolidated.md` | 2026-12-25 | 搜索渠道评估汇总（17 家总表 + 逐家结论） | 与方案无关（历史归档） |
| `测试结果_渠道测试/历史渠道评测/report-free-search-agy.md` | 同上 | `42ee070^:docs/research/report-free-search-agy.md` | 2026-12-25 | 免费额度 Web 搜索 API 调研（agy） | 与方案无关（历史归档） |
| `测试结果_渠道测试/历史渠道评测/report-free-search-astra.md` | 同上 | `42ee070^:docs/research/report-free-search-astra.md` | 2026-12-25 | 可新增免费 Web 搜索 API：额度、接口与接入顺序（astra） | 与方案无关（历史归档） |
| `测试结果_渠道测试/历史渠道评测/report-free-search-subagent.md` | 同上 | `42ee070^:docs/research/report-free-search-subagent.md` | 2026-12-25 | 免费额度 Web 搜索 API 调研（子代理） | 与方案无关（历史归档） |
| `测试结果_不同方法效果测试/report-dto-ab.md` | 测试结果_不同方法效果测试 | `~/platypus-bench/report-dto-ab.md` | 2026-12-28 | 单渠道 A/B：M1 标准 DTO+专属参数 vs M2 仅专属参数（10 题） | 方案1 内部方法对比 |
| `测试结果_不同方法效果测试/report-dto-retest.md` | 测试结果_不同方法效果测试 | `~/platypus-bench/report-dto-retest.md` | 2026-12-28 | M1 失败题中性提示词复测（7 题次） | 方案1 内部方法对比 |
| `测试结果_不同方法效果测试/report-cli-vs-doc.md` | 测试结果_不同方法效果测试 | `~/platypus-bench/report-cli-vs-doc.md` | 2026-12-28 | 方案1 专属 CLI 参数 vs 上游 YAML+手写 `--extra-json`（10 题×3 渠道） | 方案1 vs 方案2（旧手写形态） |
| `测试结果_不同方法效果测试/report-cli-gen.md` | 测试结果_不同方法效果测试 | `~/platypus-bench/report-cli-gen.md` | 2026-12-28 | 方案1 vs 旧手写 `--extra-json` vs DTO 对齐文档+生成器（90 题次） | 方案1 vs 现方案2（报告称“方案3”） |
| `上游文档/渠道官方文档索引.md` | 上游文档 | 整理自 `rust_v2:references/providers.md`（ecc591d） | 2027-01-02 | 16 渠道档位与官方文档 / OpenAPI URL 索引 | 两方案共用 |
| `上游文档/report-openapi.md` | 上游文档 | `~/platypus-bench/report-openapi.md` | 2026-12-28 | 16 家官方 OpenAPI/DTO 对齐与代码生成可行性调查 | 两方案共用 |
| `上游文档/report-drift-table.md` | 上游文档 | `~/platypus-bench/report-drift-table.md` | 2026-12-28 | 16 家 CLI 专属参数缺失/漂移全量核查底稿 | 两方案共用 |
| `上游文档/report-drift-filtered.md` | 上游文档 | `~/platypus-bench/report-drift-filtered.md` | 2026-12-28 | 过滤四类不适配后的漂移核查主表 | 两方案共用 |
| `上游文档/历史渠道API文档/<渠道>/{common,advanced}.md`（22 份） | 上游文档 / 历史渠道API文档 | `42ee070^:references/provider/<渠道>/{common,advanced}.md` | 2026-12-25 | 11 家渠道的公共交集参数 / 上游 API 参考（历史） | 方案1 前身（历史归档） |
| `方案与调研/调研/report-competitors.md` | 方案与调研 / 调研 | `~/platypus-bench/report-competitors.md` | 2026-12-26 | 开源 AI 搜索竞品调研与演进分析 | 无 |
| `方案与调研/方案评估与选型/report-cost-eval.md` | 方案与调研 / 方案评估与选型 | `~/platypus-bench/report-cost-eval.md` | 2026-12-28 | 方案1 vs 方案2 成本/维护/ROI 评估（结论选方案2） | 方案1 vs 方案2 选型对比 |
| `方案与调研/方案评估与选型/report-struct-eval.md` | 方案与调研 / 方案评估与选型 | `~/platypus-bench/report-struct-eval.md` | 2026-12-28 | Rust 渠道适配器目录拆分与 OpenAPI 代码生成结构评估 | 两方案共用 |
| `方案与调研/方案评估与选型/report-rewrite-lang.md` | 方案与调研 / 方案评估与选型 | `~/platypus-bench/report-rewrite-lang.md` | 2026-12-27 | 重写语言选型：Rust vs C++ vs Go | 无 |
| `方案与调研/方案评估与选型/report-origin-file.md` | 方案与调研 / 方案评估与选型 | `~/platypus-bench/report-origin-file.md` | 2026-12-27 | 原始响应落临时文件方案评估（被采纳） | 两方案共用（方案1 时期） |
| `方案与调研/方案评估与选型/report-origin-response.md` | 方案与调研 / 方案评估与选型 | `~/platypus-bench/report-origin-response.md` | 2026-12-27 | 单渠道 `origin_response` 内联方案评估（已被取代） | 两方案共用（方案1 时期） |
| `方案与调研/方案评估与选型/report-astra.md` | 方案与调研 / 方案评估与选型 | `42ee070^:docs/research/report-astra.md` | 2026-12-25 | 最小交集抽象模型可行性（统一网页结果，不统一原生 API） | 历史设计评估（历史归档） |

> 注：`42ee070^:` 前缀表示从 git 历史提交 `42ee070^` 恢复；`<渠道>` 为 `anysearch`、`brave`、`epochal`、`exa`、`keenable`、`linkup`、`parallel`、`perplexity`、`tavily`、`tinyfish`、`you`。

## 5. 元信息约定

- **Markdown 文件**：在文件最顶部加 HTML 注释元信息块，不改动正文任何字节（去掉 header 后与原文逐字节一致）：

  ```
  <!--
  doc-meta
  类别: 测试结果_不同方法效果测试
  原始路径: ~/platypus-bench/report-dto-ab.md
  日期: 2026-12-28
  方案相关性: 方案1 内部方法对比
  -->
  ```

  历史归档文件额外带 `备注: 历史归档（来自 42ee070^）；正文未改动`。
- **JSON / JSONL 数据文件**（`questions.json`、`answers.json`、`results-pick.jsonl`）：**逐字节原样复制**，不加注释；元信息写入所在目录的 `README.md`。
- **命名**：不改名原文件；采用中文目录名 + 原 ASCII 文件名；不建 `scheme1/`、`scheme2/` 子目录（本分支版本无关，方案相关性只写在元信息与 README 中）。
- **未新增日期**：以原文件 mtime 或报告内日期为准；`渠道官方文档索引.md` 为 2027-01-02 新写。

## 6. 历史归档说明（来自 `42ee070^`）

- 提交 `42ee070`（2026-12-27「lts精简：文档收敛+withWebProvider+死代码清理+测试收敛39」）一次性删除了 `docs/`、`references/provider/**`、`standalone/` 等 329 个 md。
- 本分支从中恢复了与**测评/上游资料**相关的 36 份（14 份报告 + 22 份渠道 API 文档），均保留原 `docs/research/` 或 `references/provider/` 文件名与正文，文件头注明「历史归档（来自 42ee070^）」。
- 这些内容写于 2026-12-25，**早于方案1/2 参数方案**，当时的渠道集合、分档与口径（如含 `jina`/`ollama`/`searxng`、旧 8 家等）与现行不同，仅作历史参考。
- 历史报告内指向 `samples*/`、`task-*.md`、`platypus-TODO.md` 的相对链接指向原仓库路径；**样本目录与历史 results JSONL 未恢复**，链接可能失效。

## 7. 未收录清单概述

- **版本文档**（`SKILL.md`、`detail.md`、`architecture.md`、`references/providers.md`、`references/ai-troubleshooting.md`、`references/provider-cli/*.yaml`、`scripts/gen-provider-docs.py`、`source-code/README.md`、`.github/workflows/build.yml` 等）：在 `rust` / `rust_v2` / `lts` 代码分支维护。
- **过程记录与实现稿**：`report-opt1*`、`report-opt25*`、`report-opt7*`、`report-opt8*`、`report-review8.md`、`report-architecture-review.md`、`report-lts-*`、`report-origin-exec.md`、`report-rust*`、`report-rust-v2.md`、`report-review-doc.md`、`report-provider-split.md`、`report-sse-fix.md`、`handoff-codebuddy.md`、`restate-opt8.md`、`rust-progress-20261227/`、`task-*`、`log-*`、`*.tgz`、`platypus-sse-local/` 等，不收录，保留在 `~/platypus-bench/`。
- **`~/platypus-work/` 下 2026-12-25 简化过程报告**：历史过程稿，默认不收录。
- **历史样本与中间数据**：`docs/research/samples*`（49 个样本 JSON）、`docs/research/results-*.jsonl`、`pick-merged.json`、`platypus-TODO.md`、`docs/README.md`、`standalone/` 等未恢复。
- 逐份去向见主会话汇总 `~/platypus-bench/report-doc-org2.md`。

## 8. 遗留问题 / 注意事项

1. **题库与答案公开范围**：`questions.json` / `answers.json` 来自 DeepSearchQA 与 BrowseComp 公开基准，公开仓库前需确认许可与公开范围（建议由 Zen 确认）。
2. **历史报告链接失效**：历史评测报告的样本目录、任务书未随本分支恢复。
3. **`report-cli-vs-doc.md` / `report-cli-gen.md` 的术语**：其“方案2”/“方案3”不是现行方案命名，README 与元信息均已标注。
4. **引用旧报告的数据口径**：2026-12-25～28 的实测结果对应当时的渠道与代码状态，不代表现行分支的运行结果；重新评测请以现行分支为准。
