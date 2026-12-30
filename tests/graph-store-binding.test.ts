/**
 * The store binding and the effect runner (Phase 1 spec §1 / §6 / §7, T5
 * acceptance): the ORDER in which a dispatch does its three jobs, and the
 * intent guards that keep a cancelled run from re-entering.
 *
 * The ordering is not cosmetic. `cluster` / `moveNodes` park a MotionValue at
 * the start of an animation, so they have to run inside `dispatch` and BEFORE
 * `notify`: if React re-rendered first, the commit that mounts a fan would
 * paint it at its final slot for one frame. Everything here is driven through
 * a fake runner and injected timers / history / storage, so it runs under
 * node with no DOM, no IndexedDB and no worker.
 *
 * Phase 2 (P2-T4, spec §5.5): grade and rehearsal writes answer through a
 * promise reaction — never inside the `dispatch` that asked for them — a
 * batch of grades is sequential with one report per write, `fade` and
 * `drawPath` run before `notify`, the ripple is skipped under reduced motion
 * and while three blooms play, marks are written before any animation, and a
 * toast's action dispatches only when tapped.
 */
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';

// motion's frame loop picks `requestAnimationFrame` up when it loads; node has
// none, so a REAL draw (the stopIfUnobserved case at the end) would never
// tick. A 16 ms shim, installed before the imports run and removed in
// `afterAll` so it never leaks into another file of the same worker.
const RAF_SHIM = vi.hoisted(() => {
  const installed = typeof globalThis.requestAnimationFrame === 'undefined';
  if (installed) {
    globalThis.requestAnimationFrame = (callback: FrameRequestCallback): number =>
      Number(setTimeout(() => callback(performance.now()), 16));
  }
  return { installed };
});
import type { RefObject } from 'react';
import type { MatMindDb } from '../src/app/db/dexie';
import { NotAReviewCardError } from '../src/app/db/repo';
import { NOT_GRADED_NOTICE } from '../src/shared/reviewCard';
import {
  createEffectRunner,
  defaultUrl,
  HOME_KEY,
  isPushedEntry,
  POP_TIMEOUT_MS,
  readHomeId,
  setFlowRoot,
  SHEET_ENTRY_FIELD,
  type EffectDeps,
  type EffectRoot,
  type EffectRunner,
  type EffectTimers,
  type EffectUrl,
  type ReviewOutcome,
} from '../src/app/screens/graph/effects';
import type { Move } from '../src/app/screens/graph/layout/arrange';
import { derivedIds } from '../src/app/screens/graph/layout/persist';
import { buildGraphView, type GraphView } from '../src/app/screens/graph/graphData';
import {
  INITIAL,
  reduce,
  type GraphAction,
  type GraphEffect,
  type GraphUi,
  type LayoutRow,
} from '../src/app/screens/graph/graphStore';
import {
  layoutSkeleton,
  skeletonInput,
  skeletonPoints,
  type SkeletonResult,
} from '../src/app/screens/graph/layout/skeleton';
import { rippleSchedule } from '../src/app/screens/graph/learn/ripple';
import type { CameraApi } from '../src/app/screens/graph/motion/CameraDriver';
import { clearDraws, drawProgress, runDraw } from '../src/app/screens/graph/motion/pathDraw';
// The lazy mode slices, registered up front as the app has them once the map
// is up (tests/helpers/graphHarness.ts does the same); the store's hold before
// they load is tested in tests/graph-registry.test.ts.
import '../src/app/screens/graph/store/modeSlices';
import { createGraphStore, type GraphStore } from '../src/app/screens/graph/useGraphStore';
import type { ToastOptions } from '../src/app/ui/kit/Toast';
import type {
  ConceptRow,
  PositionRow,
  SrsStateRow,
  TechniqueConceptRow,
  TechniqueRow,
} from '../src/shared/types';
import { readTestDeck } from './helpers/testDeck';

const NOW = '2026-07-09T12:00:00.000Z';
const NOW_MS = Date.parse(NOW);

interface SeedFile {
  positions: PositionRow[];
  techniques: TechniqueRow[];
  concepts: ConceptRow[];
  technique_concepts: TechniqueConceptRow[];
  srs_state: SrsStateRow[];
}

const seed = readTestDeck<SeedFile>();

const view: GraphView = buildGraphView({
  positions: seed.positions,
  techniques: seed.techniques,
  srsRows: seed.srs_state,
  concepts: seed.concepts,
  links: seed.technique_concepts,
  nowIso: NOW,
});

const SKELETON: SkeletonResult = layoutSkeleton(skeletonInput(view));

/** The rows the first `ready` would find in `graph_layout`. */
function rows(): LayoutRow[] {
  return [...skeletonPoints(SKELETON)].map(([position_id, p]) => ({
    position_id,
    x: p.x,
    y: p.y,
    source: 'auto' as const,
    updated_at: NOW,
  }));
}

interface Harness {
  store: GraphStore;
  log: string[];
  effects: GraphEffect[][];
}

/** A store whose runner only records — nothing animates, nothing persists. */
function harness(onRun?: (effects: readonly GraphEffect[], store: GraphStore) => void): Harness {
  const log: string[] = [];
  const effects: GraphEffect[][] = [];
  let store: GraphStore | null = null;
  const runner: EffectRunner = {
    run(list) {
      effects.push([...list]);
      log.push(`run:${list.map((fx) => fx.kind).join(',')}`);
      if (store !== null) onRun?.(list, store);
    },
    dispose() {
      log.push('dispose');
    },
  };
  store = createGraphStore(runner, { getView: () => view, now: () => NOW_MS });
  store.subscribe(() => log.push('notify'));
  return { store, log, effects };
}

const kinds = (list: readonly GraphEffect[]): string[] => list.map((fx) => fx.kind);

describe('createGraphStore: reduce → effects → notify', () => {
  it('runs the effects synchronously BEFORE notifying React', () => {
    const { store, log } = harness();
    store.dispatch({ type: 'ready', rows: rows(), link: null, isDesktop: false });
    log.length = 0;
    store.dispatch({ type: 'node/tap', id: 'standing' });
    expect(log[0]).toMatch(/^run:/);
    expect(log[0]).toContain('cluster');
    expect(log[1]).toBe('notify');
    expect(log).toHaveLength(2);
  });

  it('runs moveNodes before notify too — the auto-arrange move stage (C2)', () => {
    // runMoves parks every moving hex at its old spot; a notify first would
    // paint the NEW layout for one frame and then jump back (the C2 flash).
    const { store, log } = harness();
    store.dispatch({ type: 'ready', rows: rows(), link: null, isDesktop: false });
    store.dispatch({ type: 'arrange/set', on: true });
    store.dispatch({ type: 'arrange/moved', id: 'standing', x: 800, y: 800 });
    store.dispatch({ type: 'arrange/set', on: false });
    store.dispatch({ type: 'arrange/auto' });
    const run = store.getState().arranging;
    if (run === null) throw new Error('auto-arrange did not start');
    store.dispatch({
      type: 'layout/ready',
      intent: store.getState().layoutIntent,
      result: SKELETON,
    });
    log.length = 0;
    store.dispatch({ type: 'arrange/stage', intent: run.intent, stage: 'move' });
    expect(log[0]).toMatch(/^run:/);
    expect(log[0]).toContain('moveNodes');
    expect(log[1]).toBe('notify');
    expect(log).toHaveLength(2);
  });

  it('hands the runner the state the reduce produced', () => {
    const seen: (string | null)[] = [];
    const { store } = harness((_list, api) => seen.push(api.getState().selected));
    store.dispatch({ type: 'ready', rows: rows(), link: null, isDesktop: false });
    seen.length = 0;
    store.dispatch({ type: 'node/tap', id: 'standing' });
    expect(seen).toEqual(['standing']);
  });

  it('never notifies (or runs) for a branch that changed nothing', () => {
    const { store, log } = harness();
    store.dispatch({ type: 'ready', rows: rows(), link: null, isDesktop: false });
    const before = store.getState();
    log.length = 0;
    // Same tier, unknown id, dismissing a menu that is not open.
    store.dispatch({ type: 'tier/set', tier: before.tier });
    store.dispatch({ type: 'node/tap', id: 'not_a_node' });
    store.dispatch({ type: 'menu/dismiss' });
    expect(log).toEqual([]);
    expect(store.getState()).toBe(before);
  });

  it('defers a dispatch made from inside an effect until after notify', () => {
    // The camera does exactly this: a goal that resolves to "do not move"
    // reports `camera/settled` straight away.
    const log: string[] = [];
    let store: GraphStore | null = null;
    let reentered = false;
    const runner: EffectRunner = {
      run(list) {
        log.push(`run:${kinds(list).join(',')}`);
        const camera = list.find((fx) => fx.kind === 'camera');
        if (camera?.kind === 'camera' && !reentered) {
          reentered = true;
          // Must NOT be reduced before this dispatch returns.
          store?.dispatch({ type: 'camera/settled', intent: camera.intent });
          log.push('after-reentrant-dispatch');
        }
      },
      dispose() {},
    };
    store = createGraphStore(runner, { getView: () => view, now: () => NOW_MS });
    store.subscribe(() => log.push('notify'));
    store.dispatch({ type: 'ready', rows: rows(), link: null, isDesktop: false });
    const settledAt = log.indexOf('after-reentrant-dispatch');
    expect(settledAt).toBeGreaterThan(-1);
    expect(log.indexOf('notify')).toBeGreaterThan(settledAt);
  });

  it('stops calling a listener once it unsubscribes', () => {
    const { store } = harness();
    const seen: number[] = [];
    const off = store.subscribe(() => seen.push(store.getState().intent));
    store.dispatch({ type: 'ready', rows: rows(), link: null, isDesktop: false });
    expect(seen).toHaveLength(1);
    off();
    store.dispatch({ type: 'node/tap', id: 'standing' });
    expect(seen).toHaveLength(1);
  });

  it('reads the view and the clock per dispatch (chain duration)', () => {
    let clock = NOW_MS;
    const runner: EffectRunner = { run() {}, dispose() {} };
    const store = createGraphStore(runner, { getView: () => view, now: () => clock });
    store.dispatch({ type: 'ready', rows: rows(), link: null, isDesktop: false });
    store.dispatch({ type: 'chain/toggle' });
    store.dispatch({ type: 'node/tap', id: 'standing' });
    store.dispatch({ type: 'node/tap', id: 'closed_guard' });
    expect(store.getState().chain.mode).toBe('playing');
    expect(store.getState().chain.startedAtMs).toBe(NOW_MS);
    clock = NOW_MS + 9_000;
    store.getState().chain.steps.forEach(() => store.dispatch({ type: 'chain/step', delta: 1 }));
    store.dispatch({ type: 'chain/step', delta: 1 });
    // Phase 2 (P2-T2): the chain is a tour whose completion opens a summary.
    store.dispatch({ type: 'tour/closeSummary' });
    expect(store.getState().chain).toMatchObject({ mode: null });
  });
});

// ─── Effect runner ───────────────────────────────────────────────────────────

interface Fakes {
  dispatched: GraphAction[];
  toasts: string[];
  haptics: string[];
  camera: { goals: { intent: number }[]; cancels: number };
  timers: EffectTimers & { fire(): void; pendingCount(): number };
  url: EffectUrl & { calls: string[] };
  storage: Map<string, string>;
  state: GraphUi;
}

function fakes(state: GraphUi = INITIAL): Fakes {
  const queue = new Map<number, () => void>();
  let next = 1;
  const calls: string[] = [];
  let current = '/graph';
  return {
    dispatched: [],
    toasts: [],
    haptics: [],
    camera: { goals: [], cancels: 0 },
    timers: {
      setTimeout(fn) {
        const handle = next++;
        queue.set(handle, fn);
        return handle;
      },
      clearTimeout(handle) {
        queue.delete(handle);
      },
      /** Runs the timers pending NOW; one they schedule waits for the next fire. */
      fire() {
        for (const [handle, fn] of [...queue]) {
          queue.delete(handle);
          fn();
        }
      },
      pendingCount: () => queue.size,
    },
    url: {
      calls,
      current: () => current,
      push(url) {
        calls.push(`push ${url}`);
        current = url;
      },
      replace(url) {
        calls.push(`replace ${url}`);
        current = url;
      },
    },
    storage: new Map(),
    state,
  };
}

function runnerFor(f: Fakes, extra: Partial<Parameters<typeof createEffectRunner>[0]> = {}) {
  const cameraApi: CameraApi = {
    run: (_goal, intent) => f.camera.goals.push({ intent }),
    cancel: () => {
      f.camera.cancels += 1;
    },
    resync: () => undefined,
  };
  const ref: RefObject<CameraApi | null> = { current: cameraApi };
  return createEffectRunner({
    camera: ref,
    dispatch: (action) => f.dispatched.push(action),
    getState: () => f.state,
    reduced: () => false,
    nowIso: () => NOW,
    toast: (message) => f.toasts.push(message),
    haptic: (kind) => f.haptics.push(kind),
    timers: f.timers,
    url: f.url,
    storage: {
      getItem: (k) => f.storage.get(k) ?? null,
      setItem: (k, v) => void f.storage.set(k, v),
      removeItem: (k) => void f.storage.delete(k),
    },
    saveLayout: () => Promise.resolve(),
    pushLayout: () => Promise.resolve(),
    layoutInWorker: () => Promise.resolve(SKELETON),
    runCluster: (_id, dir, o) => o.onSettled(dir === 'in' ? 1 : 0),
    runMoves: (_moves, o) => o.onSettled(),
    clearDrivers: () => undefined,
    ...extra,
  });
}

describe('createEffectRunner', () => {
  it('forwards camera, haptics and toasts', () => {
    const f = fakes();
    const runner = runnerFor(f);
    runner.run([
      { kind: 'camera', intent: 7, goal: { kind: 'home' } },
      { kind: 'haptic', pattern: 'tick' },
      { kind: 'toast', message: 'Chain complete' },
    ]);
    expect(f.camera.goals).toEqual([{ intent: 7 }]);
    expect(f.haptics).toEqual(['tick']);
    expect(f.toasts).toEqual(['Chain complete']);
  });

  it('a camera effect’s cut (a session’s first camera, B11) reaches the driver', () => {
    const runs: [string, number, boolean | undefined][] = [];
    const camera: CameraApi = {
      run: (goal, intent, o) => runs.push([goal.kind, intent, o?.cut]),
      cancel: () => undefined,
      resync: () => undefined,
    };
    runnerFor(fakes(), { camera: { current: camera } }).run([
      { kind: 'camera', intent: 1, goal: { kind: 'home' }, cut: true },
      { kind: 'camera', intent: 2, goal: { kind: 'zoomBy', factor: 1.2 } },
    ]);
    expect(runs).toEqual([
      ['home', 1, true],
      ['zoomBy', 2, false],
    ]);
  });

  it('a toast effect’s toastKind reaches the kit toast as its kind (info toasts carry none)', () => {
    const f = fakes();
    const calls: { message: string; options: ToastOptions | undefined; args: number }[] = [];
    runnerFor(f, {
      toast: (...args: [string, ToastOptions?]) =>
        calls.push({ message: args[0], options: args[1], args: args.length }),
    }).run([
      { kind: 'toast', message: 'Could not save the grade', toastKind: 'error' },
      { kind: 'toast', message: 'Chain cancelled' },
    ]);
    expect(calls).toEqual([
      { message: 'Could not save the grade', options: { kind: 'error' }, args: 2 },
      { message: 'Chain cancelled', options: undefined, args: 1 },
    ]);
  });

  it('pushes the URL only when a sheet opened, and never writes a no-op', () => {
    const f = fakes({ ...INITIAL, selected: 'standing', sheet: null });
    const runner = runnerFor(f);
    runner.run([{ kind: 'url', push: false }]);
    expect(f.url.calls).toEqual(['replace /graph#standing']);
    // The location already says this — nothing to write.
    runner.run([{ kind: 'url', push: true }]);
    expect(f.url.calls).toHaveLength(1);
    f.state = { ...f.state, sheet: { kind: 'technique', id: 'single_leg', detent: 'half' } };
    runner.run([{ kind: 'url', push: true }]);
    expect(f.url.calls[1]).toBe('push /graph?t=single_leg#standing');
  });

  it('hands moveNodes to runMoves synchronously, with the reduced-motion flag', () => {
    const f = fakes();
    const calls: { moves: readonly Move[]; ms: number; reduced: boolean }[] = [];
    const moves: Move[] = [{ id: 'standing', from: { x: 0, y: 0 }, to: { x: 40, y: 8 } }];
    const spy = (list: readonly Move[], o: { ms: number; reduced: boolean }): void => {
      calls.push({ moves: list, ms: o.ms, reduced: o.reduced });
    };
    runnerFor(f, { runMoves: spy }).run([{ kind: 'moveNodes', moves, folds: null, ms: 400 }]);
    expect(calls).toEqual([{ moves, ms: 400, reduced: false }]);
    runnerFor(f, { runMoves: spy, reduced: () => true }).run([
      { kind: 'moveNodes', moves, folds: null, ms: 400 },
    ]);
    expect(calls[1]?.reduced).toBe(true);
    // No dispatch: the reducer's scheduled `arrange/stage` is independent.
    expect(f.dispatched).toEqual([]);
  });

  it('reports the emergence settle back as `cluster/settled`', () => {
    const f = fakes();
    runnerFor(f).run([
      { kind: 'cluster', id: 'standing', dir: 'in', n: 4, bulk: false },
      { kind: 'cluster', id: 'mount', dir: 'out', n: 4, bulk: false },
    ]);
    expect(f.dispatched).toEqual([
      { type: 'cluster/settled', id: 'standing', value: 1 },
      { type: 'cluster/settled', id: 'mount', value: 0 },
    ]);
  });

  it('drops a scheduled action whose intent went stale', () => {
    const f = fakes({ ...INITIAL, intent: 4 });
    const runner = runnerFor(f);
    runner.run([
      {
        kind: 'schedule',
        intent: 4,
        action: { type: 'arrange/stage', intent: 4, stage: 'move' },
        delayMs: 220,
      },
    ]);
    f.state = { ...f.state, intent: 5 };
    f.timers.fire();
    expect(f.dispatched).toEqual([]);

    runner.run([
      {
        kind: 'schedule',
        intent: 5,
        action: { type: 'arrange/stage', intent: 5, stage: 'reopen' },
        delayMs: 400,
      },
    ]);
    f.timers.fire();
    expect(f.dispatched).toEqual([{ type: 'arrange/stage', intent: 5, stage: 'reopen' }]);
  });

  it('clears pending timers on dispose and then runs nothing', () => {
    const f = fakes();
    const runner = runnerFor(f);
    runner.run([{ kind: 'schedule', intent: 0, action: { type: 'collapseAll' }, delayMs: 220 }]);
    expect(f.timers.pendingCount()).toBe(1);
    runner.dispose();
    expect(f.timers.pendingCount()).toBe(0);
    runner.run([{ kind: 'toast', message: 'late' }]);
    expect(f.toasts).toEqual([]);
  });

  it('delivers a fresh skeleton and drops a late one (double guard with the reducer)', async () => {
    const f = fakes({ ...INITIAL, layoutIntent: 1 });
    const runner = runnerFor(f);
    runner.run([{ kind: 'runSkeleton', intent: 1, input: skeletonInput(view) }]);
    await vi.waitFor(() => expect(f.dispatched).toHaveLength(1));
    expect(f.dispatched[0]).toMatchObject({ type: 'layout/ready', intent: 1 });

    f.dispatched.length = 0;
    runner.run([{ kind: 'runSkeleton', intent: 1, input: skeletonInput(view) }]);
    f.state = { ...f.state, layoutIntent: 2 };
    await Promise.resolve();
    await Promise.resolve();
    expect(f.dispatched).toEqual([]);
  });

  it('falls back to a main-thread layout when the worker fails (checklist F10)', async () => {
    const f = fakes({ ...INITIAL, layoutIntent: 1 });
    // No `layoutOnMainThread` fake: the real default imports skeleton.ts
    // lazily and runs dagre here, so the map is the same one the worker draws.
    const runner = runnerFor(f, {
      layoutInWorker: () => Promise.reject(new Error('module workers unsupported')),
    });
    runner.run([{ kind: 'runSkeleton', intent: 1, input: skeletonInput(view) }]);
    await vi.waitFor(() => expect(f.dispatched).toHaveLength(1));
    const ready = f.dispatched[0];
    expect(ready).toMatchObject({ type: 'layout/ready', intent: 1 });
    if (ready?.type !== 'layout/ready') throw new Error('expected layout/ready');
    expect(ready.result.ids).toEqual(SKELETON.ids);
    expect([...ready.result.xy]).toEqual([...SKELETON.xy]);
    expect(f.toasts).toEqual([]);
  });

  it('a worker that throws while starting reaches the fallback too, never `dispatch`', async () => {
    const f = fakes({ ...INITIAL, layoutIntent: 1 });
    const runner = runnerFor(f, {
      layoutInWorker: () => {
        throw new Error('SecurityError: worker blocked');
      },
      layoutOnMainThread: () => Promise.resolve(SKELETON),
    });
    expect(() =>
      runner.run([{ kind: 'runSkeleton', intent: 1, input: skeletonInput(view) }]),
    ).not.toThrow();
    await vi.waitFor(() => expect(f.dispatched).toHaveLength(1));
    expect(f.dispatched[0]).toMatchObject({ type: 'layout/ready', intent: 1, result: SKELETON });
  });

  it('skips the main-thread pass for a run that went stale meanwhile', async () => {
    const f = fakes({ ...INITIAL, layoutIntent: 1 });
    let fallbackRuns = 0;
    const runner = runnerFor(f, {
      layoutInWorker: () => Promise.reject(new Error('worker gone')),
      layoutOnMainThread: () => {
        fallbackRuns += 1;
        return Promise.resolve(SKELETON);
      },
    });
    runner.run([{ kind: 'runSkeleton', intent: 1, input: skeletonInput(view) }]);
    f.state = { ...f.state, layoutIntent: 2 };
    for (let i = 0; i < 5; i += 1) await Promise.resolve();
    expect(fallbackRuns).toBe(0);
    expect(f.dispatched).toEqual([]);
    expect(f.toasts).toEqual([]);
  });

  it('toasts, never throws, when both layouts or Dexie fail', async () => {
    const f = fakes({ ...INITIAL, layoutIntent: 1 });
    const kinds: (string | undefined)[] = [];
    const runner = runnerFor(f, {
      layoutInWorker: () => Promise.reject(new Error('worker gone')),
      layoutOnMainThread: () => Promise.reject(new Error('chunk offline')),
      saveLayout: () => Promise.reject(new Error('quota')),
      toast: (message, options) => {
        f.toasts.push(message);
        kinds.push(options?.kind);
      },
    });
    runner.run([
      { kind: 'runSkeleton', intent: 1, input: skeletonInput(view) },
      { kind: 'persistLayout', rows: rows(), remove: [], prune: [], push: false },
    ]);
    await vi.waitFor(() => expect(f.toasts).toHaveLength(2));
    expect(f.toasts).toContain('Could not lay the map out');
    expect(f.toasts).toContain('Could not save the map layout');
    // With the warning sign and its vibration, as every other failure.
    expect(kinds).toEqual(['error', 'error']);
  });

  describe('persistLayout: the local mirror first, then the push (Phase 5 E11.3)', () => {
    const dragged = (): LayoutRow[] => [
      { position_id: 'standing', x: 104, y: 200, source: 'user', updated_at: NOW },
    ];
    /** A save the test resolves by hand, and a push that logs when it starts. */
    function seams(log: string[]) {
      let resolveSave: () => void = () => undefined;
      return {
        saveLayout: (saved: readonly LayoutRow[], remove: readonly string[]) => {
          log.push(`save:${saved.map((r) => r.position_id).join(',')}|${remove.join(',')}`);
          return new Promise<void>((resolve) => {
            resolveSave = () => {
              log.push('saved');
              resolve();
            };
          });
        },
        resolveSave: () => resolveSave(),
      };
    }

    it('push:true → saveLayout resolves BEFORE pushLayout is called, with the same rows', async () => {
      const f = fakes();
      const log: string[] = [];
      const pushed: (readonly LayoutRow[])[] = [];
      const s = seams(log);
      const effectRows = dragged();
      runnerFor(f, {
        saveLayout: s.saveLayout,
        pushLayout: (list) => {
          log.push('push');
          pushed.push(list);
          return Promise.resolve();
        },
      }).run([{ kind: 'persistLayout', rows: effectRows, remove: [], prune: [], push: true }]);
      for (let i = 0; i < 5; i += 1) await Promise.resolve();
      expect(log).toEqual(['save:standing|']); // the push waits for the mirror
      s.resolveSave();
      await vi.waitFor(() => expect(pushed).toHaveLength(1));
      expect(log).toEqual(['save:standing|', 'saved', 'push']);
      expect(pushed[0]).toBe(effectRows);
      expect(f.toasts).toEqual([]);
    });

    it('push:false → pushLayout is never called', async () => {
      const f = fakes();
      let pushes = 0;
      let saves = 0;
      runnerFor(f, {
        saveLayout: () => {
          saves += 1;
          return Promise.resolve();
        },
        pushLayout: () => {
          pushes += 1;
          return Promise.resolve();
        },
      }).run([{ kind: 'persistLayout', rows: rows(), remove: ['ghost'], prune: [], push: false }]);
      await vi.waitFor(() => expect(saves).toBe(1));
      for (let i = 0; i < 5; i += 1) await Promise.resolve();
      expect(pushes).toBe(0);
      expect(f.toasts).toEqual([]);
    });

    it('saveLayout rejects → pushLayout is not called, and the layout toast fires', async () => {
      const f = fakes();
      let pushes = 0;
      runnerFor(f, {
        saveLayout: () => Promise.reject(new Error('quota')),
        pushLayout: () => {
          pushes += 1;
          return Promise.resolve();
        },
      }).run([{ kind: 'persistLayout', rows: dragged(), remove: [], prune: [], push: true }]);
      await vi.waitFor(() => expect(f.toasts).toEqual(['Could not save the map layout']));
      expect(pushes).toBe(0);
    });

    it('the injected save is told insertOnly = !push', async () => {
      const f = fakes();
      const calls: boolean[] = [];
      const runner = runnerFor(f, {
        saveLayout: (_rows, _remove, insertOnly) => {
          calls.push(insertOnly);
          return Promise.resolve();
        },
      });
      runner.run([{ kind: 'persistLayout', rows: rows(), remove: [], prune: [], push: false }]);
      runner.run([{ kind: 'persistLayout', rows: dragged(), remove: [], prune: [], push: true }]);
      await vi.waitFor(() => expect(calls).toEqual([true, false]));
    });

    /**
     * A Map-backed `graph_layout` with the calls `saveLayout` makes, plus the
     * outbox's `pkKey` index (the prune guard), in a pass-through transaction.
     */
    function layoutTable(
      initial: readonly LayoutRow[],
      outbox: readonly { table: string; pkKey: string }[] = [],
    ) {
      const stored = new Map(initial.map((row) => [row.position_id, row]));
      const db = {
        outbox: {
          where: (index: string) => ({
            anyOf: (keys: string[]) => ({
              toArray: () =>
                Promise.resolve(outbox.filter((e) => index === 'pkKey' && keys.includes(e.pkKey))),
            }),
          }),
        },
        graph_layout: {
          bulkGet: (ids: string[]) => Promise.resolve(ids.map((id) => stored.get(id))),
          bulkPut: (list: LayoutRow[]) => {
            for (const row of list) stored.set(row.position_id, row);
            return Promise.resolve();
          },
          bulkDelete: (ids: string[]) => {
            for (const id of ids) stored.delete(id);
            return Promise.resolve();
          },
        },
        transaction: (_mode: string, _tables: unknown, fn: () => Promise<void>) => fn(),
      };
      return { db: db as unknown as MatMindDb, stored };
    }
    /** Created and dragged on the other device, pulled while this map stayed mounted. */
    const pulled = (): LayoutRow => ({
      position_id: 'crucifix',
      x: 904,
      y: 312,
      source: 'user',
      updated_at: '2026-07-09T11:59:00.000Z',
      updated_seq: 42,
    });

    it('push:false (the default save) never replaces a row the sync stored; absent ids and the prune still land', async () => {
      const f = fakes();
      const synced = pulled();
      const ghost: LayoutRow = {
        position_id: 'ghost',
        x: 0,
        y: 0,
        source: 'auto',
        updated_at: NOW,
      };
      const { db, stored } = layoutTable([synced, ghost]);
      const placed: LayoutRow[] = [
        // placeMissing's spot, from the map `ready` read before the pull
        { position_id: 'crucifix', x: 104, y: 520, source: 'auto', updated_at: NOW },
        { position_id: 'standing', x: 104, y: 200, source: 'auto', updated_at: NOW },
      ];
      runnerFor(f, { db, saveLayout: undefined }).run([
        { kind: 'persistLayout', rows: placed, remove: ['ghost'], prune: [], push: false },
      ]);
      await vi.waitFor(() => expect(stored.has('ghost')).toBe(false));
      expect(stored.get('crucifix')).toBe(synced);
      expect(stored.get('standing')).toEqual(placed[1]);
      expect(f.toasts).toEqual([]);
    });

    it('derivedIds: only an `auto` row never echoed and not queued is derived', () => {
      const at = '2026-07-09T11:00:00.000Z';
      const auto = (id: string, extra: Partial<LayoutRow> = {}): LayoutRow => ({
        position_id: id,
        x: 0,
        y: 0,
        source: 'auto',
        updated_at: at,
        ...extra,
      });
      const ids = ['derived', 'dragged', 'echoed', 'queued', 'absent'];
      const stored = [
        auto('derived'),
        auto('dragged', { source: 'user' }), // a hand drag (pushed, or waiting for the D13 backfill)
        auto('echoed', { updated_seq: 9 }), // an Auto-arrange gesture the server echoed
        auto('queued'), // an Auto-arrange gesture still in the outbox
        undefined,
      ];
      expect(derivedIds(ids, stored, new Set(['queued']))).toEqual(['derived']);
    });

    it('prune (the default save): a synced row stays, only a derived one goes; remove deletes outright', async () => {
      const f = fakes();
      const synced = pulled();
      const echoed: LayoutRow = {
        position_id: 'echoed',
        x: 16,
        y: 16,
        source: 'auto',
        updated_at: NOW,
        updated_seq: 43,
      };
      const queued: LayoutRow = {
        position_id: 'queued',
        x: 0,
        y: 0,
        source: 'auto',
        updated_at: NOW,
      };
      const derived: LayoutRow = {
        position_id: 'stale',
        x: 8,
        y: 8,
        source: 'auto',
        updated_at: NOW,
      };
      const tombstoned: LayoutRow = { ...pulled(), position_id: 'gone' };
      const { db, stored } = layoutTable(
        [synced, echoed, queued, derived, tombstoned],
        [
          { table: 'graph_layout', pkKey: 'queued' },
          // pkKey is not table-namespaced: a POSITION op on `stale` does not hold its layout row
          { table: 'positions', pkKey: 'stale' },
        ],
      );
      runnerFor(f, { db, saveLayout: undefined }).run([
        {
          kind: 'persistLayout',
          rows: [],
          remove: ['gone'],
          prune: ['crucifix', 'echoed', 'queued', 'stale', 'never_stored'],
          push: false,
        },
      ]);
      await vi.waitFor(() => expect(stored.has('stale')).toBe(false));
      expect(stored.has('gone')).toBe(false);
      expect(stored.get('crucifix')).toBe(synced);
      expect(stored.get('echoed')).toBe(echoed);
      expect(stored.get('queued')).toBe(queued);
      expect(f.toasts).toEqual([]);
    });

    it('audit (plan §5.2): a pulled row whose position is not in the view yet survives ready, and the position lands on it', async () => {
      const early: LayoutRow = { ...pulled(), position_id: 'kesa_gatame' };
      const derived: LayoutRow = {
        position_id: 'stale',
        x: 8,
        y: 8,
        source: 'auto',
        updated_at: NOW,
      };
      const { db, stored } = layoutTable([...rows(), early, derived]);
      const opened = reduce(
        INITIAL,
        { type: 'ready', rows: [...stored.values()], link: null, isDesktop: false },
        { view, nowMs: NOW_MS },
      );
      expect(opened.state.dormant.get('kesa_gatame')).toEqual({ x: 904, y: 312, source: 'user' });
      const persists = (effects: readonly GraphEffect[]): GraphEffect[] =>
        effects.filter((e) => e.kind === 'persistLayout');
      const f = fakes(opened.state);
      const runner = runnerFor(f, { db, saveLayout: undefined });
      runner.run(persists(opened.effects));
      await vi.waitFor(() => expect(stored.has('stale')).toBe(false));
      // The cursor has moved past it: deleting it here would lose it for good.
      expect(stored.get('kesa_gatame')).toBe(early);

      // Its position row lands (the next pull): the map revives the synced point.
      const grown = buildGraphView({
        positions: [
          ...seed.positions,
          {
            id: 'kesa_gatame',
            name: 'Kesa gatame',
            kind: 'position',
            type: 'top',
            notes_md: '',
            sort_order: 50,
            created_at: NOW,
            updated_at: NOW,
            deleted_at: null,
          },
        ],
        techniques: seed.techniques,
        srsRows: seed.srs_state,
        concepts: seed.concepts,
        links: seed.technique_concepts,
        nowIso: NOW,
      });
      const landed = reduce(
        opened.state,
        { type: 'structure/reconcile' },
        { view: grown, nowMs: NOW_MS },
      );
      expect(landed.state.layout.get('kesa_gatame')).toEqual({ x: 904, y: 312, source: 'user' });
      expect(landed.state.dormant.size).toBe(0);
      runner.run(persists(landed.effects));
      for (let i = 0; i < 10; i += 1) await Promise.resolve();
      expect(stored.get('kesa_gatame')).toBe(early); // insert-only: the synced row and stamp win
      expect(f.toasts).toEqual([]);
    });

    it('push:true (the default save) still overwrites: a drag stop is newer than any stored row', async () => {
      const f = fakes();
      const { db, stored } = layoutTable([pulled()]);
      const drag: LayoutRow = {
        position_id: 'crucifix',
        x: 208,
        y: 96,
        source: 'user',
        updated_at: NOW,
      };
      let pushed = 0;
      runnerFor(f, {
        db,
        saveLayout: undefined,
        pushLayout: () => {
          pushed += 1;
          return Promise.resolve();
        },
      }).run([{ kind: 'persistLayout', rows: [drag], remove: [], prune: [], push: true }]);
      await vi.waitFor(() => expect(pushed).toBe(1));
      expect(stored.get('crucifix')).toEqual(drag);
    });

    it('pushLayout rejects → the layout toast fires, and saveLayout had already resolved', async () => {
      const f = fakes();
      const log: string[] = [];
      runnerFor(f, {
        saveLayout: () => {
          log.push('save');
          return Promise.resolve().then(() => void log.push('saved'));
        },
        pushLayout: () => {
          log.push('push');
          return Promise.reject(new Error('outbox'));
        },
      }).run([{ kind: 'persistLayout', rows: dragged(), remove: [], prune: [], push: true }]);
      await vi.waitFor(() => expect(f.toasts).toEqual(['Could not save the map layout']));
      expect(log).toEqual(['save', 'saved', 'push']);
    });
  });

  it('logs the chain rehearsal and survives a failure', async () => {
    const f = fakes();
    const logged: number[] = [];
    runnerFor(f, {
      recordRehearsal: (durationS) => {
        logged.push(durationS);
        return Promise.resolve();
      },
    }).run([{ kind: 'recordRehearsal', durationS: 42 }]);
    expect(logged).toEqual([42]);

    const g = fakes();
    runnerFor(g, { recordRehearsal: () => Promise.reject(new Error('offline')) }).run([
      { kind: 'recordRehearsal', durationS: 9 },
    ]);
    await vi.waitFor(() => expect(g.toasts).toEqual(['Could not log the rehearsal']));
  });

  it('remembers the home position per viewer', () => {
    const f = fakes();
    runnerFor(f).run([{ kind: 'rememberHome', id: 'single_leg_x' }]);
    expect(f.storage.get(HOME_KEY)).toBe('single_leg_x');
    const storage = {
      getItem: (k: string) => f.storage.get(k) ?? null,
      setItem: () => undefined,
      removeItem: () => undefined,
    };
    expect(readHomeId(storage)).toBe('single_leg_x');
    expect(readHomeId(null)).toBeNull();
    expect(
      readHomeId({ getItem: () => '', setItem: () => undefined, removeItem: () => undefined }),
    ).toBeNull();
  });
});

// ─── URL history: a closing sheet pops the entry its opening pushed ──────────

/** A browser history in miniature: entries, a cursor, and the graph's marks. */
function historyFake() {
  const entries: { url: string; pushed: boolean }[] = [{ url: '/graph', pushed: false }];
  let index = 0;
  let graph = true;
  const calls: string[] = [];
  const at = () => entries[index] ?? { url: '', pushed: false };
  const url: EffectUrl = {
    current: () => at().url,
    push(next) {
      entries.splice(index + 1);
      entries.push({ url: next, pushed: true });
      index = entries.length - 1;
      calls.push(`push ${next}`);
    },
    replace(next) {
      entries[index] = { url: next, pushed: at().pushed };
      calls.push(`replace ${next}`);
    },
    onGraph: () => graph,
    inPushedEntry: () => at().pushed,
    back() {
      calls.push('back');
      // The traversal itself; its popstate is delivered by the test (ownPop).
      index = Math.max(0, index - 1);
    },
  };
  return {
    url,
    calls,
    entries,
    leaveGraph: () => {
      graph = false;
    },
    /** The router's own push (a `navigate()` off the graph): an entry the graph never marked. */
    navigateAway(next: string) {
      entries.splice(index + 1);
      entries.push({ url: next, pushed: false });
      index = entries.length - 1;
      graph = false;
    },
    index: () => index,
  };
}

describe('the url effect owns the sheet entry it pushed', () => {
  const sheetState = (id: string): GraphUi => ({
    ...INITIAL,
    selected: id,
    sheet: { kind: 'technique', id, detent: 'half' },
  });

  it('a rewrite replaces the entry it lands on, a pushed one too: it never pops (round 8)', () => {
    // Forward onto a sheet entry the graph pushed, its selection masked: the
    // rewrite drops the masked id; a plain `url(false)` would pop the entry
    // and bounce the Forward.
    const h = historyFake();
    const f = fakes(sheetState('single_leg'));
    const runner = runnerFor(f, { url: h.url });
    runner.run([{ kind: 'url', push: true }]);
    f.state = { ...f.state, sheet: null, selected: 'mount' };
    runner.run([{ kind: 'url', push: false, rewrite: true }]);
    expect(h.calls).toEqual(['push /graph?t=single_leg#single_leg', 'replace /graph#mount']);
  });

  it('close → back() instead of a replace, and the landed pop is rewritten for the state', () => {
    const h = historyFake();
    const f = fakes(sheetState('single_leg'));
    const runner = runnerFor(f, { url: h.url });
    runner.run([{ kind: 'url', push: true }]);
    expect(h.calls).toEqual(['push /graph?t=single_leg#single_leg']);

    f.state = { ...f.state, sheet: null };
    runner.run([{ kind: 'url', push: false }]);
    // The pop waits for the task to end (a navigation may follow the close).
    expect(h.calls).toHaveLength(1);
    f.timers.fire();
    expect(h.calls.at(-1)).toBe('back');
    // No duplicate entry left behind: the pushed one is gone.
    expect(h.index()).toBe(0);
    // Effects while the pop is in flight wait for it.
    runner.run([{ kind: 'url', push: false }]);
    expect(h.calls).toHaveLength(2);

    // The pop lands: it is OURS (the screen must not reduce it) and the entry
    // it landed on is rewritten for the state as it is now.
    expect(runner.ownPop?.()).toBe(true);
    expect(h.calls.at(-1)).toBe('replace /graph#single_leg');
    // A later pop (the user's own back) is not.
    expect(runner.ownPop?.()).toBe(false);
  });

  it('a sheet re-opened while the pop was in flight gets its entry back', () => {
    const h = historyFake();
    const f = fakes(sheetState('single_leg'));
    const runner = runnerFor(f, { url: h.url });
    runner.run([{ kind: 'url', push: true }]);
    f.state = { ...f.state, sheet: null };
    runner.run([{ kind: 'url', push: false }]);
    f.state = sheetState('ankle_pick');
    runner.run([{ kind: 'url', push: true }]); // deferred
    f.timers.fire(); // the close's back()
    expect(runner.ownPop?.()).toBe(true);
    expect(h.calls.at(-1)).toBe('push /graph?t=ankle_pick#ankle_pick');
    expect(h.url.inPushedEntry?.()).toBe(true);
    expect(h.entries.map((e) => e.url)).toEqual(['/graph', '/graph?t=ankle_pick#ankle_pick']);
  });

  it('a pop that never reports back is settled by the timeout', () => {
    const h = historyFake();
    const f = fakes(sheetState('single_leg'));
    const runner = runnerFor(f, { url: h.url });
    runner.run([{ kind: 'url', push: true }]);
    f.state = { ...f.state, sheet: null };
    runner.run([{ kind: 'url', push: false }]);
    f.timers.fire(); // the deferred back()
    expect(h.calls.at(-1)).toBe('back');
    expect(f.timers.pendingCount()).toBe(1);
    expect(POP_TIMEOUT_MS).toBeGreaterThan(0);
    f.timers.fire();
    expect(h.calls.at(-1)).toBe('replace /graph#single_leg');
    expect(runner.ownPop?.()).toBe(false);
  });

  it('close + navigate away in one handler never pops under the new route (Open in Library)', () => {
    const h = historyFake();
    const f = fakes({
      ...INITIAL,
      selected: 'back_control',
      sheet: { kind: 'position', id: 'back_control', detent: 'half' },
    });
    const runner = runnerFor(f, { url: h.url });
    runner.run([{ kind: 'url', push: true }]);
    expect(h.calls).toEqual(['push /graph?p=back_control#back_control']);

    // PositionSheet: onClose() (sheet/close → url(false)), then navigate().
    f.state = { ...f.state, sheet: null };
    runner.run([{ kind: 'url', push: false }]);
    h.navigateAway('/library/back_control');
    f.timers.fire();

    // A back() now would traverse OFF Library, onto the graph.
    expect(h.calls).not.toContain('back');
    expect(h.url.current()).toBe('/library/back_control');
    // The sheet's entry stays under Library, still naming its sheet: back
    // from Library re-opens what the user left from.
    expect(h.entries.map((e) => e.url)).toEqual([
      '/graph',
      '/graph?p=back_control#back_control',
      '/library/back_control',
    ]);
    // Settled: nothing pending, and the next pop is the user's, not ours.
    expect(f.timers.pendingCount()).toBe(0);
    expect(runner.ownPop?.()).toBe(false);
    expect(h.calls).toHaveLength(1);
  });

  it('a platform back that beats the deferred pop settles it (no second back())', () => {
    const h = historyFake();
    const f = fakes(sheetState('single_leg'));
    const runner = runnerFor(f, { url: h.url });
    runner.run([{ kind: 'url', push: true }]);
    f.state = { ...f.state, sheet: null };
    runner.run([{ kind: 'url', push: false }]);
    h.url.back?.(); // the user's own back, before our timer ran
    h.calls.length = 0;
    expect(runner.ownPop?.()).toBe(true);
    expect(f.timers.pendingCount()).toBe(0);
    expect(h.calls).toEqual(['replace /graph#single_leg']);
    expect(h.index()).toBe(0);
  });

  it('a sheet swap on the pushed entry replaces it (the mark stays)', () => {
    const h = historyFake();
    const f = fakes(sheetState('single_leg'));
    const runner = runnerFor(f, { url: h.url });
    runner.run([{ kind: 'url', push: true }]);
    f.state = sheetState('ankle_pick');
    runner.run([{ kind: 'url', push: false }]);
    expect(h.calls.at(-1)).toBe('replace /graph?t=ankle_pick#ankle_pick');
    expect(h.url.inPushedEntry?.()).toBe(true);
  });

  it('an entry the graph did not push (a cold ?t= link) is replaced, never popped', () => {
    const h = historyFake();
    h.url.replace('/graph?t=single_leg#single_leg');
    h.calls.length = 0;
    const f = fakes({ ...INITIAL, selected: 'single_leg' });
    runnerFor(f, { url: h.url }).run([{ kind: 'url', push: false }]);
    expect(h.calls).toEqual(['replace /graph#single_leg']);
  });

  it('showUrl: a bare /graph under an open sheet gets the sheet entry back (tab return)', () => {
    const h = historyFake(); // the tab bar pushed a bare `/graph`
    const f = fakes(sheetState('single_leg'));
    const runner = runnerFor(f, { url: h.url });
    runner.showUrl?.();
    expect(h.calls).toEqual(['replace /graph#single_leg', 'push /graph?t=single_leg#single_leg']);
    expect(h.url.inPushedEntry?.()).toBe(true);
    // Android back now closes the sheet: it lands on the sheet-less entry.
    h.url.back?.();
    expect(h.url.current()).toBe('/graph#single_leg');
    // Shown again with nothing to fix: no write at all.
    const before = h.calls.length;
    h.url.push('/graph?t=single_leg#single_leg');
    runner.showUrl?.();
    expect(h.calls).toHaveLength(before + 1);
  });

  it('showUrl: without a sheet it only replaces (selection, concept filter)', () => {
    const h = historyFake();
    const f = fakes({
      ...INITIAL,
      selected: 'mount',
      filters: { ...INITIAL.filters, conceptIds: ['3_joint_rule'] },
    });
    runnerFor(f, { url: h.url }).showUrl?.();
    expect(h.calls).toEqual(['replace /graph?concept=3_joint_rule#mount']);
    expect(h.entries).toHaveLength(1);
  });

  it('showUrl waits for a pending pop and never writes off /graph', () => {
    const h = historyFake();
    const f = fakes(sheetState('single_leg'));
    const runner = runnerFor(f, { url: h.url });
    runner.run([{ kind: 'url', push: true }]);
    f.state = { ...f.state, sheet: null };
    runner.run([{ kind: 'url', push: false }]); // back() in flight
    const calls = h.calls.length;
    runner.showUrl?.();
    expect(h.calls).toHaveLength(calls);

    const g = historyFake();
    g.leaveGraph();
    runnerFor(fakes(sheetState('single_leg')), { url: g.url }).showUrl?.();
    expect(g.calls).toEqual([]);
  });

  it('writes nothing once the router has left /graph', () => {
    const h = historyFake();
    h.leaveGraph();
    const f = fakes(sheetState('single_leg'));
    const runner = runnerFor(f, { url: h.url });
    runner.run([{ kind: 'url', push: true }]);
    runner.run([{ kind: 'url', push: false }]);
    expect(h.calls).toEqual([]);
  });
});

describe('defaultUrl carries the router history state through', () => {
  // react-router keeps { idx, key, usr } in history.state. TechniqueScreen
  // reads `idx` for its direct-entry guard and a scroll restorer keys on
  // `location.key`, so a graph selection that wrote `null` would erase the
  // router's bookkeeping for the rest of the session.
  function stubHistory(state: unknown) {
    const calls: { kind: 'push' | 'replace'; state: unknown; url: string }[] = [];
    let current = state;
    vi.stubGlobal('history', {
      get state() {
        return current;
      },
      pushState(next: unknown, _title: string, url: string) {
        calls.push({ kind: 'push', state: next, url });
        current = next;
      },
      replaceState(next: unknown, _title: string, url: string) {
        calls.push({ kind: 'replace', state: next, url });
        current = next;
      },
    });
    vi.stubGlobal('location', { pathname: '/graph', search: '', hash: '' });
    return calls;
  }

  afterEach(() => vi.unstubAllGlobals());

  it('preserves idx and key on push and replace', () => {
    const calls = stubHistory({ idx: 4, key: 'abc123', usr: undefined });
    const url = defaultUrl();

    url.push('/graph?t=single_leg#standing');
    url.replace('/graph#standing');

    expect(calls.map((c) => c.kind)).toEqual(['push', 'replace']);
    for (const call of calls) {
      expect(call.state).toMatchObject({ idx: 4, key: 'abc123' });
    }
  });

  it('never writes null over an existing entry', () => {
    const calls = stubHistory({ idx: 0, key: 'default' });
    defaultUrl().replace('/graph#mount');
    expect(calls[0]?.state).not.toBeNull();
  });

  it('passes a non-object state through a replace unchanged (nothing to preserve)', () => {
    const calls = stubHistory(null);
    defaultUrl().replace('/graph#mount');
    expect(calls[0]?.state).toBeNull();
  });

  it('marks the entries it PUSHES (per document), and a replace keeps the mark', () => {
    const calls = stubHistory({ idx: 2, key: 'r' });
    const url = defaultUrl();
    expect(url.inPushedEntry?.()).toBe(false);
    url.push('/graph?t=single_leg#single_leg');
    expect(calls[0]?.state).toMatchObject({ idx: 2, key: 'r' });
    expect(isPushedEntry(calls[0]?.state)).toBe(true);
    expect(url.inPushedEntry?.()).toBe(true);
    url.replace('/graph?t=ankle_pick#ankle_pick');
    expect(isPushedEntry(calls[1]?.state)).toBe(true);
    // A mark from another document (a reload keeps history.state) is not ours.
    expect(isPushedEntry({ [SHEET_ENTRY_FIELD]: 'another-document' })).toBe(false);
    expect(isPushedEntry(null)).toBe(false);
  });

  it('knows when the location has left /graph', () => {
    stubHistory({ idx: 0, key: 'k' });
    expect(defaultUrl().onGraph?.()).toBe(true);
    vi.stubGlobal('location', { pathname: '/review', search: '', hash: '' });
    expect(defaultUrl().onGraph?.()).toBe(false);
    vi.stubGlobal('location', { pathname: '/graphs', search: '', hash: '' });
    expect(defaultUrl().onGraph?.()).toBe(false);
  });

  it('reports pathname + search + hash for the no-op guard', () => {
    stubHistory({ idx: 1, key: 'k' });
    vi.stubGlobal('location', { pathname: '/graph', search: '?concept=base', hash: '#standing' });
    expect(defaultUrl().current()).toBe('/graph?concept=base#standing');
  });
});

// ─── Phase 2 effects (P2-T4, spec §5.5) ──────────────────────────────────────

/** A promise the test settles by hand. */
function deferred<T>() {
  let resolve: (value: T) => void = () => undefined;
  let reject: (error: Error) => void = () => undefined;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/** Let every queued promise reaction run. */
async function flush(): Promise<void> {
  for (let i = 0; i < 10; i += 1) await Promise.resolve();
}

/** A flow root the fade / ripple drivers accept, with `n` rendered nodes. */
function fakeRoot(n: number): EffectRoot {
  const attrs = new Map<string, string>();
  return {
    querySelectorAll: () =>
      Array.from({ length: n }, () => ({
        getAttribute: () => null,
        querySelector: () => null,
      })),
    setAttribute: (name, value) => void attrs.set(name, value),
    removeAttribute: (name) => void attrs.delete(name),
    getBoundingClientRect: () => ({}),
  };
}

const OUTCOME: ReviewOutcome = { advanced: true, nextReview: '2026-07-10T12:00:00.000Z' };

/** The answers that come back from a write: they must never be dispatched inside `dispatch`. */
const WRITE_ANSWERS: ReadonlySet<string> = new Set(['review/recorded', 'reviews/recorded']);

/**
 * The REAL store with the REAL runner (only the drivers and the writes are
 * fakes), so the order of reduce → effects → notify, and every re-entry, is
 * the one the screen gets. `reentrant` collects every write answer that was
 * dispatched while a dispatch was still on the stack (the fake emergence
 * driver settles synchronously on purpose, like the camera's "no move" — the
 * store queues those, and they are not answers from a write).
 */
function liveStore(extra: Partial<EffectDeps> = {}) {
  const log: string[] = [];
  const reentrant: string[] = [];
  let inside = 0;
  let store: GraphStore | null = null;
  const f = fakes();
  const runner = runnerFor(f, {
    dispatch: (action) => {
      if (inside > 0 && WRITE_ANSWERS.has(action.type)) reentrant.push(action.type);
      log.push(`dispatch:${action.type}`);
      live.dispatch(action);
    },
    getState: () => store?.getState() ?? INITIAL,
    runFade: (_root, mode) => log.push(`fade:${mode}`),
    runDraw: (ids) => log.push(`draw:in:${ids.join(',')}`),
    resetDraw: (ids) => log.push(`draw:reset:${ids.join(',')}`),
    runRipple: () => {
      log.push('ripple');
      return 0;
    },
    root: () => fakeRoot(12),
    marks: {
      put: () => {
        log.push('marks');
        return Promise.resolve();
      },
    },
    toast: (message) => log.push(`toast:${message}`),
    haptic: (kind) => log.push(`haptic:${kind}`),
    ...extra,
  });
  store = createGraphStore(runner, { getView: () => view, now: () => NOW_MS });
  const inner = store;
  inner.subscribe(() => log.push('notify'));
  const live = {
    dispatch(action: GraphAction) {
      inside += 1;
      try {
        inner.dispatch(action);
      } finally {
        inside -= 1;
      }
    },
    getState: () => inner.getState(),
  };
  live.dispatch({ type: 'ready', rows: rows(), link: null, isDesktop: false });
  log.length = 0;
  return { store: live, log, reentrant, fakes: f };
}

describe('Phase 2 effects: grades answer after dispatch, never inside it', () => {
  it('a recall grade → recordReview → review/recorded, reduced after the dispatch returned', async () => {
    const calls: [string, number][] = [];
    const { store, log, reentrant } = liveStore({
      recordReview: (id, quality) => {
        calls.push([id, quality]);
        return Promise.resolve(OUTCOME);
      },
    });
    store.dispatch({ type: 'recall/toggle' });
    store.dispatch({ type: 'node/tap', id: 'half_guard_bottom' });
    store.dispatch({ type: 'recall/prompt', id: 'dogfight' });
    store.dispatch({ type: 'recall/reveal' });
    log.length = 0;
    store.dispatch({ type: 'recall/grade', hit: true });
    // The write started inside the dispatch; its answer did not.
    expect(calls).toEqual([['dogfight', 4]]);
    expect(log).not.toContain('dispatch:review/recorded');
    expect(store.getState().recall.pending).toMatchObject({ id: 'dogfight', phase: 'grading' });

    await flush();
    expect(log).toContain('dispatch:review/recorded');
    expect(reentrant).toEqual([]);
    expect(store.getState().recall.pending).toBeNull();
    expect(store.getState().recall.outcomes.get('dogfight')).toEqual({
      quality: 4,
      advanced: true,
      nextReview: OUTCOME.nextReview,
    });
  });

  it('a write that throws synchronously still answers ok:false asynchronously', async () => {
    const { store, log, reentrant } = liveStore({
      recordReview: () => {
        throw new Error('IDB closed');
      },
    });
    store.dispatch({ type: 'recall/toggle' });
    store.dispatch({ type: 'recall/prompt', id: 'dogfight' });
    store.dispatch({ type: 'recall/reveal' });
    expect(() => store.dispatch({ type: 'recall/grade', hit: false })).not.toThrow();
    expect(log).not.toContain('dispatch:review/recorded');
    await flush();
    expect(reentrant).toEqual([]);
    // Back to "shown": the learner can grade again.
    expect(store.getState().recall.pending).toMatchObject({ id: 'dogfight', phase: 'shown' });
    expect(log).toContain('toast:Could not save the grade');
  });

  it('maps a resolved write to ok:true (seq, quality, advanced, nextReview) and a rejection to ok:false', async () => {
    const f = fakes();
    const runner = runnerFor(f, {
      recordReview: (id) =>
        id === 'bad' ? Promise.reject(new Error('quota')) : Promise.resolve(OUTCOME),
    });
    runner.run([
      { kind: 'recordReview', seq: 3, techniqueId: 'dogfight', quality: 4 },
      { kind: 'recordReview', seq: 4, techniqueId: 'bad', quality: 1 },
    ]);
    expect(f.dispatched).toEqual([]);
    await flush();
    expect(f.dispatched).toEqual([
      {
        type: 'review/recorded',
        seq: 3,
        id: 'dogfight',
        ok: true,
        quality: 4,
        advanced: true,
        nextReview: OUTCOME.nextReview,
      },
      { type: 'review/recorded', seq: 4, id: 'bad', ok: false, refused: false },
    ]);
  });

  it('maps the repo refusal (NotAReviewCardError) to ok:false, refused:true — single and batched, counted apart from failures', async () => {
    const f = fakes();
    const runner = runnerFor(f, {
      recordReview: (id) =>
        id === 'page'
          ? Promise.reject(new NotAReviewCardError(id))
          : id === 'bad'
            ? Promise.reject(new Error('quota'))
            : Promise.resolve(OUTCOME),
    });
    runner.run([{ kind: 'recordReview', seq: 5, techniqueId: 'page', quality: 4 }]);
    await flush();
    expect(f.dispatched).toEqual([
      { type: 'review/recorded', seq: 5, id: 'page', ok: false, refused: true },
    ]);
    runner.run([
      {
        kind: 'recordReviews',
        seq: 6,
        items: [
          { techniqueId: 'page', quality: 4 },
          { techniqueId: 'bad', quality: 1 },
          { techniqueId: 'dogfight', quality: 4 },
        ],
      },
    ]);
    for (let i = 0; i < 3; i++) await flush();
    expect(f.dispatched.at(-1)).toEqual({
      type: 'reviews/recorded',
      seq: 6,
      done: 3,
      total: 3,
      advanced: 1,
      failed: 1,
      refused: 1,
      lastId: 'dogfight',
      lastOk: true,
    });
  });

  it('a refused recall grade through the real store: the card is dropped, not re-armed, with the neutral notice', async () => {
    const calls: string[] = [];
    const { store, log, reentrant } = liveStore({
      recordReview: (id) => {
        calls.push(id);
        return Promise.reject(new NotAReviewCardError(id));
      },
    });
    store.dispatch({ type: 'recall/toggle' });
    store.dispatch({ type: 'recall/prompt', id: 'dogfight' });
    store.dispatch({ type: 'recall/reveal' });
    store.dispatch({ type: 'recall/grade', hit: true });
    await flush();
    expect(reentrant).toEqual([]);
    expect(calls).toEqual(['dogfight']);
    // No retry offered: no card, the name stays revealed (a tap cannot ask it again).
    expect(store.getState().recall.pending).toBeNull();
    expect(store.getState().recall.revealed.has('dogfight')).toBe(true);
    expect(store.getState().recall.outcomes.has('dogfight')).toBe(false);
    expect(log).toContain(`toast:${NOT_GRADED_NOTICE}`);
    expect(log).not.toContain('toast:Could not save the grade');
    store.dispatch({ type: 'recall/grade', hit: true });
    await flush();
    expect(calls).toEqual(['dogfight']);
  });

  it('recordReviews: sequential in step order, one progressive report per write', async () => {
    const f = fakes();
    const pendingWrites: { id: string; d: ReturnType<typeof deferred<ReviewOutcome>> }[] = [];
    const runner = runnerFor(f, {
      recordReview: (id) => {
        const d = deferred<ReviewOutcome>();
        pendingWrites.push({ id, d });
        return d.promise;
      },
    });
    runner.run([
      {
        kind: 'recordReviews',
        seq: 7,
        items: [
          { techniqueId: 'a', quality: 4 },
          { techniqueId: 'b', quality: 1 },
          { techniqueId: 'c', quality: 4 },
        ],
      },
    ]);
    // Only the first write has started, and nothing is reported yet.
    expect(pendingWrites.map((w) => w.id)).toEqual(['a']);
    expect(f.dispatched).toEqual([]);

    pendingWrites[0]?.d.resolve({ advanced: true, nextReview: null });
    await flush();
    expect(pendingWrites.map((w) => w.id)).toEqual(['a', 'b']);
    expect(f.dispatched).toEqual([
      {
        type: 'reviews/recorded',
        seq: 7,
        done: 1,
        total: 3,
        advanced: 1,
        failed: 0,
        refused: 0,
        lastId: 'a',
        lastOk: true,
      },
    ]);

    pendingWrites[1]?.d.reject(new Error('offline'));
    await flush();
    pendingWrites[2]?.d.resolve({ advanced: false, nextReview: null });
    await flush();
    expect(f.dispatched.slice(1)).toEqual([
      {
        type: 'reviews/recorded',
        seq: 7,
        done: 2,
        total: 3,
        advanced: 1,
        failed: 1,
        refused: 0,
        lastId: 'b',
        lastOk: false,
      },
      {
        type: 'reviews/recorded',
        seq: 7,
        done: 3,
        total: 3,
        advanced: 1,
        failed: 1,
        refused: 0,
        lastId: 'c',
        lastOk: true,
      },
    ]);
  });

  it('the tour summary grades through the real store: progressive, never re-entrant', async () => {
    const order: string[] = [];
    const { store, reentrant } = liveStore({
      recordReview: (id, quality) => {
        order.push(`${id}:${quality}`);
        return Promise.resolve({ advanced: true, nextReview: null });
      },
    });
    store.dispatch({
      type: 'tour/start',
      startId: 'half_guard_bottom',
      targetId: 'back_control',
      origin: 'pick',
    });
    store.dispatch({ type: 'tour/reveal' });
    store.dispatch({ type: 'tour/mark', hit: false });
    store.dispatch({ type: 'tour/next' });
    expect(store.getState().tour?.summary).toBe(true);
    store.dispatch({ type: 'tour/gradeMarked' });
    expect(store.getState().tour?.grading).toMatchObject({ done: 0, total: 1 });
    await flush();
    expect(order).toEqual(['dogfight:1']);
    expect(reentrant).toEqual([]);
    expect(store.getState().tour?.grading).toMatchObject({ done: 1, total: 1, advanced: 1 });
  });

  it('recordRehearsal passes the technique id (null when absent) and reports the outcome', async () => {
    const f = fakes();
    const logged: [number, string | null][] = [];
    const toasts: { message: string; kind?: string }[] = [];
    runnerFor(f, {
      recordRehearsal: (durationS, techniqueId) => {
        logged.push([durationS, techniqueId]);
        return Promise.resolve();
      },
      toast: (message, o) => toasts.push({ message, kind: o?.kind }),
    }).run([
      { kind: 'recordRehearsal', durationS: 42, techniqueId: 'dogfight' },
      { kind: 'recordRehearsal', durationS: 9 },
    ]);
    expect(logged).toEqual([
      [42, 'dogfight'],
      [9, null],
    ]);
    await flush();
    expect(toasts.map((t) => t.message)).toEqual(['Rehearsal logged', 'Rehearsal logged']);

    const g = fakes();
    const failed: { message: string; kind?: string }[] = [];
    runnerFor(g, {
      recordRehearsal: () => Promise.reject(new Error('offline')),
      toast: (message, o) => failed.push({ message, kind: o?.kind }),
    }).run([{ kind: 'recordRehearsal', durationS: 9 }]);
    await flush();
    expect(failed).toEqual([{ message: 'Could not log the rehearsal', kind: 'error' }]);
  });
});

describe('Phase 2 effects: drivers run inside dispatch, before notify', () => {
  it('a tour start fades and resets its route before React hears of it', () => {
    const { store, log } = liveStore();
    store.dispatch({
      type: 'tour/start',
      startId: 'half_guard_bottom',
      targetId: 'back_control',
      origin: 'pick',
    });
    const notifyAt = log.indexOf('notify');
    expect(notifyAt).toBeGreaterThan(-1);
    expect(log.indexOf('fade:nodes')).toBeGreaterThan(-1);
    expect(log.indexOf('fade:nodes')).toBeLessThan(notifyAt);
    const reset = log.indexOf(
      'draw:reset:pe_half_guard_bottom__dogfight,le_dogfight__back_control',
    );
    expect(reset).toBeGreaterThan(-1);
    expect(reset).toBeLessThan(notifyAt);

    log.length = 0;
    store.dispatch({ type: 'tour/reveal' });
    const drawAt = log.indexOf('draw:in:pe_half_guard_bottom__dogfight,le_dogfight__back_control');
    expect(drawAt).toBeGreaterThan(-1);
    expect(drawAt).toBeLessThan(log.indexOf('notify'));
  });

  it('a quiz pick draws the answer edge before notify', () => {
    const { store, log } = liveStore({ recordReview: () => Promise.resolve(OUTCOME) });
    store.dispatch({ type: 'quiz/start' });
    log.length = 0;
    store.dispatch({ type: 'quiz/pick', positionId: 'back_control' });
    const drawAt = log.indexOf('draw:in:le_americana_to_gift_wrap__back_control');
    expect(drawAt).toBeGreaterThan(-1);
    expect(drawAt).toBeLessThan(log.indexOf('notify'));
  });

  it('fade: fadeMode of the root (≤ 40 nodes → nodes, else group), the reduced flag, no root → nothing', () => {
    const f = fakes();
    const seen: [string, boolean][] = [];
    const spy: EffectDeps['runFade'] = (_root, mode, reduced) => void seen.push([mode, reduced]);
    runnerFor(f, { runFade: spy, root: () => fakeRoot(40) }).run([{ kind: 'fade' }]);
    runnerFor(f, { runFade: spy, root: () => fakeRoot(41) }).run([{ kind: 'fade' }]);
    runnerFor(f, { runFade: spy, root: () => fakeRoot(3), reduced: () => true }).run([
      { kind: 'fade' },
    ]);
    runnerFor(f, { runFade: spy, root: () => null }).run([{ kind: 'fade' }]);
    expect(seen).toEqual([
      ['nodes', false],
      ['group', false],
      ['nodes', true],
    ]);
  });

  it('the default root is the one GraphCanvas publishes (null while unmounted / hidden)', () => {
    const f = fakes();
    const roots: unknown[] = [];
    const spy: EffectDeps['runFade'] = (root) => void roots.push(root);
    const runner = runnerFor(f, { runFade: spy });
    runner.run([{ kind: 'fade' }]);
    expect(roots).toEqual([]);
    const root = fakeRoot(2);
    setFlowRoot(root);
    try {
      runner.run([{ kind: 'fade' }]);
    } finally {
      setFlowRoot(null);
    }
    runner.run([{ kind: 'fade' }]);
    expect(roots).toEqual([root]);
  });

  it('drawPath: in → runDraw, reset → resetDraw, both with the reduced flag', () => {
    const f = fakes();
    const seen: string[] = [];
    runnerFor(f, {
      reduced: () => true,
      runDraw: (ids, o) => void seen.push(`in ${ids.join(',')} ${String(o.reduced)}`),
      resetDraw: (ids, o) => void seen.push(`reset ${ids.join(',')} ${String(o.reduced)}`),
    }).run([
      { kind: 'drawPath', edgeIds: ['pe_a__b', 'le_b__c'], mode: 'in' },
      { kind: 'drawPath', edgeIds: ['le_b__c'], mode: 'reset' },
    ]);
    expect(seen).toEqual(['in pe_a__b,le_b__c true', 'reset le_b__c true']);
  });
});

describe('Phase 2 effects: ripple, marks, toast actions', () => {
  const waves = [['dogfight'], ['back_control']];

  it('ripple: after delayMs, on the root, with the full schedule and the tone', () => {
    const f = fakes();
    const root = fakeRoot(5);
    const calls: { root: unknown; schedule: unknown; tone: string }[] = [];
    runnerFor(f, {
      root: () => root,
      runRipple: (r, schedule, tone) => {
        calls.push({ root: r, schedule, tone });
        return 0;
      },
    }).run([{ kind: 'ripple', waves, tone: 'hit', delayMs: 240 }]);
    expect(calls).toEqual([]);
    expect(f.timers.pendingCount()).toBe(1);
    f.timers.fire();
    expect(calls).toEqual([{ root, schedule: rippleSchedule(waves, false), tone: 'hit' }]);
  });

  it('ripple is skipped under reduced motion and while three blooms are in flight', () => {
    const calls: string[] = [];
    const runRipple: EffectDeps['runRipple'] = () => {
      calls.push('ripple');
      return 0;
    };
    const reducedFakes = fakes();
    runnerFor(reducedFakes, { reduced: () => true, runRipple, root: () => fakeRoot(1) }).run([
      { kind: 'ripple', waves, tone: 'hit' },
    ]);
    expect(reducedFakes.timers.pendingCount()).toBe(0);

    const blooming = fakes({ ...INITIAL, blooms: new Set(['a', 'b', 'c']) });
    runnerFor(blooming, { runRipple, root: () => fakeRoot(1) }).run([
      { kind: 'ripple', waves, tone: 'miss' },
    ]);
    expect(blooming.timers.pendingCount()).toBe(0);

    const two = fakes({ ...INITIAL, blooms: new Set(['a', 'b']) });
    runnerFor(two, { runRipple, root: () => fakeRoot(1) }).run([
      { kind: 'ripple', waves, tone: 'miss' },
    ]);
    two.timers.fire();
    expect(calls).toEqual(['ripple']);
  });

  it('a pending ripple dies with the runner', () => {
    const f = fakes();
    const calls: string[] = [];
    const runner = runnerFor(f, {
      root: () => fakeRoot(1),
      runRipple: () => {
        calls.push('ripple');
        return 0;
      },
    });
    runner.run([{ kind: 'ripple', waves, tone: 'hit', delayMs: 120 }]);
    runner.dispose();
    f.timers.fire();
    expect(calls).toEqual([]);
  });

  it('persistMarks writes inside the dispatch, before any animation or notify', () => {
    const { store, log } = liveStore();
    store.dispatch({ type: 'bloom/detected', ids: ['dogfight'], silent: ['mount_escape'] });
    expect(log.indexOf('marks')).toBeGreaterThan(-1);
    expect(log.indexOf('marks')).toBeLessThan(log.indexOf('haptic:success'));
    expect(log.indexOf('marks')).toBeLessThan(log.indexOf('notify'));
  });

  it('persistMarks passes ids + seeded through and swallows a failure (the next bake retries)', async () => {
    const f = fakes();
    const puts: [readonly string[], boolean][] = [];
    runnerFor(f, {
      marks: {
        put: (ids, seeded) => {
          puts.push([ids, seeded]);
          return Promise.reject(new Error('quota'));
        },
      },
    }).run([{ kind: 'persistMarks', ids: ['a', 'b'], seeded: true }]);
    expect(puts).toEqual([[['a', 'b'], true]]);
    await flush();
    expect(f.toasts).toEqual([]);
    expect(f.dispatched).toEqual([]);
  });

  it('toastAction: label + duration, and the action dispatches only when tapped', () => {
    const f = fakes();
    let options: ToastOptions | undefined;
    const action: GraphAction = { type: 'rehearsal/logLate', durationS: 95, techniqueId: null };
    runnerFor(f, {
      toast: (message, o) => {
        f.toasts.push(message);
        options = o;
      },
    }).run([
      {
        kind: 'toastAction',
        message: 'Rehearsal not logged',
        label: 'Log anyway',
        action,
        ms: 4000,
      },
    ]);
    expect(f.toasts).toEqual(['Rehearsal not logged']);
    expect(options).toMatchObject({ actionLabel: 'Log anyway', duration: 4000 });
    expect(f.dispatched).toEqual([]);
    options?.onAction?.();
    expect(f.dispatched).toEqual([action]);
  });
});

describe('a real draw survives its overlay unmounting mid-draw', () => {
  afterEach(() => clearDraws());
  afterAll(() => {
    if (RAF_SHIM.installed) Reflect.deleteProperty(globalThis, 'requestAnimationFrame');
  });

  it('keeps drawing to 1 after its only subscriber leaves (motion stops unobserved values)', async () => {
    const id = 'le_probe__culled';
    const progress = drawProgress(id);
    // The DrawOverlay's useTransform subscription…
    const overlay = progress.on('change', () => undefined);
    runDraw([id], { reduced: false });
    // …gone mid-draw: the edge was culled while the step's camera moved.
    overlay();
    await vi.waitFor(() => expect(progress.get()).toBe(1), { timeout: 2000, interval: 25 });
  });
});
