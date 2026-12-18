/**
 * One advance per card per Paris day, from the grade to the fold (SPEC §9;
 * owner decision 2026-10-30, "count it once"). The fold (`foldSrs`) skips an
 * advancing row on a Paris day that already advanced; the grade gate
 * (`canAdvanceSrs`) used to decide by the device's LOCAL day only, so a
 * device off Paris time — the owner at a tournament in Lisbon — filed and
 * announced an advance the fold then dropped, and on the 25-hour autumn
 * Sunday a card due again the same Paris day did the same on a Paris device
 * (max review round 1 of the mediums, M1 and L1). Review's "the live read
 * holds this grade" missed a grade skipped that way and kept its stale
 * schedule (M2). And the fold's day must not slide back to a device's own
 * time zone (L2): every fold here runs under several.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { setDbForTesting } from '../src/app/db/dexie';
import { recordReview } from '../src/app/db/repo';
import { gradeReflected, type QueueCard } from '../src/app/screens/review/reviewLogic';
import { setSyncEngineForTesting, type SyncEngine } from '../src/app/sync/engine';
import { canAdvanceItem, type RuleAnswer } from '../src/shared/rules/progress';
import { foldSrs } from '../src/shared/sm2';
import { canAdvanceSrs, previewGrade } from '../src/shared/srs';
import type { ReviewLogRow, SrsStateRow } from '../src/shared/types';
import { memorySyncDb } from './helpers/memorySyncDb';

const ZONES = ['Europe/Paris', 'Europe/Lisbon', 'America/New_York', 'Asia/Tokyo', 'UTC'];

/** Runs `body` with the process in `zone`, then puts the zone back. */
function inZone<T>(zone: string, body: () => T): T {
  const before = process.env.TZ;
  process.env.TZ = zone;
  try {
    return body();
  } finally {
    if (before === undefined) delete process.env.TZ;
    else process.env.TZ = before;
  }
}

async function inZoneAsync<T>(zone: string, body: () => Promise<T>): Promise<T> {
  const before = process.env.TZ;
  process.env.TZ = zone;
  try {
    return await body();
  } finally {
    if (before === undefined) delete process.env.TZ;
    else process.env.TZ = before;
  }
}

function review(id: string, reviewedAt: string, quality = 4, advances: 0 | 1 = 1): ReviewLogRow {
  return {
    id,
    technique_id: 'kimura',
    quality,
    advances,
    recalled_text: null,
    ai_suggested_quality: null,
    reviewed_at: reviewedAt,
  };
}

function srsAfter(rows: readonly ReviewLogRow[]): SrsStateRow {
  const folded = foldSrs(rows);
  return {
    technique_id: 'kimura',
    ease_factor: folded.easeFactor,
    interval_days: folded.intervalDays,
    repetitions: folded.repetitions,
    next_review: folded.nextReview ?? rows[0]?.reviewed_at ?? '',
    last_review: folded.lastReview,
    seed_ease_factor: 2.5,
    seed_interval_days: 0,
    seed_repetitions: 0,
    seed_next_review: null,
    seed_last_review: null,
    updated_at: rows[rows.length - 1]?.reviewed_at ?? '',
  };
}

// Lisbon is UTC+0 in winter: Monday 23:30 there is Tuesday 00:30 in Paris.
const LISBON_MONDAY_NIGHT = '2027-01-25T23:30:00.000Z';
const LISBON_TUESDAY_MORNING = '2027-01-26T10:00:00.000Z';
// The autumn Sunday (2026-10-25) is 25 hours long in Paris: an advance at
// 00:30 CEST with a one-day interval is due at 23:30 CET the same day.
const SUNDAY_00_30 = '2026-10-24T22:30:00.000Z';
const SUNDAY_23_45 = '2026-10-25T22:45:00.000Z';

describe('the grade gate keeps to the fold’s Paris day', () => {
  it('a device in Lisbon: the next local morning is the same Paris day — logged only', () => {
    const first = review('01A', LISBON_MONDAY_NIGHT);
    const state = srsAfter([first]);
    expect(state.next_review > LISBON_TUESDAY_MORNING).toBe(true); // not due
    inZone('Europe/Lisbon', () => {
      expect(canAdvanceSrs(state, [first], LISBON_TUESDAY_MORNING)).toBe(false);
      expect(previewGrade(state, 1, LISBON_TUESDAY_MORNING).advances).toBe(false);
    });
    // The fold agrees: that second advancing row would have been skipped.
    expect(foldSrs([first, review('01B', LISBON_TUESDAY_MORNING, 1)])).toEqual(foldSrs([first]));
  });

  it('the autumn Sunday: a card due again the same Paris day is logged only (no loop)', () => {
    const first = review('01A', SUNDAY_00_30);
    const state = srsAfter([first]);
    expect(state.next_review <= SUNDAY_23_45).toBe(true); // due again, same Paris day
    for (const zone of ZONES) {
      inZone(zone, () => {
        expect(canAdvanceSrs(state, [first], SUNDAY_23_45), zone).toBe(false);
        expect(previewGrade(state, 4, SUNDAY_23_45).advances, zone).toBe(false);
      });
    }
  });

  it('a logged-only row does not use up the day; another Paris day advances as before', () => {
    const logged = review('01A', LISBON_MONDAY_NIGHT, 4, 0);
    const due = { next_review: LISBON_MONDAY_NIGHT };
    expect(canAdvanceSrs(due, [logged], LISBON_TUESDAY_MORNING)).toBe(true);
    const yesterday = review('01A', '2027-01-24T10:00:00.000Z');
    expect(canAdvanceSrs(due, [yesterday], LISBON_TUESDAY_MORNING)).toBe(true);
    expect(canAdvanceSrs(undefined, [], LISBON_TUESDAY_MORNING)).toBe(true);
  });

  it('the Rules gate too: an answer on a Paris day that advanced the question is logged only', () => {
    const answers: RuleAnswer[] = [
      {
        id: '01A',
        item_id: 'ibjjf-heel-hook',
        item_rev: 1,
        quality: 4,
        advances: 1,
        reviewed_at: SUNDAY_00_30,
      },
    ];
    for (const zone of ZONES) {
      inZone(zone, () => {
        expect(canAdvanceItem(answers, 1, SUNDAY_23_45), zone).toBe(false);
      });
    }
  });
});

describe('recordReview files what the fold will make of it (round 1, M1)', () => {
  const QUIET: SyncEngine = {
    triggerSync: () => undefined,
    syncNow: () => Promise.resolve(),
    bootstrap: () => Promise.resolve(),
    signIn: () => Promise.resolve('resumed' as const),
    discardFailed: () => Promise.resolve(),
    noteLocalMutation: () => undefined,
    getStatus: () => ({ state: 'idle', pending: 0, deadLettered: 0 }),
    subscribe: () => () => undefined,
    start: () => undefined,
    stop: () => undefined,
  };

  afterEach(() => {
    setDbForTesting(null);
    setSyncEngineForTesting(null);
  });

  it('in Lisbon, a Missed the next morning is logged only: the toast cannot claim an advance', async () => {
    const { db, tables } = memorySyncDb();
    tables.positions?.rows.set('side_control_top', {
      id: 'side_control_top',
      name: 'Side Control Top',
      kind: 'position',
      type: null,
      notes_md: '',
      sort_order: 0,
      created_at: LISBON_MONDAY_NIGHT,
      updated_at: LISBON_MONDAY_NIGHT,
      deleted_at: null,
    });
    tables.techniques?.rows.set('kimura', {
      id: 'kimura',
      position_id: 'side_control_top',
      name: 'Kimura',
      type: 'submission',
      leads_to: null,
      trigger: null,
      priority: null,
      cue: null,
      gi_only: 0,
      in_gameplan: 1,
      notes_md: '- Figure four',
      sort_order: 0,
      created_at: LISBON_MONDAY_NIGHT,
      updated_at: LISBON_MONDAY_NIGHT,
      deleted_at: null,
    });
    setDbForTesting(db);
    setSyncEngineForTesting(QUIET);
    await inZoneAsync('Europe/Lisbon', async () => {
      const first = await recordReview('kimura', 4, { nowIso: LISBON_MONDAY_NIGHT });
      expect(first.advanced).toBe(true);
      const before = tables.srs_state?.rows.get('kimura') as unknown as SrsStateRow;
      const second = await recordReview('kimura', 1, { nowIso: LISBON_TUESDAY_MORNING });
      expect(second.advanced).toBe(false);
      expect(second.nextReview).toBe(before.next_review);
      expect(tables.srs_state?.rows.get('kimura')).toEqual(before);
      const rows = [...(tables.review_log?.rows.values() ?? [])] as unknown as ReviewLogRow[];
      expect(rows.map((row) => row.advances).sort()).toEqual([0, 1]);
    });
  });
});

describe('Review: a grade the fold skipped is in the live read (round 1, M2)', () => {
  const card = (lastReview: string): QueueCard => ({
    technique: { id: 'kimura', name: 'Kimura' },
    srs: { next_review: '2027-01-27T09:00:00.000Z', last_review: lastReview },
  });
  const grade = {
    techniqueId: 'kimura',
    advanced: true,
    nextReview: '2027-02-03T19:00:00.000Z',
    reviewedAt: '2027-01-26T18:00:00.000Z',
  };

  it('the other device’s earlier grade of the same Paris day counted: reflected', () => {
    // Phone 09:00 (Missed, counted), desktop 19:00 Paris (4/5, skipped).
    expect(gradeReflected(card('2027-01-26T08:00:00.000Z'), grade)).toBe(true);
    // A read that lags by a day still does not hold it.
    expect(gradeReflected(card('2027-01-25T08:00:00.000Z'), grade)).toBe(false);
    // Paris days, not UTC dates: 23:30 UTC on the 25th is the 26th in Paris.
    expect(gradeReflected(card('2027-01-25T23:30:00.000Z'), grade)).toBe(true);
  });
});

describe('the fold is the same in every time zone (round 1, L2)', () => {
  it('two devices grading one card on one Paris day: one advance, whatever the zone', () => {
    // 22:30 UTC and 08:00 UTC the next day: one Paris day (the 26th), two
    // UTC dates; 23:30 Paris and 00:30 the next day: two Paris days.
    const sameParisDay = [
      review('01A', '2027-01-25T23:30:00.000Z', 1),
      review('01B', '2027-01-26T08:00:00.000Z', 4),
    ];
    const twoParisDays = [
      review('01A', '2027-01-25T22:30:00.000Z', 4),
      review('01B', '2027-01-25T23:30:00.000Z', 4),
    ];
    const expected = inZone('Europe/Paris', () => [foldSrs(sameParisDay), foldSrs(twoParisDays)]);
    expect(expected[0]?.repetitions).toBe(0); // the Missed counted, the 4/5 skipped
    expect(expected[1]?.repetitions).toBe(2); // both counted
    for (const zone of ZONES) {
      inZone(zone, () => {
        expect([foldSrs(sameParisDay), foldSrs(twoParisDays)], zone).toEqual(expected);
      });
    }
  });
});
