<!--
doc-meta
类别: 方案与调研/方案评估与选型
原始路径: ~/platypus-bench/report-rewrite-lang.md
日期: 2026-12-27
方案相关性: 无（重写语言选型：Rust vs C++ vs Go）
-->
# Platypus LTS 重写语言评估报告（Rust vs C++ vs Go）

> **评估范围与约束**：基于 `/home/dev/platypus-work/platypus` 当前 LTS 源码（37 个 TS 文件，共 13,999 行）与本机实测基线进行只读评估，**未修改任何代码或文档**。
> **核心结论先行**：
> - **综合“最简单 + 易维护 + 交叉编译最省心”**：**Go 排名第一**（但需重点解决 `quark.ts` 的 JS AST 引擎简化或选型，以及 6 处正则零宽断言与 WHATWG URL 细节对齐）。
> - **综合“100% 原样复刻现有复杂解析器 + 极致内存与二进制体积”**：**Rust 排名第一**（唯一在纯语言生态内同时拥有顶级 JS AST `oxc_parser` + WHATWG HTML5 `html5ever` + WHATWG `url` + GFM `comrak` 的语言，但开发与维护成本约为 Go 的 1.4–1.7 倍）。
> - **C++ 明确不推荐**：工具链、包管理、静态跨平台链接与 JS AST 生态全面劣势，对 HTTP/JSON/文本编排型 CLI 属于“复杂度倒挂”。

---

## 一、现有代码规模与难点分布盘点

### 1.1 精确代码量分布（生产源码 10,248 行 + 测试 3,751 行 = 13,999 行）

| 模块分层 | 文件数 | 行数 | 占生产代码比 | 核心职责与外部依赖 |
|---|---:|---:|---:|---|
| **C 档免费渠道（3 家）** | 3 | **2,651** | **25.9%** | `quark.ts`（1,356 行，`parse5`+`acorn`）、`bing_web.ts`（747 行，`parse5`+`entities`）、`parallel_free.ts`（548 行，流式 SSE/MCP） |
| **A/B 档商业 JSON 渠道（11 家）** | 11 | **2,488** | **24.3%** | 每家 191–259 行，高度同构的 HTTP GET/POST + JSON 映射（零第三方依赖） |
| **搜索编排与契约层** | 11 | **3,185** | **31.1%** | `executor`(520)、`patch`(463)、`options`(426)、`types`(426)、`schema`(410)、`origin`(275)、`filter`(264、`entities`+`domainToASCII`)、`run`(157)、`date`(114)、`fuse`(92)、`flags`(38) |
| **AI 清洗与防新增链接层** | 5 | **1,032** | **10.1%** | `links.ts`(422，`marked`+`parse5`+`entities`+WHATWG `URL`)、`openai`(243)、`clean`(232)、`failure`(69)、`sse`(66) |
| **渠道公共设施** | 3 | **634** | **6.2%** | `helpers`(330，`parse5`)、`registry`(177)、`safe-http`(127) |
| **CLI 入口与配置** | 3 | **258** | **2.5%** | `index`(229)、`config`(23，`util.parseEnv`)、`command`(6) |
| **生产源码合计** | **36** | **10,248** | **100%** | 仅 4 个第三方构建内联依赖：`parse5`、`acorn`、`marked`、`entities` |
| **自动化测试套件** | 1 | **3,751** | — | `search.test.ts`（40 个全链路契约测试，本地 HTTP Stub） |

### 1.2 真正的移植难点分布（按难度从高到低）

全仓 ~70% 的代码（11 家商业渠道、CLI 解析、RRF 融合、日期运算、配置加载、文件落盘）属于常规业务逻辑，在任何语言都很好写；**真正的重写分水岭集中在以下 5 个高密度难点（合计 ~3,200 行）**：

1. **难点 1：`quark.ts` JS AST 静态符号执行反爬判定（1,356 行，依赖 `acorn`）**
   - 内含基于 ESTree 的词法作用域链、`var` 提升、`Object.assign`/`freeze`/`seal` 对象属性合并、`IfStatement`/三元分支快照与合并、IIFE 参数绑定与默认参数求值。
   - **最大语言筛子**：是否要求原样 1:1 移植这套 ES2022+ JS AST 引擎，直接决定了 Go 与 Rust 谁更简单。
2. **难点 2：`ai/links.ts` 防新增链接校验（422 行，依赖 `marked` + `parse5` + `entities` + WHATWG `URL`）**
   - 依赖 CommonMark/GFM 词法分析、HTML5 片段解析 + **原始源码字节偏移**（`sourceCodeLocationInfo`，防止 `&reg=` 被文本节点误解码）、WHATWG `srcset` 状态机、双合成基址（`http`/`https`）WHATWG URL 规范化。
3. **难点 3：`bing_web.ts` + `helpers.ts` WHATWG HTML5 活性 DOM 遍历（~1,077 行，依赖 `parse5`）**
   - 要求严格遵循 HTML5 规范隔离 `<template>` 惰性内容、`<textarea>`/`<script>` RCDATA/Rawtext、外部命名空间（`<svg>`/`<math>`），并单次实体解码 + Base64URL/UTF-8 严格解码 `/ck/a`。
4. **难点 4：`patch.ts` 严格 JSON 解析器 + 无原型安全沙箱（463 行）+ `schema.ts` 动态路径合并（410 行）**
   - 需拒绝重复对象键（`{"a":1,"a":2}`）、限深 16 层、拒绝尾随内容、动态 JSON 树递归叶子合并。在静态类型语言中处理动态任意嵌套 `JsonValue` 树比 TS 繁琐。
5. **难点 5：流式 SSE 解析（`parallel_free.ts` + `ai/client/sse.ts`）与 Unicode/正则细节**
   - `parallel_free` 要求 SSE 增量流式消费并在收到 `id=1` 终态后立即 `cancel` 连接（不等待 EOF），并处理跨块 `\r`/`\r\n`；
   - 全仓使用 6 处零宽断言正则（`(?<!...)`/`(?!...)`，Go `regexp` 与 Rust `regex` 均不原生支持）及 Unicode 码点截断、NFC 规范化、`\p{Script=Han}` 汉字判定、IDNA `domainToASCII`。

---

## 二、Rust / C++ / Go 逐项深度对比

| 评估维度 | Go（推荐：最简单） | Rust（推荐：最严谨/最低内存） | C++（不推荐） |
|---|---|---|---|
| **1. HTTP 客户端与 TLS** | **极简（标准库 `net/http`）**：原生 `crypto/tls` 零 CGO；`CheckRedirect` 返回 `http.ErrUseLastResponse` 一行实现 `redirect: 'manual'`；`context.WithTimeout` 控制单渠道超时 | **优秀（`reqwest` + `rustls`）**：`redirect::Policy::none()` + `tokio::time::timeout`，纯 Rust 无 OpenSSL 烦恼；需引入 `tokio` 异步生态 | **痛苦（`libcurl` + OpenSSL/mbedTLS）**：静态链接复杂，异步多路并发需手写 `curl_multi` 状态机 |
| **2. 动态 JSON 与严格解析（`patch.ts`）** | `encoding/json` 处理普通 API；严格重复键解析手写 ~150 行或基于 `json.Decoder.Token()` 栈式解析（~90 行，非常清爽） | `serde` + `serde_json` 对强类型极爽；动态 JSON 树用 `serde_json::Value` 较啰嗦，严格重复键需自定义 `serde::de::Visitor`（~80 行） | `nlohmann/json` 或 `simdjson`；手写重复键检查或自定义 SAX 回调（~150 行），无标准包管理 |
| **3. WHATWG HTML5 解析（`parse5` 替代）** | **`golang.org/x/net/html`**（官方扩展标准库，完整 WHATWG HTML5，含 `<template>`/`<textarea>`/命名空间）；`ai/links.ts` 原始文本切片可用其 `Tokenizer.Raw()` 实现，纯 Go 零 CGO | **`html5ever`**（Servo 官方 WHATWG HTML5 引擎，与浏览器同源，完整兼容）；API 偏底层（需配合 `markup5ever_rcdom` 或 `scraper`） | **`lexbor`**（纯 C99 WHATWG HTML5，性能极强）；需 CMake/vcpkg 集成与手写 RAII 封装 |
| **4. JS AST 解析（`quark.ts` `acorn` 替代）** | **主要短板**：无官方 ESTree 级 ES2024 库。`tdewolff/parse/v2/js` 为纯 Go 可用方案（覆盖 ES2022+ 但 AST 结构与 ESTree 不同，需重写 900 行遍历逻辑）；`esbuild` 的 parser 位于 `internal/` 不可导入 | **绝对优势**：**`oxc_parser`**（或 `swc_ecma_parser`）为业界最快的纯 Rust ES2024+ JS 解析器，AST 与 ESTree 高度对齐，可近乎 1:1 移植 `quark.ts` 引擎 | **严重短板**：无轻量独立纯 C++ JS AST 库；嵌入 QuickJS/V8/Hermes 体积暴涨，引入 `tree-sitter` 需 C ABI 胶水与语法树二次翻译 |
| **5. Markdown/GFM 词法（`ai/links.ts`）** | `yuin/goldmark`（纯 Go，CommonMark+GFM，MIT，AST 清晰） | `comrak` 或 `pulldown-cmark`（纯 Rust，CommonMark+GFM，MIT/BSD） | `cmark-gfm`（C 库，需 CMake 构建与指针安全封装） |
| **6. WHATWG URL / IDNA / 正则** | `net/url` 是 **RFC 3986**（非 WHATWG），`ai/links.ts` 双基址相对路径解析需引入 `nlnwa/whatwg-url` 或补边角测试；`x/net/idna` + `x/text/unicode/norm` 官方齐全；6 处零宽断言正则需改写为普通字符串逻辑或用 `dlclark/regexp2` | **`url` crate 本身就是 WHATWG URL 标准实现**（自带 IDNA），与 Node `URL` 1:1 语义一致！`unicode-normalization` 成熟；零宽断言可用 `fancy-regex` 或轻量改写 | **`ada-url`**（正是 Node.js 内置的 C++ WHATWG URL 库），但配合 ICU/PCRE2 静态打包极重 |
| **7. SSE 流式解析** | `bufio.Reader` + `resp.Body.Close()` 同步阻塞读（配 goroutine + context），实现 `parallel_free` 终态立即断开**极其简单**（~60 行） | `reqwest::Response::bytes_stream()` + `futures::StreamExt` 异步流，代码比 Go 稍长但清晰可控（~90 行） | `libcurl` `CURLOPT_WRITEFUNCTION` 回调手动拼字节缓冲与提前返回中止，状态机易出内存/生命周期 bug |
| **8. 并发模型（14 路并发 + 独立超时）** | **最简单**：`sync.WaitGroup` + goroutine + `context.WithTimeout`，无 async 函数染色，15 行搞定 | **中等**：`tokio` + `futures::join_all`，多渠道异构动态分发需处理 `async` trait object（`BoxFuture` / `Send + Sync` 约束） | **最难**：`curl_multi` 或线程池 + `std::future`，取消竞态与线程安全心智负担极高 |
| **9. CLI 解析与动态 `--<field>.<leaf>`** | 现有 `options.ts` 本就是 400 行手写解析器（因支持动态点路径与未知专属参数，不能直接套 `cobra`/`clap` 静态 flag）；手写移植到 Go 非常直接 | 同左，手写 `std::env::args()` 状态机移植同样直接 | 同左，但字符串切分与 UTF-8 处理比 Go/Rust 繁琐得多 |
| **10. 单文件二进制体积（Release Stripped）** | **~10–16 MB**（纯 Go `CGO_ENABLED=0 -ldflags="-s -w"`，零动态库依赖） | **~6–12 MB**（`lto=true`, `opt-level="z"`, `strip=true`, `rustls`；含 `oxc_parser` 约 10–14 MB） | 静态链接 OpenSSL+curl+lexbor+ada+cmark 约 **8–15 MB**；动态链接虽仅 2–4 MB 但破坏跨发行版单文件便携性 |
| **11. 交叉编译（Linux/macOS/Win × x64/arm64）** | **满分（秒级零配置）**：`CGO_ENABLED=0 GOOS=... GOARCH=... go build`，任意平台 1 条命令出全平台静态包 | **良好（需配置）**：`cargo-zigbuild` 或 `cross` + `musl` 目标可行，但 LTO 编译慢（1–3 分钟/目标）且需维护交叉工具链 | **极差**：跨平台静态编译 OpenSSL/libcurl/musl/osxcross/mingw 是重度工程负担 |
| **12. 依赖生态与编译速度** | `go.mod` 统一管理，全量编译 **1–3 秒**，零系统库依赖 | `Cargo.toml` 体验极佳，首次冷编译 40–90 秒，增量 3–10 秒 | 无统一包管理（CMake + vcpkg/Conan），CI 与本机复现成本最高 |
| **13. 与现有 TS 逻辑移植难度** | **低（总体最容易）**——唯一高摩擦点是 `quark.ts` 的 930 行 JS AST 引擎（AST 结构需重写）和 `ai/links.ts` 的 WHATWG URL 细微差异 | **中**——`quark.ts`（`oxc_parser`）和 `ai/links.ts`（`url`+`html5ever`）语义最贴近 TS；但所有权/借用、动态 JSON 树和 async trait 增加了整体编码量 | **极高**——每个模块都要对抗内存管理、UTF-8、Unicode、HTTP 并发与第三方 C 库胶水 |
| **14. 长期维护成本（新增渠道 / 改适配）** | **最低**：`WebAdapter` 接口 + 结构体注册表，无需 TS 的 `withWebProvider` 泛型体操，任何人 10 分钟上手 | **中**：类型系统安全保证极强（类似 TS strict 的升级版），但改动态结构与异步逻辑门槛高于 Go | **最高**：安全漏洞风险（越界/UAF 处理不可信网页 HTML/JSON）+ 构建维护负担重 |

---

## 三、性能与内存对比：本机 Node.js 实测基线 vs 三语言预期

### 3.1 本机 Node.js 实测数据（Node v26.15.1，单文件 `scripts/platypus.js` 504 KB）

使用 `os.wait4` / `rusage` 在当前工作机实测结果：

| 实测命令 | 端到端耗时 (Wall) | CPU 耗时 (User+Sys) | 峰值内存 (Max RSS) | 瓶颈分析 |
|---|---:|---:|---:|---|
| `node scripts/platypus.js --help`（冷/热） | **84–93 ms** | 87–96 ms | **62.8 MB** | 纯 V8 启动 + 加载 504 KB 脚本 |
| `node scripts/platypus.js --env .env list` | **86.5 ms** | 88.7 ms | **63.3 MB** | 同上（读取 `.env` <1 ms） |
| `node scripts/platypus.js --provider exa --search "Node.js 22" --limit 3` | **613.4 ms** | 186.9 ms | **77.0 MB** | **~70% 为网络 RTT**，~187 ms 为 V8 启动+TLS+JSON |
| `node scripts/platypus.js --provider clevel --search "Node.js 22" --limit 3` | **1,690.7 ms** | 660.1 ms | **129.6 MB** | **~61% 为网络 RTT**，~660 ms 为 V8+`parse5`+`acorn` 解析 2 份大 HTML |

### 3.2 重写后各语言可信预期对比（基于同类 Go/Rust/C++ HTTP+HTML CLI 实测规律）

| 指标 | 现状 Node.js（实测） | Go（预期） | Rust（预期） | C++（预期） |
|---|---|---|---|---|
| **冷启动耗时（`--help` / `list`）** | 85–93 ms | **3–6 ms**（快 ~20×） | **1–3 ms**（快 ~40×） | **1–2 ms**（快 ~50×） |
| **空载峰值内存（`--help` / `list`）** | 63 MB | **6–10 MB**（降 ~85%） | **2–5 MB**（降 ~95%） | **2–4 MB**（降 ~95%） |
| **单渠道联网搜索峰值内存（`exa`）** | 77 MB | **12–18 MB**（降 ~80%） | **6–10 MB**（降 ~90%） | **5–9 MB**（降 ~90%） |
| **C 档 3 渠道 HTML+AST 峰值内存（`clevel`）** | **130 MB** | **20–32 MB**（降 ~78%） | **10–18 MB**（降 ~88%） | **9–16 MB**（降 ~89%） |
| **C 档本地解析 CPU 耗时（`clevel`）** | 660 ms | **40–90 ms**（快 ~10×） | **15–35 ms**（快 ~25×） | **15–35 ms**（快 ~25×） |
| **单渠道端到端耗时（含网络 RTT）** | 613 ms | **~450–500 ms** | **~430–480 ms** | **~430–480 ms** |
| **是否需要目标机装 Node >= 22.21** | 是 | **否（纯静态单文件）** | **否（纯静态单文件）** | 仅静态链接时免依赖 |

> **关键认知（避免预期偏差）**：
> 1. **内存与冷启动收益极其显著**：Max RSS 从 63–130 MB 压降至 **10–30 MB**（Rust 可压到 6–18 MB），冷启动从 ~85 ms 压降至 **<6 ms**，并彻底摆脱 Node.js >= 22.21 运行时依赖（注：Node SEA 或 Bun `--compile` 单文件包仍携带 60–100 MB 体积与 50–80 MB RSS，无法解决低内存诉求）。
> 2. **端到端搜索耗时收益有限**：由于上游搜索 API 网络 RTT 占 60%–85%，联网查询从 613 ms 降到 ~460 ms（节省 ~150 ms）；在 `clevel` / `all`（需解析多份几百 KB HTML+JS）场景下，CPU 占用下降最明显（从 660 ms 降至 20–80 ms），高并发批量调用时吞吐与内存优势巨大。

---

## 四、推荐结论、迁移路径、工作量估算与风险

### 4.1 最终推荐结论（按约束条件二选一）

#### 推荐首选：**Go**（“重写最简单、最快落地、长期最易维护”）
- **适用前提**：允许对 `quark.ts` 的 930 行 JS 静态符号执行引擎做**务实适配**（选项 A：用 `tdewolff/parse/v2/js` 移植核心 AST 检测；或选项 B：按 `report-lts-b` O1 将 Quark 降级为“合法卡片优先 + DOM/注释 + 轻量顶层 `_config_`/正则检查”，省掉 ~850 行复杂度）。
- **核心理由**：
  1. 本机已预装 `go1.27.5`，零环境搭建成本；
  2. 标准库覆盖 HTTP/TLS/重定向控制/并发/超时/JSON/HTML 实体/文件系统，第三方依赖仅需 **4–5 个纯 Go 包**（`x/net/html`、`x/net/idna`、`x/text`、`goldmark`，以及按需的 `tdewolff/parse/v2/js` + `whatwg-url`）；
  3. 14 家渠道抽象、SSE 流式消费、动态 JSON 合并与测试（`httptest.NewServer`）写起来比 Rust 简单得多，且 `CGO_ENABLED=0` 一条命令零成本交叉编译全平台单文件二进制。

#### 次选方案：**Rust**（“不妥协 100% 保留现有复杂解析引擎 + 追求极限内存/安全”）
- **适用前提**：坚持 **100% 原样保留 `quark.ts` 完整 ES2022+ AST 符号执行引擎**、要求与 Node WHATWG `URL` 100% 字节级一致、且追求 10 MB 以内极限 RSS 与零 GC。
- **核心理由**：`oxc_parser` + `html5ever` + `url` + `comrak` + `reqwest(rustls)` 是目前唯一能在单个静态二进制里把 Platypus 全部硬核解析逻辑做到与 Node 版**零语义缩水**的技术栈。缺点是开发与维护工作量比 Go 高约 40%–70%，且本机当前未安装 `rustc`/`cargo`。

#### 明确排除：**C++**
- 对需要处理大量不可信外部网页 HTML/JS/JSON 的 CLI 工具而言，C++ 引入内存安全风险、复杂的跨平台静态链接和缺失 JS AST 生态，投入产出比最差。

---

### 4.2 推荐迁移路径（以 Go 为例，分 4 阶段平滑迁移）

采用**契约测试先行（Golden Contract Parity）**策略——把现有 `search.test.ts` 的 40 个契约直接转译为 Go `testing` + `httptest.NewServer` 测试套件，确保 CLI 参数、退出码、JSON v2 字段、落盘路径、错误脱敏与旧版 100% 对齐：

1. **阶段 1：核心骨架与基础设施（2–3 人日）**
   - 实现 `config`（`--env` 覆盖与空值遮蔽）、`cli/options`（`--provider` 选型、51% 语言检测与 RRF 权重、公共交集校验）、`date`（闭区间日历运算）、`filter`（`stripUnsafeInvisible`、域名 IDNA、`canonicalUrl`、后筛）、`schema`（`OptionSpec` 解码与帮助生成）、`patch`（基于 `json.Decoder.Token()` 的严格无重复键/限深 16 层解析与合并）。
2. **阶段 2：执行引擎、融合与落盘（2 人日）**
   - 实现 `WebAdapter` 接口与 `registry`、`executor`（`net/http` 禁重定向、goroutine 并发与 `context.WithTimeout`、非 200 受限读体）、`fuse`（RRF 排序与 `max_per_host` 账目守恒）、`origin`（`$TMPDIR/platypus/origin-responses/<uuid>/` 落盘、`0o700`/`0o600`+`O_EXCL`、截断标记与 24h TTL 清理）。
3. **阶段 3：14 家渠道适配器（3–4 人日）**
   - 11 家商业 JSON API（高度模板化，约 1.5 人日全部完成）；
   - `parallel_free`（SSE 流式终态即时断开 + MCP 解包，0.5 人日）；
   - `bing_web`（`x/net/html` 活性 DOM + `/ck/a` 严格 Base64URL/UTF-8 解码，1 人日）；
   - `quark`（`x/net/html` 卡片提取 + 反爬策略：若降级轻量反爬 0.5 人日，若用 `tdewolff/parse/v2/js` 移植完整 AST 约 1.5–2 人日）。
4. **阶段 4：AI 清洗层 + 40 项契约回归 + 多平台打包（2–3 人日）**
   - `ai/client/openai`（重试 + SSE 流式）、`ai/failure`（脱敏日志）、`ai/links`（`goldmark` + `x/net/html` `Tokenizer` + WHATWG URL + `srcset`）；
   - 全量移植 40 个核心测试、跑真机 14 家联网抽测、`CGO_ENABLED=0` 构建发布产物并压测内存/启动耗时。

---

### 4.3 工作量估算汇总

| 方案 | 预计总工作量 | 预计代码量（不含测试） | 二进制体积 | 峰值内存（常规/C档） | 推荐度 |
|---|---:|---:|---:|---:|---|
| **Go（Quark 轻量反爬）** | **8–10 人日** | ~7,500–8,500 行 | 10–14 MB | 12–28 MB | **★★★★★（最简单首选）** |
| **Go（保留 Quark 完整 AST）** | **10–12 人日** | ~8,800–10,000 行 | 11–16 MB | 14–32 MB | **★★★★☆** |
| **Rust（100% 全功能复刻）** | **14–18 人日** | ~9,500–11,500 行 | 8–14 MB | 6–18 MB | **★★★★☆（追求极致选它）** |
| **C++（全功能复刻）** | **25–35+ 人日** | ~12,000–16,000 行 | 8–15 MB（静态） | 5–16 MB | **★☆☆☆☆（不推荐）** |

---

### 4.4 主要风险与缓解建议

| # | 风险点 | 影响面 | 缓解措施 |
|---|---|---|---|
| 1 | **`quark.ts` JS AST 移植工作量失控** | 单独 1 个免费渠道占全仓 13% 源码，在 Go 中需重写 900+ 行 AST 解释器 | 先拍板：Go 重写时同步决定 Quark 是“降级为合法卡片+DOM/注释+轻量 `_config_` 检测”，还是投入 1.5–2 人日用 `tdewolff/parse/v2/js` 移植完整 AST |
| 2 | **Go `net/url` 与 WHATWG URL 细微差异** | 影响 `canonicalUrl` 去重与 `ai/links.ts` 防新增链接边界 | 引入纯 Go `nlnwa/whatwg-url` 处理 `links.ts` 与 `canonicalUrl`，并用原 `search.test.ts` 的链接/URL 用例做双实现差分对齐 |
| 3 | **6 处零宽断言正则不兼容 RE2** | `links.ts`、`quark.ts`、`bing_web.ts`、`safe-http.ts`、`filter.ts` | 全部 6 处均可用 5–15 行清晰字符串/边界函数替代（性能优于 `regexp2` 且无回溯 ReDoS 风险） |
| 4 | **Skill 分发形态从“1 个跨平台 JS”变为“多平台二进制”** | 原 `scripts/platypus.js` 1 份文件通吃 Linux/macOS/Windows；原生二进制需按 OS×Arch 分发 4–6 份包 | 使用 Go `CGO_ENABLED=0` 一键产出 `platypus-{linux,darwin,windows}-{amd64,arm64}` 并配薄启动检测，或仅针对当前部署平台（如 `linux/amd64`）交付单文件 |
| 5 | **双实现维护期行为漂移** | 若 TS 与新语言长期并行，新增渠道/修 bug 成本翻倍 | 切库原则：新语言通过全部 40 项契约测试 + 真实联网验收后，一次性切换 LTS 主线，不并行维护两套源码 |
