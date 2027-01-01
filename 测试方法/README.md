# 测试方法

本目录收录与方案无关的**测评方法、口径与评测数据集**。

| 文件 | 原始路径 | 日期 | 方案相关性 | 一句话性质 |
|---|---|---|---|---|
| `plan-freekey.md` | `~/platypus-bench/plan-freekey.md` | 2026-12-26 | 无（两方案共用） | 免 Key 搜索渠道接入的验证计划书：15 候选、6 项指标、硬红线与淘汰标准；测试流程见第 4、5 节 |
| `评测数据集/questions.json` | `~/platypus-bench/questions.json` | 2026-12-28 | 无 | 50 题评测题库（DeepSearchQA 25 题 + BrowseComp 25 题；字段 `id`/`source`/`question`） |
| `评测数据集/answers.json` | `~/platypus-bench/answers.json` | 2026-12-28 | 无 | 50 题标准答案（字段 `id`/`answer`/`type`）；判分时只在全部实验落盘后读取 |

## 口径说明

- 题库 `questions.json` 与标准答案 `answers.json` 在 `report-dto-ab.md`、`report-dto-retest.md`、`report-cli-vs-doc.md`、`report-cli-gen.md` 四份效果测试中作为同一套基准使用（固定 10 题子集见各报告）。
- `results-pick.jsonl`（早期逐题渠道择优记录，49 条 / 242 次搜索）放在 `../测试结果_渠道测试/`。
- 两个 JSON 文件**逐字节原样复制**，未加任何注释或元信息头；元信息见本 README。
- 本目录不含任何密钥或凭据；公开仓库前请确认题库与答案的来源与公开许可（见总 README「遗留问题」）。
- 更早的历史渠道质量/可行性测试报告（2026-12-25，来自 git `42ee070^`）见 `../测试结果_渠道测试/历史渠道评测/`。
