/**
 * Off the mat — the guided timer's engine (SPEC §7 "Off the mat", Timer),
 * ported from the "Semainier JJB" planner: four programmes (the 4×4 run, the
 * HIIT 20/10 with one move per round, the strength circuit with manual sets,
 * breathing 4/6), their settings, the segments they build, and the state
 * machine — start, pause, skip, back, reset, "Set done", and the catch-up
 * that lands on the right segment after the page slept.
 *
 * Pure: every transition takes `now` (ms, Date.now() — wall time, so a
 * phone that suspended its CPU mid-interval still counts the interval; a
 * clock stepping back never runs time backwards) and returns the new state
 * and the events it produced. No copy: segments carry codes; the view words
 * them. Cues (sound, vibration) are the store's job.
 */
import type { ForceExerciseId } from '../../../shared/offmatEntry';
import {
  FORCE_EXERCISES,
  HIIT_MOVE_IDS,
  type ForceKey,
  type ForceUnit,
  type HiitMoveId,
  type SessionKind,
} from '../../../shared/offmatWeek';

// ─── Programmes and settings ─────────────────────────────────────────────────

export type PresetId = 'run' | 'hiit' | 'force' | 'breath';
export const PRESET_IDS: readonly PresetId[] = ['run', 'hiit', 'force', 'breath'];

export interface RunConfig {
  rounds: number;
  /** Seconds. */
  work: number;
  rest: number;
  warm: number;
}
export interface HiitConfig {
  rounds: number;
  work: number;
  rest: number;
  blocks: number;
  between: number;
}
export interface ForceConfig {
  tours: number;
  trans: number;
}
export interface BreathConfig {
  rounds: number;
  work: number;
  rest: number;
}
export interface TimerConfigs {
  run: RunConfig;
  hiit: HiitConfig;
  force: ForceConfig;
  breath: BreathConfig;
}

export const DEFAULT_CONFIGS: TimerConfigs = {
  run: { rounds: 4, work: 240, rest: 180, warm: 600 },
  hiit: { rounds: 8, work: 20, rest: 10, blocks: 2, between: 300 },
  force: { tours: 3, trans: 30 },
  breath: { rounds: 6, work: 4, rest: 6 },
};

/** The session kind a programme logs to (breathing logs nothing). */
export const PRESET_KIND: Readonly<Record<PresetId, SessionKind | null>> = {
  run: 'run',
  hiit: 'hiit',
  force: 'force',
  breath: null,
};

export interface Tweak {
  key: string;
  step: number;
  min: number;
  max: number;
  /** seconds: shown as "30 s" / "4:00"; count: a plain number. */
  unit: 'count' | 'seconds';
}

/** The settings each programme exposes, with the planner's steps and ranges. */
export const TWEAKS: Readonly<Record<PresetId, readonly Tweak[]>> = {
  run: [
    { key: 'rounds', step: 1, min: 1, max: 8, unit: 'count' },
    { key: 'work', step: 30, min: 60, max: 600, unit: 'seconds' },
    { key: 'rest', step: 30, min: 0, max: 600, unit: 'seconds' },
    { key: 'warm', step: 60, min: 0, max: 1200, unit: 'seconds' },
  ],
  hiit: [
    { key: 'rounds', step: 1, min: 4, max: 12, unit: 'count' },
    { key: 'blocks', step: 1, min: 1, max: 4, unit: 'count' },
    { key: 'between', step: 30, min: 60, max: 600, unit: 'seconds' },
  ],
  force: [
    { key: 'tours', step: 1, min: 1, max: 5, unit: 'count' },
    { key: 'trans', step: 5, min: 10, max: 120, unit: 'seconds' },
  ],
  breath: [
    { key: 'rounds', step: 1, min: 1, max: 12, unit: 'count' },
    { key: 'work', step: 1, min: 2, max: 8, unit: 'seconds' },
    { key: 'rest', step: 1, min: 2, max: 10, unit: 'seconds' },
  ],
};

const clamp = (v: number, min: number, max: number): number => Math.min(max, Math.max(min, v));

/**
 * Settings read back from storage, each value kept to its tweak's range and
 * step (a missing or bad value falls back to the default).
 */
export function cleanConfigs(raw: unknown): TimerConfigs {
  const out: TimerConfigs = structuredClone(DEFAULT_CONFIGS);
  if (typeof raw !== 'object' || raw === null) return out;
  for (const preset of PRESET_IDS) {
    const given = (raw as Record<string, unknown>)[preset];
    if (typeof given !== 'object' || given === null) continue;
    const target = out[preset] as unknown as Record<string, number>;
    for (const tweak of TWEAKS[preset]) {
      const v = (given as Record<string, unknown>)[tweak.key];
      if (typeof v === 'number' && Number.isFinite(v)) {
        target[tweak.key] = clamp(Math.round(v), tweak.min, tweak.max);
      }
    }
  }
  return out;
}

/** A programme's settings with one tweak moved by `steps` steps, kept in range. */
export function tweakConfigs(
  configs: TimerConfigs,
  preset: PresetId,
  key: string,
  steps: number,
): TimerConfigs {
  const tweak = TWEAKS[preset].find((t) => t.key === key);
  if (tweak === undefined) return configs;
  const current = (configs[preset] as unknown as Record<string, number>)[key] ?? tweak.min;
  return {
    ...configs,
    [preset]: {
      ...configs[preset],
      [key]: clamp(current + steps * tweak.step, tweak.min, tweak.max),
    },
  };
}

/** The week's dose, as the timer applies it. */
export interface TimerDose {
  rounds: number;
  blocks: number;
  tours: number;
}

/** What "Apply" would change in a programme to match the week's dose (null: nothing). */
export function doseChange(
  configs: TimerConfigs,
  preset: PresetId,
  dose: TimerDose,
): Partial<Record<'rounds' | 'blocks' | 'tours', number>> | null {
  if (preset === 'run' && configs.run.rounds !== dose.rounds) return { rounds: dose.rounds };
  if (preset === 'hiit' && configs.hiit.blocks !== dose.blocks) return { blocks: dose.blocks };
  if (preset === 'force' && configs.force.tours !== dose.tours) return { tours: dose.tours };
  return null;
}

/** The programme's settings set to the week's dose (the session card's "Start timer"). */
export function withDose(configs: TimerConfigs, preset: PresetId, dose: TimerDose): TimerConfigs {
  const change = doseChange(configs, preset, dose);
  return change === null ? configs : { ...configs, [preset]: { ...configs[preset], ...change } };
}

// ─── Segments ────────────────────────────────────────────────────────────────

export type SegmentKind = 'warm' | 'work' | 'rest' | 'trans' | 'set' | 'in' | 'out';

/** What a segment is, for the view to word. */
export type SegmentLabel =
  | { type: 'warmup' }
  | { type: 'interval'; round: number; of: number }
  | { type: 'jog' }
  | { type: 'move'; move: HiitMoveId; block: number; round: number; of: number }
  | { type: 'recover'; next: HiitMoveId }
  | { type: 'between' }
  | {
      type: 'exercise';
      exercise: ForceExerciseId;
      unit: ForceUnit;
      tour: number;
      tours: number;
      index: number;
      /** The last logged count for this exercise (null: none yet). */
      last: number | null;
    }
  | {
      type: 'transition';
      next: ForceExerciseId;
      tour: number;
      tours: number;
      index: number;
    }
  | { type: 'inhale' | 'exhale'; cycle: number; of: number };

export interface Segment {
  kind: SegmentKind;
  /** Seconds (0 for a manual set: it lasts until "Set done"). */
  duration: number;
  manual: boolean;
  label: SegmentLabel;
}

/** The latest circuit reps the force programme recalls ("Last time: 12 reps"). */
export type LastForce = Partial<Record<ForceKey, number>>;

/** The segments of a programme, as the planner built them. */
export function buildSegments(
  preset: PresetId,
  configs: TimerConfigs,
  lastForce: LastForce = {},
): Segment[] {
  const out: Segment[] = [];
  const add = (kind: SegmentKind, duration: number, label: SegmentLabel, manual = false): void => {
    if (duration > 0 || manual) out.push({ kind, duration: manual ? 0 : duration, manual, label });
  };
  if (preset === 'run') {
    const c = configs.run;
    add('warm', c.warm, { type: 'warmup' });
    for (let r = 1; r <= c.rounds; r += 1) {
      add('work', c.work, { type: 'interval', round: r, of: c.rounds });
      if (r < c.rounds) add('rest', c.rest, { type: 'jog' });
    }
  } else if (preset === 'hiit') {
    const c = configs.hiit;
    for (let b = 1; b <= c.blocks; b += 1) {
      for (let r = 1; r <= c.rounds; r += 1) {
        const move = HIIT_MOVE_IDS[(r - 1) % HIIT_MOVE_IDS.length] ?? 'sprawl';
        add('work', c.work, { type: 'move', move, block: b, round: r, of: c.rounds });
        if (r < c.rounds) {
          add('rest', c.rest, {
            type: 'recover',
            next: HIIT_MOVE_IDS[r % HIIT_MOVE_IDS.length] ?? 'sprawl',
          });
        }
      }
      if (b < c.blocks) add('rest', c.between, { type: 'between' });
    }
  } else if (preset === 'force') {
    const c = configs.force;
    const count = FORCE_EXERCISES.length;
    for (let t = 1; t <= c.tours; t += 1) {
      FORCE_EXERCISES.forEach(({ id, unit }, i) => {
        const last =
          id === 'pull'
            ? (lastForce.pull_pullup ?? lastForce.pull_row ?? null)
            : (lastForce[id] ?? null);
        add(
          'set',
          0,
          { type: 'exercise', exercise: id, unit, tour: t, tours: c.tours, index: i + 1, last },
          true,
        );
        if (!(t === c.tours && i === count - 1)) {
          const nextIndex = (i + 1) % count;
          const next = FORCE_EXERCISES[nextIndex]?.id ?? 'neckBridge';
          add('trans', c.trans, {
            type: 'transition',
            next,
            tour: nextIndex === 0 ? t + 1 : t,
            tours: c.tours,
            index: nextIndex + 1,
          });
        }
      });
    }
  } else {
    const c = configs.breath;
    for (let r = 1; r <= c.rounds; r += 1) {
      add('in', c.work, { type: 'inhale', cycle: r, of: c.rounds });
      add('out', c.rest, { type: 'exhale', cycle: r, of: c.rounds });
    }
  }
  return out;
}

// ─── The state machine ───────────────────────────────────────────────────────

export type TimerStatus = 'ready' | 'running' | 'paused' | 'done';

export interface TimerState {
  segments: Segment[];
  /** The current segment (segments.length once done). */
  index: number;
  status: TimerStatus;
  /** Ms of the current segment counted before `segStart`. */
  segAcc: number;
  /** When the current run of the segment started (ms), null when not running. */
  segStart: number | null;
  /** Ms of the session counted before `totalStart` (pauses excluded). */
  totalAcc: number;
  totalStart: number | null;
}

/** A segment began: `natural` when its time ran out, else a tap moved it. */
export type TimerEvent = { type: 'segment'; index: number; natural: boolean } | { type: 'finish' };

export interface Transition {
  state: TimerState;
  events: TimerEvent[];
}

export function initialState(segments: Segment[]): TimerState {
  return {
    segments,
    index: 0,
    status: 'ready',
    segAcc: 0,
    segStart: null,
    totalAcc: 0,
    totalStart: null,
  };
}

/**
 * A run taken up again: paused at `at.index`, or at its end when that is past
 * the last step. Null when the programme has no such step.
 */
export function pausedAt(
  segments: Segment[],
  at: { index: number; segAcc: number; totalAcc: number },
): TimerState | null {
  if (at.index > segments.length) return null;
  return {
    ...initialState(segments),
    index: at.index,
    status: at.index === segments.length ? 'done' : 'paused',
    segAcc: at.segAcc,
    totalAcc: at.totalAcc,
  };
}

const since = (start: number | null, now: number): number =>
  start === null ? 0 : Math.max(0, now - start);

/** Ms into the current segment. */
export function segmentElapsed(s: TimerState, now: number): number {
  return s.segAcc + since(s.segStart, now);
}

/** Ms of the session so far, pauses excluded. */
export function totalElapsed(s: TimerState, now: number): number {
  return s.totalAcc + since(s.totalStart, now);
}

/**
 * Move to the next segment (or finish), restarting its clock at `now`.
 * `overflow` (ms) is how long ago the segment really ended — a catch-up after
 * the page slept — so the session's total stops where the last segment did.
 */
function advance(s: TimerState, now: number, natural: boolean, overflow = 0): Transition {
  const index = s.index + 1;
  if (index >= s.segments.length) {
    return {
      state: {
        ...s,
        index,
        status: 'done',
        segAcc: 0,
        segStart: null,
        totalAcc: Math.max(0, totalElapsed(s, now) - overflow),
        totalStart: null,
      },
      events: [{ type: 'finish' }],
    };
  }
  return {
    state: { ...s, index, segAcc: 0, segStart: s.status === 'running' ? now : null },
    events: [{ type: 'segment', index, natural }],
  };
}

/** Start or resume (a done session restarts from scratch). */
export function start(s: TimerState, now: number): Transition {
  if (s.segments.length === 0) return { state: s, events: [] };
  const base = s.status === 'done' ? initialState(s.segments) : s;
  if (base.status === 'running') return { state: base, events: [] };
  const first = base.status === 'ready';
  return {
    state: { ...base, status: 'running', segStart: now, totalStart: now },
    events: first ? [{ type: 'segment', index: base.index, natural: false }] : [],
  };
}

export function pause(s: TimerState, now: number): TimerState {
  if (s.status !== 'running') return s;
  return {
    ...s,
    status: 'paused',
    segAcc: segmentElapsed(s, now),
    segStart: null,
    totalAcc: totalElapsed(s, now),
    totalStart: null,
  };
}

/**
 * Time passes: every timed segment whose time ran out gives way to the next
 * (the overflow carried over), stopping at a manual set or at the end. One
 * `segment` event per segment entered, so a catch-up after the page slept
 * knows which one it landed on.
 */
export function tick(s: TimerState, now: number): Transition {
  if (s.status !== 'running') return { state: s, events: [] };
  let state = s;
  const events: TimerEvent[] = [];
  for (let guard = 0; guard < 2000; guard += 1) {
    const seg = state.segments[state.index];
    if (seg === undefined || seg.manual) break;
    const elapsed = segmentElapsed(state, now);
    const limit = seg.duration * 1000;
    if (elapsed < limit) break;
    const over = elapsed - limit;
    const next = advance(state, now, true, over);
    events.push(...next.events);
    state = next.state;
    if (state.status === 'done') break;
    state = { ...state, segAcc: over, segStart: now };
  }
  return { state, events };
}

/** "Next step": on to the next segment (starts the session if needed). */
export function skip(s: TimerState, now: number): Transition {
  if (s.status === 'done' || s.segments.length === 0) return { state: s, events: [] };
  // Before Start (skipping the warm-up): still ready, one step on — Start then
  // begins there with its cue, and nothing reads as under way (review s4).
  if (s.status === 'ready' && s.index + 1 < s.segments.length) {
    return { state: { ...s, index: s.index + 1, segAcc: 0 }, events: [] };
  }
  const running = s.status === 'ready' ? { ...s, status: 'paused' as const } : s;
  return advance(running, now, false);
}

/**
 * "Previous step": back to the start of this segment when more than 2 s in
 * (or on the first one), else to the previous segment; from the end, back to
 * the last segment, paused.
 */
export function back(s: TimerState, now: number): TimerState {
  if (s.segments.length === 0) return s;
  if (s.status === 'done') {
    return {
      ...s,
      index: s.segments.length - 1,
      status: 'paused',
      segAcc: 0,
      segStart: null,
    };
  }
  const restartCurrent = segmentElapsed(s, now) > 2000 || s.index === 0;
  return {
    ...s,
    index: restartCurrent ? s.index : s.index - 1,
    segAcc: 0,
    segStart: s.status === 'running' ? now : null,
  };
}

/** "Set done" on a manual set: starts the session if needed, then moves on. */
export function setDone(s: TimerState, now: number): Transition {
  const seg = s.segments[s.index];
  if (seg === undefined || !seg.manual || s.status === 'done') return { state: s, events: [] };
  const running: TimerState =
    s.status === 'running' ? s : { ...s, status: 'running', segStart: now, totalStart: now };
  return advance(running, now, false);
}

// ─── What the board shows ────────────────────────────────────────────────────

export interface TimerView {
  segment: Segment | null;
  next: Segment | null;
  /** Whole seconds left in a timed segment (rounded up), elapsed in a manual set. */
  clockSeconds: number;
  /** 0–1: the segment's progress (the circuit: sets done out of all sets). */
  progress: number;
  totalSeconds: number;
  /** The last 10 s of an effort of 30 s or more, while running. */
  finalStretch: boolean;
}

export function viewOf(s: TimerState, now: number): TimerView {
  const segment = s.status === 'done' ? null : (s.segments[s.index] ?? null);
  const next = s.segments[s.index + 1] ?? null;
  const elapsed = segmentElapsed(s, now) / 1000;
  const totalSeconds = Math.floor(totalElapsed(s, now) / 1000);
  if (segment === null) {
    return {
      segment: null,
      next: null,
      clockSeconds: 0,
      progress: 1,
      totalSeconds,
      finalStretch: false,
    };
  }
  // The circuit's bar counts sets done, transitions included (the planner's).
  const sets = s.segments.filter((x) => x.manual).length;
  const setsProgress =
    sets === 0 ? null : s.segments.slice(0, s.index).filter((x) => x.manual).length / sets;
  if (segment.manual) {
    return {
      segment,
      next,
      clockSeconds: s.status === 'ready' ? 0 : Math.floor(elapsed),
      progress: setsProgress ?? 0,
      totalSeconds,
      finalStretch: false,
    };
  }
  const remaining = Math.max(0, segment.duration - elapsed);
  return {
    segment,
    next,
    clockSeconds: Math.ceil(remaining - 1e-6),
    progress:
      setsProgress ?? (segment.duration === 0 ? 1 : Math.min(1, elapsed / segment.duration)),
    totalSeconds,
    finalStretch:
      s.status === 'running' &&
      segment.kind === 'work' &&
      segment.duration >= 30 &&
      remaining <= 10,
  };
}

/** "m:ss". */
export function clockText(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
