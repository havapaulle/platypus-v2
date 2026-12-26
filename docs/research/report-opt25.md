# Platypus 优化 2 + 优化 5 实施与验收报告

**日期**：2026-12-26  
**工作目录**：`~/platypus-work/platypus`

---

## 1. 优化 2：按查询语言切分 RRF 权重

### 1.1 设计与实现
- **代码位置**：`source-code/src/search/options.ts`
- **新增环境变量**：`PLATYPUS_RRF_COEFFICIENTS_ZH`、`PLATYPUS_RRF_COEFFICIENTS_EN`（JSON 对象，渠道名 → 正有限数）。
- **查询语言判断口径**（`detectQueryLanguage`）：
  - 以查询串的**非空白 Unicode 码点**（`for...of` 遍历，跳过 `\s`）为分母，数字、标点、符号及其他语种均计入分母，避免 UTF-16 代理对拆字误差。
  - 中文汉字（`\p{Script=Han}`）占分母 **≥ 51%**（整数比较 `han * 100 >= total * 51`）→ `'zh'`。
  - ASCII 英文字母（`[A-Za-z]`）占分母 **≥ 51%**（`latin * 100 >= total * 51`）→ `'en'`。
  - 其余情况（空串、纯数字/标点、中英混写均不足 51%、其他语种等）→ `'other'`。
- **优先级与回退链**：
  1. `zh` 且 `PLATYPUS_RRF_COEFFICIENTS_ZH` 非空 → 读取 `_ZH` 局部覆盖默认系数；
  2. `en` 且 `PLATYPUS_RRF_COEFFICIENTS_EN` 非空 → 读取 `_EN` 局部覆盖默认系数；
  3. 判为 `other` 或对应语言专用变量未设置/全空白 → 回退 `PLATYPUS_RRF_COEFFICIENTS`；
  4. 以上均未设置/全空白 → 使用 `DEFAULT_RRF_COEFFICIENTS`。
- **校验与作用域**：沿用现有规则（未知渠道、非正数、非有限数、非法 JSON 预检抛 `PreflightError`，错误文案指明具体环境变量名），仅在 `fusion` 模式生效，`single` 模式忽略。

---

## 2. 优化 5：强制轻量化不可见 Unicode 清洗

### 2.1 设计与实现
- **代码位置**：`source-code/src/search/filter.ts`、`source-code/src/search/executor.ts`
- **清洗字符集**（`stripUnsafeInvisible`）：
  - **强制删除**：Bidi 嵌入/覆写符 `U+202A–U+202E`、Bidi 隔离符 `U+2066–U+2069`、Unicode Tags `U+E0000–U+E007F`、`U+200B`（ZWSP）、`U+2060`（WJ）、`U+FEFF`（BOM）、`U+00AD`（SHY）、C0 控制符（`U+0000–U+0008`、`U+000B`、`U+000C`、`U+000E–U+001F`）与 DEL/C1 控制符（`U+007F–U+009F`）。
  - **明确保留**：`\t`、`\n`、`\r`、`U+200C`（ZWNJ）、`U+200D`（ZWJ）、`U+200E`/`U+200F`（LRM/RLM）、`U+FE0F`（VS16）。
- **清洗落点**：
  - `display()`（HTML 实体解码后、NFC 与空白折叠前）与 `truncateSnippet()`（`--snippet_max_chars` 截断前）均调用 `stripUnsafeInvisible()`；
  - `executor.ts` 在 `adapter.mapHit()` 返回后、`rejectRow()`（含 `--title_contains` 匹配）前统一执行 `sanitizeHitFields()` 兜底清洗 `title` 与 `snippet`，覆盖不经 `display()` 的 HTML 渠道（`bing_web`、`quark`），并确保后续 AI 清洗（`ai/clean.ts`）以清洗后的 `snippet` 作为一致长度校验基准。

---

## 3. 文档同步

已同步更新：
- `detail.md`（更新 D6 与 `search/filter.ts`、`search/options.ts` 架构说明）
- `SKILL.md`（更新分语言 RRF 变量与强制轻量清洗说明）
- `references/config.md`（补充 `PLATYPUS_RRF_COEFFICIENTS_ZH` / `_EN`、非空白 Unicode 码点 `≥51%` 判定口径与回退链）
- `references/search.md`（补充 RRF 分语言配置与强制不可见 Unicode 清洗落点及字符集）

---

## 4. 自动化验收

在 `source-code/` 执行 `npm run typecheck && npm run lint && npm test && npm run build` 全部通过：
- **typecheck**：`tsc --noEmit` 通过（0 错误）
- **lint**：`biome check src build.mjs` 通过（37 files，0 errors / 0 warnings）
- **test**：**54 / 54** 通过（新增 4 组专项测试覆盖优化 2 语言判定/51% 临界/中英混写/纯数字/代理对/环境变量优先级与融合排序反转，以及优化 5 全字符类删除/Emoji ZWJ 与波斯语 ZWNJ 保留/截断前清洗/`title_contains` 跨 JSON 与 HTML 渠道匹配/AI 长度校验基准一致）
- **build**：成功生成单文件零依赖产物 `scripts/platypus.js`

---

## 5. 真实抽测（禁 `--sanitized_by_ai`）

| 抽测项 | 命令与覆盖环境变量 | 结果摘要 | 不可见字符残留 | AI 状态 |
|---|---|---|---:|---|
| **`all` 中文** | `PLATYPUS_RRF_COEFFICIENTS_ZH='{"exa":2.0,"quark":0.9}' node scripts/platypus.js --env .env --provider all --search "人工智能大模型推理优化技术" --limit 5` | `ok: true`，13/14 渠道成功（`epochal` HTTP 403），`unique_candidates: 62`，`results: 5`；生效系数 `exa=2`、`quark=0.9`、其余默认 | 0 | `disabled` |
| **`clevel` 英文** | `PLATYPUS_RRF_COEFFICIENTS_EN='{"parallel_free":1.2}' node scripts/platypus.js --provider clevel --search "Node.js fetch AbortSignal timeout" --limit 5` | `ok: true`，3/3 免 Key 渠道全通（`bing_web`, `parallel_free`, `quark`），`unique_candidates: 30`，`results: 5`；生效系数 `parallel_free=1.2`、`bing_web=0.5`、`quark=0.5` | 0 | `disabled` |
