# 测试方法 / 评测数据集

本目录收录两个评测数据文件，**逐字节原样复制**（未加注释或元信息头，避免破坏 JSON 解析）：

| 文件 | 原始路径 | 日期 | 性质 |
|---|---|---|---|
| `questions.json` | `~/platypus-bench/questions.json` | 2026-12-28 | 50 题评测题库（DeepSearchQA 25 + BrowseComp 25；字段 `id`/`source`/`question`） |
| `answers.json` | `~/platypus-bench/answers.json` | 2026-12-28 | 50 题标准答案（字段 `id`/`answer`/`type`） |

- 方案相关性：无（两方案共用）。
- 使用口径：在 `report-dto-ab.md`、`report-dto-retest.md`、`report-cli-vs-doc.md`、`report-cli-gen.md` 中作为同一套基准；标准答案仅在全部实验落盘后读取判分。
- 公开仓库前请确认题库与答案的来源与公开许可。
