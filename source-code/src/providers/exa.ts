/**
 * @module providers/exa
 * Exa 统一网页搜索适配器（A 档需 Key 主力，POST `/search`）。
 * 关键适配策略：
 * - 日期下推：将统一闭区间直接映射为 `startPublishedDate`（`00:00:00.000Z`）与 `endPublishedDate`（`23:59:59.999Z`）。
 * - 域名下推：上游 `includeDomains` 仅在单域或 `site_path` 主机时下推，多域包含与排除域名交由本地后筛，避免语义偏差。
 * - 默认开启 `contents.highlights: true` 获取高密度摘录，单家可通过专属参数按需开启全文或 `deep` 模式。
 */
import { computeCandidateCount, display, truncateSnippet } from '../search/filter.js';
import { decodeExtensionArgs, mergeProviderParams } from '../search/schema.js';
import type {
  Json,
  JsonObject,
  OptionSpec,
  ProviderExtra,
  WebProviderDescriptor,
} from '../search/types.js';
import {
  asText,
  buildHeaders,
  endpointUrl,
  extractResultsArray,
  requireApiKey,
} from './helpers.js';

const OPTIONS: readonly OptionSpec[] = [
  {
    flag: 'type',
    path: ['type'],
    kind: 'enum',
    choices: ['auto', 'neural', 'keyword', 'fast', 'deep'],
    help: '搜索模式（deep 费用较高，仅单家可用）',
    defaultHint: 'auto',
  },
  {
    flag: 'category',
    path: ['category'],
    kind: 'enum',
    choices: [
      'company',
      'research paper',
      'news',
      'pdf',
      'github',
      'tweet',
      'personal site',
      'linkedin profile',
      'financial report',
      'people',
    ],
    help: '内容分类过滤',
  },
  {
    flag: 'userLocation',
    path: ['userLocation'],
    kind: 'text',
    pattern: /^[A-Za-z]{2}$/u,
    patternHint: '必须为 2 位国家代码（如 US, CN）',
    help: '用户所在国家代码（如 US, CN）',
  },
  {
    flag: 'contents.highlights',
    path: ['contents', 'highlights'],
    kind: 'bool',
    help: '是否返回高亮片段',
    defaultHint: 'true',
  },
  {
    flag: 'contents.text',
    path: ['contents', 'text'],
    kind: 'bool',
    help: '是否返回正文文本（可能增加费用）',
  },
  {
    flag: 'contents.summary',
    path: ['contents', 'summary'],
    kind: 'bool',
    help: '是否返回摘要（可能增加费用）',
  },
  {
    flag: 'useAutoprompt',
    path: ['useAutoprompt'],
    kind: 'bool',
    help: '是否启用自动查询改写',
  },
  {
    flag: 'livecrawl',
    path: ['livecrawl'],
    kind: 'enum',
    choices: ['never', 'fallback', 'always', 'auto'],
    help: '实时抓取策略',
  },
];

const PROTECTED_PATHS = [
  'query',
  'numResults',
  'startPublishedDate',
  'endPublishedDate',
  'includeDomains',
  'excludeDomains',
] as const;

export type ExaExtra = ProviderExtra<
  'exa',
  {
    readonly type?: string;
    readonly category?: string;
    readonly userLocation?: string;
    readonly 'contents.highlights'?: boolean;
    readonly 'contents.text'?: boolean;
    readonly 'contents.summary'?: boolean;
    readonly useAutoprompt?: boolean;
    readonly livecrawl?: string;
  }
>;

export interface ExaParams extends JsonObject {
  readonly query: string;
  readonly numResults: number;
  readonly type?: string;
  readonly category?: string;
  readonly userLocation?: string;
  readonly useAutoprompt?: boolean;
  readonly livecrawl?: string;
  readonly startPublishedDate?: string;
  readonly endPublishedDate?: string;
  readonly includeDomains?: readonly string[];
  readonly contents?: JsonObject;
}

export const exaDescriptor: WebProviderDescriptor<'exa', ExaExtra, ExaParams> = {
  name: 'exa',
  kind: 'web',
  tier: 'A',
  fusionOrder: 0,
  requiredConfig: ['PLATYPUS_EXA_API_KEY'],
  options: OPTIONS,
  protectedPaths: PROTECTED_PATHS,
  summary: 'Exa Web Search (POST /search)',
  platypusProviderDescription:
    'A 档需 Key 高质量主力（默认 RRF 1.5，付费/需 PLATYPUS_EXA_API_KEY）。优势：语义与关键词混合检索精准，技术文档、报错排错、学术论文与长尾召回强，默认返回高信息密度 Markdown highlights，原生支持双边闭区间日期与单域下推。劣势：多域排除仅本地后筛，单家开启 deep/全文/摘要选项费用显著上升。',
  web: {
    capabilities: {
      coefficient: 1.5,
      transport: 'POST',
      count: 'mapped',
      dates: 'bounds',
      include: 'one',
      exclude: 'local',
      pathPush: false,
      responseKinds: ['results'],
      requestId: 'safe',
    },
    decode(tokens) {
      return decodeExtensionArgs<'exa', ExaExtra>('exa', OPTIONS, PROTECTED_PATHS, tokens);
    },
    plan(common, extra, coefficient, patch) {
      const count = computeCandidateCount(common, false);
      const time: Record<string, string> = {};
      if (common.dates.lower) time.startPublishedDate = `${common.dates.lower}T00:00:00.000Z`;
      if (common.dates.upper) time.endPublishedDate = `${common.dates.upper}T23:59:59.999Z`;

      const domains = common.domains.site ? [common.domains.site.host] : common.domains.include;
      const defaults: JsonObject = {
        type: 'auto',
        contents: { highlights: true },
      };
      const generated: Record<string, Json> = {
        ...time,
        query: common.query,
        numResults: count,
      };
      // 仅在单域目标时下推 includeDomains；多域场景统一走本地后筛以保持各渠道口径一致。
      if (domains.length === 1) generated.includeDomains = [...domains];

      const params = mergeProviderParams(
        'exa',
        OPTIONS,
        defaults,
        generated,
        extra,
        patch,
      ) as ExaParams;
      return {
        ready: true,
        plan: {
          provider: 'exa',
          params,
          count,
          coefficient,
          time,
          dateCheck: 'none',
          filters: common,
          responseKind: 'results',
        },
      };
    },
    buildRequest(plan, ctx) {
      const apiKey = requireApiKey(ctx.getConfig, 'PLATYPUS_EXA_API_KEY');
      const headers = buildHeaders(
        { 'Content-Type': 'application/json', 'x-api-key': apiKey },
        'PLATYPUS_EXA_API_KEY',
      );
      return [
        endpointUrl(ctx.getConfig('PLATYPUS_EXA_BASE_URL'), 'https://api.exa.ai'),
        {
          method: 'POST',
          headers,
          body: JSON.stringify(plan.params),
          signal: ctx.signal,
        },
      ];
    },
    extractRows(raw) {
      return extractResultsArray(raw.body, raw.safeRequestId);
    },
    mapHit(row, maxChars) {
      const highlights = Array.isArray(row.highlights)
        ? row.highlights.map(asText).filter(Boolean).join(' … ')
        : '';
      const rawSnippet = highlights || asText(row.text);
      const { snippet, truncated } = truncateSnippet(rawSnippet, maxChars);
      return {
        title: display(asText(row.title)) || null,
        snippet,
        truncated,
        published_at: asText(row.publishedDate) || null,
      };
    },
  },
};
