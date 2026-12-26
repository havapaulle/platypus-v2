# 任务五：实现 Platypus 交集抽象层三种调用形式 + 实测验证四项新字段（写代码）

你是实现者，在 ~/workspace/platypus 项目里写代码。先读：
~/workspace/platypus-analysis/report-astra-fields.md、report-astra-time.md、report-astra-2.md（字段映射/样本/执行表都在里面），
项目 SKILL.md、source-code/src/ 全部源码、references/provider/*/common.md。
.env 在 ~/workspace/platypus/.env（有真实 key）：只能通过 CLI --env .env 使用，禁止打开/打印/复制 key 值，
报告和日志里不许出现 key。anysearch 错误正文可能含凭据，绝不输出其错误正文。

## Zen 定的三种调用形式（准绳）

1. **并发融合**：`--provider all` 或 `--provider exa,tavily`（逗号多选），并发搜索，RRF 融合（k=60）。
   额外参数总返回数量限制：`--limit N` = RRF 打分后返回前 N 名。provider 多于 1 个时，只支持交集抽象模型字段，
   出现渠道专属参数直接报错说明。
2. **渠道优先级（权重）**：不指定 --provider 时，按配置的优先级权重选一个渠道用（如 exa 权重 10、tavily 权重 20，
   不指定就自动用 tavily）；失败（上游返回非 200，不做内容判断）自动试下一个权重最大的，依次降级。
   只支持交集抽象模型字段。注意与「渠道系数」区分：优先级权重决定选谁/降级顺序；渠道系数决定 RRF 打分时该渠道票的倍率。
   两者都要可配置，设计最简单的配置方式（如 .env 里两个变量或一个 JSON 配置文件），写进 references 文档。
3. **单一渠道**：`--provider exa`（或旧命令 search exa 保持兼容），支持交集抽象字段 + 渠道专属参数。
   渠道专属参数不内置在程序里：程序只做融合——把抽象字段翻译成该渠道原生参数，与用户透传的专属参数合并后发送；
   专属参数靠 references 文档说明。冲突时（如抽象字段和专属参数指向同一上游参数）给出明确规则并报错或以专属为准，文档写清。

## 交集抽象字段（首版全集）

--search（查询词）、--limit（总返回数，默认 5）、--include_domains、--exclude_domains、--snippet_max_chars、
--after / --before（yyyy-mm-dd，组合即区间；5 家原生下推含 brave 哨兵日期，anysearch 二次筛选，规则见 report-astra-time.md 与 report-astra-fields.md §4）、
--title_contains、--url_contains、--site_path、--max_per_host（四项新字段，本地后筛规则见 report-astra-fields.md §3）。
语言/国家/新闻类别等 B 层字段首版不做。

## 渠道范围（助手假设，写进报告待 Zen 确认）

候选 6 家：anysearch、brave、exa、keenable、perplexity、tavily。
--provider all = anysearch、brave、exa、keenable、perplexity、tavily 六家全参加。Zen 明确：不管 anysearch 的聚合属性，在我们眼里它就是普通上游，默认进 all、也进优先级候选。
zhihu/doubao 特殊渠道不进抽象层（旧命令保留）；ollama 未来移除不适配（旧命令保留，不进 all/优先级默认）；
jina beta 已关闭不注册。优先级默认顺序你给一个合理值并文档化。

## 实现要求

- 旧路由器命令 `search <provider> --query ...` 行为不变。
- 统一输出 JSON：results[] 每条含 rank、score（RRF，单渠道模式可为 null 或原位次分，文档写清）、url、title、snippet、published_at（有则给）、providers（出处列表）；
  外壳含每家状态（ok/failed/skipped、耗时、失败原因的安全摘要、后筛淘汰数）、实际使用的渠道（优先级模式）、不足 limit 时的 shortfall 说明。
- 部分失败不拖垮整批（并发模式）；全部失败才非零退出。优先级模式按非 200 降级，内容为空不算失败。
- 后筛顺序按 report-astra-fields.md §3.2：标原位次→逐条验→同渠道同 URL 留最前票→跨渠道合并 RRF→max_per_host→limit。
  被筛掉的不投票，原排名不重编。候选数：有后筛时每家取 min(2*limit,10) 量级，按各家上限截断。
- --ai 清洗在融合后可用（沿用现有实现），不破坏旧行为。
- 更新 SKILL.md 与 references：三种调用形式、抽象字段表、优先级/系数配置、单渠道专属参数透传规则。
- typecheck、lint、build 全过，重建 scripts/platypus.js。

## 实测验证（真发 API，每家小查询，控制次数）

1. 四项新字段逐家验证：title_contains、url_contains、site_path、max_per_host 各至少一个用例，
   断言返回结果全部符合条件（本地后筛应 100% 符合），记录每家淘汰数。
2. 并发融合：--provider all 与 --provider exa,tavily 各一次，验证 RRF 排序、limit 截断、score 存在。
3. 优先级降级：临时 env 把最高权重渠道 key 改成无效值（不要动真 .env，复制一份改），验证自动降级到下一家并成功；
   不指定 provider 正常走最高权重家。
4. 单渠道专属参数：如 --provider tavily --search ... --topic news，或 exa 专属参数，验证透传生效；
   多 provider 时带专属参数应报错。
5. 时间：--after/--before 区间一次并发验证（含 brave 哨兵）。
6. 旧命令 search exa --query ... 回归一次。

## 报告

写 ~/workspace/platypus-analysis/report-astra-impl.md：plain language 结论、三种调用形式示例命令、
配置方式、验证结果表（每项过/不过+证据摘要）、假设与待 Zen 确认事项、改动文件清单。不复述 key。
