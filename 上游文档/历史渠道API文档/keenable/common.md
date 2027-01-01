<!--
doc-meta
类别: 上游文档 / 历史渠道API文档
原始路径: git 42ee070^:references/provider/keenable/common.md（原仓库路径，2026-12-27 随 42ee070 删除）
日期: 2026-12-25
方案相关性: 方案1 前身（TS 基线渠道专属参数文档；现行版本文档见各代码分支）
备注: 历史归档（来自 42ee070^）；正文未改动
-->
# Keenable 常用参数（v2 统一入口）

`{skill_path}` 指 `SKILL.md` 所在目录。配置 `PLATYPUS_KEENABLE_API_KEY`（`POST https://api.keenable.ai/v1/search`）。使用统一入口 `--provider keenable --search "..."`，响应为统一 JSON v2（RRF 默认系数 1.5）。

```bash
node {skill_path}/scripts/platypus.js --env {skill_path}/.env \
  --provider keenable --search "Node.js fetch documentation" \
  --include_domains nodejs.org --limit 3 --snippet_max_chars 500 --mode pro
```

## 公共交集参数（与多渠道共享）

- `--search "关键词"`: 必填非空搜索词（原 `--query`），支持官方搜索运算符。
- `--limit`: 最终结果条数 1–50（原 `--max_results`）。
- `--snippet_max_chars`: 片段截断长度（在 180–10000 范围内自动同步下推 `snippet_max_length`）。
- `--include_domains` / `--exclude_domains` / `--site_path`: 域名筛选（单域下推 `site`，排除下推 `exclude_domains`）。
- `--after` / `--before` / `--between`: 闭区间发布日期（下推 `published_after` / `published_before`）。

## Keenable 专属参数（仅单渠道，`--<字段>`）

- `--mode <pro|realtime>` [仅单家] 默认 `pro`: 搜索模式。
- `--safety_mode <off|moderate|strict>` [仅单家]: 安全过滤级别（`moderate`/`strict` 不可与 `--disable_cards true` 同用）。
- `--disable_cards <true|false>` [仅单家]: 是否禁用卡片结果。
- `--acquired_after <文本>` / `--acquired_before <文本>` [仅单家]: 抓取起始/截止时间。
- `--query_time <文本>` [仅单家]: 查询基准时间（支持 Unix 秒字符串等）。
- `--session_id <文本>` [仅单家]: 会话标识（≤128 字符）。
- `--objective <文本>` [仅单家]: 检索目标说明（≤5000 字符）。

查看实时帮助：`node {skill_path}/scripts/platypus.js --provider keenable --help`。
