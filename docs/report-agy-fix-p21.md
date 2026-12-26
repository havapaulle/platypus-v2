# Platypus P2-1 修复报告

**一句话结论**：已按决定去掉「禁止公共后缀」的多余域名限制，现在 `github.io`、`readthedocs.io` 这类托管平台域名在 `--include_domains`、`--exclude_domains`、`--site_path` 里都能正常用，空串和非法字符等基本格式校验仍保留；所有自动化检查、构建和真实 key CLI 实测均通过。

---

## 一、改了哪里

共修改 4 处文件并重新构建产物：

1. **去掉公共后缀校验逻辑** — [`source-code/src/search/options.ts`](file:///home/hatch/workspace/platypus/source-code/src/search/options.ts)
   - 删掉了对 `tldts`（`getDomain(ascii, { allowPrivateDomains: true })`）的导入和调用。
   - 保留基本主机名格式检查：必须是字符串、不含空白或协议/路径/端口/通配符等非法字符（`\s \ / : ? @ # % *`）、经 `domainToASCII` 规范化并去掉末尾点号后长度不超过 253、每一段都是合法标签（1–63 位字母/数字/连字符，首尾不能是连字符；空串或连续点号也会在这里被拦下）。
   - 同步更新报错提示为：`需要有效主机名，不接受协议、端口、路径或通配符`（去掉了「或公共后缀」）。

2. **清理构建脚本里的无用许可证声明** — [`source-code/build.mjs`](file:///home/hatch/workspace/platypus/source-code/build.mjs)
   - 因为源码不再引用 `tldts`，打包产物不再包含 `tldts` / `tldts-core`，将页脚许可证列表从 `['entities', 'tldts', 'tldts-core']` 精简为 `['entities']`。
   - 附带收益：单文件构建产物 [`scripts/platypus.js`](file:///home/hatch/workspace/platypus/scripts/platypus.js) 体积从 **226,847 字节** 降到 **82,433 字节**（少了约 144 KB 的公共后缀表数据）。

3. **更新参数说明文档** — [`references/search.md`](file:///home/hatch/workspace/platypus/references/search.md)
   - 将 `--include_domains` / `--exclude_domains` 规则里的「不含协议、端口、路径、通配符或纯公共后缀」更新为「不含协议、端口、路径或通配符」。
   - 按维护约定，保持用户维护的 `SKILL.md` 未改动。

4. **更新并补充回归测试** — [`source-code/src/search/search.test.ts`](file:///home/hatch/workspace/platypus/source-code/src/search/search.test.ts)
   - 将原预检测试里把 `co.uk` 当错误拦截的用例，替换为真正非法的格式用例（空串 `""`、带协议 `https://github.io`、通配符 `*.github.io`、带端口 `github.io:443`、非法字符 `bad_host.io`）。
   - 新增回归用例 `shared hosting and public-suffix domains work in include_domains, exclude_domains, and site_path`，覆盖：
     - `--include_domains '["github.io","readthedocs.io"]'` 能正常解析、下推参数，并匹配 `github.io` 自身及其子域（`foo.github.io`、`requests.readthedocs.io`），同时配合 `--exclude_domains` 排除指定子域；
     - `--site_path github.io/docs/` 能正常解析、下推主机，并精确匹配 `github.io/docs/...`（不误匹配子域和其他路径）；
     - `--exclude_domains '["github.io","readthedocs.io"]'` 能正常排除对应平台下的子域结果。

---

## 二、怎么验证的

### 1. 自动化检查与重新构建（全部通过）

在 `/home/hatch/workspace/platypus/source-code` 目录下执行：

| 检查项 | 命令 | 结果 |
|---|---|---|
| TypeScript 类型检查 | `npm run typecheck` | 通过（0 错误） |
| Biome Lint / 格式检查 | `npm run lint` | 通过（27 文件 0 问题） |
| 单元测试（含新增回归） | `npm test` | 通过（17/17，约 99 ms） |
| 重建单文件产物 | `npm run build` | 通过，已重建 `scripts/platypus.js`（82,433 字节，SHA-256：`521a9117a18d7f2b646f0f9290c0b35efc3011a4f0714a0ad4a878513d98ac13`） |

### 2. 重建后产物 CLI 预检验证

直接用重建后的 `scripts/platypus.js` 验证基本格式校验与新放行行为（不传 `.env`）：

- `--include_domains '[""]'` → 退出码 `1`，报错 `需要有效主机名，不接受协议、端口、路径或通配符`（空串仍被拒绝）。
- `--include_domains '["https://github.io"]'` → 退出码 `1`，报错 `需要有效主机名，不接受协议、端口、路径或通配符`（带协议仍被拒绝）。
- `--site_path github.io/docs --provider exa` → 通过预检进入渠道检查阶段（无配置时按预期返回 `not_configured`，不再在域名校验处报错）。

### 3. 真实配置 CLI 实测（`--env .env`）

在 `/home/hatch/workspace/platypus` 下执行：

```bash
node scripts/platypus.js --env .env --search "markdown documentation" --include_domains '["github.io"]' --limit 3
```

实测结果：
- **退出码**：`0`
- **执行模式与命中渠道**：`mode: "priority"`，`used_provider: "tavily"`，`http_status: 200`，耗时 `2028 ms`
- **统计**：`requested: 6`、`received: 6`、`filtered: 0`、`accepted: 6`、`unique_candidates: 6`、`shortfall: 0`
- **返回结果（3 条，均为 `github.io` 子域）**：
  1. `https://aj-geddes.github.io/useful-ai-prompts/skills/markdown-documentation` — *markdown-documentation | Useful AI Prompts*
  2. `http://sebdah.github.io/markdown-docs` — *Markdown-docs by sebdah*
  3. `https://github-tools.github.io/github/docs/2.0.0/Markdown.html` — *Markdown - Documentation*
- 其余 5 家渠道均按优先级模式标记为 `skipped`（`not_needed`），全程未输出任何 API key 或敏感响应正文。

---

## 三、备注

- `source-code/package.json` 的 `devDependencies` 里仍留有未使用的 `tldts`（避免无谓改动 `package-lock.json`），但它已不再被源码导入，也不会打进 `scripts/platypus.js`。如后续整理依赖，可直接 `npm uninstall tldts` 清理。
