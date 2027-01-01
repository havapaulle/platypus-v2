# Platypus Rust 实现说明（rust_v2 / 方案2）

`rust/` 目录是 Platypus 当前分支（`rust_v2`，方案2：最小集 + DTO 对齐文档 + extra CLI 转 JSON）的**运行时实现**。Cargo 包名为 `platypus`（bin + lib），构建产物为单个可执行文件 `platypus`。

> 仓库根目录的 `source-code/` 与 `scripts/platypus.js` 是遗留 TypeScript 源码/产物，不参与本目录构建，也不是运行时；见 [../source-code/README.md](../source-code/README.md)。

## 目录结构

```
rust/
├── Cargo.toml / Cargo.lock      # 依赖、release 配置（lto、codegen-units=1、opt-level="z"、strip）
├── src/
│   ├── main.rs                  # CLI 入口（parse_wrapper / help / list / 统一搜索 / 退出码）
│   ├── lib.rs                   # 库导出（ai/config/providers/safe_http/search；CLI_COMMAND="platypus"）
│   ├── config.rs                # --env 解析与配置读取
│   ├── safe_http.rs             # 请求 ID 与敏感文本脱敏、HTTP 错误格式
│   ├── providers/               # 16 个渠道模块（15 注册 + quark 未注册）、registry、helpers、mod
│   ├── search/                  # options/patch/schema/date/filter/fuse/executor/run/origin/types/flags
│   └── ai/                      # clean/openai/links/failure
└── tests/integration.rs         # 13 项集成/单元测试（mock HTTP，无真实上游请求）
```

## 环境与构建

- 工具链：Rust stable（edition 2021）；`Cargo.lock` 已提交，CI 与推荐本地构建均使用 `--locked`。
- TLS：依赖 `reqwest` 的 `rustls-tls`（不依赖系统 OpenSSL）；HTML 解析使用 `scraper`，HTTP 头使用 `http`，JSON 使用 `serde_json`（`preserve_order`）。完整依赖见 `Cargo.toml`。
- 生产构建：

  ```bash
  cd rust
  cargo build --release --locked
  # 产物：rust/target/release/platypus（Windows：platypus.exe）
  ```

- 开发检查（不必生成 release）：

  ```bash
  cd rust
  cargo check --all-targets
  cargo build --locked
  ```

- 说明：`rust/target/` 已被 `.gitignore` 忽略；`.env`/`.env.*` 同样被忽略，切勿提交任何密钥。

## 测试与验收

```bash
cd rust
cargo test --locked
```

- 测试全部位于 `tests/integration.rs`（共 13 项，使用本地 mock HTTP 服务；不需要外网、不需要真实 API Key）：
  1. `registry_and_help_invariants`：注册表 15 家 / 13 家 unified / `quark` 未注册 / Z 档 `zhihu`+`doubao`、`list` 字段、每渠道 L1 帮助含 `doc_file` 与 `required_config`。
  2. `env_parsing_and_language_detection`：`.env` 解析语义（引号、转义、注释、空值）与查询语言判定。
  3. `date_window_and_options_preflight`：闭区间日期、公共参数、`--provider`/`--providers` 预检、域名/站点路径规则。
  4. `strict_patch_and_protected_paths`：`--extra-json` 严格解析、受保护路径与敏感字段拦截、GET 标量限制。
  5. `invisible_unicode_canonical_url_and_bing_ck_decode`：不可见字符清洗、URL 规范化、Bing `/ck/a` 解码。
  6. `secret_redaction_and_ai_link_guard`：脱敏与 AI 新增链接校验。
  7. `end_to_end_fusion_origin_files_failure_and_ai_clean`：多渠道融合、失败落盘、原始响应文件、AI 清洗成功路径（断言 `ai.status=="ok"` 与 `cleaned_snippet`；未覆盖 AI 失败/错误日志分支）。
  8. `p1_p2_regression_unit_checks`：落盘目录属主、AI 链接校验、转义敏感字段脱敏、JSON 转义等回归。
  9. `p2_1_body_timeout_preserves_http_status_200`：读体超时保留已收到的 `http_status=200`。
  10. `p2_2_openai_sse_bare_cr_eof_and_retry`：OpenAI SSE 裸 `\r`、EOF 与重试。
  11. `p2_5_remaining_eight_providers_end_to_end_mock`：其余渠道端到端 mock（日期/域名/护栏/解析）。
  12. `provider_split_and_zhihu_doubao_exclusive_dto_errors`：`--provider` 单渠道与 `--providers` 拆分、Z 档标准字段报错与占位执行错误。
  13. `v2_cli_to_json_generator_and_bool_to_object_merge`：通用 CLI→JSON 生成器、`bool → object` 升级、安全拦截、Exa/Tavily 透传与 Brave/Linkup/Keenable/Perplexity 护栏。
- 发布/合并前以 `cargo test --locked` 全绿为准；另可执行手工冒烟（无需 Key）：

  ```bash
  ./target/release/platypus --help
  ./target/release/platypus list
  ./target/release/platypus --provider exa --help
  ./target/release/platypus --provider exa --search "rust" --limit 1   # 未配置 Key 时输出 ok:false + skipped(not_configured)，退出码 1
  ```

## 运行与使用

```bash
platypus --help
platypus --env .env list
platypus --env .env --provider exa --search "Node.js fetch" --limit 3 \
  --objective "查找官方文档" --contents.highlights.query "global fetch" --contents.highlights.maxCharacters 1500
platypus --env .env --providers exa,you --search "政策" --between 2026-01-01,2026-06-30 --limit 5
platypus --env .env --providers all --search "Node.js fetch" --include_domains nodejs.org --max_per_host 2
platypus --provider parallel_free --search "Node.js fetch" --limit 5
platypus --provider exa --help          # L1 速查（也可写 `platypus --provider exa help`）
```

- `--provider` 仅单渠道，支持任意上游参数直传（通用 CLI→JSON 生成器自动走 `--extra-json` 安全校验管线）与显式 `--extra-json`/`--extra-json-file`（二者互斥）；`--providers` 只接受 13 家 unified 渠道、`alevel`/`blevel`/`clevel`/`all` 与公共交集，不接受上游参数或 `--extra-json`。
- 命令/帮助位置细节：顶层帮助为 `--help`；单渠道帮助要求 `--help`（或 `help`）位于末尾，且包装层截获全局选项后剩余 `provider_args` 恰为 `["--provider", "<id>"]` 或 `["--provider=<id>"]`（全局选项可穿插，如 `--provider exa --env .env --help` 有效）；`list` 必须位于末尾且只接受放在其前的 `--env`。
- 退出码：`ok=true` → 0；仅 `skipped`/`failures`（`ok=false`）→ 输出 JSON 并退出 1；参数/预检错误 → stderr 并退出 1。
- 渠道数量与状态：**15 家已注册**（A 5 / B 6 / C 2 / Z 2），其中 **13 家支持统一 DTO**（A+B+C，可参与 `--providers`），**2 家免 Key**（`parallel_free`、`bing_web`）；Z 档 `zhihu`/`doubao` 为占位适配器（传标准 DTO 字段先预检报错，不传时执行返回 `UNSUPPORTED_REASON`）；`quark` 有源码模块但**未注册**（不在 `list`，`--provider quark` 报未知渠道）。
- 完整参数、渠道矩阵、响应 DTO 与错误语义见 [../SKILL.md](../SKILL.md)、[../detail.md](../detail.md)、[../architecture.md](../architecture.md)；AI 排错见 [../references/ai-troubleshooting.md](../references/ai-troubleshooting.md)。

### 环境变量（摘要）

- 渠道 Key：`PLATYPUS_<PROVIDER>_API_KEY`（商业渠道与 Z 档）；C 档免 Key。
- 上游基址覆写：`PLATYPUS_<PROVIDER>_BASE_URL`（13 家支持统一 DTO 的已注册渠道，A+B+C；Z 档 `zhihu`/`doubao` 占位不支持；未注册代码中的 `quark` 亦有该变量；默认官方地址；仅 http/https、无内联凭据）。
- RRF：`PLATYPUS_RRF_COEFFICIENTS_ZH` / `PLATYPUS_RRF_COEFFICIENTS_EN` / `PLATYPUS_RRF_COEFFICIENTS`（JSON 对象，键为 13 家 unified 渠道名，值为有限正数）。
- 落盘：`PLATYPUS_ORIGIN_RESPONSE_MAX_BYTES`（默认 2 MiB）。
- AI：`PLATYPUS_AI_FORMAT=openai`（必填）、`PLATYPUS_AI_API_KEY`、`PLATYPUS_AI_MODEL`、`PLATYPUS_AI_BASE_URL`、`PLATYPUS_AI_TIMEOUT`、`PLATYPUS_AI_STREAM`（回退 `PLATYPUS_AI_STREAMBLE`）。
- `--env <文件>` 文件键优先于进程环境变量，空值遮蔽环境变量；`TMPDIR` 始终从进程环境读取。

完整表格与行为见 [../detail.md](../detail.md) 第 6 节。

## CI 与发布产物（`.github/workflows/build.yml`）

- **仅手动触发**：`on: workflow_dispatch`（明确禁止 push/pull_request 自动触发）；权限 `contents: read`。
- 5 平台矩阵（`fail-fast: false`）：

  | 目标三元组 | Runner | 运行测试 | 产物名 | 二进制 |
  |---|---|---|---|---|
  | `x86_64-unknown-linux-gnu` | `ubuntu-latest` | 是（`cargo test --locked`） | `platypus-linux-x86_64` | `platypus` |
  | `aarch64-unknown-linux-gnu` | `ubuntu-latest` | 否（安装 `gcc-aarch64-linux-gnu` 交叉链接） | `platypus-linux-aarch64` | `platypus` |
  | `x86_64-apple-darwin` | `macos-15` | 否 | `platypus-macos-x86_64` | `platypus` |
  | `aarch64-apple-darwin` | `macos-15` | 是（`cargo test --locked`） | `platypus-macos-aarch64` | `platypus` |
  | `x86_64-pc-windows-msvc` | `windows-latest` | 是（`cargo test --locked`） | `platypus-windows-x86_64` | `platypus.exe` |

- 构建命令：`cargo build --release --locked --target <target>`；产物复制到 `dist/<bin_name>` 后通过 `actions/upload-artifact@v4` 上传（`if-no-files-found: error`）。
- Release 配置：`lto = true`、`codegen-units = 1`、`opt-level = "z"`、`strip = true`（见 `Cargo.toml` `[profile.release]`）。

## 文档资产与维护注意

- **L1**：`platypus --provider <渠道> --help`（`search/schema.rs::format_provider_help`，运行时由描述符生成）。
- **L2**：`../references/provider-cli/<渠道>.yaml` 共 16 份（15 注册 + `quark`），字段含 `standard_dto_flags` 与 `provider_flags`；人工索引在 `../references/providers.md`。
- **生成器**：`../scripts/gen-provider-docs.py`（Python 3 标准库）——**联网**抓取 9 家 OpenAPI（exa、keenable、perplexity、parallel、brave、tavily、you、tinyfish、linkup）+ 7 家手工字典（epochal、anysearch、parallel_free、bing_web、quark、zhihu、doubao）；**只覆盖写 YAML**，不更新 `providers.md`、不读取 Rust 描述符，失败以 `sys.exit(1)` 退出且可能留下部分文件；手工修改的 YAML 会被覆盖。运行方式（按需，需网络）：

  ```bash
  python3 scripts/gen-provider-docs.py
  ```

- 已知维护注意：
  - `quark` 有 `src/providers/quark.rs` 与 `quark.yaml`，但未加入 `registry.rs::all_descriptors()`；`list` 只有 15 家。
  - `zhihu`/`doubao` 为 Z 档占位适配器，两份 YAML 为空占位且带通用 `cli_usage` 文案。
  - 生成器仅按 OpenAPI 的 `deprecated: true` 过滤，按 `description` 文本标注的 Deprecated 字段仍会出现在 YAML（如 `exa.yaml`）；`tinyfish.yaml` 的 `endpoint` 与 Rust 默认基址不一致（`https://agent.tinyfish.ai/v1/search` vs `https://api.search.tinyfish.ai/`）。
  - `tavily` 的 `default_params_hint` 含 `topic=general`，但 `plan()` 只写入 `search_depth=basic`；`bing_web` 描述中仍提到旧实现 `parse5`（Rust 实际用 `scraper`）；`Cargo.toml` 的 `description` 仍含“Rust LTS”字样。修改这些文案/Cargo 元数据时请同步更新文档。
  - 每个渠道文件中 `static OPTIONS: &[OptionSpec] = &[];`，参数统一走通用 CLI→JSON 生成器；`search/schema.rs` 的 `OptionSpec` 解码分支仅保留给未来显式注册项使用。
