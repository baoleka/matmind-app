/**
 * Emergence / collapse timing and the move driver (Phase 1 spec §3.5 / §5.5,
 * design plan §4.7): the pure progress windows every child derives from the
 * one cluster MotionValue, the transform channels, and the deterministic
 * (synchronous) half of both registries.
 *
 * What is NOT asserted here: the animations actually running. motion drives
 * its values from `requestAnimationFrame`, which does not exist in vitest's
 * node environment, so a value never advances under test. The settle
 * semantics that depend on it (`onComplete` and never `onStop`, so an
 * interrupted collapse cannot unmount re-expanded children) are covered by
 * T7's device pass; here we pin the state the reducer and the components
 * read, plus the fact that a retarget reports nothing synchronously.
 */
import { describe, expect, it, vi } from 'vitest';
import type { Fold } from '../src/app/screens/graph/layout/drawn';
import {
  BULK,
  childLocal,
  childProgress,
  clearClusters,
  clusterReduced,
  clusterTotalMs,
  COLLAPSE,
  EMERGE,
  EMERGE_SCALE_FROM,
  emergenceTransform,
  getCluster,
  runCluster,
  totalIn,
  type ChildTiming,
} from '../src/app/screens/graph/motion/cluster';
import {
  clearMoves,
  easeMove,
  MOVE,
  moveDelta,
  moveProgress,
  runMoves,
  shownFolds,
} from '../src/app/screens/graph/motion/moves';
import { easings } from '../src/app/ui/motion';

const timing = (over: Partial<ChildTiming> = {}): ChildTiming => ({
  dir: 'in',
  bulk: false,
  reduced: false,
  n: 4,
  ...over,
});

describe('emergence constants', () => {
  it('carries the plan §4.7 numbers', () => {
    expect(EMERGE).toEqual({ per: 250, stagger: 30, cap: 8, ease: [0.23, 1, 0.32, 1] });
    expect(COLLAPSE).toEqual({ total: 180, ease: [0.23, 1, 0.32, 1] });
    expect(BULK).toEqual({ total: 150 });
    expect(EMERGE_SCALE_FROM).toBe(0.9);
  });

  it('total_in = per + stagger·min(n − 1, cap − 1), capped at the 8th child', () => {
    expect(totalIn(1)).toBe(250);
    expect(totalIn(2)).toBe(280);
    expect(totalIn(6)).toBe(400);
    expect(totalIn(8)).toBe(460);
    expect(totalIn(12)).toBe(460);
    // A childless cluster must not produce a negative window.
    expect(totalIn(0)).toBe(250);
  });

  it('bulk collapses both directions to one 150 ms fade; exits beat entries', () => {
    expect(clusterTotalMs('in', { n: 6, bulk: false })).toBe(400);
    expect(clusterTotalMs('out', { n: 6, bulk: false })).toBe(180);
    expect(clusterTotalMs('in', { n: 6, bulk: true })).toBe(BULK.total);
    expect(clusterTotalMs('out', { n: 6, bulk: true })).toBe(BULK.total);
    expect(clusterTotalMs('out', { n: 6, bulk: false })).toBeLessThan(
      clusterTotalMs('in', { n: 6, bulk: false }),
    );
  });
});

describe('childProgress windows', () => {
  it('pins each child to its own slice of the cluster progress (stagger 30)', () => {
    const c = timing({ n: 4 }); // total_in = 340
    // Child 0 opens immediately and is done after 250 of 340 ms.
    expect(childProgress(0, 0, c)).toBe(0);
    expect(childProgress(250 / 340, 0, c)).toBe(1);
    // Child 3 waits 3·30 = 90 ms before it starts moving at all.
    expect(childProgress(89 / 340, 3, c)).toBe(0);
    expect(childProgress(90 / 340, 3, c)).toBe(0);
    expect(childProgress(91 / 340, 3, c)).toBeGreaterThan(0);
    // …and finishes exactly at the end of the window (90 + 250 = 340).
    expect(childProgress(339 / 340, 3, c)).toBeLessThan(1);
    expect(childProgress(1, 3, c)).toBe(1);
    // Every child is somewhere in 0..1 at every p, and later children lag.
    for (const p of [0.1, 0.3, 0.5, 0.7, 0.9]) {
      const a = childProgress(p, 0, c);
      const b = childProgress(p, 3, c);
      expect(a).toBeGreaterThanOrEqual(b);
      expect(b).toBeGreaterThanOrEqual(0);
      expect(a).toBeLessThanOrEqual(1);
    }
  });

  it('caps the stagger at the 8th child (a 12-child fan has no 12th delay)', () => {
    const c = timing({ n: 12 }); // total_in = 460, max delay 7·30 = 210
    expect(childProgress(210 / 460, 7, c)).toBe(0);
    expect(childProgress(210 / 460, 11, c)).toBe(0);
    expect(childProgress(211 / 460, 11, c)).toBeGreaterThan(0);
    expect(childProgress(0.5, 8, c)).toBe(childProgress(0.5, 11, c));
  });

  it('collapse is un-staggered — the fan folds as one', () => {
    const c = timing({ dir: 'out', n: 6 });
    for (const p of [0, 0.25, 0.5, 0.75, 1]) {
      expect(childProgress(p, 0, c)).toBe(childProgress(p, 5, c));
    }
    expect(childProgress(0, 3, c)).toBe(0);
    expect(childProgress(1, 3, c)).toBe(1);
  });

  it('collapse eases OUT in time: most of the fold happens at once (plan §4.7)', () => {
    // The progress runs linearly 1 → 0, so time t maps to p = 1 − t. With
    // ease(p) read backwards the fan sat frozen for ~100 ms and then snapped
    // shut (0.999 / 0.993 / 0.966 at 30 / 60 / 90 ms of 180).
    const out = timing({ dir: 'out', n: 6 });
    const at = (ms: number): number => childProgress(1 - ms / COLLAPSE.total, 0, out);
    expect(at(90)).toBeLessThan(0.25); // half the time → most of the way home
    expect(at(30)).toBeLessThan(0.7);
    let prev = 1;
    for (const ms of [0, 20, 45, 90, 135, 180]) {
      const v = at(ms);
      expect(v).toBeLessThanOrEqual(prev);
      prev = v;
    }
    expect(at(0)).toBe(1);
    expect(at(180)).toBe(0);
  });

  it('is eased for normal runs and linear for bulk / reduced motion', () => {
    // cubic-bezier(.23,1,.32,1) is strongly front-loaded — for an entry, the
    // first child is nearly home halfway through its own 250 ms window.
    expect(childProgress(125 / 340, 0, timing({ n: 4 }))).toBeGreaterThan(0.8);
    for (const c of [timing({ bulk: true }), timing({ reduced: true })]) {
      for (const p of [0, 0.25, 0.5, 0.75, 1]) {
        expect(childProgress(p, 0, c)).toBeCloseTo(p, 10);
        expect(childProgress(p, 5, c)).toBeCloseTo(p, 10);
      }
    }
  });

  it('a retarget leaves every child from where it IS (origin), both ways', () => {
    // Collapse interrupted at p 0.6 of an entry: children are spread by the
    // stagger; the collapse run must start from each one's own value.
    const entry = timing({ dir: 'in', n: 4 });
    const locals = new Map([0, 1, 2, 3].map((i) => [i, childProgress(0.6, i, entry)] as const));
    const collapse = timing({ dir: 'out', n: 4, origin: { p: 0.6, locals } });
    for (const [i, v] of locals) {
      expect(childProgress(0.6, i, collapse)).toBeCloseTo(v, 12);
      expect(childProgress(0, i, collapse)).toBe(0);
      expect(childProgress(0.3, i, collapse)).toBeLessThan(v);
    }
    // Re-expanded at p 0.3 of that collapse: again no jump, and every child
    // still lands home at p 1.
    const mid = new Map([...locals.keys()].map((i) => [i, childProgress(0.3, i, collapse)]));
    const again = timing({ dir: 'in', n: 4, origin: { p: 0.3, locals: mid } });
    for (const [i, v] of mid) {
      expect(childProgress(0.3, i, again)).toBeCloseTo(v, 12);
      expect(childProgress(1, i, again)).toBe(1);
      expect(childProgress(0.65, i, again)).toBeGreaterThanOrEqual(v);
    }
  });

  it('clamps out-of-range progress instead of overshooting', () => {
    const c = timing();
    expect(childProgress(-0.5, 0, c)).toBe(0);
    expect(childProgress(1.5, 0, c)).toBe(1);
  });
});

describe('emergenceTransform', () => {
  const delta = { x: -40, y: -96 };

  it('travels from the parent centre to the slot and never scales from 0', () => {
    const start = emergenceTransform(0, delta, false);
    expect(start).toEqual({ x: -40, y: -96, scale: 0.9, opacity: 0 });
    const end = emergenceTransform(1, delta, false);
    expect(end).toEqual({ x: 0, y: 0, scale: 1, opacity: 1 });
    for (const l of [0, 0.1, 0.5, 0.9, 1]) {
      expect(emergenceTransform(l, delta, false).scale).toBeGreaterThanOrEqual(EMERGE_SCALE_FROM);
    }
  });

  it('is opacity-only under reduced motion (no travel, no scale)', () => {
    for (const l of [0, 0.4, 1]) {
      expect(emergenceTransform(l, delta, true)).toEqual({ x: 0, y: 0, scale: 1, opacity: l });
    }
  });

  it('reports the emergence channel alone — retrievability rides on --alpha', () => {
    expect(emergenceTransform(0.42, delta, false).opacity).toBeCloseTo(0.42, 10);
  });
});

describe('cluster registry', () => {
  it('creates lazily, keeps identity, and derives every child from one value', () => {
    clearClusters();
    const c = getCluster('half_guard_top');
    expect(getCluster('half_guard_top')).toBe(c);
    expect(c.progress.get()).toBe(0);

    c.dir = 'in';
    c.n = 4;
    const first = childLocal('half_guard_top', 0);
    const last = childLocal('half_guard_top', 3);
    expect(childLocal('half_guard_top', 0)).toBe(first);
    expect(first.get()).toBe(0);

    c.progress.set(250 / 340);
    expect(first.get()).toBe(1);
    expect(last.get()).toBeLessThan(1);

    c.progress.set(1);
    expect(last.get()).toBe(1);
    clearClusters();
  });

  it('a child that mounts mid-run starts at the progress the others are at', () => {
    clearClusters();
    const c = getCluster('p');
    c.dir = 'in';
    c.n = 2;
    c.progress.set(1);
    expect(childLocal('p', 1).get()).toBe(1);
    clearClusters();
  });

  it('runCluster stamps the run and re-derives the children before frame 1', () => {
    clearClusters();
    const settled = vi.fn();
    const child = childLocal('p', 0);
    getCluster('p').progress.set(1);

    runCluster('p', 'out', { n: 3, bulk: false, reduced: false, onSettled: settled });
    const c = getCluster('p');
    expect(c.dir).toBe('out');
    expect(c.n).toBe(3);
    expect(clusterReduced('p')).toBe(false);
    // Retargeting cannot settle: only onComplete reports (facts-motion G-M7).
    expect(settled).not.toHaveBeenCalled();
    // The collapse mapping is already live, so the first painted frame is right.
    expect(child.get()).toBe(1);

    runCluster('p', 'in', { n: 3, bulk: true, reduced: true, onSettled: settled });
    expect(getCluster('p').bulk).toBe(true);
    expect(clusterReduced('p')).toBe(true);
    expect(settled).not.toHaveBeenCalled();
    clearClusters();
  });

  it('a retarget snapshots the children, so no child jumps when the curve changes', () => {
    clearClusters();
    const noop = (): void => undefined;
    runCluster('p', 'in', { n: 4, bulk: false, reduced: false, onSettled: noop });
    const children = [0, 1, 2, 3].map((i) => childLocal('p', i));
    // Mid-entry (motion does not tick under node: move the progress by hand).
    getCluster('p').progress.set(0.5);
    const before = children.map((local) => local.get());
    expect(new Set(before).size).toBeGreaterThan(1); // staggered: all different
    runCluster('p', 'out', { n: 4, bulk: false, reduced: false, onSettled: noop });
    expect(getCluster('p').origin?.p).toBe(0.5);
    children.forEach((local, i) => expect(local.get()).toBeCloseTo(before[i] ?? -1, 12));
    // …and the collapse then folds every child from there to 0.
    getCluster('p').progress.set(0);
    children.forEach((local) => expect(local.get()).toBe(0));
    clearClusters();
  });

  it('clearClusters drops the registry and the derivations with it', () => {
    clearClusters();
    const before = getCluster('p');
    const child = childLocal('p', 0);
    clearClusters();
    const after = getCluster('p');
    expect(after).not.toBe(before);
    expect(after.locals.size).toBe(0);
    // The old child no longer follows the old progress value.
    before.dir = 'in';
    before.n = 1;
    before.progress.set(1);
    expect(child.get()).toBe(0);
    clearClusters();
  });

  it('clusterReduced is false for a cluster that never ran', () => {
    clearClusters();
    expect(clusterReduced('never')).toBe(false);
  });
});

describe('move driver', () => {
  it('uses the 400 ms easeOut token curve, applied when the value is read', () => {
    expect(MOVE.ms).toBe(400);
    expect(MOVE.ease).toEqual(easings.easeOut);
    expect(easeMove(0)).toBe(0);
    expect(easeMove(1)).toBe(1);
    expect(easeMove(-1)).toBe(0);
    expect(easeMove(2)).toBe(1);
    let prev = 0;
    for (const p of [0.1, 0.25, 0.5, 0.75, 0.9]) {
      const v = easeMove(p);
      expect(v).toBeGreaterThanOrEqual(prev);
      prev = v;
    }
  });

  it('parks at 1 with an empty registry while idle', () => {
    clearMoves();
    expect(moveProgress().get()).toBe(1);
    expect(moveDelta('anything')).toBeNull();
  });

  it('a run jumps to 0 and records from − to per id', () => {
    clearMoves();
    const settled = vi.fn();
    runMoves(
      [
        { id: 'a', from: { x: 0, y: 0 }, to: { x: 100, y: 40 } },
        { id: 'b', from: { x: 8, y: 8 }, to: { x: 8, y: 8 } },
      ],
      { ms: MOVE.ms, reduced: false, onSettled: settled },
    );
    expect(moveProgress().get()).toBe(0);
    expect(moveDelta('a')).toEqual({ x: -100, y: -40 });
    expect(moveDelta('b')).toEqual({ x: 0, y: 0 });
    expect(moveDelta('c')).toBeNull();
    expect(settled).not.toHaveBeenCalled();
    clearMoves();
  });

  it('reduced motion applies the layout instantly and settles at once', () => {
    clearMoves();
    const settled = vi.fn();
    runMoves([{ id: 'a', from: { x: 0, y: 0 }, to: { x: 100, y: 40 } }], {
      ms: MOVE.ms,
      reduced: true,
      onSettled: settled,
    });
    expect(moveProgress().get()).toBe(1);
    expect(moveDelta('a')).toBeNull();
    expect(settled).toHaveBeenCalledTimes(1);
  });

  it('an empty plan settles without animating anything', () => {
    clearMoves();
    const settled = vi.fn();
    runMoves([], { ms: MOVE.ms, reduced: false, onSettled: settled });
    expect(moveProgress().get()).toBe(1);
    expect(settled).toHaveBeenCalledTimes(1);
  });

  it('a run that interrupts another starts from where things are: nothing jumps', () => {
    clearMoves();
    const settled = vi.fn();
    const run = (moves: Parameters<typeof runMoves>[0]): void =>
      runMoves(moves, { ms: MOVE.ms, reduced: false, onSettled: settled });
    const shown = (id: string, at: number): number =>
      at + (moveDelta(id)?.x ?? 0) * (1 - easeMove(moveProgress().get()));
    // a: 0 → 100, caught half-way (motion does not tick under node).
    run([{ id: 'a', from: { x: 0, y: 0 }, to: { x: 100, y: 0 } }]);
    moveProgress().set(0.5);
    const half = shown('a', 100);
    expect(half).toBeGreaterThan(0);
    expect(half).toBeLessThan(100);
    // b starts now; a, which the new run does not name, still has its way to go.
    run([{ id: 'b', from: { x: 0, y: 0 }, to: { x: 20, y: 0 } }]);
    expect(moveDelta('b')).toEqual({ x: -20, y: 0 });
    expect(shown('a', 100)).toBeCloseTo(half, 10);
    // …and a run back goes from there too, not from where the first one ended.
    run([{ id: 'a', from: { x: 100, y: 0 }, to: { x: 0, y: 0 } }]);
    expect(shown('a', 0)).toBeCloseTo(half, 10);
    expect(shown('b', 20)).toBeCloseTo(0, 10);
    // Only the run that is left reports.
    expect(settled).not.toHaveBeenCalled();
    clearMoves();
  });

  it('reduced motion in the middle of a run: everything is simply there', () => {
    clearMoves();
    const settled = vi.fn();
    const a = { id: 'a', from: { x: 0, y: 0 }, to: { x: 100, y: 0 } };
    runMoves([a], { ms: MOVE.ms, reduced: false, onSettled: settled });
    moveProgress().set(0.5);
    const back = { id: 'a', from: { x: 100, y: 0 }, to: { x: 0, y: 0 } };
    runMoves([back], { ms: MOVE.ms, reduced: true, onSettled: settled });
    expect(moveProgress().get()).toBe(1);
    expect(moveDelta('a')).toBeNull();
    expect(settled).toHaveBeenCalledTimes(1);
  });

  it('the folds run with the moves, and an interrupted run starts from the ones on screen', () => {
    clearMoves();
    const onSettled = (): void => undefined;
    const none: readonly Fold[] = [];
    const open: readonly Fold[] = [{ key: 'y:0', axis: 'y', at: 0, by: 96 }];
    expect(shownFolds(open)).toBe(open); // idle: what the map is drawn with
    runMoves([{ id: 'a', from: { x: 0, y: 0 }, to: { x: 0, y: 96 } }], {
      ms: 320,
      reduced: false,
      folds: { from: none, to: open },
      onSettled,
    });
    expect(shownFolds(open)[0]?.by).toBe(0);
    moveProgress().set(0.5);
    const half = shownFolds(open)[0]?.by ?? 0;
    expect(half).toBeCloseTo(96 * easeMove(0.5), 10);
    // Closed again before it was open: from half-way, not from all the way.
    runMoves([{ id: 'a', from: { x: 0, y: 96 }, to: { x: 0, y: 0 } }], {
      ms: 320,
      reduced: false,
      folds: { from: open, to: none },
      onSettled,
    });
    expect(shownFolds(none)[0]?.by).toBeCloseTo(half, 10);
    clearMoves();
    expect(shownFolds(none)).toBe(none);
  });

  it('clearMoves empties the registry and parks the progress', () => {
    runMoves([{ id: 'a', from: { x: 0, y: 0 }, to: { x: 10, y: 0 } }], {
      ms: MOVE.ms,
      reduced: false,
      onSettled: () => {},
    });
    clearMoves();
    expect(moveProgress().get()).toBe(1);
    expect(moveDelta('a')).toBeNull();
  });
});
