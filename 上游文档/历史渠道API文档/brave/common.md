<!--
doc-meta
类别: 上游文档 / 历史渠道API文档
原始路径: git 42ee070^:references/provider/brave/common.md（原仓库路径，2026-12-27 随 42ee070 删除）
日期: 2026-12-25
方案相关性: 方案1 前身（TS 基线渠道专属参数文档；现行版本文档见各代码分支）
备注: 历史归档（来自 42ee070^）；正文未改动
-->
# Brave 常用参数（v2 统一入口）

`{skill_path}` 为 `SKILL.md` 所在目录。配置 `PLATYPUS_BRAVE_API_KEY`（可选 `PLATYPUS_BRAVE_BASE_URL`）。使用统一入口 `--provider brave --search "..."`，响应为统一 JSON v2（RRF 默认系数 1.0）。

```bash
node {skill_path}/scripts/platypus.js --env {skill_path}/.env \
  --provider brave --search "Node.js release" --limit 5 \
  --country US --search_lang en
```

## 公共交集参数（与多渠道共享）

- `--search "关键词"`: 搜索词，映射为上游 `q`（原 `--query`）。
- `--limit 5`: 最终结果条数 1–50（原 `--count`）。
- `--after` / `--before` / `--between`: 闭区间日期，映射为 `freshness=YYYY-MM-DDtoYYYY-MM-DD`（原 `--freshness`）。
- `--include_domains`: 长度允许时下推为 `site:` 查询并本地复核。

## Brave 专属参数（仅单渠道，`--<字段>`）

- `--country <2位国家代码>` [仅单家]: 如 `US`、`CN`。
- `--search_lang <语言代码>` [仅单家]: 如 `en`、`zh-hans`（注意上游拒绝 `zh`/`zh-cn`）。
- `--ui_lang <语言代码>` [仅单家]: 界面语言代码。
- `--safesearch <off|moderate|strict>` [仅单家]: 安全搜索过滤。
- `--result_filter <web|news>` [仅单家] 默认 `web`: 结果区块类型，单家可切换 `news`（暂不支持多类型逗号混写；若查询无新闻命中，上游返回无 `news` 区块的 HTTP 200 响应，CLI 归一化为空榜 `[]`）。
- `--offset <0-9>` [仅单家]: 分页偏移量。

查看实时帮助：`node {skill_path}/scripts/platypus.js --provider brave --help`。
