<!--
doc-meta
类别: 上游文档 / 历史渠道API文档
原始路径: git 42ee070^:references/provider/tinyfish/common.md（原仓库路径，2026-12-27 随 42ee070 删除）
日期: 2026-12-25
方案相关性: 方案1 前身（TS 基线渠道专属参数文档；现行版本文档见各代码分支）
备注: 历史归档（来自 42ee070^）；正文未改动
-->
# TinyFish 常用参数（备选渠道，v2 统一入口）

> **备选渠道**：质量约 70 分档、额度尚可，RRF 默认系数 0.5。

`{skill_path}` 指 `SKILL.md` 所在目录。配置 `PLATYPUS_TINYFISH_API_KEY`（`GET https://api.search.tinyfish.ai/`，使用 TinySearch，不启动浏览器 Agent）。

```bash
node {skill_path}/scripts/platypus.js --env {skill_path}/.env \
  --provider tinyfish --search "Node.js fetch" \
  --include_domains nodejs.org --after 2026-01-01 --limit 5
```

## 公共交集参数（与多渠道共享）

- `--search "关键词"`: 必填非空搜索词（原 `--query`）。
- `--limit`: 本地按 `--limit` 截断（上游无原生条数参数）。
- `--include_domains` / `--exclude_domains`: 合并为逗号串下推（合计超过 1000 字符时退回本地筛选）。
- `--after` / `--before` / `--between`: 闭区间日期，下推 `after_date` / `before_date`（不能与 `--recency_minutes` 或 `--domain_type research_paper` 同用）。

## TinyFish 专属参数（仅单渠道，`--<字段>`）

- `--language <语言代码>` [仅单家]: 如 `zh`、`en`。
- `--location <地区代码>` [仅单家]: 如 `CN`、`US`。
- `--page <0-10>` [仅单家]: 页码。
- `--domain_type <news|research_paper>` [仅单家]: 垂直类型（`research_paper` 不能与公共日期同用）。
- `--recency_minutes <正整数>` [仅单家]: 最近分钟数（不能与公共日期同用）。
- `--purpose <文本>` [仅单家]: 检索目的说明。

查看实时帮助：`node {skill_path}/scripts/platypus.js --provider tinyfish --help`。
