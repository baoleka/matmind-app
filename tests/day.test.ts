/**
 * shared/day.ts — THE local day and week boundary (SPEC §7, §9): one
 * definition for the grade gate, the weeks on track, Review's day labels and
 * the weekly theme's "asked this week" cut. The suite runs in the machine's
 * zone (Europe/Paris here), so the DST cases below exercise real switches
 * (2026-03-29 and 2026-10-25); on a zone without DST they still hold.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import * as day from '../src/shared/day';
import {
  addDays,
  daysBetween,
  isDayKey,
  isMondayKey,
  isoWeekOf,
  keyUtcMs,
  localDayKey,
  localMidnightOf,
  localWeekStart,
  nextLocalWeekStart,
  utcMsKey,
  weekDayKeys,
  weekKey,
  weekKeyOf,
} from '../src/shared/day';
import * as srs from '../src/shared/srs';
import * as todayLogic from '../src/app/screens/today/todayLogic';

const HOUR_MS = 3_600_000;
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

describe('one definition, re-exported', () => {
  it('srs.ts and todayLogic re-export the SAME functions (no per-module copies)', () => {
    expect(srs.localDayKey).toBe(day.localDayKey);
    expect(todayLogic.localDayKey).toBe(day.localDayKey);
    expect(todayLogic.weekKey).toBe(day.weekKey);
    expect(todayLogic.weekDayKeys).toBe(day.weekDayKeys);
  });

  it('day.ts imports nothing (it sits in the entry chunk under the tab badge)', () => {
    const src = readFileSync(join(ROOT, 'src/shared/day.ts'), 'utf8');
    expect(src).not.toMatch(/^\s*(?:import|export)\b[^;]*\bfrom\s+['"]/m);
    expect(src).not.toMatch(/\bimport\s*\(/);
  });
});

describe('localDayKey / keyUtcMs / utcMsKey / localMidnightOf', () => {
  it('formats the LOCAL calendar day', () => {
    expect(localDayKey(new Date(2026, 6, 8, 23, 59))).toBe('2026-07-08');
    expect(localDayKey(new Date(2026, 0, 3, 0, 0))).toBe('2026-01-03');
  });

  it('keyUtcMs and utcMsKey are inverses over a leap year', () => {
    for (let ms = Date.UTC(2028, 0, 1); ms < Date.UTC(2029, 0, 1); ms += 86_400_000) {
      expect(keyUtcMs(utcMsKey(ms))).toBe(ms);
    }
    expect(utcMsKey(Date.UTC(2028, 1, 29))).toBe('2028-02-29');
  });

  it('localMidnightOf is local 00:00 of the key, DST days included', () => {
    for (const key of ['2026-03-29', '2026-10-25', '2026-07-06', '2027-01-01']) {
      const d = localMidnightOf(key);
      expect(localDayKey(d)).toBe(key);
      expect([d.getHours(), d.getMinutes(), d.getSeconds(), d.getMilliseconds()]).toEqual([
        0, 0, 0, 0,
      ]);
    }
  });
});

describe('weekKeyOf / localWeekStart / nextLocalWeekStart', () => {
  it('weekKeyOf(d) === weekKey(localDayKey(d)), hourly, 14 days around both DST switches', () => {
    for (const start of [new Date(2026, 2, 22), new Date(2026, 9, 18)]) {
      for (let ms = start.getTime(); ms < start.getTime() + 14 * 24 * HOUR_MS; ms += HOUR_MS) {
        const d = new Date(ms);
        expect(weekKeyOf(d)).toBe(weekKey(localDayKey(d)));
      }
    }
  });

  it('the week starts at LOCAL Monday 00:00 — a Sunday 23:59 is still last week', () => {
    const sunday = new Date(2026, 9, 11, 23, 59, 59, 999);
    const monday = new Date(2026, 9, 12, 0, 0, 0, 0);
    expect(weekKeyOf(sunday)).toBe('2026-10-05');
    expect(weekKeyOf(monday)).toBe('2026-10-12');
    expect(localWeekStart(sunday).getTime()).toBe(new Date(2026, 9, 5).getTime());
    expect(localWeekStart(monday).getTime()).toBe(monday.getTime());
  });

  it('localWeekStart is a local Monday midnight, also across the DST switches', () => {
    for (const d of [new Date(2026, 2, 29, 12), new Date(2026, 9, 25, 12), new Date(2026, 2, 30)]) {
      const start = localWeekStart(d);
      expect(start.getDay()).toBe(1);
      expect(start.getHours()).toBe(0);
      expect(start.getTime()).toBeLessThanOrEqual(d.getTime());
    }
  });

  it('nextLocalWeekStart is the following Monday midnight, across DST and the year boundary', () => {
    const springWeek = new Date(2026, 2, 25, 9); // week of 2026-03-23
    expect(localDayKey(nextLocalWeekStart(springWeek))).toBe('2026-03-30');
    expect(nextLocalWeekStart(springWeek).getHours()).toBe(0);
    const autumnWeek = new Date(2026, 9, 21, 9); // week of 2026-10-19
    expect(localDayKey(nextLocalWeekStart(autumnWeek))).toBe('2026-10-26');
    // Across the year boundary.
    expect(localDayKey(nextLocalWeekStart(new Date(2026, 11, 31, 18)))).toBe('2027-01-04');
  });

  it('weekDayKeys still lists 7 keys Monday → Sunday (re-export unchanged)', () => {
    expect(weekDayKeys('2026-10-21')).toEqual([
      '2026-10-19',
      '2026-10-20',
      '2026-10-21',
      '2026-10-22',
      '2026-10-23',
      '2026-10-24',
      '2026-10-25',
    ]);
  });
});

describe('isMondayKey', () => {
  it('accepts real Mondays only', () => {
    expect(isMondayKey('2026-10-05')).toBe(true);
    expect(isMondayKey('2026-10-12')).toBe(true);
    expect(isMondayKey('2026-12-28')).toBe(true);
    expect(isMondayKey('2026-10-06')).toBe(false); // a Tuesday
    expect(isMondayKey('2026-10-11')).toBe(false); // a Sunday
  });

  it('rejects malformed and impossible dates', () => {
    for (const bad of ['', '2026-10-5', '2026/10/05', '2026-10-05T00:00', '2026-02-30', 'monday']) {
      expect(isMondayKey(bad), bad).toBe(false);
    }
  });
});

describe('isDayKey', () => {
  it('accepts real calendar days, leap days included', () => {
    for (const key of ['2026-10-26', '2028-02-29', '2026-12-31', '2027-01-01']) {
      expect(isDayKey(key), key).toBe(true);
    }
  });

  it('rejects malformed and impossible dates', () => {
    for (const bad of [
      '',
      '2026-10-5',
      '2026/10/05',
      '2026-10-05T00:00',
      '2026-02-30',
      '2027-02-29',
    ]) {
      expect(isDayKey(bad), bad).toBe(false);
    }
  });
});

describe('addDays / daysBetween', () => {
  it('steps across months, years and both DST switches by calendar day', () => {
    expect(addDays('2026-10-24', 2)).toBe('2026-10-26');
    expect(addDays('2026-03-28', 2)).toBe('2026-03-30');
    expect(addDays('2026-12-30', 3)).toBe('2027-01-02');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
    expect(daysBetween('2026-10-26', '2026-11-16')).toBe(21);
    expect(daysBetween('2026-11-16', '2026-10-26')).toBe(-21);
    expect(daysBetween('2026-03-28', '2026-03-30')).toBe(2);
  });

  it('are inverses over a whole year', () => {
    for (let n = -400; n <= 400; n += 7) {
      expect(daysBetween('2026-10-26', addDays('2026-10-26', n))).toBe(n);
    }
  });
});

describe('isoWeekOf', () => {
  it('numbers weeks by the year of their Thursday', () => {
    expect(isoWeekOf('2026-10-26')).toEqual({ year: 2026, week: 44 });
    expect(isoWeekOf('2026-11-01')).toEqual({ year: 2026, week: 44 }); // Sunday, same week
    expect(isoWeekOf('2025-12-29')).toEqual({ year: 2026, week: 1 });
    expect(isoWeekOf('2026-01-01')).toEqual({ year: 2026, week: 1 });
    expect(isoWeekOf('2026-12-28')).toEqual({ year: 2026, week: 53 });
    expect(isoWeekOf('2027-01-03')).toEqual({ year: 2026, week: 53 });
    expect(isoWeekOf('2027-01-04')).toEqual({ year: 2027, week: 1 });
    expect(isoWeekOf('2020-12-28')).toEqual({ year: 2020, week: 53 });
    expect(isoWeekOf('2021-01-04')).toEqual({ year: 2021, week: 1 });
  });

  it('every Monday of a decade is one week after the previous one', () => {
    let prev = isoWeekOf('2025-01-06');
    for (let key = '2025-01-13'; key < '2035-01-01'; key = addDays(key, 7)) {
      const cur = isoWeekOf(key);
      if (cur.year === prev.year) expect(cur.week, key).toBe(prev.week + 1);
      else expect([cur.year - prev.year, cur.week, prev.week >= 52], key).toEqual([1, 1, true]);
      prev = cur;
    }
  });
});
