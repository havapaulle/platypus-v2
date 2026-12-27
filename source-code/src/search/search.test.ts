/**
 * @module search/search.test
 * Platypus 全链路自动化测试套件（基于 Node 内置 `node:test` 与本地 HTTP Stub 服务）。
 * 覆盖注册表校验、参数解析与预检、闭区间日期、`--extra-json` 安全沙箱、14 家渠道适配与反爬判定、
 * RRF 语言权重融合、URL 规范化去重、不可见字符清洗以及 AI 清洗与防新增链接回归测试。
 */
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { extractLinks, findNewlyAddedLink, parseSrcsetUrls } from '../ai/links.js';
import type { GetConfig } from '../config.js';
import { decodeBingTargetUrl } from '../providers/bing_web.js';
import {
  ALL_PROVIDERS,
  DEFAULT_RRF_COEFFICIENTS,
  WEB_DESCRIPTORS,
  WEB_PROVIDER_IDS,
  WEB_PROVIDER_REGISTRY,
  formatProviderList,
  getWebProvider,
  getWebProvidersByTier,
} from '../providers/registry.js';
import { sanitizeSecretText } from '../providers/safe-http.js';
import { prepareBatch } from './executor.js';
import { canonicalUrl, formatDisplayUrl, stripUnsafeInvisible, truncateSnippet } from './filter.js';
import { detectQueryLanguage, parseSearchRequest } from './options.js';
import {
  cleanupExpiredOriginDirs,
  resolveOriginResponseMaxBytes,
  serializeOriginPayload,
} from './origin.js';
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

test('registry invariants: WEB_DESCRIPTORS, WEB_PROVIDER_REGISTRY, tiers, and dynamic help', () => {
  const descriptorNames = WEB_DESCRIPTORS.map((d) => d.name);
  assert.equal(new Set(descriptorNames).size, descriptorNames.length);
  assert.equal(ALL_PROVIDERS.length, descriptorNames.length);
  assert.deepEqual([...WEB_PROVIDER_IDS].sort(), [...descriptorNames].sort());
  assert.deepEqual(Object.keys(WEB_PROVIDER_REGISTRY).sort(), [...descriptorNames].sort());

  const tierTotal =
    getWebProvidersByTier('A').length +
    getWebProvidersByTier('B').length +
    getWebProvidersByTier('C').length;
  assert.equal(tierTotal, descriptorNames.length);

  for (const desc of WEB_DESCRIPTORS) {
    assert.ok(DEFAULT_RRF_COEFFICIENTS[desc.name] > 0);
    const help = formatProviderHelp(desc);
    assert.ok(help.includes(desc.name));
    for (const envVar of desc.requiredConfig) {
      assert.ok(help.includes(envVar));
    }
    for (const opt of desc.options) {
      assert.ok(help.includes(`--${opt.flag}`));
    }
    for (const p of desc.protectedPaths) {
      assert.ok(help.includes(p));
    }
  }
});

test('D1: --provider is mandatory; PLATYPUS_PRIORITY is ignored; RRF coefficients validated only in fusion', () => {
  assert.throws(() => makeRequest(['--search', 'node']), PreflightError);
  assert.throws(() => makeRequest(['--provider', '', '--search', 'node']), PreflightError);
  assert.throws(() => makeRequest(['--provider', 'exa,exa', '--search', 'node']), PreflightError);
  assert.throws(() => makeRequest(['--provider', 'all,exa', '--search', 'node']), PreflightError);
  assert.throws(
    () => makeRequest(['--provider', 'nonexistent', '--search', 'node']),
    PreflightError,
  );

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

test('patch: syntax, depth, duplicate-key, and mutual-exclusion rules', () => {
  assert.deepEqual({ ...parsePatchText('{"livecrawl":"always"}') }, { livecrawl: 'always' });

  for (const badJson of [
    '{"a":1,"a":2}',
    '{"a":1} {}',
    '[1,2]',
    '{"__proto__":{"x":1}}',
    '{"constructor":{"x":1}}',
    '{"a.b":1}',
    '{"":1}',
    `${'{"a":'.repeat(17)}1${'}'.repeat(17)}`,
  ]) {
    assert.throws(() => parsePatchText(badJson), PreflightError, `should reject ${badJson}`);
  }

  for (const badArgs of [
    ['--provider', 'exa,tavily', '--search', 'web', '--extra-json', '{"livecrawl":"always"}'],
    [
      '--provider',
      'exa,tavily',
      '--search',
      'web',
      '--extra-json-file',
      '/definitely/missing.json',
    ],
    [
      '--provider',
      'exa',
      '--search',
      'web',
      '--type',
      'neural',
      '--extra-json',
      '{"livecrawl":"always"}',
    ],
    ['--provider', 'exa', '--search', 'web', '--extra-json', '{"a":1}', '--extra-json', '{"b":2}'],
    [
      '--provider',
      'exa',
      '--search',
      'web',
      '--extra-json',
      '{"a":1}',
      '--extra-json-file',
      '/tmp/x.json',
    ],
  ]) {
    assert.throws(() => makeRequest(badArgs), PreflightError);
  }
});

test('patch: protected paths, forbidden transport/auth fields, and cross-field validation', () => {
  const exaDesc = getWebProvider('exa');
  const exaBaseExtra = exaDesc.web.decode([]);
  const exaPatched = exaDesc.web.plan(
    makeRequest(['--provider', 'exa', '--search', 'web']).common,
    exaBaseExtra,
    1,
    {
      patch: parsePatchText('{"contents":{"summary":true}}'),
      protectedPaths: exaDesc.protectedPaths,
      scalarOnly: false,
    },
  );
  assert.equal(exaPatched.ready, true);
  assert.deepEqual(exaPatched.plan.params.contents, { highlights: true, summary: true });

  // Protected path rejected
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

  // Transport/auth fields rejected without echoing sensitive key/value
  for (const secretPatch of [
    '{"Authorization":"Bearer secret-tok"}',
    '{"base_url":"https://evil.test"}',
    '{"api_key":"sk-123"}',
    '{"nested":{"x-api-key":"sk-456"}}',
    '{"headers":{"X-Test":"1"}}',
    '{"stream":true}',
  ]) {
    assert.throws(() => parsePatchText(secretPatch), PreflightError);
  }

  // Ancestor vs sibling leaf protection in applyPatch
  const siblingResult = applyPatch(
    { a: { b: 1 } },
    { a: { b: 1 } },
    { patch: parsePatchText('{"a":{"c":2}}'), protectedPaths: ['a.b'], scalarOnly: false },
  );
  assert.deepEqual(siblingResult, { a: { b: 1, c: 2 } });
  for (const badAncestor of ['{"a":{}}', '{"a":null}', '{"a":[]}', '{"a":{"b":2}}']) {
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

  // Cross-field validation still runs on patched params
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
});

test('patch: GET scalar-only and encoded query length limits', () => {
  const braveDesc = getWebProvider('brave');
  const braveBaseExtra = braveDesc.web.decode([]);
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

  for (const badGetPatch of [
    '{"extra":{"nested":true}}',
    '{"extra":[1,2]}',
    '{"extra":null}',
    `{"extra":"${'a'.repeat(1100)}"}`,
  ]) {
    assert.throws(
      () =>
        braveDesc.web.plan(
          makeRequest(['--provider', 'brave', '--search', 'web']).common,
          braveBaseExtra,
          1,
          {
            patch: parsePatchText(badGetPatch),
            protectedPaths: braveDesc.protectedPaths,
            scalarOnly: true,
          },
        ),
      PreflightError,
    );
  }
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

test('AI secret redaction: embedded JSON errors, field-name overlap, and model label sanitization', () => {
  const secret = 'sk-live-secret-9999';
  const embedded = `upstream body: {"error":"{\\"api_key\\":\\"${secret}\\",\\"token\\":\\"tok-123\\"}"}`;
  const cleaned = sanitizeSecretText(embedded, [secret]);
  assert.doesNotMatch(cleaned, /sk-live-secret-9999|tok-123/u);
  assert.match(cleaned, /\[REDACTED\]/u);

  const overlap = sanitizeSecretText('authorization=Bearer secret-val api_key=my-key', [
    'secret-val',
    'my-key',
  ]);
  assert.doesNotMatch(overlap, /secret-val|my-key/u);
});

test('AI link guard: Markdown, HTML, srcset, autolink, and bare URL preservation vs tampering', () => {
  // Equivalent / preserved links must pass
  const preservedCases: Array<[string, string, string]> = [
    [
      'inline markdown + balanced parens',
      'See [Wiki](https://en.wikipedia.org/wiki/Foo_(Bar)) for details.',
      'See https://en.wikipedia.org/wiki/Foo_(Bar) for details.',
    ],
    [
      'reference link definition',
      'Read [docs][1].\n\n[1]: https://docs.example.test/v2',
      'Read [docs](https://docs.example.test/v2).',
    ],
    [
      'HTML href entity decoding',
      '<a href="https://site.test/a?x=1&amp;y=2">link</a>',
      '[link](https://site.test/a?x=1&y=2)',
    ],
    [
      'HTML div bare URL with &reg query param',
      'https://site.test/a?x=1&reg=us&y=2#s1',
      '<div>https://site.test/a?x=1&reg=us&y=2#s1</div>',
    ],
    [
      'HTML srcset comma-in-URL parsing',
      '<img srcset="https://cdn.test/a,1.png 1x, https://cdn.test/b.png 2x">',
      '![](https://cdn.test/a,1.png) ![](https://cdn.test/b.png)',
    ],
    [
      'CJK boundary after bare URL',
      '参考https://docs.example.test/guide，详见下文。',
      '详见 https://docs.example.test/guide',
    ],
    [
      'HTML comment ignored',
      'Hello world',
      '<!-- <a href="https://evil.test">x</a> -->Hello world',
    ],
  ];

  for (const [label, orig, cleaned] of preservedCases) {
    assert.equal(findNewlyAddedLink(orig, cleaned), undefined, `${label} should pass`);
  }

  // Tampered / injected links must be caught
  const tamperedCases: Array<[string, string, string]> = [
    ['changed host', 'See https://good.example.test/a', 'See https://evil.example.test/a'],
    ['injected HTML href', 'Plain summary text', '<a href="https://evil.example.test">click</a>'],
    [
      'injected srcset candidate',
      '<img src="https://cdn.test/a.png">',
      '<img src="https://cdn.test/a.png" srcset="https://evil.test/b.png 2x">',
    ],
    ['injected code block URL', 'Plain text', '`https://evil.example.test/hidden`'],
    ['injected reference def', 'Plain text', 'Plain text\n\n[x]: https://evil.example.test/ref'],
  ];

  for (const [label, orig, cleaned] of tamperedCases) {
    assert.notEqual(findNewlyAddedLink(orig, cleaned), undefined, `${label} should be rejected`);
  }

  assert.deepEqual(parseSrcsetUrls('/pic,a.png 1x, /pic-b.png 2x'), ['/pic,a.png', '/pic-b.png']);
  assert.ok(
    extractLinks('<https://angle.example.test/p>').includes('https://angle.example.test/p'),
  );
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

test('Quark AST punish detection vs query echo and Bing empty-SERP query echo exclusion', async () => {
  // Quark: real punish _config_ and relative location redirect fail; query echo in script stays empty
  const quarkPunishHtml =
    '<html><body><script>window._config_ = Object.assign({}, { action: "captcha", url: "/_____tmd_____/punish" });</script></body></html>';
  const quarkPunishRes = await searchService.search(
    makeRequest(['--provider', 'quark', '--search', 'normal query']),
    allKeysConfig(),
    async () =>
      new Response(quarkPunishHtml, { status: 200, headers: { 'content-type': 'text/html' } }),
  );
  assert.equal(quarkPunishRes.ok, false);
  assert.equal(quarkPunishRes.failures[0]?.kind, 'upstream_error');

  const quarkEchoHtml =
    '<html><body><script type="application/json" id="s-data-ss_text_1">{"data":{"initialData":{"titleProps":{"content":"Normal","dest_url":"https://example.com/ok"},"summaryProps":{"content":"S"}}}}</script><script>const state = { query: "_____tmd_____/punish" };</script></body></html>';
  const quarkEchoRes = await searchService.search(
    makeRequest(['--provider', 'quark', '--search', '_____tmd_____/punish']),
    allKeysConfig(),
    async () =>
      new Response(quarkEchoHtml, { status: 200, headers: { 'content-type': 'text/html' } }),
  );
  assert.equal(quarkEchoRes.ok, true);
  assert.equal(quarkEchoRes.results.length, 1);

  // Bing: plain-text empty SERP echoing the user query is not misclassified as anti-bot challenge
  const bingEmptyEchoHtml =
    '<html><body><main>There are no results for <strong>verify you are human</strong></main></body></html>';
  const bingEchoRes = await searchService.search(
    makeRequest(['--provider', 'bing_web', '--search', 'verify you are human']),
    allKeysConfig(),
    async () =>
      new Response(bingEmptyEchoHtml, { status: 200, headers: { 'content-type': 'text/html' } }),
  );
  assert.equal(bingEchoRes.ok, true);
  assert.equal(bingEchoRes.results.length, 0);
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

test('all 14 providers honor PLATYPUS_<PROVIDER>_BASE_URL overrides and reject invalid/userinfo URLs', async () => {
  const makeSuccessResponse = (provider: WebId): Response => {
    if (provider === 'bing_web') {
      return new Response(
        '<html><body><li class="b_algo"><h2><a href="https://example.com/b">B</a></h2><p>S</p></li></body></html>',
        { status: 200, headers: { 'content-type': 'text/html' } },
      );
    }
    if (provider === 'quark') {
      return new Response(
        '<html><body><script type="application/json" id="s-data-ss_text_1">{"data":{"initialData":{"titleProps":{"content":"Q","dest_url":"https://example.com/q"},"summaryProps":{"content":"S"}}}}</script></body></html>',
        { status: 200, headers: { 'content-type': 'text/html' } },
      );
    }
    if (provider === 'parallel_free') {
      return jsonResponse({
        jsonrpc: '2.0',
        id: 1,
        result: {
          structuredContent: {
            results: [{ url: 'https://example.com/pf', title: 'PF', excerpts: ['S'] }],
          },
        },
      });
    }
    if (provider === 'anysearch') {
      return jsonResponse({
        code: 0,
        data: { results: [{ url: 'https://example.com/a', title: 'A', snippet: 'S' }] },
      });
    }
    if (provider === 'brave' || provider === 'you') {
      return jsonResponse({
        web: { results: [{ url: 'https://example.com/w', title: 'W', description: 'S' }] },
        results: { web: [{ url: 'https://example.com/y', title: 'Y', description: 'S' }] },
      });
    }
    return jsonResponse({
      results: [
        {
          url: `https://example.com/${provider}`,
          title: provider,
          name: provider,
          snippet: 'S',
          content: 'S',
          excerpts: ['S'],
        },
      ],
    });
  };

  for (const desc of WEB_DESCRIPTORS) {
    const envKey = `PLATYPUS_${desc.name.toUpperCase()}_BASE_URL`;
    const customCfg = allKeysConfig({ [envKey]: 'https://proxy.example.test/gateway///' });
    const req = makeRequest(['--provider', desc.name, '--search', 'base-url-check'], customCfg);
    const seen: string[] = [];
    const okRes = await searchService.search(req, customCfg, async (input) => {
      seen.push(String(input));
      return makeSuccessResponse(desc.name);
    });
    assert.equal(okRes.ok, true, `${desc.name} custom BASE_URL should succeed`);
    assert.equal(seen.length, 1);
    const parsed = new URL(seen[0] as string);
    assert.equal(parsed.origin, 'https://proxy.example.test');
    assert.ok(parsed.pathname.startsWith('/gateway/'), `${desc.name} should preserve prefix`);

    const badCfg = allKeysConfig({ [envKey]: 'https://user:secret-pass@proxy.example.test' });
    let fetches = 0;
    const badRes = await searchService.search(
      makeRequest(['--provider', desc.name, '--search', 'base-url-check'], badCfg),
      badCfg,
      async () => {
        fetches++;
        return makeSuccessResponse(desc.name);
      },
    );
    assert.equal(badRes.ok, false);
    assert.equal(fetches, 0);
    assert.equal(badRes.failures[0]?.kind, 'request_error');
    assert.doesNotMatch(badRes.failures[0]?.reason ?? '', /secret-pass/u);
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

test('origin response files: single/multi/failure written, skipped/HTML omitted, MCP unpacked, invisible stripped, max-bytes truncated, TTL cleaned, unwritable degraded', async () => {
  const tmpSandbox = await mkdtemp(join(tmpdir(), 'platypus-origin-test-'));
  const prevTmp = process.env.TMPDIR;
  process.env.TMPDIR = tmpSandbox;

  try {
    // 1. Single provider success: full upstream JSON preserved (including extra fields like score/text/costDollars) + invisible chars stripped + 0600 permissions
    const exaCfg = configFrom({ PLATYPUS_EXA_API_KEY: 'exa-key-raw-check' });
    const exaReq = makeRequest(['--provider', 'exa', '--search', 'origin single'], exaCfg);
    const exaRes = await searchService.search(exaReq, exaCfg, async () =>
      jsonResponse({
        requestId: 'req-exa-123',
        costDollars: { total: 0.005 },
        results: [
          {
            url: 'https://example.com/doc',
            title: 'Doc\u202E Title',
            highlights: ['Short highlight'],
            text: 'Full article body\u200B with details',
            score: 0.987,
            author: 'Alice',
          },
        ],
      }),
    );
    assert.equal(exaRes.ok, true);
    const exaFile = exaRes.provider_origin_response_file_path.exa;
    assert.ok(exaFile);
    assert.ok(exaFile.startsWith(join(tmpSandbox, 'platypus', 'origin-responses')));
    const exaStat = await stat(exaFile);
    assert.equal(exaStat.mode & 0o777, 0o600);
    const exaSaved = JSON.parse(await readFile(exaFile, 'utf8')) as {
      requestId: string;
      costDollars: { total: number };
      results: Array<{ text: string; score: number; author: string; title: string }>;
    };
    assert.equal(exaSaved.requestId, 'req-exa-123');
    assert.equal(exaSaved.costDollars.total, 0.005);
    assert.equal(exaSaved.results[0]?.score, 0.987);
    assert.equal(exaSaved.results[0]?.author, 'Alice');
    assert.equal(exaSaved.results[0]?.title, 'Doc Title');
    assert.equal(exaSaved.results[0]?.text, 'Full article body with details');

    // 2. Multi-provider: JSON success + MCP unpacked + non-200 failure written; skipped & HTML success omitted
    const multiCfg = configFrom({
      PLATYPUS_EXA_API_KEY: 'exa-key-1',
      PLATYPUS_TAVILY_API_KEY: 'tvly-raw-error-key-check',
      // keenable intentionally omitted -> skipped
    });
    const multiReq = makeRequest(
      ['--provider', 'exa,tavily,keenable,parallel_free,bing_web', '--search', 'origin multi'],
      multiCfg,
    );
    const multiRes = await searchService.search(multiReq, multiCfg, async (input) => {
      const url = String(input);
      if (url.includes('exa.ai')) {
        return jsonResponse({
          results: [{ url: 'https://example.com/e', title: 'E', highlights: ['H'] }],
          autopromptString: 'expanded query',
        });
      }
      if (url.includes('tavily.com')) {
        return new Response(
          JSON.stringify({ detail: 'quota exceeded', echo_token: 'tvly-raw-error-key-check' }),
          {
            status: 429,
            headers: { 'content-type': 'application/json', 'x-request-id': 'req-429' },
          },
        );
      }
      if (url.includes('mcp.parallel.ai')) {
        const toolPayload = {
          search_id: 'pf-123',
          results: [{ url: 'https://example.com/pf', title: 'PF', excerpts: ['Ex'] }],
        };
        return jsonResponse({
          jsonrpc: '2.0',
          id: 1,
          result: {
            structuredContent: toolPayload,
            content: [{ type: 'text', text: JSON.stringify(toolPayload) }],
          },
        });
      }
      // bing_web HTML success
      return new Response(
        '<ol id="b_results"><li class="b_algo"><h2><a href="https://example.com/b">Bing</a></h2><p>S</p></li></ol>',
        { status: 200, headers: { 'content-type': 'text/html' } },
      );
    });

    assert.equal(multiRes.ok, true);
    const files = multiRes.provider_origin_response_file_path;
    assert.ok(files.exa);
    assert.ok(files.tavily);
    assert.ok(files.parallel_free);
    assert.equal(files.keenable, undefined); // skipped -> no file
    assert.equal(files.bing_web, undefined); // HTML success -> no file

    // Non-200 failure file keeps raw upstream JSON body without secret redaction, while stdout failure reason stays secret-safe
    assert.equal(JSON.stringify(multiRes).includes('tvly-raw-error-key-check'), false);
    const tavilyFailed = JSON.parse(await readFile(files.tavily, 'utf8')) as {
      provider: string;
      http_status: number;
      body: { detail: string; echo_token: string };
    };
    assert.equal(tavilyFailed.provider, 'tavily');
    assert.equal(tavilyFailed.http_status, 429);
    assert.equal(tavilyFailed.body.detail, 'quota exceeded');
    assert.equal(tavilyFailed.body.echo_token, 'tvly-raw-error-key-check');

    // parallel_free unpacks single structuredContent without JSON-RPC wrapper
    const pfSaved = JSON.parse(await readFile(files.parallel_free, 'utf8')) as Record<
      string,
      unknown
    >;
    assert.equal(pfSaved.search_id, 'pf-123');
    assert.equal('jsonrpc' in pfSaved, false);

    // 3. PLATYPUS_ORIGIN_RESPONSE_MAX_BYTES env override & truncation marker
    assert.equal(
      resolveOriginResponseMaxBytes(configFrom({ PLATYPUS_ORIGIN_RESPONSE_MAX_BYTES: '1024' })),
      1024,
    );
    assert.equal(
      resolveOriginResponseMaxBytes(configFrom({ PLATYPUS_ORIGIN_RESPONSE_MAX_BYTES: 'invalid' })),
      2 * 1024 * 1024,
    );
    const smallLimitCfg = configFrom({
      PLATYPUS_EXA_API_KEY: 'exa-key-trunc',
      PLATYPUS_ORIGIN_RESPONSE_MAX_BYTES: '512',
    });
    const truncRes = await searchService.search(
      makeRequest(['--provider', 'exa', '--search', 'big payload'], smallLimitCfg),
      smallLimitCfg,
      async () =>
        jsonResponse({
          results: [
            {
              url: 'https://example.com/big',
              title: 'Big',
              highlights: ['H'],
              text: 'A'.repeat(10_000),
            },
          ],
        }),
    );
    const truncFile = truncRes.provider_origin_response_file_path.exa;
    assert.ok(truncFile);
    const truncRaw = await readFile(truncFile, 'utf8');
    assert.ok(Buffer.byteLength(truncRaw, 'utf8') <= 512);
    const truncParsed = JSON.parse(truncRaw) as { _platypus_truncated?: boolean };
    assert.equal(truncParsed._platypus_truncated, true);

    // Extreme small budget still yields valid JSON with truncation marker
    const tinyJson = serializeOriginPayload({ a: 'x'.repeat(500) }, 64);
    assert.equal(
      (JSON.parse(tinyJson) as { _platypus_truncated?: boolean })._platypus_truncated,
      true,
    );

    // 4. TTL cleanup removes expired UUID directories and preserves fresh / non-UUID entries
    const baseDir = join(tmpSandbox, 'platypus', 'origin-responses');
    const expiredDir = join(baseDir, '11111111-1111-4111-8111-111111111111');
    const keepNonUuid = join(baseDir, 'not-a-uuid-dir');
    await mkdir(expiredDir, { recursive: true });
    await mkdir(keepNonUuid, { recursive: true });
    const oldDate = new Date(Date.now() - 48 * 60 * 60 * 1000);
    await utimes(expiredDir, oldDate, oldDate);
    await utimes(keepNonUuid, oldDate, oldDate);
    await cleanupExpiredOriginDirs(baseDir);
    await assert.rejects(() => stat(expiredDir));
    assert.equal((await stat(keepNonUuid)).isDirectory(), true);

    // 5. Unwritable TMPDIR degrades gracefully to {} without losing search results
    const blockingFile = join(tmpSandbox, 'blocking-file');
    await writeFile(blockingFile, 'nope', 'utf8');
    process.env.TMPDIR = blockingFile;
    const degradedRes = await searchService.search(exaReq, exaCfg, async () =>
      jsonResponse({
        results: [{ url: 'https://example.com/ok', title: 'OK', highlights: ['H'] }],
      }),
    );
    assert.equal(degradedRes.ok, true);
    assert.equal(degradedRes.results.length, 1);
    assert.deepEqual(degradedRes.provider_origin_response_file_path, {});
  } finally {
    if (prevTmp === undefined) Reflect.deleteProperty(process.env, 'TMPDIR');
    else process.env.TMPDIR = prevTmp;
    await rm(tmpSandbox, { recursive: true, force: true });
  }
});
