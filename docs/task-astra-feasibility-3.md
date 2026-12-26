# 任务：三家新搜索 API 接入 Platypus 可行性调查（OpenHands gpt-6.3-astra）

你是接入可行性调查员。项目 `~/workspace/platypus/`（skill+CLI 聚合搜索，抽象层三种调用形式：并发融合 RRF / 优先级降级 / 单渠道透传；交集字段 --search --limit --include_domains --exclude_domains --snippet_max_chars --after/--before --title_contains --url_contains --site_path --max_per_host；失败透传 failures[]/skipped[]）。先读 SKILL.md 与 source-code/src/ 现有适配器理解接入点，并参考上一轮报告 `~/workspace/platypus-analysis/report-astra-feasibility.md` 的格式与口径。

## 对象与 key
key 在 `~/workspace/platypus/.env`（600）：PLATYPUS_LINKUP_API_KEY、PLATYPUS_FIRECRAWL_API_KEY、PLATYPUS_YOU_API_KEY。
**报告绝不出现 key 值。** 可发真实测试请求，每家十几次以内；Firecrawl 免费约 500 次/月且 search 可能按抓取计费，You.com 额度有限，都省着用、不要开全文抓取类选项除非验证必要。

## 调查内容（每家）
1. 接口形态：endpoint、鉴权、请求/响应结构（实测样本佐证，存 samples-feasibility-3/，不含 key）。
2. 交集字段映射表：逐项标注原生 / 二次筛选模拟 / 不支持；特别注意 --limit、--after/--before（原生日期？响应带日期？）、域名过滤、新闻类型。
3. 响应字段：title/url/snippet/date 有无、snippet 长度质量、排名稳定性（同参复查）。
4. 失败形态：假 key 测一次，状态码与错误结构，能否映射 failures[] kind 分类，错误正文是否需脱敏。
5. 限流与额度：免费额度、超额行为（拒绝/扣费）、限速；对 all 融合与优先级降级的影响。
6. 接入工作量估计与建议调用形式（进 all / 点名 RRF / 仅显式单渠道），注意「可点名」与「默认会请求」拆分问题。
7. 风险：条款限制、中文支持、稳定性信号。

## 输出
报告 `~/workspace/platypus-analysis/report-astra-feasibility-3.md`：开头结论表（可否接入/建议形式/主要坑/工作量），然后每家一节。不写接入代码。
