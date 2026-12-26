import { domainToASCII } from 'node:url';
import { decodeHTML } from 'entities';
import { calendarDay, utcDay } from './date.js';
import {
  type CommonDTO,
  type DateCheckMode,
  type HitFields,
  type MutableStats,
  PreflightError,
  type Stats,
} from './types.js';

// 仅清除可安全强制删除的不可见/格式与控制字符（保留 \t、\n、\r 以及 U+200C/U+200D/U+200E/U+200F/U+FE0F）。
const UNSAFE_INVISIBLE_RE =
  // biome-ignore lint/suspicious/noControlCharactersInRegex: strip unsafe invisible and C0/C1 control characters
  /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u00AD\u200B\u202A-\u202E\u2060\u2066-\u2069\uFEFF\u{E0000}-\u{E007F}]/gu;

export function stripUnsafeInvisible(text: string): string {
  return text.replace(UNSAFE_INVISIBLE_RE, '');
}

export function sanitizeHitFields(hit: HitFields): HitFields {
  const title = hit.title !== null ? stripUnsafeInvisible(hit.title).trim() || null : null;
  const snippet = hit.snippet !== null ? stripUnsafeInvisible(hit.snippet) || null : null;
  return {
    title,
    snippet,
    truncated: snippet === null ? false : hit.truncated,
    published_at: hit.published_at,
  };
}

export function display(text: string): string {
  return stripUnsafeInvisible(decodeHTML(text)).normalize('NFC').replace(/\s+/gu, ' ').trim();
}

export function normalizeDomain(value: string): string {
  if (typeof value === 'string' && value.length > 0 && !/[\s\\/:?@#%*]/u.test(value)) {
    const ascii = domainToASCII(value).replace(/\.$/u, '');
    if (
      ascii.length > 0 &&
      ascii.length <= 253 &&
      ascii.split('.').every((segment) => /^(?!-)[a-z0-9-]{1,63}(?<!-)$/u.test(segment))
    ) {
      return ascii;
    }
  }
  throw new PreflightError('需要有效主机名，不接受协议、端口、路径或通配符');
}

export function matchesDomain(host: string, list: readonly string[]): boolean {
  return list.some((domain) => host === domain || host.endsWith(`.${domain}`));
}

export function parseSitePath(raw: string): Readonly<{ host: string; path: string }> {
  const index = raw.indexOf('/');
  if (
    index < 1 ||
    /[\\?#*\s]/u.test(raw) ||
    raw.split('/').some((part) => /^(?:\.|%2e){1,2}$/iu.test(part))
  ) {
    throw new PreflightError('--site_path 需要 主机/路径，不接受查询、片段、通配符或点段');
  }
  const host = normalizeDomain(raw.slice(0, index));
  const path = new URL(`https://${host}${raw.slice(index)}`).pathname.replace(/\/+$/u, '');
  return { host, path };
}

export function canonicalUrl(url: URL): string {
  const key = new URL(url);
  key.hostname = key.hostname.replace(/\.$/u, '');
  if (!/^#[!/]/u.test(key.hash)) key.hash = '';
  // 保留已签名链接的参数顺序与原始编码，仅在无疑似签名时移除追踪参数。
  const keys = Array.from(key.searchParams.keys());
  if (
    !keys.some((k) => /signature|^(?:sig|token|policy|expires|auth|x-amz-.+|x-goog-.+)$/iu.test(k))
  ) {
    key.search = key.search
      .slice(1)
      .split('&')
      .filter((pair) => {
        const name = new URLSearchParams(pair).keys().next().value ?? '';
        return !/^(?:utm_.*|gclid|fbclid)$/iu.test(name);
      })
      .join('&');
  }
  return key.href;
}

export function truncateSnippet(
  raw: string,
  maxChars: number,
): { snippet: string | null; truncated: boolean } {
  const cleaned = stripUnsafeInvisible(raw);
  const points = Array.from(cleaned);
  return {
    snippet: points.slice(0, maxChars).join('') || null,
    truncated: points.length > maxChars,
  };
}

export function rejectRow(
  common: CommonDTO,
  dateCheck: DateCheckMode,
  url: URL,
  host: string,
  hit: HitFields,
): string | undefined {
  if (common.domains.include.length && !matchesDomain(host, common.domains.include)) {
    return 'include_domains';
  }
  if (matchesDomain(host, common.domains.exclude)) {
    return 'exclude_domains';
  }
  if (
    common.domains.site &&
    (host !== common.domains.site.host ||
      (url.pathname !== common.domains.site.path &&
        !url.pathname.startsWith(`${common.domains.site.path}/`)))
  ) {
    return 'site_path';
  }
  if (common.titleContains && !hit.title?.toLowerCase().includes(common.titleContains)) {
    return hit.title ? 'title_contains' : 'missing_title';
  }
  if (common.urlContains && !url.href.includes(common.urlContains)) {
    return 'url_contains';
  }
  if (dateCheck !== 'none' && (common.dates.lower || common.dates.upper)) {
    const day = dateCheck === 'utcDay' ? utcDay(hit.published_at) : calendarDay(hit.published_at);
    if (!day) return 'unknown_date';
    if (dateCheck === 'exactDay') {
      if (day !== common.dates.lower) return 'outside_dates';
    } else {
      if (
        (common.dates.lower && day < common.dates.lower) ||
        (common.dates.upper && day > common.dates.upper)
      ) {
        return 'outside_dates';
      }
    }
  }
  return undefined;
}

export function createEmptyStats(coefficient: number, time: Stats['time']): MutableStats {
  return {
    requested: 0,
    received: 0,
    filtered: 0,
    dropped_by_reason: {},
    duplicates: 0,
    accepted: 0,
    elapsed_ms: 0,
    http_status: null,
    coefficient,
    time,
  };
}

function freezeAuditTime(time: Stats['time']): Stats['time'] {
  if (time === null || typeof time === 'string') return time;
  return Object.freeze({ ...time });
}

export function freezeStats(stats: MutableStats): Stats {
  return Object.freeze({
    ...stats,
    dropped_by_reason: Object.freeze({ ...stats.dropped_by_reason }),
    time: freezeAuditTime(stats.time),
  });
}

export function applyHostLimitDrops(stats: Stats, droppedCount: number): Stats {
  if (droppedCount <= 0) return stats;
  const nextDropped = {
    ...stats.dropped_by_reason,
    max_per_host: (stats.dropped_by_reason.max_per_host ?? 0) + droppedCount,
  };
  return Object.freeze({
    ...stats,
    filtered: stats.filtered + droppedCount,
    accepted: stats.accepted - droppedCount,
    dropped_by_reason: Object.freeze(nextDropped),
    time: freezeAuditTime(stats.time),
  });
}

export function dropStat(stats: MutableStats, reason: string): void {
  stats.filtered++;
  stats.dropped_by_reason[reason] = (stats.dropped_by_reason[reason] ?? 0) + 1;
}

export function computeCandidateCount(common: CommonDTO, hasLocalTime: boolean): number {
  const hasFilter = Boolean(
    hasLocalTime ||
      common.titleContains ||
      common.urlContains ||
      common.domains.site ||
      common.maxPerHost ||
      common.domains.include.length ||
      common.domains.exclude.length,
  );
  return Math.min(10, common.limit * (hasFilter ? 2 : 1));
}
