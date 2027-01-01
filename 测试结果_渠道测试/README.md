# 测试结果_渠道测试

本目录收录**单渠道质量 / 可用性 / 字段能力 / 免费额度**的实测与调研结果，以及早期逐题渠道择优记录；均为方案无关（或早于方案1/2 参数方案）的沉淀数据。

## 本目录直接收录

| 文件 | 原始路径 | 日期 | 方案相关性 | 一句话性质 |
|---|---|---|---|---|
| `results-pick.jsonl` | `~/platypus-bench/results-pick.jsonl` | 2026-12-26 | 无 | 早期逐题渠道择优记录：49 条（49 题），共 242 次搜索，覆盖 `brave`/`epochal`/`exa`/`keenable`/`parallel`/`perplexity`/`tavily`/`you` 8 家；字段 `id`/`provider`/`reason`/`answer`/`searches`/`queries` |

> `results-pick.jsonl` 为 JSONL 数据文件，**逐字节原样复制**，未加注释；元信息以本 README 为准。对应题库与答案见 `../测试方法/评测数据集/`。

## 历史渠道评测/（历史归档，来自 git `42ee070^`）

以下 13 份来自提交 `42ee070^`（2026-12-25 编写，2026-12-27 随 `42ee070`「lts精简：文档收敛」从仓库 `docs/research/` 删除），每个文件头已加 `doc-meta` 元信息并注明「历史归档（来自 42ee070^）」，正文未改动。报告内的相对链接（如 `samples-*/`、`task-*.md`、`platypus-TODO.md`）指向原仓库路径，本目录未恢复样本与任务书，链接可能失效。

### 渠道质量实测

| 文件 | 原始路径 | 日期 | 一句话性质 |
|---|---|---|---|
| `历史渠道评测/report-agy-quality.md` | `docs/research/report-agy-quality.md` | 2026-12-25 | 四家新 API 搜索质量评估：Parallel、TinyFish、LangSearch、Bright Data |
| `历史渠道评测/report-agy-quality-2.md` | `docs/research/report-agy-quality-2.md` | 2026-12-25 | 最后两家搜索 API 质量评估：Epochal、Valyu |
| `历史渠道评测/report-agy-quality-3.md` | `docs/research/report-agy-quality-3.md` | 2026-12-25 | 三家新 API 质量评估：Linkup、Firecrawl、You.com |
| `历史渠道评测/report-agy-quality-existing.md` | `docs/research/report-agy-quality-existing.md` | 2026-12-25 | 已接入八家质量评估：Perplexity、Exa、Keenable、Tavily、Brave、AnySearch、Zhihu、Doubao |
| `历史渠道评测/report-consolidated.md` | `docs/research/report-consolidated.md` | 2026-12-25 | 搜索渠道评估汇总（17 家总表 + 逐家结论，引用上述 4 份质量表与可行性报告） |

### 渠道可行性 / 字段能力调查

| 文件 | 原始路径 | 日期 | 一句话性质 |
|---|---|---|---|
| `历史渠道评测/report-astra-feasibility.md` | `docs/research/report-astra-feasibility.md` | 2026-12-25 | 新增搜索渠道可行性调查（LangSearch 等） |
| `历史渠道评测/report-astra-feasibility-3.md` | `docs/research/report-astra-feasibility-3.md` | 2026-12-25 | 新增搜索渠道可行性调查：Linkup / Firecrawl / You.com |
| `历史渠道评测/report-astra-fields.md` | `docs/research/report-astra-fields.md` | 2026-12-25 | 筛选交集：哪些筛选条件能对每条结果兑现 |
| `历史渠道评测/report-astra-time.md` | `docs/research/report-astra-time.md` | 2026-12-25 | 时间筛选复查：只留 `--after` 和 `--before` |
| `历史渠道评测/report-astra-2.md` | `docs/research/report-astra-2.md` | 2026-12-25 | 二次筛选：统一输出约束，不承诺等价召回（六家 19 次调用实测） |

### 免费额度渠道调研

| 文件 | 原始路径 | 日期 | 一句话性质 |
|---|---|---|---|
| `历史渠道评测/report-free-search-agy.md` | `docs/research/report-free-search-agy.md` | 2026-12-25 | 还有免费额度的 Web 搜索 API 平台调研（agy） |
| `历史渠道评测/report-free-search-astra.md` | `docs/research/report-free-search-astra.md` | 2026-12-25 | 可新增的免费 Web 搜索 API：额度、接口与接入顺序（astra） |
| `历史渠道评测/report-free-search-subagent.md` | `docs/research/report-free-search-subagent.md` | 2026-12-25 | 免费额度 Web 搜索 API 调研（子代理） |

> 历史样本目录 `docs/research/samples*`（49 个 JSON）与 `results-*.jsonl` 未恢复（见总 README「未收录清单」）。
