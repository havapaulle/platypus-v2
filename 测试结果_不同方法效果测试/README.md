# 测试结果_不同方法效果测试

本目录收录**不同参数接口方法**在真实做题上的正确率 / 轮数 / Token 对比实测。所有报告使用同一套题库（`../测试方法/评测数据集/questions.json` + `answers.json`）与相同的 3 个渠道（`exa`、`keenable`、`tavily`）及相同的 10 题子集。

| 文件 | 原始路径 | 日期 | 方案相关性 | 一句话性质 |
|---|---|---|---|---|
| `report-dto-ab.md` | `~/platypus-bench/report-dto-ab.md` | 2026-12-28 | 方案1 内部方法对比 | M1（标准 DTO + 专属参数） vs M2（仅专属参数），固定种子 10 题 × 2 渠道 |
| `report-dto-retest.md` | `~/platypus-bench/report-dto-retest.md` | 2026-12-28 | 方案1 内部方法对比 | 对 M1 失败题改用中性提示词复测（7 题次） |
| `report-cli-vs-doc.md` | `~/platypus-bench/report-cli-vs-doc.md` | 2026-12-28 | 方案1 vs 方案2 对比（旧形态） | 方案1 专属 CLI 参数 vs 上游 YAML 文档 + 手写 `--extra-json`（10 题 × 3 渠道 = 6 组） |
| `report-cli-gen.md` | `~/platypus-bench/report-cli-gen.md` | 2026-12-28 | 方案1 vs 旧手写 vs 现方案2 | 方案1 vs 手写 `--extra-json`（旧“方案2”） vs DTO 对齐文档 + CLI→JSON 生成器（“方案3”），9 组 / 90 题次 |

## 历史术语对照（务必先读）

“方案2”一词在历史报告中含义漂移过，阅读时请按下列映射：

- `report-cli-vs-doc.md`：**S1 = 方案1**（各渠道专属 CLI 参数）；**S2 = 旧手写 `--extra-json` + 上游 YAML**（无生成器），**不是**现在的方案2。
- `report-cli-gen.md`：方案1 / 方案2（手写 `--extra-json`）/ **方案3（DTO 对齐文档 + CLI 参数转 JSON 生成器）**；其“方案3” = **现在的方案2**。
- `report-cost-eval.md`、`report-rust-v2.md`：把完整形态直接称“方案2” = 现在的方案2。
- 现行口径：**方案1** = 最小集 + 各渠道专属 CLI 参数（`rust` 分支）；**方案2** = 最小集 + 文档 + extra cli 转 json（`rust_v2` 分支）。两方案尚未最终拍板。
- `M1/M2` 是方案1 内部两种 DTO 用法；`A/B/C/Z 档` 是渠道分档，与“方案1/2”无关。
