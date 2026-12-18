/**
 * A rehearsal's pace, its honest clock (paused time never counts, L5) and what
 * its summary counts (Phase 2 spec §4.5, REQ-tour-*) — PURE.
 */

export const TOUR = {
  /** Auto-pacing default / bounds, seconds per beat (plan P10). */
  pacingDefault: 4,
  pacingMin: 2,
  pacingMax: 10,
  /** The "good session — finish?" nudge after 10 unpaused minutes (plan P11). */
  nudgeMs: 600_000,
  /** Exiting with at least this many reveals offers "Log anyway". */
  exitPromptMin: 2,
} as const;

/** Honest duration (L5): wall time minus paused time, whole seconds, at least 1. */
export function tourDurationS(nowMs: number, startedAtMs: number, pausedMs: number): number {
  return Math.max(1, Math.round((nowMs - startedAtMs - pausedMs) / 1000));
}

/** The 10-minute nudge is due once: unpaused time ≥ `TOUR.nudgeMs` and not yet shown. */
export function nudgeDue(
  nowMs: number,
  startedAtMs: number,
  pausedMs: number,
  nudged: boolean,
): boolean {
  return !nudged && nowMs - startedAtMs - pausedMs >= TOUR.nudgeMs;
}

/**
 * How many of a summary's grades were written: neither a failed write nor a
 * refusal (no longer a review card, SPEC §3). The summary line and the
 * reducer's final toast both count it.
 */
export function gradedCount(g: { done: number; failed: number; refused: number }): number {
  return g.done - g.failed - g.refused;
}
