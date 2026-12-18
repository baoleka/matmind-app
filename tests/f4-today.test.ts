/**
 * F4 tests: Today screen pure logic (activity days, due counting,
 * training-day awareness, rehearse suggestion, focus areas, the week's sign) +
 * Phase 3: weeks on track, fading areas, yesterday's captures, the drill's
 * place in the model (what a drill says is tests/f5-today-cards.test.tsx). (The deprecated day streak went in Phase 4, P4-T8.)
 */
import { describe, expect, it } from 'vitest';
import { drillPlan } from '../src/app/screens/today/drillPlan';
import {
  WEEKS_ON_TRACK_MAX,
  activityDays,
  activityWindowStart,
  buildFocusAreas,
  buildTodayModel,
  countDue,
  fadingAreas,
  isDue,
  isMorning,
  isTrainingDay,
  localDayKey,
  pickSuggestion,
  weekDayKeys,
  weekKey,
  weekLine,
  weekMaxActive,
  weekRepairInReach,
  weekProgress,
  weeksOnTrack,
  yesterdaysCaptures,
  type TodayInputs,
} from '../src/app/screens/today/todayLogic';
import { DEFAULT_WEEKLY_TARGET } from '../src/shared/constants';
import { localDayKey as sharedLocalDayKey } from '../src/shared/srs';
import type {
  InboxItemRow,
  PositionRow,
  RehearsalLogRow,
  ReviewLogRow,
  SrsStateRow,
  TechniqueRow,
  WeeklyThemeRow,
} from '../src/shared/types';

const T0 = '2026-07-01T10:00:00.000Z';

function position(id: string, name: string, over: Partial<PositionRow> = {}): PositionRow {
  return {
    id,
    name,
    kind: 'position',
    type: null,
    notes_md: '',
    sort_order: 0,
    created_at: T0,
    updated_at: T0,
    deleted_at: null,
    ...over,
  };
}

function technique(
  id: string,
  positionId: string,
  name: string,
  over: Partial<TechniqueRow> = {},
): TechniqueRow {
  return {
    id,
    position_id: positionId,
    name,
    type: null,
    leads_to: null,
    trigger: null,
    priority: null,
    cue: null,
    gi_only: 0,
    in_gameplan: 1,
    notes_md: '',
    sort_order: 0,
    created_at: T0,
    updated_at: T0,
    deleted_at: null,
    ...over,
  };
}

function srs(techniqueId: string, over: Partial<SrsStateRow> = {}): SrsStateRow {
  return {
    technique_id: techniqueId,
    ease_factor: 2.5,
    interval_days: 0,
    repetitions: 0,
    next_review: T0,
    last_review: null,
    seed_ease_factor: 2.5,
    seed_interval_days: 0,
    seed_repetitions: 0,
    seed_next_review: null,
    seed_last_review: null,
    updated_at: T0,
    ...over,
  };
}

function review(id: string, techniqueId: string, reviewedAt: string): ReviewLogRow {
  return {
    id,
    technique_id: techniqueId,
    quality: 4,
    advances: 1,
    recalled_text: null,
    ai_suggested_quality: null,
    reviewed_at: reviewedAt,
  };
}

function rehearsal(id: string, completedAt: string): RehearsalLogRow {
  return { id, technique_id: null, mode: 'timer', duration_s: 300, completed_at: completedAt };
}

function inboxItem(
  id: string,
  rawText: string,
  createdAt: string,
  over: Partial<InboxItemRow> = {},
): InboxItemRow {
  return {
    id,
    raw_text: rawText,
    source: 'typed',
    status: 'pending',
    proposal_json: null,
    created_at: createdAt,
    updated_at: createdAt,
    deleted_at: null,
    ...over,
  };
}

function inputs(over: Partial<TodayInputs> = {}): TodayInputs {
  return {
    positions: [],
    techniques: [],
    srsStates: [],
    reviews: [],
    rehearsals: [],
    ...over,
  };
}

/** A weekly theme row (§7 "Weekly theme"): `positionIds` picked for the week of `weekStart`. */
function themeRow(weekStart: string, positionIds: readonly string[]): WeeklyThemeRow {
  return {
    week_start: weekStart,
    position_ids: JSON.stringify([...positionIds].sort()),
    updated_at: `${weekStart}T08:00:00.000Z`,
  };
}

describe('time helpers', () => {
  it('localDayKey formats local dates', () => {
    expect(localDayKey(new Date(2026, 6, 8, 23, 59))).toBe('2026-07-08');
    expect(localDayKey(new Date(2026, 0, 3, 0, 0))).toBe('2026-01-03');
  });

  it('localDayKey IS the shared srs.ts day key (fix: per-screen copies drifted)', () => {
    expect(localDayKey).toBe(sharedLocalDayKey);
  });

  it('training days are Mon/Wed/Thu/Sat', () => {
    expect(isTrainingDay(new Date(2026, 6, 8))).toBe(true); // Wednesday
    expect(isTrainingDay(new Date(2026, 6, 9))).toBe(true); // Thursday
    expect(isTrainingDay(new Date(2026, 6, 7))).toBe(false); // Tuesday
    expect(isTrainingDay(new Date(2026, 6, 12))).toBe(false); // Sunday
    expect(isTrainingDay(new Date(2026, 6, 11))).toBe(true); // Saturday
    expect(isTrainingDay(new Date(2026, 6, 6))).toBe(true); // Monday
  });
});

describe('isDue', () => {
  const now = '2026-07-08T12:00:00.000Z';
  it('missing srs row = new = due', () => {
    expect(isDue(undefined, now)).toBe(true);
  });
  it('past or equal next_review = due; future = not due', () => {
    expect(isDue(srs('x', { next_review: '2026-07-08T11:00:00.000Z' }), now)).toBe(true);
    expect(isDue(srs('x', { next_review: now }), now)).toBe(true);
    expect(isDue(srs('x', { next_review: '2026-07-09T00:00:00.000Z' }), now)).toBe(false);
  });
});

describe('activityDays', () => {
  it('activityDays merges reviews and rehearsals', () => {
    const at = new Date(2026, 6, 8, 9, 0).toISOString();
    const at2 = new Date(2026, 6, 7, 9, 0).toISOString();
    const days = activityDays([review('r1', 't1', at)], [rehearsal('h1', at2)]);
    expect(days.has('2026-07-08')).toBe(true);
    expect(days.has('2026-07-07')).toBe(true);
    expect(days.size).toBe(2);
  });
});

describe('pickSuggestion', () => {
  const now = '2026-07-08T12:00:00.000Z';
  const past = '2026-07-07T12:00:00.000Z';
  const future = '2026-07-20T12:00:00.000Z';

  it('prefers the weakest DUE A-game technique', () => {
    const data = inputs({
      positions: [position('hg', 'Half Guard Bottom')],
      techniques: [
        technique('a', 'hg', 'A', { priority: 1 }),
        technique('b', 'hg', 'B', { priority: 1 }),
        technique('c', 'hg', 'C', { priority: 2 }),
      ],
      srsStates: [
        srs('a', { ease_factor: 2.0, next_review: past }),
        srs('b', { ease_factor: 1.5, next_review: past }),
        srs('c', { ease_factor: 1.3, next_review: past }), // weakest overall but not A-game
      ],
    });
    const s = pickSuggestion(data, now);
    expect(s?.technique.id).toBe('b');
    expect(s?.due).toBe(true);
    expect(s?.aGame).toBe(true);
    expect(s?.positionName).toBe('Half Guard Bottom');
  });

  it('falls back to non-due A-game when nothing is due (zero-due state keeps a suggestion)', () => {
    const data = inputs({
      positions: [position('hg', 'Half Guard Bottom')],
      techniques: [technique('a', 'hg', 'A', { priority: 1 })],
      srsStates: [srs('a', { ease_factor: 2.1, next_review: future })],
    });
    const s = pickSuggestion(data, now);
    expect(s?.technique.id).toBe('a');
    expect(s?.due).toBe(false);
  });

  it('falls back to any due technique when there is no A-game', () => {
    const data = inputs({
      positions: [position('hg', 'Half Guard Bottom')],
      techniques: [technique('c', 'hg', 'C', { priority: 2 })],
      srsStates: [srs('c', { ease_factor: 2.5, next_review: past })],
    });
    expect(pickSuggestion(data, now)?.technique.id).toBe('c');
  });

  it('ignores tombstoned techniques and techniques of deleted positions', () => {
    const data = inputs({
      positions: [
        position('hg', 'Half Guard Bottom'),
        position('dead', 'Gone', { deleted_at: now }),
      ],
      techniques: [
        technique('a', 'hg', 'A', { priority: 1, deleted_at: now }),
        technique('b', 'dead', 'B', { priority: 1 }),
      ],
    });
    expect(pickSuggestion(data, now)).toBeNull();
  });

  describe('with a weekly theme (§7): every pool is the theme', () => {
    const deck = inputs({
      positions: [position('hg', 'Half Guard Bottom'), position('single_leg_x', 'Single Leg X')],
      techniques: [
        // Outside the theme: the weakest due A-game card of the deck.
        technique('outside', 'hg', 'Outside', { priority: 1 }),
        technique('slx_card', 'single_leg_x', 'SLX Card', { priority: 2 }),
        technique('entry', 'hg', 'Entry to SLX', { priority: 2, leads_to: 'Single Leg X' }),
      ],
      srsStates: [
        srs('outside', { ease_factor: 1.3, next_review: past }),
        srs('slx_card', { ease_factor: 2.4, next_review: future }),
        srs('entry', { ease_factor: 2.0, next_review: future }),
      ],
    });

    it('the suggestion is drawn from the theme cards — entries included', () => {
      const themed = { ...deck, weeklyThemes: [themeRow('2026-07-06', ['single_leg_x'])] };
      // Nothing in the theme is due or A-game: the weakest theme card (the entry,
      // whose leads_to names the theme position — ids are sanitized names).
      expect(pickSuggestion(themed, now)?.technique.id).toBe('entry');
      // Without a theme the deck's weakest due A-game card wins.
      expect(pickSuggestion(deck, now)?.technique.id).toBe('outside');
    });

    it('a theme with no card left falls back to the whole deck', () => {
      const empty = { ...deck, weeklyThemes: [themeRow('2026-07-06', ['nowhere'])] };
      expect(pickSuggestion(empty, now)?.technique.id).toBe('outside');
    });

    it("Today's model drills the theme too (one suggestion everywhere)", () => {
      const themed = { ...deck, weeklyThemes: [themeRow('2026-07-06', ['single_leg_x'])] };
      const model = buildTodayModel(themed, new Date(now));
      expect(model.suggestion?.technique.id).toBe('entry');
      expect(model.drill?.techniqueId).toBe('entry');
    });
  });
});

describe('buildFocusAreas', () => {
  const now = '2026-07-08T12:00:00.000Z';
  const past = '2026-07-01T12:00:00.000Z';
  const future = '2026-08-01T12:00:00.000Z';

  const data = inputs({
    positions: [
      position('half_guard_top', 'Half Guard Top'),
      position('half_guard_bottom', 'Half Guard Bottom'),
      position('single_leg_x', 'Single Leg X'),
      position('butterfly', 'Butterfly Guard'),
    ],
    techniques: [
      technique('t1', 'half_guard_top', 'Knee Cut'),
      technique('t2', 'half_guard_top', 'Back Step'),
      technique('t3', 'single_leg_x', 'Classic Sweep', { leads_to: 'Half Guard Top' }),
      technique('t4', 'butterfly', 'Back Take from Butterfly'),
    ],
    srsStates: [
      srs('t1', { next_review: past }),
      srs('t2', { next_review: future }),
      srs('t3', { next_review: future }),
      // t4 has no srs row -> new -> due
    ],
  });

  it("is this week's theme: one area per theme position, its own cards + entries, SM-2 due", () => {
    const areas = buildFocusAreas(
      { ...data, weeklyThemes: [themeRow('2026-07-06', ['half_guard_top', 'single_leg_x'])] },
      now,
    );
    expect(areas).toEqual([
      // Knee Cut (due), Back Step, and Classic Sweep leading into it (an entry).
      { name: 'Half Guard Top', positionId: 'half_guard_top', dueCount: 1, totalCount: 3 },
      { name: 'Single Leg X', positionId: 'single_leg_x', dueCount: 0, totalCount: 1 },
    ]);
  });

  it('a carried theme still lists its positions; no theme ever chosen lists none', () => {
    const carried = buildFocusAreas(
      { ...data, weeklyThemes: [themeRow('2026-06-29', ['butterfly'])] },
      now,
    );
    expect(carried).toEqual([
      { name: 'Butterfly Guard', positionId: 'butterfly', dueCount: 1, totalCount: 1 },
    ]);
    expect(buildFocusAreas(data, now)).toEqual([]);
  });
});

describe('buildTodayModel', () => {
  const now = new Date(2026, 6, 8, 12, 0);
  /** Mount is this week's theme (the week of Monday 2026-07-06). */
  const MOUNT_WEEK = [themeRow('2026-07-06', ['p'])];

  it('zero techniques -> empty model', () => {
    const model = buildTodayModel(inputs(), now);
    expect(model.totalTechniques).toBe(0);
    expect(model.suggestion).toBeNull();
  });

  it('no theme ever chosen -> no theme, an empty queue (the hero asks for a pick)', () => {
    const model = buildTodayModel(
      inputs({
        positions: [position('p', 'Mount')],
        techniques: [technique('t', 'p', 'Cross Collar')],
        srsStates: [srs('t', { next_review: '2026-07-01T00:00:00.000Z' })],
      }),
      now,
    );
    expect(model.theme).toBeNull();
    expect(model.queueCount).toBe(0);
    expect(model.totalTechniques).toBe(1);
  });

  it('an empty queue: every theme card asked this week, none due', () => {
    const future = '2099-01-01T00:00:00.000Z';
    const model = buildTodayModel(
      inputs({
        positions: [position('p', 'Mount')],
        techniques: [technique('t', 'p', 'Cross Collar')],
        srsStates: [srs('t', { next_review: future })],
        reviews: [review('r1', 't', new Date(2026, 6, 6, 19).toISOString())],
        weeklyThemes: MOUNT_WEEK,
      }),
      now,
    );
    expect(model.queueCount).toBe(0);
    expect(model.theme).toEqual({
      names: ['Mount'],
      positionIds: ['p'],
      carried: false,
      asked: 1,
      total: 1,
    });
  });

  it('a theme card not due but not asked yet this week is queued (once a week)', () => {
    const model = buildTodayModel(
      inputs({
        positions: [position('p', 'Mount')],
        techniques: [technique('t', 'p', 'Cross Collar')],
        srsStates: [srs('t', { next_review: '2099-01-01T00:00:00.000Z' })],
        weeklyThemes: MOUNT_WEEK,
      }),
      now,
    );
    expect(model.queueCount).toBe(1);
  });

  it("last week's theme carries on, flagged carried", () => {
    const model = buildTodayModel(
      inputs({
        positions: [position('p', 'Mount')],
        techniques: [technique('t', 'p', 'Cross Collar')],
        weeklyThemes: [themeRow('2026-06-29', ['p'])],
      }),
      now,
    );
    expect(model.theme).toMatchObject({ carried: true, names: ['Mount'] });
    expect(model.queueCount).toBe(1);
  });

  it('what is left and what was asked today are counted apart', () => {
    const past = '2026-07-01T00:00:00.000Z';
    const todayIso = new Date(2026, 6, 8, 9, 0).toISOString();
    const model = buildTodayModel(
      inputs({
        positions: [position('p', 'Mount')],
        techniques: [
          technique('t1', 'p', 'One'),
          technique('t2', 'p', 'Two'),
          technique('t3', 'p', 'Three'),
        ],
        srsStates: [
          srs('t1', { next_review: '2099-01-01T00:00:00.000Z' }), // reviewed earlier today
          srs('t2', { next_review: past }),
          srs('t3', { next_review: past }),
        ],
        reviews: [review('r1', 't1', todayIso)],
        weeklyThemes: MOUNT_WEEK,
      }),
      now,
    );
    expect(model.queueCount).toBe(2);
    expect(model.reviewedTodayCount).toBe(1);
  });

  it('reviewedTodayCount counts theme cards only (a graph quiz on another card is not one of them)', () => {
    const todayIso = new Date(2026, 6, 8, 9, 0).toISOString();
    const model = buildTodayModel(
      inputs({
        positions: [position('p', 'Mount'), position('q', 'Back Control')],
        techniques: [technique('t1', 'p', 'One'), technique('elsewhere', 'q', 'Elsewhere')],
        srsStates: [
          srs('t1', { next_review: '2026-07-01T00:00:00.000Z' }),
          srs('elsewhere', { next_review: '2099-01-01T00:00:00.000Z' }),
        ],
        reviews: [review('r1', 'elsewhere', todayIso)],
        weeklyThemes: MOUNT_WEEK,
      }),
      now,
    );
    expect(model.reviewedTodayCount).toBe(0);
    expect(model.queueCount).toBe(1);
  });

  it('reviewedTodayCount counts only ALIVE techniques (same population as due/total)', () => {
    // Fix 9: reviews of a tombstoned technique or a technique of a deleted
    // position must not inflate the ring numerator while the denominator
    // filters through aliveTechniques.
    const past = '2026-07-01T00:00:00.000Z';
    const todayIso = new Date(2026, 6, 8, 9, 0).toISOString();
    const model = buildTodayModel(
      inputs({
        positions: [position('p', 'Mount'), position('dead_pos', 'Gone', { deleted_at: past })],
        techniques: [
          technique('alive_t', 'p', 'Alive'),
          technique('dead_t', 'p', 'Dead', { deleted_at: past }),
          technique('orphan_t', 'dead_pos', 'Orphan'),
        ],
        srsStates: [srs('alive_t', { next_review: past })],
        reviews: [
          review('r1', 'alive_t', todayIso),
          review('r2', 'dead_t', todayIso),
          review('r3', 'orphan_t', todayIso),
        ],
        weeklyThemes: MOUNT_WEEK,
      }),
      now,
    );
    expect(model.totalTechniques).toBe(1);
    expect(model.reviewedTodayCount).toBe(1);
    expect(model.queueCount).toBe(1);
  });
});

// ─── Phase 3: weeks on track (spec §2.5) ─────────────────────────────────────

const DAY_MS = 86_400_000;
/** `YYYY-MM-DD` of a UTC-midnight timestamp — an oracle independent of weekKey. */
const utcKey = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

/** Monday 2026-07-06 (UTC midnight): the current week of THU / SAT / SUN below. */
const MONDAY = Date.UTC(2026, 6, 6);
const MON = new Date(2026, 6, 6, 8, 0);
const THU = new Date(2026, 6, 9, 12, 0); // 4 days left incl. today
const FRI = new Date(2026, 6, 10, 12, 0); // 3 days left incl. today
const SAT = new Date(2026, 6, 11, 12, 0);
const SUN = new Date(2026, 6, 12, 20, 0);

/**
 * Activity day keys: completed weeks oldest → newest (`a` active days each,
 * Monday first), ending the week before MONDAY, plus the current week's
 * active day offsets (0 = Monday … 6 = Sunday).
 */
function activity(completed: readonly number[], current: readonly number[] = []): Set<string> {
  const days = new Set<string>();
  completed.forEach((a, j) => {
    const weekStart = MONDAY - (completed.length - j) * 7 * DAY_MS;
    for (let i = 0; i < a; i++) days.add(utcKey(weekStart + i * DAY_MS));
  });
  for (const i of current) days.add(utcKey(MONDAY + i * DAY_MS));
  return days;
}

describe('weekKey / weekDayKeys (day-key arithmetic, DST-safe)', () => {
  it('maps any day to the Monday of its ISO week', () => {
    expect(weekKey('2026-07-06')).toBe('2026-07-06'); // Monday → itself
    expect(weekKey('2026-07-09')).toBe('2026-07-06'); // Thursday
    expect(weekKey('2026-07-12')).toBe('2026-07-06'); // Sunday → the Monday before
    expect(weekKey('2026-07-13')).toBe('2026-07-13');
    expect(weekKey('2027-01-01')).toBe('2026-12-28'); // across the year boundary
  });

  it('DST weeks (2026-03-29 spring forward, 2026-10-25 fall back) get the right Monday', () => {
    expect(weekKey('2026-03-29')).toBe('2026-03-23');
    expect(weekKey('2026-03-30')).toBe('2026-03-30');
    expect(weekKey('2026-10-25')).toBe('2026-10-19');
    expect(weekKey('2026-10-26')).toBe('2026-10-26');
  });

  it('weekDayKeys lists the 7 keys Monday → Sunday across both DST switches', () => {
    expect(weekDayKeys('2026-03-23')).toEqual([
      '2026-03-23',
      '2026-03-24',
      '2026-03-25',
      '2026-03-26',
      '2026-03-27',
      '2026-03-28',
      '2026-03-29',
    ]);
    expect(weekDayKeys('2026-10-19')).toEqual([
      '2026-10-19',
      '2026-10-20',
      '2026-10-21',
      '2026-10-22',
      '2026-10-23',
      '2026-10-24',
      '2026-10-25',
    ]);
    expect(weekDayKeys('2026-12-28').at(-1)).toBe('2027-01-03');
  });

  it('weekDayKeys normalizes a mid-week key to its Monday', () => {
    expect(weekDayKeys('2026-03-26')[0]).toBe('2026-03-23');
  });

  it('local dates on the DST Sundays resolve to the right week and day', () => {
    const spring = weekProgress(new Set(), new Date(2026, 2, 29, 12, 0), 5);
    expect(spring.weekKey).toBe('2026-03-23');
    expect(spring.remainingDays).toBe(1);
    const fall = weekProgress(new Set(), new Date(2026, 9, 25, 23, 30), 5);
    expect(fall.weekKey).toBe('2026-10-19');
    expect(fall.remainingDays).toBe(1);
    expect(weekProgress(new Set(), new Date(2026, 2, 30, 0, 30), 5).remainingDays).toBe(7);
  });
});

describe('weekProgress', () => {
  it('Monday: 7 days remaining (today included)', () => {
    const p = weekProgress(activity([], [0]), MON, 5);
    expect(p).toEqual({
      weekKey: '2026-07-06',
      active: 1,
      target: 5,
      remainingDays: 7,
      todayActive: true,
      reachable: true,
      onTrack: false,
    });
  });

  it('Sunday: 1 day remaining', () => {
    expect(weekProgress(new Set(), SUN, 5).remainingDays).toBe(1);
  });

  it('Sunday, 4/5 with TODAY active → unreachable (today is not counted twice)', () => {
    const p = weekProgress(activity([], [0, 1, 2, 6]), SUN, 5);
    expect(p.active).toBe(4);
    expect(p.todayActive).toBe(true);
    expect(p.reachable).toBe(false);
    expect(p.onTrack).toBe(false);
  });

  it('Sunday, 4/5 with today NOT active yet → still reachable', () => {
    const p = weekProgress(activity([], [0, 1, 2, 3]), SUN, 5);
    expect(p.active).toBe(4);
    expect(p.todayActive).toBe(false);
    expect(p.reachable).toBe(true);
  });

  it('counts only days up to today (a future-dated key is ignored) and flags on track', () => {
    const p = weekProgress(activity([], [0, 1, 2, 3, 6]), THU, 4);
    expect(p.active).toBe(4);
    expect(p.onTrack).toBe(true);
  });
});

describe('weeksOnTrack', () => {
  it('REQ-week-1: [5,5,5] + current 2/5 with 4 days left → W 3', () => {
    const w = weeksOnTrack(activity([5, 5, 5], [0, 1]), THU, 5);
    expect(w.weeks).toBe(3);
    expect(w.repairedWeeks).toBe(0);
    expect(w.progress).toMatchObject({
      active: 2,
      target: 5,
      remainingDays: 4,
      reachable: true,
      onTrack: false,
    });
  });

  it('REQ-week-2: current week already 5/5 → W 4', () => {
    expect(weeksOnTrack(activity([5, 5, 5], [0, 1, 2, 3, 4]), SAT, 5).weeks).toBe(4);
  });

  it('REQ-week-3: [5,4,5,5] → W 4, one T−1 week repaired', () => {
    const w = weeksOnTrack(activity([5, 4, 5, 5], [0, 1]), THU, 5);
    expect(w.weeks).toBe(4);
    expect(w.repairedWeeks).toBe(1);
  });

  it('REQ-week-4: [5,4,5,4,5] → the second short week within 4 weeks resets → W 1', () => {
    expect(weeksOnTrack(activity([5, 4, 5, 4, 5], [0, 1]), THU, 5).weeks).toBe(1);
    // …+ the current week once it is on track.
    expect(weeksOnTrack(activity([5, 4, 5, 4, 5], [0, 1, 2, 3, 4]), SAT, 5).weeks).toBe(2);
  });

  it('REQ-week-5: a completed week with 0 activity resets the run ([5,0,5] → 1)', () => {
    expect(weeksOnTrack(activity([5, 0, 5], [0, 1]), THU, 5).weeks).toBe(1);
    expect(weeksOnTrack(activity([5, 5, 0], [0, 1]), THU, 5).weeks).toBe(0);
  });

  it('a week short by two or more days resets the run', () => {
    expect(weeksOnTrack(activity([5, 5, 3, 5], [0, 1]), THU, 5).weeks).toBe(1);
  });

  it('a second repair is available 4 weeks after the first', () => {
    const again = weeksOnTrack(activity([4, 5, 5, 5, 4, 5], [0, 1]), THU, 5);
    expect(again.weeks).toBe(6);
    expect(again.repairedWeeks).toBe(2);
    expect(weeksOnTrack(activity([4, 5, 5, 4], [0, 1]), THU, 5).weeks).toBe(0); // 3 weeks apart
  });

  it('a zero-activity week is never repaired, even with target 1', () => {
    expect(weeksOnTrack(activity([1, 0, 1], [0]), THU, 1).weeks).toBe(2); // 1 + this week
    expect(weeksOnTrack(activity([1, 0, 1]), THU, 1).weeks).toBe(1);
  });

  it('no activity at all → W 0', () => {
    const w = weeksOnTrack(new Set(), THU, 5);
    expect(w).toEqual({
      weeks: 0,
      progress: weekProgress(new Set(), THU, 5),
      repairedWeeks: 0,
      repairAvailable: true,
    });
  });

  it('repairAvailable: free for the current week unless a repair fell in the 3 weeks before it', () => {
    expect(weeksOnTrack(activity([5, 5, 5], [0]), THU, 5).repairAvailable).toBe(true);
    expect(weeksOnTrack(activity([5, 5, 4], [0]), THU, 5).repairAvailable).toBe(false); // k 2 → 3
    expect(weeksOnTrack(activity([4, 5, 5], [0]), THU, 5).repairAvailable).toBe(false); // k 0 → 3
    expect(weeksOnTrack(activity([4, 5, 5, 5], [0]), THU, 5).repairAvailable).toBe(true); // k 0 → 4
    // A short week that could not be repaired (run reset) spends nothing.
    expect(weeksOnTrack(activity([4, 4, 5, 5, 5], [0]), THU, 5).repairAvailable).toBe(true);
  });

  it('only this week active → W counts the current week once it is on track', () => {
    expect(weeksOnTrack(activity([], [0, 1]), THU, 5).weeks).toBe(0);
    expect(weeksOnTrack(activity([], [0, 1, 2, 3, 4]), SAT, 5).weeks).toBe(1);
  });

  it('the current week never counts against W, even once unreachable', () => {
    const w = weeksOnTrack(activity([5, 5, 5], [0]), SUN, 5);
    expect(w.progress.reachable).toBe(false);
    expect(w.weeks).toBe(3);
  });

  it('caps at 52 completed weeks + the current week', () => {
    const everyDay = Array.from({ length: 60 }, () => 7);
    expect(WEEKS_ON_TRACK_MAX).toBe(52);
    expect(weeksOnTrack(activity(everyDay, [0, 1]), THU, 5).weeks).toBe(52);
    expect(weeksOnTrack(activity(everyDay, [0, 1, 2, 3, 4, 5, 6]), SUN, 5).weeks).toBe(53);
    expect(weeksOnTrack(activity(everyDay, [0, 1, 2, 3, 4, 5, 6]), SUN, 5, 4).weeks).toBe(5);
  });

  it('REQ-week-8: a target change re-evaluates the whole history', () => {
    const days = activity([3, 3, 3], [0, 1]);
    expect(weeksOnTrack(days, THU, 5).weeks).toBe(0);
    expect(weeksOnTrack(days, THU, 3).weeks).toBe(3);
    expect(weeksOnTrack(days, THU, 3).progress.target).toBe(3);
  });
});

describe('activityWindowStart', () => {
  it('is LOCAL midnight of the Monday 52 weeks before this week’s Monday', () => {
    const start = activityWindowStart(THU);
    expect(localDayKey(start)).toBe('2025-07-07');
    expect(start.getDay()).toBe(1);
    expect([start.getHours(), start.getMinutes()]).toEqual([0, 0]);
    expect(localDayKey(activityWindowStart(SUN, 0))).toBe('2026-07-06');
  });

  it('loading from it changes nothing: every evaluated week is inside the window', () => {
    const days = activity(
      Array.from({ length: 70 }, (_, i) => (i % 9 === 0 ? 4 : 6)),
      [0, 1, 2],
    );
    const fromKey = localDayKey(activityWindowStart(THU));
    const windowed = new Set([...days].filter((d) => d >= fromKey));
    expect(windowed.size).toBeLessThan(days.size);
    expect(weeksOnTrack(windowed, THU, 5)).toEqual(weeksOnTrack(days, THU, 5));
  });
});

describe('weekMaxActive / weekRepairInReach (follow-up A3)', () => {
  it('weekMaxActive counts today once: active + days left − (today active ? 1 : 0)', () => {
    expect(weekMaxActive(weekProgress(activity([], [0]), FRI, 5))).toBe(4);
    expect(weekMaxActive(weekProgress(activity([], [0, 4]), FRI, 5))).toBe(4);
    expect(weekMaxActive(weekProgress(new Set(), MON, 5))).toBe(7);
    // reachable is exactly weekMaxActive >= target.
    for (const today of [MON, THU, FRI, SAT, SUN]) {
      const p = weekProgress(activity([], [0, 2]), today, 5);
      expect(p.reachable).toBe(weekMaxActive(p) >= 5);
    }
  });

  it('only when the target is out of reach, the repair free and T − 1 (≥ 1) still reachable', () => {
    expect(weekRepairInReach(weeksOnTrack(activity([5], [0]), FRI, 5))).toBe(true);
    expect(weekRepairInReach(weeksOnTrack(activity([5], [0, 1]), FRI, 5))).toBe(false); // reachable
    expect(weekRepairInReach(weeksOnTrack(activity([5]), SAT, 5))).toBe(false); // max 2 < 4
    expect(weekRepairInReach(weeksOnTrack(activity([4], [0]), FRI, 5))).toBe(false); // spent
    expect(weekRepairInReach(weeksOnTrack(activity([5], [0, 1, 2, 3, 4]), SUN, 5))).toBe(false);
  });
});

describe('weekLine', () => {
  it('unreachable this week → neutral "new week Monday" line, W untouched', () => {
    // Saturday, nothing yet: at most 2 of 5 — not even the one-day repair (4) is in reach.
    const w = weeksOnTrack(activity([5, 5]), SAT, 5);
    expect(w.weeks).toBe(2);
    expect(w.progress.reachable).toBe(false);
    expect(weekLine(w)).toBe('0 of 5 days this week · new week Monday');
  });

  // Follow-up A3: the target is out of reach, but the automatic one-day repair
  // (§2.5: a completed week at T − 1 counts, once per 4 weeks) would keep the run.
  it('A3: mid-week, T out of reach but T − 1 in reach with the repair free → the run line, not "unreachable"', () => {
    // Friday, 1 of 5, today not active: at most 4 = T − 1 by Sunday.
    const w = weeksOnTrack(activity([5, 5], [0]), FRI, 5);
    expect(w.progress).toMatchObject({ active: 1, remainingDays: 3, reachable: false });
    expect(w.repairAvailable).toBe(true);
    expect(weekLine(w)).toBe('2 weeks on track · 1 of 5 days this week · 4 of 5 keeps the run');
  });

  it('A3: Sunday at T − 1 with today active → the repair already holds the run', () => {
    const w = weeksOnTrack(activity([5, 5], [0, 1, 2, 6]), SUN, 5);
    expect(w.weeks).toBe(2);
    expect(w.progress.reachable).toBe(false);
    expect(weekLine(w)).toBe('2 weeks on track · 4 of 5 days this week · 4 of 5 keeps the run');
    // …and the completed week really is repaired once it ends.
    const nextMonday = new Date(2026, 6, 13, 9, 0);
    expect(weeksOnTrack(activity([5, 5], [0, 1, 2, 6]), nextMonday, 5)).toMatchObject({
      weeks: 3,
      repairedWeeks: 1,
    });
  });

  it('A3: the repair is spent (a short week under 4 weeks ago) → "unreachable" stays', () => {
    const w = weeksOnTrack(activity([5, 4, 5], [0]), FRI, 5);
    expect(w.weeks).toBe(3);
    expect(w.repairAvailable).toBe(false);
    expect(weekLine(w)).toBe('1 of 5 days this week · new week Monday');
  });

  it('A3: the repair is free again 4 completed weeks after the last one', () => {
    const w = weeksOnTrack(activity([4, 5, 5, 5], [0]), FRI, 5);
    expect(w.repairedWeeks).toBe(1);
    expect(w.repairAvailable).toBe(true);
    expect(weekLine(w)).toBe('4 weeks on track · 1 of 5 days this week · 4 of 5 keeps the run');
  });

  it("A3: the repair line reads as the week's total, in the line's own 'a of T' notation (owner decision 2026-10-09)", () => {
    // Target 2, Sunday, nothing yet this week: 2 is out of reach, 1 still is.
    const w = weeksOnTrack(activity([2, 2], []), SUN, 2);
    expect(w.repairAvailable).toBe(true);
    expect(w.progress.reachable).toBe(false);
    expect(weekLine(w)).toBe('2 weeks on track · 0 of 2 days this week · 1 of 2 keeps the run');
  });

  it('A3: W 0 with the repair in reach → the first-week line (no run to keep)', () => {
    expect(weekLine(weeksOnTrack(activity([], [0]), FRI, 5))).toBe(
      'First week · 1 of 5 days so far',
    );
  });

  it('A3: target 1 has no repair (T − 1 = 0 is never a week with activity)', () => {
    const w = weeksOnTrack(activity([1, 1]), SUN, 1);
    expect(w.progress.reachable).toBe(true);
    expect(weekLine(w)).toBe('2 weeks on track · 0 of 1 day this week');
  });

  it('W 0 → first-week line', () => {
    expect(weekLine(weeksOnTrack(activity([], [0, 1]), THU, 5))).toBe(
      'First week · 2 of 5 days so far',
    );
  });

  it('W > 0 → "W weeks on track · a of T days this week" (singular at 1)', () => {
    expect(weekLine(weeksOnTrack(activity([5, 5, 5], [0, 1]), THU, 5))).toBe(
      '3 weeks on track · 2 of 5 days this week',
    );
    expect(weekLine(weeksOnTrack(activity([5], [0, 1]), THU, 5))).toBe(
      '1 week on track · 2 of 5 days this week',
    );
    expect(weekLine(weeksOnTrack(activity([], [0, 1, 2, 3, 4]), SAT, 5))).toBe(
      '1 week on track · 5 of 5 days this week',
    );
  });
});

// ─── Phase 3: fading areas (spec §2.6) ───────────────────────────────────────

describe('fadingAreas', () => {
  const nowIso = '2026-07-08T12:00:00.000Z';
  const nowMs = Date.parse(nowIso);
  /** Reviewed once, `daysAgo` days ago, interval `interval` d → r = 0.9^(daysAgo/interval). */
  const reviewed = (id: string, daysAgo: number, interval = 1): SrsStateRow =>
    srs(id, {
      repetitions: 1,
      interval_days: interval,
      last_review: new Date(nowMs - daysAgo * DAY_MS).toISOString(),
      next_review: new Date(nowMs + (interval - daysAgo) * DAY_MS).toISOString(),
    });

  it('fresh seed (nothing reviewed) → panel absent: { areas: [], evaluated: 0 }', () => {
    const data = inputs({
      positions: [position('p', 'Mount'), position('q', 'Back')],
      techniques: [technique('a', 'p', 'A'), technique('b', 'q', 'B')],
      srsStates: [srs('a')], // repetitions 0; b has no row at all
    });
    expect(fadingAreas(data, nowIso)).toEqual({ areas: [], evaluated: 0 });
  });

  it('everything ≥ 0.9 → nothing fading, but evaluated > 0', () => {
    const data = inputs({
      positions: [position('p', 'Mount'), position('q', 'Back')],
      techniques: [technique('a', 'p', 'A'), technique('b', 'q', 'B')],
      srsStates: [reviewed('a', 0), reviewed('b', 1)], // r = 1 and exactly 0.9 (not < 0.9)
    });
    expect(fadingAreas(data, nowIso)).toEqual({ areas: [], evaluated: 2 });
  });

  it('orders by mean retrievability ascending and keeps the lowest n (default 3)', () => {
    const data = inputs({
      positions: [
        position('a', 'Alpha'),
        position('b', 'Bravo'),
        position('c', 'Charlie'),
        position('d', 'Delta'),
        position('e', 'Echo'),
      ],
      techniques: [
        technique('ta', 'a', 'TA'),
        technique('tb', 'b', 'TB'),
        technique('tc', 'c', 'TC'),
        technique('td', 'd', 'TD'),
        technique('te', 'e', 'TE'),
      ],
      srsStates: [
        reviewed('ta', 2), // 0.81
        reviewed('tb', 5), // 0.59
        reviewed('tc', 3), // 0.729
        reviewed('td', 8), // 0.43
        reviewed('te', 0), // 1 — not fading
      ],
    });
    const { areas, evaluated } = fadingAreas(data, nowIso);
    expect(evaluated).toBe(5);
    expect(areas.map((a) => a.name)).toEqual(['Delta', 'Bravo', 'Charlie']);
    expect(areas[0]?.meanR).toBeCloseTo(0.9 ** 8, 10);
    expect(fadingAreas(data, nowIso, 1).areas.map((a) => a.positionId)).toEqual(['d']);
    expect(fadingAreas(data, nowIso, 3, 0.75).areas.map((a) => a.name)).toEqual([
      'Delta',
      'Bravo',
      'Charlie',
    ]);
    expect(fadingAreas(data, nowIso, 3, 0.7).areas.map((a) => a.name)).toEqual(['Delta', 'Bravo']);
    // With a weekly theme the fading list stays the score, but only a theme
    // position keeps its "5-min rescue": the theme is the only review (§7).
    const themed = fadingAreas(data, nowIso, 3, 0.9, new Set(['b']));
    expect(themed.areas.map((a) => a.name)).toEqual(['Delta', 'Bravo', 'Charlie']);
    expect(themed.areas.map((a) => a.rescueHref)).toEqual([null, '/review?position=b', null]);
  });

  it('ties: more techniques first, then name', () => {
    const data = inputs({
      positions: [position('z', 'Zulu'), position('y', 'Yankee'), position('x', 'Xray')],
      techniques: [
        technique('z1', 'z', 'Z1'),
        technique('y1', 'y', 'Y1'),
        technique('x1', 'x', 'X1'),
        technique('x2', 'x', 'X2'), // new: counts toward total, not the mean
      ],
      srsStates: [reviewed('z1', 4), reviewed('y1', 4), reviewed('x1', 4)],
    });
    expect(fadingAreas(data, nowIso).areas.map((a) => a.name)).toEqual(['Xray', 'Yankee', 'Zulu']);
  });

  it('the mean runs over REVIEWED techniques only; due/total count every alive technique', () => {
    const data = inputs({
      positions: [position('p', 'Half Guard Top')],
      techniques: [
        technique('r', 'p', 'Reviewed'),
        technique('n1', 'p', 'New 1'),
        technique('n2', 'p', 'New 2'),
        technique('gone', 'p', 'Gone', { deleted_at: nowIso }),
      ],
      srsStates: [reviewed('r', 5), srs('n1')],
    });
    const [area] = fadingAreas(data, nowIso).areas;
    expect(area?.meanR).toBeCloseTo(0.9 ** 5, 10); // the new cards (r = 1) do not mask it
    expect(area?.reviewedCount).toBe(1);
    expect(area?.totalCount).toBe(3);
    expect(area?.dueCount).toBe(3);
  });

  it('skips deleted positions and their techniques', () => {
    const data = inputs({
      positions: [position('p', 'Mount', { deleted_at: nowIso })],
      techniques: [technique('t', 'p', 'T')],
      srsStates: [reviewed('t', 9)],
    });
    expect(fadingAreas(data, nowIso)).toEqual({ areas: [], evaluated: 0 });
  });

  it('rescue hrefs: due → position queue; none due → capped review-ahead; never mix=1', () => {
    const data = inputs({
      positions: [position('half guard/top', 'Half Guard Top'), position('b', 'Back')],
      techniques: [technique('due', 'half guard/top', 'Due'), technique('ahead', 'b', 'Ahead')],
      srsStates: [
        reviewed('due', 6),
        // Legacy-shaped row: faded, yet next_review is still ahead → nothing due.
        srs('ahead', {
          repetitions: 2,
          interval_days: 1,
          last_review: new Date(nowMs - 6 * DAY_MS).toISOString(),
          next_review: '2099-01-01T00:00:00.000Z',
        }),
      ],
    });
    const byId = new Map(fadingAreas(data, nowIso).areas.map((a) => [a.positionId, a]));
    expect(byId.get('half guard/top')?.rescueHref).toBe('/review?position=half%20guard%2Ftop');
    expect(byId.get('b')?.dueCount).toBe(0);
    expect(byId.get('b')?.rescueHref).toBe('/review?position=b&all=1&cap=6');
    for (const a of byId.values()) expect(a.rescueHref).not.toContain('mix=');
  });
});

// ─── Phase 3: yesterday's captures (spec §2.7) ───────────────────────────────

describe('isMorning', () => {
  it('is before 12:00 local', () => {
    expect(isMorning(new Date(2026, 6, 8, 0, 0))).toBe(true);
    expect(isMorning(new Date(2026, 6, 8, 11, 59))).toBe(true);
    expect(isMorning(new Date(2026, 6, 8, 12, 0))).toBe(false);
    expect(isMorning(new Date(2026, 6, 8, 23, 0))).toBe(false);
  });
});

describe('yesterdaysCaptures', () => {
  const morning = new Date(2026, 6, 8, 9, 0);
  const yesterdayAt = (h: number, m = 0) => new Date(2026, 6, 7, h, m).toISOString();
  const positions = [position('hg', 'Half Guard'), position('dead', 'Gone', { deleted_at: T0 })];

  it('afternoon → null even with captures', () => {
    const inbox = [inboxItem('01A', 'knee cut idea', yesterdayAt(21))];
    expect(yesterdaysCaptures(inbox, [], positions, new Date(2026, 6, 8, 12, 0))).toBeNull();
  });

  it('morning without anything from yesterday → null', () => {
    const inbox = [
      inboxItem('01T', 'today', new Date(2026, 6, 8, 0, 30).toISOString()),
      inboxItem('01O', 'older', new Date(2026, 6, 6, 21, 0).toISOString()),
    ];
    expect(yesterdaysCaptures(inbox, [], positions, morning)).toBeNull();
  });

  it('lists yesterday’s inbox items (newest first; discarded/deleted excluded, merged included)', () => {
    const inbox = [
      inboxItem('01A', 'early note', yesterdayAt(0, 0)),
      inboxItem('01B', 'late note', yesterdayAt(23, 59), { status: 'merged' }),
      inboxItem('01C', 'proposed note', yesterdayAt(12), { status: 'proposed' }),
      inboxItem('01D', 'nope', yesterdayAt(13), { status: 'discarded' }),
      inboxItem('01E', 'deleted', yesterdayAt(14), { deleted_at: yesterdayAt(15) }),
    ];
    const y = yesterdaysCaptures(inbox, [], positions, morning);
    expect(y?.items.map((i) => i.id)).toEqual(['01B', '01C', '01A']);
    expect(y?.items.every((i) => i.kind === 'inbox')).toBe(true);
    expect(y?.count).toBe(3);
    expect(y?.inboxHref).toBe('/inbox');
    expect(y?.reviewHref).toBeNull();
  });

  it('titles are the first non-blank line, cut to 80 characters', () => {
    const long = 'x'.repeat(120);
    const inbox = [
      inboxItem('01A', '\n  Knee   cut  from HQ \n- when they frame', yesterdayAt(20)),
      inboxItem('01B', long, yesterdayAt(19)),
      inboxItem('01C', '   \n  ', yesterdayAt(18)),
    ];
    const titles = yesterdaysCaptures(inbox, [], positions, morning)?.items.map((i) => i.title);
    expect(titles?.[0]).toBe('Knee cut from HQ');
    expect(titles?.[1]).toHaveLength(80);
    expect(titles?.[1]?.endsWith('…')).toBe(true);
    expect(titles?.[2]).toBe('(empty note)');
  });

  it('a title cut across an emoji never keeps half of it (B3 review round 3)', () => {
    const belt = String.fromCodePoint(0x1f94b); // two UTF-16 units
    const inbox = [inboxItem('01D', `${'x'.repeat(78)}${belt} grip`, yesterdayAt(20))];
    const title = yesterdaysCaptures(inbox, [], positions, morning)?.items[0]?.title ?? '';
    expect(title).toBe(`${'x'.repeat(78)}…`);
    expect(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/u.test(title)).toBe(false);
  });

  it('adds alive techniques created yesterday, by name, with a repeated ids= review href', () => {
    const techniques = [
      technique('knee_cut', 'hg', 'Knee Cut', { created_at: yesterdayAt(22) }),
      technique('a&b', 'hg', 'Arm Drag', { created_at: yesterdayAt(21) }),
      technique('old', 'hg', 'Old', { created_at: new Date(2026, 6, 6, 22).toISOString() }),
      technique('tomb', 'hg', 'Tomb', { created_at: yesterdayAt(20), deleted_at: T0 }),
      technique('orphan', 'dead', 'Orphan', { created_at: yesterdayAt(20) }),
    ];
    const inbox = [inboxItem('01A', 'the note', yesterdayAt(21))];
    const y = yesterdaysCaptures(inbox, techniques, positions, morning);
    expect(y?.items).toEqual([
      { kind: 'inbox', id: '01A', title: 'the note' },
      { kind: 'technique', id: 'a&b', title: 'Arm Drag' },
      { kind: 'technique', id: 'knee_cut', title: 'Knee Cut' },
    ]);
    expect(y?.count).toBe(3);
    expect(y?.reviewHref).toBe('/review?ids=a%26b&ids=knee_cut');
    expect(y?.inboxHref).toBe('/inbox');
  });

  it('techniques only → no inbox href', () => {
    const techniques = [technique('t', 'hg', 'T', { created_at: yesterdayAt(22) })];
    const y = yesterdaysCaptures([], techniques, positions, morning);
    expect(y?.reviewHref).toBe('/review?ids=t');
    expect(y?.inboxHref).toBeNull();
  });

  it('yesterday is a local-calendar step back (month boundary)', () => {
    const inbox = [inboxItem('01A', 'end of month', new Date(2026, 6, 31, 21).toISOString())];
    expect(yesterdaysCaptures(inbox, [], positions, new Date(2026, 7, 1, 7))?.count).toBe(1);
  });
});

// ─── Phase 3: countDue + buildTodayModel's new fields ───────────────────────

describe('countDue', () => {
  it('is the deck-wide SM-2 due count (a score): alive techniques only, new = due', () => {
    const now = '2026-07-08T12:00:00.000Z';
    const data = inputs({
      positions: [position('p', 'Mount'), position('dead', 'Gone', { deleted_at: T0 })],
      techniques: [
        technique('new', 'p', 'New'),
        technique('due', 'p', 'Due'),
        technique('later', 'p', 'Later'),
        technique('tomb', 'p', 'Tomb', { deleted_at: T0 }),
        technique('orphan', 'dead', 'Orphan'),
      ],
      srsStates: [
        srs('due', { next_review: '2026-07-01T00:00:00.000Z' }),
        srs('later', { next_review: '2099-01-01T00:00:00.000Z' }),
      ],
    });
    expect(countDue(data, now)).toBe(2);
    // The week's sign counts the weekly theme queue instead: with Mount the theme,
    // 'later' (not due) is queued too — it was not asked yet this week.
    const themed = { ...data, weeklyThemes: [themeRow('2026-07-06', ['p'])] };
    expect(buildTodayModel(themed, new Date(now)).queueCount).toBe(3);
    expect(buildTodayModel(data, new Date(now)).queueCount).toBe(0);
  });
});

describe('buildTodayModel — Phase 3 fields', () => {
  const morning = new Date(2026, 6, 8, 9, 0);
  const data = inputs({
    positions: [position('hg', 'Half Guard Bottom')],
    techniques: [
      technique('dogfight', 'hg', 'Dogfight', {
        priority: 1,
        trigger: 'they flatten me',
        created_at: new Date(2026, 6, 7, 22, 0).toISOString(),
      }),
    ],
    reviews: [review('r1', 'dogfight', new Date(2026, 6, 6, 19, 0).toISOString())],
    inbox: [inboxItem('01A', 'lockdown detail', new Date(2026, 6, 7, 21, 0).toISOString())],
    weeklyThemes: [themeRow('2026-07-06', ['hg'])],
  });

  it('adds week / weekLine / drill / fading / yesterday with the 3rd arg omitted', () => {
    const model = buildTodayModel(data, morning);
    expect(model.week.progress.target).toBe(DEFAULT_WEEKLY_TARGET);
    expect(model.week.progress.active).toBe(1); // Monday's review, this week
    expect(model.weekLine).toBe(weekLine(model.week));
    expect(model.weekLine).toBe('First week · 1 of 5 days so far');
    expect(model.drill?.techniqueId).toBe(model.suggestion?.technique.id);
    const asked = technique('dogfight', 'hg', 'Dogfight', {
      priority: 1,
      trigger: 'they flatten me',
    });
    expect(model.drill).toEqual(drillPlan(asked, 'Half Guard Bottom', true)); // new = due
    expect(model.fading).toEqual(fadingAreas(data, morning.toISOString(), 3, 0.9, new Set(['hg'])));
    expect(model.yesterday?.items.map((i) => i.kind)).toEqual(['inbox', 'technique']);
    expect(model.yesterday?.reviewHref).toBe('/review?ids=dogfight');
    expect(model).not.toHaveProperty('streak');
  });

  it("yesterday's captures outside the weekly theme are listed but not reviewable (the theme is the only review)", () => {
    const elsewhere = buildTodayModel(
      { ...data, weeklyThemes: [themeRow('2026-07-06', ['mount'])] },
      morning,
    );
    expect(elsewhere.yesterday?.items.map((i) => i.kind)).toEqual(['inbox', 'technique']);
    expect(elsewhere.yesterday?.reviewHref).toBeNull();
    expect(elsewhere.yesterday?.inboxHref).toBe('/inbox');
    // No theme ever chosen: nothing is reviewable yet either.
    expect(
      buildTodayModel({ ...data, weeklyThemes: [] }, morning).yesterday?.reviewHref,
    ).toBeNull();
  });

  it('the weekly target flows into the week line', () => {
    const model = buildTodayModel(data, morning, 1);
    expect(model.week.progress.target).toBe(1);
    expect(model.weekLine).toBe('1 week on track · 1 of 1 day this week');
  });

  it('no inbox input and afternoon → yesterday null; no techniques → drill null', () => {
    expect(
      buildTodayModel({ ...data, inbox: undefined }, new Date(2026, 6, 8, 15)).yesterday,
    ).toBeNull();
    const empty = buildTodayModel(inputs(), morning);
    expect(empty.drill).toBeNull();
    expect(empty.fading).toEqual({ areas: [], evaluated: 0 });
    expect(empty.yesterday).toBeNull();
  });
});
