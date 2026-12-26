# Platypus 文档整理报告（agy）

> 对应任务书：`~/workspace/platypus-analysis/task-agy-docs.md`
> 原则：只整理文档，不改代码；全文无任何密钥或凭据值。

---

## 一、本轮产物清单

1. **`~/workspace/platypus/tasks/`**（前序已完成，本轮复核完好）
   - 归档了 `~/workspace/platypus-analysis/` 下的全部 24 份 `task-*.md` 任务书（原文件保留未动）。
   - `~/workspace/platypus/tasks/README.md` 按 7 个主题分组建立完整索引，注明时间、目的与 `docs/research/` 对应报告链接。
2. **`~/workspace/platypus/detail.md`**（本轮分四段逐段追加落盘完成）
   - 项目级架构设计与决策金标准基线文档，共四大章节，覆盖金标准、代码现状、四张 Mermaid 时序图与下一阶段架构优化方向。
3. **`~/workspace/platypus/SKILL.md`**（仅补链接，未改其他内容）
   - 在末尾 `### 维护与发布` 下追加指向 `detail.md` 与 `tasks/README.md` 的入口链接。
   - 注：`~/workspace/platypus/` 根目录下无 `docs/README.md`（`docs/` 仅存在于同步仓库 `~/workspace/platypus-github/`），故未额外新建 `docs/README.md`。
4. **`~/workspace/platypus-analysis/report-agy-docs.md`**（本报告）

---

## 二、`detail.md` 章节概览

| 章节 | 覆盖内容 |
|---|---|
| **一、决策金标准** | 13 家在役渠道梯队表（状态、AA 跑分、默认权重、RRF 系数、调用边界）与未接入/退出渠道说明；6 条已拍板决策清单（不移除、权重 2/1、RRF 分档、adapter 默认参数三条、失败透传与脱敏、密钥永不入库）；3 项未决问题（日期边界含不含当天、`--between`、权重 2/1 严格分档 vs 概率抽签）。 |
| **二、当前代码结构设计** | `source-code/src/` 目录树与各模块行数/职责；两层适配器模式现状（`providers/` 原生层与 `search/` 统一层分工、接口形状、7+3 处新渠道接入改动清单）；端到端数据流；DTO/VO 现状与弱类型/隐式推导/原地修改问题；`loadConfig` 配置语义与 `build.mjs` → `scripts/platypus.js` 单文件构建关系。 |
| **三、核心执行时序图** | 严格对照源码绘制的四张 Mermaid `sequenceDiagram`：① `all` 并发融合模式；② 优先级降级模式（含失败降级与成功即停）；③ 单渠道模式（交集字段 + 额外原生参数透传与冲突校验）；④ 旧命令 `search <provider>` 原生模式（含 `--ai` 清洗、新 5 家 `fetchStrictJson` 与 `keenable` 重试分支）。 |
| **四、架构优化方向** | 高内聚低耦合耦合点清单（渠道知识横向散落、`results.ts`/`adapters.ts`/`plan.ts`/`index.ts` 职责过重、跨层依赖与 4 类重复逻辑）；声明式 `UnifiedAdapter` + 单一注册表契约建议；四层 DTO/VO 分层与校验点设计；5 步小步可验证、零外部行为变更的重构路线。 |

---

## 三、发现的文档与代码不一致处

1. **汇总报告调用边界滞后于已落地实现**
   - `report-consolidated.md` 仍将 `TinyFish`、`Linkup` 记为「不接入」，并将 `Parallel`、`Epochal`、`You.com` 记为「待接入 / 暂不进默认 `all` 与优先级」。
   - 现行代码 `source-code/src/search/options.ts` 已按后续 `task-agy-integrate-5.md` 拍板将全部 5 家纳入 `candidates`（`all` = 11 家，仅排除 `zhihu`/`doubao`），并配置了默认权重与 RRF 系数。
2. **`platypus-TODO.md` 中多项已修复待办未勾销**
   - `brave` 统一层 `--include_domains` 转 `site:` 已在 `src/search/plan.ts`（`braveSiteQuery`）实现；
   - `PLATYPUS_RRF_COEFFICIENTS=""` 空串报 JSON 错误已在 `src/search/options.ts`（`weights` 中 `!raw.trim()`）修复；
   - `SKILL.md` 中「非 200 再试下一家」「英文资料优先使用 AnySearch」等旧文案均已同步更新。
3. **优先级权重 `2/1` 的语义描述与代码实现不一致（已知未决）**
   - `platypus-TODO.md` 称「权重 2 不是先选、是被选中概率更高」；但 `src/search/options.ts` 的 `selection()` 实际按 `b.weight - a.weight || a.tie - b.tie` 排序，属于**严格分档（权重 2 恒先于权重 1）+ 同权随机**。
4. **`references/search.md` 与 `src/search/` 的两处细节遗漏**
   - `references/search.md` 公共字段表只写了 `Keenable` 在 `180–10000` 内同步请求 `--snippet_max_chars`，漏写了 `src/search/plan.ts` 中 `Epochal` 同样会在 `1–10000` 内下推 `max_snippet_characters`。
   - `references/search.md` 描述 `failures[]` 脱敏范围时仅点名「AnySearch/Keenable 错误正文」，而 `src/search/adapters.ts` 实际对 `anysearch` 及 `REDACT_ERROR_BODY_PROVIDERS` 中的 6 家（`keenable`、`epochal`、`parallel`、`you`、`tinyfish`、`linkup`）全部丢弃非 200 错误正文。
5. **`source-code/package.json` 存在未使用依赖**
   - `devDependencies` 中声明了 `tldts`，但 `src/` 源码未引用该包（域名校验实际使用 Node 内置 `domainToASCII` + 正则）。
6. **`docs/research/` 相对路径目录位置**
   - `~/workspace/platypus/` 本机目录无 `docs/` 子目录（`docs/research/` 位于脱敏同步目录 `~/workspace/platypus-github/docs/research/`）；`tasks/README.md` 中的相对链接在同步到 `platypus-github/` 后生效。
