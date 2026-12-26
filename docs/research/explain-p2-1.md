# P2-1 人话解释：为什么 `github.io`、`readthedocs.io` 会被报错拒绝？

**一句话结论**：Platypus 在检查域名参数时，把 `github.io`、`readthedocs.io`、`vercel.app`、`blogspot.com` 这类**多人共用的托管平台主域名**，当成了 `.com`、`.co.uk` 这种**“不完整的域名后缀”**，直接报错拦掉了。

---

## 1. 这是什么，为什么会这样？

问题出在 [`platypus/source-code/src/search/options.ts`](file:///home/hatch/workspace/platypus/source-code/src/search/options.ts#L75-L86) 的域名校验函数 `domain()`：

```ts
function domain(value: unknown) {
  if (typeof value === 'string' && !/[\s\\/:?@#%*]/u.test(value)) {
    const ascii = domainToASCII(value).replace(/\.$/u, '');
    if (
      ascii.length <= 253 &&
      ascii.split('.').every((s) => /^(?!-)[a-z0-9-]{1,63}(?<!-)$/u.test(s)) &&
      getDomain(ascii, { allowPrivateDomains: true }) // ← 问题就在这一行
    )
      return ascii;
  }
  throw new Error('需要有效主机名，不接受协议、端口、路径、通配符或公共后缀');
}
```

写这行代码的本意很好：**拦住用户只填了个后缀**（比如填 `com`、`co.uk`、`com.cn`），因为这些不是具体网站。

但 `tldts` 这个库查的「公共后缀表（PSL）」分两部分：

1. **官方后缀**：`com`、`org`、`co.uk`、`com.cn`（真正的域名后缀）。
2. **私有托管后缀**：`github.io`、`readthedocs.io`、`pages.dev`、`vercel.app`、`netlify.app`、`blogspot.com`、`s3.amazonaws.com` 等。浏览器把它们也登记进表里，是为了安全隔离（防止 `张三.github.io` 偷看 `李四.github.io` 的 Cookie）。

作者传了 `{ allowPrivateDomains: true }`，等于告诉 `tldts`：**把上面第 2 类也当成“纯后缀”**。结果：

| 你传的域名 | `allowPrivateDomains: true`（现状） | `allowPrivateDomains: false`（改后） |
|---|---|---|
| `com` / `co.uk` / `com.cn` | 返回 `null` → **报错拦截** | 返回 `null` → **报错拦截**（不变） |
| `github.io` / `readthedocs.io` | 返回 `null` → **报错拦截** | 返回自身 → **放行** |
| `foo.github.io` / `requests.readthedocs.io` | 返回自身 → **放行** | 返回主域（非空）→ **放行** |

---

## 2. 实际用的时候，什么情况会碰到？

`options.ts` 里有三个参数都走这个 `domain()` 检查：

### ① `--include_domains`（只搜这些域名，含子域）
- **会撞墙**：想搜所有 Read the Docs 文档站或所有 GitHub Pages 博客：
  - `--include_domains '["readthedocs.io"]'` → **直接报错**
  - `--include_domains '["github.io"]'` → **直接报错**
- **不会撞墙**：具体到某一个项目的子域名：
  - `--include_domains '["requests.readthedocs.io"]'` → **正常**
  - `--include_domains '["foo.github.io"]'` → **正常**

### ② `--exclude_domains`（排除这些域名，含子域）
- **会撞墙**：想批量屏蔽整个托管平台上的个人站、采集站或演示站：
  - `--exclude_domains '["blogspot.com", "vercel.app"]'` → **直接报错**
- **不会撞墙**：只屏蔽某一个具体子域：
  - `--exclude_domains '["spam.blogspot.com"]'` → **正常**

### ③ `--site_path`（精确匹配某个站点下的路径）
`sitePath()`（[`options.ts:110`](file:///home/hatch/workspace/platypus/source-code/src/search/options.ts#L100-L113)）会把斜杠前面那段主机名交给 `domain()` 校验：
- **会撞墙**：路径挂在平台主域本身下时，如 `--site_path readthedocs.io/projects` 或 `--site_path github.io/xxx` → **直接报错**。
- **不会撞墙**：绝大多数项目都在子域名下，如 `--site_path requests.readthedocs.io/en/latest` → **正常**。

---

## 3. 影响有多大？

**中低（P2，不阻塞发版）。**

- 搜普通网站（`github.com`、`python.org`、`arxiv.org`）或具体子域（`foo.github.io`）**完全不受影响**。
- 只有想**按整个托管平台根域批量包含或屏蔽**时才会撞上。
- 撞上时是直接报错退出，不会悄悄返回错结果。

---

## 4. 修怎么修？不修有什么后果？

### 怎么修
改 **1 个词**：把 [`options.ts:81`](file:///home/hatch/workspace/platypus/source-code/src/search/options.ts#L81) 的
```ts
getDomain(ascii, { allowPrivateDomains: true })
```
改成
```ts
getDomain(ascii, { allowPrivateDomains: false })
```
（`false` 本来也是 `tldts` 的默认值，显式写出来意图更清楚。）

改完后：`com`、`co.uk`、`com.cn` 照样拦；`github.io`、`readthedocs.io`、`vercel.app`、`blogspot.com` 会正常放行，且 `matches()`（[`options.ts:95-97`](file:///home/hatch/workspace/platypus/source-code/src/search/options.ts#L95-L97)）本来就支持按根域匹配所有子域，配合上游搜索引擎刚好能整站包含或整站排除。

### 不修有什么后果
1. **没法整平台包含/屏蔽**：想搜整个 `readthedocs.io` 文档库，或者一口气屏蔽 `blogspot.com` / `vercel.app` / `pages.dev`，都做不到；只能退而用 `--url_contains "readthedocs.io"` 凑合（不会下推给搜索引擎、召回率差，而且不能用来做“排除”）。
2. **Agent 容易踩坑报错**：Agent 平时习惯把 `github.io`、`readthedocs.io` 当普通域名传，碰到报错后还得自己猜原因再改写法。
