# 任务：复核 Platypus 四处修复，写复核报告

你是独立复核者。只读复核，不改代码。报告写到 ~/workspace/platypus-analysis/report-agy-review2.md，
直接给 Zen 看：plain language、结论先行。
Zen 已授权你使用真实 key：~/workspace/platypus/.env 可以通过 CLI --env .env 使用做实测，
也可以读它确认配置项名称；但报告和输出里绝不许出现任何 key 值，anysearch 错误正文绝不输出。

## 背景

上一轮你的复核报告：~/workspace/platypus-analysis/report-agy-review.md（2 个 P1 + P2/P3）。
Zen 定的修复方案与 astra 的修复报告：task-astra-fix.md、report-astra-fix.md（同目录）。
代码：~/workspace/platypus/source-code/src/

## 要复核的四处修复（Zen 准绳）

1. 并发模式一家失败不影响另一家：--provider all 单边日期超 brave 哨兵范围，只跳过 brave，其余五家照常。
2. 成功/失败判断下推适配器层：适配器方法返回是否成功，聚合层只看该标志；
   HTTP 200 业务错误/坏 JSON 判失败并降级，空榜判成功不降级。
3. 默认权重全 1、权重重复随机选；部分配置时未配置按 1；PLATYPUS_PRIORITY 空字符串不报错。
4. 取消 title 删 HTML 标签正则，<T>、vector<int> 原文匹配。
P2-1、P2-4、P3 本次明确不修，不要当缺陷报（可提一句仍存在）。

## 复核要做

1. 读修复报告与代码 diff 相关文件，核对声称与代码一致。
2. 自己跑 typecheck、lint、build、自动化测试（声称 16/16）。
3. 用真实 key 实测：--provider all --after <今天>（brave 应跳过、其余成功）、
   不指定 provider（默认权重全 1 随机选一家成功）、--provider all 正常融合一次、
   单渠道专属参数一次、旧命令 search exa --query 一次。
4. 构造验证：200 业务错误降级（可用 mock/本地测试）、title_contains 尖括号匹配。
5. 结论：四处是否真修好、还有没有新问题、能不能发布。
