# Platypus 四项修复独立复核报告

**结论：四处修复全部到位、无新引入阻塞问题，可以发布。**（发版前唯一建议顺手处理的是同步 `SKILL.md` 里两处旧描述，不改代码也不阻塞发布。）

经源码逐行核对、本地重新跑完 typecheck / lint / 16 项自动化测试 / 构建产物 SHA-256 比对，以及真实 key 实测与本地 HTTP 服务构造测试，结论如下：

1. **并发模式单家隔离（P1-2）**：**通过**。`--provider all --after 2026-12-25`（当天 UTC）只跳过 Brave，其余五家正常并发返回并退出 `0`；单选 `--provider brave` 仍在请求前预检拦截。
2. **成功/失败判断下推适配器层（P1-1）**：**通过**。聚合层不再看 `http_status`，只认适配器 `run()` 返回的 `ok`；HTTP 200 业务错误、坏 JSON、全无效 URL 均自动降级，正常空榜与后筛全空不降级。
3. **默认全 1 同权随机与空配置容错（P2-3）**：**通过**。默认六家权重全 1、同权随机选且降级不重复；部分配置时未配置项按 1 算；`PLATYPUS_PRIORITY=""` 或纯空白不再报错。
4. **标题保留尖括号原文（P2-2）**：**通过**。`display()` 已移除删标签正则，`<T>`、`vector<int>` 按原文匹配，同时 Brave 摘要仍单独保留去高亮标签行为。
5. **修复报告核对**：`report-astra-fix.md` 所述改动、文件列表、测试数量及验证结论均与代码和实测一致；旧命令 `search <provider> --query` 与 AnySearch 凭据安全隔离未被破坏。

---

## 一、四项修复逐项核查

### 1. 并发模式一家失败不影响另一家（原 P1-2）

- **代码核对**：
  - `source-code/src/search/plan.ts` 仅在 `s.mode === 'single'` 时对 Brave 单边日期超哨兵抛错；非单选模式返回 `time: null`。
  - 新增的 `source-code/src/search/adapters.ts`（`prepare()`）逐家独立做规划和配置检查：缺 key 记 `not_configured`，Brave 日期越界记 `brave_date_range`，其他单家规划异常记 `plan_failed`（仅 `single` 模式直接抛出），均记为 `skipped` 且不发请求，不阻断其他渠道。
- **真实 key 实测**：
  - 执行 `--env .env --provider all --search "Node.js fetch" --after 2026-12-25 --limit 3`（当天 UTC 为 `2026-12-25`）：退出码 `0`，耗时 `3.35s`，stderr 为空。
  - 结果：Brave 为 `skipped / brave_date_range`（未发请求）；其余 5 家全部 HTTP 200 成功（Exa 返回并保留 3 条，Tavily/Keenable/Perplexity 为正常空榜，AnySearch 返回 6 条经本地日期后筛淘汰）。
  - 对照测试：单选 `--provider brave --search "test" --after 2026-12-25` 仍在请求前预检报错退出 `1`（`Brave 单边日期超过哨兵范围`）；本地 mock 也验证了 Brave 未配 key 时原因为 `not_configured`，同样不阻塞其他渠道。
- **判定**：**已修好**。

### 2. 成功/失败判断下推适配器层（原 P1-1）

- **代码核对**：
  - `source-code/src/search/adapters.ts` 把单家请求、HTTP 200 检查、JSON 解析与响应结构校验（含 `root.error`、AnySearch `code !== 0`、Brave 网页/新闻块及空榜判定、全无效 URL）封装在 `adapter.run()` 内，返回 `{ ok, votes }`。
  - `source-code/src/search/run.ts` 聚合层完全不再读取 `http_status` 或 `info.status`，优先级模式取第一家 `result.ok === true`，并发模式保留所有 `result.ok === true`，至少一家成功即整体 `ok: true`（退出 `0`）。
  - 安全检查：非 200 响应仍直接 `body.cancel()` 不读正文；200 业务错误或坏 JSON 统一返回安全原因 `invalid_response`，不泄露响应正文或 JSON 解析片段，AnySearch 凭据安全边界保持完好。
- **本地 HTTP 服务构造验证**（直测编译产物 `scripts/platypus.js`，不加载 `.env`）：

| 构造场景（Exa 权重 5，Tavily 权重 2） | 实际请求顺序 | 退出码 | 结果核对 |
|---|---|---:|---|
| Exa 返回 HTTP 200 `{"error":"quota_exceeded"}` | Exa → Tavily | `0` | Exa `failed / invalid_response (http=200)`，自动降级到 Tavily 返回 1 条 |
| Exa 返回 HTTP 200 坏 JSON `{broken json` | Exa → Tavily | `0` | Exa `failed / invalid_response`，自动降级到 Tavily 返回 1 条 |
| Exa 返回 HTTP 200 全部无效 URL | Exa → Tavily | `0` | Exa `failed / invalid_response`，自动降级到 Tavily 返回 1 条 |
| Exa 返回 HTTP 200 正常空榜 `{"results":[]}` | 仅 Exa | `0` | Exa `ok`，`used_provider="exa"`，Tavily 未请求（`requested=0`） |
| Exa 返回 200 有效结果但被 `--title_contains` 筛空 | 仅 Exa | `0` | Exa `ok`（`received=1`），不降级，Tavily 未请求 |
| 并发 `--provider exa,tavily`，Exa 200 业务错误 + Tavily 正常 | 两家并发 | `0` | Exa `failed`，Tavily `ok`，正常返回 Tavily 结果 |
| 并发 `--provider exa,tavily`，两家均 200 业务错误 | 两家并发 | `1` | stdout 输出结构化状态 JSON（`没有成功渠道，请检查 providers`） |

- **判定**：**已修好**。

### 3. 默认权重全 1、同权随机、空 `PLATYPUS_PRIORITY` 不报错（原 P2-3）

- **代码核对**：
  - `source-code/src/search/options.ts` 中 `weights()` 对 `PLATYPUS_PRIORITY` 为空串或纯空白直接返回空 Map，不再报错。
  - `selection()` 为 6 家各取 `priority.get(name) ?? 1`，并提前为每家生成独立随机数 `tie = Math.random()`，按权重降序、同权按 `tie` 升序排列（预生成随机数避免了排序比较器不稳定的问题），降级沿用该顺序不重复。
- **真实 key + 本地构造验证**：
  - 真实 CLI 连续 3 次省略 `--provider`（前两次无优先级配置，第三次显式 `PLATYPUS_PRIORITY=""`），分别随机选中 `anysearch`、`perplexity`、`exa`，均只请求 1 家、HTTP 200、返回 2 条、退出 `0`。
  - 本地 mock（Exa + Tavily）：无权重配置连跑 20 次，Exa 9 次、Tavily 11 次；配置 `{"tavily":2}` 连续 5 次均首选 Tavily（高于未配置的默认 1）；配置 `{"exa":0.5}` 连续 5 次均首选 Tavily（默认 1 高于 0.5）；`PLATYPUS_PRIORITY=""` 与 `"   "` 均正常退出 `0`。
- **判定**：**已修好**。

### 4. 取消标题删 HTML 标签正则（原 P2-2）

- **代码核对**：
  - `source-code/src/search/options.ts` 中 `display()` 已去掉 `/<\/?[a-z][^<>]*>/giu`，保留 HTML 实体解码、NFC 归一化与空白合并。
  - `source-code/src/search/results.ts` 仅在 Brave 的 `description`（摘要）处理处保留去标签正则，标题与 `--title_contains` 均保留尖括号原文。
- **本地构造验证**（直测编译产物 `scripts/platypus.js`）：
  - `--title_contains "<T>"`：退出 `0`，精准只命中 `List<T> Guide`（不再报空标题错误）。
  - `--title_contains "vector<INT> api"`：退出 `0`，精准只命中 `Vector<int> API`（源标题 `Vector<int>   API`），未误命中 `vector<float> API` 和 `vector API`。
  - `--title_contains "<b>bold & clean</b>"`：退出 `0`，命中 `<b>Bold &amp; Clean</b>`。
  - Brave 渠道对照：标题 `Generic <T> Docs` 保留 `<T>` 并能被 `--title_contains "<T>"` 命中，摘要 `Use <strong>List&lt;T&gt;</strong> here` 正确剥掉 `<strong>` 并解码实体为 `Use List<T> here`。
- **判定**：**已修好**。

---

## 二、自动化检查、构建一致性与回归实测

### 2.1 自动化检查与构建产物比对（全部通过）

在 `/home/hatch/workspace/platypus/source-code`（Node.js `v24.22.1`）实跑：

| 检查项 | 命令 | 实跑结果 |
|---|---|---|
| TypeScript 类型检查 | `npm run typecheck` | 通过，0 错误 |
| Biome Lint / 格式检查 | `npm run lint` | 通过，27 个文件 0 问题 |
| 自动化测试 | `npm test` | **16/16 通过**（0 跳过，耗时 ~57ms）；已补上 `run.ts` 聚合/降级层的回归测试 |
| 单文件构建一致性 | `npm run build` 前后比对 `../scripts/platypus.js` | SHA-256 完全一致（`778da9a3...`，226,847 字节） |

### 2.2 其余真实 key 回归实测（通过 `--env .env`）

| 实测项 | 命令摘要 | 退出码 / 耗时 | 核对结果 |
|---|---|---:|---|
| 正常六家并发融合 | `--provider all --search "TypeScript handbook" --limit 3` | `0` / 2.32s | **通过**。六家全 HTTP 200（每家请求 3 回 3），去重后 14 候选截 3；第 1 名获 Perplexity+AnySearch+Brave 三家第 1 票，分数 `0.04918...`（`3/61`）。 |
| 单渠道专属参数透传 | `--provider tavily --search "NASA Artemis" --topic news --limit 2` | `0` / 0.80s | **通过**。`mode="single"`、`score=null`，返回 2 条均带 GMT `published_at`，确认 `--topic news` 透传生效。 |
| 旧原生命令回归 | `search exa --query "TypeScript handbook" --numResults 2` | `0` / 1.10s | **通过**。返回 Exa 原始结构（含 `requestId`/`resolvedSearchType`/`results` 共 2 条），无统一入口包装字段。 |

---

## 三、发版前提示与未改动项说明

没有发现新的 P0/P1 缺陷。以下两点属于非阻塞提醒，供 Zen 拍板：

1. **`SKILL.md` 有两处旧文案未同步（建议发版前顺手改一下）**：astra 按源码 README 约定未改用户维护的 `SKILL.md`（仅更新了 `references/search.md` 和 `references/config.md`）。目前 `SKILL.md` 第 42 行仍写「`非 200 再试下一家`」、第 51 行仍写「`默认优先级从高到低`」，与现行行为不一致，容易误导读 `SKILL.md` 的 Agent。
2. **`PLATYPUS_RRF_COEFFICIENTS=""` 仍会报 JSON 解析错误**：`options.ts` 仅对 `PLATYPUS_PRIORITY` 放行空串/纯空白（严格按本次要求），`PLATYPUS_RRF_COEFFICIENTS=""` 在并发模式下仍会报错退出 `1`。`references/config.md` 已提示不要留空键，不阻塞发版，后续迭代顺手对齐即可。
3. **本次明确不修的旧项仍原样保留**：P2-1（`allowPrivateDomains: true` 拒绝 `github.io`/`readthedocs.io` 等私有公共后缀）、P2-4（单渠道透传纯数字字符串会转数字）、以及上轮 P3 观察项按范围未改动，仍存在。
