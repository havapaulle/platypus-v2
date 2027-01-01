<!--
doc-meta
类别: 上游文档 / 历史渠道API文档
原始路径: git 42ee070^:references/provider/parallel/advanced.md（原仓库路径，2026-12-27 随 42ee070 删除）
日期: 2026-12-25
方案相关性: 方案1 前身（TS 基线渠道专属参数文档；现行版本文档见各代码分支）
备注: 历史归档（来自 42ee070^）；正文未改动
-->
# Parallel Search v1 API

官方文档:
- https://docs.parallel.ai/api-reference/search/web.md
- https://docs.parallel.ai/search/advanced-search-settings.md
- https://docs.parallel.ai/resources/source-policy.md

- 端点: `POST https://api.parallel.ai/v1/search`
- 鉴权: `x-api-key: <PLATYPUS_PARALLEL_API_KEY>`
- 返回结构: `{ search_id, results: [{ url, title, publish_date, excerpts[] }], warnings, usage }`
- 错误处理: 非 200 不读取错误正文; 200 且 `type: "error"` 判为 `upstream_error`.
- 计费风险: 绑卡账户超额直接扣费; 默认锁 `fast` 档控费，升级档位仅限单家模式显式指定。
