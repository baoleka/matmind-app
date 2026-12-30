/**
 * A run of the timer as it can be taken up again (SPEC §7 "Off the mat",
 * Timer): the one "Start again" or another programme took off the board (its
 * Undo), and the one a reload, or Android closing the app in the middle of a
 * session, would lose. It always comes back paused: nobody knows what was done
 * in between.
 *
 * `matmind.offmat-run` holds the second kind, written at each step and pause
 * and as the page goes. Nothing is there for a run in the week already,
 * started over, or left at its end.
 */
import { OFF_SESSION_IDS, type OffSessionId } from '../../../shared/offmatEntry';
import { createSetting } from '../settings/settingsStore';
import {
  cleanConfigs,
  PRESET_IDS,
  type LastForce,
  type PresetId,
  type TimerConfigs,
} from './timerEngine';

/** The session of the week a session card started the run for ("Log to my week"). */
export interface TimerTarget {
  monday: string;
  session: OffSessionId;
}

export interface HeldRun {
  preset: PresetId;
  configs: TimerConfigs;
  lastForce: LastForce;
  target: TimerTarget | null;
  /** When it first started (ms): the day it is logged on. */
  startedAt: number;
  /** The step it was at; past the last one, its end. */
  index: number;
  /** Ms into that step, and into the session. */
  segAcc: number;
  totalAcc: number;
}

/** Past that, a session is over, whatever its clock says. */
export const RUN_KEPT_MS = 6 * 60 * 60_000;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isMs = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;

function cleanTarget(value: unknown): TimerTarget | null {
  if (!isRecord(value) || typeof value.monday !== 'string') return null;
  const session = OFF_SESSION_IDS.find((id) => id === value.session);
  return session === undefined ? null : { monday: value.monday, session };
}

function parseRun(raw: string | null): { run: HeldRun; at: number } | null {
  if (raw === null || raw === '') return null;
  try {
    const kept: unknown = JSON.parse(raw);
    if (!isRecord(kept) || !isRecord(kept.run) || !isMs(kept.at)) return null;
    const { preset: name, configs, lastForce, target, startedAt, index } = kept.run;
    const { segAcc, totalAcc } = kept.run;
    const preset = PRESET_IDS.find((id) => id === name);
    if (preset === undefined || !isMs(startedAt) || !isMs(index) || !Number.isInteger(index)) {
      return null;
    }
    if (!isMs(segAcc) || !isMs(totalAcc)) return null;
    const run: HeldRun = {
      preset,
      configs: cleanConfigs(configs),
      lastForce: isRecord(lastForce)
        ? (Object.fromEntries(Object.entries(lastForce).filter(([, n]) => isMs(n))) as LastForce)
        : {},
      target: cleanTarget(target),
      startedAt,
      index,
      segAcc,
      totalAcc,
    };
    return { run, at: kept.at };
  } catch {
    return null;
  }
}

const keptRun = createSetting<{ run: HeldRun; at: number } | null>(
  'matmind.offmat-run',
  parseRun,
  (kept) => (kept === null ? '' : JSON.stringify(kept)),
);

/** The run a reload interrupted; null when there is none, or it is too old. */
export function readKeptRun(now: number): HeldRun | null {
  const kept = keptRun.get();
  return kept !== null && now - kept.at <= RUN_KEPT_MS ? kept.run : null;
}

/** Keeps the run on the board; null lets go of the one kept before. */
export function writeKeptRun(run: HeldRun | null, now: number): void {
  if (run !== null) keptRun.set({ run, at: now });
  else if (keptRun.get() !== null) keptRun.set(null);
}
