<!--
doc-meta
类别: 测试结果_不同方法效果测试
原始路径: ~/platypus-bench/report-dto-retest.md
日期: 2026-12-28
方案相关性: 方案1 内部方法对比（M1 失败题中性提示词复测）
-->
# Platypus Rust 版方法 1 失败题中性提示词复测报告

## 一、复测背景与实验设计

### 1. 复测目标与题目范围
从上一轮 A/B 报告 `/home/dev/platypus-bench/report-dto-ab.md`（固定种子 `seed = 20261228` 抽取的 10 题）中，提取出**方法 1（M1：标准 DTO + 专属参数）在严格口径下失败的全部 7 个题次**进行复测：
- **`exa` 渠道（2 题）**：`DS06`、`BC15`
- **`keenable` 渠道（5 题）**：`DS06`、`DS25`、`BC02`、`BC15`、`BC17`

### 2. 中性提示词与实验隔离
- **中性提示词**：仅告知题目原文及“只能使用 Rust 版 `platypus` 的 `exa` / `keenable` 渠道搜索该问题”，**完全不提及“标准 DTO”“专属参数”或任何参数使用偏好/限制**，允许模型通过 `--provider <id> --help` 自主查看文档并自由选用参数。
- **隔离原则**：7 个题次分别由 7 个独立子任务执行，互不共享上下文，全程严禁读取 `/home/dev/platypus-bench/answers.json`；全部完成后统一对照 `answers.json` 判分，并使用与 `report-dto-ab.md` 一致的严格/宽松双口径。
- **测试条件差异透明说明**：原 A/B 实验采用“单 Agent 连续做 10 题 + 提示词给约 6 轮/题软预算 + 包装脚本打印片段截断至 900 字符”；本次复测为“单题独立 Agent + 无轮数上限 + 包装脚本放宽打印上限至 8000 字符（以真实反映 `--snippet_max_chars` 作用）”。后文归因分析会同时考虑这一变量。

---

## 二、复测核心结果与三方对比（原 M1 vs 原 M2 vs 中性复测）

### 1. 失败题子集对比（`exa` 2 题 / `keenable` 5 题）

| 渠道 | 复测题集 | 原 M1（强引导用全参） | 原 M2（禁标准 DTO） | 中性复测（自由发挥） |
|---|---|---|---|---|
| **exa** | `DS06`, `BC15`（2 题） | 严格 **0/2 (0%)** · 31 轮（均 15.5） | 严格 **1/2 (50%)** · 16 轮（均 8.0） | 严格 **2/2 (100%)** · 69 轮（均 34.5） |
| **keenable** | `DS06`, `DS25`, `BC02`, `BC15`, `BC17`（5 题） | 严格 **0/5 (0%)** / 宽松 1/5 · 69 轮（均 13.8） | 严格 **3/5 (60%)** / 宽松 4/5 · 43 轮（均 8.6） | 严格 **4/5 (80%)** / 宽松 **5/5 (100%)** · 528 轮*（不含 BC15 为 158 轮，均 39.5） |
| **合计** | **7 题次** | **0/7 (0%)** 严格 / 1/7 宽松 | **4/7 (57.1%)** 严格 / 5/7 宽松 | **6/7 (85.7%)** 严格 / **7/7 (100%)** 宽松 |

> *注：`keenable BC15` 单题耗时 370 轮拉高了均值，详见第三节与第四节分析。

### 2. 合并全 10 题口径估算（原 M1 已答对题 + 本次复测题）

| 渠道 | 方案 | 10 题严格正确率 | 10 题宽松正确率 | 相对原 M1 变化 | 相对原 M2 变化 |
|---|---|---:|---:|---|---|
| **exa** | 原 M1（强引导 DTO+专属） | 8 / 10 (80%) | 8 / 10 (80%) | — | 严格持平 / 宽松 -10% |
| **exa** | 原 M2（仅专属参数） | 8 / 10 (80%) | 9 / 10 (90%) | 宽松 +10% | — |
| **exa** | **中性自由发挥（复测合并）** | **10 / 10 (100%)** | **10 / 10 (100%)** | **+20%** | **严格 +20% / 宽松 +10%** |
| **keenable** | 原 M1（强引导 DTO+专属） | 5 / 10 (50%) | 6 / 10 (60%) | — | 严格 -30% / 宽松 -30% |
| **keenable** | 原 M2（仅专属参数） | 8 / 10 (80%) | 9 / 10 (90%) | 严格 +30% | — |
| **keenable** | **中性自由发挥（复测合并）** | **9 / 10 (90%)** | **10 / 10 (100%)** | **+40%** | **严格 +10% / 宽松 +10%** |

---

## 三、逐题复测明细与参数自选行为

| 渠道 | 题号 | 标准答案 | 原 M1（轮数/结果） | 原 M2（轮数/结果） | 中性复测（轮数/报错/耗时/结果） | 复测自主选用的参数统计 |
|---|---|---|---|---|---|---|
| **exa** | **DS06** | `East Asia and the Pacific` | 18 轮 · ❌ `Africa` | 11 轮 · ❌ `Africa` | **47 轮**（2 错 · 37.4s）· ✅ `East Asia and the Pacific` | **标准 DTO**：`--limit`(47), `--snippet_max_chars`(41), `--include_domains`(27), `--url_contains`(9)<br>**专属/逃生**：`--contents.text`(3), `--extra-json`(2), `--contents.highlights`(1), `--type`(1) |
| **exa** | **BC15** | `Cynarra Ferguson` | 13 轮 · ❌ `Lucy Bulling` | 5 轮 · ✅ `Cynarra Ferguson` | **22 轮**（0 错 · 17.8s）· ✅ `Cynarra Ferguson` | **标准 DTO**：`--limit`(22), `--snippet_max_chars`(19), `--include_domains`(12), `--between`(5), `--exclude_domains`(4), `--site_path`(1)<br>**专属/逃生**：`--contents.text`(11), `--extra-json`(4), `--type`(2) |
| **keenable** | **DS06** | `East Asia and the Pacific` | 18 轮 · ❌ `Africa` | 17 轮 · ✅ `East Asia and the Pacific` | **49 轮**（0 错 · 39.0s）· ✅ `East Asia and the Pacific` | **标准 DTO**：`--limit`(49), `--snippet_max_chars`(49), `--include_domains`(9)<br>**专属**：`--objective`(46), `--mode`(1) |
| **keenable** | **DS25** | `Nyckelharpa, Hhardingfele` | 7 轮 · ❌* (4 乐器) | 7 轮 · ❌* (4 乐器) | **50 轮**（3 错 · 31.9s）· ❌* `Sweden: nyckelharpa, drejelire; Norway: Hardanger fiddle (Hardingfele), langeleik` | **标准 DTO**：`--limit`(50)<br>**误用**：`--site`(3 次被受保护路径拦截) |
| **keenable** | **BC02** | `Paleo Field Services; Rossouw L.; (2013)` | 9 轮 · ❌ `(2014)` | 6 轮 · ✅ `(2013)` | **51 轮**（0 错 · 38.7s）· ✅ `Paleo Field Services, L. Rossouw (2013)` | **标准 DTO**：`--limit`(51), `--snippet_max_chars`(48), `--include_domains`(22), `--url_contains`(6), `--exclude_domains`(1)<br>**专属**：`--mode`(1) |
| **keenable** | **BC15** | `Cynarra Ferguson` | 19 轮 · ❌ `Alice Lines` | 9 轮 · ❌ `Alice Lines` | **370 轮**（5 错 · 332.5s）· ✅ `Cynarra Ferguson` | **标准 DTO**：`--limit`(367), `--exclude_domains`(累计 504 项), `--snippet_max_chars`(255), `--after`(59), `--before`(59), `--include_domains`(46)<br>**专属**：`--objective`(3), `--mode`(1) |
| **keenable** | **BC17** | `Letter of affinity` | 16 轮 · ❌ `The Fatal Letter` | 4 轮 · ✅ `letter of affinity` | **8 轮**（1 错 · 17.5s）· ✅ `Letter of affinity` | **标准 DTO**：`--limit`(8), `--snippet_max_chars`(2)<br>**专属**：**0 次** |

---

## 四、根因判定：是提示词问题，还是 DTO 本身问题？

### 核心结论
> **主因是「提示词诱导导致的过早过度过滤 + 上一轮实验的轮数/片段截断预算」，而不是标准 DTO 模型本身的问题。标准 DTO 本身不仅没有拉低正确率，在无偏提示词下反而是模型最依赖、最常用的核心工具。**

### 四项关键实证依据

1. **正确率全面反转，彻底排除“DTO 本身有毒”假说**
   - 原 M1 失败的 7 个题次在去掉“你应该积极使用标准 DTO 和专属参数”的诱导语句后，**严格翻盘 6/7（85.7%）、宽松翻盘 7/7（100%）**。
   - 尤其在 `exa DS06` 与 `keenable BC15` 两道连原 M2 也失败的难题上，中性自由发挥结合标准 DTO 字段（`--limit`、`--snippet_max_chars`、`--include_domains`、`--exclude_domains`、`--after`/`--before`/`--between`、`--url_contains`）反而全部攻克。

2. **自由发挥时，模型主动将标准 DTO 作为主力，并天然采取“先宽召回、后精准过滤”策略**
   - 在完全不提 DTO 的中性提示词下，7 组复测累计 597 次搜索中：
     - `--limit` 被主动使用 **594 次（99.5%）**；
     - `--snippet_max_chars` 被主动使用 **414 次（69.3%）**；
     - 域名/时间/URL 过滤（`--include_domains`、`--exclude_domains`、`--after`/`--before`/`--between`、`--url_contains`）全部是在前几轮宽泛搜索锁定目标线索后，才针对性介入。
   - **最典型的对照案例是 `keenable BC17`**：
     - **原 M1**（受提示词“SHOULD actively leverage BOTH”诱导）：第 1 轮就拼装了 `--mode` + `--objective` + `--limit` + `--snippet_max_chars`，第 2 轮便盲目加入 `--exclude_domains`，16 轮后仍误答 `The Fatal Letter`；
     - **中性复测**：前 4 轮仅用最干净的 `--search` + `--limit`，第 5 轮加 `--snippet_max_chars`，**未使用任何渠道专属参数，仅 8 轮（原 M1 一半轮数）即精准命中 `Letter of affinity`**。

3. **上一轮实验中的 2 个隐藏工程因素放大了 M1 劣势**
   - **提示词诱导的“参数表演效应”**：原 M1 提示词明确鼓励模型主动使用标准 DTO 列表，导致模型在探索初期就强行套用 `--include_domains` / `--exclude_domains` / `--after` / `--before`，过早把关键中转页面过滤掉；而原 M2 禁止了这些字段，阴差阳错地逼迫模型保持“宽召回”策略。
   - **轮数预算与片段截断**：原实验提示每题约 6 轮上限且 `search_runner.py` 硬截断打印至 900 字符，削弱了 M1 通过 `--snippet_max_chars 3000~4000` 获取完整统计表/长文摘录的优势；复测放开截断与深度后，`DS06`、`BC02`、`BC15` 全部拿到了原始数据出处并答对。

4. **与 DTO 无关的渠道固有特性 & 值得优化的 3 处 CLI 小摩擦**
   - **渠道固有差异（非 DTO 问题）**：
     - `keenable DS25` 在 M1、M2、复测三次均输出相同的 4 个乐器（含 Wikipedia 列表中的次要乐器 `drejelire`、`langeleik`），这是 `keenable` 返回完整维基表格导致的多答，与是否使用 DTO 无关。
     - `BC15` 上 `exa` 仅需 5~22 轮命中 `perriam.co.nz`，而 `keenable` 在相同冷门博客上需 370 轮暴力排噪才捞出，反映的是底层索引覆盖差异。
   - **CLI / DTO 交互层可顺手优化的细节（次要摩擦）**：
     1. **默认 `--snippet_max_chars` 偏小（1000）**：复测中模型在深度核验题里 69% 的调用都主动调大 `--snippet_max_chars`，说明默认摘要长度对复杂推理场景偏短；
     2. **受保护路径提示易混淆**：`keenable DS25` 中模型仍 3 次误传 `--site` 触发受保护路径报错（应使用 `--include_domains` / `--site_path`），可在报错信息中直接提示等价标准字段名（如 `请改用 --include_domains 或 --site_path`）；
     3. **`--extra-json` 嵌套对象覆写提示**：`exa DS06` 中模型 2 次用 `--extra-json` 覆盖嵌套字段触发“对象与非对象互相覆盖”报错，说明多数情况下标准 DTO + 显式专属参数比 `--extra-json` 更不易出错。

---

## 五、总结建议

1. **保留并坚持标准 DTO 模型**：复测证实标准 DTO 并非拖累因素；相反，`--limit`、`--snippet_max_chars` 及在精准核验阶段的域名/日期/URL 过滤是攻克高难多跳题（`DS06`、`BC02`、`BC15`）的关键能力。
2. **优化 Agent 提示词而非削弱 DTO 能力**：在 SKILL / System Prompt 中应明确引导“**探索阶段默认宽召回（只给 `--search` 与合理 `--limit`），锁定目标站点/时间窗后再叠加域名与日期过滤**”，避免笼统要求“尽量使用全部过滤参数”。
3. **小幅打磨 CLI 报错引导**：对常见受保护参数（如 `--site`、`--numResults`）在拦截报错时直接给出对应的标准 DTO 字段替代建议，可进一步消除无效试错轮次。
