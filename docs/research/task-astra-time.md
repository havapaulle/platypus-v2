# 任务三：按 Zen 的简化观点复查时间筛选（只读分析，不改代码）

你是方案分析者。只读分析，不改任何代码，不调用搜索 API，不打开 ~/workspace/platypus/.env（有真实 key）。
报告写到 ~/workspace/platypus-analysis/report-astra-time.md，写完在回复里给结论摘要。

## 背景

Platypus 聚合搜索 skill+CLI，设计最小交集抽象层。上一轮报告（~/workspace/platypus-analysis/report-astra-2.md）
把时间筛选放 B 层：recency/since/until + 两种语义（search/published_verified）+ 能力协商。Zen 认为太复杂，提出简化观点（下）。
候选现为 7 家：anysearch、brave、exa、jina、keenable、perplexity、tavily。
ollama 已被 Zen 标记「未来将移除，不再适配」，不进抽象层，本任务不用分析它。
zhihu/doubao 特殊渠道不进抽象层，searxng 已全删。

## Zen 的观点（准绳）

1. 原生支持日期筛选的平台直接用原生，不做二次筛选；只有不原生支持的才靠返回日期字段二次筛选。
2. 时间查询只保留 3 种：早于 yyyy-mm-dd（--before）、晚于 yyyy-mm-dd（--after）、两者都给即区间。砍掉 recency 相对时间和双语义。

## 助手初步核对（请验证，不要直接采信）

本地 references/provider/*/common.md 显示 5 家原生支持绝对日期：
exa startPublishedDate/endPublishedDate（ISO 时间戳）、keenable published_after/published_before、
perplexity search_after_date_filter/search_before_date_filter（MM/DD/YYYY）、
tavily start_date/end_date（YYYY-MM-DD）、brave freshness 可写自定义区间 2018-01-01to2018-12-31。
不原生支持：anysearch（返回 published_at 但实测缺失 20/24）、jina（无日期参数，JSON 结构官方未公开、只说含时间戳如有，现有 adapter 请求 s.jina.ai/search?q= 与官方 GET s.jina.ai/?q= 对不上、未实测）。

## 材料

- ~/workspace/platypus-analysis/report-astra-2.md 与 samples/*.json（6 家实测日期字段/缺失率）
- ~/workspace/platypus/references/provider/<家>/{common,advanced}.md
- ~/workspace/platypus/source-code/src/providers/*.ts

## 要回答

1. 逐家验证上表：7 家谁原生支持 --before/--after/区间，原生参数名、格式、边界含不含当天（文档没写标未确认，不许编）。
   brave 单边（只有 before 或只有 after）怎么映射 freshness 区间？另一头填极远日期有没有副作用？
   exa 的 ISO 时间戳、perplexity 的 MM/DD/YYYY 转换规则写清。
2. anysearch、jina 给了时间条件时怎么办：二次筛选（按什么字段、没日期的去留只给一条简单规则、overfetch 多少）
   还是直接跳过？用缺失率数据算账：anysearch 筛完大概剩几条。jina 结构未实测，不许臆测字段名。
3. 原生下推的 5 家，返回后要不要再按日期复核？按 Zen 观点不要，给出理由和风险（原生筛错/日期语义差异，如 brave page_age）。
4. 简化后时间筛选进不进 A 层（与 query/limit/include_domains/exclude_domains/snippet_max_chars 并列）？
   注意 A 层定义是全员可达：anysearch/jina 若跳过，还算不算全员？给出判据和结论。
5. 最终执行表：用户给 --before/--after 时每家具体动作。上一轮报告哪些复杂度可删，逐条列。

## 报告格式

开头一段 plain language 结论（Zen 直接看懂）；逐家执行表；结论标注依据文件；未确认的明确标「未确认」；不复述任何 key。
