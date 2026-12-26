# Platypus 优化 1 修复复审 · 2026-12-26

**评价：needs improvement（需改进）。结论：不可验收。** B1 已关闭，未复现基址凭据泄露。原审查的直接反例均已通过，但 M1、M2、M3 仍有违反原验收条件的反例；M4 单载荷已修，组合载荷仍可让 `all` 误报成功。G1 和 G2 的原问题已关闭，另有一处日期下界偏差。工程检查全部通过，不能替代以下端到端验证。

对照 `~/workspace/platypus-bench/report-opt1-review.md` 和 `report-opt1-fix.md`，审查 `~/workspace/platypus` 当前快照。下文 TS 路径相对 `source-code/src/`。工作区无 `.git`，无法按提交归因；“新增发现”表示本次新证实的现象，不等于已证明是修复引入。独立回放均运行实际 `scripts/platypus.js`，使用隔离环境、本机回环 HTTP、合成数据及既有 Quark 存档，不读真实 `.env`，未启用 AI 清洗，未访问外网上游。结果不用于推断线上发生频率。

## 逐项结论

| 编号 | 复审结论 | 已通过的检查 | 剩余问题 |
|---|---|---|---|
| B1 阻断 | **关闭** | 三家分别单跑及轮流配置一个非法基址混跑，非法端点零请求，无凭据、地址和查询回显 | 未发现原输出路径残留 |
| M1 必修 | **未关闭** | 原 Quark 存档改标题仍收 8 条；Bing `b_no` 加脚本正常空榜；两家强挑战加空榜失败、陌生页报 `invalid_response` | 有卡片时跳过强挑战；Quark 仍扫原文误报 |
| M2 必修 | **未完全关闭** | 相对、绝对、协议相对标准 `a1` 可还原；原坏包装不计票；排除域、路径与跨渠道合并正确 | 损坏编码能被容错解码成另一条 URL 并计票 |
| M3 必修 | **未完全关闭** | JSON 版本与 ID、通知、错 ID、跨块多行、LF/CRLF 保持连接、无终态均符合预期 | 合法 CR 空行在块尾仍等下一块或 EOF |
| M4 必修 | **单载荷关闭，组合场景未关闭** | 两种载荷各自的错误、空数组、缺数组六种情况均正确，错误正文未输出 | 同一响应中先返回的数组能掩盖后续显式错误 |
| G1 一般 | **关闭** | 两家标题和筛选词均为 `&amp;lt;tag&amp;gt;` 时各命中 1 条，输出 `&lt;tag&gt;` | 未见重复解码 |
| G2 一般 | **原问题关闭** | 1999 年同日窗口、首末整秒及哨兵值符合披露 | 新发现：小数秒可早于文档下界 |

## 仍影响验收的问题

### M1 · 强挑战与结果并存时误判成功，部分正常空榜仍误判失败

**位置**：`providers/bing_web.ts:48–57,310–328,350–377`，`providers/quark.ts:33–45,164–211`，`providers/helpers.ts:88–103`。两家仅在 `rows.length === 0` 时判断挑战。Bing 在去脚本、注释前直接从原文抽取 `li`；Quark 的 `QUARK_STRONG_BLOCKED_RE` 仍作用于整页原文。

- **Bing**：HTTP 200 正文如下。唯一一条结果只存在于注释里；实际退出 0、`ok=true`、`received=1`，并返回该链接。将同一 `li` 放在脚本模板字符串中结果相同。真实 Turnstile 组件与普通 `li.b_algo` 同时存在也成功。

  ```html
  <form id="challenge-form" action="/turing/captcha/"><p>Verify you are human</p></form>
  <!-- <li class="b_algo"><h2><a href="https://docs.example.org/guide/test">Doc</a></h2></li> -->
  ```

- **Quark**：将 `search/search.test.ts:3783` 同类的 punish 脚本（含 `_____tmd_____/punish?x5secdata=abc` 和 `window._config_={"action":"captcha"}`）与一张有外部 `dest_url` 的正常 JSON 卡片拼接，退出 0、`received=1`。同一强信号加空榜才报 `upstream_error`。反向测试：搜索 `baxia-dialog`，返回 `<title>baxia-dialog</title><div>暂无搜索结果</div>`，或只有 `<script>var cls="baxia-dialog"</script>` 加空榜，两者均退出 1、`upstream_error`。

**复验门槛**：明确的挑战表单、组件或实际 punish 配置不能因存在卡片而失效；Bing 注释和脚本模板不产出票。不要把孤立类名、查询回显当作强信号。保留 `search/search.test.ts:3875–3977` 的正常卡片、空榜和未知页对照。Quark 存档 `freekey-eval/quark-sample.html` 原件及仅把首个标题 `Node.js fetch` 改为“人机验证”的版本，均应继续收到 8 条。

### M4 · 新增发现：同一 MCP 响应中，空数组可遮蔽显式工具错误

**位置**：`providers/parallel_free.ts:188–214,385–429`，`search/run.ts:62–74`，`index.ts:180–184`。共享函数确实对单个对象先判错；但第一个 `results` 数组会在第 402 或 424 行直接返回，剩余载荷不再检查。回放如下 JSON：

```json
{"jsonrpc":"2.0","id":1,"result":{"structuredContent":{"results":[]},"content":[{"type":"text","text":"{\"type\":\"error\",\"error\":\"busy\",\"results\":[]}"}]}}
```

`--provider all` 无 Key，另两家 C 档均返回 HTTP 503，11 家跳过。实得 `successful_providers=["parallel_free"]`、`results=[]`、`ok=true`、退出 0。只用两个 `content[].text` 块，先空数组后错误也是 0；仅交换次序便变成 `upstream_error`、`ok=false`、退出 1。这是同一响应内部的冲突，不是错 ID 或外层 `result.isError` 的问题。

**复验门槛**：对同一终态中可识别的工具载荷，在确认成功前处理显式错误；冲突不能静默变成空榜成功。补充双载荷、两种块顺序和 `all` 无其他成功渠道的断言。保留单独两路的对照：错误加 `results:[]` → `upstream_error`，合法 `[]` → 成功空榜，缺数组 → `invalid_response`，均不泄露测试错误正文。现有 `search/search.test.ts:4258–4328` 的空榜和缺数组只测了结构化路径，本次另测了文本路径。

### M2 · 不再给原包装地址计票，但损坏的目标仍可入榜

**位置**：`providers/bing_web.ts:110–158`，`search/executor.ts:218–259`。第 137 行检查字符集和总长余数，随后 `Buffer.from(..., 'base64').toString('utf8')` 容忍错误填充和残缺 UTF-8。`URL.parse` 成功不能证明原字节被无损还原。

- 令 `u = 'a1' + Buffer.from('https://docs.example.org/guide/test中').toString('base64url').slice(0,-1)`，将 `/ck/a?u=…` 放入唯一一条 `li.b_algo > h2 > a`。目标尾部仅剩 `e4 b8`，被替换为 U+FFFD。实得退出 0、`dropped_by_reason={}`，入榜 `https://docs.example.org/guide/test%EF%BF%BD`，不是原目标。另将 `https://example.org/a` 的 Base64URL 末尾追加 `A=`，无效尾部也被忽略并计票。
- 对照：单条 `a1bad` 已为 `invalid_url:1`、`invalid_response: all result URLs invalid`。混合有效相对与协议相对目标、`a1bad`、非 `a1`、嵌套包装，排除域和路径两次均丢弃 3 条无效 URL，另分别丢弃 1 条 `exclude_domains` / `site_path`。有效相对目标与 Parallel Free 同 URL 合并为一条、两家来源；Bing 只请求 `/search`。

**复验门槛**：校验 Base64URL 有效长度、填充和完整 UTF-8，不能以替换字符修复损坏目标。上述坏行须记 `invalid_url`，仅坏行时不得成功；不改变合法非 ASCII 目标。

### M3 · 完整 CR 分隔的 SSE 事件仍会超时

**位置**：`providers/parallel_free.ts:49–74,77–151,323–357`，`search/executor.ts:157–177`。第 109 行为应对跨块 CRLF，遇块尾 `\r` 一律留待下一块。SSE 的 [行结束符](https://html.spec.whatwg.org/multipage/server-sent-events.html#parsing-an-event-stream) 也允许单独 CR；第二个 CR 已经结束空行，不需要等后续字节。

回环服务返回 HTTP 200 `text/event-stream`，一次写入 `data: ` 加合法 `jsonrpc:"2.0", id:1` 结果和下表结尾，计划 1.8 秒后才关流；CLI `--provider-timeout 1`。仅改换行符，结果如下（`providers.parallel_free.elapsed_ms`）：

| 事件结尾 | 实际结果 |
|---|---|
| `\n\n` | 88 ms，成功，退出 0 |
| `\r\n\r\n` | 89 ms，成功，退出 0 |
| `\r\r` | 1009 ms，`timeout (1000ms)`，退出 1 |

另测注释、通知、`id:2` 后接分块多行 `id:1`，109 ms 只返回正确目标；服务端观察到响应提前关闭。只有无关事件到 EOF、只有一行未终止事件、普通 JSON 错版本或错 ID 均为 `invalid_response`；无终态保持连接为 `timeout`，匹配 RPC 错误保持连接为 `upstream_error (code=-32603)`。

**复验门槛**：收到 CR 即结束当前行，若后续首字节为 LF 则作为同一换行消费。保留跨块 CRLF 不重复分派及取消、释放读取器的行为，并补 CR-only 保持连接测试。`search/search.test.ts:4076–4256` 尚未覆盖此例。

## 一般发现及已关闭项证据

- **G2 新增一般偏差**：`providers/quark.ts:49–56,193` 接受 `0 < time <= 4102444800`，而 `references/search.md:67`、`detail.md:44` 的起点为 `00:00:01Z`。`time=0.5` 实测命中 1970-01-01，输出 `1970-01-01T00:00:00.500Z`。应对齐下界或披露小数秒规则，不作为单独拒收理由。原例 `946684799` 在 1999-12-31 同日窗口唯一命中，`946684800` 在窗口外；`1`、`4102444800` 有效，`0/-1/4102444801` 共记 3 条 `unknown_date`。
- **G1**：`providers/helpers.ts:95–103` 只归一化一次，`providers/bing_web.ts:328,382`、`providers/quark.ts:191,229` 不再二次解码；与 `search/options.ts:267–273` 一致，CLI 命中如表。
- **B1**：`providers/helpers.ts:36–54` 构包前拒绝 userinfo，`search/executor.ts:45–70,105–120` 不拼接网络异常正文。以虚构 userinfo 分别配置三家：单跑均退出 1、`request_error`、`http_status=null`，服务端零请求；三家混跑轮流设一家非法，均仅收到其余两条请求，退出 0。六次 stderr 均空，stdout 无测试用户名、密码、地址或查询，两个 reason 一致。另用已关闭回环端口，三家均只输出 `network_error: ECONNREFUSED`，未带路径或查询。`ai/client/openai.ts:22–33` 的检查仅作静态核对，不将其计作 CLI 搜索验证。

## 工程检查与交付物

在 `~/workspace/platypus/source-code`，Node v24.22.1 / npm 10.9.4，独立执行：

| 命令 | 结果 |
|---|---|
| `npm run typecheck` | 退出 0，`tsc --noEmit` 通过 |
| `npm run lint` | 退出 0，Biome 检查 37 文件，未应用修复 |
| `npm test` | 退出 0，29/29 通过，失败、跳过、取消均 0；含新增 7 组 |

- `list` 实跑 14 条、A/B/C 为 5/6/3；无 Key、11 个虚构非空 Key、Exa 改为空白时已配置数为 3/14/13，未输出测试值。`search/search.test.ts:4405–4473` 的 14 家同 URL 融合测试通过，默认 `13.6/61`、覆盖后 `15.3/61`；这是离线传输测试，不是 14 家实时可用性证明。
- 用 `build.mjs` 同参数 `write:false` 内存打包，单文件仅导入 `node:*`，与当前 `scripts/platypus.js` 逐字节一致。产物 SHA-256：`0cfee863ca705771c94cfc570278912ee4a495136fda112f4f2d006a0f687b5b`。未运行写产物构建；`npm test` 按原脚本生成测试缓存，前后缓存与产物的内容校验值均未变。未改源码、测试或发布文件；额外回放不计入 29 项。

## [RISK ASSESSMENT]

**[Overall PR] 🔴 HIGH · 不可验收，不建议自动合入。** 请由 HTML 适配器和 MCP 传输维护者复核上述四组失败样例，补回归后再验。关键在于 `search/run.ts:62–74` 只要一家成功就将整批标为成功，即使没有结果；因此适配器必须先排除强挑战和显式错误，再确认事件完整、目标可无损还原，最后才交给统一计票。

> **Improve this review?** If feedback seems incorrect or irrelevant, update the
> repository's `.agents/skills/custom-codereview-guide.md` (with the `/codereview`
> trigger), then re-request review. The reviewer reads the guide from the PR head.
>
> **Resolve with AI?** Install the
> [iterate skill](https://github.com/OpenHands/extensions/tree/main/skills/iterate)
> and run `/iterate`.
>
> Was this review helpful? React with 👍 or 👎.
