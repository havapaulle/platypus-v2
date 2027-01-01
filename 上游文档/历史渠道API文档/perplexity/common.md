<!--
doc-meta
类别: 上游文档 / 历史渠道API文档
原始路径: git 42ee070^:references/provider/perplexity/common.md（原仓库路径，2026-12-27 随 42ee070 删除）
日期: 2026-12-25
方案相关性: 方案1 前身（TS 基线渠道专属参数文档；现行版本文档见各代码分支）
备注: 历史归档（来自 42ee070^）；正文未改动
-->
# Perplexity Search 常用参数（v2 统一入口）

`{skill_path}` 为 `SKILL.md` 所在目录。配置 `PLATYPUS_PERPLEXITY_API_KEY`（Bearer 鉴权）。使用统一入口 `--provider perplexity --search "..."`，响应为统一 JSON v2（RRF 默认系数 1.5）。

```bash
node {skill_path}/scripts/platypus.js --env {skill_path}/.env \
  --provider perplexity --search "latest AI developments" --limit 3 \
  --country US --search_language_filter en
```

## 公共交集参数（与多渠道共享）

- `--search "关键词"`: 必填搜索词（原 `--query`）。
- `--limit`: 最终结果条数 1–50（原 `--max_results`）。
- `--include_domains` / `--exclude_domains`: 域名筛选（包含域名下推 `search_domain_filter`，排除本地复核）。
- `--after` / `--before` / `--between`: 闭区间发布日期（自动转换为 `MM/DD/YYYY` 下推 `search_after_date_filter` / `search_before_date_filter`）。

## Perplexity 专属参数（仅单渠道，`--<字段>`）

- `--search_type <web|fast|people>` [仅单家] 默认 `web`: 搜索类型。
- `--country <2位国家代码>` [仅单家]: 2 位 ISO 3166-1 国家代码，如 `US`、`CN`。
- `--search_language_filter <2位语言代码>` [仅单家，可重复传参最多 20 项]: 如 `--search_language_filter en --search_language_filter zh`。
- `--search_recency_filter <hour|day|week|month|year>` [仅单家]: 相对时间窗口（不能与公共日期参数混用）。
- `--last_updated_after_filter <MM/DD/YYYY>` / `--last_updated_before_filter <MM/DD/YYYY>` [仅单家]: 最后更新日期过滤（严格校验真实日历日期）。

查看实时帮助：`node {skill_path}/scripts/platypus.js --provider perplexity --help`。
