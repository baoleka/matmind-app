/**
 * Haptics via navigator.vibrate — no-op where unavailable (SPEC §8).
 *
 * The one choke point for every vibration: the Settings "Haptics" switch
 * (screens/settings/hapticsStore.ts, phase4 spec S-3) is honoured HERE, so
 * no call site checks it and none can forget to.
 */
import { getHapticsEnabled } from '../screens/settings/hapticsStore';

export type HapticKind =
  | 'tick'
  | 'success'
  | 'warn'
  | 'confirm'
  | 'complete'
  | 'interval'
  | 'recover'
  | 'finish';

export const HAPTIC_PATTERNS: Record<HapticKind, number | number[]> = {
  tick: 10,
  success: [15, 30, 15],
  warn: [40, 40, 40],
  /** A remembered grade (GradeRow q ≥ 3, plan §3.2): a failure is never punished physically. */
  confirm: 12,
  /** A completed session (plan §3.2 "20ms session completion"). */
  complete: 20,
  /**
   * The off-mat timer (SPEC §7 "Off the mat"), felt in a pocket on a run: an
   * effort or a set begins, a recovery or a transition begins, the session
   * ends — the planner's own patterns.
   */
  interval: 350,
  recover: 200,
  finish: [200, 100, 400],
};

export function haptic(kind: HapticKind): void {
  if (!getHapticsEnabled()) return;
  if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    // Some browsers throw when vibrating without a user gesture — never let
    // haptics break an interaction.
    try {
      navigator.vibrate(HAPTIC_PATTERNS[kind]);
    } catch {
      /* no-op */
    }
  }
}
