/**
 * Off the mat — competitions (SPEC §7 "Off the mat", Compete), ported from
 * the "Semainier JJB" planner: the active competition and the history, the
 * checklist by phase (some items for IBJJF gi only), the D-21 track, and the
 * margins under each federation's weight class (rules checked 2026-10-23).
 *
 * Pure, copy-free (ids, status codes and numbers). Loaded by the Off the mat
 * screen only.
 */
import { daysBetween, isDayKey } from './day';
import type { CompCheckId, CompTypeId } from './offmatEntry';
import {
  governingCompetition,
  phaseOf,
  type Competition,
  type OffmatData,
  type Phase,
} from './offmatWeek';

// ─── Which competition ───────────────────────────────────────────────────────

/**
 * Whether Compete treats `comp` as current on `todayKey`: dated, and active —
 * or archived with its date still ahead (a postponement synced over an
 * archive: it plans the weeks, so it must be reachable).
 */
function isCurrent(comp: Competition, todayKey: string): boolean {
  if (comp.date === null || !isDayKey(comp.date)) return false;
  return comp.state === 'active' || (comp.state === 'archived' && comp.date > todayKey);
}

/**
 * The competition Compete shows (review 3): the one today's plan follows
 * (`governingCompetition`, as Today and the Week view), when it is current;
 * else the earliest current one ahead; else the latest current one behind,
 * whose review and archive are due. A past one left active never hides the
 * next: it waits in `reviewDue`. Two devices that each created one offline
 * both keep theirs; this picks one consistently (the first created on a tie).
 */
export function activeCompetition(data: OffmatData, todayKey: string): Competition | null {
  const governing = governingCompetition(data, todayKey);
  if (governing !== null && isCurrent(governing.comp, todayKey)) return governing.comp;
  let ahead: Competition | null = null;
  let behind: Competition | null = null;
  for (const comp of data.comps) {
    const date = comp.date;
    if (!isCurrent(comp, todayKey) || date === null) continue;
    if (date >= todayKey) {
      if (ahead === null || date < (ahead.date ?? date)) ahead = comp;
    } else if (behind === null || date > (behind.date ?? date)) {
      behind = comp;
    }
  }
  return ahead ?? behind;
}

/**
 * Every current competition (active, or archived with its date still
 * ahead), the earliest date first — Compete lists those it does not show,
 * so two close together are both a tap away (review 4).
 */
export function currentCompetitions(data: OffmatData, todayKey: string): Competition[] {
  return data.comps
    .filter((c) => isCurrent(c, todayKey))
    .sort((a, b) => ((a.date ?? '') < (b.date ?? '') ? -1 : 1));
}

/**
 * Past competitions still active, other than the one Compete shows — their
 * review and archive are due —, the latest date first.
 */
export function reviewDue(data: OffmatData, todayKey: string): Competition[] {
  const shown = activeCompetition(data, todayKey);
  return data.comps
    .filter(
      (c) =>
        c !== shown &&
        c.state === 'active' &&
        c.date !== null &&
        isDayKey(c.date) &&
        c.date < todayKey,
    )
    .sort((a, b) => ((a.date ?? '') < (b.date ?? '') ? 1 : -1));
}

/**
 * Past competitions kept as history, the latest date first — from today
 * back only: one archived and then postponed on another device is current
 * again until its day has passed.
 */
export function archivedCompetitions(data: OffmatData, todayKey: string): Competition[] {
  return data.comps
    .filter(
      (c) => c.state === 'archived' && c.date !== null && isDayKey(c.date) && c.date <= todayKey,
    )
    .sort((a, b) => ((a.date ?? '') < (b.date ?? '') ? 1 : -1));
}

/** Whole weeks since the latest archived competition (null without one). */
export function weeksSinceLastCompetition(data: OffmatData, todayKey: string): number | null {
  const last = archivedCompetitions(data, todayKey)[0];
  if (last?.date === undefined || last.date === null) return null;
  return Math.floor(daysBetween(last.date, todayKey) / 7);
}

// ─── The checklist ───────────────────────────────────────────────────────────

export type ChecklistPhase = 'prep' | 'build' | 'taper' | 'day';

interface ChecklistItem {
  id: CompCheckId;
  /** Shown for this competition type only. */
  only?: CompTypeId;
}

/** The planner's checklist, by phase (the taper group also covers the eve). */
export const COMP_CHECKLIST: readonly { phase: ChecklistPhase; items: readonly ChecklistItem[] }[] =
  [
    { phase: 'prep', items: [{ id: 'p1' }, { id: 'p2', only: 'ibjjf-gi' }, { id: 'p3' }] },
    { phase: 'build', items: [{ id: 'd1' }] },
    {
      phase: 'taper',
      items: [
        { id: 'a1' },
        { id: 'a2' },
        { id: 'a3', only: 'ibjjf-gi' },
        { id: 'a4' },
        { id: 'a5' },
      ],
    },
    {
      phase: 'day',
      items: [{ id: 'j1' }, { id: 'j2' }, { id: 'j3' }, { id: 'j4' }, { id: 'j5' }],
    },
  ];

/** The checklist phase a competition phase belongs to (the eve is part of the taper). */
export function checklistPhaseOf(phase: Phase): ChecklistPhase | null {
  if (phase === 'eve') return 'taper';
  return phase === 'prep' || phase === 'build' || phase === 'taper' || phase === 'day'
    ? phase
    : null;
}

export interface ChecklistGroup {
  phase: ChecklistPhase;
  items: { id: CompCheckId; done: boolean }[];
  done: number;
  /** Today falls in this group's phase (it opens by default). */
  current: boolean;
}

/** The checklist of `comp` for its type, with what is ticked and today's group. */
export function checklistGroups(comp: Competition, todayKey: string): ChecklistGroup[] {
  const current =
    comp.date === null ? null : checklistPhaseOf(phaseOf(daysBetween(todayKey, comp.date)));
  return COMP_CHECKLIST.map((group) => {
    const items = group.items
      .filter((item) => item.only === undefined || item.only === comp.type)
      .map((item) => ({ id: item.id, done: comp.checks.has(item.id) }));
    return {
      phase: group.phase,
      items,
      done: items.filter((item) => item.done).length,
      current: group.phase === current,
    };
  });
}

// ─── The D-21 track ──────────────────────────────────────────────────────────

/**
 * The track's four segments (D-21, D-14, D-7, D-Day; widths 7/7/7/2): which one
 * is current (-1 outside D-21…D-Day, the eve counts as taper) and where today's
 * marker sits, in percent of the track (null outside D-21…D-Day). The marker's
 * label flips to its left past 70 %.
 */
export function trackPosition(daysToComp: number): {
  current: number;
  marker: number | null;
  flip: boolean;
} {
  const phase = phaseOf(daysToComp);
  const order: Phase[] = ['prep', 'build', 'taper', 'day'];
  const current = daysToComp > 21 ? -1 : order.indexOf(phase === 'eve' ? 'taper' : phase);
  if (daysToComp > 21 || daysToComp < 0) return { current, marker: null, flip: false };
  const i = 21 - daysToComp;
  const marker = i <= 20 ? ((i + 0.5) / 21) * (21 / 23) * 100 : (22 / 23) * 100;
  return { current, marker, flip: marker > 70 };
}

// ─── Weight classes ──────────────────────────────────────────────────────────

/** What competition clothes weigh, roughly, where the weigh-in is clothed (kg). */
export const CLOTHES_TOLERANCE = 0.3;

export type WeightRowId =
  'ofjMiddle' | 'ibjjfGiMiddle' | 'ibjjfNogiMiddle' | 'ibjjfNogiMediumHeavy' | 'jjif77' | 'jjif85';
/** ok: under; warn: up to 1 kg over; bad: further over; above: fight the class above; none: gi unknown. */
export type WeightStatus = 'ok' | 'warn' | 'bad' | 'above' | 'none';
/** Which advice the row shows (the screen holds the words). */
export type WeightAdvice =
  | 'ofjOk'
  | 'ofjOver'
  | 'giUnknown'
  | 'giOk'
  | 'giTight'
  | 'giTooTight'
  | 'nogiOk'
  | 'nogiAbove'
  | 'jjif';

export interface WeightRow {
  id: WeightRowId;
  status: WeightStatus;
  /** kg under the limit (negative: over); null when the gi weight is unknown. */
  margin: number | null;
  /** The class limit (kg). */
  limit: number;
  advice: WeightAdvice;
  /** nogiAbove: the kg it would take to make -79.5. */
  toLose?: number;
}

/**
 * The margin under each federation's class for an afternoon weight `weight`
 * (kg) and a gi weighing `gi` kg (null: unknown) — the planner's table:
 * Open France Judo middle −82.3 in shorts and t-shirt; IBJJF gi middle −82.3
 * gi included (one attempt, no rehydration window); IBJJF no-gi middle −79.5,
 * else medium-heavy −85.5; JJIF ne-waza −77, else −85, in underwear.
 */
export function weightRows(weight: number, gi: number | null): WeightRow[] {
  const rows: WeightRow[] = [];
  const status = (margin: number): WeightStatus =>
    margin >= 0 ? 'ok' : margin >= -1 ? 'warn' : 'bad';
  const ofj = 82.3 - (weight + CLOTHES_TOLERANCE);
  rows.push({
    id: 'ofjMiddle',
    status: status(ofj),
    margin: ofj,
    limit: 82.3,
    advice: ofj >= 0 ? 'ofjOk' : 'ofjOver',
  });
  if (gi === null) {
    rows.push({
      id: 'ibjjfGiMiddle',
      status: 'none',
      margin: null,
      limit: 82.3,
      advice: 'giUnknown',
    });
  } else {
    const m = 82.3 - (weight + gi);
    rows.push({
      id: 'ibjjfGiMiddle',
      status: status(m),
      margin: m,
      limit: 82.3,
      advice: m >= 0 ? 'giOk' : m >= -1 ? 'giTight' : 'giTooTight',
    });
  }
  const nogi = 79.5 - (weight + CLOTHES_TOLERANCE);
  if (nogi >= 0) {
    rows.push({ id: 'ibjjfNogiMiddle', status: 'ok', margin: nogi, limit: 79.5, advice: 'nogiOk' });
  } else {
    const heavier = 85.5 - (weight + CLOTHES_TOLERANCE);
    rows.push({
      id: 'ibjjfNogiMediumHeavy',
      status: heavier >= 0 ? 'above' : 'bad',
      margin: heavier,
      limit: 85.5,
      advice: 'nogiAbove',
      toLose: -nogi,
    });
  }
  const jjifLimit = weight <= 77 ? 77 : 85;
  const jjif = jjifLimit - weight;
  rows.push({
    id: jjifLimit === 77 ? 'jjif77' : 'jjif85',
    status: jjif >= 0 ? 'ok' : 'bad',
    margin: jjif,
    limit: jjifLimit,
    advice: 'jjif',
  });
  return rows;
}

/** The latest afternoon weigh-in, with its week (null without one). */
export function latestAfternoonWeight(data: OffmatData): { weight: number; monday: string } | null {
  const weeks = [...data.weeks.keys()].sort((a, b) => (a < b ? 1 : -1));
  for (const monday of weeks) {
    const weight = data.weeks.get(monday)?.weight.afternoon ?? null;
    if (weight !== null) return { weight, monday };
  }
  return null;
}
