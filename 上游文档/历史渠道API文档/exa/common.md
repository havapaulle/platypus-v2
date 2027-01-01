<!--
doc-meta
类别: 上游文档 / 历史渠道API文档
原始路径: git 42ee070^:references/provider/exa/common.md（原仓库路径，2026-12-27 随 42ee070 删除）
日期: 2026-12-25
方案相关性: 方案1 前身（TS 基线渠道专属参数文档；现行版本文档见各代码分支）
备注: 历史归档（来自 42ee070^）；正文未改动
-->
# Exa 常用参数（v2 统一入口）

`{skill_path}` 为 `SKILL.md` 所在目录。配置 `PLATYPUS_EXA_API_KEY`（可选 `PLATYPUS_EXA_BASE_URL`）。使用统一入口 `--provider exa --search "..."`，响应为统一 JSON v2。

```bash
node {skill_path}/scripts/platypus.js --env {skill_path}/.env \
  --provider exa --search "Node.js fetch" --limit 5 \
  --type auto --contents.highlights true
```

## 公共交集参数（与多渠道共享）

- `--search "关键词"`: 搜索词（原 `--query`）。
- `--limit 5`: 最终结果条数 1–50（原 `--numResults`）。
- `--after` / `--before` / `--between`: 闭区间发布日期筛选（原 `--startPublishedDate` / `--endPublishedDate`）。
- `--include_domains` / `--exclude_domains`: 域名筛选（单域时下推 `includeDomains`，其余本地复核）。

## Exa 专属参数（仅单渠道，`--<字段>`）

- `--type <auto|neural|keyword|fast|deep>` [仅单家] 默认 `auto`: 搜索模式（`deep` 费用较高，仅单家可用）。
- `--category <company|research paper|news|pdf|github|tweet|personal site|linkedin profile|financial report|people>` [仅单家]: 内容分类过滤（含空格值需加引号）。
- `--userLocation <2位国家代码>` [仅单家]: 用户所在国家代码，如 `US`、`CN`（非严格地区过滤）。
- `--useAutoprompt <true|false>` [仅单家]: 是否启用自动查询改写。
- `--contents.highlights <true|false>` [仅单家] 默认 `true`: 是否返回高亮片段。
- `--contents.text <true|false>` [仅单家]: 是否返回正文文本（可能增加费用）。
- `--contents.summary <true|false>` [仅单家]: 是否返回摘要（可能增加费用）。
- `--livecrawl <never|fallback|always|auto>` [仅单家]: 实时抓取策略。

查看实时帮助：`node {skill_path}/scripts/platypus.js --provider exa --help`。
