# 任务：四家新搜索 API 接入 Platypus 可行性调查（OpenHands gpt-6.3-astra）

你是接入可行性调查员。项目在 `~/workspace/platypus/`（skill+CLI 聚合搜索，已有抽象层：三种调用形式——并发融合 RRF / 优先级降级 / 单渠道透传；交集字段 --search --limit --include_domains --exclude_domains --snippet_max_chars --after/--before --title_contains --url_contains --site_path --max_per_host；失败透传 failures[]/skipped[]，适配器返回成功/失败）。先读 `~/workspace/platypus/SKILL.md` 和 `source-code/src/` 下现有适配器（任选 exa/brave/tavily 看结构）理解接入点。

## 四家与 key
key 在 `~/workspace/platypus/.env`（600），变量名 PLATYPUS_TINYFISH_API_KEY / PLATYPUS_BRIGHTDATA_API_KEY / PLATYPUS_LANGSEARCH_API_KEY / PLATYPUS_PARALLEL_API_KEY。
**报告里绝不出现任何 key 值。** 可以用 key 发真实测试请求（每家控制在十几次以内，Parallel 是绑卡 $5/月额度、超额真扣，测试请求尽量少而精；其余三家免费额度内）。

## 调查内容（每家）
1. 接口形态：endpoint、鉴权方式、请求/响应结构（实测样本佐证，样本存 platypus-analysis/samples-feasibility/，不许含 key）。
2. 交集字段映射表：每个交集字段是原生支持 / 需二次筛选模拟 / 不支持，逐项标注；特别注意 --limit（有无条数参数）、--after/--before（原生日期还是只能后筛、响应带不带日期）、域名过滤、新闻类型。
3. 响应字段：title/url/snippet/date 各有没有、snippet 长度与质量、排名稳定性。
4. 失败形态：用假 key 或坏参数测一次，错误响应结构长什么样、HTTP 状态码、能否干净地映射到现有 failures[] 的 kind 分类（http_error/timeout/network_error/invalid_json/upstream_error/invalid_response/request_error）；错误正文是否可能含敏感信息需脱敏（参考 anysearch/keenable 不读正文的做法）。
5. 限流与额度：免费额度、超额行为（拒绝还是扣费）、限速；对优先级降级/并发融合的影响（如 Parallel 慢、Bright Data 需 zone）。
6. Bright Data 专项：账号下 zone 现状（只读查询，不要新建付费资源）、SERP 结果解析成本（返回的是结构化 JSON 还是 HTML 需解析）、引擎选择（google/bing/baidu）。
7. 接入工作量估计：写 adapter + 注册 + references 文档 + 测试，大致多少代码、有无特殊坑；是否适合进 all 并发融合与优先级默认候选，还是只适合显式单渠道。
8. 风险：条款限制（如禁止竞品/转售）、中文支持、服务稳定性信号。

## 输出
报告写到 `~/workspace/platypus-analysis/report-astra-feasibility.md`：
- 开头一页结论表：四家 × （可否接入 / 适合哪种调用形式 / 主要坑 / 工作量）
- 然后每家一节详细调查（字段映射表 + 实测证据 + 失败形态）
- 不要写接入代码，本轮只调查。
