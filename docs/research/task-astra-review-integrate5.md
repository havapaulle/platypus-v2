# 任务：审查五家渠道接入（OpenHands gpt-6.3-astra）

你是审查员。agy 刚完成五家渠道接入（parallel/epochal/you/tinyfish/linkup）+ 权重系数落地 + brave 域名修复。任务书 `~/workspace/platypus-analysis/task-agy-integrate-5.md`，agy 报告 `report-agy-integrate-5.md`，决策依据 `report-consolidated.md` 与 `platypus-TODO.md`。项目 `~/workspace/platypus/`。
key 在 `~/workspace/platypus/.env`，可用真实 key 实测（Parallel 绑卡额度，请求少而精），报告绝不出现 key 值。

## 审查清单（逐项给结论，P0/P1/P2/P3 分级）
1. **all 定义**：all 是否 11 家全进、只排除 zhihu/doubao；点名多选、单渠道、旧命令 search <provider> 是否正常。
2. **权重与系数**：优先级权重第一档 2（exa/keenable/perplexity/epochal/parallel）、其余 1；RRF 系数主力 1.5、brave/tavily 1.0、you 0.8、anysearch/tinyfish/linkup 0.5 是否与代码一致；用户配置覆盖是否仍有效；空串系数不报错。
3. **adapter 默认参数三条**（all/优先级模式逐家核对）：①努力程度中级档；②格式能选 markdown 就选、没有就不传（查有没有硬塞无效参数）；③只返高亮/清洗结果+原始 URL、不灌整页原文。
4. **交集字段映射**：五家新渠道逐字段原生/二次筛选/不支持与报告声称是否一致，抽测日期、域名、limit。
5. **失败透传**：假 key 制造失败，failures[]/skipped[] 形态与 kind 分类正确，错误正文不泄漏，all 模式一家失败不拖垮整批，优先级模式业务错误能降级。
6. **brave 域名修复**：include_domains/site_path 下推 site: 实测合规。
7. **文档**：SKILL.md、references 五家新文档、备选标注（tinyfish/linkup）、Parallel 费用风险、Epochal 计费未知、You.com 额度时效是否写清；与代码一致。
8. **回归**：typecheck/lint/测试亲自跑，旧六家行为不变，scripts/platypus.js 已重建且与源码一致。
9. **安全**：全仓扫 key 泄漏（用 .env 真实值比对，不打印值）。

## 输出
报告 `~/workspace/platypus-analysis/report-astra-review-integrate5.md`：结论先行（可发布/修完再发），问题按 P0–P3 列，每条给证据（文件/行或实测结果）与修复建议。不要改代码，只审查。
