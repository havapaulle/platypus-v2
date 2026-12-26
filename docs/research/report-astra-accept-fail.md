# Platypus 失败透传验收报告

验收通过。2026-12-25，独立使用交付的 CLI 请求真实的 Exa 和 Tavily 接口，4 个场景都符合要求。有一家成功时，调用方能同时拿到结果和失败原因。没有一家成功时，CLI 仍把完整 JSON 写到标准输出，并以 1 退出。4 次标准错误均为空。

| 场景 | 实际结果 | `failures` | `skipped` | 退出码 |
|---|---|---|---|---:|
| 并发，只有 Exa 用假 key | Tavily 返回 2 条 | Exa 401 | 无 | 0 |
| 优先级，首选 Exa 用假 key | 降级到 Tavily，返回 2 条 | Exa 401 | 其余 4 家 `not_needed` | 0 |
| 单选 Exa，用假 key | 空数组 | Exa 401 | 无 | 1 |
| 并发，所选两家都用假 key | 空数组 | Exa 401、Tavily 401 | 无 | 1 |

每条失败都有 `provider`、`kind`、`http_status` 和 `reason`。本次均为 `http_error`，原因明确指出密钥无效。逐条核对后，状态码和原因都与 `providers` 中对应渠道一致。调用方即使拿到退出码 0，也应检查 `failures`，否则会漏掉部分失败和降级记录。

## 独立检查

对照 `task-agy-fail.md` 和 `report-agy-fail.md` 核对了 `source-code/src/` 和 `references/search.md`。用 Node.js v24.22.1、npm 10.9.4 在 `source-code` 的临时副本运行以下命令，避免测试缓存和构建覆盖交付文件。

| 命令 | 实测结果 | 退出码 |
|---|---|---:|
| `npm run typecheck` | 无类型错误 | 0 |
| `npm run lint` | 检查 27 个文件，无报错 | 0 |
| `npm test` | 21 项通过，0 失败，0 跳过 | 0 |
| `npm run build` | 生成 86,531 字节的单文件 CLI，与交付的 `scripts/platypus.js` 逐字节相同 | 0 |

构建产物 SHA-256：`fcc2a1cb29762b118e6bddf804f61d1cfd615716c5b49db590bb7219e5d9659b`，与 agy 报告一致。

## 四次实测的完整响应

每次从原 `.env` 复制一份权限为 0600 的临时文件，只替换指定渠道的 key。子进程不继承 `PLATYPUS_*` 变量，配置通过 `--env` 传入。下文的 `"$TMP_ENV"` 代指当次临时文件，运行后即删除。第 4 次的“全部”指选中的 Exa 和 Tavily 两家，未用 `--provider all` 调用其他渠道。

下列 JSON 来自 CLI 标准输出，只加了缩进。`--snippet_max_chars 90` 让 CLI 自己截断摘要。所有字段、结果、耗时和 `[REDACTED]` 均保留原值，未手工改写错误提示。退出码写在 JSON 外。

### 1. 并发部分失败（退出码 0）

Exa 返回 401。两条结果都来自 Tavily，融合模式的 `used_provider` 为 `null`。

```sh
node scripts/platypus.js --env "$TMP_ENV" --provider exa,tavily --search "TypeScript handbook" --limit 2 --snippet_max_chars 90
```

```json
{
  "mode": "fusion",
  "used_provider": null,
  "providers": {
    "exa": {
      "status": "failed",
      "reason": "HTTP 401: Invalid API key. Provide a valid key using '[REDACTED] [REDACTED] or '[REDACTED]. Create a key at https://dashboard.exa.ai/api-keys",
      "http_status": 401,
      "elapsed_ms": 702,
      "time": {},
      "coefficient": 1,
      "requested": 2,
      "received": 0,
      "filtered": 0,
      "dropped_by_reason": {},
      "duplicates": 0,
      "accepted": 0
    },
    "tavily": {
      "status": "ok",
      "reason": null,
      "http_status": 200,
      "elapsed_ms": 1381,
      "time": {},
      "coefficient": 1,
      "requested": 2,
      "received": 2,
      "filtered": 0,
      "dropped_by_reason": {},
      "duplicates": 0,
      "accepted": 2
    }
  },
  "failures": [
    {
      "provider": "exa",
      "kind": "http_error",
      "http_status": 401,
      "reason": "HTTP 401: Invalid API key. Provide a valid key using '[REDACTED] [REDACTED] or '[REDACTED]. Create a key at https://dashboard.exa.ai/api-keys"
    }
  ],
  "skipped": [],
  "limit": 2,
  "unique_candidates": 2,
  "results": [
    {
      "rank": 1,
      "score": 0.01639344262295082,
      "url": "https://typescript.net.cn/docs/handbook/intro.html",
      "title": "TypeScript: Handbook - TypeScript 手册 - TypeScript 编程语言",
      "snippet": "# TypeScript 手册\n## 关于本手册\n如果您在没有 JavaScript 背景的情况下接触 TypeScript，并打算将 TypeScript 作为您的第一门语言，我",
      "truncated": true,
      "published_at": null,
      "providers": [
        "tavily"
      ],
      "source_ranks": {
        "tavily": 1
      }
    },
    {
      "rank": 2,
      "score": 0.016129032258064516,
      "url": "https://www.typescriptlang.org/ko/docs/handbook/intro.html",
      "title": "TypeScript: Handbook - The TypeScript Handbook",
      "snippet": "# 핸드북에 대해서 (About this Handbook)\n프로그래머들이 작성하는 가장 흔한 오류는 타입 오류입니다: 다른 종류의 값이 예상되는 곳에 특정한 값이",
      "truncated": true,
      "published_at": null,
      "providers": [
        "tavily"
      ],
      "source_ranks": {
        "tavily": 2
      }
    }
  ],
  "shortfall": 0,
  "shortfall_reason": null
}
```

### 2. 首选失败后降级成功（退出码 0）

不传 `--provider`。默认各家同权，顺序随机。为确保首选失败，只在本次临时文件里设置 `PLATYPUS_PRIORITY='{"exa":3,"tavily":2}'`，其余渠道默认权重为 1。Exa 失败后，Tavily 成功，另外 4 家都没有发请求。响应里的 `coefficient` 是融合系数，不是优先级。

```sh
node scripts/platypus.js --env "$TMP_ENV" --search "TypeScript handbook" --limit 2 --snippet_max_chars 90
```

```json
{
  "mode": "priority",
  "used_provider": "tavily",
  "providers": {
    "exa": {
      "status": "failed",
      "reason": "HTTP 401: Invalid API key. Provide a valid key using '[REDACTED] [REDACTED] or '[REDACTED]. Create a key at https://dashboard.exa.ai/api-keys",
      "http_status": 401,
      "elapsed_ms": 760,
      "time": {},
      "coefficient": 1,
      "requested": 2,
      "received": 0,
      "filtered": 0,
      "dropped_by_reason": {},
      "duplicates": 0,
      "accepted": 0
    },
    "tavily": {
      "status": "ok",
      "reason": null,
      "http_status": 200,
      "elapsed_ms": 904,
      "time": {},
      "coefficient": 1,
      "requested": 2,
      "received": 2,
      "filtered": 0,
      "dropped_by_reason": {},
      "duplicates": 0,
      "accepted": 2
    },
    "perplexity": {
      "status": "skipped",
      "reason": "not_needed",
      "http_status": null,
      "elapsed_ms": 0,
      "time": {},
      "coefficient": 1,
      "requested": 0,
      "received": 0,
      "filtered": 0,
      "dropped_by_reason": {},
      "duplicates": 0,
      "accepted": 0
    },
    "anysearch": {
      "status": "skipped",
      "reason": "not_needed",
      "http_status": null,
      "elapsed_ms": 0,
      "time": {},
      "coefficient": 1,
      "requested": 0,
      "received": 0,
      "filtered": 0,
      "dropped_by_reason": {},
      "duplicates": 0,
      "accepted": 0
    },
    "brave": {
      "status": "skipped",
      "reason": "not_needed",
      "http_status": null,
      "elapsed_ms": 0,
      "time": {},
      "coefficient": 1,
      "requested": 0,
      "received": 0,
      "filtered": 0,
      "dropped_by_reason": {},
      "duplicates": 0,
      "accepted": 0
    },
    "keenable": {
      "status": "skipped",
      "reason": "not_needed",
      "http_status": null,
      "elapsed_ms": 0,
      "time": {},
      "coefficient": 1,
      "requested": 0,
      "received": 0,
      "filtered": 0,
      "dropped_by_reason": {},
      "duplicates": 0,
      "accepted": 0
    }
  },
  "failures": [
    {
      "provider": "exa",
      "kind": "http_error",
      "http_status": 401,
      "reason": "HTTP 401: Invalid API key. Provide a valid key using '[REDACTED] [REDACTED] or '[REDACTED]. Create a key at https://dashboard.exa.ai/api-keys"
    }
  ],
  "skipped": [
    {
      "provider": "perplexity",
      "reason": "not_needed"
    },
    {
      "provider": "anysearch",
      "reason": "not_needed"
    },
    {
      "provider": "brave",
      "reason": "not_needed"
    },
    {
      "provider": "keenable",
      "reason": "not_needed"
    }
  ],
  "limit": 2,
  "unique_candidates": 2,
  "results": [
    {
      "rank": 1,
      "score": null,
      "url": "https://typescript.net.cn/docs/handbook/intro.html",
      "title": "TypeScript: Handbook - TypeScript 手册 - TypeScript 编程语言",
      "snippet": "# TypeScript 手册\n## 关于本手册\n如果您在没有 JavaScript 背景的情况下接触 TypeScript，并打算将 TypeScript 作为您的第一门语言，我",
      "truncated": true,
      "published_at": null,
      "providers": [
        "tavily"
      ],
      "source_ranks": {
        "tavily": 1
      }
    },
    {
      "rank": 2,
      "score": null,
      "url": "https://www.typescriptlang.org/ko/docs/handbook/intro.html",
      "title": "TypeScript: Handbook - The TypeScript Handbook",
      "snippet": "# 핸드북에 대해서 (About this Handbook)\n프로그래머들이 작성하는 가장 흔한 오류는 타입 오류입니다: 다른 종류의 값이 예상되는 곳에 특정한 값이",
      "truncated": true,
      "published_at": null,
      "providers": [
        "tavily"
      ],
      "source_ranks": {
        "tavily": 2
      }
    }
  ],
  "shortfall": 0,
  "shortfall_reason": null
}
```

### 3. 单渠道失败（退出码 1）

只选 Exa。它确实发了请求并返回 401，没有被记为未配置。

```sh
node scripts/platypus.js --env "$TMP_ENV" --provider exa --search "TypeScript handbook" --limit 2 --snippet_max_chars 90
```

```json
{
  "mode": "single",
  "used_provider": null,
  "providers": {
    "exa": {
      "status": "failed",
      "reason": "HTTP 401: Invalid API key. Provide a valid key using '[REDACTED] [REDACTED] or '[REDACTED]. Create a key at https://dashboard.exa.ai/api-keys",
      "http_status": 401,
      "elapsed_ms": 818,
      "time": {},
      "coefficient": 1,
      "requested": 2,
      "received": 0,
      "filtered": 0,
      "dropped_by_reason": {},
      "duplicates": 0,
      "accepted": 0
    }
  },
  "failures": [
    {
      "provider": "exa",
      "kind": "http_error",
      "http_status": 401,
      "reason": "HTTP 401: Invalid API key. Provide a valid key using '[REDACTED] [REDACTED] or '[REDACTED]. Create a key at https://dashboard.exa.ai/api-keys"
    }
  ],
  "skipped": [],
  "limit": 2,
  "unique_candidates": 0,
  "results": [],
  "shortfall": 2,
  "shortfall_reason": "没有成功渠道，请检查 failures 和 skipped"
}
```

### 4. 并发全部失败（退出码 1）

Exa 和 Tavily 均返回 401。两条失败各有自己的原因，`shortfall_reason` 没有取代具体错误。

```sh
node scripts/platypus.js --env "$TMP_ENV" --provider exa,tavily --search "TypeScript handbook" --limit 2 --snippet_max_chars 90
```

```json
{
  "mode": "fusion",
  "used_provider": null,
  "providers": {
    "exa": {
      "status": "failed",
      "reason": "HTTP 401: Invalid API key. Provide a valid key using '[REDACTED] [REDACTED] or '[REDACTED]. Create a key at https://dashboard.exa.ai/api-keys",
      "http_status": 401,
      "elapsed_ms": 505,
      "time": {},
      "coefficient": 1,
      "requested": 2,
      "received": 0,
      "filtered": 0,
      "dropped_by_reason": {},
      "duplicates": 0,
      "accepted": 0
    },
    "tavily": {
      "status": "failed",
      "reason": "HTTP 401: Unauthorized: missing or invalid API key.",
      "http_status": 401,
      "elapsed_ms": 1045,
      "time": {},
      "coefficient": 1,
      "requested": 2,
      "received": 0,
      "filtered": 0,
      "dropped_by_reason": {},
      "duplicates": 0,
      "accepted": 0
    }
  },
  "failures": [
    {
      "provider": "exa",
      "kind": "http_error",
      "http_status": 401,
      "reason": "HTTP 401: Invalid API key. Provide a valid key using '[REDACTED] [REDACTED] or '[REDACTED]. Create a key at https://dashboard.exa.ai/api-keys"
    },
    {
      "provider": "tavily",
      "kind": "http_error",
      "http_status": 401,
      "reason": "HTTP 401: Unauthorized: missing or invalid API key."
    }
  ],
  "skipped": [],
  "limit": 2,
  "unique_candidates": 0,
  "results": [],
  "shortfall": 2,
  "shortfall_reason": "没有成功渠道，请检查 failures 和 skipped"
}
```

## 源码核对和补充验证

- 失败由适配器判定。`source-code/src/search/adapters.ts:164–178, 180–278` 在失败时写入渠道状态并返回具体原因。`search/results.ts:60–89` 区分 HTTP 200 下的业务错误和无效结构。`search/run.ts:13–56` 保留成功前的失败记录，并发时收集所有失败，另列跳过的渠道。`index.ts:172–185` 在无成功渠道时先输出 JSON，再设置退出码 1。与 `references/search.md:55–60` 一致。
- 跳过和失败不同。另用不继承配置、不传 `--env` 的单选 Exa 命令验证：`requested` 为 0，`failures` 为空，`skipped` 仅含 Exa 的 `not_configured`，退出码 1。Brave 日期越界跳过由现有自动化测试覆盖。
- AnySearch 在第 2 次实测中为 `not_needed`，其他 3 次未选中。没有向它发请求。其错误处理通过源码和现有测试核对：非 200 取消响应流，200 业务失败不透传上游消息。`search/search.test.ts:530–632` 检查了 402 响应流被取消且未读取，也检查了密钥脱敏。这些是自动化测试，不是线上 AnySearch 失败实测。
- 旧命令补测：`node scripts/platypus.js --env .env search exa --query "TypeScript handbook" --numResults 2` 退出 0，返回 2 条原生结果，没有 `mode` 或 `failures`。这也确认原配置的 Exa 可用。

验收前后比对了原 `.env`、`source-code/src/` 下的 TypeScript 文件和交付 CLI 的内容与修改时间，均未变化。报告不含真实密钥值。
