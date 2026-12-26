# Platypus 四项修复与验证（2026-12-25）

四项均已修复，单文件 CLI 已重建。真实查询中，`--provider all --after 2026-12-25` 只跳过 Brave，其余五家都成功响应。用本地 HTTP 服务复现首选渠道返回 200 业务错误和坏 JSON，两次都自动换到备选；正常空榜则不换家。类型检查、lint、16 项自动化测试和构建全部通过。

## 1. 改了什么

|问题|修复后的行为|主要文件（相对 `platypus/source-code/src/search/`）|
|---|---|---|
|P1-2：一家日期越界导致整批拒绝|各家独立规划。优先级和并发模式中，Brave 的单边日期补齐后倒置，只跳过 Brave，原因 `brave_date_range`。缺配置记 `not_configured`，其他单家规划异常记 `plan_failed`。单选 Brave 仍预检报错；全局参数错误仍在请求前拒绝。|`plan.ts`、`adapters.ts`（新增）|
|P1-1：收到 200 就停止降级|六家统一搜索适配器各自调用 `run()`，返回 `{ ok, votes }`。适配器检查 HTTP、解析 JSON，并通过现有响应校验识别业务错误和无效结构。聚合层只认 `ok`：优先级取第一家成功者，并发保留所有成功者，至少一家成功就退出 0。有效空榜或后筛全空都算成功。|`adapters.ts`、`run.ts`、`results.ts`（沿用响应校验）|
|P2-3：默认权重盖过部分配置|六家默认权重都是 1，空串或纯空白 `PLATYPUS_PRIORITY` 等于未配置。每次查询为每家抽一次随机数，先按权重降序，再用随机数排列同权渠道。首选和后备都按这次顺序走，不重复尝试。并发 RRF 系数和排序不变。|`options.ts`|
|P2-2：尖括号文本被误删|`display()` 不再删除标签。标题和输入保留尖括号，仍解 HTML 实体、做 NFC 归一化、合并空白，匹配时忽略大小写。原来共用该函数的 Brave 摘要单独保留去标签行为。|`options.ts`、`results.ts`|

其他改动：`source-code/src/search/search.test.ts` 新增 7 项回归测试，并调整原 Unicode 样例，明确断言标题保留标记；`references/config.md`、`references/search.md` 同步上述规则；重建 `scripts/platypus.js`（226847 字节）。未改旧命令路由、原生适配器、P2-1、P2-4 或 P3。按源码 README 的维护约定未改 `SKILL.md`，其中旧的固定顺序和“非 200 再试”说明已不适用于统一搜索，现行规则见 `references/search.md`。

## 2. 两个 P1 的验证

### 并发日期越界：真实 CLI

在 `/home/hatch/workspace/platypus` 执行，当天 UTC 日期为 2026-12-25：

```bash
node scripts/platypus.js --env .env --provider all --search "Node.js fetch" --after 2026-12-25 --limit 2
```

退出 0，`mode=fusion`，最终 2 条，耗时约 3.72 秒，标准错误为空。

|渠道|状态|HTTP|请求条数|实回条数|保留条数|耗时（毫秒）|
|---|---|---:|---:|---:|---:|---:|
|Exa|ok|200|2|2|2|1731|
|Tavily|ok|200|2|0|0|1900|
|Keenable|ok|200|2|0|0|1814|
|Perplexity|ok|200|2|0|0|1383|
|AnySearch|ok|200|4|4|0|3585|
|Brave|skipped / brave_date_range|未发请求|0|0|0|0|

五家成功不等于五家都有命中。三家正常空榜，AnySearch 返回的四条均未通过本地筛选。此处验证请求隔离，不推断上游日期准确性。自动化还验证了 Brave 缺配置时仍发送其余五家的请求，Brave 原因为 `not_configured`。

### 200 错误降级：本地 HTTP 服务与自动化

构建产物连接本机回环地址，仅配置本地 Exa 和 Tavily，优先级分别为 3、2。服务记录实际请求顺序，Tavily 固定返回 4 条有效结果。以下三次均退出 0：

|Exa 返回|请求顺序|Exa 状态|最终渠道 / 条数|
|---|---|---|---|
|200 业务错误|Exa → Tavily|failed / invalid_response|Tavily / 4|
|200 坏 JSON|Exa → Tavily|failed / invalid_response|Tavily / 4|
|200 正常空榜|仅 Exa|ok|Exa / 0|

自动化还构造了连续三家失败（Exa 业务错误、AnySearch 业务错误、Keenable 坏 JSON），由 Tavily 成功接替；验证了后筛全空不降级、并发一失败一空榜成功、并发全部失败时整体失败。测试仅替换网络传输以控制固定端点的响应，实际运行请求构造、响应解析、筛选和聚合代码。

## 3. 权重、标题和旧命令

- **真实优先级**：搜索 `TypeScript handbook`，不写 `--provider`，`--limit 2`。默认调用选中 Tavily，空优先级选中 Keenable，只设 Tavily 为 2 时先选 Tavily。三次各只请求一家，均 HTTP 200、返回 2 条、退出 0。后两次用第二个临时 `--env` 文件仅覆盖优先级变量。
- **同权随机**：本地仅配置 Exa、Tavily，两家都成功。不指定渠道或权重，运行 20 次，各选中 10 次，每次只请求一家。这是本次观察，不保证各占一半。自动化用两组相反的随机数验证六家首选和后备顺序都能改变，另验权重 2 排在未配置的 1 前面，0.5 排最后。
- **标题字面匹配**：本地 CLI 的 `--title_contains '<T>'` 只命中 `List<T>`；`--title_contains 'vector<INT> api'` 只命中 `Vector<int> API`，未命中 `vector<float> API` 或 `vector API`。
- **真实旧命令**：`node scripts/platypus.js --env .env search exa --query "TypeScript handbook" --numResults 2` 退出 0，原始 `results` 有 2 条且都有 URL，无统一入口的 `mode` 或 `providers`。

## 4. 可复跑检查

在 `platypus/source-code/`，Node.js v24.22.1。原始测试 9/9 通过。先加回归测试、未修源码时 11/16 通过，5 项失败分别对应 200 错误不降级、Brave 越界整批中止、固定同权顺序、空优先级报错、尖括号被删。修复后：

|命令|结果|
|---|---|
|`npm run typecheck`|通过，0 错误|
|`npm run lint`|通过，检查 27 个文件|
|`npm test`|16/16 通过，0 跳过|
|`npm run build`|通过，生成可执行的 `../scripts/platypus.js`|

真实配置仅通过 CLI `--env .env` 使用。构造异常和本地 HTTP 实验不加载真实配置；未输出 AnySearch 错误正文。
