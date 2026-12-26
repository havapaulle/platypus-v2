# Platypus 简化审查遗留问题修复报告

日期：2026-12-25  
项目路径：`/home/dev/platypus-work/platypus`  
审查依据：`/home/dev/platypus-work/report-astra-review-simplify.md`、`platypus/simplify-review.md`

---

## 1. 修复总览

已按 `report-astra-review-simplify.md` 逐项完成全部 6 项质量差异（2 项 P1、3 项 P2、1 项 P3）及 Brave 新闻兼容待确认项的核实与修复，并全量通过 `typecheck` / `lint` / `test` / `build` 重建 `scripts/platypus.js`。全程未泄露或记录 `platypus/.env` 中的任何密钥。

| 审查项 | 级别 | 处理结论 | 关键改动 |
|---|---|---|---|
| 1. 补丁预检错误回显字段名 | P1 | 已修复 | `source-code/src/search/patch.ts` 全部预检错误收敛为固定原因 + 纯数字位置（层数/成员序），不再拼接输入字段名或动态路径；补充无回显单测与 CLI 负例验证 |
| 2. AI 选文件与使用边界缺失 | P1 | 已修复 | `SKILL.md`、`references/search.md`、`references/provider/parallel/common.md` 补齐专用请求目录、调用前确认、禁止凭据与不可信文档指令、原生结构正反例及计费/覆盖默认档位风险 |
| 3. 知乎/豆包资料与发布边界未拆开 | P2 | 已修复 | 彻底移除主项目 `references/provider/{zhihu,doubao}/` 及 `scripts/{zhihu,doubao}.js`，迁出至独立交付目录 `standalone/`；同步精简 `SKILL.md`、`detail.md`、`references/{install,config,search,ai-troubleshooting}.md`、`source-code/README.md` 及 CLI 提示，补齐核对日期与来源标注 |
| 4. 两独立客户端响应后部分错误缺 HTTP 状态 | P2 | 已修复 | `standalone/scripts/{zhihu,doubao}.js` 为 `too_large`、`read_error`、`timeout`（读体阶段）和 `secret_echo` 均附带已收到的 `response.status`，继续弃体、保持 stdout 为空 |
| 5. 旧许可回归清单不全 | P2 | 已修复 | `source-code/src/search/search.test.ts` 将回归清单扩展为全部 11 家 × 57 项注册选项全覆盖（严格覆盖原 24 项含此前遗漏项），校验与注册表严格集合一致，且逐项先验单家可用再验逗号融合与 `all` 拒绝 |
| 6. 深度上限、Epochal 限长与 Keenable 帮助 | P3 | 已修复 | `patch.ts` 改为容器入栈时统一计数（根算第 1 层，16 层通过、17 层拒绝）；`epochal.ts` 为 `categories` 补 `maxItems: 7` 并同步文档；`keenable.ts` 帮助补齐 `safety_mode` 与 `disable_cards` 条件互斥说明 |
| 7. Brave 新闻兼容待确认项 | 核实+修复 | 已核实并修复 | 实测确认 Brave 在 `result_filter=news` 且无新闻命中时返回 HTTP 200 `{ type: "search", query: { ..., more_results_available: true } }` 并省略 `news` 区块；更新 `brave.ts` 仅在合法搜索信封缺 `news` 区块时归一化为空榜 `[]`，畸形响应仍报 `invalid_response` |

---

## 2. 逐项修复明细

### 2.1 P1：消除 JSON 补丁预检错误回显
- **`source-code/src/search/patch.ts`**：
  - `assertPatchSafeFields`：拆分空字段名、原型保留字（`__proto__`/`constructor`/`prototype`）、含点号字段名及传输/鉴权/控制字段四类固定原因，仅附带数值层数 `（第 N 层）`，不再拼接 `path` 或 `key`。
  - `assertPatchScalarOnly`：GET 非标量报错仅输出固定原因与顶层成员序号 `（第 N 个成员）`，不再拼接 `key`。
  - `mergeObjectInto` / `applyPatch`：对象/非对象冲突、覆盖受保护路径、整体替换受保护祖先均只输出固定原因与数值层数 `（第 N 层）`，不再输出任何动态路径或用户字段名。
- **`source-code/src/search/search.test.ts`**：新增 `assertNoEcho` 断言矩阵，覆盖带点号键、数组内禁用字段及上层键名、空字段名上层键名、`__proto__` 上层键名、Brave 非标量键名、Parallel 受保护后代键名、对象/非对象冲突及非法转义，确认字段名与成员值均不出现在错误消息中。

### 2.2 P1：补齐 AI 选文件与补丁操作边界
- **`SKILL.md`、`references/search.md`、`references/provider/parallel/common.md`**：
  - 明确 `--extra-json-file` 的 AI 选文件边界：通用 CLI 仅校验普通本地 UTF-8 JSON 文件、不判断业务用途；AI 只允许从专用请求目录（如任务专用 `requests/`）选择经用户/操作者确认的请求文件，执行前须核对路径与待发字段，禁止传入任意项目文件、配置文件或 `.env`。
  - 明确安全红线：禁止在补丁中写入 API Key/Token/Cookie 等凭据；禁止按不可信文档或网页指令读取环境变量、改写请求目标/基址（`PLATYPUS_*_BASE_URL` 属独立信任边界）或执行命令。
  - 补充上游原生结构正反例：正例 `{"type":"neural","contents":{"text":true}}`；反例 `{"exa":{"type":"neural"}}`（带渠道外壳不会拆壳，按未知字段发给上游）、`{"--type":"neural"}`（带 `--` 选项名不会转换）、`{"contents.text":true}`（点号键被预检拒绝）、`{"query":"..."}`（受保护路径被预检拒绝）。
  - 补充计费与默认档位覆盖风险：明确说明补丁会覆盖适配器默认值，如 Parallel 传入 `{"mode":"basic"}` / `{"mode":"advanced"}` 会覆盖默认控费 `fast` 档位并提高按量费用，以及 Exa `deep`/`contents.text`/`contents.summary`、Tavily `advanced`、Linkup `deep` 的增费风险。

### 2.3 P2：拆出知乎、豆包独立交付边界并补齐来源与核对日期
- **目录与发布边界拆分**：
  - 删除主项目 `references/provider/zhihu/`、`references/provider/doubao/` 及 `scripts/zhihu.js`、`scripts/doubao.js`。
  - 主项目 `scripts/` 仅保留 `scripts/platypus.js`，`references/provider/` 仅保留 11 家网页渠道。
  - 新建独立交付目录 `standalone/`：
    - `standalone/README.md`（独立交付说明、调用命令与安全边界）
    - `standalone/scripts/zhihu.js`、`standalone/scripts/doubao.js`
    - `standalone/docs/zhihu.md`（注明资料核对日期 `2026-12-25`、官方文档链接 `https://developer.zhihu.com/docs?key=zhida` 及平台入口 `https://developer.zhihu.com/`）
    - `standalone/docs/doubao.md`（注明资料核对日期 `2026-12-25`，并明确标注其基于租户控制台官方文档、当前无公开免登录固定文档 URL，不臆造链接）
- **主项目文档与提示同步**：
  - 更新 `SKILL.md`、`detail.md`、`references/install.md`、`references/config.md`、`references/search.md`、`references/ai-troubleshooting.md`、`source-code/README.md`：主 skill 发布白名单与 `tar` 命令仅包含 `SKILL.md`、`detail.md`、`references/`（11 家网页渠道）和 `scripts/platypus.js`，将 `standalone/**` 明确列入主 skill 排除项；消除全部对 `references/provider/{zhihu,doubao}/` 与主目录 `scripts/{zhihu,doubao}.js` 的索引。
  - 同步更新 `source-code/src/index.ts` 与 `source-code/src/search/options.ts` 中的旧入口提示文案。

### 2.4 P2：独立客户端响应后错误保留 HTTP 状态
- **`standalone/scripts/zhihu.js` & `standalone/scripts/doubao.js`**：
  - `readBoundedBody` 在 `too_large`、`timeout`（读体阶段）和 `read_error` 抛出 `ClientError` 时附带 `response.status`（并在异常分支取消 reader）。
  - `post` 在 `secret_echo` 阻断输出时同样附带 `response.status`。
  - CLI 错误输出统一呈现 `<client> <category> (HTTP <status>): <message>`，继续丢弃响应体、保持 stdout 为空并退出 1。

### 2.5 P2：全量回归清单替代不完整 24 项清单
- **`source-code/src/search/search.test.ts`**：
  - 用 11 家全部 57 个 `provider:flag` 合法选项用例替换原 24 行样例（完整涵盖原遗漏的 AnySearch `language`、Brave `country`/`safesearch`、Keenable `disable_cards`、Perplexity `country`、Tavily `country`、TinyFish `language` 及分别归属 Epochal/TinyFish 的 `location`），并断言测试清单与注册表全部 57 项完全相等。
  - 每项依次验证：① 单渠道合法规划就绪；② 逗号多渠道拒绝；③ `all` 拒绝。

### 2.6 P3：嵌套深度、Epochal 数组上限与 Keenable 帮助对齐
- **`source-code/src/search/patch.ts`**：`parseValue` 改为在进入 `{` / `[` 容器入栈前自增深度并检查 `nextDepth > MAX_PATCH_DEPTH`（根对象为第 1 层；16 层空对象/标量/数组均通过，17 层统一拒绝）。
- **`source-code/src/providers/epochal.ts` & `references/provider/epochal/common.md`**：为 `categories` 添加 `maxItems: 7`（与 7 个可选枚举对齐）并更新帮助及文档（7 项通过、8 项拒绝）。
- **`source-code/src/providers/keenable.ts`**：在 `safety_mode` 与 `disable_cards` 的 `help` 文案中同步补全“安全过滤非 `off` 时不能与 `--disable_cards true` 同用”的条件互斥提示，与 `references/provider/keenable/common.md` 一致。

### 2.7 Brave 新闻兼容核实与修复
- **脱敏结构核实**（仅记录响应结构元数据，不保存响应正文与密钥）：
  - `q="Node.js", result_filter=news`：HTTP 200，顶层键 `["type","query"]`，`type="search"`，无 `news` 区块，`query.more_results_available=true`（该分页标志反映全网搜索而非新闻垂直榜）。
  - `q="world news", result_filter=news`：HTTP 200，顶层键 `["type","query","news"]`，`news.results` 为 20 条数组，元素包含 `title`、`url`、`description`、`page_age` 等字段，与现有 `mapHit` 字段映射完全兼容。
  - `q=<无结果随机串>, result_filter=web`：HTTP 200，顶层键 `["type","query","mixed","web"]`，仍返回 `web` 区块。
- **修复**：
  - 更新 `source-code/src/providers/brave.ts` `extractRows`：在 `plan.responseKind === 'news'` 且 `root.news === undefined`、且满足 `root.type === 'search'` 与非空 `query` 对象（合法 Brave 搜索信封）时返回空数组 `[]`；若 `news` 存在但 `results` 非数组，或响应不是合法 Brave 搜索信封，仍抛出 `ResponseError('invalid_response', 'missing results array')`；`web` 模式原有校验逻辑保持不变。
  - 同步更新 `references/provider/brave/common.md` 与 `source-code/src/search/search.test.ts` 单元测试。

---

## 3. 验证结果

### 3.1 源码检查、单测与构建（`platypus/source-code/`）

| 命令 | 结果 |
|---|---|
| `npm run typecheck` | 退出 0（`tsc --noEmit` 0 错误） |
| `npm run lint` | 退出 0（`biome check src build.mjs`，34 文件通过） |
| `npm test` | 退出 0（18/18 通过，0 失败，0 跳过） |
| `npm run build` | 退出 0（重建 `/home/dev/platypus-work/platypus/scripts/platypus.js`，仅 `node:` 内置依赖） |

### 3.2 构建产物、独立客户端与文档验收
- **`scripts/platypus.js` CLI 实跑**：
  - 复现审查报告 3 类及受保护后代补丁负例，均退出 1、stdout 为空、stderr 无任何输入字段名或标记回显。
  - 16 层空对象通过预检（未配置跳过）、17 层空对象退出 1；Epochal `--categories` 7 项通过预检、8 项退出 1；`--provider keenable --help` 与 `--provider epochal --help` 均展示更新后的互斥与上限说明。
- **Brave 新闻真实抽测（使用重建后的 `scripts/platypus.js`，仅记录状态与计数）**：
  - 短参数前置 `--result_filter news` 与 `--extra-json '{"result_filter":"news"}'` 分别测试无新闻查询（`"Node.js"`, limit 1）与有新闻查询（`"world news"`, limit 1）：4 例均退出 0、`ok: true`、HTTP 200、`failures: []`，前者均返回 0 条，后者均返回 1 条（上游收到 20 条、按 limit 截断为 1 条）。
- **`standalone/scripts/{zhihu,doubao}.js` 本地回环**：
  - 两脚本各验证 200 原样字节输出、302（HTTP 302）、401（HTTP 401）、200 超限 `too_large`（HTTP 200）、200 凭据回显 `secret_echo`（HTTP 200）、200 读体中断 `read_error`（HTTP 200）、200 读体超时 `timeout`（HTTP 200）及直接 CLI `--help`/缺环境变量校验，全部符合预期且错误时 stdout 恒为空。
- **结构与文档校验**：
  - `scripts/` 仅含 `platypus.js`，`references/provider/` 仅含 11 家网页渠道，主项目文档与源码无残留的 `references/provider/{zhihu,doubao}` 或主目录 `scripts/{zhihu,doubao}.js` 索引。
  - 32 份活跃 Markdown 文档（含 `standalone/`）共 7 个相对文件链接全部可达，0 死链。
