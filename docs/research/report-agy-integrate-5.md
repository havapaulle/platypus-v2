# Platypus 五家新渠道接入与权重/RRF 系数落地报告

> 完成日期：2026-12-25 ｜ 目标项目：`~/workspace/platypus/` ｜ 构建产物：`scripts/platypus.js`（已重建）
> 本报告不含任何 API Key 或凭据值。

---

## 一、交付摘要

1. **五家新渠道完整接入**：`epochal`、`parallel`、`you`、`tinyfish`、`linkup`，均已完成 provider adapter（`source-code/src/providers/*.ts`）、CLI 注册（`src/index.ts`）、统一搜索规划与解析（`src/search/{options,plan,adapters,results}.ts`）、文档（`references/provider/<渠道>/{common,advanced}.md`）及单元测试（`src/search/search.test.ts`）。
2. **`all` 模式与默认优先级候选更新**：按 2026-12-25 纠正定义，全部 11 家网页搜索渠道均进 `all` 与默认优先级，仅排除 `zhihu`、`doubao` 两个特殊渠道（`ollama` 保留旧原生命令，`jina` 暂未注册）。
3. **默认优先级权重与 RRF 系数落地**：内置默认分档权重（第一梯队 2、其余 1）与默认 RRF 系数（主力 1.5、Brave/Tavily 1.0、You.com 0.8、AnySearch/TinyFish/Linkup 0.5），同时支持 `PLATYPUS_PRIORITY` / `PLATYPUS_RRF_COEFFICIENTS` 独立覆盖。
4. **顺带修复全部落地**：
   - **Brave 域名限定 bug**：统一层将 `--include_domains` / `--site_path` 主机下推为 `site:` 查询语法（单域 `site:host`，多域 `(site:a OR site:b)`，合并长度 ≤ 400 字符），实测从 3/10 恢复至 **10/10** 满额合规。
   - **`PLATYPUS_RRF_COEFFICIENTS=""` 空串报错**：改为与 `PLATYPUS_PRIORITY` 一致，空串或纯空白视作未配置并使用内置默认值。
   - **SKILL.md / references/search.md / references/config.md 同步**：更新 11 家渠道名单、权重/系数说明、备选标注，删除「英文资料优先使用 AnySearch」及「非 200 再试下一家」等旧文案。
5. **全量验证通过**：`tsc --noEmit`、`biome check`、26 项单元测试、`npm run build` 全部通过；真实 Key 实测覆盖 `list`、5 家单渠道统一调用、Brave 域名修复、原生命令、11 家 `all` 并发融合、默认优先级降级（含 `PLATYPUS_RRF_COEFFICIENTS=""`），全部 100% 通过。

---

## 二、权重、RRF 系数与默认参数最终定稿

### 2.1 优先级权重与 RRF 系数

| 档位 | 渠道 | 进 `all` / 默认优先级 | 默认优先级权重 | 默认 RRF 系数 | 定位说明 |
| --- | --- | :---: | :---: | :---: | --- |
| **第一梯队（主力）** | `exa`、`keenable`、`perplexity`、`epochal`、`parallel` | 是 | **2** | **1.5** | 主力档；权重 2 保证优先级模式先从 5 家主力中随机选，RRF 1.5 使主力单票得分高出兜底档 50%（平衡权威度与多源共识，避免 2.0 过度压制双源命中） |
| **兜底档** | `brave`、`tavily` | 是 | **1** | **1.0** | 常规降级兜底 |
| **兜底档（中低）** | `you` | 是 | **1** | **0.8** | 低延迟/新闻/日期区间兜底，系数中低以防单站刷屏主导合榜 |
| **低权/备选档** | `anysearch`、`tinyfish`、`linkup` | 是 | **1** | **0.5** | `anysearch` 为低权补充源；`tinyfish`/`linkup` 为备选渠道（约 70 分档、额度尚可，主力不可用时兜底） |
| **特殊渠道** | `zhihu`、`doubao` | **否** | — | — | 仅原生显式调用，不进 `all` 与默认优先级 |

> **系数选值说明**：主力档定为 **1.5**（处于建议区间 1.5–2.0 下界）。在 `score = Σ coef / (60 + rank)` 下，1 家主力第 1 名得分 `1.5/61 ≈ 0.0246`，高于 1 家兜底第 1 名 `1.0/61 ≈ 0.0164`，同时低于 2 家兜底共同命中 `2.0/61 ≈ 0.0328`，既抬高第一梯队权重，又保留跨源共识优势。

### 2.2 全渠道统一模式默认参数（中级努力 / Markdown / 高亮优先）

| 渠道 | 搜索努力程度默认 | 格式与摘录控制默认 | 备注 |
| --- | --- | --- | --- |
| `exa` | `type: "auto"` | `contents: { highlights: true }` | 只取 Markdown 高亮与 URL |
| `keenable` | `mode: "pro"` | `snippet_max_length`（180–10000 同步 `--snippet_max_chars`） | 已清洗正文片段 |
| `perplexity` | `search_type: "web"` | 上游清洗 snippet | 标准中档网页检索 |
| `tavily` | `search_depth: "basic"` | 上游清洗 `content` | 中级努力，不拉整页 |
| `brave` | `result_filter: "web"` | 剥离 HTML 标签后的 `description` | 域名下推 `site:` |
| `anysearch` | 默认通用路由 | `format: "markdown"` | Markdown 摘录 |
| `epochal` | 默认 live 档（无 effort 参数） | `include_text: false` + `max_snippet_characters` | 禁止整页原文，输出控长 Markdown 摘录 |
| `parallel` | **锁 `mode: "fast"`** | Markdown `excerpts[]` 拼接 | 控费优先（$1/千次 vs `advanced` $5/千次） |
| `you` | 默认 POST 搜索 | `extraction: { extraction_mode: "highlights" }`，含中文自动 `language: "ZH-HANS"` | 只取高亮片段，不抓整页 |
| `tinyfish` | 默认普通 Web（不设 `domain_type`/不抓页） | 上游 `snippet` | 备选渠道 |
| `linkup` | `depth: "standard"` | `outputType: "searchResults"` | 中级努力，输出摘录而非直答 |

---

## 三、五家新渠道交集字段映射表

> 所有渠道的 `--title_contains`、`--url_contains`、`--max_per_host`、`--snippet_max_chars`、精确 `--site_path` 路径与本地域名复核均在统一层本地执行；下表列出上游原生下推与二次筛选模拟策略。

### 3.1 Epochal（`POST https://api.epochal.com/v1/search`，`x-api-key`）

| 交集字段 | 上游映射 | 原生 / 模拟 | 说明 |
| --- | --- | :---: | --- |
| `--search` | `query` | 原生 | 1–1000 字符 |
| `--limit` | `num_results` | 原生 | 统一层 `min(10, limit * (filter ? 2 : 1))` |
| `--include_domains` | `domains` | 原生 + 本地复核 | 最多与排除合计 200 项 |
| `--exclude_domains` | `exclude_domains` | 原生 + 本地复核 | 同上 |
| `--site_path` | `domains: [host]` | 主机原生 + 路径本地 | 精确主机与路径段本地核验 |
| `--after` / `--before` | `published_after: L+"T00:00:00Z"` / `published_before: U+"T23:59:59Z"` | 原生双边 | RFC 3339 时间戳 |
| `--snippet_max_chars` | `max_snippet_characters`（1–10000）+ 本地码点截断 | 原生 + 本地 | 同时默认 `include_text: false` |
| 结果字段 | `results[].{title, url, snippet, published_at}` | 原生 | 未知请求字段上游严报 400 |

### 3.2 Parallel（`POST https://api.parallel.ai/v1/search`，`x-api-key`）

| 交集字段 | 上游映射 | 原生 / 模拟 | 说明 |
| --- | --- | :---: | --- |
| `--search` | `search_queries: [query]` | 原生 | 原生命令 `--query` 同样自动转数组 |
| `--limit` | `advanced_settings.max_results` | 原生 | 统一层上限 10，防超额加价 |
| `--include_domains` | `advanced_settings.source_policy.include_domains` | 原生 + 本地复核 | — |
| `--exclude_domains` | `advanced_settings.source_policy.exclude_domains` | 原生 + 本地复核 | — |
| `--site_path` | `source_policy.include_domains: ["host/path"]` | 原生前缀 + 本地精核 | `fast` 支持路径前缀，本地再核精确主机与段界 |
| `--after` | `advanced_settings.source_policy.after_date: L` | 原生 | — |
| `--before` | 无原生发布日期上界 | **本地模拟** | 按 `publish_date` 本地筛选（缺日期记 `unknown_date`，越界记 `outside_dates`），触发候选倍取 |
| 结果字段 | `results[].{title, url, excerpts.join("\n\n") → snippet, publish_date → published_at}` | 原生 | 200 且 `type:"error"` 归 `upstream_error` |

### 3.3 You.com（`POST https://ydc-index.io/v1/search`，`X-API-Key`）

| 交集字段 | 上游映射 | 原生 / 模拟 | 说明 |
| --- | --- | :---: | --- |
| `--search` | `query`（含汉字自动补 `language: "ZH-HANS"`） | 原生 | 规避中文默认英文检索导致的低质结果 |
| `--limit` | `count` | 原生 | — |
| `--include_domains` / `--exclude_domains` | `include_domains` / `exclude_domains` | 原生（互斥降级）+ 本地 | 上游两者互斥：同时指定时仅下推 `include_domains`，排除走本地 |
| `--site_path` | `include_domains: [host]` | 主机原生 + 路径本地 | — |
| `--after` + `--before`（双边） | `freshness: "${L}to${U}"` | 原生 | 支持同日 `L=U` |
| 单边 `--after` 或 `--before` | 无原生开放区间 | **本地模拟** | 按 `page_age` 本地筛选（兼容无时区 ISO 日历日），触发候选倍取 |
| 结果字段 | `results.web[].{title, url, contents.highlights \|\| snippets \|\| description → snippet, page_age → published_at}` | 原生 | 默认 `extraction: { extraction_mode: "highlights" }` |

### 3.4 TinyFish（`GET https://api.search.tinyfish.ai/`，`X-API-Key`，备选渠道）

| 交集字段 | 上游映射 | 原生 / 模拟 | 说明 |
| --- | --- | :---: | --- |
| `--search` | `query` | 原生 | URL query 参数 |
| `--limit` | 无原生条数参数（每页固定约 10 条） | **本地模拟** | 只拉第一页，本地过滤后截断至 `limit` |
| `--include_domains` / `--exclude_domains` | 逗号分隔串 `include_domains` / `exclude_domains` | 原生 + 本地 | 两串合计 > 1000 字符时退回全本地，不截断域名 |
| `--site_path` | `include_domains: host` | 主机原生 + 路径本地 | — |
| `--after` / `--before` | `after_date: L` / `before_date: U` | 原生双边 | 支持单边与同日闭区间 |
| 结果字段 | `results[].{title, url, snippet, date → published_at}` | 原生 | 摘要偏短（约 150–200 字） |

### 3.5 Linkup（`POST https://api.linkup.so/v1/search`，`Authorization: Bearer`，备选渠道）

| 交集字段 | 上游映射 | 原生 / 模拟 | 说明 |
| --- | --- | :---: | --- |
| `--search` | `q` | 原生 | 原生命令 `--query` 自动转 `q` |
| `--limit` | `maxResults` | 原生 | — |
| `--include_domains` / `--exclude_domains` | `includeDomains` / `excludeDomains` | 原生 + 本地复核 | 强制本地复核防上游域名漏出 |
| `--site_path` | `includeDomains: [host]` | 主机原生 + 路径本地 | — |
| `--after` / `--before` | `fromDate: L` / `toDate: U` | 原生（同日走模拟） | 要求日期 > 1970-01-01（越界单选报错，多选记 `linkup_date_range` 跳过）；**同日窗口（L=U）** 上游报 400，改为仅下推 `toDate=U` + 本地按 `publishedAt === L` 精筛 |
| 结果字段 | `results[].{name → title, url, content → snippet, publishedAt → published_at}` | 原生 | 默认 `depth: "standard"`、`outputType: "searchResults"` |

### 3.6 失败透传与脱敏

五家新渠道均已纳入统一层 `REDACT_ERROR_BODY_PROVIDERS` 与各自原生 adapter 的安全错误处理：非 HTTP 200 时直接 `response.body?.cancel()` 不读取、不转发上游错误正文，仅返回 `HTTP <status>` 与安全校验后的 `X-Request-Id`；`sanitizeReason` 补充覆盖 `ek_` 前缀脱敏；全部纳入 `failures[]` / `skipped[]` 契约与 `kind` 分类。

---

## 四、验证与真实 Key 实测结果

### 4.1 静态检查、单元测试与构建

- `npm run typecheck` (`tsc --noEmit`)：通过
- `npm run lint` (`biome check src build.mjs`)：32 文件 0 错误
- `npm test`：26/26 全部通过（涵盖 11 渠道默认权重/RRF、空串 `PLATYPUS_RRF_COEFFICIENTS=""`、Brave `site:` 注入、5 家新渠道规划/解析/本地日期边界/非 200 脱敏）
- `npm run build`：已重新打包 `/home/hatch/workspace/platypus/scripts/platypus.js`

### 4.2 真实 Key 端到端实测

| 用例 | 模式 | 结果 | 耗时 | 关键观测 |
| --- | --- | :---: | ---: | --- |
| `list` | 列表 | 通过 | 109 ms | 返回 13 家已配置渠道（含全部 5 家新渠道） |
| `single:epochal` | 统一单家 | HTTP 200 | 1,463 ms | 3/3 结果，snippet 949–977 字符，全带 ISO 日期 |
| `single:parallel` | 统一单家 | HTTP 200 | 1,006 ms | 锁定 `fast`，3/3 结果（含 `nodejs.org`），snippet 1000 字符 |
| `single:you_zh` | 统一单家（中文） | HTTP 200 | 1,383 ms | 自动 `language=ZH-HANS` + `highlights`，#1 命中 `gov.cn` 官方公告，3/3 |
| `single:tinyfish` | 统一单家 | HTTP 200 | 2,319 ms | 上游返 10 条，本地截断为 3 条（含 `nodejs.org`） |
| `single:linkup` | 统一单家 | HTTP 200 | 2,675 ms | `standard` + `searchResults`，3/3 结果，snippet 1000 字符 |
| `single:brave_domain_fix` | 统一单家（限域） | HTTP 200 | 1,529 ms | `--include_domains '["nextjs.org"]'` 下推 `site:nextjs.org`，**rx=10 / acc=10（10/10 全合规）** |
| `native:epochal` | 原生 `search` | HTTP 200 | 1,659 ms | 2 条结果，首条 `nodejs.org/learn/getting-started/fetch` |
| `native:you` | 原生 `search` | HTTP 200 | 1,746 ms | 2 条结果，首条 `hrss.sz.gov.cn` |
| `all_fusion` | `all` 11 家融合 | **11/11 全 200** | 3,970 ms | 0 failure、0 skipped、42 unique candidates；#1 获 6 家合票（score 0.09405）；RRF 系数 1.5/1.0/0.8/0.5 全生效 |
| `priority_default` | 默认优先级 + 空串 `PLATYPUS_RRF_COEFFICIENTS=""` | HTTP 200 | 1,760 ms | 空串不报错；第一梯队随机命中 `epochal`（1,565 ms），返回 `usb.org` 官方 PDF；其余 10 家 `not_needed` 跳过，且 5 家权重 2 渠道均排在 6 家权重 1 渠道之前 |

> Parallel 实测严格控量：全场仅发 2 次 `fast` 请求（1 次单渠道 + 1 次 `all` 融合）。

---

## 五、已知限制与风险提示

1. **Epochal**：额度与超额计费规则未公开确认；首次冷连接偶发偏慢；极少数 PDF 标题可能取到页眉（如本次 `usb.org` PDF 标题为 `CONTACTS:`）。
2. **Parallel**：绑卡按量计费且超额自动扣费（无硬停），虽已默认锁定 `fast`（$1/千次），进入 `all` 并发后每次 `all` 调用都会消费 1 次，请关注账户余额与账单；原生无发布日期上界，`--before` 走本地过滤时缺失 `publish_date` 的结果会被丢弃。
3. **You.com**：注册/验证赠金为限时一次性额度（非月续）；`include_domains` 与 `exclude_domains` 互斥；单边日期筛选走本地 `page_age` 过滤（无时区时间戳按原日历日比较）。
4. **TinyFish / Linkup（备选渠道）**：质量约 70 分档，已通过权重 1、RRF 系数 0.5 压低对合榜的影响；TinyFish 无原生条数参数且摘要偏短；Linkup 存在内容农场与中文结果偏弱问题，同日窗口依赖本地精筛。
5. **待后续决策项（未在本次范围）**：`--after`/`--before` 是否改闭区间、优先级权重 2/1 是否从严格分档改为加权随机，按 `platypus-TODO.md` 保持现状待定。
