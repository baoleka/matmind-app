/**
 * shared/offmatWeek.ts — THE week rules of Off the mat (SPEC §7), ported from
 * the "Semainier JJB" planner: the fold, where sessions land around the club
 * slots, competition phases and doses, essentials, belt, strip, load, alerts
 * and Today's card. Reference cases come from the planner's own behaviour.
 */
import { describe, expect, it } from 'vitest';
import { compScope, PROFILE_BELTS } from '../src/shared/offmatEntry';
import {
  beltTapes,
  CLUB_DEFAULT,
  cyclicDistance,
  doseOf,
  essentials,
  foldOffmat,
  governingCompetition,
  hrRecovery,
  hrZone,
  lastForce,
  LOAD_ALERT_RATIO,
  loadAlert,
  logTarget,
  nextSession,
  offPlacement,
  phaseOf,
  plannedSession,
  runStartAfterClub,
  sessionMinutes,
  slotMinutes,
  todayOffmat,
  weekCompetitions,
  weekContext,
  weekDoseFor,
  weekdayOf,
  weekLoad,
  weekPhases,
  weekStrip,
  weeksSinceLight,
  type OffmatProfile,
} from '../src/shared/offmatWeek';

const WEEK = '2026-10-26'; // Monday of ISO week 44
const COMP = compScope('01JBQ8Z9K3M4N5P6Q7R8S9T0VW');
const COMP2 = compScope('01JBQ8Z9K3M4N5P6Q7R8S9T0VX');

type Row = { scope: string; key: string; value: string };
const row = (scope: string, key: string, value: unknown): Row => ({
  scope,
  key,
  value: JSON.stringify(value),
});
const data = (...rows: Row[]) => foldOffmat(rows);
const profile = (club: OffmatProfile['club'], spar: OffmatProfile['spar']): OffmatProfile => ({
  club,
  spar,
  fcmax: null,
  gi: null,
  belt: null,
});

describe('foldOffmat', () => {
  it('starts from the owner’s club schedule and no logs', () => {
    const d = data();
    expect(d.profile).toEqual({
      club: CLUB_DEFAULT,
      spar: 's4',
      fcmax: null,
      gi: null,
      belt: null,
    });
    expect(d.weeks.size).toBe(0);
    expect(d.comps).toEqual([]);
  });

  it('the belt picked reaches the profile and Today’s card; one it does not know is skipped', () => {
    for (const belt of PROFILE_BELTS) {
      const d = data(row('profile', 'belt', belt));
      expect(d.profile.belt).toBe(belt);
      expect(todayOffmat(d, WEEK).belt).toBe(belt);
    }
    // Never picked, cleared, or from a newer version: no belt, not a wrong one.
    for (const rows of [
      [],
      [row('profile', 'belt', null)],
      [row('profile', 'belt', 'coral')],
    ] as const) {
      expect(data(...rows).profile.belt).toBeNull();
      expect(todayOffmat(data(...rows), WEEK).belt).toBeNull();
    }
  });

  it('reads every input of a week, holes in distances included', () => {
    const d = data(
      row(WEEK, 'done.run1', 1),
      row(WEEK, 'rpe.run1', 8),
      row(WEEK, 'rpe.s2', 6),
      row(WEEK, 'dist.run1.0', 950),
      row(WEEK, 'dist.run1.2', 900),
      row(WEEK, 'hill.run2', true),
      row(WEEK, 'hr.run1.end', 176),
      row(WEEK, 'hr.run1.after', 141),
      row(WEEK, 'hiit.rounds', 9),
      row(WEEK, 'force.force2.pushUp', 18),
      row(WEEK, 'force.force2.pullVariant', 'row'),
      row(WEEK, 'weight.afternoon', 81.5),
      row(WEEK, 'deload', true),
      row(WEEK, 'notes', 'Felt sharp'),
    );
    const log = d.weeks.get(WEEK);
    expect(log?.done).toEqual({ run1: 1 });
    expect(log?.rpe).toEqual({ run1: 8, s2: 6 });
    expect(log?.dist.run1).toEqual([950, null, 900]);
    expect(log?.hill).toEqual({ run1: false, run2: true });
    expect(log?.hr.run1).toEqual({ end: 176, after: 141 });
    expect(log?.hiit).toEqual({ rounds: 9, blocks: null });
    expect(log?.force.force2).toEqual({ reps: { pushUp: 18 }, pullVariant: 'row' });
    expect(log?.weight).toEqual({ fasted: null, afternoon: 81.5 });
    expect(log?.deload).toBe(true);
    expect(log?.notes).toBe('Felt sharp');
  });

  it('is tolerant: unknown, invalid and cleared rows read as unset', () => {
    const d = data(
      { scope: WEEK, key: 'rpe.s9', value: '5' },
      { scope: WEEK, key: 'rpe.s1', value: '42' },
      { scope: WEEK, key: 'rpe.s2', value: '{' },
      { scope: WEEK, key: 'notes', value: 'null' },
      { scope: 'someday', key: 'notes', value: '"x"' },
    );
    // No row of the week holds a value, so the week has no log at all.
    expect(d.weeks.has(WEEK)).toBe(false);
    expect(d.weeks.size).toBe(0);
    const one = data({ scope: WEEK, key: 'rpe.s9', value: '5' }, row(WEEK, 'rpe.s1', 4));
    expect(one.weeks.get(WEEK)?.rpe).toEqual({ s1: 4 });
  });

  it('reads the profile field by field over the defaults', () => {
    const d = data(
      row('profile', 'club.s3.day', 4),
      row('profile', 'club.s3.start', '06:30'),
      row('profile', 'spar', 's1'),
      row('profile', 'fcmax', 192),
      row('profile', 'gi', 1.6),
    );
    expect(d.profile.club.find((s) => s.id === 's3')).toEqual({
      id: 's3',
      day: 4,
      start: '06:30',
      end: '08:00',
    });
    expect(d.profile).toMatchObject({ spar: 's1', fcmax: 192, gi: 1.6 });
  });

  it('reads competitions by creation order, a half-synced one with defaults', () => {
    const d = data(
      row(COMP2, 'name', 'Later one'),
      row(COMP, 'name', 'Autumn Open'),
      row(COMP, 'date', '2026-11-21'),
      row(COMP, 'type', 'fj-open'),
      row(COMP, 'check.p1', true),
      row(COMP, 'plan.entry', 'Pull guard'),
      row(COMP, 'state', 'archived'),
      row(COMP, 'result', 'Bronze'),
    );
    expect(d.comps.map((c) => c.id)).toEqual([
      '01JBQ8Z9K3M4N5P6Q7R8S9T0VW',
      '01JBQ8Z9K3M4N5P6Q7R8S9T0VX',
    ]);
    const [first, second] = d.comps;
    expect(first).toMatchObject({
      name: 'Autumn Open',
      date: '2026-11-21',
      type: 'fj-open',
      state: 'archived',
      plan: { entry: 'Pull guard' },
      result: 'Bronze',
    });
    expect([...(first?.checks ?? [])]).toEqual(['p1']);
    expect(second).toMatchObject({ date: null, type: 'ibjjf-gi', state: 'active' });
  });
});

describe('helpers', () => {
  it('slot minutes cross midnight and stay within 15–360', () => {
    expect(slotMinutes({ start: '19:00', end: '21:00' })).toBe(120);
    expect(slotMinutes({ start: '12:00', end: '13:30' })).toBe(90);
    expect(slotMinutes({ start: '23:00', end: '00:30' })).toBe(90);
    expect(slotMinutes({ start: '10:00', end: '10:05' })).toBe(15);
    expect(slotMinutes({ start: '06:00', end: '20:00' })).toBe(360);
  });

  it('cyclic distance, weekday of a day key', () => {
    expect(cyclicDistance(1, 6)).toBe(2);
    expect(cyclicDistance(0, 3)).toBe(3);
    expect(cyclicDistance(6, 0)).toBe(1);
    expect(weekdayOf('2026-10-26')).toBe(0);
    expect(weekdayOf('2026-11-01')).toBe(6);
  });

  it('the 4×4 zone and the 1-minute heart-rate recovery', () => {
    expect(hrZone({ ...data().profile, fcmax: 186 })).toEqual({ low: 158, high: 177 });
    expect(hrZone(data().profile)).toBeNull();
    const log = data(row(WEEK, 'hr.run1.end', 176), row(WEEK, 'hr.run1.after', 141)).weeks.get(
      WEEK,
    );
    expect(log && hrRecovery(log, 'run1')).toBe(35);
    expect(log && hrRecovery(log, 'run2')).toBeNull();
  });
});

describe('offPlacement — where the sessions land', () => {
  it('the owner’s schedule: 4×4 + circuit Tue and Sun, HIIT Thu after the 1-hour session', () => {
    const p = offPlacement(data().profile);
    expect(p.day).toEqual({ run1: 1, run2: 6, hiit: 3, force1: 1, force2: 6 });
    expect(p.sameDayAsClub).toEqual({
      run1: false,
      run2: false,
      hiit: true,
      force1: false,
      force2: false,
    });
    expect(p.shortest.id).toBe('s3');
    expect(p.spar).toMatchObject({ id: 's4', day: 5 });
    expect(p.club.map((c) => [c.id, c.n, c.minutes])).toEqual([
      ['s1', 1, 120],
      ['s2', 2, 120],
      ['s3', 3, 60],
      ['s4', 4, 90],
    ]);
  });

  it('never the eve of the sparring day; the free pair furthest apart wins', () => {
    const p = offPlacement(
      profile(
        [
          { id: 's1', day: 0, start: '19:00', end: '21:00' },
          { id: 's2', day: 1, start: '19:00', end: '21:00' },
          { id: 's3', day: 2, start: '19:00', end: '21:00' },
          { id: 's4', day: 5, start: '12:00', end: '13:30' },
        ],
        's4',
      ),
    );
    expect([p.day.run1, p.day.run2]).toEqual([3, 6]); // Thu and Sun; Fri is the eve
    expect(p.day.hiit).toBe(5); // the 90-minute Saturday is the shortest
  });

  it('the eve of sparring may itself be a club day: it is still no run day', () => {
    const p = offPlacement(
      profile(
        [
          { id: 's1', day: 0, start: '07:00', end: '08:00' },
          { id: 's2', day: 2, start: '19:00', end: '21:00' },
          { id: 's3', day: 4, start: '19:00', end: '21:00' },
          { id: 's4', day: 5, start: '12:00', end: '13:30' },
        ],
        's4',
      ),
    );
    expect([p.day.run1, p.day.run2]).toEqual([3, 6]);
    expect(p.day.hiit).toBe(0);
  });

  it('two slots on one day leave more free days', () => {
    const p = offPlacement(
      profile(
        [
          { id: 's1', day: 0, start: '07:00', end: '08:00' },
          { id: 's2', day: 0, start: '19:00', end: '21:00' },
          { id: 's3', day: 2, start: '19:00', end: '21:00' },
          { id: 's4', day: 5, start: '12:00', end: '13:30' },
        ],
        's4',
      ),
    );
    // Club Mon (twice), Wed, Sat; Fri is the eve: free Tue, Thu, Sun → Thu and Sun.
    expect([p.day.run1, p.day.run2]).toEqual([3, 6]);
    expect(p.club.map((c) => [c.id, c.n])).toEqual([
      ['s1', 1],
      ['s2', 2],
      ['s3', 3],
      ['s4', 4],
    ]);
  });

  it('a 6 h gap after club: a morning session leaves the afternoon, an evening one the day', () => {
    const p = offPlacement(data().profile);
    expect(runStartAfterClub(p, 3)).toBe(14 * 60); // after Thursday 7–8
    expect(runStartAfterClub(p, 0)).toBeNull(); // after Monday 19–21: past 22:00
    expect(runStartAfterClub(p, 1)).toBeNull(); // no club on Tuesday
  });

  it('with fewer than two free days it falls back to morning-only club days, then any day', () => {
    // Only reachable with more slots than the profile holds: the rule still answers.
    const club: OffmatProfile['club'] = [0, 1, 2, 3, 5, 6].map((day, i) => ({
      id: (['s1', 's2', 's3', 's4', 's4', 's4'] as const)[i] ?? 's1',
      day,
      start: day === 1 ? '07:00' : '19:00',
      end: day === 1 ? '08:00' : '21:00',
    }));
    const p = offPlacement({ club, spar: 's4', fcmax: null, gi: null, belt: null });
    expect([p.day.run1, p.day.run2]).toEqual([1, 4]); // Fri is the eve of Sat; Tue is morning-only
  });
});

describe('phases and doses', () => {
  it('phaseOf boundaries D-22 … D+8', () => {
    const cases: [number | null, string][] = [
      [null, 'normal'],
      [22, 'normal'],
      [21, 'prep'],
      [15, 'prep'],
      [14, 'build'],
      [8, 'build'],
      [7, 'taper'],
      [2, 'taper'],
      [1, 'eve'],
      [0, 'day'],
      [-1, 'recovery'],
      [-7, 'recovery'],
      [-8, 'normal'],
    ];
    for (const [jx, phase] of cases) expect(phaseOf(jx), String(jx)).toBe(phase);
  });

  it('doses and minutes: 4×4 35/28, HIIT 15/6, circuit 20/13', () => {
    expect(sessionMinutes('run', doseOf('on'))).toBe(35);
    expect(sessionMinutes('run', doseOf('light'))).toBe(28);
    expect(sessionMinutes('hiit', doseOf('on'))).toBe(15);
    expect(sessionMinutes('hiit', doseOf('short'))).toBe(6);
    expect(sessionMinutes('force', doseOf('on'))).toBe(20);
    expect(sessionMinutes('force', doseOf('light'))).toBe(13);
    expect(doseOf('off')).toEqual(doseOf('on'));
  });

  it('a competition on Sat 2026-12-05 shapes its week: taper, eve, D-Day, recovery', () => {
    const d = data(row(COMP, 'date', '2026-12-05'));
    const ctx = weekContext(d, '2026-11-30');
    expect(ctx.phases).toEqual(['taper', 'eve', 'day', 'recovery']);
    const s = (id: 'run1' | 'run2' | 'hiit' | 'force1' | 'force2') => plannedSession(ctx, id);
    expect([s('run1').status, s('run1').reason, s('run1').daysToComp]).toEqual([
      'off',
      'taperNoRun',
      4,
    ]);
    expect([s('force1').status, s('force1').reason]).toEqual(['short', 'taperOptional']);
    expect([s('hiit').status, s('hiit').dose.blocks, s('hiit').minutes]).toEqual(['short', 1, 6]);
    expect([s('run2').status, s('run2').reason, s('run2').dose.rounds, s('run2').minutes]).toEqual([
      'light',
      'recovery',
      3,
      28,
    ]);
    expect([s('force2').status, s('force2').dose.tours]).toEqual(['light', 2]);
    expect(essentials(ctx).map((e) => [e.id, e.total, e.light, e.tours])).toEqual([
      ['run', 1, true, 0],
      ['force', 1, false, 2],
      ['weighIn', 1, false, 0],
      ['measures', 1, false, 0],
    ]);
  });

  it('archiving the day after keeps the recovery week light (the planner’s bug, fixed)', () => {
    const archived = data(row(COMP, 'date', '2026-12-05'), row(COMP, 'state', 'archived'));
    expect(plannedSession(weekContext(archived, '2026-11-30'), 'run2').status).toBe('light');
    const deleted = data(row(COMP, 'date', '2026-12-05'), row(COMP, 'state', 'deleted'));
    expect(plannedSession(weekContext(deleted, '2026-11-30'), 'run2').status).toBe('on');
    expect(weekPhases(deleted, '2026-11-30')).toEqual([]);
  });

  it('the nearest competition ahead governs; else the latest behind', () => {
    const d = data(row(COMP, 'date', '2026-11-21'), row(COMP2, 'date', '2026-11-28'));
    expect(governingCompetition(d, '2026-11-20')?.comp.scope).toBe(COMP); // D-1 vs D-8
    expect(governingCompetition(d, '2026-11-22')?.comp.scope).toBe(COMP2); // D-6 ahead wins over D+1
    expect(governingCompetition(d, '2026-12-03')).toMatchObject({
      daysToComp: -5,
      phase: 'recovery',
    });
    expect(governingCompetition(d, '2026-12-10')).toBeNull();
  });

  it('the next competition never wipes out the recovery week of the one just past (review 2)', () => {
    const A = row(COMP, 'date', '2026-11-21');
    const archived = row(COMP, 'state', 'archived');
    for (const next of ['2026-12-05', '2026-12-12']) {
      const d = data(A, archived, row(COMP2, 'date', next));
      const ctx = weekContext(d, '2026-11-23'); // the week after A
      expect(ctx.phases[0], next).toBe('recovery');
      expect([plannedSession(ctx, 'run1').status, plannedSession(ctx, 'run1').dose.rounds]).toEqual(
        ['light', 3],
      );
      expect(plannedSession(ctx, 'hiit').dose.blocks).toBe(1);
    }
    // …but a taper ahead still outranks a recovery behind: no 4×4 before the next one.
    const close = data(A, archived, row(COMP2, 'date', '2026-11-28'));
    expect(governingCompetition(close, '2026-11-24')).toMatchObject({ phase: 'taper' });
  });

  it('two competitions behind: the latest governs its recovery', () => {
    const d = data(row(COMP, 'date', '2026-11-21'), row(COMP2, 'date', '2026-11-22'));
    expect(governingCompetition(d, '2026-11-25')).toMatchObject({
      comp: { scope: COMP2 },
      daysToComp: -3,
    });
  });

  it('an archived competition counts like any other: dated ahead, it tapers the week (review 3)', () => {
    // A postponement synced over an archive: the plan follows the date, whole.
    const d = data(row(COMP, 'date', '2026-12-05'), row(COMP, 'state', 'archived'));
    expect(weekPhases(d, '2026-11-30')).toEqual(['taper', 'eve', 'day', 'recovery']);
    expect(plannedSession(weekContext(d, '2026-11-30'), 'run1').status).toBe('off');
  });

  it('weekCompetitions: each competition governing a day of the week, with its phases (review 3)', () => {
    const d = data(
      row(COMP, 'date', '2026-10-24'),
      row(COMP, 'state', 'archived'),
      row(COMP2, 'date', '2026-11-03'),
    );
    expect(weekCompetitions(d, '2026-10-26').map((w) => [w.comp.scope, w.phases])).toEqual([
      [COMP, ['recovery']],
      [COMP2, ['taper']],
    ]);
    expect(weekCompetitions(d, '2026-11-02').map((w) => [w.comp.scope, w.phases])).toEqual([
      [COMP2, ['eve', 'day', 'recovery']],
    ]);
    expect(weekCompetitions(d, '2026-11-16')).toEqual([]);
  });

  it('weekCompetitions also lists one governing no day whose D-2, D-1 or D-Day is in the week (review 4)', () => {
    // The same day, COMP created first: COMP2 never governs, yet the week answers to it.
    const d = data(row(COMP, 'date', '2026-11-14'), row(COMP2, 'date', '2026-11-14'));
    expect(weekCompetitions(d, '2026-11-09').map((w) => [w.comp.scope, w.phases])).toEqual([
      [COMP, ['taper', 'eve', 'day', 'recovery']],
      [COMP2, []],
    ]);
    expect(weekCompetitions(d, '2026-11-02').map((w) => w.comp.scope)).toEqual([COMP]);
  });

  it('an invalid day reads as a normal day, never a recovery one', () => {
    expect(phaseOf(Number.NaN)).toBe('normal');
  });

  it('a lighter week: everything light (3 intervals, 1 block, 2 rounds)', () => {
    const ctx = weekContext(data(row(WEEK, 'deload', true)), WEEK);
    expect(ctx.sessions.map((s) => s.status)).toEqual([
      'light',
      'light',
      'light',
      'light',
      'light',
    ]);
    expect(plannedSession(ctx, 'hiit').dose.blocks).toBe(1);
  });
});

describe('the week', () => {
  const full = data(
    row(WEEK, 'done.run1', 1),
    row(WEEK, 'done.force1', 1),
    row(WEEK, 'done.hiit', 4), // done Friday, planned Thursday
    row(WEEK, 'dist.run1.0', 950),
    row(WEEK, 'hr.run1.end', 176),
    row(WEEK, 'hr.run1.after', 141),
    row(WEEK, 'weight.fasted', 80.2),
    row(WEEK, 'weight.afternoon', 81.5),
  );

  it('essentials: pillars, weigh-in and the 4×4 measures', () => {
    const items = essentials(weekContext(full, WEEK));
    expect(items.map((e) => [e.id, e.done, e.doneCount, e.total])).toEqual([
      ['run', false, 1, 2],
      ['hiit', true, 1, 1],
      ['force', false, 1, 2],
      ['weighIn', true, 1, 1],
      ['measures', true, 1, 1],
    ]);
  });

  it('measures need a distance on every done run and both heart rates on one', () => {
    const noHr = data(row(WEEK, 'done.run1', 1), row(WEEK, 'dist.run1.0', 950));
    expect(essentials(weekContext(noHr, WEEK)).find((e) => e.id === 'measures')?.done).toBe(false);
  });

  it('the belt: one stripe per pillar, the circuits in part', () => {
    expect(beltTapes(weekContext(full, WEEK))).toEqual(['done', 'empty', 'done', 'part']);
    expect(beltTapes(weekContext(data(), WEEK))).toEqual(['empty', 'empty', 'empty', 'empty']);
    const taper = data(row(COMP, 'date', '2026-12-05'));
    expect(beltTapes(weekContext(taper, '2026-11-30'))).toEqual(['off', 'empty', 'empty', 'empty']);
  });

  it('the strip: club starts, planned tags, done tags on the day they were done', () => {
    const strip = weekStrip(full, weekContext(full, WEEK));
    expect(strip.map((d) => d.club.map((c) => c.start))).toEqual([
      ['19:00'],
      [],
      ['19:00'],
      ['07:00'],
      [],
      ['12:00'],
      [],
    ]);
    expect(strip[1]?.tags).toEqual([
      { session: 'run1', kind: 'run', state: 'done' },
      { session: 'force1', kind: 'force', state: 'done' },
    ]);
    expect(strip[3]?.tags).toEqual([]); // the HIIT was done Friday instead
    expect(strip[4]?.tags).toEqual([{ session: 'hiit', kind: 'hiit', state: 'done' }]);
    expect(strip[6]?.tags.map((t) => [t.kind, t.state])).toEqual([
      ['run', 'planned'],
      ['force', 'planned'],
    ]);
    const comp = data(row(COMP, 'date', '2026-12-05'));
    const compStrip = weekStrip(comp, weekContext(comp, '2026-11-30'));
    expect(compStrip.map((d) => d.competition)).toEqual([
      false,
      false,
      false,
      false,
      false,
      true,
      false,
    ]);
    expect(compStrip[3]?.tags).toEqual([{ session: 'hiit', kind: 'hiit', state: 'optional' }]);
  });

  it('the card that opens by default: the next session from today, this week only', () => {
    const ctx = weekContext(full, WEEK);
    expect(nextSession(ctx, '2026-10-27')?.session.id).toBe('run2'); // Tue: run1/force1 done
    expect(nextSession(ctx, '2026-11-02')).toBeNull(); // next week
    expect(nextSession(weekContext(data(), WEEK), '2026-10-26')?.session.id).toBe('run1');
  });
});

describe('load and alerts', () => {
  const clubWeek = (monday: string, rpe: number): ReturnType<typeof row> =>
    row(monday, 'rpe.s1', rpe); // Monday 19–21: 120 minutes

  it('load = RPE × minutes, club and off-mat (default RPE when unrated)', () => {
    const d = data(row(WEEK, 'rpe.s1', 5), row(WEEK, 'rpe.s3', 3), row(WEEK, 'done.run1', 1));
    expect(weekLoad(weekContext(d, WEEK))).toEqual({
      club: 5 * 120 + 3 * 60,
      off: 8 * 35,
      total: 600 + 180 + 280,
      clubRated: 2,
    });
  });

  it('the alert compares with the mean of the up to 4 previous weeks (≥ 2 needed)', () => {
    const prior = [clubWeek('2026-10-19', 5), clubWeek('2026-10-12', 5)]; // 600 each
    const exact = data(...prior, row(WEEK, 'rpe.s1', 5), row(WEEK, 'rpe.s3', 3)); // 780
    expect(loadAlert(exact, WEEK)?.ratio).toBeCloseTo(1.3, 10);
    expect((loadAlert(exact, WEEK)?.ratio ?? 0) > LOAD_ALERT_RATIO).toBe(false);
    const heavy = data(...prior, row(WEEK, 'rpe.s1', 5), row(WEEK, 'done.run1', 1)); // 880
    expect(loadAlert(heavy, WEEK)?.ratio).toBeCloseTo(880 / 600, 10);
    expect(loadAlert(data(prior[0] as Row, row(WEEK, 'rpe.s1', 9)), WEEK)).toBeNull();
    expect(loadAlert(data(...prior), WEEK)).toBeNull(); // nothing this week
  });

  it('weeks since a lighter week stop at a gap, a lighter week or a taper', () => {
    const weeks = ['2026-10-19', '2026-10-12', '2026-10-05', '2026-09-28', '2026-09-21'];
    expect(weeksSinceLight(data(...weeks.map((w) => clubWeek(w, 5))), WEEK)).toBe(5);
    const gap = weeks.filter((w) => w !== '2026-10-05').map((w) => clubWeek(w, 5));
    expect(weeksSinceLight(data(...gap), WEEK)).toBe(2);
    const deload = [...weeks.map((w) => clubWeek(w, 5)), row('2026-10-12', 'deload', true)];
    expect(weeksSinceLight(data(...deload), WEEK)).toBe(1);
    // A competition on Sat 10-10: the week of 10-12 is its recovery — the count stops there.
    const recovery = [...weeks.map((w) => clubWeek(w, 5)), row(COMP, 'date', '2026-10-10')];
    expect(weeksSinceLight(data(...recovery), WEEK)).toBe(1);
    // On Sun 10-25: the week of 10-19 tapers, holds the eve and D-Day — and no recovery day.
    const taper = [...weeks.map((w) => clubWeek(w, 5)), row(COMP, 'date', '2026-10-25')];
    expect(weekPhases(data(...taper), '2026-10-19')).toEqual(['taper', 'eve', 'day']);
    expect(weeksSinceLight(data(...taper), WEEK)).toBe(0);
  });

  it('lastForce: the latest week first, circuit #2 before #1, pull per variant', () => {
    const d = data(
      row('2026-10-12', 'force.force1.pushUp', 12),
      row('2026-10-12', 'force.force1.pull', 6),
      row('2026-10-19', 'force.force1.pushUp', 14),
      row('2026-10-19', 'force.force2.pushUp', 15),
      row('2026-10-19', 'force.force2.pull', 9),
      row('2026-10-19', 'force.force2.pullVariant', 'row'),
      row('2026-11-02', 'force.force1.pushUp', 30), // after the week asked
    );
    expect(lastForce(d, WEEK)).toEqual({ pushUp: 15, pull_row: 9, pull_pullup: 6 });
  });
});

describe('the timer’s week and Today', () => {
  it('weekDoseFor: the next session of the kind still open, or why it is off', () => {
    const ctx = weekContext(data(row(WEEK, 'done.run1', 1)), WEEK);
    const run = weekDoseFor(ctx, 'run');
    expect('session' in run && run.session.session.id).toBe('run2');
    const taper = weekContext(data(row(COMP, 'date', '2026-12-05')), '2026-11-30');
    expect(weekDoseFor(taper, 'run')).toEqual({
      session: expect.objectContaining({ status: 'light' }) as unknown,
    });
    // A competition on Mon 12-07: Tuesday tapers (D-6), Sunday is the eve (D-1).
    const allOff = weekContext(data(row(COMP, 'date', '2026-12-07')), '2026-11-30');
    expect(weekDoseFor(allOff, 'run')).toEqual({ off: true, reason: 'taperNoRun' });
  });

  it('logTarget: the session the timer started for while open, else the first open one', () => {
    const ctx = weekContext(data(row(WEEK, 'done.run1', 1)), WEEK);
    const target = (session: string, monday = WEEK) => ({ monday, session: session as 'run1' });
    expect(logTarget(ctx, 'run', target('run1'))?.session.id).toBe('run2');
    expect(logTarget(ctx, 'run', target('run2'))?.session.id).toBe('run2');
    expect(logTarget(ctx, 'run', target('hiit'))?.session.id).toBe('run2');
    expect(logTarget(weekContext(data(row(WEEK, 'done.hiit', 3)), WEEK), 'hiit', null)).toBeNull();
    // A target from another week, or an unknown id, falls back (review 2).
    const fresh = weekContext(data(), WEEK);
    expect(logTarget(fresh, 'run', target('run2', '2026-10-19'))?.session.id).toBe('run1');
    expect(logTarget(fresh, 'run', target('run3'))?.session.id).toBe('run1');
  });

  it('Tuesday: the run and the circuit planned, no club, next on Thursday', () => {
    const today = todayOffmat(data(), '2026-10-27');
    expect(today.monday).toBe(WEEK);
    expect(today.weekday).toBe(1);
    expect(today.planned.map((s) => s.session.id)).toEqual(['run1', 'force1']);
    expect(today.club).toEqual([]);
    expect(today.eveOfSparring).toBe(false);
    expect(today.next?.session.id).toBe('hiit');
    expect(today.runFrom).toBeNull();
    expect(today.weekComplete).toBe(false);
  });

  it('what was done today and the competition governing today', () => {
    const d = data(row(WEEK, 'done.run1', 1), row(COMP, 'date', '2026-11-14'));
    const today = todayOffmat(d, '2026-10-27');
    expect(today.doneToday.map((s) => s.session.id)).toEqual(['run1']);
    expect(today.planned.map((s) => s.session.id)).toEqual(['force1']);
    expect(today.competition).toMatchObject({ daysToComp: 18, phase: 'prep' });
  });

  it('Friday is the eve of the sparring session; Thursday has club and the HIIT', () => {
    expect(todayOffmat(data(), '2026-10-30').eveOfSparring).toBe(true);
    const thu = todayOffmat(data(), '2026-10-29');
    expect(thu.club.map((c) => c.id)).toEqual(['s3']);
    expect(thu.planned.map((s) => s.session.id)).toEqual(['hiit']);
  });

  it('with four slots a run always has a mat-free day, so Today never needs a 6 h start', () => {
    const d = data(
      row('profile', 'club.s1.day', 1),
      row('profile', 'club.s1.start', '06:30'),
      row('profile', 'club.s1.end', '07:30'),
      row('profile', 'club.s2.day', 2),
      row('profile', 'club.s3.day', 3),
      row('profile', 'club.s4.day', 5),
    );
    // Club Tue/Wed/Thu/Sat, eve Fri → free Mon and Sun → runs Mon and Sun.
    expect(offPlacement(d.profile).day.run1).toBe(0);
    const today = todayOffmat(d, '2026-10-26');
    expect(today.planned[0]?.sameDayAsClub).toBe(false);
    expect(today.runFrom).toBeNull();
  });

  it('a week with every essential ticked is complete', () => {
    const d = data(
      ...['run1', 'run2', 'hiit', 'force1', 'force2'].map((id, i) =>
        row(WEEK, `done.${id}`, [1, 6, 3, 1, 6][i]),
      ),
      row(WEEK, 'dist.run1.0', 950),
      row(WEEK, 'dist.run2.0', 960),
      row(WEEK, 'hr.run2.end', 178),
      row(WEEK, 'hr.run2.after', 140),
      row(WEEK, 'weight.fasted', 80.1),
      row(WEEK, 'weight.afternoon', 81.4),
    );
    expect(todayOffmat(d, '2026-11-01').weekComplete).toBe(true);
    expect(beltTapes(weekContext(d, WEEK))).toEqual(['done', 'done', 'done', 'done']);
  });
});
