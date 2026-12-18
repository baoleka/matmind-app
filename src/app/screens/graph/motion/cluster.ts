/**
 * Emergence / collapse driver (Phase 1 spec §3.5 + §5.4, design plan §4.7).
 *
 * ONE `MotionValue` per position drives its whole cluster: `progress` runs
 * 0 → 1 linearly for the full emergence window and each child derives its
 * own eased `local` value from it (`childProgress`), so a strip of eight
 * techniques costs one animation and eight cheap subscriptions instead of
 * eight animations. The staggered ease lives in `childProgress` rather than
 * in per-child delays because a retarget (collapse interrupted by a second
 * tap) then needs no bookkeeping: `animate()` on the same MotionValue
 * inherits the current value and velocity — free interruption.
 *
 * `runCluster` is called by the effect runner SYNCHRONOUSLY inside `dispatch`
 * (before `notify()`), so the commit that first mounts the technique nodes
 * already reads `local ≈ 0` — children never flash at their final slot.
 * Settling always goes through `onComplete`, never `onStop` (facts-motion
 * G-M7): an interrupted collapse must not dispatch `cluster/settled(0)` and
 * unmount children the user just re-expanded.
 *
 * Both directions ease OUT in time (plan §4.7): the progress runs linearly
 * and a collapse maps it through `1 − ease(1 − p)`, so the strip starts folding
 * the instant it is tapped — `ease(p)` read backwards is an ease-IN, which
 * froze the strip for ~100 ms and then snapped it shut.
 *
 * A retarget (tap again mid-run) snapshots every child's current local value
 * and the progress it was reached at (`origin`), and the new run interpolates
 * FROM that snapshot, so no child ever jumps: the entry and collapse curves
 * differ (stagger vs none), and without the snapshot switching curves at the
 * same progress moved every child at once.
 *
 * `reduced` and `bulk` collapse the whole thing to a linear 150 ms opacity
 * fade (plan §4.7 "reduced motion → opacity only"; the ≤ 40 animated element
 * cap for bulk actions such as Expand all).
 *
 * No React and no DOM: the node components only read the MotionValues.
 */
import { animate, cubicBezier, motionValue } from 'motion/react';
import type { AnimationPlaybackControls, MotionValue } from 'motion/react';
import type { XY } from '../geometry';

/** Entry timing: 250 ms per child, 30 ms stagger, capped at the 8th child. */
export const EMERGE = { per: 250, stagger: 30, cap: 8, ease: [0.23, 1, 0.32, 1] } as const;

/** Exits are faster than entries and un-staggered (plan §4.7). */
export const COLLAPSE = { total: 180, ease: [0.23, 1, 0.32, 1] } as const;

/** Bulk (Expand all / filters) and reduced motion: one linear opacity fade. */
export const BULK = { total: 150 } as const;

/** Children scale 0.9 → 1 — never from 0 (plan §4.7 rule sheet). */
export const EMERGE_SCALE_FROM = 0.9;

const ease = cubicBezier(...EMERGE.ease);

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);

/** Normalise -0, so a settled transform compares equal to a fresh 0. */
const nz = (v: number): number => (v === 0 ? 0 : v);

/** Total entry window for `n` children: `per + stagger·min(n − 1, cap − 1)`. */
export function totalIn(n: number): number {
  return EMERGE.per + EMERGE.stagger * Math.min(Math.max(n - 1, 0), EMERGE.cap - 1);
}

/**
 * Where a run started: the progress and every child's local value at that
 * moment (a retarget), so the new run leaves each child from where it IS.
 */
export interface RunOrigin {
  p: number;
  locals: ReadonlyMap<number, number>;
}

/** The timing facts a child needs to derive its own progress from the cluster's. */
export interface ChildTiming {
  dir: 'in' | 'out';
  bulk: boolean;
  reduced: boolean;
  n: number;
  /** Absent for a run from rest: `in` starts at p 0 / local 0, `out` at p 1 / local 1. */
  origin?: RunOrigin;
}

/**
 * A child's eased local progress from the cluster progress `p`. With `p0` /
 * `from` the run's origin (rest: 0 / 0 for `in`, 1 / 1 for `out`):
 * - `in`  → `from + (1 − from)·ease(clamp((q·total_in − stagger·min(i, cap − 1)) / per))`
 *           with `q = (p − p0) / (1 − p0)` — from rest, exactly the staggered entry;
 * - `out` → `from·(1 − ease((p0 − p) / p0))` — ease-out in time, no stagger
 *           (the strip folds as one); from rest, `1 − ease(1 − p)`;
 * - `bulk` / `reduced` → `p` (linear, opacity only).
 * Continuous at the start of every run: at `p = p0` each child reads `from`.
 */
export function childProgress(p: number, i: number, c: ChildTiming): number {
  if (c.bulk || c.reduced) return clamp01(p);
  const x = clamp01(p);
  if (c.dir === 'out') {
    const p0 = c.origin?.p ?? 1;
    const from = c.origin?.locals.get(i) ?? 1;
    const t = p0 > 0 ? clamp01((p0 - x) / p0) : 1;
    return from * (1 - ease(t));
  }
  const p0 = c.origin?.p ?? 0;
  const from = c.origin?.locals.get(i) ?? 0;
  const q = p0 < 1 ? clamp01((x - p0) / (1 - p0)) : 1;
  const delay = EMERGE.stagger * Math.min(i, EMERGE.cap - 1);
  return from + (1 - from) * ease(clamp01((q * totalIn(c.n) - delay) / EMERGE.per));
}

/** Milliseconds `runCluster` animates for. */
export function clusterTotalMs(dir: 'in' | 'out', o: { n: number; bulk: boolean }): number {
  if (o.bulk) return BULK.total;
  return dir === 'in' ? totalIn(o.n) : COLLAPSE.total;
}

/**
 * Transform channels for one child at local progress `local`. `delta` is
 * `parentCentre − slotCentre` in flow px, so the child starts at the parent's
 * centre and travels to its slot. `opacity` is the emergence channel ALONE
 * (retrievability rides on the `--alpha` custom property, so the rendered
 * opacity is the product) and it never comes from `scale`, which stays ≥ 0.9.
 * Reduced motion keeps the fade and drops the travel and the scale.
 */
export function emergenceTransform(
  local: number,
  delta: XY,
  reduced: boolean,
): { x: number; y: number; scale: number; opacity: number } {
  const l = clamp01(local);
  if (reduced) return { x: 0, y: 0, scale: 1, opacity: l };
  return {
    x: nz(delta.x * (1 - l)),
    y: nz(delta.y * (1 - l)),
    scale: EMERGE_SCALE_FROM + (1 - EMERGE_SCALE_FROM) * l,
    opacity: l,
  };
}

export interface Cluster extends ChildTiming {
  progress: MotionValue<number>;
  locals: Map<number, MotionValue<number>>;
  controls: AnimationPlaybackControls | null;
  /** Unsubscribe handles of the `progress → local` derivations. */
  unsubscribe: (() => void)[];
}

const clusters = new Map<string, Cluster>();

/** The (lazily created) cluster registry entry for a position id. */
export function getCluster(id: string): Cluster {
  const existing = clusters.get(id);
  if (existing !== undefined) return existing;
  const created: Cluster = {
    progress: motionValue(0),
    dir: 'in',
    bulk: false,
    reduced: false,
    n: 0,
    locals: new Map(),
    controls: null,
    unsubscribe: [],
  };
  clusters.set(id, created);
  return created;
}

/** Whether this cluster's last run was a reduced-motion one (read per frame). */
export function clusterReduced(id: string): boolean {
  const c = clusters.get(id);
  return c !== undefined && (c.reduced || c.bulk);
}

/**
 * The derived progress of child `i` of cluster `id` — created once per pair
 * and kept for the life of the screen, so a node that unmounts (collapse) and
 * mounts again (re-expand) reuses the same MotionValue.
 */
export function childLocal(id: string, i: number): MotionValue<number> {
  const c = getCluster(id);
  const existing = c.locals.get(i);
  if (existing !== undefined) return existing;
  const local = motionValue(childProgress(c.progress.get(), i, c));
  c.locals.set(i, local);
  c.unsubscribe.push(c.progress.on('change', (p) => local.set(childProgress(p, i, c))));
  return local;
}

/** Re-derive every mounted child from the current progress (after a retarget). */
function refreshLocals(c: Cluster): void {
  const p = c.progress.get();
  for (const [i, local] of c.locals) local.set(childProgress(p, i, c));
}

/**
 * Run (or retarget) a cluster. `onSettled` fires only on completion, with the
 * value the progress reached, so the caller can dispatch
 * `cluster/settled(0 | 1)`; an interrupted run stays silent.
 */
export function runCluster(
  id: string,
  dir: 'in' | 'out',
  o: { n: number; bulk: boolean; reduced: boolean; onSettled: (value: 0 | 1) => void },
): void {
  const c = getCluster(id);
  c.controls?.stop();
  c.controls = null;
  // Snapshot where every child IS before the curve changes: the new run
  // leaves from here, so an interrupted collapse / entry never jumps.
  const locals = new Map<number, number>();
  for (const [i, local] of c.locals) locals.set(i, local.get());
  c.origin = { p: c.progress.get(), locals };
  c.dir = dir;
  c.bulk = o.bulk;
  c.reduced = o.reduced;
  c.n = o.n;
  // The new dir/stagger must be visible to the children BEFORE the first
  // animated frame (with the origin above this is a no-op for mounted ones).
  refreshLocals(c);
  const target = dir === 'in' ? 1 : 0;
  const ms = clusterTotalMs(dir, { n: o.n, bulk: o.bulk || o.reduced });
  c.controls = animate(c.progress, target, {
    duration: ms / 1000,
    // Linear here: the ease and the stagger live in childProgress.
    ease: 'linear',
    onComplete: () => {
      c.controls = null;
      o.onSettled(target);
    },
  });
}

/** Drop every cluster (GraphScreen unmount). */
export function clearClusters(): void {
  for (const c of clusters.values()) {
    c.controls?.stop();
    c.controls = null;
    for (const off of c.unsubscribe) off();
    c.unsubscribe.length = 0;
    c.locals.clear();
  }
  clusters.clear();
}
