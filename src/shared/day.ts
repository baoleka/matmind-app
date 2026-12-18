/**
 * THE local day and week boundary (SPEC §7, §9) — one definition for the
 * grade gate (`canAdvanceSrs`), the weeks on track, Review's "in N days"
 * labels and the weekly theme's "asked this week" cut. Any day-boundary
 * change happens HERE only: independent copies desync the advance gate from
 * every visible count. `shared/srs.ts` re-exports `localDayKey` and
 * `today/todayLogic.ts` re-exports the week helpers, so their callers keep
 * one implementation. The one other day is the SRS fold's (`parisDayKey`,
 * below): one advance per card per Paris day, the same on every device — the
 * grade gate keeps to it too.
 *
 * Import-free on purpose: the tab bar's Review badge (entry chunk) counts
 * the weekly theme queue through `shared/weeklyTheme.ts`, which needs the
 * week start, and the shell may gain import-free leaves only
 * (tests/f4-today-screen.test.tsx).
 *
 * Week arithmetic runs on `YYYY-MM-DD` day keys through Date.UTC on the key
 * parts, so a DST-shortened or -lengthened week still has seven keys and the
 * right Monday (REQ-week-11).
 */

const DAY_MS = 86_400_000;

/** THE local calendar-day key (device timezone), `YYYY-MM-DD`. */
export function localDayKey(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/** UTC midnight (ms) of a `YYYY-MM-DD` key: day arithmetic with no DST in it. */
export function keyUtcMs(dayKey: string): number {
  return Date.UTC(
    Number(dayKey.slice(0, 4)),
    Number(dayKey.slice(5, 7)) - 1,
    Number(dayKey.slice(8, 10)),
  );
}

/** The `YYYY-MM-DD` key of a UTC-midnight timestamp (inverse of keyUtcMs). */
export function utcMsKey(ms: number): string {
  const d = new Date(ms);
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${d.getUTCFullYear()}-${m}-${day}`;
}

const HOUR_MS = 3_600_000;

/** UTC midnight (ms) of the last Sunday of `month` (0-based) in `year`. */
function lastSundayUtcMs(year: number, month: number): number {
  const lastDay = Date.UTC(year, month + 1, 0);
  return lastDay - new Date(lastDay).getUTCDay() * DAY_MS;
}

/**
 * The calendar day in Paris of a UTC instant, `YYYY-MM-DD` — the SRS fold's
 * day (SPEC §9: one advance per card per day, owner decision 2026-10-30). The
 * fold runs on the Worker and on every device, so it cannot use a device's
 * own time zone: the owner's is fixed here. Computed from the EU rule (UTC+1,
 * UTC+2 from the last Sunday of March to the last Sunday of October, both at
 * 01:00 UTC), not from Intl, whose time-zone data may differ between the
 * Worker and a browser.
 */
export function parisDayKey(iso: string): string {
  const ms = Date.parse(iso);
  const year = new Date(ms).getUTCFullYear();
  const summer =
    ms >= lastSundayUtcMs(year, 2) + HOUR_MS && ms < lastSundayUtcMs(year, 9) + HOUR_MS;
  const local = ms + (summer ? 2 : 1) * HOUR_MS;
  return utcMsKey(Math.floor(local / DAY_MS) * DAY_MS);
}

/** LOCAL midnight starting the day `dayKey` names. */
export function localMidnightOf(dayKey: string): Date {
  return new Date(
    Number(dayKey.slice(0, 4)),
    Number(dayKey.slice(5, 7)) - 1,
    Number(dayKey.slice(8, 10)),
  );
}

/** The day key of the MONDAY of `dayKey`'s ISO week (Monday–Sunday). */
export function weekKey(dayKey: string): string {
  const ms = keyUtcMs(dayKey);
  const dow = (new Date(ms).getUTCDay() + 6) % 7; // 0 = Monday … 6 = Sunday
  return utcMsKey(ms - dow * DAY_MS);
}

/** The seven day keys Monday → Sunday of the week `wk` belongs to. */
export function weekDayKeys(wk: string): string[] {
  const mondayMs = keyUtcMs(weekKey(wk));
  return Array.from({ length: 7 }, (_, i) => utcMsKey(mondayMs + i * DAY_MS));
}

/** The Monday day key of the local week `d` falls in. */
export function weekKeyOf(d: Date): string {
  return weekKey(localDayKey(d));
}

/** LOCAL midnight of the Monday that starts `d`'s week. */
export function localWeekStart(d: Date): Date {
  return localMidnightOf(weekKeyOf(d));
}

/** LOCAL midnight of the Monday AFTER `d`'s week — when the next week begins. */
export function nextLocalWeekStart(d: Date): Date {
  return localMidnightOf(utcMsKey(keyUtcMs(weekKeyOf(d)) + 7 * DAY_MS));
}

/** A real calendar `YYYY-MM-DD` key (no 2026-02-30). */
export function isDayKey(key: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) return false;
  return utcMsKey(keyUtcMs(key)) === key;
}

/** A real calendar `YYYY-MM-DD` key (no 2026-02-30) that falls on a Monday. */
export function isMondayKey(key: string): boolean {
  return isDayKey(key) && new Date(keyUtcMs(key)).getUTCDay() === 1;
}

/** The day key `days` calendar days after `dayKey` (negative = before). */
export function addDays(dayKey: string, days: number): string {
  return utcMsKey(keyUtcMs(dayKey) + days * DAY_MS);
}

/** Whole calendar days from `from` to `to` (positive when `to` is later). */
export function daysBetween(from: string, to: string): number {
  return Math.round((keyUtcMs(to) - keyUtcMs(from)) / DAY_MS);
}

/**
 * The ISO 8601 week of `dayKey`: weeks start on Monday and belong to the year
 * of their Thursday, so 2025-12-29 is 2026-W01 and 2026-12-28 is 2026-W53.
 */
export function isoWeekOf(dayKey: string): { year: number; week: number } {
  const thursdayMs = keyUtcMs(weekKey(dayKey)) + 3 * DAY_MS;
  const year = new Date(thursdayMs).getUTCFullYear();
  const week = Math.floor((thursdayMs - Date.UTC(year, 0, 1)) / (7 * DAY_MS)) + 1;
  return { year, week };
}
