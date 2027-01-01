<!--
doc-meta
类别: 上游文档 / 历史渠道API文档
原始路径: git 42ee070^:references/provider/epochal/common.md（原仓库路径，2026-12-27 随 42ee070 删除）
日期: 2026-12-25
方案相关性: 方案1 前身（TS 基线渠道专属参数文档；现行版本文档见各代码分支）
备注: 历史归档（来自 42ee070^）；正文未改动
-->
# Epochal 常用参数（v2 统一入口）

`{skill_path}` 指 `SKILL.md` 所在目录。配置 `PLATYPUS_EPOCHAL_API_KEY`（`POST https://api.epochal.com/v1/search`）。第一梯队主力渠道（RRF 默认系数 1.5），中文政策、官方一手来源与双边界时间筛选表现突出。

> 注意：额度与超额计费规则尚未公开确认，请关注控制台用量。

```bash
node {skill_path}/scripts/platypus.js --env {skill_path}/.env \
  --provider epochal --search "Next.js App Router hydration" \
  --limit 5 --snippet_max_chars 1000 --include_text false
```

## 公共交集参数（与多渠道共享）

- `--search "关键词"`: 必填非空搜索词（原 `--query`；纯数字文本保持字符串）。
- `--limit`: 最终结果条数 1–50（原 `--num_results`）。
- `--snippet_max_chars`: 片段字符上限（1–10000 范围内自动同步下推 `max_snippet_characters`）。
- `--include_domains` / `--exclude_domains`: 下推 `domains`（剔除被排除覆盖者）与 `exclude_domains`。
- `--after` / `--before` / `--between`: 闭区间发布日期（下推 RFC 3339 `published_after` / `published_before`）。

## Epochal 专属参数（仅单渠道，`--<字段>`）

- `--languages <语言代码>` [仅单家，可重复传参最多 8 项]: 如 `--languages zh --languages en`。
- `--location <地区代码>` [仅单家]: 如 `CN`、`US`。
- `--categories <news|finance|legal|publications|companies|people|maps>` [仅单家，可重复传参最多 7 项]: 内容分类过滤。
- `--include_text <true|false>` [仅单家] 默认 `false`: 是否抓取全文。

查看实时帮助：`node {skill_path}/scripts/platypus.js --provider epochal --help`。
