# 任务：接入五家新渠道 + 权重/系数落地（agy 写代码）

项目 `~/workspace/platypus/`（skill+CLI 聚合搜索）。先读 SKILL.md、references/、source-code/src/ 现有适配器结构、docs 依据 `~/workspace/platypus-analysis/report-consolidated.md` 与 `platypus-TODO.md`（决策金标准），以及各家质量/可行性报告里对应章节的接口细节与坑。

## 接入五家（key 在 ~/workspace/platypus/.env，报告/代码/文档绝不出现 key 值）
变量名：PLATYPUS_PARALLEL_API_KEY、PLATYPUS_EPOCHAL_API_KEY、PLATYPUS_YOU_API_KEY、PLATYPUS_TINYFISH_API_KEY、PLATYPUS_LINKUP_API_KEY。
每家：adapter（交集字段映射：原生优先、不能原生用二次筛选模拟并注明、失败走现有 failures[]/skipped[] 透传与 kind 分类、错误正文脱敏参考 anysearch/keenable 做法）+ 注册 + references/provider/<渠道>/ 文档 + 测试。旧命令 `search <provider> --query` 与三种调用形式（all 融合/优先级降级/单渠道透传）都要支持新渠道。

## 调用边界与权重（Zen 已拍板）
- **Epochal**：第一梯队主力，进默认 all 与优先级，优先级权重 **2**，RRF 系数与主力档一致（加大档）。额度/计费未知，文档注明。
- **Parallel**：主力级，进 all 融合（见下 all 定义），锁 fast 档（中级努力）控费；优先级模式权重 2。绑卡超额真扣，文档注明费用风险。
- **You.com**：兜底，进 all 与优先级，权重 **1**，系数中低；POST+highlights，中文显式传 language ZH-HANS；赠金额度有时效，文档注明。
- **TinyFish、Linkup**：**备选渠道**，进 all 与优先级，权重 **1**，RRF 系数低（建议 0.5），文档明确标注「备选：质量约 70 分档、额度尚可，主力不可用时兜底」。
- 现有渠道权重同步落地：exa/keenable/perplexity 权重 2，brave/tavily/anysearch 权重 1；主力档 RRF 系数加大（建议 1.5–2.0 定一个值并说明），anysearch 系数低（0.5）。
- zhihu/doubao 保持特殊渠道显式调用不变。
- **all 模式定义（Zen 2026-12-25 纠正）**：所有已接入渠道都进 all，**只排除 zhihu、doubao 两个特殊渠道**。即 all = anysearch/brave/exa/keenable/perplexity/tavily + parallel/epochal/you/tinyfish/linkup 共 11 家。

## adapter 默认参数（all/优先级模式，Zen 定）
1. 有搜索努力程度参数的开中级（逐家映射：parallel fast、you highlights、linkup standard、tinyfish 默认 web、epochal 查文档定中档；现有渠道同理核对）
2. 格式能选 markdown 就选 markdown，没有该选项就不传
3. 能只返回高亮/清洗结果 + 原始 URL 的开启，不灌整页原文

## 顺带修复（TODO 已确认）
- brave 统一层 `--include_domains` 转 `site:`（域名限定实测只剩 3/10 的 bug）
- SKILL.md 旧文案同步（优先级权重、渠道名单含五家新渠道与备选标注、删「英文优先 AnySearch」）
- `PLATYPUS_RRF_COEFFICIENTS=""` 空串不报错

## 验证
- typecheck/lint/build 过，本地测试全过并补新渠道测试
- 真实 key 实测：五家各至少单渠道 1 次、all 融合 1 次（含新渠道）、优先级降级 1 次；Parallel 测试请求少而精（绑卡额度）
- 重建 scripts/platypus.js
- 报告写到 `~/workspace/platypus-analysis/report-agy-integrate-5.md`：每家字段映射表、权重/系数最终值、实测结果、已知限制。无 key 值。
