# 任务：审核 Platypus 简化方案（OpenHands gpt-6.3-astra）

只审核写文档，不改代码。绝不出现 key 值。背景：platypus/design.md、detail.md、SKILL.md，v2 已完成。

## 用户简化想法
1. 多渠道（逗号/all）只支持交集字段，不支持非交集（渠道专属）字段；只有单渠道才能用渠道级字段。取消现有「多渠道安全参数」分级。
2. 问你：`--exa.type neural --exa.contents.text true` 这种复杂形式能否简化？给方案与推荐（考虑嵌套字段、布尔/数字/数组类型、与交集字段冲突、帮助生成）。
3. 加逃生通道参数：让 AI 直接写 JSON（如 `--json '{...}'` 或 `--json-file`），上游参数变了而我们没及时更新时用；不审核内容，只验 JSON 完整性，与交集参数融合（相当于跳过 CLI 转 JSON 步骤）。不推荐日常用。审核：命名、单/多渠道可用范围、与交集/专属参数的融合优先级与冲突、受保护路径（query 等）是否仍拦、安全边界（key 注入、URL 覆盖类字段）。
4. AI 清洗开关 `--ai` 改名 `--sanitized_by_ai`。审核连带改动（--prompt/--ai-timeout 是否同步改名、文档）。
5. zhihu/doubao 移出 Platypus：各写一个简单 HTTP 客户端脚本 `node scripts/zhihu --json xxx.json`（doubao 同理），从 env 读 key，AI 写 JSON 请求体；不适配不对齐上游，需要时读上游 md/html/txt 文档现写。审核：脚本形态（.js 单文件？）、env 变量名沿用、响应原样输出、错误处理最小集、从主项目删除的清单（注册/类型/文档/测试/清洗提取逻辑）、references 文档去留。

## 输出
审核文档 `~/workspace/platypus/simplify-review.md`：逐条结论（同意/修正）、第 2 条简化方案对比与推荐、实施清单分步、行为变化清单。报告摘要 `~/workspace/platypus-analysis/report-astra-simplify.md`。
