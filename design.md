# Platypus 网页搜索 v2 技术设计与架构审核

**状态：待决策，非已发布行为。** 2026-12-25｜基线：[detail.md](detail.md) §1–4、[文档再复核](../platypus-analysis/report-astra-rereview-docs.md) 及本机源码。下文 `src/` 指 `source-code/src/`，行号指评审时版本。仅设计，不变更代码、运行配置或构建产物。

## 1. 结论摘要

**建议通过架构方向，分两类变更交付：先保持行为收拢渠道逻辑，再切换 CLI 和输出契约。** 最需要避免的是把“取消降级”实现成“默认请求所有渠道”。目前一次成功即可停止，改成隐式全量会扩大费用和查询词披露范围。推荐不指定渠道就提示用法，不发请求。

| 用户提议 | 审核结论 | 实施边界 |
|---|---|---|
| 删除 Ollama、Jina | 通过 | 前者仍有原生用户，后者仅残留；退出后 13 家原生、11 家统一网页。不是从 11 家再减两家。 |
| 增加 `--between` | 通过，建议含首尾 | **审核修正**：旧开区间不变；先折算为日窗口，再逐家翻译，不能给所有上游传同一对日期。 |
| 取消优先级，仅单家与融合 | 通过 | 移除权重、随机、串行补选及相关状态；RRF 系数仅影响计分。 |
| Java 式统一接口 | 通过接口契约，不引入类层次 | **审核修正**：`search` 是操作，`between` 是约束。对每种过滤器增加接口方法会产生组合爆炸。 |
| 每家 CLI 与交集字段融合 | 通过 | 使用渠道声明和纯函数生成有类型的逻辑载荷；不把所有 HTTP 都改成 JSON POST，不把用户输入当任意对象路径。 |
| 统一排名与 AI 清洗 | 通过 | 按**规范化 URL** 聚票；单家保留原序。AI 只处理最终展示片段，不重排、不改出处。 |

## 2. 决策清单

### 2.1 仅以下事项需用户拍板

以下设计按“推荐”展开。未确认前只做等价阶段，不将推荐当作授权上线。

| 编号 | 决策 | 推荐 | 备选与代价 |
|---|---|---|---|
| D1 | 省略 `--provider` | **必填**，stderr 给单家和 `all` 示例，退出 1，零请求 | 固定一家可能缺配置且偏向某渠道；隐式 `all` 最多并发 11 家；按已配置数量推断会使换环境改变费用。 |
| D2 | `--between` 边界 | `YYYY-MM-DD,YYYY-MM-DD` **闭区间**，允许同日；旧 `after/before` 仍开，禁止混写 | 若做旧开区间的别名，同日与相邻日都为空；把旧参数也改闭会改变所有历史查询。 |
| D3 | 原生命令去留 | 保留 `search <provider> --query …` 为独立原生单家入口，含知乎、豆包与原始输出 | 仅留特殊两家会中断网页渠道原始响应、特殊榜型与原生重试用户；全部删除另需设计非网页输出。 |
| D4 | 专属参数开放范围与兼容期 | 统一入口用 `--渠道.字段`；单家允许已声明扩展，点名多家只允许标注批量安全的字段，`all` 只收交集。旧单家裸扩展过渡一个次版本，v2 移除；保留公共域名数组旧写法 | 仅单家支持最简单但无法定向调参；无限透传保留灵活性却无法预防拼写、计费与返回结构变化。 |
| D5 | 机器输出与失败信息 | 统一 JSON 升 v2，新增 `schema_version/ok/successful_providers/ai`，删除 `used_provider`，废弃 `not_needed`；所有统一渠道收紧为安全错误摘要 | 可暂留 `used_provider:null` 兼容严格读取者，或延后切换；不要解释成“最佳来源”。收紧后不再依赖上游错误原文排错。 |
| D6 | `--ai` 的输出、失败与留存 | 统一入口仍输出 JSON，成功追加 `cleaned_snippet`，失败回原榜并标记，按搜索结果退出，不默认落盘；原生入口维持旧契约 | 旧版成功仅纯文本、失败提示文件并退出 1；依赖文本或将 AI 失败视为任务失败的脚本需迁移。 |

### 2.2 已给方向或授权本次判断，无需再投票

- 执行双渠道退出、取消优先级、保留现行 11 家 `all` 与系数。旧“严格分档还是加权抽签”问题随模式删除而作废。`anysearch` 留在融合，`zhihu/doubao` 不进网页榜。
- 去重选择规范化 URL，独立应用主机限额（§7）。使用静态注册表、能力声明、公共执行器；不引入运行时插件系统、依赖注入容器或新域名库。
- 不因空榜、失败、超限或 AI 出错自动扩大范围、降低筛选标准、补页或改投别家。保留 `detail.md` 的中档默认、片段优先、无额外抓页和严格脱敏原则。

## 3. 对外行为与删除范围

### 3.1 两种统一模式，一条原生兼容路径

| 调用 | 现状 | 目标（D1、D3–D6） |
|---|---|---|
| `--search …` 无渠道 | 权重降序、同权随机，逐家到首个成功 | 预检错误；不读取旧权重，不猜单家，不自动 `all` |
| `--provider exa --search …` | 单家，额外裸参数宽松透传 | `single`，仅该家，归一化、筛选、去重及限额，`score=null`；不读融合系数 |
| `--provider exa,you --search …` | 点名并发，只收公共参数 | `fusion`，按点名顺序记录，只为所选渠道规划；特定安全参数定向传入 |
| `--provider all --search …` | 11 个候选并发 | `fusion`，仍为 11 个候选，不等于 11 个实际请求；只剩一家可用仍按融合计分 |
| `search exa --query …` 等 | 原生校验、响应与可选清洗 | 保留原生单家；不是第三种调度模式，不套网页 DTO、交集过滤或 RRF |
| `list` / 帮助 | 只列已配置项 / 展示帮助 | `list` 仍只检查配置非空，非连通性检查；帮助列支持范围和费用提示，不发请求 |

`--provider` 仅一次，逗号分隔并去项两端空白；拒绝空项、重复、未知、特殊原生名、`all` 混用和重复选项。不允许统一入口与原生命令混写。一个名字就是 `single`，两个以上不同名字才是点名 `fusion`。`all` 的稳定顺序为 exa、keenable、perplexity、epochal、parallel、brave、tavily、anysearch、you、tinyfish、linkup，非质量排序；原生 `list` 沿用 `index.ts` 原顺序减退出者。

**迁移示例**（目标语法，不表示当前脚本已支持）：

```bash
node scripts/platypus.js --provider exa --search 'Node.js fetch' --exa.contents.text true
node scripts/platypus.js --provider exa,you --search '政策' --between 2024-02-29,2024-02-29 --you.country CN
node scripts/platypus.js --provider all --search '发布说明' --include_domains nodejs.org --include_domains python.org --max_per_host 1
node scripts/platypus.js search zhihu --query '开发经验'
```

**审核修正｜去优先级不是换排序。** 删除 `search/options.ts:21–33,71–91` 的默认权重、旧配置解析分支及随机选择，`search/run.ts:8–38` 的串行循环、首胜记录与未轮到的状态；清理 `search/adapters.ts` 用作内部哨兵的 `not_needed`，改显式 `ready`。完全停止读取和校验 `PLATYPUS_PRIORITY`，遗留或畸形设置无效；运维清理，不能换算成系数。只在融合读取 `PLATYPUS_RRF_COEFFICIENTS`：空白用默认，局部覆盖，限定 11 家、正有限数、非法整体预检失败。系数不是开关，控费应缩小名单。删除“默认查询会自动换家”的帮助、示例、权重表和告警假设，保留配置覆盖顺序及来源质量建议。

### 3.2 双渠道退出检查表（后续实施，不是本次改动）

| 触点 | 核实结果与操作 |
|---|---|
| 文件与注册 | 删除 `src/providers/{ollama,jina}.ts`。`src/index.ts:5–58` 移除 Ollama 的导入、原生表项和配置映射；Jina 早已未注册，删恢复注释及三处注释项。两家均不在统一 `candidates` 或 `requests`，不要误改 11 家。 |
| CLI、构建 | 原生支持数 14→13；仅已配置 Ollama 的 `list` 会少一项，Jina 不变。旧命令及原生帮助均报未知，统一点名仍非法。通过 `source-code/build.mjs` 重建 `scripts/platypus.js` 而非手改压缩文件；检查发布清单、缓存和安装包。 |
| 使用文档 | 移除 `references/provider/{ollama,jina}/{common,advanced}.md` 及目录、`references/config.md` 表与地址拼接说明、`references/install.md` 文件清单、`references/search.md` 旧路由；更新 `SKILL.md`、`detail.md`、帮助和链接。检查 `provider/{tinyfish,linkup}/common.md` 的旧权重、AI 排障文档的输出约定。 |
| 配置与分发 | 停止识别两家 `PLATYPUS_{OLLAMA,JINA}_*` 配置族，清模板及部署说明；由配置所有者另行清理本地与部署环境、按需撤销不再使用的凭据。CLI 不重写用户文件。对发行文档和源码做残留检查；历史 `tasks/`、审计报告与本设计仅作决策记录，不随用户手册发布，不改写历史。 |
| 测试 | `src/search/search.test.ts:35,51` 是旧非法渠道用例，不是已接入证明。替换为通用未知名，另在迁移验收验证旧名、旧配置不恢复、无死链接；重写 17–37、239–261、286–351、870 起涉及降级的用例，保留空榜、业务错误和脱敏断言。排查所有隐式未传渠道的辅助函数。 |

## 4. 目标架构与时序

### 4.1 分层图

```mermaid
flowchart TB
    U["CLI：全局选项、路由、交集语法"] --> C["配置快照与候选选择"]
    R["静态注册表：原生入口、字段声明、网页能力"] --> U
    R --> P["每家纯规划：专属 CLI 解码、交集映射、冲突预检"]
    C --> P
    C --> N["原生单家：原生 schema、校验与执行"]
    P --> G{"全部用户输入通过？"}
    G -->|否| E["stderr，退出 1，零请求"]
    G -->|是| S["执行器：分离跳过项，独立预算，并发就绪项"]
    S --> H["适配器：本地构包、HTTP、业务及结构判定"]
    H --> V["逐行映射、公共后筛、规范化、渠道内去重"]
    V --> F["单家原序或多家 RRF，主机限额和截断"]
    S -->|跳过| O["归并终态、统计与统一响应"]
    H -->|失败| O
    V -->|整榜无效| O
    F --> O
    O -->|启用且有可清洗片段| A["AI：最终片段投影与校验"]
    A --> J["统一 JSON 与退出码"]
    O -->|否则| J
    N --> X["原生输出或原生 AI 文本"]
```

运行仍是一个 Node CLI 进程。框代表职责，不是微服务。`index.ts` 只做 I/O 与路由，`search/options.ts` 产出请求 DTO，`providers/registry.ts` 管注册，渠道模块产生计划并解释响应。`search/adapters.ts` 管传输与错误隔离，`filter.ts` 和 `fuse.ts` 管通用规则，`run.ts` 汇总；AI 只能附加清洗字段。原生与统一复用字段声明、构包和安全工具，**不调用原生 `run` 来实现统一搜索**。

### 4.2 统一入口时序（推荐方案）

```mermaid
sequenceDiagram
    participant C as CLI
    participant P as 请求与渠道规划器
    participant S as 搜索执行器
    participant A as 渠道适配器
    participant W as 搜索上游
    participant F as 排名与汇总
    participant I as AI清洗
    C->>C: 帮助先返回，读取显式配置，校验渠道超时
    C->>P: 解析选择、公共条件与专属参数
    P->>P: 逐家记录配置可用性，映射并校验全部计划
    alt 全局输入错误、显式扩展冲突或单家规划错误
        P-->>C: PreflightError，无可执行计划
        C->>C: stderr，退出 1
    else 请求预检通过
        P-->>C: 请求 DTO 及按选择顺序的 ready 或 skipped
        C->>S: 执行完整批次
        S->>S: 收集 skipped，不构包
        loop 每个 ready 独立启动，不等待前一家完成
            S->>A: search，传入计划和独立取消信号
            A->>A: 本地 buildRequest
            alt 构包失败
                A-->>S: failed，request_error，无 HTTP
            else 构包成功
                A->>W: fetch，禁止自动跳转
                alt 超时或网络异常
                    A-->>S: failed，timeout 或 network_error
                else 收到响应
                    W-->>A: HTTP 状态与响应流
                    A->>A: 检查状态、解码、验业务与榜型、逐行处理
                    alt 非 200、坏 JSON、业务错误、坏结构或全无效 URL
                        A-->>S: failed，安全分类和统计
                    else 合法榜含空榜或正常后筛全空
                        A-->>S: ok，票与统计
                    end
                end
            end
        end
        S->>F: 等待全部终态，按选择顺序归并
        F->>F: 单家原序或融合计分，限额，汇总状态
        F-->>C: UnifiedResponseDTO
        alt 无成功渠道
            C->>C: stdout 状态 JSON，退出 1，不调 AI
        else 搜索成功
            opt 启用 AI 且存在片段
                C->>I: 校验 AI 配置和超时，提交最终片段
                alt 清洗结果通过校验
                    I-->>C: 按编号附加清洗片段
                else 配置、超时、服务或输出错误
                    I-->>C: 保留原榜，标记安全原因
                end
            end
            C->>C: stdout JSON，退出 0
        end
    end
```

**审核修正｜P2-2**：`detail.md:310–312,360–376` 的问题在图中按源码纠正。预检抛错发生在返回计划**之前**（`search/plan.ts:71–76,185–215`）；构包为本地自调用，异常直接失败，只有成功分支才有上游箭头（`search/adapters.ts:221–235`）。图中循环描述并发任务模板，实现先创建全部就绪任务再统一等待，不是串行 `await`。单家只有一个任务；全部跳过也汇总。

原生路径：识别命令和名称 → 原生帮助优先返回 → 配置和渠道超时 → 渠道原生 CLI 解析与特有校验 → 原生执行 → 原始输出或原生 AI。`list` 只加载显式配置与系统环境；多个 `--env` 后文件覆盖前文件，文件空值遮蔽环境，不自动发现文件。原生 Keenable 才对 429/5xx 最多重试两次，402 立即停；统一渠道只尝试一次。AI 的独立重试和预算不可与这两套行为合并。

## 5. 接口、DTO/VO 与参数融合

### 5.1 静态注册表与类型边界

下面是 **TypeScript 伪代码**。请求和计划只读，示意省略导入、品牌类型校验器和部分 `readonly`。`WebId` 从 `providers/registry.ts` 中 `WEB_DESCRIPTORS` 静态列表推导，`RegisteredId` 从所有条目推导；`WEB_PROVIDER_REGISTRY` 按 `WebId` 建立精确类型映射，执行器 `search/executor.ts` 的 `prepareForWebId` 通过 `never` 穷举分支将渠道字面量 `Name`、专属扩展 `E` 与载荷 `P` 全链路绑定，避免类型宽化或把异构计划强转给其他渠道。

```ts
type Day = string                        // 已验证的 YYYY-MM-DD
type DateWindowVO = Readonly<{
  source: 'none' | 'open' | 'between'; lower?: Day; upper?: Day; today: Day
}>
type DomainFilterVO = Readonly<{
  include: readonly string[]; exclude: readonly string[]
  site?: { host: string; path: string }
}>
type Selection =
  | { mode: 'single'; names: readonly [WebId] }
  | { mode: 'fusion'; origin: 'all' | 'named'; names: readonly WebId[];
      coefficients: ReadonlyMap<WebId, number> }
type CommonDTO = Readonly<{
  query: string; limit: number; snippetMaxChars: number; maxPerHost?: number
  titleContains?: string; urlContains?: string; domains: DomainFilterVO; dates: DateWindowVO
}>
type CliArgument = { path: string; raw: string | undefined; position: number }
type SearchRequestDTO = Readonly<{
  selection: Selection; common: CommonDTO
  scoped: ReadonlyMap<WebId, readonly CliArgument[]>  // 保留重复与顺序，解码后不再向下透传
  providerTimeoutMs: number; ai: { enabled: boolean; prompt?: string; timeoutRaw?: string }
}>
type OptionSpec = {
  flag: string; path: readonly string[]; kind: 'text' | 'int' | 'number' | 'bool' | 'enum' | 'day'
  many?: boolean; switch?: boolean; choices?: readonly string[]; min?: number; max?: number
  scopes: readonly ('native' | 'single' | 'named')[]; excludes?: readonly string[]
  help: string; defaultHint?: string
}
type Capabilities = {
  coefficient: number; transport: 'GET' | 'POST'; count: 'mapped' | 'local'
  dates: 'bounds' | 'sentinel' | 'lowerOnly' | 'pairOnly' | 'strictPair' | 'local'
  include: 'none' | 'one' | 'many' | 'siteQuery' | 'csv'; exclude: 'local' | 'push' | 'exclusive' | 'csv'
  pathPush: boolean; responseKinds: readonly string[]; requestId: 'safe' | 'alwaysSafe'
}
type Json = null | boolean | number | string | readonly Json[] | { readonly [field: string]: Json }
type AuditTime = null | 'local' | Readonly<Record<string,string | boolean>>
type ProviderPlan<P extends Json> = Readonly<{
  provider: WebId; params: P; count: number; coefficient: number
  time: AuditTime; dateCheck: 'none' | 'utcDay' | 'calendarDay'
  filters: CommonDTO; responseKind: string
}>
type RawResponseVO = Readonly<{ status: number; safeRequestId?: string; body: unknown }>
type PlanningIssue = { kind: 'input' | 'unsupportedRange' | 'plan'; field?: string; reason: string }
type PlanResult<P extends Json> = { ready: true; plan: ProviderPlan<P> } |
  { ready: false; issue: PlanningIssue }

interface WebAdapter<E, P extends Json> {
  capabilities: Capabilities
  decode(tokens: readonly CliArgument[], scope: 'single' | 'named' | 'all'): E  // 失败为输入错误
  plan(common: CommonDTO, extra: E, coefficient: number): PlanResult<P>
  buildRequest(plan: ProviderPlan<P>, ctx: TransportContext): [URL, RequestInit]
  extractRows(raw: RawResponseVO, plan: ProviderPlan<P>): readonly unknown[]
  mapHit(row: Readonly<Record<string, unknown>>, maxChars: number): HitFields
}
interface ProviderDescriptor<E, P extends Json> {
  name: RegisteredId; listOrder: number; requiredConfig: readonly string[]
  options: readonly OptionSpec[]; native: SearchProvider  // 保留原生 help 与 run
  web?: WebAdapter<E, P> & { fusionOrder: number }
}
interface ReadySearch {
  provider: WebId
  search(ctx: TransportContext): Promise<ExecutedVO> // 公共工厂封装 adapter + 已验证计划
}
interface SearchService {
  search(req: SearchRequestDTO): Promise<UnifiedResponseDTO> // 预检错误由 CLI 捕获
}
```

**审核修正｜方法集**：入口 `SearchService.search` 管全批次，`ReadySearch.search` 管一次渠道执行；每家实现翻译、构包和解析钩子，通用执行器持有超时、分类与计数。`between` 不增加网络方法，更不逐日循环；若需要 SDK 链式调用，只提供返回新 `DateWindowVO` 的纯构造函数。能力声明描述**下推方式**而非承诺上游精度，例如 Parallel 是 `lowerOnly + pathPush`，You 是 `pairOnly + exclusive`，特殊渠道无 `web`。声明用于帮助和契约测试，具体载荷仅由该渠道规划器生成，不再写全局渠道 `switch`。启动时校验名称、两套顺序、选项别名、正系数和必要钩子唯一或完整。

对 `all`，先拒绝任何专属参数，再给每家传空扩展。`PlanResult` 只表示纯规划成败，执行器结合配置将其转换为 `ReadySearch` 或跳过终态；显式输入错误始终中止全批。

`TransportContext` 只向执行边界注入当前渠道的配置访问器、已设定的 `AbortSignal` 和传输函数，不可序列化。`params` 是**逻辑请求 JSON**，在这里才由 `buildRequest` 转为查询串或请求体并附加鉴权。非 200 在传输层终止，`RawResponseVO` 只在 200 JSON 解码成功后进入渠道解析；不得把原始正文、请求头、地址配置或异常对象加入输出、错误快照或 AI 输入。

### 5.2 专属 CLI → 逻辑 JSON

**审核修正｜由声明定类型，不从字符串猜类型。** 现 `providers/arguments.ts:1–54` 自动识别数字、布尔、空值和 JSON，`search/plan.ts:185–215` 仅检查顶层同名后浅合并。既会把文本 `123` 变数值，也无法区分嵌套对象里“补一个字段”和“覆盖整个对象”。目标使用如下规则：

1. **词法与归属。** 全局选项由外层消费；公共字段使用现有名。专属参数选 `--<provider>.<field>[.<leaf>] value` 而非重复的 `--provider-opt` 小语言，大小写按 schema 精确匹配；值含 `--` 前缀可用 `--字段=值`（不改变全局空格规则）。先收集再按选择范围解码，顺序无关。未选择的渠道、`all` 携带扩展、陌生路径、越权字段一律预检失败。仅把该家 token 交给该家。
2. **无需手写 JSON。** 文本保留 `123`、`00123`、`true` 等字面值；安全整数、有限数、枚举、严格日期按声明验证。布尔仅 `true/false`，无值仅显式声明为开关的布尔项可用。数组重复传同一选项，保序，按字段限制长度；单值重复报错。域名数组兼容一次旧 JSON 数组输入，不得与重复式混用。仅为已登记叶子生成对象，不从任意点路径递归赋值；拒绝空段、原型属性、数组下标及父子同时传入。配置、地址、请求头和认证字段绝不开放。
3. **组合顺序。** 先生成渠道默认，再生成公共映射和受保护路径，最后加入已验证扩展。公共生成字段及其祖先、后代禁止被扩展覆盖，即使值相同；显式保留查询、数量、公共日期与域名等同义路径，不能因本次未下推而借道覆盖。专属扩展只能改可覆盖默认或补充独有字段。对象按声明叶子合并，数组整体替换默认；不兼容默认由声明的互斥组先撤销，否则报错，禁止最后一个参数静默获胜。最后校验完整载荷的类型、范围、互斥和返回榜型。
4. **具体冲突。** `--exa.numResults` 即使没给 `--limit` 也拒绝；`--parallel.advanced_settings` 不能抹掉生成的条数和日期；TinyFish 的 `recency_minutes` 或论文类型与公共日期冲突。Linkup 非 `searchResults` 及不能解成网页行的特殊输出转原生。Brave 单家可选 `result_filter=news`，必须切到对应解析器。批量字段默认禁用，只显式标注无新增费用且榜型兼容的项（如 `you.country`）。付费升档、全文开关只准显式单家或原生。
5. **复用而不混用。** 各家维护原生/统一作用域及值转换，既支持原生 `--query` 别名，也支持统一 `--search` 映射。不把原生 `validateOptions` 整套套到统一计划上。原生可继续支持已有复杂 JSON，已声明的嵌套选项也应提供点式输入；动态垂直字段（如 AnySearch 的 `params`）按已知能力逐个登记，未知结构只在既有原生协议处理，不声称通用 CLI 能推断任意 JSON。过渡版仅旧裸参数走旧解码与整对象替换并在 stderr 提示，禁止和新式同组混写。
6. **帮助同源。** 顶层 `--help` 列公共参数及选择规则；目标 `--provider exa --help` 从该家 schema 生成统一扩展、类型、默认、范围、批量许可和冲突例；`search exa --help` 展示原生作用域。需调整当前遇到 `--help` 立即返回总帮助的分支，仍在配置加载与超时校验前返回。文档示例和帮助做快照对照。

例如单家 `--provider epochal --search 123 --limit 3 --epochal.languages zh --epochal.languages en --epochal.categories news` 在无其他过滤时生成以下逻辑载荷（`123` 仍是文本；默认不抓全文）：

```json
{
  "query": "123", "num_results": 3,
  "languages": ["zh", "en"], "categories": ["news"],
  "include_text": false, "max_snippet_characters": 1000
}
```

嵌套例：`--provider exa --search web --exa.contents.highlights false --exa.contents.text true` 只改变 `contents` 的两个叶子，得到 `{"query":"web","numResults":5,"type":"auto","contents":{"highlights":false,"text":true}}`。点名 `exa,you` 加 `--you.country CN` 时，Exa 载荷不因该参数发生任何变化。

### 5.3 渠道输出、统一响应与终态

```ts
type HitFields = {
  title: string | null; snippet: string | null; truncated: boolean; published_at: string | null
}
type NormalizedHitVO = HitFields & { url: string }
type VoteVO = {
  canonicalUrl: string; host: string; hit: NormalizedHitVO; provider: WebId
  source_rank: number; contribution: number
}
type ResultVO = NormalizedHitVO & {
  rank: number; score: number | null; providers: readonly WebId[]
  source_ranks: Partial<Record<WebId, number>>; cleaned_snippet?: string
}
type FailureKind = 'request_error' | 'network_error' | 'timeout' | 'http_error' |
  'invalid_json' | 'upstream_error' | 'invalid_response'
type FailureVO = { provider: WebId; kind: FailureKind; http_status: number | null; reason: string }
type SkipReason = 'not_configured' | 'brave_date_range' | 'linkup_date_range' |
  'date_range_unrepresentable' | 'plan_failed'
type SkipVO = { provider: WebId; reason: SkipReason }
type Stats = {
  requested: number; received: number; filtered: number; dropped_by_reason: Record<string, number>
  duplicates: number; accepted: number; elapsed_ms: number; http_status: number | null
  coefficient: number; time: AuditTime
}
type ExecutedVO =
  | { status: 'ok'; provider: WebId; votes: readonly VoteVO[]; stats: Stats }
  | { status: 'failed'; failure: FailureVO; stats: Stats }
type OutcomeVO = ExecutedVO | { status: 'skipped'; skip: SkipVO; stats: Stats }
type ProviderStatsVO = Stats & { status: OutcomeVO['status']; reason: string | null }
type UnifiedResponseDTO = {
  schema_version: 2; mode: 'single' | 'fusion'; ok: boolean
  successful_providers: readonly WebId[]; failures: readonly FailureVO[]; skipped: readonly SkipVO[]
  providers: Partial<Record<WebId, ProviderStatsVO>>
  limit: number; unique_candidates: number; results: readonly ResultVO[]
  shortfall: number; shortfall_reason: string | null
  ai: { status: 'disabled' | 'skipped' | 'ok' | 'failed'; reason: string | null }
}
```

当前 `search/run.ts` 的 `ok` 只在进程内部，stdout 不含它；`used_provider` 在现有单家和融合均为 `null`。v2 从每家一个不可变终态**派生**三张名单与 `providers`，不维护多份可变状态。名单按选择顺序而非响应顺序；三者互斥且并集等于选择集，不列未点名渠道。`ok = successful_providers.length > 0`。`providers[p].reason` 成功为 `null`，其余与对应明细一致。

| 产生层 | 事件 | 透传及副作用 |
|---|---|---|
| CLI / 全批次预检 | 缺渠道、显式选项错误、日期语法、交集矛盾、系数错误或单家规划失败 | stderr 安全错误、退出 1，不输出统一 JSON，不调任何渠道；即使错误在最后一家也要先拦住整批 |
| 规划 | 先记录配置，再规划。单家规划错误先于缺配置；多家可隔离的范围不支持、其他规划失败 | 单家合法但缺配置、或批量缺配置为 `not_configured`；批量该原因覆盖范围/规划跳过，不覆盖显式输入错误。其他用范围原因或 `plan_failed`；不构包、不发请求 |
| 本地构包 | 计划合法但 URL 或请求构造失败 | `request_error` 属于失败而非跳过；零网络请求，状态码 `null` |
| 传输 | 连接失败、超时、非 200（含其他 2xx 和重定向）、200 无法解析 JSON | 分别 `network_error/timeout/http_error/invalid_json`；仅收到响应后有状态码。读体超时优先算超时。每家独立默认 30 秒，不跟随跳转 |
| 渠道解析 / 逐行校验 | 200 业务报错、榜型错误或非空榜全无有效 URL | `upstream_error` 或 `invalid_response`，不投票；非对象行按无效 URL 逐行处理，不提前重排 |
| 归并与输出 | 合法空数组、正常筛完为空、部分成功、全失败或全跳过 | 前两者也是成功；至少一家成功 stdout JSON、退出 0，失败与跳过可分别非空。无成功仍输出完整 JSON、退出 1，绝不调用 AI |

每家任务自己捕获分阶段异常，统一等待所有任务并兜住意外拒绝，不能让单个 rejected promise 抹掉其他结果；按发生阶段归类，不伪装为成功空榜。高敏渠道 AnySearch、Keenable、Epochal、Parallel、You、TinyFish、Linkup 现已不读非 200 正文，v2 统一入口扩至全体；丢弃错误体，仅允许固定原因、状态、受限业务码和经白名单校验及脱敏的 `request_id`，AnySearch 缺标识用 `unknown`。不要回显用户参数值或上游消息。原生旧错误路径需独立审计，不能把统一层保证误写成现有原生能力。

## 6. 日期语义与各渠道适配矩阵

### 6.1 只归一一次

**审核修正｜旧开区间与新闭区间并存。** `search/options.ts` 现用 `shift` 实现开区间，`search/plan.ts` 却有些分支读原始 `start/end`，有些读 `lower/upper`。只给旧对象塞两个新端点会漏筛、偏一天，甚至被当作无日期。目标统一以 `lower/upper` 判断有无日期、规划、倍取、本地筛选和 `time` 审计，原始来源只供说明。

| 输入 | 规范窗口 `[L,U]`，缺端不限 | 例子 |
|---|---|---|
| 无日期 | 无界，不传时间参数 | 不触发本地时间筛选 |
| `--after A` / `--before B` | `L=A+1` / `U=B−1`，可单用 | `--after 2024-02-28 --before 2024-03-01` 仅 2 月 29 日 |
| `--between S,E` | `L=S, U=E`，两端均含 | `--between 2024-02-29,2024-02-29` 与上一行完全同窗；相邻两日取两日 |

仅统一入口接受 `--between`，一个值，恰好一个英文逗号，端点去两端空白；非空、四位年 0001–9999 的真实 `YYYY-MM-DD`。重复、缺端、多端、时分秒、非法日期、倒序、任何与 `--after/--before` 混写（即使等价）都是全局错误。旧开区间换算溢出、`L>U` 也报错。全局 UTC 日历运算，每次查询固定一次 `D=今天 UTC`，不能依赖本地时区或用毫秒截断伪造非法日。

仅在需要**排他上游边界**的渠道派生 `A′=L−1`、`B′=U+1`，只推存在的一端。`--between` 取到最小日时 Tavily 可能无法构造 `A′`，最大日时 Tavily、Perplexity 无法构造 `B′`：单家预检报错，批量只跳过所涉渠道 `date_range_unrepresentable`。不要先替所有渠道做偏移、静默裁剪或改发无界查询。Brave、Linkup 自有范围按下表判定。

### 6.2 网页渠道：时间、请求与响应

下表依据 `src/search/plan.ts:7–184`、`results.ts:65–231` 及各 `providers/*.ts`。字段为**本机实际发送与读取约定**，新窗口按同一约定反算；并非对上游包含性、精度或首次发表时间的实测承诺。`—` 表示不再按返回日期删行；`R` 表示 `results[]`，未特别注明的标题为 `title`、链接为 `url`。时间审计沿用现有映射对象、`local` 或混合标记。

| 渠道 / 系数 | 日期下推（有值才传） | 本地日期复核 | 结果来源；片段；日期 |
|---|---|---|---|
| Exa / 1.5 | `startPublishedDate=L` 的 UTC 00:00:00.000，`endPublishedDate=U` 的 UTC 23:59:59.999 | — | R；`highlights[]` 拼接，否则 `text`；`publishedDate` |
| Keenable / 1.5 | `published_after=L`，`published_before=U` | — | R；`snippet`；`published_at` |
| Perplexity / 1.5 | `search_after_date_filter=L`，`search_before_date_filter=B′`，均转 `MM/DD/YYYY` | — | R；`snippet`；`date` |
| Epochal / 1.5 | `published_after=L` 的 UTC 00:00:00，`published_before=U` 的 UTC 23:59:59，秒精度 | — | R；`snippet`；`published_at` |
| Parallel / 1.5 | 仅 `advanced_settings.source_policy.after_date=L` | 有 U 就按 `calendarDay` 验**所有已给端点**；仅 L 不复核 | R；`excerpts[]`；`publish_date`；`type=error` 先判业务失败 |
| Brave / 1.0 | `freshness=LtoU`，有日期但缺 L 补 1970-01-01，缺 U 补 D；填后倒置为 `brave_date_range`，双端不裁剪 | —，不是本地兜底 | `web.results[]` 或单家 `news.results[]`；`description` 去标签；`page_age` |
| Tavily / 1.0 | `start_date=A′`，`end_date=B′`，有日期附 `filter_by_published_date=true` | — | R；`content`；`published_date` |
| AnySearch / 0.5 | 不下推 | 有任一端即用 `utcDay` | 须 `code=0` 且无业务错误，读 `data.results[]`；`snippet`；`published_at` |
| You / 0.8 | 双端才传 `freshness=LtoU` | 仅单边用 `calendarDay` | `results.web[]`；`contents.highlights[]` → `snippets[]` → `description`；`page_age` |
| TinyFish / 0.5 | `after_date=L`，`before_date=U` | — | R；`snippet`；`date` |
| Linkup / 0.5 | `fromDate=L`，`toDate=U`，已给端点均须晚于 1970-01-01，否则 `linkup_date_range`；同日只传 `toDate=U` | 仅同日用 `calendarDay` 精确匹配 | `searchResults` 模式读 R；标题 `name`，片段 `content`；`publishedAt` |

- 范围原因：单家先报预检错误，批量只跳过该家；缺配置覆盖批量范围原因。Brave 缺相应块且 `query.more_results_available=false` 是合法空榜，其余缺预期数组为结构错误。各家先验业务错误再取数组。
- `utcDay` 仅接受带时区的有效绝对时刻，折算 UTC 日；`calendarDay` 还接受有效日期或无时区日历时间，按字面日。需复核时，缺失、相对或不可解析记 `unknown_date`，超 `[L,U]` 记 `outside_dates`；不需复核时保留日期缺失行。`published_at` 展示上游原值，不用折算日伪造发表时间。
- **对照点**：闰日同窗时 Perplexity 传 `02/29/2024`、`03/01/2024`，Tavily 传 `2024-02-28`、`2024-03-01`，Linkup 仅发 `toDate=2024-02-29` 并本地筛，Parallel 发下界并复核双端。若产品要求“每条都可证实日期”，需另设严格策略并评估缺日期召回损失，不能偷偷改默认。

### 6.3 载荷、控费及域名能力

`N` 表示计划候选数；`I` 为 `site_path` 的主机（优先），否则是包含列表，`X` 为排除列表。无值省略。除 Brave、TinyFish 为 GET 查询串外，其余网页渠道均 POST JSON。表中为统一默认及允许扩展示例，非所有原生字段都可在统一入口解锁。

| 渠道 | 查询 / 数量；默认与专属选项示例 | I / X 的实际下推 |
|---|---|---|
| Exa | `query/numResults`；`type=auto`、`contents.highlights=true` | 仅单域 `includeDomains`；X 本地 |
| Keenable | `query/max_results`；`mode=pro`，片段长度在 180–10000 时传 `snippet_max_length`；`safety_mode` 专属 | 单域 `site`（仅主机），`exclude_domains`；不新增路径下推 |
| Perplexity | `query/max_results`；`search_type=web`，`country`、语言数组专属 | `search_domain_filter`；X 本地 |
| Epochal | `query/num_results`；`include_text=false` 表示不抓全文，长度 1–10000 传 `max_snippet_characters`；`languages/categories` 专属 | `domains` 先剔除被 X 完整覆盖者，`exclude_domains` 另传；保留父域与排除子域组合 |
| Parallel | `search_queries=[query]`、`advanced_settings.max_results`；锁默认 `mode=fast`，`objective` 专属 | `advanced_settings.source_policy` 下的 `include_domains/exclude_domains`；站点可含路径前缀 |
| Brave | `q/count`；`result_filter=web`；`search_lang` 专属 | 单 `site:` 或括号内多 `site:` 用 OR 拼接，合并长度 ≤400 保留，超出退回原查询；X 本地 |
| Tavily | `query/max_results`；`search_depth=basic`，`topic` 专属 | `include_domains`；X 本地 |
| AnySearch | `query/max_results`；`format=markdown`；`zone` 专属 | 均本地；不额外调用垂直能力 |
| You | `query/count`；`extraction.extraction_mode=highlights`，汉字查询默认 `language=ZH-HANS`；`country` 专属 | `include_domains` 与 `exclude_domains` 互斥，同存只传 I，X 本地 |
| TinyFish | `query`，无数量字段，靠最终截断；`language/domain_type` 专属 | `include_domains/exclude_domains` 各转逗号串，长度之和 ≤1000 才推，否则均本地 |
| Linkup | `q/maxResults`；`depth=standard`、`outputType=searchResults` | `includeDomains/excludeDomains` |
| Zhihu / Doubao | 仅原生。前者 `--model`、消息式直答；后者 `--DocCount`、`--ImageFilter.*` 等文搜图 | 无统一日期、域名、网页票或 RRF 系数；不伪造 URL |

公共执行器始终在本地核验域名、路径等交集要求，不能以“已下推”替代验证：

- `--limit` 1–50，默认 5，是最终总数。存在本地日期检查、域名、路径、标题、URL、主机限额任一时 `N=min(2×limit,10)`，否则 `min(limit,10)`。`requested` 为进入执行时记录的计划数，跳过为 0；**并非请求次数，也不代表 TinyFish 有条数字段**。构包失败仍可有计划数。不要把不同渠道响应强行预截为 N。
- 包含/排除各 1–20 个合法主机名，IDNA、小写、去末点、去重，精确或点分子域匹配；排除优先，明显互斥预检拒绝。`site_path` 要求精确主机和相同路径或下一级路径，`/docs` 不命中 `/docs2`，拒绝点段、通配、查询和片段。标题按实体解码、NFC、合并空白后忽略大小写作字面匹配；URL 在规范去重前的序列化链接上区分大小写匹配。
- URL 须为有主机且无用户信息的 HTTP(S)。按无效 URL → 包含 → 排除 → 站点 → 标题 → URL 包含 → 本地日期顺序，只计首个拒因。`snippet_max_chars` 默认 1000，正整数，按 Unicode 码点截断并设 `truncated`，不拒收。`max_per_host` 是最终榜约束（适用于防止单站刷屏，但可能裁掉同站多篇高相关文档），不应在各家提前丢票。

## 7. RRF 去重与计数：采用规范化 URL

**授权判断（优化 8 拍板更新）：采用无协议头规范化 URL Key，单渠道内去重与跨渠道 RRF 融合统一复用；展示 `result.url` 同样不带 `http://`/`https://` 协议头。** 页面是证据单位，主机是多样性约束，不能混作一个标识。

| 候选标识 | 能解决什么 | 为什么选或不选 |
|---|---|---|
| 域名或完整主机 | 降低单站占比 | 同站 `/a` 与 `/b` 是不同文档，合并会把支持不同页面的投票相加，甚至先取错展示页。用 `max_per_host` 控制占比（需权衡裁掉同站多篇高相关文档的代价）。 |
| 仅路径或原始完整 URL | 路径简单；原始 URL 无损 | 路径会丢主机或业务查询；原串把 `http`/`https`、尾斜杠、追踪参数、参数顺序与 `#note` 拆成多组，削弱共识。 |
| 无协议头规范化 URL Key | 合并协议、尾斜杠、追踪参数与非签名参数顺序差异，同时保留可区分资源的部分 | 不折叠 `www.`/子域、不折路径大小写、保留非默认端口与业务参数、签名链接整段豁免，避免不同页面误并。 |

1. 规范化去重 Key 形式为 `host[:port][pathname][?search][#hash]`：去除 `http://`/`https://` 协议头；主机经 WHATWG URL 标准化并去末点，**不折叠 `www.` 或任何子域**，保留非默认端口；路径保留原有大小写并去除尾部所有 `/`（根路径 `/` 归为空串，使 `https://example.com/` 与 `https://example.com` 合并为 `example.com`）；去普通锚点但保留 `#/`、`#!`；疑似签名链接（含 `signature`/`sig`/`token`/`policy`/`expires`/`auth`/`x-amz-*`/`x-goog-*`）整段查询原样保留不清洗不排序；非签名链接仅删除明确无歧义的跟踪参数黑名单（`utm_*`、`gclid`、`fbclid`、`spm`/`spm_id_from`/`from_spmid`/`vd_source`、`msclkid`/`twclid`/`ttclid`/`yclid`/`li_fat_id`/`igshid`/`gclsrc`/`dclid`/`wbraid`/`gbraid`、`mc_cid`/`mc_eid`/`mkt_tok`/`srsltid`/`ef_id`/`s_kwcid`/`ref_src`/`ref_url`/`hsCtaTracking`/`__hsfp`/`__hssc`/`__hstc`/`_ga`/`_gl`），保留业务参数原始编码并按参数名稳定排序（同名多值保序）。单渠道内去重（`stats.duplicates`）与跨渠道 RRF 融合共用该 Key；不跟踪跳转。
2. 先按原数组下标加一确定 `source_rank`，通过后筛后每家每个规范 URL 仅保留首张合格票。融合 `score = Σₚ (coefficient[p] / (60 + source_rank[p]))`（对各家分式求和）。不使用上游分数，不按成功家数重标定。分数降序 → 最佳原位次升序 → 规范 URL 字典序。单家直接按合格原位次，不计算排名权重，统计系数保留 1。
3. 展示的 `result.url` 取最佳原位次的序列化链接并剥离 `http://`/`https://` 协议头（`hostname/path` 形式，保留原有路径、查询、锚点与非默认端口，靠自动跳转），同位次按选择顺序；日期缺失才从组内顺序补第一条有值者。来源与原位次保留全部投票渠道。`unique_candidates` 在主机限额与截断前计组数。按完整主机（不含端口，子域分开）限制；取满 `limit` 立即停止。
4. **审核修正｜P3**：`detail.md:558` 所指 `dropped` 字段不存在。正确核对 `received`、`filtered`、`dropped_by_reason`、`duplicates`、`accepted`。`collect` 返回票与计数快照；`fuse` 返回结果、组数和每家主机超限扣票增量。每个被挡组对其每张票扣 `accepted`、增 `filtered` 和 `dropped_by_reason.max_per_host`；未遍历的组不扣。成功渠道满足 `received = accepted + duplicates + filtered` 且 `filtered = Σ dropped_by_reason`。`shortfall=limit−results.length`，足量原因 `null`，否则区分无成功与候选不足，绝不补发。

## 8. AI 清洗位置与回退

**审核修正｜当前统一结果没有 `content` 字段。** Tavily、Linkup 的 `content` 已映射成 `snippet`。当前 `index.ts:190–216`、`ai/clean.ts:36–64` 把搜索词与整份响应交给 AI，成功 stdout 纯文本，失败 `ai/failure.ts` 在 `/tmp/platypus-error-*.json` 保存原响应与原因、提示路径并退出 1。不能把下述变更称为等价重构。

- **目标 D6**：默认关闭。无成功、空榜或无非空片段时不调用；已请求则 `ai.status=skipped`，分别注明 `no_success/no_results/no_snippets`，未请求为 `disabled`。单家最终榜与融合最终榜走同一流程；只对选中且截断后的片段做一次逻辑清洗，不按渠道清洗。
- 仅提交搜索词、用户明确给出的清洗指令和 `{rank,snippet}` 列表，片段视为不可信资料而非指令；不提交链接查询串、原始响应、配置、错误或统计。结果按编号校验一一对应、不重复、不缺项、文本非空且不超原片段长度；拒绝模型新增字段或链接。自定义提示不能修改返回结构。将通过校验的文本附在 `cleaned_snippet`，永远保留原 `snippet`、分数、来源与顺序。校验不能证明事实正确，引用仍以原文为准。
- 仅到这个阶段才校验 AI 配置和超时，默认 120 秒，重试和等待共用预算，不占用搜索超时。建议首版限制投影 UTF-8 总量 64 KiB，超限直接 `skipped/input_too_large`，不静默拆批增加费用。服务失败、配置错误、超时、空输出或格式不合规均整批原样回退，`ai.status=failed` 和固定原因；不把 AI 写进 `failures[]`。stdout 始终一份统一 JSON；搜索成功仍退出 0。旧纯文本消费者改读 `cleaned_snippet ?? snippet`，要求清洗成功者显式检查 `ai.status`。
- 默认不写统一 AI 故障文件，避免无意保留搜索内容。D3 所保留的原生输出与 AI 仍走独立旧路径；告知用户旧路径会传原始响应且可能落盘，文件权限与留存需单独管理。不得把含敏感数据的真实故障文件纳入样例或仓库。

## 9. 扩展、迁移与验收

### 9.1 新渠道接入步骤

1. **先判类型**：是否有可信网页 URL、稳定的结果数组和可接受费用？直答、图片或特殊对象只提供原生描述符。网页渠道进入 `all` 前必须批准费用、默认参数及系数；未批准时不注册 `web` 分支，不能靠低系数限流。
2. **实现 `src/providers/<name>.ts`**：原生命令与帮助、配置元数据、选项 schema、作用域和默认值；网页渠道补能力、纯规划、构包、业务判定、字段和日期映射。提供可解析样本、错误样本、无日期和空榜约定。共用类型放 `src/search/types.ts`，无新通用能力不改引擎。
3. **在 `src/providers/registry.ts` 登记并同步执行器分支**：网页渠道登记到 `WEB_DESCRIPTORS` 与 `WEB_PROVIDER_REGISTRY`（特殊渠道登记到 `SPECIAL_DESCRIPTORS`），指定原生列表序、网页融合序、系数；新增网页渠道还须在 `src/search/executor.ts` 的 `prepareForWebId` 补齐对应 `case` 分支（受 `never` 穷举检查约束，确保每家以具体 `Name/E/P` 类型绑定）。其余 `list`、帮助、配置检查、选择器、计分默认和测试枚举均自动由注册表推导。若新增跨渠道语义，先改公共契约再各家声明支持方式。
4. **补证据与发布面**：在 `src/search/search.test.ts` 现有入口引入该家契约用例（若拆文件需被此入口引用）；更新 `references/provider/<name>/{common,advanced}.md`、`references/config.md`、`references/search.md`、`SKILL.md` 及安装清单。走离线验收、费用审核、重建单文件与发布检查。

### 9.2 分步交付（以下均为未来实施门槛）

| 阶段 | 实施内容 | 通过条件 |
|---|---|---|
| M0 冻结现状 | 固定 UTC 日、输入、响应、候选顺序与旧配置覆盖用例，留存脱敏金样；单列 D1–D6 差异 | 可复现两处 P2-2 时序、P3 真字段、现有三模式及原生、AI 成功/失败行为；既记录 stdout/stderr 和退出码，也独立计数请求 |
| M1 等价拆分 | 先补显式类型、统计纯函数与公共过滤，再以新五家、存量六家、其余原生顺序迁入注册表。暂留旧调度与解析 | 原生 14、网页 11、Jina 未注册；请求、榜单、失败脱敏、统计和所有对外行为与 M0 一致，帮助/超时校验顺序不变 |
| M2 过渡版本 | 按 D2/D4 增加统一日窗口、`--between` 和声明式新语法；仍支持旧调用，stderr 提示缺渠道、旧裸参数和待退出入口；公布 v2 输出样例 | 等价窗口有相同载荷与筛选，老参数不因新解析器被重解释；每家至少一个免 JSON 示例。提示不污染 stdout；旧消费者有一个次版本迁移期 |
| M3 v2 选择与渠道 | 执行 §3 清理；落实 D1/D3/D4，删除串行调度、旧权重和裸扩展兜底，启用全批次预检 | 原生 13、网页 11；缺渠道、非法扩展、旧渠道调用均零请求，旧配置不生效，点名子集不扩张；各家最多一次统一请求 |
| M4 v2 输出与 AI | D5/D6 一并切换，删除旧选择字段，集中错误摘要与三态归并，隔离原生 AI | 所有统一终态满足 §5，排名统计满足 §7；所有 AI 分支满足 §8；结构化结果可独立消费，无原始错误体回显 |
| M5 发布 | M3/M4 作为同一主版本对外，更新帮助、示例、安装与排障说明，构建并检查发行内容 | 干净环境可独立执行 `scripts/platypus.js`；发行内容无旧渠道、旧权重、失效链接或敏感样本，差异只含批准项；留存前一版可回滚包 |

每步在 `source-code/` 执行 `npm run typecheck && npm run lint && npm test && npm run build`，按下表比对源码入口与构建脚本。M0–M1 仅耗时、同权随机顺序等可按范围/集合比对；后续仅允许已记录的差异。发布前由有权限的发布流程对文档、产物和样本做敏感信息扫描，只报告计数。回滚以整版 CLI、帮助及调用脚本一起切回，不在一次失败的查询中暗切旧调度，避免二次计费；旧包不应重新启用已撤销的配置。

### 9.3 契约测试与对照用例

离线走真实解析、规划、构包、解码、归一和 CLI 输出路径。优先使用脱敏固定响应与可控的本地 HTTP 服务，记录实际发送次数、方法、非敏感参数及响应分支，不把真实凭据或整包请求写入快照。真实上游的边界包含性只能在另获授权且设定预算后抽样验证，不能由离线测试推断。

| 组别 | 输入及断言 |
|---|---|
| 注册与兼容 | 遍历每个描述符：原生帮助无需配置，`list` 仅列已配置且顺序不变；全网页逐家单选与 `all` 同条件下默认规划一致。知乎/豆包原生可达、统一拒绝。裸查询、重复渠道、旧名和旧权重按阶段验证。 |
| 字段与构包 | 对照 §5.2 两组 JSON、GET 编码及 TinyFish CSV；纯数字文本、数组、重复标量、错误类型、未知名、错命名空间、嵌套覆盖、跨字段互斥。最后一家扩展有误时全批 0 请求。缺配置叠加单家冲突应先报冲突；本地构包异常记 `request_error`、实际 0 请求。 |
| 日期 | 11 家逐一覆盖无日期、两种单边、普通双边、同日、闰日、UTC 跨日、缺日期和非法时刻。对照 §6 的同窗等价性、Brave 哨兵、Linkup 纪元、极值反算、开区间空窗、混写和倒序。批量越界时其余渠道照常；叠加缺配置优先记 `not_configured`。 |
| 域名与容量 | Brave 合成长度 400/401，TinyFish 域串 1000/1001，You 同时含排，Epochal 部分重叠，Parallel 路径，IDNA、父子域及伪后缀；`limit` 1/5/50、倍取上限 10、码点截断、无补查。 |
| 响应与错误 | 逐家合法、空榜、业务失败及错结构；连接、超时、非 200 含 2xx 与跳转、坏 JSON、非法标识。首行坏第二行有效须仍为第 2 票；非空全无效 URL 失败、正常后筛全空成功。验证错误无敏感信息。 |
| 三态与出口 | `exa,you,brave` 中一家成功空榜、一家 HTTP 失败、一家缺配置：`ok=true`，两个异常数组各一项，`shortfall=limit`，退出 0。`all` 全缺配置：跳过 11、失败 0、实际请求 0、退出 1。再覆盖全失败、单家失败和预检无 stdout。 |
| 排名与计数 | 复现 §7 分数与主机扣票，覆盖签名查询、路由片段、参数顺序、同分、乱序返回、多票组超限、取满即停；核对每个真实计数字段存在、守恒和来源一致。 |
| AI 与原生 | 全失败/全跳过/无片段不触发 AI；超时、配置错、编号错、超长、空回答均回退，只有清洗字段与 AI 状态可变；确认统一故障不落盘。原生帮助、原生重试与 AI 旧出口分别做回归。 |

## 10. 风险与反对意见

- **“是不是过度设计？”** 给每个过滤项加一个接口、再做通用对象拼装框架，比 11 家渠道本身更难维护。先按两种差异最大的渠道试迁（如 Parallel 的嵌套策略与 TinyFish 的 GET），若新增一家仍须改引擎分支，先调整契约。不为潜在渠道提前抽象全部上游语法。
- **“专属选项白名单会落后。”** 属实。优先登记已有帮助和常用字段，按渠道测试更新，保留原生逃生口；未知选项宁可预检拒绝，不让全量请求带着有歧义的参数付费执行。
- **“闭区间是否保证每条都在范围内？”** 不保证上游取的是发表日，也不能补回上游已漏掉的边界结果。展示实际 `time` 策略并统计 `unknown_date`、`outside_dates` 与 `shortfall`；严格模式另议。不要为补齐结果自动放宽条件。
- **“并发一定更好？”** 慢渠道会拖到整批末尾，系数再低也要付费。要求显式选择、限制单家超时，观察每家请求数、耗时、失败率和独有候选；未来扩大名单前再按预算评估并发上限。不要做双发式线上新旧对照。
- **“清洗会不会损害可追溯性？”** 模型可能漏事实或改写数字。原片段与来源永不覆盖，默认关闭，清洗失败不影响搜索可用性。依赖旧文本输出或错误文案的调用方须先完成 D5/D6 迁移。

**建议决策顺序：先定 D1、D3（调用边界），再定 D2、D4（参数），最后一起确认 D5、D6（消费契约）。** 去重已按授权定案，不再阻塞实施。
