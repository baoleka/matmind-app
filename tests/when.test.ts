/**
 * shared/when.ts — a date in words (SPEC §7, §8): what is coming ("tomorrow",
 * "in 3 days", "14 Jan"), what has passed ("yesterday", "since 1 Jul"), and
 * Today's own line. The copy is English, so the dates are too, whatever the
 * device's language: en-GB, day first.
 */
import { describe, expect, it } from 'vitest';
import { buildDateLabel } from '../src/app/buildInfo';
import { mergedWhen } from '../src/app/screens/dedup/deckCheckLogic';
import { dateLong } from '../src/app/screens/offmat/offmatFormat';
import {
  formatNextDue,
  formatSince,
  fullDay,
  localDayDiff,
  longDate,
  shortDate,
} from '../src/shared/when';

/** A LOCAL instant as the ISO text the app stores. */
const at = (y: number, month: number, day: number, hour = 12, minute = 0): string =>
  new Date(y, month - 1, day, hour, minute).toISOString();
const NOW = at(2026, 12, 16);

describe('localDayDiff counts calendar days, not 24-hour spans', () => {
  it('a minute across midnight is a day; 23 hours within one is none', () => {
    expect(localDayDiff(at(2026, 12, 16, 23, 59), at(2026, 12, 17, 0, 1))).toBe(1);
    expect(localDayDiff(at(2026, 12, 16, 0, 30), at(2026, 12, 16, 23, 30))).toBe(0);
    expect(localDayDiff(at(2026, 12, 17), at(2026, 12, 16))).toBe(-1);
  });

  it('a daylight-saving night is still one day', () => {
    // The last Sundays of March and October, when Europe's clocks move.
    expect(localDayDiff(at(2026, 3, 28), at(2026, 3, 29))).toBe(1);
    expect(localDayDiff(at(2026, 10, 24), at(2026, 10, 25))).toBe(1);
  });
});

describe('formatNextDue: what is coming', () => {
  it.each([
    [at(2026, 12, 10), 'today'], // overdue: it is asked today
    [at(2026, 12, 16, 23), 'today'],
    [at(2026, 12, 17, 1), 'tomorrow'],
    [at(2026, 12, 19), 'in 3 days'],
    [at(2027, 1, 15), 'in 30 days'],
    [at(2027, 1, 16), '16 Jan'],
  ])('%s reads "%s"', (iso, words) => {
    expect(formatNextDue(iso, NOW)).toBe(words);
  });

  it('says the year once the day alone would name two of them', () => {
    expect(formatNextDue(at(2027, 11, 1), NOW)).toBe('1 Nov');
    expect(formatNextDue(at(2027, 12, 20), NOW)).toBe('20 Dec 2027');
  });
});

describe('formatSince: what has passed', () => {
  it.each([
    [at(2026, 12, 16, 1), 'today'],
    [at(2026, 12, 15, 23), 'yesterday'],
    [at(2026, 12, 14), '14 Dec'],
    [at(2026, 7, 1), '1 Jul'],
    [at(2025, 12, 30), '30 Dec 2025'],
  ])('%s reads "%s"', (iso, words) => {
    expect(formatSince(iso, NOW)).toBe(words);
  });

  it('a clock set back never says "in the future"', () => {
    expect(formatSince(at(2026, 12, 20), NOW)).toBe('today');
  });
});

describe('every date of the app is written the same way', () => {
  it('day first, in English, on any device', () => {
    expect(shortDate(at(2026, 7, 1), NOW)).toBe('1 Jul');
    expect(longDate(new Date(2026, 11, 16))).toBe('Wednesday 16 December');
    // Off the mat's own formatter says the same day the same way.
    expect(dateLong('2026-12-16')).toBe(longDate(new Date(2026, 11, 16)));
    expect(mergedWhen(at(2026, 10, 1), NOW)).toBe('1 Oct');
    // A document's date says its year; a day key is a day, in any time zone.
    expect(fullDay('2026-10-27')).toBe('27 Oct 2026');
    expect(fullDay('2024-06-01')).toBe('1 Jun 2024');
    expect(buildDateLabel(at(2026, 9, 29, 21, 37))).toBe('29 Sept 2026, 21:37');
  });
});
