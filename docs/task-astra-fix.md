# 任务六：修复 agy 复核的 P1×2 + P2-2/P2-3（写代码）

你是实现者，在 ~/workspace/platypus 项目里修代码。先读复核报告
~/workspace/platypus-analysis/report-agy-review.md（问题细节与文件位置都在里面）和实现报告 report-astra-impl.md。
.env 在 ~/workspace/platypus/.env：只能通过 CLI --env .env 使用，禁止打印/复制 key 值，报告不含 key，
anysearch 错误正文绝不输出。

## Zen 定的修复方案（准绳，只修这四处，不要顺手改别的）

1. **并发模式一家失败不影响另一家**（P1-2）：--provider all 单边日期超 brave 哨兵范围时，
   只跳过/标记 brave 一家失败，其余五家照常并发返回。规划阶段的单家错误不能整批拒绝；
   未配置 key 的家同样只算该家 skipped/failed。
2. **成功/失败判断下推到适配器层**（P1-1 的架构修法）：每个适配器的方法返回是否成功
   （如 { ok: boolean, ... } 或等价结构），聚合层只根据适配器返回的成功标志判断，
   不再自己看 http_status。HTTP 200 但业务错误/坏 JSON 由适配器判失败；
   空结果榜是成功（不触发优先级降级）。优先级降级与并发部分失败都用这个标志。
3. **默认权重全改 1，权重重复时随机选一个**（修 P2-3）：优先级默认权重全部为 1；
   权重相同时随机挑选（降级顺序也在同权重组内随机）。用户配置了部分权重时，
   未配置的按 1 算，不再被默认 6..1 盖过。PLATYPUS_PRIORITY 空字符串按未配置处理、不报错。
4. **取消 title 的 HTML 标签正则**（修 P2-2）：display() 里删标签的正则去掉，
   允许标题含 <T>、vector<int> 这类尖括号文本，--title_contains 按原文匹配（大小写/空白规则保留）。

P2-1（allowPrivateDomains）、P2-4（数字字符串透传）、P3 本次不修。

## 验证

- 复现并验证两个 P1 已修：mock 或构造 200 业务错误时优先级模式能降级；
  --provider all --after <今天或未来日期> 时其余五家正常返回、brave 标记失败/跳过。
- 默认权重全 1 时不指定 provider 能随机选中一家并成功；配置部分权重时高权重优先。
- --title_contains 含尖括号的词不被误删（可用本地测试构造）。
- typecheck、lint、build、已有自动化测试全过，补上这四处的回归测试。
- 旧命令 search <provider> --query 回归不变。

## 报告

写 ~/workspace/platypus-analysis/report-astra-fix.md：每处怎么修的、改动文件、验证证据。plain language，不复述 key。
