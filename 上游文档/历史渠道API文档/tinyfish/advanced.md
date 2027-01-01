<!--
doc-meta
类别: 上游文档 / 历史渠道API文档
原始路径: git 42ee070^:references/provider/tinyfish/advanced.md（原仓库路径，2026-12-27 随 42ee070 删除）
日期: 2026-12-25
方案相关性: 方案1 前身（TS 基线渠道专属参数文档；现行版本文档见各代码分支）
备注: 历史归档（来自 42ee070^）；正文未改动
-->
# TinyFish TinySearch API

官方文档:
- https://docs.tinyfish.ai/tinysearch/api/search.md
- https://docs.tinyfish.ai/tinysearch/how-to/date-window.md

- 端点: `GET https://api.search.tinyfish.ai/` (不追加 `/search`)
- 鉴权: `X-API-Key: <PLATYPUS_TINYFISH_API_KEY>`
- 返回结构: `{ query, total_results, page, results: [{ position, site_name, title, url, snippet, date }] }`
- 错误处理: 非 200 不读取错误正文; 仅保留 HTTP 状态码与 `X-Request-Id`.
- 备选定位与限制: 摘要较短, 延迟偏高; 无原生条数参数; 条款含竞品用途限制, 勿送敏感查询.
