<!--
doc-meta
类别: 上游文档 / 历史渠道API文档
原始路径: git 42ee070^:references/provider/you/common.md（原仓库路径，2026-12-27 随 42ee070 删除）
日期: 2026-12-25
方案相关性: 方案1 前身（TS 基线渠道专属参数文档；现行版本文档见各代码分支）
备注: 历史归档（来自 42ee070^）；正文未改动
-->
# You.com 常用参数（v2 统一入口）

`{skill_path}` 指 `SKILL.md` 所在目录。配置 `PLATYPUS_YOU_API_KEY`（`POST https://ydc-index.io/v1/search`）。低延迟兜底渠道（RRF 默认系数 0.8），新闻与双边日期区间表现好。

> 额度提示：注册/验证赠金为限时一次性额度，请留意有效期与账期上限。

```bash
node {skill_path}/scripts/platypus.js --env {skill_path}/.env \
  --provider you --search "个人养老金税收政策" --limit 5 \
  --language ZH-HANS --extraction.extraction_mode highlights
```

## 公共交集参数（与多渠道共享）

- `--search "关键词"`: 必填非空搜索词（原 `--query`）。含汉字查询默认自动传 `language=ZH-HANS`。
- `--limit`: 最终结果条数 1–50（原 `--count`）。
- `--after` / `--before` / `--between`: 闭区间日期；双端存在时下推 `freshness=LtoU`，仅单边时本地按 `calendarDay` 复核。
- `--include_domains` / `--exclude_domains`: 两者上游互斥；同存时仅下推 `include_domains`，排除本地执行。

## You.com 专属参数（仅单渠道，`--<字段>`）

- `--country <2位国家代码>` [仅单家]: 如 `CN`、`US`。
- `--language <语言代码>` [仅单家]: 简体中文可显式传 `ZH-HANS`。
- `--safesearch <off|moderate|strict>` [仅单家]: 安全搜索过滤。
- `--extraction.extraction_mode <highlights|full>` [仅单家] 默认 `highlights`: 片段提取模式。

查看实时帮助：`node {skill_path}/scripts/platypus.js --provider you --help`。
