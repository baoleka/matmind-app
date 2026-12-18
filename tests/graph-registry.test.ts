/**
 * The mode-slice registry (plan Item 2 step 3, `store/registry.ts`) on FRESH
 * modules. Every case starts from `vi.resetModules()`, so tour / quiz /
 * recall / focus / lens / bloom are unregistered until the case loads them. (The
 * harness imported below for its fixtures registers them eagerly, but only in
 * this file's static module graph; the modules each case imports after the
 * reset are new instances with an empty registry.)
 *
 * - Before registration the chain is nav alone: the lazy actions are the
 *   core's no-ops, and `needsModeSlices` says which actions would miss a slice.
 * - `ensureModeSlices()` is one shared `import('./modeSlices')`; registering
 *   bumps `registryVersion()`, and the composed reducer picks the slices up.
 *   What runs the effects only those slices ask for comes with them.
 * - `createGraphStore` holds an action that needs the slices, and everything
 *   after it, until the load settles, then replays them in order. A failed
 *   load drops only what still needs the slices, and the registry asks again
 *   on the next one (what these cases cover is that logic: Vitest's loader
 *   re-runs a module, while a browser whose module map caches the failed
 *   fetch rejects it again until a reload — store/registry.ts). A replay that
 *   throws is reported and does not drop the actions held behind it.
 * - `needsModeSlices` is a forecast of which static paths reach a lazy slice:
 *   every (state, action) pair it lets through must reduce the same with the
 *   slices as without them, or that action would run unheld and miss them.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { EffectRunner } from '../src/app/screens/graph/effects';
import type {
  DeepLink,
  GraphAction,
  GraphEffect,
  GraphUi,
  Step,
} from '../src/app/screens/graph/graphStore';
import { T0_MS, seedView } from './helpers/graphHarness';

const MODE_SLICES_ID = '../src/app/screens/graph/store/modeSlices';

const view = seedView();
const ctx = { view, nowMs: T0_MS };
const HGB = 'half_guard_bottom';
const MOUNT = 'mount';

async function fresh() {
  vi.resetModules();
  const registry = await import('../src/app/screens/graph/store/registry');
  const slices = await import('../src/app/screens/graph/store/slices');
  const store = await import('../src/app/screens/graph/graphStore');
  const binding = await import('../src/app/screens/graph/useGraphStore');
  const nav = await import('../src/app/screens/graph/store/nav');
  const ready: GraphUi = { ...store.INITIAL, ready: true, layoutStatus: 'ready' };
  return { registry, slices, store, binding, nav, ready };
}

type Fresh = Awaited<ReturnType<typeof fresh>>;

function after(f: Fresh, s: GraphUi, ...actions: GraphAction[]): GraphUi {
  return actions.reduce((state, a) => f.store.reduce(state, a, ctx).state, s);
}

/** A recording runner and a store over it (no DOM, no timers). */
function storeFor(f: Fresh) {
  const effects: GraphEffect[] = [];
  const runner: EffectRunner = {
    run(batch) {
      effects.push(...batch);
    },
    dispose() {},
  };
  const store = f.binding.createGraphStore(runner, {
    getView: () => view,
    now: () => T0_MS,
    initial: f.ready,
  });
  return { store, effects };
}

afterEach(() => {
  vi.doUnmock(MODE_SLICES_ID);
  vi.unstubAllGlobals();
});

describe('before registration: nav only', () => {
  it('the chain is nav, and nothing is registered', async () => {
    const f = await fresh();
    expect(f.registry.registryVersion()).toBe(0);
    expect(f.registry.modeSlicesReady()).toBe(false);
    expect(f.registry.modeEffects()).toBeNull();
    for (const name of ['tour', 'quiz', 'recall', 'focus', 'lens', 'bloom'] as const) {
      expect(f.registry.modeSlice(name)).toBeNull();
    }
    expect(f.slices.activeSlices()).toEqual([f.nav.reduceNav]);
  });

  it('a lazy action is the core no-op; the static slice still runs', async () => {
    const f = await fresh();
    for (const a of [
      { type: 'lens/toggle' },
      { type: 'quiz/start' },
      { type: 'recall/toggle' },
      { type: 'tour/fromHere', id: MOUNT },
      { type: 'focus/set', id: MOUNT },
      { type: 'bloom/detected', ids: ['entry_to_slx'], silent: [] },
    ] satisfies GraphAction[]) {
      const step = f.store.reduce(f.ready, a, ctx);
      expect(step.state, a.type).toBe(f.ready);
      expect(step.effects, a.type).toEqual([]);
    }
    // nav is static: it runs (what a first view shows, `?nav=tonight` among it).
    expect(f.store.reduce(f.ready, { type: 'quickNav/tab', tab: 'due' }, ctx).state).toMatchObject({
      quickNavTab: 'due',
    });
    // The chain's end pick cannot start a tour without its slice: nothing changes.
    const picking = after(f, f.ready, { type: 'chain/toggle' }, { type: 'node/tap', id: HGB });
    expect(picking.chain.mode).toBe('pickEnd');
    expect(f.store.reduce(picking, { type: 'node/tap', id: MOUNT }, ctx).state).toBe(picking);
  });

  it('needsModeSlices names the actions that would miss a lazy slice', async () => {
    const f = await fresh();
    const needs = (s: GraphUi, a: GraphAction): boolean => f.registry.needsModeSlices(s, a);
    expect(needs(f.ready, { type: 'lens/toggle' })).toBe(true);
    expect(needs(f.ready, { type: 'tour/tick', intent: 0 })).toBe(true);
    expect(needs(f.ready, { type: 'preview/play' })).toBe(true);
    expect(needs(f.ready, { type: 'menu/pick', item: 'rehearse' })).toBe(true);
    expect(needs(f.ready, { type: 'menu/pick', item: 'focus' })).toBe(true);
    expect(needs(f.ready, { type: 'menu/pick', item: 'notes' })).toBe(false);
    expect(needs(f.ready, { type: 'focus/set', id: MOUNT })).toBe(true);
    // A long press on a technique focuses on it: held, whatever is under it.
    expect(needs(f.ready, { type: 'node/longPress', id: MOUNT })).toBe(true);
    expect(needs(f.ready, { type: 'navigate', id: MOUNT })).toBe(false);
    expect(needs(f.ready, { type: 'quickNav/tab', tab: 'tonight' })).toBe(false);
    // A tap only needs the tour when it is the chain's end pick.
    const picking = after(f, f.ready, { type: 'chain/toggle' }, { type: 'node/tap', id: HGB });
    expect(needs(f.ready, { type: 'node/tap', id: MOUNT })).toBe(false);
    expect(needs(picking, { type: 'node/tap', id: MOUNT })).toBe(true);
    // A state only a lazy slice makes: every action needs them.
    expect(needs({ ...f.ready, lens: true }, { type: 'navigate', id: MOUNT })).toBe(true);
    const focus = { id: HGB, degree: 1 } as const;
    expect(needs({ ...f.ready, focus }, { type: 'navigate', id: MOUNT })).toBe(true);
  });

  it('every action the core leaves to the slices is either a static one or needs the registry', async () => {
    const f = await fresh();
    const { LAZY_SLICE_ACTIONS, STATIC_SLICE_ACTIONS } = f.registry;
    // graphStore.ts's SLICE_ACTIONS is these two lists: no type in both.
    const all: readonly string[] = [...STATIC_SLICE_ACTIONS, ...LAZY_SLICE_ACTIONS];
    expect(new Set(all).size).toBe(all.length);
    expect(LAZY_SLICE_ACTIONS.length).toBeGreaterThan(30);
    // Only `type` is read for these actions (menu/pick and node/tap are not slice actions).
    const needs = (type: string): boolean =>
      f.registry.needsModeSlices(f.ready, { type } as GraphAction);
    for (const type of LAZY_SLICE_ACTIONS) expect(needs(type), type).toBe(true);
    // Owned by the static nav slice.
    for (const type of STATIC_SLICE_ACTIONS) expect(needs(type), type).toBe(false);
  });
});

describe('registration', () => {
  it('ensureModeSlices loads once, registers the six, and the chain picks them up', async () => {
    const f = await fresh();
    const first = f.registry.ensureModeSlices();
    expect(f.registry.ensureModeSlices()).toBe(first);
    await first;
    expect(f.registry.modeSlicesReady()).toBe(true);
    expect(f.registry.registryVersion()).toBe(1);

    const [tour, quiz, recall, focus, lens, bloom, mode, effects] = await Promise.all([
      import('../src/app/screens/graph/store/tour'),
      import('../src/app/screens/graph/store/quiz'),
      import('../src/app/screens/graph/store/recall'),
      import('../src/app/screens/graph/store/focus'),
      import('../src/app/screens/graph/store/lens'),
      import('../src/app/screens/graph/store/bloom'),
      import('../src/app/screens/graph/store/modeSlices'),
      import('../src/app/screens/graph/store/modeEffects'),
    ]);
    expect(f.slices.activeSlices()).toEqual([
      tour.reduceTour,
      quiz.reduceQuiz,
      recall.reduceRecall,
      focus.reduceFocus,
      f.nav.reduceNav,
      lens.reduceLens,
      bloom.reduceBloom,
    ]);
    // What runs their effects came along.
    expect(f.registry.modeEffects()).toBe(effects.runModeEffect);
    // Registering the same slices again changes nothing (the cache key holds).
    f.registry.registerModeSlices(mode.MODE_SLICES, effects.runModeEffect);
    expect(f.registry.registryVersion()).toBe(1);
    await expect(f.registry.ensureModeSlices()).resolves.toBeUndefined();

    // The composed reducer was rebuilt: the lazy actions act now.
    const lensed = f.store.reduce(f.ready, { type: 'lens/toggle' }, ctx);
    expect(lensed.state.lens).toBe(true);
    expect(lensed.effects).toEqual([{ kind: 'fade' }]);
    const toured = after(
      f,
      f.ready,
      { type: 'chain/toggle' },
      { type: 'node/tap', id: HGB },
      { type: 'node/tap', id: MOUNT },
    );
    expect(toured.chain.mode).toBe('playing');
    expect(toured.tour?.origin).toBe('pick');
    expect(f.registry.needsModeSlices(f.ready, { type: 'lens/toggle' })).toBe(false);
  });

  it('a composed reducer built before registration is not reused after it', async () => {
    const f = await fresh();
    // Build (and cache) the nav chain first.
    expect(f.store.reduce(f.ready, { type: 'lens/toggle' }, ctx).state).toBe(f.ready);
    await f.registry.ensureModeSlices();
    expect(f.store.reduce(f.ready, { type: 'lens/toggle' }, ctx).state.lens).toBe(true);
  });
});

describe('createGraphStore: the safety net outside the reducer', () => {
  it('holds a mode action and every action after it, then replays them in order', async () => {
    const f = await fresh();
    const { store, effects } = storeFor(f);
    let notified = 0;
    store.subscribe(() => {
      notified += 1;
    });
    store.dispatch({ type: 'lens/toggle' });
    store.dispatch({ type: 'navigate', id: MOUNT });
    // Nothing reduced yet: the navigate waits behind the lens.
    expect(store.getState()).toBe(f.ready);
    expect(effects).toEqual([]);
    expect(notified).toBe(0);

    await vi.waitFor(() => expect(store.getState().selected).toBe(MOUNT));
    expect(store.getState().lens).toBe(true);
    expect(f.registry.modeSlicesReady()).toBe(true);
    // The lens's fade ran before anything the navigate emitted.
    expect(effects[0]).toEqual({ kind: 'fade' });
    expect(effects.some((e) => e.kind === 'camera')).toBe(true);
    expect(notified).toBe(2);

    // Loaded: the next mode action is reduced in the dispatch itself.
    store.dispatch({ type: 'lens/toggle' });
    expect(store.getState().lens).toBe(false);
  });

  it('an action that needs nothing lazy is never held', async () => {
    const f = await fresh();
    const { store } = storeFor(f);
    store.dispatch({ type: 'navigate', id: MOUNT });
    expect(store.getState().selected).toBe(MOUNT);
    expect(f.registry.modeSlicesReady()).toBe(false);
  });

  it('a replay that throws is reported, and the actions held behind it still run', async () => {
    const f = await fresh();
    const reported: unknown[] = [];
    vi.stubGlobal('reportError', (error: unknown) => {
      reported.push(error);
    });
    const boom = new Error('the runner failed on the replayed lens toggle');
    let thrown = false;
    const runner: EffectRunner = {
      run() {
        if (thrown) return;
        thrown = true;
        throw boom;
      },
      dispose() {},
    };
    const store = f.binding.createGraphStore(runner, {
      getView: () => view,
      now: () => T0_MS,
      initial: f.ready,
    });
    store.dispatch({ type: 'lens/toggle' });
    store.dispatch({ type: 'navigate', id: MOUNT });
    await vi.waitFor(() => expect(store.getState().selected).toBe(MOUNT));
    expect(store.getState().lens).toBe(true);
    expect(reported).toEqual([boom]);
  });

  it('a failed load drops only what still needs the slices; the registry asks again on the next mode action', async () => {
    // The registry's side of a retry: in Vitest the second import() re-runs
    // the module; a browser that caches the failed fetch rejects it again.
    vi.resetModules();
    vi.doMock(MODE_SLICES_ID, () => {
      throw new Error('offline: the mode chunk is not cached');
    });
    const f = await fresh();
    const { store } = storeFor(f);
    store.dispatch({ type: 'lens/toggle' });
    store.dispatch({ type: 'navigate', id: MOUNT });
    await vi.waitFor(() => expect(store.getState().selected).toBe(MOUNT));
    expect(store.getState().lens).toBe(false);
    expect(f.registry.modeSlicesReady()).toBe(false);

    vi.doUnmock(MODE_SLICES_ID);
    store.dispatch({ type: 'lens/toggle' });
    await vi.waitFor(() => expect(store.getState().lens).toBe(true));
    expect(f.registry.modeSlicesReady()).toBe(true);
  });
});

describe('needsModeSlices: nothing it lets through reaches a lazy slice', () => {
  const link = (patch: Partial<DeepLink>): DeepLink => ({
    hashId: null,
    conceptIds: [],
    sheet: null,
    nav: null,
    ...patch,
  });

  /** Every core and static-slice entry point, with the payloads a static path sends. */
  const actionsIn = (s: GraphUi): GraphAction[] => {
    const tech = view.nodes.get(HGB)?.children[0] ?? HGB;
    return [
      { type: 'node/tap', id: HGB },
      { type: 'node/tap', id: MOUNT },
      { type: 'node/tap', id: tech },
      { type: 'node/doubleTap', id: MOUNT },
      { type: 'node/longPress', id: MOUNT },
      { type: 'node/longPress', id: tech },
      { type: 'pane/tap' },
      { type: 'pane/doubleTap' },
      { type: 'menu/pick', item: 'focus' },
      { type: 'menu/pick', item: 'arrange' },
      { type: 'menu/pick', item: 'notes' },
      { type: 'menu/pick', item: 'rehearse' },
      { type: 'menu/dismiss' },
      { type: 'sheet/close' },
      { type: 'sheet/detent', detent: 'full' },
      { type: 'sheet/openPosition', id: MOUNT },
      { type: 'navigate', id: MOUNT },
      { type: 'navigate', id: tech },
      { type: 'deeplink', link: link({ hashId: MOUNT }) },
      { type: 'deeplink', link: link({ sheet: { kind: 'technique', id: tech } }) },
      { type: 'deeplink', link: link({ nav: 'tonight' }) },
      { type: 'popstate', link: link({}) },
      { type: 'popstate', link: link({ hashId: MOUNT }) },
      { type: 'filters/search', value: 'guard' },
      { type: 'filters/found', ids: new Set([MOUNT, tech]) },
      { type: 'filters/show' },
      { type: 'filters/type', value: 'submission' },
      { type: 'filters/concept', ids: ['base'] },
      { type: 'filters/clear' },
      { type: 'overview' },
      { type: 'position/close', id: MOUNT },
      { type: 'quickNav/set', open: true },
      { type: 'quickNav/tab', tab: 'tonight' },
      { type: 'chain/toggle' },
      { type: 'chain/step', delta: 1 },
      { type: 'chain/step', delta: -1 },
      { type: 'expandAll' },
      { type: 'collapseAll' },
      { type: 'cluster/settled', id: MOUNT, value: 1 },
      { type: 'camera/settled', intent: s.intent },
      { type: 'camera/request', goal: { kind: 'fit', ids: [MOUNT] } },
      { type: 'tier/set', tier: 'detail' },
      { type: 'viewport/set', isDesktop: true },
      { type: 'structure/reconcile' },
      { type: 'peel' },
      { type: 'focus/set', id: MOUNT },
      { type: 'focus/degree', degree: 2 },
      { type: 'focus/back' },
      { type: 'focus/clear' },
      { type: 'preview/set', id: MOUNT },
      { type: 'preview/clear' },
      { type: 'preview/play' },
      { type: 'portal/go', id: MOUNT },
      { type: 'trail/pick', id: MOUNT },
      { type: 'wedge/go', id: MOUNT },
      { type: 'selection/clear' },
      { type: 'expansion/close', id: MOUNT },
      { type: 'arrange/set', on: true },
    ];
  };

  it('each (state, action) it does not hold reduces the same once the slices are registered', async () => {
    const f = await fresh();
    // The states a static path can leave the map in before the chunk loads.
    const states: Record<string, GraphUi> = {
      idle: f.ready,
      pickStart: after(f, f.ready, { type: 'chain/toggle' }),
      pickEnd: after(f, f.ready, { type: 'chain/toggle' }, { type: 'node/tap', id: HGB }),
      selected: after(f, f.ready, { type: 'navigate', id: MOUNT }),
      reading: after(f, f.ready, { type: 'navigate', id: 'entry_to_slx' }),
      listed: after(f, f.ready, { type: 'quickNav/set', open: true }),
      searching: after(
        f,
        f.ready,
        { type: 'filters/search', value: 'guard' },
        { type: 'filters/found', ids: new Set([HGB]) },
      ),
      arranging: after(f, f.ready, { type: 'arrange/set', on: true }),
    };
    expect(states.pickEnd?.chain.mode).toBe('pickEnd');
    expect(states.reading?.sheet).not.toBeNull();
    expect(states.searching?.found).not.toBeNull();
    // Every action a static slice owns is sampled: a lazy one listed there by mistake shows.
    const sampled = new Set(actionsIn(f.ready).map((a) => a.type));
    for (const type of f.registry.STATIC_SLICE_ACTIONS) expect(sampled.has(type), type).toBe(true);

    const unheld: { label: string; s: GraphUi; a: GraphAction; step: Step }[] = [];
    for (const [name, s] of Object.entries(states)) {
      for (const a of actionsIn(s)) {
        if (f.registry.needsModeSlices(s, a)) continue;
        unheld.push({
          label: `${name} + ${JSON.stringify(a)}`,
          s,
          a,
          step: f.store.reduce(s, a, ctx),
        });
      }
    }
    // Long presses, a focus, a path, "Rehearse from here" and the pick-end tap are
    // held; everything else is not.
    expect(unheld.length).toBeGreaterThan(Object.keys(states).length * 35);

    await f.registry.ensureModeSlices();
    for (const { label, s, a, step } of unheld) {
      expect(f.store.reduce(s, a, ctx), label).toEqual(step);
    }
  });
});
