# Platypus 优化 2 + 优化 5 审查报告

**审查日期**：2026-12-26  
**审查对象**：`~/platypus-work/platypus`（对照 `~/platypus-bench/report-opt25.md` 逐段核验）  
**审查约束**：只审查不改代码；全程禁用 `--sanitized_by_ai`

---

## 验收结论

**结论：通过（可验收）**

- **阻断项（Blocker / High）**：0
- **中危项（Medium）**：0
- **低危观察项 / 后续可选加固（Minor）**：2（均为 HTML 渠道边界格式一致性细节，不影响核心安全目标与现有验收标准）

优化 2（按查询语言切分 RRF 权重）与优化 5（强制轻量化不可见 Unicode 清洗）的源码实现、单测覆盖、文档同步及单文件产物 `scripts/platypus.js` 均与 `report-opt25.md` 描述一致；`typecheck`、`lint`、`test` 全量复跑通过。

---

## 逐段落盘（对照 `report-opt25.md`）

### 第 1 节：优化 2 — 按查询语言切分 RRF 权重

**核验文件**：`source-code/src/search/options.ts`、`source-code/src/search/executor.ts`、`source-code/src/search/fuse.ts`、`source-code/src/search/search.test.ts`

1. **语言判断 51% 边界（`detectQueryLanguage`，`options.ts:44-60`）**：**通过**
   - 使用 `for (const ch of query)` 按 Unicode 码点遍历，UTF-16 代理对（如 CJK Extension B `𠀀`、Emoji `😀`）各计 1 码点，无拆字误差。
   - 使用 `/\s/u.test(ch)` 过滤全部 Unicode 空白（含空格、`\t`、`\n`、`\r`、NBSP、全角空格等），数字、标点、符号及其他语种字符均计入分母 `total`。
   - 汉字统计 `/\p{Script=Han}/u` 与 ASCII 英文统计 `/^[A-Za-z]$/u` 严格互斥（`han + latin <= total`），数学上不可能同时达到 ≥51%，不存在判定顺序歧义。
   - 采用整数乘法 `han * 100 >= total * 51` 与 `latin * 100 >= total * 51`，避免浮点精度误差；`total === 0` 返回 `'other'`。
   - 临界点实核：`51/100`（51%）命中、`50/100`（50%）落 `'other'`、`51/101`（50.495%）落 `'other'`、`52/101`（51.485%）命中，单测均已覆盖。
2. **系数优先级回退链（`resolveCoefficientsConfig` & `parseCoefficients`，`options.ts:62-104`）**：**通过**
   - 优先级链路与报告一致：
     1. `zh` 且 `PLATYPUS_RRF_COEFFICIENTS_ZH?.trim()` 非空 → 使用 `_ZH` 局部覆盖 `DEFAULT_RRF_COEFFICIENTS`；
     2. `en` 且 `PLATYPUS_RRF_COEFFICIENTS_EN?.trim()` 非空 → 使用 `_EN` 局部覆盖 `DEFAULT_RRF_COEFFICIENTS`；
     3. `other` 或对应语言专用变量未设置/全空白 → 回退 `PLATYPUS_RRF_COEFFICIENTS` 局部覆盖默认系数；
     4. 以上皆空 → 保持 `DEFAULT_RRF_COEFFICIENTS`。
   - 确认 `_ZH`/`_EN` 命中时直接覆盖默认表而不叠加通用 `PLATYPUS_RRF_COEFFICIENTS`，与文档和测试口径一致。
   - 校验作用域确认：仅在 `selection.mode === 'fusion'`（含逗号多渠道、`alevel`/`blevel`/`clevel`、`all`）调用 `parseCoefficients`，`single` 模式完全忽略；仅校验实际生效的环境变量，非法 JSON、数组、`null`、未知渠道名（含 `__proto__`）、非正数、`NaN`/`Infinity` 均抛 `PreflightError` 并指明具体环境变量名。
   - 打包产物 `scripts/platypus.js` 零网络预检复核通过：`_ZH`、`_EN`、`other→通用回退` 三条分支均按预期报错并退出 1。

---

### 第 2 节：优化 5 — 强制轻量化不可见 Unicode 清洗

**核验文件**：`source-code/src/search/filter.ts`、`source-code/src/search/executor.ts`、`source-code/src/providers/*.ts`、`source-code/src/providers/helpers.ts`、`source-code/src/ai/clean.ts`

1. **清洗字符集（`UNSAFE_INVISIBLE_RE`，`filter.ts:13-15`）**：**通过**
   - 正则：`/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u00AD\u200B\u202A-\u202E\u2060\u2066-\u2069\uFEFF\u{E0000}-\u{E007F}]/gu`
   - 逐段核对强制删除集：
     - C0 控制符：`U+0000–U+0008`、`U+000B`、`U+000C`、`U+000E–U+001F`（跳过 `\t` `U+0009`、`\n` `U+000A`、`\r` `U+000D`）✓
     - DEL / C1 控制符：`U+007F–U+009F` ✓
     - 不可见噪音：`U+00AD`（SHY）、`U+200B`（ZWSP）、`U+2060`（WJ）、`U+FEFF`（BOM）✓
     - Bidi 嵌入/覆写与隔离：`U+202A–U+202E`、`U+2066–U+2069` ✓
     - Unicode Tags：`U+E0000–U+E007F`（已开启 `/u` 标志支持非 BMP 码点）✓
2. **Emoji / ZWNJ / 方向标记保留**：**通过**
   - `U+200C`（ZWNJ，波斯语等）、`U+200D`（ZWJ，复合 Emoji 如 `👨‍👩‍👧‍👦`、`😮‍💨`）、`U+200E`/`U+200F`（LRM/RLM）、`U+FE0F`（VS16，如 `🛠️`、`⚠️`）及 `\t`/`\n`/`\r` 均不在删除集合内，且均有对应单测断言。
3. **清洗落点与全渠道覆盖**：**通过（附 2 项 Minor 观察）**
   - `display()`（`filter.ts:30-32`）：`decodeHTML(text)` → `stripUnsafeInvisible(...)` → `normalize('NFC')` → 空白折叠 → `trim()`。实体解码后再清洗，可防 `&#x200B;` / `&shy;` 等实体绕过；12 家 JSON 渠道 `title` 与 `brave` 的 `snippet` 均经此链路。
   - `truncateSnippet()`（`filter.ts:84-93`）：先 `stripUnsafeInvisible(raw)` 再按码点截断 `maxChars`，确保不可见字符不占用截断配额、不误设 `truncated=true`。全部 14 家渠道 `snippet` 均经此函数。
   - `executor.ts:219-220`：在 `adapter.mapHit()` 返回后、`rejectRow()`（含 `--title_contains`）前统一调用 `sanitizeHitFields()`，覆盖不走 `display()` 的 HTML 渠道（`bing_web`、`quark`）的 `title`，并在 `snippet` 清洗为空时同步将 `truncated` 置 `false`。
   - `ai/clean.ts`：接收 RRF 融合后已清洗的 `results[].snippet`，长度校验 `Array.from(original).length` 与输入一致，基准统一。

#### Minor 观察项（非阻断）

1. **HTML 渠道（`bing_web`、`quark`）标题中「空格 + 不可见字符 + 空格」不会二次折叠空白**
   - 现象：`helpers.ts` 的 `normalizeHtmlText()` 先做 `NFC` 和 `\s+ → ' '` 折叠，随后 `executor.ts` 的 `sanitizeHitFields()` 仅做 `stripUnsafeInvisible(hit.title).trim()` 而未再次折叠空白或做 NFC。若 HTML 标题包含 `"Foo \u200B Bar"`，清洗后将变为 `"Foo  Bar"`（双空格），从而与 `display()` 归一化为单空格的 `--title_contains "Foo Bar"` 失配；若含 `e\u200B\u0301` 也不会二次合成 NFC。
   - 建议（后续可选）：在 `normalizeHtmlText()` 中先调用 `stripUnsafeInvisible()` 再 `normalize('NFC').replace(/\s+/gu, ' ').trim()`（或在 `sanitizeHitFields()` 对 `title` 做相同规范化），使 HTML 渠道与 JSON 渠道行为完全一致。
2. **`truncateSnippet()` 对「不可见字符包裹纯空白」未做 `.trim()`**
   - 现象：若上游 `snippet` 为 `"\u200B   \u200B"`，`asText()` 的 `.trim()` 无法去除两端 `\u200B`，`truncateSnippet()` 剥离 `\u200B` 后留下 `"   "`（非空字符串，不会转为 `null`）。AI 清洗侧已有 `if (snippet?.trim())` 兜底跳过，无功能事故，仅输出字段偶发纯空白 `snippet`。

---

### 第 3 节：文档同步

**核验文件**：`detail.md`、`SKILL.md`、`references/config.md`、`references/search.md`

- 四份文档均已同步更新优化 2（`_ZH`/`_EN` 变量、非空白 Unicode 码点 `≥51%` 判定口径、优先级回退链、`fusion` 作用域）与优化 5（完整删除/保留字符集、`mapHit` 后 / 截断与 `--title_contains` 前 / AI 长度校验基准一致的落点），与实现口径完全吻合，未见矛盾或遗漏。

---

### 第 4 节：自动化验收复跑

在 `~/platypus-work/platypus/source-code` 实测复跑（只读检查，未修改代码、未重新构建）：

| 检查项 | 执行命令 | 实测结果 | 与报告一致 |
|---|---|---|---|
| **typecheck** | `npm run typecheck` (`tsc --noEmit`) | 退出码 0，0 错误 | 一致 |
| **lint** | `npm run lint` (`biome check src build.mjs`) | 退出码 0，37 files，0 errors / 0 warnings | 一致 |
| **test** | `npm test` | 退出码 0，**54 / 54** 通过（含 4 组 Opt2/Opt5 专项测试，耗时 ~1.45s） | 一致 |
| **产物同步核验** | 检查 `scripts/platypus.js` 时间戳、正则/变量符号及 CLI 预检行为 | 时间戳 `2026-12-26 21:30` 与源码同步，含 `202A`/`E007F`/`Script=Han`/`PLATYPUS_RRF_COEFFICIENTS_ZH`/`_EN`，预检分支实测通过 | 一致 |

---

### 第 5 节：真实抽测记录核对

- 核对 `report-opt25.md` 第 5 节记录：两条抽测命令均未传 `--sanitized_by_ai`（`AI 状态: disabled`），分别覆盖中文 `all`（`_ZH` 覆盖 `exa=2.0, quark=0.9`）与英文 `clevel`（`_EN` 覆盖 `parallel_free=1.2`），不可见字符残留均为 0，符合约束与预期。
- 本次审查严格遵守「禁 `--sanitized_by_ai`」与「只审查不改代码」，未触发任何代码变更或 AI 清洗调用。
