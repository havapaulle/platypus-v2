<!--
doc-meta
类别: 上游文档 / 历史渠道API文档
原始路径: git 42ee070^:references/provider/parallel/common.md（原仓库路径，2026-12-27 随 42ee070 删除）
日期: 2026-12-25
方案相关性: 方案1 前身（TS 基线渠道专属参数文档；现行版本文档见各代码分支）
备注: 历史归档（来自 42ee070^）；正文未改动
-->
# Parallel 常用参数（v2 统一入口）

`{skill_path}` 指 `SKILL.md` 所在目录。配置 `PLATYPUS_PARALLEL_API_KEY`（`POST https://api.parallel.ai/v1/search`）。第一梯队主力级渠道（RRF 默认系数 1.5）。

> 费用风险提示：Parallel 为绑卡按量计费账号（超额自动扣费，不设硬停）。省略 `--mode` 时 CLI 默认锁定 `fast` 档控费；升级 `basic` / `advanced` 仅限单家模式。注意使用 `--extra-json` / `--extra-json-file` 传入 `{"mode":"basic"}` 或 `{"mode":"advanced"}` 同样会覆盖默认 `fast` 档位并产生更高费用。

```bash
node {skill_path}/scripts/platypus.js --env {skill_path}/.env \
  --provider parallel --search "Node.js fetch" --limit 5 --mode fast
```

## 公共交集参数（与多渠道共享）

- `--search "关键词"`: 必填非空搜索词（原 `--query`，自动转为 `search_queries: [query]`）。
- `--limit`: 最终结果条数 1–50（自动写入 `advanced_settings.max_results`）。
- `--include_domains` / `--exclude_domains` / `--site_path`: 自动写入 `advanced_settings.source_policy`（原生支持路径前缀）。
- `--after` / `--before` / `--between`: 闭区间发布日期；下界下推 `source_policy.after_date`，有上界时本地按 `calendarDay` 复核。

## Parallel 专属参数（仅单渠道，`--<字段>`）

- `--mode <fast|turbo|basic|advanced>` [仅单家] 默认 `fast`: 计费档位。
- `--objective <文本>` [仅单家]: 检索目标描述。
- `--max_chars_total <正整数>` [仅单家]: 总摘要字符数上限。

查看实时帮助：`node {skill_path}/scripts/platypus.js --provider parallel --help`。
