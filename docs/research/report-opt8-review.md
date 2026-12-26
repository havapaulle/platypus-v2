# Platypus 优化 8 独立审查报告

> **审查日期**：2026-12-26  
> **审查对象**：`~/platypus-work/platypus`（依据 `~/platypus-bench/report-opt8.md`、`~/platypus-bench/restate-opt8.md` 及用户拍板 5 项要求）  
> **审查原则**：只审查不改代码；禁 `--sanitized_by_ai`；逐段落盘核验。

---

## 1. 可验收结论

**结论：通过（可验收，无阻塞项）**

优化 8 的 5 项拍板需求（Key 规范化与黑名单扩展、展示 URL 去协议头、非签名查询参数稳定排序、单渠道去重同步复用新 Key、`--max_per_host` 帮助文案调整）均已完整落地至源码、测试、文档与构建产物 `scripts/platypus.js`。实测 `typecheck`、`lint`、`test`（57/57）全部通过，未发现功能缺陷、契约破坏或统计守恒回归。

---

## 2. 逐段落盘核验

### 2.1 规范化 Key（`canonicalUrl`）与黑名单扩展

**审查位置**：`source-code/src/search/filter.ts`（`SIGNATURE_PARAM_RE`、`TRACKING_PARAM_RE`、`canonicalUrl`）、`source-code/src/search/search.test.ts`

1. **协议头与主机处理**：
   - `canonicalUrl(url: URL)` 直接按 `${host}${port}${pathname}${search}${hash}` 拼接，彻底去除 `http://` / `https://` 协议头，实现同页 `http` 与 `https` 合并。
   - `host = url.hostname.replace(/\.$/u, '')`：依赖 WHATWG `URL` 自动完成主机名小写化与 IDNA Punycode 化，仅去末尾根点 `.`；**不折叠 `www.` 及 `m.`/`docs.`/`blog.` 等任何子域**。
   - `port = url.port ? \`:\${url.port}\` : ''`：保留非默认端口（如 `:8080`），默认 `:80`/`:443` 由 `URL` 自动省略。
2. **路径与根路径边界**：
   - `pathname = url.pathname.replace(/\/+$/u, '')`：保留路径大小写（如 `/Org/Repo` 与 `/org/repo` 区分），去除路径末尾全部 `/`。
   - 根路径 `/` 归为空串，确保 `https://example.com/` 与 `https://example.com` 均规范化为 `example.com`，`https://example.com/?id=1` 规范化为 `example.com?id=1`，与 `restate-opt8.md` §1/Q4 边界完全一致。
3. **跟踪参数黑名单逐项核对（共 31 项，大小写不敏感 `/iu`）**：
   - 现网保留（3）：`utm_*`（`utm_.*`）、`gclid`、`fbclid` —— **已覆盖**。
   - 中文平台追踪（4）：`spm`、`spm_id_from`、`from_spmid`、`vd_source` —— **已覆盖**。
   - 广告平台点击 ID（10）：`msclkid`、`twclid`、`ttclid`、`yclid`、`li_fat_id`、`igshid`、`gclsrc`、`dclid`、`wbraid`、`gbraid` —— **已覆盖**。
   - 营销 / 邮件 / 归因 / 分析（14）：`mc_cid`、`mc_eid`、`mkt_tok`、`srsltid`、`ef_id`、`s_kwcid`、`ref_src`、`ref_url`、`hsCtaTracking`、`__hsfp`、`__hssc`、`__hstc`、`_ga`、`_gl` —— **已覆盖**。
   - 严禁纳入的业务参数（`v`、`id`、`p`、`q`、`s`、`t`、`seq`、`type`、`list`、`page`、`before`、`hl`、`gl`、`lang`、`from`、`ref`、`source`）：经正则核对均未误入黑名单，且单测逐项验证全部保留。
4. **Hash 片段处理**：
   - `const hash = /^#[!/]/u.test(url.hash) ? url.hash : '';`：去除普通锚点（`#top`、`#section-2`），保留前端路由 `#/` 与 `#!`。

**结论**：完全符合需求与边界约定。

---

### 2.2 展示 URL 去协议头（`formatDisplayUrl`）与输出链路核查

**审查位置**：`source-code/src/search/filter.ts`、`source-code/src/search/executor.ts`、`source-code/src/search/fuse.ts`、`source-code/src/search/run.ts`

1. **剥离逻辑**：
   - `formatDisplayUrl(url: URL)` 实现为 `url.href.replace(/^https?:\/\//iu, '')`，仅去除 `http://` / `https://` 协议头，完整保留原路径、尾斜杠、查询参数、锚点及非默认端口（如 `example.com:8080/a/`、`example.com/a?utm_source=x#top`）。
   - 调用前已在 `executor.ts` 校验 `url.protocol` 仅为 `https:` 或 `http:`，且无 `username`/`password`、非空 `hostname`。
2. **全仓输出链路唯一性核查**：
   - `executor.ts` 构造 `VoteVO.hit.url = formatDisplayUrl(url)`；
   - `fuse.ts` 输出 `ResultVO.url = best.hit.url`；
   - `run.ts` 汇总并经 `cleanUnifiedResults` 仅按需附加 `cleaned_snippet`，不改写 `url`。
   - 全仓 `src/` 搜索确认不存在第二处向 `UnifiedResponseDTO.results[].url` 写入原始 URL 的路径。
3. **前置过滤兼容性**：
   - `rejectRow()` 在 `executor.ts` 中于 `formatDisplayUrl()` 之前调用，其 `--url_contains` 仍基于完整 `url.href` 匹配，未破坏依赖协议头的既有过滤语义。
4. **测试契约同步**：
   - 既有单测中 `results[].url` 与 `canonicalUrl` 断言已全面同步更新，无残留旧格式断言。

**结论**：实现干净、链路唯一、无副作用。

---

### 2.3 非签名链接查询参数稳定排序与签名豁免

**审查位置**：`source-code/src/search/filter.ts`（`canonicalUrl`）、`source-code/src/search/search.test.ts`

1. **签名链接豁免**：
   - 检查 `Array.from(url.searchParams.keys()).some((k) => SIGNATURE_PARAM_RE.test(k))`，命中 `signature`/`sig`/`token`/`policy`/`expires`/`auth`/`x-amz-*`/`x-goog-*`（大小写不敏感）时直接保留整段 `url.search`，**既不清洗跟踪参数，也不重排参数顺序**。
2. **非签名链接清洗与稳定排序**：
   - 拆解 `url.search.slice(1).split('&')`，跳过空段，按解码后的参数名做黑名单过滤，过滤后对 `{ name, pair }` 按参数名做字典序排序：
     `kept.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))`。
   - ES2019+ `Array.prototype.sort` 为稳定排序，同名多值参数（如 `tag=second&tag=first`）严格保持原始相对顺序。
   - 拼接时使用原始 `pair`，保留原始百分号编码（如 `a=%20` 不被 `URLSearchParams.toString()` 改写为 `a=+`）。
   - 若清洗后无剩余参数则省略 `?`。
3. **单测覆盖**：
   - 覆盖了 `?gl=CN&hl=zh-CN` 与 `?hl=zh-CN&gl=CN` 合并、同名多值保序 + `%20` 编码保留 + 跟踪参数剥离，以及 `sig` / `X-Amz-Signature` 整段豁免。

**结论**：实现严谨，边界处理到位。

---

### 2.4 单渠道内去重同步复用新规范化 Key

**审查位置**：`source-code/src/search/executor.ts`、`source-code/src/search/fuse.ts`、`source-code/src/search/search.test.ts`

1. **内外去重口径一致**：
   - `executor.ts` 单渠道内逐行处理时计算 `const key = canonicalUrl(url)`，若 `votes.has(key)` 则 `stats.duplicates++` 并跳过；否则以 `canonicalUrl: key` 入票。
   - `fuse.ts` 跨渠道融合直接按 `vote.canonicalUrl` 分组聚票。两者共用同一套规范化 Key，无分叉。
2. **统计守恒与单测验证**：
   - 单测 `Opt8: single-provider dedup and cross-provider RRF fusion...` 验证了单渠道输入 4 条 URL（其中 2 条仅协议/尾斜杠/参数顺序/跟踪参数/锚点不同，另 2 条分别为 `www.` 子域与路径大小写不同），结果 `received=4`、`duplicates=1`、`accepted=3`、`results.length=3`，且所有输出 `result.url` 均无协议头。
   - 跨渠道融合测试验证了 `exa` 与 `tavily` 对同一页面不同变体正确合票（`providers: ['exa', 'tavily']`、`source_ranks: { exa: 1, tavily: 1 }`、`score = 1.5/61 + 1.0/61`），非默认端口 `:8080` 独立成项。

**结论**：单渠道与跨渠道口径完全统一，统计守恒验证充分。

---

### 2.5 `--max_per_host` 帮助文案与文档同步

**审查位置**：`source-code/src/index.ts`、`scripts/platypus.js`、`SKILL.md`、`detail.md`、`design.md`、`references/search.md`

1. **CLI `--help` 源码与构建产物核对**：
   - `source-code/src/index.ts:32` 已更新为：
     `--max_per_host <正整数> (按主机限额：适用于防止单站刷屏，但可能裁掉同站多篇高相关文档)`
   - 实测 `node scripts/platypus.js --help` 输出与源码完全一致，确认 `scripts/platypus.js` 已同步重新构建。
2. **全仓文档同步核对**：
   - `SKILL.md`、`references/search.md`、`design.md` 中对 `--max_per_host` 的描述均已同步为说明适用场景与代价；全仓检索确认无残留“不推荐”等旧表述。
   - `SKILL.md`、`detail.md`、`design.md`、`references/search.md` 均已同步更新 `canonicalUrl` 新规则与无协议头 `results[].url` 说明。
3. **轻微非阻塞观察（记录备查）**：
   - `detail.md` 第 3 行顶部“最后更新”摘要括号中仅列至优化 2/5/7，未追加“优化 8”字样（正文 `search/filter.ts` 职责描述已完整更新为优化 8 规则）。该项纯属文档头部元信息，不影响任何功能或契约验收。

**结论**：文案准确、源码与构建产物及文档高度一致。

---

## 3. 自动化校验实测结果

在 `~/platypus-work/platypus/source-code` 独立复跑静态检查与测试套件（全程未修改任何代码，未启用 `--sanitized_by_ai`）：

```bash
npm run typecheck && npm run lint && npm test
```

| 检查项 | 命令 | 结果 | 详情 |
|---|---|---|---|
| **Typecheck** | `tsc --noEmit` | **通过** | 0 errors |
| **Lint** | `biome check src build.mjs` | **通过** | Checked 37 files in 198ms, 0 errors |
| **Unit Test** | `npm test` (`search.test.ts`) | **通过** | **57 / 57 pass**（0 fail, 0 skipped, 1446.6ms），含 2 组 `Opt8` 专项单测 |
| **CLI 产物核验** | `node scripts/platypus.js --help` | **通过** | 输出包含新 `--max_per_host` 说明，构建产物与源码同步 |

---

## 4. 最终判定

- **阻塞问题**：0 项
- **非阻塞轻微提示**：1 项（`detail.md` 第 3 行标题栏可顺手补记“优化 8”，无需为此返工）
- **验收结论**：**通过，可验收**。
