/**
 * Explicit-move driver (Phase 1 spec §5.5, correction C2): the ONLY thing on
 * the graph that moves a position. Two things move them: the folds that make
 * room for an open strip (layout/drawn.ts), and an auto-arrange.
 *
 * Why a driver and not a tween of `node.position`: the flow is controlled, so
 * a per-frame `setNodes` would route through `onNodesChange` → model rebuild →
 * every node re-rendering on every frame. Instead the reducer commits the
 * FINAL map in one go (React Flow puts each wrapper at its destination) and
 * this module animates the inner `<motion.div>` of each moving position from
 * `(from − to)` back to `0`. The lines read the same progress: they are on the
 * closed map, so part-way through they are simply drawn through folds that are
 * part-way open (`shownFolds`), and they never leave their stations.
 *
 * `runMoves` is called synchronously inside the same `dispatch` that sets the
 * new map, before `notify()` — the first painted frame therefore shows the
 * wrappers at their destination with the inner divs offset back to the start.
 * A run that interrupts another starts from where things ARE (the old run's
 * rest is added to the new one), so a second tap never makes the map jump.
 *
 * Reduced motion clears the registry and jumps to 1: the new map is simply
 * there (plan §4.7 "stages 1 & 3 only").
 */
import { animate, cubicBezier, motionValue } from 'motion/react';
import type { AnimationPlaybackControls, MotionValue } from 'motion/react';
import type { XY } from '../geometry';
import type { Move } from '../layout/arrange';
import { mixFolds, type Fold, type FoldRun } from '../layout/drawn';
import { easings } from '../../../ui/motion';

/** 400 ms `easeOut` (plan §4.7); the ease is applied when the value is READ. */
export const MOVE = { ms: 400, ease: easings.easeOut } as const;

const easeFn = cubicBezier(...MOVE.ease);

/** `MOVE.ease` as a function — the same curve the CSS `--ease-out` token draws. */
export function easeMove(p: number): number {
  return easeFn(p < 0 ? 0 : p > 1 ? 1 : p);
}

/** 1 = idle. A run jumps it to 0 and animates linearly back to 1. */
const progress = motionValue(1);

/** `from − to` per moving position id; empty while idle. */
const deltas = new Map<string, XY>();

/** The folds' run, when folds are what moves. */
let folding: FoldRun | null = null;

let controls: AnimationPlaybackControls | null = null;

/** The shared move progress (subscribe once per position node / edge). */
export function moveProgress(): MotionValue<number> {
  return progress;
}

/** How far `id` still has to travel at progress 0, or null when it is not moving. */
export function moveDelta(id: string): XY | null {
  return deltas.get(id) ?? null;
}

/** The folds as they are on screen now, on their way to `target`. */
export function shownFolds(target: readonly Fold[]): readonly Fold[] {
  return folding === null ? target : mixFolds(folding.from, folding.to, easeMove(progress.get()));
}

/**
 * Start a run. `onSettled` fires on completion only (facts-motion G-M7), and
 * needs no dispatch of its own — the reducer's scheduled `arrange/stage` is
 * independent, so a cancelled run simply never reports.
 */
export function runMoves(
  moves: readonly Move[],
  o: { ms: number; reduced: boolean; folds?: FoldRun | null; onSettled: () => void },
): void {
  controls?.stop();
  controls = null;
  // Where everything is, before the new run is written over the old one.
  const left = 1 - easeMove(progress.get());
  const rest = [...deltas].map(([id, d]) => [id, { x: d.x * left, y: d.y * left }] as const);
  const foldsNow = o.folds == null ? [] : shownFolds(o.folds.from);
  deltas.clear();
  folding = null;
  if (o.reduced || moves.length === 0) {
    progress.jump(1);
    o.onSettled();
    return;
  }
  for (const [id, d] of rest) deltas.set(id, d);
  for (const { id, from, to } of moves) {
    const was = deltas.get(id) ?? { x: 0, y: 0 };
    deltas.set(id, { x: was.x + from.x - to.x, y: was.y + from.y - to.y });
  }
  if (o.folds != null) folding = { from: foldsNow, to: o.folds.to };
  progress.jump(0);
  controls = animate(progress, 1, {
    duration: Math.max(0, o.ms) / 1000,
    // Linear: `easeMove` is applied by every reader (node divs and edges) so
    // the wrapper, the inner div and the edge anchors stay in lockstep.
    ease: 'linear',
    onComplete: () => {
      controls = null;
      deltas.clear();
      folding = null;
      o.onSettled();
    },
  });
}

/** Drop the registry and park the progress at 1 (GraphScreen unmount). */
export function clearMoves(): void {
  controls?.stop();
  controls = null;
  deltas.clear();
  folding = null;
  progress.jump(1);
}
