/**
 * F1 tests — SRS status precedence (SPEC §8), grade-advancement semantics
 * (SPEC §7), the graph v2 retrievability channel (Phase 1 spec §4.2) and the
 * grade-preview layer (Phase 2 spec §4.7 = Phase 3 spec §2.1): `isQuality`
 * and `previewGrade`, checked for parity against what `recordReview` would
 * really do (`canAdvanceSrs` + `foldSrs`). Phase 5 (spec §7.3): the P12
 * `masteryProgress` / `masteryLine` read — display only (D14).
 */
import { describe, expect, it } from 'vitest';
import { foldSrs, seedOf } from '../src/shared/sm2';
import {
  canAdvanceSrs,
  isQuality,
  MASTERY_RETRIEVAL_DAYS,
  masteryLine,
  masteryProgress,
  previewGrade,
  retrievability,
  srsStatus,
  type PreviewSrs,
  type Quality,
} from '../src/shared/srs';
import type { ReviewLogRow, SrsStateRow } from '../src/shared/types';

const NOW = '2026-07-09T12:00:00.000Z';
const YESTERDAY = '2026-07-08T12:00:00.000Z';
const TOMORROW = '2026-07-10T12:00:00.000Z';

function state(overrides: Partial<SrsStateRow>): SrsStateRow {
  return {
    technique_id: 'entry_to_slx',
    ease_factor: 2.5,
    interval_days: 0,
    repetitions: 0,
    next_review: NOW,
    last_review: null,
    seed_ease_factor: 2.5,
    seed_interval_days: 0,
    seed_repetitions: 0,
    seed_next_review: null,
    seed_last_review: null,
    updated_at: NOW,
    ...overrides,
  };
}

describe('srsStatus precedence (§8)', () => {
  it('missing row is new (LEFT JOIN belt-and-suspenders)', () => {
    expect(srsStatus(undefined, NOW)).toBe('new');
  });

  it('new BEATS due: {reps 0, next_review yesterday} = new', () => {
    expect(srsStatus(state({ repetitions: 0, next_review: YESTERDAY }), NOW)).toBe('new');
  });

  it('due beats mastered: {reps 5, interval 30, next_review yesterday} = due', () => {
    expect(
      srsStatus(state({ repetitions: 5, interval_days: 30, next_review: YESTERDAY }), NOW),
    ).toBe('due');
  });

  it('due requires reps > 0 and includes next_review == now', () => {
    expect(srsStatus(state({ repetitions: 1, next_review: NOW }), NOW)).toBe('due');
  });

  it('mastered when interval > 21 and not due', () => {
    expect(
      srsStatus(state({ repetitions: 5, interval_days: 22, next_review: TOMORROW }), NOW),
    ).toBe('mastered');
  });

  it('reviewing when 7 <= interval <= 21 and not due', () => {
    expect(
      srsStatus(state({ repetitions: 4, interval_days: 21, next_review: TOMORROW }), NOW),
    ).toBe('reviewing');
    expect(srsStatus(state({ repetitions: 3, interval_days: 7, next_review: TOMORROW }), NOW)).toBe(
      'reviewing',
    );
  });

  it('learning otherwise', () => {
    expect(srsStatus(state({ repetitions: 2, interval_days: 3, next_review: TOMORROW }), NOW)).toBe(
      'learning',
    );
  });
});

// TZ-robust helpers: build ISO strings from LOCAL components so the tests
// pass in any timezone the runner uses.
function localIso(year: number, month1: number, day: number, hour: number): string {
  return new Date(year, month1 - 1, day, hour, 0, 0).toISOString();
}

function reviewAt(reviewedAt: string, advances: 0 | 1 = 1): ReviewLogRow {
  return {
    id: '01TESTREVIEW0000000000000',
    technique_id: 'entry_to_slx',
    quality: 4,
    advances,
    recalled_text: null,
    ai_suggested_quality: null,
    reviewed_at: reviewedAt,
  };
}

describe('canAdvanceSrs (§7 grade semantics)', () => {
  const now = localIso(2026, 7, 9, 18);
  const earlierToday = localIso(2026, 7, 9, 10);
  const yesterday = localIso(2026, 7, 8, 18);
  // One Paris day in every runner zone (the fold's day is Paris time): 10:00
  // and 18:00 CEST. Local instants would straddle two Paris days west of UTC.
  const parisMorning = '2026-07-09T08:00:00.000Z';
  const parisEvening = '2026-07-09T16:00:00.000Z';

  it('missing state (new card) advances, unless the day already advanced it', () => {
    expect(canAdvanceSrs(undefined, [], now)).toBe(true);
    expect(canAdvanceSrs(undefined, [reviewAt(earlierToday, 0)], now)).toBe(true);
    // An advancing row this Paris day (pulled before its srs row): the fold
    // would skip a second one (one advance per card per Paris day).
    expect(canAdvanceSrs(undefined, [reviewAt(parisMorning)], parisEvening)).toBe(false);
  });

  it('due card advances even when already graded today — not when that grade advanced it', () => {
    const due = state({ repetitions: 3, next_review: yesterday });
    expect(canAdvanceSrs(due, [reviewAt(earlierToday, 0)], now)).toBe(true);
    // Due again the same Paris day as its last advance (the 25-hour autumn
    // Sunday): logged only, as the fold makes of it.
    expect(canAdvanceSrs(due, [reviewAt(parisMorning)], parisEvening)).toBe(false);
  });

  it('not-due card advances only on the first grade of the local day', () => {
    const notDue = state({ repetitions: 3, next_review: localIso(2026, 7, 20, 18) });
    expect(canAdvanceSrs(notDue, [], now)).toBe(true);
    expect(canAdvanceSrs(notDue, [reviewAt(yesterday)], now)).toBe(true);
    expect(canAdvanceSrs(notDue, [reviewAt(earlierToday)], now)).toBe(false);
  });

  it('a logged-only (advances=0) review still counts as "graded today"', () => {
    const notDue = state({ repetitions: 3, next_review: localIso(2026, 7, 20, 18) });
    expect(canAdvanceSrs(notDue, [reviewAt(earlierToday, 0)], now)).toBe(false);
  });
});

describe('retrievability (Phase 1 spec §4.2 — opacity channel)', () => {
  const reviewed = (daysAgo: number, intervalDays: number, repetitions = 3) =>
    state({
      repetitions,
      interval_days: intervalDays,
      last_review: new Date(Date.parse(NOW) - daysAgo * 86_400_000).toISOString(),
    });

  it('missing row is fully fresh (1)', () => {
    expect(retrievability(undefined, NOW)).toBe(1);
  });

  it('repetitions 0 (new card) is 1 even with a last_review and interval', () => {
    expect(retrievability(reviewed(10, 5, 0), NOW)).toBe(1);
  });

  it('last_review null is 1', () => {
    expect(retrievability(state({ repetitions: 2, interval_days: 6 }), NOW)).toBe(1);
  });

  it('interval_days 0 is 1 (no interval to decay against, never divides by zero)', () => {
    expect(retrievability(reviewed(3, 0), NOW)).toBe(1);
  });

  it('0 days since the review is 1', () => {
    expect(retrievability(reviewed(0, 7), NOW)).toBe(1);
  });

  it('exactly interval days since the review is 0.9 (the SM-2 anchor)', () => {
    expect(retrievability(reviewed(7, 7), NOW)).toBeCloseTo(0.9, 12);
    expect(retrievability(reviewed(30, 30), NOW)).toBeCloseTo(0.9, 12);
    expect(retrievability(reviewed(3.5, 7), NOW)).toBeCloseTo(Math.sqrt(0.9), 12);
  });

  it('keeps decaying past the due date, monotonically, clamped to 0..1', () => {
    const atDue = retrievability(reviewed(7, 7), NOW);
    const overdue = retrievability(reviewed(70, 7), NOW);
    const longOverdue = retrievability(reviewed(7000, 7), NOW);
    expect(overdue).toBeLessThan(atDue);
    expect(longOverdue).toBeLessThan(overdue);
    expect(longOverdue).toBeGreaterThanOrEqual(0);
    expect(longOverdue).toBeLessThanOrEqual(1);
  });

  it('clamps a future last_review (clock skew) to 1', () => {
    expect(retrievability(reviewed(-2, 7), NOW)).toBe(1);
  });

  it('treats an unparsable timestamp as fresh rather than NaN', () => {
    expect(
      retrievability(state({ repetitions: 2, interval_days: 6, last_review: 'garbage' }), NOW),
    ).toBe(1);
  });

  it('accepts the narrow Pick shape (no full row needed)', () => {
    expect(
      retrievability(
        { repetitions: 4, interval_days: 14, last_review: '2026-07-02T12:00:00.000Z' },
        NOW,
      ),
    ).toBeCloseTo(0.9 ** 0.5, 12);
  });
});

describe('isQuality (the grade boundary — wire schema int 0..5)', () => {
  it('accepts the six integers', () => {
    for (const q of [0, 1, 2, 3, 4, 5]) expect(isQuality(q)).toBe(true);
  });

  it('rejects fractions, out-of-range, NaN, Infinity and non-numbers', () => {
    for (const q of [2.5, 6, -1, Number.NaN, Number.POSITIVE_INFINITY, '4', null, undefined]) {
      expect(isQuality(q)).toBe(false);
    }
  });
});

describe('previewGrade (labelled preview — parity with recordReview)', () => {
  const now = localIso(2026, 7, 9, 18);
  const earlierToday = localIso(2026, 7, 9, 10);
  const twoDaysAgo = localIso(2026, 7, 7, 18);
  const nextMonth = localIso(2026, 8, 6, 18);

  /**
   * What `recordReview(id, q)` would store for this state at `now`, given the
   * technique's review rows so far: the same `canAdvanceSrs` gate, then the
   * same fold from the row's seed over the advancing rows + the new one.
   */
  function actual(
    row: SrsStateRow | undefined,
    history: readonly ReviewLogRow[],
    q: Quality,
  ): { advances: boolean; intervalDays: number } {
    const advances = canAdvanceSrs(row, history, now);
    const graded: ReviewLogRow = { ...reviewAt(now, advances ? 1 : 0), quality: q, id: 'ZZ' };
    const fold = foldSrs(
      [...history, graded].filter((r) => r.advances === 1),
      seedOf(row),
    );
    return { advances, intervalDays: fold.intervalDays };
  }

  /**
   * A row whose seed IS its current state (an imported card): its history
   * holds only logged-only rows (advances 0), so the fold starts from exactly
   * the state the preview reads — a consistent fixture for both sides.
   */
  function imported(p: Partial<SrsStateRow>): SrsStateRow {
    const row = state(p);
    return {
      ...row,
      seed_ease_factor: row.ease_factor,
      seed_interval_days: row.interval_days,
      seed_repetitions: row.repetitions,
      seed_next_review: row.next_review,
      seed_last_review: row.last_review,
    };
  }

  function expectParity(row: SrsStateRow | undefined, history: ReviewLogRow[], q: Quality): void {
    const want = actual(row, history, q);
    const got = previewGrade(row, q, now);
    expect(got.advances).toBe(want.advances);
    if (want.advances) expect(got.intervalDays).toBe(want.intervalDays);
    else expect(got.intervalDays).toBeNull();
  }

  it('new card (no row), Got it (4) → 1 d', () => {
    expect(previewGrade(undefined, 4, now)).toEqual({
      advances: true,
      intervalDays: 1,
      label: '→ 1 d',
      short: '→ 1 d',
    });
    expectParity(undefined, [], 4);
  });

  it('second success: reps 1, q4 → 3 d', () => {
    const row = imported({ repetitions: 1, interval_days: 1, last_review: twoDaysAgo });
    expect(previewGrade(row, 4, now).intervalDays).toBe(3);
    expectParity(row, [], 4);
  });

  it('mastered review-ahead: interval 30, ease 2.5, reps 5, q4 → 75 d (banker-rounded fold)', () => {
    const row = imported({
      repetitions: 5,
      interval_days: 30,
      ease_factor: 2.5,
      next_review: nextMonth,
      last_review: twoDaysAgo,
    });
    const preview = previewGrade(row, 4, now);
    expect(preview).toMatchObject({ advances: true, intervalDays: 75, short: '→ 75 d' });
    expectParity(row, [], 4);
  });

  it('a miss (q2) restarts at 1 d and still advances', () => {
    const row = imported({ repetitions: 5, interval_days: 30, next_review: nextMonth });
    expect(previewGrade(row, 2, now)).toMatchObject({ advances: true, intervalDays: 1 });
    expectParity(row, [], 2);
  });

  it('not due and already graded today → logged only (short fits a grade column)', () => {
    const row = imported({
      repetitions: 3,
      interval_days: 7,
      next_review: nextMonth,
      last_review: earlierToday,
    });
    expect(previewGrade(row, 4, now)).toEqual({
      advances: false,
      intervalDays: null,
      label: 'logged only, reviewed today',
      short: 'logged only',
    });
    expectParity(row, [reviewAt(earlierToday, 0)], 4);
  });

  it('due card graded (logged only) earlier today still advances: due beats "graded today" — the gate; the preview reads last_review only', () => {
    const row = imported({
      repetitions: 3,
      interval_days: 7,
      next_review: earlierToday,
      last_review: twoDaysAgo,
    });
    expect(previewGrade(row, 4, now)).toMatchObject({ advances: true, intervalDays: 18 });
    expectParity(row, [reviewAt(earlierToday, 0)], 4);
  });

  it('a due card whose last advance was earlier this Paris day: logged only, as the fold makes it', () => {
    // Only the 25-hour autumn Sunday makes a card due again the same Paris
    // day as its last advance; the fold counts one advance per Paris day.
    // Fixed UTC instants: one Paris day in every runner zone.
    const parisMorning = '2026-07-09T08:00:00.000Z';
    const parisEvening = '2026-07-09T16:00:00.000Z';
    const row = imported({
      repetitions: 3,
      interval_days: 7,
      next_review: parisMorning,
      last_review: parisMorning,
    });
    expect(previewGrade(row, 4, parisEvening)).toMatchObject({
      advances: false,
      intervalDays: null,
    });
    expect(canAdvanceSrs(row, [reviewAt(parisMorning)], parisEvening)).toBe(false);
  });

  it('accepts any row projection (PreviewSrs), not only full rows', () => {
    const projection: PreviewSrs = {
      ease_factor: 2.5,
      interval_days: 0,
      repetitions: 0,
      next_review: nextMonth,
      last_review: null,
    };
    expect(previewGrade(projection, 5, now)).toMatchObject({ advances: true, intervalDays: 1 });
  });
});

describe('masteryProgress (P12 — Phase 5 spec §7, display only)', () => {
  it.each([
    [undefined, 0, false],
    [0, 0, false],
    [1, 1, false],
    [2, 2, false],
    [3, 3, true],
    [7, 3, true],
  ] as const)('repetitions %s → %i/3 days, met %s', (repetitions, days, met) => {
    const srs = repetitions === undefined ? undefined : state({ repetitions });
    expect(masteryProgress(srs)).toEqual({ days, target: MASTERY_RETRIEVAL_DAYS, met });
  });

  it('masteryLine is the one copy string', () => {
    expect(MASTERY_RETRIEVAL_DAYS).toBe(3);
    expect(masteryLine(masteryProgress({ repetitions: 2 }))).toBe('2/3 days toward mastered');
    expect(masteryLine(masteryProgress(undefined))).toBe('0/3 days toward mastered');
  });

  it('through foldSrs on four local days: q4 → 1, q4 → 2, q1 → 0, q5 → 1; a same-day logged-only q5 changes nothing', () => {
    // One grade at 18:00 local on each of four days (July 1–4), ULID-like ids.
    const graded = (day: number, quality: number, hour = 18, advances: 0 | 1 = 1) => ({
      ...reviewAt(localIso(2026, 7, day, hour), advances),
      id: `01MASTERY${day}${hour}`,
      quality,
    });
    const log: ReviewLogRow[] = [graded(1, 4), graded(2, 4), graded(3, 1), graded(4, 5)];
    const daysAfter = log.map((_, i) => masteryProgress(foldSrs(log.slice(0, i + 1))).days);
    expect(daysAfter).toEqual([1, 2, 0, 1]);

    // A second grade on day 4: the card is not due, so the real gate logs it only.
    const folded = foldSrs(log);
    const row = state({
      repetitions: folded.repetitions,
      interval_days: folded.intervalDays,
      next_review: folded.nextReview,
    });
    const extra = graded(4, 5, 20, 0);
    expect(canAdvanceSrs(row, log, extra.reviewed_at)).toBe(false);
    expect(foldSrs([...log, extra])).toEqual(folded);
    expect(masteryProgress(foldSrs([...log, extra]))).toEqual(masteryProgress(folded));
  });
});
