# Platypus 优化 1 · 二轮复审（2026-12-26）

**评价：needs improvement（需改进）。结论：不可验收。** 上一轮 M1–M4 列出的具体反例均已关闭，G2 日期下界也已对齐。但 **M1 的验收条件仍未满足**：等价的 HTML 空白写法可使两家挑战页被当成成功空榜，甚至使 `all` 退出 0；Bing 仍可给脚本模板计票，Quark 仍可把查询回显当成挑战。另发现 M3 的非标准 MIME 回退路径会接受未完成事件，不把它算作标准 SSE 的回归。三项工程检查全部通过。

对照 `report-opt1-rereview.md`、`report-opt1-fix2.md` 和 `report-opt1-review.md` 的验收要求。审查对象为 `~/workspace/platypus` 当前快照，以下 TS 路径相对 `source-code/src/`。工作区无 Git 元数据，新增发现不代表已证明由本轮引入。

## 验收清单

| 项目 | 上轮反例实测 | 本轮判定 |
|---|---|---|
| M1 挑战、卡片与空榜 | Bing 挑战表单加注释或脚本卡片、Turnstile 加真卡片均 `upstream_error`；单独注释或脚本模板均 `invalid_response`。Quark punish 脚本和真卡片两种顺序均失败；`baxia-dialog` 仅出现在标题或脚本字符串加空榜均成功且 0 条 | **具体样例关闭，必修项未关闭**，见下文三组对照 |
| M2 Bing 目标还原 | 截断中文、规范编码包裹残缺 UTF-8、追加 `A=`、非规范尾比特均拒绝；合法中文与带填充目标保留 | **关闭**，未发现新的计票问题 |
| M3 Parallel Free 事件边界 | `text/event-stream` 的 `\r\r` 保持连接 107 ms 即成功，跨块 CR 118 ms，均提前断开 | **标准 SSE 关闭**；另有回退解析偏差 |
| M4 同一 MCP 终态内的错误优先级 | 双载荷、双文本块均测试正反顺序；`all` 无其他成功渠道时全部退出 1 | **关闭**，未发现显式错误再被数组遮蔽 |
| B1 / G1 / G2 | 非法基址零请求、标题单次解码、日期上下界与 1999 年窗口均通过 | **保持关闭**；`0.5`、`0.999` 也已归为未知日期 |

## 影响验收的发现：M1

### 1. 属性等号周围的空白改变了整批搜索的退出码

`providers/bing_web.ts:48–49,319–330,373–381`、`providers/quark.ts:38–39,173–179,241–247`。两家的强挑战检查已提前，但正则只认属性名紧接 `=` 再紧接引号的形式。下列两段分别作为对应渠道的 HTTP 200 响应：

```html
<form action = "/turing/captcha/">Verify you are human</form><li class="b_no">No results</li>
```

```html
<div class = "baxia-dialog"></div><div>暂无搜索结果</div>
```

实跑 `--provider all --search test --limit 10`，无 Key，11 家跳过，其余两家 C 档返回 503。只改变等号两侧的空格：

| 唯一返回 200 的渠道 | `=` 无空格 | ` = ` 有空格 |
|---|---|---|
| Bing | `upstream_error`，成功渠道 `[]`，退出 1 | `successful_providers=["bing_web"]`，`ok=true`，空榜，退出 0 |
| Quark | `upstream_error`，成功渠道 `[]`，退出 1 | `successful_providers=["quark"]`，`ok=true`，空榜，退出 0 |

单跑把空榜换成正常卡片，带空格的两例都返回 1 条。Bing 的 `<div class = "cf-turnstile" data-sitekey="test"></div>` 加真卡片也返回 1 条。不是只有空榜优先级的问题。`detail.md:26` 要求挑战如实报 `upstream_error`。

**复验门槛**：属性按 HTML 语义读取，覆盖 `=` 两侧可选空白及合法无引号值；同一挑战加卡片或空榜都应失败。保留正常 `/search?q=captcha` 表单加卡片成功的对照。

### 2. 合法的 `</script >` 结束标签使脚本内容被误当结果，或漏掉真实配置

`providers/helpers.ts:88–103` 和 `providers/quark.ts:181–189` 都只识别紧贴 `>` 的结束标签。`providers/bing_web.ts:327–343` 随后直接在未剥净的标记中找卡片。以下 Bing 响应唯一的链接在 JS 字符串中：

```html
<script>const tpl=`<li class="b_algo"><h2><a href="https://docs.example.org/guide/test">Doc</a></h2></li>`;</script >
<li class="b_no">No results</li>
```

实际 `received=1`，返回该 URL；仅删掉结束标签中的空格，`received=0`，成功空榜。去掉 `b_no` 后，带空格的版本仍给模板计票。Quark 反向对照：一张正常 JSON 卡片后接 `<script>window._config_={"action":"captcha"};</script >`，实得退出 0、1 条；改成 `</script>` 即 `upstream_error`、退出 1。

**复验门槛**：剥离与脚本扫描应使用一致的标签边界，允许结束标签名后的 HTML 空白。两种写法都不能让模板产出票，也不能使实际挑战配置失效。

### 3. Quark 对整个非 JSON 脚本做子串匹配，仍误杀查询回显

`providers/quark.ts:33–34,234–238`。`QUARK_PUNISH_SCRIPT_RE` 在整个脚本正文里找 `rgv587_flag:` 等字样，并不区分它是查询字符串还是配置。对 `~/workspace/platypus-bench/freekey-eval/quark-sample.html` 做内存对照，保留所有结果卡片，`--limit 10`，并核对回环服务收到的 `q`：

- 原件 `received=8`；仅将 HTML 标题改为“人机验证”仍 `received=8`。脚本中的 `query: 'Node.js fetch'` 改为 `query: 'baxia-dialog'` 或 `query: '人机验证'` 仍返回 8 条。
- 同一位置仅改成 `query: 'rgv587_flag: 是什么'` 或 `query: '?x5secdata= 是什么'`，两次均 `upstream_error`、`received=0`、退出 1。同步修改页面标题后结果相同。没有新增挑战组件或实际 punish 配置。

**复验门槛**：把查询数据与真实配置、跳转动作及挑战标记分开判定；上述查询回显应保留 8 条，真实 punish 脚本与卡片前后两种顺序仍应失败。这是对存档的受控修改，不是线上实测命中率。

## 新增一般发现：M3 文本回退把行尾当成事件空行

`providers/parallel_free.ts:173–204,342–376`。`text/event-stream` 走增量读取；`text/plain` 等其他类型会进入 `parseMcpFallbackText`。后者用 `split` 分行，末尾单个换行生成的最后一个空字符串也被当成事件分隔符。下列正文接指定数量的 LF 后立即 EOF，使用与 M1 相同的 `all` 隔离条件：

```text
data: {"jsonrpc":"2.0","id":1,"result":{"structuredContent":{"results":[]}}}
```

| 响应类型 | 无 LF | 一个 LF（仅结束数据行） | 两个 LF（事件完整） |
|---|---|---|---|
| `text/event-stream` | 退出 1 | 退出 1，`invalid_response` | 退出 0 |
| `text/plain` | 退出 1 | **退出 0，只有 `parallel_free` 成功** | 退出 0 |

`detail.md:42` 声明的是 MCP SSE/JSON，因此不将非标准类型单独作为拒收依据。若保留 SSE 文本兼容路径，建议与流式路径共用完整空行判定，或明确拒绝不支持的类型。

## 其余复验依据

- **M2**（`providers/bing_web.ts:118–167`、`search/executor.ts:218–259`）：按原报告生成 `test中` 的 Base64URL 后截末字符，另直接编码尾字节 `e4 b8`。这两例及非法填充、尾比特单跑都记 `invalid_url:1`、`invalid_response: all result URLs invalid`、退出 1，无 `%EF%BF%BD`。混合 6 行保留 `test%E4%B8%AD` 和带合法填充的 `https://example.org/ab`，丢弃 4 行。相对与协议相对有效链接混入三条坏包装时，域排除和路径筛选各另丢 1 条；与 Parallel Free 同目标合成 1 条、两个来源。Bing 仅请求 `/search`。
- **M3**（`providers/parallel_free.ts:49–74,77–170`）：服务端计划 1800 ms 后关闭，CLI 超时 1 秒。LF、CRLF、CR、跨块 CR、跨块多行 CRLF 分别为 82、84、107、118、169 ms，服务端均观察到提前关闭。注释、通知和错 ID 后的正确终态只返回匹配目标；未完成事件或仅错 ID 至 EOF 为 `invalid_response`，无终态保持连接 1008 ms 后 `timeout`；匹配 RPC 错误提前返回 `upstream_error (code=-32603)`。普通 JSON 错版本、错 ID 均失败。
- **M4**（`providers/parallel_free.ts:207–233,404–452`）：结构化与文本单载荷各测显式错误加空数组、合法空数组、缺数组，分别为 `upstream_error`、成功空榜、`invalid_response`。另在 `all` 测双载荷正反、双文本正反、非空结果加后续错误、直接错误项、外层 `isError` 共 7 例。每次均 11 跳过、3 失败、`successful_providers=[]`、退出 1，错误正文标记未出现在输出中。
- **B1 / G1 / G2**：三家轮流设虚构 userinfo，单跑均 `request_error`、零请求，混跑仅另两家收到请求，未回显占位凭据。两家用 `&amp;lt;tag&amp;gt;` 作标题与筛选词各命中 1 条，输出 `&lt;tag&gt;`。Quark `0.5` 单测为 `unknown_date:1`；`[0.5,0.999,1]` 在 1970-01-01 只命中第 1 秒。`1` 和 `4102444800` 有效，`-1/0/4102444801` 共 3 条未知；1999-12-31 只命中 `946684799`。

## 工程与产物核验

`~/workspace/platypus/source-code`，Node v24.22.1 / npm 10.9.4：

| 命令 | 结果 |
|---|---|
| `npm run typecheck` | 退出 0，`tsc --noEmit` 通过 |
| `npm run lint` | 退出 0，Biome 检查 37 个文件，未应用修复 |
| `npm test` | 退出 0，**34/34**，失败、取消、跳过均 0，含 5 组 `Opt1-Fix2` |

按 `build.mjs` 参数内存打包（`write:false`），单输出、仅 `node:*` 外部导入，与 `scripts/platypus.js` 逐字节一致。产物 SHA-256 `8f3b8dceed67775456f4340fccc50bb69bd185aba84f1d94ccc4c7d4f7f57a42`，与修复报告一致。未改源码、测试、文档契约或发布文件；测试脚本重建的既有缓存前后摘要一致。

独立回放共 **102 次 CLI 调用**（78 次主回放、24 次对照，含重复，不计入 34 项测试）。直接执行当前 JS，隔离进程环境，仅注入三家本机回环基址，未加载 `.env`、未访问外网上游，所有回放 `ai.status=disabled`、stderr 为空。未复跑修复报告的线上抽测。

## [RISK ASSESSMENT]

**[Overall PR] 🔴 HIGH · 不可验收，不建议自动合入。** 请由 HTML 适配器维护者复核 M1 三组对照并补充回归，再申请验收。关键边界在 `search/run.ts:62–73` 和 `index.ts:180–184`：只要一家报成功，整批就退出 0，并不要求有结果。因此应在适配器确认页面性质和卡片来源，不能指望后续合榜纠正误判。

> **Improve this review?** If feedback seems incorrect or irrelevant, update the
> repository's `.agents/skills/custom-codereview-guide.md` (with the `/codereview`
> trigger), then re-request review. The reviewer reads the guide from the PR head.
>
> **Resolve with AI?** Install the
> [iterate skill](https://github.com/OpenHands/extensions/tree/main/skills/iterate)
> and run `/iterate`.
>
> Was this review helpful? React with 👍 or 👎.
