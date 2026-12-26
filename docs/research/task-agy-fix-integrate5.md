# 任务：修复审查 P1 两项 + P2-6（agy）

审查报告 `~/workspace/platypus-analysis/report-astra-review-integrate5.md`，按其中建议只修以下三项，其余 P2/P3 用户认为不是问题、不要动。项目 `~/workspace/platypus/`，key 在 .env，绝不出现在代码/文档/报告中。

## P1-1 业务错误正文透传
五家新渠道统一入口 HTTP 200 业务错误时，上游错误消息仍进入 failures[].reason 与 providers.*.reason（降级成功也携带），还可能随 --ai 交给清洗环节。
修法（按审查建议）：五家统一丢弃上游业务错误详情，只留固定类别、HTTP 状态和经校验的追踪 ID；结构错误保留本地生成的固定诊断。补测试：200 业务错误、含/不含 type、部分成功、降级成功，断言完整输出不含正文标记（不只查 kind）。

## P1-2 Epochal 域名部分重叠 400
包含/排除域名部分重叠时 Epochal 返回 HTTP 400 整家不可用（同一条目不能出现在两表）。
修法：Epochal 规划时先移除被排除域完全覆盖的包含项，保留合法父域下的子域排除和本地复核；不可将空白名单退化成全网。补完全互斥、部分重复、父子域用例测试。

## P2-6 旧式 search <provider> 错误处理
五家原生命令直接拼响应头、判断 !response.ok 而非 status !== 200，无效请求 ID 写入 stderr，其他 2xx 继续读正文。
修法：与统一入口共享追踪 ID 校验、状态判断和固定错误输出，明确重定向处理，给原生命令补异常响应测试。

## 验证与报告
- typecheck/lint/全部测试过，重建 scripts/platypus.js
- 真实 key 抽测：Epochal 部分重叠域名场景返回 200；Parallel 请求少而精
- 报告 `~/workspace/platypus-analysis/report-agy-fix-integrate5.md`：三项各改了什么、测试证据。无 key 值。
