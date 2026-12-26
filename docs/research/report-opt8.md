# Platypus 优化 8 实施报告：URL 规范化增强、无协议头展示 URL 与 `--max_per_host` 帮助说明

> **实施日期**：2026-12-26  
> **工作目录**：`~/platypus-work/platypus`  
> **需求依据**：`~/platypus-bench/restate-opt8.md`、`~/platypus-bench/report-review8.md` 第 8 节及用户拍板补充 1–5 项。

---

## 1. 变更清单与拍板项逐条对照

| 拍板项 | 落地内容 | 涉及文件 |
|---|---|---|
| **1. 展示 `result.url` 不带 `http/https` 协议头** | 新增 `formatDisplayUrl(url: URL)` 剥离 `^https?:\/\/`（保留原有路径、尾斜杠、查询、锚点与非默认端口，靠自动跳转），在 `executor.ts` 构造 `VoteVO.hit.url` 时统一应用；检查全仓所有输出 `url` 处（仅经 `executor.ts` → `fuse.ts` → `UnifiedResponseDTO.results[].url` 唯一链路）；同步更新全部既有测试契约与文档说明。`--url_contains` 仍在前置 `rejectRow()` 中基于完整 `url.href` 匹配。 | `source-code/src/search/filter.ts`、`source-code/src/search/executor.ts`、`source-code/src/search/search.test.ts` |
| **2. 单渠道内去重同步复用新规范化 Key** | `executor.ts` 中单渠道内去重（`votes.has(key)` / `stats.duplicates++`）与 `fuse.ts` 跨渠道 RRF 融合共用同一 `canonicalUrl(url)`，保持内外去重口径完全一致；增补单渠道去重与统计守恒单测。 | `source-code/src/search/executor.ts`、`source-code/src/search/search.test.ts` |
| **3. 非签名链接查询参数排序合并** | `canonicalUrl(url)` 对不含疑似签名/鉴权键名（`signature`/`sig`/`token`/`policy`/`expires`/`auth`/`x-amz-*`/`x-goog-*`）的 URL，过滤跟踪参数黑名单后保留原始参数编码，按参数名做稳定字典序排序（ES2019+ 稳定排序保证同名多值相对顺序不变）；含疑似签名参数的 URL 整段 `search` 原样保留，不清洗、不排序。 | `source-code/src/search/filter.ts`、`source-code/src/search/search.test.ts` |
| **4. `--max_per_host` 帮助文案调整** | CLI `--help` 与文档不再简单标不推荐，改为明确说明适用场景（防止单站刷屏）与代价（可能裁掉同站多篇高相关文档，如官方文档/GitHub）。 | `source-code/src/index.ts`、`SKILL.md`、`references/search.md`、`design.md` |
| **5. 黑名单扩展与 Q4 默认边界** | 跟踪参数黑名单按 `restate-opt8.md` §4 扩展至 31 项（保留 `utm_*`/`gclid`/`fbclid`，新增中文平台 `spm`/`spm_id_from`/`from_spmid`/`vd_source`、广告点击 ID `msclkid`/`twclid`/`ttclid`/`yclid`/`li_fat_id`/`igshid`/`gclsrc`/`dclid`/`wbraid`/`gbraid` 及营销/归因/分析 `mc_cid`/`mc_eid`/`mkt_tok`/`srsltid`/`ef_id`/`s_kwcid`/`ref_src`/`ref_url`/`hsCtaTracking`/`__hsfp`/`__hssc`/`__hstc`/`_ga`/`_gl`），严禁纳入 `v`/`id`/`p`/`q`/`s`/`t`/`seq`/`type`/`list`/`page`/`before`/`hl`/`gl`/`lang`/`from`/`ref`/`source` 等业务参数；保留 `www.` 及子域不折叠、保留路径大小写、保留非默认端口（默认 `:80`/`:443` 省略）、去除路径全部尾斜杠（含根路径 `/` → 空串，使 `https://example.com/` 与 `https://example.com` 合并为 `example.com`）、保留 `#/`/`#!` 并去普通 `#anchor`。 | `source-code/src/search/filter.ts`、`source-code/src/search/search.test.ts` |

---

## 2. 文档同步清单

- `SKILL.md`：更新公共交集 `--max_per_host` 适用场景/代价说明，以及统一响应 v2 中 `results[].url` 无协议头与去重规范化 Key 说明。
- `detail.md`：更新 `search/filter.ts` 职责描述（`canonicalUrl` 新规则 + `formatDisplayUrl`）。
- `design.md`：更新 §6 `max_per_host` 说明与 §7 RRF 去重与展示链接契约（含无协议头 Key、黑名单扩展、查询参数稳定排序、单渠道复用与无协议头展示 `result.url`）。
- `references/search.md`：更新公共交集表 `--max_per_host` 说明、去重/展示 URL/RRF 规则段落及响应 `results[].url` 格式标注。

---

## 3. 验证结果

### 3.1 静态检查、单测与构建

在 `~/platypus-work/platypus/source-code` 执行：

```bash
npm run typecheck && npm run lint && npm test && npm run build
```

- `typecheck` (`tsc --noEmit`)：**通过**（0 error）
- `lint` (`biome check src build.mjs`)：**通过**（Checked 37 files, 0 errors）
- `test` (`search.test.ts`)：**57 / 57 通过**（含 2 组新增 `Opt8` 专项单测及 24 处既有 `result.url`/`canonicalUrl` 契约断言更新）
- `build` (`node build.mjs`)：**通过**，已重新生成 `scripts/platypus.js`

### 3.2 CLI `--help` 核对

执行 `node scripts/platypus.js --help`，确认输出包含：

```text
  --max_per_host <正整数> (按主机限额：适用于防止单站刷屏，但可能裁掉同站多篇高相关文档)
```

### 3.3 真实全渠道抽测（禁 `--sanitized_by_ai`）

执行命令：

```bash
node scripts/platypus.js --env .env --provider all --search "TypeScript 5.8 release notes" --limit 10
```

抽测结果摘要：
- `ok`: `true`，`mode`: `"fusion"`，`ai.status`: `"disabled"`
- 成功渠道：**13 / 14**（`exa`, `keenable`, `perplexity`, `parallel`, `brave`, `tavily`, `anysearch`, `you`, `tinyfish`, `linkup`, `parallel_free`, `bing_web`, `quark`）；失败 1 家（`epochal` HTTP 403）
- `unique_candidates`: `66`，`results.length`: `10`
- `any_scheme_in_url`: **`false`**（全部 10 条 `results[].url` 均不带 `http://`/`https://`，如 `devblogs.microsoft.com/typescript/announcing-typescript-5-8/`、`www.typescriptlang.org/docs/handbook/release-notes/typescript-5-8.html`）
- 跨渠道去重融合生效：如 `devblogs.microsoft.com/typescript/announcing-typescript-5-8/` 合并 8 家（`score=0.143341`），`devblogs.microsoft.com/typescript/announcing-typescript-5-8-beta/` 合并 5 家（`score=0.066219`，不再因尾斜杠拆票）
- 统计守恒核对（`received = accepted + duplicates + filtered` 且 `filtered = Σ dropped_by_reason`）：**全部 13 家成功渠道 100% 通过**
