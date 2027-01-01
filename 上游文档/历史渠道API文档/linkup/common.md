<!--
doc-meta
类别: 上游文档 / 历史渠道API文档
原始路径: git 42ee070^:references/provider/linkup/common.md（原仓库路径，2026-12-27 随 42ee070 删除）
日期: 2026-12-25
方案相关性: 方案1 前身（TS 基线渠道专属参数文档；现行版本文档见各代码分支）
备注: 历史归档（来自 42ee070^）；正文未改动
-->
# Linkup 常用参数（备选渠道，v2 统一入口）

> **备选渠道**：质量约 70 分档、额度尚可，RRF 默认系数 0.5。

`{skill_path}` 指 `SKILL.md` 所在目录。配置 `PLATYPUS_LINKUP_API_KEY`（`POST https://api.linkup.so/v1/search`，Bearer 鉴权）。

```bash
node {skill_path}/scripts/platypus.js --env {skill_path}/.env \
  --provider linkup --search "Node.js fetch" --limit 5 --depth standard
```

## 公共交集参数（与多渠道共享）

- `--search "关键词"`: 必填非空搜索词（原 `--query`，自动映射为上游 `q`）。
- `--limit`: 最终结果条数 1–50（原 `--maxResults`）。
- `--include_domains` / `--exclude_domains`: 下推 `includeDomains` / `excludeDomains` 并本地复核。
- `--after` / `--before` / `--between`: 闭区间日期（须晚于 `1970-01-01`）；跨日下推 `fromDate` / `toDate`，同日仅下推 `toDate` 并本地按 `exactDay` 精确筛选。

## Linkup 专属参数（仅单渠道，`--<字段>`）

- `--depth <flash|fast|standard|deep>` [仅单家] 默认 `standard`: 检索深度（`deep` 费用较高，仅单家可用）。
- `--includeImages <true|false>` [仅单家]: 是否包含图片结果。

## 能力边界说明

- v2 统一入口固定 `outputType=searchResults`；原 `sourcedAnswer` / `structured` 非网页榜单模式已明确舍弃。

查看实时帮助：`node {skill_path}/scripts/platypus.js --provider linkup --help`。
