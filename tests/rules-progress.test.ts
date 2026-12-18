/**
 * shared/rules/progress.ts — the Rules drill's progress (SPEC §7 "Rules"):
 * the fold at the current rev, new vs due (a missed question comes back),
 * rule updates, the advance gate, interleaving and the session plan.
 */
import { describe, expect, it } from 'vitest';
import {
  answersByItem,
  canAdvanceItem,
  interleaveBy,
  itemProgress,
  planSession,
  rulesSummary,
  type PlanItem,
  type RuleAnswer,
} from '../src/shared/rules/progress';

let seq = 0;
const answer = (
  itemId: string,
  rev: number,
  quality: number,
  at: string,
  advances: 0 | 1 = 1,
): RuleAnswer => {
  seq += 1;
  return {
    id: `01JC${String(seq).padStart(22, '0')}`,
    item_id: itemId,
    item_rev: rev,
    quality,
    advances,
    reviewed_at: at,
  };
};

const D1 = '2026-10-27T09:00:00.000Z';
const D1_LATER = '2026-10-27T18:00:00.000Z';
const D2 = '2026-10-28T09:30:00.000Z';
const D5 = '2026-10-31T10:00:00.000Z';

describe('itemProgress', () => {
  it('no answer: new, not due', () => {
    const p = itemProgress(undefined, 1, D1);
    expect(p).toMatchObject({ isNew: true, isDue: false, updated: false, status: 'new' });
    expect(p.nextReview).toBeNull();
  });

  it('a right answer schedules the next review a day later (SM-2)', () => {
    const rows = [answer('q', 1, 4, D1)];
    const p = itemProgress(rows, 1, D1_LATER);
    expect(p).toMatchObject({ isNew: false, isDue: false, repetitions: 1, intervalDays: 1 });
    expect(p.nextReview).toBe('2026-10-28T09:00:00.000Z');
    expect(p.status).toBe('learning');
  });

  it('a missed question is not "new": it comes back due the next day', () => {
    const rows = [answer('q', 1, 4, D1), answer('q', 1, 1, D2)];
    const sameDay = itemProgress(rows, 1, '2026-10-28T20:00:00.000Z');
    expect(sameDay).toMatchObject({ isNew: false, isDue: false, repetitions: 0 });
    expect(sameDay.status).toBe('learning');
    const nextDay = itemProgress(rows, 1, '2026-10-29T10:00:00.000Z');
    expect(nextDay).toMatchObject({ isNew: false, isDue: true, status: 'due' });
  });

  it('answers to an older rev no longer count: new again, flagged updated', () => {
    const rows = [answer('q', 1, 5, D1), answer('q', 1, 5, D2)];
    const p = itemProgress(rows, 2, D5);
    expect(p).toMatchObject({ isNew: true, updated: true, repetitions: 0 });
  });

  it('answers to a newer rev (a newer bundle) are ignored, and are not an update', () => {
    const rows = [answer('q', 3, 5, D1)];
    expect(itemProgress(rows, 2, D2)).toMatchObject({ isNew: true, updated: false });
  });

  it('a question answered right every day is capped at 9999-12-31: never due, never a crash', () => {
    // "Check yourself" re-asks it on every visit and each local day's first
    // answer advances: unbounded, day 17 read due forever and day 21 threw.
    const rows = Array.from({ length: 40 }, (_, i) =>
      answer('q', 1, 4, new Date(Date.UTC(2026, 9, 27 + i, 9)).toISOString()),
    );
    const now = '2026-12-31T12:00:00.000Z';
    const p = itemProgress(rows, 1, now);
    expect(p).toMatchObject({ isNew: false, isDue: false, repetitions: 40 });
    expect(p.nextReview).toBe('9999-12-31T00:00:00.000Z');
    expect(canAdvanceItem(rows, 1, now)).toBe(true);
  });

  it('two devices answering one question the same day before syncing advance it once', () => {
    // Each device saw it due and filed advances = 1; folded together, the
    // later answer of the (Paris) day is logged-only.
    const rows = [answer('q', 1, 4, D1), answer('q', 1, 4, D1_LATER)];
    const p = itemProgress(rows, 1, D2);
    expect(p).toMatchObject({ repetitions: 1, intervalDays: 1 });
    expect(p.nextReview).toBe('2026-10-28T09:00:00.000Z');
  });

  it('logged-only answers (advances 0) do not move the schedule', () => {
    const rows = [answer('q', 1, 4, D1), answer('q', 1, 1, D1_LATER, 0)];
    const p = itemProgress(rows, 1, D1_LATER);
    expect(p.repetitions).toBe(1);
    expect(p.nextReview).toBe('2026-10-28T09:00:00.000Z');
  });
});

// "The same day" is the LOCAL day: build those instants from local
// components so the tests hold in any time zone (tests/srs.test.ts).
const localIso = (day: number, hour: number): string =>
  new Date(2026, 9, day, hour, 0, 0).toISOString();

describe('canAdvanceItem', () => {
  const morning = localIso(27, 9);
  const evening = localIso(27, 20);

  it('a new item always advances; a second answer the same day is logged only', () => {
    expect(canAdvanceItem(undefined, 1, morning)).toBe(true);
    const rows = [answer('q', 1, 4, morning)];
    expect(canAdvanceItem(rows, 1, evening)).toBe(false);
    // Due again a day later, to the instant.
    expect(canAdvanceItem(rows, 1, new Date(Date.parse(morning) + 86_400_000).toISOString())).toBe(
      true,
    );
  });

  it('an old-rev answer earlier today does not block the first answer to the new rev', () => {
    const rows = [answer('q', 1, 4, morning)];
    expect(canAdvanceItem(rows, 2, evening)).toBe(true);
  });
});

describe('interleaveBy', () => {
  it('alternates groups in order of first appearance, keeping each group in order', () => {
    const list = ['a1', 'a2', 'b1', 'c1', 'b2', 'a3'];
    expect(interleaveBy(list, (s) => s[0] ?? '')).toEqual(['a1', 'b1', 'c1', 'a2', 'b2', 'a3']);
  });

  it('an empty list stays empty', () => {
    expect(interleaveBy([], () => 'x')).toEqual([]);
  });
});

describe('planSession', () => {
  const item = (id: string, group: string, order: number, rev = 1): PlanItem => ({
    id,
    rev,
    group,
    order,
  });
  const items = [
    item('i1', 'ibjjf', 1),
    item('i2', 'ibjjf', 2),
    item('a1', 'adcc', 3),
    item('g1', 'grappling', 4),
    item('i3', 'ibjjf', 5),
    item('a2', 'adcc', 6),
  ];

  it('due questions first (longest overdue first), then new ones in curriculum order, interleaved', () => {
    const log = [
      answer('a2', 1, 4, '2026-10-20T09:00:00.000Z'),
      answer('i3', 1, 4, '2026-10-22T09:00:00.000Z'),
    ];
    const plan = planSession(items, answersByItem(log), D1, { newLimit: 3, cap: 20 });
    // a2 (due since 10-21) before i3 (due since 10-23) — different groups keep that order.
    expect(plan.slice(0, 2)).toEqual(['a2', 'i3']);
    // New: each federation's next in curriculum order, alternating, then the limit.
    expect(plan.slice(2)).toEqual(['i1', 'a1', 'g1']);
  });

  it('newLimit 0 asks only due questions; cap bounds the session', () => {
    expect(planSession(items, new Map(), D1, { newLimit: 0, cap: 20 })).toEqual([]);
    expect(planSession(items, new Map(), D1, { newLimit: 10, cap: 2 })).toHaveLength(2);
  });

  it("a question missed yesterday is in today's session even with no new questions", () => {
    const log = [answer('i1', 1, 4, '2026-10-20T09:00:00.000Z'), answer('i1', 1, 1, D2)];
    // The miss (10-28 09:30) schedules it one day later, to the instant (Review's rule).
    const plan = planSession(items, answersByItem(log), '2026-10-29T10:00:00.000Z', {
      newLimit: 0,
      cap: 20,
    });
    expect(plan).toEqual(['i1']);
  });

  it('a changed rule comes back with the due ones: before any new question, even with 0 new', () => {
    // a2 is due; i1 was answered at rev 1 and its rule has changed (rev 2).
    const log = [answer('i1', 1, 5, D1), answer('a2', 1, 4, '2026-10-20T09:00:00.000Z')];
    const bumped = items.map((it) => (it.id === 'i1' ? { ...it, rev: 2 } : it));
    const at = (newLimit: number) =>
      planSession(bumped, answersByItem(log), D1_LATER, { newLimit, cap: 20 });
    expect(at(0)).toEqual(['a2', 'i1']);
    expect(at(2)).toEqual(['a2', 'i1', 'i2', 'a1']);
  });
});

describe('rulesSummary', () => {
  it('counts due, fresh, updated, started and mastered over the given items', () => {
    const log = [
      // i1: three right answers on separate days → mastered streak, not due yet.
      answer('i1', 1, 5, '2026-10-01T09:00:00.000Z'),
      answer('i1', 1, 5, '2026-10-02T09:00:00.000Z'),
      answer('i1', 1, 5, '2026-10-05T09:00:00.000Z'),
      // i2: answered long ago → due.
      answer('i2', 1, 4, '2026-10-01T09:00:00.000Z'),
      // a1: answered at rev 1, item now rev 2 → fresh + updated.
      answer('a1', 1, 4, '2026-10-01T09:00:00.000Z'),
    ];
    const list = [
      { id: 'i1', rev: 1 },
      { id: 'i2', rev: 1 },
      { id: 'a1', rev: 2 },
      { id: 'g1', rev: 1 },
    ];
    // a1 is "updated", not "fresh": it comes back with the due ones, not as a new question.
    expect(rulesSummary(list, answersByItem(log), '2026-10-06T09:00:00.000Z')).toEqual({
      due: 1,
      fresh: 1,
      updated: 1,
      started: 2,
      mastered: 1,
    });
  });
});
