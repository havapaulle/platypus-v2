<!--
doc-meta
类别: 测试方法
原始路径: ~/platypus-bench/plan-freekey.md
日期: 2026-12-26
方案相关性: 无（两方案共用；免 Key 渠道评测方法与计划）
-->
# 免 Key 搜索渠道接入 Platypus 的验证计划书

> **计划日期**：2026-12-26  
> **目标仓库**：`~/platypus-work/platypus`（v2 架构：单文件 CJS、仅依赖 Node >= 22.21 内置模块、零第三方运行时依赖）  
> **参考依据**：`~/platypus-bench/report-competitors.md`（开源竞品报告）、`~/platypus-work/platypus/detail.md`（Platypus v2 金标准）  
> **执行原则**：**宁缺毋滥，质量优先**——只接入搜索质量达标、可稳定适配 Platypus 交集模型的免 Key 渠道；质量低、反爬严或依赖重型运行时的渠道一律淘汰。本计划书仅规划验证方案，不涉及实际接入与代码改动。

---

## 1. 候选免 Key 渠道清单

### 1.1 筛选边界与排除清单

严格遵循 Platypus v2 定位红线（零第三方运行时依赖、纯 Node `fetch` 直连、无头浏览器禁入、重型自托管服务禁入），先对 `report-competitors.md` 中出现的免 Key 方案执行一轮前置过滤，以下类别**直接排除，不进入实测**：

| 排除类别 | 代表项目 / 渠道 | 排除理由 |
|---|---|---|
| **需自托管重型服务** | 自托管 SearXNG（`one-search-mcp`、`search2ai`、`hec-ovi/websearch-skill`、`searchmesh-mcp`、`aggregate-search-mcp`）、TrailSearch（`tavily-open`，需 SQLite FTS + Redis + Crawl4AI）、本地 int4 神经重排（`mcp-open-fast-websearch`）、本地 Tor（`hec-ovi/websearch-skill`） | 违背 Platypus 零依赖单文件 CLI 定位，部署运维成本过高，不属于“开箱免 Key 渠道”。 |
| **需内置无头浏览器** | `mrkrsl/web-search-mcp`（Playwright Chromium/Firefox 驱动 Bing/Brave）、`one-search-mcp`（`agent-browser` 本地浏览器搜索）、`FactReach` 的 `browser-harness` | 依赖数百 MB 浏览器二进制与易碎 DOM 脚本，启动慢、环境脆弱，彻底破坏单文件分发模型。 |
| **强依赖登录态 / JS 渲染的社媒** | 小红书、抖音、微博、微信公众号、B 站、X/Twitter、Instagram、Facebook、LinkedIn（`FactReach`、`union-search-skill`） | 强反爬与登录 Cookie 依赖，不具备通用网页搜索稳定性，且不属于通用网页池职责。 |
| **跨语言运行时封装** | 直接调用 Python `ddgs` 包或 Rust `ferris-search` 二进制 | 不引入 Python/Rust 运行时；仅提取其底层可由 Node.js 原生 `fetch` 直连的 HTTP 端点进入候选清单。 |
| **已移出主程序的特殊单站** | 知乎（`ferris-search`、`union-search-skill`）、豆包 | 依据 `detail.md` D3，知乎与豆包已移出 Platypus 主程序至 `standalone/` 独立交付，不再回流主池。 |

---

### 1.2 A 类：通用全网免 Key 候选渠道（15 个，首期重点验证）

从 `open-webSearch`（11+ 引擎）、`ddgs`（多后端）、`easy-websearch`（9 免 Key 默认源）、`ferris-search`（14 引擎）、`union-search-skill`（26 免 Key 源）、`ultimate-web-search-skill`、`FactReach`、`exa-mcp-server` 等项目提取并去重后，共得到 **15 个通用全网免 Key 候选渠道**（按接入方式与语种特征归类）：

| 编号 | 渠道 ID | 渠道名称 | 来源项目（去重汇总） | 接入方式与候选端点 | 预期稳定性 | 被封 / 风控风险 | 备注 |
|---:|---|---|---|---|---|---|---|
| 1 | `ddg` | DuckDuckGo (HTML / Lite) | `open-webSearch`、`ddgs`、`easy-websearch`、`ferris-search`、`union-search-skill`、`ultimate-web-search-skill`、`mrkrsl/web-search-mcp`、`FactReach` | **直连网页搜索端点**（`https://html.duckduckgo.com/html/` 或 `https://lite.duckduckgo.com/lite/`，POST/GET） | 中 | **中**（高频触发 202/CAPTCHA 异常页，需节流与 UA 规范） | 竞品出现频次最高，英文为主，底层偏 Bing |
| 2 | `bing_web` | Bing Web 搜索 | `open-webSearch`、`ddgs`、`easy-websearch`、`ferris-search`、`FactReach` | **直连网页搜索端点**（`https://www.bing.com/search?q=...` / `cn.bing.com`） | 中低 | **中高**（对机房 IP、Cookie 与请求头敏感，易返回空结果或跳转验证码） | `mrkrsl/web-search-mcp` 需靠 Playwright 才能稳跑，纯 `fetch` 稳定性待实测 |
| 3 | `brave_web` | Brave Search 网页版 | `open-webSearch`、`ddgs`、`union-search-skill`、`FactReach` | **直连网页搜索端点**（`https://search.brave.com/search?q=...`） | 低~中 | **高**（Cloudflare / PoW 反爬严格，HTML 结构可能变动） | 独立索引质量高；与已有付费 `brave` 同源，需对比免费页稳定性 |
| 4 | `startpage` | Startpage 网页搜索 | `open-webSearch` | **直连网页搜索端点**（`https://www.startpage.com/sp/search`） | 低~中 | **高**（Google 代理层，对非浏览器流量与云机房 IP 风控极严） | 若能直连则可间接获得 Google 索引 |
| 5 | `yahoo` | Yahoo Web 搜索 | `ddgs`、`union-search-skill` | **直连网页搜索端点**（`https://search.yahoo.com/search?p=...`） | 中 | **中**（偶发同意页/限流，链接常带 `r.search.yahoo.com` 追踪包裹需解码） | 底层以 Bing 为主，需验证直链还原能力 |
| 6 | `mojeek` | Mojeek 独立搜索 | `ddgs` | **直连网页搜索端点**（`https://www.mojeek.com/search?q=...`） | 中 | **中**（反爬相对温和，但机房 IP 仍可能限流） | 独立爬虫索引，中文覆盖可能偏弱 |
| 7 | `mwmbl` | Mwmbl 开源搜索 | `easy-websearch`、`ultimate-web-search-skill` | **公开 API / 轻量网页端点**（`https://mwmbl.org/api/v1/search/?s=...`） | 中低 | **低**（开源非商业项目，无强反爬，但节点负载偶有波动） | 需重点实测索引覆盖率与中文支持 |
| 8 | `yandex` | Yandex 网页搜索 | `ddgs`、`union-search-skill` | **直连网页搜索端点**（`https://yandex.com/search/?text=...`） | 低 | **极高**（SmartCaptcha 触发率极高，服务器 IP 几乎秒封） | 预计大概率触发硬红线，实测确认后快速淘汰 |
| 9 | `baidu` | 百度网页搜索 | `open-webSearch`、`easy-websearch`、`ferris-search`、`union-search-skill` | **直连网页搜索端点**（`https://www.baidu.com/s?wd=...`） | 低~中 | **高**（安全验证频繁；结果 URL 默认为 `baidu.com/link?url=...` 加密跳转链） | 若无法不经重定向还原真实 URL，直接触碰 Platypus 红线 |
| 10 | `sogou` | 搜狗网页搜索 | `open-webSearch`、`easy-websearch`、`union-search-skill` | **直连网页搜索端点**（`https://www.sogou.com/web?query=...`） | 低 | **高**（验证码频繁、加密跳转链接 `/link?url=...`） | 中文备选，重点查加密链与垃圾占比 |
| 11 | `so360` | 360 搜索网页版 | `easy-websearch`、`union-search-skill` | **直连网页搜索端点**（`https://www.so.com/s?q=...`） | 低~中 | **中高**（反爬与跳转封装，SEO/广告占比需重点测） | 中文备选 |
| 12 | `quark` | 夸克 / 神马搜索 | `union-search-skill` | **直连网页搜索端点**（`https://quark.sm.cn/s?q=...`） | 低~中 | **中高**（移动端接口，对 UA/频控敏感） | 中文移动端索引，需测桌面/技术类查询质量 |
| 13 | `examcp` | Exa 托管免 Key MCP 端点 | `easy-websearch`、`open-webSearch`、`exa-mcp-server` | **公开 API / 远程 MCP HTTP**（`https://mcp.exa.ai/mcp`） | 中高 | **中**（匿名免费策略可能随时限流或关闭） | 预期质量高，但与现有付费 `exa` 同源，重点测限流与重叠率 |
| 14 | `parallelmcp` | Parallel 托管免 Key MCP 端点 | `easy-websearch`、`agent-web-search` | **公开 API / 远程 MCP HTTP**（Parallel 免费远程端点） | 中 | **中**（依赖厂商免费策略与匿名额度限制） | 与现有付费 `parallel` 同源，需核实免 Key 端点当前是否开放及限流阈值 |
| 15 | `degoog` | DeGoog 免 Key 代理搜索 | `easy-websearch` | **直连第三方聚合/代理端点** | 低 | **中高**（第三方社区维护，上游波动与停服风险大） | 需实测当前存活状态、延迟与数据干净度 |

---

### 1.3 B 类：公开 API 垂直 / 开发者 / 学术渠道（归档备选，不进首期通用网页 `all` 池）

竞品报告还提及一批免 Key 公开 REST API 垂直源（如 `easy-websearch` 的 25 个意图垂直引擎、`open-webSearch`、`ferris-search`、`FactReach`、`mcp-open-fast-websearch`）：

- **百科与知识库**：Wikipedia API（MediaWiki REST/Action API）
- **开发者与社区**：Hacker News（Algolia API）、GitHub Public Search API（未认证 10 req/min）、Stack Overflow API、MDN、npm / crates.io / Docker Hub、OSV、DeepWiki、Context7、CSDN、Juejin、LinuxDo、V2EX
- **学术论文**：arXiv API、OpenAlex、Crossref、Semantic Scholar、PubMed、Hugging Face

**处置说明**：上述渠道均为单领域或单站垂直源，无法回答通用 8 题全网查询（如中文政策、新闻、事实核查），且天然违反“来源多样性”要求，**不纳入 Platypus 通用网页 `all` 池的首期验证**；若未来 Platypus 拓展垂直/学术分组（对应竞品报告 P1-3），再单独按垂直标准评审。

---

## 2. 交集模型适配验证方法

Platypus v2 的核心约束是**所有进入统一网页池的渠道必须实现 `WebAdapter` 接口并完整兼容 12 个公共交集字段**（参见 `detail.md` 与 `source-code/src/search/types.ts`、`filter.ts`）。每个候选渠道必须通过实测明确每个字段的落地方案：**原生支持（Native）**、**二次筛选模拟（Local Post-Filter）** 或 **不支持（Unsupported）**。

### 2.1 12 个公共交集字段适配核对矩阵

验证执行者须对每个候选渠道逐项核查下表 12 个字段，并对应 Platypus `Capabilities` 类型签名定级：

| 交集字段 | Platypus 语义要求 | 原生支持（Native）判定标准 | 二次筛选模拟（Local）判定标准 | 不支持（Unsupported）红线 |
|---|---|---|---|---|
| `search` | 必填非空查询词，原样发送 | 上游接收中英文 UTF-8 查询词并返回相关结果 | 不适用（必须原生支持） | 乱码、拒收中文或强制改写导致偏题 |
| `limit` | 1–50，默认 5（存在本地筛选时 `computeCandidateCount` 会向单家请求 `min(10, limit*2)`） | 上游支持条数参数（如 `count`/`num`）映射（`count: 'mapped'`） | 上游固定单页条数（如 10 条），由本地截断（`count: 'local'`）；需记录单页最大条数 | 单页固定返回 <5 条且无法翻页 |
| `include_domains` | 1–20 项主机名（含子域），支持多域 | 支持独立参数或查询词拼接 `site:a.com OR site:b.com`（对应 `one`/`many`/`siteQuery`/`csv`），且实测返回结果均落入目标域 | 上游不下推（`include: 'none'`），靠 `filter.ts` 的 `rejectRow` 本地过滤；需记录本地过滤后有效召回是否经常归零 | URL 为加密跳转链无法还原真实 host，导致本地过滤失效 |
| `exclude_domains` | 1–20 项主机名，排除优先 | 支持独立参数或 `-site:domain` 语法并实测生效（`push`/`exclusive`/`csv`） | 上游不支持，由 `filter.ts` 本地过滤（`exclude: 'local'`） | URL 无法还原真实 host |
| `snippet_max_chars` | 正整数，默认 1000，按 Unicode 码点截断并设 `truncated` | 上游支持摘要长度控制 | 全部渠道均可在 `mapHit` 中调用 `truncateSnippet` 本地截断（天然支持） | 完全无摘要字段（`snippet` 恒为 `null`） |
| `after` | 闭区间 `[L, ∞)`（含 `L`） | 上游支持精确日期参数或 `after:YYYY-MM-DD` 语法并实测生效（`bounds`/`lowerOnly`） | 上游不下推，但返回可靠 `published_at`，由 `filter.ts` 按 `utcDay`/`calendarDay` 复核（`dates: 'local'`） | 既无原生日期参数，响应又无可靠 `published_at`（本地复核会全部按 `unknown_date` 丢弃） |
| `before` | 闭区间 `(-∞, U]`（含 `U`） | 上游支持精确上界日期参数或 `before:YYYY-MM-DD` 并实测生效 | 同上，依赖可靠 `published_at` 本地复核 | 同上 |
| `between` | 闭区间 `[S, E]`（含首尾，允许 `S=E`） | 上游支持双边精确日期区间（含排他端 `A'=L-1`/`B'=U+1` 派生）并实测合规 | 上游无双边日期参数，但可下推单边或全靠 `published_at` 本地复核 | 既无原生日期范围，又无可靠 `published_at`；或仅支持粗粒度 `day/week/month` 枚举无法表达任意 `[S,E]` 且无返回日期 |
| `title_contains` | 非空连续字面串，解 HTML 实体、NFC、合并空白、忽略大小写 | 可选（如 `intitle:`，一般不强求下推） | 统一由 `filter.ts` 的 `rejectRow` 本地后筛（要求 `title` 字段可靠非空） | `title` 经常缺失 |
| `url_contains` | 规范化前有效 HTTP(S) URL 区分大小写匹配 | 可选（如 `inurl:`） | 统一由 `filter.ts` 本地后筛（要求直链 URL） | 返回加密跳转 URL，真实路径不可见 |
| `site_path` | `主机/路径` 精确主机 + 路径前缀 | 上游支持 `site:host/path`（`pathPush: true`） | 仅下推 host 或不下推，由 `filter.ts` 复核路径前缀（`pathPush: false`） | 返回加密跳转 URL，无法校验路径 |
| `max_per_host` | 最终合榜按完整主机限额 | 无需上游支持 | 统一由 `fuse.ts` 在 RRF 合榜阶段本地执行（要求直链 host 准确） | 返回加密跳转 URL 导致所有条目共享同一跳转域名（如 `www.baidu.com`） |

### 2.2 响应结构、传输合规与四元组字段映射验证

除 12 个交集字段外，每个候选渠道还必须对照 Platypus `search/executor.ts` 与 `HitFields` 契约，实测并记录以下底层细节：

1. **传输与安全红线核查**：
   - **请求方法与端点**：`GET` 还是 `POST`，是否需要前置获取 Cookie/Token/CSRF（若必须先发一次页面请求拿动态 Token，记录额外延迟与失败率）。
   - **禁止重定向约束**：Platypus `executor.ts` 在 `fetch` 中使用 `redirect: 'manual'`（禁止跟随重定向）。实测目标端点是否直接返回 `HTTP 200`；若返回 `301/302`（例如区域跳转或反爬重定向），记录跳转目标与是否可通过固定区域端点规避。
   - **响应体格式**：标准 JSON（如公开 API / MCP）还是 HTML 页面；若是 HTML，核查 DOM 选择器复杂度与纯正则/轻量字符串解析可行性（**Platypus 零第三方依赖，不可引入 cheerio/jsdom**）。
2. **四元组字段映射核查（`url` / `title` / `snippet` / `date`）**：
   - **`url`**：记录原始提取路径；核查是否为真实目标 HTTP(S) 直链。若为代理跳转（如 `duckduckgo.com/l/?uddg=...` 或 `r.search.yahoo.com/.../RU=...`），验证能否**纯本地 URL 解码**无损还原；若为服务端加密跳转（如 `baidu.com/link?url=...` 必须发 HEAD 请求才知真链），直接标红记录。
   - **`title`**：记录提取路径、是否含 HTML 实体或高亮标签（`<b>`/`<em>`）、非空率。
   - **`snippet`**：记录提取路径、典型长度分布、是否混杂导航/面包屑/广告文本、非空率。
   - **`date`（`published_at`）**：记录响应中是否存在日期字段；格式是 ISO-8601、绝对日期还是相对时间（如 `"2 days ago"`、`"3天前"`）；能否无歧义转为 `YYYY-MM-DD`；记录覆盖率。

### 2.3 单渠道 6 组适配探针用例（标准化执行）

每个候选渠道在质量评测前，先执行以下 6 组轻量探针请求（间隔 ≥ 2 秒，避免触发误封）：

| 探针 ID | 测试目标 | 构造请求 | 判定要点 |
|---|---|---|---|
| **P1** | 基础连通与结构 | `search = "Node.js fetch timeout"`, `limit = 10` | HTTP 200（无重定向）、解析条数、四元组字段完整性、耗时 |
| **P2** | 中文编码与直链 | `search = "国家统计局 2025年 GDP 数据"`, `limit = 10` | UTF-8 中文是否正常、是否返回加密跳转链、摘要是否乱码 |
| **P3** | 域名包含（单域/多域） | `search = "AbortController"`, `include_domains = ["developer.mozilla.org", "nodejs.org"]` | 测试原生 `site:` 或参数下推是否生效；若不生效测本地过滤后剩余条数 |
| **P4** | 域名排除 | `search = "Python asyncio tutorial"`, `exclude_domains = ["w3schools.com", "geeksforgeeks.org"]` | 测试 `-site:` 或排除参数是否生效，及本地过滤兼容性 |
| **P5** | 闭区间日期过滤 | `search = "OpenAI API release"`, `between = "2026-01-01,2026-12-25"` | 测试原生时间参数/运算符是否生效；核查返回条目的 `published_at` 覆盖率与是否在区间内 |
| **P6** | 站点路径与连续稳定性 | `search = "async"`, `site_path = "docs.python.org/3"`，连续发 3 次（间隔 1s） | 测试 `site:host/path` 是否生效，同时观察连续短间隔请求是否立刻触发 429/CAPTCHA |

---

## 3. 搜索质量评测方法

### 3.1 冻结的 8 组中英文标准查询集（Q1–Q8）

复用 Platypus 历史质量评测的 **8 大查询维度**（英文技术报错、英文新特性、中文技术深度、中文政策、近期新闻、冷门长尾、事实核查、域名限定），每家每查询统一取**前 10 条（`limit=10`）**。为确保免 Key 渠道与现有主力基线严格同口径可比，本次验证冻结以下 8 组查询词（写入 `~/platypus-bench/freekey-eval/queries.json`）：

| 编号 | 场景维度 | 查询词（原样发送） | 附加交集条件 | 重点考察点 |
|---|---|---|---|---|
| **Q1** | 英文技术报错 | `Node.js fetch UND_ERR_CONNECT_TIMEOUT undici fix` | 无 | 精准定位 GitHub Issues / Stack Overflow / 官方文档，摘要能否直接给出排错方案 |
| **Q2** | 英文新特性 | `TypeScript 5.8 erasableSyntaxOnly isolatedDeclarations` | 无 | 官方发布说明（devblogs.microsoft.com / typescriptlang.org）命中率与摘要信息密度 |
| **Q3** | 中文技术深度 | `PostgreSQL MVCC 事务隔离级别 幻读 原理` | 无 | 中文权威技术文章质量，排除低质搬运/营销号/CSDN 重复洗稿 |
| **Q4** | 中文政策原文 | `2026年 消费品以旧换新 补贴政策 国家发改委 财政部` | 无 | 政府官网（`gov.cn`）/ 权威央媒原文命中率，区分一手政策与自媒体二手解读 |
| **Q5** | 近期新闻时效 | `AI search engine release December 2026` | 可选对照 `--after 2026-12-01` | 索引新鲜度、发布日期字段存在率与准确性 |
| **Q6** | 冷门长尾技术 | `SQLite WAL mode checkpoint starvation SQLITE_BUSY_SNAPSHOT` | 无 | 深度文档、小众工程博客与源码级分析召回能力 |
| **Q7** | 事实核查（防 SEO 污染） | `HTTP 422 Unprocessable Content RFC 9110 status code definition` | 无 | 能否稳定返回 IETF RFC / MDN 等权威规范，不被 SEO 教程站刷屏 |
| **Q8** | 域名限定查询 | `AbortSignal.timeout` | `include_domains: ["developer.mozilla.org"]` | 域名限定原生下推或本地后筛后的合规率与有效召回条数 |

> **对照基线采集**：在免 Key 分片启动前，由 Shard 0 通过现网 Platypus CLI（禁用 `--sanitized_by_ai`）对上述完全一致的 Q1–Q8 分别采集 `exa`、`keenable`、`perplexity` 三家主力渠道的 Top 10 结果，作为同一天（同时间窗口）的质量与重叠率对照基线。

---

### 3.2 核心评测指标定义（6 项质量指标 + 1 项主力重叠率）

所有量化指标均由汇总脚本基于落盘的归一化 JSONL 自动计算，定性指标（相关性、垃圾判定）按统一 Rubric 独立评分：

| 指标 | 计算公式 / 判定方法 | 采集方式 |
|---|---|---|
| **1. 成功率（Success Rate）** | `成功查询数 / 8`。成功定义：HTTP 200（无非预期重定向）、非反爬/验证码页、解析出 ≥ 1 条有效直链结果。**HTTP 200 但空列表记为失败（假成功）**。 | 自动计算 |
| **2. 延迟（Latency）** | 记录每次请求从发出到读完响应体的耗时，统计 **P50 中位延迟（ms）**、**P95 延迟（ms）** 及超时率（`>15s` / `>30s`）。 | 自动计算 |
| **3. 摘要均长（Avg Snippet Length）** | 所有有效结果 `snippet` 的平均 Unicode 码点长度（截断前与 1000 字截断后均记录）及非空率；另辅以 **摘要可用度 / 相关性均分（1–5 分）**（5=直接可答、3=有线索需点开、1=无关或空洞）。 | 长度自动 + 相关性 Rubric 评分 |
| **4. 来源多样性（Source Diversity）** | ① 单查询唯一主机占比均值：`avg(unique_hosts / result_count)`；② 同站刷屏率：单主机占 Top 10 ≥ 4 条的查询数占比（Q8 域名限定题除外）。 | 自动计算 |
| **5. 日期覆盖率（Date Coverage）** | `published_at 可解析为合法 YYYY-MM-DD 的条目数 / 总有效条目数`；在 Q4/Q5 上抽检日期准确度（是否与页面实际发布日一致或出现批量错误日期）。 | 自动计算 + Q5 抽检 |
| **6. 垃圾占比（Spam Ratio）** | Top 10 中属于以下任一类的条目占比：① SEO 内容农场/采集站/洗稿营销号；② 广告推广链接；③ 明显偏题或伪信息；④ 无法本地还原真实目标域名的加密跳转链。 | Rubric 评分 + 规则检测 |
| **7. 与主力渠道重叠率（Baseline Overlap）** | 对所有结果执行 Platypus `canonicalUrl`（去 `utm_*`/`gclid`/`fbclid` 与普通 `#anchor`）规范化，计算候选渠道 $C$ 与主力三家并集 $B = \text{exa} \cup \text{keenable} \cup \text{perplexity}$（每家 Top 10，单题最多 30 条去重 URL）的：<br>• **URL 重叠率**：$\frac{|C \cap B|}{|C|}$<br>• **根域名重叠率**：$\frac{|\text{host}(C) \cap \text{host}(B)|}{|\text{host}(C)|}$<br>同时分别输出与 `exa`、`keenable`、`perplexity` 两两重叠率。 | 自动计算 |

**主力重叠率的判读指南（避免唯重叠率论）**：
- **过低（URL 重叠率 < 5%）且相关性 < 3.0**：说明索引陈旧或严重偏题，直接淘汰；
- **过高（URL 重叠率 > 85%，常见于 `examcp` vs `exa`、`brave_web` vs `brave`）**：说明几乎无独立增量召回，仅具备“免 Key 零成本兜底”价值；若同时存在限流严或不稳定风险，接入性价比极低；
- **黄金区间（URL 重叠率 15%–60% 且相关性 ≥ 3.5）**：既能对齐权威主干结果，又能为 RRF 融合提供独立长尾增量，是免 Key 渠道接入的最高价值区间。

---

### 3.3 明确接入门槛（质量线与分层决策标准）

#### 一票否决红线（Hard Kill Line——触发任一条直接淘汰，不接入）

1. **可用性红线**：8 组主查询**成功率 < 75%**（失败/空结果/反爬 ≥ 3 题），或在 P6 连续 3 次请求中触发不可恢复的 CAPTCHA / HTTP 403 / 429 封禁。
2. **延迟红线**：**P50 中位延迟 > 8,000 ms**，或单次请求超时（> 30s）比例 > 12.5%（≥ 2 题超时）。
3. **垃圾与质量红线**：**垃圾占比 > 25%**（Top 10 平均超过 2.5 条低质/SEO/广告/无关条目），或**平均相关性 < 3.0 / 5.0**，或**摘要均长 < 60 字符**（且摘要非空率 < 80%）。
4. **直链与架构红线**：
   - 返回服务端加密跳转 URL（如 `baidu.com/link?url=...`）且无法纯本地解码还原真实 URL（违反 Platypus 禁重定向与 `canonicalUrl` 去重、域名过滤契约）；
   - 必须依赖无头浏览器 / JS 渲染 / 第三方 HTML 解析库或人工登录 Cookie 才能拿到正文结果。
5. **合规与维护红线**：端点明确要求绕过 CAPTCHA / Cloudflare PoW 挑战（遵守合规边界，绝不做反爬对抗或验证码绕过）。

#### 分层接入标准（未触发任何硬红线时按以下两档定级）

| 评级 | 接入结论 | 建议 RRF 初始系数 | 必须同时满足的门槛条件 |
|---|---|---:|---|
| **A 档（推荐接入）** | **接入（兜底偏主力）** | `0.8` – `1.0` | 成功率 **100%**（8/8）；P50 **≤ 3,000 ms**；摘要均长 **≥ 150 字**；相关性 **≥ 3.8 / 5.0**；来源多样性 **≥ 70%**（单站刷屏率 ≤ 12.5%）；垃圾占比 **≤ 10%**；交集字段至少原生支持 `include_domains` 或日期筛选之一；HTML/JSON 结构干净且无明显反爬波动。 |
| **B 档（有条件接入）** | **接入（低权兜底档）** | `0.5` | 成功率 **≥ 75%**（6/8 及以上）；P50 **≤ 6,000 ms**；摘要均长 **≥ 80 字**；相关性 **≥ 3.2 / 5.0**；来源多样性 **≥ 60%**；垃圾占比 **≤ 20%**；全部 12 个交集字段至少支持“原生 + 本地后筛”（日期除外可标 `不支持` 并在融合时显式跳过）；且与已有商业源非高度冗余（或作为零 Key 开箱保底有明确不可替代性）。 |
| **C 档（淘汰）** | **不接入** | — | 触发任一硬红线；或未达 B 档门槛；或与已有付费主力重叠率 **> 85%** 且免费端点限流严苛/稳定性差（无增量也不可靠）。 |

---

## 4. DeepSeek 执行分工与验证流水线

验证执行者为 **OpenHands + DeepSeek**（低成本模型，适合多会话并行分片，但需强脚手架约束以防数据编造、字段漏测或上下文漂移）。整体采用“**主控脚本采基线 → 5 个 DeepSeek 分片并行探针与采数 → 自动化汇总脚本算硬指标 → 独立评审会话盲评相关性与垃圾占比 → 终审填表**”的流水线。

### 4.1 按渠道分片并行方案

将 15 个 A 类通用候选渠道按“接口形态 + 风控特征 + 语种”拆分为 **5 个独立并行分片（每片 3 个渠道）**，外加 **Shard 0（基线组，直接跑脚本不占 DeepSeek 会话）**：

| 分片编号 | 执行者 | 负责渠道（每片 3 个） | 分片特征与注意事项 |
|---|---|---|---|
| **Shard 0** | 主控 Shell 脚本（无 LLM） | `exa`、`keenable`、`perplexity` | 调用 `node scripts/platypus.js --env .env --provider <p> --search ... --limit 10`（禁 `--sanitized_by_ai`），产出 Q1–Q8 当日主力基线 |
| **Shard 1** | OpenHands DeepSeek #1 | `ddg`、`bing_web`、`brave_web` | 国际主流免 Key 网页组；重点观察 `ddg` HTML vs Lite 端点差异、`bing_web` 空壳/重定向、`brave_web` 反爬拦截 |
| **Shard 2** | OpenHands DeepSeek #2 | `startpage`、`yahoo`、`mojeek` | 国际代理/独立索引组；重点验证 `yahoo` 跳转 URL 本地解码、`startpage` 机房 IP 风控、`mojeek` 中文召回 |
| **Shard 3** | OpenHands DeepSeek #3 | `baidu`、`sogou`、`so360` | 中文主流网页组；重点验证加密跳转链是否无法本地还原（直接触发红线）、验证码频率、中文政策/技术 SEO 噪音 |
| **Shard 4** | OpenHands DeepSeek #4 | `quark`、`yandex`、`mwmbl` | 混合长尾与高风控组；`yandex` 遇 SmartCaptcha 立即记败不纠缠；`mwmbl` 重点测公开 JSON API 索引覆盖率 |
| **Shard 5** | OpenHands DeepSeek #5 | `examcp`、`parallelmcp`、`degoog` | 托管免 Key 远程端点组；重点测 MCP/HTTP 协议握手、匿名速率限制，以及 `examcp`/`parallelmcp` 与基线的重叠度 |
| **Judge** | OpenHands DeepSeek #6（评审专用） | 仅针对**未触发硬红线**的渠道 | 盲评（隐藏渠道名）对每个 `(query, top10)` 按统一 Rubric 打相关性（1–5）与垃圾标记（0/1），输出评审 JSONL |

**针对 DeepSeek 的防呆约束（写入每片任务书）**：
1. **禁止手算/估算指标**：所有 HTTP 请求、状态码、耗时（`performance.now()`）、字段解析与字符计数**必须**由纯 Node.js（>= 22.21，零第三方依赖）脚本执行并自动落盘，模型只负责写探测/解析脚本、检查原始输出异常、填写适配结论。
2. **禁止绕过反爬/验证码**：遇到 CAPTCHA、Cloudflare Turnstile/PoW、HTTP 403/429 持续封禁时，**立刻如实记录失败原因与状态码并跳过**，严禁尝试破解、换代理池或装 Playwright。
3. **禁止改 Platypus 主仓代码**：所有脚本与样本仅写入 `~/platypus-bench/freekey-eval/`，只读参考 `~/platypus-work/platypus/`。
4. **节流防误封**：同一渠道两次请求之间强制 `await sleep(2000)`（P6 稳定性测试除外，按 1000ms 测连续 3 次），单次请求超时 30s，禁止跟随重定向（`redirect: 'manual'`，如需核查重定向目标仅读取 `Location` 头并记录，不自动跟随）。

---

### 4.2 每片 DeepSeek 任务书模板（可直接实例化下发）

```markdown
# OpenHands 任务书：免 Key 搜索渠道验证 — Shard {{SHARD_ID}}

## 1. 你的职责与边界
- 你负责验证以下 3 个免 Key 搜索渠道：{{PROVIDERS}}（例如：ddg, bing_web, brave_web）。
- 工作目录：`~/platypus-bench/freekey-eval/shards/shard-{{SHARD_ID}}/`（不存在则创建）。
- 只读参考：`~/platypus-bench/freekey-eval/queries.json`（冻结的 P1–P6 探针与 Q1–Q8 主查询）、`~/platypus-work/platypus/detail.md`。
- **绝对禁止**：
  1. 禁止修改 `~/platypus-work/platypus/` 下任何文件；
  2. 禁止安装任何 npm/pip 第三方包，禁止使用 Playwright/Puppeteer/无头浏览器；
  3. 禁止绕过 CAPTCHA、Cloudflare 质询或反爬验证；遇到拦截立即记录 `status: "blocked"` 与 HTTP 状态码后进入下一项；
  4. 禁止伪造、补全或手动估算任何延迟、条数、URL 或摘要。所有数据必须由你的 `.mjs` 脚本真实请求并落盘。

## 2. 逐渠道执行步骤（对每个渠道按顺序完成）

### Step 1：编写零依赖 Node.js 探测脚本 `probe-<provider>.mjs`
- 仅使用 Node >= 22 内置 `fetch` 与标准模块（`node:fs`、`node:url`、`node:perf_hooks`）。
- 请求必须设置 `redirect: 'manual'` 与 `AbortSignal.timeout(30000)`；记录 HTTP 状态码、若为 3xx 记录 `Location` 头。
- 编写轻量解析函数（JSON 解析或正则/字符串提取），将每条命中映射为 `{ url, title, snippet, published_at, raw_url }`。
- 若 URL 为可本地解码的跳转参数（如 `uddg=`），可本地纯解码还原并保留 `raw_url`；若为服务端加密跳转链（需二次 HTTP 请求才知真链），禁止发二次请求，直接保留原链并标记 `encrypted_redirect: true`。

### Step 2：运行 6 组交集适配探针（P1–P6）
- 读取 `queries.json` 中的 `probes`（P1–P6），请求间隔 >= 2000ms（P6 连续 3 次间隔 1000ms）。
- 实测并生成 `compat-<provider>.json`，逐项记录：
  - 传输方式（GET/POST）、是否重定向、是否需前置 Cookie/Token、响应格式（json/html）；
  - 12 个交集字段逐项结论（`native` / `local` / `unsupported`）及依据；
  - 四元组映射（`url`/`title`/`snippet`/`date`）的提取路径、直链率与示例。

### Step 3：运行 8 组质量评测主查询（Q1–Q8，每题 limit=10）
- 读取 `queries.json` 中的 `main_queries`（Q1–Q8），请求间隔 >= 2000ms。
- 若 Step 2 中 P1 与 P2 均被明确反爬封禁（如全部 403/CAPTCHA），可提前终止该渠道，但仍须为 Q1–Q8 写入 `status: "skipped_blocked"` 占位行以保证汇总脚本对齐。
- 将结果逐行追加写入 `results-<provider>.jsonl`（严格遵循 4.3 节 Schema）。

### Step 4：产出单渠道简报 `summary-<provider>.md`
- 200–400 字客观记录：端点地址、实际遇到的问题（重定向/反爬/编码/加密链）、字段适配亮点与短板、初步自检结论。

## 3. 验收与结束
- 确认 3 个渠道均已生成 `probe-<p>.mjs`、`compat-<p>.json`、`results-<p>.jsonl`（8 行）、`summary-<p>.md`。
- 运行 `node -e` 快速校验所有 JSON / JSONL 可正常解析且无 NaN/undefined。
- 完成后输出：`DONE-SHARD-{{SHARD_ID}}`。
```

---

### 4.3 样本与产物落盘格式

统一落盘根目录为 `~/platypus-bench/freekey-eval/`：

```text
~/platypus-bench/freekey-eval/
├── queries.json                      # 冻结的 P1-P6 探针与 Q1-Q8 主查询
├── baseline/
│   ├── exa.jsonl                     # Shard 0 采集的 8 题基线
│   ├── keenable.jsonl
│   └── perplexity.jsonl
├── shards/
│   └── shard-{1..5}/
│       ├── probe-<provider>.mjs      # 可复现的零依赖探测脚本
│       ├── compat-<provider>.json    # 交集适配与字段映射报告
│       ├── results-<provider>.jsonl  # Q1-Q8 质量评测原始采样（严格 8 行）
│       └── summary-<provider>.md     # 单渠道文字简报
└── summary/
    ├── judge-scores.jsonl            # 盲评相关性与垃圾标记
    ├── metrics-matrix.csv            # 15 渠道 + 3 基线全量量化指标表
    ├── overlap-matrix.json           # 与 exa/keenable/perplexity 重叠率矩阵
    └── decision-table.md             # 最终填报的接入决策表
```

#### ① `results-<provider>.jsonl` 单行 Schema（每查询一行，共 8 行）

```json
{
  "provider": "ddg",
  "query_id": "Q1",
  "query": "Node.js fetch UND_ERR_CONNECT_TIMEOUT undici fix",
  "timestamp": "2026-12-26T04:15:00.000Z",
  "http_status": 200,
  "redirect_location": null,
  "status": "ok",
  "error_reason": null,
  "elapsed_ms": 1180,
  "requested": 10,
  "received": 10,
  "encrypted_redirect_count": 0,
  "results": [
    {
      "rank": 1,
      "url": "https://github.com/nodejs/undici/issues/1531",
      "raw_url": "https://duckduckgo.com/l/?uddg=https%3A%2F%2Fgithub.com%2Fnodejs%2Fundici%2Fissues%2F1531",
      "title": "UND_ERR_CONNECT_TIMEOUT when fetching ...",
      "snippet": "When using Node.js built-in fetch (powered by undici), connectTimeout defaults to 10s...",
      "snippet_chars": 168,
      "published_at": null,
      "raw_date": null
    }
  ]
}
```

> `status` 枚举：`ok`（HTTP 200 且 `received >= 1`）、`empty`（HTTP 200 但 `received == 0`，计为失败）、`blocked`（CAPTCHA / 403 / 429 / 202 挑战页）、`redirected`（3xx）、`timeout`、`http_error`、`parse_error`、`skipped_blocked`。

#### ② `compat-<provider>.json` Schema

```json
{
  "provider": "ddg",
  "endpoint": "https://html.duckduckgo.com/html/",
  "transport": "POST",
  "response_format": "html",
  "requires_cookie_or_token": false,
  "redirect_observed": false,
  "p6_burst_3x_success": 3,
  "field_mapping": {
    "url": { "extractor": "a.result__a[href] -> decode uddg param", "direct_url_rate": 1.0 },
    "title": { "extractor": "a.result__a text", "non_empty_rate": 1.0 },
    "snippet": { "extractor": "a.result__snippet text", "non_empty_rate": 1.0 },
    "date": { "extractor": null, "coverage_rate": 0.0, "format": "none" }
  },
  "intersection_support": {
    "search": { "mode": "native", "note": "form field q" },
    "limit": { "mode": "local", "note": "单页约 10-30 条，本地截断" },
    "include_domains": { "mode": "native", "note": "q 追加 site:domain，多域用 OR" },
    "exclude_domains": { "mode": "native", "note": "q 追加 -site:domain" },
    "snippet_max_chars": { "mode": "local", "note": "truncateSnippet" },
    "after": { "mode": "unsupported", "note": "无精确日期参数且响应无日期字段" },
    "before": { "mode": "unsupported", "note": "同上" },
    "between": { "mode": "unsupported", "note": "仅支持 df=d/w/m/y 粗粒度，无法表达任意闭区间" },
    "title_contains": { "mode": "local", "note": "rejectRow 本地复核" },
    "url_contains": { "mode": "local", "note": "rejectRow 本地复核" },
    "site_path": { "mode": "native", "note": "site:host/path 实测有效" },
    "max_per_host": { "mode": "local", "note": "fuse.ts 本地限额" }
  }
}
```

---

### 4.4 汇总判分流程

1. **阶段 A：自动化校验与硬指标聚合（Node.js 汇总脚本，约 1 分钟）**
   - 检查 5 个分片的 15 份 `results-*.jsonl` 与 `compat-*.json` 完整性；
   - 复用 Platypus `search/filter.ts` 同款 `canonicalUrl` 规范化逻辑，自动计算 15 个渠道 + 3 个基线的：**成功率、P50/P95 延迟、摘要均长、来源多样性、单站刷屏率、日期覆盖率、加密跳转占比、与主力三家（并集及两两）URL/根域名重叠率**；
   - 自动判定硬红线（成功率 < 75%、P50 > 8s、加密跳转不可还原、摘要均长 < 60 等），直接将触线渠道标为 `AUTO-REJECT`，无需进入下一阶段评审。
2. **阶段 B：相关性与垃圾占比双盲评审（Judge DeepSeek 会话，约 5–10 分钟）**
   - 仅将未触发硬红线的渠道（预计 3–6 家）的 Q1–Q8 结果脱敏（去掉 `provider` 名，替换为随机 `CAND_A/B/C`），连同基线样本打包交给 Judge 会话；
   - Judge 按固定 Rubric 为每条结果输出 `{ relevance: 1..5, is_spam: 0|1, spam_type: "none|seo_farm|ad|off_topic|broken_link" }`，写回 `summary/judge-scores.jsonl`；
   - 主控人工抽检每个入围渠道 2 道题（如 Q1 英文技术 + Q4 中文政策），核对 Judge 评分无明显偏差。
3. **阶段 C：终审定级与决策落表（约 5 分钟）**
   - 合并硬指标与 Judge 评分，对照 3.3 节 A/B/C 档门槛自动生成 `summary/decision-table.md`；
   - 输出最终推荐接入名单与建议 RRF 初始系数，交由用户确认后再决定是否进入开发排期。

---

### 4.5 预估调用量与耗时

| 项目 | 核算明细 | 预估总量 |
|---|---|---|
| **免 Key HTTP 请求量** | 每渠道：P1–P6 探针 8 次（含 P6 连续 3 次）+ Q1–Q8 主查询 8 次 + 调试余量 4 次 ≈ **20 次/渠道** | 15 渠道 × 20 ≈ **300 次 HTTP 请求**（零 API 费用） |
| **Platypus 商业基线调用** | `exa`、`keenable`、`perplexity` × 8 题（禁 AI 清洗） | **24 次商业 API 调用** |
| **DeepSeek 模型用量** | 5 个执行分片（每片约 15–25 轮，~100k input + ~15k output tokens）+ 1 个 Judge 评审会话（~80k input + ~12k output tokens） | 总计约 **580k input + 87k output tokens**（DeepSeek 成本极低，约人民币 1–2 元级） |
| **端到端总耗时** | Shard 0 基线采集（~2 min）+ Shard 1–5 **全并行**（受最慢分片与 2s 节流约束，约 **15–25 min**）+ 汇总脚本与盲评抽检（~10–15 min） | **总计约 30–45 分钟** |

---

## 5. 接入决策表模板

汇总判分完成后，按以下模板填报至 `~/platypus-bench/freekey-eval/summary/decision-table.md`。首行给出填写示例（虚构占位，实测后删除），其余 15 行对应首期全部 A 类候选渠道：

| 渠道 | 接入方式 | 适配结论（12 交集字段：原生 / 后筛 / 不支持） | 质量结论（成功率 / P50 / 摘要均长 / 相关性 / 多样性 / 日期 / 垃圾占比） | 与主力重叠率（URL / Host） | 接或不接 | 建议 RRF 系数 | 理由与风险备注 |
|---|---|---|---|---|---|---:|---|
| *示例：`sample`* | *直连网页 GET* | *原生：search, include, exclude, site_path；后筛：limit, snippet, title, url, max_per_host；不支持：after/before/between* | *100% / 1.4s / 165字 / 3.9 / 82% / 0% / 8%* | *34% / 58%* | *B 档接入（兜底）* | *0.5* | *英文质量稳、无反爬、带独立增量；因缺日期字段仅作低权兜底，日期查询时自动跳过* |
| `ddg` | 直连网页（HTML/Lite） | 待实测 | 待实测 | 待实测 | 待定 | — | 待实测 |
| `bing_web` | 直连网页 | 待实测 | 待实测 | 待实测 | 待定 | — | 待实测 |
| `brave_web` | 直连网页 | 待实测 | 待实测 | 待实测 | 待定 | — | 待实测 |
| `startpage` | 直连网页 | 待实测 | 待实测 | 待实测 | 待定 | — | 待实测 |
| `yahoo` | 直连网页 | 待实测 | 待实测 | 待实测 | 待定 | — | 待实测 |
| `mojeek` | 直连网页 | 待实测 | 待实测 | 待实测 | 待定 | — | 待实测 |
| `mwmbl` | 公开 API / 网页 | 待实测 | 待实测 | 待实测 | 待定 | — | 待实测 |
| `yandex` | 直连网页 | 待实测 | 待实测 | 待实测 | 待定 | — | 待实测 |
| `baidu` | 直连网页 | 待实测 | 待实测 | 待实测 | 待定 | — | 待实测 |
| `sogou` | 直连网页 | 待实测 | 待实测 | 待实测 | 待定 | — | 待实测 |
| `so360` | 直连网页 | 待实测 | 待实测 | 待实测 | 待定 | — | 待实测 |
| `quark` | 直连网页 | 待实测 | 待实测 | 待实测 | 待定 | — | 待实测 |
| `examcp` | 托管免 Key MCP | 待实测 | 待实测 | 待实测 | 待定 | — | 待实测 |
| `parallelmcp` | 托管免 Key MCP | 待实测 | 待实测 | 待实测 | 待定 | — | 待实测 |
| `degoog` | 第三方代理端点 | 待实测 | 待实测 | 待实测 | 待定 | — | 待实测 |

### 决策填报附加核对项（终审签字前确认）
- [ ] 所有“接入”渠道均未触发 3.3 节 5 项硬红线，且实测不依赖第三方 npm 包、无头浏览器或登录态。
- [ ] 所有“接入”渠道已确认在 Platypus `search/executor.ts` 禁重定向（`redirect: 'manual'`）下稳定返回 HTTP 200 及直链 URL。
- [ ] 对与现有商业主力（`exa` / `keenable` / `perplexity`）重叠率 > 85% 的托管免费端点（如 `examcp` / `parallelmcp`），已明确说明是否因“零 Key 开箱保底”定位破例保留，否则淘汰。
- [ ] B 类垂直公开 API 渠道（Wikipedia / HN / GitHub / arXiv 等）明确归档至 Phase 2 垂直分组计划，不混入本期通用网页 `all` 池。
