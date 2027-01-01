<!--
doc-meta
类别: 测试结果_渠道测试 / 历史渠道评测
原始路径: git 42ee070^:docs/research/report-agy-quality-2.md（原仓库路径，2026-12-27 随 42ee070 删除）
日期: 2026-12-25
方案相关性: 与方案无关（渠道质量实测；早于方案1/2 参数方案）
备注: 历史归档（来自 42ee070^）；正文未改动
-->
# 最后两家搜索 API 搜索质量评估报告（agy）

> 评估日期：2026-12-25 ｜ 评估对象：Epochal、Valyu ｜ 对照参照系：Parallel（前轮第一梯队实测）+ 已接入第一梯队（Perplexity、Exa、Keenable）与兜底渠道（Brave、Tavily）
> 样本留档：[samples-quality-2/](file:///home/hatch/workspace/platypus-analysis/samples-quality-2/)（全部 8 组主查询 `q1`–`q8` + 9 组补充探测 `supplementary_probes.json`，已扫描确认零密钥泄露）

---

## 一、总览与接入结论

| 渠道 | AA 质量分 | 结论 | 一句话理由 |
| --- | :---: | :---: | --- |
| **Epochal** | **85.4** *(榜首)* | **接入** | 实测综合搜索质量稳居第一梯队甚至多项领跑（中位 1.53s、2,146 字符高密度精准摘录），中文政策默认 9/10 中国政务/税务官网、近期新闻全场唯一首条直出 OpenAI 一手事故报告、Q7 首条直出 `usb.org` 官方 PDF、Q1/Q6/Q8 均满分，且补齐双边界时间与 7 类垂直筛选。 |
| **Valyu** | 未上榜 | **不接入** | 通用搜索整体落在第二梯队中下：默认 `all` 模式延迟高达 3.03s（峰值 6.25s）、抗 SEO 与中文能力薄弱（Q1 官方排第 8、Q3 0/10 中文全漂移英文、Q4 0 条 `gov.cn` 且被单站刷 4 条）、`fast_mode` 虽提速至 1.13s 但 Q4 直接混入 `suanle88.com`“1% 假税率”伪信息且 14/80 老页面将抓取日冒充发布日；主打的 `proprietary` 学术检索仅返 4 条且含同论文重复，在现有第一梯队体系下无质量增量。 |

---

## 二、两家新渠道质量画像

- **`epochal`**: 高权威、面向 LLM 消费的顶级通用与深度检索（`POST https://api.epochal.com/v1/search`，`x-api-key` 鉴权），实测质量完全匹配甚至印证其 Artificial Analysis **85.4 分榜首**地位；8/8 全部 200 满额返回（80/80）、0% URL 完全重复，中位延迟 **1,531ms**（区间 825–3,418ms，Q4 中文政策仅 825ms、Q8 域名限定 981ms），默认 `snippet` 均长 **2,146 字符**（中位 1,796 字符），高密度精准摘录几乎全部查询可直接作答，并支持 `max_snippet_characters` 严格控长与 `include_text` 全文；在官方权威源与抗 SEO 上表现极为突出——Q1 前 5 条全为 `nextjs.org` 与 `react`/`next.js` 官方 GitHub Issue/Discussion/源码、Q4 **不传任何语言/国家参数默认即命中 9/10 中国政府与税务局官网 + 1/10 人民网**（显式传 `languages: ["zh"], location: "CN"` 更引入财政部 `szs.mof.gov.cn`，10/10 全官方权威源、零 SEO 污染）、Q5 **全场唯一首条直接命中 OpenAI 官方 12/24 一手事故报告**且 10/10 均为 12/24–25 最新进展、Q6 命中 ArchWiki + `libinput` 官方文档 + `systemd`/`libinput` quirks 源码与 RedHat Bugzilla、Q7 首条直出 `usb.org` 官方 PDF 且 9/10 给全 120/40 Gbps、Q8 10/10 干净合规无 `.md` 重复；功能面原生支持 `published_after`/`published_before` 双边界 RFC 3339 时间过滤、`domains`/`exclude_domains`（含主机通配符，Q6 排除 Reddit 10/10 生效）、`languages`/`location` 及 7 大 `categories`（实测 `publications` 搜 FlashAttention-3 2.70s 返回 10 条覆盖 NeurIPS/ACM/OpenReview/arXiv，`news` + 双边界 1.21s 精准返回 10 条一线外媒）。短板是独立域名比偏中（70.0%，不含 Q8 为 78.6%），偶发同站多版本占坑（Q3 `docs.rs` 占前 4 条含旧版源码导致中文结果仅占 3/10、Q2 `github.com` 出现 `main`/`HEAD` 两版、Q6 混入 1 条 ArchWiki `?diff=` 修订页），日期覆盖 73.8%（59/80，全 ISO 准确，主要文档/Wiki 为 `null`），以及极少数 PDF 标题解析粗糙（Q7 `usb.org` 标题提取为 `CONTACTS:`）。非常适合作为 Platypus **第一梯队主力渠道**接入（与 Perplexity / Exa / Keenable / Parallel 并列，并补齐 Parallel 缺 `before_date` 的短板）。

- **`valyu`**: 主打“Web + 40+ 专有数据集混合检索”的慢速长正文搜索接口（`POST https://api.valyu.ai/v1/search`，`x-api-key` 鉴权），默认 `search_type: "all"` 与 `fast_mode: true`（`search_type: "web"`）均 8/8 满额返回（0% 网页 URL 重复）且支持 `start_date`/`end_date` 双边界、`included_sources`/`excluded_sources` 与 `country_code`（Q5/Q8 均 10/10 合规）。但实测综合搜索质量明显落后于第一梯队，存在五项核心短板：① **默认模式延迟偏高且正文过度膨胀**：`all` 中位延迟达 **3,031ms**（Q2 6.25s、Q4 5.41s），且默认 `response_length: "short"` 上限仍高达 25,000 字符/条，导致 `content` 均长 **10,986 字符**（相当于直接塞入整页 Markdown，极易撑爆 LLM 上下文），而 `description` 又仅 222 字符；② **排序权威度与抗 SEO 明显偏弱**：`all` 在 Q1 将 `nextjs.org` 官方文档挤至第 8 名（前 7 条全为二线/SEO 博客），Q2 混入英文百度百科，Q7 虽首条命中 `usb.org` 但中后排混入 `pandromeda`/`amshovcables`/`asmr.education`/`usbcafe` 等 SEO 站，Q8 混入 3 条旧版 v13 文档与 1 条 `.md` 重复页；③ **中文能力严重短板且 `fast_mode` 触发伪信息污染**：`all` 在 Q3 中文 Rust 问题上完全漂移为 **0/10 中文结果**，Q4 中文政策 **0 条 `gov.cn`** 且被 `3zhizhu.cn` 刷屏 4/10（即使显式加 `country_code: "CN"` 耗时 5.07s 仍 0 条 `gov.cn` 且同站刷 4 条）；开启 `fast_mode: true` 后延迟虽压至 **1,125ms**（均长 4,570 字符）、Q1/Q3/Q5 排序有所改善，但 **Q4 第 7 条直接混入 `suanle88.com` 虚假“2026年10月起领取税率降至 1%”伪信息页**，Q7 也丢掉 `usb.org` 并混入 `grokipedia.com`；④ **日期字段存在“抓取日冒充发布日”脏标**：虽标称 97.5%–98.8% 全 ISO 覆盖，但实测 `all` 有 **7 条**、`fast_mode` 有 **14 条**非新闻老页面（含 2023 年 StackOverflow 问题、`docs.rs`、GitHub 仓库、知乎旧文）把 `publication_date` 错标为测试当天 `2026-12-25`（与 `crawl_date` 完全一致），会误导时间筛选与排序；⑤ **核心卖点 `proprietary` 通用无增益、学术召回偏窄**：8 组主查询中 `search_type: "all"` 实际 **0/80 路由至 proprietary**；显式指定 `search_type: "proprietary", included_sources: ["academic"]` 搜 FlashAttention-3，仅返回 **4 条** `valyu/valyu-arxiv`（且前 2 条为同一篇论文 `arxiv.org/abs/2407.08608` 的不同 chunk 重复 URL），召回反不如 Epochal `publications`。不适合接入 Platypus。

---

## 三、量化对照表与分场景星级

### 3.1 量化总览对照表（8 组主查询汇总，含 Parallel 与已接入第一梯队/兜底参照）

| 指标 | **Epochal (live)** | **Valyu (all)** | **Valyu (fast)** | Parallel (adv/fast 参照) | Perplexity (参照) | Exa (参照) | Keenable (参照) | Brave / Tavily (兜底参照) |
| --- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **成功率 / 非空率** | **8/8 (100%)** | 8/8 (100%) | 8/8 (100%) | 8/8 (100%) | 8/8 (100%) | 8/8 (100%) | 8/8 (100%) | 8/8 (100%) |
| **中位延迟 (ms)** | **1,531** (0.83–3.42s) | **3,031** (1.80–6.25s) | **1,125** (0.73–2.10s) | 1,578 / 1,443 | 2,303 (`fast` 1.2s) | 1,746 | 1,811 (`rt` 1.3s) | 2,084 / 2,122 |
| **均长摘要 (字符)** | **2,146** (中位 1,796) | 10,986 *(整页级；desc 222)* | 4,570 *(中位 1,411；desc 118)* | 1,142 / 1,345 | 1,177 | 1,025 | 1,194 | 117 / 1,003 |
| **摘要可直接答问题** | **高** | 中高（偏长+权威度略弱） | 中高（含脏源） | **高** | **高** | **高** | **高** | 低 / 中高 |
| **独立域名比 (不含Q8)** | 70.0% (78.6%) | 77.5% (87.1%) | 80.0% (90.0%) | 69% / 74% | 78.8% (88.6%) | 78.8% (88.6%) | 76.3% (85.7%) | 81.7% / 73.8% |
| **最高单站均值 (不含Q8)** | 3.38 (2.43) | 3.12 (2.14) | 2.62 (1.57) | 3.3 / 3.1 | 2.75 (1.71) | 2.75 (1.71) | 2.88 (1.86) | 1.75 / 3.25 |
| **URL 完全重复率** | **0/80** | 0/80 *(学术探针含 chunk 重复)* | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/73 / 0/80 |
| **日期字段覆盖率** | 73.8% (59/80) | 97.5% (78/80)\* | 98.8% (79/80)\* | 60% / 69% | 75.0% | 63.8% | 73.8% | 83.6% / 12.5% |
| **日期格式与准确度** | **全 ISO，准** | 全 ISO，**7 条用抓取日冒充** | 全 ISO，**14 条用抓取日冒充** | 全 ISO，准 | 全 ISO（1 条偏旧） | 全 ISO，准 | 全 ISO，准 | 全 ISO / 0% ISO |
| **Q8 域名限定合规** | **10/10**（仅 1 旧版，0 `.md`） | 10/10（3 旧版+1 `.md`） | 10/10（3 旧版+1 `.md`） | 10/10 | 10/10 | 10/10 | 10/10 | 统一 3/3 / 10/10 |
| **Q5 时效合规 (≥12-18)** | **10/10**（全 12/24–25） | 10/10（9 条 12/21，1 条 12/24） | 10/10（全 12/21–22） | 10/10 | 10/10 | 10/10 | 10/10 | 10/10 / 10/10 |
| **垃圾/SEO/伪信息占比** | **极低** | 中（Q1/Q4/Q7 偏 SEO） | **中高**（Q4 混假 1% 税率） | **极低** | **极低** | **低** | **极低** | 中 / 中高 |

> \*Valyu 的高日期覆盖率存在虚高：`valyu_all` 7/80、`valyu_fast` 14/80 的非新闻老页面将 `publication_date` 填为测试当日 `2026-12-25`（与 `crawl_date` 相同）。

### 3.2 分场景质量表现简表（★ 越多越好，满分 5★）

| 查询场景 | **Epochal (live)** | **Valyu (all)** | **Valyu (fast)** | Parallel *(参照)* | Perplexity *(参照)* | Exa *(参照)* | Keenable *(参照)* |
| --- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **Q1 英文技术报错** | **★★★★★** (`nextjs.org`#1+react/next.js官方Issue/讨论占前5+SO) | ★★☆ (前7全二线/SEO博客，官方被挤到第8) | ★★★☆ (`nextjs.org`#2+SO#6，其余偏SEO博客) | ★★★★★ | ★★★★☆ | ★★★★★ | ★★★★☆ |
| **Q2 英文新特性(2026)** | ★★★★☆ (官方3.15+cpython源码+RealPython/Astral，混1日文页) | ★★★★☆ (官方+RealPython+Astral，但6.25s极慢+混百度百科) | ★★★★☆ (官方+Blog+RealPython，1.26s，#8目录页极短) | ★★★★★ | ★★★★★ | ★★★★★ | ★★★★☆ |
| **Q3 中文技术深度** | ★★★★☆ (`docs.rs`前4+`tokio.rs`+腾讯云+Google中文，中文仅3/10) | ★★★☆ (**0/10中文**全漂移英文，但英文源Oxide/`docs.rs`质量尚可) | ★★★☆ (恢复3/10中文含腾讯云/CSDN+Oxide，多条摘录偏短) | ★★★★★ | ★★★★★ | ★★★★★ | ★★★★☆ |
| **Q4 中文政策/抗SEO** | **★★★★★** (默认即9/10政务/税务官网+人民网；加`zh/CN`10/10全官方) | ★★☆ (0`gov.cn`，`3zhizhu`刷4/10+保险站；加`CN`仍0官方) | ★☆☆ (0`gov.cn`，**#7混入`suanle88.com`假1%税率伪信息**) | ★★★★★ | ★★★★★ | ★★★★☆ | ★★★★☆ |
| **Q5 近期新闻(近5天)** | **★★★★★** (**全场唯一#1直出OpenAI官方12/24报告**，全12/24-25进展) | ★★★★☆ (BBC/CNBC/CBS/Axios/DW全一线，多停在12/21) | ★★★★☆ (BBC/Reuters/NBC/卫报/CNBC全一线，停在12/21-22) | ★★★★★ | ★★★★★ | ★★★★★ | ★★★★★ |
| **Q6 冷门长尾(论坛/Issue)** | **★★★★★** (ArchWiki#1+`libinput`官方#2+RedHat Bugzilla+quirks源码) | ★★★★☆ (Lenovo/Arch论坛+ArchWiki#8，Reddit占3/10缺`libinput`) | ★★★☆ (ArchWiki#2+Arch论坛，Reddit占3/10缺`libinput`) | ★★★★★ | ★★★★★ | ★★★★★ | ★★★★★ |
| **Q7 事实核查(120/40)** | **★★★★★** (`usb.org`#1+Keysight+Ars+Cadence，9/10给全，0 SEO) | ★★★★☆ (`usb.org`#1且10/10给全，中后排混4家SEO站) | ★★★☆ (0`usb.org`，维基#1，混`grokipedia`/`usbcafe`等SEO) | ★★★★☆ | ★★★★☆ | ★★★★★ | ★★★★★ |
| **Q8 域名限定(官方站)** | **★★★★★** (10/10全切题，0`.md`重复，前6全最新版，0.98s) | ★★★☆ (10/10合规，但混3条v13旧版+1条`.md`重复页) | ★★★☆ (10/10合规，但混3条v13旧版+1条`.md`重复页) | ★★★★★ | ★★★★★ | ★★★★★ | ★★★★★ |

---

## 四、实测结果 vs Artificial Analysis 搜索榜单对照

经抓取 [artificialanalysis.ai/agents/search-api](https://artificialanalysis.ai/agents/search-api) 最新数据（基准模型 GPT-5.6 Luna medium），**Epochal 当前以 85.4 分（四舍五入 85）位居榜首**（补充说明：任务书注记“85 分排第二”对应此前口径，最新实时榜单已超过 Perplexity 84.1 登顶）；**Valyu 未上榜**。对照如下：

| 渠道与配置 | AA 质量分 | BrowseComp | DeepSearchQA F1 | Omni | 榜单单查询延迟 | 本次实测中位延迟 | 实测 vs 榜单一致性 |
| --- | :---: | :---: | :---: | :---: | :---: | :---: | --- |
| **Epochal (`live`)** | **85.4** | **93.3** | **89.7** | 73.3 | **0.65s** | **1.53s** | **质量高度一致（稳居第一梯队甚至多项领跑）**；实测延迟高于榜单 0.65s（但与 Parallel/Exa/Keenable 同档） |
| Perplexity (`pplx`) *(参照)* | 84.1 | 89.5 | 87.8 | **75.1** | 0.20s | 2.30s (`fast` 1.20s) | 第一梯队基准 |
| Parallel (`advanced` / `fast`) *(参照)* | 83.4 / 81.6 | 86.8 / 83.8 | 89.1 / 89.0 | 74.4 / 72.0 | 2.67s / 0.83s | 1.58s / 1.44s | 第一梯队基准 |
| Keenable (`pro`) *(参照)* | 83.0 | 87.2 | 88.4 | 73.4 | 0.39s | 1.81s (`rt` 1.33s) | 第一梯队基准 |
| Exa (`auto, objective`) *(参照)* | 82.4 | 85.0 | 89.4 | 72.7 | 1.04s | 1.75s | 第一梯队基准 |
| You.com (`highlights`) *(前轮参照)* | 74.1 | 76.5 | 76.7 | 69.0 | 0.72s | 0.80s | 第二梯队参照 |
| Linkup (`standard`) *(前轮参照)* | 68.3 | 70.5 | 68.9 | 65.3 | 1.63s | 1.65s | 次级梯队参照 |
| Tavily (`basic`) / Brave (`web`) *(参照)* | 65.6 / 64.6 | 58.5 / 67.0 | 74.4 / 62.3 | 63.8 / 64.5 | 1.40s / 1.15s | 2.12s / 2.08s | 兜底参照 |
| **Valyu (`all` / `fast`)** | **未上榜** | — | — | — | — | **3.03s / 1.13s** | **实测质量落在第二梯队中下**（近似 Linkup / You.com 档，远逊第一梯队） |

**核心洞察**：
1. **Epochal 85.4 分实至名归**：BrowseComp 93.3 断层第一的优势在本次实测中直接体现在“一手权威源直达能力”上——Q1 直达官方源码/Issue、Q4 默认 9/10 中国政务/税务官网、Q5 全场唯一首条命中 `openai.com` 官方事故报告、Q6 直达 `libinput`/`systemd` quirks 源码、Q7 首条直出 `usb.org` 官方 PDF，无一不是强推理/多跳 Agent 最看重的一手证据质量。
2. **Valyu 未上榜与其通用排序水平相符**：Valyu 的差异化定位在金融/科研专有数据源与 DeepResearch 报告生成，而非通用 Web 搜索引擎；单就通用搜索 API 质量而言，其排序抗 SEO、中文政务覆盖与日期清洗均与第一梯队（82–85 分段）存在明显代差。

---

## 五、实测接口细节与踩坑实录

1. **Epochal（`POST https://api.epochal.com/v1/search`）**：
   - **鉴权与严格参数校验**：经核实官方文档（`docs.epochal.com`），鉴权头为 `x-api-key`（key 前缀 `ek_`），**任何未知字段均会直接返回 HTTP 400 而非静默忽略**（如误传 `limit` 或 `max_results` 会直接报错，必须传 `num_results`），接入时须严格对齐白名单字段。
   - **双边界与垂直分类实测均优**：
     - `published_after` / `published_before` 接受 RFC 3339 时间戳，补充探测 Q5 叠加 `categories: ["news"]` + `2026-12-18T00:00:00Z`–`2026-12-22T23:59:59Z` 耗时 1,212ms，10/10 严格命中区间且全一线媒体（Reuters/BBC/AP/CNBC/Axios/Fortune）。
     - `categories: ["publications"]` 搜 FlashAttention-3 耗时 2,701ms，返回 10 条（NeurIPS/ACM/OpenReview + 7 篇相关 arXiv），学术召回完整。
     - `exclude_domains: ["reddit.com"]`（Q6）耗时 1,168ms，10/10 彻底剔除 Reddit；`max_snippet_characters: 1500`（Q7）严格将 5 条摘录控制在 1,345–1,466 字符。
   - **小瑕疵提示**：首次冷连接探测偶发高延迟（首次烟测 12.1s，随后正式测试 8 题中位稳定在 1.53s，区间 0.83–3.42s）；极少数 PDF 标题解析会抓到页眉（如 Q7 `usb.org` PDF 标题为 `CONTACTS:`）；偶发同站多版本（Q3 `docs.rs` 占 4 条，Q6 混入 1 条 ArchWiki `?diff=` 页），接入 Platypus 后可按 URL 规范化轻度去重。

2. **Valyu（`POST https://api.valyu.ai/v1/search`）**：
   - **默认正文过长**：`response_length` 默认 `"short"` 实际是 **25,000 字符/条**（`medium` 50k、`large` 100k），不显式传入整数截断（如 `response_length: 2000`）时，单次 10 条响应即可超 11 万字符，且拉高序列化与传输耗时。
   - **`publication_date` 脏标陷阱**：当网页缺少明确发布日期时，Valyu 会将 `crawl_date`（抓取当日 `2026-12-25`）直接回填至 `publication_date`（`all` 7/80、`fast_mode` 14/80），表面上看日期覆盖率高达 98%，实则会污染按发布时间排序或时效判断的逻辑。
   - **`search_type: "all"` 路由与 `proprietary` 重复**：8 组主查询中 `results_by_source` 全部为 `{"web": 10, "proprietary": 0}`，未能带来专有库增量；补充探测显式传 `search_type: "proprietary", included_sources: ["academic"]` 搜 FlashAttention-3，仅返 4 条且 #1（`doi:10.48550/arxiv.2407.08608:0`）与 #2（`...:1`）指向完全相同的 URL，仅返回 3 篇独立论文。
   - **`country_code: "CN"` 未修复中文权威源**：Q4 显式加 `country_code: "CN"` 后延迟 5,071ms，仍为 0 条 `gov.cn` 且 `3zhizhu.cn` 依旧刷屏 4/10。
