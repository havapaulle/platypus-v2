# Platypus 架构审查报告（开源长期维护评估）

- **审查对象**：`/home/dev/platypus-work/platypus`（`source-code/src` 共 36 个 TypeScript 文件，约 16,852 行，含 6,906 行测试）
- **审查基线**：`typecheck`、`lint`（Biome 1.9.4）、`test`（57/57 通过）、`build`（单文件 CJS 产物 `scripts/platypus.js`）全绿
- **总体结论**：**核心架构优秀，安全工程与契约设计处于生产级高水准**；但在**开源发布准备度、测试可维护性、重型适配器拆分与文档一致性**方面存在明确的阻断项与技术债，建议按本文分级路线清理后再对外开源。

---

## 一、综合评分与维度总览

| 评估维度 | 评级 | 核心评价 |
| :--- | :---: | :--- |
| **分层架构** | 优秀 (A) | CLI 入口、参数预检、声明式 Schema/Patch、执行引擎、融合排序、AI 清洗边界清晰，DTO/VO 全程只读 |
| **模块耦合度** | 良好 (B+) | 主体通过 `WebProviderDescriptor` + `WebAdapter` 解耦，但 `executor.ts` 存在 14 路手工 `switch` 与注册表双处登记 |
| **扩展新渠道成本** | 良好 (B+) | 新增标准 JSON API 渠道约 200 行即可接入；需改 3 处文件（适配器 + `registry.ts` 两处 + `executor.ts`） |
| **错误处理与安全** | 优秀 (A+) | 预检与运行时失败严格分离、非 200 丢正文、两阶段凭据脱敏、禁用重定向、`--extra-json` 沙箱与防新增链接体系完备 |
| **测试体系** | 良好 (B) | 覆盖广、边界与对抗用例极扎实（57 项含属性测试与差分验证），但全堆在单个 6,906 行文件内且无覆盖率门槛 |
| **文档一致性** | 需改进 (C+) | `architecture.md` 现已补齐，但 `source-code/README.md` 与 `references/provider/` 仍停留在 11 家口径，缺根 README |
| **开源维护准备度** | **不达标 (D)** | 缺 `LICENSE`、根 `README.md`、`CONTRIBUTING.md`、`.gitignore`、CI、`.env.example`，且根目录存在真实 `.env` 与内部过程文档 |

---

## 二、架构亮点（值得长期坚持的设计）

1. **单一信源的声明式渠道契约**：`WebProviderDescriptor` 把分档（A/B/C）、`fusionOrder`、必需配置、`OptionSpec[]`、`protectedPaths`、`capabilities` 与 `WebAdapter` 汇聚于一处；`validateRegistry()` 在模块加载期即执行静态不变量校验，`formatProviderHelp()` 自动从 Schema 生成帮助文案，杜绝文档与校验漂移。
2. **预检（Preflight）与运行时（Runtime）严格分层**：输入错误、互斥参数、补丁越权与单渠道不支持的能力在发包前统一抛 `PreflightError`；运行时并发请求各自拥有独立 `AbortSignal.timeout`，单家超时/HTTP 错/反爬收敛为三态 `OutcomeVO`（`ok`/`failed`/`skipped`），保证多渠道部分成功仍可交付。
3. **纵深防御级安全工程**：
   - `safe-http.ts` 两阶段脱敏 + `request_id` 白名单；
   - `executor.ts` 强制 `redirect: 'manual'` 且非 200 主动 `body.cancel()` 不回显正文；
   - `patch.ts` 自研严格 JSON 解析器拒绝重复键/超深嵌套/传输鉴权敏感字段，并在无原型沙箱中合并；
   - `ai/clean.ts` + `ai/links.ts` 最小化上送数据（仅 `snippet` 数组），并通过 `marked` + HTML + `srcset` + 双基址 WHATWG URL 校验杜绝模型新增链接，失败无损回退。
4. **账目守恒与确定性输出**：`fuse.ts` 按 `score desc -> source_rank asc -> canonicalUrl asc` 稳定排序，`max_per_host` 裁剪计数不可变回写各渠道 `ProviderStatsVO`，满足可审计性要求。
5. **零运行时外部依赖构建校验**：`build.mjs` 通过 esbuild `metafile` 强制校验发布产物仅导入 `node:` 内置模块，确保单文件可移植性。

---

## 三、问题清单（按阻断 / 建议分级）

### P0 — 开源发布阻断项（Blocker，发布前必须解决）

| 编号 | 类别 | 现状与证据 | 风险与影响 | 修复建议 |
| :--- | :--- | :--- | :--- | :--- |
| **B-1** | 开源合规 | 仓库根目录**无 `LICENSE` 文件**（仅 `build.mjs` 在打包时嵌入第三方包许可证） | 无许可证默认保留所有权利，外部用户与企业法务无法合法使用或贡献代码 | 在根目录新增明确开源协议（如 `MIT` 或 `Apache-2.0`），并与 `package.json` 的 `license` 字段保持一致 |
| **B-2** | 密钥安全 | 根目录存在真实 `.env`（1,625 字节），且**缺少 `.gitignore`** 与 `.env.example`（`source-code/README.md` 仍写"不创建 `.env.example`"） | 初始化 Git 并推送时极易将真实 API Key 泄漏到公开仓库；新贡献者无配置模板可循 | 立即建立 `.gitignore` 忽略 `.env`、`.env.*`、`node_modules/`、`dist/`；新增无密钥的 `.env.example` 模板 |
| **B-3** | 开源入口文档 | **无根目录 `README.md`**；`source-code/README.md` 与 `source-code/package.json` 仍声明"仅供本机维护，不随闭源 skill 发布"与 `"private": true` | 开源仓库首页缺失安装、快速开始、架构入口、CLI 用法与许可说明，定位与实际开源目标冲突 | 编写根 `README.md`（链接 [architecture.md](file:///home/dev/platypus-work/platypus/architecture.md)），移除闭源表述，明确 Node `>=22.21.0` 要求与构建方式 |
| **B-4** | 文档与代码脱节 | 实际已注册 **14 家**渠道，但 `source-code/README.md` 仍写"11 家"，且 `references/provider/` 仅含 11 家目录，缺少 `parallel_free`、`bing_web`、`quark` | 外部贡献者与用户查阅文档时发现 C 档免 Key 渠道缺失，造成认知割裂与 Issue 噪音 | 补齐 `references/provider/{parallel_free,bing_web,quark}/` 文档并同步更新 `source-code/README.md` |
| **B-5** | 仓库卫生与协作治理 | 根目录混放大量内部任务/评审过程文件（`tasks/`、`docs-fx.md`、`simplify-review.md`），且缺 `CONTRIBUTING.md`、`SECURITY.md` 与 CI（`.github/workflows/`） | 公开仓库噪音大；无 PR 门禁（`typecheck`/`lint`/`test`/`build`）与安全漏洞披露渠道，无法安全接收外部 PR | 归档或移出内部过程文档；新增 `CONTRIBUTING.md`、`SECURITY.md`、PR/Issue 模板及 GitHub Actions 自动检查工作流 |

### P1 — 架构与可维护性重要建议（Recommended，短期迭代完成）

| 编号 | 类别 | 现状与证据 | 问题分析 | 改进建议 |
| :--- | :--- | :--- | :--- | :--- |
| **R-1** | 扩展成本与耦合 | 新增渠道需同步修改 3 处：`providers/<id>.ts`、`registry.ts`（`WEB_DESCRIPTORS` + `WEB_PROVIDER_REGISTRY` 两处）和 `executor.ts:prepareForWebId()`（14 路手工 `switch`） | 违反开闭原则（OCP）；`prepareForWebId` 的 `switch` 仅为了向泛型 `prepareProvider<Name, E, P>` 传递具体描述符，每次加渠道都需改核心执行器 | 将 `prepareProvider` 接收 `AnyWebProviderDescriptor`（或通过类型擦除的适配器包装器），消除 `executor.ts` 中的 `switch`，并从 `WEB_DESCRIPTORS` 自动派生 `WEB_PROVIDER_REGISTRY`，使新增渠道收敛为**1 个文件 + 1 行注册** |
| **R-2** | 测试文件巨石化 | `src/search/search.test.ts` 单文件达 **6,906 行**（占全仓代码 41%），57 个测试全部混在一个文件中 | 定位失败用例困难、PR 冲突频繁、难以按模块独立运行单个子系统测试 | 按领域拆分为 `options.test.ts`、`patch.test.ts`、`filter-fuse.test.ts`、`providers-api.test.ts`、`providers-free.test.ts`、`ai-clean.test.ts`、`ai-links.test.ts`，在 `package.json` 中用 `node --test` 或 esbuild 批量运行，并接入 `c8`/Node 原生 coverage 统计 |
| **R-3** | 重型适配器职责过载 | `providers/quark.ts`（1,356 行）内嵌约 600 行 Acorn AST 静态作用域分析器；`providers/bing_web.ts`（747 行）内嵌复杂 DOM 文本流清洗 | 单个渠道文件过大，反爬静态分析逻辑与渠道协议适配混在一起，难以单独复用与演进 | 将 `quark.ts` 中的 JS AST 反爬分析抽离为 `src/providers/anti-bot/quark-ast.ts`，将 `bing_web.ts` 的挑战检测与 `/ck/a` 解码抽离为独立子模块，保持每个适配器主文件控制在 200~300 行 |
| **R-4** | SSE 实现重复 | `src/ai/client/sse.ts` 与 `src/providers/parallel_free.ts`（`readSseLines` / `createSseRpcMatcher`）各实现了一套 SSE 字节流按行解析器 | 两者在跨块 CR/CRLF 与 `AbortSignal` 取消处理上细节略有差异（`parallel_free` 更先进，支持纯 CR 即时派发），后续修 Bug 易漏改另一处 | 抽取统一的 `src/shared/sse.ts` 底层行流与事件帧解析器，由 OpenAI 客户端和 MCP 适配器共享 |
| **R-5** | 死代码与冗余依赖 | `src/providers/safe-http.ts:fetchStrictJson` 全仓无任何调用方；`source-code/package.json` 中 `tldts` 无任何引用 | 冗余依赖增加供应链审计面与安装体积，死代码误导维护者 | 确认无外部引用后移除 `fetchStrictJson` 与 `tldts`（或补充对应使用场景与测试） |
| **R-6** | CLI 入口形态 | `src/command.ts` 硬编码 `node {skill_path}/scripts/platypus.js` | 面向 Skill 分发合理，但作为开源 CLI 工具时，用户若通过 `npx` 或全局 `bin` 安装，帮助文本中的命令模板不准确 | 在 `package.json` 暴露 `bin: { "platypus": "./scripts/platypus.js" }`，支持通过环境变量或构建参数切换帮助文本命令前缀 |

### P2 — 长期演进建议（Nice-to-have，中长期规划）

| 编号 | 方向 | 具体建议 |
| :--- | :--- | :--- |
| **L-1** | **渠道健康与回归监测** | C 档网页爬虫/免 Key 渠道（`bing_web`、`quark`、`parallel_free`）高度依赖上游页面结构与免费策略。建议建立**手动触发/定时运行的在线契约烟雾测试**（与离线单测隔离），在网页 DOM 或 MCP 协议变更时第一时间告警。 |
| **L-2** | **错误码与可观测性标准化** | 当前 `FailureVO.reason` 为拼装字符串，`SkipReason` 与 `FailureKind` 已枚举化。建议在 `UnifiedResponseDTO` 的 schema v2 基础上，补充结构化 `error_code`（或维持向后兼容的扩展字段）与可选 `--verbose`/`--debug-plan` 诊断开关，方便下游 Agent 程序化重试决策。 |
| **L-3** | **依赖与语义化版本管理** | 当前 `package.json` 版本固定为 `1.0.0`。开源后应引入 `CHANGELOG.md`、SemVer 规范（明确 `schema_version: 2` 输出契约的兼容性承诺），并开启 Dependabot / Renovate 定期更新 `acorn`、`parse5`、`marked`、`entities` 等解析类安全敏感依赖。 |
| **L-4** | **AI 清洗扩展性** | 当前仅支持 `PLATYPUS_AI_FORMAT=openai`。若社区有接入 Anthropic / 本地 Ollama 等诉求，可将 `cleanWithOpenAI` 抽象为 `AICleanerClient` 接口并在 `src/ai/client/` 下按注册表扩展，保持 `ai/clean.ts` 的校验与回退逻辑不变。 |
| **L-5** | **渠道并发与限流保护** | `--provider all` 会同时并发 14 路请求，在受限网络或高频批量调用下可能触发免费渠道限流。可考虑引入可选的 `--concurrency` 上限参数或按档位分批执行策略（默认保持全并发不改现有行为）。 |

---

## 四、推荐落地路线图

1. **阶段一（开源前阻断清零，1~2 天）**：补齐根目录 `LICENSE`、`README.md`、`.gitignore`、`.env.example`、`CONTRIBUTING.md`、`SECURITY.md`；清理根目录过程文件并移出真实 `.env`；补齐 3 家 C 档渠道的 `references/provider/` 文档与 `source-code/README.md`；接入 GitHub Actions CI（跑 `typecheck` + `lint` + `test` + `build`）。
2. **阶段二（结构减负，3~5 天）**：消除 `executor.ts` 的 14 路 `switch` 实现单点注册；拆分 6,906 行 `search.test.ts`；抽离 `quark.ts` AST 反爬模块与共享 SSE 解析器；清理 `fetchStrictJson` 与 `tldts`。
3. **阶段三（长期运营，持续）**：建立离线单测 + 在线契约烟雾测试双轨机制，维护 `CHANGELOG.md` 与 `schema_version` 兼容性策略。
