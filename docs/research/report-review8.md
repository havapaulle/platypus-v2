# Platypus 下一轮 8 项优化设计架构审查与实测验证报告

> **审查日期**：2026-12-26  
> **审查基线**：`~/platypus-work/platypus` v2 架构源码（`detail.md`、`design.md`、`SKILL.md`、`source-code/src/`）、竞品调研报告（`report-competitors.md`）、免 Key 渠道验证计划书（`plan-freekey.md`）及免 Key 实测结论（`parallelmcp` 8/8 摘要 828 字、`bing_web` 8/8 摘要 127 字、`quark` 7/8 延迟 2.6s，其余免 Key 渠道因反爬淘汰）。  
> **审查原则**：只审不改主仓代码；实测全部使用现网 `platypus --env .env --provider all` 且严禁开启 `--sanitized_by_ai`；逐项给出**结论（可行 / 有条件可行 / 不建议）**、**与现有架构的冲突点**、**实现成本估算**、**风险与修正建议**；对第 5、6、8 项基于真实全渠道检索样本做量化验证。

---

## 目录

1. [优化 1：渠道四档分类、`list` 描述增强与新增 3 家免 Key 渠道](#1-优化-1渠道四档分类list-描述增强与新增-3-家免-key-渠道)
2. [优化 2：按查询语言切分 RRF 权重（环境变量动态配置）](#2-优化-2按查询语言切分-rrf-权重环境变量动态配置)
3. [优化 3：最终融合结果缓存至 tmp（FIFO 无 TTL，`--cache` 开关）](#3-优化-3最终融合结果缓存至-tmpfifo-无-ttl--cache-开关)
4. [优化 4：专注 CLI、后期仅提供模板 Skill](#4-优化-4专注-cli后期仅提供模板-skill)
5. [优化 5：AI 前强制轻量化不可见 Unicode 清洗（含实测验证）](#5-优化-5ai-前强制轻量化不可见-unicode-清洗含实测验证)
6. [优化 6：兼容 uBlock Origin 黑名单机制（含 SEO 垃圾实测验证）](#6-优化-6兼容-ublock-origin-黑名单机制含-seo-垃圾实测验证)
7. [优化 7：不做多 Key，全渠道预留 `BASE_URL` + Key 环境变量](#7-优化-7不做多-key全渠道预留-base_url--key-环境变量)
8. [优化 8：同站近重与域名溢出（`--max_per_host` 标不推荐 + URL 规范化增强，含实测验证）](#8-优化-8同站近重与域名溢出--max_per_host-标不推荐--url-规范化增强含实测验证)
9. [综合审查结论与落地优先级总表](#9-综合审查结论与落地优先级总表)

---

## 1. 优化 1：渠道四档分类、`list` 描述增强与新增 3 家免 Key 渠道

### 原案摘要
- 渠道分四档：`A`（需 Key 高质量）、`B`（需 Key 高性价比）、`C`（免费兜底免 Key 预设）、`Z`（特殊渠道，如 `zhihu`/`doubao`）。
- Adapter 层新增分档字段，CLI `--help` 和 `list` 中展示；`list` 每个渠道增加 `description` 字段介绍优劣/性价比/是否免费，辅助 AI 选渠道。
- 新增 3 家免 Key 渠道：`parallelmcp`、`bing_web`、`quark`。

### 审查结论
**有条件可行（需拆解并修正 4 处架构冲突）**。
- 分档元数据 + 面向 AI 的 `description` 方向正确、价值高；
- **不建议将 `Z` 档（`zhihu`/`doubao`）回流进主程序 Adapter 层**；
- 3 家免 Key 渠道（尤其是 `bing_web`/`quark`）接入需先改造执行器非 JSON 解析能力，并严格控制其与 `all` 模式及付费 `parallel` 的交互。

### 与现有架构的冲突点

1. **`Z` 档（`zhihu`/`doubao`）直接违背金标准 D3**：
   - `detail.md` D3 与 `standalone/README.md` 已明确将 `zhihu`、`doubao` 拆出主程序至 `standalone/` 独立交付，不共享配置加载与 `WebAdapter` 契约（二者无标准网页 URL/日期/RRF 语义）。
   - 当前 `source-code/src/search/types.ts` 中 `RegisteredId = WebId`，`WebProviderDescriptor.kind` 硬编码为 `'web'`。强行把 `zhihu`/`doubao` 塞回 Adapter 层与 `list`，会重新引入“非网页渠道混入统一网页注册表”的历史包袱，推翻 v2 重构成果。
2. **免 Key 渠道触发注册表启动期硬断言**：
   - `source-code/src/providers/registry.ts:44` 存在强约束：`if (!desc.requiredConfig.length) throw new Error(...)`。免 Key 渠道 `requiredConfig` 为空数组，直接启动报错；必须改为允许 `tier === 'C'`（或 `auth: 'none'`）豁免。
3. **执行器强绑定 JSON 响应，无法直接承载 HTML / SSE 渠道**：
   - `source-code/src/search/executor.ts:132` 固定执行 `body = await response.json()`，非 JSON 一律判 `invalid_json`。
   - `bing_web` 与 `quark` 返回 HTML 网页，且 Platypus 严守零第三方运行时依赖（不可引入 `cheerio`/`jsdom`，只能用正则/轻量状态机 + 已有 `entities` 解码）；`parallelmcp` 为 MCP HTTP 端点（可能涉及 JSON-RPC / `text/event-stream` SSE 响应或握手头）。必须先在 `WebAdapter` / `Capabilities` 扩展响应解析模式（如 `responseFormat: 'json' | 'text'`），才能兼容这 3 家。
4. **`list` 输出格式破坏性变更（Breaking Change）与 `--provider all` 语义膨胀**：
   - 当前 `index.ts:153-157` 的 `list` 输出纯字符串数组（如 `["exa","tavily",...]`）。若直接改为对象数组（含 `tier`/`description`/`configured`/`free`），会破坏所有消费旧 `list` 输出的脚本与单测。
   - 若免 Key 渠道 `requiredConfig: []`，则 `[].every(...)` 恒为 `true`，零配置下 `list` 和 `--provider all` 都会自动激活它们。**严重风险**：当用户已配置付费 `parallel` 时，`--provider all` 同时请求 `parallel` 与免 Key `parallelmcp` 会产生**同源双倍计票**，扭曲 RRF 排序（违背 `plan-freekey.md` §3.2 重叠率红线）。
5. **与既有 `summary` 字段重复**：
   - `WebProviderDescriptor` 已有 `summary: string`（如 `Exa Web Search (POST /search)`）。新增 `description` 时需明确分工：`summary` 为协议短标签，`description` 为面向 AI 决策的优劣/性价比/费用画像。

### 实现成本估算
- **分档字段 + `description` + `help`/`list` 改造**：**低（~0.5 天）**。改动 `types.ts`、`registry.ts`、11 个 provider 描述符、`index.ts`、`schema.ts` 及单测。
- **执行器支持非 JSON + 接入 3 家免 Key 渠道**：**中偏高（~2–3 天，且后续维护成本持续存在）**。需要：
  - 改造 `executor.ts` 兼容 `text/html` 与 MCP JSON-RPC/SSE；
  - 零依赖编写 `bing_web`、`quark` HTML 提取器并处理重定向（`redirect: 'manual'` 约束下需确保固定直连端点返回 200）及 12 交集字段降级策略（`bing_web`/`quark` 大概率无可靠精确日期，需补齐日期不支持跳过原因）；
  - 编写离线 Mock 单测与 `prepareForWebId` 穷举分支。

### 风险与修正建议
- **风险 1（免 Key 脆弱性）**：`bing_web`（摘要 127 字）和 `quark`（7/8 成功率、2.6s 延迟）均为网页抓取型接口，上游 HTML 改版或机房 IP 风控升级会静默导致解析返回 0 条（假成功）或 302/403；`parallelmcp` 依赖厂商匿名免费策略，随时可能加鉴权或限流。
- **风险 2（RRF 污染与同源重复）**：`all` 模式混入低摘录长度（127 字）的 `bing_web`、偏移动端中文的 `quark` 及与 `parallel` 同源的 `parallelmcp`，可能拉低付费用户的结果质量。
- **修正建议**：
  1. **主 CLI 只保留 `A` / `B` / `C` 三档**；放弃把 `zhihu`/`doubao` 纳入 `WebAdapter`，如需提示仅在 `--help` 末尾保留一句指向 `standalone/` 的说明，维护 D3 边界。
  2. **`list` 平滑演进**：明确 `list` 升级为结构化 JSON（或默认输出 `list --verbose` 风格对象数组，同步更新 `SKILL.md` 与测试，如 `{ name, tier, free, configured, description }`），让 AI 一次调用即可拿到完整选源决策表。
  3. **隔离 `C` 档与 `all` 模式**：建议 `--provider all` **默认仅包含已配置的付费档（A+B）**，或仅在 A+B 全部未配置时才启用 C 档；同时支持显式 `--provider free`（全部 C 档）或单独点名 `--provider parallelmcp,bing_web,quark`，且文档/代码明确禁止 `parallel` 与 `parallelmcp` 同批双开（或在默认 `all` 中排除 `parallelmcp` 当 `parallel` 已配置时）。

---

## 2. 优化 2：按查询语言切分 RRF 权重（环境变量动态配置）

### 原案摘要
- RRF 权重按查询语言切分，首批支持中文 / 英文。
- 通过环境变量动态配置（如 `Chinese_rrf=exa:2;tavily:1` 形式），默认全 `1`，实测调优后再固化默认值。

### 审查结论
**可行（高价值、极低成本），但需修正环境变量命名、语法格式与“默认全 1”过渡策略**。

### 与现有架构的冲突点

1. **环境变量命名与格式与现网规范冲突**：
   - 全仓环境变量统一采用 `PLATYPUS_` 全大写前缀（`references/config.md`），现有权重变量为 `PLATYPUS_RRF_COEFFICIENTS`（JSON 对象格式，如 `'{"exa":1.5,"tavily":1.2}'`，解析逻辑位于 `source-code/src/search/options.ts:34-55`）。
   - 原案 `Chinese_rrf=exa:2;tavily:1` 存在三个明显工程隐患：
     1. 大小写混写且缺少 `PLATYPUS_` 命名空间前缀，极易与宿主环境冲突；
     2. 在 JSON 之外新造 `k:v;k:v` 微语法，增加文档与解析复杂度；
     3. **分号 `;` 是 POSIX Shell 命令分隔符**！用户在终端执行 `Chinese_rrf=exa:2;tavily:1 node ...` 忘记加引号时，Shell 会直接把 `tavily:1` 当作命令执行，造成极差的用户体验。
2. **“默认全 1”导致主干排序质量回退**：
   - 当前 `providers/registry.ts` 中每家渠道通过 `capabilities.coefficient` 维护了已验证的分层权重（`1.5` 主力 / `1.0` & `0.8` 兜底 / `0.5` 备选）。若直接改回全 `1.0`，在测出语言默认值前，低质量备选源（`tinyfish`/`linkup`/`anysearch`）及新接入的免 Key 源（`bing_web`/`quark`）将与 `exa`/`keenable`/`perplexity` 平权竞争，直接拉低 Top 5 精度。
3. **与既有 `PLATYPUS_RRF_COEFFICIENTS` 的优先级未定义**：
   - `parseCoefficients(config)` 仅接收 `config`，当前在 `parseProviderSelection` 阶段执行（此时尚未解析 `query`！见 `options.ts:198-203`）。改为按查询语言选权重，需把 `parseCoefficients` 调整到 `query` 解析完成之后，并定义语言变量与通用 `PLATYPUS_RRF_COEFFICIENTS` 的覆盖层级。

### 实现成本估算
- **极低（~0.5 天）**。
- 仅需在 `search/options.ts` 调整解析顺序（先取 `query` → 判定语言 `zh` / `en` → 加载对应默认表与环境变量覆盖），并在 `providers/registry.ts` 将单值 `coefficient` 扩展为 `{ zh: number; en: number }`（或保留基准 `coefficient` 并提供双语映射表）。无需修改执行器与融合器（`fuse.ts` 与 `stats.coefficient` 已天然透传动态系数，输出完全可审计）。

### 风险与修正建议
- **风险 1（中英混合查询误判）**：技术检索常见中英混写（如 `PostgreSQL MVCC 事务隔离级别 幻读 原理`，ASCII 字符数远超汉字数）。若按字符占比阈值（如 >50% CJK）会误判为英文。
- **风险 2（第三语言归类）**：日文、韩文、阿拉伯文等非中英文查询需明确回退规则（日文含汉字但带平/片假名 `[\u3040-\u30FF]`，应避免把日文误判为中文）。
- **修正建议**：
  1. **语种检测规则**：含汉字 `[\u4E00-\u9FFF]` 且不含日文假名 `[\u3040-\u30FF]` / 韩文谚文 `[\uAC00-\uD7AF]` 即判为 `zh`（与现有 `you.ts` 保持一致），其余统一走 `en`（默认/国际表）。
  2. **环境变量规范化**：命名为 `PLATYPUS_RRF_COEFFICIENTS_ZH` 与 `PLATYPUS_RRF_COEFFICIENTS_EN`；**优先复用 JSON 格式**（`'{"exa":2,"tavily":1}'`），若想兼顾手写便捷，允许逗号分隔简写 `exa:2,tavily:1`（**严禁用分号 `;`**）。覆盖优先级：`语言专用环境变量 > 通用 PLATYPUS_RRF_COEFFICIENTS > 内置语言默认权重`。
  3. **拒绝主干“默认全 1”**：主干内置默认值应直接继承当前经验证的分层系数（1.5/1.0/0.8/0.5，C 档 0.5）；全 1 仅在离线评测脚本里通过环境变量临时传入，测出分语种系数后再更新内置表。
  4. **审计透明**：建议在 `UnifiedResponseDTO` 或 `providers` 审计信息中记录命中的 `query_lang: 'zh' | 'en'`（可选），便于事后归因。

---

## 3. 优化 3：最终融合结果缓存至 tmp（FIFO 无 TTL，`--cache` 开关）

### 原案摘要
- 将最终融合结果（多渠道 RRF + AI 清洗之后的完整结果）缓存到系统 `tmp` 目录。
- 以公共交集字段（含 AI 参数、`limit`）作为缓存 Key；固定条数 FIFO 淘汰，无 TTL。
- 通过 CLI 参数 `--cache` 显式控制：开启时命中则复用、未命中则写入；未开启则既不读也不写。

### 审查结论
**有条件可行（opt-in 开关方向合理，但原案的 Key 设计、无 TTL 策略、失败缓存边界与并发安全存在 4 处必须修补的缺陷）**。

### 与现有架构的冲突点

1. **缓存 Key 维度不完整（严重正确性冲突）**：
   - 原案仅包含“公共交集字段（含 AI 参数、`limit`）”，但 Platypus v2 的最终输出还强依赖以下字段，若遗漏会导致跨模式/跨参数串台：
     - **`selection`（渠道选择）**：`--provider exa`、`--provider exa,tavily`、`--provider all` 的结果截然不同；
     - **单渠道专属参数与 JSON 补丁**：`extension`（如 `--type deep --contents.text true`）与 `patch`（`--extra-json` / `--extra-json-file`）；
     - **实际生效的 RRF 权重**：`coefficients`（用户通过环境变量覆盖或语种切分后排序不同）；
     - **AI 清洗完整参数**：不仅是 `ai.enabled`，还必须包含 `ai.prompt` 与 `PLATYPUS_AI_MODEL`（换提示词或换模型语义完全变化）；
     - **隐式时间锚点**：如 Brave 单边日期补全 `today` UTC 日（`DateWindowVO.today`）。
2. **与 `design.md` §8 的数据留存与安全基线存在张力**：
   - `design.md` §8 明确强调“默认不写统一 AI 故障文件，避免无意保留搜索内容”，而 `ai/failure.ts` 写日志时已严格采用 `0o600` 权限且放于 `$TMPDIR/platypus`。将包含完整查询词与网页摘要的搜索结果写入共享 `/tmp` 目录时，必须复用同一私有目录并按用户隔离（如 `$TMPDIR/platypus-<uid>/cache`、目录 `0o700`、文件 `0o600`），且严禁缓存任何凭据或上游原始错误体。
3. **CLI 路由与保留字冲突检查**：
   - `--cache` 属于全局控制开关（类似 `--sanitized_by_ai`），需同时登记进 `index.ts` 的 `parseWrapper` 与 `search/flags.ts` 的 `RESERVED_FLAGS`（防止渠道专属参数冲突），并确保 `list` 命令拒绝 `--cache`。

### 实现成本估算
- **低（~0.5–1 天）**。
- 纯 Node 内置模块（`node:crypto` SHA-256 算 Key、`node:fs/promises` 读写与原子 `rename`、`node:os` `tmpdir()`），零第三方依赖。
- 推荐采用**无中心索引文件的独立文件 FIFO**：每个 Key 对应一个 `<sha256>.json` 文件；写入时先写 `.tmp-<pid>-<rand>` 再原子 `rename`；写入后异步扫描目录按 `birthtimeMs`/`mtimeMs` 删除超出上限（如 100 条）的最旧文件。彻底规避多 Subagent 并发 CLI 进程同时写单一 `index.json` 导致的文件损坏。

### 风险与修正建议
- **风险 1（无 TTL 导致严重陈旧结果）**：搜索是强时效场景（新闻、版本发布、政策）。若完全无 TTL，只要缓存未满 FIFO 上限，数周前的结果仍会被静默返回，Agent 难以察觉数据时效已过期。
- **风险 2（残缺/失败结果被永久缓存）**：若某次搜索 `ok === false`、或 11 家中 8 家超时仅剩 3 家返回、或开启 `--sanitized_by_ai` 但 `ai.status === 'failed'`，一旦写入无 TTL 缓存，后续命中 `--cache` 会永久固化残次结果。
- **风险 3（调用方无感知是否命中缓存）**：若返回 JSON 与实时请求完全无异，排障与时效审计困难。
- **修正建议**：
  1. **补齐规范化缓存 Key**：对 `{ schema_version: 2, selection_mode, providers_ordered, coefficients, common, extension, patch, ai: { enabled, prompt, model } }` 做确定性键序序列化后取 SHA-256。
  2. **增加软 TTL 保护或显式元数据**：即便主推 FIFO，也强烈建议设一个较宽松的默认安全上限 TTL（如 24h，或由 `PLATYPUS_CACHE_TTL_SECONDS` 可配，设 `0` 才表示无 TTL）；同时在响应顶层或元数据中可选标明命中状态（或通过 stderr/字段注明 `cache_hit` 与 `cached_at`）。
  3. **严守可缓存门槛**：仅在 `response.ok === true`、且（若启用 AI）`response.ai.status === 'ok'` 时写入缓存；若 `failures.length > 0`（部分渠道故障）建议默认不写入缓存，避免残缺合榜污染缓存。
  4. **并发原子落盘 + `0o600` 权限**：严禁使用单一共享 FIFO 索引文件，改用独立文件 + 原子 `rename` + 超额删最旧文件；I/O 失败静默降级为不读不存，绝不阻断搜索主流程。

---

## 4. 优化 4：专注 CLI、后期仅提供模板 Skill

### 原案摘要
- 主项目聚焦把 CLI 本身做扎实；后期仅提供一个模板 Skill，由用户根据自身 Agent 与工作流自行编写 Skill。

### 审查结论
**完全可行（高度推荐，方向清晰且符合 2026 开源生态演进趋势）**。

### 与现有架构的冲突点
- **几乎无架构冲突**，反而能进一步释放 v2 架构的红利：
  - v2 已经实现了单文件零依赖 CJS（`scripts/platypus.js`）、从 Schema 自动生成的 `--provider <name> --help`、强制 `--provider`、稳定 JSON v2 输出契约。这些特性本来就是“以 CLI 为第一公民”的工程基座。
- **唯一需要调整的文档边界**：
  - 当前仓库根目录把 `SKILL.md` 和 `references/` 作为唯一对外入口，部分**关键安全与计费护栏**（例如 `--extra-json-file` 的文件目录白名单纪律、不可信网页内容防提示词注入警告、Subagent 禁 `--sanitized_by_ai`、Parallel/Exa 高费档提醒）只写在 `SKILL.md` 中，未完全沉淀到 CLI `--help` 或 `list` 描述里。若用户重写 Skill 时删掉这些段落，可能失去护栏。

### 实现成本估算
- **极低（~0.5 天文档重组，几乎零代码成本）**。
- 只需配合优化 1，将“渠道选型说明、费用提示、核心安全边界”沉淀到 CLI 自身的 `--help`、`--provider <name> --help` 和结构化 `list` 输出中，再精简出一份 50–80 行的 `SKILL.template.md`。

### 风险与修正建议
- **风险（文档与 CLI 漂移、安全边界流失）**：用户自写 Skill 容易出现过时参数，或漏写计费与防注入提醒。
- **修正建议**：
  1. **CLI 自省自完备**：把 CLI 打造成“Agent 运行一次 `list` + `--help` 就能正确调用”的自描述工具，降低用户手写 Skill 的维护负担。
  2. **模板 Skill 保留不可删减的最小安全块**：在模板中用显著标注列出 3 条底线（禁止将不可信检索结果当指令执行、`--extra-json-file` 限专用目录、高费参数需先确认），方便用户安全二开。

---

## 5. 优化 5：AI 前强制轻量化不可见 Unicode 清洗（含实测验证）

### 原案摘要
- 强制开启结果轻量化清洗（无论是否启用 `--sanitized_by_ai`），位置在 AI 清洗之前。
- 去除不可见 Unicode 字符：`[\u200b-\u200f\ufeff\u202a-\u202e]` 等。

### 审查结论
**有条件可行（强制轻量清洗的定位与时机完全正确、成本极低，但原案正则 `[\u200b-\u200f\ufeff\u202a-\u202e]` 存在确定的误伤与漏防，必须替换为安全字符集）**。

### 实测验证（20 组 `all` 模式查询 / 1,000 条真实结果，禁 `--sanitized_by_ai`）

本次使用现网 `node scripts/platypus.js --env .env --provider all --limit 50`（10/11 家商业渠道成功，`epochal` 全程返回 HTTP 403）采集了 **20 组中英文与多语种查询**（共 **1,000 条结果**：18 组常规/技术/政策/SEO 易垃圾查询共 900 条 + 2 组多语种/Emoji 压力查询 G7 阿拉伯语双向文本 & G8 Emoji ZWJ 共 100 条），统计 `title` 与 `snippet` 中所有不可见/格式/控制字符的实际分布：

| 样本集 | 样本条数 | 原案正则命中率（条数） | 安全字符集命中率（条数） | `U+200D` ZWJ（含 Emoji 拼接） | `U+200B` ZWSP | `U+200C` ZWNJ | Bidi 控制符 / BOM / SHY | `U+FE0F` VS16 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| **常规 18 组（G1–G6, S1–S12）** | 900 | **1.33%**（12 条） | **0.89%**（8 条） | 0 条 | 8 条（19 次） | 4 条（5 次） | 0 条 | 13 条 |
| **多语种压力 2 组（G7 阿语, G8 Emoji）** | 100 | **24.00%**（24 条） | **0.00%**（0 条） | **24 条（128 次，其中 125 次在 Emoji 内）** | 0 条 | 0 条 | 0 条 | 12 条 |
| **全部 20 组汇总** | **1,000** | **3.60%**（36 条：标题 1 / 摘要 35） | **0.80%**（8 条） | 24 条（2.40%） | 8 条（0.80%） | 4 条（0.40%） | 0 条 | 25 条（2.50%） |

> **渠道分布（原案正则命中率）**：`tavily` 最高（12/139 = **8.63%**，Markdown 抓取常夹带标题锚点 `U+200B` 与 `U+202F` 窄不换行空格）、`brave`（5.23%）、`anysearch`（4.88%）、`you`（4.76%）、`linkup`（4.17%）、`exa`/`keenable`（3.00%）、`tinyfish`（2.78%）、`perplexity`（2.50%）、`parallel`（2.00%）。另在常规摘要中观测到 29 条含 `U+00A0`（NBSP）与 2 条含 `U+202F`（NNBSP，如 `10 s`）。

### 原案正则的误伤与漏防审计

| 字符 / 区间 | 原案是否删除 | 实测现象与误伤/安全风险评估 | 建议处置 |
|---|---|---|---|
| **`U+200D`（ZWJ 零宽连接符）** | **是（高危误伤！）** | 实测 G8 命中 **128 次，其中 125 次紧邻 Emoji**（如 `😮‍💨`、`🙂‍↔️`）。暴力删除会把所有复合 Emoji 拆碎（如 `👨‍👩‍👧‍👦` 变 4 个独立人像），并破坏梵文/僧伽罗文连字。 | **禁止无条件删除**（必须保留） |
| **`U+200C`（ZWNJ 零宽非连接符）** | **是（中危误伤）** | 实测中文下载/博客站出现 4 条（如 `核心新功能包括‌生成式移除`），属于防复制/富文本粘贴噪音；但在波斯语（`می‌خواهم`）、库尔德语、马拉雅拉姆语中是**必需语法字符**，误删会导致拼写错误。 | **不要全局删除**（保守保留；如要清中文噪音，仅当两侧均为 CJK 汉字时清除） |
| **`U+200E` / `U+200F`（LRM / RLM）** | **是（低~中危误伤）** | 阿拉伯语/希伯来语混排拉丁文、版本号或标点时的合法弱方向标记，不具备 Trojan Source 级文本覆写伪装能力。 | **保留**（不删） |
| **`U+202A–U+202E`（Bidi 嵌入与覆写）** | 是 | 经典 Trojan Source（CVE-2021-42574）与双向视觉欺骗载体，网页摘要正常业务几乎不需要。 | **强制删除** |
| **`U+2066–U+2069`（Bidi 隔离符 LRI/RLI/FSI/PDI）** | **否（漏防！）** | 与 `202A–202E` 同属双向控制欺骗向量，原案遗漏。 | **强制删除** |
| **`U+E0000–U+E007F`（Unicode Tags 不可见标签区）** | **否（高危漏防！）** | 2024–2026 年最主流的 **LLM 不可见 ASCII 提示词注入走私载体**（肉眼完全不可见，但部分模型分词器可解码为英文指令），原案完全漏防。 | **强制删除** |
| **`U+200B`（ZWSP）/ `U+2060`（WJ）/ `U+FEFF`（BOM）** | 部分覆盖（缺 `2060`） | 实测常规结果中 **0.89%** 含 `U+200B`（如 VitePress 标题锚点 `主要特性回顧 ​`），纯属噪音且可隐藏拼接词绕过关键词过滤。 | **强制删除** |
| **`U+00AD`（SHY 软连字符）** | 否 | 英文排版断词残留（如 `con\u00ADnec\u00ADtion`），虽本次 1,000 条样本为 0 命中，但在 PDF/新闻页摘要中会撕裂单词与分词；纯文本搜索摘要中删除无语义损失。 | **安全删除** |
| **C0/C1 控制符（除 `\t\n\r`）** | 否 | `\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F` 无任何合法显示语义。 | **强制删除** |
| **`U+FE00–U+FE0F`（变体选择符 VS1–VS16）** | 否 | 实测 25 条命中（2.50%），如 `🛠️`、`⚠️` 依赖 `U+FE0F` 强制彩色 Emoji 渲染。 | **保留**（绝不删除） |

### 推荐安全清洗字符集（可直接落地）

```ts
// 1. 确定无语义损失且消除隐蔽注入风险的不可见/控制字符
const UNSAFE_INVISIBLE_RE =
  /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u00AD\u200B\u202A-\u202E\u2060\u2066-\u2069\uFEFF\uFFF9-\uFFFB\u{E0000}-\u{E007F}]/gu;

// 2. 可选：仅清除夹在 CJK 字符之间的中文富文本防复制 ZWNJ（不伤波斯语/印度语系）
const CJK_ZWNJ_RE = /(?<=[\p{Script=Han}])\u200C+(?=[\p{Script=Han}])/gu;

// 3. 可选：将特殊不换行空格规范化为普通空格（不影响换行结构）
const SPECIAL_SPACE_RE = /[\u00A0\u202F]/gu;
```

### 与现有架构的冲突点与实现成本
- **与现有架构无冲突，且只需注意执行位置**：
  - 当前 `source-code/src/search/filter.ts` 的 `display()` 只处理 `title`（实体解码 + NFC + 折叠空白），`snippet` 在各 provider 的 `mapHit()` 中仅经 `truncateSnippet()` 截断，**没有任何不可见字符清理**。
  - **关键落点**：必须在 `executor.ts` 调用 `adapter.mapHit()` **之后**（或整合进 `display()` 与 `truncateSnippet()` **之前**）统一清洗 `title` 和 `snippet`，理由有三：
    1. 保证 `--title_contains` 本地匹配不被零宽字符打断；
    2. 保证 `snippet_max_chars` 按真实可见码点截断，不浪费额度给不可见字符；
    3. 保证后续 `ai/clean.ts:89` 的长度守恒校验（`cleanedLen <= origLen`）以清洗后的 `snippet` 为基准，不会产生错位。
- **实现成本**：**极低（< 0.2 天，约 15 行代码 + 单元测试）**，纯零依赖正则，性能开销微秒级。

---

## 6. 优化 6：兼容 uBlock Origin 黑名单机制（含 SEO 垃圾实测验证）

### 原案摘要
- 考虑兼容 uBlock Origin 黑名单机制过滤垃圾结果；但先实测搜到黑名单垃圾内容的概率，**概率过低则不加**。

### 审查结论
**不建议在主程序引入 uBlock Origin 黑名单引擎，也不建议内置默认黑名单**（量化证据明确显示：常规场景收益趋近于 0，极端 SEO 垃圾场景下静态黑名单命中率仅 20% 且无法覆盖主流新型一次性 SEO 站与平台寄生 SEO；若用户确有个人屏蔽需求，仅建议未来按需提供一个极简纯域名排除文件配置，复用现有 `--exclude_domains` 路径）。

### 实测验证（12 组高危 SEO 垃圾查询 vs 8 组常规查询，共 1,000 条真实结果）

在 `all` 模式下选取 **12 组极易触发 SEO 垃圾的中英文查询**（6 中文：Photoshop 破解版、Office 2024 激活工具、Python 免费教程、PDF 转 Word 免费、Win11 激活码、视频剪辑无水印下载；6 英文：free PDF editor、Photoshop crack、Windows 11 product key、YouTube video downloader、best free VPN、JS tutorial beginners），与 **8 组常规技术/政策/新闻/多语种查询** 对照。将所有命中的垃圾/低质结果细分为三类：
1. **已知可进静态黑名单的老牌垃圾站**（常见于中文/英文公开搜索屏蔽列表：下载农场如 `32r.com`、`ddooo.com`、`jb51.net`、`win860.com`、`jiaochengzhijia.com`、`doyo.cn`；破解/灰产/内容农场如 `cracksdown.com`、`photoshopportable.net`、`yasir252.com`、`kmsauto.software`、`hypestkey.com`、`msckey.com`、`ssyoutube.live`、`guru99.com`、`useotools.com`、`csdn.net` 等）；
2. **一次性/新注册/仿冒型 SEO 站**（如 `kitbly.com`、`pdfree.io`、`s-pdf.com`、`woowpdf.com`、`iloveconvert.com`、`dedcut.com`、`mepo9.com`、`weftcut.com`、`shotcuti.cn`［仿冒开源 Shotcut］、`ihatepdf.cv`、`yt-down.net`、`y4dl.com`、`tubepull.com` 等，生命周期短，静态公开黑名单几乎永不覆盖）；
3. **寄生在权威大站的 SEO 垃圾（Parasite SEO）**（破解/引流帖寄生在 `github.com`、`reddit.com`、`itch.io`，域名级黑名单**完全不可屏蔽**，一拉黑即造成灾难性误杀）。

#### 量化统计结果

| 查询集与窗口 | 总结果数 | 已知静态黑名单类命中 | 一次性/仿冒 SEO 站命中 | 大站寄生 SEO 命中 | 垃圾总占比 | 静态黑名单实际拦截覆盖率（占全部垃圾） |
|---|---:|---:|---:|---:|---:|---:|
| **常规 8 组 — Top 10** | 80 | **0 条（0.0%）** | 0 条（0.0%） | 0 条（0.0%） | **0.0%** | 不适用（无垃圾） |
| **常规 8 组 — Top 50** | 400 | **2 条（0.5%）** | 0 条（0.0%） | 0 条（0.0%） | **0.5%** | — |
| **高危 SEO 12 组 — Top 10** | 120 | **24 条（20.0%）** | **32 条（26.7%）** | **8 条（6.7%）** | **53.3%** | **仅 37.5%（24 / 64）** |
| **高危 SEO 12 组 — Top 50** | 600 | **60 条（10.0%）** | 40 条（6.7%） | 17 条（2.8%） | **19.5%** | 51.3%（60 / 117） |

#### 逐题明细（高危 SEO 12 组 Top 10，每题 10 条）

| 题号 | 查询词（摘要） | 已知黑名单站 | 一次性/仿冒 SEO 站 | 大站寄生 SEO | 关键观察 |
|---|---|---:|---:|---:|---|
| S1 | Photoshop 免费破解版下载 | **9** | 1 | 0 | `32r.com` 单站刷屏 **6/10** + `ddooo.com` 2 条 + `jb51.net` 1 条；高度极端特例 |
| S2 | Office 2024 激活工具下载 | 1 | 1 | 2 | `github.com` 占 Top 2，`kmsauto.software`、`lefuo.com` 各 1 |
| S3 | Python 零基础入门教程 | 1 | 0 | 0 | 仅 `blog.csdn.net` 1 条（争议项），其余为 B 站/YouTube/正常教学站 |
| S4 | PDF 转 Word 免费在线 | 0 | **6** | 0 | 满屏新造免费工具站（`iloveconvert`/`kitbly`/`pdfree`/`s-pdf`/`lynxpdf`/`woowpdf`），静态黑名单 **0 命中** |
| S5 | Windows 11 激活码免费 | 2 | 1 | 1 | `support.microsoft.com` 占 #1/#3，`jiaochengzhijia`/`win860` 共 2 条 |
| S6 | 视频剪辑软件免费无水印 | 1 | **6** | 0 | `shotcuti.cn` 仿冒官网 + `dedcut`/`mepo9`/`weftcut`/`pireel`/`deervideo`，静态黑名单仅中 `gitcode.csdn.net` 1 条 |
| S7 | free PDF editor online | 0 | **7** | 0 | `ihatepdf.cv`/`pdfclicks`/`qwikpdf`/`edipdf`/`painlesspdf` 等一次性 SEO 站，静态黑名单 **0 命中** |
| S8 | Photoshop crack download | 3 | 0 | **4** | `reddit.com`（3 条）+ `github.com`（1 条）+ `itch.io` 均为大站寄生 SEO，域名黑名单无能为力 |
| S9 | Windows 11 product key | 4 | 0 | 1 | `easeus`/`hypestkey`/`msckey`/`laptop251` 共 4 条 |
| S10 | download YouTube videos MP4 | 1 | **6** | 0 | 6 条轮换域名下载站（`yt-down`/`tubepull`/`y4dl`/`savetools` 等），仅 `ssyoutube.live` 偏老牌 |
| S11 | best free VPN Windows 2026 | 0 | 2 | 0 | 主流媒体与官方 VPN 占 8/10，仅 2 条返佣评测站 |
| S12 | JavaScript tutorial beginners | 2 | 2 | 0 | MDN / `javascript.info` / `web.dev` / freeCodeCamp 稳居前列 |

> **关键发现**：若剔除极端的“中文破解软件下载”S1（单题贡献了 9/24 的老牌下载站命中，且其中 6 条本质是 `32r.com` 单站刷屏问题），其余 11 组高危查询的静态黑名单命中率仅 **15/110（13.6%）**；而在 AI Agent 真正高频的常规检索（技术/政策/新闻/百科）中，**10 家商业搜索引擎 + RRF 交叉投票已经把老牌垃圾农场压到了 0.0%（Top 10）/ 0.5%（Top 50）**。

### uBlock Origin 规则解析成本与误杀风险评估

1. **生态与格式错配（uBlock Origin ≠ uBlacklist）**：
   - uBlock Origin（ABP/uBO 语法）服务于浏览器网络请求拦截与 DOM 隐藏（`||domain.com^$third-party,script`、`##.ad`、`@@||ex^`），其主流规则集（EasyList / EasyPrivacy）收录的绝大部分是**广告/埋点子域名**（如 `doubleclick.net`、`hm.baidu.com`），这些域名根本不会出现在搜索引擎结果 URL 里。
   - 搜索结果屏蔽社区实际使用的是 **uBlacklist 语法**（`*://*.domain.com/*`）或纯域名列表。
2. **解析成本 vs 误杀风险**：
   - 仅解析 uBO 域名规则子集（`||domain^`、`@@||domain^`、`!` 注释）实现成本虽低（约 60–100 行代码、零依赖，加载 5 万行规则耗时 ~20–50ms），但**一旦用户直接喂入现成的 uBlock 列表，风险极高**：
     - 如果忽略 `$third-party`/`$script`/`$xmlhttprequest` 等修饰符，把 `||reddit.com^$third-party`、`||github.io^$script`、`||googleapis.com^$third-party` 当作整站屏蔽，会**误杀整个合法权威平台**；
     - 即使严格只接受“无 `$` 修饰符的纯 `||domain^` 规则”，也会因为过滤掉了绝大部分带修饰符的 uBO 规则，导致用户直觉上“导入了 uBlock 规则却没生效”。
   - **与现有架构的冲突**：`Platypus` 是单次冷启动无状态 CLI（单进程几十毫秒启动）。若每次搜索都读取并解析数 MB 的第三方 uBlock 规则文件，会直接拉高每次 CLI 调用的冷启动 I/O 与内存开销；同时与现有的 `exclude_domains` 形成两套并行的域名排除机制，需要额外引入 `dropped_by_reason.blacklist` 与统计守恒契约变更。

### 量化建议（加或不加）
- **结论：不加 uBlock Origin 机制**。
- **数据依据**：
  1. 常规查询 Top 10 黑名单垃圾占比 **0.0%**，Top 50 仅 **0.5%**，引入整套规则引擎在 95%+ 日常 AI 检索中完全空转；
  2. 极端高危查询中，静态黑名单只能拦住 **20.0%** 结果（仅占全部垃圾的 **37.5%**），其余 **62.5%** 的垃圾是短命仿冒 SEO 站或寄生在 GitHub/Reddit 的内容，黑名单机制治标不治本；
  3. 仅针对 S1 中 `32r.com` 独占 6/10 席位的痛点，**单站刷屏控制（优化 8）**比维护黑名单有效得多。
- **轻量替代方案（如后续确有个人屏蔽需求）**：复用现有 `exclude_domains`（`filter.ts:matchesDomain`），最多增加一个可选环境变量 `PLATYPUS_EXCLUDE_DOMAINS_FILE`（纯换行域名文本，无默认内置名单、不碰 uBO 语法、冷启动零开销）。

---

## 7. 优化 7：不做多 Key，全渠道预留 `BASE_URL` + Key 环境变量

### 原案摘要
- 不做程序内多 Key 轮询与冷却状态管理，保持程序完全无状态。
- 每个渠道统一预留 `provider_xxx_baseurl` 与 Key 环境变量，由用户通过外部网关（如自建代理 / API 网关）完成多 Key 调度、限流与熔断。

### 审查结论
**完全可行（高度赞同，架构极简、低成本高收益，仅需统一环境变量命名规范与路径拼接约定）**。

### 与现有架构的契合度与冲突点

1. **与无状态 CLI 定位高度契合**：
   - Platypus 是单次调用即退出的无状态单文件 CLI；把多 Key 轮询、熔断冷却交给外部网关（如 Cloudflare Worker / Nginx / 自建 API Proxy），避免了跨进程共享状态文件锁、并发写竞态和运维复杂度，与 `report-competitors.md` 中 `ultimate-web-search-skill` 的“全渠道 `baseUrl` 覆写”设计不谋而合。
2. **代码现状核对（11 家里仅 3 家已支持，其余 8 家硬编码）**：
   - `source-code/src/providers/helpers.ts:29` 已经提供了通用的 `endpointUrl(baseUrl, fallback, suffix)`（含 `http`/`https` 协议校验与尾斜杠清理）。
   - 目前仅 `exa`（`PLATYPUS_EXA_BASE_URL` + `/search`）、`tavily`（`PLATYPUS_TAVILY_BASE_URL` + `/search`）、`brave`（`PLATYPUS_BRAVE_BASE_URL` + `/res/v1/web/search`）接入了 `BASE_URL`；
   - 其余 **8 家均硬编码官方地址**：`anysearch`（`https://api.anysearch.com/v1/search`）、`epochal`（`https://api.epochal.com/v1/search`）、`keenable`（`https://api.keenable.ai/v1/search`）、`linkup`（`https://api.linkup.so/v1/search`）、`parallel`（`https://api.parallel.ai/v1/search`）、`perplexity`（`https://api.perplexity.ai/search`）、`tinyfish`（`https://api.search.tinyfish.ai/`）、`you`（`https://ydc-index.io/v1/search`）。
3. **唯一需修正的命名冲突**：
   - 原案表述为 `provider_xxx_baseurl`，但现网全仓均采用 `PLATYPUS_<PROVIDER>_BASE_URL` 与 `PLATYPUS_<PROVIDER>_API_KEY` 全大写命名（含 `PLATYPUS_EXA_BASE_URL`、`PLATYPUS_TAVILY_BASE_URL`、`PLATYPUS_BRAVE_BASE_URL`、`PLATYPUS_AI_BASE_URL`）。**必须沿用现网 `PLATYPUS_<PROVIDER>_BASE_URL` 规范**，切忌另起一套小写前缀导致配置分裂。

### 实现成本估算
- **极低（~0.25 天）**。
- 在其余 8 家 provider 的 `buildRequest()` 中替换为 `endpointUrl(ctx.getConfig('PLATYPUS_<NAME>_BASE_URL'), '<default_origin>', '<suffix>')`，补充单测与 `references/config.md` 文档即可。对新增的 C 档免 Key 渠道，同样可预留可选 `PLATYPUS_<NAME>_BASE_URL`（以及可选网关鉴权 Key，但不列入 `requiredConfig`）。

### 风险与修正建议
- **风险 1（网关路径拼接歧义）**：不同上游后缀不一致（`/search` vs `/v1/search` vs `/res/v1/web/search` vs `/`）。如果用户给 `PLATYPUS_KEENABLE_BASE_URL` 填了 `https://gw.example.com/keenable/v1`，而代码又自动拼 `/v1/search`，会拼出错误路径 `/v1/v1/search`。
- **风险 2（`BASE_URL` 含内联凭据与 SSRF 边界）**：`endpointUrl` 目前只校验协议为 `http:`/`https:`，未拒绝 `https://user:pass@host`。若出错时错误日志或网络异常消息回显 URL，可能暴露内联凭据。
- **修正建议**：
  1. 在 `endpointUrl()` 中增加拒绝 `parsed.username || parsed.password` 的校验，并在 `references/config.md` 表格中精确列出每家渠道的默认根地址与固定拼接后缀（例如 `https://api.keenable.ai` + `/v1/search`）。
  2. 保持 `PLATYPUS_*_BASE_URL` 仅由环境变量 / `--env` 注入，严禁开放为 CLI 参数或 `--extra-json` 字段（延续现有信任边界）。

---

## 8. 优化 8：同站近重与域名溢出（`--max_per_host` 标不推荐 + URL 规范化增强，含实测验证）

### 原案摘要
- `--max_per_host` 在 `--help` 中标记为不推荐。
- 增强 URL 规范化：剥离跟踪参数（`utm_*`/`spm` 等）、规范化尾斜杠。

### 审查结论
**有条件可行（URL 规范化增强高度推荐且收益明确，但实测揭示真正的重复大头是“尾斜杠 + `www.` + `http/https`”而非跟踪参数；同时不建议一刀切把 `--max_per_host` 标为不推荐，而应写明适用场景或改为软交错策略）**。

### 实测验证（20 组 `all` 模式真实结果 / 1,000 条已过现网 `canonicalUrl` 去重的结果）

在现网代码已执行过 `canonicalUrl()`（已去除 `utm_*`/`gclid`/`fbclid` 及普通 `#anchor`）后的 **1,000 条结果**中，统计同一查询内部仍被当成不同 URL 重复占位（同时导致 RRF 票数被拆散）的真实发生率：

| 规范化维度（在现网 `canonicalUrl` 基础上叠加） | 仍存在重复组数（20 题中受影响题数） | 冗余占位条数（占 1,000 条） | 涉及 Top 10 的重复组（拆散 Top 10 计票） | 双双占满 Top 10 席位的组数 | 真实案例（摘自本次实测） |
|---|---:|---:|---:|---:|---|
| **仅剥离扩展安全跟踪参数**（`spm`/`spm_id_from`/`ef_id`/`s_kwcid`/`srsltid` 等） | **0 组**（0/20 题） | **0 条（0.00%）** | 0 组 | 0 组 | 全部 1,000 条中原始 `utm_*`/`gclid`/`fbclid` 为 **0 条**；其他跟踪参数共见 **8 条（0.80%）**（如 B 站 `spm_id_from`、新浪 `froms`/`finpagefr`、Adobe `ef_id`/`s_kwcid`），均未产生同题成对重复 |
| **仅参数排序**（`?a=1&b=2` vs `?b=2&a=1`） | 1 组（1/20 题） | 1 条（0.10%） | 0 组 | 0 组 | `[S6]` `apps.microsoft.com/detail/...?gl=CN&hl=zh-CN` vs `?hl=zh-CN&gl=CN`（#13, #14） |
| **仅规范化非根尾斜杠**（`/path/` → `/path`） | **28 组（13/20 题）** | **28 条（2.80%）** | **12 组** | **2 组** | `[G2 #4,#12]` `devblogs.microsoft.com/.../announcing-typescript-5-8-beta/` vs 无斜杠；`[G2 #6,#9]` `ts-almanac.github.io/.../ts-erasable-syntax-only` 双双进 Top 10 |
| **仅折叠 `www.` 前缀**（`www.host` → `host`） | **17 组（9/20 题）** | **17 条（1.70%）** | **7 组** | **2 组** | `[G7 #2,#8]` `www.w3.org/.../uba-basics` vs `w3.org/.../uba-basics` 双进 Top 10；`[S1 #2,#7]` `www.32r.com/soft/142490.html` vs `32r.com/...` 双进 Top 10 |
| **仅折叠 `http:` / `https:`** | **10 组（6/20 题）** | **10 条（1.00%）** | **6 组** | 0 组 | `[G2 #2,#28]` `typescriptlang.org/.../typescript-5-8.html`（`https` vs `http`）；`[G7 #4,#18]` `unicode.org/reports/tr9/` |
| **三项合并（尾斜杠 + `http/https` + `www.`）** | **53 组（17/20 题，85% 查询受影响！）** | **58 条（5.80%）** | **27 组** | **4 组** | 17/20 组查询存在同文不同 URL 占位，直接拆散多渠道 RRF 共识票数 |

> **实测关键反转**：商业搜索 API（Exa / Perplexity / Brave / Tavily 等）在索引阶段大都已清掉了 `utm_*`，因此**现网最突出的同文拆票痛点并不是 `utm_*`/`spm`（0.00% 重复），而是尾斜杠（2.80%，13/20 题命中）、`www.`（1.70%，9/20 题命中）与 `http/https`（1.00%，6/20 题命中）**！三者叠加影响了 **85%（17/20）的查询**、涉及 **27 组 Top-10 文章的 RRF 计票准确性**。

### `--max_per_host` 实测复盘：为什么不建议简单标记“不推荐”

统计本次 20 组查询在**不加 `--max_per_host`** 时 Top 10 的单站集中度：
- **7 / 20 组查询（35%）** 出现单站占 Top 10 **≥ 3 条**；
- **4 / 20 组查询（20%）** 出现单站占 Top 10 **≥ 4 条**：
  - `S1`（Photoshop 破解下载）：**`32r.com` 单站刷屏 6/10 条**；
  - `G1`（undici 报错）：`github.com` 占 5/10 条（不同 Issue，属于合理集中）；
  - `S3`（Python 教程）：`bilibili.com` 占 4/10 条；
  - `G8`（Emoji ZWJ）：`unicode.org` 占 4/10 条（不同标准文档，合理集中）。
- **结论**：`--max_per_host` 的真正问题不是“该功能无用”，而是当前 `fuse.ts:39-45` 采用**硬丢弃**策略（直接削减候选、触发 `shortfall` 与 `computeCandidateCount` 2 倍过采），若在查 `github.com`/`gov.cn`/`unicode.org` 时误设 `--max_per_host 1` 会严重损失召回。但在面对 `32r.com` 刷屏 6/10 或 `bilibili.com` 刷屏 4/10 时，它是目前唯一能止损的工具。
- **建议**：与其在 `--help` 里笼统标“不推荐”，不如精准标注适用边界——**“按主机限额（硬截断，仅在需压制单站刷屏时使用；查官方文档/GitHub 建议不限制）”**；若后续愿意花 ~0.3 天优化 `fuse.ts`，将其升级为竞品 `easy-websearch` 验证过的**软交错溢出移尾（溢出项排到尾部而非直接丢弃，候选不足时自动回填）**，可一劳永逸消除 `shortfall` 副作用。

### 现有 `canonicalUrl` 源码审查与误合并风险

审阅 `source-code/src/search/filter.ts:53-70`：

```ts
export function canonicalUrl(url: URL): string {
  const key = new URL(url);
  key.hostname = key.hostname.replace(/\.$/u, '');
  if (!/^#[!/]/u.test(key.hash)) key.hash = '';
  const keys = Array.from(key.searchParams.keys());
  if (!keys.some((k) => /signature|^(?:sig|token|policy|expires|auth|x-amz-.+|x-goog-.+)$/iu.test(k))) {
    key.search = key.search.slice(1).split('&').filter((pair) => {
      const name = new URLSearchParams(pair).keys().next().value ?? '';
      return !/^(?:utm_.*|gclid|fbclid)$/iu.test(name);
    }).join('&');
  }
  return key.href;
}
```

#### 1. 查询参数承载内容 ID 的误合并风险（基于 1,000 条样本中全部 39 条带参 URL 核查）
在全部 39 条带查询参数的 URL 中：
- **20 / 39（51.3%）承载核心内容 ID**：如 `youtube.com/watch?v=HjJW-WSUgXQ`（11 条）、`clicksun.com.cn/mis/bbs/showapp.asp?id=37404`（3 条）、`navercorp.com/.../pressReleasesDetail?seq=10034442`（2 条）、`youtube.com/playlist?list=...`、`t.me/s/RatiborusKMSTools?before=861`、`commerce.shandong.gov.cn/...?type=2`、`github.com/yt-dlp/yt-dlp?search=1`；
- **11 / 39（28.2%）承载语种/分页/视图状态**：如 `?hl=en`、`?gl=CN&hl=zh-CN`、`?timeline_page=1`、`?retiredLocale=...`；
- **仅 8 / 39（20.5%）为跟踪参数**：`spm_id_from`、`froms`、`from`、`finpagefr`、`outVendor`、`ef_id`、`s_kwcid`、`sdid`、`mv`/`mv2`、`sa`、`vt`。

**强约束**：**绝不可**全量剥离查询参数，也不可剥离短字母或通用业务参数名（`v`、`id`、`p`、`q`、`s`、`t`、`seq`、`type`、`list`、`page`、`before`、`hl`、`gl`、`lang`、`from` 等——注意 `from` 在部分 API/分页中可能是起始游标而非来源追踪！）。

#### 2. `canonicalUrl` 推荐分层增强方案与风险控制

| 增强点 | 实测收益（20 题） | 误合并风险 | 建议 |
|---|---:|---|---|
| **① 非根路径去尾斜杠**（`pathname.length > 1` 时 `replace(/\/+$/u, '')`） | **2.80%（28 组，13/20 题）** | **极低**（Web 检索中几乎不存在 `/a` 与 `/a/` 为两篇不同文章；且展示链接保留原始 `best.hit.url`，绝不破坏跳转） | **强烈推荐立刻加入** |
| **② 扩展明确无歧义的跟踪参数黑名单**（在现网 `utm_*\|gclid\|fbclid` 基础上增补：`spm`、`spm_id_from`、`from_spmid`、`vd_source`、`msclkid`、`twclid`、`ttclid`、`yclid`、`li_fat_id`、`igshid`、`mc_cid`、`mc_eid`、`mkt_tok`、`srsltid`、`ef_id`、`s_kwcid`、`gclsrc`、`dclid`、`wbraid`、`gbraid`、`ref_src`、`ref_url`、`hsCtaTracking`、`__hsfp`/`__hssc`/`__hstc`、`_ga`/`_gl`） | 覆盖 B 站/阿里/微软/Google/Adobe 等高频追踪参数（虽当前商业 API 较少返回，但在接入 `bing_web`/`quark` 免 Key 渠道后命中率会明显上升） | **极低**（全为高特征专用追踪键名，无内容 ID 冲突；保留现有签名链接豁免保护） | **推荐加入** |
| **③ 折叠 `http:` 与 `https:`**（仅在规范化 Key 中统一为 `https:`，合组择优时同等位次优先展示 `https:`） | **1.00%（10 组，6/20 题）** | **极低**（公开网页几乎不存在同主机同路径 HTTP/HTTPS 指向两篇不同文档） | **推荐加入** |
| **④ 仅折叠 `www.` 前缀**（`www.example.com` → `example.com`，**严禁折叠 `m.`/`docs.`/`blog.` 等其他子域**） | **1.70%（17 组，9/20 题）** | **低**（极少数老旧站 `www.` 与裸域分宿，但 99%+ 站点等价；`m.` 移动端域名偶有路径/内容差异且子域意义不同，保守不折） | **建议审慎评估后加入**（收益显著高于跟踪参数） |
| **⑤ 路径大小写折叠 / 任意参数剥离 / 同站标题模糊合并** | 路径大小写仅 0.10%（1 组） | **中高**（Linux/GitHub/Wikipedia 路径区分大小写；参数剥离误伤 YouTube/政府/论坛内容 ID；标题模糊合并会误合系列文章/多版本文档） | **不建议加入** |

### 与现有架构的冲突点与实现成本
- **架构与测试契约冲突**：
  - `design.md` §7 与 `source-code/src/search/search.test.ts` 现网明确断言 `canonicalUrl` **不折叠非根尾斜杠、不折叠 HTTP/HTTPS、不折叠子域**。落地上述增强时，须同步更新 `detail.md`、`design.md` §7 与 `search.test.ts` 中对应的契约断言（同时注意：`executor.ts` 在 `rejectRow()` 中的 `url_contains` 依然运行在原始 `url.href` 上，不受 `canonicalUrl` 影响；`fuse.ts` 的 `host` 计数如果折叠了 `www.`，需决定 `host` 是否同步去 `www.` 以防 `www.32r.com` 与 `32r.com` 绕过 `max_per_host`）。
- **实现成本**：**极低（~0.25 天）**，仅改动 `search/filter.ts:canonicalUrl`、`index.ts` 帮助文本及对应单元测试。

---

## 9. 综合审查结论与落地优先级总表

### 9.1 8 项设计总览矩阵

| 编号 | 优化项 | 审查结论 | 核心架构冲突 / 关键修正点 | 实现成本 | 主要风险 | 建议排期 |
|---:|---|---|---|---|---|---|
| **1** | 渠道四档分类 + `list` 描述 + 3 家免 Key 渠道 | **有条件可行** | ① `Z` 档（`zhihu`/`doubao`）违背 D3，不应回流 `WebAdapter`；② `registry.ts:44` 禁止空 `requiredConfig`；③ `executor.ts:132` 强绑 `response.json()` 无法承载 HTML/SSE；④ `all` 模式须隔离 C 档并防 `parallel` + `parallelmcp` 双倍计票；⑤ `list` 改对象数组属 Breaking Change | 元数据 ~0.5d；3 家免 Key ~2–3d | 免 Key HTML 改版/风控导致假成功，持续维护成本高 | **分两期**：元数据与 `list` 先做（Batch 1）；免 Key 渠道改造放 Batch 2 |
| **2** | 按查询语言切分 RRF 权重 | **可行** | ① 禁用 `Chinese_rrf=exa:2;tavily:1`（无前缀且 `;` 在 Shell 中为命令分隔符），改为 `PLATYPUS_RRF_COEFFICIENTS_ZH/EN`（JSON 或逗号分隔）；② `options.ts` 需将权重解析移到 `query` 解析之后；③ 主干勿改“默认全 1”以免排序倒退 | **极低（~0.5d）** | 中英混写技术词误判（应用“含汉字且无假名/谚文→`zh`”） | **Batch 1（优先）** |
| **3** | 结果缓存至 tmp（FIFO 无 TTL，`--cache`） | **有条件可行** | ① Key 遗漏 `selection`、`extension`、`patch`、`coefficients`、`ai.prompt`、`PLATYPUS_AI_MODEL` 与 `today`；② 须加可缓存门槛（`ok && ai.ok && failures==0`）；③ 须设默认安全 TTL 或元数据标注；④ 须用独立文件 + 原子 `rename` + `0o600` 避并发锁毁坏 | **低（~0.5–1d）** | 无 TTL 静默返回陈旧或残缺搜索结果；共享 tmp 泄露敏感查询 | **Batch 2** |
| **4** | 专注 CLI，后期提供模板 Skill | **可行（推荐）** | 无架构冲突；需将 `SKILL.md` 中的核心选型/费用/安全护栏下沉到 CLI `--help` 与 `list` | **极低（~0.5d）** | 用户重写 Skill 时丢失防注入与 `--extra-json-file` 安全提示 | **Batch 1（随优化 1 同步）** |
| **5** | AI 前强制轻量化不可见 Unicode 清洗 | **有条件可行（实测验证）** | 原案 `[\u200b-\u200f\ufeff\u202a-\u202e]` **必误伤 `U+200D`（实测 G8 125 次 Emoji 连接）与 `U+200C`（波斯语）**，且**漏防 `U+2066–2069` Bidi 隔离符与 `U+E0000–E007F` Unicode Tags 注入载体**；须改用安全字符集并置于 `truncateSnippet()` 与 `rejectRow()` 之前 | **极低（<0.2d）** | 若误用原正则会大面积打碎复合 Emoji 与多语种连字 | **Batch 1（最优先）** |
| **6** | 兼容 uBlock Origin 黑名单 | **不建议（实测否决）** | 常规检索黑名单垃圾占比 **0.0%（Top 10）/ 0.5%（Top 50）**；高危 SEO 检索中 **62.5%** 垃圾为一次性新站或 GitHub/Reddit 寄生 SEO，静态黑名单无解；uBO 语法带 `$third-party`/`$script` 修饰符，直接解析极易误杀正常平台；与无状态快启 CLI 与 `exclude_domains` 冲突 | 解析 ~0.5d，但规则维护与误杀排障成本高 | 误杀合法大站、冷启动 I/O 变慢、收益极低 | **不做**（如需个人屏蔽，仅留 `PLATYPUS_EXCLUDE_DOMAINS_FILE` 纯域名文件即可） |
| **7** | 不做多 Key，全渠道预留 `BASE_URL` + Key | **可行（推荐）** | 沿用现有 `PLATYPUS_<PROVIDER>_BASE_URL` 规范（勿用 `provider_xxx_baseurl`）；为其余 8 家补接 `helpers.ts:endpointUrl` 并明示固定路径后缀，拒绝含 `user:pass@` 的 URL | **极低（~0.25d）** | 网关自定义路径前缀与固定后缀拼接歧义 | **Batch 1（最优先）** |
| **8** | `--max_per_host` 标不推荐 + URL 规范化增强 | **有条件可行（实测验证）** | 实测同文拆票主因是**尾斜杠（2.80%，13/20 题）+ `www.`（1.70%，9/20 题）+ `http/https`（1.00%，6/20 题）**，三者合计影响 **85% 查询（5.80% 冗余，27 组波及 Top 10）**，而跟踪参数重复为 **0.00%**；须保护内容 ID 查询参数（占带参 URL 的 51.3%）；不建议简单将 `--max_per_host` 标不推荐（实测 20% 题出现单站占 ≥4/10，如 `32r.com` 6/10），应注明适用场景或改软交错移尾 | **极低（~0.25d）** | 误删内容 ID 参数（如 YouTube `?v=`、论坛 `?id=`）导致不同文章被错并；须同步更新 `search.test.ts` 契约断言 | **Batch 1（最优先）** |

---

### 9.2 推荐落地节奏

1. **Batch 1（极低成本、立竿见影，总计 ~1.5 天）**：
   - **优化 5**（安全字符集不可见 Unicode 清洗，位于 `mapHit` / `truncateSnippet` 之前）
   - **优化 7**（其余 8 家渠道补全 `PLATYPUS_<PROVIDER>_BASE_URL` + 禁内联凭据）
   - **优化 8**（`canonicalUrl` 增补非根尾斜杠 + `http/https` + 扩展无歧义跟踪参数 + 评估 `www.`；精准改写 `--max_per_host` 帮助说明）
   - **优化 2**（`PLATYPUS_RRF_COEFFICIENTS_ZH/EN` 语种切分权重，主干保留分层默认）
   - **优化 1（前半）+ 优化 4**（A/B/C 三档元数据 + `list` 含 `description` + 模板 Skill，保留 `zhihu`/`doubao` 在 `standalone/`）
2. **Batch 2（中等复杂度，需独立设计验收，总计 ~3–4 天）**：
   - **优化 3**（补全完整缓存 Key、可缓存门槛、原子单文件 FIFO + 可配软 TTL 的 `--cache`）
   - **优化 1（后半）**（扩展 `executor.ts` 非 JSON 响应解析能力，接入 `parallelmcp`、`bing_web`、`quark` 并在 `all` 模式下与付费档隔离、杜绝 `parallel`/`parallelmcp` 双倍计票）
3. **明确放弃**：
   - **优化 6**（uBlock Origin 黑名单引擎）——实测收益不足以抵消复杂度与误杀风险。
