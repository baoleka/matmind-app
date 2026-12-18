/**
 * shared/offmatStats.ts — Off the mat's progress over twelve weeks (SPEC §7):
 * the weekly summary, the indicator verdicts (none / start / ok / prog /
 * watch), the circuit, the regularity of the two 4×4 runs and the chart model.
 */
import { describe, expect, it } from 'vitest';
import {
  evaluateForce,
  evaluateIndicator,
  evaluateRegularity,
  INDICATORS,
  PROGRESS_WEEKS,
  progressModel,
  weekStats,
  type WeekStats,
} from '../src/shared/offmatStats';
import { foldOffmat } from '../src/shared/offmatWeek';
import { addDays } from '../src/shared/day';

const WEEK = '2026-10-26';
type Row = { scope: string; key: string; value: string };
const row = (scope: string, key: string, value: unknown): Row => ({
  scope,
  key,
  value: JSON.stringify(value),
});
const data = (...rows: Row[]) => foldOffmat(rows);
const rule = (id: string) => {
  const found = INDICATORS.find((r) => r.id === id);
  if (found === undefined) throw new Error(id);
  return found;
};
/** Stats with one indicator value per week (consecutive Mondays). */
function series(
  key: 'runPace' | 'hrRecovery' | 'hiitRounds' | 'afternoonWeight',
  values: number[],
) {
  return values.map((value, i): WeekStats => ({
    ...weekStats(data(), addDays(WEEK, 7 * i)),
    has: true,
    [key]: value,
  }));
}

describe('weekStats', () => {
  it('a week without data has nothing', () => {
    expect(weekStats(data(), WEEK)).toMatchObject({ has: false, completion: null, load: 0 });
  });

  it('a session ticked by mistake and unticked leaves no tracked week (max review run 2, offmat.ts:160)', () => {
    // The tick filed its default RPE; the untick clears only the tick. That
    // RPE, hidden with its scale, made the week "tracked" at 0 % done.
    const unticked = data(row(WEEK, 'done.run1', null), row(WEEK, 'rpe.run1', 8));
    expect(weekStats(unticked, WEEK)).toMatchObject({ has: false, completion: null });
    // A club session's RPE is its whole log: it still counts.
    expect(weekStats(data(row(WEEK, 'rpe.s1', 7)), WEEK).has).toBe(true);
    // Ticked, its RPE is part of the week as before.
    expect(weekStats(data(row(WEEK, 'done.run1', 1), row(WEEK, 'rpe.run1', 8)), WEEK).has).toBe(
      true,
    );
  });

  it('summarises a logged week', () => {
    const s = weekStats(
      data(
        row(WEEK, 'done.run1', 1),
        row(WEEK, 'dist.run1.0', 900),
        row(WEEK, 'dist.run1.1', 1000),
        row(WEEK, 'hr.run1.end', 176),
        row(WEEK, 'hr.run1.after', 141),
        row(WEEK, 'done.run2', 6),
        row(WEEK, 'hill.run2', true),
        row(WEEK, 'dist.run2.0', 700), // on a hill: out of the pace
        row(WEEK, 'hr.run2.end', 180),
        row(WEEK, 'hr.run2.after', 155),
        row(WEEK, 'hiit.rounds', 9), // HIIT not done: not counted
        row(WEEK, 'done.force1', 1),
        row(WEEK, 'force.force1.pushUp', 14),
        row(WEEK, 'force.force1.pull', 5),
        row(WEEK, 'force.force2.pushUp', 30), // circuit #2 not done: not counted
        row(WEEK, 'weight.afternoon', 81.5),
        row(WEEK, 'rpe.s1', 5),
      ),
      WEEK,
    );
    expect(s).toMatchObject({
      has: true,
      requiredDone: 3,
      required: 5,
      completion: 0.6,
      runPace: 950,
      hrRecovery: (35 + 25) / 2,
      hiitRounds: null,
      force: { pushUp: 14, pull_pullup: 5 },
      afternoonWeight: 81.5,
      runsRequired: 2,
      runsDone: true,
      clubRated: 1,
    });
    expect(s.load).toBe(5 * 120 + 8 * 35 + 8 * 35 + 7 * 20);
  });
});

describe('indicators', () => {
  it('no data: none; fewer than 3 weeks: start', () => {
    expect(evaluateIndicator(rule('runPace'), []).status).toBe('none');
    expect(evaluateIndicator(rule('runPace'), series('runPace', [900, 950])).status).toBe('start');
  });

  it('4×4 pace: +5 % reached / improving / to watch (last 2 weeks vs first 2)', () => {
    const ok = evaluateIndicator(rule('runPace'), series('runPace', [900, 900, 950, 950]));
    expect([ok.status, ok.change]).toEqual(['ok', 50 / 900]);
    expect(evaluateIndicator(rule('runPace'), series('runPace', [900, 900, 910, 920])).status).toBe(
      'prog',
    );
    expect(evaluateIndicator(rule('runPace'), series('runPace', [900, 900, 880])).status).toBe(
      'watch',
    );
  });

  it('heart-rate recovery: rising is progress', () => {
    expect(evaluateIndicator(rule('hrRecovery'), series('hrRecovery', [25, 27, 30])).status).toBe(
      'prog',
    );
    expect(evaluateIndicator(rule('hrRecovery'), series('hrRecovery', [30, 30, 30])).status).toBe(
      'watch',
    );
  });

  it('HIIT: 10 rounds is the target, even in the first week', () => {
    expect(evaluateIndicator(rule('hiitRounds'), series('hiitRounds', [10])).status).toBe('ok');
    expect(evaluateIndicator(rule('hiitRounds'), series('hiitRounds', [8, 8, 9])).status).toBe(
      'prog',
    );
  });

  it('afternoon weight: stable within ±0.5 kg over the last 4 weeks', () => {
    expect(
      evaluateIndicator(rule('afternoonWeight'), series('afternoonWeight', [81.3])).status,
    ).toBe('start');
    const ok = evaluateIndicator(
      rule('afternoonWeight'),
      series('afternoonWeight', [84.3, 81.5, 81.9, 81.7, 81.3]),
    );
    expect([ok.status, ok.spread]).toEqual(['ok', expect.closeTo(0.3, 10) as unknown]);
    expect(
      evaluateIndicator(rule('afternoonWeight'), series('afternoonWeight', [81.3, 82.8])).status,
    ).toBe('watch');
  });
});

describe('the circuit and the regularity of the two runs', () => {
  const forceWeek = (pushUp: number, plank?: number): WeekStats => ({
    ...weekStats(data(), WEEK),
    has: true,
    force: plank === undefined ? { pushUp } : { pushUp, sidePlank: plank },
  });

  it('first and last best round per exercise; a verdict from 3 weeks on', () => {
    expect(evaluateForce([]).status).toBe('none');
    const two = evaluateForce([forceWeek(12), forceWeek(14)]);
    expect([two.status, two.rows]).toEqual([
      'start',
      [{ key: 'pushUp', first: 12, last: 14, weeks: 2 }],
    ]);
    expect(evaluateForce([forceWeek(12, 40), forceWeek(14, 40), forceWeek(15, 35)]).status).toBe(
      'watch', // one up, one down: not more up than down
    );
    expect(evaluateForce([forceWeek(12, 40), forceWeek(14, 45), forceWeek(15, 45)]).status).toBe(
      'prog',
    );
  });

  it('rows follow the planner: circuit order, a variant where it first appears (review 2)', () => {
    const rows = evaluateForce([
      forceWeek(12),
      { ...forceWeek(12), force: { pull_row: 8 } },
      { ...forceWeek(12), force: { pull_row: 10, pull_pullup: 3, neckBridge: 30 } },
    ]).rows.map((r) => r.key);
    expect(rows).toEqual(['neckBridge', 'pushUp', 'pull_row', 'pull_pullup']);
  });

  it('both runs done in each of the last 4 weeks where both were required', () => {
    const week = (runsDone: boolean, runsRequired = 2): WeekStats => ({
      ...weekStats(data(), WEEK),
      has: true,
      runsRequired,
      runsDone,
    });
    expect(evaluateRegularity([]).status).toBe('none');
    expect(evaluateRegularity([week(true)]).status).toBe('start');
    expect(
      evaluateRegularity([week(false), week(true), week(true), week(true), week(true)]),
    ).toEqual({ status: 'ok', weeks: 4, ok: 4 });
    expect(evaluateRegularity([week(true), week(false), week(true, 1)])).toEqual({
      status: 'watch',
      weeks: 2,
      ok: 1,
    });
  });
});

describe('progressModel', () => {
  it('twelve weeks ending this one; tiles, the 4-week load mean and the >30 % flags', () => {
    const club = (monday: string, rpe: number) => row(monday, 'rpe.s1', rpe); // × 120 min
    const d = data(
      club(addDays(WEEK, -21), 5), // 600
      club(addDays(WEEK, -14), 5), // 600
      club(addDays(WEEK, -7), 5), // 600
      club(WEEK, 9), // 1080: +80 %
    );
    const m = progressModel(d, WEEK);
    expect(m.mondays).toHaveLength(PROGRESS_WEEKS);
    expect(m.mondays[PROGRESS_WEEKS - 1]).toBe(WEEK);
    expect(m.mondays[0]).toBe(addDays(WEEK, -77));
    expect(m.tracked).toBe(4);
    expect(m.completion).toBe(0); // club ratings only: nothing off the mat done
    expect(m.meanLoad).toBe((600 * 3 + 1080) / 4);
    expect(m.loadMean.slice(-4)).toEqual([null, null, 600, 600]);
    expect(m.loadFlag.slice(-4)).toEqual([false, false, false, true]);
    expect(m.indicators.map((i) => i.id)).toEqual([
      'runPace',
      'hrRecovery',
      'hiitRounds',
      'afternoonWeight',
    ]);
    expect(m.regularity.status).toBe('watch');
  });

  it('an empty history: nothing tracked, every indicator without data', () => {
    const m = progressModel(data(), WEEK);
    expect([m.tracked, m.completion, m.meanLoad]).toEqual([0, null, null]);
    expect(m.indicators.every((i) => i.status === 'none')).toBe(true);
  });
});
