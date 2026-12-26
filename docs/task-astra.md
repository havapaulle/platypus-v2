# 任务：Platypus「最小交集抽象模型」可行性分析（只分析，不改代码）

你是方案分析者。当前工作目录是 Platypus 项目（skill+CLI 聚合网络搜索），请先完整阅读：
- `SKILL.md`
- `source-code/src/index.ts`、`source-code/src/providers/types.ts`、`source-code/src/providers/arguments.ts`
- `source-code/src/providers/` 下全部 11 个 provider 源码
- `references/provider/<provider>/common.md` 与 `advanced.md`（全部 11 家，重点看请求参数与响应结构）
- `references/config.md`、`source-code/README.md`

注意：本目录故意没有 `.env`，不要寻找或索要任何 API key，不要联网调用任何搜索 API，不要修改任何现有文件。你唯一要写的文件是报告：
`/home/hatch/workspace/platypus-analysis/report-astra.md`

## 背景与已定决策（不要推翻）

1. Platypus 以前想把各搜索平台抽象成统一模型（旧形态是 MCP：并发多家 + RRF 融合），因平台差异太大退化成现在的「路由器」：`search <provider> --query "词" [各家原生参数]`，一次一家、输出各家原始 JSON（或 --ai 清洗）。
2. 路由器的痛点：同时搜多个平台很难，调用方要跑 N 条命令、读 N 种 JSON、自己去重融合。
3. 保持 skill+CLI 形式，不做 MCP。现有路由器层（原生参数透传、原始 JSON、--ai 清洗、references 文档）保留不动，作为平台独有能力的逃生舱。
4. 新增一层「最小交集抽象模型」，目标用法：
   - `platypus --search "关键词"`：不选 provider，对所有可用平台并发搜索 + RRF 融合，输出统一格式
   - `platypus --provider exa --search "关键词"`：只搜指定一家，输出同样统一格式
   - （待定）`--provider exa,tavily,brave` 子集并发
5. **zhihu（大模型直答、无链接列表）和 doubao（仅文搜图）是特殊渠道，不加入抽象模型**，只能显式指定渠道时才使用（走现有路由器）。因此抽象层候选只剩 9 家：anysearch、brave、exa、jina、keenable、ollama、perplexity、searxng、tavily。

## 核心问题

在 zhihu/doubao 特殊化之后，剩下 9 家「可尽量适配的交集」到底是什么？请基于源码和 references 里的真实参数/响应结构回答，不要凭对这些 API 的一般印象编造字段；文档没写清的响应字段要明确标注「未在本地文档确认，需实测」。

## 报告必须包含

1. **能力矩阵表**：9 家 × 候选输入字段。候选至少包括：query、limit/条数、时间范围或新鲜度（recency/since/until）、include_domains、exclude_domains、language、country/region、search_type/category（web/news 等）、content/snippet 深度（是否返回正文/摘要）、offset/分页、safe search。每格写该家原生参数名与取值形态，或「不支持」。注明依据文件。
2. **输入交集分层建议**：
   - A 层（真交集，9 家全支持或近全支持）：字段、统一命名、类型、默认值、各家映射与钳制规则（如 limit 上限不一怎么办）
   - B 层（能力协商，多数支持）：字段、支持家数、不支持的家如何处理（跳过该家 / 忽略参数并标注 / 报错）及理由
   - C 层（不进抽象）：哪些能力明确留给路由器层，举例说明
3. **输出统一模型**：结果条目字段（title/url/snippet/content/published_at/score/rank/来源出处等），逐家说明从响应哪个字段映射、哪家缺哪项、缺失时如何表示。包含整体响应外壳设计（query、参与 provider 的状态/耗时/失败原因、融合后结果列表）。
4. **RRF 融合设计**：k 值、URL 规范化去重规则、同一 URL 多家命中时 snippet/content 取舍、出处（provenance）保留方式、provider 权重是否需要、单家模式是否走同一管线。
5. **默认参与集问题**：不选 provider 时「所有可用平台」具体指什么——未配置 key 的家、anysearch 本身是聚合网关（二次融合+多烧额度）是否默认参加、searxng/ollama/jina 这类在 SKILL.md 列表里没出现的家如何处理、并发上限与单家超时/部分失败策略、额度成本提示。
6. **CLI 语法设计**：`--search` 形态与现有 `search <provider>` 子命令如何共存不冲突；`--provider` 单家/多家/特殊渠道（zhihu/doubao 被 --provider 指定时走抽象还是走路由器原样输出）如何定义；`--env`/`--ai`/`--provider-timeout` 等现有全局选项在新形态下的位置；给出完整示例命令 5-8 条。
7. **内部接口改造面**：现有 `SearchProvider` 接口（只有 run(args)->{query,rawResponse} 和 help）需要怎么扩展才能同时支撑路由器和抽象层（例如归一化搜索入口、能力声明），哪些 provider 的请求构造可复用、哪些要拆；预估改动文件清单与工作量分级（小/中/大），不要写代码。
8. **风险与未确认项**：响应结构未实测的家、字段语义不等价的陷阱（例如各家「发布时间」口径不同、score 不可比）、anysearch format=markdown 时的解析问题等。
9. **给决策者的选项清单**：最后用一节列出需要项目主人拍板的问题（每条给出你的推荐选项和理由），方便他逐条选。

## 风格

中文写作，结论先行，表格优先。报告控制在能一口气读完的长度，但能力矩阵和映射表必须完整。写完报告后，在终端只回复一句话：报告已写到哪个路径、共多少字。
