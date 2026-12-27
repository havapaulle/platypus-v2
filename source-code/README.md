# Platypus 本机维护源码

本目录保存 TypeScript 源码和构建工具, 仅供本机维护, 不随闭源 skill 发布。运行环境要求 Node.js >=22.21, 使用内置 fetch、util.parseEnv、TextDecoder 和计时器, 无第三方运行时依赖。当前只保留 OpenAI Chat Completions 协议清洗; Gemini 搜索和 Gemini、Anthropic 清洗均已移除。

## 构建与检查

在本 README 所在目录执行:

```bash
npm ci
npm run typecheck
npm run lint
npm run build
```

构建使用 esbuild, 输出单文件 CommonJS ../scripts/platypus.js, 不生成 chunks 或 source maps。产物经过压缩, 构建脚本校验只存在 node: 内置模块导入。npm 和 node_modules 仅用于维护构建, 发布用户直接用 node 执行 JS, 无需安装依赖。

每次修改源码后都必须重新构建, 文档和 JS 一起更新. 本目录中的 `src/providers/` 保存 14 家统一网页渠道, `src/ai/client/openai.ts` 实现非流式 JSON 和 SSE 聚合, `src/config.ts` 保留显式 `--env` 的文件优先规则. 具体用法见 `../SKILL.md`、`../detail.md`、`../references/providers.md` 与 `../references/ai-troubleshooting.md`.

单渠道专属参数使用 `--<字段路径>`（不再带渠道前缀），多渠道与 `all` 只收公共交集与全局控制；独立客户端不做解析与清洗。所有统一网页渠道在非 200 响应时均丢弃正文, 仅输出状态与脱敏后的 `request_id`; AI 清洗用户消息仅发送待清洗 `snippet` 字符串 JSON 数组（不发送搜索词、`rank` 或元数据），通过数组顺序本地映射并校验，失败时回退原结果并尽力写入脱敏错误日志（I/O 不可写时返回 `ai_error_log: null` 且不丢失搜索结果）.

## 发布范围

主 skill 发布内容严格限定为 `SKILL.md`、`detail.md`、`references/`（`providers.md`、`ai-troubleshooting.md`）和 `scripts/platypus.js`。本机 `.env` 必须保留在本机, 不发布 `source-code/`、`node_modules`、source maps、备份或错误响应文件, 不创建 `.env.example`。

可在 skill 根目录运行以下命令生成本地发布包, 不上传到任何平台:

```bash
tar -czf /tmp/platypus-skill.tgz -C .. \
  platypus/SKILL.md platypus/detail.md platypus/references platypus/scripts/platypus.js
tar -tzf /tmp/platypus-skill.tgz
```

检查归档文件列表后再发布。JS 可以被阅读和分析, 压缩不提供源码保密保证; 发布时不提供 TS 源码和 source maps。
