<!--
doc-meta
类别: 上游文档 / 历史渠道API文档
原始路径: git 42ee070^:references/provider/you/advanced.md（原仓库路径，2026-12-27 随 42ee070 删除）
日期: 2026-12-25
方案相关性: 方案1 前身（TS 基线渠道专属参数文档；现行版本文档见各代码分支）
备注: 历史归档（来自 42ee070^）；正文未改动
-->
# You.com Web Search API

官方文档:
- https://you.com/docs/guides/search.md
- https://you.com/docs/guides/search/request-controls.md

- 端点: `POST https://ydc-index.io/v1/search`
- 鉴权: `X-API-Key: <PLATYPUS_YOU_API_KEY>`
- 返回结构: `{ results: { web: [{ url, title, description, snippets[], contents: { highlights[] }, page_age }] }, metadata }`
- 错误处理: 假凭据可能返回 HTTP 403; 非 200 不读取错误正文.
- 限制: `include_domains` 与 `exclude_domains` 互斥; 赠金有时效限制; 须保留来源链接归因.
