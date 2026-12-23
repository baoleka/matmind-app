/**
 * Off the mat — THE week rules (SPEC §7 "Off the mat"), ported from the
 * "Semainier JJB" planner (research report of 2026-10-23, off-mat part): the
 * rows folded into a profile, week logs and competitions; where each session
 * lands around the club slots; how a competition's phases and a lighter week
 * change each dose; the week's essentials, belt, strip, load and alerts; what
 * Today's card shows.
 *
 * Pure: no clock (callers pass today's day key), no copy (reason codes and
 * numbers; the English lives with the screen). Weekdays are 0 = Monday …
 * 6 = Sunday, as stored in `done.<session>` and `club.<slot>.day` — NOT
 * TRAINING_DAY_INDICES' Sunday-first numbering.
 */
import { addDays, daysBetween, isDayKey, weekKey } from './day';
import {
  CLUB_IDS,
  COMP_TYPE_IDS,
  FORCE_EXERCISE_IDS,
  FORCE_IDS,
  MAX_RUN_INTERVALS,
  OFF_SESSION_IDS,
  offmatScopeKind,
  readOffmatValue,
  RUN_IDS,
  type ClubId,
  type CompCheckId,
  type CompPlanId,
  type CompState,
  type CompTypeId,
  type ForceExerciseId,
  type ForceId,
  type OffSessionId,
  type ProfileBelt,
  type PullVariant,
  type RunId,
} from './offmatEntry';
import type { OffmatEntryRow } from './types';

// ─── The plan ────────────────────────────────────────────────────────────────

export type SessionKind = 'run' | 'hiit' | 'force';
/** The research report's exercise letters: L = 4×4 run, M = HIIT 20/10, N = circuit. */
export type ExerciseCode = 'L' | 'M' | 'N';

export interface OffSession {
  id: OffSessionId;
  kind: SessionKind;
  exercise: ExerciseCode;
  /** 1 or 2 for the paired sessions, null for the single HIIT. */
  number: 1 | 2 | null;
  /** The RPE filed when a session is ticked without one. */
  defaultRpe: number;
}

export const OFF_SESSIONS: readonly OffSession[] = [
  { id: 'run1', kind: 'run', exercise: 'L', number: 1, defaultRpe: 8 },
  { id: 'run2', kind: 'run', exercise: 'L', number: 2, defaultRpe: 8 },
  { id: 'hiit', kind: 'hiit', exercise: 'M', number: null, defaultRpe: 9 },
  { id: 'force1', kind: 'force', exercise: 'N', number: 1, defaultRpe: 7 },
  { id: 'force2', kind: 'force', exercise: 'N', number: 2, defaultRpe: 7 },
];

export function offSession(id: OffSessionId): OffSession {
  const session = OFF_SESSIONS.find((s) => s.id === id);
  if (session === undefined) throw new RangeError(`offmat: no session ${id}`);
  return session;
}

/** The five HIIT moves, one per 20-second round, in order. */
export const HIIT_MOVE_IDS = ['sprawl', 'bridgeRoll', 'shrimp', 'sitOut', 'bearCrawl'] as const;
export type HiitMoveId = (typeof HIIT_MOVE_IDS)[number];

export type ForceUnit = 'seconds' | 'repsPerSide' | 'reps' | 'secondsPerSide';

/** The bodyweight strength circuit, in order, with what one round counts. */
export const FORCE_EXERCISES: readonly { id: ForceExerciseId; unit: ForceUnit }[] = [
  { id: 'neckBridge', unit: 'seconds' },
  { id: 'oneLegBridge', unit: 'repsPerSide' },
  { id: 'pushUp', unit: 'reps' },
  { id: 'pull', unit: 'reps' },
  { id: 'sidePlank', unit: 'secondsPerSide' },
  { id: 'neckHold', unit: 'seconds' },
];

// ─── The folded data ─────────────────────────────────────────────────────────

export interface ClubSlot {
  id: ClubId;
  /** 0 = Monday … 6 = Sunday. */
  day: number;
  /** 'HH:MM'. */
  start: string;
  end: string;
}

/** The owner's club schedule when nothing is set: Mon 19–21, Wed 19–21, Thu 7–8, Sat 12–13:30. */
export const CLUB_DEFAULT: readonly ClubSlot[] = [
  { id: 's1', day: 0, start: '19:00', end: '21:00' },
  { id: 's2', day: 2, start: '19:00', end: '21:00' },
  { id: 's3', day: 3, start: '07:00', end: '08:00' },
  { id: 's4', day: 5, start: '12:00', end: '13:30' },
];
/** The big sparring session when none is picked (Saturday's). */
export const SPAR_DEFAULT: ClubId = 's4';

export interface OffmatProfile {
  club: ClubSlot[];
  spar: ClubId;
  fcmax: number | null;
  gi: number | null;
  /** The athlete's belt (Settings, or the Rules' division sheet); null until picked. */
  belt: ProfileBelt | null;
}

export interface ForceLog {
  reps: Partial<Record<ForceExerciseId, number>>;
  pullVariant: PullVariant | null;
}

export interface WeekLog {
  /** The weekday each session was done. */
  done: Partial<Record<OffSessionId, number>>;
  rpe: Partial<Record<OffSessionId | ClubId, number>>;
  deload: boolean;
  notes: string | null;
  /** Metres per 4-minute interval, by interval index (holes are null). */
  dist: Record<RunId, (number | null)[]>;
  hill: Record<RunId, boolean>;
  hr: Record<RunId, { end: number | null; after: number | null }>;
  hiit: { rounds: number | null; blocks: number | null };
  force: Record<ForceId, ForceLog>;
  weight: { fasted: number | null; afternoon: number | null };
}

export interface Competition {
  scope: string;
  /** The ULID of its scope: creation order. */
  id: string;
  name: string | null;
  /** 'YYYY-MM-DD', or null while a half-synced competition has none. */
  date: string | null;
  type: CompTypeId;
  state: CompState;
  checks: ReadonlySet<CompCheckId>;
  plan: Partial<Record<CompPlanId, string>>;
  result: string | null;
}

export interface OffmatData {
  profile: OffmatProfile;
  /** Week logs by Monday key (only weeks with at least one row). */
  weeks: ReadonlyMap<string, WeekLog>;
  /** Every competition, deleted ones included, by creation order. */
  comps: readonly Competition[];
}

export function emptyWeekLog(): WeekLog {
  return {
    done: {},
    rpe: {},
    deload: false,
    notes: null,
    dist: { run1: [], run2: [] },
    hill: { run1: false, run2: false },
    hr: { run1: { end: null, after: null }, run2: { end: null, after: null } },
    hiit: { rounds: null, blocks: null },
    force: {
      force1: { reps: {}, pullVariant: null },
      force2: { reps: {}, pullVariant: null },
    },
    weight: { fasted: null, afternoon: null },
  };
}

/** A week's log, or a fresh empty one. */
export function weekLogOf(data: OffmatData, monday: string): WeekLog {
  return data.weeks.get(monday) ?? emptyWeekLog();
}

const isOneOf = <T extends string>(values: readonly T[], value: string): value is T =>
  (values as readonly string[]).includes(value);

function applyWeekValue(log: WeekLog, key: string, value: number | string | boolean): void {
  const [head, a, b] = key.split('.');
  if (head === 'done' && a !== undefined && isOneOf(OFF_SESSION_IDS, a)) {
    log.done[a] = value as number;
  } else if (head === 'rpe' && a !== undefined) {
    if (isOneOf(OFF_SESSION_IDS, a) || isOneOf(CLUB_IDS, a)) log.rpe[a] = value as number;
  } else if (key === 'deload') {
    log.deload = value === true;
  } else if (key === 'notes') {
    log.notes = value as string;
  } else if (head === 'dist' && a !== undefined && isOneOf(RUN_IDS, a)) {
    const index = Number(b);
    if (Number.isInteger(index) && index >= 0 && index < MAX_RUN_INTERVALS) {
      const list = log.dist[a];
      while (list.length <= index) list.push(null);
      list[index] = value as number;
    }
  } else if (head === 'hill' && a !== undefined && isOneOf(RUN_IDS, a)) {
    log.hill[a] = value === true;
  } else if (head === 'hr' && a !== undefined && isOneOf(RUN_IDS, a)) {
    if (b === 'end') log.hr[a].end = value as number;
    else if (b === 'after') log.hr[a].after = value as number;
  } else if (key === 'hiit.rounds') {
    log.hiit.rounds = value as number;
  } else if (key === 'hiit.blocks') {
    log.hiit.blocks = value as number;
  } else if (head === 'force' && a !== undefined && b !== undefined && isOneOf(FORCE_IDS, a)) {
    if (b === 'pullVariant') log.force[a].pullVariant = value as PullVariant;
    else if (isOneOf(FORCE_EXERCISE_IDS, b)) log.force[a].reps[b] = value as number;
  } else if (key === 'weight.fasted') {
    log.weight.fasted = value as number;
  } else if (key === 'weight.afternoon') {
    log.weight.afternoon = value as number;
  }
}

/**
 * THE fold: rows → profile, week logs and competitions. Tolerant by
 * construction — an unknown scope or key, bad JSON or an out-of-range value
 * reads as unset (`readOffmatValue`), and a cleared input (null) is unset.
 */
export function foldOffmat(
  rows: readonly Pick<OffmatEntryRow, 'scope' | 'key' | 'value'>[],
): OffmatData {
  const club = CLUB_DEFAULT.map((slot) => ({ ...slot }));
  const profile: OffmatProfile = { club, spar: SPAR_DEFAULT, fcmax: null, gi: null, belt: null };
  const weeks = new Map<string, WeekLog>();
  const comps = new Map<string, Competition>();
  for (const row of rows) {
    const kind = offmatScopeKind(row.scope);
    if (kind === null) continue;
    const value = readOffmatValue(row.scope, row.key, row.value);
    if (value === null) continue;
    if (kind === 'week') {
      let log = weeks.get(row.scope);
      if (log === undefined) {
        log = emptyWeekLog();
        weeks.set(row.scope, log);
      }
      applyWeekValue(log, row.key, value);
    } else if (kind === 'profile') {
      const [head, id, field] = row.key.split('.');
      if (head === 'club' && id !== undefined && isOneOf(CLUB_IDS, id)) {
        const slot = club.find((s) => s.id === id);
        if (slot === undefined) continue;
        if (field === 'day') slot.day = value as number;
        else if (field === 'start') slot.start = value as string;
        else if (field === 'end') slot.end = value as string;
      } else if (row.key === 'spar') profile.spar = value as ClubId;
      else if (row.key === 'fcmax') profile.fcmax = value as number;
      else if (row.key === 'gi') profile.gi = value as number;
      else if (row.key === 'belt') profile.belt = value as ProfileBelt;
    } else {
      let comp = comps.get(row.scope);
      if (comp === undefined) {
        comp = {
          scope: row.scope,
          id: row.scope.slice('comp:'.length),
          name: null,
          date: null,
          type: COMP_TYPE_IDS[0],
          state: 'active',
          checks: new Set<CompCheckId>(),
          plan: {},
          result: null,
        };
        comps.set(row.scope, comp);
      }
      const [head, id] = row.key.split('.');
      if (row.key === 'name') comp.name = value as string;
      else if (row.key === 'date') comp.date = value as string;
      else if (row.key === 'type') comp.type = value as CompTypeId;
      else if (row.key === 'state') comp.state = value as CompState;
      else if (row.key === 'result') comp.result = value as string;
      else if (head === 'check' && id !== undefined) {
        (comp.checks as Set<CompCheckId>).add(id as CompCheckId);
      } else if (head === 'plan' && id !== undefined) comp.plan[id as CompPlanId] = value as string;
    }
  }
  return {
    profile,
    weeks,
    comps: [...comps.values()].sort((a, b) => (a.id < b.id ? -1 : 1)),
  };
}

// ─── Small helpers ───────────────────────────────────────────────────────────

/** Minutes since midnight of 'HH:MM'. */
export function minutesOf(time: string): number {
  return Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
}

/** A slot's length in minutes (an end before its start crosses midnight), 15–360. */
export function slotMinutes(slot: Pick<ClubSlot, 'start' | 'end'>): number {
  let minutes = minutesOf(slot.end) - minutesOf(slot.start);
  if (minutes <= 0) minutes += 1440;
  return Math.min(360, Math.max(15, minutes));
}

/** Days apart on the weekly circle (Sunday is next to Monday). */
export function cyclicDistance(a: number, b: number): number {
  const d = Math.abs(a - b);
  return Math.min(d, 7 - d);
}

/** The weekday of a day key: 0 = Monday … 6 = Sunday. */
export function weekdayOf(dayKey: string): number {
  return daysBetween(weekKey(dayKey), dayKey);
}

/** The arithmetic mean, or null for no values. */
export function mean(values: readonly number[]): number | null {
  return values.length === 0 ? null : values.reduce((sum, v) => sum + v, 0) / values.length;
}

// ─── Where the sessions land ─────────────────────────────────────────────────

export interface ClubSession extends ClubSlot {
  /** Minutes, 15–360. */
  minutes: number;
  /** 1-based position in the week (by day, then start). */
  n: number;
}

export interface OffPlacement {
  /** The weekday of each session. */
  day: Record<OffSessionId, number>;
  /** Whether a session shares its day with a club session. */
  sameDayAsClub: Record<OffSessionId, boolean>;
  /** The club sessions, by day then start. */
  club: ClubSession[];
  /** The big sparring session (never a 4×4 the day before). */
  spar: ClubSession;
  /** The shortest club session (the HIIT follows it). */
  shortest: ClubSession;
}

/** The club sessions of the week, by day then start time, numbered. */
export function clubSessions(profile: OffmatProfile): ClubSession[] {
  return profile.club
    .map((slot) => ({ ...slot, minutes: slotMinutes(slot), n: 0 }))
    .sort((a, b) => a.day - b.day || minutesOf(a.start) - minutesOf(b.start))
    .map((slot, i) => ({ ...slot, n: i + 1 }));
}

/**
 * Where the five sessions land (the planner's rule): the two 4×4 runs on the
 * two mat-free days furthest apart on the weekly circle, never the eve of the
 * big sparring session; with fewer than two free days, morning-only club days,
 * then any day but the sparring day and its eve, then any day; the circuits
 * with the runs; the HIIT on the day of the shortest club session.
 */
export function offPlacement(profile: OffmatProfile): OffPlacement {
  const club = clubSessions(profile);
  const matDays = new Set(club.map((c) => c.day));
  const fallback = club[club.length - 1];
  const spar = club.find((c) => c.id === profile.spar) ?? fallback;
  const shortest = [...club].sort(
    (a, b) => a.minutes - b.minutes || a.day - b.day || minutesOf(a.start) - minutesOf(b.start),
  )[0];
  if (spar === undefined || shortest === undefined) throw new Error('offmat: no club slots');
  const eve = (spar.day + 6) % 7;
  const all = [0, 1, 2, 3, 4, 5, 6];
  const sameDay = (d: number): ClubSession[] => club.filter((c) => c.day === d);
  const free = all.filter((d) => !matDays.has(d) && d !== eve);
  const early = all.filter(
    (d) =>
      matDays.has(d) &&
      d !== eve &&
      d !== spar.day &&
      sameDay(d).every((c) => minutesOf(c.end) <= 13 * 60),
  );
  const rest = all.filter((d) => d !== eve && d !== spar.day);
  const pickFar = (candidates: readonly number[], taken: readonly number[]): number | null => {
    let best: number | null = null;
    let bestDistance = -1;
    for (const c of candidates) {
      if (taken.includes(c)) continue;
      const d = taken.length > 0 ? Math.min(...taken.map((t) => cyclicDistance(c, t))) : 0;
      if (d > bestDistance) {
        bestDistance = d;
        best = c;
      }
    }
    return best;
  };
  let runs: number[] = [];
  if (free.length >= 2) {
    let bestDistance = -1;
    for (let i = 0; i < free.length; i += 1) {
      for (let j = i + 1; j < free.length; j += 1) {
        const a = free[i] ?? 0;
        const b = free[j] ?? 0;
        const d = cyclicDistance(a, b);
        if (d > bestDistance) {
          bestDistance = d;
          runs = [a, b];
        }
      }
    }
  } else {
    runs = [...free];
    for (const pool of [early, rest, all]) {
      while (runs.length < 2) {
        const pick = pickFar(pool, runs);
        if (pick === null) break;
        runs.push(pick);
      }
    }
    while (runs.length < 2) runs.push(runs[0] ?? 0);
  }
  runs.sort((a, b) => a - b);
  const [first = 0, second = 0] = runs;
  const day: Record<OffSessionId, number> = {
    run1: first,
    run2: second,
    hiit: shortest.day,
    force1: first,
    force2: second,
  };
  return {
    day,
    sameDayAsClub: {
      run1: matDays.has(first),
      run2: matDays.has(second),
      hiit: true,
      force1: matDays.has(first),
      force2: matDays.has(second),
    },
    club,
    spar,
    shortest,
  };
}

/**
 * The earliest a run fits on a club day: 6 h after the day's last club
 * session ends, in minutes since midnight — null when that is past 22:00
 * (the planner says: pick another day).
 */
export function runStartAfterClub(placement: OffPlacement, day: number): number | null {
  const sessions = placement.club.filter((c) => c.day === day);
  if (sessions.length === 0) return null;
  const from = Math.max(...sessions.map((c) => minutesOf(c.end))) + 360;
  return from <= 22 * 60 ? from : null;
}

// ─── Competition phases ──────────────────────────────────────────────────────

/** D-21…D-15 prep, D-14…D-8 build, D-7…D-2 taper, D-1 eve, D-Day, D+1…D+7 recovery. */
export type Phase = 'normal' | 'prep' | 'build' | 'taper' | 'eve' | 'day' | 'recovery';

/** The phase of a day `daysToComp` days before the competition (negative = after). */
export function phaseOf(daysToComp: number | null): Phase {
  if (daysToComp === null || !Number.isFinite(daysToComp)) return 'normal';
  if (daysToComp > 21 || daysToComp < -7) return 'normal';
  if (daysToComp >= 15) return 'prep';
  if (daysToComp >= 8) return 'build';
  if (daysToComp >= 2) return 'taper';
  if (daysToComp === 1) return 'eve';
  if (daysToComp === 0) return 'day';
  return 'recovery';
}

/** Competitions that shape the plan: every one not deleted, with a real date. */
export function datedCompetitions(data: OffmatData): Competition[] {
  return data.comps.filter((c) => c.state !== 'deleted' && c.date !== null && isDayKey(c.date));
}

/**
 * How much a phase constrains the day: the competition day itself, its eve,
 * a taper, a recovery week, then the two normal-dose weeks before (D-21 to
 * D-8). The most constraining one governs a day several competitions touch.
 */
const PHASE_RANK: Readonly<Record<Phase, number>> = {
  day: 0,
  eve: 1,
  taper: 2,
  recovery: 3,
  build: 4,
  prep: 4,
  normal: 9,
};

/**
 * The competition whose phases govern `dayKey`: among those within D-21…D+7
 * of it, the one whose phase constrains the day most (D-Day > eve > taper >
 * recovery > the build-up), then the nearest ahead, then the latest behind.
 * So the next competition's normal build-up never cancels the recovery week
 * of the one just past, while its taper still does (no 4×4 before it).
 * Archived or not, a competition counts by its date alone: archiving the day
 * after keeps the recovery week, and one archived and then postponed on
 * another device plans its whole window — taper included (review 3).
 */
export function governingCompetition(
  data: OffmatData,
  dayKey: string,
): { comp: Competition; daysToComp: number; phase: Phase } | null {
  let best: { comp: Competition; daysToComp: number; phase: Phase } | null = null;
  for (const comp of datedCompetitions(data)) {
    const daysToComp = daysBetween(dayKey, comp.date ?? dayKey);
    const phase = phaseOf(daysToComp);
    if (phase === 'normal') continue;
    if (best === null) {
      best = { comp, daysToComp, phase };
      continue;
    }
    const rank = PHASE_RANK[phase] - PHASE_RANK[best.phase];
    const closer =
      daysToComp >= 0 && best.daysToComp >= 0
        ? daysToComp < best.daysToComp
        : daysToComp < 0 && best.daysToComp < 0
          ? daysToComp > best.daysToComp
          : daysToComp >= 0;
    if (rank < 0 || (rank === 0 && closer)) best = { comp, daysToComp, phase };
  }
  return best;
}

/** The distinct phases met during the week of `monday`, in day order. */
export function weekPhases(data: OffmatData, monday: string): Phase[] {
  const out: Phase[] = [];
  for (let d = 0; d < 7; d += 1) {
    const governing = governingCompetition(data, addDays(monday, d));
    if (governing !== null && !out.includes(governing.phase)) out.push(governing.phase);
  }
  return out;
}

/**
 * The competitions the week of `monday` answers to: each one governing a day
 * of it, in the order their first day comes, with the distinct phases it
 * governs there — the week after one and before the next answers to both
 * (review 3) —, then, in date order and with no phase of their own, those
 * governing no day whose D-2, D-1 or D-Day still falls in the week: one the
 * day after another (whose eve and D-Day outrank its taper and eve), or the
 * same day and created second (review 4).
 */
export function weekCompetitions(
  data: OffmatData,
  monday: string,
): { comp: Competition; phases: Phase[] }[] {
  const out: { comp: Competition; phases: Phase[] }[] = [];
  for (let d = 0; d < 7; d += 1) {
    const governing = governingCompetition(data, addDays(monday, d));
    if (governing === null) continue;
    let entry = out.find((e) => e.comp.scope === governing.comp.scope);
    if (entry === undefined) {
      entry = { comp: governing.comp, phases: [] };
      out.push(entry);
    }
    if (!entry.phases.includes(governing.phase)) entry.phases.push(governing.phase);
  }
  const sunday = addDays(monday, 6);
  const close = datedCompetitions(data)
    .filter((comp) => !out.some((e) => e.comp.scope === comp.scope))
    .filter((comp) => {
      const date = comp.date ?? '';
      return date >= monday && addDays(date, -2) <= sunday;
    })
    .sort((a, b) => ((a.date ?? '') < (b.date ?? '') ? -1 : 1));
  for (const comp of close) out.push({ comp, phases: [] });
  return out;
}

// ─── Status and dose ─────────────────────────────────────────────────────────

/** on = planned; light = lighter dose; short = optional short version; off = not this week. */
export type SessionStatus = 'on' | 'light' | 'short' | 'off';
export type StatusReason =
  'compDay' | 'eve' | 'taperNoRun' | 'taperOptional' | 'recovery' | 'deload' | null;

export function sessionStatus(
  kind: SessionKind,
  phase: Phase,
  deload: boolean,
): { status: SessionStatus; reason: StatusReason } {
  if (phase === 'day') return { status: 'off', reason: 'compDay' };
  if (phase === 'eve') return { status: 'off', reason: 'eve' };
  if (phase === 'taper') {
    return kind === 'run'
      ? { status: 'off', reason: 'taperNoRun' }
      : { status: 'short', reason: 'taperOptional' };
  }
  if (phase === 'recovery') return { status: 'light', reason: 'recovery' };
  if (deload) return { status: 'light', reason: 'deload' };
  return { status: 'on', reason: null };
}

export interface Dose {
  /** 4×4 intervals (4, or 3 when light). */
  rounds: number;
  /** HIIT blocks of 8 rounds (2, or 1 when not on). */
  blocks: number;
  /** Circuit rounds (3, or 2 when not on). */
  tours: number;
}

/** The dose of a session kind for a status (an off session shows its full dose). */
export function doseOf(status: SessionStatus): Dose {
  const s = status === 'off' ? 'on' : status;
  return { rounds: s === 'light' ? 3 : 4, blocks: s === 'on' ? 2 : 1, tours: s === 'on' ? 3 : 2 };
}

/** Minutes a session takes at a dose. */
export function sessionMinutes(kind: SessionKind, dose: Dose): number {
  if (kind === 'run') return 10 + 4 * dose.rounds + 3 * (dose.rounds - 1);
  if (kind === 'hiit') return dose.blocks * 4 + (dose.blocks - 1) * 5 + 2;
  return Math.round((20 * dose.tours) / 3);
}

// ─── The week ────────────────────────────────────────────────────────────────

export interface PlannedSession {
  session: OffSession;
  /** The planned weekday. */
  day: number;
  /** The planned day key. */
  dayKey: string;
  /** Days to the governing competition on that day (null: none). */
  daysToComp: number | null;
  phase: Phase;
  status: SessionStatus;
  reason: StatusReason;
  dose: Dose;
  minutes: number;
  done: boolean;
  /** The weekday it was done (null when not done). */
  doneDay: number | null;
  sameDayAsClub: boolean;
}

export interface WeekContext {
  monday: string;
  log: WeekLog;
  placement: OffPlacement;
  /** The five sessions in plan order. */
  sessions: PlannedSession[];
  /** The five sessions by planned day (then plan order). */
  ordered: PlannedSession[];
  phases: Phase[];
}

export function weekContext(data: OffmatData, monday: string): WeekContext {
  const log = weekLogOf(data, monday);
  const placement = offPlacement(data.profile);
  const sessions = OFF_SESSIONS.map((session): PlannedSession => {
    const day = placement.day[session.id];
    const dayKey = addDays(monday, day);
    const governing = governingCompetition(data, dayKey);
    const phase = governing?.phase ?? 'normal';
    const { status, reason } = sessionStatus(session.kind, phase, log.deload);
    const dose = doseOf(status);
    const doneDay = log.done[session.id] ?? null;
    return {
      session,
      day,
      dayKey,
      daysToComp: governing?.daysToComp ?? null,
      phase,
      status,
      reason,
      dose,
      minutes: sessionMinutes(session.kind, dose),
      done: doneDay !== null,
      doneDay,
      sameDayAsClub: placement.sameDayAsClub[session.id],
    };
  });
  const ordered = [...sessions].sort(
    (a, b) => a.day - b.day || OFF_SESSIONS.indexOf(a.session) - OFF_SESSIONS.indexOf(b.session),
  );
  return { monday, log, placement, sessions, ordered, phases: weekPhases(data, monday) };
}

export function plannedSession(ctx: WeekContext, id: OffSessionId): PlannedSession {
  const found = ctx.sessions.find((s) => s.session.id === id);
  if (found === undefined) throw new RangeError(`offmat: no session ${id}`);
  return found;
}

/** The sessions that count this week (planned or light; not short, not off). */
export function requiredSessions(ctx: WeekContext): PlannedSession[] {
  return ctx.sessions.filter((s) => s.status === 'on' || s.status === 'light');
}

/** Done runs all have a distance, and one has both heart rates. */
export function runMeasured(ctx: WeekContext): boolean {
  const done = ctx.sessions.filter((s) => s.session.kind === 'run' && s.done);
  if (done.length === 0) return false;
  const runId = (s: PlannedSession): RunId => s.session.id as RunId;
  const distances = done.every((s) => ctx.log.dist[runId(s)].some((v) => v !== null && v > 0));
  const heart = done.some((s) => {
    const hr = ctx.log.hr[runId(s)];
    return hr.end !== null && hr.after !== null;
  });
  return distances && heart;
}

export type EssentialId = 'run' | 'hiit' | 'force' | 'weighIn' | 'measures';

export interface Essential {
  id: EssentialId;
  done: boolean;
  /** run / force: sessions done and required; hiit: 0 or 1 of 1. */
  doneCount: number;
  total: number;
  /** run: the light (3-interval) dose; hiit: blocks; force: rounds. */
  light: boolean;
  blocks: number;
  tours: number;
}

/** The week's essentials: one per pillar still required, the weigh-in, and the 4×4 measures. */
export function essentials(ctx: WeekContext): Essential[] {
  const required = requiredSessions(ctx);
  const items: Essential[] = [];
  const base = { light: false, blocks: 0, tours: 0 };
  const runs = required.filter((s) => s.session.kind === 'run');
  if (runs.length > 0) {
    const done = runs.filter((s) => s.done).length;
    items.push({
      ...base,
      id: 'run',
      done: done === runs.length,
      doneCount: done,
      total: runs.length,
      light: runs[0]?.status === 'light',
    });
  }
  const hiit = required.find((s) => s.session.kind === 'hiit');
  if (hiit !== undefined) {
    items.push({
      ...base,
      id: 'hiit',
      done: hiit.done,
      doneCount: hiit.done ? 1 : 0,
      total: 1,
      blocks: hiit.dose.blocks,
    });
  }
  const forces = required.filter((s) => s.session.kind === 'force');
  if (forces.length > 0) {
    const done = forces.filter((s) => s.done).length;
    items.push({
      ...base,
      id: 'force',
      done: done === forces.length,
      doneCount: done,
      total: forces.length,
      tours: forces[0]?.dose.tours ?? 0,
    });
  }
  const weighed = ctx.log.weight.fasted !== null && ctx.log.weight.afternoon !== null;
  items.push({ ...base, id: 'weighIn', done: weighed, doneCount: weighed ? 1 : 0, total: 1 });
  if (runs.length > 0) {
    const measured = runMeasured(ctx);
    items.push({ ...base, id: 'measures', done: measured, doneCount: measured ? 1 : 0, total: 1 });
  }
  return items;
}

/** The optional (taper) sessions of the week. */
export function optionalSessions(ctx: WeekContext): PlannedSession[] {
  return ctx.sessions.filter((s) => s.status === 'short');
}

export type TapeState = 'empty' | 'done' | 'part' | 'off';

/** The belt's four stripes: 4×4 #1, 4×4 #2, HIIT, the circuits (both, or part). */
export function beltTapes(ctx: WeekContext): [TapeState, TapeState, TapeState, TapeState] {
  const one = (id: OffSessionId): TapeState => {
    const s = plannedSession(ctx, id);
    return s.status === 'off' ? 'off' : s.done ? 'done' : 'empty';
  };
  const forces = FORCE_IDS.map((id) => plannedSession(ctx, id));
  const required = forces.filter((s) => s.status !== 'off');
  const done = forces.filter((s) => s.done).length;
  const force: TapeState =
    required.length === 0 ? 'off' : done >= required.length ? 'done' : done > 0 ? 'part' : 'empty';
  return [one('run1'), one('run2'), one('hiit'), force];
}

export interface StripTag {
  session: OffSessionId;
  kind: SessionKind;
  state: 'planned' | 'optional' | 'done';
}

export interface StripDay {
  /** 0 = Monday. */
  day: number;
  dayKey: string;
  club: ClubSession[];
  /** One tag per session kind shown that day. */
  tags: StripTag[];
  /** A competition falls on this day. */
  competition: boolean;
}

/** The 7-day strip: club sessions, off-mat tags (done ones on the day they were done). */
export function weekStrip(data: OffmatData, ctx: WeekContext): StripDay[] {
  const compDays = new Set(datedCompetitions(data).map((c) => c.date));
  return Array.from({ length: 7 }, (_, day): StripDay => {
    const dayKey = addDays(ctx.monday, day);
    const tags: StripTag[] = [];
    for (const s of ctx.sessions) {
      let state: StripTag['state'] | null = null;
      if (s.done && s.doneDay === day) state = 'done';
      else if (!s.done && s.status !== 'off' && s.day === day) {
        state = s.status === 'short' ? 'optional' : 'planned';
      }
      if (state === null) continue;
      // One tag per kind and state: run1 + force1 on Tuesday show "4×4" and "Circuit".
      if (!tags.some((t) => t.kind === s.session.kind && t.state === state)) {
        tags.push({ session: s.session.id, kind: s.session.kind, state });
      }
    }
    return {
      day,
      dayKey,
      club: ctx.placement.club.filter((c) => c.day === day),
      tags,
      competition: compDays.has(dayKey),
    };
  });
}

/**
 * The session a card opens on by default: the next one not done and not off,
 * from today on — only in the current week.
 */
export function nextSession(ctx: WeekContext, todayKey: string): PlannedSession | null {
  if (weekKey(todayKey) !== ctx.monday) return null;
  return ctx.ordered.find((s) => !s.done && s.status !== 'off' && s.dayKey >= todayKey) ?? null;
}

// ─── Load and alerts ─────────────────────────────────────────────────────────

export interface WeekLoad {
  /** RPE × minutes of the rated club sessions (AU). */
  club: number;
  /** RPE × minutes of the done off-mat sessions (their default RPE when unrated). */
  off: number;
  total: number;
  /** Club sessions rated (0–4). */
  clubRated: number;
}

export function weekLoad(ctx: WeekContext): WeekLoad {
  let club = 0;
  let clubRated = 0;
  for (const c of ctx.placement.club) {
    const rpe = ctx.log.rpe[c.id];
    if (rpe !== undefined) {
      club += rpe * c.minutes;
      clubRated += 1;
    }
  }
  let off = 0;
  for (const s of ctx.sessions) {
    if (s.done) off += (ctx.log.rpe[s.session.id] ?? s.session.defaultRpe) * s.minutes;
  }
  return { club, off, total: club + off, clubRated };
}

const OFF_SESSION_SET: ReadonlySet<string> = new Set(OFF_SESSION_IDS);

/**
 * A week with anything logged (the old page's `hasData`). An off-mat
 * session's RPE counts only beside its tick: the tick files a default RPE
 * that an untick leaves behind, hidden with its scale, and a week ticked by
 * mistake read as tracked at 0 % done (max review run 2, offmat.ts:160). A
 * club session's RPE is its whole log, so it counts on its own.
 */
export function weekHasData(log: WeekLog | undefined): boolean {
  if (log === undefined) return false;
  if (OFF_SESSION_IDS.some((id) => log.done[id] !== undefined)) return true;
  if (Object.keys(log.rpe).some((id) => !OFF_SESSION_SET.has(id))) return true;
  if (log.weight.fasted !== null || log.weight.afternoon !== null) return true;
  if (RUN_IDS.some((id) => log.dist[id].some((v) => v !== null && v > 0))) return true;
  return log.notes !== null && log.notes.trim() !== '';
}

/**
 * This week's load against the mean of the up to 4 weeks before it that have
 * data and load (at least 2 needed). The alert reads ratio > 1.3.
 */
export function loadAlert(
  data: OffmatData,
  monday: string,
): { current: number; average: number; ratio: number } | null {
  const current = weekLoad(weekContext(data, monday)).total;
  const previous: number[] = [];
  for (let k = 1; k <= 4; k += 1) {
    const week = addDays(monday, -7 * k);
    if (!weekHasData(data.weeks.get(week))) continue;
    const total = weekLoad(weekContext(data, week)).total;
    if (total > 0) previous.push(total);
  }
  const avg = mean(previous);
  if (previous.length < 2 || current <= 0 || avg === null) return null;
  return { current, average: avg, ratio: current / avg };
}

/** The load alert's threshold: more than 30 % above the recent mean. */
export const LOAD_ALERT_RATIO = 1.3;

/**
 * Consecutive weeks before `monday` with data and no lighter week, taper,
 * competition or recovery (counting stops at the first such week, or a week
 * without data). The planner warns at 4, strongly at 6.
 */
export function weeksSinceLight(data: OffmatData, monday: string): number {
  let n = 0;
  for (let k = 1; k <= 10; k += 1) {
    const week = addDays(monday, -7 * k);
    const log = data.weeks.get(week);
    if (log === undefined || !weekHasData(log) || log.deload) break;
    const phases = weekPhases(data, week);
    if (phases.includes('recovery') || phases.includes('taper') || phases.includes('day')) break;
    n += 1;
  }
  return n;
}

/** The pull variant key of the circuit's pull exercise. */
export type PullKey = `pull_${PullVariant}`;
export type ForceKey = Exclude<ForceExerciseId, 'pull'> | PullKey;

/**
 * The latest logged reps per circuit exercise, on or before the week of
 * `monday` (circuit #2 before #1 within a week); the pull exercise is kept
 * per variant (pull-ups and table rows are not the same count).
 */
export function lastForce(data: OffmatData, monday: string): Partial<Record<ForceKey, number>> {
  const out: Partial<Record<ForceKey, number>> = {};
  const weeks = [...data.weeks.keys()].filter((w) => w <= monday).sort((a, b) => (a < b ? 1 : -1));
  for (const week of weeks) {
    const log = data.weeks.get(week);
    if (log === undefined) continue;
    for (const id of ['force2', 'force1'] as const) {
      const entry = log.force[id];
      for (const { id: exercise } of FORCE_EXERCISES) {
        const reps = entry.reps[exercise];
        if (reps === undefined || reps <= 0) continue;
        const key: ForceKey =
          exercise === 'pull' ? `pull_${entry.pullVariant ?? 'pullup'}` : exercise;
        if (out[key] === undefined) out[key] = reps;
      }
    }
  }
  return out;
}

/** The 4×4 target heart rate, 85–95 % of the max (null without a max). */
export function hrZone(profile: OffmatProfile): { low: number; high: number } | null {
  if (profile.fcmax === null || profile.fcmax <= 0) return null;
  return { low: Math.round(profile.fcmax * 0.85), high: Math.round(profile.fcmax * 0.95) };
}

/** Heart-rate recovery in one minute (end − after), or null. */
export function hrRecovery(log: WeekLog, run: RunId): number | null {
  const { end, after } = log.hr[run];
  return end !== null && after !== null ? end - after : null;
}

// ─── The timer's week ────────────────────────────────────────────────────────

/** This week's dose for the timer's preset of `kind`, or why it is not planned. */
export function weekDoseFor(
  ctx: WeekContext,
  kind: SessionKind,
): { session: PlannedSession } | { off: true; reason: StatusReason } {
  const sessions = ctx.sessions.filter((s) => s.session.kind === kind);
  const target =
    sessions.find((s) => !s.done && s.status !== 'off') ?? sessions.find((s) => s.status !== 'off');
  if (target === undefined) return { off: true, reason: sessions[0]?.reason ?? null };
  return { session: target };
}

/**
 * The session the timer's "Log to my week" ticks: the one it was started
 * for, while that is in this week, of the same kind and not done yet — else
 * the first session of the kind not done.
 */
export function logTarget(
  ctx: WeekContext,
  kind: SessionKind,
  preferred: { monday: string; session: OffSessionId } | null,
): PlannedSession | null {
  if (preferred !== null && preferred.monday === ctx.monday) {
    const s = ctx.sessions.find((x) => x.session.id === preferred.session);
    if (s !== undefined && s.session.kind === kind && !s.done) return s;
  }
  return ctx.sessions.find((s) => s.session.kind === kind && !s.done) ?? null;
}

// ─── Today ───────────────────────────────────────────────────────────────────

export interface TodayOffmat {
  monday: string;
  /** 0 = Monday. */
  weekday: number;
  /** Not done, not off, planned today. */
  planned: PlannedSession[];
  /** Done today. */
  doneToday: PlannedSession[];
  /** Today's club sessions. */
  club: ClubSession[];
  /** Tomorrow is the big sparring session (no 4×4 today). */
  eveOfSparring: boolean;
  /** The next planned session after today this week, if any. */
  next: PlannedSession | null;
  tapes: [TapeState, TapeState, TapeState, TapeState];
  /** The belt they are taped on; null until the athlete picks one. */
  belt: ProfileBelt | null;
  /** Every essential ticked. */
  weekComplete: boolean;
  deload: boolean;
  /** The competition governing today, if any. */
  competition: { comp: Competition; daysToComp: number; phase: Phase } | null;
  /** The earliest run start today when today's run shares the day with club. */
  runFrom: number | null;
}

/** Everything Today's card shows, for the local day `todayKey`. */
export function todayOffmat(data: OffmatData, todayKey: string): TodayOffmat {
  const monday = weekKey(todayKey);
  const weekday = weekdayOf(todayKey);
  const ctx = weekContext(data, monday);
  const planned = ctx.ordered.filter((s) => s.day === weekday && !s.done && s.status !== 'off');
  const doneToday = ctx.ordered.filter((s) => s.done && s.doneDay === weekday);
  const club = ctx.placement.club.filter((c) => c.day === weekday);
  const next = ctx.ordered.find((s) => s.day > weekday && !s.done && s.status !== 'off') ?? null;
  const plannedRun = planned.find((s) => s.session.kind === 'run');
  return {
    monday,
    weekday,
    planned,
    doneToday,
    club,
    eveOfSparring: (ctx.placement.spar.day + 6) % 7 === weekday,
    next,
    tapes: beltTapes(ctx),
    belt: data.profile.belt,
    weekComplete: essentials(ctx).every((e) => e.done),
    deload: ctx.log.deload,
    competition: governingCompetition(data, todayKey),
    runFrom:
      plannedRun !== undefined && plannedRun.sameDayAsClub
        ? runStartAfterClub(ctx.placement, weekday)
        : null,
  };
}
