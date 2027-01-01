<!--
doc-meta
类别: 上游文档 / 历史渠道API文档
原始路径: git 42ee070^:references/provider/perplexity/advanced.md（原仓库路径，2026-12-27 随 42ee070 删除）
日期: 2026-12-25
方案相关性: 方案1 前身（TS 基线渠道专属参数文档；现行版本文档见各代码分支）
备注: 历史归档（来自 42ee070^）；正文未改动
-->
# Perplexity Search API

官方文档: https://docs.perplexity.ai/api-reference/search-post.md
文档索引: https://docs.perplexity.ai/llms.txt

固定端点为 `POST https://api.perplexity.ai/search`, 请求头 `Content-Type: application/json` 和 `Authorization: Bearer <PLATYPUS_PERPLEXITY_API_KEY>`. 这是 Search API, 直接调用, 不经过 OpenRouter; 与 Agent API 是不同接口, 响应结构不同, 本渠道不接入 Agent API.

## 请求

`query` 必填, 其余字段可选, 未指定的字段不补默认值, 由上游使用其默认值 (`max_results` 默认 10, `search_type` 默认 `web`). 单渠道 CLI 专属选项使用上游字段名（如 `--search_type`、`--country`）; 数组参数如 `--search_language_filter` 使用重复传参.

客户端校验: `max_results` 为 1-50 整数, 且大于 20 时必须 `search_type=people`; `search_type` 限 `web`/`fast`/`people`; `country` 为 2 位字母; `search_language_filter` 每项为 2 位语言代码, 最多 20 项; `search_domain_filter` 每项不超过 253 字符, 最多 20 项; 四个日期过滤为 MM/DD/YYYY 字符串; `search_recency_filter` 限 `hour`/`day`/`week`/`month`/`year`.

## 响应与错误

成功响应为 `results[]` 数组, 每条含 `title`, `url`, `snippet`, 可选 `date` 和 `last_updated`; 顶层含 `id` 和可选 `server_time`. v2 统一入口将其归一化为统一 JSON v2 结构.

HTTP 非 200（含 422 校验错误）在 v2 统一入口直接丢弃响应正文，仅记录脱敏状态与 `request_id`. 上游不自动重试, 超时沿用 provider 调度层, 默认 30 秒, 可由 `--provider-timeout` 覆盖.

本轮真实凭据验证覆盖 `web` 搜索与 `search_recency_filter`; `people`, `fast`, 域名过滤和 422 分支未实际触发, 不写成已经验证.
