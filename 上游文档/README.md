# 上游文档

本目录收录**版本无关的上游资料**：渠道官方文档索引、OpenAPI/DTO 对齐调查、参数漂移核查，以及历史渠道 API 文档归档。

## 本目录直接收录

| 文件 | 原始路径 | 日期 | 方案相关性 | 一句话性质 |
|---|---|---|---|---|
| `渠道官方文档索引.md` | 整理自 `rust_v2` 分支 `references/providers.md`（2027-01-01） | 2027-01-02 | 两方案共用 | 16 个渠道的档位与官方文档 / OpenAPI URL；不含分支专用命令与 YAML 清单 |
| `report-openapi.md` | `~/platypus-bench/report-openapi.md` | 2026-12-28 | 两方案共用 | 16 家渠道官方 OpenAPI 规格调查与 CLI 参数代码生成可行性评估（方案2 依据） |
| `report-drift-table.md` | `~/platypus-bench/report-drift-table.md` | 2026-12-28 | 两方案共用 | 16 家 CLI 专属参数缺失/漂移全量核查底稿 |
| `report-drift-filtered.md` | `~/platypus-bench/report-drift-filtered.md` | 2026-12-28 | 两方案共用 | 排除四类不适配后的漂移核查主表（推荐主表） |

## 历史渠道API文档/（历史归档，来自 git `42ee070^`）

`references/provider/<渠道>/{common,advanced}.md` 共 22 份（11 渠道 × 2），2026-12-25 编写，2026-12-27 随 `42ee070`「lts精简：文档收敛」删除；为**方案1 前身（TS 基线）**的每渠道「公共交集参数 / 上游 API 参考」文档，仅作追溯，非现行文档。每个文件头已加 `doc-meta` 并注明历史来源，正文未改动。

覆盖渠道：`anysearch`、`brave`、`epochal`、`exa`、`keenable`、`linkup`、`parallel`、`perplexity`、`tavily`、`tinyfish`、`you`（每渠道 `common.md` + `advanced.md`）。

> 现行渠道文档（按分支、按方案）：
> - 方案1：`rust` 分支 `references/providers.md`；
> - 方案2：`rust_v2` 分支 `references/providers.md` 与 `references/provider-cli/*.yaml`。
> 本目录的 `渠道官方文档索引.md` 只保留两方案共用的 URL 与档位信息。
