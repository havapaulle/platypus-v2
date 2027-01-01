# Platypus Rust 版（`rust/`）

本目录是 Platypus 统一多渠道网页搜索 CLI 的 Rust 实现（`rust` 分支，方案1 的 Rust 版）。包名 `platypus`，版本 `2.0.0`，edition 2021，同时提供二进制 `platypus`（`src/main.rs`）与库 `platypus`（`src/lib.rs`）。

相关文档：[../SKILL.md](../SKILL.md)（Agent 使用入口）、[../detail.md](../detail.md)（决策金标准与渠道矩阵）、[../architecture.md](../architecture.md)（全链路架构）、[../references/providers.md](../references/providers.md)、[../references/ai-troubleshooting.md](../references/ai-troubleshooting.md)。

## 1. 工具链与构建

要求本机具备稳定版 Rust 工具链（CI 使用 `dtolnay/rust-toolchain@stable`）与 Cargo；依赖已锁定在 `Cargo.lock`，命令统一带 `--locked`。仓库不附带预编译产物，需在本机或 CI 构建。

在 `rust/` 目录执行：

```bash
cargo build --release --locked
cargo test --locked
```

- Release 产物：`rust/target/release/platypus`（Windows 为 `platypus.exe`）。
- `Cargo.toml` 的 `[profile.release]`：`lto = true`、`codegen-units = 1`、`opt-level = "z"`、`strip = true`。
- 运行示例：

```bash
./target/release/platypus --help
./target/release/platypus --env ../.env list
./target/release/platypus --provider exa --search "Node.js 22 fetch" --limit 3
./target/release/platypus --providers exa,tavily --search "政策" --between 2026-01-01,2026-12-31
./target/release/platypus --provider exa --help
```

也可用 `cargo run --release -- --provider parallel_free --search "rust"`。

### 主要依赖（`Cargo.toml`）

| 依赖 | 用途 |
|---|---|
| `reqwest`（`rustls-tls`、`json`、`stream`、`gzip`、`brotli`、`deflate`，无默认特性） | HTTP 客户端；纯 Rust TLS，无 OpenSSL 系统依赖；运行时 `redirect(Policy::none())` 禁止重定向 |
| `tokio`（`rt-multi-thread`、`macros`、`time`、`fs`、`net`、`sync`、`io-util`） | 异步运行时、并发执行、超时、文件落盘 |
| `serde` / `serde_json`（`preserve_order`） | DTO 序列化与严格 JSON 处理 |
| `http` / `url` | 请求头与 WHATWG URL 解析（IDNA、规范化） |
| `scraper`（html5ever） | `bing_web` 与未注册 `quark` 的 HTML 解析 |
| `pulldown-cmark` / `html-escape` | AI 链接守卫的 Markdown 解析、HTML 实体解码与 `display()` |
| `unicode-normalization` / `regex` / `chrono` / `base64` / `uuid` / `rand` / `futures-util` / `async-trait` | NFC、模式匹配、日期运算、Bing `/ck/a` 解码、落盘 UUID、重试抖动、并发与适配器 trait |
| `libc`（仅 `cfg(unix)`） | 落盘目录属主 UID 校验（`geteuid`） |

## 2. 目录结构

```
rust/
├── Cargo.toml / Cargo.lock
├── src/
│   ├── main.rs            # CLI 包装解析、help/provider-help/list 路由、退出码
│   ├── lib.rs             # 模块导出与 CLI_COMMAND = "platypus"
│   ├── config.rs          # .env 解析（对齐 Node util.parseEnv）与 --env 加载
│   ├── safe_http.rs       # request_id 校验、密钥脱敏、HTTP 错误摘要
│   ├── ai/                # AI 清洗：clean.rs / openai.rs / links.rs / failure.rs / mod.rs
│   ├── providers/         # registry.rs / mod.rs / helpers.rs + 15 家已注册适配器 + quark.rs（未注册）
│   └── search/            # options.rs / schema.rs / patch.rs / date.rs / filter.rs /
│                          # executor.rs / fuse.rs / origin.rs / run.rs / types.rs / flags.rs
└── tests/
    └── integration.rs     # 12 个集成测试函数（7 个 #[test] + 5 个 #[tokio::test]）
```

共 40 个 `src/**/*.rs` 源文件 + 1 个集成测试文件（约 1.26 万行，含测试）。

## 3. 测试覆盖（`rust/tests/integration.rs`）

运行：`cargo test --locked`（在 `rust/` 目录）。共 12 个测试函数：

| 测试函数 | 类型 | 覆盖点 |
|---|---|---|
| `registry_and_help_invariants` | `#[test]` | `validate_registry()`；注册 15 家、unified 13 家、`quark` 未注册、`zhihu`/`doubao` 为 Z 档；A/B/C/Z 合计 15；每渠道帮助含渠道名/环境变量/全部选项；`list` 15 项、免费且已配置 2 项、`supports_unified_dto` 计数 13 |
| `env_parsing_and_language_detection` | `#[test]` | `.env` 解析（`export`、双引号转义、空值、单引号内 `#`、未加引号行内 `#` 截断）；`detect_query_language` 中文/英文/其它判定 |
| `date_window_and_options_preflight` | `#[test]` | `valid_day`/`shift_day`/日期窗互斥；缺失渠道、`--provider exa,exa`、`--providers exa,exa`、多渠道带专属参数、单渠道专属参数+补丁互斥；`clevel` 展开 2 家；中文 RRF 覆盖；`quark` 在 `--provider` 与 RRF 系数配置中均被拒绝；`--snippet_max_chars`/`--max_per_host` 上界与 `0` 拒绝；空 `--provider` 返回多行提示 |
| `strict_patch_and_protected_paths` | `#[test]` | `--extra-json` 严格解析：重复键、尾随内容、非对象根、`__proto__`、点号键、鉴权字段、`api_key`、超 16 层嵌套均拒绝；受保护路径禁覆盖，允许同对象其他键合并 |
| `invisible_unicode_canonical_url_and_bing_ck_decode` | `#[test]` | 不可见字符清洗（保留 ZWJ/ZWNJ/LRM/RLM/VS16）；`truncate_snippet`；`canonical_url` 去跟踪参数并排序、`format_display_url` 去协议；Bing `/ck/a` 严格 Base64URL+UTF-8 解码与非法输入 |
| `secret_redaction_and_ai_link_guard` | `#[test]` | `sanitize_secret_text` 脱敏密钥与 Bearer；AI 链接守卫接受等价 Markdown/HTML/URL 写法并拦截新增 `<a href>`；`srcset` 解析 |
| `end_to_end_fusion_origin_files_failure_and_ai_clean` | `#[tokio::test]` | 本地 HTTP Stub 端到端：`exa,tavily,keenable,parallel_free,bing_web` 融合（exa/parallel_free 合并第 1、去重、未配置 keenable 跳过、tavily 401 失败且 stdout 不含密钥）；原始响应落盘（成功 JSON、401 失败体、解包 MCP；跳过与成功 HTML 不写）；截断标记、上限配置、TTL 清理；AI 非流式清洗成功 |
| `p1_p2_regression_unit_checks` | `#[test]` | 落盘目录属主校验；双重 HTML 实体解码绕过拦截；代码围栏内引用定义不进入链接白名单；复合字段名与多层转义引号脱敏；`.env` 行内 `#`；`build_get_url` 覆盖同名查询键 |
| `p2_1_body_timeout_preserves_http_status_200` | `#[tokio::test]` | 响应头已返回 200 但读体超时：`ok=false`、`kind=timeout`、`http_status=Some(200)` 保留 |
| `p2_2_openai_sse_bare_cr_eof_and_retry` | `#[tokio::test]` | AI 429 重试（`Retry-After-Ms`）与裸 `\r` 行结束 SSE 流解析（`role`/`finish_reason`/`[DONE]`）。**注意**：该用例设置的是 `PLATYPUS_AI_STREAM`，而实现读取 `PLATYPUS_AI_STREAMBLE`（见第 6 节） |
| `p2_5_remaining_eight_providers_end_to_end_mock` | `#[tokio::test]` | 本地 Mock 覆盖 `perplexity/epochal/parallel/brave/anysearch/you/tinyfish/linkup` 8 家端到端与日期下推/本地复核；Linkup `1970-01-01` 单家报错；Perplexity `9999-12-31` 在融合模式跳过（`date_range_unrepresentable`） |
| `provider_split_and_zhihu_doubao_exclusive_dto_errors` | `#[tokio::test]` | `--provider` 仅单渠道、`--provider`+`--providers` 互斥；`--providers` 单成员仍为 fusion 且拒绝专属参数/补丁；`all` 不含 `zhihu`/`doubao`；`--providers` 拒绝 Z 档；Z 档传标准字段预检报错、仅 `--extra-json` 时执行阶段返回「不支持统一搜索 DTO 模型」；Z 适配器的 `decode`/`plan`/`build_request`/`extract_rows` 均返回 `Err` 不 panic（`capabilities`/`map_hit` 正常返回） |

## 4. CI 流程（`../.github/workflows/build.yml`）

- **触发方式**：仅 `on: workflow_dispatch:`（手动触发），注释明确禁止 `push` / `pull_request` 自动触发；`permissions: contents: read`；`fail-fast: false`。
- **构建矩阵（5 个目标）**：

| 运行器 | Rust target | 产物名（artifact） | 二进制名 | 交叉编译工具 | 跑测试 |
|---|---|---|---|---|---|
| `ubuntu-latest` | `x86_64-unknown-linux-gnu` | `platypus-linux-x86_64` | `platypus` | 否 | 是 |
| `ubuntu-latest` | `aarch64-unknown-linux-gnu` | `platypus-linux-aarch64` | `platypus` | 是（安装并指定 `gcc-aarch64-linux-gnu`） | 否 |
| `macos-14` | `x86_64-apple-darwin` | `platypus-macos-x86_64` | `platypus` | 否 | 否 |
| `macos-14` | `aarch64-apple-darwin` | `platypus-macos-aarch64` | `platypus` | 否 | 是 |
| `windows-latest` | `x86_64-pc-windows-msvc` | `platypus-windows-x86_64` | `platypus.exe` | 否 | 是 |

- **步骤**：`actions/checkout@v4` → `dtolnay/rust-toolchain@stable`（安装目标 target）→ 仅 `use_cross` 时 `apt-get install gcc-aarch64-linux-gnu` → 仅 `run_tests` 时在 `rust/` 执行 `cargo test --locked` → 在 `rust/` 执行 `cargo build --release --locked --target ${{ matrix.target }}`（aarch64 Linux 交叉编译设置 `CARGO_TARGET_AARCH64_UNKNOWN_LINUX_GNU_LINKER=aarch64-linux-gnu-gcc` 与 `CC_aarch64_unknown_linux_gnu=aarch64-linux-gnu-gcc`）→ 拷贝 `rust/target/<target>/release/<bin_name>` 到 `dist/` → `actions/upload-artifact@v4` 上传，artifact 名称为上表 `artifact_name`，`if-no-files-found: error`。
- 手动触发后在 GitHub Actions 运行页下载对应平台的 artifact 即可。

## 5. 运行时配置与安全要点

- CLI 不自动读取 `.env`；仅显式 `--env <文件>`（可多次，后覆盖前，文件键优先并遮蔽进程环境变量，空值同样遮蔽）或进程环境变量。完整环境变量表见 [../detail.md](../detail.md) 第 5 节。
- `TMPDIR` 仅从进程环境变量读取，不受 `--env` 文件影响；原始响应与 AI 错误日志写入 `$TMPDIR/platypus/` 下：origin 新建目录使用 `0o700`（Unix 属主校验），AI 错误日志目录用 `create_dir_all` 按默认 umask 创建；两者的文件均以 `0o600` 创建。
- 原始响应落盘不做凭据脱敏，只做不可见 Unicode 清洗与大小截断（默认 2 MiB）；stdout 的失败原因与 AI 错误日志会进行密钥脱敏。
- 本目录与仓库不包含任何 `.env` 或真实密钥；请勿把 `.env`、真实 Key、Token、私有请求体提交到仓库。

## 6. 已知事项与遗留风险

1. **AI 流式开关测试与实现不一致**：`rust/src/ai/clean.rs` 读取 `PLATYPUS_AI_STREAMBLE == "true"` 才启用 SSE 流式，而 `rust/tests/integration.rs` 的 `p2_2_openai_sse_bare_cr_eof_and_retry` 设置的是 `PLATYPUS_AI_STREAM=true`；按当前源码静态核对，该用例不会进入流式分支，预计无法满足 `ai.status == "ok"` 断言（实际运行结果需在具备 Cargo 的环境执行 `cargo test --locked` 复现确认）。实际使用与文档均以 `PLATYPUS_AI_STREAMBLE` 为准，修复需改测试或实现其一。
2. **Z 档为占位实现**：`zhihu`、`doubao` 已注册进 `list`/`--help`，但适配器仅 `decode`/`plan`/`build_request`/`extract_rows` 返回 `Err(UNSUPPORTED_REASON)`；`capabilities()` 正常返回，`map_hit()` 返回全空 `HitFields`，`patch_scalar_only()` 为默认 `false`，`extract_origin_payload()` 为默认 `None`。不能完成搜索，也不能用于 `--providers`。
3. **`quark` 未注册**：`rust/src/providers/quark.rs` 保留完整源码但不在 `registry.rs` 中；CLI 视为未知渠道，`clevel` 不含它，RRF 系数配置接受它时会报错。
4. **描述文案滞后**：`bing_web`、`quark` 的 `platypus_provider_description` 文本仍写「parse5」，实际 Rust 实现使用 `scraper`（html5ever），该文案仅影响 `list`/`--help` 展示。
5. **遗留 TS 资产**：`../source-code/` 与 `../scripts/platypus.js` 为 lts 分支资产（逐字节相同），不参与 Rust 构建、测试与 CI；详见 [../source-code/README.md](../source-code/README.md)。
