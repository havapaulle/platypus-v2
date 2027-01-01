# Platypus 渠道文档与 DTO 对齐参数 YAML 索引（rust_v2 / 方案2）

> 本文件是**人工维护**的渠道索引；L2 YAML 由 `scripts/gen-provider-docs.py` 生成，脚本**不会**更新本文件，修改渠道后需手动同步下表。

## 使用方式

- 查看各渠道实时分档、是否支持统一 DTO 与配置状态：`platypus [--env .env] list`（15 家已注册；`configured` 仅检查配置非空，不检查上游连通性）。
- 查看单渠道 **L1 参数速查**（分档、环境变量、默认 RRF/传输/日期支持、适配器默认参数、常用上游参数、受保护路径、DTO 映射与 L2 路径）：`platypus --provider <渠道> --help`（`--help` 须在末尾，全局选项可穿插；也可写 `platypus --provider <渠道> help`）。
- 阅读某渠道完整上游参数：打开下表对应的 `references/provider-cli/<渠道>.yaml`（**L2 文档**）。
- 重新生成 L2 YAML：`python3 scripts/gen-provider-docs.py`。该脚本会**联网**抓取 9 家 OpenAPI（exa、keenable、perplexity、parallel、brave、tavily、you、tinyfish、linkup）并叠加 7 家手工字典（epochal、anysearch、parallel_free、bing_web、quark、zhihu、doubao），**只覆盖写 `references/provider-cli/*.yaml`**，不更新本文件、也不读取 Rust 描述符；任一抓取失败会以非零退出码终止并可能留下半套文件，手工修改过的 YAML 也会被覆盖。

> **v2 通用 CLI 参数转 JSON 机制**：单渠道模式下，任何标准 DTO 之外的 `--foo val` / `--a.b.c val` 参数都会由 `cli_args_to_json()` 自动推断类型（bool / int / float / null / JSON 数组或对象 / string，无值开关为 `true`）、展开点号嵌套路径、把重复标志聚合为数组，然后进入与 `--extra-json` 相同的安全校验管线（拦截受保护路径与敏感字段、64 KiB、嵌套 16 层；GET 渠道仅顶层标量），与手写 `--extra-json` 等价且互斥。上游字段中已由标准 DTO 接管的受保护字段（`query`、`numResults`、`max_results` 等）请改用标准标志；L2 YAML 的 `standard_dto_flags` 列出了这些标准标志，`# Upstream fields rewritten ...` 注释与 `--provider <渠道> --help` 的“DTO 字段对齐映射”说明哪些上游字段被改写为标准标志。
>
> 如需强制字符串类型（如 `"true"`、`"123"`），或需要非标准嵌套/数组组合，请使用 `--extra-json '<JSON对象>'` / `--extra-json-file <路径>`（仅单渠道；与上游参数直传互斥）。多渠道 `--providers` 只接受公共交集与全局控制。

## 渠道索引（16 份 YAML = 15 家已注册 + 1 家未注册）

| 渠道 | 档位 | 注册状态 | DTO 对齐 YAML（L2 完整参数） | 官方文档 / OpenAPI URL |
|---|---|---|---|---|
| `exa` | A | 已注册 | [exa.yaml](provider-cli/exa.yaml) | https://api.exa.ai/openapi.json ; https://exa.ai/docs/reference/search.md |
| `keenable` | A | 已注册 | [keenable.yaml](provider-cli/keenable.yaml) | https://api.keenable.ai/openapi.json ; https://docs.keenable.ai/api-reference/search.md |
| `perplexity` | A | 已注册 | [perplexity.yaml](provider-cli/perplexity.yaml) | https://docs.perplexity.ai/openapi.json ; https://docs.perplexity.ai/api-reference/search-post.md |
| `epochal` | A | 已注册 | [epochal.yaml](provider-cli/epochal.yaml) | https://docs.epochal.com/reference/search.md |
| `parallel` | A | 已注册 | [parallel.yaml](provider-cli/parallel.yaml) | https://docs.parallel.ai/public-openapi.json ; https://docs.parallel.ai/api-reference/search/web.md |
| `brave` | B | 已注册 | [brave.yaml](provider-cli/brave.yaml) | https://api-dashboard.search.brave.com/openapi.json |
| `tavily` | B | 已注册 | [tavily.yaml](provider-cli/tavily.yaml) | https://docs.tavily.com/documentation/api-reference/openapi.json |
| `you` | B | 已注册 | [you.yaml](provider-cli/you.yaml) | https://you.com/docs/openapi/web-search.json ; https://you.com/docs/guides/search.md |
| `anysearch` | B | 已注册 | [anysearch.yaml](provider-cli/anysearch.yaml) | https://www.anysearch.com/docs/api-endpoints/v1-search ; https://www.anysearch.com/docs/api-endpoints/v1-sub-domains |
| `tinyfish` | B | 已注册 | [tinyfish.yaml](provider-cli/tinyfish.yaml) | https://agent.tinyfish.ai/v1/openapi/search ; https://docs.tinyfish.ai/tinysearch/api/search.md |
| `linkup` | B | 已注册 | [linkup.yaml](provider-cli/linkup.yaml) | https://api.linkup.so/v1/openapi.json ; https://docs.linkup.so/pages/documentation/endpoints/search/reference.md |
| `parallel_free` | C | 已注册（免 Key） | [parallel_free.yaml](provider-cli/parallel_free.yaml) | https://docs.parallel.ai/（托管 MCP `https://mcp.parallel.ai/mcp`） |
| `bing_web` | C | 已注册（免 Key） | [bing_web.yaml](provider-cli/bing_web.yaml) | 无公开 API 文档（直连 `https://www.bing.com/search`） |
| `quark` | C | **未注册**（仅源码模块 + YAML，不可调用） | [quark.yaml](provider-cli/quark.yaml) | 无公开 API 文档（源码直连 `https://quark.sm.cn/s`） |
| `zhihu` | Z | 已注册（占位适配器，`supports_unified_dto=false`） | [zhihu.yaml](provider-cli/zhihu.yaml) | 无公开 API 文档；占位：传标准 DTO 字段先预检报错，否则执行期返回“暂未接入主程序统一执行流” |
| `doubao` | Z | 已注册（占位适配器，`supports_unified_dto=false`） | [doubao.yaml](provider-cli/doubao.yaml) | 无公开 API 文档；占位：传标准 DTO 字段先预检报错，否则执行期返回“暂未接入主程序统一执行流” |

说明：

- **已注册 15 家** = A 档 5 + B 档 6 + C 档 2 + Z 档 2；其中 **13 家支持统一 DTO**（A+B+C），可参与 `--providers` 多渠道融合；`--providers all` = 这 13 家，不含 Z 档。
- **`quark`**：`rust/src/providers/quark.rs` 有完整适配器定义，但未加入 `rust/src/providers/registry.rs::all_descriptors()`；`list` 不含它，`--provider quark` 报“未知渠道”，`--provider quark --help` 报“未知网页渠道”。本索引保留其 YAML 仅因生成脚本会产出该文件，**不要把 `quark` 当作可用渠道或免费兜底**。
- **Z 档（`zhihu`/`doubao`）**：`supports_unified_dto=false`，不支持 `--search`/日期/域名等标准 DTO 字段，不可用于 `--providers`；当前为占位适配器：传标准 DTO 字段会先在预检报“渠道 <id> 仅支持渠道专属参数模式，不支持统一搜索 DTO 标准字段（--search / 域名 / 时间等）”，不传标准字段时（含 `--extra-json`/上游标志）在执行期返回“渠道 <id> 仅支持渠道专属参数模式，不支持统一搜索 DTO 模型（关键字/域名/时间等标准字段），暂未接入主程序统一执行流”。两份 YAML 为占位（`standard_dto_flags: []`、`provider_flags: {}`），其中的 `cli_usage` 是生成器写入的通用文案，**不代表 Z 档当前可用**。
- 每份 YAML 字段：`provider`、`endpoint`、`spec_source`、`platypus_defaults`、`cli_usage`、`standard_dto_flags`、`provider_flags`。`provider_flags` 中若标注 `Deprecated` 表示上游文档已废弃该字段（生成器仅过滤 OpenAPI `deprecated: true`，按 description 文本标注的未过滤，如 `exa.yaml` 中多处）。
- 各渠道真实默认参数、受保护路径、日期/域名下推能力与已知差异以 [../detail.md](../detail.md) 第 2、3 节与 `--provider <渠道> --help` 为准；例如 `tinyfish.yaml` 的 `endpoint` 写作 `https://agent.tinyfish.ai/v1/search`，而 Rust 适配器默认基址为 `https://api.search.tinyfish.ai/`。
