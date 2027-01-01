<!--
doc-meta
类别: 测试结果_渠道测试 / 历史渠道评测
原始路径: git 42ee070^:docs/research/report-agy-quality.md（原仓库路径，2026-12-27 随 42ee070 删除）
日期: 2026-12-25
方案相关性: 与方案无关（渠道质量实测；早于方案1/2 参数方案）
备注: 历史归档（来自 42ee070^）；正文未改动
-->
# 四家新搜索 API 搜索质量评估报告（agy）

> 评估日期：2026-12-25 ｜ 评估对象：Parallel、TinyFish、LangSearch、Bright Data ｜ 对照基线：Brave（Web）、Exa（Auto+Highlights）、Keenable（Pro）
> 样本留档：[samples-quality/](file:///home/hatch/workspace/platypus-analysis/samples-quality/)（全部 8 组主查询 + 5 组专项探测 + Bright Data 冷却重试样本，已扫描确认零密钥泄露）

---

## 一、总览与接入结论

| 渠道 | 结论 | 一句话理由 |
| --- | --- | --- |
| **Parallel** | **接入** | 实测综合搜索质量稳居第一梯队（与 Exa/Keenable 同档，在官方文档权威度、中文官方政策源与抗 SEO 农场能力上领先），1.4–1.6s 返回可直接作答的长 Markdown 摘录。 |
| **TinyFish** | **不接入** | 延迟最高（中位 3.25s）、摘要过短（164 字符无法直接答问题），结果易向 Reddit 与 SEO 博客倾斜且日期格式杂乱，在已有 Exa/Keenable/Perplexity 体系下无质量增量。 |
| **LangSearch** | **不接入** | 虽返回长正文且过滤参数齐全，但结果池严重充斥小站、SEO 内容农场与跨语种镜像，英文技术漏掉官方文档、中文政策混入错误信息、日期字段批量错标至 2010 年，质量不达标。 |
| **Bright Data** | **不接入** | 虽账号已有可用 `serp_api1` zone，但实测 46% 请求触发 Google `verifying` 失败（却返 HTTP 200 空包 + 15s 冷却封禁），成功样本中 74% URL 为不可直接引用的 `google.com/goto` 加密跳转链、日期 0% 覆盖、长查询 `site:` 失效，工程可用质量过低。 |

---

## 二、四家新渠道质量画像（含基线参照）

- **`parallel`**: 高权威、面向 LLM 消费的高质量通用与深度检索，综合质量稳居第一梯队；偏好官方文档、标准规范、主流权威媒体及政府/监管机构一手来源，极少出现 SEO 内容农场，返回高密度 Markdown 长摘录（均值 ~1,140–1,345 字符），多数问题无需二次抓页即可直接作答；`advanced` 与 `fast` 实测中位延迟仅 1.58s / 1.44s 且质量差距小，中英文（含中文政策与技术深坑）表现均优；短板是 `source_policy` 仅支持发布日期下界 `after_date`（缺普通 `before_date`）、日期字段覆盖率偏中（60–69%），且对大体积 PDF/ZIP 规范文档的摘录偶被封面目录占满、剥离 `objective` 仅传单句 query 时 Top-3 权威度会轻微回落；适合作为 Platypus 主力检索、权威核验与中文/英文深度研究渠道，不适合严格依赖发布日期上界筛选的场景。

- **`tinyfish`**: 延迟偏高（中位 3.25s）的传统短摘要网页检索，定位近似“带垂直切换的 SERP 封装”；结果偏好社区讨论（Reddit/论坛）与二次技术博客，权威官方文档常被挤至中后排（如 Next.js 报错官方文档排第 10，ThinkPad 长尾问题前 6 条占 5 条 Reddit），摘要均长仅 164 字符且多为截断片段，通常无法直接回答问题；原生支持 `include_domains`/`exclude_domains`、`after_date`/`before_date`、`location`/`language` 及 `domain_type=web|news|research_paper`，其中 `news` 时效命中合格、中文在显式传 `language=zh&location=CN` 时结果尚可（但商业营销/导流站占比偏高），`research_paper` 召回偏窄（精确论文名仅返 1 条）；日期字段覆盖 75% 但 32% 为非 ISO 杂乱格式（混用 `3 days ago`、`Oct 19, 2022`、`2025年6月23日`）；仅适合低质量要求的线索初筛或临时新闻兜底，不适合作为 Platypus 的高质量主力或替代现有渠道。

- **`langsearch`**: 参数规整、原生返回长正文片段（均值 2,257 字符）与 `highlights` 的通用搜索，但底层索引与排序质量明显偏弱；搜索结果重度偏向中小个人站、AI/SEO 内容农场、跨语种镜像和聚合转载站，在英文技术排错中前 10 条完全漏掉 `nextjs.org`/`react.dev` 且混入印尼语站点，Python 3.15 查询用 `docs.python.org` 的俄/德/中/日/孟加拉语 6 个同文档版本刷屏，长尾 Linux 问题混入 2 条 7,400+ 字符的无关 RPM 列表垃圾页，中文政策查询混入挂在救护车出租域名（`jiuhuchechuzu.com`）上的伪信息页面（错误声称领取时“需并入其他退休收入”）；日期字段虽标称 79% 覆盖且全为 ISO 格式，但存在严重错标（Python 3.15 官方文档批量标成 `2010-02-03`）；虽然支持 `includeDomains`/`excludeDomains` 和 `YYYY-MM-DD..YYYY-MM-DD` 区间，但因召回噪音和事实污染风险过高，不适合接入对准确性有要求的检索链路。

- **`brightdata`**: 通过代理抓取真实 Google SERP 的传统搜索引擎通道（账号已有 `serp_api1` zone），理论覆盖面与 Google 一致，但实测工程可用性与输出质量双重拉胯；最大硬伤是反爬稳定性差（13 次正常请求 6 次触发 Google `verifying` 拦截，失败率 46%，且 REST `/request` 返回 HTTP 200 空响应而非 5xx、15s 内重试还会被 `failed_query_rejected` 封禁），以及成功结果中 74%（46/62）的 URL 被 Google 封装为不可直接访问/去重/引用的 `google.com/goto?url=CAES...` 加密跳转链（实测加 `x-unblock-resolve-links: 10` 仍未解除）；此外普通网页结果 `date` 字段 0% 覆盖、摘要均长仅 119 字符（中文仅 58 字符且含空摘要）、长查询中的 `site:` 语法被静默丢弃、不传 `gl` 时出口国家会漂移至乌兹别克斯坦等地区；虽 `tbm=nws` 能抓到较新新闻，但同样充斥 `/goto` 链接与相对时间；不适合接入 Platypus 的同步检索流程。

> **基线参照表现**：
> - `exa`（Auto + Highlights）：1.63s，官方文档/GitHub Discussions/长尾技术贴命中极准，无同站过度刷屏，摘要均长 1,049 字符，中文技术与政府文件表现稳健。
> - `keenable`（Pro）：1.60s，高密度正文抽取（均值 1,202 字符），事实核查（Q7 首条直接给出 `usb.org` 官方 PDF 含 `120 Gbps`/`40 Gbps`）与近期新闻（抓到 12-24/12-25 最新进展）极强，域名与日期过滤精准。
> - `brave`（Web）：1.92s，100% 可用且日期覆盖最高（80% ISO），英文新闻与 `site:` 表现尚可，但摘要仅 120 字符、无法直接答问题，且中文政策查询混入明显错误信息站（Q4 第 7 条 `suanle88.com` 声称“2026年10月起税率降至1%”）。

---

## 三、测试设计与对照表

### 3.1 测试集（8 组主查询，每家取前 10 条）

| 编号 | 类型 | 查询内容 | 附加过滤 |
| --- | --- | --- | --- |
| **Q1** | 英文技术报错 | `Next.js App Router hydration failed mismatch browser extension` | 无 |
| **Q2** | 英文技术新特性（2026） | `Python 3.15 new features PEP` | 无 |
| **Q3** | 中文技术深度问题 | `Rust 异步编程 Tokio select 取消安全性 cancel safety 坑` | TinyFish `zh/CN`；BD `zh-CN/hk` |
| **Q4** | 中文政策/本土（高 SEO 污染） | `个人养老金 2026 节税 领取 3% 个税 计算` | 同上 |
| **Q5** | 近期新闻（近 5 天，12/20–25） | `OpenAI AI agents virtual wedding experiment halted` | `after >= 2026-12-18` / `oneWeek` / `qdr:w` |
| **Q6** | 冷门长尾（小站/论坛/Issue） | `thinkpad trackpoint drift linux libinput udev quirk` | 无 |
| **Q7** | 事实核查（易 SEO 污染，真值 120/40 Gbps） | `USB4 Version 2.0 asymmetric mode maximum bandwidth Gbps` | 无 |
| **Q8** | 域名限定（官方站） | `server actions revalidation revalidatePath` | 限定 `nextjs.org` |

### 3.2 量化总览对照表（8 组主查询汇总）

| 指标 | Parallel (adv) | Parallel (fast) | TinyFish | LangSearch | Bright Data\* | Brave (基线) | Exa (基线) | Keenable (基线) |
| --- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **首轮成功率** | 8/8 (100%) | 8/8 (100%) | 8/8 (100%) | 8/8 (100%) | **3/8 (38%)**（含重试 7/13=54%） | 8/8 (100%) | 8/8 (100%) | 8/8 (100%) |
| **中位延迟 (ms)** | 1,578 | **1,443** | 3,253 | 2,149 | 2,500（区间 678–9,354） | 1,918 | 1,626 | 1,598 |
| **均长摘要 (字符)** | 1,142 | 1,345 | 164 | 2,257 | 119 | 120 | 1,049 | 1,202 |
| **摘要可直接答问题** | **高** | **高** | 低 | 中（长但噪音多） | 低 | 低 | **高** | **高** |
| **来源多样性（独立域名比）** | 69% | 74% | 71% | 80% | **36%**（因 `/goto` 全算 google.com） | 79% | 79% | 76% |
| **同站刷屏（最高单站数均值）** | 3.3 | 3.1 | 3.6 | 3.0 | 7.0（`/goto`） | 2.6 | 2.8 | 3.0 |
| **URL 完全重复率** | 0/80 | 0/80 | 0/80 | 0/80 | 0/62（但 74% 无法解析真 URL） | 0/80 | 0/80 | 0/80 |
| **日期字段覆盖率** | 60% | 69% | 75% | 79% | **0%**（仅 `tbm=nws` 有相对时间） | 80% | 65% | 75% |
| **日期格式与准确度** | 全 ISO，准 | 全 ISO，准 | 32% 非 ISO 杂乱 | 全 ISO，**有严重错标(2010)** | 无日期 | 全 ISO，准 | 全 ISO，准 | 全 ISO，准 |
| **Q8 域名限定合规** | 10/10 | 10/10 | 10/10 | 10/10（但混 `.md` 重复页） | **0/10**（长查询丢 `site:`） | 10/10 | 10/10 | 10/10 |
| **Q5 时效合规(≥12-18)** | 10/10 | 10/10 | 10/10 | 10/10 | 10/10（内容新但无日期） | 10/10 | 10/10 | 10/10 |
| **垃圾/SEO/伪信息占比** | **极低** | **极低** | 中高 | **高** | 中（含空白标题/重排源） | 中 | **低** | **极低** |

> \*Bright Data 汇总中：首轮仅 Q4/Q5/Q6 成功；其余 5 题经冷却后重试成功 4 题（Q1 再次 `verifying` 失败），URL/日期统计基于全部 7 题共 62 条成功记录。

### 3.3 分场景质量表现简表（★ 越多越好，满分 5★）

| 查询场景 | Parallel (adv) | Parallel (fast) | TinyFish | LangSearch | Bright Data | Brave | Exa | Keenable |
| --- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **Q1 英文技术报错** | ★★★★★ (`nextjs.org`+`react.dev` 前4全官方) | ★★★★★ (同左+GitHub讨论) | ★★☆ (Reddit+SEO站占前4，官方排第10) | ★☆☆ (前10无官方，混2篇印尼语) | ★☆☆ (两轮均被 `verifying` 拦截) | ★★★☆ (官方排第2，摘要短) | ★★★★★ (官方+SO+GitHub精准) | ★★★★☆ (官方第1，少量SEO博客) |
| **Q2 英文新特性(2026)** | ★★★★☆ (`docs.python.org`+PEPs全官方) | ★★★★★ (含3.15.3与RealPython) | ★★★☆ (官方+中英文混排，含跟踪参数URL) | ★★☆ (6条同文档多语刷屏+日期错标2010) | ★★☆ (仅返6条，4条 `/goto`) | ★★★★☆ (官方齐，摘要短) | ★★★★★ (官方+核心讨论+高多样) | ★★★★☆ (官方+GitHub，略重复) |
| **Q3 中文技术深度** | ★★★★☆ (中英高质并重，含LWN/Oxide) | ★★★★★ (多篇深度中文实战+Greptime) | ★★★☆ (含知乎/CSDN，4条同论坛刷屏) | ★★☆ (偏英文站与私有文档镜像) | ★★☆ (首轮失败，重试7/9为 `/goto`) | ★★★☆ (腾讯云+Oxide，摘要短) | ★★★★☆ (Rust教程+Google中文文档) | ★★★★☆ (官方文档+多篇硬核解析) |
| **Q4 中文政策/抗SEO** | ★★★★★ (财政部/税务局/人社部/新华社占9/10) | ★★★★★ (财政部+广州人社2026-12公告) | ★★★☆ (新浪/保险营销站偏多) | ★★☆ (混入救护车域名垃圾站且写错税制) | ★★☆ (空摘要+6/9 `/goto`+丢2026) | ★★☆ (SEO工具站居首，第7条假政策) | ★★★★☆ (中国政府网+地方税务局) | ★★★★☆ (人民网+多篇清晰测算) |
| **Q5 近期新闻(近5天)** | ★★★★★ (TechCrunch/NPR/CNBC/AP/卫报) | ★★★★★ (BBC/NPR/Fortune/AFP/CNN) | ★★★☆ (二线聚合媒体居前，日期格式混) | ★★★☆ (全时效，但多为中东/马来转载站) | ★★☆ (9.35s极慢，8/10 `/goto`无日期) | ★★★★☆ (BBC/路透/NBC/卫报，摘要短) | ★★★★★ (BBC/AP/CNN/AFP/Axios全一线) | ★★★★★ (抓到12/24-25最新跟进) |
| **Q6 冷门长尾(小站/论坛)** | ★★★★★ (ArchWiki/论坛/libinput官方/GitHub) | ★★★★★ (覆盖GitLab MR与个人博客) | ★★☆ (5/10全Reddit，缺ArchWiki/libinput) | ★★☆ (含2条7400字RPM垃圾页+转载重复) | ★★☆ (内容切题但7/9 `/goto`) | ★★★☆ (命中ArchWiki与论坛，摘要短) | ★★★★★ (ArchWiki+NixOS源码+GitLab Issue) | ★★★★☆ (libinput+ArchWiki+小站全) |
| **Q7 事实核查(抗SEO)** | ★★★★☆ (`usb.org`占4条，前3摘要偏封面，#4-#5给全120/40) | ★★★★☆ (同左，混入2条日文ITmedia) | ★★★☆ (前3给120缺40，混Facebook贴) | ★★★☆ (全给120/40但0条 `usb.org`，多二手中转站) | ★★☆ (首轮失败，重试7/9 `/goto`) | ★★★☆ (维基排第1，混入小SEO站) | ★★★★☆ (`usb.org`+Keysight+Synopsys) | ★★★★★ (`usb.org`首条直接给120/40) |
| **Q8 域名限定(官方站)** | ★★★★★ (10/10全切题，无重复) | ★★★★★ (10/10全切题，覆盖最全) | ★★★★☆ (10/10，含canary与旧版13文档) | ★★★☆ (10/10，但 `.md` 与 HTML 同页重复占半) | ★☆☆ (首轮失败，重试0/10命中 `nextjs.org`) | ★★★★☆ (10/10，混旧版13文档) | ★★★★★ (10/10，均为新版且无重复) | ★★★★★ (10/10，高密度摘录) |

---

## 四、实测结果 vs Artificial Analysis 搜索榜单对照

Artificial Analysis（[artificialanalysis.ai/agents/search-api](https://artificialanalysis.ai/agents/search-api)，基准模型 GPT-5.6 Luna medium）公布的质量指数如下：

| 渠道与配置 | AA 质量分 | BrowseComp | DeepSearchQA F1 | Omni | 榜单单查询延迟 | 本次实测对照 |
| --- | :---: | :---: | :---: | :---: | :---: | --- |
| Perplexity (`pplx`) | 84.1 | 89.5 | 87.8 | 75.1 | 0.20s | 未列入本次主测 |
| **Parallel (`advanced, objective`)** | **83.4** | 86.8 | 89.1 | 74.4 | 2.67s | **质量高度一致；延迟实测更快（1.58s）** |
| Keenable (`pro`) | 83.0 | 87.2 | 88.4 | 73.4 | 0.39s | **高度一致**（实测稳居第一梯队） |
| Exa (`auto, objective`) | 82.4 | 85.0 | 89.4 | 72.7 | 1.04s | **高度一致**（实测稳居第一梯队） |
| **Parallel (`fast, objective`)** | **81.6** | 83.8 | 89.0 | 72.0 | 0.83s | **高度一致**（中文/新闻甚至不输 `advanced`） |
| Brave (`LLM context`) | 74.6 | 76.5 | 78.1 | 69.2 | 0.44s | **注意口径差！**Platypus 用的是下行的 `web` |
| **TinyFish (`web`)** | **71.2** | 75.0 | 67.2 | 71.3 | 1.83s | **质量梯队一致，延迟实测明显更慢（3.25s）** |
| Tavily (`basic`) | 65.6 | 58.5 | 74.4 | 63.8 | 1.40s | 未列入本次主测 |
| Brave (`web`) | 64.6 | 67.0 | 62.3 | 64.5 | 1.15s | **高度一致**（短摘要+中文伪信息拉低可用性） |
| **LangSearch** | 未上榜 | — | — | — | — | **实测低于 TinyFish/Brave**（SEO 与脏日期拖累） |
| **Bright Data** | 未上榜 | — | — | — | — | **实测工程可用性垫底**（拦截率 + `/goto` 致命） |

### 关键一致与不一致点

1. **高度一致（第一梯队格局成立）**：Parallel (`advanced` 83.4 / `fast` 81.6)、Keenable (83.0)、Exa (82.4) 在本次实测中确实形成了清晰的第一梯队，无论来源权威度、长尾召回还是正文摘录可用性，都显著甩开 TinyFish (71.2) 与 Brave Web (64.6)。
2. **不一致点 ① — Parallel 的 `objective` 依赖与单跳摘录偏差**：AA 是在多轮 Agent + `objective` 条件下跑出 83.4；我们加测了剥离 `objective`、仅传单句 `search_queries` 的场景（模拟 Platypus `--search` 统一入口）：延迟骤降至 559–663ms，首条依然命中官方（`nextjs.org`、`wiki.archlinux.org`），但 Top-3 权威度轻微下降（如 Q1 第 3 条混入个人 SEO 站 `maazzindani.com`）。另外在 Q7 事实核查中，Parallel 过度偏爱原始 `usb.org` PDF/ZIP 导致前 3 条摘录被封面/法律声明占据，未像 Keenable 那样在 #1 就直接命中 `120 Gbps / 40 Gbps` 关键句。
3. **不一致点 ② — Parallel 实测延迟优于榜单，TinyFish 明显劣于榜单**：AA 记录 Parallel `advanced` 单次 2.67s，本次实测中位仅 **1.58s**（与 `fast` 1.44s 几乎无差，说明服务端优化明显）；相反 TinyFish 榜单写 1.83s，实测中位高达 **3.25s**（英文查询多在 3.1–4.0s）。
4. **不一致点 ③ — Brave 74.6 vs 64.6 的端点错位**：任务书引用的 Brave 74.6 对应的是 Brave 的 **`LLM context`** 端点，而 Platypus 当前接入的是普通 **`/res/v1/web/search`**（AA 仅 **64.6**）。本次实测 Brave Web 仅返回 ~120 字符碎片且在中文政策检索中引入明显误导的 1% 税率假消息站，实测体感完全落在 64.6 区间而非 74.6。
5. **榜单盲区（中文权威源 & 工程脏数据）**：AA 基准以英文推理检索为主，未覆盖中文政策/技术与接口脏数据。本次实测显示 Parallel 在中文政策官方源（`gov.cn` / `chinatax.gov.cn` / `mof.gov.cn`）上的表现极其惊艳；而未上榜的 LangSearch 和 Bright Data 则在 SEO 污染、日期错标、反爬空包与 `/goto` 链接上暴露出榜单看不到的致命工程问题。

---

## 五、实测接口问题与踩坑实录

1. **Bright Data（问题最严重）**：
   - **Zone 状态**：`GET /zone/get_active_zones` 查到账号已存在 `[{"name":"serp_api1","type":"serp"}]`，本次全程使用该既有 zone，未新建任何资源。
   - **`brd_json=1` 返回空结构**：在目标 Google URL 追加 `brd_json=1`（旧文档常见用法）时，无论 `api.brightdata.com` 还是 `ub.api.brightdata.com`，均只返回 `{"general", "input"}`、无 `organic` 数组；必须改为 `format: "raw"` + `data_format: "parsed"` 才能拿到解析后的 `organic`。
   - **高比例 `verifying` 静默失败 + HTTP 200 伪装**：首轮 8 次请求有 5 次失败（Q1/Q2/Q3/Q7/Q8），冷却后重试 5 次仍有 1 次失败（Q1），合计正常请求失败率 **46%（6/13）**。虽然官方文档称 `verifying` 返回 HTTP 502，但实际 `/request` REST 端点返回的是 **HTTP 200 + 0 字节空正文**，错误信息仅放在响应头 `x-brd-error: response body was rejected` / `x-brd-error-code: verifying`；调用方若只判 `res.ok` 会直接触发 `JSON.parse` 崩溃。
   - **15 秒查询级封禁**：对失败查询 1 秒后重试，立即被 `x-brd-error-code: failed_query_rejected`（同样是 HTTP 200 + `text/plain` 报错文本，`retry-after: 15`）拒绝。
   - **74% 结果 URL 为加密 `/goto` 跳转链**：7 题成功样本的 62 条 `organic` 中，46 条（基本是第 3–10 名全部）`link` 为 `https://www.google.com/goto?url=CAES...&gsessionid=...`，既无法展示真实来源域名，也无法去重或供后续抓页。实测在 `/request` 请求头附加文档提及的 `x-unblock-resolve-links: 10` 后，仍有 5/7 条为 `/goto` 未解析。
   - **地域漂移与查询改写**：不显式指定 `gl` 时，中文查询被路由到乌兹别克斯坦（`country_code: UZ`）；即使指定 `hl`/`gl`，Google 仍会在 Q4 静默丢弃 `2026`，在 Q8 长查询中丢弃 `site:nextjs.org` 导致 0/10 命中目标站（缩短为 `site:nextjs.org revalidatePath` 后才恢复但仅返 4 条）。

2. **Parallel**：
   - **v1 与 v1beta 破坏性变更**：任务书提示的顶层 `max_results` 在 `POST /v1/search` 会直接报 **HTTP 422**（`Extra inputs are not permitted. Use advanced_settings.max_results`）；`source_policy` 同样必须嵌套在 `advanced_settings` 内；且 `search_queries` 为必填数组（至少 1 项），不能只传 `objective`。
   - **日期过滤缺上界**：`source_policy` 仅支持 `after_date`，不支持普通发布日期上界 `before_date`（接入 Platypus 时 `--before` 需做本地过滤）。
   - **客户端传输兼容**：首次用 Python `urllib` 探测时偶发 `IncompleteRead`，换用 Node.js 原生 `fetch` 后 18/18 次请求全部 200 成功、零异常（与 Platypus 的 Node 运行时完全契合）。
   - **专项验证**：不传 `objective` 仅传单条 `search_queries` 可正常返回 200（`objective` 实为可选），接入 Platypus 统一 `--search` 入口无协议障碍，若能在高阶模式同时传递 `objective` 则可发挥最佳排序与摘录效果。

3. **TinyFish**：
   - **分页从 0 起算**：`page` 为 0-indexed，传 `page=1` 实际拿到的是第 2 页（首测即因此拿到 YouTube 和 `raw.githubusercontent.com` 垃圾结果），正确首页须传 `page=0` 或省略。
   - **日期格式混乱**：同一响应内混出 `2026-12-21T08:13:38Z`、`Oct 19, 2022`、`3 days ago`、`2025年6月23日`，约 1/3 日期无法直接按 ISO 解析。
   - **垂直端点实测**：`domain_type=news` 对 Q5 可正常返回 10 条带 `publisher` 的新闻（2.56s）；但 `domain_type=research_paper` 搜索完整论文标题 `FlashAttention-3 Fast and Accurate Attention with Asynchrony and Low-precision` 仅返回 1 条结果，召回偏弱。

4. **LangSearch**：
   - **参数演进**：官方文档已用 `contents.text` / `contents.highlights` 取代旧的 `summary` 字段；传入 `summary: true` 虽兼容返回 200，但返回的 `summary` 与默认 `snippet` 完全一致。
   - **长尾延迟抖动**：同批次请求延迟波动较大（976ms–4,726ms），冷查询常逼近 4.5s+。
   - **严重日期错标与重复形态**：Q2 中 5 条 `docs.python.org` 的 Python 3.15 文档及 1 条 GitHub `3.15.rst` 被错标为 `2010-02-03T14:15:00.000Z`；Q8 中 `nextjs.org` 同一篇文档的 `.md` 与 HTML 版本同时霸榜（10 条里含 5 个 `.md` 重复变体）。
