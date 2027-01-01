<!--
doc-meta
类别: 方案与调研/调研
原始路径: ~/platypus-bench/report-competitors.md
日期: 2026-12-26
方案相关性: 无（开源 AI 搜索竞品调研）
-->
# AI 搜索开源竞品调研与 Platypus 演进分析报告

> **调研时间**：2026-12-26  
> **调研工具**：Platypus `all` 模式（11 家统一网页渠道并发 RRF 融合，禁用 `--sanitized_by_ai`）+ GitHub 仓库元数据与 README 核验  
> **调研目标**：系统梳理市面上开源的 AI 搜索 Skill / MCP / CLI / 路由网关项目（以**多渠道聚合**为主，单渠道官方 MCP 简述），提炼核心工程机制与参数设计亮点，并结合 Platypus 现状提出按**价值/成本比**排序的演进建议。

---

## 1. 调研方法与市场全景概览

### 1.1 检索覆盖（12 组中英文查询）

本次调研在 `~/platypus-work/platypus` 下使用 `node scripts/platypus.js --env .env --provider all --search "<查询>" --limit 10` 执行了 12 组不同角度的中英文检索（均未开启 `--sanitized_by_ai`），累计去重命中 100+ 独立链接，涵盖 MCP Server、Agent Skill、CLI、搜索网关/路由与元搜索库：

| 序号 | 查询词 | 覆盖角度 | 有效渠道数 | 候选去重数 |
|---:|---|---|---:|---:|
| Q1 | `AI search MCP server open source github` | 开源 AI 搜索 MCP 泛查 | 10/11 | 59 |
| Q2 | `search aggregator MCP multiple providers github` | 多渠道聚合 MCP | 10/11 | 56 |
| Q3 | `web search skill for AI agent github` | AI Agent 联网搜索 Skill | 10/11 | 57 |
| Q4 | `metasearch MCP server github` | 元搜索 / SearXNG MCP | 10/11 | 47 |
| Q5 | `search API router fallback open source github` | 搜索 API 路由与降级 | 10/11 | 63 |
| Q6 | `multi engine web search MCP server github` | 多引擎并发搜索 MCP | 10/11 | 52 |
| Q7 | `tavily exa brave search aggregator fallback router github` | 商业搜索 API 聚合/降级 | 10/11 | 68 |
| Q8 | `开源 AI 搜索 MCP 多引擎 聚合 github` | 中文生态多引擎 MCP | 10/11 | 75 |
| Q9 | `AI Agent 联网搜索 skill 聚合 开源 github` | 中文生态 Agent Skill | 10/11 | 65 |
| Q10 | `多源搜索 降级 缓存 MCP server 开源 github` | 降级/缓存/熔断机制 | 10/11 | 59 |
| Q11 | `claude code codex web search skill multi provider github` | 编码 Agent 多源 Skill | 10/11 | 60 |
| Q12 | `tavily exa firecrawl brave perplexity official MCP server github` | 单渠道官方 MCP 基准 | 10/11 | 64 |

### 1.2 开源竞品四大阵营格局

2026 年底 AI 搜索开源生态已明显分化为四个阵营：

1. **多渠道聚合 MCP Server**：面向 Claude Desktop / Cursor / Claude Code / LM Studio 等 MCP 宿主，主打“一个 MCP 接多引擎”，细分出**零 Key 爬虫/免鉴权派**（如 `open-webSearch`、`web-search-mcp`、`ferris-search`）与**商业 API 混编/融合派**（如 `mcp-omnisearch`、`searchmesh-mcp`、`aggregate-search-mcp`、`websearch-mcpserver`）。
2. **多渠道 Agent Skill & CLI**：2026 年随 Claude Code / Codex / OpenCode / Hermes 等 CLI Agent 普及而爆发的新形态，主打“按需加载、零常驻上下文税、纯脚本或轻 CLI 管道化”，代表项目包括 `union-search-skill`、`FactReach`、`easy-websearch`、`agent-web-search`、`ultimate-web-search-skill`、`websearch-skill`。**这与 Platypus 的产品形态最为直接对标。**
3. **搜索网关 / API 路由 / 元搜索库**：面向生产级 Agent、Open WebUI、RAG 流水线，提供 HTTP 网关、Tavily/Exa 兼容层、多 Key 轮询、熔断降级、缓存与安全护栏，代表项目包括 `ddgs`、`search2ai`、`WebRouter`、`TrailSearch (tavily-open)`、`tavily-search-proxy`、`SeekRelay`。
4. **单渠道官方 MCP Server**：由搜索 API 厂商维护（Firecrawl 8.1k★、Exa 5.4k★、Perplexity 2.7k★、Tavily 2.6k★、AnySearch 2.0k★、Brave 1.7k★），体量最大但天然存在厂商锁定，通常同时捆绑 `search + extract + crawl + map`。

### 1.3 核心多渠道竞品总览矩阵（按 GitHub Stars 排序）

| 项目名称 | Stars (2026-12) | 形态 | 语言 | 渠道策略 | 代表性核心机制 |
|---|---:|---|---|---|---|
| `deedy5/ddgs` | ~3,145 ★ | 库 / CLI / API / MCP | Python | 免费元搜索多后端 | 文本/图片/新闻/视频/图书多模态 + 正文提取 |
| `Aas-ee/open-webSearch` | ~1,961 ★ | MCP / CLI / Daemon / Skill | TypeScript | 11+ 免 Key 网页与社区 | 零 Key 多引擎 + HTTP 代理 + 守护进程 + 文章抓取 |
| `fatwang2/search2ai` | ~1,298 ★ | 网关 / MCP / TS 库 | TypeScript | 多家商业 API + SearXNG | 按操作分链降级 + 内存/CF KV 缓存 + 多协议兼容端点 |
| `mrkrsl/web-search-mcp` | ~1,232 ★ | MCP | TypeScript | Bing / Brave / DDG 免 Key | Playwright 隔离浏览器 + Axios 回退 + 并发全文抓取 |
| `runningZ1/union-search-skill` | ~794 ★ | Skill / CLI | Python | 52 渠道（26 免 Key + 23 API + 3 本地） | 全量召回 + 本地归档按 ID 懒读 + `schema/errors/doctor` 自省 |
| `spences10/mcp-omnisearch` | ~362 ★ | MCP | TypeScript | Tavily/Brave/Kagi/Exa/Linkup/Firecrawl/GitHub | QuickJS 沙箱 `search`+`execute` 代码模式（零工具膨胀） |
| `Nimbleway/webrouter` | ~259 ★ | SDK / MCP / CLI / 路由标准 | Python | 35+ 搜索/抓取/浏览器供应商 | 统一强类型契约 + `auto` 自动选源与降级 + 来源溯源 |
| `yokingma/one-search-mcp` | ~149 ★ | MCP | TypeScript | SearXNG/Tavily/Exa/智谱/博查/You + 本地浏览器 | `agent-browser` 替代 Firecrawl + 受限动作链抓取 |
| `simonlin1212/FactReach` | ~68 ★ | Skill / CLI | Python | 23 渠道（中英文全网 + 社媒 + 论文） | 行为层规则注入（`CLAUDE.md`）+ 三层抓取 + `doctor --json` |
| `lispking/ferris-search` | ~60 ★ | MCP | Rust | 14 引擎（免 Key + 商业 API） | 8 MB 单二进制 + 异步并发扇出 + 适合企业内网二开 |
| `jianjungki/tavily-open` | ~52 ★ | HTTP 网关 / CLI | Python | 本地 SQLite FTS + SearXNG + Brave | 本地索引优先复用 + 分级抓取质量门控 + 异步回填队列 |
| `daidaiJ/websearch-mcpserver` | ~34 ★ | MCP / Web 控制台 | Go | 免 Key 多引擎 + 商业 API 池 + 9 学术引擎 | 同源多 Key 轮询 + 30min 冷却 + 权重/轮询供应商池 |
| `xinghe-labs/easy-websearch` | ~27 ★ | Skill / MCP / CLI | Node/Python | 84 引擎目录（9 免 Key 默认 + 25 意图垂直源） | 零依赖双栈 + 分类故障冷却 + RRF 与域名交错多样性 + 一键部署 |
| `JerryLiu369/agent-web-search` | ~19 ★ | CLI / MCP / 库 / 插件 | Python | 19 独立后端（模型原生 Grounding + 搜索 API） | 零锁定统一契约 + 免费兜底 + 一键云端 Streamable HTTP |
| `empatraai/mcp-open-fast-websearch` | ~17 ★ | MCP | Rust | 免 Key 多引擎 + 递归文档/arXiv/HF/Telegram | 单二进制 + 可选本地 int4 GPU/CPU 神经重排 + 无头渲染 |
| `code-yeongyu/ultimate-web-search-skill` | ~14 ★ | Skill / CLI | Python | 12 渠道（免 Key + 商业 + OpenAI/Anthropic/xAI） | 纯 stdlib + 原始/归一化落盘供 `rg/jq` 管道 + 全渠道 `baseUrl` 覆写 |
| `hec-ovi/websearch-skill` | ~14 ★ | Skill / CLI | Python | `ddgs` + 自托管 SearXNG + arXiv/GitHub/Tor | 去相关排序融合 + 结果句柄 `handle` + 不可信围栏分页 Markdown 缓存 |
| `BjornMelin/mcp-search-hub` | ~6 ★ | 联邦 MCP Hub | Python | 声明式接入任意下游 MCP Server | 确定性标签路由 + 单次请求超时/成本预算 + RRF 来源溯源 |
| `int2t05/searchmesh-mcp` | 早期 (<5★) | MCP | TypeScript | Exa/Tavily/Brave/DeepSeek/SearXNG/DDG/Jina | `fallback/fuse/free` 成本护栏 + 命名空间 `provider_options` + SSRF 防护 |
| `TZH-user/aggregate-search-mcp` | 早期 (<5★) | MCP | Python | 博查/智谱/Tavily/Serper/DDG/SearXNG | 语种感知加权 RRF + 词法相关性过滤审计 + 标题相似度近重合并 + 金标评测集 |
| `Tannnnhauser/pivot-web-search` | 早期 (<5★) | MCP / CLI / Bridge | Python | DDG / Tavily / Brave / Gemini | 配额感知降级 + `super` 模式跨源共识 + 热重载 YAML 配置 |
| `yuanwangz/tavily-search-proxy` | 早期 (<5★) | CF Worker 网关 | JavaScript | Tavily/Brave/Serper/Exa/SearXNG/Keyless | Tavily 协议兼容代理 + 多 Key 轮询 + `Retry-After` 冷却 |
| `MaksicosUA/SeekRelay` | 早期 (<5★) | 异步 Python 库 | Python | Tavily / Brave / Exa / SearXNG | 默认 PII 拦截脱敏 + 400/422 拒绝不转发 + `to_llm_context()` 防注入转义 |


---

## 2. 多渠道聚合 MCP Server 深度剖析

本节覆盖 7 个高星/代表性多渠道聚合 MCP Server，以及 4 个虽处于早期 Star 阶段但在**成本护栏、参数命名空间、重排评测与配额感知降级**上工程设计极为前沿的参考样本。

### 2.1 Open-WebSearch（高星免 Key 标杆）

- **名称**：Open-WebSearch
- **GitHub 地址**：https://github.com/Aas-ee/open-webSearch
- **Star 量级**：~1,961 ★（千星级主力开源项目，TypeScript，2026-11 仍有活跃维护）
- **形态**：MCP Server + CLI + 本地 HTTP Daemon（`serve`/`status`）+ Agent Skill 指导工作流
- **支持渠道**：Bing、Baidu、DuckDuckGo、Brave、Startpage、Sogou、Exa、Keenable、CSDN、Juejin、Hacker News（11+ 免 Key / 混合引擎）
- **核心机制**：
  - **免 Key 多引擎聚合**：主打零 API Key 直接运行，通过 HTTP 代理支持突破区域限制。
  - **四形态复用同一核心**：同一个包既可作为 MCP（stdio/HTTP），也可作为一次性 CLI 或常驻本地守护进程（`GET /health`、`POST /search`、`POST /fetch-*`），减少冷启动开销。
  - **垂直正文抓取**：除通用网页 Markdown 提取外，针对 CSDN、GitHub README 等开发者高频站点提供专用抓取器。
- **参数设计亮点**：
  - 支持配置默认搜索引擎与按次指定引擎列表；结果数上限可配；通过环境变量开关代理与默认后端，降低 MCP 工具入参复杂度。

### 2.2 Web Search MCP Server for Local LLMs

- **名称**：mrkrsl/web-search-mcp
- **GitHub 地址**：https://github.com/mrkrsl/web-search-mcp
- **Star 量级**：~1,232 ★（千星级，TypeScript，面向 LM Studio / LibreChat 本地模型用户）
- **形态**：MCP Server
- **支持渠道**：Bing（主）、Brave（次）、DuckDuckGo（兜底），全部免 Key
- **核心机制**：
  - **分级降级与双栈抓取**：搜索按 `Playwright Chromium (Bing) → Playwright Firefox (Brave) → Axios HTTP (DDG)` 顺序降级；正文抓取则反过来先走轻量 Axios，遇反爬再降级到带人类行为模拟的浏览器实例。
  - **协议自愈与隔离清理**：每个引擎独立浏览器实例并在任务后自动回收；遇到 HTTP/2 协议错误时自动回退 HTTP/1.1；并发抓取多页并带单页超时保护。
- **参数设计亮点**：
  - 工具按“重量级”拆分为三个明确边界：`full-web-search`（搜+并发抓全文）、`get-web-search-summaries`（仅摘要，省 Token）、`get-single-web-page-content`（单 URL 精读），防止本地小模型误触发全量抓取撑爆上下文。

### 2.3 MCP Omnisearch（商业 API 聚合 + Code-Mode 标杆）

- **名称**：mcp-omnisearch
- **GitHub 地址**：https://github.com/spences10/mcp-omnisearch
- **Star 量级**：~362 ★（TypeScript，Node ≥22.19，2026-12 持续活跃）
- **形态**：MCP Server
- **支持渠道**：Tavily、Brave、Kagi（含 FastGPT）、Exa、Linkup、Firecrawl、GitHub（7 家商业/专业 API 覆盖搜索、AI 问答与内容提取）
- **核心机制**：
  - **QuickJS 本地沙箱 + 双工具 Code-Mode**：传统多渠道 MCP 暴露几十个工具会严重污染上下文；该项目只暴露 `search`（按需查询已配置渠道的精简 TypeScript 函数签名）和 `execute`（在本地 QuickJS 沙箱中执行 JS 代码组合调用 `tools.tavily_search(...)` 等原生函数），极大压缩 MCP Schema Token 占用。
  - **按配置自动剪枝**：未配置 API Key 的渠道在 `search` 目录中自动隐藏，其余渠道正常运行不报错。
- **参数设计亮点**：
  - `search` 支持 `{}`（仅目录无声明）、`{"query":"tavily"}`（单渠道声明）和精确函数名查询三种粒度；原生参数通过 Schema 自动生成 TypeScript 声明，兼顾“零工具膨胀”与“保留上游全部专属能力”。

### 2.4 OneSearch MCP Server

- **名称**：one-search-mcp
- **GitHub 地址**：https://github.com/yokingma/one-search-mcp
- **Star 量级**：~149 ★（TypeScript）
- **形态**：MCP Server
- **支持渠道**：SearXNG、Tavily、DuckDuckGo、Bing、Google、智谱（Zhipu）、Exa、博查（Bocha）、You.com，以及基于 `agent-browser` 的本地浏览器免 Key 搜索（Bing/Google/Baidu/Sogou）
- **核心机制**：
  - **去 Firecrawl 化**：v1.1+ 移除外部 Firecrawl 依赖，改用本地 Chromium + `agent-browser` 实现网页抓取与站点链接发现（`one_map`）。
  - **四工具闭环**：`one_search`（搜索）、`one_map`（站内链接发现）、`one_scrape`（单页多格式抓取）、`one_extract`（多 URL 文本预处理）。
- **参数设计亮点**：
  - **Schema 边界强校验**：对已废弃字段（如 `ignoreSitemap`、`onlyMainContent`）在 Schema 边界直接显式拒绝，避免静默忽略导致 Agent 误判。
  - **显式危险动作授权**：`one_scrape` 支持 `actions`（`wait/click/write/press/scroll`），但若包含 `executeJavascript`，强制要求额外显式传 `allowExecuteJavascript: true`，形成安全双锁。

### 2.5 Ferris-Search（Rust 单二进制高性能派）

- **名称**：ferris-search
- **GitHub 地址**：https://github.com/lispking/ferris-search
- **Star 量级**：~60 ★（Rust，~8 MB 单二进制）
- **形态**：MCP Server
- **支持渠道**：14 引擎——免 Key（Bing、DDG、Baidu、CSDN、Juejin、Zhihu、LinuxDo、GitHub Repo/Code）+ 商业 API（Brave、Exa、Firecrawl、Jina、Tavily）
- **核心机制**：
  - **极轻部署与并发扇出**：直接受 `open-webSearch` 启发用 Rust 重写，~8 MB 独立二进制零运行时依赖，单次调用异步并发扇出多引擎；支持环境变量配置 HTTP/SOCKS5 代理。
  - **企业内网扩展定位**：强调 Fork 后接入内部 Elasticsearch / Confluence / GitLab / 私有 RAG，使内网 Agent 无需外发数据。
- **参数设计亮点**：
  - 精简为 `web_search` + 6 个定向抓取工具，通过单二进制+环境变量将部署与调用参数降至最低。

### 2.6 daidaiJ/websearch-mcpserver（Go 版供应商池与多 Key 冷却标杆）

- **名称**：websearch-mcpserver
- **GitHub 地址**：https://github.com/daidaiJ/websearch-mcpserver
- **Star 量级**：~34 ★（Go，2026-12 非常活跃）
- **形态**：MCP Server + 内置 Web 控制中心
- **支持渠道**：免 Key 多引擎并发（Baidu/Bing/DDG/Google）+ API 供应商池（Tavily/Exa/豆包/元宝/TinyFish 等）+ 9 大学术引擎 + MinerU PDF 解析
- **核心机制**：
  - **两级自动回退与冷却池**：① Key 级：同供应商配置 `sk_list` 多 Key 轮询（自动去重），单 Key 失效后标记 **30 分钟冷却**并自动恢复；② 供应商级：`apipool` 模式下某供应商全部 SK 耗尽后，按 `round-robin` / `priority` / `weighted` 策略切换下一家。
  - **学术与文档深化**：内置 9 大学术引擎与 MinerU PDF 解析，覆盖科研长文档检索场景。
- **参数设计亮点**：
  - 将复杂的“Key 池、权重、策略、冷却状态”全部沉降到控制中心与配置层，Agent 调用侧保持简洁。

### 2.7 mcp-open-fast-websearch（Rust + 本地神经重排）

- **名称**：mcp-open-fast-websearch
- **GitHub 地址**：https://github.com/empatraai/mcp-open-fast-websearch
- **Star 量级**：~17 ★（Rust，2026-12 活跃）
- **形态**：MCP Server（单二进制）
- **支持渠道**：免 Key 多引擎网页搜索 + 递归文档站搜索 + arXiv + Hugging Face + Wikipedia + News + Telegram + Wayback Machine（9 个工具）
- **核心机制**：
  - **可选本地 int4 神经重排**：支持在本地 CPU/GPU 运行量化后的 Cross-Encoder 重排模型，不消耗外部 LLM Token 即可提升 Top-K 精度。
  - **递归文档搜索 + 无头 Chrome 渲染**：专门针对开发者查文档场景做站内递归检索与 JS 渲染兜底。
- **参数设计亮点**：
  - 垂直场景工具化（arXiv/HF/Wayback/递归文档），减少通用搜索词拼接 `site:` 的不确定性。

### 2.8 架构前沿参考（早期低星但工程机制极精良的 4 个 MCP 项目）

虽然以下 4 个项目目前 Star 较少（0–6 ★，多发布于 2026 下半年），但其在**架构与参数规范**上非常值得 Platypus 对照参考：

| 项目 | GitHub 地址 | 渠道范围 | 核心机制亮点 | 参数设计亮点 |
|---|---|---|---|---|
| **MCP Search Hub** | https://github.com/BjornMelin/mcp-search-hub | 声明式联邦任意下游 MCP Server（FastMCP 3） | 确定性标签/权重路由、编排器级统一超时与**单次请求预估成本预算**、标准 RRF (`k=60`)、每条结果带原排名/原分/来源溯源 | 非环回 HTTP 强制 fail-closed Bearer 鉴权；每个下游仅需声明 `transport/tool/tags/weight` |
| **searchmesh-mcp** | https://github.com/int2t05/searchmesh-mcp | Exa/Tavily/Brave/DeepSeek/SearXNG/DDG + Firecrawl/Jina/Readability | 三模式成本感知路由：`fallback`（串行回退）、`fuse`（并发 RRF）、`free`（强制跳过 `pay_per_use` 源，优先级高于用户指定）；LRU+TTL 内存缓存、滑窗限流、连续失败熔断、SSRF 逐跳复检 | 仅 3 工具（`web_search`/`web_fetch`/`providers_status`）；支持按 Provider ID 分命名空间的强类型 `provider_options`，未传 `providers` 时自动将带 `provider_options` 的渠道提到队首；`provider_extras` 先脱敏再按字节截断 |
| **aggregate-search-mcp** | https://github.com/TZH-user/aggregate-search-mcp | 博查/智谱（中文）+ Tavily/Serper（海外）+ DDG + SearXNG | **语种感知加权 RRF**（中文查抬高国内源 1.3x，英文抬高海外源）+ 跨源命中加分（+0.25）+ **词法相关性过滤与丢弃审计（`dropped_items`）** + 同站标题相似度 ≥0.9 近重合并 + 300s 故障黑名单 + 可选 Embedding/LLM 重排 + **14 题金标/8 题留出评测集** | 失败原因细粒度枚举（`quota_exhausted`/`auth_error` 等）；`engine_status` 暴露实时健康与黑名单状态 |
| **pivot-web-search** | https://github.com/Tannnnhauser/pivot-web-search | DDG / Tavily / Brave / Gemini（+ 本地 Trafilatura/SPA 抓取） | **配额感知降级**（结果弱或额度耗尽自动切源，保留部分结果作兜底）+ `super` 模式全源并发按跨源共识排序 + **YAML 配置热重载**（下一请求即生效） | 同一运行时提供三接口：MCP、CLI、宿主机无关的 JSON Bridge 子进程 |


---

## 3. 多渠道 Agent Skill 与 CLI 竞品剖析

2026 年 CLI 型 Coding Agent（Claude Code、Codex、OpenCode、Gemini CLI、Hermes、DSH 等）兴起后，“**Agent Skill + CLI**”成为对抗 MCP Schema 上下文膨胀的主流路线。这类项目与 Platypus 的产品形态高度重合，是重点对标对象。

### 3.1 Union Search Skill（52 渠道宽召回 + 本地归档懒读）

- **名称**：union-search-skill
- **GitHub 地址**：https://github.com/runningZ1/union-search-skill
- **Star 量级**：~794 ★（Python，2026-12 活跃，中文与国际 Agent Skill 领域高星项目）
- **形态**：Agent Skill + Python CLI（面向 Claude Code / Codex / 命令行）
- **支持渠道**：**52 个渠道**（26 个免 Key 网页与社区源如百度/360/搜狗/DDG/Brave/Yahoo/Yandex/夸克/GitHub/YouTube/知乎/播客 + 23 个付费/API 源如 Tavily/秘塔等 + 3 个本机 AI 工具），覆盖网页、图片与媒体下载
- **核心机制**：
  - **宽召回 + 归档按需懒读**：默认不截断单渠道结果（`--limit 0`），按页面地址去重；**完整内容自动落盘到 `meta.full_result_file`**，Agent 先看精简视图，需要精读时通过 `read --from-file .work/search.json --ids 1 2` 按 ID 读取本地归档，**不重复消耗 API 费用与上下文 Token**。
  - **严格显式边界（不自动静默切源）**：渠道失败不自动静默换源，而是通过逐渠道状态与 `--fail-on-platform-error` 暴露给调用方，避免隐式计费或语义漂移。
  - **Agent 自省三件套**：内置 `schema`（机器可读能力清单）、`errors`（错误码目录）、`doctor`（本地依赖与凭据检查，不发远端请求）。
  - **内置多媒体与正文闭环**：集成 Defuddle / Jina / Firecrawl 正文提取，以及 Pillow 校验 + SHA256 记录的图片/yt-dlp 媒体下载。
- **参数设计亮点**：
  - **分组与预设档位**：`--group general / api` 与 `--preset small(3) / medium(5) / large(10) / extra(20)`，大幅降低日常调用心智负担。
  - **视图控制与单渠道透传**：`--content none|full`、`--view full`、`--format json|markdown|text`；单渠道通过可重复的 `--param key=value` 透传专属参数，遇到不支持的参数明确报错而非静默丢弃。

### 3.2 FactReach（行为层规则 + 23 渠道实证搜索）

- **名称**：FactReach
- **GitHub 地址**：https://github.com/simonlin1212/FactReach
- **Star 量级**：~68 ★（Python，2026-10 持续更新）
- **形态**：Agent Skill + CLI + 规则策略管理工具
- **支持渠道**：**23 个渠道**（全网免 Key：DDG/Brave/Bing + Exa 语义搜索 + 中文社媒：小红书/抖音/微博/B 站/微信公众号/小宇宙/V2EX/雪球 + 海外社媒：X/Reddit/YouTube/FB/IG/LinkedIn + 技术学术：GitHub/HN/Stack Overflow/论文库/RSS）
- **核心机制**：
  - **行为层 + 能力层双层解耦**：指出“Skill 只有 Agent 决定调用时才生效”，因此提供受管的 `policy` 命令（可预览、可检测、显式授权后写入/卸载 `CLAUDE.md` / `AGENTS.md`），把“外部事实必须先搜再答”固化为系统级行为约束。
  - **非空结果回退与三层网页读取**：全网搜索按**真实非空结果**依次回退（避免返回 HTTP 200 但空列表的假成功）；网页读取走 `Jina Reader → Firecrawl → browser-harness（真实 Chrome 仅显式启用）` 三层递进。
  - **安全默认值**：只读安装检查、凭据本地保存、私网 SSRF 阻断、敏感输出清洗。
- **参数设计亮点**：
  - `factreach doctor --json` 一键输出 23 渠道的可用状态、底层后端与具体修复建议，极适合 Agent 自我排障。

### 3.3 easy-websearch（零依赖双栈 + 84 引擎 + 分类故障冷却）

- **名称**：easy-websearch
- **GitHub 地址**：https://github.com/xinghe-labs/easy-websearch
- **Star 量级**：~27 ★（Node ≥18 与 Python ≥3.9 **零第三方依赖双栈实现**，2026-12 非常活跃）
- **形态**：Agent Skill + stdio MCP Server + CLI 三合一（共享同一引擎池、缓存与冷却状态）
- **支持渠道**：**84 引擎目录**——9 个免 Key 默认引擎（`ddg`/`bing`/`baidu`/`sogouweb`/`so360`/`mwmbl`/`degoog`/`examcp`/`parallelmcp`）+ **25 个免 Key 意图自动激活垂直引擎**（GitHub/DeepWiki/Context7/MDN/OSV/npm/crates.io/Docker Hub/arXiv/Crossref/OpenAlex/PubMed/Semantic Scholar/HN/HuggingFace/Juejin/CSDN 等）+ 可选商业 API（Tavily/Serper/Exa/Firecrawl/Bocha/SearXNG）
- **核心机制**：
  - **分类故障冷却（Typed Failure Cooldown）**：不是所有报错一刀切，而是按故障类别分别冷却引擎（例如限流/风控/网络超时各有不同冷却窗口），避免单次偶发失败或持续被封反复拖慢后续查询。
  - **RRF + 域名交错多样性（Domain Interleaving）**：在 URL 去重与 RRF 融合后，头部默认每域最多 3 条，超出条目不直接丢弃而是**移至尾部溢出区**，兼顾多样性与高召回。
  - **意图自动垂直路由**：识别学术/代码/包管理器/新闻意图时自动拉起对应免 Key 垂直源。
  - **代码友好页面阅读器**：5 步降级抓取，显式保留 `<pre><code>` 代码块与 Markdown 表格，带 SSRF 防护与提示词注入围栏。
- **参数设计亮点**：
  - 简洁人性化时间与语种参数：`--since 7d`、`--lang zh`、`-n 5`；内置 `research "<topic>" --depth 2 --max-fetches 4` 深度研究子命令。
  - **一键检测部署**：`setup --list` 零写入预览本机已装客户端，`setup --all` 自动生成 `.bak` 备份并支持 `--uninstall` 完整回滚。

### 3.4 Agent Web Search（模型原生 Grounding + 搜索 API 统一契约）

- **名称**：agent-web-search
- **GitHub 地址**：https://github.com/JerryLiu369/agent-web-search
- **Star 量级**：~19 ★（Python，2026-12 活跃，支持 PyPI / `uvx` / Vercel·Railway 一键远程部署）
- **形态**：CLI + MCP Server（stdio & Streamable HTTP）+ Python 库 + Hermes/DSH 原生插件 + Skill
- **支持渠道**：**19 个独立后端**，独具特色地打通了两大类：① **模型原生联网 Grounding**（OpenAI Responses、Anthropic Messages、火山 ARK、Gemini、Grok、DeepSeek）；② **专用搜索 API**（Exa、Parallel、Context、Brave、Tavily、Perplexity、DDGS 等），并带 `ddgs/exa/parallel` 免 Key 默认路径。
- **核心机制**：
  - 统一 `web_search` 契约消除“模型内置搜索”与“独立搜索 API”的割裂，实现零供应商锁定。
  - 同时提供机器可读的 `llms.txt` / `llms-full.txt` 与 `SKILL.md`，优化 Agent 自动发现与零样本调用成功率。
- **参数设计亮点**：
  - 支持单命令 `uvx --from agent-web-search-mcp agent-web-search "<question>"` 免安装即跑；云端 Streamable HTTP 部署内建 Bearer Token 鉴权。

### 3.5 Ultimate Web Search Skill（纯 stdlib + 落盘管道化）

- **名称**：ultimate-web-search-skill
- **GitHub 地址**：https://github.com/code-yeongyu/ultimate-web-search-skill
- **Star 量级**：~14 ★（纯 Python 3 stdlib + `curl`，零外部依赖）
- **形态**：Agent Skill + CLI
- **支持渠道**：12 个渠道（免 Key：`duckduckgo`/`mwmbl`；商业 API：`exa`/`tavily`/`brave`/`serper`/`google-cse`/`z-ai`/`perplexity`；模型联网：`xai`/`openai`/`anthropic`）
- **核心机制**：
  - **原始 + 归一化双落盘管道（Pipeline-native）**：执行搜索后将原始响应与归一化 JSON 写入临时目录，stdout 仅输出精简路径，让 Coding Agent 直接用 `rg`、`jq`、`python -c` 过滤检索结果，避免大 JSON 直接灌满模型上下文。
  - **顺序降级链 + 全渠道 `baseUrl` 覆写**：支持串行 fallback；**每个渠道均支持 `baseUrl` 覆写**，无缝对接企业网关、区域镜像、自建代理或本地 Mock 测试。
- **参数设计亮点**：
  - 主张“Skill 优于库”——无常驻上下文开销、无 SDK 升级摩擦、纯标准库跨平台。

### 3.6 hec-ovi/websearch-skill（去相关融合 + Handle 句柄 + 分页缓存）

- **名称**：websearch-skill
- **GitHub 地址**：https://github.com/hec-ovi/websearch-skill
- **Star 量级**：~14 ★（Python / `uv`，793 个自动化测试，刻意不做 MCP）
- **形态**：Agent Skill + CLI（明确“No MCP”，纯 CLI + 版本化 JSON Schema 契约）
- **支持渠道**：`ddgs` 多引擎 + 无 Docker 自托管 SearXNG + 免 Key arXiv / GitHub + 可选本地 Tor（`.onion`）与 NordVPN/SOCKS5 出口代理
- **核心机制**：
  - **去相关排序融合（De-correlated Rank Fusion）**：针对同源底层索引（如多个元搜索引擎共享 Bing/Google 底层）做去相关加权，防止重复底层放大噪声。
  - **结果句柄（`handle`）+ 分页本地缓存读取**：`web_search` 为每条结果分配可复用 `handle`；`web_fetch` 用 Trafilatura 提取干净 Markdown，**强制包裹不可信内容围栏并分页**，防止长页面爆上下文；`web_open` 直接从本地缓存翻页，不重发网络请求。
- **参数设计亮点**：
  - 命令分层清晰：`init`（启动依赖与能力体检）、`web_search`、`web_fetch`、`web_open`、`arxiv`、`github`、`tor`；所有内部层以版本化 JSON Schema 通信。


---

## 4. 搜索网关、API 路由与元搜索库剖析

除了直接面向 Agent 的 MCP 与 Skill，生产环境中还存在一批以**网关、协议兼容层、SDK 库**形态存在的多渠道搜索项目。它们往往在**缓存、熔断、多 Key 轮询、安全合规（PII/防注入）**上打磨得最为扎实。

### 4.1 DDGS（原 duckduckgo-search，多引擎元搜索基础设施）

- **名称**：DDGS (Dux Distributed Global Search)
- **GitHub 地址**：https://github.com/deedy5/ddgs
- **Star 量级**：~3,145 ★（Python 元搜索领域最高星项目之一）
- **形态**：Python 库 + CLI + FastAPI HTTP Server + stdio MCP Server（通过 `pip install ddgs[api]` / `ddgs[mcp]` 按需扩展）
- **支持渠道**：多路免 Key 网页与垂直搜索后端聚合（覆盖 Text / Images / News / Videos / Books 五大模态 + URL 正文提取）
- **核心机制**：
  - 从早期单一 DuckDuckGo 抓取库演进为多后端分布式元搜索库，内置代理支持（如 `socks5h://`）与统一异常模型。
  - 一套核心能力同时暴露为 Python SDK、后台守护 FastAPI 服务（带 Swagger/ReDoc 与 `/health`）及 6 工具 MCP Server，成为 `hec-ovi/websearch-skill`、`agent-web-search` 等众多上游项目的底层免费兜底引擎。
- **参数设计亮点**：
  - 按内容模态（`text`/`images`/`news`/`videos`/`books`/`extract`）拆分接口，全局 `-pr` 代理参数统一透传。

### 4.2 search2ai（高星自托管搜索网关与协议兼容层）

- **名称**：search2ai
- **GitHub 地址**：https://github.com/fatwang2/search2ai
- **Star 量级**：~1,298 ★（TypeScript，Node ≥22.18，2026-12 持续活跃）
- **形态**：自托管 HTTP 网关（含可挂载 Hono 路由）+ 本地 MCP Server + TypeScript 库 + 可选 Chat Proxy
- **支持渠道**：Search1API、Exa、Tavily、SearXNG、Firecrawl 等多家商业与自建服务（显式配置才启用，绝不自动启用未配置源）
- **核心机制**：
  - **按操作分链降级（Separate Chains per Operation）**：`SEARCH_SERVICE`、`NEWS_SERVICE` 等不同操作独立配置降级链；当上游限流、超时或报错时顺序切换下一家，并在响应中明确报告**哪家应答、其余各家为何失败**。
  - **双层缓存**：内置纯内存缓存与 Cloudflare KV 边缘缓存。
  - **存量协议兼容端点**：对外提供 Exa、Tavily、Search1API、SearXNG、Firecrawl 兼容 HTTP 路由，方便已有 Agent/客户端仅改 `baseURL` 零代码迁移。
- **参数设计亮点**：
  - 统一精简返回结构（`title`、`url`、`snippet`，可选 `date`、`content`）；未配置任何可用搜索源时明确返回 `503` 而非伪装空结果。

### 4.3 WebRouter（Agent 联网访问开放标准与路由层）

- **名称**：WebRouter
- **GitHub 地址**：https://github.com/Nimbleway/webrouter
- **Star 量级**：~259 ★（Python，Apache 2.0，2026-12 高频迭代至 0.19.x）
- **形态**：Python SDK + MCP Server + CLI（定位为“Agent 联网开放标准”）
- **支持渠道**：**35+ 供应商**（覆盖 Search、Extract、Answer、Research、Live Data、Browser 六大能力），外加 `call_data_api` 目录（收录 475+ 厂商的 3,500+ 数据 API 端点，BYOK 自带密钥调用）
- **核心机制**：
  - **统一强类型六能力契约**：用一套 typed interface 屏蔽 35+ 厂商迥异的 SDK、参数与返回格式。
  - **`auto` 自动路由与降级 + 显式溯源**：`auto` 模式在用户已配置凭据的供应商中自动择优并在失败时降级，且**每次响应强制标注实际应答供应商（who answered）**。
- **参数设计亮点**：
  - 强调标准化契约与配套基准测试（WeBench），把“搜网页”与“查结构化实时数据 API”纳入同一套路由规范。

### 4.4 TrailSearch / tavily-open（本地索引优先 + 质量门控抓取 + 异步回填）

- **名称**：TrailSearch (`tavily-open`)
- **GitHub 地址**：https://github.com/jianjungki/tavily-open
- **Star 量级**：~52 ★（Python，FastAPI + SQLite FTS + Redis + SearXNG + Crawl4AI）
- **形态**：自托管 HTTP 网关（兼容 `/tavily/search`、`/tavily/extract`）+ CLI
- **支持渠道**：本地 SQLite FTS 索引（第一优先）→ SearXNG → Brave Search（仅显式开启 `EXTERNAL_SEARCH_ENABLED=true` 才外呼）
- **核心机制**：
  - **本地内容复用闭环**：每次成功抓取的内容写回 SQLite FTS 与 Redis，后续查询命中已知 URL 直接复用，显著压降外呼成本与延迟。
  - **质量门控分级抓取 + 异步回填**：支持 `reader_first` / `http_first` / `quality_gated` 三种抓取策略（最晚才降级到 Obscura / Browserless / Playwright）；**前台抓取失败的难爬页面不阻塞当前请求，而是投入 Redis 异步队列指数退避重试回填**。
- **参数设计亮点**：
  - 通过单一策略开关 `CRAWL_EXTRACTION_STRATEGY` 控制延迟与质量的权衡；原生暴露 `search-only` 模式、质量分与分块（chunks）。

### 4.5 tavily-search-proxy（边缘多 Key 轮询与冷却代理）

- **名称**：tavily-search-proxy
- **GitHub 地址**：https://github.com/yuanwangz/tavily-search-proxy
- **Star 量级**：早期 (<5 ★，但架构极简干净，零依赖 Cloudflare Worker)
- **形态**：Cloudflare Worker 边缘 HTTP 网关（完全兼容 Tavily `POST /search` 与 `/extract`）
- **支持渠道**：Tavily、Brave、Serper (Google)、Exa、SearXNG、Tavily Keyless
- **核心机制**：
  - **同源多 Key 轮询 + 状态码感知冷却**：单个渠道支持逗号/换行配置多把 API Key 轮询，精准区分 `432`（额度耗尽）、`429`（读取 `Retry-After` 响应头冷却）、`401/403`（凭据失效）与 `5xx`/超时，自动切 Key 或切下一个后端并归一化为 Tavily JSON。
  - **零信任鉴权**：客户端 Token 采用常量时间比对（constant-time verification），防时序攻击。
- **参数设计亮点**：
  - 对下游完全透明（零参数学习成本），把多 Key 池与跨源降级封装在标准 Tavily 协议之后。

### 4.6 SeekRelay（安全优先：PII 防护 + 400/422 不透传 + 防注入上下文）

- **名称**：SeekRelay
- **GitHub 地址**：https://github.com/MaksicosUA/SeekRelay
- **Star 量级**：早期 (<5 ★，Python 异步库，PyPI 已发布，安全设计极具启发)
- **形态**：异步 Python SDK 库
- **支持渠道**：Tavily、Brave Search、Exa、自托管 SearXNG（加本地优先、Tavily 兜底的页面抓取）
- **核心机制**：
  - **拒绝查询不转发（Refused Query Is Not Passed On）**：遇到 `HTTP 400/422`（说明查询本身被拒或含敏感/违规内容）时**立刻终止而非切到下一家供应商**，避免把被拒内容泄露给更多第三方；仅在供应商自身故障（配额、坏 Key、宕机）时触发降级。
  - **默认开启的出站/入站 PII 护栏**：发请求前拦截包含邮箱、银行卡号、IBAN、密钥的查询与 URL；返回内容默认脱敏为 `[EMAIL]`、`[CARD]`。
  - **防 Prompt 注入的 LLM 上下文渲染**：`response.to_llm_context()` 自动清除不可见 Unicode 字符、转义网页文本、将 Markdown 图片降级为 `[image: alt]`、链接转为 `text (url)`，并显式包裹“不可信网页内容”边界标记。
- **参数设计亮点**：
  - 极简调用（`SeekRelay.from_env()` + `relay.search(..., max_results=3, time_range="year")`），把安全脱敏与安全渲染作为一等公民内置在返回对象方法中。


---

## 5. 单渠道官方 MCP 简述

单渠道官方 MCP 由各搜索 API 厂商直接维护，虽然受限于厂商锁定、不具备多源聚合与跨商降级能力，但占据了目前最高的社区装机量与 Star 基数，其**工具面边界与零门槛体验**定义了用户对 AI 搜索的基本预期：

| 项目 | GitHub 地址 | Stars (2026-12) | 核心能力与亮点 |
|---|---|---:|---|
| **Firecrawl MCP** | https://github.com/firecrawl/firecrawl-mcp-server | ~8,139 ★ | 搜索、抓取、全站爬取、Map 站点拓扑、网页交互与监控；把“搜+爬+结构化提取”做成一站式 Context API |
| **Exa MCP** | https://github.com/exa-labs/exa-mcp-server | ~5,371 ★ | 语义/神经搜索、代码上下文检索、网页爬取与多步研究；提供远程托管端点 `mcp.exa.ai/mcp`（支持低门槛匿名体验） |
| **Perplexity MCP** | https://github.com/perplexityai/modelcontextprotocol | ~2,718 ★ | 官方接入 Sonar / Search API，主打带引用来源的综合检索与深度研究回答 |
| **Tavily MCP** | https://github.com/tavily-ai/tavily-mcp | ~2,551 ★ | 生产级 `search / extract / map / crawl` 四件套，支持 `topic`（general/news/finance）、`search_depth` 与 `include_raw_content` |
| **AnySearch MCP** | https://github.com/anysearch-ai/anysearch-mcp-server | ~2,049 ★ | 通用网页搜索、垂直域搜索、**并行批量搜索（batch search）**与整页内容提取，并配套同名 Agent Skill（`anysearch-skill`） |
| **Brave Search MCP** | https://github.com/brave/brave-search-mcp-server | ~1,662 ★ | 独立索引、低延迟网页/新闻/本地商户/摘要检索，隐私友好 |

**单渠道官方 MCP 的共性启示**：
1. **托管免配置与批量并发成为标配**：Exa 提供远程端点降低接入摩擦，AnySearch 直接提供并行批量查询（batch search）减少 Agent 多轮往返。
2. **参数语义趋同**：几乎所有头部商业 API 都收敛到“关键词 + 数量 + 时间范围 + 域名黑白名单 + 深度/费用档位”这组核心交集，这印证了 Platypus 当前“公共交集 + 单渠道原生专属参数”抽象的长期合理性。


---

## 6. Platypus 演进建议：值得融入的机制（按价值/成本排序）

### 6.1 Platypus 现状基线与核心优势

对照上述 20+ 开源竞品，Platypus 当前 v2 架构已经处于同类商业多源聚合工具的第一梯队：
- **核心优势**：11 家高质量商业搜索渠道统一接入；**公共交集字段**（含闭区间时间、域名黑白名单、主机上限、标题/URL 过滤）语义清晰；**多渠道并发加权 RRF 融合**直接产出高召回与交叉验证结果；**单渠道原生专属参数**从 Schema 自动生成帮助且零前缀直写上游字段；**`--extra-json` / `--extra-json-file` 逃生通道**配合严格预检边界；**`--sanitized_by_ai` 独立清洗开关**（隔离提示词风险、不改排序、失败无损回退）；**standalone 单文件 CJS 零第三方运行时依赖**，完全避免了 MCP Schema 上下文税与 Python/Playwright 环境地狱。
- **相对短板（竞品普遍已验证的痛点）**：跨次调用无本地缓存与冷却记忆（每次 CLI 进程冷启动重打故障/耗尽渠道）；缺少细粒度失败归因与同源多 Key 轮询；RRF 融合尚未结合语种或近重标题合并；缺少面向 Agent 的轻量诊断（`doctor`）、结果归档懒读与出站/入站安全消毒（不可见字符与注入围栏）。

下面严格遵循 **“零第三方运行时依赖 + 单文件 standalone CLI”** 的架构约束，按 **价值 / 成本比** 从高到低排序，给出建议融入 Platypus 的机制清单。

---

### 6.2 推荐融入机制总表（按价值/成本排序）

| 优先级 | 机制名称 | 借鉴竞品 | 价值 | 改造成本 | 核心收益 |
|---|---|---|---:|---:|---|
| **P0-1** | **细粒度故障分类码 + 跨进程轻量冷却文件** | `easy-websearch`、`aggregate-search-mcp`、`tavily-search-proxy` | 极高 | 极低 | 避免耗尽/被封/超时渠道在连续搜索中反复拖慢 `all` 模式 30s |
| **P0-2** | **语种感知 RRF 系数自动微调（可覆写）** | `aggregate-search-mcp`、`easy-websearch` | 高 | 极低 | 中文查询自动抬高中文优势源，英文查询抬高海外源，不增任何外部调用 |
| **P0-3** | **结果文本安全消毒（零宽字符清理 + 防注入标记）** | `SeekRelay`、`hec-ovi/websearch-skill` | 高 | 极低 | 不开 `--sanitized_by_ai` 时也能低成本防御网页隐藏字符与基础 Prompt 注入 |
| **P0-4** | **同站标题近重合并 + 域名溢出移尾（而非硬丢弃）** | `aggregate-search-mcp`、`easy-websearch` | 高 | 极低 | 解决同页不同跟踪参数/镜像 URL 占位，优化 `--max_per_host` 体验 |
| **P1-1** | **本地文件 TTL 查询缓存（`--cache-ttl` / `--no-cache`）** | `searchmesh-mcp`、`search2ai`、`websearch-ring` | 极高 | 低 | 多 Agent / 重试 / 翻查同一关键词零延迟、零重复扣费 |
| **P1-2** | **同渠道多 Key 轮询与单 Key 冷却（`*_API_KEYS`）** | `daidaiJ/websearch-mcpserver`、`tavily-search-proxy` | 高 | 低 | 解决免费档/低配额商业 Key 频繁 `429/432` 断流，平滑扩容 |
| **P1-3** | **语义预设分组（`--group` / `--preset`）与 `doctor` 诊断命令** | `union-search-skill`、`FactReach`、`easy-websearch` | 中高 | 低 | 降低 Agent 选渠道心智成本（如 `--group cn` / `fast` / `free`），一键排查配置与连通性 |
| **P1-4** | **结果落盘归档与按 ID 懒读（`--out-file` / `read`）** | `union-search-skill`、`ultimate-web-search-skill` | 中高 | 低 | 避免 `--limit 20~50` 撑爆 Agent 上下文，先看极简摘要再按需展开 |
| **P2-1** | **单次请求成本护栏与预算提示（`--max-cost-tier` / `--dry-run`）** | `searchmesh-mcp`、`mcp-search-hub` | 中高 | 中 | 防止 Agent 在循环中滥用 `all` 或高费档位（如 Parallel/Exa deep）导致账单失控 |
| **P2-2** | **可选 1–2 个零 Key 兜底渠道（如 DDG / SearXNG 兼容适配）** | `open-webSearch`、`searchmesh-mcp`、`easy-websearch` | 中 | 中 | 无商业 Key 时可开箱试用，全商业源欠费时保底不断网 |
| **P2-3** | **极薄可选 stdio MCP 包装层（复用 `platypus.js`）** | `easy-websearch`、`pivot-web-search`、`agent-web-search` | 中 | 中 | 让非 CLI 客户端（Claude Desktop / Cursor）也能零改造复用 Platypus |

---

### 6.3 逐项机制与融入理由详解

#### P0 级（极高价值 / 极低成本：纯内存或轻量本地文件，零外部依赖，建议优先落地）

1. **P0-1：细粒度故障分类码 + 跨进程轻量冷却文件（Typed Failure Cooldown）**
   - **现状痛点**：Platypus 是无状态单次 CLI 进程。若某家渠道额度耗尽（`402`/`432`）、Key 失效（`401`/`403`）或持续超时，Agent 连续发 10 次 `--provider all` 查询时，每次都会重新请求该坏源，既浪费时间（直到 `--provider-timeout`）又增加日志噪音。
   - **竞品验证**：`easy-websearch` 的分类冷却与 `aggregate-search-mcp` 的 300s 故障黑名单 + 细粒度故障分类（`quota_exhausted` / `auth_error` / `rate_limited` / `timeout`）效果极佳；`tavily-search-proxy` 还会尊重上游 `Retry-After` 响应头。
   - **融入方式**：在 `$TMPDIR/platypus/cooldown.json`（与现有 `ai-errors-log` 同目录）记录 `{provider: {reason, until}}`：如 `429` 按 `Retry-After` 或 60s 冷却、`401/403/402/432` 冷却 10–30 分钟、连续超时冷却 3 分钟；冷却中的渠道在 `all` 模式下直接记入 `skipped`（`reason: "cooldown:<class>"`），单渠道显式指定或加 `--ignore-cooldown` 时可绕过。同时借鉴 `SeekRelay`，**`400/422` 视为查询被拒，不触发冷却也不静默重放**。

2. **P0-2：语种感知 RRF 系数自动微调**
   - **现状痛点**：Platypus 已有 `PLATYPUS_RRF_COEFFICIENTS` 静态权重，但同一套权重同时服务中文政策/社区检索与英文技术检索时往往顾此失彼（例如 `epochal` / `keenable` / `perplexity` 在中文权威源突出，而 `exa` / `brave` / `parallel` 在英文技术长尾更强）。
   - **竞品验证**：`aggregate-search-mcp` 通过极轻量的中英文字符比例检测自动乘以语种系数（如 1.3x），在金标评测集上显著提升 Hit@5。
   - **融入方式**：仅需 ~20 行正则检测 `--search` 中的 CJK 占比，在未显式配置 `PLATYPUS_RRF_COEFFICIENTS` 时启用内置两套默认系数（`zh` / `en`），用户显式配置则完全覆盖，零额外开销。

3. **P0-3：结果文本安全消毒（不可见字符清理 + 可选防注入围栏）**
   - **现状痛点**：目前只有开启 `--sanitized_by_ai` 时才会清洗 `snippet`，但 Subagent 场景明确禁用 `--sanitized_by_ai`（省时省费），此时原始网页摘要中的零宽字符（ZWSP/BIDI 控制符）与隐藏指令会直接进入主模型上下文。
   - **竞品验证**：`SeekRelay` 的 `to_llm_context()` 与 `hec-ovi/websearch-skill` 均在纯本地以确定性规则剔除不可见 Unicode 字符、规范化空白并标注不可信来源边界。
   - **融入方式**：在统一归一化阶段默认执行轻量确定性清理（剥离控制字符/零宽字符、折行压缩），零延迟、零模型费用，且不影响原始语义；可选提供 `--fence-untrusted` 供安全敏感工作流包裹来源边界。

4. **P0-4：同站标题近重合并 + 域名交错溢出移尾**
   - **现状痛点**：多渠道 `all` 模式下，同一篇文章常因 URL 末尾追踪参数（`utm_*`、`spm`）、移动端域名（`m.`）或镜像路径被当成不同 URL 占满 Top 10；同时现有 `--max_per_host` 直接硬裁切会损失同站多篇高相关文档（例如查官方 docs）。
   - **竞品验证**：`aggregate-search-mcp` 对同域名结果做标题归一化相似度 ≥0.9 近重合并并累加来源计数；`easy-websearch` 采用“域名交错（头部每域最多 N 条，溢出移至尾部）”策略。
   - **融入方式**：先增强 URL 归一化（剥离常见跟踪参数、规范化尾斜杠），再对同 host 极高标题相似度条目合并 `sources`；评估为 `--max_per_host` 增加软交错模式或在候选不足时回填溢出条目，减少 `shortfall`。

---

#### P1 级（高价值 / 低成本：小模块增量扩展，显著提升日常研发与多 Agent 体验）

5. **P1-1：本地文件 TTL 查询缓存（`--cache-ttl <秒>` / `--no-cache`）**
   - **理由**：在多轮调研或 Subagent 并行探索中，重复查询或微小参数调整非常常见。`searchmesh-mcp`、`search2ai`、`websearch-ring` 均将 TTL 缓存列为核心省钱特性。在 `$TMPDIR/platypus/cache/` 用 `sha256(normalized_params)` 落盘 JSON 并默认 5–10 分钟 TTL（写回 `cache_hit: true` 元数据），代码量 <100 行，零第三方依赖，直接省掉重复外呼费用与延迟。

6. **P1-2：同渠道多 Key 轮询与单 Key 冷却**
   - **理由**：`daidaiJ/websearch-mcpserver` 与 `tavily-search-proxy` 证明，许多开发者手头有多个免费/团队 Key。允许 `.env` 中某渠道配置逗号分隔多 Key（如 `TAVILY_API_KEY=k1,k2`），结合 P0-1 的冷却表自动轮换，既向后兼容单 Key，又能把单 Key 429 时的可用性提升一个量级。

7. **P1-3：语义渠道分组（`--group`）与 `doctor` 健康诊断**
   - **理由**：Platypus 当前 `--provider` 支持单家、逗号和 `all`。11 家全开虽然召回高但费用与延迟也高，Agent 每次手写 `exa,keenable,perplexity,epochal` 较繁琐。借鉴 `union-search-skill` 的 `--group` 和 `FactReach` 的 `doctor --json`：
     - 内置语义别名如 `--provider core`（主力 5 家）、`--provider fast`（低延迟 3 家）、`--provider cn`（中文强源），底层直接展开为逗号列表，不破坏现有契约；
     - 增强 `list` 为 `doctor`（可选 `--probe` 探测连通性与延迟），一键输出配置缺失、冷却状态与修复建议。

8. **P1-4：精简视图 + 本地归档按 ID 懒读（`--save-raw` / `--brief`）**
   - **理由**：借鉴 `union-search-skill` 与 `ultimate-web-search-skill` 的“落盘管道化”思想。当 `--limit 20~50` 时，完整 `snippet` 与 `providers` 统计可能超过 30 KB，直接灌入 Agent 上下文效率低。提供 `--brief`（仅输出 `rank/title/url/short_snippet/sources` + 自动把完整结果写入 `$TMPDIR/platypus/results-<id>.json`），让 Agent 用 `jq`/`rg` 或 `read --id` 按需展开，能显著节省主模型 Token。

---

#### P2 级（中高价值 / 中等成本：中长期架构选配）

9. **P2-1：单次请求成本档位护栏与预估提示**
   - **理由**：`searchmesh-mcp` 的 `free` 成本护栏和 `mcp-search-hub` 的请求级成本预算非常契合商业 API 聚合器。Platypus 已有 Parallel 默认锁定 `fast` 的控费意识，可进一步在渠道元数据中标注成本档位（`low`/`medium`/`high`），在统一响应 `meta` 中汇报本次触发了哪些付费高档参数或按量计费源，防止 `--extra-json` 误配引发隐形高额账单。

10. **P2-2：可选 1–2 个零 Key 兜底渠道（SearXNG 自托管 / 免 Key 备选）**
    - **理由**：`open-webSearch`、`easy-websearch`、`search2ai` 的流行很大程度上得益于“零 Key 开箱可用”。Platypus 主打商业 API 高质量聚合，但若允许通过 `PLATYPUS_SEARXNG_BASE_URL` 接入用户自建 SearXNG（作为备选档 0.5 权重），既不引入爬虫维护负担，又能满足内网/零预算用户的兜底诉求。

11. **P2-3：极薄可选 stdio MCP 包装层**
    - **理由**：`easy-websearch`、`pivot-web-search`、`agent-web-search` 均采用“一套核心逻辑 + CLI/Skill/MCP 多壳复用”。Platypus 无需改变单文件 CLI 主形态，但可在独立目录提供一个 ~150 行的零依赖 stdio JSON-RPC 包装脚本调用 `platypus.js`，仅暴露 `platypus_search` 与 `platypus_list` 两个工具，即可覆盖 Cursor / Claude Desktop 等非命令行宿主。

---

### 6.4 明确不建议融入 Platypus 的机制（定位红线）

竞品中虽然有不少热门特性，但与 Platypus “**单文件、零依赖、高信噪比商业搜索 CLI**”的定位冲突，**不建议引入**：

1. **内置无头浏览器（Playwright / Chromium）与反爬爬虫引擎**：如 `mrkrsl/web-search-mcp`、`one-search-mcp`、`TrailSearch` 依赖数百 MB 浏览器二进制和脆弱的 DOM 解析规则，会彻底破坏 Platypus 的零依赖单文件优势；正文抓取已清晰解耦给 `pullpage` skill，保持职责单一远优于大而全。
2. **重型本地向量/神经重排模型（GPU/ONNX/int4）**：如 `empatraai/mcp-open-fast-websearch` 需下载数百 MB 模型权重并维护原生二进制，与 Node 单文件分发模型背道而驰。
3. **恢复隐式静默优先级降级链**：如 `search2ai` / `ultimate-web-search-skill` 的串行自动换源容易掩盖上游故障与计费差异；Platypus 已刻意移除 `PLATYPUS_PRIORITY`、坚持显式 `--provider` 与并发 RRF，配合 P0-1 的透明冷却跳过即可兼顾韧性与可预测性，不应走回头路。
4. **内置 Web 管理面板 / Redis / etcd 等重型常驻基础设施**：属于自托管网关（如 `daidaiJ/websearch-mcpserver`、`TrailSearch`）的范畴，偏离轻量 Agent Skill 定位。
