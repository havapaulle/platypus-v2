# Platypus v2 涅槃重构实施报告（agy）

日期：2026-12-25  
任务书：[task-agy-refactor.md](../platypus/tasks/task-agy-refactor.md)  
设计基线：[design.md](../platypus/design.md)

---

## 1. 新架构说明

重构后 Platypus 采用清晰的六层流水线与显式 DTO/VO 契约（全部位于 `source-code/src/`，构建为单文件 CJS `scripts/platypus.js`）：

1. **CLI 解析层**（`src/index.ts`、`src/search/options.ts`）：解析全局选项、`list`、帮助（`--help` / `--provider <name> --help`）、特殊显式渠道（`search zhihu` / `search doubao`）及统一网页搜索 `SearchRequestDTO`。
2. **渠道原生参数转 JSON 融合层**（`src/search/schema.ts`）：按各渠道声明的 `OptionSpec` 对 `--<provider>.<field>[.<leaf>]` 做强类型解码（不从字符串猜类型）、作用域校验（`single` vs `named`）、受保护路径冲突拦截与叶子级 JSON 合并。
3. **静态注册表与适配器层**（`src/providers/registry.ts`、`src/providers/*.ts`、`src/search/executor.ts`）：单一登记点管理 11 家网页渠道（`WebProviderDescriptor` + `WebAdapter` + `Capabilities`）与 2 家特殊渠道（`SpecialProviderDescriptor`）。公共执行器提供独立超时、禁止重定向、全渠道非 200 响应体丢弃、逐行二次筛选与脱敏。
4. **RRF 融合层**（`src/search/fuse.ts`、`src/search/filter.ts`）：保守规范化 URL 去重（去追踪参数与普通锚点，保留 `#/`、`#!` 与疑似签名参数），单家保原序（`score: null`）、多家 RRF 计分 `Σ(coefficient / (60 + source_rank))`，全局 `max_per_host` 限额且保持 `received = accepted + duplicates + filtered` 统计守恒。
5. **AI 清洗层**（`src/ai/clean.ts`、`src/ai/failure.ts`）：在 RRF 之后对最终 `results[].snippet` 执行一次结构化清洗，校验 rank 一一对应与长度约束，保留原 `snippet` 并附加 `cleaned_snippet`；失败回退原结果并写入脱敏错误日志。
6. **统一响应 DTO v2**（`src/search/run.ts`、`src/search/types.ts`）：不可变三态归并，输出 `UnifiedResponseDTO`（`schema_version: 2`）。

---

## 2. 删除清单

| 类别 | 已删除内容 |
|---|---|
| 废弃渠道源码 | `source-code/src/providers/ollama.ts`、`source-code/src/providers/jina.ts` |
| 废弃渠道文档 | `references/provider/ollama/`（含 `common.md`, `advanced.md`）、`references/provider/jina/`（含 `common.md`, `advanced.md`） |
| 旧架构搜索模块 | `source-code/src/providers/types.ts`、`source-code/src/search/plan.ts`、`source-code/src/search/adapters.ts`、`source-code/src/search/results.ts` |
| 废弃功能与配置 | 优先级降级模式（`mode: 'priority'`）、`DEFAULT_PRIORITY_WEIGHTS`、`PLATYPUS_PRIORITY` 解析、11 家网页渠道的旧 `search <provider>` 原生命令、旧响应字段 `used_provider` 与跳过哨兵 `not_needed`、旧开区间日期语义、旧 `/tmp/platypus-error-*.json` 落盘路径 |

---

## 3. 用户决策逐项落地

- **D1（强制 `--provider`）**：`parseProviderSelection` 在缺少 `--provider` 时直接抛 `PreflightError`（写 stderr、退出 1、零请求）；支持单渠道、逗号多渠道与 `all`；禁止空项、重复、未知或特殊渠道名；`PLATYPUS_PRIORITY` 彻底不再读取。
- **D2（全部闭区间日期）**：`parseDateWindow` 统一生成闭区间 `[L, U]`：`--after` 含当天、`--before` 含当天、`--between S,E` 含首尾且允许 `S=E`，禁止混写与倒序。排他上游（Perplexity `U+1`、Tavily `L-1`/`U+1`）由各适配器反算，溢出在单家预检报错、多渠道跳过并记 `date_range_unrepresentable`。
- **D3（不留兼容）**：11 家网页渠道原生 `search <provider>` 命令已删除，误用时提示改用 `--provider <name> --search`；`zhihu`/`doubao` 保留 `search <zhihu|doubao>` 特殊显式入口，不进 `all`。`SKILL.md`、`references/`、`detail.md` 均已同步。
- **D4（专属参数融合）**：实现 `--<provider>.<field>[.<leaf>]` CLI→JSON 融合层；单家开放全部已声明参数，多渠道仅开放 `named` 安全参数，`all` 禁止专属参数；受保护路径与重复/越权参数在全批预检阶段拦截。`--provider <渠道> --help` 从 schema 自动生成。
- **D5（统一响应 JSON v2 三态）**：输出 `schema_version: 2`、`mode`、`ok`、`successful_providers`、`failures`、`skipped`、`providers`、`results`、`shortfall`、`shortfall_reason`、`ai`、`ai_error_log`。所有 11 家统一渠道非 200 响应体直接 cancel 丢弃，绝不泄露上游原文或凭据。
- **D6（RRF 后 AI 清洗 + 错误日志）**：AI 清洗位于 RRF 之后，不改变排序；成功附加 `cleaned_snippet` 且 `ai_error_log: null`；失败返回原结果（搜索成功退出 0），自动建目录 `$TMPDIR/platypus/` 并写入 `ai-errors-log-<uuid>.txt`，每行格式 `ISO时间戳 : ai-clean(<model>) : <脱敏错误>`，响应体 `ai_error_log` 返回该路径。

---

## 4. 离线测试与构建验证

在 `source-code/` 执行 `npm run typecheck && npm run lint && npm test && npm run build` 全部通过：

- `tsc --noEmit`：0 错误
- `biome check src build.mjs`：35 个文件 0 警告/0 错误
- `npm test`：9/9 套件全部通过，覆盖注册表、D1、D2 闭区间 11 家映射与极值跳过、D4 嵌套/数组/受保护路径/作用域、域名边界、D5 三态脱敏、全缺配置零请求、RRF 与统计守恒、D6 AI 清洗成功/失败及日志脱敏
- `npm run build`：成功生成无外部运行时依赖的单文件 `scripts/platypus.js`

---

## 5. 真实 Key 实测证据（全部脱敏，不含任何 Key）

使用 `~/workspace/platypus/.env` 对构建产物 `scripts/platypus.js` 实测（Parallel 仅在 `all` 中调用 1 次）：

1. **预检与删除验证**：
   - `list` 输出 13 家：`["anysearch","brave","doubao","epochal","exa","keenable","linkup","parallel","perplexity","tavily","tinyfish","you","zhihu"]`（无 `ollama`/`jina`）。
   - 省略 `--provider`、`search exa`、`--provider ollama`、`--provider jina` 均在预检阶段退出 1 且零请求。
2. **`--provider all`（11 家全量并发 RRF）**：
   - 查询 `"Node.js 22 LTS"`，`--limit 5`
   - 结果：`schema_version: 2`, `mode: "fusion"`, `ok: true`, **`successful_providers` 11/11 全成功**（`failures: []`, `skipped: []`），`unique_candidates: 42`，返回 5 条 RRF 排序结果（Top1 `score: 0.106944`, `https://nodejs.org/en/blog/release/v22.11.0`），`ai: { status: "disabled", reason: null }`, `ai_error_log: null`。
3. **单渠道专属参数（`exa`）**：
   - `--provider exa --search "TypeScript 5.8" --limit 2 --exa.type neural --exa.contents.highlights true`
   - 结果：`mode: "single"`, `ok: true`, `results_count: 2`, `score: null`, 首条命中官方 `typescript-5-8.html`。
4. **闭区间 `--between` 边界（`exa,tavily`）**：
   - `--provider exa,tavily --search "Node.js release" --between 2025-01-01,2026-12-25 --limit 3`
   - 结果：2/2 成功；`exa.time` 为 `startPublishedDate: "2025-01-01T00:00:00.000Z"`, `endPublishedDate: "2026-12-25T23:59:59.999Z"`；`tavily.time` 为 `start_date: "2024-12-31"`, `end_date: "2026-12-26"`, `filter_by_published_date: true`（闭区间反算精确）。
5. **AI 清洗成功（`tavily` + `--ai`）**：
   - `--ai --provider tavily --search "Node.js 22 LTS" --limit 2`
   - 结果：`ok: true`, `ai: { status: "ok", reason: null }`, `ai_error_log: null`；2 条结果均保留原 `snippet`（456 / 1000 字符）并附加精简 `cleaned_snippet`（424 / 490 字符），排序不变。
6. **AI 清洗故意失败（不可达本地端口覆盖 `PLATYPUS_AI_BASE_URL`）**：
   - 结果：`ok: true`（退出 0，原始结果完整保留且无 `cleaned_snippet`），`ai: { status: "failed", reason: "ai_failed" }`，`ai_error_log: "/tmp/platypus/ai-errors-log-586a45dd-d3e4-49de-938c-d4dd79d96fe9.txt"`。
   - 日志文件存在且内容符合格式：`2026-12-25T10:49:00.923Z : ai-clean(fast) : fetch failed`（无任何 key）。
