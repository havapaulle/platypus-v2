<!--
doc-meta
类别: 上游文档 / 历史渠道API文档
原始路径: git 42ee070^:references/provider/anysearch/advanced.md（原仓库路径，2026-12-27 随 42ee070 删除）
日期: 2026-12-25
方案相关性: 方案1 前身（TS 基线渠道专属参数文档；现行版本文档见各代码分支）
备注: 历史归档（来自 42ee070^）；正文未改动
-->
# AnySearch Search API

官方文档: https://www.anysearch.com/docs/api-endpoints/v1-search
能力目录文档: https://www.anysearch.com/docs/api-endpoints/v1-sub-domains

## 请求与能力边界

支持 query, max_results, tag, zone, language, params 和 format. query 必填, max_results 范围 1-10, zone 为 cn/intl, format 为 json/markdown, params 必须为 JSON 对象. adapter 拒绝未知字段, 未指定可选字段时不补默认值.

通用搜索只需 query. 指定垂直能力时, 先通过用户提供的能力目录入口 `/docs/api-endpoints/v1-sub-domains` 或能力发现响应获得完整 tag 与参数定义, 再提交搜索. CLI 仅检查 tag 的两段格式, 不保证该 tag 当前合法, 不推断参数枚举、默认值或场景条件.

params 表示所选能力的专用参数. required=false 仍可能在 description 指定的场景下必填; summary-only、上游专用和 future filter 说明需保留, 不能将未来过滤能力作为当前支持能力.

## 响应

成功响应的 code 为 0, data.results 为结果数组, metadata 包含返回数量和搜索耗时. title 可为空字符串; snippet 和 content 不可用时可以省略. `format=markdown` 改变 `data.results[].content`, 外层仍为 JSON. v2 统一入口会将 `data.results` 归一化为统一 JSON v2 结构（`results[]` 含 `url`/`title`/`snippet`/`published_at`），不再输出原始未归一化 JSON；`params` 未声明为专属 CLI 参数，仅在确有需要时通过单渠道受限补丁 `--extra-json` / `--extra-json-file` 传入（禁止覆盖公共交集或传输/鉴权字段）.

公开路径包括 `data.results[].title`, `data.results[].url`, 可选的 snippet/content, `data.metadata.total_results` 和 `data.metadata.search_time_ms`. request_id 用于请求追踪.

## 错误与凭据保护

HTTP 400 为请求或字段错误, 401 为鉴权无效, 402 为额度耗尽, 403 为权限或账号限制, 415 为 Content-Type 错误, 429 为限流, 502 为搜索服务不可用或响应无效. error_code 是否存在以实际响应为准.

HTTP 402 的 message 可能包含完整 username、password 和 api_key. 所有 HTTP 非成功响应均不读取正文, 只输出 HTTP 状态与 X-Request-ID. HTTP 200 业务错误、JSON 解析失败或响应读取失败同样不输出原始正文; request_id 可从已解析响应的同名字符串字段补齐. 不将错误正文写入日志或诊断文件, 不交给 AI, 不自动重试或使用生成的凭据.

客户端要求显式配置 PLATYPUS_ANYSEARCH_API_KEY. 超时和取消信号沿用 provider 调度层, 默认 30 秒, 可由 `--provider-timeout` 覆盖. 正常响应才可进入全局 `--sanitized_by_ai` 清洗, 使用独立的 OpenAI 配置.

本轮真实凭据测试通过通用搜索及 OpenAI 清洗. 通用请求验证 max_results=1, zone=intl, language=en 和 format=markdown, 并返回 Node.js 官方文档. 参数和鉴权 Header 格式另做本地检查, 未使用 Mock. 垂直能力未调用, 真实服务未触发 HTTP 402 等全部错误状态, 不将这些分支写成已经实际验证.
