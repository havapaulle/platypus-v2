# 任务四：除时间/查询/域名外，还有哪些筛选条件能抽象成交集模型（只读分析，不改代码）

你是方案分析者。只读分析，不改代码，不调用搜索 API（实测数据助手已给，见下），不打开 ~/workspace/platypus/.env。
报告写到 ~/workspace/platypus-analysis/report-astra-fields.md，回复给结论摘要。

## 背景与已定事项

Platypus 聚合搜索，抽象层候选 7 家：anysearch、brave、exa、jina、keenable、perplexity、tavily。
ollama 已标记未来移除不再适配；zhihu/doubao 特殊渠道；searxng 全删。
已定 A 层：query、limit、include_domains、exclude_domains、snippet_max_chars（后三者靠原生下推+二次筛选）。
时间筛选刚复查完（~/workspace/platypus-analysis/report-astra-time.md）：只留 --after/--before，组合即区间，原生下推不复核。

## Zen 的新观点与助手实测（brave 哨兵日期）

Zen 指出 brave 单边可适配：晚于某天 = 该天到当前系统日期；早于某天 = 1970-01-01 到该天。
助手已用现有 CLI 实测 brave freshness 区间（查询 artificial intelligence）：
- 2018-01-01to2018-12-31：3 条，page_age 全在 2018 年内。
- 1970-01-01to2020-12-31、1900-01-01to2020-12-31、1000-01-01to2020-12-31、0001-01-01to2020-12-31：均接受，返回 1998/2017/2020 年结果。
- 2026-12-01to2026-12-25（到今天）、2026-12-20to2027-12-31（未来终点）：均接受，结果在区间内。
结论：brave 单边用哨兵日期可适配，上一轮「跳过」过谨慎。请在报告中修正时间覆盖率（单边/区间各几家），
并设计日期区间参数：Zen 提出既然多家支持区间，日期筛选可加一个区间参数（如 --range 起:止 或 --between），
评估它与 --after+--before 并存是否重复、推荐哪种语法。

## 本任务问题

除时间、查询语句、域名筛选外，还有哪些筛选条件能抽象成交集模型？逐个候选评估，至少覆盖：
语言（language）、国家/地区（country）、类别（news 等 category/type）、排序（相关性/日期）、
安全搜索（safe search）、文件类型（filetype）、标题/URL 含词（intitle/inurl）、排除词、精确短语、
站点路径限定、每域名条数上限、结果去重粒度。也可以补充你发现的其他候选。

每个候选按 Zen 的方法论判定：
1. 7 家逐家：原生支持（参数名/格式，依据 references/provider/*/common.md 与 advanced.md、adapter 源码，文档没写标未确认不许编）；
2. 不原生支持的，靠返回结构化字段二次筛选行不行（字段名、样本缺失率，依据 ~/workspace/platypus-analysis/samples/*.json 与 report-astra-2.md）；
3. 有没有哨兵/换算技巧（如 brave 日期哨兵、查询运算符 site:/filetype: 拼进 query）能把不支持变成支持？拼运算符算不算可靠适配，风险是什么？
4. 覆盖几家、进 A 层（全员可达）/B 层（部分）/不值得抽象，判据说清。注意 anysearch 是聚合网关默认不参加、jina 结构未实测，这两家怎么计分母要说明。
5. 每个推荐抽象的字段给出统一参数名、取值、逐家映射表；不推荐的给一句理由。

材料：~/workspace/platypus/references/provider/<家>/{common,advanced}.md、source-code/src/providers/*.ts、
~/workspace/platypus-analysis/report-astra.md、report-astra-2.md、report-astra-time.md、samples/*.json。

报告格式：开头 plain language 结论（Zen 直接看懂）；候选总表（字段/覆盖/层级/一句话理由）；
推荐字段的逐家映射；brave 时间覆盖率修正与区间参数建议；未确认标「未确认」；不复述 key。
