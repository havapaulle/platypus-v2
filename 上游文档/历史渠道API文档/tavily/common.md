<!--
doc-meta
类别: 上游文档 / 历史渠道API文档
原始路径: git 42ee070^:references/provider/tavily/common.md（原仓库路径，2026-12-27 随 42ee070 删除）
日期: 2026-12-25
方案相关性: 方案1 前身（TS 基线渠道专属参数文档；现行版本文档见各代码分支）
备注: 历史归档（来自 42ee070^）；正文未改动
-->
# Tavily 常用参数（v2 统一入口）

`{skill_path}` 为 `SKILL.md` 所在目录。配置 `PLATYPUS_TAVILY_API_KEY`（可选 `PLATYPUS_TAVILY_BASE_URL`）。使用统一入口 `--provider tavily --search "..."`，响应为统一 JSON v2（RRF 默认系数 1.0）。

```bash
node {skill_path}/scripts/platypus.js --env {skill_path}/.env \
  --provider tavily --search "Node.js 22 LTS" --limit 5 \
  --topic news --days 7
```

## 公共交集参数（与多渠道共享）

- `--search "关键词"`: 搜索词（原 `--query`）。
- `--limit 5`: 最终结果条数 1–50（原 `--max_results`）。
- `--after` / `--before` / `--between`: 闭区间日期，自动派生排他 `start_date`/`end_date` 并开启 `filter_by_published_date=true`（原 `--start_date`/`--end_date`）。
- `--include_domains` / `--exclude_domains`: 域名筛选（包含域名下推 `include_domains`，排除本地复核）。

## Tavily 专属参数（仅单渠道，`--<字段>`）

- `--topic <general|news|finance>` [仅单家] 默认 `general`: 检索主题。
- `--country <文本>` [仅单家]: 国家/地区优先（如 `"united states"`、`china`）。
- `--search_depth <basic|advanced>` [仅单家] 默认 `basic`: 检索深度（`advanced` 消耗双倍额度）。
- `--days <正整数>` [仅单家]: 最近天数，**仅在 `--topic news` 时有效**，且不能与公共日期参数混用。
- `--time_range <day|week|month|year|d|w|m|y>` [仅单家]: 相对时间范围，不能与公共日期参数混用。
- `--include_raw_content <true|false>` [仅单家]: 是否返回原始网页内容。

查看实时帮助：`node {skill_path}/scripts/platypus.js --provider tavily --help`。
