# 任务：按 Zen 的观点复查 Platypus 时间筛选设计

你是复查者。只读分析，不改任何代码，不调用任何搜索 API，不读 .env 文件（里面有真实 key，禁止打开）。报告写到 ~/workspace/platypus-analysis/report-agy-time.md，写完在回复里给结论摘要。

## 背景

Platypus 是聚合搜索 skill+CLI，正在设计最小交集抽象层，候选 8 家：anysearch、brave、exa、jina、keenable、ollama、perplexity、tavily（zhihu/doubao 特殊渠道不进抽象层，searxng 已全删）。
上一轮 OpenHands 报告把时间筛选放 B 层，设计了 recency/since/until + 两种时间语义（search / published_verified）+ 能力协商，Zen 认为太复杂。

## Zen 的观点（复查必须以此为准绳）

1. exa 原生支持日期筛选，就没必要二次筛选。只有不原生支持的平台，才需要靠返回结果里的日期字段做二次筛选。
2. 时间查询只保留 3 种：早于 yyyy-mm-dd（--before）、晚于 yyyy-mm-dd（--after）、两者都给就是区间。不要 recency 这类相对时间，不要双语义。

## 要读的材料（都在本机）

- ~/workspace/platypus-analysis/report-astra-2.md（上一轮报告，含 6 家实测的日期字段与缺失率）
- ~/workspace/platypus-analysis/samples/*.json（实测样本结构投影）
- ~/workspace/platypus/references/provider/<家>/common.md 与 advanced.md（8 家参数文档）
- ~/workspace/platypus/source-code/src/providers/*.ts（adapter 实现，看参数怎么透传）
- 已知官方文档结论（助手刚查的，直接采用）：ollama 只有 query+max_results，响应 results[].title/url/content，无日期字段；jina 参数 q/num(1-20)/type/gl/hl/page/site，无日期筛选参数，JSON 结构官方未公开、只说含时间戳（如有），且现有 jina adapter 请求 s.jina.ai/search?q= 与官方 GET s.jina.ai/?q= 对不上、从未实测。

## 要回答的问题

1. 逐家核对：8 家里谁原生支持「早于某日」「晚于某日」「区间」？原生参数名和格式是什么（以 references/adapter 为据，文档没写的标未确认，不要凭记忆编）。特别注意：只支持相对时间（如 tavily 的 time_range、brave 的 freshness）的家，能不能换算成绝对日期？换算的精度损失是什么？有没有绝对日期参数被上一轮漏掉？
2. 不原生支持的家，二次筛选行不行：返回结果有没有日期字段、缺失率多少（用样本数据）？anysearch、jina、ollama 分别判定。ollama 无日期字段，是不是只能在用户给了时间条件时跳过它？jina 结构未实测，怎么处理才不臆测？
3. 按 Zen 的简化方案给出最终执行表：用户给 --before/--after 时，每家具体怎么做（原生下推什么参数 / 二次筛选按什么字段 / 跳过）。原生下推的家，返回结果还要不要再按日期复核一遍？给出理由（Zen 倾向不要）。
4. 二次筛选的家，结果没日期怎么办？只给一个最简单的规则，不要双语义。overfetch（多取候选）只对二次筛选的家需要吗，取多少？
5. 这样简化后，时间筛选能不能进 A 层（和 query/limit/include_domains/exclude_domains/snippet_max_chars 并列），还是仍算可选扩展？判据说清。
6. 上一轮报告里哪些复杂度可以删掉，逐条列。

## 报告格式

- 开头一段 plain language 结论（Zen 能直接看懂，不要术语堆砌）。
- 逐家执行表。
- 每条结论标注依据文件；文档没确认的明确标「未确认」。
- 不要复述任何 key，不要打开 .env。
