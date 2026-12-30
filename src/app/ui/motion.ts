/**
 * Motion presets (plan §3.1 "Motion"): the ONE place springs, durations and
 * easings live for motion/react consumers. CSS transitions read the matching
 * tokens in tokens.css (--dur-*, --ease-*); the numbers here mirror them so a
 * JS-driven and a CSS-driven element moving together feel like one system.
 *
 * Springs are M3-derived (stiffness / damping, mass 1). Damping ratio
 * ζ = damping / (2·√stiffness) tells you the character:
 *   ζ ≈ 0.9  — settles quickly, a hint of life, no visible bounce
 *   ζ ≈ 0.8  — visible overshoot (only where a gesture "lands")
 *   ζ = 1.0  — critically damped, never overshoots (colour, opacity)
 *
 * Reduced motion is NOT handled here: `<MotionConfig reducedMotion>` in
 * App.tsx (OS preference or the in-app toggle, see
 * screens/settings/motionStore.ts) turns transform/layout animations into
 * instant sets while opacity/colour still tween.
 */
import type { Transition } from 'motion/react';

/**
 * Spring presets — pick by what moves, not by taste:
 *
 * - `uiFast`  press feedback, toggles, chips, checkmarks (ζ 0.90, ~100 ms
 *             settle). Anything the finger is touching right now.
 * - `ui`      tab-bar pill (`layoutId`), layout shifts, list reorders,
 *             card enter/exit (ζ 0.91, ~250 ms).
 * - `uiSlow`  panel resize, graph side panel, big surfaces that travel far
 *             (ζ 0.90, ~450 ms).
 * - `gesture` sheet snap / dismiss after a drag, drag release, celebrations
 *             (ζ 0.80 — the one preset with visible overshoot, so the sheet
 *             visibly "lands").
 * - `effects` colour, opacity, blur — non-transform values that must never
 *             overshoot (ζ 1.0, critically damped).
 */
export const springs = {
  uiFast: { type: 'spring', stiffness: 1400, damping: 67 },
  ui: { type: 'spring', stiffness: 700, damping: 48 },
  uiSlow: { type: 'spring', stiffness: 300, damping: 31 },
  gesture: { type: 'spring', stiffness: 380, damping: 31 },
  effects: { type: 'spring', stiffness: 1600, damping: 80 },
} as const satisfies Record<string, Transition>;

export type SpringPreset = keyof typeof springs;

/**
 * `gesture`, for a sheet on its way out: aimed twice its `restDelta` past the
 * edge of the screen (Sheet.tsx), it is over as soon as the sheet is out of
 * sight, shadow included. A modal sheet holds the page behind until it is gone,
 * and aimed at the edge itself it settled there, unseen, for 0.3 s more: a tap
 * in that time was lost.
 */
export const sheetExitSpring = {
  ...springs.gesture,
  restDelta: 32,
  restSpeed: 10_000,
} as const satisfies Transition;

/**
 * The graph camera spring (Phase 1 spec §6; plan §4.7 "camera to node /
 * chain step: pan + zoom as ONE spring, 450 ms, bounce 0.1"). Kept apart from
 * `springs`: it is duration-based (`visualDuration` / `bounce`, ζ = 0.9) so
 * a retargeted camera reads as the same 450 ms whatever the distance, and it
 * carries tight rest thresholds because it drives a flow-space centre and
 * log2(zoom), where the default rest window is a visible final hop.
 * Consumed through motion/camera.ts `CAMERA_SPRING` by the CameraDriver.
 */
export const cameraSpring = {
  type: 'spring',
  visualDuration: 0.45,
  bounce: 0.1,
  restDelta: 0.001,
  restSpeed: 0.01,
} as const satisfies Transition;

/**
 * Durations in SECONDS (motion/react's unit) — same values as the CSS
 * --dur-* tokens (80 / 150 / 220 / 320 / 500 ms).
 *
 * - `instant` state flips the eye should barely register (press tint)
 * - `fast`    hover / focus / small opacity changes
 * - `base`    the default tween: reveals, crossfades, most enters
 * - `slow`    large surfaces fading or blurring in
 * - `sheet`   sheet open/close when NOT spring-driven (e.g. reduced motion)
 */
export const durations = {
  instant: 0.08,
  fast: 0.15,
  base: 0.22,
  slow: 0.32,
  sheet: 0.5,
} as const;

export type DurationPreset = keyof typeof durations;

/** Cubic-bezier control points, the shape motion/react's `ease` accepts. */
export type CubicBezier = [number, number, number, number];

/**
 * Easings — same curves as the CSS --ease-* tokens (M3 "emphasized" family):
 *
 * - `easeOut` standard: element already on screen changing state
 * - `decel`   entering: starts fast, lands softly (reveals, enters)
 * - `accel`   exiting: leaves quickly without lingering
 * - `sheet`   sheet travel when tweened rather than sprung
 */
export const easings: Record<'easeOut' | 'decel' | 'accel' | 'sheet', CubicBezier> = {
  easeOut: [0.2, 0, 0, 1],
  decel: [0.05, 0.7, 0.1, 1],
  accel: [0.3, 0, 0.8, 0.15],
  sheet: [0.32, 0.72, 0, 1],
};

export type EasingPreset = keyof typeof easings;

/**
 * Tween built from the presets, for values that should not spring (opacity,
 * blur, colour). `tween('base', 'decel')` is the review-reveal transition.
 */
export function tween(
  duration: DurationPreset = 'base',
  ease: EasingPreset = 'easeOut',
): Transition {
  return { type: 'tween', duration: durations[duration], ease: easings[ease] };
}
