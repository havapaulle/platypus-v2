# 任务：复核 Platypus 交集抽象层实现，写复核报告

你是独立复核者。只读复核，不改代码。报告写到 ~/workspace/platypus-analysis/report-agy-review.md。
报告直接给 Zen 看：plain language、结论先行、问题按严重程度排。
禁止打开 ~/workspace/platypus/.env（有真实 key）；需要实测时只能通过 CLI --env .env 调用，报告不许出现任何 key 值，
anysearch 错误正文不许输出。

## 背景

Platypus 聚合搜索 skill+CLI，刚由 OpenHands gpt-6.3-astra 实现交集抽象层。
任务书：~/workspace/platypus-analysis/task-astra-impl.md
实现报告：~/workspace/platypus-analysis/report-astra-impl.md
设计依据：report-astra-fields.md、report-astra-time.md、report-astra-2.md（同目录）
代码：~/workspace/platypus/source-code/src/，文档 SKILL.md 与 references/

## Zen 的要求（复核准绳）

1. 并发融合：--provider all 或 --provider exa,tavily 逗号多选，RRF 融合，--limit 为融合后总返回数；
   provider 多于 1 个只支持交集字段，专属参数应报错。all = anysearch、brave、exa、keenable、perplexity、tavily 六家
   （anysearch 就是普通上游）；zhihu/doubao/ollama/jina 不进 all。
2. 优先级降级：不指定 provider 按权重选一家，上游非 200 自动降级下一家，内容空不算失败；
   优先级权重与 RRF 渠道系数是两个独立配置。
3. 单渠道：交集字段 + 渠道专属参数透传融合，专属参数不内置、靠文档；旧命令 search <provider> --query 行为不变。
4. 交集字段：--search、--limit、--include_domains、--exclude_domains、--snippet_max_chars、--after/--before、
   --title_contains、--url_contains、--site_path、--max_per_host。
   原生支持的下推不复核（如 exa 日期、brave 哨兵日期），不原生支持的二次筛选；被筛掉的不投票、原排名不重编。

## 复核要做

1. 读实现报告与代码，核对报告声称的验证结果（六家×四字段 24/24、RRF、降级、透传、时间、旧命令、9/9 测试）
   与代码是否一致，有没有夸大或没测到的。
2. 自己跑 typecheck、lint、build 和它留下的自动化测试。
3. 抽查实测（每项小查询，控制次数）：--provider all 融合一次、四项新字段任选两项并发验证、
   单渠道专属参数一次、多 provider 带专属参数应报错、不指定 provider 走优先级一次。
4. 查边界与坑：limit 语义、max_per_host 全局还是逐家、site_path 匹配规则、标题/网址含词大小写、
   after/before 边界含不含当天、降级触发条件、部分失败退出码、anysearch 日期二次筛选、配置方式是否好用。
5. 给结论：能不能用、有什么问题必须修、什么可以以后再说。问题逐条给文件位置和证据。
