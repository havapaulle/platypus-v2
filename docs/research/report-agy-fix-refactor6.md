# Platypus v2 第六轮修复报告

2026-12-25 · 对照第五轮复验报告 [`report-astra-reaccept-refactor5.md`](/home/hatch/workspace/platypus-analysis/report-astra-reaccept-refactor5.md) 归类根因并修复 `~/workspace/platypus/` 源码、属性测试、文档与交付产物 `scripts/platypus.js`。

---

## 1. 复验反例根因分类与修复方案

### 1.1 F3 链接目标校验（14 次改址误放行 + 2 次等价写法误拒绝）

第五轮复验的 7 组改址样本（JSON/SSE 共 14 次误放行）与 1 组等价样本（2 次误拒绝），归结为 5 类根因，统一在 `source-code/src/ai/links.ts` 按**渲染上下文**重写目标提取与规范化逻辑：

| 根因类别 | 对应第五轮反例 | 旧实现缺陷 | 修复方案 |
|---|---|---|---|
| **A. 显式相对路径被误当成 GFM 裸 `www.` 域名**（6/14 误放行） | `[源](http://www.site.test/v1)` ↔ `[源](www.site.test/v1)`、`<a href="www.site.test/v1">源</a>` | `normalizeLinkTarget` 不区分上下文，对所有 `www.` 开头目标一律补 `http://`；同时纯文本扫描 `BARE_WWW_RE` 还会从 `https://www.x` 中重复抽出 `http://www.x` | 引入显式上下文 `LinkTargetContext`（`markdown` / `html-attr` / `autolink` / `bare-autolink`）：仅 `bare-autolink` 允许对裸 `www.` 补 `http://`；Markdown 显式目标与 HTML 链接属性按相对路径解析；纯文本兜底合并为单遍 `BARE_URL_RE`，`https?://` 优先匹配且排除前导 `/ : @` |
| **B. 空目标被静默忽略，混淆为“删掉链接”**（4/14 误放行） | `[源](/article)` → `[源]()`、`<a href="">源</a>` | `if (rawHref)` / `if (!target) return ''` 丢弃空串，使输出链接集合为空而放行 | `markdown` 与 `html-attr` 上下文保留空目标（`[源]()`、`[源](<>)`、`![图]()`、`[r]: <>`、`<a href="">`、`<a href>`），通过双协议合成基准地址解析为当前文档目标，与 `/article` 严格区分；真正删除链接（输出纯文本）仍返回空集合并正常放行 |
| **C. 自动链接中的 HTML 实体被错误解码**（2/14 误放行） | `<https://site.test/?a=1&b=2>` → `<https://site.test/?a=1&amp;b=2>` | 所有目标统一执行 `decodeHTMLStrict`，违背 CommonMark/GFM 自动链接实体按字面处理的规则 | 按上下文区分实体解码：`autolink` / `bare-autolink` 不解码（字面保留）；`markdown` 使用 `decodeHTMLStrict` 并按 CommonMark 编码 `\` 为 `%5C`；`html-attr` 使用 `decodeHTMLAttribute`（精准区分 `&reg=us` 不解码与 `&reg&` 解码） |
| **D. HTML `srcset` 无条件按逗号切分破坏 URL 内逗号**（2/14 误放行） | `<img srcset="/pic,a.png 1x">` → `<img srcset="/pic 1x">` | `rawSet.split(',')` 把 `/pic,a.png` 拆成 `/pic` 和 `a.png`，同时用正则扫 HTML 属性易误匹配 `data-href` 或被引号内 `>` 截断 | 新增符合 WHATWG HTML Standard §4.8.4.2.1 的 `parseSrcsetUrls` 与逐字符 HTML 标签/属性词法扫描器 `collectHtmlTargets`：先按 HTML 属性解码一次再解析 `srcset` 候选（保留 URL 内逗号，仅在末尾逗号或括号外描述符后逗号切分），支持引号内 `>`、多行标签、布尔空属性及跳过 HTML 注释 |
| **E. 相对路径未按 WHATWG URL 规范化导致等价写法误拒**（2/2 误拒绝） | `[源](</path a>)` → `[源](/path%20a)` | 相对路径原样返回字符串，未做浏览器一致的百分号编码、点段归一化及方案相对地址区分 | 采用双协议 RFC 2606 合成基准（`https://` 与 `http://` + 16 层路径段）执行 WHATWG `URL.parse`：等价相对路径（如 `</path a>` ↔ `/path%20a`、`./v1` ↔ `v1`、`/a/c/../b` ↔ `/a/b`、`/中文` ↔ `/%E4%B8%AD%E6%96%87`）归一为同一目标；同时严格区分 `//host`、`https://host`、`http://host`、`/path`、`../a`、`../../a`、`#`、`?` 与空目标 |

### 1.2 F2 非阻断项：AI 错误日志固定标签边界

| 编号 | 复验现象 | 根因 | 修复内容 |
|---|---|---|---|
| **F2 日志标签边界** | 未选渠道配置与 `ai-clean` 重合的 1–2 字符短值时，`ai-clean(<model>)` 固定前缀被连带遮蔽 | `source-code/src/ai/failure.ts` 对完整 `channel` 字符串调用 `sanitizeSecretText` | 新增 `sanitizeChannelLabel`：保留固定字面框架 `ai-clean` / `ai-clean(...)`，仅对括号内的动态模型名与日志正文做脱敏；模型名本身含敏感值时仍会被脱敏 |

---

## 2. 修改文件清单

- `source-code/src/ai/links.ts`：重构上下文感知链接目标规范化、`parseSrcsetUrls`、`collectHtmlTargets` 与单遍 `BARE_URL_RE` 扫描。
- `source-code/src/ai/failure.ts`：新增 `sanitizeChannelLabel`，隔离固定日志标签前缀与动态模型名脱敏。
- `source-code/src/search/search.test.ts`：新增 `Refactor6` 单元测试、等价类属性矩阵、JSON/SSE 回环端到端测试及 F2 短密钥标签边界测试。
- `detail.md`：同步第 3 节 `ai/links.ts` 模块说明。
- `scripts/platypus.js`：重新构建的单文件 CJS 交付产物（`198861` 字节，SHA-256 `a80ac08494bb929c41c16136ba719fa07ccdfe45c4eba681818ab9c5e4c08e24`，仅 `require("node:*")` 内置模块，含 `entities` 与 `marked` 完整 LICENSE）。

---

## 3. 测试与独立 CLI 离线验证结果

### 3.1 类型检查、Lint、单元测试与构建

在 `~/workspace/platypus/source-code/` 执行：

```bash
npm run typecheck && npm run lint && npm test && npm run build
```

- `tsc --noEmit`：0 错误。
- `biome check src build.mjs`：36 文件通过，0 告警。
- `npm test`：**14/14 通过（0 失败，0 跳过）**。新增 `Refactor6` 覆盖：
  - 第五轮全部 7 组改址样本、1 组等价样本及负对照的逐项校验。
  - 15 个浏览器渲染等价类（覆盖 `http://www`、`https://www`、`//www`、相对 `www.`、根相对 `/www.`、空目标、`#`、已解码/字面 `&amp;`、`srcset` 内逗号/截断、空格/Unicode 编码路径、`../a` vs `../../a`）两两交叉矩阵，合计 **2809 次**同等价类放行与跨等价类拦截校验（加上 `Refactor5` 的 5876 次矩阵校验，两套属性矩阵合计覆盖 8685 次目标比对）。
  - `parseSrcsetUrls` 边界单测、HTML 词法器边界（`data-href`、引号内 `>`、多行标签、注释、Markdown 与 HTML 实体/反斜杠差异）。
  - JSON 与 SSE 回环端到端回归 + F2 短密钥（`ai`、`a`、`cl`、`-`）日志标签边界回归。
- `npm run build`：成功生成 `scripts/platypus.js`。

### 3.2 独立解包 CLI 离线端到端验证

将 `scripts/platypus.js` 复制至独立空临时目录（脱离 `source-code/` 与 `node_modules`），使用本机回环 HTTP 搜索/模型服务（JSON 与分两段带 `[DONE]` 的 SSE）、独立 `TMPDIR` 与合成 `--env` 文件执行真实子进程：

- **改址拦截 16/16 通过**（第五轮全部 7 组改址 × 2 协议 = 14 次，外加 `[源](</path a>)` → `[源](/path%20b)` 负对照 × 2 协议 = 2 次）：全部退出 0、`ok=true`、`ai.status="failed"`、`ai.reason="ai_invalid_output"`、生成 0600 权限单行脱敏错误日志（含链接诊断、无合成凭据）、`results` 逐项深比等于无 AI 基线且无任何 `cleaned_snippet`。
- **等价与合法保留 12/12 通过**（含 `[源](</path a>)` → `[源](/path%20a)` × 2 协议 = 2 次、删去链接纯文本摘要、`<https://...&b=2>` → `[源](...&amp;b=2)`、原样保留 `srcset` 与 `www.` 对照）：全部退出 0、`ai.status="ok"`、`ai.reason=null`、`ai_error_log=null`、两条准确回填且去掉 `cleaned_snippet` 后与基线深比一致。
- **F2 短配置标签边界 4/4 通过**（`ai`、`a`、`cl`、`-`）：日志行均完整保留 `ai-clean(qwen3_pro)` 标签，同时上游错误中的合成敏感字段被脱敏。

---

## 4. 安全与清理说明

- 全程未读取、访问或输出 `~/workspace/platypus/.env` 中的任何内容；所有验证均使用独立合成占位值。
- 临时验证目录与探针文件已全部清理，工作区无多余残留文件。
