<!--
doc-meta
类别: 上游文档 / 历史渠道API文档
原始路径: git 42ee070^:references/provider/anysearch/common.md（原仓库路径，2026-12-27 随 42ee070 删除）
日期: 2026-12-25
方案相关性: 方案1 前身（TS 基线渠道专属参数文档；现行版本文档见各代码分支）
备注: 历史归档（来自 42ee070^）；正文未改动
-->
# AnySearch 常用参数（v2 统一入口）

`{skill_path}` 为 `SKILL.md` 所在目录。配置 `PLATYPUS_ANYSEARCH_API_KEY`（Bearer 鉴权）。使用统一入口 `--provider anysearch --search "..."`，响应为统一 JSON v2（RRF 默认系数 0.5）。

```bash
node {skill_path}/scripts/platypus.js --env {skill_path}/.env \
  --provider anysearch --search "Node.js fetch 官方文档" --limit 5 \
  --zone intl --language en
```

## 公共交集参数（与多渠道共享）

- `--search "关键词"`: 必填非空搜索词（原 `--query`）。
- `--limit 5`: 最终结果条数 1–50（原 `--max_results`）。
- `--after` / `--before` / `--between`、`--include_domains` / `--exclude_domains`: 由本地按 `utcDay` 与域名规则筛选。

## AnySearch 专属参数（仅单渠道，`--<字段>`）

- `--zone <cn|intl>` [仅单家]: 检索区域。
- `--language <语言代码>` [仅单家]: 如 `zh-CN`、`en-US`。
- `--format <json|markdown>` [仅单家] 默认 `markdown`: 返回正文格式。
- `--tag <domain.sub_domain>` [仅单家]: 垂直搜索标签（须为合法两段标签）。

## 能力边界说明

- 原 `--params` 任意动态 JSON 对象不再作为无约束透传开放；常规仅使用上述已声明的专属字段。若确需传入上游新增业务字段，仅可在单渠道模式下使用 `--extra-json` / `--extra-json-file`（与专属参数互斥，且禁止覆盖公共交集或传输/鉴权字段）。
- 所有非 200 响应体直接丢弃不读，请求标识经脱敏后输出。

查看实时帮助：`node {skill_path}/scripts/platypus.js --provider anysearch --help`。
