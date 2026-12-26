# Platypus TODO

> 2026-12-25 Zen 拍板：已接入渠道一个不移除；zhihu、doubao 本来就是为特殊场景保留的，继续保留。
> 当前阶段只调查研究，等测试、调研充分后再改代码。本文件记录已定决策与待办，改代码时照此执行。

## 已定决策（改代码时执行）

### 默认优先级权重（优先级降级模式选谁）
- 第一档（主力）权重 **2**：exa、keenable、perplexity（接入后 parallel 并列第一档，见下）
- 降级档权重 **1**：brave、tavily、anysearch
- zhihu、doubao 不进优先级默认（特殊渠道，显式指定才用，保持现状）
- 注：权重重复时随机选一个（已实现）；权重 2 不是先选、是被选中概率更高——若要严格分档顺序需另行设计，改代码时与 Zen 确认语义

### 渠道系数（all 并发融合 RRF 打分倍率）
- 主力档渠道系数加大，让 all 模式下第一档结果得分更高、排更前
- 具体数值改代码时定（候选：主力 1.5–2.0，降级档 1.0，anysearch 可更低如 0.5）
- 优先级权重与渠道系数是两个独立配置（已实现，勿混）

### 不移除名单
- anysearch、doubao 虽质量评估建议移除，Zen 决定保留：anysearch 降为权重 1 + 低系数；doubao、zhihu 特殊场景保留、显式调用

### all / 优先级模式下各 adapter 默认参数（Zen 2026-12-25 定）
1. 有搜索努力程度参数的，开**中级**（如 parallel fast/advanced 取中、tavily basic/advanced 取中、exa type、keenable realtime/pro、perplexity fast/默认——逐家映射表改代码时定）
2. 格式默认 **markdown**（摘录/正文类字段优先 markdown 形态）
3. 能只返回高亮值/清洗后结果 + 原始 URL 的，开启（如 exa highlights、you.com highlights；不要整页原文灌进融合结果）

## 待修复（调研确认的问题）
- [ ] brave 统一层 `--include_domains` 未转 `site:`，域名限定实测只剩 3/10（原生 site: 是 10/10）
- [ ] SKILL.md 旧文案同步：「非 200 再试下一家」「默认优先级从高到低」「英文资料优先使用 AnySearch」
- [ ] `PLATYPUS_RRF_COEFFICIENTS=""` 空串报 JSON 解析错误
- [ ] P2-4：单渠道透传纯数字字符串被转 number
- [ ] P3：补测试、keenable site_path 下推、max_per_host 统计口径
- [ ] perplexity 默认偏慢（2.30s），考虑默认透传 fast（1.20s，Top-3 质量基本无损）——改前确认

## 新渠道接入（等调研齐了再定）
- [ ] **Parallel**：质量第一梯队，决定接入；进 all 融合（all=全部渠道只排除 zhihu/doubao），锁 fast 档控费，优先级权重 2
- [ ] **You.com**：质量有条件接入——全场最快（0.7–0.8s）、日期覆盖最高（85%）、新闻强、长摘录；权威度第二梯队，定位高速/新闻/日期区间兜底（替代 tavily 位置），排第一档之后；接入须 POST+highlights、中文显式传 ZH-HANS；赠金额度有时效，先显式单渠道
- [ ] **TinyFish / Linkup**：Zen 2026-12-25 改定为备选接入（接近 70 分、额度尚可），权重 1、RRF 系数低、文档标注备选
- [ ] Firecrawl：质量不达标，不接入（慢、召回残缺、日期 0%）
- [ ] LangSearch / Bright Data：质量不达标，不接入（key 已存 .env 备用）
- [ ] **Epochal**：质量第一梯队甚至领跑（AA 85.4 榜首，中文政策 9/10 官网、双边界时间+7 类垂直筛选），决定接入主力档；接入前派 OpenHands 查可行性（额度/超额/字段映射）
- [ ] Valyu：质量不达标，不接入
- [ ] jina：beta 关闭中，拿到有效 key 实测后再恢复；ollama：标记未来移除

## 未决问题（Zen 未拍板）
- [ ] `--after`/`--before` 边界含不含当天（现实现不含）
- [ ] 日期区间简写 `--between` 要不要加
- [ ] 优先级权重 2/1 是概率权重还是严格分档（见上）

## GitHub 备份
- 公开仓库 https://github.com/havapaulle/platypus（2026-12-25 建，同日改公开；密钥永不入库，推送前扫 .env 真实值），脱敏同步目录 `~/workspace/platypus-github/`（代码 + docs/ 报告与 TODO，排除 .env/node_modules，推送前用 .env 真实值扫一遍）
- 推送：`GIT_SSH_COMMAND="ssh -i /home/hatch/.ssh/id_ed25519 -o IdentitiesOnly=yes" git push`（remote 走 ssh.github.com:443；注意 ssh 默认 HOME 是 /root，必须显式 -i）
- 代码/文档/进度有更新及时同步推送，防沙箱回收

## 依据报告（platypus-analysis/）
- report-agy-quality.md — TinyFish/BrightData/LangSearch/Parallel 质量
- report-astra-feasibility.md — 上四家可行性
- report-agy-quality-existing.md — 已接入八家质量
- report-astra-feasibility-3.md — Linkup/Firecrawl/You.com 可行性
- report-agy-quality-3.md — 上三家质量
