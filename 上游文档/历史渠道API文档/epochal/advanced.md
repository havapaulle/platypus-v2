<!--
doc-meta
类别: 上游文档 / 历史渠道API文档
原始路径: git 42ee070^:references/provider/epochal/advanced.md（原仓库路径，2026-12-27 随 42ee070 删除）
日期: 2026-12-25
方案相关性: 方案1 前身（TS 基线渠道专属参数文档；现行版本文档见各代码分支）
备注: 历史归档（来自 42ee070^）；正文未改动
-->
# Epochal Live Search API

官方文档: https://docs.epochal.com/

- 端点: `POST https://api.epochal.com/v1/search`
- 鉴权: `x-api-key: <PLATYPUS_EPOCHAL_API_KEY>`
- 返回结构: `{ request_id, results: [{ title, url, snippet, published_at, domain, language, entity }], entities }`
- 错误处理: 非 200 时不读取或转发上游错误正文, 仅保留 HTTP 状态码与 `X-Request-Id`.
- 已知限制: 首次冷连接可能较慢; 极少数 PDF 标题可能取到页眉; 额度与超额计费以账户控制台为准.
