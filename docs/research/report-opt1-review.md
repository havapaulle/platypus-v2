# Platypus 优化 1 实现审查

**评价：needs improvement（需改进）。结论：暂不验收。** 发现 **阻断 1 项、必修 4 项、一般 2 项**。分档、结构化 `list`、14 家融合及两路 Parallel 独立计票符合要求。最优先处理的是错误输出回显自定义服务地址中的凭据；其次是 HTML 误判和 MCP 响应处理。工程检查全部通过，但现有测试没有覆盖这些反例。

2026-12-26。先读 `~/workspace/platypus-bench/report-opt1.md`，再核对 `~/workspace/platypus/source-code/src/`、`detail.md`、`references/` 和现有 `scripts/platypus.js`。以下源码路径相对 `source-code/src/`。工作目录没有 `.git`，按当前快照审查，不把共享逻辑中的问题一概归为本次引入。

## 阻断

### B1 · 三家自定义 BASE_URL 含用户名/密码时，失败 JSON 明文回显凭据

**位置**：`providers/helpers.ts:36–51`，`providers/{parallel_free.ts:172–176,bing_web.ts:243–245,quark.ts:119–121}`，`search/executor.ts:34–42,60–68,111–118`，`providers/registry.ts:149–167`，`search/run.ts:80–96`。

`endpointUrl` 接受带 userinfo 的 HTTP(S) URL。Node 的 `fetch` 拒绝这类请求时，异常消息包含完整 URL。`safeNetworkReason` 将消息交给通用文本脱敏，但收集的已知值是各家 API Key 和 AI Key，不含 URL 内的独立密码；`providers/safe-http.ts:29–69` 也未处理这种语法。`failures[].reason` 和 `providers.<name>.reason` 因而都带密码。

**离线复现**：用纯虚构的本机地址 `http://local:<测试占位值>@127.0.0.1:1`，分别设置 `PLATYPUS_PARALLEL_FREE_BASE_URL`、`PLATYPUS_BING_WEB_BASE_URL`、`PLATYPUS_QUARK_BASE_URL`，运行对应单家搜索。Node 24.22.1 下三次均退出 1、`network_error`，两个 reason 均命中占位值；两个 GET 渠道还带查询词。未使用真实凭据。默认端点不带 userinfo，此问题不是说 `list` 会泄露 API Key。

**验收要求**：构造请求前拒绝带 `username` 或 `password` 的基址，返回不带输入值的 `request_error`；网络错误优先输出固定分类或安全错误码，避免复制完整 URL。用三家及混合成功场景回归，断言 stdout、stderr 和两个 reason 都不含占位值或完整地址，且无请求发出到非法基址。

## 必修

### M1 · 反爬判断把普通文本或前端脚本当成挑战页

**位置**：`providers/quark.ts:27–30,147–155,191–196`；`providers/bing_web.ts:42–46,320–329`。

- **Quark**：全页先匹配“安全验证”“人机验证”等，再提取结果。回放 `platypus-bench/freekey-eval/quark-sample.html` 原件得到 8 条；只在内存中把页面 `<title>` 从 `Node.js fetch` 改成“人机验证”，相同 8 张卡片变为 `received=0`、`upstream_error`、退出 1。单张正常卡片仅标题为“账号安全验证指南”也会误报。
- **Bing**：实现报告已指出正常脚本可能含 `cf-turnstile-wrapper`。有结果时先解析能避免误报，但零结果时仍先扫全文 `turnstile`。合成明确的 `li.b_no` 空榜加上述脚本字符串，实际为 `upstream_error`、退出 1，而不是成功空榜。纯 `b_no` 与真实挑战结构需要区分。

**验收要求**：区分挑战页的结构化证据与查询、卡片、脚本中的普通字样。强挑战信号仍须失败，不做绕过；有正常卡片、明确空榜、真实挑战、不可识别页面分别测试，最后一种应为 `invalid_response`。不能仅把空榜判断无条件提前。

### M2 · Bing 未还原的 `/ck/a` 跳转地址被当成目标 URL 计票

**位置**：`providers/bing_web.ts:99–121,289,312–317`；`search/executor.ts:180–212`；`search/filter.ts:81–107`。

`URL.parse` 没有基址，相对 `/ck/a?u=a1…` 即使载荷有效也无法解析；绝对跳转地址在 `u` 缺失、无法解码或目标无效时又会原样返回。执行器看到的是合法的 Bing HTTP URL，因此按 `www.bing.com` 而非目标主机做后筛、去重和主机限额。

**本地 CLI 回放**：唯一一行 `href="https://www.bing.com/ck/a?u=a1bad"` 仍 `ok=true` 并输出跳转链接；合成 `u=https%3A%2F%2Fdocs.example.org%2F` 且指定 `--exclude_domains example.org` 时也返回该包装链接，丢弃计数为空。反向例：以有效目标生成 `a1` + Base64URL，使用相对 `/ck/a`，得到 `all result URLs invalid`。这些是变体测试，不代表历史实测的标准绝对 `a1` 链接普遍失效。

**验收要求**：对已识别的 Bing 跳转路径只接受本地还原并验证通过的 HTTP(S) 目标；支持有效相对包装链接，无法还原则计无效 URL，不跟跳、不拿包装地址投票。覆盖混合有效/无效、域名排除、目标站路径及跨渠道 URL 合并。

### M3 · Parallel Free 等连接关闭才处理 SSE，且不关联请求 ID

**位置**：`search/executor.ts:136–151,168–177`；`providers/parallel_free.ts:47–89,177–185,199–211`。

执行器先 `await response.text()`，所以完整事件已经到达也要等 EOF。解析时 SSE 返回首个含 `result` 或 `error` 的对象，普通 JSON 也不校验 `jsonrpc` 或 `id`，而请求固定发 `id:1`。

**本地 CLI 回放**：HTTP 200 `text/event-stream` 立即发送完整 `id:1` 结果及空行，1.6 秒后才关闭，设 1 秒超时，实际 `timeout (1000ms)`、退出 1。另一次先发 `id:2` 再发 `id:1`，返回的是前者的 URL。前者会拖慢等待 `Promise.all` 的整批，后者会给错误结果计票。

**验收要求**：SSE 按完整事件增量读取，遇匹配当前请求的终态立即结束并释放读取器；JSON 和 SSE 共用信封及 ID 校验。回归通知、跨块/多行、不同 ID、只收到无关事件、结果后保持连接、确实无终态超时。普通 JSON 和 HTML 仍按各自格式处理。

### M4 · MCP 结构化工具错误可能变成成功空榜

**位置**：`providers/parallel_free.ts:211–251`；`search/run.ts:62–74`；`index.ts:180–184`。

外层 `rpc.error`、`result.isError` 有处理，解析 `content[].text` 也先看 `type === 'error'` / `error`；但 `structuredContent` 只要有 `results` 数组就直接返回。对同一类工具错误，两条路径语义不同。

**本地 CLI 回放**：在 `jsonrpc:"2.0", id:1` 的 `result.structuredContent` 中提供 `{"type":"error","error":"busy","results":[]}`，得到 `ok=true`、`failures=[]`、退出 0。若其余渠道全部失败或跳过，这一条就会让 `all` 误报成功。此为合成错误信封，不是对上游实际频率的判断。

**验收要求**：两种载荷共用先验错、再取数组的规则；单测区分显式错误、合法空数组和缺失数组，错误正文不得进入 reason。

## 一般

### G1 · Bing 和 Quark 标题重复解码，导致 `title_contains` 漏匹配

`providers/helpers.ts:85–93` 的 `stripHtmlTags` 已调用 `display`；`providers/bing_web.ts:290,336`、`providers/quark.ts:179,202` 又在 `mapHit` 调用一次。`search/options.ts:267–273` 对筛选词只做一次。两家离线输入标题及筛选词均为 `&amp;lt;tag&amp;gt;`，不筛选时输出 `<tag>`，加筛选则均记 `title_contains:1`。应让标题与筛选词采用相同的一次实体解码，补充展示 HTML 实体的技术文档标题样例。

### G2 · Quark 对合法历史时间戳有未披露的年份截断

`providers/quark.ts:34–40,181` 只接受 2000-01-01 至 2100-01-01 的 Unix 秒，`search/filter.ts:108–120` 会在日期筛选时把其余日期按 `unknown_date` 丢弃。合成 `sourceProps.time=946684799`（1999-12-31 23:59:59 UTC）与该日同日窗口，结果为空；2000-01-01 的首秒和末秒均可命中。`references/search.md` 只写了 `utcDay` 复核。建议区分无效哨兵值和有效历史秒数，或明确说明可用范围并测试边界；未据此推断线上一定返回早期资料。

## 契约核对与验证证据

| 项目 | 结论与依据 |
|---|---|
| 分档、Z 档隔离、`list` | **通过**。`search/types.ts:314–343`、`providers/registry.ts:28–117,130–146`、`index.ts:16–29,152–166`。A 5 / B 6 / C 3，`zhihu`、`doubao` 未进入注册、选择或融合。实际 CLI 数组每项包含 `name`、`tier`、`tier_label`、`free`、`configured`、`required_config`、`default_rrf_coefficient`、`dates_support`、`summary`、`platypus_provider_description`。无配置、11 个虚构非空 Key、其中 Exa 改为空白时，已配置数分别 3、14、13；未输出测试值。`configured` 不代表探活。 |
| `all` 与 RRF | **通过**。`search/options.ts:34–77`、`search/executor.ts:200–213,275–277,327–378`、`search/fuse.ts:14–68`。用真实服务逻辑、注入离线传输，14 个不同目标各调用一次，同一 URL 均排第 1，合并为 1 条、14 个 `source_ranks`。A 全为 1.5；B 的 Brave/Tavily 为 1、You 为 0.8、其余为 0.5；C 依次为 0.8/0.5/0.5。默认 `13.6/61 = 0.22295081967213118`；仅将 C 改为 2/1.25/0.25 后为 `15.3/61 ≈ 0.25081967213114753`。`parallel` 和 `parallel_free` 各贡献一票。`all` 是全量选择，不保证每次发 14 请求。 |
| 交集下推与后筛 | **常规路径通过，边界见 M2、G1、G2**。Parallel Free 对 1–3 域作裸域 `site:`，更多域、本地排除和精确路径靠后筛；Bing 在长度允许时追加 `site:` / `-site:`；Quark 只发原查询和选项。逐家对 `include_domains`、`exclude_domains`、`site_path`、`url_contains`、`title_contains` 验证各自丢弃原因。截断、全局主机限额与最终条数复用 `search/filter.ts:70–123`、`search/fuse.ts:38–70`。 |
| 日期 | **主要契约通过**。Parallel Free `calendarDay`、Quark `utcDay`；同日窗口两家返回当天结果。Bing 单家 `--before` 实测零请求、stderr、退出 1；`all` 同日窗口记 `date_not_supported`。测试另覆盖 `--after` 与融合 `--between`。 |
| 错误与脱敏 | **部分通过，B1 阻断**。`search/executor.ts:111–134,228–247` 禁止跟跳、非 200 取消正文、请求 ID 再过滤。回放 HTTP 429、302、MCP 文本工具错误，均退出 1；错误体、请求 ID 与 `search_id` 中的已配置虚构值未回显，302 只发一次请求。Quark 明确 captcha 归 `upstream_error`。该类错误的公开 reason 是通用类别，不输出原始页面。 |

### 工程检查与测试缺口

在 `~/workspace/platypus/source-code`，Node v24.22.1 / npm 10.9.4：

| 命令 | 实际结果 |
|---|---|
| `npm run typecheck` | 退出 0，`tsc --noEmit` 通过 |
| `npm run lint` | 退出 0，Biome 检查 37 个文件，未应用修复 |
| `npm test` | 退出 0，22/22 通过，0 失败、0 跳过 |

- `search/search.test.ts:76–187,1428–1479,3502–3788` 已覆盖注册/帮助、零 Key 下 11 跳过与 3 执行、结构化列表、两路独立计票、嵌套 Bing HTML 与标准跳转、简单挑战页、Quark 卡片和部分日期复核。`189–302` 的日期矩阵仍按原 11 家断言；`1386–1426,1850–1876` 的错误测试侧重付费渠道 HTTP 错误体与请求 ID。
- 优先固化 B1、M1–M4 的反例，尤其应使用本地 HTTP 流测“消息已到但未关连接”，不能只给静态字符串。建议将本次 14 家同 URL 默认/覆盖分数、CLI `list` 的字段及不回显断言、G1/G2 边界一并纳入回归。本次额外检查不计入原有 22 项。
- 以 `build.mjs` 同参数在内存生成并逐字节比较，现有 `scripts/platypus.js` 一致；未运行写产物的构建命令。测试前后单文件与测试缓存内容校验值均不变。未修改源码、测试或发布脚本；未读取真实 `.env`，未启用 AI 清洗。额外验证采用本机回环 HTTP、存档及合成响应，没有重跑外网搜索或验证实时成功率、额度、限流频率。

## [RISK ASSESSMENT]

**[Overall PR] 🔴 HIGH — 暂不自动合入。** 请由负责 CLI 凭据处理和适配器协议的维护者复核 B1 的公开输出，以及 M1–M4 的结果归属和失败判定，修复后按上述反例复验。关键边界是：执行器负责安全输出与统一计票，适配器必须先确认响应属于本次请求、不是错误页，且链接是有效目标；否则统一后筛和 RRF 会放大解析错误。

> **Improve this review?** If feedback seems incorrect or irrelevant, update the
> repository's `.agents/skills/custom-codereview-guide.md` (with the `/codereview`
> trigger), then re-request review. The reviewer reads the guide from the PR head.
>
> **Resolve with AI?** Install the
> [iterate skill](https://github.com/OpenHands/extensions/tree/main/skills/iterate)
> and run `/iterate`.
>
> Was this review helpful? React with 👍 or 👎.
