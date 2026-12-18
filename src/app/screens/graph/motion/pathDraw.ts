/**
 * Route draw driver (Phase 2 spec §3.8 / §4.6 / §5.3, REQ-tour-4, REQ-quiz-*):
 * a revealed tour step's `pe_` then `le_` edge, and the quiz answer after a
 * pick, DRAW in along their length instead of popping in.
 *
 * One `MotionValue<number>` per edge id (0 = nothing drawn, 1 = fully drawn),
 * created lazily and kept for the life of the screen — like the cluster
 * registry — so a route that leaves the map and comes back reads the same
 * progress. The lines' layer maps it onto the path's drawn length
 * (lines/LinesLayer.tsx); the reducer never sees it (spec §0 rule 3).
 *
 * The effect runner calls `runDraw` / `resetDraw` synchronously inside
 * `dispatch`, before `notify()`: the commit that first shows the overlay
 * already reads the value the animation starts from.
 *
 * Interruption is retargeting (spec §4.6): `animate()` on a MotionValue that
 * is still moving stops the old animation and continues from the current
 * value and velocity, so Next before a draw finished keeps drawing, Prev never
 * resets anything (it emits no draw effect), and a loop wrap resets
 * (150 ms, exits faster than entries) and then redraws.
 *
 * Reduced motion: no draw — the value jumps, so the edge simply appears or
 * vanishes (rule sheet "edges appear / vanish").
 */
import { animate, motionValue } from 'motion/react';
import type { MotionValue } from 'motion/react';
import { easings, type CubicBezier } from '../../../ui/motion';

/** 300 ms per edge, the next one 150 ms later (`le_` after `pe_`), reset 150 ms. */
export const DRAW = { ms: 300, staggerMs: 150, outMs: 150 } as const;

/** The part of motion's playback controls the driver needs. */
export interface DrawControls {
  stop(): void;
}

/** motion's `animate(value, to, options)` — injectable so tests record the schedule. */
export type DrawAnimate = (
  value: MotionValue<number>,
  to: number,
  options: { delay: number; duration: number; ease: CubicBezier },
) => DrawControls;

export interface DrawOptions {
  reduced: boolean;
  animate?: DrawAnimate;
}

const motionAnimate: DrawAnimate = (value, to, options) => animate(value, to, options);

const values = new Map<string, MotionValue<number>>();
const running = new Map<string, DrawControls>();

/** Keeps a draw value observed (see `drawProgress`). */
const KEEP_ALIVE = (): void => undefined;

/**
 * The (lazily created, initially 0) draw progress of `edgeId`.
 *
 * The value holds one permanent change listener (like the cluster registry's
 * per-child subscriptions): motion stops a MotionValue's animation when it
 * has no listener left at the next frame (`stopIfUnobserved`), and an overlay
 * can unmount while its edge draws (e.g. culled by `onlyRenderVisibleElements`
 * while the step's camera moves) — which froze the draw at its first frame in
 * the P2-T4 browser pass. The listener dies with the value in `clearDraws`.
 */
export function drawProgress(edgeId: string): MotionValue<number> {
  const existing = values.get(edgeId);
  if (existing !== undefined) return existing;
  const created = motionValue(0);
  created.on('change', KEEP_ALIVE);
  values.set(edgeId, created);
  return created;
}

function stopRunning(edgeId: string): void {
  running.get(edgeId)?.stop();
  running.delete(edgeId);
}

/**
 * Draw `edgeIds` in, in order: the i-th starts `i · 150 ms` after the call and
 * takes 300 ms (ease-out). Reduced motion: every edge is simply drawn.
 */
export function runDraw(edgeIds: readonly string[], o: DrawOptions): void {
  const run = o.animate ?? motionAnimate;
  edgeIds.forEach((id, i) => {
    const value = drawProgress(id);
    stopRunning(id);
    if (o.reduced) {
      value.jump(1);
      return;
    }
    running.set(
      id,
      run(value, 1, {
        delay: (i * DRAW.staggerMs) / 1000,
        duration: DRAW.ms / 1000,
        ease: easings.easeOut,
      }),
    );
  });
}

/** Un-draw `edgeIds` together over 150 ms (accelerating out). Reduced motion: gone at once. */
export function resetDraw(edgeIds: readonly string[], o: DrawOptions): void {
  const run = o.animate ?? motionAnimate;
  for (const id of edgeIds) {
    const value = drawProgress(id);
    stopRunning(id);
    if (o.reduced) {
      value.jump(0);
      continue;
    }
    running.set(id, run(value, 0, { delay: 0, duration: DRAW.outMs / 1000, ease: easings.accel }));
  }
}

/** Stop every draw and forget every value (screen unmount). */
export function clearDraws(): void {
  for (const controls of running.values()) controls.stop();
  running.clear();
  values.clear();
}
