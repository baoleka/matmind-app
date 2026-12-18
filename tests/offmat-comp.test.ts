/**
 * shared/offmatComp.ts — Off the mat's competitions (SPEC §7): the active one
 * and the history, the checklist by phase and type, the D-21 track, and the
 * weight-class margins by federation.
 */
import { describe, expect, it } from 'vitest';
import { compScope } from '../src/shared/offmatEntry';
import {
  activeCompetition,
  archivedCompetitions,
  checklistGroups,
  currentCompetitions,
  latestAfternoonWeight,
  reviewDue,
  trackPosition,
  weeksSinceLastCompetition,
  weightRows,
} from '../src/shared/offmatComp';
import { foldOffmat } from '../src/shared/offmatWeek';

type Row = { scope: string; key: string; value: string };
const row = (scope: string, key: string, value: unknown): Row => ({
  scope,
  key,
  value: JSON.stringify(value),
});
const data = (...rows: Row[]) => foldOffmat(rows);
const A = compScope('01JBQ8Z9K3M4N5P6Q7R8S9T0VA');
const B = compScope('01JBQ8Z9K3M4N5P6Q7R8S9T0VB');
const C = compScope('01JBQ8Z9K3M4N5P6Q7R8S9T0VC');
const TODAY = '2026-10-26';

describe('which competition', () => {
  it('the active one is active and dated', () => {
    const d = data(row(B, 'date', '2026-12-05'), row(C, 'name', 'No date yet'));
    expect(activeCompetition(d, TODAY)?.scope).toBe(B);
    const archived = data(row(A, 'date', '2026-09-12'), row(A, 'state', 'archived'));
    expect(activeCompetition(archived, TODAY)).toBeNull();
  });

  it('the history: archived ones, latest date first; deleted ones never', () => {
    const d = data(
      row(A, 'date', '2026-09-12'),
      row(A, 'state', 'archived'),
      row(B, 'date', '2026-10-17'),
      row(B, 'state', 'archived'),
      row(C, 'date', '2026-10-20'),
      row(C, 'state', 'deleted'),
    );
    expect(archivedCompetitions(d, '2026-10-26').map((c) => c.scope)).toEqual([B, A]);
    expect(weeksSinceLastCompetition(d, '2026-10-26')).toBe(1);
    expect(weeksSinceLastCompetition(data(), '2026-10-26')).toBeNull();
  });

  it('an archived competition dated ahead is not history yet (review 2)', () => {
    const d = data(
      row(A, 'date', '2026-09-12'),
      row(A, 'state', 'archived'),
      row(B, 'date', '2026-12-05'),
      row(B, 'state', 'archived'),
    );
    expect(archivedCompetitions(d, '2026-10-26').map((c) => c.date)).toEqual(['2026-09-12']);
    expect(weeksSinceLastCompetition(d, '2026-10-26')).toBe(6);
  });

  it('two active competitions ahead: Compete shows the earliest dated (review 2)', () => {
    const d = data(row(A, 'date', '2026-11-21'), row(B, 'date', '2026-12-19'));
    expect(activeCompetition(d, TODAY)?.scope).toBe(A);
    expect(reviewDue(d, TODAY)).toEqual([]);
  });

  it('Compete shows the competition today follows: a taper ahead before a recovery behind (review 3)', () => {
    const d = data(row(A, 'date', '2026-10-20'), row(B, 'date', '2026-10-30'));
    expect(activeCompetition(d, TODAY)?.scope).toBe(B); // B's taper governs today
    expect(reviewDue(d, TODAY).map((c) => c.scope)).toEqual([A]);
  });

  it('a forgotten past one never hides the next: it waits in "review due" (review 3)', () => {
    const d = data(row(A, 'date', '2026-06-01'), row(B, 'date', '2026-11-21'));
    expect(activeCompetition(d, TODAY)?.scope).toBe(B);
    expect(reviewDue(d, TODAY).map((c) => c.scope)).toEqual([A]);
    // Alone, a past one left active is the one shown: its review and archive are due.
    const alone = data(row(A, 'date', '2026-10-10'));
    expect(activeCompetition(alone, TODAY)?.scope).toBe(A);
    expect(reviewDue(alone, TODAY)).toEqual([]);
  });

  it('currentCompetitions: every current one, the earliest first (review 4)', () => {
    const d = data(
      row(A, 'date', '2026-11-15'),
      row(B, 'date', '2026-11-14'),
      row(C, 'date', '2026-09-12'),
      row(C, 'state', 'archived'),
    );
    expect(currentCompetitions(d, TODAY).map((c) => c.scope)).toEqual([B, A]);
  });

  it('archived but dated ahead (a postponement synced over an archive): current again (review 3)', () => {
    const d = data(row(A, 'date', '2026-11-21'), row(A, 'state', 'archived'));
    expect(activeCompetition(d, TODAY)?.scope).toBe(A);
    expect(archivedCompetitions(d, TODAY)).toEqual([]);
    // Once its day has passed, it is history.
    expect(activeCompetition(d, '2026-12-01')).toBeNull();
    expect(archivedCompetitions(d, '2026-12-01').map((c) => c.scope)).toEqual([A]);
  });
});

describe('the checklist', () => {
  it('IBJJF gi adds the gi weigh-in and the low-residue diet; the current phase opens', () => {
    const gi = activeCompetition(
      data(row(A, 'date', '2026-11-21'), row(A, 'check.p1', true)),
      TODAY,
    );
    if (gi === null) throw new Error('no competition');
    const groups = checklistGroups(gi, '2026-11-02'); // D-19: prep
    expect(groups.map((g) => [g.phase, g.items.map((i) => i.id), g.done, g.current])).toEqual([
      ['prep', ['p1', 'p2', 'p3'], 1, true],
      ['build', ['d1'], 0, false],
      ['taper', ['a1', 'a2', 'a3', 'a4', 'a5'], 0, false],
      ['day', ['j1', 'j2', 'j3', 'j4', 'j5'], 0, false],
    ]);
  });

  it('other events drop the gi-only items; the eve belongs to the taper group', () => {
    const open = activeCompetition(
      data(row(A, 'date', '2026-11-21'), row(A, 'type', 'fj-open')),
      TODAY,
    );
    if (open === null) throw new Error('no competition');
    const groups = checklistGroups(open, '2026-11-20'); // D-1
    expect(groups[0]?.items.map((i) => i.id)).toEqual(['p1', 'p3']);
    expect(groups[2]?.items.map((i) => i.id)).toEqual(['a1', 'a2', 'a4', 'a5']);
    expect(groups.map((g) => g.current)).toEqual([false, false, true, false]);
    expect(checklistGroups(open, '2026-11-25').some((g) => g.current)).toBe(false); // recovery
  });
});

describe('the D-21 track', () => {
  it('current segment and marker position', () => {
    expect(trackPosition(22)).toEqual({ current: -1, marker: null, flip: false });
    const start = trackPosition(21);
    expect(start.current).toBe(0);
    expect(start.marker).toBeCloseTo((0.5 / 21) * (21 / 23) * 100, 10);
    expect(trackPosition(14).current).toBe(1);
    expect(trackPosition(7).current).toBe(2);
    expect(trackPosition(1).current).toBe(2); // the eve is taper
    const day = trackPosition(0);
    expect([day.current, day.marker, day.flip]).toEqual([3, (22 / 23) * 100, true]);
    expect(trackPosition(-2)).toEqual({ current: -1, marker: null, flip: false });
  });
});

describe('weight classes', () => {
  it('81.5 kg with a 1.5 kg gi: OFJ ok, IBJJF gi tight, no-gi the class above, JJIF −85 ok', () => {
    const rows = weightRows(81.5, 1.5);
    expect(rows.map((r) => [r.id, r.status, r.advice])).toEqual([
      ['ofjMiddle', 'ok', 'ofjOk'],
      ['ibjjfGiMiddle', 'warn', 'giTight'],
      ['ibjjfNogiMediumHeavy', 'above', 'nogiAbove'],
      ['jjif85', 'ok', 'jjif'],
    ]);
    expect(rows[0]?.margin).toBeCloseTo(0.5, 10);
    expect(rows[1]?.margin).toBeCloseTo(-0.7, 10);
    expect(rows[2]?.margin).toBeCloseTo(3.7, 10);
    expect(rows[2]?.toLose).toBeCloseTo(2.3, 10);
    expect(rows[3]?.margin).toBeCloseTo(3.5, 10);
  });

  it('an unknown gi asks for it; heavier is too tight; lighter makes −77 and no-gi middle', () => {
    expect(weightRows(81.5, null)[1]).toEqual({
      id: 'ibjjfGiMiddle',
      status: 'none',
      margin: null,
      limit: 82.3,
      advice: 'giUnknown',
    });
    const heavy = weightRows(83.5, 1.5);
    expect(heavy.map((r) => r.status)).toEqual(['bad', 'bad', 'above', 'ok']);
    expect(heavy[1]?.advice).toBe('giTooTight');
    const light = weightRows(76.5, 1.2);
    expect(light.map((r) => [r.id, r.status])).toEqual([
      ['ofjMiddle', 'ok'],
      ['ibjjfGiMiddle', 'ok'],
      ['ibjjfNogiMiddle', 'ok'],
      ['jjif77', 'ok'],
    ]);
  });

  it('the latest afternoon weigh-in prefills the calculator', () => {
    const d = data(
      row('2026-10-12', 'weight.afternoon', 82.1),
      row('2026-10-19', 'weight.afternoon', 81.4),
      row('2026-10-26', 'weight.fasted', 80.2),
    );
    expect(latestAfternoonWeight(d)).toEqual({ weight: 81.4, monday: '2026-10-19' });
    expect(latestAfternoonWeight(data())).toBeNull();
  });
});
