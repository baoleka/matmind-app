/**
 * Off the mat — progress over twelve weeks (SPEC §7 "Off the mat", Progress),
 * ported from the "Semainier JJB" planner: one summary per week, the
 * indicators and their verdicts, the strength circuit, the regularity of the
 * two 4×4 runs, and the two charts (share of the planned sessions done; load
 * with its 4-week mean and the >30 % flags).
 *
 * Pure, copy-free (status codes and numbers). Loaded by the Off the mat
 * screen only — never by Today's card.
 */
import { addDays } from './day';
import { FORCE_IDS, RUN_IDS } from './offmatEntry';
import {
  FORCE_EXERCISES,
  LOAD_ALERT_RATIO,
  mean,
  requiredSessions,
  weekContext,
  weekHasData,
  weekLoad,
  type ForceKey,
  type OffmatData,
} from './offmatWeek';

export interface WeekStats {
  monday: string;
  /** Anything logged that week. */
  has: boolean;
  /** Share of the required sessions done (null when none was required). */
  completion: number | null;
  requiredDone: number;
  required: number;
  load: number;
  clubRated: number;
  /** Mean metres per 4×4 interval on the flat (hill runs left out). */
  runPace: number | null;
  /** Mean 1-minute heart-rate recovery of the done runs (bpm). */
  hrRecovery: number | null;
  /** HIIT rounds per block when the HIIT was done. */
  hiitRounds: number | null;
  /** The week's best circuit round per exercise. */
  force: Partial<Record<ForceKey, number>>;
  afternoonWeight: number | null;
  /** Both runs were required this week, and both were done. */
  runsRequired: number;
  runsDone: boolean;
  deload: boolean;
}

export function weekStats(data: OffmatData, monday: string): WeekStats {
  const log = data.weeks.get(monday);
  const blank: WeekStats = {
    monday,
    has: false,
    completion: null,
    requiredDone: 0,
    required: 0,
    load: 0,
    clubRated: 0,
    runPace: null,
    hrRecovery: null,
    hiitRounds: null,
    force: {},
    afternoonWeight: null,
    runsRequired: 0,
    runsDone: false,
    deload: false,
  };
  if (log === undefined || !weekHasData(log)) return blank;
  const ctx = weekContext(data, monday);
  const required = requiredSessions(ctx);
  const load = weekLoad(ctx);
  const distances: number[] = [];
  const recoveries: number[] = [];
  for (const run of RUN_IDS) {
    if (log.done[run] === undefined) continue;
    if (!log.hill[run]) {
      for (const v of log.dist[run]) if (v !== null && v > 0) distances.push(v);
    }
    const { end, after } = log.hr[run];
    if (end !== null && after !== null) recoveries.push(end - after);
  }
  const force: Partial<Record<ForceKey, number>> = {};
  for (const id of FORCE_IDS) {
    if (log.done[id] === undefined) continue;
    const entry = log.force[id];
    for (const { id: exercise } of FORCE_EXERCISES) {
      const reps = entry.reps[exercise];
      if (reps === undefined || reps <= 0) continue;
      const key: ForceKey =
        exercise === 'pull' ? `pull_${entry.pullVariant ?? 'pullup'}` : exercise;
      force[key] = Math.max(force[key] ?? 0, reps);
    }
  }
  const runs = required.filter((s) => s.session.kind === 'run');
  const requiredDone = required.filter((s) => s.done).length;
  return {
    monday,
    has: true,
    completion: required.length > 0 ? requiredDone / required.length : null,
    requiredDone,
    required: required.length,
    load: load.total,
    clubRated: load.clubRated,
    runPace: mean(distances),
    hrRecovery: mean(recoveries),
    hiitRounds: log.done.hiit !== undefined && log.hiit.rounds !== null ? log.hiit.rounds : null,
    force,
    afternoonWeight: log.weight.afternoon,
    runsRequired: runs.length,
    runsDone: runs.length > 0 && runs.every((s) => s.done),
    deload: log.deload,
  };
}

// ─── Indicators ──────────────────────────────────────────────────────────────

export type IndicatorStatus = 'ok' | 'prog' | 'watch' | 'start' | 'none';
export type IndicatorId = 'runPace' | 'hrRecovery' | 'hiitRounds' | 'afternoonWeight';

interface IndicatorRule {
  id: IndicatorId;
  /** rel: change vs the start ≥ goal; trend: rising; reach: last ≥ goal; weight: stable. */
  mode: 'rel' | 'trend' | 'reach' | 'weight';
  goal: number;
}

/** In the planner's order: 4×4 pace (+5 %), HR recovery (rising), HIIT (10 rounds), weight (±0.5 kg). */
export const INDICATORS: readonly IndicatorRule[] = [
  { id: 'runPace', mode: 'rel', goal: 0.05 },
  { id: 'hrRecovery', mode: 'trend', goal: 0 },
  { id: 'hiitRounds', mode: 'reach', goal: 10 },
  { id: 'afternoonWeight', mode: 'weight', goal: 0.5 },
];

export interface IndicatorPoint {
  monday: string;
  value: number;
}

export interface IndicatorVerdict {
  id: IndicatorId;
  status: IndicatorStatus;
  points: IndicatorPoint[];
  last: number | null;
  /** rel: relative change of the last 2 weeks' mean vs the first 2; trend: absolute. */
  change: number | null;
  /** weight: the largest distance from the mean of the last 4 weeks (kg). */
  spread: number | null;
}

export function evaluateIndicator(
  rule: IndicatorRule,
  stats: readonly WeekStats[],
): IndicatorVerdict {
  const points = stats.flatMap((s): IndicatorPoint[] => {
    const value = s.has ? s[rule.id] : null;
    return value === null ? [] : [{ monday: s.monday, value }];
  });
  const out: IndicatorVerdict = {
    id: rule.id,
    status: 'none',
    points,
    last: null,
    change: null,
    spread: null,
  };
  const lastPoint = points[points.length - 1];
  if (lastPoint === undefined) return out;
  out.last = lastPoint.value;
  if (rule.mode === 'weight') {
    const recent = points.slice(-4).map((p) => p.value);
    const m = mean(recent) ?? 0;
    out.spread = Math.max(...recent.map((v) => Math.abs(v - m)));
    out.status = recent.length < 2 ? 'start' : out.spread <= rule.goal ? 'ok' : 'watch';
    return out;
  }
  if (rule.mode === 'reach' && lastPoint.value >= rule.goal) {
    out.status = 'ok';
    return out;
  }
  if (points.length < 3) {
    out.status = 'start';
    return out;
  }
  const base = mean(points.slice(0, 2).map((p) => p.value)) ?? 0;
  const current = mean(points.slice(-2).map((p) => p.value)) ?? 0;
  if (rule.mode === 'rel') {
    const change = base !== 0 ? (current - base) / base : 0;
    out.change = change;
    out.status = change >= rule.goal ? 'ok' : change > 0 ? 'prog' : 'watch';
  } else {
    const change = current - base;
    out.change = change;
    out.status = change > 0 ? 'prog' : 'watch';
  }
  return out;
}

export interface ForceRow {
  key: ForceKey;
  first: number;
  last: number;
  /** Weeks with a value. */
  weeks: number;
}

/** The circuit: first and last best round per exercise, and a verdict from 3 weeks on. */
export function evaluateForce(stats: readonly WeekStats[]): {
  status: IndicatorStatus;
  rows: ForceRow[];
  weeks: number;
} {
  const weeks = stats.filter((s) => s.has && Object.keys(s.force).length > 0);
  // Keys in first appearance (week by week), then grouped in circuit order:
  // a pull variant sits where it first shows up, as in the planner.
  const keys: ForceKey[] = [];
  for (const s of weeks) {
    for (const key of Object.keys(s.force) as ForceKey[]) if (!keys.includes(key)) keys.push(key);
  }
  const rows: ForceRow[] = [];
  for (const { id } of FORCE_EXERCISES) {
    for (const key of keys.filter((k) => k === id || k.startsWith(`${id}_`))) {
      const values = weeks.flatMap((s) => {
        const v = s.force[key];
        return v === undefined ? [] : [v];
      });
      const first = values[0];
      const last = values[values.length - 1];
      if (first !== undefined && last !== undefined) {
        rows.push({ key, first, last, weeks: values.length });
      }
    }
  }
  let status: IndicatorStatus = weeks.length > 0 ? 'start' : 'none';
  if (weeks.length >= 3) {
    const up = rows.filter((r) => r.weeks >= 2 && r.last > r.first).length;
    const down = rows.filter((r) => r.weeks >= 2 && r.last < r.first).length;
    status = up > down ? 'prog' : 'watch';
  }
  return { status, rows, weeks: weeks.length };
}

/** Both 4×4 runs done, among the last 4 weeks where both were required. */
export function evaluateRegularity(stats: readonly WeekStats[]): {
  status: IndicatorStatus;
  weeks: number;
  ok: number;
} {
  const eligible = stats.filter((s) => s.has && s.runsRequired === 2).slice(-4);
  if (eligible.length === 0) return { status: 'none', weeks: 0, ok: 0 };
  const ok = eligible.filter((s) => s.runsDone).length;
  const status = eligible.length < 2 ? 'start' : ok === eligible.length ? 'ok' : 'watch';
  return { status, weeks: eligible.length, ok };
}

// ─── The view ────────────────────────────────────────────────────────────────

/** Weeks shown on Progress, ending with the current one. */
export const PROGRESS_WEEKS = 12;

export interface ProgressModel {
  /** The window's Mondays, oldest first (the last is the current week). */
  mondays: string[];
  stats: WeekStats[];
  /** Weeks with data. */
  tracked: number;
  /** Mean share of the planned sessions done, over tracked weeks with any required. */
  completion: number | null;
  /** Mean load of the tracked weeks with load. */
  meanLoad: number | null;
  /** The 4-week mean before each week (needs 2 weeks with load), for the load chart's line. */
  loadMean: (number | null)[];
  /** The week's load is more than 30 % above that mean. */
  loadFlag: boolean[];
  indicators: IndicatorVerdict[];
  force: ReturnType<typeof evaluateForce>;
  regularity: ReturnType<typeof evaluateRegularity>;
}

export function progressModel(data: OffmatData, currentMonday: string): ProgressModel {
  const mondays = Array.from({ length: PROGRESS_WEEKS }, (_, i) =>
    addDays(currentMonday, -7 * (PROGRESS_WEEKS - 1 - i)),
  );
  const stats = mondays.map((monday) => weekStats(data, monday));
  const tracked = stats.filter((s) => s.has);
  const loadMean = stats.map((_, i) => {
    const before = stats
      .slice(Math.max(0, i - 4), i)
      .filter((p) => p.has && p.load > 0)
      .map((p) => p.load);
    return before.length >= 2 ? mean(before) : null;
  });
  const loadFlag = stats.map((s, i) => {
    const m = loadMean[i];
    return s.has && m !== null && m !== undefined && s.load > LOAD_ALERT_RATIO * m;
  });
  return {
    mondays,
    stats,
    tracked: tracked.length,
    completion: mean(tracked.flatMap((s) => (s.completion === null ? [] : [s.completion]))),
    meanLoad: mean(tracked.flatMap((s) => (s.load > 0 ? [s.load] : []))),
    loadMean,
    loadFlag,
    indicators: INDICATORS.map((rule) => evaluateIndicator(rule, stats)),
    force: evaluateForce(stats),
    regularity: evaluateRegularity(stats),
  };
}
