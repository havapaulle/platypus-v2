# Platypus 渠道文档与 DTO 对齐参数 YAML 索引

- 查看各渠道实时分档与配置状态：`platypus [--env .env] list`
- 查看单渠道 L1 参数速查与完整参数用法：`platypus --provider <渠道> --help`（或 `platypus --provider <渠道> help`）
- 离线从官方 OpenAPI 刷新全部 DTO 对齐 YAML：`python3 scripts/gen-provider-docs.py`

> **v2 通用 CLI 参数转 JSON 机制**：单渠道模式下，任何未在标准 DTO 中声明的 `--foo val` / `--a.b.c val` 参数都会自动推断类型、展开嵌套路径并打包走 `--extra-json` 安全校验管线（与手写 `--extra-json` 等价且互斥）。如需查阅某渠道全部上游参数，直接读取下表对应的 `references/provider-cli/<渠道>.yaml`（已将受保护字段改写为标准 DTO 标志对齐说明）。

| 渠道 | 档位 | DTO 对齐 YAML（L2 完整参数） | 官方文档 / OpenAPI URL |
|---|---|---|---|
| `exa` | A | [exa.yaml](provider-cli/exa.yaml) | https://api.exa.ai/openapi.json ; https://exa.ai/docs/reference/search.md |
| `keenable` | A | [keenable.yaml](provider-cli/keenable.yaml) | https://api.keenable.ai/openapi.json ; https://docs.keenable.ai/api-reference/search.md |
| `perplexity` | A | [perplexity.yaml](provider-cli/perplexity.yaml) | https://docs.perplexity.ai/openapi.json ; https://docs.perplexity.ai/api-reference/search-post.md |
| `epochal` | A | [epochal.yaml](provider-cli/epochal.yaml) | https://docs.epochal.com/reference/search.md |
| `parallel` | A | [parallel.yaml](provider-cli/parallel.yaml) | https://docs.parallel.ai/public-openapi.json ; https://docs.parallel.ai/api-reference/search/web.md |
| `brave` | B | [brave.yaml](provider-cli/brave.yaml) | https://api-dashboard.search.brave.com/openapi.json |
| `tavily` | B | [tavily.yaml](provider-cli/tavily.yaml) | https://docs.tavily.com/documentation/api-reference/openapi.json |
| `you` | B | [you.yaml](provider-cli/you.yaml) | https://you.com/docs/openapi/web-search.json ; https://you.com/docs/guides/search.md |
| `anysearch` | B | [anysearch.yaml](provider-cli/anysearch.yaml) | https://www.anysearch.com/docs/api-endpoints/v1-search ; https://www.anysearch.com/docs/api-endpoints/v1-sub-domains |
| `tinyfish` | B | [tinyfish.yaml](provider-cli/tinyfish.yaml) | https://agent.tinyfish.ai/v1/openapi/search ; https://docs.tinyfish.ai/tinysearch/api/search.md |
| `linkup` | B | [linkup.yaml](provider-cli/linkup.yaml) | https://api.linkup.so/v1/openapi.json ; https://docs.linkup.so/pages/documentation/endpoints/search/reference.md |
| `parallel_free` | C | [parallel_free.yaml](provider-cli/parallel_free.yaml) | https://docs.parallel.ai/（托管 MCP `https://mcp.parallel.ai/mcp`） |
| `bing_web` | C | [bing_web.yaml](provider-cli/bing_web.yaml) | 无公开 API 文档（直连 `https://www.bing.com/search`） |
| `quark` | C | [quark.yaml](provider-cli/quark.yaml) | 无公开 API 文档（直连 `https://quark.sm.cn/s`，Rust 注册表默认未启用） |
| `zhihu` | Z | [zhihu.yaml](provider-cli/zhihu.yaml) | 专属参数特殊渠道（不支持统一 DTO） |
| `doubao` | Z | [doubao.yaml](provider-cli/doubao.yaml) | 专属参数特殊渠道（不支持统一 DTO） |
