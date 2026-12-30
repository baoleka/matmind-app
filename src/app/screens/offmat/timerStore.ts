/**
 * The off-mat timer's store (SPEC §7 "Off the mat", Timer): ONE session for
 * the app, at module level, so it survives switching views; the screen's
 * runner ticks it while it runs. The cues are fired here, outside render:
 *
 * - tones on the audio clock — the 3-2-1 pips and the next segment's tone are
 *   scheduled when a timed segment starts running, so they land on time even
 *   when the main thread runs late or the screen is locked; a pause, a skip,
 *   a step back or a reset cancels them; a tap that moves the session plays
 *   its tone at once; a catch-up after the page slept plays the landing
 *   segment's tone only;
 * - vibrations through `haptic()` (the Settings switch), when the session
 *   reaches a segment: `interval` for an effort, a warm-up or a set,
 *   `recover` for a recovery or a transition, `finish` at the end.
 *
 * The programme and its settings are per-device preferences
 * (`matmind.offmat-timer`); the sound switch is `matmind.offmat-sound`. The
 * run itself is kept on the device too (timerRun.ts), so a reload finds it
 * where it was, paused.
 */
import { useSyncExternalStore } from 'react';
import {
  playTones,
  primeAudio,
  resumeAudio,
  scheduleTones,
  type ScheduledTones,
  type Tone,
} from '../../pwa/audio';
import { haptic, type HapticKind } from '../../pwa/haptics';
import { createSetting } from '../settings/settingsStore';
import * as engine from './timerEngine';
import type {
  LastForce,
  PresetId,
  Segment,
  TimerConfigs,
  TimerDose,
  TimerState,
  TimerStatus,
  TimerView,
} from './timerEngine';
import { readKeptRun, writeKeptRun, type HeldRun, type TimerTarget } from './timerRun';

// ─── Preferences ─────────────────────────────────────────────────────────────

interface TimerPrefs {
  preset: PresetId;
  configs: TimerConfigs;
}

function parsePrefs(raw: string | null): TimerPrefs {
  const fallback: TimerPrefs = { preset: 'run', configs: engine.DEFAULT_CONFIGS };
  if (raw === null) return fallback;
  try {
    const value = JSON.parse(raw) as { preset?: unknown; configs?: unknown };
    const preset = engine.PRESET_IDS.find((id) => id === value.preset) ?? 'run';
    return { preset, configs: engine.cleanConfigs(value.configs) };
  } catch {
    return fallback;
  }
}

export const timerPrefs = createSetting<TimerPrefs>('matmind.offmat-timer', parsePrefs, (v) =>
  JSON.stringify(v),
);

/** Timer sounds, on by default (they are the cue when the phone is in a pocket). */
export const timerSound = createSetting<boolean>(
  'matmind.offmat-sound',
  (raw) => raw !== '0',
  (on) => (on ? '1' : '0'),
);

// ─── Cues ────────────────────────────────────────────────────────────────────

/** Louder than Rehearse's chime: these play outdoors, on a run (the planner's own tones). */
export const CUE_TONES = {
  effort: [{ frequency: 660, at: 0, duration: 0.6, peak: 0.35 }],
  recover: [{ frequency: 440, at: 0, duration: 0.45, peak: 0.3 }],
  inhale: [{ frequency: 523, at: 0, duration: 0.18 }],
  exhale: [{ frequency: 392, at: 0, duration: 0.18 }],
  pip: [{ frequency: 880, at: 0, duration: 0.09, peak: 0.25 }],
  finish: [
    { frequency: 660, at: 0, duration: 0.25, peak: 0.35 },
    { frequency: 880, at: 0.3, duration: 0.5, peak: 0.35 },
  ],
} as const satisfies Record<string, readonly Tone[]>;

function segmentTones(seg: Segment): readonly Tone[] {
  if (seg.kind === 'in') return CUE_TONES.inhale;
  if (seg.kind === 'out') return CUE_TONES.exhale;
  if (seg.kind === 'rest' || seg.kind === 'trans') return CUE_TONES.recover;
  return CUE_TONES.effort;
}

function segmentHaptic(seg: Segment): HapticKind | null {
  if (seg.kind === 'in' || seg.kind === 'out') return null;
  return seg.kind === 'rest' || seg.kind === 'trans' ? 'recover' : 'interval';
}

// ─── State ───────────────────────────────────────────────────────────────────

interface StoreState {
  preset: PresetId;
  configs: TimerConfigs;
  lastForce: LastForce;
  machine: TimerState;
  /** The session a session card started this run for ("Log to my week"). */
  target: TimerTarget | null;
  logged: boolean;
  /** When this run first started (ms): "Log to my week" files it on that day. */
  startedAt: number | null;
  /** This run's end was shown and its board left: no longer a session (review 2026-12-17). */
  endSeen: boolean;
  /**
   * The Timer view hid at its own address (a sign-in over it, StrictMode's
   * second mount): not a leave yet. The next view that shows tells.
   */
  boardHidden: boolean;
}

export interface TimerSnapshot {
  preset: PresetId;
  configs: TimerConfigs;
  status: TimerStatus;
  index: number;
  count: number;
  view: TimerView;
  target: TimerTarget | null;
  logged: boolean;
  startedAt: number | null;
  endSeen: boolean;
}

let state: StoreState | null = null;
let snapshot: TimerSnapshot | null = null;
const listeners = new Set<() => void>();
/**
 * The cues on the audio clock: their handle, the segment index whose starting
 * tone they hold (or segments.length: the finish), and when that tone starts,
 * in seconds into the schedule.
 */
let scheduled: { tones: ScheduledTones; landing: number; at: number } | null = null;

function build(preset: PresetId, configs: TimerConfigs, lastForce: LastForce): TimerState {
  return engine.initialState(engine.buildSegments(preset, configs, lastForce));
}

/**
 * The board of a run taken up again; null when its programme has no such step.
 * The settings are its own programme's: the others' may have changed since.
 */
function boardOf(run: HeldRun): StoreState | null {
  const { preset, lastForce, target, startedAt } = run;
  const configs = { ...timerPrefs.get().configs, [preset]: run.configs[preset] };
  const machine = engine.pausedAt(engine.buildSegments(preset, configs, lastForce), run);
  return machine === null
    ? null
    : {
        preset,
        configs,
        lastForce,
        machine,
        target,
        logged: false,
        startedAt,
        endSeen: false,
        boardHidden: false,
      };
}

function current(): StoreState {
  if (state === null) {
    const run = readKeptRun(Date.now());
    state = run === null ? null : boardOf(run);
  }
  if (state === null) {
    const prefs = timerPrefs.get();
    state = {
      preset: prefs.preset,
      configs: prefs.configs,
      lastForce: {},
      machine: build(prefs.preset, prefs.configs, {}),
      target: null,
      logged: false,
      startedAt: null,
      endSeen: false,
      boardHidden: false,
    };
  }
  return state;
}

function snapshotOf(s: StoreState, now: number): TimerSnapshot {
  return {
    preset: s.preset,
    configs: s.configs,
    status: s.machine.status,
    index: s.machine.index,
    count: s.machine.segments.length,
    view: engine.viewOf(s.machine, now),
    target: s.target,
    logged: s.logged,
    startedAt: s.startedAt,
    endSeen: s.endSeen,
  };
}

/** Publish when what the board shows changed (a second, a segment, a status…). */
function publish(now: number, force = false): void {
  const s = current();
  const next = snapshotOf(s, now);
  const prev = snapshot;
  const same =
    !force &&
    prev !== null &&
    prev.status === next.status &&
    prev.index === next.index &&
    prev.view.clockSeconds === next.view.clockSeconds &&
    prev.view.totalSeconds === next.view.totalSeconds &&
    prev.view.finalStretch === next.view.finalStretch &&
    prev.logged === next.logged &&
    prev.endSeen === next.endSeen;
  if (same) return;
  snapshot = next;
  for (const fn of listeners) fn();
}

function savePrefs(s: StoreState): void {
  timerPrefs.set({ preset: s.preset, configs: s.configs });
}

function cancelCues(): void {
  scheduled?.tones.cancel();
  scheduled = null;
}

/** Schedule the running segment's 3-2-1 and the next segment's tone (or the finish). */
function scheduleCues(now: number): void {
  cancelCues();
  const m = current().machine;
  const seg = m.segments[m.index];
  if (m.status !== 'running' || seg === undefined || seg.manual || !timerSound.get()) return;
  const left = (seg.duration * 1000 - engine.segmentElapsed(m, now)) / 1000;
  if (left <= 0) return;
  const tones: Tone[] = [];
  if (seg.duration >= 10) {
    for (const k of [3, 2, 1]) {
      if (left - k > 0.05) tones.push(...CUE_TONES.pip.map((t) => ({ ...t, at: left - k })));
    }
  }
  const next = m.segments[m.index + 1];
  const nextTones = next === undefined ? CUE_TONES.finish : segmentTones(next);
  tones.push(...nextTones.map((t) => ({ ...t, at: t.at + left })));
  scheduled = { tones: scheduleTones(tones, 0), landing: m.index + 1, at: left };
}

/** A segment's own cues, now: its vibration, and its tone unless muted. */
function cueSegment(seg: Segment): void {
  const kind = segmentHaptic(seg);
  if (kind !== null) haptic(kind);
  if (timerSound.get()) playTones(segmentTones(seg));
}

/**
 * The cues of what a transition did: the landing segment's (or the
 * finish's) only. Returns true when the schedule already covered its tone —
 * a step whose time ran out, one at a time, and whose scheduled tone has
 * begun (`ringing`): that tone is sounding now.
 */
function fireCues(events: readonly engine.TimerEvent[], ringing: number | null): boolean {
  const landing = events[events.length - 1];
  if (landing === undefined) return false;
  const m = current().machine;
  if (landing.type === 'finish') {
    haptic('finish');
    const covered = events.length === 1 && ringing === m.segments.length;
    if (!covered && timerSound.get()) playTones(CUE_TONES.finish);
    return covered;
  }
  const seg = m.segments[landing.index];
  if (seg === undefined) return false;
  const kind = segmentHaptic(seg);
  if (kind !== null) haptic(kind);
  const covered = landing.natural && events.length === 1 && ringing === landing.index;
  if (!covered && timerSound.get()) playTones(segmentTones(seg));
  return covered;
}

function apply(transition: engine.Transition, now: number): void {
  // The segment whose scheduled tone has BEGUN on the audio clock. A clock
  // that froze while the page was hidden lags the wall clock: the boundary
  // it passed has not sounded yet, so it is not covered — its schedule is
  // cancelled below and the landing cue plays now (review of section 5).
  const ringing =
    scheduled !== null && scheduled.tones.reached(scheduled.at) ? scheduled.landing : null;
  current().machine = transition.state;
  const covered = transition.events.length > 0 && fireCues(transition.events, ringing);
  if (covered) {
    // Its tone (or the finish chime) started on the audio clock a moment ago:
    // let it ring — release the handle, never cancel it (review of section 4).
    scheduled = null;
  }
  // Re-aim the cues from where the session now is (a resume, a new segment,
  // the end — tones already played are past; the future ones are replaced).
  scheduleCues(now);
  if (transition.events.length > 0) keepRun(now);
  publish(now, true);
}

/** Time passes; true when a transition was applied (the cues re-aimed). */
function advanceTime(now: number): boolean {
  const s = current();
  if (s.machine.status !== 'running') return false;
  const transition = engine.tick(s.machine, now);
  if (transition.events.length > 0) {
    apply(transition, now);
    return true;
  }
  publish(now);
  return false;
}

/** A session is under way (started, not finished): its settings are locked. */
function underWay(s: StoreState): boolean {
  return s.machine.status === 'running' || s.machine.status === 'paused';
}

/** Ended with something to log, and not in the week yet (a breathing has nothing). */
const toLog = (s: Pick<TimerSnapshot, 'status' | 'preset' | 'logged'>): boolean =>
  s.status === 'done' && !s.logged && engine.PRESET_KIND[s.preset] !== null;

/** The run on the board, paused at `now`; null when it holds none that would be missed. */
function heldRun(s: StoreState, now: number): HeldRun | null {
  const { preset, configs, lastForce, target, startedAt, logged } = s;
  // In the week already, even taken a step back since: nothing to log twice.
  if (startedAt === null || logged) return null;
  // A tick may be late: the step it is really at.
  const machine = engine.pause(engine.tick(s.machine, now).state, now);
  const { index, segAcc, totalAcc, status } = machine;
  if (status !== 'paused' && !toLog({ status, preset, logged })) return null;
  return { preset, configs, lastForce, target, startedAt, index, segAcc, totalAcc };
}

/** What a reload would lose, on the device; an end you have left is no session any more. */
function keepRun(now: number): void {
  const s = current();
  writeKeptRun(s.endSeen ? null : heldRun(s, now), now);
}

/** Reset the session to the current programme and settings. */
function rebuild(now: number): void {
  writeKeptRun(null, now);
  cancelCues();
  const s = current();
  s.machine = build(s.preset, s.configs, s.lastForce);
  s.logged = false;
  s.startedAt = null;
  s.endSeen = false;
  publish(now, true);
}

// ─── The store ───────────────────────────────────────────────────────────────

/** The Timer view's address: the runner's way back, and what a leave is judged by. */
export const TIMER_VIEW_PATH = '/offmat/timer';

/**
 * The address is still the timer's. A sign-in over the board, or StrictMode's
 * second mount, cleans the view's effects up without leaving it.
 */
export function onTimerViewPath(): boolean {
  const view = (globalThis as { window?: { location?: { pathname?: unknown } } }).window;
  return view?.location?.pathname === TIMER_VIEW_PATH;
}

export const timer = {
  subscribe(fn: () => void): () => void {
    listeners.add(fn);
    return () => {
      listeners.delete(fn);
    };
  },
  getSnapshot(): TimerSnapshot {
    if (snapshot === null) snapshot = snapshotOf(current(), 0);
    return snapshot;
  },
  isRunning(): boolean {
    return current().machine.status === 'running';
  },
  /** False when switching while running: the caller says "pause first". */
  selectPreset(preset: PresetId, now: number): boolean {
    const s = current();
    // The same programme changes nothing — its session, its target (review of
    // section 4) —, running too: it is no switch (review of section 5).
    if (preset === s.preset) return true;
    if (s.machine.status === 'running') return false;
    s.preset = preset;
    s.target = null;
    savePrefs(s);
    rebuild(now);
    return true;
  },
  /**
   * Move one setting of the current programme by `steps` steps. False while a
   * session is under way — paused too: a change would rebuild it silently
   * (review of section 4); "Start again" first.
   */
  tweak(key: string, steps: number, now: number): boolean {
    const s = current();
    if (underWay(s)) return false;
    s.configs = engine.tweakConfigs(s.configs, s.preset, key, steps);
    savePrefs(s);
    rebuild(now);
    return true;
  },
  /** Set the current programme to this week's dose (false while under way, as `tweak`). */
  applyDose(dose: TimerDose, now: number): boolean {
    const s = current();
    if (underWay(s)) return false;
    s.configs = engine.withDose(s.configs, s.preset, dose);
    savePrefs(s);
    rebuild(now);
    return true;
  },
  /**
   * A session card's "Start timer": its programme at the week's dose, for
   * that session. A session under way is never replaced behind the user's
   * back (review of section 6): 'kept' — it is that very session, shown as
   * it is; 'running' — another one runs ("pause it first"); 'busy' — another
   * one is paused, kept unless `replace` (the user's explicit choice).
   */
  prepareSession(
    input: { preset: PresetId; dose: TimerDose; target: TimerTarget; lastForce: LastForce },
    now: number,
    replace = false,
  ): 'prepared' | 'kept' | 'running' | 'busy' {
    const s = current();
    const same =
      s.target !== null &&
      s.target.monday === input.target.monday &&
      s.target.session === input.target.session;
    if (underWay(s) && same) return 'kept';
    if (s.machine.status === 'running') return 'running';
    if (s.machine.status === 'paused' && !replace) return 'busy';
    s.preset = input.preset;
    s.configs = engine.withDose(s.configs, input.preset, input.dose);
    s.lastForce = input.lastForce;
    s.target = input.target;
    savePrefs(s);
    rebuild(now);
    return 'prepared';
  },
  /** The circuit recalls the latest reps ("Last time: 12 reps"); rebuilt while not started. */
  setLastForce(lastForce: LastForce, now: number): void {
    const s = current();
    if (JSON.stringify(s.lastForce) === JSON.stringify(lastForce)) return;
    s.lastForce = lastForce;
    if (s.machine.status === 'ready' && s.preset === 'force') rebuild(now);
  },
  start(now: number): void {
    primeAudio();
    const s = current();
    // A fresh run (from the start, or Play on the finished board) is a new
    // one to log (review of section 4).
    if (s.machine.status === 'ready' || s.machine.status === 'done') {
      s.logged = false;
      s.startedAt = now;
      s.endSeen = false;
    }
    apply(engine.start(s.machine, now), now);
  },
  pause(now: number): void {
    cancelCues();
    current().machine = engine.pause(current().machine, now);
    keepRun(now);
    publish(now, true);
  },
  toggle(now: number): void {
    if (current().machine.status === 'running') timer.pause(now);
    else timer.start(now);
  },
  skip(now: number): void {
    primeAudio();
    cancelCues();
    apply(engine.skip(current().machine, now), now);
  },
  back(now: number): void {
    cancelCues();
    const s = current();
    const m = engine.back(s.machine, now);
    s.machine = m;
    // Taken back from its end: the next end is one to see again, a session
    // until its board is left (review 2026-12-17).
    if (m.status !== 'done') s.endSeen = false;
    // A tap that moves a running session cues where it lands, as a skip does.
    const seg = m.segments[m.index];
    if (m.status === 'running' && seg !== undefined) cueSegment(seg);
    scheduleCues(now);
    keepRun(now);
    publish(now, true);
  },
  reset(now: number): void {
    rebuild(now);
  },
  /**
   * The run on the board, as `takeUp` gives it back; null when taking it off
   * loses nothing: not started, in the week already, a breathing that ended.
   */
  hold(now: number): HeldRun | null {
    return heldRun(current(), now);
  },
  /**
   * An Undo: `run` is on the board again, paused where it was. Gives back, as
   * `hold` does, the one begun since that it takes the place of.
   */
  takeUp(run: HeldRun, now: number): HeldRun | null {
    const board = boardOf(run);
    if (board === null) return null;
    const instead = timer.hold(now);
    cancelCues();
    state = { ...board, boardHidden: current().boardHidden };
    savePrefs(state);
    keepRun(now);
    publish(now, true);
    return instead;
  },
  /**
   * The page goes: it may not come back. One that does not run was kept as it
   * stopped: written again, it would undo what another tab did with it since.
   */
  keep(now: number): void {
    if (timer.isRunning()) keepRun(now);
  },
  setDone(now: number): void {
    primeAudio();
    cancelCues();
    const s = current();
    if (s.machine.status === 'ready') s.startedAt = now;
    apply(engine.setDone(s.machine, now), now);
  },
  /** Time passes (the runner, every 250 ms while running). */
  tick(now: number): void {
    advanceTime(now);
  },
  /** The page is visible again: catch up, wake the audio, re-aim the cues (once). */
  visible(now: number): void {
    void resumeAudio();
    if (current().machine.status !== 'running') return;
    if (!advanceTime(now)) scheduleCues(now);
  },
  /** The sound switch changed: re-aim (or drop) the scheduled cues. */
  soundChanged(on: boolean, now: number): void {
    timerSound.set(on);
    if (on) primeAudio();
    scheduleCues(now);
  },
  /**
   * The run that started at `startedAt` is in the week. False — nothing
   * marked — when the board holds another run by now (Play or "Start again"
   * while the write was in flight: review of section 5).
   */
  markLogged(now: number, startedAt: number | null): boolean {
    const s = current();
    if (s.startedAt !== startedAt || s.machine.status !== 'done') return false;
    s.logged = true;
    keepRun(now);
    publish(now, true);
    return true;
  },
  /**
   * The Timer view is left with this run's end on its board: seen, so it is no
   * longer a session (the tab bar and the header come back). Its board still
   * offers "Log to my week". A run under way is not touched.
   */
  leaveEnd(now: number): void {
    const s = current();
    if (s.machine.status !== 'done' || s.endSeen) return;
    s.endSeen = true;
    keepRun(now);
    publish(now, true);
  },
  /** The Timer view hides at its own address: whether it was left, the next one to show tells. */
  hideBoard(): void {
    current().boardHidden = true;
  },
  /**
   * A Timer view shows. The one that hid, shown again, was not left; a new one
   * means the hidden one went while hidden (Back on the unlock screen moves
   * the hidden routes), with no cleanup left to run: its board was left
   * (review 2026-12-17).
   */
  showBoard(fresh: boolean, now: number): void {
    const s = current();
    const left = fresh && s.boardHidden;
    s.boardHidden = false;
    if (left) timer.leaveEnd(now);
  },
};

/** The timer as React reads it (re-renders once a second while running). */
export function useTimer(): TimerSnapshot {
  return useSyncExternalStore(timer.subscribe, timer.getSnapshot, timer.getSnapshot);
}

/**
 * A session is on the Timer view: under way (running or paused), or ended
 * with something to log, not logged yet and its board not left since. A
 * breathing has nothing to log: once ended, it is no session (review
 * 2026-12-17). Read alone, so the screen around it does not render with
 * every second.
 */
export const timerInSession = (): boolean => {
  const snap = timer.getSnapshot();
  return snap.status === 'running' || snap.status === 'paused' || (toLog(snap) && !snap.endSeen);
};

export function useTimerInSession(): boolean {
  return useSyncExternalStore(timer.subscribe, timerInSession, timerInSession);
}

/** Test seam: what a reload does — the next read finds the run the device kept. */
export function reloadTimerForTesting(): void {
  cancelCues();
  state = null;
  snapshot = null;
}

/** Test seam: forget the session (the next read rebuilds it from the prefs). */
export function resetTimerForTesting(): void {
  reloadTimerForTesting();
  writeKeptRun(null, 0);
}
