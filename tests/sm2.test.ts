/**
 * F1 tests — SM-2 exact parity with legacy tools/quiz.py (SPEC §9).
 * tests/golden-sm2.json is generated from the REAL legacy Python by
 * scripts/migrate/gen_golden_sm2.py; every case must match EXACTLY.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parisDayKey } from '../src/shared/day';
import { srsStateRowSchema } from '../src/shared/schemas';
import { DEFAULT_SRS_SEED, foldSrs, pythonRound, scheduleReview, seedOf } from '../src/shared/sm2';
import type { ReviewLogRow } from '../src/shared/types';

interface GoldenCase {
  q: number;
  ef: number;
  interval: number;
  reps: number;
  out: { ef: number; interval: number; reps: number };
}

interface GoldenRound {
  value: number;
  rounded: number;
}

interface GoldenFile {
  cases: GoldenCase[];
  rounds: GoldenRound[];
}

const goldenPath = fileURLToPath(new URL('./golden-sm2.json', import.meta.url));
const golden = JSON.parse(readFileSync(goldenPath, 'utf8')) as GoldenFile;

describe('golden parity with legacy schedule_review', () => {
  it('has a real grid to test against', () => {
    expect(golden.cases.length).toBeGreaterThan(4000);
    expect(golden.rounds.length).toBeGreaterThan(15);
  });

  it('matches every golden schedule_review case EXACTLY', () => {
    const mismatches: string[] = [];
    for (const goldenCase of golden.cases) {
      const result = scheduleReview(
        goldenCase.q,
        goldenCase.ef,
        goldenCase.interval,
        goldenCase.reps,
      );
      if (
        result.easeFactor !== goldenCase.out.ef ||
        result.intervalDays !== goldenCase.out.interval ||
        result.repetitions !== goldenCase.out.reps
      ) {
        mismatches.push(JSON.stringify({ input: goldenCase, got: result }));
      }
    }
    expect(mismatches).toEqual([]);
  });

  it('matches every golden Python round() case EXACTLY', () => {
    for (const roundCase of golden.rounds) {
      expect(pythonRound(roundCase.value)).toBe(roundCase.rounded);
    }
  });
});

describe('pythonRound (half-to-EVEN)', () => {
  it('rounds exact halves to the even neighbor, unlike Math.round', () => {
    expect(pythonRound(2.5)).toBe(2);
    expect(pythonRound(3.5)).toBe(4);
    expect(pythonRound(7.5)).toBe(8);
    expect(pythonRound(12.5)).toBe(12);
    expect(pythonRound(0.5)).toBe(0);
    // Proof that the naive port diverges:
    expect(Math.round(2.5)).toBe(3);
    expect(Math.round(12.5)).toBe(13);
  });

  it('handles negatives like Python', () => {
    expect(pythonRound(-0.5)).toBe(0);
    expect(pythonRound(-1.5)).toBe(-2);
    expect(pythonRound(-2.5)).toBe(-2);
  });

  it('rounds non-halves normally', () => {
    expect(pythonRound(7.38)).toBe(7);
    expect(pythonRound(9.1)).toBe(9);
    expect(pythonRound(2.4999999999999996)).toBe(2);
    expect(pythonRound(7.500000000000001)).toBe(8);
  });
});

describe('scheduleReview', () => {
  it('resets on quality < 3 but keeps (clamped) ease', () => {
    expect(scheduleReview(0, 2.5, 30, 5)).toEqual({
      easeFactor: 2.5,
      intervalDays: 1,
      repetitions: 0,
    });
    expect(scheduleReview(2, 1.1, 30, 5)).toEqual({
      easeFactor: 1.3,
      intervalDays: 1,
      repetitions: 0,
    });
  });

  it('uses 1 / 3 / round(interval * ef) intervals by repetition count', () => {
    expect(scheduleReview(4, 2.5, 0, 0).intervalDays).toBe(1);
    expect(scheduleReview(4, 2.5, 1, 1).intervalDays).toBe(3);
    // q=4 keeps ef exactly, so these are exact .5 products (verified against
    // the legacy Python): 2.5 -> 2, 7.5 -> 8, 12.5 -> 12.
    expect(scheduleReview(4, 2.5, 1, 2).intervalDays).toBe(2);
    expect(scheduleReview(4, 2.5, 3, 2).intervalDays).toBe(8);
    expect(scheduleReview(4, 2.5, 5, 2).intervalDays).toBe(12);
  });
});

// ─── foldSrs ─────────────────────────────────────────────────────────────────

let ulidCounter = 0;
function review(
  reviewedAt: string,
  quality: number,
  advances: 0 | 1 = 1,
  id?: string,
): ReviewLogRow {
  ulidCounter += 1;
  return {
    id: id ?? `01TEST${String(ulidCounter).padStart(20, '0')}`,
    technique_id: 'entry_to_slx',
    quality,
    advances,
    recalled_text: null,
    ai_suggested_quality: null,
    reviewed_at: reviewedAt,
  };
}

describe('foldSrs', () => {
  it('folds in (reviewed_at, id) order from defaults', () => {
    const reviews = [
      review('2026-07-01T10:00:00.000Z', 4),
      review('2026-07-02T10:00:00.000Z', 5),
      review('2026-07-05T10:00:00.000Z', 3),
    ];
    const result = foldSrs(reviews);

    // Mirror the fold by hand through the (golden-verified) step function.
    let state = { easeFactor: 2.5, intervalDays: 0, repetitions: 0 };
    state = scheduleReview(4, state.easeFactor, state.intervalDays, state.repetitions);
    state = scheduleReview(5, state.easeFactor, state.intervalDays, state.repetitions);
    state = scheduleReview(3, state.easeFactor, state.intervalDays, state.repetitions);

    expect(result.easeFactor).toBe(state.easeFactor);
    expect(result.intervalDays).toBe(state.intervalDays);
    expect(result.repetitions).toBe(3);
    expect(result.lastReview).toBe('2026-07-05T10:00:00.000Z');
    // next_review = last reviewed_at + interval' days (7 here: round(3*2.46)).
    expect(result.intervalDays).toBe(7);
    expect(result.nextReview).toBe('2026-07-12T10:00:00.000Z');
  });

  it('skips advances=0 rows (logged-only self-tests)', () => {
    const advancing = [
      review('2026-07-01T10:00:00.000Z', 4),
      review('2026-07-02T10:00:00.000Z', 5),
    ];
    const withLoggedOnly = [
      advancing[0] as ReviewLogRow,
      review('2026-07-01T18:00:00.000Z', 1, 0), // same-day self-test — ignored
      advancing[1] as ReviewLogRow,
      review('2026-07-02T19:00:00.000Z', 0, 0),
    ];
    expect(foldSrs(withLoggedOnly)).toEqual(foldSrs(advancing));
  });

  it('two-device offline interleave folds identically on both sides (§4)', () => {
    // Device A and device B both review offline; after sync each holds the
    // union of rows, but in a different arrival order.
    const a1 = review('2026-07-01T09:00:00.000Z', 4, 1, '01AAAAAAAAAAAAAAAAAAAAAAA1');
    const b1 = review('2026-07-01T21:00:00.000Z', 3, 1, '01BBBBBBBBBBBBBBBBBBBBBBB1');
    const a2 = review('2026-07-03T09:00:00.000Z', 5, 1, '01AAAAAAAAAAAAAAAAAAAAAAA2');
    const b2 = review('2026-07-03T09:00:00.000Z', 2, 1, '01BBBBBBBBBBBBBBBBBBBBBBB2'); // ts tie → id breaks it
    const bLogged = review('2026-07-04T09:00:00.000Z', 5, 0, '01BBBBBBBBBBBBBBBBBBBBBBB3');

    const deviceAOrder = [a1, a2, b1, b2, bLogged]; // local first, pulled later
    const deviceBOrder = [bLogged, b2, b1, a2, a1]; // reversed arrival

    const resultA = foldSrs(deviceAOrder);
    const resultB = foldSrs(deviceBOrder);
    expect(resultA).toEqual(resultB);

    // One advance per (Paris) day: b1 shares a1's day and b2 shares a2's —
    // the timestamp tie broken by id, a2 (01AAA…) before b2 (01BBB…) — so
    // both of B's grades fold as logged-only: a1 (q4) then a2 (q5).
    expect(resultA.repetitions).toBe(2);
    expect(resultA.intervalDays).toBe(3);
    expect(resultA.lastReview).toBe('2026-07-03T09:00:00.000Z');
  });

  it('returns defaults for an empty log', () => {
    expect(foldSrs([])).toEqual({
      easeFactor: 2.5,
      intervalDays: 0,
      repetitions: 0,
      nextReview: '1970-01-01T00:00:00.000Z',
      lastReview: null,
    });
  });

  it('anchors next_review to the latest row when nothing advances', () => {
    const result = foldSrs([
      review('2026-07-02T10:00:00.000Z', 4, 0),
      review('2026-07-03T10:00:00.000Z', 4, 0),
    ]);
    expect(result.repetitions).toBe(0);
    expect(result.lastReview).toBeNull();
    expect(result.nextReview).toBe('2026-07-03T10:00:00.000Z');
  });

  // §9 fold base — a migrated card has srs_state but NO review_log rows; the
  // first post-migration fold must continue from the imported state, not
  // restart from defaults (which the log alone can never reproduce).
  const importedSeed = {
    easeFactor: 2.3,
    intervalDays: 30,
    repetitions: 5,
    nextReview: '2026-08-01T08:00:00.000Z',
    lastReview: '2026-07-02T08:00:00.000Z',
  };

  it('folds the first post-migration review onto the imported seed', () => {
    const result = foldSrs([review('2026-08-01T10:00:00.000Z', 4)], importedSeed);
    const step = scheduleReview(4, 2.3, 30, 5);
    expect(result.easeFactor).toBe(step.easeFactor);
    expect(result.repetitions).toBe(6);
    // interval' = pythonRound(30 * ef') — the 30-day history carries forward.
    expect(result.intervalDays).toBe(step.intervalDays);
    expect(result.intervalDays).toBeGreaterThan(30);
    expect(result.lastReview).toBe('2026-08-01T10:00:00.000Z');
  });

  it('with zero advancing rows keeps the imported schedule', () => {
    expect(foldSrs([], importedSeed)).toEqual({
      easeFactor: 2.3,
      intervalDays: 30,
      repetitions: 5,
      nextReview: '2026-08-01T08:00:00.000Z',
      lastReview: '2026-07-02T08:00:00.000Z',
    });
  });

  it('seedOf reads the seed_* columns and falls back to defaults', () => {
    expect(
      seedOf({
        technique_id: 'entry_to_slx',
        ease_factor: 2.6,
        interval_days: 45,
        repetitions: 6,
        next_review: '2026-09-15T08:00:00.000Z',
        last_review: '2026-08-01T10:00:00.000Z',
        seed_ease_factor: 2.3,
        seed_interval_days: 30,
        seed_repetitions: 5,
        seed_next_review: '2026-08-01T08:00:00.000Z',
        seed_last_review: '2026-07-02T08:00:00.000Z',
        updated_at: '2026-08-01T10:00:00.000Z',
      }),
    ).toEqual(importedSeed);
    expect(seedOf(undefined)).toEqual(DEFAULT_SRS_SEED);
  });
});

describe('the 9999-12-31 cap (owner decision 2026-10-30)', () => {
  // 9999-12-31 at 00:00 UTC: quiz.py raises OverflowError past 9999-12-31
  // 23:59:59.999999, so only a schedule landing later on that day moves (to its
  // 00:00 UTC, the same Paris date), and every time zone (UTC−12 to UTC+14)
  // still reads a date in the year 9999.
  const CAP = '9999-12-31T00:00:00.000Z';
  // Days from 1970-01-01 to 10000-01-01: from any review date an interval
  // this long lands past the cap.
  const MAX_INTERVAL = 2_932_897;
  const DAY = 86_400_000;
  // One right answer a day: canAdvanceSrs lets each local day's first grade
  // advance, due or not (weekly theme asks, technique self-tests).
  const daily = (n: number): ReviewLogRow[] =>
    Array.from({ length: n }, (_, i) =>
      review(new Date(Date.UTC(2026, 6, 1 + i, 10)).toISOString(), 4),
    );

  it('caps next_review at 9999-12-31 (00:00 UTC), and the fold never throws', () => {
    // 17 advances pass the year 9999 ('+010173-…', which every pull refuses);
    // 21 pass the range of a JS Date (toISOString throws a RangeError).
    for (const n of [17, 21, 40, 120]) {
      const result = foldSrs(daily(n));
      expect(result.nextReview).toBe(CAP);
      expect(srsStateRowSchema.shape.next_review.safeParse(result.nextReview).success).toBe(true);
      expect(srsStateRowSchema.shape.interval_days.safeParse(result.intervalDays).success).toBe(
        true,
      );
    }
  });

  it('leaves every schedule inside the range untouched', () => {
    const result = foldSrs(daily(16)); // the 16th interval reaches the year 5285
    expect(result.intervalDays).toBe(1_190_238);
    expect(result.nextReview).toBe(
      new Date(Date.parse('2026-07-16T10:00:00.000Z') + 1_190_238 * DAY).toISOString(),
    );
  });

  it('stops the interval at 2,932,897 days, which lands past the cap from any review date', () => {
    expect(scheduleReview(5, 2.5, 2_000_000, 10)).toEqual({
      easeFactor: 2.6,
      intervalDays: MAX_INTERVAL,
      repetitions: 11,
    });
    expect(scheduleReview(4, 2.5, MAX_INTERVAL, 30).intervalDays).toBe(MAX_INTERVAL);
    // Below the cap the legacy product is kept.
    expect(scheduleReview(4, 2.5, 1_000_000, 10).intervalDays).toBe(2_500_000);
    expect(Date.parse('1970-01-01T00:00:00.000Z') + MAX_INTERVAL * DAY).toBeGreaterThan(
      Date.parse(CAP),
    );
  });

  it('reads as a date of the year 9999 in every time zone (day keys have 4-digit years)', () => {
    // At 23:59:59.999Z the cap was 10000-01-01 east of UTC: localDayKey gave
    // "10000-01-01", misread as the year 1000, and a capped card's hover
    // card said "Next review today".
    for (let hours = -12; hours <= 14; hours += 1) {
      const wall = new Date(Date.parse(CAP) + hours * 3_600_000).toISOString();
      expect(wall.slice(0, 5), `UTC${hours >= 0 ? '+' : ''}${hours}`).toBe('9999-');
    }
  });

  it('a seed past the cap is capped too: with nothing to fold, next_review never passes it', () => {
    const seed = { ...DEFAULT_SRS_SEED, nextReview: '9999-12-31T11:00:00.000Z' };
    expect(foldSrs([], seed).nextReview).toBe(CAP);
    expect(foldSrs([review('2026-07-01T10:00:00.000Z', 4, 0)], seed).nextReview).toBe(CAP);
    // A seed inside the range is the imported schedule, untouched.
    const kept = { ...DEFAULT_SRS_SEED, nextReview: '2026-11-01T08:00:00.000Z' };
    expect(foldSrs([], kept).nextReview).toBe('2026-11-01T08:00:00.000Z');
  });

  it('a capped card that is missed starts over like any other', () => {
    const result = foldSrs([...daily(40), review('2026-12-01T10:00:00.000Z', 1)]);
    expect(result).toMatchObject({
      intervalDays: 1,
      repetitions: 0,
      nextReview: '2026-12-02T10:00:00.000Z',
    });
  });
});

describe('one advance per day (owner decision 2026-10-30)', () => {
  it('two devices grading one card the same day before syncing advance it once', () => {
    // The phone grades at the gym, offline; the desktop, not having its row
    // yet, grades the same card that evening: both rows say advances = 1.
    const phone = review('2026-07-01T09:00:00.000Z', 4, 1, '01PHONE000000000000000001');
    const desktop = review('2026-07-01T19:00:00.000Z', 4, 1, '01DESK0000000000000000001');
    for (const order of [
      [phone, desktop],
      [desktop, phone],
    ]) {
      const result = foldSrs(order);
      expect(result).toMatchObject({ repetitions: 1, intervalDays: 1 });
      // The earlier grade counts; the later one is logged-only.
      expect(result.lastReview).toBe('2026-07-01T09:00:00.000Z');
      expect(result.nextReview).toBe('2026-07-02T09:00:00.000Z');
    }
  });

  it('the day is Paris time on every side: midnight in Paris splits two grades', () => {
    // 21:59Z and 22:01Z on 1 July are 23:59 and 00:01 in Paris (CEST): two days.
    const late = review('2026-07-01T21:59:00.000Z', 4);
    const past = review('2026-07-01T22:01:00.000Z', 4);
    expect(foldSrs([late, past])).toMatchObject({ repetitions: 2, intervalDays: 3 });
    // 22:59Z and 23:01Z on 10 January are 23:59 and 00:01 (CET): two days.
    const winter = foldSrs([
      review('2027-01-10T22:59:00.000Z', 4),
      review('2027-01-10T23:01:00.000Z', 4),
    ]);
    expect(winter).toMatchObject({ repetitions: 2, intervalDays: 3 });
  });

  it('parisDayKey follows the EU switch: last Sundays of March and October, 01:00 UTC', () => {
    expect(parisDayKey('2026-03-29T00:59:59.999Z')).toBe('2026-03-29'); // 01:59 CET
    expect(parisDayKey('2026-03-28T22:59:59.999Z')).toBe('2026-03-28'); // 23:59 CET
    expect(parisDayKey('2026-03-29T22:00:00.000Z')).toBe('2026-03-30'); // 00:00 CEST
    expect(parisDayKey('2026-10-24T21:59:59.999Z')).toBe('2026-10-24'); // 23:59 CEST
    expect(parisDayKey('2026-10-24T22:00:00.000Z')).toBe('2026-10-25'); // 00:00 CEST
    expect(parisDayKey('2026-10-25T22:59:59.999Z')).toBe('2026-10-25'); // 23:59 CET
    expect(parisDayKey('2026-10-25T23:00:00.000Z')).toBe('2026-10-26'); // 00:00 CET
    expect(parisDayKey('2026-12-31T23:00:00.000Z')).toBe('2027-01-01'); // new year, CET
  });
});
