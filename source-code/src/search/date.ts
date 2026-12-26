/**
 * @module search/date
 * 提供统一闭区间日期窗解析、日历日期合法性校验、日期偏移以及发布时间戳标准化能力。
 * 设计原则：所有日期比较统一使用 `YYYY-MM-DD` 字典序，避免跨时区与夏令时漂移。
 */
import { type DateWindowVO, type Day, PreflightError } from './types.js';

/**
 * 严格校验 `YYYY-MM-DD` 是否为真实存在的公历日期（排除 0000 年与 2024-02-30 等溢出日期）。
 * 通过 `Date.parse` 后再反向比对 `toISOString().startsWith(day)` 拦截自动进位。
 */
export function validDay(day: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(day) || day.startsWith('0000')) return false;
  const time = Date.parse(`${day}T00:00:00Z`);
  return Number.isFinite(time) && new Date(time).toISOString().startsWith(day);
}

/**
 * 按 UTC 天数偏移日期（用于将统一闭区间转换为 Tavily/Perplexity 所需的排他上下界）。
 * 若偏移后超出 0001-9999 年范围则返回 null，由调用方判定该范围不可表示。
 */
export function shiftDay(day: Day, deltaDays: number): Day | null {
  if (!validDay(day)) return null;
  const shifted = new Date(Date.parse(`${day}T00:00:00Z`) + deltaDays * 86_400_000);
  if (!Number.isFinite(shifted.getTime())) return null;
  const year = shifted.getUTCFullYear();
  if (year < 1 || year > 9999) return null;
  const iso = shifted.toISOString().slice(0, 10);
  return validDay(iso) ? iso : null;
}

/** 将 `YYYY-MM-DD` 转为 Perplexity 上游要求的 `MM/DD/YYYY` 格式。 */
export function mdy(day: Day): string {
  return `${day.slice(5, 7)}/${day.slice(8, 10)}/${day.slice(0, 4)}`;
}

/**
 * 解析 `--after` / `--before` / `--between` 为统一闭区间 `DateWindowVO`。
 * `--between` 与 `--after`/`--before` 互斥，且强制下界不晚于上界。
 */
export function parseDateWindow(
  input: { after?: string; before?: string; between?: string },
  today = new Date().toISOString().slice(0, 10),
): DateWindowVO {
  const { after, before, between } = input;
  if (between !== undefined && (after !== undefined || before !== undefined)) {
    throw new PreflightError('--between 不能与 --after / --before 混用');
  }
  if (between !== undefined) {
    const parts = between.split(',');
    if (parts.length !== 2) {
      throw new PreflightError('--between 必须为 YYYY-MM-DD,YYYY-MM-DD 格式');
    }
    const lower = parts[0]?.trim() ?? '';
    const upper = parts[1]?.trim() ?? '';
    if (!validDay(lower) || !validDay(upper)) {
      throw new PreflightError('--between 需要有效日期 YYYY-MM-DD,YYYY-MM-DD');
    }
    if (lower > upper) {
      throw new PreflightError('--between 开始日期不能晚于结束日期');
    }
    return { source: 'between', lower, upper, today };
  }
  if (after === undefined && before === undefined) {
    return { source: 'none', today };
  }
  if (after !== undefined && !validDay(after)) {
    throw new PreflightError('--after 需要有效日期 YYYY-MM-DD');
  }
  if (before !== undefined && !validDay(before)) {
    throw new PreflightError('--before 需要有效日期 YYYY-MM-DD');
  }
  if (after !== undefined && before !== undefined && after > before) {
    throw new PreflightError('--after 不能晚于 --before');
  }
  return { source: 'bounds', lower: after, upper: before, today };
}

/**
 * 仅解析带明确时区偏移（`Z` 或 `±HH:MM`）的 ISO 时间戳并归一化为 UTC 日历日。
 * 用于 `anysearch`/`quark` 等返回精确时间戳的渠道做 `utcDay` 本地复核，拒绝无时区模糊日期。
 */
export function utcDay(value: string | null): Day | undefined {
  if (
    !value ||
    !/^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:Z|[+-]\d\d:?\d\d)$/iu.test(
      value,
    ) ||
    !validDay(value.slice(0, 10))
  ) {
    return undefined;
  }
  const time = Date.parse(value);
  if (Number.isFinite(time)) return new Date(time).toISOString().slice(0, 10);
  return undefined;
}

/**
 * 解析带时区时间戳、纯 `YYYY-MM-DD` 或无时区本地 ISO 时间并提取日历日。
 * 用于 `parallel`/`parallel_free`/`you`/`linkup` 等上游常返回纯日期串的渠道。
 */
export function calendarDay(value: string | null): Day | undefined {
  if (!value) return undefined;
  const utc = utcDay(value);
  if (utc) return utc;
  if (/^\d{4}-\d\d-\d\d$/u.test(value) && validDay(value)) return value;
  if (
    /^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?$/iu.test(value) &&
    validDay(value.slice(0, 10))
  ) {
    return value.slice(0, 10);
  }
  return undefined;
}
