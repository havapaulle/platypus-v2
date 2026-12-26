# 任务：寻找还有免费额度的搜索 API 平台（调研，不注册不绑卡）

背景：Platypus 聚合搜索已适配 anysearch、brave、exa、keenable、perplexity、tavily、zhihu、doubao；
已废弃 ollama、jina、searxng。以上全部排除，不要再推荐。

目标：找其他提供 Web 搜索 API 且有免费额度的平台。接受需要绑卡的，接受学生优惠/学生包渠道。
优先每月 recurring 免费额度，一次性试用额度也要列但标注清楚，不要混为一谈。

每家核实并标注依据（官方定价/文档页优先，查不到标未确认，不要编）：
- 平台名、官网/文档链接
- 免费额度：多少次/月或一次性多少、是否 recurring、超额是停机还是扣费
- 是否需要绑卡、是否需要实名/学生认证、注册门槛
- 搜索 API 能力：query、条数上限、域名限定、日期筛选、语言/国家、新闻类别
- 响应字段：标题/链接/摘要/日期有没有
- 适合不适合接入 Platypus 交集模型（query/limit/域名/日期/标题网址后筛）

候选方向（不限于此，自己扩展）：Google Custom Search、Serper、SerpApi、SearchAPI.io、Bright Data SERP、
ScrapingDog、ValueSERP、Zenserp、Mojeek、Yandex、Baidu 搜索 API、You.com、Linkup、Firecrawl、Parallel、Valyu、
Diffbot、Kagi、Marginalia、Common Crawl、Azure/Bing 搜索（注意 Bing API 是否已退役）、GitHub 学生包里的搜索相关优惠。
