# Platypus 优化 1 · 三轮复审（2026-12-26）

**评价：needs improvement（需改进）。结论：不可验收。** 二轮 M1 的三组具体反例和 M3 文本回退问题均已关闭，工程检查全部通过。但 M1 的验收条件仍未满足：Quark 会漏报等价的挑战配置，两家会把非活动模板中的链接计入结果，Bing 仍会把普通查询值当作挑战。上述问题均已用当前发布版 CLI 复现，能改变 `all` 的结果或退出码。

审查对象：`~/workspace/platypus` 当前快照。依据 `report-opt1-rereview2.md`、`report-opt1-fix3.md` 及初审 M1 验收要求、`detail.md:26`。以下 TS 路径相对 `source-code/src/`。工作区无 Git 元数据，以下为本轮新发现，不断言均由 Fix3 引入。

## 二轮反例复验

| 项目 | 独立回放结果 | 判定 |
|---|---|---|
| M1-1 属性空白与引号 | Bing `form[action=/turing/captcha/]`、`cf-turnstile` 和 Quark `baxia-dialog` 分别测无空格、有空格、无引号、混合 ASCII 空白与单引号。加空榜跑 `all`、加卡片跑单家，均为 `upstream_error`、退出 1。正常 `/search?q=captcha` 加卡片成功 1 条 | 原例关闭 |
| M1-2 脚本结束边界 | `</script >`、制表符加换行、大写加换页符、普通结束标签四种写法：Bing 脚本模板加 `b_no` 均成功 0 条，去掉 `b_no` 均为 `invalid_response`；Quark 直接赋值的挑战脚本在卡片前后均为 `upstream_error`，单独正常 JSON 卡片均成功 1 条 | 原例关闭 |
| M1-3 查询回显 | 在 `freekey-eval/quark-sample.html` 内存副本替换 `query: 'Node.js fetch'`，同步核对请求 `q`。`rgv587_flag: 是什么`、`?x5secdata= 是什么` 等 6 个查询分别配原始标题、“人机验证”及同查询标题，均保留原件 **8 条 URL 且顺序相同**。真实直接配置、跳转、标志属性和注释前后两种顺序均失败 | 原例关闭 |
| M3 非标准 MIME 回退 | `text/plain` 与 `text/event-stream` 在 `all` 下无行尾或单 LF、CR、CRLF 均 `invalid_response`、退出 1；双 LF、CR、CRLF 及两种混合空行均成功 0 条、退出 0。普通 `text/plain` JSON 仍成功 | **关闭** |

## 仍影响验收的发现（M1）

### 1. Quark 给配置对象加括号后，挑战变成成功响应

`providers/quark.ts:387–433,453–477,730–739`。识别 `_config_` 赋值时要求 `=` 后的下一个 token 必须为 `{`。以下两行是分别回放的 HTTP 200 片段，JS 赋值结果相同，第二行不进入配置检查：

```html
<script>window._config_={"action":"captcha"};</script >
<script>window._config_=({"action":"captcha"});</script >
```

| 在 `all` 中仅 Quark 返回 200 | 直接赋值 | 仅加分组括号 |
|---|---|---|
| 脚本放在存档前或后 | 均 `upstream_error`、退出 1 | 均 `received=8`、返回 8 条、退出 0 |
| 脚本加 `<div>暂无搜索结果</div>` | `upstream_error`、退出 1 | `successful_providers=["quark"]`、空榜、退出 0 |

单张卡片两种顺序也从失败变成返回 1 条。另在 `quark.ts:376–384,498–514`，`location.replace("/s?x5secdata=abc")` 报错，而 `location.replace("?x5secdata=abc")` 加同一张卡片返回 1 条；以 `https://quark.sm.cn/s?q=test` 为基址，两者解析为同一地址。后者被 URL 前缀限制排除。这与查询字符串里仅提到 `?x5secdata=` 不同，页面明确调用了跳转。

**复验要求**：配置识别应容许包裹对象的分组括号；对明确跳转调用按当前页面解析相对引用。以上两对等价写法与卡片、空榜共存都应失败，同时保留查询字段中相同文本的成功对照。不执行页面脚本或跟随跳转。

### 2. 共享扫描器把非活动模板和文本框内容当作页面节点

`providers/helpers.ts:351–374,406–417` 只对 `script`、`style` 特殊处理，未区分普通 `template` 的非活动内容及 `textarea` 的文本。`providers/bing_web.ts:385–406,444–445`、`providers/quark.ts:521–538,676–712` 随后把其中的标签当成实际组件或结果。以下两例分别作为对应渠道的响应：

```html
<template><li class="b_algo"><h2><a href="https://docs.example.org/guide/test">Doc</a></h2></li></template><li class="b_no">No results</li>
```

```html
<template><script type="application/json">{"data":{"initialData":{"titleProps":{"dest_url":"https://docs.example.cn/card","content":"Card"},"summaryProps":{"content":"Summary"},"sourceProps":{"time":1767225600}}}}</script></template><div>暂无搜索结果</div>
```

- `all` 下空模板加空榜两家分别成功 0 条；仅填入上述模板内容，均变为 `received=1`、返回模板内 URL。去掉模板外的空榜标记也都成功 1 条、退出 0，而非 `invalid_response`。将容器换成 `textarea` 结果相同，此时连实际的链接或脚本元素都不存在。
- 反向对照：模板内只放 `div.cf-turnstile` 或 `div.baxia-dialog`，模板外放正常卡片，两家都报 `upstream_error`。另在 Quark 存档中只改 `textarea.se-input` 内容，同一查询 `<div class=baxia-dialog></div>` 以 `&lt;`、`&gt;` 表示尖括号时保留 8 条，直接写在文本框内则 `upstream_error`、退出 1。两者的文本框值相同。

**复验要求**：卡片、挑战和空榜判定共用有效页面上下文；非活动模板和文本框内容不能生成票或触发组件判断。外部有空榜时成功 0 条；无其他有效信号时 `invalid_response`；外部正常卡片仍保留。

### 3. Bing 把搜索参数的值当成挑战参数名

`providers/bing_web.ts:69,98–100,385–390`。`BING_CHALLENGE_ACTION_RE` 中 `.*__cf_chl_` 扫描整个 `action`，没有区分查询参数名和值。固定搜索词和 `<input name=q value="__cf_chl_tk">`，改变同一搜索表单的 `action`：

| `action` | 加普通 `li.b_algo` | 加 `li.b_no` |
|---|---|---|
| `/search` | 成功 1 条 | 成功 0 条 |
| `/search?q=__cf_chl_tk` | `upstream_error`、退出 1 | `upstream_error`、退出 1 |
| `/search?__cf_chl_tk=demo` | `upstream_error` | `upstream_error` |

第二行只有 `q`，其值只是搜索词，却与第三行真实参数名同判。**复验要求**：区分动作路径、参数名与查询值；第二行应与第一行相同，保留挑战路径和第三行的失败对照。

## 其他回归与工程检查

- **M3 标准流**：两种 MIME 均能忽略注释、通知和错 ID，正确处理后续多行终态。标准 SSE 服务端计划 3200 ms 后结束，CLI 超时 2 秒，跨块 CR、跨块 CRLF 两次调用分别约 226、271 ms 完成，服务端均观察到客户端提前关闭。`parallel_free.ts:146–220,358–392` 的回退路径与流式路径共享事件匹配逻辑，非标准 MIME 仍在 EOF 后解析。
- **已关闭项抽验**：M2 截断中文目标单独失败，混入合法目标后 `invalid_url:1` 且仅保留正确中文 URL；M4 结构化与文本错误/空数组互换均失败且无错误正文回显；B1 三家虚构 userinfo 均为 `request_error`、零请求；G1 两家标题只解码一次；G2 在 1970-01-01 窗口 `0.5` 秒计 `unknown_date:1`，第 1 秒保留。未在这些抽验中发现回归。

在 `~/workspace/platypus/source-code`，Node v24.22.1 / npm 10.9.4：

| 命令 | 结果 |
|---|---|
| `npm run typecheck` | 退出 0，`tsc --noEmit` 通过 |
| `npm run lint` | 退出 0，Biome 检查 37 个文件，未应用修复 |
| `npm test` | 退出 0，**38/38 通过**，失败、取消、跳过均 0，含 `search/search.test.ts:4983–5266` 的 4 组 Fix3 测试 |

按 `build.mjs` 参数内存打包（`write:false`），单文件、仅 `node:*` 外部导入，与当前 `scripts/platypus.js` 逐字节一致。SHA-256 `b81fb148cf83cdae04a08fbfa241c900808a14e32aeb18c1b0021654876fce17` 与 Fix3 报告一致。源码和发布文件集合、测试缓存内容、Quark 存档前后摘要均一致；未改代码或重写发布产物。

独立正式回放 **159 次**（M1 原例与对照 78、M3 及其他项 35、扩展与复核 28+18，含重复，不计预检查或工程测试）。在项目根执行 `node scripts/platypus.js --provider <渠道或all> --search <查询> --limit 10 --provider-timeout 2`。隔离子进程环境，三家 C 档基址指向本机回环，未加载 `.env`、未访问外网上游。`all` 下核对 11 家跳过，另两家 C 档返回 503；记录请求路径、`q`、成功列表、计数、错误类别与进程退出码。所有回放 `ai.status=disabled`，stderr 为空。存档变体为受控对照，不代表线上发生频率。

## [RISK ASSESSMENT]

**[Overall PR] 🔴 HIGH · 不可验收，不建议自动合入。** 请 HTML 适配器维护者复核以上三组 M1 对照。关键在 `search/run.ts:62–73` 和 `index.ts:180–184`：任一渠道成功即整批退出 0，不要求非空结果。适配器必须先确认挑战信号与结果属于当前页面，合榜不能纠正误报的成功或模板票。

> **Improve this review?** If feedback seems incorrect or irrelevant, update the
> repository's `.agents/skills/custom-codereview-guide.md` (with the `/codereview`
> trigger), then re-request review. The reviewer reads the guide from the PR head.
>
> **Resolve with AI?** Install the
> [iterate skill](https://github.com/OpenHands/extensions/tree/main/skills/iterate)
> and run `/iterate`.
>
> Was this review helpful? React with 👍 or 👎.
