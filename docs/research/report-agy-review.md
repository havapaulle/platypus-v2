# Platypus 交集抽象层独立复核报告

**结论：主体可用，可先内部试用，但不建议直接发布——有 2 个 P1 级行为缺陷必须先修。**

核心主链路（六家并发 RRF 融合、优先级与 RRF 系数分离配置、单渠道原生透传、旧命令兼容、四项新后筛字段、AnySearch 凭据安全隔离）实现干净、代码可读性高，且实测和构建产物与源码一致。但复核发现两个会影响真实使用的 P1 问题：

1. **优先级模式遇到「HTTP 200 但响应是业务错误/坏 JSON」时不会降级，直接整体报错退出 1。**
2. **`--provider all` 搭配单边超界日期（如 `--after 今天`）时，会因 Brave 哨兵倒置直接拒掉整个六家并发查询，哪怕 Brave 根本没配 key。**

另发现若干 P2/P3 级边界坑（私有公共后缀域名如 `github.io`/`readthedocs.io` 被拒、标题含 `<T>` 被当 HTML 标签删掉、`PLATYPUS_PRIORITY` 部分配置易踩默认权重坑、自动化测试未覆盖网络/降级/CLI 层）。下文按严重程度列出问题与证据。

---

## 一、必须修的问题（P1）

### P1-1：优先级模式收到 HTTP 200 业务错误或无效 JSON 时不降级

- **现象**：不指定 `--provider` 走优先级降级时，如果首选渠道返回 `HTTP 200` 但内容是业务错误（例如 AnySearch 的 `code !== 0`、或其他上游的 `{"error": ...}` / 损坏 JSON），程序会把该渠道标为 `status: "failed"`（`reason: "invalid_response"`），但**立即停止循环，不尝试下一家**，最终 `used_provider` 仍写着失败的那家，整个命令退出码 `1`。
- **位置**：`platypus/source-code/src/search/run.ts:63-70`
  ```ts
  if (s.mode === 'priority') {
    for (const { p, info } of entries) {
      votes = await execute(p, s, info, getConfig, timeout);
      // Stop on HTTP status, never on the number or relevance of hits.
      if (info.http_status === 200) {
        used_provider = p.name;
        break;
      }
    }
  }
  ```
- **证据（本地 mock 实测）**：让首选 Exa 返回 `HTTP 200 {"error":"quota_exceeded"}`，备选 Tavily 返回正常 200 结果：
  - 实际输出：`exit=1`，`used_provider="exa"`，`results=[]`，`exa={status:"failed", http:200, reason:"invalid_response"}`，`tavily={status:"skipped", reason:"not_needed"}`。
  - 对照：Exa 返回 `HTTP 200 {"results":[]}`（空榜）时，`exa.status="ok"`，不降级、`exit=0`；Exa 返回 `HTTP 500` 时，自动降级到 Tavily、`exit=0`。
- **原因与修法**：作者为了遵守「不做内容判断、空榜不降级」把终止条件写成了 `info.http_status === 200`。实际上只要改成 `if (info.status === 'ok')` 就能同时满足两条：正常空榜和后筛全空的 `info.status` 都是 `'ok'`（不会降级），而 HTTP 200 业务错误或解析失败的 `info.status` 是 `'failed'`（会正确降级到下一家）。

### P1-2：`--provider all` 单边日期超 Brave 哨兵范围时，整批 6 家直接失败

- **现象**：运行 `--provider all --search "test" --after 2026-12-25`（当天 UTC）或 `--before 1970-01-01` 时，程序在发请求前直接报错 `Brave 单边日期超过哨兵范围（1970-01-01 / 今天 UTC）` 并退出 `1`，其余 5 家（Exa、Tavily、Keenable、Perplexity、AnySearch）根本不执行。**即使系统根本没配置 `PLATYPUS_BRAVE_API_KEY`，也会报这个错。**
- **位置**：`platypus/source-code/src/search/plan.ts:55-57`、`platypus/source-code/src/search/run.ts:58-59`
  ```ts
  // plan.ts:55-57
  const time = dates(name, s.dates);
  if (!time && s.mode !== 'priority')
    throw new Error('Brave 单边日期超过哨兵范围（1970-01-01 / 今天 UTC）');
  ```
- **证据（CLI 实测）**：
  - 无任何 key 环境下执行 `node scripts/platypus.js --provider all --search test --after 2026-12-25`，直接 `exit=1`，stderr 报 Brave 哨兵错误。
  - `run.ts:58-59` 先对全部 6 家调 `plan()`，后调 `status()` 检查 key 是否配置，导致未配 Brave 也会被拦死。
- **修法**：仅在用户显式点名含 `brave`（尤其是单选 `--provider brave`）时预检拒绝；`--provider all`（以及未配置 Brave 时）应将 Brave 标记为 `skipped`（`reason: "brave_date_range"` 或 `"not_configured"`），放行其余 5 家正常并发融合。

---

## 二、建议修的问题（P2）

### P2-1：`--include_domains` / `--exclude_domains` 拒绝 `github.io`、`readthedocs.io` 等常见域名

- **现象**：传入 `--include_domains '["readthedocs.io"]'` 或 `'["github.io"]'`、`'["blogspot.com"]'` 会直接报错：`需要有效主机名，不接受协议、端口、路径、通配符或公共后缀`。
- **位置**：`platypus/source-code/src/search/options.ts:76`
  ```ts
  getDomain(ascii, { allowPrivateDomains: true })
  ```
- **证据（CLI 实测）**：`--include_domains '["readthedocs.io"]'` 返回 `exit=1`。因为 `tldts` 开启 `allowPrivateDomains: true` 后，把 Mozilla PSL 的私有托管后缀（`github.io`、`readthedocs.io`、`pages.dev`、`netlify.app`、`vercel.app`、`blogspot.com` 等）全部当成「纯公共后缀」拦截了。
- **修法**：改为 `{ allowPrivateDomains: false }`。标准 ICANN 公共后缀（`com`、`co.uk`、`com.cn` 等）依然会被拦截，同时允许用户按常见托管平台根域筛选。

### P2-2：`--title_contains` 会误删 `<T>`、`vector<int>` 等尖括号文本

- **现象**：对标题和用户输入都运行了 `display()`，里面的正则 `/<\/?[a-z][^<>]*>/giu` 会把所有形如 `<字母...>` 的内容当 HTML 标签删掉。
- **位置**：`platypus/source-code/src/search/options.ts:62-67, 160`
- **证据（CLI 实测）**：`--title_contains "<T>"` 直接报错 `--title_contains 不能是空标题`；若传 `--title_contains "vector<int>"`，实际只按 `"vector"` 匹配，导致大量误命中。
- **修法**：对用户输入 `--title_contains` 不应做去 HTML 标签处理（只做 NFC、合并空白、小写）；对上游标题也仅需对确实返回 HTML 高亮标签的渠道（如 Brave 的 `<strong>`）剥离已知内联标签，而非全局正则剥离所有 `<...>`。

### P2-3：配置项的两个易踩坑（默认权重遮蔽 + 空串报错）

- **位置**：`platypus/source-code/src/search/options.ts:7, 16-38`
- **证据（CLI 实测）**：
  1. **部分覆盖时小权重意外掉队**：默认权重是 `exa:6, tavily:5, keenable:4, perplexity:3, anysearch:2, brave:1`。如果用户想把 Tavily 放第一、Exa 放第二，写了 `PLATYPUS_PRIORITY='{"tavily":2,"exa":1}'`，实际执行顺序会变成 `keenable(4) → perplexity(3) → tavily(2) → anysearch(2) → exa(1) → brave(1)`。
  2. **空变量直接崩溃**：`.env` 或环境中若存在 `PLATYPUS_PRIORITY=""`（或 `PLATYPUS_RRF_COEFFICIENTS=""`），`options.ts:19` 只判 `raw === undefined`，导致直接抛 JSON 解析错误而不走默认值。
- **修法**：空串或纯空白应回退默认（`if (!raw?.trim()) return values;`）；对优先级配置，要么在文档最显眼处警告「填的权重必须大于 6 才能排到默认第一位」，要么把默认权重改为 `0.6 ~ 0.1` 或在配置中只写排序数组（如 `["tavily","exa"]`，未列出的按默认追加）——后者更不易出错。

### P2-4：单渠道透传参数会被通用解析器强制转成数字/布尔

- **现象**：统一入口调用 `parseOptions(args, 'search', [...])` 时，只把公共字符串字段加入了 `stringOptions`。单渠道透传专属参数时，若参数值是纯数字字符串（如 Keenable 的 `--query_time 1700000000`、`--session_id 12345`），会被 `parseValue()` 转成 JSON `number` 而不是 `string`，上游可能报类型错误。
- **位置**：`platypus/source-code/src/search/options.ts:132-139`；对比旧适配器 `platypus/source-code/src/providers/keenable.ts:134`（特意把这些字段标为 `STRING_OPTIONS`）。
- **修法**：文档中明确提示单渠道透传的纯数字/布尔样式字符串会被自动转类型（需要严格字符串类型时用旧命令 `search keenable`），或对已知字符串参数做例外。

---

## 三、可以后再说的问题（P3 / 观察项）

1. **自动化测试覆盖盲区**：`search.test.ts` 的 9 个用例全是纯函数单测（参数解析、计划生成、本地过滤与 RRF），**完全没有覆盖** `run.ts` 的 HTTP 执行、非 200 降级、超时、重定向、以及 `index.ts` 的命令行分流与退出码。本次 P1-1 就是因为没有 HTTP 层单测才漏掉的。建议后续补 4–5 个基于本地 `http.createServer` 的集成测试。
2. **`--url_contains` 传入大写主机名永远不命中**：`results.ts:89` 在 `new URL().href` 上做区分大小写匹配，而 `URL` 序列化会把主机名强制小写。用户写 `--url_contains EXAMPLE.COM` 会静默匹配不到任何结果（文档 `references/search.md:30` 已说明「主机小写，路径和查询区分大小写」，不算 bug，但易误解）。
3. **Keenable `--site_path` 未下推路径**：`plan.ts:61, 72` 只把 `s.site.host` 传给 Keenable 的 `site` 参数，没有按 `report-astra-fields.md` §3.1 下推完整 `host + path`。本地后筛仍保证 100% 准确，只是损失了 Keenable 单站路径的召回率。
4. **`dropped_by_reason.max_per_host` 仅统计 `limit` 截断之前**：`results.ts:207-229` 在凑满 `s.limit` 条后立即 `break`，排在 `limit` 之后的同主机候选不会计入 `max_per_host` 淘汰数，仍留在 `accepted` 里。不影响返回结果正确性，但审计统计含义略反直觉。
5. **Exa 多域名时透传 `--includeDomains` 不触发冲突检查**：`plan.ts:68` 仅在 `domains.length === 1` 时生成 `params.includeDomains`；若同时传 `--include_domains '["a.com","b.com"]'` 和 `--includeDomains '["a.com"]'`，不会报冲突错误。

---

## 四、核对实现报告与实测验证

### 4.1 自动化检查与构建一致性（全部通过）

在 `/home/hatch/workspace/platypus/source-code` 实跑结果：

| 检查项 | 命令 | 结果 |
|---|---|---|
| TypeScript 类型检查 | `npm run typecheck` | 通过（0 错误） |
| Biome Lint/格式检查 | `npm run lint` | 通过（26 文件 0 问题） |
| 单元测试 | `npm test` | 通过（9/9，40 ms） |
| 单文件构建一致性 | `npm run build` 前后比对 `sha256sum ../scripts/platypus.js` | 一致（`d0db58f3...`，226612 字节） |

### 4.2 抽查实测结果（通过 `--env .env` 调用，共 5 项）

| 实测项 | 命令摘要 | 退出码 / 耗时 | 核对结果 |
|---|---|---|---|
| 1. `--provider all` 并发融合 | `--provider all --search "TypeScript handbook" --limit 3` | `0` / 2.63s | **通过**。六家全 200（最慢 AnySearch 2.43s，确认真并发）；每家请求 3 实回 3，去重后 13 候选截 3；第 1 名获 Perplexity+AnySearch+Brave 三家第 1 票，分数 `0.04918032786885246`（精确等于 `3/61`），第 2/3 名分别为 `2/62`、`2/63`。 |
| 2. 并发验证两项新字段 | `--provider exa,tavily --search "Python 3 tutorial" --title_contains PYTHON --max_per_host 1 --limit 3` | `0` / 1.72s | **通过**。两家各请求 6 条（触发 `min(2×3, 10)` 扩池），返回 3 条标题均含 `python`（忽略大小写），3 个主机各不相同（`docs.python.org`、`www.justacademy.co`、`dev.programiz.com`），同分按原位次+规范 URL 字典序稳定排序。 |
| 3. 单渠道专属参数透传 | `--provider tavily --search "NASA Artemis" --topic news --limit 2` | `0` / 1.23s | **通过**。`mode="single"`、`score=null`，返回 2 条均带 GMT `published_at`（Tavily 默认 general 榜不返回该字段），证实 `--topic news` 透传生效。 |
| 4. 多渠道带专属参数报错 | `--provider exa,tavily --search "NASA Artemis" --topic news --limit 2` | `1` / 0.13s | **通过**。发请求前预检拦截，stderr 明确提示仅可在 `--provider` 指定单一渠道时透传。 |
| 5. 优先级模式（省略 `--provider`） | `--search "Node.js fetch" --limit 2` | `0` / 1.38s | **通过**。`mode="priority"`、`used_provider="exa"`、`score=null`，仅请求 Exa（1.19s），其余 5 家均为 `skipped`（`not_needed`，`requested=0`）。 |

### 4.3 对实现报告声称内容的核对

- **属实部分**：构建与 9/9 测试属实；六家范围（含 AnySearch，不含 zhihu/doubao/ollama/jina）与代码一致；旧命令 `search <provider> --query` 走独立分支 `nativeSearch`，行为未改；AnySearch 非 200 响应体直接 `body.cancel()` 不读取、解析错误统一返回 `'invalid_response'`，无凭据泄漏风险；RRF 公式、原位次不重编、同家去重留最前合格票与代码一致。
- **未测到或偏乐观部分**：
  1. 报告声称的 24/24 实测没有留存原始日志可供离线复核，且表格中部分单元格（如 Exa `site_path`、Brave/Perplexity `url_contains`）淘汰数为 0（报告本身已坦诚说明）。
  2. 报告把「HTTP 200 业务错误不降级」写成了待确认假设（§4 第 3 条），但在实现上这会导致 AnySearch 返回 `HTTP 200 {code:1}` 时直接把优先级模式整挂（见 P1-1）。
  3. 报告把「`all` 遇 Brave 单边越界预检报错」也写成了待确认假设（§4 第 4 条），但实际影响比描述更重：连未配置 Brave 时都会把 `all` 拖垮（见 P1-2）。

---

## 五、边界规则逐项核查表

| 核查点 | 当前实现行为 | 代码位置 | 评价 |
|---|---|---|---|
| `limit` 语义 | 最终总返回数（默认 5，范围 1–50）；无后筛每家请求 `min(limit, 10)`，有后筛请求 `min(2×limit, 10)`，不补页，不足填 `shortfall` | `options.ts:169`, `plan.ts:59`, `results.ts:227` | 符合要求 |
| `max_per_host` 作用域 | **全局**（RRF 合榜排序后、`limit` 截断前按完整主机名计数，忽略端口，`www` 与子域分开） | `results.ts:207-218` | 符合要求 |
| `site_path` 匹配 | 精确主机（小写/IDNA/去末点，不含子域）；路径区分大小写、去输入尾斜杠；根路径匹配全站，非根匹配相等或 `path/` 前缀；不展开 `%2F`，拒绝协议/端口/查询/片段/通配符/点段 | `options.ts:91-105`, `results.ts:81-86` | 符合要求 |
| 标题/网址含词大小写 | `title_contains` 忽略大小写（NFC+去空白+去标签）；`url_contains` 区分大小写（在规范化主机小写的 `url.href` 上匹配） | `options.ts:62-67, 160`, `results.ts:87-89` | 标题有 `<T>` 误删坑（P2-2） |
| `after`/`before` 边界 | **不含当天**（开区间 `after < day < before`）；5 家原生下推后不再二次复核 | `options.ts:161-165`, `plan.ts:22-50` | 符合设计，文档已写清 |
| 降级触发条件 | 优先级模式按权重降序；未配置/Brave 越界跳过；请求失败/超时/非 200（含重定向）降级；空榜不降级 | `run.ts:63-70` | **HTTP 200 业务错误不降级（P1-1）** |
| 部分失败退出码 | 并发至少 1 家 `status==="ok"` 退出 `0`（含筛空）；全失败/跳过退出 `1` 并向 stdout 输出结构化 JSON；预检错误写 stderr 退出 `1` | `run.ts:77`, `index.ts:162-167` | 符合要求 |
| AnySearch 日期后筛 | 不下推；本地要求带时区的绝对 ISO 时间转 UTC 日再比 `after < day < before`，缺日期/无时区/相对时间记 `unknown_date` 淘汰 | `results.ts:62-72, 90-95` | 符合设计 |
| 配置易用性 | `PLATYPUS_PRIORITY` 与 `PLATYPUS_RRF_COEFFICIENTS` 两个独立 JSON 变量，支持多 `--env` 覆盖 | `config.ts:6-12`, `options.ts:16-38` | 职责清晰，但有小权重遮蔽与空串报错坑（P2-3） |

---

## 六、给 Zen 的决策建议

1. **发版前必做**：修掉 **P1-1**（优先级终止条件改为 `info.status === 'ok'`）和 **P1-2**（`--provider all` 时 Brave 哨兵越界改为单家 `skipped`，且先判是否配置 key）。两处改动都很小（各几行代码），改完后补上本地 mock HTTP 集成测试即可达到可发布状态。
2. **顺手一起修（推荐）**：把 **P2-1**（`allowPrivateDomains: false`）、**P2-2**（不对 `--title_contains` 用户输入剥 `<...>`）和 **P2-3**（空配置串回退默认）一并修掉，都是 1–3 行改动，能避免上线后很常见的误报。
3. **以后再说**：Keenable `site_path` 路径下推优化、单渠道字符串参数类型保留、`max_per_host` 统计口径微调、以及未来如果用户觉得 `--after`/`--before` 不含当天反直觉再考虑加互斥的闭区间参数。
