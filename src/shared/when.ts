/**
 * "today" / "tomorrow" / "in 3 days" — how a date to come is said, once, for
 * Review, the technique header and the map's hover card — and "yesterday" /
 * "9 Nov", a date that has passed. Pure; the day boundary is shared/day.ts's,
 * the count words shared/plural.ts's.
 *
 * The copy is English, so its dates are too, whatever the device's language
 * (a French one would otherwise put "1 juil." inside an English sentence):
 * en-GB, day first.
 */
import { keyUtcMs, localDayKey } from './day';
import { countNoun } from './plural';

/** THE locale the app's dates and numbers are written in. */
export const COPY_LOCALE = 'en-GB';

/** Within this many days a day and its month name one date only. */
const NAMED_ONCE_DAYS = 330;

/**
 * UTC-ms timestamp of an instant's LOCAL day key: differencing the key's date
 * parts in UTC sidesteps DST-shortened / -lengthened days.
 */
function dayKeyUtcMs(iso: string): number {
  return keyUtcMs(localDayKey(new Date(iso)));
}

/** Local calendar-day difference (weeks and "today" are local concepts). */
export function localDayDiff(fromIso: string, toIso: string): number {
  return (dayKeyUtcMs(toIso) - dayKeyUtcMs(fromIso)) / 86_400_000;
}

/**
 * "1 Jul", in the device's time zone, with its year ("30 Dec 2025") once the
 * day alone could be another: a past one that is not this year's, a coming one
 * most of a year away.
 */
export function shortDate(iso: string, nowIso: string): string {
  const date = new Date(iso);
  const ahead = localDayDiff(nowIso, iso);
  const withYear =
    ahead > 0 ? ahead > NAMED_ONCE_DAYS : date.getFullYear() !== new Date(nowIso).getFullYear();
  return date.toLocaleDateString(COPY_LOCALE, {
    month: 'short',
    day: 'numeric',
    ...(withYear ? { year: 'numeric' } : {}),
  });
}

/** "Wednesday 16 December": the day a screen is about. */
export function longDate(date: Date): string {
  return date.toLocaleDateString(COPY_LOCALE, { weekday: 'long', day: 'numeric', month: 'long' });
}

/** "27 Oct 2026" from a day key: a date that has to say its year (a document's). */
export function fullDay(dayKey: string): string {
  return new Date(keyUtcMs(dayKey)).toLocaleDateString(COPY_LOCALE, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

/** "today" / "tomorrow" / "in N days" / short date (>30 days out). */
export function formatNextDue(iso: string, nowIso: string): string {
  const days = localDayDiff(nowIso, iso);
  if (days <= 0) return 'today';
  if (days === 1) return 'tomorrow';
  if (days <= 30) return `in ${countNoun(days, 'day')}`;
  return shortDate(iso, nowIso);
}

/** "today" / "yesterday" / short date. */
export function formatSince(iso: string, nowIso: string): string {
  const days = localDayDiff(iso, nowIso);
  if (days <= 0) return 'today';
  if (days === 1) return 'yesterday';
  return shortDate(iso, nowIso);
}
