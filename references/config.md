# 配置与环境变量

配置项统一使用 `PLATYPUS_` 前缀，通过系统环境变量或显式指定的配置文件提供。`{skill_path}` 是 `SKILL.md` 所在的 skill 根目录；所有调用使用 `node {skill_path}/scripts/platypus.js`，无第三方运行时依赖。

## 配置来源与优先级

CLI 只从两个位置取配置，顺序固定：

1. `--env <文件路径>` 指定的文件，放在命令前。可重复传入，按顺序读取，后文件覆盖前文件同名键。
2. 系统环境变量。

程序不自动查找 `.env`。没有配置文件时省略 `--env`，直接使用系统环境变量；显式指定的文件不存在会报错。文件键优先，只有键完全缺失才回退系统环境变量；文件中 `KEY=` 是空字符串，会遮蔽同名系统环境变量。

## RRF 融合系数（支持按查询语言切分）

优先级模式与 `PLATYPUS_PRIORITY` 已彻底移除（遗留配置完全忽略）。多渠道融合（`fusion`）模式下支持通过环境变量按查询语言局部覆盖 RRF 系数（均为 JSON 对象，键为支持的渠道名、值为正有限数）：

```dotenv
PLATYPUS_RRF_COEFFICIENTS_ZH='{"exa":1.8,"quark":0.9}'
PLATYPUS_RRF_COEFFICIENTS_EN='{"exa":2.0,"brave":1.2}'
PLATYPUS_RRF_COEFFICIENTS='{"exa":1.5,"tavily":1.2}'
```

- **查询语言判断口径**：按查询串中的**非空白 Unicode 码点**计数（`for...of` 遍历，排除所有 Unicode 空白符 `\s`；分母包含汉字、字母、数字、标点、符号及其他语种字符，不含空白）：
  - 中文汉字（`\p{Script=Han}`）占分母 **≥ 51%**（整数比较 `han * 100 >= total * 51`）→ 判为中文（`zh`）；
  - ASCII 英文字母（`[A-Za-z]`）占分母 **≥ 51%**（`latin * 100 >= total * 51`）→ 判为英文（`en`）；
  - 其余情况（纯数字/标点、中英混写双方均不足 51%、其他语种等）→ 判为其他（`other`）。
- **优先级与回退规则**：
  1. 判为 `zh` 且 `PLATYPUS_RRF_COEFFICIENTS_ZH` 非空（非全空白）时，读取 `PLATYPUS_RRF_COEFFICIENTS_ZH` 局部覆盖默认系数；
  2. 判为 `en` 且 `PLATYPUS_RRF_COEFFICIENTS_EN` 非空（非全空白）时，读取 `PLATYPUS_RRF_COEFFICIENTS_EN` 局部覆盖默认系数；
  3. 判为 `other`，或虽判为 `zh`/`en` 但对应专用变量未设置/全空白时，回退至 `PLATYPUS_RRF_COEFFICIENTS`；
  4. 以上均未设置或为空串/空白时，使用默认系数：A 档主力（`exa`/`keenable`/`perplexity`/`epochal`/`parallel`）为 **1.5**，B 档高性价比（`brave`/`tavily` 为 **1.0**、`you` 为 **0.8**、`anysearch`/`tinyfish`/`linkup` 为 **0.5**），C 档免 Key 兜底（`parallel_free` 为 **0.8**、`bing_web`/`quark` 为 **0.5**）。
- **校验与作用域**：仅在多渠道（`fusion`）模式下读取并校验实际生效的环境变量（单渠道 `single` 模式忽略）。键必须是 14 家统一网页渠道的小写名称之一，值为正有限数；非法配置在请求前预检报错。

## 搜索提供商变量（14 家网页渠道，分 A/B/C 三档）

`list` 返回全部 14 家渠道的结构化 JSON 数组（含 `tier`、`free`、`configured`、`platypus_provider_description` 等），仅检查必需变量是否非空（C 档免 Key 渠道默认 `configured: true`），不检测上游连通性。

| Provider | 分档 / 默认系数 | 必需变量 | 可选 BASE_URL 变量 | 默认根地址 | 固定拼接后缀 | 默认请求目标 |
| --- | --- | --- | --- | --- | --- | --- |
| `exa` | A 档 (1.5) | `PLATYPUS_EXA_API_KEY` | `PLATYPUS_EXA_BASE_URL` | `https://api.exa.ai` | `/search` | `POST {base}/search` |
| `keenable` | A 档 (1.5) | `PLATYPUS_KEENABLE_API_KEY` | `PLATYPUS_KEENABLE_BASE_URL` | `https://api.keenable.ai` | `/v1/search` | `POST {base}/v1/search` |
| `perplexity` | A 档 (1.5) | `PLATYPUS_PERPLEXITY_API_KEY` | `PLATYPUS_PERPLEXITY_BASE_URL` | `https://api.perplexity.ai` | `/search` | `POST {base}/search` |
| `epochal` | A 档 (1.5) | `PLATYPUS_EPOCHAL_API_KEY` | `PLATYPUS_EPOCHAL_BASE_URL` | `https://api.epochal.com` | `/v1/search` | `POST {base}/v1/search` |
| `parallel` | A 档 (1.5) | `PLATYPUS_PARALLEL_API_KEY` | `PLATYPUS_PARALLEL_BASE_URL` | `https://api.parallel.ai` | `/v1/search` | `POST {base}/v1/search` |
| `brave` | B 档 (1.0) | `PLATYPUS_BRAVE_API_KEY` | `PLATYPUS_BRAVE_BASE_URL` | `https://api.search.brave.com` | `/res/v1/web/search` | `GET {base}/res/v1/web/search` |
| `tavily` | B 档 (1.0) | `PLATYPUS_TAVILY_API_KEY` | `PLATYPUS_TAVILY_BASE_URL` | `https://api.tavily.com` | `/search` | `POST {base}/search` |
| `you` | B 档 (0.8) | `PLATYPUS_YOU_API_KEY` | `PLATYPUS_YOU_BASE_URL` | `https://ydc-index.io` | `/v1/search` | `POST {base}/v1/search` |
| `anysearch` | B 档 (0.5) | `PLATYPUS_ANYSEARCH_API_KEY` | `PLATYPUS_ANYSEARCH_BASE_URL` | `https://api.anysearch.com` | `/v1/search` | `POST {base}/v1/search` |
| `tinyfish` | B 档 (0.5) | `PLATYPUS_TINYFISH_API_KEY` | `PLATYPUS_TINYFISH_BASE_URL` | `https://api.search.tinyfish.ai` | `/` | `GET {base}/` |
| `linkup` | B 档 (0.5) | `PLATYPUS_LINKUP_API_KEY` | `PLATYPUS_LINKUP_BASE_URL` | `https://api.linkup.so` | `/v1/search` | `POST {base}/v1/search` |
| `parallel_free` | C 档免 Key (0.8) | 无 | `PLATYPUS_PARALLEL_FREE_BASE_URL` | `https://mcp.parallel.ai` | `/mcp` | `POST {base}/mcp` |
| `bing_web` | C 档免 Key (0.5) | 无 | `PLATYPUS_BING_WEB_BASE_URL` | `https://www.bing.com` | `/search` | `GET {base}/search` |
| `quark` | C 档免 Key (0.5) | 无 | `PLATYPUS_QUARK_BASE_URL` | `https://quark.sm.cn` | `/s` | `GET {base}/s` |

- **全渠道 `PLATYPUS_<PROVIDER>_BASE_URL` 统一规范**（无状态多 Key / 限流 / 熔断请通过外部网关转发，程序内不做多 Key 状态管理）：
  - 语义为**服务根地址（前缀）**：程序自动去除末尾斜杠 `/` 后追加上表对应的固定路径后缀（例如 `PLATYPUS_KEENABLE_BASE_URL=https://gw.example.com/keenable` → `https://gw.example.com/keenable/v1/search`；`PLATYPUS_TINYFISH_BASE_URL=https://gw.example.com/tinyfish` → `https://gw.example.com/tinyfish/?query=...`）。切勿重复写固定后缀，否则会拼出重复路径（如 `/v1/v1/search`）。
  - 留空或未设置时回退到对应官方默认根地址。
  - **严格校验**：仅允许 `http://` 或 `https://` 协议；**拒绝**包含内联凭据（`user:pass@host`）的 URL；非法 URL 在发包前报错（`request_error`，零请求，不回显原始输入值）。
  - 仅由环境变量或 `--env` 注入，不接受 CLI 参数或 `--extra-json` 覆写。
- 统一网页搜索每家至多请求一次（不重试），非 200 响应体直接丢弃不读取，错误摘要严格脱敏。`--provider-timeout <秒>` 默认 30 秒。

## AI 清洗变量

仅启用 `--sanitized_by_ai` 才读取并校验这些变量。只支持 OpenAI 兼容 Chat Completions 接口。

| 变量 | 必需 | 作用与默认值 |
| --- | --- | --- |
| `PLATYPUS_AI_FORMAT` | 是 | 只能为 `openai` |
| `PLATYPUS_AI_API_KEY` | 是 | 独立的 AI 服务密钥，绝不写入错误日志 |
| `PLATYPUS_AI_MODEL` | 是 | AI 清洗模型名，无默认值 |
| `PLATYPUS_AI_BASE_URL` | 否 | 默认 `https://api.openai.com/v1`；自定义地址将最后一段路径替换为 `v1` 后追加 `/chat/completions` |
| `PLATYPUS_AI_TIMEOUT` | 否 | AI 清洗整体超时秒数，默认 `120`，正整数 |
| `PLATYPUS_AI_STREAMBLE` | 否 | 保留此拼写；仅字符串 `true` 启用 SSE 流式聚合 |

## 移出主程序的渠道

知乎、豆包已从 Platypus 主程序拆出并独立交付，不在主程序 `list`、`--provider`、`all` 或 `--env` 配置范围内；其独立客户端自行读取各自进程环境变量，详见独立工具目录文档。
