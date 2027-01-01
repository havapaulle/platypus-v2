<!--
doc-meta
类别: 上游文档 / 历史渠道API文档
原始路径: git 42ee070^:references/provider/linkup/advanced.md（原仓库路径，2026-12-27 随 42ee070 删除）
日期: 2026-12-25
方案相关性: 方案1 前身（TS 基线渠道专属参数文档；现行版本文档见各代码分支）
备注: 历史归档（来自 42ee070^）；正文未改动
-->
# Linkup Search API

官方文档:
- https://docs.linkup.so/pages/documentation/endpoints/search/reference.md
- https://docs.linkup.so/pages/documentation/endpoints/search/overview.md

- 端点: `POST https://api.linkup.so/v1/search`
- 鉴权: `Authorization: Bearer <PLATYPUS_LINKUP_API_KEY>`
- 返回结构 (`searchResults`): `{ results: [{ name, url, content, publishedAt?, favicon, type }] }` (标题字段为 `name`, 正文摘录为 `content`).
- 错误处理: 非 200 不读取错误正文; 200 显式 `error` 判为 `upstream_error`.
- 备选定位与限制: 排序偶有内容农场与中文覆盖不足; `fromDate` 须严格早于 `toDate` 且晚于 `1970-01-01`.
