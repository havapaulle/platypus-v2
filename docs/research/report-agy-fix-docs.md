# Platypus 文档复核修正报告（agy）｜2026-12-25

依据复核报告 `~/workspace/platypus-analysis/report-astra-review-docs.md` 与任务书 `~/workspace/platypus-analysis/task-agy-fix-docs.md`，已逐项完成 P1、P2、P3 全部修正与实测验证。本轮仅修改文档（`~/workspace/platypus/detail.md`；`~/workspace/platypus/tasks/README.md` 经核验已就位），未改动任何源码，文档及报告中均不包含任何密钥值。

---

## 一、逐项修正清单

### P1｜Mermaid 时序图保留字修复与解析实测

- **修正内容**：将 `detail.md` 中 3.1（`all` 并发融合）、3.2（优先级降级）、3.3（单渠道）三张时序图的参与者标识 `OPT` 及全部引用统一改名为 `OptsParser`（避免触发 Mermaid 保留字 `opt` 语法冲突）。
- **验证证据**：在临时目录（`mktemp -d`，退出时 `trap 'rm -rf "$TMPDIR"' EXIT` 自动清理，不留垃圾）安装 `mermaid@13.0.0`、`jsdom`、`dompurify`，直接提取 `detail.md` 中全部 4 个 ` ```mermaid ` 代码块送入 `mermaid.parse()` 实测，结果 **4/4 通过**：

```json
{
  "mermaidVersion": "13.0.0",
  "total": 4,
  "passed": 4,
  "results": [
    {
      "idx": 1,
      "title": "3.1 `all` 并发融合模式（`--provider all` 或 `--provider a,b`）",
      "status": "PASS",
      "type": "sequence"
    },
    {
      "idx": 2,
      "title": "3.2 优先级降级模式（省略 `--provider`，含失败降级）",
      "status": "PASS",
      "type": "sequence"
    },
    {
      "idx": 3,
      "title": "3.3 单渠道模式（`--provider <single>`，交集字段 + 原生参数透传）",
      "status": "PASS",
      "type": "sequence"
    },
    {
      "idx": 4,
      "title": "3.4 旧命令 `search <provider>` 原生模式",
      "status": "PASS",
      "type": "sequence"
    }
  ]
}
```

### P2-1｜`tasks/README.md` 本机报告链接可达性

- **核验与确认**：`platypus/tasks/README.md` 顶部已注明本机报告位于 `~/workspace/platypus-analysis/`、正文表格全部采用本机可达相对路径 `../../platypus-analysis/<文件名>`，并注明同步至公开镜像仓库（如 `docs/research/`）时须在同步阶段转换路径并复查。
- **脚本实测**：解析 `tasks/README.md` 全部 53 个相对链接（24 份任务书 + 29 处报告/关联材料链接），**53/53 本机可达，失效 0 个**。

### P2-2｜三张统一搜索时序图与共同输出语义按代码实况重画

- **3.1 并发融合（`detail.md`）**：
  - 明确 `--provider all` 选 11 家、点名多家选指定子集，候选数不等于实际请求数。
  - `prepare` 顺序修正为：先读 `PLATYPUS_<NAME>_API_KEY` 判断 `configured` → 调用 `plan(name, s)`（日期越界记 `skipReason`，异常记 `plan_failed`）→ 若 `!configured` 覆盖为 `not_configured`。
  - `par` 块改画严格互斥 `alt` 分支：跳过不构包 → 构包失败不发请求（`request_error`）→ 超时/网络错误、HTTP 非 200（含重定向与高敏脱敏）、JSON 解析失败、`collect` 抛 `ResponseError`（业务错/结构错/全无效 URL）各返回对应失败，仅 `collect` 正常返回 `Vote[]`（含合法空榜/后筛全空）才成功。
- **3.2 优先级降级（`detail.md`）**：
  - 移除固定“首家失败、第二家成功”的示例画法，改为每轮仅尝试一家、任一成功即 `break`（可能首家成功或全部耗尽）。
  - 明确未执行的剩余渠道保留各自 `prepare` 预判原因（`not_configured`、日期越界、`plan_failed`），其余才保留 `not_needed`。
  - 补全全部失败/跳过分支：`used_provider=null`，stdout 输出完整状态 JSON，退出码 `1`，不调用 AI。
- **3.3 单渠道模式（`detail.md`）**：
  - 预检通过后补齐互斥分支：缺配置跳过（`not_configured`，不构包不发请求，输出含 `skipped[]` 的 JSON 并退出 `1` 不调 AI）、执行失败（输出含 `failures[]` 的 JSON 并退出 `1` 不调 AI）、HTTP 200 且 `collect` 正常返回成功。
  - 修正 `collect` 注释：摘录按 `snippet_max_chars` 截断而非拒收；本地日期核验仅针对特定渠道触发（AnySearch 有日期、Parallel 上界、You 单边、Linkup 同日，Brave 不在其中）。
- **共同输出（`detail.md` 1.2 节）**：已明确 `failures[]` 与 `skipped[]` 互斥指同一渠道不能同时出现（两数组可同时非空），合法空榜/正常后筛全空算成功，非空榜全部 URL 无效为 `invalid_response`，预检抛错直接退出 `1` 不输出统一 JSON。

### P2-3｜原生命令重试次数与五家响应契约校准

- **Keenable 重试次数**：`detail.md` 2.2 节与 3.4 原生时序图均已修正为**最多尝试 3 次（首次 + 最多 2 次退避重试，仅 429/5xx 退避，402 立停；统一层不走原生重试）**。
- **响应契约逐家写实**：`detail.md` 3.4 原生时序图与 4.1 节均不再把新五家合并为顶层 `results` 数组判定，逐家写实为：`epochal`/`tinyfish` 校验顶层 `results` 数组，`parallel` 另识别 `type === 'error'`，`you` 校验 `results.web`，`linkup` 仅在 `searchResults` 模式要求 `results` 为数组；同时注明 `doubao` 调用旧版 `requestJson()` 后仍独立校验业务结构。明确重构可复用传输与安全报错，不得合并各渠道响应判定。

### P2-4｜拆分“等价重构”与“独立决策事项”并补充 CLI 验收清单

- **超时校验时机**：`detail.md` 4.3 节与 4.4 节移除“在解析边界一次性前置校验超时”的表述，改为可抽取公共校验函数但**保留原有调用时机**（原生 `--help` 先退出、`providerTimeout` 在 `main()` 校验、`aiTimeout` 仅搜索成功且启用 `--ai` 后在 `cleanResponse()` 校验，失败走 `/tmp/platypus-error-*.json` 落盘分支）。
- **退避策略隔离**：`detail.md` 4.1 节与 4.4 节 Step 2 改为仅共享 `MAX_TIMER_MILLISECONDS` 分段 `sleep` 等待工具，保留 `keenable.ts` 与 `openai.ts` 各自独立的退避策略、重试次数与总超时预算，且不在工具提取中混入 `tldts` 等新域名判定逻辑。
- **拆分 Step 5 与新增验收清单**：
  - 4.4 节改为**等价重构分步建议（Step 1–4，外部行为不变）**，新增 **CLI 对照验收清单**（覆盖请求次数与载荷、退出码与 stdout/stderr、AI 校验时机与故障落盘、JSON 字段契约、排序/RRF/主机限额/统计及耗时与同权随机约束）。
  - 原 Step 5 移出等价重构，独立为 **4.5 独立决策事项**（日期开闭区间、`--between`、权重 `2/1` 调度语义、P2-4 数字透传、参数下推与 `tldts`、`ollama`/`jina` 退出评估）。

### P2-5｜统一注册表方案补齐原生入口与类型边界

- **`detail.md` 4.2 节**：
  - 将接口重构为以全部 14 家原生已注册渠道（`RegisteredProvider = UnifiedProvider | 'zhihu' | 'doubao' | 'ollama'`）为基础的 `ProviderDescriptor<TPayload>`，必含原生入口 `native: SearchProvider`（`help`/`run`）与配置元数据 `requiredConfig`，统一能力 `unified?: UnifiedCapability<TPayload>` 作为可选分支。
  - 明确由具备 `unified` 的条目推导统一候选与权重/系数，同时**分别保持原生 `list` 顺序与统一 `candidates` 顺序**。
  - 补全类型边界约束：外部输入保持 `unknown`，`extractRows(): unknown[]` 与 `mapHit(Record<string, unknown>)` 之间由公共执行器做逐行对象校验（单行无效不升级为整家失败）；`BuildRequest` 通过泛型 `TPayload` 逐步收窄；原生 `validateOptions` 不得无条件套用于统一单渠道透传（`extra`）。
- **`detail.md` 4.3 & 4.4 节**：补全 `fuse()` 改纯返回值时的主机超限统计语义——**按组内每张票回写对应渠道，取满 `limit` 即停，不扣除仅因最终条数限制而未展示的票**。

### P3｜索引与事实表述校准

- **P3-1（`tasks/README.md`）**：已核验 `task-agy-review2.md` 目的栏标注排除 P2-1 并将 P2-1 材料标为后续关联材料；`task-agy-time.md` 注明原要求报告未找到；`task-astra-review-docs.md` 补齐 `report-astra-review-docs.md` 链接。
- **P3-2（`detail.md`）**：2.2 节与 4.1 节统一为 6 个生产源码文件 + 1 个测试文件 + 4 类文档；带 `validateOptions` 的 provider 文件数由 8 修正为 **9 家**（`anysearch`、`doubao`、`keenable`、`perplexity` 及新 5 家）；4.1 节修正 `results.ts` 职责为提取上游业务错误摘要与安全标识，而非统一拼接 HTTP 状态文案。
- **P3-3（`detail.md`）**：1.1 与 1.2 节已区分拍板分档原则与实现定值（区分 `report-consolidated.md` 建议与 `report-agy-integrate-5.md`/源码最终值）；注明 `epochal` `include_text=false` 为不抓全文而非选择 Markdown 开关；注明 `brave` 拼接 `site:` 超 400 字符退回原查询。

---

## 二、保密与只改文档校验

- 使用 `platypus/.env` 中全部 19 个含 `KEY` 的配置值对 `detail.md`、`tasks/README.md`、`SKILL.md` 与本报告做精确子串比对：**命中 0 处**。
- 未改动 `platypus/source-code/` 与 `platypus/scripts/` 下任何代码文件。
