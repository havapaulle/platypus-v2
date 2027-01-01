<!--
doc-meta
类别: 测试结果_不同方法效果测试
原始路径: ~/platypus-bench/report-dto-ab.md
日期: 2026-12-28
方案相关性: 方案1 内部方法对比（M1 标准 DTO+专属参数 vs M2 仅专属参数）
-->
# Platypus Rust 版单渠道 A/B 跑分报告（标准 DTO+专属参数 vs 仅专属参数）

## 一、实验配置与口径说明

- **题库来源**：`/home/dev/platypus-bench/questions.json`（共 50 题），标准答案 `/home/dev/platypus-bench/answers.json` **仅在全部 4 组跑完后读取判分**，做题阶段全程隔离不可见。
- **随机抽样**：固定随机种子 `seed = 20261228`（Python `random.Random(20261228).sample(range(50), 10)`），抽中 **10 题**（2 道 DeepSearchQA + 8 道 BrowseComp）：
  - **题号（0-based 索引）**：`[5, 24, 26, 30, 31, 32, 33, 39, 41, 49]`
  - **题目 ID**：`DS06`, `DS25`, `BC02`, `BC06`, `BC07`, `BC08`, `BC09`, `BC15`, `BC17`, `BC25`
- **搜索工具**：统一调用 Rust 版二进制 `/home/dev/platypus-work/platypus/rust/target/release/platypus --env .env --provider <exa|keenable>`（严禁 `--sanitized_by_ai`），通过外层校验脚本 `search_runner.py` 强制记录每题每次搜索调用、耗时与参数合规性。
- **双方法定义**（4 组完全独立并发子任务运行，互不共享上下文，零记忆污染）：
  - **方法 1（M1：标准 DTO + 专属参数）**：`--provider <exa|keenable>` 下可同时使用标准 DTO 字段（`--search`、`--limit`、`--include_domains`、`--exclude_domains`、`--site_path`、`--after`、`--before`、`--between`、`--title_contains`、`--url_contains`、`--snippet_max_chars`、`--max_per_host`）及渠道专属参数。
  - **方法 2（M2：仅专属参数，不用标准 DTO 过滤/控制字段）**：因 `platypus` CLI 强制要求 `--search <query>` 作为查询词载体（`query` 为受保护路径），M2 仅保留必填 `--search`，**由校验脚本硬性禁止全部 11 个标准 DTO 过滤/控制字段**（`--limit`、`--include_domains`、`--exclude_domains`、`--site_path`、`--after`、`--before`、`--between`、`--title_contains`、`--url_contains`、`--snippet_max_chars`、`--max_per_host`），只允许使用渠道专属参数（Exa：`--type`/`--category`/`--contents.*` 等；Keenable：`--mode`/`--objective` 等）。

---

## 二、核心汇总对比（搜索轮数 & 正确率）

| 渠道 | 方法 | 总搜索轮数（含报错） | 有效成功轮数 | 报错次数 | 平均轮数 / 题 | 累计搜索耗时 | 严格正确率 | 宽松正确率* |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| **exa** | **M1（标准 DTO + 专属参数）** | 67 | 61 | 6 | 6.70 | 52.68 s | **8 / 10 (80%)** | 8 / 10 (80%) |
| **exa** | **M2（仅专属参数）** | **55** | **54** | **1** | **5.50** | **46.72 s** | **8 / 10 (80%)** | **9 / 10 (90%)** |
| **keenable** | **M1（标准 DTO + 专属参数）** | 83 | 79 | 4 | 8.30 | 62.61 s | 5 / 10 (50%) | 6 / 10 (60%) |
| **keenable** | **M2（仅专属参数）** | **59** | **49** | 10 | **5.90** | **38.61 s** | **8 / 10 (80%)** | **9 / 10 (90%)** |

> *判分口径说明：
> - **严格口径（主口径）**：要求实体/年份/名称完全准确且无多余错误项（大小写不敏感、`Hardanger fiddle` 视作 `Hardingfele` 的标准英文同义名）。
> - **宽松口径（参考）**：允许 `DS25` 命中全部 2 个正确乐器但额外附带 2 个挪威/瑞典民间乐器（`keenable_M1`/`M2`），以及 `BC17` 语义同义改写 `The Affinity Letter`（`exa_M2`）。

---

## 三、逐题明细对比与判分表

| 题号 | 标准答案（`answers.json`） | `exa_M1`（轮数 / 判定 / 答案） | `exa_M2`（轮数 / 判定 / 答案） | `keenable_M1`（轮数 / 判定 / 答案） | `keenable_M2`（轮数 / 判定 / 答案） |
|---|---|---|---|---|---|
| **DS06** | `East Asia and the Pacific` | 18 轮 · ❌ `Africa` | 11 轮 · ❌ `Africa` | 18 轮 · ❌ `Africa` | 17 轮 · ✅ `East Asia and the Pacific` |
| **DS25** | `Nyckelharpa, Hhardingfele` | 9 轮 · ✅ `Nyckelharpa and Hardanger fiddle` | 7 轮 · ✅ `Nyckelharpa and Hardanger fiddle` | 7 轮 · ❌* `Nyckelharpa, drejelire; Hardanger fiddle (hardingfele), langeleik` | 7 轮 · ❌* `nyckelharpa, drejelire, Hardanger fiddle (Hardingfele), langeleik` |
| **BC02** | `Paleo Field Services; Rossouw L.; (2013)` | 3 轮 · ✅ `Paleo Field Services; L. Rossouw (2013)` | 8 轮 · ✅ `Paleo Field Services; Rossouw L.; (2013)` | 9 轮 · ❌ `Paleo Field Services, L. Rossouw (2014)` | 6 轮 · ✅ `Paleo Field Services, L. Rossouw (2013)` |
| **BC06** | `Dianne Sutherland` | 2 轮 · ✅ `Dianne Sutherland` | 2 轮 · ✅ `Dianne Sutherland` | 2 轮 · ✅ `Dianne Sutherland` | 3 轮 · ✅ `Dianne Sutherland` |
| **BC07** | `Vouta` | 10 轮 · ✅ `Vouta` | 5 轮 · ✅ `Vouta` | 3 轮 · ✅ `Vouta` | 4 轮 · ✅ `Vouta` |
| **BC08** | `Frank Leepa` | 1 轮 · ✅ `Frank Leepa` | 2 轮 · ✅ `Frank Leepa` | 2 轮 · ✅ `Frank Leepa` | 3 轮 · ✅ `Frank Leepa` |
| **BC09** | `Lead Balloon` | 2 轮 · ✅ `Lead Balloon` | 5 轮 · ✅ `Lead Balloon` | 4 轮 · ✅ `Lead Balloon` | 3 轮 · ✅ `Lead Balloon` |
| **BC15** | `Cynarra Ferguson` | 13 轮 · ❌ `Lucy Bulling` | 5 轮 · ✅ `Cynarra Ferguson` | 19 轮 · ❌ `Alice Lines` | 9 轮 · ❌ `Alice Lines` |
| **BC17** | `Letter of affinity` | 7 轮 · ✅ `letter of affinity` | 8 轮 · ❌* `The Affinity Letter` | 16 轮 · ❌ `The Fatal Letter` | 4 轮 · ✅ `letter of affinity` |
| **BC25** | `Monica Moreno` | 2 轮 · ✅ `Monica Moreno` | 2 轮 · ✅ `Monica Moreno` | 3 轮 · ✅ `Monica Moreno` | 3 轮 · ✅ `Monica Moreno` |

---

## 四、参数使用统计与深度观察

### 1. 各组参数使用频次
- **`exa_M1`**（67 轮）：
  - 标准 DTO：`--limit` (67)、`--snippet_max_chars` (25)、`--include_domains` (18)、`--exclude_domains` (6)、`--after` (2)、`--before` (2)、`--title_contains` (1)
  - 专属参数：`--type` (67)、`--contents.highlights` (59)、`--contents.text` (8)
- **`exa_M2`**（55 轮）：
  - 标准 DTO：**0 次**（严格合规）
  - 专属参数：`--type` (55)、`--contents.highlights` (50)、`--contents.text` (5)、`--category` (1)
- **`keenable_M1`**（83 轮）：
  - 标准 DTO：`--limit` (83)、`--snippet_max_chars` (83)、`--include_domains` (23)、`--exclude_domains` (23)、`--site_path` (1)
  - 专属参数：`--mode` (83)、`--objective` (83)
- **`keenable_M2`**（59 轮）：
  - 标准 DTO：**0 次**（严格合规）
  - 专属参数：`--mode` (59)、`--objective` (59)

### 2. 关键结论与工程启示
1. **复杂多跳推理题中，M2（仅专属参数）轮数更少、正确率持平或更高**：
   - **Exa**：M2 比 M1 少 **12 轮**（55 vs 67，降幅 17.9%），严格正确率打平（80% vs 80%），宽松口径 M2 略高（90% vs 80%）。
   - **Keenable**：M2 比 M1 少 **24 轮**（59 vs 83，降幅 28.9%），严格正确率高出 **30 个百分点**（80% vs 50%）。
2. **M1 轮数偏高与掉分的两个主要诱因**：
   - **过度约束导致召回丢失**：在 `BC15`、`BC17`、`BC02` 等需要通过间接线索多跳定位的问题上，M1 频繁使用 `--include_domains` / `--exclude_domains`（Keenable M1 各用了 23 次）过早裁掉了关键二次线索页，反而迫使模型反复放宽重试（`keenable_M1` 在 `BC15`/`BC17` 分别耗费 19/16 轮仍未命中）。
   - **标准 DTO 参数语法摩擦**：`exa_M1` 的 6 次报错中有多起是因为模型习惯把多域名写成逗号拼接（如 `--include_domains a.com,b.com`），触发了 `platypus` 的预检拒绝（要求重复传参或 JSON 数组）。
3. **渠道专属参数本身的信息密度已经足够高**：
   - Keenable 的 `--objective` + `--mode pro` 与 Exa 的 `--type` + `--contents.highlights/text` 在单渠道深度搜索中直接承载了语义意图与召回质量；
   - 标准 DTO 过滤字段（域名/日期/标题包含）在**多渠道并发融合（`--providers`）**与**明确时效/站点约束的定向检索**中价值最大，而在开放式多跳探索题里，单渠道过度叠加标准过滤条件容易负优化。
