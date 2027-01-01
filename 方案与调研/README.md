# 方案与调研

本目录收录与版本无关的**方案评估、选型依据与竞品调研**。两方案尚未最终拍板，本目录只提供共同的事实与评估依据，不站队。

## 调研/

| 文件 | 原始路径 | 日期 | 方案相关性 | 一句话性质 |
|---|---|---|---|---|
| `调研/report-competitors.md` | `~/platypus-bench/report-competitors.md` | 2026-12-26 | 无 | 开源 AI 搜索竞品调研（23 个竞品 / 12 组查询）与 Platypus 演进建议 |

## 方案评估与选型/

| 文件 | 原始路径 | 日期 | 方案相关性 | 一句话性质 |
|---|---|---|---|---|
| `方案评估与选型/report-cost-eval.md` | `~/platypus-bench/report-cost-eval.md` | 2026-12-28 | 方案1 vs 方案2 选型对比 | 参数架构工程成本与性价比评估（结论选方案2） |
| `方案评估与选型/report-struct-eval.md` | `~/platypus-bench/report-struct-eval.md` | 2026-12-28 | 两方案共用 | Rust 渠道适配器目录拆分与 OpenAPI 代码生成结构评估 |
| `方案评估与选型/report-rewrite-lang.md` | `~/platypus-bench/report-rewrite-lang.md` | 2026-12-27 | 无 | 重写语言选型：Rust vs C++ vs Go |
| `方案评估与选型/report-origin-file.md` | `~/platypus-bench/report-origin-file.md` | 2026-12-27 | 两方案共用（方案1 时期） | 原始响应落临时文件方案评估（被采纳；两方案均沿用落盘） |
| `方案评估与选型/report-origin-response.md` | `~/platypus-bench/report-origin-response.md` | 2026-12-27 | 两方案共用（方案1 时期） | 单渠道 `origin_response` 内联方案评估（已被 report-origin-file 取代，保留作对比） |
| `方案评估与选型/report-astra.md` | `git 42ee070^:docs/research/report-astra.md` | 2026-12-25 | 历史设计评估（方案1/2 前身） | 最小交集抽象模型可行性（统一网页结果，不统一原生 API）；历史归档（来自 42ee070^） |

> 说明：`report-cost-eval.md` 与 `report-cli-vs-doc.md` / `report-cli-gen.md` 中“方案2”的术语差异见 `../测试结果_不同方法效果测试/README.md` 的「历史术语对照」。
> `report-astra.md` 正文内链接 `../platypus/references/provider/...`、`samples/` 等为原仓库路径，本目录未恢复样本，链接可能失效。
