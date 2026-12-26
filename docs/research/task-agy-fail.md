# 任务：失败信息透传增强（agy 写代码）

项目 ~/workspace/platypus，代码 source-code/src/。背景：report-agy-review.md、report-astra-fix.md（~/workspace/platypus-analysis/）。
真实 key 在 ~/workspace/platypus/.env：只能通过 CLI --env .env 使用，报告/输出不许出现 key 值，anysearch 错误正文绝不输出。

## Zen 的要求

在接口封装 fail：渠道失败时由 adapter 判断是否失败（延续现有适配器返回成功标志的设计），
如果失败，把**失败的平台和原因透传返回**给调用方，不要吞掉、不要只给一个笼统错误。

具体：
1. 统一响应里有明确的失败信息结构（如 failures: [{ provider, reason, ... }] 或等价设计，你定并文档化）：
   每个失败渠道一条，含平台名和失败原因（安全摘要：HTTP 状态/错误类型/上游消息的安全部分；
   不含 key、不含 anysearch 错误正文、不含请求头）。
2. 三种模式都透传：
   - 并发融合：部分失败时 results 照常返回，failures 列出失败家；全部失败时 failures 列全、退出码非零。
   - 优先级降级：降级过程中失败的家也要出现在 failures 里，最终成功家正常返回。
   - 单渠道：失败时 failures 含该家及原因，退出码非零。
3. skipped（如 brave 日期越界跳过、未配置 key）与 failed 区分清楚，原因同样透传。
4. 更新 references 文档说明响应形态；补自动化测试覆盖失败透传（mock 失败、部分失败、全部失败、降级失败记录）。
5. typecheck、lint、build、测试全过，重建 scripts/platypus.js；旧命令 search <provider> --query 行为不变。

报告写 ~/workspace/platypus-analysis/report-agy-fail.md：plain language、改了哪、响应形态示例（脱敏）、验证证据。
