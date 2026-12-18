/**
 * shared/rules/division.ts — the athlete's bucket and clock in each
 * federation (SPEC §7 "Rules"): IBJJF columns by belt, age and attire; ADCC
 * Opens levels; Grappling Industries' belt in gi but level in no-gi.
 */
import { describe, expect, it } from 'vitest';
import {
  adccBucket,
  bucketFor,
  entersMasters,
  grapplingBucket,
  ibjjfBucket,
  ibjjfClockRow,
  itemBuckets,
  mastersEligible,
  matchClockFor,
  orgAttires,
} from '../src/shared/rules/division';
import type { Belt, RulesProfile } from '../src/shared/rules/types';

const YEAR = 2026;
const athlete = (belt: Belt, born: number | null = 1993, masters = false): RulesProfile => ({
  belt,
  born,
  masters,
});

describe('masters', () => {
  it('eligible from the year you turn 30; entering it is a choice', () => {
    expect(mastersEligible(athlete('blue', 1996), YEAR)).toBe(true);
    expect(mastersEligible(athlete('blue', 1997), YEAR)).toBe(false);
    expect(mastersEligible(athlete('blue', null), YEAR)).toBe(false);
    expect(entersMasters(athlete('blue', 1990, false), YEAR)).toBe(false);
    expect(entersMasters(athlete('blue', 1990, true), YEAR)).toBe(true);
    // Choosing masters too young keeps you adult.
    expect(entersMasters(athlete('blue', 2000, true), YEAR)).toBe(false);
  });
});

describe('IBJJF buckets (chart columns)', () => {
  it('white → c3, blue and purple → c4 in gi and no-gi', () => {
    for (const attire of ['gi', 'nogi'] as const) {
      expect(ibjjfBucket(athlete('white'), attire, YEAR)).toBe('c3');
      expect(ibjjfBucket(athlete('blue'), attire, YEAR)).toBe('c4');
      expect(ibjjfBucket(athlete('purple'), attire, YEAR)).toBe('c4');
    }
  });

  it('brown and black: c5 in gi, c6 in adult no-gi, c5 in masters no-gi', () => {
    expect(ibjjfBucket(athlete('brown'), 'gi', YEAR)).toBe('c5');
    expect(ibjjfBucket(athlete('black'), 'nogi', YEAR)).toBe('c6');
    expect(ibjjfBucket(athlete('black', 1980, true), 'nogi', YEAR)).toBe('c5');
  });
});

describe('ADCC Opens buckets (the European Opens)', () => {
  it('white belts are beginners; blue to black share the advanced / intermediate rules', () => {
    expect(adccBucket(athlete('white'))).toBe('beg');
    expect(adccBucket(athlete('blue'))).toBe('ai');
    expect(adccBucket(athlete('purple'))).toBe('ai');
    expect(adccBucket(athlete('brown'))).toBe('ai');
  });

  it('masters follow their level’s rules; only the clock changes (6 minutes for masters advanced and intermediate; a masters beginner’s reads both ways)', () => {
    expect(adccBucket(athlete('blue', 1990, true))).toBe('ai');
    expect(adccBucket(athlete('white', 1980, true))).toBe('beg');
    expect(matchClockFor('adcc', athlete('blue', 1980, true), YEAR)?.value.minutes).toBe(6);
    expect(matchClockFor('adcc', athlete('white', 1980, true), YEAR)).toBeNull();
    expect(matchClockFor('adcc', athlete('white'), YEAR)?.value.minutes).toBe(5);
    expect(itemBuckets(athlete('blue', 1980, true), YEAR).has('adcc-clock:ai')).toBe(true);
    expect(itemBuckets(athlete('white', 1980, true), YEAR).has('adcc-clock:ai')).toBe(false);
    expect(itemBuckets(athlete('white', 1980, true), YEAR).has('adcc-clock:beg')).toBe(false);
  });

  it('ADCC is no-gi only', () => {
    expect(orgAttires('adcc')).toEqual(['nogi']);
    expect(orgAttires('ibjjf')).toEqual(['gi', 'nogi']);
  });
});

describe('Grappling Industries buckets', () => {
  it('belt in gi, level in no-gi: a purple belt is c3 in gi but Advanced in no-gi', () => {
    expect(grapplingBucket(athlete('purple'), 'gi')).toBe('c3');
    expect(grapplingBucket(athlete('purple'), 'nogi')).toBe('c4_nogi');
    expect(grapplingBucket(athlete('blue'), 'gi')).toBe('c3');
    expect(grapplingBucket(athlete('blue'), 'nogi')).toBe('c3');
    expect(grapplingBucket(athlete('white'), 'nogi')).toBe('c2');
    expect(grapplingBucket(athlete('brown'), 'gi')).toBe('c4_gi');
  });

  it('bucketFor dispatches per federation', () => {
    expect(bucketFor('ibjjf', athlete('blue'), 'gi', YEAR)).toBe('c4');
    expect(bucketFor('adcc', athlete('blue'), 'nogi', YEAR)).toBe('ai');
    expect(bucketFor('grappling', athlete('purple'), 'nogi', YEAR)).toBe('c4_nogi');
  });
});

describe('match clocks', () => {
  it('IBJJF adult by belt: 5-6-7-8-10', () => {
    const minutes = (['white', 'blue', 'purple', 'brown', 'black'] as const).map(
      (belt) => matchClockFor('ibjjf', athlete(belt), YEAR)?.value.minutes,
    );
    expect(minutes).toEqual([5, 6, 7, 8, 10]);
  });

  it('IBJJF Master 1: white/blue 5, purple and up 6; Masters 2+ (36+): 5', () => {
    expect(matchClockFor('ibjjf', athlete('blue', 1994, true), YEAR)?.value.minutes).toBe(5);
    expect(matchClockFor('ibjjf', athlete('purple', 1994, true), YEAR)?.value.minutes).toBe(6);
    expect(matchClockFor('ibjjf', athlete('black', 1990, true), YEAR)?.value.minutes).toBe(5);
    expect(ibjjfClockRow(athlete('blue'), YEAR)).toBe('adult_blue');
    expect(ibjjfClockRow(athlete('blue', 1994, true), YEAR)).toBe('master1_blue');
    expect(ibjjfClockRow(athlete('blue', 1990, true), YEAR)).toBe('masters2plus');
  });

  it('ADCC European Opens: beginners 2:30 + 2:30 (OT 2:30, finals 6), the rest 3 + 3 (OT 3, finals 8); Grappling Industries 5', () => {
    expect(matchClockFor('adcc', athlete('blue'), YEAR)?.value).toEqual({
      minutes: 6,
      noPointsMinutes: 3,
      overtimeMinutes: 3,
      finalsMinutes: 8,
    });
    expect(matchClockFor('adcc', athlete('white'), YEAR)?.value).toEqual({
      minutes: 5,
      noPointsMinutes: 2.5,
      overtimeMinutes: 2.5,
      finalsMinutes: 6,
    });
    expect(matchClockFor('grappling', athlete('blue'), YEAR)?.value).toEqual({ minutes: 5 });
  });
});
