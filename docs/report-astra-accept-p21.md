# Platypus P2-1 验收（2026-12-25）

**通过。本次验收未发现新问题。** `github.io` 和 `readthedocs.io` 在 `--include_domains`、`--exclude_domains`、`--site_path` 中都能用。空串、协议、通配符和端口仍会被拦截。旧版搜索命令正常。

**能用不等于一定有搜索结果。** 指定 Tavily 后，包含 `github.io` 的搜索返回 3 条，全部是它的子域。`github.io/docs` 的请求也成功了，但 6 条候选都不符合精确站点和路径要求，最终 0 条。这不是原来的参数报错。

## 真实 CLI 实测

在 `/home/hatch/workspace/platypus` 下运行交付的 CLI。子进程不继承 `PLATYPUS_*` 环境变量，凭据由 `--env .env` 读取。只记录状态、计数和 URL 匹配结果，不输出密钥或错误正文。

```bash
node scripts/platypus.js --env .env --search "markdown documentation" --include_domains '["github.io"]' --limit 3
node scripts/platypus.js --env .env --search "markdown documentation" --site_path github.io/docs --limit 3
node scripts/platypus.js --env .env --provider tavily --search "markdown documentation" --include_domains '["github.io"]' --limit 3
```

| 顺序 | 实际渠道 | 退出码 / HTTP | 收到 | 过滤掉 | 最终返回 |
|---|---|---|---:|---:|---|
| 1. 包含域名，默认选渠道 | Brave | 0 / 200 | 6 | 6 | 0 条 |
| 2. 指定站点路径，默认选渠道 | Tavily | 0 / 200 | 6 | 6 | 0 条，拒因 `site_path` 共 6 次 |
| 3. 包含域名，固定渠道复核 | Tavily | 0 / 200 | 6 | 0 | 按 `--limit 3` 返回 3 条，逐条核对主机均以 `.github.io` 结尾 |

第一次与 agy 的命中数不同。按 `references/search.md` 和 `src/search/plan.ts`、`run.ts`，同优先级的渠道顺序随机；Brave 在本地筛域名，Tavily 还会把域名传给上游。渠道正常返回后，即使全部被过滤，也不会自动换一家。因此补跑了第 3 条作对照。

## 核对代码和边界

读过 `report-agy-fix-p21.md` 和 `explain-p2-1.md`。当前目录没有 Git 历史，按说明中的旧代码对照现有 `source-code/src/`，并以 Zen 最终决定为准。

- `search/options.ts:74–110,160–168`：三个参数共用主机名校验，已去掉 `getDomain` 判断，不再查询公共后缀表。`com`、`co.uk`、`com.cn` 在三处也都通过预检，符合最终决定，不是漏拦。主机名规范化、长度、每段格式和条件互斥检查仍在。
- `search/search.test.ts:28–57,333–412` 覆盖非法格式、两平台的包含和排除，以及 `github.io/docs/`。另用本地 URL 样例直接跑 `parseSearch → plan → collect`，逐个核对两个平台的全部 6 种组合，包括 `readthedocs.io/docs/`。包含和排除都覆盖本域及子域，不误判相似域名。站点路径只认指定主机上的 `/docs` 和 `/docs/…`，不接受子域、`/docs-old` 或 `/Docs`。两个平台的正向路径命中由本地样例验证，不把线上空榜当成命中证据。
- **格式校验 12/12 拦截**：三个参数各测空串、`https://github.io`、`*.github.io`、`github.io:443`。域名列表传单元素 JSON 数组，站点路径非空时加 `/docs`。均退出 1，错误写入 stderr，stdout 为空。另测下划线、连续点、单段 64 字符、空赋值及 3 组互斥条件，均被拒绝。合法输入在无配置时则进入渠道检查，返回 `not_configured`，与格式错误可区分。
- `references/search.md` 已同步。`build.mjs` 仅附 `entities` 许可证。`tldts` 仍列为开发依赖，源码不再引用，不影响本次验收。

## 旧命令与工程检查

- `node scripts/platypus.js --env .env search exa --query "TypeScript handbook" --numResults 2` 退出 0，原始结果有 2 条有效 URL，没有统一搜索的 `mode`、`providers`、`shortfall`。带配置的 `list` 列出 8 家；无配置 `list`、全局帮助和 Exa、Tavily 原生帮助也正常。普通域名 `python.org` 和具体子域 `requests.readthedocs.io` 的三项本地筛选回归通过。
- Node.js v24.22.1。在不含 `.env` 的 `source-code/` 临时副本独立执行：`npm run typecheck` 通过；`npm run lint` 检查 27 个文件通过；`npm test` 17/17 通过，无跳过；`npm run build` 通过。
- 重建的 `scripts/platypus.js` 为 82,433 字节，`cmp` 确认与交付文件逐字节相同。SHA-256：`521a9117a18d7f2b646f0f9290c0b35efc3011a4f0714a0ad4a878513d98ac13`。验收前后源码、构建配置、文档和 CLI 文件内容一致，临时副本已删除。仅新增本报告。
