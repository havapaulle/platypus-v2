/**
 * @module index
 * Platypus 统一网页搜索 CLI 进程入口。
 * 职责：
 * 1. 解析顶层包装选项（`--env`、`--sanitized_by_ai`、`--prompt`、`--ai-timeout`、`--provider-timeout`）
 *    并识别快捷子命令（`--help`、`--provider <id> --help`、`list`）。
 * 2. 拦截已下线的历史命令（`search`、`--ai`）并给出明确迁移提示。
 * 3. 组装 `SearchRequestDTO` 后委派给 `searchService.search`，将 `UnifiedResponseDTO` 序列化输出到 stdout，
 *    并在无成功渠道或发生预检/运行时异常时统一置 `process.exitCode = 1`。
 */
import { CLI_COMMAND } from './command.js';
import { loadConfig } from './config.js';
import { TIER_LABELS } from './providers/helpers.js';
import {
  WEB_PROVIDER_IDS,
  formatProviderList,
  getWebProvider,
  getWebProvidersByTier,
  isWebProvider,
} from './providers/registry.js';
import { parseSearchRequest } from './search/options.js';
import { searchService } from './search/run.js';
import { formatProviderHelp } from './search/schema.js';
import type { AIRequestDTO, ProviderTier, WebId } from './search/types.js';

function formatTierSummary(tier: ProviderTier): string {
  const ids = getWebProvidersByTier(tier).map((desc) => desc.name);
  return `  ${tier} 档（${TIER_LABELS[tier]}）: ${ids.length ? ids.join(', ') : '(无)'}`;
}

const HELP_TEXT = `用法: ${CLI_COMMAND} [全局选项] --provider <渠道|渠道1,渠道2|alevel|blevel|clevel|all> --search <关键词> [--limit 5]
统一网页渠道 (${WEB_PROVIDER_IDS.length} 家，分 A/B/C 三档):
${formatTierSummary('A')}
${formatTierSummary('B')}
${formatTierSummary('C')}
  --provider 必填：单渠道 (--provider exa)、多渠道逗号 (--provider exa,you) 档位 (--provider alevel 高质量 / blevel 高性价比 / clevel 免费兜底) 或全渠道 (--provider all，含 A+B+C 全部渠道，难搜资源/最高质量)。
  渠道专属参数仅限单渠道；名字即上游字段路径，如 --type neural --contents.text true。
  多渠道（逗号 / all）只接受公共交集与全局控制，不接受任何专属参数；违规整批预检失败。
  查看单渠道专属参数: ${CLI_COMMAND} --provider <渠道> --help
交集选项:
  --limit <1-50> (默认 5)  --snippet_max_chars <正整数> (默认 1000)
  --max_per_host <正整数> (按主机限额：适用于防止单站刷屏，但可能裁掉同站多篇高相关文档)
  --include_domains / --exclude_domains (可重复传参或传 JSON 数组)
  --after <YYYY-MM-DD>  --before <YYYY-MM-DD>  --between <YYYY-MM-DD,YYYY-MM-DD> (全部闭区间，含当天/首尾)
  --title_contains <文本>  --url_contains <文本>  --site_path <主机/路径>
全局选项: --env <路径> --sanitized_by_ai --prompt <文本> --ai-timeout <秒> --provider-timeout <秒>
单渠道 JSON 逃生通道 (与专属参数互斥，禁止覆盖公共字段):
  --extra-json '<对象>' | --extra-json-file <本地文件>
列出全部渠道与配置状态（结构化 JSON，含 tier / configured / platypus_provider_description）:
  ${CLI_COMMAND} [--env <路径>] list（仅检查配置非空，免 Key 渠道默认可用，不检查上游连通性）`;

/** 顶层包装器解析结果：将全局控制参数与透传给搜索解析器的 `providerArgs` 清晰分离。 */
interface WrapperOptions {
  sanitizedByAI: boolean;
  prompt?: string;
  aiTimeout?: string;
  providerTimeout?: string;
  envPaths: string[];
  command: 'list' | 'help' | 'provider-help' | 'unified';
  provider?: string;
  providerArgs: string[];
}

/** 校验依赖 `--sanitized_by_ai` 的 AI 子选项，防止用户误以为传了 `--prompt` 就会自动开启 AI 清洗。 */
function requireDependsOnSanitize(flag: string, sanitizedByAI: boolean): void {
  if (!sanitizedByAI) {
    throw new Error(`${flag} 需要同时启用 --sanitized_by_ai`);
  }
}

/**
 * 解析命令行原始参数，提取全局选项并判定顶层命令路由。
 * 仅当 `--help` 位于末尾且前面恰好是 `--provider <id>` 时进入单渠道帮助，
 * 避免与用户误传的其他参数产生歧义；全局选项禁止 `=` 写法以保持与子命令解析规则一致。
 */
function parseWrapper(args: string[]): WrapperOptions {
  const options: WrapperOptions = {
    sanitizedByAI: false,
    envPaths: [],
    command: 'unified',
    providerArgs: [],
  };
  for (let index = 0; index < args.length; index++) {
    const option = args[index];
    if (!option) throw new Error('无效参数');

    if (option === '--help') {
      if (index + 1 === args.length) {
        if (
          options.providerArgs.length === 2 &&
          options.providerArgs[0] === '--provider' &&
          options.providerArgs[1]
        ) {
          options.command = 'provider-help';
          options.provider = options.providerArgs[1];
          return options;
        }
        if (
          options.providerArgs.length === 1 &&
          options.providerArgs[0]?.startsWith('--provider=') &&
          options.providerArgs[0].length > '--provider='.length
        ) {
          options.command = 'provider-help';
          options.provider = options.providerArgs[0].slice('--provider='.length);
          return options;
        }
      }
      options.command = 'help';
      return options;
    }

    if (option === 'list' && !options.providerArgs.length) {
      if (
        index + 1 !== args.length ||
        options.sanitizedByAI ||
        options.prompt ||
        options.aiTimeout ||
        options.providerTimeout
      ) {
        throw new Error('list 仅支持 --env <路径>');
      }
      options.command = 'list';
      return options;
    }

    if (option === 'search' && !options.providerArgs.length) {
      throw new Error(
        'search <渠道> 已移除；请使用 --provider <渠道> --search <文本>（zhihu/doubao 已移出主程序，请使用独立工具）',
      );
    }

    if (option === '--ai' || option.startsWith('--ai=')) {
      throw new Error('--ai 已改名为 --sanitized_by_ai，请更新命令');
    }

    if (/^--(?:env|sanitized_by_ai|prompt|ai-timeout|provider-timeout)=/u.test(option)) {
      throw new Error('全局选项请使用空格分隔参数和值');
    }

    if (option === '--sanitized_by_ai') {
      options.sanitizedByAI = true;
    } else if (['--prompt', '--env', '--ai-timeout', '--provider-timeout'].includes(option)) {
      const value = args[++index];
      if (!value || value.startsWith('--')) throw new Error(`缺少选项值: ${option}`);
      if (option === '--prompt') options.prompt = value;
      else if (option === '--ai-timeout') options.aiTimeout = value;
      else if (option === '--provider-timeout') options.providerTimeout = value;
      else options.envPaths.push(value);
    } else {
      options.providerArgs.push(option);
    }
  }

  if (options.command === 'unified' && !options.providerArgs.length) {
    throw new Error(HELP_TEXT);
  }
  if (options.prompt) requireDependsOnSanitize('--prompt', options.sanitizedByAI);
  if (options.aiTimeout) requireDependsOnSanitize('--ai-timeout', options.sanitizedByAI);
  return options;
}

/**
 * CLI 主流程：按 `help` -> `provider-help` -> `list` -> `unified` 顺序短路执行。
 * 仅在需要读取配置时才调用 `loadConfig`，避免帮助命令触发不必要的文件 I/O。
 */
async function main(): Promise<void> {
  const options = parseWrapper(process.argv.slice(2));

  if (options.command === 'help') {
    process.stdout.write(`${HELP_TEXT}\n`);
    return;
  }

  if (options.command === 'provider-help') {
    const name = options.provider ?? '';
    if (!isWebProvider(name)) {
      throw new Error(`未知网页渠道: ${name}（支持: ${WEB_PROVIDER_IDS.join(', ')}）`);
    }
    process.stdout.write(`${formatProviderHelp(getWebProvider(name as WebId))}\n`);
    return;
  }

  const getConfig = await loadConfig(options.envPaths);

  if (options.command === 'list') {
    const providerList = formatProviderList(getConfig);
    process.stdout.write(`${JSON.stringify(providerList)}\n`);
    return;
  }

  const providerTimeoutMs = parseProviderTimeout(options.providerTimeout);
  const ai: AIRequestDTO = {
    enabled: options.sanitizedByAI,
    prompt: options.prompt,
    timeoutRaw: options.aiTimeout,
  };
  const request = parseSearchRequest(options.providerArgs, getConfig, {
    providerTimeoutMs,
    ai,
  });

  const response = await searchService.search(request, getConfig);
  process.stdout.write(`${JSON.stringify(response)}\n`);
  if (!response.ok) {
    process.exitCode = 1;
  }
}

/**
 * 解析单渠道超时秒数并转为毫秒（默认 30s）。
 * 上限卡在 32 位有符号整数最大值（2_147_483_647 ms），防止 Node 底层定时器溢出后回退为 1ms。
 */
function parseProviderTimeout(raw: string | undefined): number {
  const secondsStr = raw ?? '30';
  if (
    !/^\d+$/u.test(secondsStr) ||
    !Number.isSafeInteger(Number(secondsStr)) ||
    Number(secondsStr) < 1 ||
    Number(secondsStr) * 1000 > 2_147_483_647
  ) {
    throw new Error('--provider-timeout 必须为正整数秒且不超过计时器上限');
  }
  return Number(secondsStr) * 1000;
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
