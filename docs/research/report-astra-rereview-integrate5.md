# Platypus 五渠道修复复审｜2026-12-25

**可发布（质量：良好）。P1-1、P1-2、P2-6 均通过，指定回归范围内未发现阻断项。** 五家业务错误正文未进入两个 `reason` 字段或实际构造的 AI 请求；Epochal 原 400 用例实测 HTTP 200；五家原生命令与统一入口均拒绝非 200，且不跟随重定向。类型检查、lint、29/29 测试和重建比对全部通过。

对象为 `~/workspace/platypus/` 当前文件（非 Git 工作树），下文 `src/` 相对 `source-code/`。未修改项目代码、配置或发布脚本。对在用 `scripts/platypus.js` 做了 184 次专项、25 次回归 CLI 离线验证：仅在独立进程的 `fetch` 边界提供本地响应，使用占位配置，参数解析、规划、错误处理、融合、清洗请求构造和输出均走发布代码。另用真实凭据请求 Epochal **1 次**；Parallel 和 AI 真实请求均为 **0 次**。

## P1-1｜通过：HTTP 200 业务错误正文不再透传

`src/search/results.ts:7–13,82–93` 对 Epochal、Parallel、You、TinyFish、Linkup 丢弃业务错误详情。`src/search/adapters.ts:195–208,294–305` 将同一固定诊断写入两处；`src/index.ts:190–210` 和 `src/ai/clean.ts:55–61` 使用统一结果构造清洗输入。

- 五家分别回放无 `type` 的 `error` 对象、带 `type:"error"` 的对象和字符串 `error`，另测 Parallel 仅有 `type:"error"`、没有 `error` 字段。单家失败退出 1。逐项校验 `kind=upstream_error`、`http_status=200`、`failures[].reason` 与 `providers.*.reason` 相同，内容仅为 `upstream_error (HTTP 200)` 加可选合法追踪 ID。正文 ID 合法时优先，非法时回退合法响应头，两者无效则省略。
- 三种响应各跑融合部分成功、优先级降级成功、五家全失败，分别开关 `--ai`，共 18 次。前两者均为五家失败、Exa 成功，返回 1 条、退出 0；降级按指定顺序调用，到 Exa 即止。检查了 **6 份实际发往本地清洗端的请求体**，从用户消息中解析上游结果，确认五条失败记录和成功结果确实存在。全失败退出 1，三次开启 `--ai` 均未调用清洗。完整 stdout、stderr、清洗请求均未发现正文标记或非法 ID。
- 非对象、缺结果数组、全部 URL 无效仍产生本地固定 `invalid_response` 诊断；损坏 JSON 归为 `invalid_json`，均无正文标记。

## P1-2｜通过：Epochal 部分重叠可用，空白名单不放宽

**真实复测原反例：** 单选 Epochal，`Node.js fetch`，`limit=2`，包含 `nodejs.org, github.com`，排除 `github.com`。HTTP **200**，`status=ok`，收到 4、接受 4、返回 2，均为 `nodejs.org`；失败 0、stderr 为空、退出 0。

本地另跑 9 例。捕获请求确认：精确重叠、排除父域覆盖包含子域、大小写和尾点规范化后重复，均只下推剩余的 `nodejs.org`，排除表不变。包含 `nodejs.org`、排除 `ci.nodejs.org` 时保留两表；回放混入排除域、其子域及相似域名，只留下主域与允许的 `docs` 子域。完全相同、子域被父域覆盖、多项全部被覆盖、显式 `[]`、空白主机名这 5 例均退出 1、**零请求**。项目测试还覆盖绕过解析器后规划结果为空时抛错。

依据：`src/search/options.ts:124–132,197–205`、`plan.ts:89,102–113`、`results.ts:192–206`、`search.test.ts:978–1043`。

## P2-6｜通过：原生与统一入口的错误策略一致

`src/providers/safe-http.ts:1–65` 提供 ID 校验、HTTP 错误格式和原生严格读取；五家 `src/providers/{epochal,parallel,you,tinyfish,linkup}.ts` 分别从 112、76、50、80、84 行调用。统一入口 `src/search/adapters.ts:229–257` 复用校验与格式化，独立执行相同的状态和重定向判断。

- 5 家 × 2 个入口 × 10 种非 200 响应，**100/100 通过**。401 分别带内部空格、合法、65 字符 ID，403 带 64 字符 ID；合法保留，非法丢弃。201、204、206 均失败，不以 `ok` 放行。302、307、308 均为 `redirect: manual`，每次仅一次请求，固定 `redirect not followed`，不输出目标地址。90 个有正文的响应全部取消，流读取 0 次；另 10 个 204 无正文。
- 原生失败均退出 1、stdout 为空，按渠道名逐字比对 stderr；统一入口为结构化 `http_error`。另对照两入口的 200 业务错误与坏 JSON：原生输出本地固定文案，业务错误仅可附合法 ID，不打印上游文本。两种接口保留各自输出格式。

## 回归和交付物｜通过

- **全量检查：** Node v24.22.1，隔离复制 `source-code/`，亲跑 `npm run typecheck`、`npm run lint`（33 文件）、`npm test`（29 通过，0 失败、0 跳过）、`npm run build`。`cmp` 确认重建与在用 `scripts/platypus.js` 逐字节相同；SHA-256 `e6db6cb4ab18c2f1fc257eb60cb69bb7ce802796a7e4d9e836329adc19d6eeb6`。
- **11 家与权重：** 离线 `all` 四轮均为 11 家各请求一次，无失败、无跳过。优先级 / RRF 为 Exa、Keenable、Perplexity、Epochal、Parallel **2 / 1.5**，Brave、Tavily **1 / 1**，You **1 / 0.8**，AnySearch、TinyFish、Linkup **1 / 0.5**。每家独有第 1 名按系数除以 61 验证；共同第 2 名合票，未设置、空串、纯空白配置均为 `11.8/62`，只覆盖 Linkup 为 3 后为 `14.3/62`。优先级分档正确，逐一提权 11 家均首选成功即停止，分数为 null。Parallel 自动请求仍为 `fast`，本例上限 10。
- **Brave：** 捕获 `q` 验证单域 `site:`、多域括号 `OR`、`site_path` 下推主机并本地复核路径段；合并长度 400 保留限定、401 回退原词，仍拒绝域外结果。
- **凭据：** 使用 `parseEnv` 仅在本机内存读取 `.env` 中 19 个非空互异 API 凭据，以原文件为命中正对照。排除该文件后逐字节扫描项目其余 586 个普通文件（82,968,645 字节，含依赖、缓存与二进制），5 个符号链接目标也在范围内，完整明文值 **0 命中**。本报告另行同法检查，0 命中。结论限当前项目树和报告，不推及外部历史。

## [RISK ASSESSMENT]

**中等风险，可发布。** 共享错误处理影响五家渠道的两类入口，已用同一组响应逐项对照。关键在于业务错误详情在构造统一结果前即被丢弃，所以降级成功后交给 AI 的也是同一份已过滤结果。11 家回归验证的是发布脚本行为，不代表 11 家线上同时可用。
