# Platypus 简化实施与验收报告

日期：2026-12-25  
项目路径：`/home/dev/platypus-work/platypus`  
方案依据：`/home/dev/platypus-work/platypus/simplify-review.md`

---

## 1. 结论总览

已完成 `simplify-review.md` 五项简化方向的完整核查、缺口修复、测试补齐、文档同步、依赖检查、构建重建与端到端契约验收；全程未读取或暴露 `platypus/.env` 中的任何密钥，也未发起真实付费上游请求。

| 验收项 | 状态 | 说明 |
|---|---|---|
| `npm install`（`source-code/`） | 通过 | 依赖就绪，0 vulnerabilities |
| `npm run typecheck` | 通过 | `tsc --noEmit` 0 错误 |
| `npm run lint` | 通过 | `biome check src build.mjs` 34 个文件 0 错误 |
| `npm test` | 通过 | `search.test.ts` 18/18 通过 |
| `npm run build` | 通过 | 由 `build.mjs` 重建 `scripts/platypus.js`（仅 `node:` 内置依赖） |
| 产物 CLI & 独立脚本 E2E 验收 | 通过 | 3/3 套件通过（含 `platypus.js`、`zhihu.js`、`doubao.js` 及文档链接校验） |

---

## 2. 本轮核查并修复的关键缺口

### 2.1 类型收窄、保留名与 CLI 解析
- **`source-code/src/search/types.ts` & `options.ts`**：移除 `Selection` 中未使用的 `origin` 字段，将 `SearchRequestDTO` 拆分为 `SingleSearchRequestDTO | FusionSearchRequestDTO` 区分类型（多渠道模式下 `extension` 与 `patch` 在类型层为 `never`）。
- **`source-code/src/search/flags.ts`**：将全局选项及命令保留名（`env`、`sanitized_by_ai`、`prompt`、`ai-timeout`、`provider-timeout`、`ai`、`list`、`search`）纳入 `RESERVED_FLAGS`，注册期防止任何渠道专属参数与全局保留名冲突。
- **`source-code/src/index.ts`**：
  - 兼容 `--provider=exa --help` 形式查看单渠道帮助（无需配置）。
  - 同步拦截 `--ai=...` 等号形式（与 `--ai` 一致给出改名 `--sanitized_by_ai` 迁移提示），避免落入未知专属参数分支。
- **`source-code/src/search/schema.ts`**：
  - 修复非法专属路径报错仍残留旧前缀 `--<provider>.<path>` 的问题，统一输出短路径 `--<path>`。
  - 补全 `formatProviderHelp` 输出：展示参数范围（`min`/`max`、`maxItems`、`maxLength`）、互斥组（`excludes`）及渠道受保护路径（`protectedPaths`）。
  - `deepCloneJson` / `setLeafPath` 改用 `Object.defineProperty` 写入自有属性，避免原型链污染。

### 2.2 JSON 逃生通道边界与跨字段联动（`--extra-json` / `--extra-json-file`）
- **`source-code/src/search/patch.ts`**：
  - 修复 `applyPatch` 路径保护对静态 `protectedPaths` 后代/祖先判断缺陷：统一合并 `protectedPaths` 与 `generatedLeafPaths`，严格拒绝同路径、后代写入以及用 `{}` / `[]` / `null` / 标量整体替换受保护祖先；保留递归合并容器写入未受保护兄弟叶的能力。
  - 修复 `mergeObjectInto` 允许对象与非对象互相覆盖的问题，现明确报 `PreflightError`。
  - 在 `Object.create(null)` 沙箱对象中执行合并后再导出为普通纯对象，防止原型污染并保持结构可比较。
  - `loadPatchFileSync` 改为单次 `openSync` + 循环 `readSync` 限长读取，并使用 `TextDecoder('utf-8', { fatal: true })` 严格校验 UTF-8。
  - `parseString` 捕获转义异常并统一包装为 `PatchSyntaxError`，`parseObject` 重复键不再回显原始输入文本，避免泄露原生解析器异常或敏感片段。
  - 补充传输/鉴权/流式黑名单变体（`streaming`、`followredirects`、`bearer`、`credential`、`credentials`）及 GET 渠道合并后总查询串长度上限校验。
- **跨字段与解析器联动下沉至 `plan()` 合并后校验**：
  - `source-code/src/providers/tavily.ts`：`days` 依赖 `topic=news` 以及 `days`/`time_range` 与公共日期互斥校验，对 CLI 专属参数和 `--extra-json` 同等生效。
  - `source-code/src/providers/tinyfish.ts`：`recency_minutes`、`domain_type=research_paper` 与公共日期互斥校验对 `--extra-json` 生效。
  - `source-code/src/providers/perplexity.ts`：`search_recency_filter` 与公共日期互斥校验对 `--extra-json` 生效。
  - `source-code/src/providers/keenable.ts`：`safety_mode`（`moderate`/`strict`）与 `disable_cards=true` 互斥校验对 `--extra-json` 生效。
  - `source-code/src/providers/brave.ts`：校验最终 `result_filter` 必须为 `web` 或 `news`，阻止 `--extra-json` 传入无法解析的榜型，同时支持通过补丁切换 `news` 解析器。

### 2.3 知乎 / 豆包独立脚本加固（`scripts/zhihu.js`、`scripts/doubao.js`）
- 改为单次限长 `openSync`/`readSync`（64 KiB）并启用 `TextDecoder('utf-8', { fatal: true })` 严格校验 UTF-8，显式拒绝 URL、`file:` 与 `/dev/` 路径。
- 响应读取改为流式分块限长（`readBoundedBody`，4 MiB），超限时立即取消流并报 `too_large`，避免先整包读入内存。
- 凭据回显检测同时核对 `Buffer` 字节与 UTF-8 文本，未触发回显时直接将原始 `Buffer` 逐字节写入 `stdout`，保证响应字节完全一致。
- 仅在 `require.main !== module` 时导出测试钩子，CLI 直接执行时始终锁定官方 HTTPS 端点、进程环境变量与内置 `fetch`，不引入可覆盖端点的环境变量。

### 2.4 文档同步
- `references/install.md`：发布白名单补齐 `scripts/zhihu.js`、`scripts/doubao.js`，与目录树及 `source-code/README.md` 一致。
- `references/provider/anysearch/common.md` & `references/provider/anysearch/advanced.md`：同步说明 `--extra-json` / `--extra-json-file` 单渠道受限补丁边界（不再写死“完全不可传入”）。
- `references/provider/perplexity/advanced.md`：将过时的“数组参数传 JSON 字符串”更正为 v2 重复传参规范。
- 全面复核 `SKILL.md`、`detail.md`、`references/{search,config,install,ai-troubleshooting}.md`、`references/provider/*/{common,advanced}.md` 及 `source-code/README.md`，确认无旧 `--<provider>.*` 前缀、旧 `--ai` 开关、旧 `search <provider>` 入口、多渠道专属参数示例或死链。

---

## 3. 测试覆盖与验证记录

### 3.1 主项目测试（`source-code/src/search/search.test.ts`，18/18 通过）
- 注册表 11 家网页渠道校验（排除 `ollama`、`jina`、`zhihu`、`doubao`）及 `formatProviderHelp` 范围/上限/受保护路径断言。
- 24 项原 `named` 选项在逗号多渠道与 `all` 模式下的全量拒绝回归；仅单家有配置的多渠道仍拒绝专属参数；参数顺序无关（专属参数置于 `--provider` 之前）；`=` 语法处理 `--` 开头值；旧 `--exa.type` 与非法路径报错前缀校验。
- `--extra-json` / `--extra-json-file` 全边界：未知业务字段透传并保留默认兄弟叶、对象/非对象互斥拒绝、Parallel `advanced_settings` 与 Linkup `outputType` 静态保护、受保护祖先与未保护兄弟叶区分、数组内禁用字段、重复键/尾随内容/超深/非有限数/非法转义无回显、文件非法 UTF-8/超限/目录/设备/URL 拒绝、多渠道读文件前拒绝、以及 Tavily/TinyFish/Perplexity/Keenable/Brave 五家跨字段与榜型约束验证。
- 原有日期闭区间（D2）、三态响应与脱敏（D5）、RRF/去重/主机限额守恒、AI 清洗片段投影/链接防篡改/日志 I/O 容错（D6）全部通过。

### 3.2 产物与独立脚本端到端验收（3/3 套件通过）
- `scripts/platypus.js`：`--help`、`--provider exa --help` / `--provider=exa --help`、`list`（仅输出 11 家网页渠道顺序，忽略知乎/豆包 key）、`--ai` / `--ai=true` / `--sanitized_by_ai=true` / 单独 `--prompt` / `--ai-timeout` / `list --sanitized_by_ai` / `search zhihu|doubao|exa` / 旧 `--exa.type` / 多渠道专属参数与补丁互斥均退出 1 且 stdout 为空；本地 Mock HTTP 验证 Exa + `--extra-json` + `--sanitized_by_ai` 全链路通过。
- `scripts/zhihu.js` & `scripts/doubao.js`：`--help`、参数/文件/非法 UTF-8/数组/超限/无环境变量（含同目录 `.env` 不自动加载）校验；本地 Mock HTTP 验证原始请求体原样转发、`Bearer` 鉴权与知乎 `X-Request-Timestamp`、200（含豆包业务错误）逐字节原样输出、302 重定向拒绝、401 非 2xx 弃体脱敏、响应超限截断、超时中断及凭据回显整份阻断。
- 活跃文档相对链接完整性校验通过（0 死链）。
