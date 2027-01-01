<!--
doc-meta
类别: 方案与调研/方案评估与选型
原始路径: ~/platypus-bench/report-origin-file.md
日期: 2026-12-27
方案相关性: 两方案共用（方案1 时期单渠道原始响应形态对比，结论“落临时文件”被两方案沿用）
-->
# Platypus 原始响应落临时文件方案评估报告

> **评估范围与约束**：基于 `/home/dev/platypus-work/platypus` 当前 LTS 源码及前序报告 [report-origin-response.md](file:///home/dev/platypus-bench/report-origin-response.md) 进行只读评估，**未修改任何代码或文档**。
> **核心思路对比**：相比前序“把 `origin_response` 内联进单渠道响应体”方案，本方案将原始响应写入临时文件，stdout 响应 DTO 仅回传文件路径——**单/多渠道完全复用同一 `UnifiedResponseDTO`、零上下文膨胀、AI 仅在需要渠道独有字段（如 Exa 全文/score、Tavily `raw_content`/answer、Brave `infobox`）时按需读文件**，整体架构显著更优。

---

## 一、临时目录选址、文件命名、清理策略与并发冲突

### 1.1 临时目录选址：沿用 `$TMPDIR/platypus/` 先例并按次建独立子目录
- **已有先例**：`source-code/src/ai/failure.ts:31-34` 已确立目录解析规则：`const base = process.env.TMPDIR?.trim() || tmpdir(); return join(base, 'platypus');`，并具备“目录不可写时静默降级返回 `null`、绝不破坏搜索结果”的完备回归测试（`search.test.ts:1320`）。
- **推荐目录层级**：
  - 在 `$TMPDIR/platypus/origin-responses/` 下按**每次搜索请求**生成独立 UUID 目录：
    ```text
    $TMPDIR/platypus/origin-responses/<run-uuid>/
      ├── exa.json          # 单渠道：直接返回此文件路径
      └── ...               # 多渠道：每家成功渠道一个 <provider>.json + index.txt（或 index.json）
    ```
  - **对比平铺在 `$TMPDIR/platypus/` 根目录的优势**：
    1. 与 `ai-errors-log-<uuid>.txt` 清晰隔离，不污染日志目录；
    2. 单次多渠道搜索（如 `--provider all` 最多 14 个文件）聚合在同一 `<run-uuid>/` 子目录下，便于一次性打包、定位与过期整目录清理；
    3. 目录本身可用 `0o700` 权限保护，无需担心多用户共享 `/tmp` 时的列目录探测。

### 1.2 文件命名与并发冲突防护
- **唯一性保证**：`<run-uuid>` 使用 `node:crypto` 的 `randomUUID()`（122 位 CSPRNG 熵，碰撞概率可忽略），彻底消除多进程并发调用 CLI 时的路径冲突。
- **文件写入原子性与排他性**：
  - 使用 `mkdir(runDir, { recursive: true, mode: 0o700 })` 创建请求级目录；
  - 写入文件使用 `{ flag: 'wx', mode: 0o600, encoding: 'utf8' }`（`O_CREAT | O_EXCL`），既防止并发覆盖，又在内核层免疫符号链接攻击（详见第六节）。
- **容错降级原则（与 D6 `ai_error_log` 一致）**：
  - 任何磁盘 I/O 失败（只读文件系统、磁盘满、`TMPDIR` 指向普通文件触发 `ENOTDIR`、权限不足）均不得导致搜索失败或丢失 `results[]`，而是静默将对应路径字段置 `null`。

### 1.3 清理策略
Platypus 是**短生命周期无状态 CLI**（单次执行完即退出，且 AI 需要在进程退出**之后**按需读取落盘文件），因此不能在进程退出时删除刚写的文件。建议采用**双层轻量清理**：
1. **依赖 OS 临时目录自动回收**（主机制，零侵入）：Linux `systemd-tmpfiles` / macOS 定期清理 `$TMPDIR`。
2. **可选的启动/落盘期惰性 TTL 回收**（辅助机制，防常驻容器 `/tmp` 无限增长）：
   - 每次写入新响应时，**尽力（best-effort、吞异常、不阻塞主链路或设 ≤20ms 预算）**扫描 `$TMPDIR/platypus/origin-responses/`，删除 `mtime` 超过 TTL（默认 **24 小时**，可通过可选环境变量或常量固定）且名称匹配 UUID 格式的旧子目录（仅删目录名符合 `/^[0-9a-f-]{36}$/i`，绝不误删其他文件）。
   - **取舍**：如果追求极简无状态（与 `ai-errors-log-<uuid>.txt` 一致），也可一期先依赖 OS 回收 + 设单文件体积上限，待观测到磁盘堆积再开 24h 惰性清理；**推荐直接内置轻量 24h TTL 惰性清理**（约 15 行代码），因为多渠道 `all` 跑全文或高频检索时，`/tmp` 在容器环境（常无 `systemd-tmpfiles`）容易积攒数百 MB。

---

## 二、原始响应存“全量”还是“差集”、格式与脱敏策略

### 2.1 存全量还是差集？——**推荐：按渠道类型分治的“脱敏完整 JSON”（而非差集）**
与前序“内联进 stdout 响应体”方案不同，**落盘方案下 stdout 不承载原始响应体积，AI 仅按需读取特定文件**，因此权衡天平发生根本变化：

| 维度 | 方案 1：差集裁剪 `{ meta, items }` | 方案 2（**推荐**）：脱敏完整上游 JSON（HTML/MCP 特殊处理） |
|---|---|---|
| **与 `results[]` 的关系** | 只存未映射字段，AI 读文件时必须同时对照 `results[i]` 和文件 `items[i]` 拼接完整语义 | 文件自包含（`title`/`url`/`text`/`score`/`summary`/`infobox`/`costDollars` 一目了然），AI 直接读单个文件即可完整理解上游原始结构，也方便开发者做排障与抓包回放 |
| **保留被过滤/淘汰条目？** | 丢弃被 `rejectRow`/`limit` 淘汰的候选 | 保留上游 200 返回的完整候选（当用户发现 `shortfall > 0` 时，可直接查文件确认是上游没返回还是本地过滤裁掉了） |
| **实现复杂度** | 需在 14 家适配器维护 `mappedRowKeys` 与 `extractOriginMeta`、在 `VoteVO`/`fuseVotes` 透传 | **极低**：只需在 `executor.ts` 拿到 `raw.body`（HTTP 200 且 `extractRows` 成功之后）统一过一遍净化器落盘，**14 家适配器几乎零改动** |
| **HTML 渠道（`bing_web` / `quark`）** | 需返回 `null` | **严禁原样落盘 150–500 KB 原始 HTML**（满屏 `<script>`/`<style>`/广告 DOM，AI 读了浪费上万 token 且无意义，且可能含反爬混淆脚本）；应落盘**已解析的结构化 JSON**（如 `{ provider, format: 'html_parsed', rows: [...] }`）或直接不落盘返回 `null`（推荐存极简结构化 `rows` 或 `null`，见下表） |
| **MCP 渠道（`parallel_free`）** | 解包单份 | 落盘已解析的 `result.structuredContent`（避免把外层 JSON-RPC 壳与 `content[].text` 重复字符串存两份） |

**分渠道落盘内容规范**：
- **11 家商业 JSON API（A/B 档）**：落盘脱敏后的完整上游 HTTP 200 响应 JSON 对象。
- **`parallel_free`（C 档 MCP）**：落盘脱敏后的 MCP 工具结果对象（优先单份 `structuredContent`，无则取首个成功解析的 `content[].text` JSON，去掉重复与 JSON-RPC 协议壳）。
- **`bing_web` / `quark`（C 档 HTML）**：**不落盘原始 HTML**。两种选择：
  - **推荐**：直接不写文件（在多渠道索引中省略或标注无原始 JSON，单渠道 `single_provider_origin_response_file_path: null`），因为其有效字段已 100% 在 `results[]` 中，写一份几乎一样的 JSON 毫无增量价值；
  - 备选：写精简解析后的 `{ rows }` JSON（仅含 `extractRows` 提取的字段，如 `quark` 可顺手保留 `sourceProps.source`）。

### 2.2 落盘前必须执行的 4 层安全净化（脱敏）
即使落盘不直接进 stdout，AI 仍可能用 `read_file` 读取该文件，且文件落在本地磁盘，**必须保证“落盘即脱敏、即防注入”**：
1. **仅限 HTTP 200 且 `extractRows` 成功的响应**：非 200 响应严格遵守 D5 铁律——直接 `response.body?.cancel()` 丢弃不读、绝不落盘。
2. **凭据脱敏与敏感键剔除**：递归遍历 JSON 对象树：
   - 剔除敏感键（`api_key`、`authorization`、`token`、`secret`、`password`、`cookie`、`headers`、`x-api-key`、`x-subscription-token` 等）；
   - 所有字符串值过 `sanitizeSecretText(str, secrets)`，防止自建代理网关或异常上游在 200 响应中回显 API Key；
   - `request_id` 经 `sanitizeRequestId(val, secrets)` 校验，含密钥则替换为 `[REDACTED]`。
3. **不可见 Unicode 清洗（守住 D6 边界）**：对落盘 JSON 中所有字符串值递归执行 `stripUnsafeInvisible()`，防止上游网页全文中的 Bidi 覆盖符/Unicode Tags 借由 AI 读取临时文件绕过 Prompt 注入防线。
4. **单文件体积上限保护**：对单个落盘 JSON 设硬上限（如 **2 MiB**，足够容纳 10 篇完整网页全文；超限时截断超大字符串字段并附 `_platypus_truncated: true`），防止恶意代理返回 100 MB 响应写爆 `/tmp`。

---

## 三、`txt` 索引格式 vs 直接 JSON 对象映射的取舍

用户提议的多渠道方案是：`multiple_provider_origin_response_file_path` 指向一个 `.txt` 文件，每行格式 `<provider>: <原始响应 json 文件路径>`。下面客观对比三种设计：

| 方案 | stdout DTO 形态 | 优点 | 缺点 / 边界问题 |
|---|---|---|---|
| **方案 1：用户提议的 `.txt` 索引文件** | `single_provider_origin_response_file_path: string \| null`<br>`multiple_provider_origin_response_file_path: string \| null` | • stdout 极度精简，无论 2 家还是 14 家都只多 1 个路径字符串（~80 字节）<br>• 人类与 AI 用 `read_file` 一眼可读，无需再解析 JSON | • AI 在多渠道下读某一家原始响应需要 **2 次文件读取**（先读 `index.txt` 再读 `<provider>.json`）<br>• 程序化消费时需手写行切分（注意路径中若含冒号如 Windows 盘符 `C:\...`，必须用 `split(': ')` 或 `indexOf(': ')` 而非 `split(':')`）<br>• 双字段互斥，调用方需判断读哪个字段 |
| **方案 2：stdout 直接内联 JSON 映射表** | `origin_response_files: Partial<Record<WebId, string>>`（单/多渠道统一，如 `{"exa": "/tmp/.../exa.json"}`） | • **AI 只需 1 次文件读取**（直接从 stdout 拿到目标 provider 路径）<br>• 单/多渠道完全统一为 **1 个字段**，无双字段互斥与 `null` 判定<br>• 零索引文件 I/O，少写 1 个文件<br>• 结构化 JSON，无路径冒号转义问题 | • `--provider all`（14 家全成功）时，stdout 会多 14 行路径（约 **1.2 KB / ~350 tokens**） |
| **方案 3：索引文件改用 `.json`（`index.json`）** | 同方案 1（路径指向 `index.json`） | • 保留 stdout 恒定 1 行路径<br>• 文件内是标准 `{"exa": "/tmp/.../exa.json"}`，无解析歧义 | • 仍需 AI 2 次文件读取 |

### 量化取舍结论
- **Token 账本**：14 家渠道在 `--provider all` 下，单次 stdout 的 `results[]` + `providers` 统计本身已在 **6–12 KB**；内联 11–14 条路径约 **1.0–1.2 KB**（占比 ~10%），而让 AI 额外多做一次 `read_file` 工具调用的**整个回合协议开销（tool_call + tool_result + 重发整段对话上下文）往往远大于 350 tokens**。
- **给用户的明确建议**：
  - **首选推荐（架构最简 + 省回合）**：stdout 仅加 **1 个字段** `origin_response_files: Partial<Record<WebId, string>>`（或 `origin_response_paths`），单渠道是 `{"exa": "/tmp/.../exa.json"}`，多渠道是 `{"exa": "/tmp/.../exa.json", "tavily": "/tmp/.../tavily.json"}`，无落盘时为 `{}`。这样**单/多渠道同构、省掉索引文件、AI 一步直达目标文件**。
  - **若用户坚持 stdout 零额外行增长（严格按提议的双字段 + `.txt` 索引）**：完全可行且改动量相近；只需规定 `.txt` 每行严格使用 **`<provider>: <absolute_path>\n`**（单冒号+单空格分隔，按 `providers` 选择顺序排列），并对单/多渠道互斥语义做测试锁定。

---

## 四、字段命名、`null` 语义与 `schema_version`

### 4.1 按用户提议的双字段命名与语义矩阵

| 运行场景 | `single_provider_origin_response_file_path` | `multiple_provider_origin_response_file_path` |
|---|---|---|
| 单渠道成功且有落盘（如 `exa`） | `"/tmp/platypus/origin-responses/<uuid>/exa.json"` | `null` |
| 单渠道成功但无原始 JSON（如 `bing_web`/`quark` 不落盘）或磁盘不可写 | `null` | `null` |
| 单渠道失败（`failures`）或跳过（`skipped`） | `null` | `null` |
| 多渠道至少 1 家成功且有落盘 | `null` | `"/tmp/platypus/origin-responses/<uuid>/index.txt"` |
| 多渠道全部失败/跳过，或成功者均为不落盘渠道，或磁盘不可写 | `null` | `null` |

> **命名优化建议**（供拍板）：
> - 用户原名：`single_provider_origin_response_file_path`（41 字符） / `multiple_provider_origin_response_file_path`（43 字符）——语义清晰无歧义，缺点是略长。
> - 若选双字段：可直接保留用户原名（或微缩为 `origin_response_file` / `origin_response_index_file`）。
> - 若选推荐单字段映射：`origin_response_files`（`Partial<Record<WebId, string>>`），更短且统一。

### 4.2 `schema_version` 判定
- 无论是新增两个可空字段，还是新增一个 `origin_response_files` 字段，**对现有 `UnifiedResponseDTO`（v2）均属于纯增量向后兼容变更**：
  - 既有 14 个顶层字段（`schema_version`、`mode`、`ok`、`successful_providers`、`failures`、`skipped`、`providers`、`limit`、`unique_candidates`、`results`、`shortfall`、`shortfall_reason`、`ai`、`ai_error_log`）名称、类型、值语义 **100% 不变**；
  - `results[]`、RRF 融合、去重、`max_per_host`、AI 清洗（`--sanitized_by_ai`）**零影响**。
- **结论**：**保持 `schema_version: 2`**（无需升级到 3，避免破坏既有契约测试与消费方对 `schema_version === 2` 的断言）。

---

## 五、失败 / 跳过渠道要不要写文件？

**明确结论：一律不写文件（只对 `status === 'ok'` 的渠道写文件）。**

逐项依据：
1. **跳过渠道（`skipped`：`not_configured` / `date_not_supported` 等）**：根本没有发起 HTTP 请求，不存在上游响应，写空文件毫无意义且误导 AI 浪费一次读文件操作。
2. **HTTP 非 200 失败（`http_error`）**：违反 D5 安全铁律——源码明确规定所有非 200 响应直接 `response.body?.cancel()` 丢弃正文以防 `anysearch` 402 等泄露凭据，**严禁读体落盘**。
3. **网络/超时/构包失败（`network_error` / `timeout` / `request_error`）**：没有收到完整响应体。
4. **HTTP 200 但反爬拦截或解析失败（`upstream_error` / `invalid_json` / `invalid_response`）**：
   - `invalid_json`：本身不是合法 JSON，无法存为 `.json`；
   - `upstream_error`：如 `bing_web`/`quark` 反爬验证页、或上游错误信封，核心诊断信息（`kind`、`http_status`、脱敏 `request_id`、`code`）已全部进入 `failures[]`，落盘反爬 HTML/垃圾体不仅无检索价值，还可能把钓鱼/反爬混淆文本喂给 AI。
5. **多渠道索引文件一致性**：`index.txt` 仅列出实际成功落盘的渠道行；若某次多渠道请求中没有任何渠道落盘（例如全部失败/跳过，或仅 `bing_web`/`quark` 成功），则**不创建空 `index.txt`**，且 `multiple_provider_origin_response_file_path` 返回 `null`（不会留下空目录/空文件）。

---

## 六、安全性专项评估（路径可预测性、符号链接与落盘权限）

在多用户 Linux/macOS 共享 `/tmp` 环境下，将响应写入 `$TMPDIR/platypus/` 存在 4 类经典临时文件风险，均须在实现时一次性封堵：

| # | 安全风险 | 攻击/泄露场景 | 强制防护措施 |
|---|---|---|---|
| 1 | **路径可预测 & 符号链接劫持（Symlink / TOCTOU）** | 同机其他用户提前在 `/tmp/platypus/` 建同名目录或软链指向受害者文件，诱使进程覆写或读窃 | 1. 优先建用户隔离根或检查 `$TMPDIR/platypus/`：`mkdir(..., { recursive: true, mode: 0o700 })` 后，**每次请求使用 `mkdtemp` 或 `randomUUID()` 独占子目录（`mode: 0o700`）**（不可预测，122 位熵）；<br>2. 文件写入强制 `flag: 'wx'`（`O_CREAT \| O_EXCL`）+ `mode: 0o600`，内核拒绝跟随已存在软链或覆写已有文件；<br>3. 若校验发现父目录属主非当前 `process.getuid()` 或为软链，直接放弃落盘返回 `null`。 |
| 2 | **敏感信息落盘权限过宽** | 共享主机上其他用户读 `/tmp` 获取用户的搜索词、业务检索结果或上游元数据 | 目录 `0o700`（仅属主可进/列）、文件 `0o600`（仅属主可读写）；在创建后显式不受宽松 `umask` 放松权限（`mode` 传 `0o700`/`0o600` 即可被 `umask` 只收紧不放松）。 |
| 3 | **API Key / Token 随上游 200 响应落盘** | 自建反代网关或异常上游把请求头/Key 回显在 200 JSON 中 | 落盘前必经递归敏感键剔除 + `sanitizeSecretText(str, secrets)` + `sanitizeRequestId(val, secrets)`；**不写入请求头、URL、`BASE_URL`、`.env` 路径**。 |
| 4 | **间接 Prompt 注入经临时文件绕过 D6** | 上游网页正文含不可见 Bidi/Unicode Tags 指令，AI 读文件时中招 | 落盘前递归所有字符串执行 `stripUnsafeInvisible()`，与 `results[].snippet` 保持同一安全基线。 |

> **附带发现**：现有 `source-code/src/ai/failure.ts:57` 的 `mkdir(dir, { recursive: true })` 未显式指定 `mode: 0o700`，建议本次（若落地）抽一个共享的 `resolvePlatypusTmpDir()` 并统一 `0o700` 目录权限与 `flag: 'wx', mode: 0o600` 写入规范。

---

## 七、推荐方案、改动清单与工作量估算

### 7.1 推荐方案定型（供拍板 2 个细节）

**总体架构**：采用 **落盘临时文件方案**（优于前序内联方案），保持单/多渠道统一 `UnifiedResponseDTO`（`schema_version: 2`），不改动 `results[]`、去重、RRF 与 AI 清洗链路。

**标准行为**：
1. **目录与权限**：`$TMPDIR/platypus/origin-responses/<run-uuid>/`（`0o700`），每家成功 JSON/MCP 渠道写 `<provider>.json`（`flag: 'wx', mode: 0o600`）；多渠道额外写 `index.txt`（格式 `<provider>: <abs_path>\n`）——**或按推荐改用 stdout 单字段映射省去 `index.txt`**。
2. **落盘范围**：仅 `status === 'ok'` 且为 JSON/MCP 渠道（A/B 档 11 家 + `parallel_free` 解包单份）落盘；失败/跳过渠道绝不落盘；`bing_web`/`quark` 不落盘原始 HTML（返回 `null`）。
3. **落盘内容与安全**：脱敏后的完整上游 JSON（递归剔除敏感键 + `sanitizeSecretText` + `stripUnsafeInvisible` + 单文件 2 MiB 上限）；I/O 失败静默降级 `null`；附带轻量 24h TTL 惰性清理旧 UUID 目录。

**需用户拍板的 2 个细节**：
1. **DTO 暴露方式**：
   - **选项 A（严格按用户提议）**：双字段 `single_provider_origin_response_file_path: string | null` + `multiple_provider_origin_response_file_path: string | null`（指向 `index.txt`）。
   - **选项 B（更推荐，省 AI 一次读文件回合）**：单字段 `origin_response_files: Partial<Record<WebId, string>>`（单/多渠道同构，零索引文件）。
2. **`bing_web`/`quark` 处理**：
   - **选项 A（推荐）**：不落盘（无原始 JSON 增量价值）。
   - **选项 B**：落盘精简解析后的 `{ rows }` JSON（绝不存原始 HTML）。

### 7.2 改动清单

| # | 文件 | 具体改动 |
|---|---|---|
| 1 | `source-code/src/search/origin.ts`（新建，~130 行） | 实现：<br>• `sanitizeOriginPayload(body, secrets, maxBytes)`：敏感键剔除 + `sanitizeSecretText` + `stripUnsafeInvisible` + 深度/2 MiB 截断；<br>• `writeOriginResponses(mode, items, secrets)`：校验/创建 `$TMPDIR/platypus/origin-responses/<uuid>/`（`0o700`）、排他写入 `<provider>.json`（`wx`/`0o600`）、多渠道写 `index.txt`（若选方案 A）、失败静默降级 `null`；<br>• `cleanupExpiredOriginDirs(baseDir, ttlMs)`：best-effort 24h TTL 惰性清理。 |
| 2 | `source-code/src/search/types.ts` | • `ExecutedVO`（`status: 'ok'`）增加可选 `originBody?: unknown`（仅在成功且非 HTML 渠道挂载，供 `run.ts` 统一落盘，不泄漏到最终 JSON）；<br>• `UnifiedResponseDTO` 增量添加落盘路径字段（方案 A 两字段或方案 B 一字段）；<br>• `WebAdapter` 可选加 `extractOriginPayload?(raw: RawResponseVO): unknown`（仅 `parallel_free` 需覆写以解包单份 `structuredContent`，其余 11 家 JSON 渠道默认直接取 `raw.body`，`bing_web`/`quark` 因 `responseFormat === 'text'` 默认跳过，**保持“1 文件 + 1 处注册”零退化**）。 |
| 3 | `source-code/src/search/executor.ts` | 在 `status === 'ok'` 返回前，若适配器支持原始 JSON（`responseFormat !== 'text'` 或提供 `extractOriginPayload`），把 `originBody` 挂入 `ExecutedVO`；非 200 与异常分支零改动。 |
| 4 | `source-code/src/providers/parallel_free.ts` | 增加 ~10 行 `extractOriginPayload(raw)`，返回解包后的单份 MCP tool payload（避免双份重复与 JSON-RPC 外壳）。 |
| 5 | `source-code/src/search/run.ts` | 归并 `outcomes` 后，收集所有 `status === 'ok'` 且有 `originBody` 的渠道，调用 `writeOriginResponses(...)` 并将返回路径写入 `UnifiedResponseDTO`。 |
| 6 | `source-code/src/search/search.test.ts` + 文档（`SKILL.md` / `detail.md` / `architecture.md`） | 补充单元测试：单/多渠道路径互斥与 `null` 语义、文件内容与脱敏/不可见字符清洗、失败/跳过/HTML 渠道不落盘、不可写 `TMPDIR` 静默降级 `null`、文件权限 `0o600`/目录 `0o700`、24h TTL 清理边界、2 MiB 截断；同步更新文档契约。 |

### 7.3 工作量估算
- **核心实现**（新建 `origin.ts` + `types.ts`/`executor.ts`/`run.ts`/`parallel_free.ts` 微调）：净增约 **160–200 行代码**，**0.5 人日**（比前序内联方案工作量减少近一半，且对 11 家商业渠道零改动）。
- **测试与真实验证**（含权限、不可写 `TMPDIR` 降级、脱敏、单/多渠道联调）：**0.3–0.5 人日**。
- **合计**：约 **0.8–1 人日**，零新增第三方依赖，对现有多渠道与 AI 清洗链路零破坏。
