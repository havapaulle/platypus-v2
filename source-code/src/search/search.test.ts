/**
 * @module search/search.test
 * Platypus 全链路自动化测试套件（基于 Node 内置 `node:test` 与本地 HTTP Stub 服务）。
 * 覆盖注册表校验、参数解析与预检、闭区间日期、`--extra-json` 安全沙箱、14 家渠道适配与反爬判定、
 * RRF 语言权重融合、URL 规范化去重、不可见字符清洗以及 AI 清洗与防新增链接回归测试。
 */
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { decodeHTMLAttribute } from 'entities';
import { marked } from 'marked';
import {
  extractLinks,
  findNewlyAddedLink,
  normalizeLinkTarget,
  parseSrcsetUrls,
} from '../ai/links.js';
import type { GetConfig } from '../config.js';
import { decodeBingTargetUrl } from '../providers/bing_web.js';
import {
  ALL_PROVIDERS,
  DEFAULT_RRF_COEFFICIENTS,
  REGISTERED_PROVIDER_IDS,
  WEB_PROVIDER_IDS,
  formatProviderList,
  getWebProvider,
  getWebProvidersByTier,
} from '../providers/registry.js';
import { sanitizeSecretText } from '../providers/safe-http.js';
import { prepareBatch } from './executor.js';
import { canonicalUrl, formatDisplayUrl, stripUnsafeInvisible, truncateSnippet } from './filter.js';
import { detectQueryLanguage, parseSearchRequest } from './options.js';
import { applyPatch, parsePatchText } from './patch.js';
import { searchService } from './run.js';
import { formatProviderHelp, mergeProviderParams } from './schema.js';
import { PreflightError, ResponseError, type UnifiedResponseDTO, type WebId } from './types.js';

function configFrom(values: Record<string, string | undefined>): GetConfig {
  return (name) => values[name];
}

function allKeysConfig(extra: Record<string, string | undefined> = {}): GetConfig {
  const keys: Record<string, string | undefined> = {};
  for (const id of WEB_PROVIDER_IDS) {
    keys[`PLATYPUS_${id.toUpperCase()}_API_KEY`] = `test-key-${id}`;
  }
  return configFrom({ ...keys, ...extra });
}

function makeRequest(
  args: string[],
  config: GetConfig = allKeysConfig(),
  extra?: {
    today?: string;
    aiEnabled?: boolean;
    aiPrompt?: string;
    aiTimeoutRaw?: string;
    timeoutMs?: number;
  },
) {
  return parseSearchRequest(args, config, {
    providerTimeoutMs: extra?.timeoutMs ?? 5000,
    ai: {
      enabled: extra?.aiEnabled ?? false,
      prompt: extra?.aiPrompt,
      timeoutRaw: extra?.aiTimeoutRaw,
    },
    today: extra?.today ?? '2026-12-25',
  });
}

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

test('registry exposes 14 A/B/C web providers only, excludes ollama, jina, zhihu and doubao', () => {
  assert.deepEqual(WEB_PROVIDER_IDS, [
    'exa',
    'keenable',
    'perplexity',
    'epochal',
    'parallel',
    'brave',
    'tavily',
    'anysearch',
    'you',
    'tinyfish',
    'linkup',
    'parallel_free',
    'bing_web',
    'quark',
  ]);
  assert.equal(ALL_PROVIDERS.length, 14);
  assert.deepEqual(
    getWebProvidersByTier('A').map((d) => d.name),
    ['epochal', 'exa', 'keenable', 'parallel', 'perplexity'],
  );
  assert.deepEqual(
    getWebProvidersByTier('B').map((d) => d.name),
    ['anysearch', 'brave', 'linkup', 'tavily', 'tinyfish', 'you'],
  );
  assert.deepEqual(
    getWebProvidersByTier('C').map((d) => d.name),
    ['bing_web', 'parallel_free', 'quark'],
  );
  assert.equal(REGISTERED_PROVIDER_IDS.includes('ollama' as never), false);
  assert.equal(REGISTERED_PROVIDER_IDS.includes('jina' as never), false);
  assert.equal(REGISTERED_PROVIDER_IDS.includes('zhihu' as never), false);
  assert.equal(REGISTERED_PROVIDER_IDS.includes('doubao' as never), false);
  assert.equal(DEFAULT_RRF_COEFFICIENTS.exa, 1.5);
  assert.equal(DEFAULT_RRF_COEFFICIENTS.you, 0.8);
  assert.equal(DEFAULT_RRF_COEFFICIENTS.linkup, 0.5);
  assert.equal(DEFAULT_RRF_COEFFICIENTS.parallel_free, 0.8);
  assert.equal(DEFAULT_RRF_COEFFICIENTS.bing_web, 0.5);
  assert.equal(DEFAULT_RRF_COEFFICIENTS.quark, 0.5);

  const exaHelp = formatProviderHelp(getWebProvider('exa'));
  assert.match(exaHelp, /分档: A 档（需 Key 高质量）/u);
  assert.match(exaHelp, /--contents\.text/u);
  assert.match(exaHelp, /PLATYPUS_EXA_API_KEY/u);
  assert.match(exaHelp, /受保护路径/u);
  assert.match(exaHelp, /numResults/u);

  const parallelFreeHelp = formatProviderHelp(getWebProvider('parallel_free'));
  assert.match(parallelFreeHelp, /分档: C 档（免费兜底免 Key）/u);
  assert.match(parallelFreeHelp, /免 Key，无需环境变量/u);
  assert.match(parallelFreeHelp, /--objective/u);

  const braveHelp = formatProviderHelp(getWebProvider('brave'));
  assert.match(braveHelp, /分档: B 档（需 Key 高性价比）/u);
  assert.match(braveHelp, /--offset/u);
  assert.match(braveHelp, /范围:0\.\.9/u);
  assert.match(braveHelp, /freshness/u);

  const epochalHelp = formatProviderHelp(getWebProvider('epochal'));
  assert.match(epochalHelp, /最多 8 项/u);
  assert.match(epochalHelp, /最多 7 项/u);

  const keenableHelp = formatProviderHelp(getWebProvider('keenable'));
  assert.match(keenableHelp, /≤128字符/u);
  assert.match(keenableHelp, /moderate\/strict 不能与 --disable_cards true 同用/u);
});

test('D1: --provider is mandatory; PLATYPUS_PRIORITY is ignored; RRF coefficients validated only in fusion', () => {
  assert.throws(() => makeRequest(['--search', 'node']), PreflightError);
  assert.throws(() => makeRequest(['--provider', '', '--search', 'node']), PreflightError);
  assert.throws(() => makeRequest(['--provider', 'exa,exa', '--search', 'node']), PreflightError);
  assert.throws(() => makeRequest(['--provider', 'all,exa', '--search', 'node']), PreflightError);
  assert.throws(() => makeRequest(['--provider', 'ollama', '--search', 'node']), PreflightError);
  assert.throws(() => makeRequest(['--provider', 'jina', '--search', 'node']), PreflightError);
  assert.throws(() => makeRequest(['--provider', 'zhihu', '--search', 'node']), PreflightError);
  assert.throws(() => makeRequest(['--provider', 'doubao', '--search', 'node']), PreflightError);

  // Malformed PLATYPUS_PRIORITY must be completely ignored
  const badPriorityCfg = allKeysConfig({ PLATYPUS_PRIORITY: 'not-valid-json{{{' });
  const singleReq = makeRequest(['--provider', 'exa', '--search', 'node'], badPriorityCfg);
  assert.equal(singleReq.selection.mode, 'single');
  assert.deepEqual(singleReq.selection.names, ['exa']);

  // Blank RRF coefficients use defaults
  const blankRrf = makeRequest(
    ['--provider', 'all', '--search', 'node'],
    allKeysConfig({ PLATYPUS_RRF_COEFFICIENTS: '   ' }),
  );
  assert.equal(blankRrf.selection.mode, 'fusion');
  if (blankRrf.selection.mode === 'fusion') {
    assert.equal(blankRrf.selection.coefficients.get('exa'), 1.5);
  }

  // Partial override works
  const overrideRrf = makeRequest(
    ['--provider', 'exa,tavily', '--search', 'node'],
    allKeysConfig({ PLATYPUS_RRF_COEFFICIENTS: '{"exa":2.5}' }),
  );
  if (overrideRrf.selection.mode === 'fusion') {
    assert.equal(overrideRrf.selection.coefficients.get('exa'), 2.5);
    assert.equal(overrideRrf.selection.coefficients.get('tavily'), 1.0);
  }

  // Invalid RRF coefficients rejected in fusion, ignored in single
  const badRrfCfg = allKeysConfig({ PLATYPUS_RRF_COEFFICIENTS: '{"exa":-1}' });
  assert.throws(
    () => makeRequest(['--provider', 'all', '--search', 'node'], badRrfCfg),
    PreflightError,
  );
  assert.doesNotThrow(() => makeRequest(['--provider', 'exa', '--search', 'node'], badRrfCfg));
});

test('D2: closed intervals for --after, --before, and --between across all 11 providers', () => {
  // Mixing --between with --after/--before is rejected
  assert.throws(
    () =>
      makeRequest([
        '--provider',
        'exa',
        '--search',
        'test',
        '--between',
        '2024-02-29,2024-02-29',
        '--after',
        '2024-02-29',
      ]),
    PreflightError,
  );
  // Inverted range rejected
  assert.throws(
    () =>
      makeRequest(['--provider', 'exa', '--search', 'test', '--between', '2024-03-02,2024-03-01']),
    PreflightError,
  );
  assert.throws(
    () =>
      makeRequest([
        '--provider',
        'exa',
        '--search',
        'test',
        '--after',
        '2024-03-02',
        '--before',
        '2024-03-01',
      ]),
    PreflightError,
  );

  // Same-day leap year closed interval: --after 2024-02-29 --before 2024-02-29 === --between 2024-02-29,2024-02-29
  const reqBetween = makeRequest([
    '--provider',
    'all',
    '--search',
    'leap',
    '--between',
    '2024-02-29,2024-02-29',
  ]);
  const reqBounds = makeRequest([
    '--provider',
    'all',
    '--search',
    'leap',
    '--after',
    '2024-02-29',
    '--before',
    '2024-02-29',
  ]);
  assert.equal(reqBetween.common.dates.lower, '2024-02-29');
  assert.equal(reqBetween.common.dates.upper, '2024-02-29');
  assert.equal(reqBounds.common.dates.lower, '2024-02-29');
  assert.equal(reqBounds.common.dates.upper, '2024-02-29');

  const planFor = <K extends WebId>(id: K, req = reqBetween) => {
    const desc = getWebProvider(id);
    const extra = desc.web.decode([]);
    const res = desc.web.plan(req.common, extra as never, 1);
    assert.equal(res.ready, true);
    return res.plan;
  };

  assert.equal(planFor('exa').params.startPublishedDate, '2024-02-29T00:00:00.000Z');
  assert.equal(planFor('exa').params.endPublishedDate, '2024-02-29T23:59:59.999Z');
  assert.equal(planFor('keenable').params.published_after, '2024-02-29');
  assert.equal(planFor('keenable').params.published_before, '2024-02-29');
  assert.equal(planFor('perplexity').params.search_after_date_filter, '02/29/2024');
  assert.equal(planFor('perplexity').params.search_before_date_filter, '03/01/2024');
  assert.equal(planFor('epochal').params.published_after, '2024-02-29T00:00:00Z');
  assert.equal(planFor('epochal').params.published_before, '2024-02-29T23:59:59Z');
  assert.equal(planFor('brave').params.freshness, '2024-02-29to2024-02-29');
  assert.equal(planFor('tavily').params.start_date, '2024-02-28');
  assert.equal(planFor('tavily').params.end_date, '2024-03-01');
  assert.equal(planFor('tavily').params.filter_by_published_date, true);
  assert.equal(planFor('tinyfish').params.after_date, '2024-02-29');
  assert.equal(planFor('tinyfish').params.before_date, '2024-02-29');
  assert.equal(planFor('you').params.freshness, '2024-02-29to2024-02-29');
  assert.equal(planFor('you').dateCheck, 'none');
  assert.equal(planFor('anysearch').dateCheck, 'utcDay');
  assert.equal(planFor('parallel').dateCheck, 'calendarDay');
  assert.deepEqual(
    (planFor('parallel').params.advanced_settings as Record<string, unknown>).source_policy,
    { after_date: '2024-02-29' },
  );
  assert.equal(planFor('linkup').params.fromDate, undefined);
  assert.equal(planFor('linkup').params.toDate, '2024-02-29');
  assert.equal(planFor('linkup').dateCheck, 'exactDay');

  // Extreme date 9999-12-31 cannot shift +1 for Perplexity/Tavily
  const extremeReq = makeRequest([
    '--provider',
    'perplexity,tavily,exa',
    '--search',
    'extreme',
    '--between',
    '9999-12-31,9999-12-31',
  ]);
  const entries = prepareBatch(extremeReq, allKeysConfig());
  const byId = new Map(entries.map((e) => [e.provider, e]));
  const pplxEntry = byId.get('perplexity');
  assert.equal(pplxEntry?.kind, 'skipped');
  assert.equal(byId.get('tavily')?.kind, 'skipped');
  assert.equal(byId.get('exa')?.kind, 'ready');
  if (pplxEntry?.kind === 'skipped' && pplxEntry.outcome.status === 'skipped') {
    assert.equal(pplxEntry.outcome.skip.reason, 'date_range_unrepresentable');
  }
});

test('D4: single-provider short flags preserve types, merge nested leaves, reject protected/multi-provider extras', () => {
  // Epochal: pure numeric query stays string, repeated arrays preserve order
  const epochalReq = makeRequest([
    '--provider',
    'epochal',
    '--search',
    '123',
    '--limit',
    '3',
    '--languages',
    'zh',
    '--languages',
    'en',
    '--categories',
    'news',
  ]);
  const epochalDesc = getWebProvider('epochal');
  const epochalExtra = epochalDesc.web.decode(epochalReq.extension ?? []);
  const epochalPlan = epochalDesc.web.plan(epochalReq.common, epochalExtra, 1);
  assert.equal(epochalPlan.ready, true);
  assert.deepEqual(epochalPlan.plan.params, {
    query: '123',
    num_results: 3,
    languages: ['zh', 'en'],
    categories: ['news'],
    include_text: false,
    max_snippet_characters: 1000,
  });

  // Exa: nested leaf merge via short names
  const exaReq = makeRequest([
    '--provider',
    'exa',
    '--search',
    'web',
    '--contents.highlights',
    'false',
    '--contents.text',
    'true',
    '--type',
    'neural',
  ]);
  const exaDesc = getWebProvider('exa');
  const exaExtra = exaDesc.web.decode(exaReq.extension ?? []);
  const exaPlan = exaDesc.web.plan(exaReq.common, exaExtra, 1);
  assert.equal(exaPlan.ready, true);
  assert.deepEqual(exaPlan.plan.params, {
    query: 'web',
    numResults: 5,
    type: 'neural',
    contents: { highlights: false, text: true },
  });

  // Protected path rejected even if --limit not explicitly passed
  const protectedReq = makeRequest(['--provider', 'exa', '--search', 'web', '--numResults', '10']);
  assert.throws(() => prepareBatch(protectedReq, allKeysConfig()), PreflightError);

  // Old provider-prefixed flags are no longer accepted
  assert.throws(
    () =>
      prepareBatch(
        makeRequest(['--provider', 'exa', '--search', 'policy', '--exa.type', 'neural']),
        allKeysConfig(),
      ),
    PreflightError,
  );

  // Epochal categories maxItems=7: 7 passes, 8 rejected
  const sevenCategories = [
    '--categories',
    'news',
    '--categories',
    'finance',
    '--categories',
    'legal',
    '--categories',
    'publications',
    '--categories',
    'companies',
    '--categories',
    'people',
    '--categories',
    'maps',
  ];
  assert.doesNotThrow(() =>
    prepareBatch(
      makeRequest(['--provider', 'epochal', '--search', 'policy', ...sevenCategories]),
      allKeysConfig(),
    ),
  );
  assert.throws(
    () =>
      prepareBatch(
        makeRequest([
          '--provider',
          'epochal',
          '--search',
          'policy',
          ...sevenCategories,
          '--categories',
          'news',
        ]),
        allKeysConfig(),
      ),
    PreflightError,
  );

  // Exhaustive regression across ALL 57 registered (provider, flag) options (strict superset of
  // the legacy 24 named-allowed options, including AnySearch language, Brave country/safesearch,
  // Keenable disable_cards, Perplexity country, Tavily country, TinyFish language & separate location).
  // Each case verifies: (1) single-provider valid planning passes, (2) comma fusion rejects, (3) all rejects.
  const allProviderOptionCases: readonly {
    readonly owner: WebId;
    readonly peer: WebId;
    readonly flag: string;
    readonly value: string;
    readonly extraSingleArgs?: readonly string[];
  }[] = [
    // anysearch (4)
    { owner: 'anysearch', peer: 'linkup', flag: 'zone', value: 'intl' },
    { owner: 'anysearch', peer: 'linkup', flag: 'language', value: 'zh-CN' },
    { owner: 'anysearch', peer: 'linkup', flag: 'format', value: 'markdown' },
    { owner: 'anysearch', peer: 'linkup', flag: 'tag', value: 'tech.ai' },
    // brave (6)
    { owner: 'brave', peer: 'tavily', flag: 'country', value: 'US' },
    { owner: 'brave', peer: 'tavily', flag: 'search_lang', value: 'en' },
    { owner: 'brave', peer: 'tavily', flag: 'ui_lang', value: 'en' },
    { owner: 'brave', peer: 'tavily', flag: 'safesearch', value: 'moderate' },
    { owner: 'brave', peer: 'tavily', flag: 'result_filter', value: 'news' },
    { owner: 'brave', peer: 'tavily', flag: 'offset', value: '1' },
    // epochal (4)
    { owner: 'epochal', peer: 'tinyfish', flag: 'languages', value: 'zh' },
    { owner: 'epochal', peer: 'tinyfish', flag: 'location', value: 'CN' },
    { owner: 'epochal', peer: 'tinyfish', flag: 'categories', value: 'news' },
    { owner: 'epochal', peer: 'tinyfish', flag: 'include_text', value: 'true' },
    // exa (8)
    { owner: 'exa', peer: 'you', flag: 'type', value: 'neural' },
    { owner: 'exa', peer: 'you', flag: 'category', value: 'news' },
    { owner: 'exa', peer: 'you', flag: 'userLocation', value: 'US' },
    { owner: 'exa', peer: 'you', flag: 'contents.highlights', value: 'true' },
    { owner: 'exa', peer: 'you', flag: 'contents.text', value: 'true' },
    { owner: 'exa', peer: 'you', flag: 'contents.summary', value: 'true' },
    { owner: 'exa', peer: 'you', flag: 'useAutoprompt', value: 'true' },
    { owner: 'exa', peer: 'you', flag: 'livecrawl', value: 'auto' },
    // keenable (8)
    { owner: 'keenable', peer: 'perplexity', flag: 'mode', value: 'pro' },
    { owner: 'keenable', peer: 'perplexity', flag: 'safety_mode', value: 'moderate' },
    { owner: 'keenable', peer: 'perplexity', flag: 'disable_cards', value: 'true' },
    { owner: 'keenable', peer: 'perplexity', flag: 'acquired_after', value: '2026-01-01' },
    { owner: 'keenable', peer: 'perplexity', flag: 'acquired_before', value: '2026-12-25' },
    { owner: 'keenable', peer: 'perplexity', flag: 'query_time', value: '1700000000' },
    { owner: 'keenable', peer: 'perplexity', flag: 'session_id', value: 'sess-01' },
    { owner: 'keenable', peer: 'perplexity', flag: 'objective', value: 'find official docs' },
    // linkup (2)
    { owner: 'linkup', peer: 'anysearch', flag: 'depth', value: 'standard' },
    { owner: 'linkup', peer: 'anysearch', flag: 'includeImages', value: 'false' },
    // parallel (3)
    { owner: 'parallel', peer: 'exa', flag: 'mode', value: 'fast' },
    { owner: 'parallel', peer: 'exa', flag: 'objective', value: 'docs' },
    { owner: 'parallel', peer: 'exa', flag: 'max_chars_total', value: '2000' },
    // perplexity (6)
    { owner: 'perplexity', peer: 'keenable', flag: 'search_type', value: 'web' },
    { owner: 'perplexity', peer: 'keenable', flag: 'country', value: 'US' },
    { owner: 'perplexity', peer: 'keenable', flag: 'search_language_filter', value: 'en' },
    { owner: 'perplexity', peer: 'keenable', flag: 'search_recency_filter', value: 'week' },
    {
      owner: 'perplexity',
      peer: 'keenable',
      flag: 'last_updated_after_filter',
      value: '01/15/2026',
    },
    {
      owner: 'perplexity',
      peer: 'keenable',
      flag: 'last_updated_before_filter',
      value: '12/25/2026',
    },
    // tavily (6)
    { owner: 'tavily', peer: 'brave', flag: 'search_depth', value: 'basic' },
    { owner: 'tavily', peer: 'brave', flag: 'topic', value: 'news' },
    {
      owner: 'tavily',
      peer: 'brave',
      flag: 'days',
      value: '3',
      extraSingleArgs: ['--topic', 'news'],
    },
    { owner: 'tavily', peer: 'brave', flag: 'time_range', value: 'week' },
    { owner: 'tavily', peer: 'brave', flag: 'country', value: 'united states' },
    { owner: 'tavily', peer: 'brave', flag: 'include_raw_content', value: 'true' },
    // tinyfish (6)
    { owner: 'tinyfish', peer: 'epochal', flag: 'language', value: 'zh' },
    { owner: 'tinyfish', peer: 'epochal', flag: 'location', value: 'CN' },
    { owner: 'tinyfish', peer: 'epochal', flag: 'page', value: '1' },
    { owner: 'tinyfish', peer: 'epochal', flag: 'domain_type', value: 'news' },
    { owner: 'tinyfish', peer: 'epochal', flag: 'recency_minutes', value: '60' },
    { owner: 'tinyfish', peer: 'epochal', flag: 'purpose', value: 'research' },
    // you (4)
    { owner: 'you', peer: 'exa', flag: 'country', value: 'CN' },
    { owner: 'you', peer: 'exa', flag: 'language', value: 'ZH-HANS' },
    { owner: 'you', peer: 'exa', flag: 'safesearch', value: 'moderate' },
    { owner: 'you', peer: 'exa', flag: 'extraction.extraction_mode', value: 'highlights' },
    // parallel_free (2)
    { owner: 'parallel_free', peer: 'parallel', flag: 'objective', value: 'find node fetch docs' },
    { owner: 'parallel_free', peer: 'parallel', flag: 'client_model', value: 'test-model-1' },
    // bing_web (3)
    { owner: 'bing_web', peer: 'exa', flag: 'mkt', value: 'en-US' },
    { owner: 'bing_web', peer: 'exa', flag: 'setlang', value: 'en' },
    { owner: 'bing_web', peer: 'exa', flag: 'cc', value: 'US' },
    // quark (1)
    { owner: 'quark', peer: 'exa', flag: 'page', value: '2' },
  ];

  const registeredPairs = new Set<string>();
  for (const id of WEB_PROVIDER_IDS) {
    for (const spec of getWebProvider(id).options) {
      registeredPairs.add(`${id}:${spec.flag}`);
    }
  }
  const testedPairs = new Set(allProviderOptionCases.map((c) => `${c.owner}:${c.flag}`));
  assert.equal(allProviderOptionCases.length, 63);
  assert.deepEqual(testedPairs, registeredPairs);

  for (const item of allProviderOptionCases) {
    const flagArgs = [`--${item.flag}`, item.value];
    // 1. Single-provider accepts the valid option and produces a ready plan
    const singleReq = makeRequest([
      '--provider',
      item.owner,
      '--search',
      'policy',
      ...(item.extraSingleArgs ?? []),
      ...flagArgs,
    ]);
    const singleEntries = prepareBatch(singleReq, allKeysConfig());
    assert.equal(singleEntries.length, 1);
    assert.equal(singleEntries[0]?.kind, 'ready');

    // 2. Comma multi-provider rejects it before any provider execution
    assert.throws(
      () =>
        makeRequest([
          '--provider',
          `${item.owner},${item.peer}`,
          '--search',
          'policy',
          ...flagArgs,
        ]),
      PreflightError,
    );

    // 3. Full fusion (all) rejects it
    assert.throws(
      () => makeRequest(['--provider', 'all', '--search', 'policy', ...flagArgs]),
      PreflightError,
    );
  }

  // --provider must not name removed special channels
  assert.throws(() => makeRequest(['--provider', 'zhihu', '--search', 'node']), PreflightError);
  assert.throws(() => makeRequest(['--provider', 'doubao', '--search', 'node']), PreflightError);

  // Bare unknown flags and protected paths rejected at decode time
  assert.throws(
    () =>
      prepareBatch(
        makeRequest(['--provider', 'exa', '--search', 'policy', '--numResults', '5']),
        allKeysConfig(),
      ),
    PreflightError,
  );
  assert.throws(
    () =>
      prepareBatch(
        makeRequest(['--provider', 'exa', '--search', 'policy', '--notAField', '5']),
        allKeysConfig(),
      ),
    PreflightError,
  );

  // Order independence: dedicated flags before --provider produce identical payload
  const reorderedReq = makeRequest([
    '--type',
    'neural',
    '--contents.text',
    'true',
    '--contents.highlights',
    'false',
    '--provider',
    'exa',
    '--search',
    'web',
  ]);
  const reorderedExtra = exaDesc.web.decode(reorderedReq.extension ?? []);
  const reorderedPlan = exaDesc.web.plan(reorderedReq.common, reorderedExtra, 1);
  assert.equal(reorderedPlan.ready, true);
  assert.deepEqual(reorderedPlan.plan.params, exaPlan.plan.params);

  // Value starting with -- works with = syntax
  const dashValReq = makeRequest(['--provider', 'exa', '--search=--flag-like']);
  assert.equal(dashValReq.common.query, '--flag-like');

  // Named multi-provider does not downgrade to single even if only one provider is configured
  const onlyExaCfg = configFrom({ PLATYPUS_EXA_API_KEY: 'key-exa' });
  assert.throws(
    () =>
      makeRequest(['--provider', 'exa,you', '--search', 'policy', '--type', 'neural'], onlyExaCfg),
    PreflightError,
  );
  assert.throws(
    () =>
      makeRequest(
        ['--provider', 'exa,you', '--search', 'policy', '--you.country', 'CN'],
        onlyExaCfg,
      ),
    PreflightError,
  );

  // Invalid path segment error uses short flag without legacy provider prefix
  assert.throws(
    () =>
      prepareBatch(
        makeRequest(['--provider', 'exa', '--search', 'web', '--.bad', '1']),
        allKeysConfig(),
      ),
    (err: unknown) => {
      assert.ok(err instanceof PreflightError);
      assert.equal(err.message.includes('--exa.'), false);
      return true;
    },
  );
});

test('patch: single-provider --extra-json is protected, bounded, and rejects escape attempts', () => {
  const exaDesc = getWebProvider('exa');
  const patch = parsePatchText('{"livecrawl":"always"}');
  assert.deepEqual({ ...patch }, { livecrawl: 'always' });
  const exaBaseExtra = exaDesc.web.decode([]);
  const patched = exaDesc.web.plan(
    makeRequest(['--provider', 'exa', '--search', 'web']).common,
    exaBaseExtra,
    1,
    {
      patch,
      protectedPaths: exaDesc.protectedPaths,
      scalarOnly: false,
    },
  );
  assert.equal(patched.ready, true);
  assert.equal(patched.plan.params.livecrawl, 'always');
  // Defaults sibling leaves preserved when a nested object is patched
  const contentsPatch = parsePatchText('{"contents":{"summary":true}}');
  const exaPatched = exaDesc.web.plan(
    makeRequest(['--provider', 'exa', '--search', 'web']).common,
    exaBaseExtra,
    1,
    { patch: contentsPatch, protectedPaths: exaDesc.protectedPaths, scalarOnly: false },
  );
  assert.equal(exaPatched.ready, true);
  assert.deepEqual(exaPatched.plan.params.contents, { highlights: true, summary: true });

  // Protected and generated paths are rejected
  assert.throws(
    () =>
      exaDesc.web.plan(
        makeRequest(['--provider', 'exa', '--search', 'web']).common,
        exaBaseExtra,
        1,
        {
          patch: parsePatchText('{"query":"other"}'),
          protectedPaths: exaDesc.protectedPaths,
          scalarOnly: false,
        },
      ),
    PreflightError,
  );

  // Transport/auth fields are rejected
  assert.throws(() => parsePatchText('{"Authorization":"Bearer x"}'), PreflightError);
  assert.throws(() => parsePatchText('{"base_url":"https://evil.test"}'), PreflightError);
  assert.throws(() => parsePatchText('{"api_key":"x"}'), PreflightError);
  // Duplicate members, trailing content, arrays, and __proto__ are rejected
  assert.throws(() => parsePatchText('{"a":1,"a":2}'), PreflightError);
  assert.throws(() => parsePatchText('{"a":1} {}'), PreflightError);
  assert.throws(() => parsePatchText('[1,2]'), PreflightError);
  assert.throws(() => parsePatchText('{"__proto__":{"x":1}}'), PreflightError);

  // Patch is single-mode only and mutually exclusive with dedicated params
  assert.throws(
    () =>
      makeRequest([
        '--provider',
        'exa,tavily',
        '--search',
        'web',
        '--extra-json',
        '{"livecrawl":"always"}',
      ]),
    PreflightError,
  );
  assert.throws(
    () =>
      makeRequest([
        '--provider',
        'exa',
        '--search',
        'web',
        '--type',
        'neural',
        '--extra-json',
        '{"livecrawl":"always"}',
      ]),
    PreflightError,
  );

  // GET providers only accept top-level scalars
  const braveDesc = getWebProvider('brave');
  const braveBaseExtra = braveDesc.web.decode([]);
  assert.throws(
    () =>
      braveDesc.web.plan(
        makeRequest(['--provider', 'brave', '--search', 'web']).common,
        braveBaseExtra,
        1,
        {
          patch: parsePatchText('{"extra":{"nested":true}}'),
          protectedPaths: braveDesc.protectedPaths,
          scalarOnly: true,
        },
      ),
    PreflightError,
  );
  const braveOk = braveDesc.web.plan(
    makeRequest(['--provider', 'brave', '--search', 'web']).common,
    braveBaseExtra,
    1,
    {
      patch: parsePatchText('{"safesearch":"strict","result_filter":"news"}'),
      protectedPaths: braveDesc.protectedPaths,
      scalarOnly: true,
    },
  );
  assert.equal(braveOk.ready, true);
  assert.equal(braveOk.plan.params.safesearch, 'strict');
  assert.equal(braveOk.plan.responseKind, 'news');

  // Brave rejects unparseable result_filter values via patch
  assert.throws(
    () =>
      braveDesc.web.plan(
        makeRequest(['--provider', 'brave', '--search', 'web']).common,
        braveBaseExtra,
        1,
        {
          patch: parsePatchText('{"result_filter":"videos"}'),
          protectedPaths: braveDesc.protectedPaths,
          scalarOnly: true,
        },
      ),
    PreflightError,
  );

  // GET rejects null and array values
  for (const badGet of ['{"extra":null}', '{"extra":[1,2]}']) {
    assert.throws(
      () =>
        braveDesc.web.plan(
          makeRequest(['--provider', 'brave', '--search', 'web']).common,
          braveBaseExtra,
          1,
          {
            patch: parsePatchText(badGet),
            protectedPaths: braveDesc.protectedPaths,
            scalarOnly: true,
          },
        ),
      PreflightError,
    );
  }

  // Unknown upstream business field reaches final payload while keeping defaults & generated fields
  const unknownPatch = parsePatchText('{"futureField":"v3","contents":{"text":true}}');
  const exaUnknown = exaDesc.web.plan(
    makeRequest(['--provider', 'exa', '--search', 'web', '--limit', '4']).common,
    exaBaseExtra,
    1,
    { patch: unknownPatch, protectedPaths: exaDesc.protectedPaths, scalarOnly: false },
  );
  assert.equal(exaUnknown.ready, true);
  assert.deepEqual(exaUnknown.plan.params, {
    type: 'auto',
    query: 'web',
    numResults: 4,
    futureField: 'v3',
    contents: { highlights: true, text: true },
  });

  // Object vs non-object overwrite is rejected (no swallowing)
  for (const collide of [
    '{"contents":true}',
    '{"contents":null}',
    '{"contents":[]}',
    '{"type":{"nested":1}}',
  ]) {
    assert.throws(
      () =>
        exaDesc.web.plan(
          makeRequest(['--provider', 'exa', '--search', 'web']).common,
          exaBaseExtra,
          1,
          {
            patch: parsePatchText(collide),
            protectedPaths: exaDesc.protectedPaths,
            scalarOnly: false,
          },
        ),
      PreflightError,
    );
  }

  // Parallel protects entire advanced_settings; Linkup protects outputType
  const parallelDesc = getWebProvider('parallel');
  for (const badParallel of [
    '{"advanced_settings":{"new_leaf":1}}',
    '{"advanced_settings":{}}',
    '{"advanced_settings":null}',
  ]) {
    assert.throws(
      () =>
        parallelDesc.web.plan(
          makeRequest(['--provider', 'parallel', '--search', 'web']).common,
          parallelDesc.web.decode([]),
          1,
          {
            patch: parsePatchText(badParallel),
            protectedPaths: parallelDesc.protectedPaths,
            scalarOnly: false,
          },
        ),
      PreflightError,
    );
  }
  const linkupDesc = getWebProvider('linkup');
  assert.throws(
    () =>
      linkupDesc.web.plan(
        makeRequest(['--provider', 'linkup', '--search', 'web']).common,
        linkupDesc.web.decode([]),
        1,
        {
          patch: parsePatchText('{"outputType":"sourcedAnswer"}'),
          protectedPaths: linkupDesc.protectedPaths,
          scalarOnly: false,
        },
      ),
    PreflightError,
  );

  // Nested forbidden fields inside arrays & streaming variants rejected; invalid escapes do not leak raw parser errors
  assert.throws(() => parsePatchText('{"items":[{"api_key":"secret"}]}'), PreflightError);
  assert.throws(() => parsePatchText('{"items":[{"X-Api-Key":"secret"}]}'), PreflightError);
  assert.throws(
    () => parsePatchText('{"items":[{"webhook_url":"https://evil.test"}]}'),
    PreflightError,
  );
  assert.throws(() => parsePatchText('{"streaming":true}'), PreflightError);
  assert.throws(() => parsePatchText('{"a":1e999}'), PreflightError);
  // Depth boundary: root is depth 1, max depth 16 passes (both empty {} and with scalar/array), depth 17 rejected
  const depth16Empty = `${'{"a":'.repeat(15)}{}${'}'.repeat(15)}`;
  const depth16Scalar = `${'{"a":'.repeat(16)}1${'}'.repeat(16)}`;
  const depth16Array = `${'{"a":'.repeat(15)}[]${'}'.repeat(15)}`;
  const depth17Empty = `${'{"a":'.repeat(16)}{}${'}'.repeat(16)}`;
  const depth17Scalar = `${'{"a":'.repeat(17)}1${'}'.repeat(17)}`;
  const depth17Array = `${'{"a":'.repeat(16)}[]${'}'.repeat(16)}`;
  assert.doesNotThrow(() => parsePatchText(depth16Empty));
  assert.doesNotThrow(() => parsePatchText(depth16Scalar));
  assert.doesNotThrow(() => parsePatchText(depth16Array));
  assert.throws(() => parsePatchText(depth17Empty), PreflightError);
  assert.throws(() => parsePatchText(depth17Scalar), PreflightError);
  assert.throws(() => parsePatchText(depth17Array), PreflightError);

  // Patch errors must NEVER echo input field names, parent keys, or values
  const assertNoEcho = (fn: () => unknown, forbiddenTokens: readonly string[]) => {
    assert.throws(fn, (err: unknown) => {
      assert.ok(err instanceof PreflightError);
      for (const token of forbiddenTokens) {
        assert.equal(
          err.message.includes(token),
          false,
          `error message unexpectedly echoed "${token}": ${err.message}`,
        );
      }
      return true;
    });
  };
  assertNoEcho(() => parsePatchText('{"a":"\\qSECRET_MARKER"}'), ['SECRET_MARKER']);
  assertNoEcho(
    () => parsePatchText('{"DOT_MARKER.sub":"VAL_MARKER"}'),
    ['DOT_MARKER', 'VAL_MARKER'],
  );
  assertNoEcho(
    () => parsePatchText('{"ARR_PARENT_MARKER":[{"api_key":"VAL_MARKER"}]}'),
    ['ARR_PARENT_MARKER', 'api_key', 'VAL_MARKER'],
  );
  assertNoEcho(
    () => parsePatchText('{"EMPTY_PARENT_MARKER":{"":"VAL_MARKER"}}'),
    ['EMPTY_PARENT_MARKER', 'VAL_MARKER'],
  );
  assertNoEcho(
    () => parsePatchText('{"PROTO_PARENT_MARKER":{"__proto__":{"x":"VAL_MARKER"}}}'),
    ['PROTO_PARENT_MARKER', '__proto__', 'VAL_MARKER'],
  );
  assertNoEcho(
    () =>
      braveDesc.web.plan(
        makeRequest(['--provider', 'brave', '--search', 'web']).common,
        braveBaseExtra,
        1,
        {
          patch: parsePatchText('{"BRAVE_NONSCALAR_MARKER":{"nested":"VAL_MARKER"}}'),
          protectedPaths: braveDesc.protectedPaths,
          scalarOnly: true,
        },
      ),
    ['BRAVE_NONSCALAR_MARKER', 'VAL_MARKER'],
  );
  assertNoEcho(
    () =>
      parallelDesc.web.plan(
        makeRequest(['--provider', 'parallel', '--search', 'web']).common,
        parallelDesc.web.decode([]),
        1,
        {
          patch: parsePatchText('{"advanced_settings":{"SUBKEY_MARKER":"VAL_MARKER"}}'),
          protectedPaths: parallelDesc.protectedPaths,
          scalarOnly: false,
        },
      ),
    ['SUBKEY_MARKER', 'VAL_MARKER'],
  );
  assertNoEcho(
    () =>
      applyPatch(
        { contents: { highlights: true } },
        { query: 'web' },
        {
          patch: parsePatchText('{"contents":"COLLIDE_VAL_MARKER"}'),
          protectedPaths: [],
          scalarOnly: false,
        },
      ),
    ['contents', 'COLLIDE_VAL_MARKER'],
  );

  // Brave news response handling: empty news block on valid search envelope returns [],
  // populated news block extracts news rows, and malformed response still throws invalid_response
  const braveNewsPlanRes = braveDesc.web.plan(
    makeRequest(['--provider', 'brave', '--search', 'Node.js']).common,
    braveDesc.web.decode([{ path: 'result_filter', raw: 'news' }]),
    1,
  );
  assert.equal(braveNewsPlanRes.ready, true);
  assert.deepEqual(
    braveDesc.web.extractRows(
      {
        status: 200,
        body: { type: 'search', query: { original: 'Node.js', more_results_available: true } },
      },
      braveNewsPlanRes.plan,
    ),
    [],
  );
  assert.deepEqual(
    braveDesc.web.extractRows(
      {
        status: 200,
        body: { type: 'search', query: { original: 'Node.js', more_results_available: false } },
      },
      braveNewsPlanRes.plan,
    ),
    [],
  );
  assert.equal(
    braveDesc.web.extractRows(
      {
        status: 200,
        body: {
          type: 'search',
          query: { original: 'world news', more_results_available: true },
          web: { results: [] },
          news: {
            type: 'news',
            results: [
              { title: 'Headline', url: 'https://example.com/news/1', description: 'Body' },
            ],
          },
        },
      },
      braveNewsPlanRes.plan,
    ).length,
    1,
  );
  const isInvalidResponse = (err: unknown): boolean =>
    err instanceof ResponseError &&
    err.kind === 'invalid_response' &&
    /missing results array/u.test(err.message);
  assert.throws(
    () => braveDesc.web.extractRows({ status: 200, body: {} }, braveNewsPlanRes.plan),
    isInvalidResponse,
  );
  assert.throws(
    () =>
      braveDesc.web.extractRows(
        {
          status: 200,
          body: { type: 'search', query: { original: 'x' }, news: { results: 'bad' } },
        },
        braveNewsPlanRes.plan,
      ),
    isInvalidResponse,
  );
  // Missing or wrong top-level type must fail even when query.more_results_available === false
  assert.throws(
    () =>
      braveDesc.web.extractRows(
        {
          status: 200,
          body: { query: { original: 'Node.js', more_results_available: false } },
        },
        braveNewsPlanRes.plan,
      ),
    isInvalidResponse,
  );
  assert.throws(
    () =>
      braveDesc.web.extractRows(
        {
          status: 200,
          body: { type: 'error', query: { original: 'Node.js', more_results_available: false } },
        },
        braveNewsPlanRes.plan,
      ),
    isInvalidResponse,
  );
  assert.throws(
    () =>
      braveDesc.web.extractRows(
        {
          status: 200,
          body: { type: 'error', query: { original: 'Node.js', more_results_available: true } },
        },
        braveNewsPlanRes.plan,
      ),
    isInvalidResponse,
  );
  assert.throws(
    () =>
      braveDesc.web.extractRows(
        { status: 200, body: { type: 'search', query: {} } },
        braveNewsPlanRes.plan,
      ),
    isInvalidResponse,
  );
  // Web response still requires web.results unless more_results_available === false
  const braveWebPlanRes = braveDesc.web.plan(
    makeRequest(['--provider', 'brave', '--search', 'Node.js']).common,
    braveBaseExtra,
    1,
  );
  assert.equal(braveWebPlanRes.ready, true);
  assert.throws(
    () =>
      braveDesc.web.extractRows(
        { status: 200, body: { type: 'search', query: { more_results_available: true } } },
        braveWebPlanRes.plan,
      ),
    isInvalidResponse,
  );
  assert.deepEqual(
    braveDesc.web.extractRows(
      { status: 200, body: { type: 'search', query: { more_results_available: false } } },
      braveWebPlanRes.plan,
    ),
    [],
  );
  assert.deepEqual(
    braveDesc.web.extractRows(
      { status: 200, body: { query: { more_results_available: false } } },
      braveWebPlanRes.plan,
    ),
    [],
  );

  // Known cross-field / date constraints are enforced on --extra-json too
  const tavilyDesc = getWebProvider('tavily');
  assert.throws(
    () =>
      prepareBatch(
        makeRequest(['--provider', 'tavily', '--search', 'news', '--extra-json', '{"days":3}']),
        allKeysConfig(),
      ),
    PreflightError,
  );
  assert.throws(
    () =>
      prepareBatch(
        makeRequest([
          '--provider',
          'tavily',
          '--search',
          'news',
          '--after',
          '2026-01-01',
          '--extra-json',
          '{"topic":"news","days":3}',
        ]),
        allKeysConfig(),
      ),
    PreflightError,
  );
  assert.throws(
    () =>
      prepareBatch(
        makeRequest([
          '--provider',
          'tavily',
          '--search',
          'news',
          '--after',
          '2026-01-01',
          '--extra-json',
          '{"time_range":"week"}',
        ]),
        allKeysConfig(),
      ),
    PreflightError,
  );
  const tavilyOk = tavilyDesc.web.plan(
    makeRequest(['--provider', 'tavily', '--search', 'news']).common,
    tavilyDesc.web.decode([]),
    1,
    {
      patch: parsePatchText('{"topic":"news","days":3}'),
      protectedPaths: tavilyDesc.protectedPaths,
      scalarOnly: false,
    },
  );
  assert.equal(tavilyOk.ready, true);
  assert.equal(tavilyOk.plan.params.days, 3);

  assert.throws(
    () =>
      prepareBatch(
        makeRequest([
          '--provider',
          'tinyfish',
          '--search',
          'news',
          '--after',
          '2026-01-01',
          '--extra-json',
          '{"recency_minutes":60}',
        ]),
        allKeysConfig(),
      ),
    PreflightError,
  );
  assert.throws(
    () =>
      prepareBatch(
        makeRequest([
          '--provider',
          'tinyfish',
          '--search',
          'paper',
          '--after',
          '2026-01-01',
          '--extra-json',
          '{"domain_type":"research_paper"}',
        ]),
        allKeysConfig(),
      ),
    PreflightError,
  );
  assert.throws(
    () =>
      prepareBatch(
        makeRequest([
          '--provider',
          'perplexity',
          '--search',
          'news',
          '--after',
          '2026-01-01',
          '--extra-json',
          '{"search_recency_filter":"week"}',
        ]),
        allKeysConfig(),
      ),
    PreflightError,
  );
  assert.throws(
    () =>
      prepareBatch(
        makeRequest([
          '--provider',
          'keenable',
          '--search',
          'docs',
          '--extra-json',
          '{"safety_mode":"strict","disable_cards":true}',
        ]),
        allKeysConfig(),
      ),
    PreflightError,
  );

  // Ancestor vs sibling leaf protection in applyPatch: protected "a.b" allows {"a":{"c":1}}, rejects empty/null/array/descendant
  const siblingResult = applyPatch(
    { a: { b: 1 } },
    { a: { b: 1 } },
    { patch: parsePatchText('{"a":{"c":2}}'), protectedPaths: ['a.b'], scalarOnly: false },
  );
  assert.deepEqual(siblingResult, { a: { b: 1, c: 2 } });
  for (const badAncestor of [
    '{"a":{}}',
    '{"a":null}',
    '{"a":[]}',
    '{"a":"x"}',
    '{"a":{"b":2}}',
    '{"a":{"b":{"sub":1}}}',
  ]) {
    assert.throws(
      () =>
        applyPatch(
          { a: { b: 1 } },
          { a: { b: 1 } },
          { patch: parsePatchText(badAncestor), protectedPaths: ['a.b'], scalarOnly: false },
        ),
      PreflightError,
    );
  }

  // Multi-provider rejects --extra-json-file BEFORE attempting to read the file
  assert.throws(
    () =>
      makeRequest([
        '--provider',
        'exa,tavily',
        '--search',
        'web',
        '--extra-json-file',
        '/definitely/does/not/exist.json',
      ]),
    (err: unknown) => {
      assert.ok(err instanceof PreflightError);
      assert.match(err.message, /仅支持单渠道模式/u);
      return true;
    },
  );
  // --extra-json and --extra-json-file mutually exclusive; duplicate rejected
  assert.throws(
    () =>
      makeRequest([
        '--provider',
        'exa',
        '--search',
        'web',
        '--extra-json',
        '{"a":1}',
        '--extra-json',
        '{"b":2}',
      ]),
    PreflightError,
  );
  assert.throws(
    () =>
      makeRequest([
        '--provider',
        'exa',
        '--search',
        'web',
        '--extra-json',
        '{"a":1}',
        '--extra-json-file',
        '/tmp/x.json',
      ]),
    PreflightError,
  );
});

test('patch file: --extra-json-file validates regular UTF-8 files, rejects URLs, devices, invalid UTF-8 and oversized files', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'platypus-patch-'));
  try {
    const validFile = join(dir, 'patch.json');
    await writeFile(validFile, '{"livecrawl":"always","future_opt":42}', 'utf8');
    const req = makeRequest([
      '--provider',
      'exa',
      '--search',
      'web',
      '--extra-json-file',
      validFile,
    ]);
    assert.equal(req.selection.mode, 'single');
    assert.equal(req.patch?.source, 'file');
    assert.deepEqual({ ...req.patch?.value }, { livecrawl: 'always', future_opt: 42 });

    const invalidUtf8 = join(dir, 'bad-utf8.json');
    await writeFile(invalidUtf8, Buffer.from([0x7b, 0x22, 0xff, 0xfe, 0x22, 0x3a, 0x31, 0x7d]));
    assert.throws(
      () => makeRequest(['--provider', 'exa', '--search', 'web', '--extra-json-file', invalidUtf8]),
      PreflightError,
    );

    const bigFile = join(dir, 'big.json');
    await writeFile(bigFile, `{"a":"${'x'.repeat(70 * 1024)}"}`, 'utf8');
    assert.throws(
      () => makeRequest(['--provider', 'exa', '--search', 'web', '--extra-json-file', bigFile]),
      PreflightError,
    );

    for (const badPath of [dir, '/dev/null', 'https://example.com/a.json', 'file:///etc/passwd']) {
      assert.throws(
        () => makeRequest(['--provider', 'exa', '--search', 'web', '--extra-json-file', badPath]),
        PreflightError,
      );
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('domains: repeated flags and JSON arrays, Brave 400-char boundary, TinyFish 1000-char CSV boundary', () => {
  const reqRepeat = makeRequest([
    '--provider',
    'brave,tinyfish',
    '--search',
    'release',
    '--include_domains',
    'nodejs.org',
    '--include_domains',
    'python.org',
  ]);
  assert.deepEqual(reqRepeat.common.domains.include, ['nodejs.org', 'python.org']);

  // Mixing JSON array and repeat fails
  assert.throws(
    () =>
      makeRequest([
        '--provider',
        'exa',
        '--search',
        'release',
        '--include_domains',
        '["nodejs.org"]',
        '--include_domains',
        'python.org',
      ]),
    PreflightError,
  );

  // Brave <= 400 vs > 400
  const braveDesc = getWebProvider('brave');
  const shortPlan = braveDesc.web.plan(reqRepeat.common, braveDesc.web.decode([]), 1);
  assert.equal(shortPlan.ready, true);
  assert.equal(shortPlan.plan.params.q, 'release (site:nodejs.org OR site:python.org)');

  const longQuery = 'a'.repeat(390);
  const longReq = makeRequest([
    '--provider',
    'brave',
    '--search',
    longQuery,
    '--include_domains',
    'nodejs.org',
  ]);
  const longPlan = braveDesc.web.plan(longReq.common, braveDesc.web.decode([]), 1);
  assert.equal(longPlan.ready, true);
  assert.equal(longPlan.plan.params.q, longQuery);
});

test('D5: 3-state unified response v2 (ok / failed / skipped) and secret-safe HTTP error handling', async () => {
  const cfg = configFrom({
    PLATYPUS_EXA_API_KEY: 'sk-super-secret-exa-1234567890',
    PLATYPUS_TAVILY_API_KEY: 'tvly-super-secret-tavily-1234567890',
    // brave intentionally unconfigured
  });

  const req = makeRequest(['--provider', 'exa,tavily,brave', '--search', 'typescript'], cfg);
  let calls = 0;
  const mockFetch: typeof fetch = async (input) => {
    calls++;
    const url = String(input);
    if (url.includes('exa.ai')) {
      return jsonResponse({ results: [] }, 200);
    }
    if (url.includes('tavily.com')) {
      return new Response('secret leak tvly-super-secret-tavily-1234567890', {
        status: 401,
        headers: { 'x-request-id': 'req-tav-401' },
      });
    }
    throw new Error(`unexpected fetch: ${url}`);
  };

  const res: UnifiedResponseDTO = await searchService.search(req, cfg, mockFetch);
  assert.equal(calls, 2); // brave skipped without network call
  assert.equal(res.schema_version, 2);
  assert.equal(res.mode, 'fusion');
  assert.equal(res.ok, true);
  assert.deepEqual(res.successful_providers, ['exa']);
  assert.equal(res.failures.length, 1);
  assert.equal(res.failures[0]?.provider, 'tavily');
  assert.equal(res.failures[0]?.kind, 'http_error');
  assert.equal(res.failures[0]?.http_status, 401);
  assert.equal(res.failures[0]?.reason, 'HTTP 401; request_id=req-tav-401');
  assert.equal(JSON.stringify(res).includes('tvly-super-secret'), false);
  assert.deepEqual(res.skipped, [{ provider: 'brave', reason: 'not_configured' }]);
  assert.equal(res.ai.status, 'disabled');
  assert.equal(res.ai_error_log, null);
  assert.equal('used_provider' in res, false);
});

test('all with no API keys skips 11 A/B providers and runs 3 free C-tier providers', async () => {
  const emptyCfg = configFrom({});
  const req = makeRequest(['--provider', 'all', '--search', 'hello'], emptyCfg);
  const calledUrls: string[] = [];
  const mockFetch: typeof fetch = async (input) => {
    const url = String(input);
    calledUrls.push(url);
    if (url.includes('mcp.parallel.ai')) {
      const payload = JSON.stringify({
        results: [
          { url: 'https://example.org/p', title: 'Parallel Free', excerpts: ['Excerpt P'] },
        ],
      });
      return new Response(
        `event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: payload }] } })}\n\n`,
        { status: 200, headers: { 'content-type': 'text/event-stream' } },
      );
    }
    if (url.includes('bing.com')) {
      return new Response(
        '<ol id="b_results"><li class="b_algo"><h2><a href="https://example.org/b">Bing Title</a></h2><div class="b_caption"><p>Bing snippet</p></div></li></ol>',
        { status: 200, headers: { 'content-type': 'text/html' } },
      );
    }
    return new Response(
      '<script type="application/json" id="s-data-ss_text_1">{"data":{"initialData":{"titleProps":{"content":"Quark Title","dest_url":"https://example.org/q"},"summaryProps":{"content":"Quark snippet"},"sourceProps":{"time":1766707200}}}}</script>',
      { status: 200, headers: { 'content-type': 'text/html' } },
    );
  };
  const res = await searchService.search(req, emptyCfg, mockFetch);
  assert.equal(calledUrls.length, 3);
  assert.equal(res.ok, true);
  assert.deepEqual(res.successful_providers, ['parallel_free', 'bing_web', 'quark']);
  assert.equal(res.failures.length, 0);
  assert.equal(res.skipped.length, 11);
  assert.ok(res.skipped.every((item) => item.reason === 'not_configured'));
  assert.equal(res.ai.status, 'disabled');

  // Named paid-only subset with no keys still sends 0 network requests
  let paidCalls = 0;
  const paidOnlyReq = makeRequest(
    ['--provider', 'exa,tavily,brave', '--search', 'hello'],
    emptyCfg,
  );
  const paidOnlyRes = await searchService.search(paidOnlyReq, emptyCfg, async () => {
    paidCalls++;
    return jsonResponse({});
  });
  assert.equal(paidCalls, 0);
  assert.equal(paidOnlyRes.ok, false);
  assert.equal(paidOnlyRes.skipped.length, 3);
});

test('RRF fusion, canonical URL dedup, and max_per_host accounting conservation', async () => {
  const cfg = allKeysConfig();
  const req = makeRequest(
    ['--provider', 'exa,tavily', '--search', 'rrf', '--limit', '5', '--max_per_host', '1'],
    cfg,
  );

  const mockFetch: typeof fetch = async (input) => {
    const url = String(input);
    if (url.includes('exa.ai')) {
      return jsonResponse({
        results: [
          { url: 'https://example.com/a?utm_source=x', title: 'Page A', highlights: ['Exa A'] },
          { url: 'https://example.com/a#section', title: 'Page A dup', highlights: ['Exa A dup'] },
        ],
      });
    }
    return jsonResponse({
      results: [
        { url: 'https://example.com/b', title: 'Page B', content: 'Tavily B' },
        { url: 'https://example.com/a', title: 'Page A', content: 'Tavily A' },
      ],
    });
  };

  const res = await searchService.search(req, cfg, mockFetch);
  assert.equal(res.ok, true);
  assert.equal(res.unique_candidates, 2);
  // /a has votes from exa (rank 1, coef 1.5 -> 1.5/61) + tavily (rank 2, coef 1.0 -> 1.0/62)
  // /b has vote from tavily (rank 1, coef 1.0 -> 1.0/61), blocked by max_per_host=1
  assert.equal(res.results.length, 1);
  assert.equal(res.results[0]?.url, 'example.com/a?utm_source=x');
  assert.deepEqual(res.results[0]?.providers, ['exa', 'tavily']);
  assert.deepEqual(res.results[0]?.source_ranks, { exa: 1, tavily: 2 });
  const expectedScore = 1.5 / 61 + 1.0 / 62;
  assert.ok(Math.abs((res.results[0]?.score ?? 0) - expectedScore) < 1e-12);

  // Conservation check: received = accepted + duplicates + filtered
  for (const id of ['exa', 'tavily'] as const) {
    const st = res.providers[id];
    assert.ok(st);
    assert.equal(st.received, st.accepted + st.duplicates + st.filtered);
    const sumDropped = Object.values(st.dropped_by_reason).reduce((a, b) => a + b, 0);
    assert.equal(st.filtered, sumDropped);
  }

  // Canonical URL strips scheme, preserves signed queries and hash routes
  assert.equal(
    canonicalUrl(new URL('https://cdn.example.com/f?utm_source=a&sig=xyz&b=1#/route')),
    'cdn.example.com/f?utm_source=a&sig=xyz&b=1#/route',
  );
  assert.equal(
    canonicalUrl(new URL('https://example.com/p?utm_medium=cpc&id=42#top')),
    'example.com/p?id=42',
  );
});

test('D6 + Task2 + F1/F2/F3: AI cleaning sends snippets only (no rank), validates strictly, redacts secrets, and survives log I/O failure', async () => {
  type MockMode =
    | 'ok'
    | 'ok_sse'
    | 'http400_leak'
    | 'http400_short_secret'
    | 'http200_error'
    | 'object_extra_field'
    | 'added_url'
    | 'truncated_url'
    | 'case_changed_url'
    | 'relative_md_link'
    | 'preserved_url'
    | 'wrong_count';
  let mode: MockMode = 'ok';
  let lastRequestBody = '';

  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
    });
    req.on('end', () => {
      lastRequestBody = body;
      if (mode === 'http400_leak') {
        res.writeHead(400, { 'content-type': 'application/json' });
        res.end(
          JSON.stringify({
            error: {
              code: 'bad_req_400',
              message: 'upstream boom with sk-ai-secret-9999999999',
              api_key: 'other-secret-placeholder-xyz',
              other_provider: 'exa-secret-placeholder-abc',
            },
          }),
        );
        return;
      }
      if (mode === 'http400_short_secret') {
        res.writeHead(400, { 'content-type': 'application/json' });
        res.end(
          JSON.stringify({
            error: {
              code: 'short_err',
              message: 'short key q7z and ED leaked here',
            },
          }),
        );
        return;
      }
      if (mode === 'http200_error') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(
          JSON.stringify({
            error: {
              message: 'quota exceeded',
              code: 'rate_limit_429',
              type: 'billing_error',
            },
          }),
        );
        return;
      }
      if (mode === 'ok_sse') {
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        res.write(
          `data: ${JSON.stringify({
            choices: [{ index: 0, delta: { role: 'assistant', content: '["Clean A",' } }],
          })}\n\n`,
        );
        res.write(
          `data: ${JSON.stringify({
            choices: [{ index: 0, delta: { content: '"Clean C"]' }, finish_reason: 'stop' }],
          })}\n\n`,
        );
        res.write('data: [DONE]\n\n');
        res.end();
        return;
      }
      let content: unknown;
      if (mode === 'ok') {
        content = ['Clean A', 'Clean C'];
      } else if (mode === 'object_extra_field') {
        content = [
          { rank: 1, cleaned_snippet: 'Clean A', extra: true },
          { rank: 3, cleaned_snippet: 'Clean C' },
        ];
      } else if (mode === 'added_url') {
        content = ['Clean A https://injected.example.com/evil', 'Clean C'];
      } else if (mode === 'truncated_url') {
        content = ['See https://site.test/CaseSensitive', 'Clean C'];
      } else if (mode === 'case_changed_url') {
        content = ['See https://site.test/casesensitive/path', 'Clean C'];
      } else if (mode === 'relative_md_link') {
        content = ['See [download](path)', 'Clean C'];
      } else if (mode === 'preserved_url') {
        content = ['See https://SITE.TEST/CaseSensitive/path', 'Clean C'];
      } else {
        content = ['Only one'];
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          choices: [
            {
              index: 0,
              message: { role: 'assistant', content: JSON.stringify(content) },
              finish_reason: 'stop',
            },
          ],
        }),
      );
    });
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  const aiCfg = allKeysConfig({
    PLATYPUS_EXA_API_KEY: 'exa-secret-placeholder-abc',
    PLATYPUS_AI_FORMAT: 'openai',
    PLATYPUS_AI_API_KEY: 'sk-ai-secret-9999999999',
    PLATYPUS_AI_MODEL: 'mock-cleaner',
    PLATYPUS_AI_BASE_URL: `http://127.0.0.1:${port}/v1`,
    PLATYPUS_AI_TIMEOUT: '10',
  });

  const searchMockFetch: typeof fetch = async () =>
    jsonResponse({
      results: [
        { url: 'https://example.com/a', title: 'Title A', highlights: ['Raw noisy snippet A'] },
        { url: 'https://example.com/b', title: 'Title B', highlights: [] },
        { url: 'https://example.com/c', title: 'Title C', highlights: ['Raw noisy snippet C'] },
      ],
    });

  try {
    // 1. Success path: ONLY snippets JSON array sent (no query, no rank, no metadata) in both JSON and SSE
    mode = 'ok';
    const queryMarker = 'UNIQUE_QUERY_MARKER_98765';
    const reqOk = makeRequest(['--provider', 'exa', '--search', queryMarker], aiCfg, {
      aiEnabled: true,
    });
    const resOk = await searchService.search(reqOk, aiCfg, searchMockFetch);
    assert.equal(resOk.ok, true);
    assert.equal(resOk.ai.status, 'ok');
    assert.equal(resOk.ai.reason, null);
    assert.equal(resOk.ai_error_log, null);
    assert.equal(resOk.results[0]?.snippet, 'Raw noisy snippet A');
    assert.equal(resOk.results[0]?.cleaned_snippet, 'Clean A');
    assert.equal(resOk.results[1]?.snippet, null);
    assert.equal(resOk.results[1]?.cleaned_snippet, undefined);
    assert.equal(resOk.results[2]?.snippet, 'Raw noisy snippet C');
    assert.equal(resOk.results[2]?.cleaned_snippet, 'Clean C');

    const sentPayload = JSON.parse(lastRequestBody) as {
      messages: Array<{ role: string; content: string }>;
    };
    const systemMsg = sentPayload.messages.find((m) => m.role === 'system')?.content ?? '';
    const userMsg = sentPayload.messages.find((m) => m.role === 'user')?.content ?? '';
    assert.equal(systemMsg.includes(queryMarker), false);
    assert.equal(userMsg.includes(queryMarker), false);
    assert.equal(userMsg, JSON.stringify(['Raw noisy snippet A', 'Raw noisy snippet C']));

    // SSE streaming mode also sends ONLY snippets JSON array without query
    mode = 'ok_sse';
    const sseCfg = allKeysConfig({
      PLATYPUS_EXA_API_KEY: 'exa-secret-placeholder-abc',
      PLATYPUS_AI_FORMAT: 'openai',
      PLATYPUS_AI_API_KEY: 'sk-ai-secret-9999999999',
      PLATYPUS_AI_MODEL: 'mock-cleaner',
      PLATYPUS_AI_BASE_URL: `http://127.0.0.1:${port}/v1`,
      PLATYPUS_AI_TIMEOUT: '10',
      PLATYPUS_AI_STREAMBLE: 'true',
    });
    const resSse = await searchService.search(reqOk, sseCfg, searchMockFetch);
    assert.equal(resSse.ok, true);
    assert.equal(resSse.ai.status, 'ok');
    assert.equal(resSse.results[0]?.cleaned_snippet, 'Clean A');
    const ssePayload = JSON.parse(lastRequestBody) as {
      messages: Array<{ role: string; content: string }>;
    };
    assert.equal(
      ssePayload.messages.find((m) => m.role === 'user')?.content,
      JSON.stringify(['Raw noisy snippet A', 'Raw noisy snippet C']),
    );
    assert.equal(lastRequestBody.includes(queryMarker), false);

    // 1b. F2: Short (2-3 char) configured secrets are redacted without corrupting [REDACTED]
    mode = 'http400_short_secret';
    const shortSecretCfg = allKeysConfig({
      PLATYPUS_EXA_API_KEY: 'q7z',
      PLATYPUS_TAVILY_API_KEY: 'ED',
      PLATYPUS_AI_FORMAT: 'openai',
      PLATYPUS_AI_API_KEY: 'k9m2',
      PLATYPUS_AI_MODEL: 'mock-cleaner',
      PLATYPUS_AI_BASE_URL: `http://127.0.0.1:${port}/v1`,
      PLATYPUS_AI_TIMEOUT: '10',
    });
    const resShortLeak = await searchService.search(reqOk, shortSecretCfg, searchMockFetch);
    assert.equal(resShortLeak.ai.status, 'failed');
    assert.ok(resShortLeak.ai_error_log);
    const shortLeakLog = await readFile(resShortLeak.ai_error_log, 'utf8');
    assert.equal(shortLeakLog.includes('q7z'), false);
    assert.equal(shortLeakLog.includes(' and ED '), false);
    assert.equal(shortLeakLog.includes('[REDACTED]'), true);
    assert.equal(shortLeakLog.includes('[R[REDACTED]'), false);
    await rm(resShortLeak.ai_error_log, { force: true });

    // 1c. F3: URL link target checks reject truncated URL, case-changed path, and relative markdown links
    const urlMockFetch: typeof fetch = async () =>
      jsonResponse({
        results: [
          {
            url: 'https://example.com/a',
            title: 'Title A',
            highlights: ['See https://site.test/CaseSensitive/path for full details'],
          },
          { url: 'https://example.com/c', title: 'Title C', highlights: ['Raw noisy snippet C'] },
        ],
      });
    for (const badUrlMode of ['truncated_url', 'case_changed_url', 'relative_md_link'] as const) {
      mode = badUrlMode;
      const resBadUrl = await searchService.search(reqOk, aiCfg, urlMockFetch);
      assert.equal(resBadUrl.ok, true);
      assert.equal(resBadUrl.ai.status, 'failed');
      assert.equal(resBadUrl.ai.reason, 'ai_invalid_output');
      assert.equal(resBadUrl.results[0]?.cleaned_snippet, undefined);
      assert.ok(resBadUrl.ai_error_log);
      await rm(resBadUrl.ai_error_log, { force: true });
    }
    mode = 'preserved_url';
    const resPreservedUrl = await searchService.search(reqOk, aiCfg, urlMockFetch);
    assert.equal(resPreservedUrl.ok, true);
    assert.equal(resPreservedUrl.ai.status, 'ok');
    assert.equal(
      resPreservedUrl.results[0]?.cleaned_snippet,
      'See https://SITE.TEST/CaseSensitive/path',
    );

    // 2. F2: HTTP 400 with AI key, other provider key, and JSON "api_key" field -> all redacted
    mode = 'http400_leak';
    const resLeak = await searchService.search(reqOk, aiCfg, searchMockFetch);
    assert.equal(resLeak.ok, true);
    assert.equal(resLeak.ai.status, 'failed');
    assert.equal(resLeak.ai.reason, 'ai_upstream_http_error');
    assert.ok(resLeak.ai_error_log);
    const leakLog = await readFile(resLeak.ai_error_log, 'utf8');
    assert.match(leakLog, /^\d{4}-\d{2}-\d{2}T.+ : ai-clean\(mock-cleaner\) : .+$/mu);
    assert.equal(leakLog.includes('sk-ai-secret-9999999999'), false);
    assert.equal(leakLog.includes('other-secret-placeholder-xyz'), false);
    assert.equal(leakLog.includes('exa-secret-placeholder-abc'), false);
    assert.equal(leakLog.includes('bad_req_400'), true);
    await rm(resLeak.ai_error_log, { force: true });

    // 3. F3: HTTP 200 carrying structured error object preserves code/type
    mode = 'http200_error';
    const res200Err = await searchService.search(reqOk, aiCfg, searchMockFetch);
    assert.equal(res200Err.ai.status, 'failed');
    assert.equal(res200Err.ai.reason, 'ai_upstream_error');
    assert.ok(res200Err.ai_error_log);
    const err200Log = await readFile(res200Err.ai_error_log, 'utf8');
    assert.equal(err200Log.includes('rate_limit_429'), true);
    assert.equal(err200Log.includes('billing_error'), true);
    await rm(res200Err.ai_error_log, { force: true });

    // 4. F3: Reject objects / extra fields, newly added URLs, and count mismatch
    for (const invalidMode of ['object_extra_field', 'added_url', 'wrong_count'] as const) {
      mode = invalidMode;
      const resInv = await searchService.search(reqOk, aiCfg, searchMockFetch);
      assert.equal(resInv.ok, true);
      assert.equal(resInv.ai.status, 'failed');
      assert.equal(resInv.ai.reason, 'ai_invalid_output');
      assert.equal(resInv.results[0]?.cleaned_snippet, undefined);
      assert.ok(resInv.ai_error_log);
      await rm(resInv.ai_error_log, { force: true });
    }

    // 5. F3: Invalid --ai-timeout 0 classifies as ai_config_error, NOT ai_timeout
    const reqBadTimeout = makeRequest(['--provider', 'exa', '--search', 'clean'], aiCfg, {
      aiEnabled: true,
      aiTimeoutRaw: '0',
    });
    const resBadTimeout = await searchService.search(reqBadTimeout, aiCfg, searchMockFetch);
    assert.equal(resBadTimeout.ok, true);
    assert.equal(resBadTimeout.ai.status, 'failed');
    assert.equal(resBadTimeout.ai.reason, 'ai_config_error');
    if (resBadTimeout.ai_error_log) await rm(resBadTimeout.ai_error_log, { force: true });

    // 6. F1: Unwritable TMPDIR (regular file -> ENOTDIR) must NOT lose search results
    const tmpSandbox = await mkdtemp(join(tmpdir(), 'platypus-f1-'));
    const blockingFile = join(tmpSandbox, 'not-a-dir');
    await writeFile(blockingFile, 'block', 'utf8');
    const prevTmp = process.env.TMPDIR;
    process.env.TMPDIR = blockingFile;
    try {
      mode = 'http400_leak';
      const resNoLog = await searchService.search(reqOk, aiCfg, searchMockFetch);
      assert.equal(resNoLog.ok, true);
      assert.equal(resNoLog.results.length, 3);
      assert.equal(resNoLog.results[0]?.snippet, 'Raw noisy snippet A');
      assert.equal(resNoLog.ai.status, 'failed');
      assert.equal(resNoLog.ai_error_log, null);
    } finally {
      if (prevTmp === undefined) Reflect.deleteProperty(process.env, 'TMPDIR');
      else process.env.TMPDIR = prevTmp;
      await rm(tmpSandbox, { recursive: true, force: true });
    }
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('F2 + F4 + F5 + F6: request_id redaction, cross-field/date validation, invalid base URL request_error, Exa deep/userLocation, and immutable stats', async () => {
  // F2: X-Request-ID containing a configured API key must not leak into failure reason
  const secretKey = 'exa-secret-reqid-placeholder';
  const cfgLeak = configFrom({ PLATYPUS_EXA_API_KEY: secretKey });
  const reqLeak = makeRequest(['--provider', 'exa', '--search', 'test'], cfgLeak);
  const resLeak = await searchService.search(
    reqLeak,
    cfgLeak,
    async () => new Response('denied', { status: 403, headers: { 'X-Request-ID': secretKey } }),
  );
  assert.equal(resLeak.ok, false);
  assert.equal(resLeak.failures[0]?.reason, 'HTTP 403');
  assert.equal(JSON.stringify(resLeak).includes(secretKey), false);

  // F2: Short (3-char) configured secret in X-Request-ID header must also be redacted
  const shortSecret = 'q7z';
  const cfgShort = configFrom({ PLATYPUS_EXA_API_KEY: shortSecret });
  const reqShort = makeRequest(['--provider', 'exa', '--search', 'test'], cfgShort);
  const resShort = await searchService.search(
    reqShort,
    cfgShort,
    async () => new Response('denied', { status: 403, headers: { 'X-Request-ID': 'req-q7z-1' } }),
  );
  assert.equal(resShort.ok, false);
  assert.equal(resShort.failures[0]?.reason, 'HTTP 403');
  assert.equal(resShort.providers.exa?.reason, 'HTTP 403');
  assert.equal(JSON.stringify(resShort).includes(shortSecret), false);

  // F4 / D4: Exa supports --type deep in single mode, but rejects dedicated params in multi-provider mode
  const exaDeepReq = makeRequest([
    '--provider',
    'exa',
    '--search',
    'deep test',
    '--type',
    'deep',
    '--userLocation',
    'US',
    '--category',
    'people',
  ]);
  const exaDesc = getWebProvider('exa');
  const exaExtra = exaDesc.web.decode(exaDeepReq.extension ?? []);
  const exaPlan = exaDesc.web.plan(exaDeepReq.common, exaExtra, 1);
  assert.equal(exaPlan.ready, true);
  assert.equal(exaPlan.plan.params.type, 'deep');
  assert.equal(exaPlan.plan.params.userLocation, 'US');
  assert.equal(exaPlan.plan.params.category, 'people');

  assert.throws(
    () => makeRequest(['--provider', 'exa,tavily', '--search', 'deep multi', '--type', 'deep']),
    PreflightError,
  );

  // F6 type-level check: provider-bound E & P reject cross-provider extra and plan (including structurally similar Tavily vs Perplexity)
  const tavilyDesc = getWebProvider('tavily');
  const perplexityDesc = getWebProvider('perplexity');
  const tavilyExtra = tavilyDesc.web.decode([]);
  const tavilyPlanRes = tavilyDesc.web.plan(exaDeepReq.common, tavilyExtra, 1);
  assert.equal(tavilyPlanRes.ready, true);
  const _typeCheckCrossParams = (ctx: Parameters<typeof exaDesc.web.buildRequest>[1]) => {
    // @ts-expect-error Tavily plan must not be assignable to Exa buildRequest
    const _a = exaDesc.web.buildRequest(tavilyPlanRes.plan, ctx);
    // @ts-expect-error Tavily plan must not be assignable to structurally similar Perplexity buildRequest
    const _b = perplexityDesc.web.buildRequest(tavilyPlanRes.plan, ctx);
    // @ts-expect-error Tavily decoded extra must not be assignable to Exa plan
    const _c = exaDesc.web.plan(exaDeepReq.common, tavilyExtra, 1);
    // @ts-expect-error Tavily decoded extra must not be assignable to Perplexity plan
    const _d = perplexityDesc.web.plan(exaDeepReq.common, tavilyExtra, 1);
    // @ts-expect-error mergeProviderParams must reject cross-provider extra without union inference
    const _e = mergeProviderParams('exa', exaDesc.options, {}, {}, tavilyExtra);
    // @ts-expect-error mergeProviderParams must reject explicit union widening with single-provider extra
    const _f = mergeProviderParams<'exa' | 'tavily'>('exa', exaDesc.options, {}, {}, tavilyExtra);
    return [_a, _b, _c, _d, _e, _f];
  };
  assert.equal(typeof _typeCheckCrossParams, 'function');

  // F5: Tavily days requires topic=news
  const badTavilyDays = makeRequest([
    '--provider',
    'tavily',
    '--search',
    'news',
    '--topic',
    'general',
    '--days',
    '3',
  ]);
  assert.throws(() => prepareBatch(badTavilyDays, allKeysConfig()), PreflightError);

  // F5: Perplexity last_updated_after_filter rejects invalid calendar date even when unconfigured
  const badPplxDate = makeRequest(
    ['--provider', 'perplexity', '--search', 'date', '--last_updated_after_filter', '02/31/2024'],
    configFrom({}),
  );
  assert.throws(() => prepareBatch(badPplxDate, configFrom({})), PreflightError);

  // F5: Invalid base URL for Exa, Tavily, Brave classifies as request_error with http_status=null and 0 fetches
  const badBaseCfg = allKeysConfig({
    PLATYPUS_EXA_BASE_URL: 'not a valid url',
    PLATYPUS_TAVILY_BASE_URL: 'ftp://invalid.example.com',
    PLATYPUS_BRAVE_BASE_URL: '://bad',
  });
  const badBaseReq = makeRequest(['--provider', 'exa,tavily,brave', '--search', 'url'], badBaseCfg);
  let fetchCount = 0;
  const badBaseRes = await searchService.search(badBaseReq, badBaseCfg, async () => {
    fetchCount++;
    return jsonResponse({ results: [] });
  });
  assert.equal(fetchCount, 0);
  assert.equal(badBaseRes.failures.length, 3);
  for (const f of badBaseRes.failures) {
    assert.equal(f.kind, 'request_error');
    assert.equal(f.http_status, null);
  }

  // F6: Provider stats snapshot (including time object) is deeply frozen/immutable
  const okRes = await searchService.search(
    makeRequest(['--provider', 'exa', '--search', 'immut', '--between', '2024-10-29,2024-10-29']),
    allKeysConfig(),
    async () => jsonResponse({ results: [{ url: 'https://example.com/1', title: 'T1' }] }),
  );
  assert.equal(Object.isFrozen(okRes.providers.exa), true);
  assert.equal(Object.isFrozen(okRes.providers.exa?.dropped_by_reason), true);
  assert.equal(typeof okRes.providers.exa?.time, 'object');
  assert.equal(Object.isFrozen(okRes.providers.exa?.time), true);
  assert.throws(() => {
    (okRes.providers.exa?.time as Record<string, string>).startPublishedDate = 'mutated';
  }, TypeError);
});

test('Refactor3: F2 field-name overlap & model label redaction, F3 comma/paren/ref links', async () => {
  type R3Mode =
    | 'http400_field_overlap'
    | 'http200_field_overlap'
    | 'http200_model_label'
    | 'comma_after'
    | 'comma_before'
    | 'comma_same'
    | 'paren_title_link'
    | 'ref_style_link';
  let mode: R3Mode = 'http400_field_overlap';

  const server = createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      if (mode === 'http400_field_overlap') {
        res.writeHead(400, { 'content-type': 'application/json' });
        res.end(
          JSON.stringify({
            error: {
              message: 'auth failed',
              api_key: 'indep-random-api-val-7711',
              token: 'indep-random-tok-val-8822',
            },
          }),
        );
        return;
      }
      if (mode === 'http200_field_overlap') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(
          JSON.stringify({
            error: {
              code: 'invalid_auth',
              api_key: 'indep-random-api-val-7711',
              token: 'indep-random-tok-val-8822',
            },
          }),
        );
        return;
      }
      if (mode === 'http200_model_label') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: { code: 'bad_model', message: 'model error' } }));
        return;
      }
      let content: string[];
      if (mode === 'comma_after') {
        content = ['See https://site.test/t?tags=a,c', 'Clean C'];
      } else if (mode === 'comma_before') {
        content = ['See https://site.test/t?tags=x,b', 'Clean C'];
      } else if (mode === 'comma_same') {
        content = ['See https://site.test/t?tags=a,b', 'Clean C'];
      } else if (mode === 'paren_title_link') {
        content = ['[下载](/new (标题))', 'Clean C'];
      } else {
        content = ['[下载][doc]\n\n[doc]: /new', 'Clean C'];
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          choices: [
            {
              index: 0,
              message: { role: 'assistant', content: JSON.stringify(content) },
              finish_reason: 'stop',
            },
          ],
        }),
      );
    });
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;

  const snippetFetch: typeof fetch = async () =>
    jsonResponse({
      results: [
        {
          url: 'https://example.com/a',
          title: 'Title A',
          highlights: ['See https://site.test/t?tags=a,b for tag details and full info'],
        },
        { url: 'https://example.com/c', title: 'Title C', highlights: ['Raw noisy snippet C'] },
      ],
    });

  try {
    // F2-a: 2-char and 1-char secrets overlapping sensitive field names ("pi" in api_key, "k" in token/api_key)
    const overlapCfg = allKeysConfig({
      PLATYPUS_BRAVE_API_KEY: 'pi',
      PLATYPUS_YOU_API_KEY: 'k',
      PLATYPUS_TAVILY_API_KEY: 'ED',
      PLATYPUS_AI_FORMAT: 'openai',
      PLATYPUS_AI_API_KEY: 'ai-key-r3-placeholder',
      PLATYPUS_AI_MODEL: 'mock-cleaner',
      PLATYPUS_AI_BASE_URL: `http://127.0.0.1:${port}/v1`,
      PLATYPUS_AI_TIMEOUT: '10',
    });
    const reqOverlap = makeRequest(['--provider', 'exa', '--search', 'overlap'], overlapCfg, {
      aiEnabled: true,
    });
    for (const errMode of ['http400_field_overlap', 'http200_field_overlap'] as const) {
      mode = errMode;
      const resErr = await searchService.search(reqOverlap, overlapCfg, snippetFetch);
      assert.equal(resErr.ai.status, 'failed');
      assert.ok(resErr.ai_error_log);
      const logLine = await readFile(resErr.ai_error_log, 'utf8');
      assert.equal(logLine.includes('indep-random-api-val-7711'), false);
      assert.equal(logLine.includes('indep-random-tok-val-8822'), false);
      assert.equal(logLine.includes('[REDACTED]'), true);
      assert.equal(logLine.includes('[R[REDACTED]'), false);
      await rm(resErr.ai_error_log, { force: true });
    }

    // F2-b: Model label containing a configured long secret is redacted in the full log line
    mode = 'http200_model_label';
    const longSecret = 'exa-long-secret-model-leak-998877';
    const modelLeakCfg = allKeysConfig({
      PLATYPUS_EXA_API_KEY: longSecret,
      PLATYPUS_AI_FORMAT: 'openai',
      PLATYPUS_AI_API_KEY: 'ai-key-r3-placeholder',
      PLATYPUS_AI_MODEL: `custom-${longSecret}-v1`,
      PLATYPUS_AI_BASE_URL: `http://127.0.0.1:${port}/v1`,
      PLATYPUS_AI_TIMEOUT: '10',
    });
    const reqModelLeak = makeRequest(['--provider', 'exa', '--search', 'model'], modelLeakCfg, {
      aiEnabled: true,
    });
    const resModelLeak = await searchService.search(reqModelLeak, modelLeakCfg, snippetFetch);
    assert.equal(resModelLeak.ai.status, 'failed');
    assert.ok(resModelLeak.ai_error_log);
    const modelLogLine = await readFile(resModelLeak.ai_error_log, 'utf8');
    assert.equal(modelLogLine.includes(longSecret), false);
    assert.match(modelLogLine, /ai-clean\(custom-\[REDACTED\]-v1\)/u);
    await rm(resModelLeak.ai_error_log, { force: true });

    // F3: Comma-separated query params, parenthesized title links, and reference-style links
    const aiCfg = allKeysConfig({
      PLATYPUS_AI_FORMAT: 'openai',
      PLATYPUS_AI_API_KEY: 'ai-key-r3-placeholder',
      PLATYPUS_AI_MODEL: 'mock-cleaner',
      PLATYPUS_AI_BASE_URL: `http://127.0.0.1:${port}/v1`,
      PLATYPUS_AI_TIMEOUT: '10',
    });
    const reqLinks = makeRequest(['--provider', 'exa', '--search', 'links'], aiCfg, {
      aiEnabled: true,
    });
    for (const badMode of [
      'comma_after',
      'comma_before',
      'paren_title_link',
      'ref_style_link',
    ] as const) {
      mode = badMode;
      const resBad = await searchService.search(reqLinks, aiCfg, snippetFetch);
      assert.equal(resBad.ok, true);
      assert.equal(resBad.ai.status, 'failed');
      assert.equal(resBad.ai.reason, 'ai_invalid_output');
      assert.equal(resBad.results[0]?.cleaned_snippet, undefined);
      assert.ok(resBad.ai_error_log);
      await rm(resBad.ai_error_log, { force: true });
    }
    mode = 'comma_same';
    const resGood = await searchService.search(reqLinks, aiCfg, snippetFetch);
    assert.equal(resGood.ok, true);
    assert.equal(resGood.ai.status, 'ok');
    assert.equal(resGood.results[0]?.cleaned_snippet, 'See https://site.test/t?tags=a,b');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('Refactor4: F2 embedded JSON error redaction (HTTP 400 & 200), F3 balanced-paren URLs (JSON & SSE)', async () => {
  type R4Case =
    | 'http400_obj'
    | 'http400_str'
    | 'http200_obj'
    | 'http200_str'
    | 'paren_bare_keep'
    | 'paren_bare_mod_inside'
    | 'paren_bare_truncate'
    | 'paren_bare_mod_prefix'
    | 'paren_md_keep'
    | 'paren_md_mod_after'
    | 'paren_md_mod_prefix';

  let currentCase: R4Case = 'http400_obj';
  let useSse = false;
  let indepApiKey = 'indep-r4-api-1111';
  let indepToken = 'indep-r4-tok-2222';
  const configuredControl = 'cfg-r4-control-9999';

  const server = createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      if (
        currentCase === 'http400_obj' ||
        currentCase === 'http400_str' ||
        currentCase === 'http200_obj' ||
        currentCase === 'http200_str'
      ) {
        const sensitivePayload = {
          api_key: indepApiKey,
          token: indepToken,
          detail: 'upstream_diag_ok',
        };
        const statusCode = currentCase.startsWith('http400') ? 400 : 200;
        const message = currentCase.endsWith('_str')
          ? JSON.stringify(sensitivePayload)
          : sensitivePayload;
        res.writeHead(statusCode, { 'content-type': 'application/json' });
        res.end(
          JSON.stringify({
            error: {
              type: 'invalid_request_error',
              code: 'bad_upstream_payload',
              control: configuredControl,
              message,
            },
          }),
        );
        return;
      }

      const contentMap: Record<
        Exclude<R4Case, 'http400_obj' | 'http400_str' | 'http200_obj' | 'http200_str'>,
        string[]
      > = {
        paren_bare_keep: ['See https://site.test/wiki/Foo_(Bar)', 'Clean C'],
        paren_bare_mod_inside: ['See https://site.test/wiki/Foo_(Baz)', 'Clean C'],
        paren_bare_truncate: ['See https://site.test/wiki/Foo_', 'Clean C'],
        paren_bare_mod_prefix: ['See https://site.test/wiki/Foo2_(Baz)', 'Clean C'],
        paren_md_keep: ['[源](/wiki/Foo_(Bar)/v1)', 'Clean C'],
        paren_md_mod_after: ['[源](/wiki/Foo_(Bar)/v2)', 'Clean C'],
        paren_md_mod_prefix: ['[源](/wiki/Foo2_(Bar)/v2)', 'Clean C'],
      };
      const payload = JSON.stringify(contentMap[currentCase]);
      if (useSse) {
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        const chunk1 = JSON.stringify({
          choices: [{ index: 0, delta: { role: 'assistant', content: payload.slice(0, 12) } }],
        });
        const chunk2 = JSON.stringify({
          choices: [{ index: 0, delta: { content: payload.slice(12) }, finish_reason: 'stop' }],
        });
        res.end(`data: ${chunk1}\n\ndata: ${chunk2}\n\ndata: [DONE]\n\n`);
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          choices: [
            { index: 0, message: { role: 'assistant', content: payload }, finish_reason: 'stop' },
          ],
        }),
      );
    });
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;

  const bareSnippetFetch: typeof fetch = async () =>
    jsonResponse({
      results: [
        {
          url: 'https://example.com/a',
          title: 'Title A',
          highlights: ['See https://site.test/wiki/Foo_(Bar) for detailed reference notes'],
        },
        { url: 'https://example.com/c', title: 'Title C', highlights: ['Raw noisy snippet C'] },
      ],
    });

  const mdSnippetFetch: typeof fetch = async () =>
    jsonResponse({
      results: [
        {
          url: 'https://example.com/a',
          title: 'Title A',
          highlights: ['[源](/wiki/Foo_(Bar)/v1) 附带较长背景说明文字'],
        },
        { url: 'https://example.com/c', title: 'Title C', highlights: ['Raw noisy snippet C'] },
      ],
    });

  try {
    // F2: HTTP 400 and HTTP 200 business error, both direct object and JSON.stringify embedded string
    const errCfg = allKeysConfig({
      PLATYPUS_BRAVE_API_KEY: configuredControl,
      PLATYPUS_AI_FORMAT: 'openai',
      PLATYPUS_AI_API_KEY: 'ai-key-r4-placeholder',
      PLATYPUS_AI_MODEL: 'mock-cleaner',
      PLATYPUS_AI_BASE_URL: `http://127.0.0.1:${port}/v1`,
      PLATYPUS_AI_TIMEOUT: '10',
    });
    const reqErr = makeRequest(['--provider', 'exa', '--search', 'f2-r4'], errCfg, {
      aiEnabled: true,
    });
    for (const [errCase, expectedReason] of [
      ['http400_obj', 'ai_upstream_http_error'],
      ['http400_str', 'ai_upstream_http_error'],
      ['http200_obj', 'ai_upstream_error'],
      ['http200_str', 'ai_upstream_error'],
    ] as const) {
      indepApiKey = `indep-api-${errCase}-rand77`;
      indepToken = `indep-tok-${errCase}-rand88`;
      currentCase = errCase;
      useSse = false;
      const resErr = await searchService.search(reqErr, errCfg, bareSnippetFetch);
      assert.equal(resErr.ok, true);
      assert.equal(resErr.ai.status, 'failed');
      assert.equal(resErr.ai.reason, expectedReason);
      assert.ok(resErr.ai_error_log);
      const logLine = await readFile(resErr.ai_error_log, 'utf8');
      assert.equal(logLine.includes(indepApiKey), false);
      assert.equal(logLine.includes(indepToken), false);
      assert.equal(logLine.includes(configuredControl), false);
      assert.equal(logLine.includes('invalid_request_error'), true);
      assert.equal(logLine.includes('bad_upstream_payload'), true);
      assert.equal(logLine.includes('upstream_diag_ok'), true);
      await rm(resErr.ai_error_log, { force: true });
    }

    // F3: Balanced-paren bare URLs and inline Markdown links across both JSON and SSE
    for (const streamFlag of ['false', 'true'] as const) {
      useSse = streamFlag === 'true';
      const aiCfg = allKeysConfig({
        PLATYPUS_AI_FORMAT: 'openai',
        PLATYPUS_AI_API_KEY: 'ai-key-r4-placeholder',
        PLATYPUS_AI_MODEL: 'mock-cleaner',
        PLATYPUS_AI_BASE_URL: `http://127.0.0.1:${port}/v1`,
        PLATYPUS_AI_STREAMBLE: streamFlag,
        PLATYPUS_AI_TIMEOUT: '10',
      });
      const reqLinks = makeRequest(['--provider', 'exa', '--search', 'f3-r4'], aiCfg, {
        aiEnabled: true,
      });

      // Bare URL controls and tampered cases
      currentCase = 'paren_bare_keep';
      const resBareOk = await searchService.search(reqLinks, aiCfg, bareSnippetFetch);
      assert.equal(resBareOk.ai.status, 'ok');
      assert.equal(resBareOk.ai_error_log, null);
      assert.equal(resBareOk.results[0]?.cleaned_snippet, 'See https://site.test/wiki/Foo_(Bar)');

      for (const badBare of [
        'paren_bare_mod_inside',
        'paren_bare_truncate',
        'paren_bare_mod_prefix',
      ] as const) {
        currentCase = badBare;
        const resBad = await searchService.search(reqLinks, aiCfg, bareSnippetFetch);
        assert.equal(resBad.ok, true);
        assert.equal(resBad.ai.status, 'failed');
        assert.equal(resBad.ai.reason, 'ai_invalid_output');
        assert.equal(resBad.results[0]?.cleaned_snippet, undefined);
        assert.ok(resBad.ai_error_log);
        await rm(resBad.ai_error_log, { force: true });
      }

      // Markdown inline link with balanced parens controls and tampered cases
      currentCase = 'paren_md_keep';
      const resMdOk = await searchService.search(reqLinks, aiCfg, mdSnippetFetch);
      assert.equal(resMdOk.ai.status, 'ok');
      assert.equal(resMdOk.ai_error_log, null);
      assert.equal(resMdOk.results[0]?.cleaned_snippet, '[源](/wiki/Foo_(Bar)/v1)');

      for (const badMd of ['paren_md_mod_after', 'paren_md_mod_prefix'] as const) {
        currentCase = badMd;
        const resBad = await searchService.search(reqLinks, aiCfg, mdSnippetFetch);
        assert.equal(resBad.ok, true);
        assert.equal(resBad.ai.status, 'failed');
        assert.equal(resBad.ai.reason, 'ai_invalid_output');
        assert.equal(resBad.results[0]?.cleaned_snippet, undefined);
        assert.ok(resBad.ai_error_log);
        await rm(resBad.ai_error_log, { force: true });
      }
    }
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('Refactor5: F3 property tests for Markdown/URL link parser (report4 counterexamples + generated variants)', async () => {
  // 1. Report4 exact counterexamples: apostrophe bare/angle autolinks & multiline inline Markdown links
  const report4Pairs: readonly {
    label: string;
    original: string;
    valid: readonly string[];
    tampered: readonly string[];
  }[] = [
    {
      label: 'bare apostrophe URL',
      original: "See https://site.test/wiki/O'Brien for background notes.",
      valid: [
        "https://site.test/wiki/O'Brien",
        "See (https://site.test/wiki/O'Brien).",
        "见https://site.test/wiki/O'Brien，详情",
        "See <https://site.test/wiki/O'Brien>",
        'No links left after summary',
      ],
      tampered: [
        "See https://site.test/wiki/O'Neil",
        'See https://site.test/wiki/O',
        "See https://site.test/wiki/O'Brien's",
        "见https://site.test/wiki/O'Neil，详情",
      ],
    },
    {
      label: 'angle autolink apostrophe URL',
      original: "Ref <https://site.test/wiki/O'Brien> with extra context.",
      valid: ["<https://site.test/wiki/O'Brien>", "https://site.test/wiki/O'Brien"],
      tampered: [
        "<https://site.test/wiki/O'Neil>",
        '<https://site.test/wiki/O>',
        "<https://site.test/wiki/X'Brien>",
      ],
    },
    {
      label: 'multiline inline Markdown link',
      original: '[源](/wiki/Foo_(Bar)/v1) 附带较长背景说明文字',
      valid: [
        '[源](/wiki/Foo_(Bar)/v1)',
        '[源](\n/wiki/Foo_(Bar)/v1)',
        '[源](/wiki/Foo_(Bar)/v1\n"标题")',
        '[来\n源](/wiki/Foo_(Bar)/v1)',
        "[源](\r\n  /wiki/Foo_(Bar)/v1\r\n  '标题')",
        '[源](</wiki/Foo_(Bar)/v1>\n(说明))',
        '[源](/wiki/Foo_\\(Bar\\)/v1)',
      ],
      tampered: [
        '[源](\n/wiki/Foo_(Bar)/v2)',
        '[源](/wiki/Foo_(Bar)/v2\n"标题")',
        '[来\n源](/wiki/Foo_(Bar)/v2)',
        "[源](\r\n  /wiki/Foo_(Bar)/v2\r\n  '标题')",
        '[源](</wiki/Foo_(Bar)/v2>\n(说明))',
        '[源](/wiki/Foo_\\(Bar\\)/v2)',
        '![图](/wiki/Foo_(Bar)/v2)',
        '[a][r]\n\n[r]:\n  /wiki/Foo_(Bar)/v2',
        '<a href="/wiki/Foo_(Bar)/v2">源</a>',
      ],
    },
  ];

  for (const pair of report4Pairs) {
    for (const okText of pair.valid) {
      assert.equal(
        findNewlyAddedLink(pair.original, okText),
        undefined,
        `${pair.label} valid should pass: ${JSON.stringify(okText)}`,
      );
    }
    for (const badText of pair.tampered) {
      assert.ok(
        findNewlyAddedLink(pair.original, badText),
        `${pair.label} tampered must be rejected: ${JSON.stringify(badText)}`,
      );
    }
  }

  // 2. Property matrix: arbitrary URL shapes x Markdown/HTML/autolink wrappers x preserve vs tamper
  const baseTargets: readonly { orig: string; mutated: readonly string[] }[] = [
    {
      orig: "https://site.test/wiki/O'Brien",
      mutated: ["https://site.test/wiki/O'Neil", 'https://site.test/wiki/O'],
    },
    {
      orig: 'https://site.test/wiki/Foo_(Bar)/v1',
      mutated: [
        'https://site.test/wiki/Foo_(Baz)/v1',
        'https://site.test/wiki/Foo_(Bar)/v2',
        'https://site.test/wiki/Foo_',
      ],
    },
    {
      orig: 'https://site.test/a?x=1&reg=us&y=2#s1',
      mutated: ['https://site.test/a?x=1&reg=uk&y=2#s1', 'https://site.test/a?x=1&reg=us&y=3#s1'],
    },
    {
      orig: 'http://[::1]:8080/api/v1',
      mutated: ['http://[::1]:8080/api/v2', 'http://[::2]:8080/api/v1'],
    },
    {
      orig: '/wiki/Foo_(Bar)/v1',
      mutated: ['/wiki/Foo_(Bar)/v2', '/wiki/Foo_(Baz)/v1', '/wiki/Foo_'],
    },
  ];

  const wrappers: readonly {
    name: string;
    absoluteOnly?: boolean;
    wrap: (url: string) => string;
  }[] = [
    { name: 'bare', absoluteOnly: true, wrap: (u) => `See ${u} end` },
    { name: 'bare-paren', absoluteOnly: true, wrap: (u) => `See (${u}).` },
    { name: 'bare-cjk', absoluteOnly: true, wrap: (u) => `详见${u}，说明` },
    { name: 'bare-cjk-quote', absoluteOnly: true, wrap: (u) => `“${u}”` },
    { name: 'angle-autolink', absoluteOnly: true, wrap: (u) => `Ref <${u}> ok` },
    { name: 'inline', wrap: (u) => `[label](${u})` },
    { name: 'inline-nl-dest', wrap: (u) => `[label](\n  ${u}\n)` },
    { name: 'inline-nl-title', wrap: (u) => `[label](${u}\n"title")` },
    { name: 'inline-nl-label', wrap: (u) => `[la\nbel](${u})` },
    { name: 'inline-angle-dest', wrap: (u) => `[label](<${u}> 't')` },
    { name: 'image', wrap: (u) => `![alt](${u})` },
    { name: 'ref-link', wrap: (u) => `[label][r1]\n\n[r1]:\n  ${u}\n  "t"` },
    { name: 'unused-ref-def', wrap: (u) => `text\n\n[r1]: ${u}` },
    { name: 'blockquote-inline', wrap: (u) => `> [la\n> bel](${u})` },
    { name: 'list-inline', wrap: (u) => `- [label](${u})` },
    { name: 'table-inline', wrap: (u) => `| h |\n| --- |\n| [label](${u}) |` },
    { name: 'html-a', wrap: (u) => `<a href="${u}">link</a>` },
    { name: 'html-img-srcset', wrap: (u) => `<img srcset="${u} 2x">` },
    { name: 'html-div-bare', absoluteOnly: true, wrap: (u) => `<div>See ${u}</div>` },
    { name: 'codespan-bare', absoluteOnly: true, wrap: (u) => `code \`${u}\` end` },
  ];

  let checkedPairs = 0;
  for (const target of baseTargets) {
    const isAbsolute = /^[a-z][a-z0-9+.-]*:/iu.test(target.orig);
    const applicableWrappers = wrappers.filter((w) => !w.absoluteOnly || isAbsolute);
    for (const origWrap of applicableWrappers) {
      const origText = origWrap.wrap(target.orig);
      assert.ok(
        extractLinks(origText).includes(normalizeLinkTarget(target.orig)),
        `extractLinks must find ${target.orig} in ${origWrap.name}: ${JSON.stringify(origText)}`,
      );
      for (const cleanWrap of applicableWrappers) {
        // Property A: preserving exact target across any valid Markdown/HTML wrapper must pass
        const preserved = cleanWrap.wrap(target.orig);
        assert.equal(
          findNewlyAddedLink(origText, preserved),
          undefined,
          `preserve ${origWrap.name} -> ${cleanWrap.name} (${target.orig}) should pass`,
        );
        checkedPairs++;

        // Property B: mutating or truncating target under any wrapper must be rejected
        for (const mutated of target.mutated) {
          const tampered = cleanWrap.wrap(mutated);
          assert.ok(
            findNewlyAddedLink(origText, tampered),
            `tamper ${origWrap.name} -> ${cleanWrap.name} (${target.orig} -> ${mutated}) must fail`,
          );
          checkedPairs++;
        }
      }
    }
  }
  assert.ok(checkedPairs >= 1000, `expected broad property matrix, got ${checkedPairs}`);

  // 3. Edge cases: strict HTML entity decoding (don't corrupt &reg= in query) & CJK tail recursion
  assert.equal(
    normalizeLinkTarget('https://site.test/?a=1&reg=us&amp;y=2'),
    'https://site.test/?a=1&reg=us&y=2',
  );
  assert.ok(
    findNewlyAddedLink(
      "https://site.test/wiki/O'Brien，说明",
      "https://site.test/wiki/O'Brien，以及[新](/evil/v2)",
    ),
  );
  assert.ok(findNewlyAddedLink('看www.site.test/wiki/v1，详情', '看www.site.test/wiki/v2，详情'));
  assert.equal(
    findNewlyAddedLink('看www.site.test/wiki/v1，详情', 'www.site.test/wiki/v1'),
    undefined,
  );

  // 4. End-to-end JSON & SSE loopback check for all 14 report4 tampered cases + valid controls
  let responsePayload: string[] = [];
  let useSse = false;
  const server = createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      const payload = JSON.stringify(responsePayload);
      if (useSse) {
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        const mid = Math.max(1, Math.floor(payload.length / 2));
        const c1 = JSON.stringify({
          choices: [{ index: 0, delta: { role: 'assistant', content: payload.slice(0, mid) } }],
        });
        const c2 = JSON.stringify({
          choices: [{ index: 0, delta: { content: payload.slice(mid) }, finish_reason: 'stop' }],
        });
        res.end(`data: ${c1}\n\ndata: ${c2}\n\ndata: [DONE]\n\n`);
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          choices: [
            { index: 0, message: { role: 'assistant', content: payload }, finish_reason: 'stop' },
          ],
        }),
      );
    });
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  const makeFetch =
    (snippet: string): typeof fetch =>
    async () =>
      jsonResponse({
        results: [
          { url: 'https://example.com/a', title: 'Title A', highlights: [snippet] },
          { url: 'https://example.com/c', title: 'Title C', highlights: ['Raw noisy snippet C'] },
        ],
      });

  const e2eScenarios: readonly {
    original: string;
    valid: readonly string[];
    tampered: readonly string[];
  }[] = [
    {
      original: "https://site.test/wiki/O'Brien 附带较长背景说明文字用于确保输出更短",
      valid: ["https://site.test/wiki/O'Brien"],
      tampered: ["https://site.test/wiki/O'Neil", 'https://site.test/wiki/O'],
    },
    {
      original: "<https://site.test/wiki/O'Brien> 附带较长背景说明文字用于确保输出更短",
      valid: ["<https://site.test/wiki/O'Brien>"],
      tampered: ["<https://site.test/wiki/O'Neil>", '<https://site.test/wiki/O>'],
    },
    {
      original: '[源](/wiki/Foo_(Bar)/v1) 附带较长背景说明文字用于确保输出更短',
      valid: [
        '[源](\n/wiki/Foo_(Bar)/v1)',
        '[源](/wiki/Foo_(Bar)/v1\n"标题")',
        '[来\n源](/wiki/Foo_(Bar)/v1)',
      ],
      tampered: [
        '[源](\n/wiki/Foo_(Bar)/v2)',
        '[源](/wiki/Foo_(Bar)/v2\n"标题")',
        '[来\n源](/wiki/Foo_(Bar)/v2)',
      ],
    },
  ];

  try {
    for (const streamFlag of ['false', 'true'] as const) {
      useSse = streamFlag === 'true';
      const aiCfg = allKeysConfig({
        PLATYPUS_AI_FORMAT: 'openai',
        PLATYPUS_AI_API_KEY: 'ai-key-r5-placeholder',
        PLATYPUS_AI_MODEL: 'mock-cleaner',
        PLATYPUS_AI_BASE_URL: `http://127.0.0.1:${port}/v1`,
        PLATYPUS_AI_STREAMBLE: streamFlag,
        PLATYPUS_AI_TIMEOUT: '10',
      });
      const req = makeRequest(['--provider', 'exa', '--search', 'f3-r5'], aiCfg, {
        aiEnabled: true,
      });

      for (const sc of e2eScenarios) {
        const fetchImpl = makeFetch(sc.original);
        for (const validOut of sc.valid) {
          responsePayload = [validOut, 'Clean C'];
          const resOk = await searchService.search(req, aiCfg, fetchImpl);
          assert.equal(resOk.ai.status, 'ok');
          assert.equal(resOk.ai_error_log, null);
          assert.equal(resOk.results[0]?.cleaned_snippet, validOut);
        }
        for (const badOut of sc.tampered) {
          responsePayload = [badOut, 'Clean C'];
          const resBad = await searchService.search(req, aiCfg, fetchImpl);
          assert.equal(resBad.ok, true);
          assert.equal(resBad.ai.status, 'failed');
          assert.equal(resBad.ai.reason, 'ai_invalid_output');
          assert.equal(resBad.results[0]?.cleaned_snippet, undefined);
          assert.equal(resBad.results[1]?.cleaned_snippet, undefined);
          assert.ok(resBad.ai_error_log);
          await rm(resBad.ai_error_log, { force: true });
        }
      }
    }
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('Refactor6: F3 context-aware link resolution, srcset, equivalent URLs, and F2 log label boundary', async () => {
  // 1. Report5 exact counterexamples (7 tampered pairs + 1 equivalent pair + negative control)
  const report5Pairs: readonly {
    label: string;
    original: string;
    valid: readonly string[];
    tampered: readonly string[];
  }[] = [
    {
      label: 'explicit http://www vs relative www.',
      original: '[源](http://www.site.test/v1) 附带较长背景说明文字用于确保输出更短',
      valid: [
        '[源](http://www.site.test/v1)',
        '<a href="http://www.site.test/v1">源</a>',
        'www.site.test/v1',
        '纯文本摘要无链接',
      ],
      tampered: [
        '[源](www.site.test/v1)',
        '<a href="www.site.test/v1">源</a>',
        '![图](www.site.test/v1)',
        '[源][r]\n\n[r]: www.site.test/v1',
        '<img srcset="www.site.test/v1 1x">',
      ],
    },
    {
      label: 'explicit relative www. vs http://www.',
      original: '[源](www.site.test/v1) 附带较长背景说明文字用于确保输出更短',
      valid: [
        '[源](www.site.test/v1)',
        '[源](./www.site.test/v1)',
        '<a href="www.site.test/v1">源</a>',
        '纯文本摘要无链接',
      ],
      tampered: [
        '[源](http://www.site.test/v1)',
        '<a href="http://www.site.test/v1">源</a>',
        'www.site.test/v1',
        '[源](/www.site.test/v1)',
      ],
    },
    {
      label: 'non-empty link vs empty link target',
      original: '[源](/article) 附带较长背景说明文字用于确保输出更短',
      valid: ['[源](/article)', '<a href="/article">源</a>', '直接删掉链接的纯文本摘要'],
      tampered: [
        '[源]()',
        '[源](<>)',
        '[源](   )',
        '<a href="">源</a>',
        '<a href>源</a>',
        '<a href="   ">源</a>',
        '![图]()',
        '<img src="">',
        '[源][r]\n\n[r]: <>',
        '[源](#)',
        '[源](?a=1)',
      ],
    },
    {
      label: 'angle autolink literal HTML entities',
      original: '<https://site.test/?a=1&b=2> 附带较长背景说明文字用于确保输出更短',
      valid: [
        '<https://site.test/?a=1&b=2>',
        '[源](https://site.test/?a=1&b=2)',
        '[源](https://site.test/?a=1&amp;b=2)',
        '[源](https://site.test/?a=1&#38;b=2)',
        '<a href="https://site.test/?a=1&amp;b=2">源</a>',
      ],
      tampered: [
        '<https://site.test/?a=1&amp;b=2>',
        '<https://site.test/?a=1&#38;b=2>',
        'https://site.test/?a=1&amp;b=2',
        '<a href="https://site.test/?a=1&amp;amp;b=2">源</a>',
        '[源](https://site.test/?a=1&amp;amp;b=2)',
      ],
    },
    {
      label: 'HTML srcset URL containing internal comma',
      original: '<img srcset="/pic,a.png 1x"> 附带较长背景说明文字用于确保输出更短',
      valid: [
        '<img srcset="/pic,a.png 1x">',
        '<img srcset="/pic,a.png 2x">',
        '<img srcset="/pic&#44;a.png 1x">',
        '[源](/pic,a.png)',
        '删掉图片的纯文本摘要',
      ],
      tampered: [
        '<img srcset="/pic 1x">',
        '<img srcset="/pic,b.png 1x">',
        '<img srcset="/pic,a.png 1x, /evil.png 2x">',
        '<img srcset="a.png 1x">',
      ],
    },
    {
      label: 'equivalent percent-encoded relative path',
      original: '[源](</path a>) 附带较长背景说明文字用于确保输出更短',
      valid: [
        '[源](</path a>)',
        '[源](/path%20a)',
        '<a href="/path a">源</a>',
        '<a href="/path%20a">源</a>',
        '[源](/dir/../path%20a)',
      ],
      tampered: ['[源](/path%20b)', '[源](</path b>)', '[源](/path)', '[源]()'],
    },
  ];

  for (const pair of report5Pairs) {
    for (const okText of pair.valid) {
      assert.equal(
        findNewlyAddedLink(pair.original, okText),
        undefined,
        `${pair.label} valid should pass: ${JSON.stringify(okText)}`,
      );
    }
    for (const badText of pair.tampered) {
      assert.ok(
        findNewlyAddedLink(pair.original, badText),
        `${pair.label} tampered must be rejected: ${JSON.stringify(badText)}`,
      );
    }
  }

  // 2. WHATWG srcset parser & context-aware property matrix
  assert.deepEqual(parseSrcsetUrls('/pic,a.png 1x'), ['/pic,a.png']);
  assert.deepEqual(parseSrcsetUrls('/pic,a.png 1x, /pic,b.png 2x'), ['/pic,a.png', '/pic,b.png']);
  assert.deepEqual(parseSrcsetUrls('/pic,a.png, /pic,b.png'), ['/pic,a.png', '/pic,b.png']);
  assert.deepEqual(parseSrcsetUrls('/a.png,/b.png'), ['/a.png,/b.png']);
  assert.deepEqual(
    parseSrcsetUrls('https://cdn.test/w_400,h_300/a.png 1x, https://cdn.test/w_800,h_600/b.png 2x'),
    ['https://cdn.test/w_400,h_300/a.png', 'https://cdn.test/w_800,h_600/b.png'],
  );
  assert.deepEqual(parseSrcsetUrls('   , , '), []);

  // Equivalence classes: every rendering inside a class resolves identically in browsers,
  // while crossing between distinct classes MUST be rejected.
  const equivalenceClasses: readonly { name: string; forms: readonly string[] }[] = [
    {
      name: 'http-www',
      forms: [
        '[源](http://www.site.test/v1)',
        '<a href="http://www.site.test/v1">源</a>',
        '<http://www.site.test/v1>',
        'http://www.site.test/v1',
        'www.site.test/v1',
        '<img srcset="http://www.site.test/v1 1x">',
      ],
    },
    {
      name: 'https-www',
      forms: [
        '[源](https://www.site.test/v1)',
        '[源](https://WWW.SITE.TEST:443/v1)',
        '<a href="https://www.site.test/v1">源</a>',
        'https://www.site.test/v1',
        '`https://www.site.test/v1`',
      ],
    },
    {
      name: 'scheme-relative-www',
      forms: ['[源](//www.site.test/v1)', '<a href="//www.site.test/v1">源</a>'],
    },
    {
      name: 'relative-www',
      forms: [
        '[源](www.site.test/v1)',
        '[源](./www.site.test/v1)',
        '<a href="www.site.test/v1">源</a>',
        '![图](www.site.test/v1)',
        '[a][r]\n\n[r]: www.site.test/v1',
        '<img srcset="www.site.test/v1 1x">',
      ],
    },
    {
      name: 'root-relative-www',
      forms: ['[源](/www.site.test/v1)', '<a href="/www.site.test/v1">源</a>'],
    },
    {
      name: 'empty-target',
      forms: [
        '[源]()',
        '[源](<>)',
        '![图]()',
        '[a][r]\n\n[r]: <>',
        '<a href="">源</a>',
        '<a href>源</a>',
        '<img src="">',
      ],
    },
    {
      name: 'empty-hash',
      forms: ['[源](#)', '<a href="#">源</a>'],
    },
    {
      name: 'query-amp-decoded',
      forms: [
        '<https://site.test/?a=1&b=2>',
        'https://site.test/?a=1&b=2',
        '[源](https://site.test/?a=1&b=2)',
        '[源](https://site.test/?a=1&amp;b=2)',
        '<a href="https://site.test/?a=1&amp;b=2">源</a>',
      ],
    },
    {
      name: 'query-amp-literal',
      forms: [
        '<https://site.test/?a=1&amp;b=2>',
        'https://site.test/?a=1&amp;b=2',
        '[源](https://site.test/?a=1&amp;amp;b=2)',
        '<a href="https://site.test/?a=1&amp;amp;b=2">源</a>',
      ],
    },
    {
      name: 'srcset-comma-path',
      forms: [
        '<img srcset="/pic,a.png 1x">',
        '<img srcset="/pic&#44;a.png 2x">',
        '[源](/pic,a.png)',
        '<a href="/pic,a.png">源</a>',
      ],
    },
    {
      name: 'srcset-truncated-path',
      forms: ['<img srcset="/pic 1x">', '[源](/pic)', '<a href="/pic">源</a>'],
    },
    {
      name: 'space-encoded-path',
      forms: [
        '[源](</path a>)',
        '[源](/path%20a)',
        '<a href="/path a">源</a>',
        '<a href="/path%20a">源</a>',
        '<img srcset="/path%20a 1x">',
      ],
    },
    {
      name: 'unicode-encoded-path',
      forms: ['[源](/中文)', '[源](/%E4%B8%AD%E6%96%87)', '<a href="/中文">源</a>'],
    },
    {
      name: 'parent-dot-1',
      forms: ['[源](../a)', '<a href="../a">源</a>'],
    },
    {
      name: 'parent-dot-2',
      forms: ['[源](../../a)', '<a href="../../a">源</a>'],
    },
  ];

  let matrixChecks = 0;
  for (let i = 0; i < equivalenceClasses.length; i++) {
    const clsA = equivalenceClasses[i] as (typeof equivalenceClasses)[number];
    for (let j = 0; j < equivalenceClasses.length; j++) {
      const clsB = equivalenceClasses[j] as (typeof equivalenceClasses)[number];
      for (const formA of clsA.forms) {
        for (const formB of clsB.forms) {
          const added = findNewlyAddedLink(formA, formB);
          if (i === j) {
            assert.equal(
              added,
              undefined,
              `same-class ${clsA.name}: ${JSON.stringify(formA)} -> ${JSON.stringify(formB)} must pass`,
            );
          } else {
            assert.ok(
              added,
              `cross-class ${clsA.name} -> ${clsB.name}: ${JSON.stringify(formA)} -> ${JSON.stringify(formB)} must fail`,
            );
          }
          matrixChecks++;
        }
      }
    }
  }
  assert.ok(matrixChecks >= 2500, `expected broad equivalence matrix, got ${matrixChecks}`);

  // HTML tokenizer & Markdown/HTML divergence edge cases
  assert.equal(
    findNewlyAddedLink('[源](/article)', '<div data-href="/not-a-link">纯文本</div>'),
    undefined,
  );
  assert.equal(
    findNewlyAddedLink('[源](/article)', '<!-- <a href="/commented">x</a> --> 纯文本'),
    undefined,
  );
  assert.ok(findNewlyAddedLink('[源](/article)', '<a title="1 > 0" href="/evil">源</a>'));
  assert.ok(findNewlyAddedLink('[源](/article)', '<a\nhref="/evil">源</a>'));
  assert.ok(
    findNewlyAddedLink(
      '[源](https://site.test/?a=1&reg&b=2)',
      '<a href="https://site.test/?a=1&reg&b=2">源</a>',
    ),
  );
  assert.ok(
    findNewlyAddedLink('[源](https://site.test/a\\b)', '<a href="https://site.test/a\\b">源</a>'),
  );
  assert.equal(normalizeLinkTarget('www.site.test/v1', 'bare-autolink'), 'http://www.site.test/v1');
  assert.notEqual(normalizeLinkTarget('www.site.test/v1', 'markdown'), 'http://www.site.test/v1');

  // 3. End-to-end JSON & SSE loopback for all 7 Report5 tampered pairs, equivalent pair, and F2 short-secret label
  let responsePayload: string[] | { error: { message: string; type: string; code: string } } = [];
  let responseStatus = 200;
  let useSse = false;
  const server = createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      if (responseStatus !== 200 || !Array.isArray(responsePayload)) {
        res.writeHead(responseStatus, { 'content-type': 'application/json' });
        res.end(JSON.stringify(responsePayload));
        return;
      }
      const payload = JSON.stringify(responsePayload);
      if (useSse) {
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        const mid = Math.max(1, Math.floor(payload.length / 2));
        const c1 = JSON.stringify({
          choices: [{ index: 0, delta: { role: 'assistant', content: payload.slice(0, mid) } }],
        });
        const c2 = JSON.stringify({
          choices: [{ index: 0, delta: { content: payload.slice(mid) }, finish_reason: 'stop' }],
        });
        res.end(`data: ${c1}\n\ndata: ${c2}\n\ndata: [DONE]\n\n`);
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          choices: [
            { index: 0, message: { role: 'assistant', content: payload }, finish_reason: 'stop' },
          ],
        }),
      );
    });
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  const makeFetch =
    (snippet: string): typeof fetch =>
    async () =>
      jsonResponse({
        results: [
          { url: 'https://example.com/a', title: 'Title A', highlights: [snippet] },
          { url: 'https://example.com/c', title: 'Title C', highlights: ['Raw noisy snippet C'] },
        ],
      });

  const e2eScenarios: readonly {
    original: string;
    valid: readonly string[];
    tampered: readonly string[];
  }[] = [
    {
      original: '[源](http://www.site.test/v1) 附带较长背景说明文字用于确保输出更短',
      valid: ['[源](http://www.site.test/v1)'],
      tampered: ['[源](www.site.test/v1)', '<a href="www.site.test/v1">源</a>'],
    },
    {
      original: '[源](www.site.test/v1) 附带较长背景说明文字用于确保输出更短',
      valid: ['[源](www.site.test/v1)'],
      tampered: ['[源](http://www.site.test/v1)'],
    },
    {
      original: '[源](/article) 附带较长背景说明文字用于确保输出更短',
      valid: ['不含链接的摘要'],
      tampered: ['[源]()', '<a href="">源</a>'],
    },
    {
      original: '<https://site.test/?a=1&b=2> 附带较长背景说明文字用于确保输出更短',
      valid: ['[源](https://site.test/?a=1&amp;b=2)'],
      tampered: ['<https://site.test/?a=1&amp;b=2>'],
    },
    {
      original: '<img srcset="/pic,a.png 1x"> 附带较长背景说明文字用于确保输出更短',
      valid: ['<img srcset="/pic,a.png 1x">'],
      tampered: ['<img srcset="/pic 1x">'],
    },
    {
      original: '[源](</path a>) 附带较长背景说明文字用于确保输出更短',
      valid: ['[源](/path%20a)'],
      tampered: ['[源](/path%20b)'],
    },
  ];

  try {
    for (const streamFlag of ['false', 'true'] as const) {
      useSse = streamFlag === 'true';
      responseStatus = 200;
      const aiCfg = allKeysConfig({
        PLATYPUS_AI_FORMAT: 'openai',
        PLATYPUS_AI_API_KEY: 'ai-key-r6-placeholder',
        PLATYPUS_AI_MODEL: 'mock-cleaner',
        PLATYPUS_AI_BASE_URL: `http://127.0.0.1:${port}/v1`,
        PLATYPUS_AI_STREAMBLE: streamFlag,
        PLATYPUS_AI_TIMEOUT: '10',
      });
      const req = makeRequest(['--provider', 'exa', '--search', 'f3-r6'], aiCfg, {
        aiEnabled: true,
      });

      for (const sc of e2eScenarios) {
        const fetchImpl = makeFetch(sc.original);
        for (const validOut of sc.valid) {
          responsePayload = [validOut, 'Clean C'];
          const resOk = await searchService.search(req, aiCfg, fetchImpl);
          assert.equal(resOk.ai.status, 'ok');
          assert.equal(resOk.ai_error_log, null);
          assert.equal(resOk.results[0]?.cleaned_snippet, validOut);
        }
        for (const badOut of sc.tampered) {
          responsePayload = [badOut, 'Clean C'];
          const resBad = await searchService.search(req, aiCfg, fetchImpl);
          assert.equal(resBad.ok, true);
          assert.equal(resBad.ai.status, 'failed');
          assert.equal(resBad.ai.reason, 'ai_invalid_output');
          assert.equal(resBad.results[0]?.cleaned_snippet, undefined);
          assert.equal(resBad.results[1]?.cleaned_snippet, undefined);
          assert.ok(resBad.ai_error_log);
          await rm(resBad.ai_error_log, { force: true });
        }
      }
    }

    // 4. F2 log label boundary: short unrelated provider secrets overlapping "ai-clean"
    // must not corrupt the fixed "ai-clean(...)" prefix while still redacting dynamic model/message.
    useSse = false;
    responseStatus = 400;
    responsePayload = {
      error: { message: 'upstream failed for token=secret-val-991', type: 'invalid', code: '400' },
    };
    for (const shortSecret of ['ai', 'a', 'cl', '-'] as const) {
      const cfg = allKeysConfig({
        PLATYPUS_TAVILY_API_KEY: shortSecret,
        PLATYPUS_AI_FORMAT: 'openai',
        PLATYPUS_AI_API_KEY: 'ai-key-r6-placeholder',
        PLATYPUS_AI_MODEL: 'qwen3_pro',
        PLATYPUS_AI_BASE_URL: `http://127.0.0.1:${port}/v1`,
        PLATYPUS_AI_TIMEOUT: '10',
      });
      const req = makeRequest(['--provider', 'exa', '--search', 'f2-label'], cfg, {
        aiEnabled: true,
      });
      const res = await searchService.search(req, cfg, makeFetch('plain text snippet'));
      assert.equal(res.ai.status, 'failed');
      assert.equal(res.ai.reason, 'ai_upstream_http_error');
      assert.ok(res.ai_error_log);
      const line = await readFile(res.ai_error_log, 'utf8');
      assert.match(line, /^\d{4}-\d{2}-\d{2}T.+ : ai-clean\(qwen3_pro\) : /u);
      assert.equal(line.includes('secret-val-991'), false);
      await rm(res.ai_error_log, { force: true });
    }

    // When the dynamic model name itself contains a secret, it is still redacted inside ai-clean(...)
    const secretInModelCfg = allKeysConfig({
      PLATYPUS_TAVILY_API_KEY: 'ai',
      PLATYPUS_AI_FORMAT: 'openai',
      PLATYPUS_AI_API_KEY: 'ai-key-r6-placeholder',
      PLATYPUS_AI_MODEL: 'my-ai-model',
      PLATYPUS_AI_BASE_URL: `http://127.0.0.1:${port}/v1`,
      PLATYPUS_AI_TIMEOUT: '10',
    });
    const reqModel = makeRequest(['--provider', 'exa', '--search', 'f2-model'], secretInModelCfg, {
      aiEnabled: true,
    });
    const resModel = await searchService.search(
      reqModel,
      secretInModelCfg,
      makeFetch('plain text snippet'),
    );
    assert.ok(resModel.ai_error_log);
    const modelLine = await readFile(resModel.ai_error_log, 'utf8');
    assert.match(modelLine, /^\d{4}-\d{2}-\d{2}T.+ : ai-clean\(my-\[REDACTED\]-model\) : /u);
    await rm(resModel.ai_error_log, { force: true });
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

// Refactor7: 报告 2.1/2.2 反例 + 以 marked 真实渲染为判据的差分属性测试。
// 差分判据：把原文与输出分别用 marked 渲染成 HTML，抽取 href/src/srcset 属性、
// 按 HTML 属性规则解码实体，再以 http/https 双基址解析成浏览器实际 URL 集合；
// 输出集合必须是原文集合的子集（无新增即视为合法清洗）。该判据与实现内部规范化完全独立。
function oracleResolveKey(decoded: string): string {
  const keys: string[] = [];
  for (const base of ['https://origin.test/docs/page', 'http://origin.test/docs/page'] as const) {
    const parsed = URL.parse(decoded, base);
    if (!parsed) return `invalid:${decoded}`;
    keys.push(parsed.href);
  }
  return keys.join('\u001f');
}

function oracleLinks(text: string): Set<string> {
  const html = marked.parse(text, { gfm: true, breaks: false, async: false });
  const found = new Set<string>();
  const attrRe = /([a-zA-Z_:][\w.:-]*)\s*=\s*"([^"]*)"/gu;
  let match: RegExpExecArray | null = attrRe.exec(html);
  while (match) {
    const name = (match[1] as string).toLowerCase();
    const value = match[2] as string;
    if (name === 'srcset') {
      for (const candidate of value.split(',')) {
        const url = candidate.trim().split(/\s+/u)[0];
        if (url) found.add(oracleResolveKey(decodeHTMLAttribute(url)));
      }
    } else if (name === 'href' || name === 'src') {
      found.add(oracleResolveKey(decodeHTMLAttribute(value)));
    }
    match = attrRe.exec(html);
  }
  return found;
}

function oraclePreserved(original: string, cleaned: string): boolean {
  const cleanedLinks = oracleLinks(cleaned);
  if (cleanedLinks.size === 0) return true;
  const origLinks = oracleLinks(original);
  for (const link of cleanedLinks) {
    if (!origLinks.has(link)) return false;
  }
  return true;
}

test('Refactor7: F3 whitespace/entity/port/GFM path boundaries and differential oracle', () => {
  // 1. 报告 2.1 四行：改址必须整批回退，等价写法必须准确回填（原文附较长说明确保输出更短）。
  const report21 = [
    {
      label: 'angle dest trailing space',
      original: '[源](</path >) 附带较长背景说明文字用于确保输出更短',
      tampered: ['[源](/path)'],
      equivalent: ['[源](/path%20)', '<a href="/path%20">源</a>', '<img srcset="/path%20 1x">'],
    },
    {
      label: 'angle dest leading space',
      original: '[源](< /path>) 附带较长背景说明文字用于确保输出更短',
      tampered: ['[源](/path)'],
      equivalent: ['[源](%20/path)'],
    },
    {
      label: 'html attr nbsp',
      original: '<a href="/doc&nbsp;">源</a> 附带较长背景说明文字用于确保输出更短',
      tampered: ['<a href="/doc">源</a>'],
      equivalent: ['<a href="/doc%C2%A0">源</a>'],
    },
    {
      label: 'ideographic space before close',
      original: '[源](/文档　) 附带较长背景说明文字用于确保输出更短',
      tampered: ['[源](/文档)'],
      equivalent: ['[源](/文档%E3%80%80)'],
    },
  ] as const;

  for (const row of report21) {
    for (const bad of row.tampered) {
      assert.ok(
        findNewlyAddedLink(row.original, bad),
        `${row.label}: tampered must be rejected: ${JSON.stringify(bad)}`,
      );
      assert.equal(
        oraclePreserved(row.original, bad),
        false,
        `${row.label}: oracle must agree tamper ${JSON.stringify(bad)}`,
      );
    }
    for (const ok of row.equivalent) {
      assert.equal(
        findNewlyAddedLink(row.original, ok),
        undefined,
        `${row.label}: equivalent must pass: ${JSON.stringify(ok)}`,
      );
      assert.equal(
        oraclePreserved(row.original, ok),
        true,
        `${row.label}: oracle must agree equivalent ${JSON.stringify(ok)}`,
      );
    }
  }

  // 2. 报告 2.2 方案相对端口：https 基址下 :443 等价，http 基址下不同，必须并列双基址区分。
  const srOriginal = '[源](//site.test:443/x) 附带较长背景说明文字用于确保输出更短';
  for (const bad of ['[源](//site.test/x)', '<a href="//site.test/x">源</a>']) {
    assert.ok(findNewlyAddedLink(srOriginal, bad), `scheme-relative tamper must reject: ${bad}`);
    assert.equal(
      oraclePreserved(srOriginal, bad),
      false,
      `oracle agrees scheme-relative tamper: ${bad}`,
    );
  }
  for (const ok of ['[源](//site.test:443/x)', '<a href="//site.test:443/x">源</a>']) {
    assert.equal(
      findNewlyAddedLink(srOriginal, ok),
      undefined,
      `scheme-relative same must pass: ${ok}`,
    );
  }
  assert.notEqual(
    normalizeLinkTarget('//site.test:443/x'),
    normalizeLinkTarget('//site.test/x'),
    'https-only base would collapse :443; dual base must keep them distinct',
  );

  // 3. 报告 2.2 GFM 裸链接全角括号：括号与其中字符是路径正文，不能被截断。
  const gfmOriginal = 'https://site.test/wiki/标题（上） 附带较长背景说明文字用于确保输出更短';
  assert.ok(
    findNewlyAddedLink(gfmOriginal, 'https://site.test/wiki/标题（下）'),
    'GFM fullwidth-paren path tamper must reject',
  );
  assert.equal(
    findNewlyAddedLink(gfmOriginal, 'https://site.test/wiki/标题（上）'),
    undefined,
    'GFM fullwidth-paren path preserved must pass',
  );

  // 4. 差分属性矩阵：等价类内部任意写法互等，跨类必须拒绝；并与 marked 渲染判据逐一比对。
  const forms = [
    '[源](</path >)',
    '[源](/path%20)',
    '[源](/path)',
    '[源]( /path)',
    '[源](/path )',
    '<a href="/path%20">源</a>',
    '<a href="/path">源</a>',
    '<img srcset="/path%20 1x">',
    '<img srcset="/path 1x">',
    '[源](< /path>)',
    '[源](%20/path)',
    '[源](/doc\u00a0)',
    '[源](/doc%C2%A0)',
    '<a href="/doc&nbsp;">源</a>',
    '<a href="/doc">源</a>',
    '[源](/文档\u3000)',
    '[源](/文档%E3%80%80)',
    '[源](/文档)',
    '<a href="/文档">源</a>',
    '[源](https://site.test/?a=1&b=2)',
    '[源](https://site.test/?a=1&amp;b=2)',
    '[源](https://site.test/?a=1&#38;b=2)',
    '<https://site.test/?a=1&b=2>',
    '<https://site.test/?a=1&amp;b=2>',
    'https://site.test/?a=1&b=2',
    '[源](//site.test:443/x)',
    '[源](//site.test/x)',
    '[源](//site.test:8443/x)',
    'https://site.test/wiki/标题（上）',
    'https://site.test/wiki/标题（下）',
    '<https://site.test/wiki/标题（上）>',
    '[源](/wiki/Foo_\\(Bar\\)/v1)',
    '[源](/wiki/Foo_(Bar)/v1)',
    '[源](/wiki/Foo_(Bar)/v2)',
    '[源](www.site.test/v1)',
    '[源](http://www.site.test/v1)',
    'www.site.test/v1',
    '[源](/path%2520)',
    '[源](/path%2520a)',
    '[源](#)',
    '[源](?a=1)',
    '[源](   )',
    '[源](<>)',
    '[源](/dir/../path%20a)',
    '[源](/dir/../path)',
    '[源](/a%2Fb)',
    '[源](/a/b)',
  ] as const;

  let oracleChecked = 0;
  for (const a of forms) {
    for (const b of forms) {
      const implPreserved = findNewlyAddedLink(a, b) === undefined;
      const truthPreserved = oraclePreserved(a, b);
      assert.equal(
        implPreserved,
        truthPreserved,
        `oracle disagreement: ${JSON.stringify(a)} -> ${JSON.stringify(b)} (impl=${implPreserved}, oracle=${truthPreserved})`,
      );
      oracleChecked++;
    }
  }
  assert.ok(oracleChecked >= 2000, `expected broad differential matrix, got ${oracleChecked}`);

  // 5. 定向回归：严格实体解码不得破坏 &reg= 等合法查询参数，IPv6 主机与反斜杠保持可比较。
  assert.equal(
    normalizeLinkTarget('https://site.test/?a=1&reg=us&amp;y=2'),
    'https://site.test/?a=1&reg=us&y=2',
  );
  assert.equal(
    findNewlyAddedLink(
      '[源](https://site.test/?a=1&reg=us&amp;y=2)',
      '[源](https://site.test/?a=1&reg=us&y=2)',
    ),
    undefined,
  );
  assert.ok(
    findNewlyAddedLink(
      '[源](https://site.test/?a=1&reg&b=2)',
      '<a href="https://site.test/?a=1&reg&b=2">源</a>',
    ),
    'markdown keeps &reg as literal, html attr decodes to ®, so cross-form must reject',
  );
  assert.equal(
    findNewlyAddedLink('http://[::1]:8080/api/v1', '<a href="http://[::1]:8080/api/v1">源</a>'),
    undefined,
  );
  assert.ok(findNewlyAddedLink('http://[::1]:8080/api/v1', 'http://[::1]:8080/api/v2'));
  assert.ok(
    findNewlyAddedLink('[源](https://site.test/a\\b)', '<a href="https://site.test/a\\b">源</a>'),
  );
});

test('Refactor7: F3 report 2.1/2.2 counterexamples end-to-end over JSON and SSE', async () => {
  // 复验要求：改址必须整批回退（ok=true, ai failed=ai_invalid_output，两条均无清洗字段，写脱敏日志）；
  // 等价写法必须准确回填（ai ok，日志 null，两条逐字回填）。覆盖 2.1 四行 + 2.2 端口与 GFM 路径。
  let responsePayload: string[] = [];
  let useSse = false;
  const server = createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      const payload = JSON.stringify(responsePayload);
      if (useSse) {
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        const mid = Math.max(1, Math.floor(payload.length / 2));
        const c1 = JSON.stringify({
          choices: [{ index: 0, delta: { role: 'assistant', content: payload.slice(0, mid) } }],
        });
        const c2 = JSON.stringify({
          choices: [{ index: 0, delta: { content: payload.slice(mid) }, finish_reason: 'stop' }],
        });
        res.end(`data: ${c1}\n\ndata: ${c2}\n\ndata: [DONE]\n\n`);
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          choices: [
            { index: 0, message: { role: 'assistant', content: payload }, finish_reason: 'stop' },
          ],
        }),
      );
    });
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  const makeFetch =
    (snippet: string): typeof fetch =>
    async () =>
      jsonResponse({
        results: [
          { url: 'https://example.com/a', title: 'Title A', highlights: [snippet] },
          { url: 'https://example.com/c', title: 'Title C', highlights: ['Raw noisy snippet C'] },
        ],
      });

  const scenarios: readonly {
    original: string;
    valid: readonly string[];
    tampered: readonly string[];
  }[] = [
    {
      original: '[源](</path >) 附带较长背景说明文字用于确保输出更短',
      valid: ['[源](/path%20)', '<a href="/path%20">源</a>'],
      tampered: ['[源](/path)'],
    },
    {
      original: '[源](< /path>) 附带较长背景说明文字用于确保输出更短',
      valid: ['[源](%20/path)'],
      tampered: ['[源](/path)'],
    },
    {
      original: '<a href="/doc&nbsp;">源</a> 附带较长背景说明文字用于确保输出更短',
      valid: ['<a href="/doc%C2%A0">源</a>'],
      tampered: ['<a href="/doc">源</a>'],
    },
    {
      original: '[源](/文档　) 附带较长背景说明文字用于确保输出更短',
      valid: ['[源](/文档%E3%80%80)'],
      tampered: ['[源](/文档)'],
    },
    {
      original: '[源](//site.test:443/x) 附带较长背景说明文字用于确保输出更短',
      valid: ['[源](//site.test:443/x)'],
      tampered: ['[源](//site.test/x)'],
    },
    {
      original: 'https://site.test/wiki/标题（上） 附带较长背景说明文字用于确保输出更短',
      valid: ['https://site.test/wiki/标题（上）'],
      tampered: ['https://site.test/wiki/标题（下）'],
    },
  ];

  try {
    for (const streamFlag of ['false', 'true'] as const) {
      useSse = streamFlag === 'true';
      const aiCfg = allKeysConfig({
        PLATYPUS_AI_FORMAT: 'openai',
        PLATYPUS_AI_API_KEY: 'ai-key-r7-placeholder',
        PLATYPUS_AI_MODEL: 'mock-cleaner',
        PLATYPUS_AI_BASE_URL: `http://127.0.0.1:${port}/v1`,
        PLATYPUS_AI_STREAMBLE: streamFlag,
        PLATYPUS_AI_TIMEOUT: '10',
      });
      const req = makeRequest(['--provider', 'exa', '--search', 'f3-r7'], aiCfg, {
        aiEnabled: true,
      });

      for (const sc of scenarios) {
        const fetchImpl = makeFetch(sc.original);
        for (const validOut of sc.valid) {
          responsePayload = [validOut, 'Clean C'];
          const resOk = await searchService.search(req, aiCfg, fetchImpl);
          assert.equal(resOk.ok, true);
          assert.equal(resOk.ai.status, 'ok');
          assert.equal(resOk.ai.reason, null);
          assert.equal(resOk.ai_error_log, null);
          assert.equal(resOk.results[0]?.cleaned_snippet, validOut);
          assert.equal(resOk.results[1]?.cleaned_snippet, 'Clean C');
        }
        for (const badOut of sc.tampered) {
          responsePayload = [badOut, 'Clean C'];
          const resBad = await searchService.search(req, aiCfg, fetchImpl);
          assert.equal(resBad.ok, true);
          assert.equal(resBad.ai.status, 'failed');
          assert.equal(resBad.ai.reason, 'ai_invalid_output');
          assert.equal(resBad.results[0]?.cleaned_snippet, undefined);
          assert.equal(resBad.results[1]?.cleaned_snippet, undefined);
          assert.ok(resBad.ai_error_log);
          const line = await readFile(resBad.ai_error_log, 'utf8');
          assert.equal(line.includes(badOut), false);
          assert.equal(line.split('\n').filter(Boolean).length, 1);
          await rm(resBad.ai_error_log, { force: true });
        }
      }
    }
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('Opt1: structured list includes tier, configured, free, and platypus_provider_description', () => {
  const emptyList = formatProviderList(configFrom({}));
  assert.equal(emptyList.length, 14);

  // Ordered A (5) -> B (6) -> C (3)
  assert.deepEqual(
    emptyList.map((item) => item.tier),
    ['A', 'A', 'A', 'A', 'A', 'B', 'B', 'B', 'B', 'B', 'B', 'C', 'C', 'C'],
  );

  for (const item of emptyList) {
    assert.ok(
      item.platypus_provider_description.length >= 20,
      `${item.name} description too short`,
    );
    assert.ok(item.tier_label.length > 0);
    if (item.tier === 'C') {
      assert.equal(item.free, true);
      assert.equal(item.configured, true);
      assert.deepEqual(item.required_config, []);
    } else {
      assert.equal(item.free, false);
      assert.equal(item.configured, false);
      assert.equal(item.required_config.length, 1);
    }
  }

  const partialList = formatProviderList(
    configFrom({
      PLATYPUS_EXA_API_KEY: 'sk-exa-demo',
      PLATYPUS_TAVILY_API_KEY: '  ',
    }),
  );
  const byName = new Map(partialList.map((item) => [item.name, item]));
  assert.equal(byName.get('exa')?.configured, true);
  assert.equal(byName.get('tavily')?.configured, false);
  assert.equal(byName.get('parallel_free')?.configured, true);
  assert.equal(byName.get('bing_web')?.dates_support, 'unsupported');
  assert.equal(byName.get('parallel_free')?.dates_support, 'local');
  assert.equal(byName.get('quark')?.dates_support, 'local');
});

test('Opt1: parallel_free parses SSE/JSON MCP, filters local dates, and votes independently from parallel', async () => {
  const emptyCfg = configFrom({});
  const req = makeRequest(
    [
      '--provider',
      'parallel_free',
      '--search',
      'Node.js fetch',
      '--include_domains',
      'nodejs.org',
      '--between',
      '2026-01-01,2026-12-31',
    ],
    emptyCfg,
  );

  let sentBody = '';
  const mockFetch: typeof fetch = async (_input, init) => {
    sentBody = String(init?.body ?? '');
    const inner = JSON.stringify({
      search_id: 'search_test_123',
      results: [
        {
          url: 'https://nodejs.org/api/http.html',
          title: 'HTTP | Node.js',
          publish_date: '2026-06-15',
          excerpts: ['Line 1', 'Line 2'],
        },
        {
          url: 'https://nodejs.org/old.html',
          title: 'Old Doc',
          publish_date: '2025-12-31',
          excerpts: ['Too old'],
        },
        {
          url: 'https://other.example/doc',
          title: 'Other',
          publish_date: '2026-07-01',
          excerpts: ['Wrong domain'],
        },
      ],
    });
    const sse = `event: message\ndata: ${JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      result: { content: [{ type: 'text', text: inner }] },
    })}\n\n`;
    return new Response(sse, {
      status: 200,
      headers: { 'content-type': 'text/event-stream' },
    });
  };

  const res = await searchService.search(req, emptyCfg, mockFetch);
  assert.equal(res.ok, true);
  assert.deepEqual(res.successful_providers, ['parallel_free']);
  assert.equal(res.results.length, 1);
  assert.equal(res.results[0]?.url, 'nodejs.org/api/http.html');
  assert.equal(res.results[0]?.snippet, 'Line 1\n\nLine 2');
  assert.equal(res.providers.parallel_free?.dropped_by_reason.outside_dates, 1);
  assert.equal(res.providers.parallel_free?.dropped_by_reason.include_domains, 1);

  const parsedRpc = JSON.parse(sentBody) as {
    method: string;
    params: { name: string; arguments: { search_queries: string[]; objective: string } };
  };
  assert.equal(parsedRpc.method, 'tools/call');
  assert.equal(parsedRpc.params.name, 'web_search');
  assert.deepEqual(parsedRpc.params.arguments.search_queries, ['Node.js fetch site:nodejs.org']);

  // JSON-RPC error surfaces cleanly as upstream_error
  const errRes = await searchService.search(req, emptyCfg, async () =>
    jsonResponse({ jsonrpc: '2.0', id: 1, error: { code: -32000, message: 'rate limited' } }),
  );
  assert.equal(errRes.ok, false);
  assert.equal(errRes.failures[0]?.kind, 'upstream_error');
  assert.match(errRes.failures[0]?.reason ?? '', /code=-32000/u);

  // parallel and parallel_free vote independently in fusion mode
  const bothCfg = configFrom({ PLATYPUS_PARALLEL_API_KEY: 'key-paid-parallel' });
  const bothReq = makeRequest(
    ['--provider', 'parallel,parallel_free', '--search', 'test'],
    bothCfg,
  );
  const bothRes = await searchService.search(bothReq, bothCfg, async (input) => {
    const url = String(input);
    if (url.includes('api.parallel.ai')) {
      return jsonResponse({
        results: [
          { url: 'https://shared.example/page', title: 'Shared', excerpts: ['Paid snippet'] },
        ],
      });
    }
    return jsonResponse({
      jsonrpc: '2.0',
      id: 1,
      result: {
        content: [
          {
            type: 'text',
            text: JSON.stringify({
              results: [
                {
                  url: 'https://shared.example/page',
                  title: 'Shared',
                  excerpts: ['Free snippet'],
                },
              ],
            }),
          },
        ],
      },
    });
  });
  assert.equal(bothRes.ok, true);
  assert.deepEqual(bothRes.successful_providers, ['parallel', 'parallel_free']);
  assert.deepEqual(bothRes.results[0]?.providers, ['parallel', 'parallel_free']);
  assert.deepEqual(bothRes.results[0]?.source_ranks, { parallel: 1, parallel_free: 1 });
  const expectedScore = 1.5 / 61 + 0.8 / 61;
  assert.ok(Math.abs((bothRes.results[0]?.score ?? 0) - expectedScore) < 1e-6);
});

test('Opt1: bing_web decodes /ck/a URLs, parses nested b_algo HTML, handles dates and anti-bot honestly', async () => {
  const b64 = Buffer.from('https://nodejs.org/en/download', 'utf8')
    .toString('base64')
    .replace(/\+/gu, '-')
    .replace(/\//gu, '_')
    .replace(/=+$/u, '');
  const encodedHref = `https://www.bing.com/ck/a?!&amp;&amp;p=abc&amp;u=a1${b64}&amp;ntb=1`;
  assert.equal(decodeBingTargetUrl(encodedHref), 'https://nodejs.org/en/download');

  // Single-provider date filter throws PreflightError
  assert.throws(
    () =>
      prepareBatch(
        makeRequest(['--provider', 'bing_web', '--search', 'node', '--after', '2026-01-01']),
        configFrom({}),
      ),
    PreflightError,
  );

  // Fusion date filter skips bing_web with date_not_supported while keeping parallel_free ready
  const fusionDateEntries = prepareBatch(
    makeRequest([
      '--provider',
      'bing_web,parallel_free',
      '--search',
      'node',
      '--between',
      '2026-01-01,2026-12-31',
    ]),
    configFrom({}),
  );
  assert.equal(fusionDateEntries[0]?.kind, 'skipped');
  if (
    fusionDateEntries[0]?.kind === 'skipped' &&
    fusionDateEntries[0].outcome.status === 'skipped'
  ) {
    assert.equal(fusionDateEntries[0].outcome.skip.reason, 'date_not_supported');
  }
  assert.equal(fusionDateEntries[1]?.kind, 'ready');

  // Balanced <li class="b_algo"> parsing with nested <ul><li> sitelinks
  const html = `
    <html><body><ol id="b_results">
      <li class="b_algo">
        <h2><a href="${encodedHref}">Download <strong>Node.js</strong>&#174;</a></h2>
        <div class="b_caption">
          <p><span class="news_dt">May 19, 2026</span>&nbsp;&#0183;&#32;Node.js runtime description. Read more</p>
          <ul class="b_vlist2col"><li><a href="https://nodejs.org/docs">Docs</a></li></ul>
        </div>
      </li>
      <li class="b_algo">
        <h2><a href="https://developer.mozilla.org/en-US/">MDN Web Docs</a></h2>
        <div class="b_caption"><p>Resources for developers.</p></div>
      </li>
    </ol></body></html>`;

  const req = makeRequest(['--provider', 'bing_web', '--search', 'Node.js'], configFrom({}));
  const res = await searchService.search(req, configFrom({}), async () => {
    return new Response(html, { status: 200, headers: { 'content-type': 'text/html' } });
  });
  assert.equal(res.ok, true);
  assert.equal(res.results.length, 2);
  assert.equal(res.results[0]?.url, 'nodejs.org/en/download');
  assert.equal(res.results[0]?.title, 'Download Node.js®');
  assert.equal(res.results[0]?.snippet, 'Node.js runtime description.');
  assert.equal(res.results[0]?.published_at, '2026-05-19');
  assert.equal(res.results[1]?.url, 'developer.mozilla.org/en-US/');

  // Explicit empty result page returns ok=true with 0 results
  const emptyRes = await searchService.search(req, configFrom({}), async () => {
    return new Response(
      '<ol id="b_results"><li class="b_no"><h1>There are no results for xyz</h1></li></ol>',
      {
        status: 200,
        headers: { 'content-type': 'text/html' },
      },
    );
  });
  assert.equal(emptyRes.ok, true);
  assert.equal(emptyRes.results.length, 0);

  // CAPTCHA / anti-bot challenge reports upstream_error without bypassing
  const captchaRes = await searchService.search(req, configFrom({}), async () => {
    return new Response('<div id="b_captcha">Please solve the challenge</div>', {
      status: 200,
      headers: { 'content-type': 'text/html' },
    });
  });
  assert.equal(captchaRes.ok, false);
  assert.equal(captchaRes.failures[0]?.kind, 'upstream_error');
});

test('Opt1: quark extracts hydrate JSON cards, filters local dates, and reports punish captcha as failure', async () => {
  const html = `
    <!DOCTYPE html><html><body>
      <script type="application/json" id="s-data-note_video_1">{"data":{"initialData":{"titleProps":{"content":"Internal","dest_url":"https://page.sm.cn/video/1"}}}}</script>
      <script type="application/json" id="s-data-ss_text_1">{"data":{"initialData":{"titleProps":{"content":"<em>PostgreSQL</em> MVCC 原理","dest_url":"https://example.cn/pg-mvcc"},"summaryProps":{"content":"<em>MVCC</em> 通过事务快照实现读写互不阻塞。"},"sourceProps":{"time":1784260857}}}}</script>
      <script type="application/json" id="s-data-ss_text_2">{"data":{"initialData":{"titleProps":{"content":"旧文章","dest_url":"https://example.cn/old"},"summaryProps":{"content":"2024 年资料"},"sourceProps":{"time":1714002303}}}}</script>
    </body></html>`;

  const req = makeRequest(
    ['--provider', 'quark', '--search', 'PostgreSQL MVCC', '--after', '2026-01-01'],
    configFrom({}),
  );
  const res = await searchService.search(req, configFrom({}), async () => {
    return new Response(html, { status: 200, headers: { 'content-type': 'text/html' } });
  });
  assert.equal(res.ok, true);
  assert.equal(res.results.length, 1);
  assert.equal(res.results[0]?.url, 'example.cn/pg-mvcc');
  assert.equal(res.results[0]?.title, 'PostgreSQL MVCC 原理');
  assert.equal(res.results[0]?.snippet, 'MVCC 通过事务快照实现读写互不阻塞。');
  assert.equal(res.results[0]?.published_at, '2026-07-17T04:00:57.000Z');
  assert.equal(res.providers.quark?.dropped_by_reason.outside_dates, 1);

  // Punish / captcha response fails honestly
  const punishHtml = `<script>var url="//quark.sm.cn//s/_____tmd_____/punish?x5secdata=abc";window._config_={"action":"captcha"};</script><!--rgv587_flag:sm-->`;
  const blockedRes = await searchService.search(req, configFrom({}), async () => {
    return new Response(punishHtml, { status: 200, headers: { 'content-type': 'text/html' } });
  });
  assert.equal(blockedRes.ok, false);
  assert.equal(blockedRes.failures[0]?.kind, 'upstream_error');
});

test('Opt1-Fix B1: rejects userinfo BASE_URL as request_error with zero fetches and never leaks URL credentials', async () => {
  const secretToken = 'FAKE_USERINFO_TOKEN_948271';
  const badBaseUrl = `http://local:${secretToken}@127.0.0.1:1`;

  // 1. All 3 C-tier providers individually reject inline credentials before sending any request
  const cases: Array<{ provider: WebId; envKey: string }> = [
    { provider: 'parallel_free', envKey: 'PLATYPUS_PARALLEL_FREE_BASE_URL' },
    { provider: 'bing_web', envKey: 'PLATYPUS_BING_WEB_BASE_URL' },
    { provider: 'quark', envKey: 'PLATYPUS_QUARK_BASE_URL' },
  ];

  for (const { provider, envKey } of cases) {
    let fetchCount = 0;
    const cfg = configFrom({ [envKey]: badBaseUrl });
    const req = makeRequest(['--provider', provider, '--search', 'secret query'], cfg);
    const res = await searchService.search(req, cfg, async () => {
      fetchCount++;
      return jsonResponse({});
    });
    assert.equal(fetchCount, 0, `${provider} must not issue any fetch for userinfo BASE_URL`);
    assert.equal(res.ok, false);
    assert.equal(res.failures.length, 1);
    assert.equal(res.failures[0]?.kind, 'request_error');
    assert.equal(res.failures[0]?.http_status, null);
    assert.equal(res.providers[provider]?.status, 'failed');
    const serialized = JSON.stringify(res);
    assert.equal(serialized.includes(secretToken), false);
    assert.equal(serialized.includes('127.0.0.1:1'), false);
    assert.equal(serialized.includes('secret query'), false);
  }

  // 2. Mixed success + invalid userinfo BASE_URL in fusion mode
  const mixedCfg = configFrom({
    PLATYPUS_BING_WEB_BASE_URL: badBaseUrl,
  });
  const mixedReq = makeRequest(
    ['--provider', 'parallel_free,bing_web', '--search', 'mix'],
    mixedCfg,
  );
  const fetchedUrls: string[] = [];
  const mixedRes = await searchService.search(mixedReq, mixedCfg, async (input) => {
    fetchedUrls.push(String(input));
    return jsonResponse({
      jsonrpc: '2.0',
      id: 1,
      result: {
        structuredContent: {
          results: [{ url: 'https://example.org/ok', title: 'OK Result', excerpts: ['Good'] }],
        },
      },
    });
  });
  assert.equal(fetchedUrls.length, 1);
  assert.equal(fetchedUrls[0]?.includes('mcp.parallel.ai'), true);
  assert.equal(mixedRes.ok, true);
  assert.deepEqual(mixedRes.successful_providers, ['parallel_free']);
  assert.equal(mixedRes.failures.length, 1);
  assert.equal(mixedRes.failures[0]?.provider, 'bing_web');
  assert.equal(mixedRes.failures[0]?.kind, 'request_error');
  const mixedSerialized = JSON.stringify(mixedRes);
  assert.equal(mixedSerialized.includes(secretToken), false);
  assert.equal(mixedSerialized.includes('127.0.0.1:1'), false);

  // 3. Network error messages containing URLs or credentials never leak into failure reasons
  const netReq = makeRequest(['--provider', 'parallel_free', '--search', 'net'], configFrom({}));
  const netRes = await searchService.search(netReq, configFrom({}), async () => {
    throw new TypeError(
      `Request failed for https://alice:${secretToken}@internal.example:8443/mcp?q=private`,
    );
  });
  assert.equal(netRes.ok, false);
  assert.equal(netRes.failures[0]?.kind, 'network_error');
  assert.equal(netRes.failures[0]?.reason, 'network_error: TypeError');
  assert.equal(netRes.providers.parallel_free?.reason, 'network_error: TypeError');
  const netSerialized = JSON.stringify(netRes);
  assert.equal(netSerialized.includes(secretToken), false);
  assert.equal(netSerialized.includes('internal.example'), false);

  // 4. sanitizeSecretText also redacts URL userinfo as defense in depth
  const redacted = sanitizeSecretText(`failed at https://u:${secretToken}@host.test/path`);
  assert.equal(redacted.includes(secretToken), false);
  assert.equal(redacted, 'failed at https://[REDACTED]@host.test/path');
});

test('Opt1-Fix M1: distinguishes real anti-bot challenges from normal cards, query/script text, empty SERP, and unrecognized pages', async () => {
  // --- Quark ---
  const quarkReq = makeRequest(['--provider', 'quark', '--search', '人机验证'], configFrom({}));

  // 1) Normal cards with page title "人机验证" and card title "账号安全验证指南" -> ok=true
  const quarkNormalWithVerifyText = `<!DOCTYPE html><html><head><title>人机验证</title></head><body>
    <script type="application/json">{"data":{"initialData":{"titleProps":{"content":"账号安全验证指南","dest_url":"https://docs.example.cn/verify-guide"},"summaryProps":{"content":"介绍常见人机验证与安全验证机制"},"sourceProps":{"time":1767225600}}}}</script>
  </body></html>`;
  const qOk = await searchService.search(
    quarkReq,
    configFrom({}),
    async () => new Response(quarkNormalWithVerifyText, { status: 200 }),
  );
  assert.equal(qOk.ok, true);
  assert.equal(qOk.results.length, 1);
  assert.equal(qOk.results[0]?.title, '账号安全验证指南');

  // 2) Explicit empty page echoing query "人机验证" -> ok=true, 0 results
  const quarkEmptyHtml = `<!DOCTYPE html><html><head><title>人机验证</title></head><body>
    <div class="empty">抱歉，没有找到与“人机验证”相关的结果</div>
  </body></html>`;
  const qEmpty = await searchService.search(
    quarkReq,
    configFrom({}),
    async () => new Response(quarkEmptyHtml, { status: 200 }),
  );
  assert.equal(qEmpty.ok, true);
  assert.equal(qEmpty.results.length, 0);

  // 3) Real strong punish challenge (even if body also contains empty text) -> upstream_error
  const quarkPunishHtml = `<html><body><div>没有找到相关结果</div><script>var u="//quark.sm.cn/s/_____tmd_____/punish?x5secdata=xyz";</script></body></html>`;
  const qPunish = await searchService.search(
    quarkReq,
    configFrom({}),
    async () => new Response(quarkPunishHtml, { status: 200 }),
  );
  assert.equal(qPunish.ok, false);
  assert.equal(qPunish.failures[0]?.kind, 'upstream_error');

  // 4) Unrecognized 200 HTML page -> invalid_response
  const qUnknown = await searchService.search(
    quarkReq,
    configFrom({}),
    async () =>
      new Response('<html><body><h1>Service Portal</h1><p>Welcome</p></body></html>', {
        status: 200,
      }),
  );
  assert.equal(qUnknown.ok, false);
  assert.equal(qUnknown.failures[0]?.kind, 'invalid_response');

  // --- Bing ---
  const bingReq = makeRequest(['--provider', 'bing_web', '--search', 'turnstile'], configFrom({}));

  // 1) Normal cards with cf-turnstile-wrapper script -> ok=true
  const bingNormalHtml = `<html><body><script>window.__meta = { cls: "cf-turnstile-wrapper" };</script>
    <ol id="b_results"><li class="b_algo"><h2><a href="https://example.org/t">Cloudflare Turnstile Docs</a></h2><div class="b_caption"><p>How turnstile works.</p></div></li></ol>
  </body></html>`;
  const bOk = await searchService.search(
    bingReq,
    configFrom({}),
    async () => new Response(bingNormalHtml, { status: 200 }),
  );
  assert.equal(bOk.ok, true);
  assert.equal(bOk.results.length, 1);

  // 2) Explicit li.b_no empty page + cf-turnstile-wrapper script string -> ok=true, 0 results
  const bingEmptyWithScript = `<html><body>
    <script>var cfg = "cf-turnstile-wrapper turnstile challenge-platform";</script>
    <ol id="b_results"><li class="b_no"><h1>There are no results for verify you are human</h1></li></ol>
  </body></html>`;
  const bEmpty = await searchService.search(
    bingReq,
    configFrom({}),
    async () => new Response(bingEmptyWithScript, { status: 200 }),
  );
  assert.equal(bEmpty.ok, true);
  assert.equal(bEmpty.results.length, 0);

  // 3) Real Turnstile DOM widget (even if li.b_no also exists) -> upstream_error
  const bingRealTurnstile = `<html><body>
    <ol id="b_results"><li class="b_no"><h1>No results</h1></li></ol>
    <div class="cf-turnstile" data-sitekey="0x4AAAA"></div>
    <script src="https://challenges.cloudflare.com/turnstile/v0/api.js"></script>
  </body></html>`;
  const bBlocked = await searchService.search(
    bingReq,
    configFrom({}),
    async () => new Response(bingRealTurnstile, { status: 200 }),
  );
  assert.equal(bBlocked.ok, false);
  assert.equal(bBlocked.failures[0]?.kind, 'upstream_error');

  // 4) Unrecognized 200 HTML page -> invalid_response
  const bUnknown = await searchService.search(
    bingReq,
    configFrom({}),
    async () =>
      new Response('<html><body><div>Unexpected landing page</div></body></html>', { status: 200 }),
  );
  assert.equal(bUnknown.ok, false);
  assert.equal(bUnknown.failures[0]?.kind, 'invalid_response');
});

test('Opt1-Fix M2: Bing /ck/a validates decoded targets strictly, supports relative wrappers, and never votes on wrapper URLs', async () => {
  const encodeA1 = (target: string): string =>
    `a1${Buffer.from(target, 'utf8')
      .toString('base64')
      .replace(/\+/gu, '-')
      .replace(/\//gu, '_')
      .replace(/=+$/u, '')}`;

  const relValid = `/ck/a?!&amp;u=${encodeA1('https://docs.example.org/guide/intro')}&amp;ntb=1`;
  const absValid = `https://www.bing.com/ck/a?u=${encodeA1('https://keep.example.net/v2/api')}`;
  const badA1 = 'https://www.bing.com/ck/a?u=a1bad';
  const nonA1 = 'https://www.bing.com/ck/a?u=https%3A%2F%2Fdocs.example.org%2F';
  const missingU = 'https://www.bing.com/ck/a?p=123';
  const nestedWrapper = `https://www.bing.com/ck/a?u=${encodeA1('https://www.bing.com/ck/a?u=a1bad')}`;

  assert.equal(decodeBingTargetUrl(relValid), 'https://docs.example.org/guide/intro');
  assert.equal(decodeBingTargetUrl(absValid), 'https://keep.example.net/v2/api');
  assert.equal(decodeBingTargetUrl(badA1), '');
  assert.equal(decodeBingTargetUrl(nonA1), '');
  assert.equal(decodeBingTargetUrl(missingU), '');
  assert.equal(decodeBingTargetUrl(nestedWrapper), '');

  // 1) Sole unresolvable /ck/a row -> fails as invalid_response (all result URLs invalid), never ok=true
  const onlyBadHtml = `<ol id="b_results"><li class="b_algo"><h2><a href="${badA1}">Broken</a></h2></li></ol>`;
  const onlyBadRes = await searchService.search(
    makeRequest(['--provider', 'bing_web', '--search', 'x'], configFrom({})),
    configFrom({}),
    async () => new Response(onlyBadHtml, { status: 200 }),
  );
  assert.equal(onlyBadRes.ok, false);
  assert.equal(onlyBadRes.failures[0]?.kind, 'invalid_response');
  assert.match(onlyBadRes.failures[0]?.reason ?? '', /all result URLs invalid/u);

  // 2) Mixed valid relative /ck/a + invalid /ck/a with exclude_domains & site_path
  const mixedHtml = `<ol id="b_results">
    <li class="b_algo"><h2><a href="${nonA1}">Non-a1 wrapper</a></h2></li>
    <li class="b_algo"><h2><a href="${relValid}">Guide Intro</a></h2><div class="b_caption"><p>Docs intro</p></div></li>
    <li class="b_algo"><h2><a href="${absValid}">Keep API</a></h2><div class="b_caption"><p>API docs</p></div></li>
  </ol>`;

  const exclRes = await searchService.search(
    makeRequest(
      ['--provider', 'bing_web', '--search', 'docs', '--exclude_domains', 'example.org'],
      configFrom({}),
    ),
    configFrom({}),
    async () => new Response(mixedHtml, { status: 200 }),
  );
  assert.equal(exclRes.ok, true);
  assert.equal(exclRes.results.length, 1);
  assert.equal(exclRes.results[0]?.url, 'keep.example.net/v2/api');
  assert.equal(exclRes.providers.bing_web?.dropped_by_reason.invalid_url, 1);
  assert.equal(exclRes.providers.bing_web?.dropped_by_reason.exclude_domains, 1);

  const sitePathRes = await searchService.search(
    makeRequest(
      ['--provider', 'bing_web', '--search', 'docs', '--site_path', 'docs.example.org/guide'],
      configFrom({}),
    ),
    configFrom({}),
    async () => new Response(mixedHtml, { status: 200 }),
  );
  assert.equal(sitePathRes.ok, true);
  assert.equal(sitePathRes.results.length, 1);
  assert.equal(sitePathRes.results[0]?.url, 'docs.example.org/guide/intro');
  assert.equal(sitePathRes.providers.bing_web?.dropped_by_reason.invalid_url, 1);
  assert.equal(sitePathRes.providers.bing_web?.dropped_by_reason.site_path, 1);

  // 3) Cross-provider URL merging uses decoded target URL from relative /ck/a
  const mergeReq = makeRequest(
    ['--provider', 'bing_web,parallel_free', '--search', 'intro'],
    configFrom({}),
  );
  const mergeRes = await searchService.search(mergeReq, configFrom({}), async (input) => {
    const url = String(input);
    if (url.includes('bing.com')) {
      return new Response(
        `<ol id="b_results"><li class="b_algo"><h2><a href="${relValid}">Guide Intro</a></h2></li></ol>`,
        { status: 200 },
      );
    }
    return jsonResponse({
      jsonrpc: '2.0',
      id: 1,
      result: {
        structuredContent: {
          results: [{ url: 'https://docs.example.org/guide/intro', title: 'Guide Intro' }],
        },
      },
    });
  });
  assert.equal(mergeRes.ok, true);
  assert.equal(mergeRes.results.length, 1);
  assert.deepEqual(mergeRes.results[0]?.providers, ['bing_web', 'parallel_free']);
  assert.deepEqual(mergeRes.results[0]?.source_ranks, { bing_web: 1, parallel_free: 1 });
});

test('Opt1-Fix M3: parallel_free streams SSE incrementally without waiting for EOF and validates JSON-RPC envelope & id', async () => {
  type SseMode =
    | 'keep_open_after_result'
    | 'notifications_wrong_id_multiline_chunked'
    | 'unrelated_only_eof'
    | 'hang_without_terminal';
  let mode: SseMode = 'keep_open_after_result';
  const openTimers = new Set<ReturnType<typeof setTimeout>>();

  const server = createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      res.writeHead(200, {
        'content-type': 'text/event-stream',
        'cache-control': 'no-cache',
      });

      if (mode === 'keep_open_after_result') {
        const msg = JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          result: {
            structuredContent: {
              results: [{ url: 'https://example.org/fast-sse', title: 'Fast SSE' }],
            },
          },
        });
        res.write(`event: message\ndata: ${msg}\n\n`);
        // Hold connection open well beyond providerTimeoutMs (600ms)
        const timer = setTimeout(() => {
          openTimers.delete(timer);
          if (!res.destroyed) res.end();
        }, 1800);
        openTimers.add(timer);
        req.on('close', () => {
          clearTimeout(timer);
          openTimers.delete(timer);
        });
        return;
      }

      if (mode === 'notifications_wrong_id_multiline_chunked') {
        // 1) Comment + notification (no id) + wrong id (id: 2)
        res.write(': keepalive\n\n');
        res.write(
          `event: message\ndata: ${JSON.stringify({
            jsonrpc: '2.0',
            method: 'notifications/progress',
            params: { progress: 1 },
          })}\n\n`,
        );
        res.write(
          `event: message\ndata: ${JSON.stringify({
            jsonrpc: '2.0',
            id: 2,
            result: {
              structuredContent: {
                results: [{ url: 'https://wrong-id.example/bad', title: 'Wrong ID' }],
              },
            },
          })}\n\n`,
        );
        // 2) Matching id: 1 split across chunks, multi-line data:, and split CRLF
        const part1 = 'event: message\r\ndata: {"jsonrpc":"2.0",\r';
        const part2 =
          '\ndata: "id":1,\r\ndata: "result":{"structuredContent":{"results":[{"url":"https://right-id.example/good","title":"Right ID"}]}}}\r\n\r\n';
        res.write(part1);
        const timer = setTimeout(() => {
          openTimers.delete(timer);
          if (!res.destroyed) {
            res.write(part2);
            res.end();
          }
        }, 30);
        openTimers.add(timer);
        return;
      }

      if (mode === 'unrelated_only_eof') {
        res.write(
          `data: ${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/log', params: {} })}\n\n`,
        );
        res.write(
          `data: ${JSON.stringify({ jsonrpc: '2.0', id: 99, result: { structuredContent: { results: [] } } })}\n\n`,
        );
        res.end();
        return;
      }

      if (mode === 'hang_without_terminal') {
        res.write(
          `data: ${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/progress', params: {} })}\n\n`,
        );
        const timer = setTimeout(() => {
          openTimers.delete(timer);
          if (!res.destroyed) res.end();
        }, 2000);
        openTimers.add(timer);
        req.on('close', () => {
          clearTimeout(timer);
          openTimers.delete(timer);
        });
      }
    });
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  const cfg = configFrom({ PLATYPUS_PARALLEL_FREE_BASE_URL: `http://127.0.0.1:${port}` });

  try {
    // 1) Completes immediately once id:1 event ends, even though server keeps socket open 1800ms > 600ms timeout
    mode = 'keep_open_after_result';
    const t0 = performance.now();
    const fastRes = await searchService.search(
      makeRequest(['--provider', 'parallel_free', '--search', 'sse'], cfg, { timeoutMs: 600 }),
      cfg,
    );
    const elapsed = performance.now() - t0;
    assert.equal(fastRes.ok, true);
    assert.equal(fastRes.results[0]?.url, 'example.org/fast-sse');
    assert.ok(elapsed < 550, `Expected incremental SSE return before timeout, took ${elapsed}ms`);

    // 2) Skips notifications & id:2, reassembles chunked multiline CRLF id:1
    mode = 'notifications_wrong_id_multiline_chunked';
    const rightRes = await searchService.search(
      makeRequest(['--provider', 'parallel_free', '--search', 'sse'], cfg, { timeoutMs: 1000 }),
      cfg,
    );
    assert.equal(rightRes.ok, true);
    assert.equal(rightRes.results.length, 1);
    assert.equal(rightRes.results[0]?.url, 'right-id.example/good');

    // 3) Only unrelated events before EOF -> invalid_response
    mode = 'unrelated_only_eof';
    const unrelatedRes = await searchService.search(
      makeRequest(['--provider', 'parallel_free', '--search', 'sse'], cfg, { timeoutMs: 1000 }),
      cfg,
    );
    assert.equal(unrelatedRes.ok, false);
    assert.equal(unrelatedRes.failures[0]?.kind, 'invalid_response');

    // 4) No terminal event before timeout -> timeout
    mode = 'hang_without_terminal';
    const timeoutRes = await searchService.search(
      makeRequest(['--provider', 'parallel_free', '--search', 'sse'], cfg, { timeoutMs: 250 }),
      cfg,
    );
    assert.equal(timeoutRes.ok, false);
    assert.equal(timeoutRes.failures[0]?.kind, 'timeout');
    assert.match(timeoutRes.failures[0]?.reason ?? '', /timeout \(250ms\)/u);

    // 5) Plain JSON also enforces jsonrpc:"2.0" and matching id:1
    const jsonReq = makeRequest(
      ['--provider', 'parallel_free', '--search', 'json'],
      configFrom({}),
    );
    const badVersion = await searchService.search(jsonReq, configFrom({}), async () =>
      jsonResponse({
        jsonrpc: '1.0',
        id: 1,
        result: { structuredContent: { results: [] } },
      }),
    );
    assert.equal(badVersion.ok, false);
    assert.equal(badVersion.failures[0]?.kind, 'invalid_response');

    const badId = await searchService.search(jsonReq, configFrom({}), async () =>
      jsonResponse({
        jsonrpc: '2.0',
        id: 2,
        result: { structuredContent: { results: [] } },
      }),
    );
    assert.equal(badId.ok, false);
    assert.equal(badId.failures[0]?.kind, 'invalid_response');
  } finally {
    for (const timer of openTimers) clearTimeout(timer);
    server.close();
  }
});

test('Opt1-Fix M4: MCP structuredContent and content[].text share error-first validation without leaking error text', async () => {
  const req = makeRequest(['--provider', 'parallel_free', '--search', 'mcp'], configFrom({}));
  const secretErrText = 'INTERNAL_BUSY_SECRET_DETAIL_XYZ';

  // 1) structuredContent explicit error with results:[] -> upstream_error, no error body in reason
  const scErr = await searchService.search(req, configFrom({}), async () =>
    jsonResponse({
      jsonrpc: '2.0',
      id: 1,
      result: {
        structuredContent: {
          search_id: 'srch_sc_01',
          type: 'error',
          error: secretErrText,
          results: [],
        },
      },
    }),
  );
  assert.equal(scErr.ok, false);
  assert.equal(scErr.failures[0]?.kind, 'upstream_error');
  assert.equal(scErr.failures[0]?.reason, 'upstream_error; request_id=srch_sc_01');
  assert.equal(JSON.stringify(scErr).includes(secretErrText), false);

  // 2) content[].text explicit error with results:[] -> identical upstream_error semantics
  const textErr = await searchService.search(req, configFrom({}), async () =>
    jsonResponse({
      jsonrpc: '2.0',
      id: 1,
      result: {
        content: [
          {
            type: 'text',
            text: JSON.stringify({
              search_id: 'srch_txt_02',
              type: 'error',
              error: secretErrText,
              results: [],
            }),
          },
        ],
      },
    }),
  );
  assert.equal(textErr.ok, false);
  assert.equal(textErr.failures[0]?.kind, 'upstream_error');
  assert.equal(textErr.failures[0]?.reason, 'upstream_error; request_id=srch_txt_02');
  assert.equal(JSON.stringify(textErr).includes(secretErrText), false);

  // 3) Valid empty results array in structuredContent -> ok=true, 0 results
  const scEmpty = await searchService.search(req, configFrom({}), async () =>
    jsonResponse({
      jsonrpc: '2.0',
      id: 1,
      result: { structuredContent: { results: [] } },
    }),
  );
  assert.equal(scEmpty.ok, true);
  assert.equal(scEmpty.results.length, 0);

  // 4) Missing results array in structuredContent -> invalid_response
  const scMissing = await searchService.search(req, configFrom({}), async () =>
    jsonResponse({
      jsonrpc: '2.0',
      id: 1,
      result: { structuredContent: { status: 'ok' } },
    }),
  );
  assert.equal(scMissing.ok, false);
  assert.equal(scMissing.failures[0]?.kind, 'invalid_response');
});

test('Opt1-Fix G1 + G2: single HTML entity decode on titles and Quark historical Unix timestamp boundaries', async () => {
  // --- G1: Technical doc titles showing HTML entities decode once, matching --title_contains ---
  const bingHtml = `<ol id="b_results"><li class="b_algo">
    <h2><a href="https://docs.example.org/html-entities">HTML Entities: &amp;lt;tag&amp;gt; &amp;amp; &amp;nbsp; Guide</a></h2>
    <div class="b_caption"><p>Entity reference.</p></div>
  </li></ol>`;
  const quarkHtml = `<html><body>
    <script type="application/json">{"data":{"initialData":{"titleProps":{"content":"HTML 实体 &amp;lt;tag&amp;gt; 详解","dest_url":"https://docs.example.cn/entities"},"summaryProps":{"content":"说明 &amp;lt;tag&amp;gt; 用法"},"sourceProps":{"time":1767225600}}}}</script>
  </body></html>`;

  const bingTitleRes = await searchService.search(
    makeRequest(
      ['--provider', 'bing_web', '--search', 'entities', '--title_contains', '&amp;lt;tag&amp;gt;'],
      configFrom({}),
    ),
    configFrom({}),
    async () => new Response(bingHtml, { status: 200 }),
  );
  assert.equal(bingTitleRes.ok, true);
  assert.equal(bingTitleRes.results.length, 1);
  assert.equal(bingTitleRes.results[0]?.title, 'HTML Entities: &lt;tag&gt; &amp; &nbsp; Guide');

  const quarkTitleRes = await searchService.search(
    makeRequest(
      ['--provider', 'quark', '--search', 'entities', '--title_contains', '&amp;lt;tag&amp;gt;'],
      configFrom({}),
    ),
    configFrom({}),
    async () => new Response(quarkHtml, { status: 200 }),
  );
  assert.equal(quarkTitleRes.ok, true);
  assert.equal(quarkTitleRes.results.length, 1);
  assert.equal(quarkTitleRes.results[0]?.title, 'HTML 实体 &lt;tag&gt; 详解');

  // --- G2: Quark historical Unix timestamps (1999-12-31, 1970-01-01, 2100-01-01) vs sentinels (0, -1, out-of-range) ---
  const quarkDatesHtml = `<html><body>
    <script type="application/json">{"data":{"initialData":{"titleProps":{"content":"1999 End","dest_url":"https://hist.example/1999"},"summaryProps":{"content":"s"},"sourceProps":{"time":946684799}}}}</script>
    <script type="application/json">{"data":{"initialData":{"titleProps":{"content":"2000 Start","dest_url":"https://hist.example/2000"},"summaryProps":{"content":"s"},"sourceProps":{"time":946684800}}}}</script>
    <script type="application/json">{"data":{"initialData":{"titleProps":{"content":"Epoch+1","dest_url":"https://hist.example/1970"},"summaryProps":{"content":"s"},"sourceProps":{"time":1}}}}</script>
    <script type="application/json">{"data":{"initialData":{"titleProps":{"content":"Sentinel Zero","dest_url":"https://hist.example/zero"},"summaryProps":{"content":"s"},"sourceProps":{"time":0}}}}</script>
    <script type="application/json">{"data":{"initialData":{"titleProps":{"content":"Sentinel Neg","dest_url":"https://hist.example/neg"},"summaryProps":{"content":"s"},"sourceProps":{"time":-1}}}}</script>
    <script type="application/json">{"data":{"initialData":{"titleProps":{"content":"2100 Max","dest_url":"https://hist.example/2100"},"summaryProps":{"content":"s"},"sourceProps":{"time":4102444800}}}}</script>
    <script type="application/json">{"data":{"initialData":{"titleProps":{"content":"Ms Overflow","dest_url":"https://hist.example/ms"},"summaryProps":{"content":"s"},"sourceProps":{"time":4102444801}}}}</script>
  </body></html>`;

  const q1999 = await searchService.search(
    makeRequest(
      ['--provider', 'quark', '--search', 'y2k', '--between', '1999-12-31,1999-12-31'],
      configFrom({}),
    ),
    configFrom({}),
    async () => new Response(quarkDatesHtml, { status: 200 }),
  );
  assert.equal(q1999.ok, true);
  assert.equal(q1999.results.length, 1);
  assert.equal(q1999.results[0]?.url, 'hist.example/1999');
  assert.equal(q1999.results[0]?.published_at, '1999-12-31T23:59:59.000Z');
  assert.equal(q1999.providers.quark?.dropped_by_reason.unknown_date, 3); // 0, -1, 4102444801
  assert.equal(q1999.providers.quark?.dropped_by_reason.outside_dates, 3); // 2000, 1970, 2100

  const qUnfiltered = await searchService.search(
    makeRequest(['--provider', 'quark', '--search', 'y2k', '--limit', '10'], configFrom({})),
    configFrom({}),
    async () => new Response(quarkDatesHtml, { status: 200 }),
  );
  const byUrl = new Map(qUnfiltered.results.map((r) => [r.url, r.published_at]));
  assert.equal(byUrl.get('hist.example/1999'), '1999-12-31T23:59:59.000Z');
  assert.equal(byUrl.get('hist.example/2000'), '2000-01-01T00:00:00.000Z');
  assert.equal(byUrl.get('hist.example/1970'), '1970-01-01T00:00:01.000Z');
  assert.equal(byUrl.get('hist.example/2100'), '2100-01-01T00:00:00.000Z');
  assert.equal(byUrl.get('hist.example/zero'), null);
  assert.equal(byUrl.get('hist.example/neg'), null);
  assert.equal(byUrl.get('hist.example/ms'), null);
});

test('Opt1-Fix Regression: all 14 providers merge same URL with default and overridden RRF coefficients', async () => {
  const sharedUrl = 'https://shared-14.example.org/spec';
  const mock14Fetch: typeof fetch = async (input) => {
    const url = String(input);
    if (url.includes('bing.com')) {
      return new Response(
        `<ol id="b_results"><li class="b_algo"><h2><a href="${sharedUrl}">Spec</a></h2></li></ol>`,
        { status: 200 },
      );
    }
    if (url.includes('quark.sm.cn')) {
      return new Response(
        `<script type="application/json">{"data":{"initialData":{"titleProps":{"content":"Spec","dest_url":"${sharedUrl}"}}}}</script>`,
        { status: 200 },
      );
    }
    if (url.includes('mcp.parallel.ai')) {
      return jsonResponse({
        jsonrpc: '2.0',
        id: 1,
        result: { structuredContent: { results: [{ url: sharedUrl, title: 'Spec' }] } },
      });
    }
    if (url.includes('brave.com')) {
      return jsonResponse({ web: { results: [{ url: sharedUrl, title: 'Spec' }] } });
    }
    if (url.includes('ydc-index.io')) {
      return jsonResponse({ results: { web: [{ url: sharedUrl, title: 'Spec' }] } });
    }
    if (url.includes('anysearch')) {
      return jsonResponse({ code: 0, data: { results: [{ url: sharedUrl, title: 'Spec' }] } });
    }
    if (url.includes('tinyfish')) {
      return jsonResponse({ results: [{ url: sharedUrl, title: 'Spec' }] });
    }
    if (url.includes('linkup')) {
      return jsonResponse({ results: [{ url: sharedUrl, name: 'Spec', content: 'S' }] });
    }
    return jsonResponse({ results: [{ url: sharedUrl, title: 'Spec' }] });
  };

  const defaultCfg = allKeysConfig();
  const defaultRes = await searchService.search(
    makeRequest(['--provider', 'all', '--search', 'spec'], defaultCfg),
    defaultCfg,
    mock14Fetch,
  );
  assert.equal(defaultRes.ok, true);
  assert.equal(defaultRes.successful_providers.length, 14);
  assert.equal(defaultRes.results.length, 1);
  assert.equal(Object.keys(defaultRes.results[0]?.source_ranks ?? {}).length, 14);
  // Sum of default coefficients: A(5*1.5=7.5) + B(1+1+0.8+0.5+0.5+0.5=4.3) + C(0.8+0.5+0.5=1.8) = 13.6
  assert.ok(Math.abs((defaultRes.results[0]?.score ?? 0) - 13.6 / 61) < 1e-12);

  const overrideCfg = allKeysConfig({
    PLATYPUS_RRF_COEFFICIENTS: JSON.stringify({
      parallel_free: 2,
      bing_web: 1.25,
      quark: 0.25,
    }),
  });
  const overrideRes = await searchService.search(
    makeRequest(['--provider', 'all', '--search', 'spec'], overrideCfg),
    overrideCfg,
    mock14Fetch,
  );
  // Sum: 7.5 + 4.3 + (2 + 1.25 + 0.25) = 15.3
  assert.ok(Math.abs((overrideRes.results[0]?.score ?? 0) - 15.3 / 61) < 1e-12);
});

test('Opt1-Fix2 M1: strong challenges win over cards, comments/script templates never vote, and isolated class/query echo stays empty', async () => {
  // --- Bing ---
  const bingReq = makeRequest(['--provider', 'bing_web', '--search', 'test'], configFrom({}));

  // 1) Challenge form + commented-out b_algo -> upstream_error (never ok=true)
  const bingChallengeWithCommentCard = `
    <form id="challenge-form" action="/turing/captcha/"><p>Verify you are human</p></form>
    <!-- <li class="b_algo"><h2><a href="https://docs.example.org/guide/test">Doc</a></h2></li> -->
  `;
  const b1 = await searchService.search(
    bingReq,
    configFrom({}),
    async () => new Response(bingChallengeWithCommentCard, { status: 200 }),
  );
  assert.equal(b1.ok, false);
  assert.equal(b1.failures[0]?.kind, 'upstream_error');
  assert.equal(b1.providers.bing_web?.received, 0);

  // 2) Challenge form + script template containing b_algo -> upstream_error
  const bingChallengeWithScriptCard = `
    <form id="challenge-form" action="/turing/captcha/"><p>Verify you are human</p></form>
    <script>const tpl = \`<li class="b_algo"><h2><a href="https://docs.example.org/guide/test">Doc</a></h2></li>\`;</script>
  `;
  const b2 = await searchService.search(
    bingReq,
    configFrom({}),
    async () => new Response(bingChallengeWithScriptCard, { status: 200 }),
  );
  assert.equal(b2.ok, false);
  assert.equal(b2.failures[0]?.kind, 'upstream_error');

  // 3) Comment-only and script-template-only b_algo (no challenge, no b_no) -> invalid_response (zero votes)
  const bCommentOnly = await searchService.search(
    bingReq,
    configFrom({}),
    async () =>
      new Response(
        '<html><body><!-- <li class="b_algo"><h2><a href="https://docs.example.org/guide/test">Doc</a></h2></li> --></body></html>',
        { status: 200 },
      ),
  );
  assert.equal(bCommentOnly.ok, false);
  assert.equal(bCommentOnly.failures[0]?.kind, 'invalid_response');

  const bScriptOnly = await searchService.search(
    bingReq,
    configFrom({}),
    async () =>
      new Response(
        '<html><body><script>var tpl = `<li class="b_algo"><h2><a href="https://docs.example.org/guide/test">Doc</a></h2></li>`;</script></body></html>',
        { status: 200 },
      ),
  );
  assert.equal(bScriptOnly.ok, false);
  assert.equal(bScriptOnly.failures[0]?.kind, 'invalid_response');

  // 4) Real Turnstile widget coexisting with real li.b_algo -> upstream_error
  const bingTurnstilePlusCard = `<html><body>
    <div class="cf-turnstile" data-sitekey="0x4AAAA"></div>
    <script src="https://challenges.cloudflare.com/turnstile/v0/api.js"></script>
    <ol id="b_results"><li class="b_algo"><h2><a href="https://docs.example.org/guide/real">Real</a></h2></li></ol>
  </body></html>`;
  const bTurnstile = await searchService.search(
    bingReq,
    configFrom({}),
    async () => new Response(bingTurnstilePlusCard, { status: 200 }),
  );
  assert.equal(bTurnstile.ok, false);
  assert.equal(bTurnstile.failures[0]?.kind, 'upstream_error');

  // 5) Normal Bing search form with ?q=captcha + real card -> ok=true
  const bingSearchCaptchaQuery = `<html><body>
    <form id="sb_form" action="/search?q=captcha"><input name="q" value="captcha"></form>
    <ol id="b_results"><li class="b_algo"><h2><a href="https://docs.example.org/captcha-guide">Captcha Guide</a></h2></li></ol>
  </body></html>`;
  const bNormalCaptchaQuery = await searchService.search(
    bingReq,
    configFrom({}),
    async () => new Response(bingSearchCaptchaQuery, { status: 200 }),
  );
  assert.equal(bNormalCaptchaQuery.ok, true);
  assert.equal(bNormalCaptchaQuery.results.length, 1);

  // --- Quark ---
  const quarkReq = makeRequest(['--provider', 'quark', '--search', 'baxia-dialog'], configFrom({}));
  const normalCard =
    '<script type="application/json">{"data":{"initialData":{"titleProps":{"content":"Normal Card","dest_url":"https://docs.example.cn/card"},"summaryProps":{"content":"Summary"},"sourceProps":{"time":1767225600}}}}</script>';
  const punishScript =
    '<script>var url="//quark.sm.cn//s/_____tmd_____/punish?x5secdata=abc";window._config_={"action":"captcha"};</script>';

  // 1) Punish script + normal JSON card (both orders) -> upstream_error
  for (const html of [`${punishScript}${normalCard}`, `${normalCard}${punishScript}`]) {
    const qPunishWithCard = await searchService.search(
      quarkReq,
      configFrom({}),
      async () => new Response(`<html><body>${html}</body></html>`, { status: 200 }),
    );
    assert.equal(qPunishWithCard.ok, false);
    assert.equal(qPunishWithCard.failures[0]?.kind, 'upstream_error');
  }

  // 2) Real baxia-dialog DOM element + normal JSON card -> upstream_error
  const qDomWithCard = await searchService.search(
    quarkReq,
    configFrom({}),
    async () =>
      new Response(`<html><body><div class="baxia-dialog"></div>${normalCard}</body></html>`, {
        status: 200,
      }),
  );
  assert.equal(qDomWithCard.ok, false);
  assert.equal(qDomWithCard.failures[0]?.kind, 'upstream_error');

  // 3) Reverse tests: query echo in <title> or isolated script string + empty page -> ok=true, 0 results
  const qEchoEmpty = await searchService.search(
    quarkReq,
    configFrom({}),
    async () => new Response('<title>baxia-dialog</title><div>暂无搜索结果</div>', { status: 200 }),
  );
  assert.equal(qEchoEmpty.ok, true);
  assert.equal(qEchoEmpty.results.length, 0);

  const qScriptClsEmpty = await searchService.search(
    quarkReq,
    configFrom({}),
    async () =>
      new Response('<script>var cls="baxia-dialog"</script><div>暂无搜索结果</div>', {
        status: 200,
      }),
  );
  assert.equal(qScriptClsEmpty.ok, true);
  assert.equal(qScriptClsEmpty.results.length, 0);

  // 4) 8 normal cards with first card title & page title set to "人机验证" + normal baxia-dialog JS string -> 8 rows
  const eightCards = Array.from({ length: 8 }, (_, idx) => {
    const title = idx === 0 ? '人机验证' : `Node.js fetch 教程 ${idx + 1}`;
    return `<script type="application/json">{"data":{"initialData":{"titleProps":{"content":"${title}","dest_url":"https://docs.example.cn/fetch-${idx + 1}"},"summaryProps":{"content":"摘要 ${idx + 1}"},"sourceProps":{"time":1767225600}}}}</script>`;
  }).join('\n');
  const qEight = await searchService.search(
    makeRequest(
      ['--provider', 'quark', '--search', 'Node.js fetch', '--limit', '10'],
      configFrom({}),
    ),
    configFrom({}),
    async () =>
      new Response(
        `<!DOCTYPE html><html><head><title>人机验证</title></head><body><script>var cls="baxia-dialog";</script>${eightCards}</body></html>`,
        { status: 200 },
      ),
  );
  assert.equal(qEight.ok, true);
  assert.equal(qEight.providers.quark?.received, 8);
  assert.equal(qEight.results.length, 8);
});

test('Opt1-Fix2 M2: Bing /ck/a rejects truncated UTF-8 and malformed Base64URL padding while preserving valid non-ASCII URLs', async () => {
  const validNonAscii = 'https://docs.example.org/guide/test中';
  const validNonAsciiB64 = Buffer.from(validNonAscii, 'utf8').toString('base64url');
  const truncatedUtf8B64 = validNonAsciiB64.slice(0, -1);
  // Canonical Base64URL wrapping truncated UTF-8 bytes (0xe4 0xb8)
  const canonicalTruncatedUtf8B64 = Buffer.concat([
    Buffer.from('https://docs.example.org/guide/test', 'utf8'),
    Buffer.from([0xe4, 0xb8]),
  ]).toString('base64url');
  const badTrailingPadB64 = `${Buffer.from('https://example.org/a', 'utf8').toString('base64url')}A=`;
  const validPaddedB64 = Buffer.from('https://example.org/ab', 'utf8')
    .toString('base64')
    .replace(/\+/gu, '-')
    .replace(/\//gu, '_');

  const validNonAsciiHref = `/ck/a?u=a1${validNonAsciiB64}`;
  const truncatedHref = `/ck/a?u=a1${truncatedUtf8B64}`;
  const canonicalTruncatedHref = `/ck/a?u=a1${canonicalTruncatedUtf8B64}`;
  const badPadHref = `/ck/a?u=a1${badTrailingPadB64}`;
  const validPaddedHref = `/ck/a?u=a1${validPaddedB64}`;

  assert.equal(
    decodeBingTargetUrl(validNonAsciiHref),
    'https://docs.example.org/guide/test%E4%B8%AD',
  );
  assert.equal(decodeBingTargetUrl(validPaddedHref), 'https://example.org/ab');
  assert.equal(decodeBingTargetUrl(truncatedHref), '');
  assert.equal(decodeBingTargetUrl(canonicalTruncatedHref), '');
  assert.equal(decodeBingTargetUrl(badPadHref), '');

  const req = makeRequest(['--provider', 'bing_web', '--search', 'utf8'], configFrom({}));

  // 1) Sole truncated UTF-8 row -> invalid_url:1, fails as invalid_response (never emits %EF%BF%BD)
  for (const href of [truncatedHref, canonicalTruncatedHref, badPadHref]) {
    const html = `<ol id="b_results"><li class="b_algo"><h2><a href="${href}">Broken</a></h2></li></ol>`;
    const res = await searchService.search(
      req,
      configFrom({}),
      async () => new Response(html, { status: 200 }),
    );
    assert.equal(res.ok, false);
    assert.equal(res.failures[0]?.kind, 'invalid_response');
    assert.match(res.failures[0]?.reason ?? '', /all result URLs invalid/u);
    assert.equal(res.providers.bing_web?.dropped_by_reason.invalid_url, 1);
    assert.equal(JSON.stringify(res).includes('%EF%BF%BD'), false);
  }

  // 2) Mixed valid non-ASCII + corrupted rows -> valid non-ASCII kept, bad rows counted as invalid_url
  const mixedHtml = `<ol id="b_results">
    <li class="b_algo"><h2><a href="${truncatedHref}">Truncated</a></h2></li>
    <li class="b_algo"><h2><a href="${badPadHref}">Bad Pad</a></h2></li>
    <li class="b_algo"><h2><a href="${validNonAsciiHref}">Valid UTF-8</a></h2><div class="b_caption"><p>OK</p></div></li>
  </ol>`;
  const mixedRes = await searchService.search(
    req,
    configFrom({}),
    async () => new Response(mixedHtml, { status: 200 }),
  );
  assert.equal(mixedRes.ok, true);
  assert.equal(mixedRes.results.length, 1);
  assert.equal(mixedRes.results[0]?.url, 'docs.example.org/guide/test%E4%B8%AD');
  assert.equal(mixedRes.providers.bing_web?.dropped_by_reason.invalid_url, 2);
});

test('Opt1-Fix2 M3: parallel_free dispatches CR-only SSE events immediately while keeping connection open and preserving split CRLF', async () => {
  type CrMode =
    | 'cr_only_keep_open'
    | 'cr_split_keep_open'
    | 'crlf_boundary_split'
    | 'unterminated_eof';
  let mode: CrMode = 'cr_only_keep_open';
  const openTimers = new Set<ReturnType<typeof setTimeout>>();
  let observedEarlyClose = false;

  const server = createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      res.writeHead(200, {
        'content-type': 'text/event-stream',
        'cache-control': 'no-cache',
      });

      const makeMsg = (id: number, url: string) =>
        JSON.stringify({
          jsonrpc: '2.0',
          id,
          result: {
            structuredContent: {
              results: [{ url, title: `Result ${id}` }],
            },
          },
        });

      if (mode === 'cr_only_keep_open') {
        observedEarlyClose = false;
        res.write(`data: ${makeMsg(1, 'https://example.org/cr-only')}\r\r`);
        const timer = setTimeout(() => {
          openTimers.delete(timer);
          if (!res.destroyed) res.end();
        }, 1800);
        openTimers.add(timer);
        res.on('close', () => {
          if (!res.writableEnded) observedEarlyClose = true;
          clearTimeout(timer);
          openTimers.delete(timer);
        });
        return;
      }

      if (mode === 'cr_split_keep_open') {
        res.write(`data: ${makeMsg(1, 'https://example.org/cr-split')}\r`);
        const t1 = setTimeout(() => {
          openTimers.delete(t1);
          if (!res.destroyed) res.write('\r');
        }, 25);
        const t2 = setTimeout(() => {
          openTimers.delete(t2);
          if (!res.destroyed) res.end();
        }, 1800);
        openTimers.add(t1);
        openTimers.add(t2);
        res.on('close', () => {
          clearTimeout(t1);
          clearTimeout(t2);
          openTimers.delete(t1);
          openTimers.delete(t2);
        });
        return;
      }

      if (mode === 'crlf_boundary_split') {
        // Split CRLF across the blank-line boundary after id:2, followed by id:1
        res.write(`data: ${makeMsg(2, 'https://example.org/wrong-2')}\r\n\r`);
        const t1 = setTimeout(() => {
          openTimers.delete(t1);
          if (!res.destroyed) {
            res.write(
              `\ndata: ${makeMsg(1, 'https://example.org/right-after-crlf-split')}\r\n\r\n`,
            );
          }
        }, 25);
        const t2 = setTimeout(() => {
          openTimers.delete(t2);
          if (!res.destroyed) res.end();
        }, 1800);
        openTimers.add(t1);
        openTimers.add(t2);
        res.on('close', () => {
          clearTimeout(t1);
          clearTimeout(t2);
          openTimers.delete(t1);
          openTimers.delete(t2);
        });
        return;
      }

      if (mode === 'unterminated_eof') {
        res.write(`data: ${makeMsg(1, 'https://example.org/unterminated')}`);
        res.end();
      }
    });
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  const cfg = configFrom({ PLATYPUS_PARALLEL_FREE_BASE_URL: `http://127.0.0.1:${port}` });

  try {
    // 1) \r\r terminates event immediately without waiting for 1800ms EOF or timing out at 600ms
    mode = 'cr_only_keep_open';
    const t0 = performance.now();
    const crRes = await searchService.search(
      makeRequest(['--provider', 'parallel_free', '--search', 'cr'], cfg, { timeoutMs: 600 }),
      cfg,
    );
    const elapsed = performance.now() - t0;
    assert.equal(crRes.ok, true);
    assert.equal(crRes.results[0]?.url, 'example.org/cr-only');
    assert.ok(elapsed < 550, `Expected CR-only SSE to return before timeout, took ${elapsed}ms`);
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(observedEarlyClose, true);

    // 2) Split \r + \r across chunks with keep-open stream
    mode = 'cr_split_keep_open';
    const t1 = performance.now();
    const crSplitRes = await searchService.search(
      makeRequest(['--provider', 'parallel_free', '--search', 'cr-split'], cfg, { timeoutMs: 600 }),
      cfg,
    );
    assert.equal(crSplitRes.ok, true);
    assert.equal(crSplitRes.results[0]?.url, 'example.org/cr-split');
    assert.ok(performance.now() - t1 < 550);

    // 3) Split CRLF at blank-line boundary doesn't corrupt subsequent matching id:1 event
    mode = 'crlf_boundary_split';
    const crlfRes = await searchService.search(
      makeRequest(['--provider', 'parallel_free', '--search', 'crlf-split'], cfg, {
        timeoutMs: 600,
      }),
      cfg,
    );
    assert.equal(crlfRes.ok, true);
    assert.equal(crlfRes.results[0]?.url, 'example.org/right-after-crlf-split');

    // 4) Single unterminated line followed by EOF -> invalid_response
    mode = 'unterminated_eof';
    const untermRes = await searchService.search(
      makeRequest(['--provider', 'parallel_free', '--search', 'unterm'], cfg, { timeoutMs: 600 }),
      cfg,
    );
    assert.equal(untermRes.ok, false);
    assert.equal(untermRes.failures[0]?.kind, 'invalid_response');
  } finally {
    for (const timer of openTimers) clearTimeout(timer);
    server.close();
  }
});

test('Opt1-Fix2 M4: MCP conflict between empty results and explicit tool error fails across all payload orders and in --provider all', async () => {
  const req = makeRequest(
    ['--provider', 'parallel_free', '--search', 'mcp-conflict'],
    configFrom({}),
  );
  const secretErr = 'BUSY_CONFLICT_SECRET_42';
  const errPayload = { type: 'error', error: secretErr, results: [] };
  const emptyPayload = { results: [] };

  // 1) structuredContent results:[] + content[].text explicit error -> upstream_error
  const dualConflict = await searchService.search(req, configFrom({}), async () =>
    jsonResponse({
      jsonrpc: '2.0',
      id: 1,
      result: {
        structuredContent: emptyPayload,
        content: [{ type: 'text', text: JSON.stringify(errPayload) }],
      },
    }),
  );
  assert.equal(dualConflict.ok, false);
  assert.equal(dualConflict.failures[0]?.kind, 'upstream_error');
  assert.equal(JSON.stringify(dualConflict).includes(secretErr), false);

  // 2) Reverse dual payload: structuredContent explicit error + content[].text results:[] -> upstream_error
  const dualReverse = await searchService.search(req, configFrom({}), async () =>
    jsonResponse({
      jsonrpc: '2.0',
      id: 1,
      result: {
        structuredContent: errPayload,
        content: [{ type: 'text', text: JSON.stringify(emptyPayload) }],
      },
    }),
  );
  assert.equal(dualReverse.ok, false);
  assert.equal(dualReverse.failures[0]?.kind, 'upstream_error');
  assert.equal(JSON.stringify(dualReverse).includes(secretErr), false);

  // 3) Two content[].text blocks in both orders -> both upstream_error
  for (const blocks of [
    [emptyPayload, errPayload],
    [errPayload, emptyPayload],
  ]) {
    const res = await searchService.search(req, configFrom({}), async () =>
      jsonResponse({
        jsonrpc: '2.0',
        id: 1,
        result: {
          content: blocks.map((b) => ({ type: 'text', text: JSON.stringify(b) })),
        },
      }),
    );
    assert.equal(res.ok, false);
    assert.equal(res.failures[0]?.kind, 'upstream_error');
    assert.equal(JSON.stringify(res).includes(secretErr), false);
  }

  // 4) Text-only path controls: valid empty [] -> ok=true; missing results -> invalid_response
  const textEmpty = await searchService.search(req, configFrom({}), async () =>
    jsonResponse({
      jsonrpc: '2.0',
      id: 1,
      result: { content: [{ type: 'text', text: JSON.stringify({ results: [] }) }] },
    }),
  );
  assert.equal(textEmpty.ok, true);
  assert.equal(textEmpty.results.length, 0);

  const textMissing = await searchService.search(req, configFrom({}), async () =>
    jsonResponse({
      jsonrpc: '2.0',
      id: 1,
      result: { content: [{ type: 'text', text: JSON.stringify({ status: 'ok' }) }] },
    }),
  );
  assert.equal(textMissing.ok, false);
  assert.equal(textMissing.failures[0]?.kind, 'invalid_response');

  // 5) --provider all with no keys, Bing & Quark HTTP 503, parallel_free dual conflict -> ok=false (no false success)
  const allReq = makeRequest(['--provider', 'all', '--search', 'conflict'], configFrom({}));
  const allRes = await searchService.search(allReq, configFrom({}), async (input) => {
    const url = String(input);
    if (url.includes('mcp.parallel.ai')) {
      return jsonResponse({
        jsonrpc: '2.0',
        id: 1,
        result: {
          structuredContent: { results: [] },
          content: [{ type: 'text', text: JSON.stringify(errPayload) }],
        },
      });
    }
    return new Response('service unavailable', { status: 503 });
  });
  assert.equal(allRes.ok, false);
  assert.deepEqual(allRes.successful_providers, []);
  assert.equal(allRes.skipped.length, 11);
  assert.equal(allRes.failures.length, 3);
  assert.equal(allRes.failures.find((f) => f.provider === 'parallel_free')?.kind, 'upstream_error');
  assert.equal(JSON.stringify(allRes).includes(secretErr), false);
});

test('Opt1-Fix2 G2: Quark rejects fractional Unix seconds below 1 (1970-01-01T00:00:01Z lower bound)', async () => {
  const html = `<html><body>
    <script type="application/json">{"data":{"initialData":{"titleProps":{"content":"Subsecond 0.5","dest_url":"https://hist.example/half"},"summaryProps":{"content":"s"},"sourceProps":{"time":0.5}}}}</script>
    <script type="application/json">{"data":{"initialData":{"titleProps":{"content":"Subsecond 0.999","dest_url":"https://hist.example/near1"},"summaryProps":{"content":"s"},"sourceProps":{"time":0.999}}}}</script>
    <script type="application/json">{"data":{"initialData":{"titleProps":{"content":"Exact 1s","dest_url":"https://hist.example/one"},"summaryProps":{"content":"s"},"sourceProps":{"time":1}}}}</script>
  </body></html>`;

  const filtered = await searchService.search(
    makeRequest(
      ['--provider', 'quark', '--search', 'epoch', '--between', '1970-01-01,1970-01-01'],
      configFrom({}),
    ),
    configFrom({}),
    async () => new Response(html, { status: 200 }),
  );
  assert.equal(filtered.ok, true);
  assert.equal(filtered.results.length, 1);
  assert.equal(filtered.results[0]?.url, 'hist.example/one');
  assert.equal(filtered.results[0]?.published_at, '1970-01-01T00:00:01.000Z');
  assert.equal(filtered.providers.quark?.dropped_by_reason.unknown_date, 2);

  const unfiltered = await searchService.search(
    makeRequest(['--provider', 'quark', '--search', 'epoch', '--limit', '10'], configFrom({})),
    configFrom({}),
    async () => new Response(html, { status: 200 }),
  );
  const byUrl = new Map(unfiltered.results.map((r) => [r.url, r.published_at]));
  assert.equal(byUrl.get('hist.example/half'), null);
  assert.equal(byUrl.get('hist.example/near1'), null);
  assert.equal(byUrl.get('hist.example/one'), '1970-01-01T00:00:01.000Z');
});

test('Opt1-Fix3 M1-1: HTML attribute whitespace around = and unquoted values preserve challenge detection in single and all modes', async () => {
  const bingReq = makeRequest(['--provider', 'bing_web', '--search', 'test'], configFrom({}));
  const quarkReq = makeRequest(['--provider', 'quark', '--search', 'test'], configFrom({}));
  const allReq = makeRequest(['--provider', 'all', '--search', 'test'], configFrom({}));

  const bingCard =
    '<ol id="b_results"><li class="b_algo"><h2><a href="https://docs.example.org/guide/real">Real</a></h2></li></ol>';
  const quarkCard =
    '<script type="application/json">{"data":{"initialData":{"titleProps":{"content":"Real","dest_url":"https://docs.example.cn/real"},"summaryProps":{"content":"Summary"},"sourceProps":{"time":1767225600}}}}</script>';

  // 1) Bing: spaces around '=' and unquoted attributes with empty b_no or real card -> upstream_error
  for (const html of [
    '<form action = "/turing/captcha/">Verify you are human</form><li class="b_no">No results</li>',
    '<form action=/turing/captcha/>Verify you are human</form><li class=b_no>No results</li>',
    `<form action = "/turing/captcha/">Verify you are human</form>${bingCard}`,
    `<div class = "cf-turnstile" data-sitekey="test"></div>${bingCard}`,
    `<div class=cf-turnstile data-sitekey=test></div>${bingCard}`,
    `<script src = "https://challenges.cloudflare.com/turnstile/v0/api.js"></script>${bingCard}`,
  ]) {
    const res = await searchService.search(
      bingReq,
      configFrom({}),
      async () => new Response(html, { status: 200 }),
    );
    assert.equal(res.ok, false);
    assert.equal(res.failures[0]?.kind, 'upstream_error');
  }

  // 2) Bing under --provider all with spaces around '=' -> ok=false, successful_providers=[]
  const allBingRes = await searchService.search(allReq, configFrom({}), async (input) => {
    const url = String(input);
    if (url.includes('bing.com')) {
      return new Response(
        '<form action = "/turing/captcha/">Verify you are human</form><li class="b_no">No results</li>',
        { status: 200 },
      );
    }
    return new Response('unavailable', { status: 503 });
  });
  assert.equal(allBingRes.ok, false);
  assert.deepEqual(allBingRes.successful_providers, []);
  assert.equal(allBingRes.failures.find((f) => f.provider === 'bing_web')?.kind, 'upstream_error');

  // 3) Bing control: normal /search?q=captcha form (with whitespace around =) + card -> ok=true, 1 result
  const bingNormal = await searchService.search(
    bingReq,
    configFrom({}),
    async () =>
      new Response(
        `<form id = "sb_form" action = "/search?q=captcha"><input name = q value = captcha></form>
        <ol id="b_results"><li class = "b_algo"><h2><a href = "https://docs.example.org/captcha-guide">Captcha Guide</a ></h2 ></li ></ol>`,
        { status: 200 },
      ),
  );
  assert.equal(bingNormal.ok, true);
  assert.equal(bingNormal.results.length, 1);
  assert.equal(bingNormal.results[0]?.url, 'docs.example.org/captcha-guide');

  // 4) Quark: spaces around '=' and unquoted attributes with empty text or real card -> upstream_error
  for (const html of [
    '<div class = "baxia-dialog"></div><div>暂无搜索结果</div>',
    '<div class=baxia-dialog></div><div>暂无搜索结果</div>',
    `<div class = "baxia-dialog"></div>${quarkCard}`,
    `<div class=baxia-dialog></div>${quarkCard}`,
    `<form action = "/s/_____tmd_____/punish"></form>${quarkCard}`,
  ]) {
    const res = await searchService.search(
      quarkReq,
      configFrom({}),
      async () => new Response(html, { status: 200 }),
    );
    assert.equal(res.ok, false);
    assert.equal(res.failures[0]?.kind, 'upstream_error');
  }

  // 5) Quark under --provider all with spaces around '=' -> ok=false, successful_providers=[]
  const allQuarkRes = await searchService.search(allReq, configFrom({}), async (input) => {
    const url = String(input);
    if (url.includes('quark.sm.cn')) {
      return new Response('<div class = "baxia-dialog"></div><div>暂无搜索结果</div>', {
        status: 200,
      });
    }
    return new Response('unavailable', { status: 503 });
  });
  assert.equal(allQuarkRes.ok, false);
  assert.deepEqual(allQuarkRes.successful_providers, []);
  assert.equal(allQuarkRes.failures.find((f) => f.provider === 'quark')?.kind, 'upstream_error');
});

test('Opt1-Fix3 M1-2: </script > end tags with whitespace strip Bing templates and preserve Quark punish config detection', async () => {
  const bingReq = makeRequest(['--provider', 'bing_web', '--search', 'test'], configFrom({}));
  const quarkReq = makeRequest(['--provider', 'quark', '--search', 'test'], configFrom({}));

  // 1) Bing script template closed with </script > + b_no -> ok=true, 0 results (never votes)
  for (const closeTag of ['</script >', '</script\t\n>', '</script>']) {
    const emptyRes = await searchService.search(
      bingReq,
      configFrom({}),
      async () =>
        new Response(
          `<script>const tpl=\`<li class="b_algo"><h2><a href="https://docs.example.org/guide/test">Doc</a></h2></li>\`;${closeTag}<li class="b_no">No results</li>`,
          { status: 200 },
        ),
    );
    assert.equal(emptyRes.ok, true);
    assert.equal(emptyRes.providers.bing_web?.received, 0);
    assert.equal(emptyRes.results.length, 0);

    // Without b_no -> invalid_response (never votes on script template)
    const noEmptyRes = await searchService.search(
      bingReq,
      configFrom({}),
      async () =>
        new Response(
          `<script>const tpl=\`<li class="b_algo"><h2><a href="https://docs.example.org/guide/test">Doc</a></h2></li>\`;${closeTag}`,
          { status: 200 },
        ),
    );
    assert.equal(noEmptyRes.ok, false);
    assert.equal(noEmptyRes.failures[0]?.kind, 'invalid_response');
  }

  // 2) Quark: normal JSON card + punish script closed with </script > (both orders) -> upstream_error
  const normalCard =
    '<script type = "application/json">{"data":{"initialData":{"titleProps":{"content":"Card","dest_url":"https://docs.example.cn/card"},"summaryProps":{"content":"Summary"},"sourceProps":{"time":1767225600}}}}</script >';
  for (const closeTag of ['</script >', '</script\n>', '</script>']) {
    const punishScript = `<script>window._config_={"action":"captcha"};${closeTag}`;
    for (const html of [`${normalCard}${punishScript}`, `${punishScript}${normalCard}`]) {
      const res = await searchService.search(
        quarkReq,
        configFrom({}),
        async () => new Response(`<html><body>${html}</body></html>`, { status: 200 }),
      );
      assert.equal(res.ok, false);
      assert.equal(res.failures[0]?.kind, 'upstream_error');
    }
  }

  // 3) Quark control: normal JSON card with spaces around = and </script > -> ok=true, 1 result
  const cardOk = await searchService.search(
    quarkReq,
    configFrom({}),
    async () => new Response(`<html><body>${normalCard}</body></html>`, { status: 200 }),
  );
  assert.equal(cardOk.ok, true);
  assert.equal(cardOk.results.length, 1);
  assert.equal(cardOk.results[0]?.url, 'docs.example.cn/card');
});

test('Opt1-Fix3 M1-3: Quark distinguishes query echo in non-JSON scripts from real punish configs and redirects', async () => {
  const eightCards = Array.from({ length: 8 }, (_, idx) => {
    return `<script type="application/json">{"data":{"initialData":{"titleProps":{"content":"Node.js fetch 教程 ${idx + 1}","dest_url":"https://docs.example.cn/fetch-${idx + 1}"},"summaryProps":{"content":"摘要 ${idx + 1}"},"sourceProps":{"time":1767225600}}}}</script>`;
  }).join('\n');

  // 1) Controlled query-echo mutations in inline page script (with and without interstitial <title>) retain all 8 cards
  const echoedQueries = [
    'rgv587_flag: 是什么',
    '?x5secdata= 是什么',
    '_____tmd_____/punish 是什么',
    'window._config_={"action":"captcha"}',
    '//quark.sm.cn/s/_____tmd_____/punish?x5secdata=abc',
  ];
  for (const qText of echoedQueries) {
    for (const pageTitle of ['Node.js fetch', '人机验证']) {
      const html = `<!DOCTYPE html><html><head><title>${pageTitle}</title></head><body>
        <script>
          var cleanRe = /['"]/g;
          window.__PAGE_STATE__ = {
            query: ${JSON.stringify(qText)},
            pageUrl: "https://quark.sm.cn/s?q=" + encodeURIComponent(${JSON.stringify(qText)}),
            searchUrl: "https://quark.sm.cn/s?q=_____tmd_____/punish&from=sm"
          };
        </script>
        ${eightCards}
      </body></html>`;
      const res = await searchService.search(
        makeRequest(['--provider', 'quark', '--search', qText, '--limit', '10'], configFrom({})),
        configFrom({}),
        async () => new Response(html, { status: 200 }),
      );
      assert.equal(res.ok, true, `query echo "${qText}" (title="${pageTitle}") should not fail`);
      assert.equal(res.providers.quark?.received, 8);
      assert.equal(res.results.length, 8);
    }
  }

  // 2) Real punish configs, redirect URLs, explicit keys, and comments still fail in both orders with cards
  const realPunishSnippets = [
    '<script>window._config_={"action":"captcha"};</script>',
    '<script>var url="//quark.sm.cn//s/_____tmd_____/punish?x5secdata=abc";</script>',
    '<script>location.replace("/s/_____tmd_____/punish?x5secdata=xyz");</script>',
    '<script>var cfg = { rgv587_flag: "sm" };</script>',
    '<script>/* rgv587_flag:sm */</script>',
    '<!--rgv587_flag:sm-->',
  ];
  for (const snippet of realPunishSnippets) {
    for (const html of [`${snippet}${eightCards}`, `${eightCards}${snippet}`]) {
      const res = await searchService.search(
        makeRequest(['--provider', 'quark', '--search', 'test', '--limit', '10'], configFrom({})),
        configFrom({}),
        async () => new Response(`<html><body>${html}</body></html>`, { status: 200 }),
      );
      assert.equal(res.ok, false, `real punish snippet "${snippet}" must fail`);
      assert.equal(res.failures[0]?.kind, 'upstream_error');
    }
  }
});

test('Opt1-Fix3 M3: parallel_free non-standard MIME fallback enforces the same blank-line SSE event boundary as text/event-stream', async () => {
  const sseLine = 'data: {"jsonrpc":"2.0","id":1,"result":{"structuredContent":{"results":[]}}}';
  const req = makeRequest(['--provider', 'parallel_free', '--search', 'test'], configFrom({}));
  const allReq = makeRequest(['--provider', 'all', '--search', 'test'], configFrom({}));

  for (const contentType of ['text/event-stream', 'text/plain']) {
    // 1) Incomplete events (no LF, single LF, single CRLF, single CR) -> invalid_response
    for (const suffix of ['', '\n', '\r\n', '\r']) {
      const res = await searchService.search(
        req,
        configFrom({}),
        async () =>
          new Response(`${sseLine}${suffix}`, {
            status: 200,
            headers: { 'content-type': contentType },
          }),
      );
      assert.equal(
        res.ok,
        false,
        `${contentType} with suffix ${JSON.stringify(suffix)} must reject incomplete SSE event`,
      );
      assert.equal(res.failures[0]?.kind, 'invalid_response');
    }

    // 2) Complete events (double LF, double CRLF, double CR) -> ok=true, 0 results
    for (const suffix of ['\n\n', '\r\n\r\n', '\r\r']) {
      const res = await searchService.search(
        req,
        configFrom({}),
        async () =>
          new Response(`${sseLine}${suffix}`, {
            status: 200,
            headers: { 'content-type': contentType },
          }),
      );
      assert.equal(
        res.ok,
        true,
        `${contentType} with suffix ${JSON.stringify(suffix)} should accept complete SSE event`,
      );
      assert.equal(res.results.length, 0);
    }
  }

  // 3) Under --provider all (no keys, Bing/Quark 503), text/plain with single LF fails with ok=false
  const allRes = await searchService.search(allReq, configFrom({}), async (input) => {
    const url = String(input);
    if (url.includes('mcp.parallel.ai')) {
      return new Response(`${sseLine}\n`, {
        status: 200,
        headers: { 'content-type': 'text/plain' },
      });
    }
    return new Response('unavailable', { status: 503 });
  });
  assert.equal(allRes.ok, false);
  assert.deepEqual(allRes.successful_providers, []);
  assert.equal(
    allRes.failures.find((f) => f.provider === 'parallel_free')?.kind,
    'invalid_response',
  );

  // 4) Plain JSON body served as text/plain still works
  const plainJsonRes = await searchService.search(
    req,
    configFrom({}),
    async () =>
      new Response('{"jsonrpc":"2.0","id":1,"result":{"structuredContent":{"results":[]}}}', {
        status: 200,
        headers: { 'content-type': 'text/plain' },
      }),
  );
  assert.equal(plainJsonRes.ok, true);
  assert.equal(plainJsonRes.results.length, 0);
});

test('Opt1-Fix4 M1-1: Quark detects parenthesized _config_ and relative location redirects while preserving query echo', async () => {
  const quarkReq = makeRequest(
    ['--provider', 'quark', '--search', 'test', '--limit', '10'],
    configFrom({}),
  );
  const allReq = makeRequest(
    ['--provider', 'all', '--search', 'test', '--limit', '10'],
    configFrom({}),
  );
  const singleCard =
    '<script type="application/json">{"data":{"initialData":{"titleProps":{"content":"Card","dest_url":"https://docs.example.cn/card"},"summaryProps":{"content":"Summary"},"sourceProps":{"time":1767225600}}}}</script>';
  const eightCards = Array.from({ length: 8 }, (_, idx) => {
    return `<script type="application/json">{"data":{"initialData":{"titleProps":{"content":"Result ${idx + 1}","dest_url":"https://docs.example.cn/r-${idx + 1}"},"summaryProps":{"content":"Summary ${idx + 1}"},"sourceProps":{"time":1767225600}}}}</script>`;
  }).join('\n');

  const equivalentChallenges = [
    '<script>window._config_={"action":"captcha"};</script >',
    '<script>window._config_=({"action":"captcha"});</script >',
    '<script>window._config_=((({"action":"captcha"})));</script>',
    '<script>(window._config_)=({"action":"punish"});</script>',
    '<script>window["_config_"]=({"action":"deny"});</script>',
    '<script>window._config_=Object.freeze({"action":"captcha"});</script>',
    '<script>location.replace("/s?x5secdata=abc");</script>',
    '<script>location.replace("?x5secdata=abc");</script>',
    '<script>window.location.replace("?x5secdata=abc");</script>',
    '<script>location.assign("?x5secdata=abc");</script>',
    '<script>location.href="?x5secdata=abc";</script>',
    '<script>window.location="?x5secdata=abc";</script>',
    '<script>location.search="?x5secdata=abc";</script>',
    '<script>location.replace("_____tmd_____/punish");</script>',
  ];

  // 1) All equivalent challenge scripts fail whether placed before/after 1 card, 8 cards, or empty marker
  for (const snippet of equivalentChallenges) {
    for (const html of [
      `${snippet}${singleCard}`,
      `${singleCard}${snippet}`,
      `${snippet}${eightCards}`,
      `${eightCards}${snippet}`,
      `${snippet}<div>暂无搜索结果</div>`,
    ]) {
      const res = await searchService.search(
        quarkReq,
        configFrom({}),
        async () => new Response(`<html><body>${html}</body></html>`, { status: 200 }),
      );
      assert.equal(res.ok, false, `challenge snippet must fail: ${snippet}`);
      assert.equal(res.failures[0]?.kind, 'upstream_error');
    }
  }

  // 2) Under --provider all (only Quark 200, others 503), parenthesized _config_ and relative redirect must fail
  for (const body of [
    `<script>window._config_=({"action":"captcha"});</script >${eightCards}`,
    `${eightCards}<script>window._config_=({"action":"captcha"});</script >`,
    '<script>window._config_=({"action":"captcha"});</script ><div>暂无搜索结果</div>',
    `<script>location.replace("?x5secdata=abc");</script>${singleCard}`,
    '<script>location.replace("?x5secdata=abc");</script><div>暂无搜索结果</div>',
  ]) {
    const allRes = await searchService.search(allReq, configFrom({}), async (input) => {
      if (String(input).includes('quark.sm.cn')) {
        return new Response(`<html><body>${body}</body></html>`, { status: 200 });
      }
      return new Response('unavailable', { status: 503 });
    });
    assert.equal(allRes.ok, false);
    assert.deepEqual(allRes.successful_providers, []);
    assert.equal(allRes.failures.find((f) => f.provider === 'quark')?.kind, 'upstream_error');
  }

  // 3) Controls: identical strings inside query fields / non-punish search redirects still return all 8 cards
  const echoQueries = [
    'window._config_=({"action":"captcha"})',
    'location.replace("?x5secdata=abc")',
    '?x5secdata=abc',
    '?x5secdata= 是什么',
  ];
  for (const qText of echoQueries) {
    const html = `<!DOCTYPE html><html><head><title>Quark</title></head><body>
      <script>
        window.__PAGE_STATE__ = {
          query: ${JSON.stringify(qText)},
          pageUrl: "https://quark.sm.cn/s?q=" + encodeURIComponent(${JSON.stringify(qText)}),
          safeHref: "/s?q=" + encodeURIComponent("?x5secdata=abc")
        };
        function goSafe() { location.replace("/s?q=%3Fx5secdata%3Dabc"); }
      </script>
      ${eightCards}
    </body></html>`;
    const res = await searchService.search(
      makeRequest(['--provider', 'quark', '--search', qText, '--limit', '10'], configFrom({})),
      configFrom({}),
      async () => new Response(html, { status: 200 }),
    );
    assert.equal(res.ok, true, `query echo control must succeed: ${qText}`);
    assert.equal(res.providers.quark?.received, 8);
    assert.equal(res.results.length, 8);
  }
});

test('Opt1-Fix4 M1-2: parse5 active DOM isolates inert <template> and <textarea> content in Bing and Quark', async () => {
  const bingReq = makeRequest(
    ['--provider', 'bing_web', '--search', 'test', '--limit', '10'],
    configFrom({}),
  );
  const quarkReq = makeRequest(
    ['--provider', 'quark', '--search', 'test', '--limit', '10'],
    configFrom({}),
  );
  const allReq = makeRequest(
    ['--provider', 'all', '--search', 'test', '--limit', '10'],
    configFrom({}),
  );

  const bingCard =
    '<li class="b_algo"><h2><a href="https://docs.example.org/guide/test">Doc</a></h2></li>';
  const quarkCard =
    '<script type="application/json">{"data":{"initialData":{"titleProps":{"dest_url":"https://docs.example.cn/card","content":"Card"},"summaryProps":{"content":"Summary"},"sourceProps":{"time":1767225600}}}}</script>';

  // 1) Bing: <template> / <textarea> containing b_algo never votes (empty with b_no, invalid_response alone)
  for (const tag of ['template', 'textarea'] as const) {
    const withEmpty = `<${tag}>${bingCard}</${tag}><li class="b_no">No results</li>`;
    const emptyRes = await searchService.search(
      bingReq,
      configFrom({}),
      async () => new Response(withEmpty, { status: 200 }),
    );
    assert.equal(emptyRes.ok, true);
    assert.equal(emptyRes.providers.bing_web?.received, 0);
    assert.equal(emptyRes.results.length, 0);

    const allEmptyRes = await searchService.search(allReq, configFrom({}), async (input) => {
      if (String(input).includes('bing.com')) return new Response(withEmpty, { status: 200 });
      return new Response('unavailable', { status: 503 });
    });
    assert.equal(allEmptyRes.ok, true);
    assert.deepEqual(allEmptyRes.successful_providers, ['bing_web']);
    assert.equal(allEmptyRes.providers.bing_web?.received, 0);
    assert.equal(allEmptyRes.results.length, 0);

    const aloneRes = await searchService.search(
      bingReq,
      configFrom({}),
      async () => new Response(`<${tag}>${bingCard}</${tag}>`, { status: 200 }),
    );
    assert.equal(aloneRes.ok, false);
    assert.equal(aloneRes.failures[0]?.kind, 'invalid_response');

    // Inert empty marker inside <template>/<textarea> does not create false empty success
    const inertEmptyRes = await searchService.search(
      bingReq,
      configFrom({}),
      async () =>
        new Response(`<${tag}><li class="b_no">There are no results for x</li></${tag}>`, {
          status: 200,
        }),
    );
    assert.equal(inertEmptyRes.ok, false);
    assert.equal(inertEmptyRes.failures[0]?.kind, 'invalid_response');

    // Reverse control: challenge widget inside <template>/<textarea> never poisons real card outside
    const challengeInInert = `<${tag}><div class="cf-turnstile"></div><form action="/turing/captcha/"></form></${tag}><ol id="b_results">${bingCard}</ol>`;
    const keepRealRes = await searchService.search(
      bingReq,
      configFrom({}),
      async () => new Response(challengeInInert, { status: 200 }),
    );
    assert.equal(keepRealRes.ok, true);
    assert.equal(keepRealRes.results.length, 1);
    assert.equal(keepRealRes.results[0]?.url, 'docs.example.org/guide/test');
  }

  // 2) Quark: <template> / <textarea> containing JSON card never votes (empty with empty text, invalid_response alone)
  for (const tag of ['template', 'textarea'] as const) {
    const withEmpty = `<${tag}>${quarkCard}</${tag}><div>暂无搜索结果</div>`;
    const emptyRes = await searchService.search(
      quarkReq,
      configFrom({}),
      async () => new Response(withEmpty, { status: 200 }),
    );
    assert.equal(emptyRes.ok, true);
    assert.equal(emptyRes.providers.quark?.received, 0);
    assert.equal(emptyRes.results.length, 0);

    const allEmptyRes = await searchService.search(allReq, configFrom({}), async (input) => {
      if (String(input).includes('quark.sm.cn')) return new Response(withEmpty, { status: 200 });
      return new Response('unavailable', { status: 503 });
    });
    assert.equal(allEmptyRes.ok, true);
    assert.deepEqual(allEmptyRes.successful_providers, ['quark']);
    assert.equal(allEmptyRes.providers.quark?.received, 0);
    assert.equal(allEmptyRes.results.length, 0);

    const aloneRes = await searchService.search(
      quarkReq,
      configFrom({}),
      async () => new Response(`<${tag}>${quarkCard}</${tag}>`, { status: 200 }),
    );
    assert.equal(aloneRes.ok, false);
    assert.equal(aloneRes.failures[0]?.kind, 'invalid_response');

    // Inert empty text inside <template>/<textarea> does not trigger empty success
    const inertEmptyRes = await searchService.search(
      quarkReq,
      configFrom({}),
      async () => new Response(`<${tag}><div>暂无搜索结果</div></${tag}>`, { status: 200 }),
    );
    assert.equal(inertEmptyRes.ok, false);
    assert.equal(inertEmptyRes.failures[0]?.kind, 'invalid_response');

    // Reverse control: challenge markup/script/comment inside <template>/<textarea> never poisons real card
    const challengeInInert = `<${tag}><div class="baxia-dialog"></div><script>window._config_={"action":"captcha"};</script><!--rgv587_flag:sm--></${tag}>${quarkCard}`;
    const keepRealRes = await searchService.search(
      quarkReq,
      configFrom({}),
      async () => new Response(`<html><body>${challengeInInert}</body></html>`, { status: 200 }),
    );
    assert.equal(keepRealRes.ok, true);
    assert.equal(keepRealRes.results.length, 1);
    assert.equal(keepRealRes.results[0]?.url, 'docs.example.cn/card');
  }

  // 3) Quark textarea.se-input equivalence: raw "<div class=baxia-dialog></div>" and entity-escaped form behave identically
  const eightCards = Array.from({ length: 8 }, (_, idx) => {
    return `<script type="application/json">{"data":{"initialData":{"titleProps":{"content":"Card ${idx + 1}","dest_url":"https://docs.example.cn/c-${idx + 1}"},"summaryProps":{"content":"S ${idx + 1}"},"sourceProps":{"time":1767225600}}}}</script>`;
  }).join('\n');
  for (const textareaContent of [
    '<div class=baxia-dialog></div>',
    '&lt;div class=baxia-dialog&gt;&lt;/div&gt;',
  ]) {
    const html = `<html><body><textarea class="se-input">${textareaContent}</textarea>${eightCards}</body></html>`;
    const res = await searchService.search(
      quarkReq,
      configFrom({}),
      async () => new Response(html, { status: 200 }),
    );
    assert.equal(res.ok, true);
    assert.equal(res.providers.quark?.received, 8);
    assert.equal(res.results.length, 8);
  }
});

test('Opt1-Fix4 M1-3: Bing distinguishes form[action] path and challenge parameter names from query values', async () => {
  const bingReq = makeRequest(
    ['--provider', 'bing_web', '--search', '__cf_chl_tk'],
    configFrom({}),
  );
  const allReq = makeRequest(['--provider', 'all', '--search', '__cf_chl_tk'], configFrom({}));
  const card =
    '<ol id="b_results"><li class="b_algo"><h2><a href="https://docs.example.org/cf-guide">CF Guide</a></h2></li></ol>';
  const empty = '<ol id="b_results"><li class="b_no">No results</li></ol>';

  const buildPage = (action: string, tail: string): string =>
    `<html><body><form id="sb_form" action="${action}"><input name=q value="__cf_chl_tk"></form>${tail}</body></html>`;

  // 1) Normal actions (/search and /search?q=__cf_chl_tk) preserve card (1) and empty (0)
  for (const safeAction of ['/search', '/search?q=__cf_chl_tk', '/search?q=__cf_chl_tk=demo']) {
    const withCard = await searchService.search(
      bingReq,
      configFrom({}),
      async () => new Response(buildPage(safeAction, card), { status: 200 }),
    );
    assert.equal(withCard.ok, true, `safe action with card should succeed: ${safeAction}`);
    assert.equal(withCard.results.length, 1);

    const withEmpty = await searchService.search(
      bingReq,
      configFrom({}),
      async () => new Response(buildPage(safeAction, empty), { status: 200 }),
    );
    assert.equal(withEmpty.ok, true, `safe action with b_no should succeed: ${safeAction}`);
    assert.equal(withEmpty.results.length, 0);
  }

  // 2) Real challenge parameter name or challenge path fails with card, empty, and under --provider all
  for (const challengeAction of [
    '/search?__cf_chl_tk=demo',
    '?__cf_chl_tk=demo',
    '/search?q=test&__cf_chl_rt_tk=demo',
    '/turing/captcha/',
    '/cdn-cgi/challenge-platform/h/b',
  ]) {
    for (const tail of [card, empty]) {
      const singleRes = await searchService.search(
        bingReq,
        configFrom({}),
        async () => new Response(buildPage(challengeAction, tail), { status: 200 }),
      );
      assert.equal(singleRes.ok, false, `challenge action must fail: ${challengeAction}`);
      assert.equal(singleRes.failures[0]?.kind, 'upstream_error');
    }

    const allRes = await searchService.search(allReq, configFrom({}), async (input) => {
      if (String(input).includes('bing.com')) {
        return new Response(buildPage(challengeAction, empty), { status: 200 });
      }
      return new Response('unavailable', { status: 503 });
    });
    assert.equal(allRes.ok, false);
    assert.deepEqual(allRes.successful_providers, []);
    assert.equal(allRes.failures.find((f) => f.provider === 'bing_web')?.kind, 'upstream_error');
  }
});

test('Opt1-Fix5 M1-1a: Quark resolves Object.assign/freeze return values, local refs, and final override value', async () => {
  const quarkReq = makeRequest(
    ['--provider', 'quark', '--search', 'captcha', '--limit', '10'],
    configFrom({}),
  );
  const allReq = makeRequest(
    ['--provider', 'all', '--search', 'captcha', '--limit', '10'],
    configFrom({}),
  );
  const singleCard =
    '<script type="application/json">{"data":{"initialData":{"titleProps":{"content":"Card","dest_url":"https://docs.example.cn/card"},"summaryProps":{"content":"Summary"},"sourceProps":{"time":1767225600}}}}</script>';
  const eightCards = Array.from({ length: 8 }, (_, idx) => {
    return `<script type="application/json">{"data":{"initialData":{"titleProps":{"content":"Result ${idx + 1}","dest_url":"https://docs.example.cn/r-${idx + 1}"},"summaryProps":{"content":"Summary ${idx + 1}"},"sourceProps":{"time":1767225600}}}}</script>`;
  }).join('\n');
  const emptyMark = '<div>暂无搜索结果</div>';

  // 1) Every equivalent challenge config must fail regardless of coexistence or placement.
  //    Final `action` is always "captcha" here, so none may be reported as success/empty.
  const challengeConfigs = [
    '<script>window._config_={action:"captcha"};</script>',
    '<script>window._config_={}; Object.assign(window._config_,{action:"captcha"});</script>',
    '<script>window._config_=Object.assign({},{action:"captcha"});</script>',
    '<script>window._config_=Object.freeze({action:"captcha"});</script>',
    '<script>let cfg=Object.freeze({action:"captcha"}); window._config_=cfg;</script>',
    '<script>const base={}; const cfg=Object.assign(base,{action:"captcha"}); window._config_=cfg;</script>',
    '<script>window._config_=Object.assign({action:"search"},{action:"captcha"});</script>',
    '<script>window._config_=Object.seal({action:"punish"});</script>',
  ];

  for (const snippet of challengeConfigs) {
    for (const html of [
      `${snippet}${emptyMark}`,
      `${emptyMark}${snippet}`,
      `${snippet}${singleCard}`,
      `${singleCard}${snippet}`,
      `${snippet}${eightCards}`,
      `${eightCards}${snippet}`,
    ]) {
      const res = await searchService.search(
        quarkReq,
        configFrom({}),
        async () => new Response(`<html><body>${html}</body></html>`, { status: 200 }),
      );
      assert.equal(res.ok, false, `explicit challenge config must fail: ${snippet}`);
      assert.equal(res.failures[0]?.kind, 'upstream_error');
      assert.equal(res.providers.quark?.received, 0);
    }
  }

  // 2) Under --provider all (only Quark 200, others 503) the same configs fail with empty list.
  for (const body of [
    '<script>window._config_=Object.assign({},{action:"captcha"});</script><div>暂无搜索结果</div>',
    `${eightCards}<script>let cfg=Object.freeze({action:"captcha"}); window._config_=cfg;</script>`,
  ]) {
    const allRes = await searchService.search(allReq, configFrom({}), async (input) => {
      if (String(input).includes('quark.sm.cn')) {
        return new Response(`<html><body>${body}</body></html>`, { status: 200 });
      }
      return new Response('unavailable', { status: 503 });
    });
    assert.equal(allRes.ok, false);
    assert.deepEqual(allRes.successful_providers, []);
    assert.equal(allRes.failures.find((f) => f.provider === 'quark')?.kind, 'upstream_error');
  }

  // 3) Control: when the final value overrides to a normal "search" action it must succeed.
  for (const snippet of [
    '<script>window._config_=Object.assign({action:"captcha"},{action:"search"});</script>',
    '<script>window._config_={action:"search"}; window._config_={action:"search"};</script>',
  ]) {
    const res = await searchService.search(
      quarkReq,
      configFrom({}),
      async () =>
        new Response(`<html><body>${snippet}${eightCards}</body></html>`, { status: 200 }),
    );
    assert.equal(res.ok, true, `final action=search must succeed: ${snippet}`);
    assert.equal(res.providers.quark?.received, 8);
  }
});

test('Opt1-Fix5 M1-1b: Quark resolves bindings by lexical scope and never merges unrelated blocks', async () => {
  const quarkReq = makeRequest(
    ['--provider', 'quark', '--search', 'captcha', '--limit', '10'],
    configFrom({}),
  );
  const singleCard =
    '<script type="application/json">{"data":{"initialData":{"titleProps":{"content":"Card","dest_url":"https://docs.example.cn/card"},"summaryProps":{"content":"Summary"},"sourceProps":{"time":1767225600}}}}</script>';
  const eightCards = Array.from({ length: 8 }, (_, idx) => {
    return `<script type="application/json">{"data":{"initialData":{"titleProps":{"content":"Result ${idx + 1}","dest_url":"https://docs.example.cn/r-${idx + 1}"},"summaryProps":{"content":"Summary ${idx + 1}"},"sourceProps":{"time":1767225600}}}}</script>`;
  }).join('\n');
  const emptyMark = '<div>暂无搜索结果</div>';

  // The second block's action resolves to "search"; the query value "captcha" in the
  // first block must never leak into the config decision, whether or not names collide.
  const isolatedConfigs = [
    '{ const q="captcha"; window.state={query:q} }\n{ const q="search"; window._config_={action:q} }',
    '{ const q="captcha"; window.state={query:q} }\n{ const a="search"; window._config_={action:a} }',
    '(()=>{ const t="captcha"; window.state={query:t}; })(); (()=>{ const t="search"; window._config_={action:t}; })();',
    '(()=>{ const t="captcha"; window.state={query:t}; })(); (()=>{ const a="search"; window._config_={action:a}; })();',
  ];

  for (const script of isolatedConfigs) {
    for (const html of [
      `<script>${script}</script>${emptyMark}`,
      `<script>${script}</script>${singleCard}`,
      `<script>${script}</script>${eightCards}`,
    ]) {
      const res = await searchService.search(
        quarkReq,
        configFrom({}),
        async () => new Response(`<html><body>${html}</body></html>`, { status: 200 }),
      );
      assert.equal(res.ok, true, `isolated search config must succeed: ${script}`);
    }
  }

  const emptyRes = await searchService.search(
    quarkReq,
    configFrom({}),
    async () =>
      new Response(`<html><body><script>${isolatedConfigs[0]}</script>${emptyMark}</body></html>`, {
        status: 200,
      }),
  );
  assert.equal(emptyRes.ok, true);
  assert.equal(emptyRes.results.length, 0);

  const eightRes = await searchService.search(
    quarkReq,
    configFrom({}),
    async () =>
      new Response(
        `<html><body><script>${isolatedConfigs[2]}</script>${eightCards}</body></html>`,
        {
          status: 200,
        },
      ),
  );
  assert.equal(eightRes.ok, true);
  assert.equal(eightRes.providers.quark?.received, 8);
  assert.equal(eightRes.results.length, 8);

  // Positive control: within the same scope the config genuinely references "captcha" -> fail.
  for (const script of [
    '{ const q="captcha"; window._config_={action:q} }',
    '{ const q="captcha"; window.state={query:q}; window._config_={action:q} }',
    '{ let action="captcha"; window._config_={action}; }',
  ]) {
    for (const html of [
      `<script>${script}</script>${emptyMark}`,
      `<script>${script}</script>${eightCards}`,
    ]) {
      const res = await searchService.search(
        quarkReq,
        configFrom({}),
        async () => new Response(`<html><body>${html}</body></html>`, { status: 200 }),
      );
      assert.equal(res.ok, false, `same-scope captcha config must fail: ${script}`);
      assert.equal(res.failures[0]?.kind, 'upstream_error');
    }
  }
});

test('Opt1-Fix5 M1-1c: Quark treats query-field data expressions as echo, not as redirects', async () => {
  const punishUrl = '//quark.sm.cn/s/_____tmd_____/punish?x5secdata=abc';
  const quoted = JSON.stringify(punishUrl);
  const quarkReq = makeRequest(
    ['--provider', 'quark', '--search', punishUrl, '--limit', '10'],
    configFrom({}),
  );
  const eightCards = Array.from({ length: 8 }, (_, idx) => {
    return `<script type="application/json">{"data":{"initialData":{"titleProps":{"content":"Result ${idx + 1}","dest_url":"https://docs.example.cn/r-${idx + 1}"},"summaryProps":{"content":"Summary ${idx + 1}"},"sourceProps":{"time":1767225600}}}}</script>`;
  }).join('\n');
  const emptyMark = '<div>暂无搜索结果</div>';

  // Same query string expressed as data: direct literal, .trim(), String(), || "" alternatives.
  const queryExpressions = [
    `query: ${quoted}`,
    `query: ${quoted}.trim()`,
    `query: String(${quoted})`,
    `query: ${quoted} || ""`,
    `query: (" " + ${quoted} + " ").trim()`,
  ];

  for (const expr of queryExpressions) {
    for (const [label, tail] of [
      ['empty', emptyMark],
      ['eight', eightCards],
    ] as const) {
      const res = await searchService.search(
        quarkReq,
        configFrom({}),
        async () =>
          new Response(`<html><body><script>window.state={${expr}}</script>${tail}</body></html>`, {
            status: 200,
          }),
      );
      assert.equal(res.ok, true, `query echo expression must succeed (${label}): ${expr}`);
      if (label === 'empty') assert.equal(res.results.length, 0);
      else assert.equal(res.providers.quark?.received, 8);
    }
  }

  // Control: the same URL used as an explicit navigation call still fails.
  for (const snippet of [
    '<script>location.replace("//quark.sm.cn/s/_____tmd_____/punish?x5secdata=abc");</script>',
    `<script>location.href=${quoted};</script>`,
    '<script>var url="//quark.sm.cn//s/_____tmd_____/punish?x5secdata=abc";</script>',
  ]) {
    const res = await searchService.search(
      quarkReq,
      configFrom({}),
      async () =>
        new Response(`<html><body>${snippet}${eightCards}</body></html>`, { status: 200 }),
    );
    assert.equal(res.ok, false, `explicit redirect must still fail: ${snippet}`);
    assert.equal(res.failures[0]?.kind, 'upstream_error');
  }
});

test('Opt1-Fix5 M1-4: Bing plain-text empty SERP excludes the echoed search term from challenge matching', async () => {
  const allReq = makeRequest(['--provider', 'all', '--search', 'test', '--limit', '10']);
  const queries = [
    'typescript',
    'verify you are human',
    'are you a robot',
    'please solve the challenge',
  ];

  const buildEmpty = (tag: 'div' | 'p' | 'h1', cls: string, term: string): string =>
    `<html><body><${tag} class="${cls}"><h1>There are no results for <strong>${term}</strong></h1></${tag}></body></html>`;

  // 1) Explicit empty sentence echoing a challenge-like term -> ok=true, 0 results (single + all).
  for (const term of queries) {
    for (const [tag, cls] of [
      ['div', 'empty'],
      ['p', 'b_empty'],
      ['h1', ''],
    ] as const) {
      const req = makeRequest(['--provider', 'bing_web', '--search', term, '--limit', '10']);
      const res = await searchService.search(
        req,
        configFrom({}),
        async () => new Response(buildEmpty(tag, cls, term), { status: 200 }),
      );
      assert.equal(res.ok, true, `echoed empty term must succeed: ${term}`);
      assert.equal(res.providers.bing_web?.received, 0);
      assert.equal(res.results.length, 0);
    }
  }

  // 2) Same under --provider all (only Bing 200) -> Bing succeeds with 0 results.
  const allRes = await searchService.search(allReq, configFrom({}), async (input) => {
    if (String(input).includes('bing.com')) {
      return new Response(buildEmpty('div', 'empty', 'verify you are human'), { status: 200 });
    }
    return new Response('unavailable', { status: 503 });
  });
  assert.equal(allRes.ok, true);
  assert.deepEqual(allRes.successful_providers, ['bing_web']);
  assert.equal(allRes.providers.bing_web?.received, 0);

  // 3) Generic empty sentence still succeeds.
  for (const html of [
    '<div class="empty"><h1>There are no results for your search</h1></div>',
    '<li class="b_no">There are no results for verify you are human</li>',
    '<p>There are no results for <strong>verify you are human</strong></p>',
  ]) {
    const res = await searchService.search(
      makeRequest(['--provider', 'bing_web', '--search', 'verify you are human', '--limit', '10']),
      configFrom({}),
      async () => new Response(`<html><body>${html}</body></html>`, { status: 200 }),
    );
    assert.equal(res.ok, true, `generic empty must succeed: ${html}`);
    assert.equal(res.results.length, 0);
  }

  // 4) Real challenge components still win over the empty sentence.
  for (const widget of [
    '<div class="cf-turnstile" data-sitekey="0x4AAAA"></div>',
    '<form action="/turing/captcha/"></form>',
    '<script src="https://challenges.cloudflare.com/turnstile/v0/api.js"></script>',
  ]) {
    const html = `<html><body><div class="empty"><h1>There are no results for <strong>typescript</strong></h1></div>${widget}</body></html>`;
    const res = await searchService.search(
      makeRequest(['--provider', 'bing_web', '--search', 'typescript', '--limit', '10']),
      configFrom({}),
      async () => new Response(html, { status: 200 }),
    );
    assert.equal(res.ok, false, `real challenge must still fail: ${widget}`);
    assert.equal(res.failures[0]?.kind, 'upstream_error');
  }

  // 5) A challenge hint that is NOT the echoed term still fails.
  for (const html of [
    '<div class="empty"><h1>There are no results for node</h1><p>Please solve the challenge</p></div>',
    '<div class="empty"><h1>There are no results for node</h1></div><p>verify you are human</p>',
  ]) {
    const res = await searchService.search(
      makeRequest(['--provider', 'bing_web', '--search', 'node', '--limit', '10']),
      configFrom({}),
      async () => new Response(`<html><body>${html}</body></html>`, { status: 200 }),
    );
    assert.equal(res.ok, false, `independent challenge hint must fail: ${html}`);
    assert.equal(res.failures[0]?.kind, 'upstream_error');
  }
});

test('Opt1-Fix6 M1-1: Bing scopes empty-sentence echo stripping to its own inline run and preserves outer challenges and header <strong>', async () => {
  // 1) Outer wrapper div with independent <strong> challenge text + empty sentence must fail (single + all).
  const leakCases = [
    {
      query: 'test',
      html: '<div id="page"><p><strong>Please solve the challenge</strong></p><div class="empty"><h1>There are no results for your search</h1></div></div>',
    },
    {
      query: 'typescript',
      html: '<div id="page"><p><strong>verify you are human</strong></p><div class="empty"><h1>There are no results for <strong>typescript</strong></h1></div></div>',
    },
    {
      query: 'verify you are human',
      html: '<div id="page"><div class="empty"><h1>There are no results for <strong>verify you are human</strong></h1><p><strong>Please solve the challenge</strong></p></div></div>',
    },
  ];

  for (const { query, html } of leakCases) {
    const singleRes = await searchService.search(
      makeRequest(['--provider', 'bing_web', '--search', query, '--limit', '10'], configFrom({})),
      configFrom({}),
      async () => new Response(`<html><body>${html}</body></html>`, { status: 200 }),
    );
    assert.equal(singleRes.ok, false, `outer challenge must fail in single mode: ${html}`);
    assert.equal(singleRes.failures[0]?.kind, 'upstream_error');

    const allRes = await searchService.search(
      makeRequest(['--provider', 'all', '--search', query, '--limit', '10'], configFrom({})),
      configFrom({}),
      async (input) => {
        if (String(input).includes('bing.com')) {
          return new Response(`<html><body>${html}</body></html>`, { status: 200 });
        }
        return new Response('unavailable', { status: 503 });
      },
    );
    assert.equal(allRes.ok, false, `outer challenge must fail in all mode: ${html}`);
    assert.deepEqual(allRes.successful_providers, []);
    assert.equal(allRes.failures.find((f) => f.provider === 'bing_web')?.kind, 'upstream_error');
  }

  // 2) Header <strong>, plain-text echo, <span> echo, and <main> wrapper must succeed as 0-result empty SERP.
  const emptyCases = [
    '<div id="b_content"><div id="b_header"><strong>Bing</strong></div><div class="empty"><h1>There are no results for <strong>verify you are human</strong></h1></div></div>',
    '<div class="empty"><h1>There are no results for verify you are human</h1></div>',
    '<div class="empty"><h1>There are no results for <span>verify you are human</span></h1></div>',
    '<main><h1>There are no results for <strong>verify you are human</strong></h1></main>',
  ];

  for (const html of emptyCases) {
    const singleRes = await searchService.search(
      makeRequest(
        ['--provider', 'bing_web', '--search', 'verify you are human', '--limit', '10'],
        configFrom({}),
      ),
      configFrom({}),
      async () => new Response(`<html><body>${html}</body></html>`, { status: 200 }),
    );
    assert.equal(singleRes.ok, true, `echoed empty SERP must succeed in single mode: ${html}`);
    assert.equal(singleRes.providers.bing_web?.received, 0);
    assert.equal(singleRes.results.length, 0);

    const allRes = await searchService.search(
      makeRequest(
        ['--provider', 'all', '--search', 'verify you are human', '--limit', '10'],
        configFrom({}),
      ),
      configFrom({}),
      async (input) => {
        if (String(input).includes('bing.com')) {
          return new Response(`<html><body>${html}</body></html>`, { status: 200 });
        }
        return new Response('unavailable', { status: 503 });
      },
    );
    assert.equal(allRes.ok, true, `echoed empty SERP must succeed in all mode: ${html}`);
    assert.deepEqual(allRes.successful_providers, ['bing_web']);
    assert.equal(allRes.providers.bing_web?.received, 0);
  }
});

test('Opt1-Fix6 M1-2: Quark keeps .trim()/String()/.replace() transparent and never exempts non-query punish URLs', async () => {
  const quarkReq = makeRequest(
    ['--provider', 'quark', '--search', 'test', '--limit', '10'],
    configFrom({}),
  );
  const allReq = makeRequest(
    ['--provider', 'all', '--search', 'test', '--limit', '10'],
    configFrom({}),
  );
  const singleCard =
    '<script type="application/json">{"data":{"initialData":{"titleProps":{"content":"Card","dest_url":"https://docs.example.cn/card"},"summaryProps":{"content":"Summary"},"sourceProps":{"time":1767225600}}}}</script>';

  const punishScripts = [
    'const nextUrl="//quark.sm.cn/s/_____tmd_____/punish?x5secdata=abc";',
    'const nextUrl="//quark.sm.cn/s/_____tmd_____/punish?x5secdata=abc".trim();',
    'const nextUrl=String("//quark.sm.cn/s/_____tmd_____/punish?x5secdata=abc");',
    'window.open("//quark.sm.cn/s/_____tmd_____/punish?x5secdata=abc".trim());',
    'router.replace("//quark.sm.cn/s/_____tmd_____/punish?x5secdata=abc");',
    'const nextUrl="//quark.sm.cn/s/_____tmd_____/punish?x5secdata=abc".replace("a","b");',
  ];

  for (const script of punishScripts) {
    const html = `<html><body><script>${script}</script>${singleCard}</body></html>`;
    const singleRes = await searchService.search(
      quarkReq,
      configFrom({}),
      async () => new Response(html, { status: 200 }),
    );
    assert.equal(singleRes.ok, false, `non-query punish URL must fail in single mode: ${script}`);
    assert.equal(singleRes.failures[0]?.kind, 'upstream_error');

    const allRes = await searchService.search(allReq, configFrom({}), async (input) => {
      if (String(input).includes('quark.sm.cn')) {
        return new Response(html, { status: 200 });
      }
      return new Response('unavailable', { status: 503 });
    });
    assert.equal(allRes.ok, false, `non-query punish URL must fail in all mode: ${script}`);
    assert.deepEqual(allRes.successful_providers, []);
    assert.equal(allRes.failures.find((f) => f.provider === 'quark')?.kind, 'upstream_error');
  }

  // Control: query-field assignment wrapped in .trim()/String()/.replace() still succeeds.
  for (const script of [
    'window.state={query:"//quark.sm.cn/s/_____tmd_____/punish?x5secdata=abc".trim()};',
    'window.state={query:String("//quark.sm.cn/s/_____tmd_____/punish?x5secdata=abc")};',
    'window.state={query:"//quark.sm.cn/s/_____tmd_____/punish?x5secdata=abc".replace("a","b")};',
  ]) {
    const res = await searchService.search(
      quarkReq,
      configFrom({}),
      async () =>
        new Response(`<html><body><script>${script}</script>${singleCard}</body></html>`, {
          status: 200,
        }),
    );
    assert.equal(res.ok, true, `query-field wrapper must still succeed: ${script}`);
    assert.equal(res.results.length, 1);
  }
});

test('Opt1-Fix6 M1-3: Quark handles parameter shadowing, sequential reassignment, self-wrapping, and local Object.assign', async () => {
  const quarkReq = makeRequest(
    ['--provider', 'quark', '--search', 'captcha', '--limit', '10'],
    configFrom({}),
  );
  const allReq = makeRequest(
    ['--provider', 'all', '--search', 'captcha', '--limit', '10'],
    configFrom({}),
  );
  const singleCard =
    '<script type="application/json">{"data":{"initialData":{"titleProps":{"content":"Card","dest_url":"https://docs.example.cn/card"},"summaryProps":{"content":"Summary"},"sourceProps":{"time":1767225600}}}}</script>';

  const safeScripts = [
    'const q="captcha"; ((q)=>{ window._config_={action:q}; })("search");',
    'const q="captcha"; (({q})=>{ window._config_={action:q}; })({q:"search"});',
    'const q="captcha"; ((q="search")=>{ window._config_={action:q}; })();',
    'const q="captcha"; try { throw new Error("x"); } catch (q) { window._config_={action:q}; }',
    'let act="search"; window._config_={action:act}; act="captcha"; window.state={query:act};',
    'const cfg={action:"captcha"}; Object.assign(cfg,{action:"search"}); window._config_=cfg;',
  ];

  for (const script of safeScripts) {
    const html = `<html><body><script>${script}</script>${singleCard}</body></html>`;
    const singleRes = await searchService.search(
      quarkReq,
      configFrom({}),
      async () => new Response(html, { status: 200 }),
    );
    assert.equal(singleRes.ok, true, `safe scoped script must succeed in single mode: ${script}`);
    assert.equal(singleRes.results.length, 1);

    const allRes = await searchService.search(allReq, configFrom({}), async (input) => {
      if (String(input).includes('quark.sm.cn')) {
        return new Response(html, { status: 200 });
      }
      return new Response('unavailable', { status: 503 });
    });
    assert.equal(allRes.ok, true, `safe scoped script must succeed in all mode: ${script}`);
    assert.deepEqual(allRes.successful_providers, ['quark']);
    assert.equal(allRes.results.length, 1);
  }

  const punishScripts = [
    'let act="captcha"; window._config_={action:act}; act="search";',
    'let cfg={action:"captcha"}; cfg=Object.freeze(cfg); window._config_=cfg;',
    'const cfg={}; Object.assign(cfg,{action:"captcha"}); window._config_=cfg;',
    'let act="search"; { act="captcha"; } window._config_={action:act};',
  ];

  for (const script of punishScripts) {
    const html = `<html><body><script>${script}</script>${singleCard}</body></html>`;
    const singleRes = await searchService.search(
      quarkReq,
      configFrom({}),
      async () => new Response(html, { status: 200 }),
    );
    assert.equal(singleRes.ok, false, `punish script must fail in single mode: ${script}`);
    assert.equal(singleRes.failures[0]?.kind, 'upstream_error');

    const allRes = await searchService.search(allReq, configFrom({}), async (input) => {
      if (String(input).includes('quark.sm.cn')) {
        return new Response(html, { status: 200 });
      }
      return new Response('unavailable', { status: 503 });
    });
    assert.equal(allRes.ok, false, `punish script must fail in all mode: ${script}`);
    assert.deepEqual(allRes.successful_providers, []);
    assert.equal(allRes.failures.find((f) => f.provider === 'quark')?.kind, 'upstream_error');
  }
});

test('Opt1-Fix6 M1-4: Quark aligns Object.assign(_config_, ...) with return-value merging and evaluates conditional/logical branches as candidate sets', async () => {
  const quarkReq = makeRequest(
    ['--provider', 'quark', '--search', 'captcha', '--limit', '10'],
    configFrom({}),
  );
  const allReq = makeRequest(
    ['--provider', 'all', '--search', 'captcha', '--limit', '10'],
    configFrom({}),
  );
  const singleCard =
    '<script type="application/json">{"data":{"initialData":{"titleProps":{"content":"Card","dest_url":"https://docs.example.cn/card"},"summaryProps":{"content":"Summary"},"sourceProps":{"time":1767225600}}}}</script>';

  // 1) Object.assign(window._config_, {action:"captcha"}, {action:"search"}) matches return-value assignment -> ok=true.
  for (const script of [
    'window._config_={}; Object.assign(window._config_,{action:"captcha"},{action:"search"});',
    'window._config_=Object.assign({},{action:"captcha"},{action:"search"});',
    'window._config_=flag ? {action:"search"} : {action:"normal"};',
  ]) {
    const html = `<html><body><script>${script}</script>${singleCard}</body></html>`;
    const singleRes = await searchService.search(
      quarkReq,
      configFrom({}),
      async () => new Response(html, { status: 200 }),
    );
    assert.equal(singleRes.ok, true, `safe merged/branch config must succeed: ${script}`);
    assert.equal(singleRes.results.length, 1);

    const allRes = await searchService.search(allReq, configFrom({}), async (input) => {
      if (String(input).includes('quark.sm.cn')) {
        return new Response(html, { status: 200 });
      }
      return new Response('unavailable', { status: 503 });
    });
    assert.equal(allRes.ok, true, `safe merged/branch config must succeed in all mode: ${script}`);
    assert.deepEqual(allRes.successful_providers, ['quark']);
  }

  // 2) Final captcha override and any punish conditional/logical branch fail regardless of branch order.
  const punishScripts = [
    'window._config_={}; Object.assign(window._config_,{action:"search"},{action:"captcha"});',
    'window._config_=flag ? {action:"captcha"} : {action:"search"};',
    'window._config_=flag ? {action:"search"} : {action:"captcha"};',
    'window._config_={action:"captcha"} || {action:"search"};',
    'window._config_=maybeCfg || {action:"captcha"};',
  ];

  for (const script of punishScripts) {
    const html = `<html><body><script>${script}</script>${singleCard}</body></html>`;
    const singleRes = await searchService.search(
      quarkReq,
      configFrom({}),
      async () => new Response(html, { status: 200 }),
    );
    assert.equal(singleRes.ok, false, `punish merged/branch config must fail: ${script}`);
    assert.equal(singleRes.failures[0]?.kind, 'upstream_error');

    const allRes = await searchService.search(allReq, configFrom({}), async (input) => {
      if (String(input).includes('quark.sm.cn')) {
        return new Response(html, { status: 200 });
      }
      return new Response('unavailable', { status: 503 });
    });
    assert.equal(allRes.ok, false, `punish merged/branch config must fail in all mode: ${script}`);
    assert.deepEqual(allRes.successful_providers, []);
    assert.equal(allRes.failures.find((f) => f.provider === 'quark')?.kind, 'upstream_error');
  }
});

test('tier selectors alevel/blevel/clevel expand to tier fusion and reject mixing', async () => {
  const a = makeRequest(['--provider', 'alevel', '--search', 'x']);
  assert.equal(a.selection.mode, 'fusion');
  assert.deepEqual([...a.selection.names].sort(), [
    'epochal',
    'exa',
    'keenable',
    'parallel',
    'perplexity',
  ]);
  const b = makeRequest(['--provider', 'blevel', '--search', 'x']);
  assert.deepEqual([...b.selection.names].sort(), [
    'anysearch',
    'brave',
    'linkup',
    'tavily',
    'tinyfish',
    'you',
  ]);
  const c = makeRequest(['--provider', 'clevel', '--search', 'x']);
  assert.deepEqual([...c.selection.names].sort(), ['bing_web', 'parallel_free', 'quark']);
  assert.throws(() => makeRequest(['--provider', 'alevel,exa', '--search', 'x']));
});

test('Opt2: detectQueryLanguage counts non-whitespace Unicode code points with exact 51% threshold', () => {
  // Pure Chinese / English
  assert.equal(detectQueryLanguage('人工智能大模型'), 'zh');
  assert.equal(detectQueryLanguage('Node.js fetch API'), 'en');
  assert.equal(detectQueryLanguage('  2026 人工智能 发展  '), 'zh'); // 6 Han / 10 non-ws = 60%

  // Mixed Chinese-English technical queries
  assert.equal(detectQueryLanguage('PostgreSQL MVCC 事务隔离级别'), 'en'); // 14 En / 20 = 70%
  assert.equal(detectQueryLanguage('AI 人工智能大模型推理优化实战'), 'zh'); // 12 Han / 14 = 85.7%
  assert.equal(detectQueryLanguage('React 18 新特性'), 'other'); // 5 En (50%), 3 Han (30%), 2 digits (20%)

  // Pure digits, punctuation, whitespace, and non-zh/en scripts
  assert.equal(detectQueryLanguage('123456'), 'other');
  assert.equal(detectQueryLanguage('2026-12-26'), 'other');
  assert.equal(detectQueryLanguage('---!!!'), 'other');
  assert.equal(detectQueryLanguage('   \t\n  '), 'other');
  assert.equal(detectQueryLanguage('日本語のテスト'), 'other'); // 3 Han / 7 = 42.9%
  assert.equal(detectQueryLanguage('안녕하세요'), 'other');

  // Surrogate-pair code points (CJK Extension B & Emoji) count as 1 code point each
  assert.equal(detectQueryLanguage('𠀀𠀁a'), 'zh'); // 2 Han / 3 = 66.7%
  assert.equal(detectQueryLanguage('😀a'), 'other'); // 1 En / 2 = 50%

  // Exact 51% boundary
  assert.equal(detectQueryLanguage(`${'中'.repeat(51)}${'1'.repeat(49)}`), 'zh'); // 51/100 = 51%
  assert.equal(detectQueryLanguage(`${'中'.repeat(50)}${'1'.repeat(50)}`), 'other'); // 50/100 = 50%
  assert.equal(detectQueryLanguage(`${'中'.repeat(51)}${'1'.repeat(50)}`), 'other'); // 51/101 = 50.495%
  assert.equal(detectQueryLanguage(`${'中'.repeat(52)}${'1'.repeat(49)}`), 'zh'); // 52/101 = 51.485%

  assert.equal(detectQueryLanguage(`${'a'.repeat(51)}${'1'.repeat(49)}`), 'en'); // 51/100 = 51%
  assert.equal(detectQueryLanguage(`${'a'.repeat(50)}${'1'.repeat(50)}`), 'other'); // 50/100 = 50%
  assert.equal(detectQueryLanguage(`${'a'.repeat(51)}${'1'.repeat(50)}`), 'other'); // 51/101 = 50.495%
  assert.equal(detectQueryLanguage(`${'a'.repeat(52)}${'1'.repeat(49)}`), 'en'); // 52/101 = 51.485%
});

test('Opt2: language-split RRF coefficients priority, fallback, validation, and fusion ranking', async () => {
  const cfg = allKeysConfig({
    PLATYPUS_RRF_COEFFICIENTS_ZH: '{"exa":2.2}',
    PLATYPUS_RRF_COEFFICIENTS_EN: '{"tavily":2.4}',
    PLATYPUS_RRF_COEFFICIENTS: '{"exa":1.1,"tavily":1.3}',
  });

  // 1) ZH uses _ZH over generic; unlisted providers fall back to defaults
  const zhReq = makeRequest(['--provider', 'exa,tavily', '--search', '中文检索测试'], cfg);
  assert.equal(zhReq.selection.mode, 'fusion');
  if (zhReq.selection.mode === 'fusion') {
    assert.equal(zhReq.selection.coefficients.get('exa'), 2.2);
    assert.equal(zhReq.selection.coefficients.get('tavily'), DEFAULT_RRF_COEFFICIENTS.tavily);
  }

  // 2) EN uses _EN over generic
  const enReq = makeRequest(['--provider', 'exa,tavily', '--search', 'English search query'], cfg);
  if (enReq.selection.mode === 'fusion') {
    assert.equal(enReq.selection.coefficients.get('tavily'), 2.4);
    assert.equal(enReq.selection.coefficients.get('exa'), DEFAULT_RRF_COEFFICIENTS.exa);
  }

  // 3) Other language (pure digits / balanced mixed) falls back to generic PLATYPUS_RRF_COEFFICIENTS
  const otherReq = makeRequest(['--provider', 'exa,tavily', '--search', '123456'], cfg);
  if (otherReq.selection.mode === 'fusion') {
    assert.equal(otherReq.selection.coefficients.get('exa'), 1.1);
    assert.equal(otherReq.selection.coefficients.get('tavily'), 1.3);
  }

  // 4) Missing or blank _ZH/_EN falls back to generic, and blank generic falls back to defaults
  const fallbackCfg = allKeysConfig({
    PLATYPUS_RRF_COEFFICIENTS_ZH: '   ',
    PLATYPUS_RRF_COEFFICIENTS: '{"exa":1.9}',
  });
  const zhFallback = makeRequest(['--provider', 'exa,tavily', '--search', '人工智能'], fallbackCfg);
  if (zhFallback.selection.mode === 'fusion') {
    assert.equal(zhFallback.selection.coefficients.get('exa'), 1.9);
  }
  const enFallback = makeRequest(
    ['--provider', 'exa,tavily', '--search', 'hello world'],
    fallbackCfg,
  );
  if (enFallback.selection.mode === 'fusion') {
    assert.equal(enFallback.selection.coefficients.get('exa'), 1.9);
  }
  const allBlank = makeRequest(
    ['--provider', 'exa,tavily', '--search', '人工智能'],
    allKeysConfig({
      PLATYPUS_RRF_COEFFICIENTS_ZH: '',
      PLATYPUS_RRF_COEFFICIENTS_EN: '',
      PLATYPUS_RRF_COEFFICIENTS: '  ',
    }),
  );
  if (allBlank.selection.mode === 'fusion') {
    assert.equal(allBlank.selection.coefficients.get('exa'), DEFAULT_RRF_COEFFICIENTS.exa);
    assert.equal(allBlank.selection.coefficients.get('tavily'), DEFAULT_RRF_COEFFICIENTS.tavily);
  }

  // 5) Validation rejects unknown provider / non-positive / malformed JSON in fusion, ignored in single
  for (const bad of ['{"unknown":1}', '{"exa":0}', '{"exa":-2}', '[]', 'not-json']) {
    const badZh = allKeysConfig({ PLATYPUS_RRF_COEFFICIENTS_ZH: bad });
    assert.throws(
      () => makeRequest(['--provider', 'exa,tavily', '--search', '中文查询'], badZh),
      /PLATYPUS_RRF_COEFFICIENTS_ZH/u,
    );
    assert.doesNotThrow(() => makeRequest(['--provider', 'exa', '--search', '中文查询'], badZh));

    const badEn = allKeysConfig({ PLATYPUS_RRF_COEFFICIENTS_EN: bad });
    assert.throws(
      () => makeRequest(['--provider', 'all', '--search', 'english query'], badEn),
      /PLATYPUS_RRF_COEFFICIENTS_EN/u,
    );
    assert.doesNotThrow(() =>
      makeRequest(['--provider', 'exa', '--search', 'english query'], badEn),
    );
  }

  // 6) End-to-end fusion ranking flips between ZH and EN queries
  const mockFetch: typeof fetch = async (input) => {
    const url = String(input);
    if (url.includes('api.exa.ai')) {
      return new Response(
        JSON.stringify({
          results: [{ url: 'https://exa.example.com/1', title: 'Exa Hit', text: 'exa snippet' }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    return new Response(
      JSON.stringify({
        results: [
          { url: 'https://tavily.example.com/1', title: 'Tavily Hit', content: 'tavily snippet' },
        ],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  };
  const zhRes = await searchService.search(zhReq, cfg, mockFetch);
  assert.equal(zhRes.ok, true);
  assert.equal(zhRes.results[0]?.url, 'exa.example.com/1');
  assert.equal(zhRes.providers.exa?.coefficient, 2.2);
  assert.equal(zhRes.providers.tavily?.coefficient, DEFAULT_RRF_COEFFICIENTS.tavily);

  const enRes = await searchService.search(enReq, cfg, mockFetch);
  assert.equal(enRes.ok, true);
  assert.equal(enRes.results[0]?.url, 'tavily.example.com/1');
  assert.equal(enRes.providers.tavily?.coefficient, 2.4);
  assert.equal(enRes.providers.exa?.coefficient, DEFAULT_RRF_COEFFICIENTS.exa);
});

test('Opt5: stripUnsafeInvisible removes unsafe controls/invisible chars while preserving ZWJ, ZWNJ, LRM/RLM, VS16, and whitespace', () => {
  // Bidi embedding/override (U+202A–U+202E)
  assert.equal(stripUnsafeInvisible('a\u202Ab\u202Bc\u202Cd\u202De\u202Ef'), 'abcdef');
  // Bidi isolate controls (U+2066–U+2069)
  assert.equal(stripUnsafeInvisible('a\u2066b\u2067c\u2068d\u2069e'), 'abcde');
  // Unicode Tags (U+E0000–U+E007F)
  const tagSmuggling = `normal${String.fromCodePoint(0xe0000, 0xe0001, 0xe0041, 0xe007f)}text`;
  assert.equal(stripUnsafeInvisible(tagSmuggling), 'normaltext');
  // ZWSP (U+200B), WJ (U+2060), BOM (U+FEFF), SHY (U+00AD)
  assert.equal(stripUnsafeInvisible('\uFEFFcon\u00ADnec\u200Btion\u2060!'), 'connection!');
  // C0 controls (except \t \n \r), DEL (U+007F), and C1 controls (U+0080–U+009F)
  assert.equal(
    stripUnsafeInvisible(
      'ok\u0000\u0007\u0008\u000B\u000C\u000E\u001F\u007F\u0080\u0085\u009F\t\n\rend',
    ),
    'ok\t\n\rend',
  );

  // Preserved: Emoji ZWJ (U+200D) and VS16 (U+FE0F)
  const emoji = '👨‍👩‍👧‍👦 😮‍💨 🙂‍↔️ 🛠️ ⚠️';
  assert.equal(stripUnsafeInvisible(emoji), emoji);
  assert.ok(stripUnsafeInvisible(emoji).includes('\u200D'));
  assert.ok(stripUnsafeInvisible(emoji).includes('\uFE0F'));

  // Preserved: Persian ZWNJ (U+200C)
  const persian = 'می‌خواهم کتاب‌ها را بخوانم';
  assert.equal(stripUnsafeInvisible(persian), persian);
  assert.ok(stripUnsafeInvisible(persian).includes('\u200C'));

  // Preserved: LRM (U+200E) and RLM (U+200F)
  const directional = 'مرحبا\u200E123\u200F!';
  assert.equal(stripUnsafeInvisible(directional), directional);
});

test('Opt5: mandatory sanitization runs before truncation, title_contains matching, and AI length validation', async () => {
  // 1) truncateSnippet strips unsafe invisible chars BEFORE counting snippet_max_chars
  const trunc = truncateSnippet('abc\u200B\u200B\u200Bdef', 6);
  assert.deepEqual(trunc, { snippet: 'abcdef', truncated: false });
  assert.deepEqual(truncateSnippet('\u200B\u202E\uFEFF', 10), { snippet: null, truncated: false });

  // 2) End-to-end title & snippet cleaning (without AI) + title_contains across JSON (exa) and HTML (bing_web)
  const exaReq = makeRequest([
    '--provider',
    'exa',
    '--search',
    'security',
    '--title_contains',
    'TrojanSource',
    '--snippet_max_chars',
    '26',
  ]);
  const exaRes = await searchService.search(
    exaReq,
    allKeysConfig(),
    async () =>
      new Response(
        JSON.stringify({
          results: [
            {
              url: 'https://docs.example.com/a',
              title: 'Trojan\u202E&#x200B;Source Guide 🛠️',
              text: `\uFEFFhello\u200B\u00AD\u0007${String.fromCodePoint(0xe0041)} world 👨‍👩‍👧‍👦 می‌خواهم`,
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
  );
  assert.equal(exaRes.ok, true);
  assert.equal(exaRes.results.length, 1);
  assert.equal(exaRes.results[0]?.title, 'TrojanSource Guide 🛠️');
  assert.equal(exaRes.results[0]?.snippet, 'hello world 👨‍👩‍👧‍👦 می\u200Cخوا');
  assert.equal(exaRes.results[0]?.truncated, true);

  // HTML provider (bing_web) title does not go through display(), verified via sanitizeHitFields after mapHit
  const bingReq = makeRequest(
    ['--provider', 'bing_web', '--search', 'security', '--title_contains', 'VisibleTitle'],
    configFrom({}),
  );
  const bingHtml =
    '<html><body><ol id="b_results"><li class="b_algo"><h2><a href="https://example.org/post">Visible\u200B\u2066Title</a></h2><div class="b_caption"><p>clean\u200B\u202E snippet 👨‍👩‍👧‍👦</p></div></li></ol></body></html>';
  const bingRes = await searchService.search(
    bingReq,
    configFrom({}),
    async () => new Response(bingHtml, { status: 200, headers: { 'Content-Type': 'text/html' } }),
  );
  assert.equal(bingRes.ok, true);
  assert.equal(bingRes.results.length, 1);
  assert.equal(bingRes.results[0]?.title, 'VisibleTitle');
  assert.equal(bingRes.results[0]?.snippet, 'clean snippet 👨‍👩‍👧‍👦');

  // 3) AI length validation uses the post-stripped snippet as baseline (rejects 6 chars when stripped len is 5)
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
    });
    req.on('end', () => {
      const parsed = JSON.parse(body) as { messages: Array<{ role: string; content: string }> };
      const userMsg = parsed.messages.find((m) => m.role === 'user')?.content ?? '';
      assert.equal(userMsg, JSON.stringify(['hello']));
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          choices: [{ message: { role: 'assistant', content: JSON.stringify(['hello!']) } }],
        }),
      );
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  try {
    const aiCfg = allKeysConfig({
      PLATYPUS_AI_FORMAT: 'openai',
      PLATYPUS_AI_API_KEY: 'ai-test-key',
      PLATYPUS_AI_MODEL: 'gpt-test',
      PLATYPUS_AI_BASE_URL: `http://127.0.0.1:${port}/v1`,
    });
    const aiReq = makeRequest(['--provider', 'exa', '--search', 'hello'], aiCfg, {
      aiEnabled: true,
    });
    const aiRes = await searchService.search(
      aiReq,
      aiCfg,
      async () =>
        new Response(
          JSON.stringify({
            results: [
              {
                url: 'https://docs.example.com/ai',
                title: 'AI Baseline',
                text: 'hello\u200B\u200B\u200B',
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
    );
    assert.equal(aiRes.ok, true);
    assert.equal(aiRes.results[0]?.snippet, 'hello');
    assert.equal(aiRes.ai.status, 'failed');
    assert.equal(aiRes.ai.reason, 'ai_invalid_output');
  } finally {
    server.close();
  }
});

test('Opt7: all 8 newly configurable providers honor PLATYPUS_<PROVIDER>_BASE_URL defaults, suffixes, and strict validation', async () => {
  interface Opt7Case {
    provider: WebId;
    envKey: string;
    defaultOrigin: string;
    suffix: string;
    makeBody: () => unknown;
  }

  const cases: Opt7Case[] = [
    {
      provider: 'anysearch',
      envKey: 'PLATYPUS_ANYSEARCH_BASE_URL',
      defaultOrigin: 'https://api.anysearch.com',
      suffix: '/v1/search',
      makeBody: () => ({
        code: 0,
        data: { results: [{ url: 'https://example.com/a', title: 'A', snippet: 'S' }] },
      }),
    },
    {
      provider: 'epochal',
      envKey: 'PLATYPUS_EPOCHAL_BASE_URL',
      defaultOrigin: 'https://api.epochal.com',
      suffix: '/v1/search',
      makeBody: () => ({ results: [{ url: 'https://example.com/e', title: 'E', snippet: 'S' }] }),
    },
    {
      provider: 'keenable',
      envKey: 'PLATYPUS_KEENABLE_BASE_URL',
      defaultOrigin: 'https://api.keenable.ai',
      suffix: '/v1/search',
      makeBody: () => ({ results: [{ url: 'https://example.com/k', title: 'K', snippet: 'S' }] }),
    },
    {
      provider: 'linkup',
      envKey: 'PLATYPUS_LINKUP_BASE_URL',
      defaultOrigin: 'https://api.linkup.so',
      suffix: '/v1/search',
      makeBody: () => ({
        results: [{ url: 'https://example.com/l', name: 'L', content: 'S' }],
      }),
    },
    {
      provider: 'parallel',
      envKey: 'PLATYPUS_PARALLEL_BASE_URL',
      defaultOrigin: 'https://api.parallel.ai',
      suffix: '/v1/search',
      makeBody: () => ({
        results: [{ url: 'https://example.com/p', title: 'P', excerpts: ['S'] }],
      }),
    },
    {
      provider: 'perplexity',
      envKey: 'PLATYPUS_PERPLEXITY_BASE_URL',
      defaultOrigin: 'https://api.perplexity.ai',
      suffix: '/search',
      makeBody: () => ({ results: [{ url: 'https://example.com/x', title: 'X', snippet: 'S' }] }),
    },
    {
      provider: 'tinyfish',
      envKey: 'PLATYPUS_TINYFISH_BASE_URL',
      defaultOrigin: 'https://api.search.tinyfish.ai',
      suffix: '/',
      makeBody: () => ({ results: [{ url: 'https://example.com/t', title: 'T', snippet: 'S' }] }),
    },
    {
      provider: 'you',
      envKey: 'PLATYPUS_YOU_BASE_URL',
      defaultOrigin: 'https://ydc-index.io',
      suffix: '/v1/search',
      makeBody: () => ({
        results: { web: [{ url: 'https://example.com/y', title: 'Y', description: 'S' }] },
      }),
    },
  ];

  // 1. Default official URL (unset and whitespace-only) + custom BASE_URL (origin, path prefix, trailing slashes)
  for (const item of cases) {
    // 1a. Unset / whitespace-only falls back to official default
    for (const baseVal of [undefined, '   ']) {
      const cfg = allKeysConfig(baseVal === undefined ? {} : { [item.envKey]: baseVal });
      const req = makeRequest(['--provider', item.provider, '--search', 'opt7'], cfg);
      const seen: string[] = [];
      const res = await searchService.search(req, cfg, async (input) => {
        seen.push(String(input));
        return jsonResponse(item.makeBody());
      });
      assert.equal(res.ok, true, `${item.provider} default should succeed`);
      assert.equal(seen.length, 1);
      const parsed = new URL(seen[0] as string);
      assert.equal(`${parsed.origin}${parsed.pathname}`, `${item.defaultOrigin}${item.suffix}`);
      if (item.provider === 'tinyfish') {
        assert.equal(parsed.searchParams.get('query'), 'opt7');
      }
    }

    // 1b. Custom BASE_URL with path prefix and trailing slashes
    for (const customBase of [
      'https://gw.example.internal/proxy',
      'https://gw.example.internal/proxy///',
    ]) {
      const cfg = allKeysConfig({ [item.envKey]: customBase });
      const req = makeRequest(['--provider', item.provider, '--search', 'opt7'], cfg);
      const seen: string[] = [];
      const res = await searchService.search(req, cfg, async (input) => {
        seen.push(String(input));
        return jsonResponse(item.makeBody());
      });
      assert.equal(res.ok, true, `${item.provider} custom BASE_URL should succeed`);
      assert.equal(seen.length, 1);
      const parsed = new URL(seen[0] as string);
      assert.equal(
        `${parsed.origin}${parsed.pathname}`,
        `https://gw.example.internal/proxy${item.suffix}`,
      );
      if (item.provider === 'tinyfish') {
        assert.equal(parsed.searchParams.get('query'), 'opt7');
      }
    }

    // 2. Reject inline user:pass credentials (B1), invalid URLs, and non-http/https without echoing input
    const badInputs = [
      { value: 'https://alice:SECRET_PASS_7788@gw.example.internal', leak: 'SECRET_PASS_7788' },
      { value: 'https://onlyuser@gw.example.internal', leak: 'onlyuser' },
      { value: 'not-a-valid-url-TOKEN_9911', leak: 'TOKEN_9911' },
      { value: 'http://', leak: 'http://' },
      { value: 'ftp://bad-proto-TOKEN_2233.example.com', leak: 'TOKEN_2233' },
    ];
    for (const bad of badInputs) {
      let fetchCount = 0;
      const cfg = allKeysConfig({ [item.envKey]: bad.value });
      const req = makeRequest(['--provider', item.provider, '--search', 'opt7'], cfg);
      const res = await searchService.search(req, cfg, async () => {
        fetchCount++;
        return jsonResponse(item.makeBody());
      });
      assert.equal(fetchCount, 0, `${item.provider} must not fetch on bad BASE_URL: ${bad.value}`);
      assert.equal(res.ok, false);
      assert.equal(res.failures.length, 1);
      assert.equal(res.failures[0]?.kind, 'request_error');
      assert.equal(res.failures[0]?.http_status, null);
      const serialized = JSON.stringify(res);
      assert.equal(
        serialized.includes(bad.leak),
        false,
        `${item.provider} must not echo invalid BASE_URL input (${bad.leak})`,
      );
    }
  }

  // 3. Fusion mode: invalid BASE_URL on one provider does not block valid custom BASE_URL on another
  const mixedCfg = allKeysConfig({
    PLATYPUS_KEENABLE_BASE_URL: 'https://user:LEAK_ME_NOT@gw.example.internal',
    PLATYPUS_PERPLEXITY_BASE_URL: 'https://proxy.example.internal/pplx/',
  });
  const mixedReq = makeRequest(['--provider', 'keenable,perplexity', '--search', 'mix'], mixedCfg);
  const fetched: string[] = [];
  const mixedRes = await searchService.search(mixedReq, mixedCfg, async (input) => {
    fetched.push(String(input));
    return jsonResponse({
      results: [{ url: 'https://example.com/p1', title: 'P1', snippet: 'OK' }],
    });
  });
  assert.deepEqual(fetched, ['https://proxy.example.internal/pplx/search']);
  assert.equal(mixedRes.ok, true);
  assert.deepEqual(mixedRes.successful_providers, ['perplexity']);
  assert.equal(mixedRes.failures.length, 1);
  assert.equal(mixedRes.failures[0]?.provider, 'keenable');
  assert.equal(mixedRes.failures[0]?.kind, 'request_error');
  assert.equal(JSON.stringify(mixedRes).includes('LEAK_ME_NOT'), false);

  // 4. C-tier consistency: bare "http://" is also rejected as invalid URL with zero fetches
  for (const [provider, envKey] of [
    ['parallel_free', 'PLATYPUS_PARALLEL_FREE_BASE_URL'],
    ['bing_web', 'PLATYPUS_BING_WEB_BASE_URL'],
    ['quark', 'PLATYPUS_QUARK_BASE_URL'],
  ] as const) {
    let fetchCount = 0;
    const cfg = configFrom({ [envKey]: 'http://' });
    const req = makeRequest(['--provider', provider, '--search', 'c-tier'], cfg);
    const res = await searchService.search(req, cfg, async () => {
      fetchCount++;
      return jsonResponse({});
    });
    assert.equal(fetchCount, 0);
    assert.equal(res.ok, false);
    assert.equal(res.failures[0]?.kind, 'request_error');
    assert.equal(JSON.stringify(res).includes('http://'), false);
  }
});

test('Opt8: canonicalUrl normalization, extended tracking blacklist, query sorting, and scheme-less display URL', () => {
  // 1. Scheme stripping & http/https merge
  assert.equal(canonicalUrl(new URL('http://example.com/a')), 'example.com/a');
  assert.equal(canonicalUrl(new URL('https://example.com/a')), 'example.com/a');

  // 2. Trailing slashes (non-root & root) + hostname case/trailing dot
  assert.equal(canonicalUrl(new URL('https://Example.COM./a/b///')), 'example.com/a/b');
  assert.equal(canonicalUrl(new URL('https://example.com/a/b')), 'example.com/a/b');
  assert.equal(canonicalUrl(new URL('https://example.com/')), 'example.com');
  assert.equal(canonicalUrl(new URL('https://example.com')), 'example.com');
  assert.equal(canonicalUrl(new URL('https://example.com/?id=1')), 'example.com?id=1');

  // 3. www. and subdomains are NOT folded; path case is preserved; non-default ports are preserved
  assert.notEqual(
    canonicalUrl(new URL('https://www.example.com/a')),
    canonicalUrl(new URL('https://example.com/a')),
  );
  assert.equal(canonicalUrl(new URL('https://www.example.com/a/')), 'www.example.com/a');
  assert.notEqual(
    canonicalUrl(new URL('https://m.example.com/a')),
    canonicalUrl(new URL('https://docs.example.com/a')),
  );
  assert.notEqual(
    canonicalUrl(new URL('https://github.com/Org/Repo')),
    canonicalUrl(new URL('https://github.com/org/repo')),
  );
  assert.equal(canonicalUrl(new URL('http://example.com:8080/a/')), 'example.com:8080/a');
  assert.equal(canonicalUrl(new URL('http://example.com:80/a')), 'example.com/a');
  assert.equal(canonicalUrl(new URL('https://example.com:443/a')), 'example.com/a');
  assert.notEqual(
    canonicalUrl(new URL('http://example.com:8080/a')),
    canonicalUrl(new URL('http://example.com/a')),
  );

  // 4. Extended tracking parameter blacklist (case-insensitive)
  const trackingParams = [
    'utm_source=x',
    'UTM_MEDIUM=cpc',
    'gclid=1',
    'fbclid=2',
    'spm=a1.b2',
    'spm_id_from=333.999',
    'from_spmid=333.100',
    'vd_source=abc',
    'msclkid=3',
    'twclid=4',
    'ttclid=5',
    'yclid=6',
    'li_fat_id=7',
    'igshid=8',
    'gclsrc=aw.ds',
    'dclid=9',
    'wbraid=10',
    'gbraid=11',
    'mc_cid=12',
    'mc_eid=13',
    'mkt_tok=14',
    'srsltid=15',
    'ef_id=16',
    's_kwcid=17',
    'ref_src=18',
    'ref_url=19',
    'hsCtaTracking=20',
    '__hsfp=21',
    '__hssc=22',
    '__hstc=23',
    '_ga=24',
    '_gl=25',
  ];
  assert.equal(
    canonicalUrl(new URL(`https://www.bilibili.com/video/BV1xx?${trackingParams.join('&')}`)),
    'www.bilibili.com/video/BV1xx',
  );

  // 5. Business/content ID params are strictly preserved
  const businessParams = [
    'v=abc',
    'id=42',
    'p=2',
    'q=node',
    's=1',
    't=30',
    'seq=100',
    'type=2',
    'list=PL1',
    'page=3',
    'before=861',
    'hl=zh-CN',
    'gl=CN',
    'lang=zh',
    'from=10',
    'ref=home',
    'source=web',
  ];
  const businessCanon = canonicalUrl(
    new URL(`https://example.com/item?${businessParams.join('&')}`),
  );
  for (const pair of businessParams) {
    assert.ok(businessCanon.includes(pair), `business param must be preserved: ${pair}`);
  }

  // 6. Query param sorting on non-signed URLs + stable order for duplicate keys + original encoding
  assert.equal(
    canonicalUrl(new URL('https://apps.microsoft.com/detail/9n?gl=CN&hl=zh-CN')),
    canonicalUrl(new URL('https://apps.microsoft.com/detail/9n?hl=zh-CN&gl=CN')),
  );
  assert.equal(
    canonicalUrl(new URL('https://example.com/p?tag=second&utm_source=x&id=1&tag=first&a=%20')),
    'example.com/p?a=%20&id=1&tag=second&tag=first',
  );

  // 7. Signature-exempt URLs: neither stripped nor sorted
  assert.equal(
    canonicalUrl(new URL('https://cdn.example.com/f?z=1&utm_source=a&sig=xyz&a=2#top')),
    'cdn.example.com/f?z=1&utm_source=a&sig=xyz&a=2',
  );
  assert.equal(
    canonicalUrl(
      new URL('https://s3.example.com/obj?X-Amz-Signature=abc&utm_medium=x&b=2&a=1#!/view'),
    ),
    's3.example.com/obj?X-Amz-Signature=abc&utm_medium=x&b=2&a=1#!/view',
  );

  // 8. Hash handling
  assert.equal(canonicalUrl(new URL('https://example.com/p#section-2')), 'example.com/p');
  assert.equal(canonicalUrl(new URL('https://example.com/p/#/route')), 'example.com/p#/route');
  assert.equal(canonicalUrl(new URL('https://example.com/#!/app')), 'example.com#!/app');

  // 9. formatDisplayUrl strips only http:// / https://
  assert.equal(
    formatDisplayUrl(new URL('https://example.com/a?utm_source=x#top')),
    'example.com/a?utm_source=x#top',
  );
  assert.equal(formatDisplayUrl(new URL('http://example.com:8080/a/')), 'example.com:8080/a/');
  assert.equal(formatDisplayUrl(new URL('https://www.example.com/')), 'www.example.com/');
});

test('Opt8: single-provider dedup and cross-provider RRF fusion reuse new canonicalUrl and output scheme-less result.url', async () => {
  const cfg = allKeysConfig();

  // 1. Single-provider dedup (stats.duplicates)
  const singleReq = makeRequest(
    ['--provider', 'exa', '--search', 'opt8-single', '--limit', '10'],
    cfg,
  );
  const singleRes = await searchService.search(singleReq, cfg, async () =>
    jsonResponse({
      results: [
        {
          url: 'http://example.com/doc/?hl=zh-CN&gl=CN&spm_id_from=333.999#intro',
          title: 'Doc 1',
          highlights: ['First'],
        },
        {
          url: 'https://example.com/doc?gl=CN&hl=zh-CN&_ga=123',
          title: 'Doc 1 dup',
          highlights: ['Dup'],
        },
        {
          url: 'https://www.example.com/doc?gl=CN&hl=zh-CN',
          title: 'Doc www distinct',
          highlights: ['WWW'],
        },
        {
          url: 'https://example.com/Doc?gl=CN&hl=zh-CN',
          title: 'Doc case distinct',
          highlights: ['Case'],
        },
      ],
    }),
  );
  assert.equal(singleRes.ok, true);
  assert.equal(singleRes.results.length, 3);
  assert.equal(singleRes.providers.exa?.received, 4);
  assert.equal(singleRes.providers.exa?.duplicates, 1);
  assert.equal(singleRes.providers.exa?.accepted, 3);
  assert.equal(
    singleRes.results[0]?.url,
    'example.com/doc/?hl=zh-CN&gl=CN&spm_id_from=333.999#intro',
  );
  assert.equal(singleRes.results[1]?.url, 'www.example.com/doc?gl=CN&hl=zh-CN');
  assert.equal(singleRes.results[2]?.url, 'example.com/Doc?gl=CN&hl=zh-CN');
  assert.equal(
    singleRes.results.every((r) => !/^https?:\/\//iu.test(r.url)),
    true,
  );

  // 2. Cross-provider RRF fusion merges http/https + trailing slash + tracking params + reordered query params
  const fusionReq = makeRequest(
    ['--provider', 'exa,tavily', '--search', 'opt8-fusion', '--limit', '5'],
    cfg,
  );
  const fusionRes = await searchService.search(fusionReq, cfg, async (input) => {
    const url = String(input);
    if (url.includes('exa.ai')) {
      return jsonResponse({
        results: [
          {
            url: 'http://example.com/guide/?hl=en&gl=US&srsltid=abc123#sec',
            title: 'Guide Exa',
            highlights: ['Exa snippet'],
          },
          {
            url: 'https://example.com:8080/guide',
            title: 'Guide 8080',
            highlights: ['Port 8080'],
          },
        ],
      });
    }
    return jsonResponse({
      results: [
        {
          url: 'https://example.com/guide?gl=US&hl=en&vd_source=xyz',
          title: 'Guide Tavily',
          content: 'Tavily snippet',
        },
      ],
    });
  });

  assert.equal(fusionRes.ok, true);
  assert.equal(fusionRes.unique_candidates, 2);
  assert.equal(fusionRes.results.length, 2);
  assert.deepEqual(fusionRes.results[0]?.providers, ['exa', 'tavily']);
  assert.deepEqual(fusionRes.results[0]?.source_ranks, { exa: 1, tavily: 1 });
  assert.equal(fusionRes.results[0]?.url, 'example.com/guide/?hl=en&gl=US&srsltid=abc123#sec');
  assert.equal(fusionRes.results[1]?.url, 'example.com:8080/guide');
  assert.ok(Math.abs((fusionRes.results[0]?.score ?? 0) - (1.5 / 61 + 1.0 / 61)) < 1e-12);
});
