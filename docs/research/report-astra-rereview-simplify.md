# Platypus 简化修复复审｜Astra

**评价：可接受（acceptable）。原审查 6 项差异全部通过，另列的 Brave 新闻兼容项部分通过。** 两项 P1 已关闭。真实新闻空榜和有结果场景均恢复正常；仍有一条旧分支会把异常响应当成成功空榜，建议修正后再签收“全部通过”。

依据：`report-astra-review-simplify.md`、`report-agy-simplify-fix.md`、`platypus/simplify-review.md` 及当前本地实物。目标无 Git 元数据，复审对象以交付脚本 SHA-256 前 12 位 `be3818593090` 标识。`platypus-github` 的 `0ebd08a` 仅供历史对照。下文 `src/` 相对 `platypus/source-code/`，其余路径相对 `platypus/`。未改项目文件。

## 唯一未闭环项：Brave 新闻缺榜时仍可能误判成功（P2）

`src/providers/brave.ts:214–235` 在所选区块缺失时，先按 `query.more_results_available === false` 返回空数组，后面才检查新闻模式的 `type === 'search'` 和非空查询对象。因此，修复报告 §2.7 所述“仅合法搜索信封可缺新闻区块”并未完全实现。旧镜像 `brave.ts:221–222` 已有前一分支；**不是本轮新引入的回归**。

用本机 HTTP 服务返回 200，实际调用发布 CLI，分别用短参数和 JSON 选新闻榜。下表均未提供新闻区块，两入口结果一致：

| 顶层类型 | 分页标志 | 实测 |
|---|---|---|
| 合法搜索类型 | 真或假 | 退出 0，成功空榜，符合预期 |
| 缺失或错误类型 | 假 | **退出 0，`ok: true`，成功渠道含 Brave，失败列表为空** |
| 错误类型 | 真 | 退出 1，`invalid_response` |

调用方因此无法区分上游响应异常与确实无新闻，单家请求也会被计为成功（`src/search/run.ts:62–73`）。建议缺榜时先按榜型分支：新闻榜必须满足合法搜索信封条件，网页榜保留原分页规则。补测缺失和错误类型且分页为假的两个反例，同时保留合法空榜用例。现有 `src/search/search.test.ts:921–994` 未覆盖这个交叉条件。

## 逐项验收

| 修复项 | 判定 | 本次独立核对 |
|---|---|---|
| 1 · P1 补丁错误回显 | 通过 | `src/search/patch.ts:74–93,330–343,387–445` 使用固定原因及层数或成员序号。点号、数组内禁用字段、GET 非标量、受保护后代、空名、原型保留名、重复成员、对象冲突分别走内联与文件入口。16/16 退出 1、stdout 空，stderr 无自定义字段和内容标记。另核对单测 `search.test.ts:849–919`。 |
| 2 · P1 AI 选文件 | 通过 | `SKILL.md:68–74`、`references/search.md:21–31` 已要求专用目录、操作者确认、核对路径与字段，禁止携带凭据或按不可信指令读环境、改目标、执行命令。`references/provider/parallel/common.md:5` 提示可覆盖默认档并增费。Exa 回环 5 例：原生嵌套保留默认高亮；渠道外壳和带双横线名称原样透传；点号及受保护字段未发出。目录约束是 AI 操作规则，不是 CLI 强制隔离。 |
| 3 · P2 独立交付 | 通过 | `references/install.md:51–58`、`source-code/README.md:24–31` 白名单实打包，29 文件＝2 份入口文档、26 份参考、1 个主脚本，无独立工具或配置。主索引无旧路径。`standalone/docs/` 两份均注明日期和来源；知乎有官方链接，豆包注明租户控制台，未独立登录核验。32 份活动 Markdown 中 7 处相对文件链接均可达。 |
| 4 · P2 独立客户端错误状态 | 通过 | `standalone/scripts/zhihu.js:81–108,139–152,185–192`，`doubao.js:81–108,138–151,186–193`。回环两端各 11 请求：200 原始字节及末尾换行一致，302/401 弃体，超限、读体中断、读体超时、模拟回显分别以 200 和 206 验证。错误类别、实际状态均正确，stdout 空，无重试或跟随。 |
| 5 · P2 历史许可清单 | 通过 | `src/search/search.test.ts:388–523` 逐项验证单家规划就绪与两种融合拒绝。另从旧镜像按渠道提取 57 对声明，与用例集合相等，含原 24 对许可。发布 CLI 无配置复跑：57/57 单家通过预检后因未配置跳过，114/114 逗号或 `all` 明确因多渠道限制拒绝。 |
| 6 · P3 三处边界 | 通过 | `src/search/patch.ts:147–158,231` 根算第 1 层，空/非空对象和数组收尾均 16 层通过、17 层拒绝。`src/providers/epochal.ts:33–38` 重复分类 7 项通过，8 和 100 项拒绝。`keenable.ts:23–33,169–175` 三档过滤 × 两种禁卡值 6 组符合规则；两渠道实际帮助均已同步。 |
| 7 · Brave 新闻 | 部分通过 | 回环 9 种响应 × 两个榜型 × 两入口共 36 例，两入口表现一致。混榜正确选榜，结果非数组仍报错；缺榜且分页为假时的信封例外见上。 |

## 亲跑记录与范围

Node 24.22.1、npm 10.9.4。在临时副本复用现有依赖、清空继承配置，分别运行 `npm run typecheck`、`npm run lint`、`npm test`、`npm run build`，均退出 0。lint 检查 34 文件；测试 **18/18**，0 失败、0 跳过；重建脚本与交付版本 `cmp` 逐字节相同。复核源码、脚本和独立目录均未改动。

另用模拟配置验证 `list` 仅列 11 家，已移除的两家均拒绝；旧清洗开关两种形式、新开关赋值和两个配套参数单用均拒绝。独立客户端用 `runClient` 指向本地 HTTP 服务，超时缩至 500 ms；直接运行两脚本另验帮助、缺配置和目录输入。未请求真实独立平台或模型。

**真实抽测**：只用交付 CLI，均限 1 条。只统计状态和数量，不保存响应正文；未跑真实 `all`。线上结果验证调用表现，不据此断言上游分页语义。

| 渠道与入口 | 请求次数 | HTTP / 退出码 | 收到 → 返回 |
|---|---:|---|---|
| Parallel，JSON 指定 `fast`，未升级 | **1** | 200 / 0 | 1 → 1 |
| Brave 新闻，短参数前置，Node.js | 1 | 200 / 0 | 0 → 0 |
| Brave 新闻，JSON，world news | 1 | 200 / 0 | 20 → 1 |

## [RISK ASSESSMENT]

**中风险，建议有条件签收。** 原 6 项可关闭；Brave 兼容项待维护者确认并补齐异常信封判定。空榜本身是合法业务结果，只有先验证对应榜型的响应结构，才能避免把上游异常记成搜索成功。

> **Improve this review?** If feedback seems incorrect or irrelevant, update the repository's `.agents/skills/custom-codereview-guide.md` (with the `/codereview` trigger), then re-request review. The reviewer reads the guide from the PR head.
>
> **Resolve with AI?** Install the [iterate skill](https://github.com/OpenHands/extensions/tree/main/skills/iterate) and run `/iterate`.
>
> Was this review helpful? React with 👍 or 👎.
