/**
 * The graph store binding (Phase 1 spec §1 / G1) — `reduce` + an injected
 * `EffectRunner`, exposed to React through `useSyncExternalStore`.
 *
 * `dispatch` is deliberately three ordered steps:
 *   1. `reduce(state, action, ctx)` → the next state and its effects;
 *   2. `runner.run(effects)` SYNCHRONOUSLY, before any component re-renders;
 *   3. `notify()` — and only when the state reference actually changed.
 *
 * Step 2 before step 3 is the whole trick behind the motion in §5.4 / §5.5:
 * `runCluster` / `runMoves` park their MotionValue at the start of the
 * animation, so the very first commit that mounts a strip (or moves a station)
 * already paints it at progress 0. If the effects ran after `notify` — or in
 * a `useEffect` — the strip would flash at its final place for one frame.
 *
 * Step 3's identity guard is what makes the reducer's "a branch that changes
 * nothing returns the SAME state" rule pay off: a repeated no-op tap costs
 * zero React renders.
 *
 * Re-entrancy: an effect MAY dispatch — the camera reports
 * `camera/settled(intent)` immediately when a goal resolves to "do not move".
 * Such actions are QUEUED and reduced after the current one has notified, so
 * an effect never observes a half-applied state and the before-notify
 * ordering of the first action's effects is preserved.
 *
 * Lazy mode slices (store/registry.ts, plan Item 2 step 3): an action that
 * `needsModeSlices` is HELD, with every action after it (order is kept),
 * until `ensureModeSlices()` settles; then they are dispatched again. Every
 * surface that dispatches a mode action already imports the slices, so this
 * is a safety net (the smoke hook, a future caller), and it lives here, not in
 * the reducer, which stays pure and synchronous. If the load fails, the held
 * actions that still need the slices are dropped (they would be no-ops) and
 * the rest run, so nothing retries in a loop. There is no timeout: while the
 * chunk request is pending — a stalled one included — every action waits
 * behind the held one. Each replay is its own dispatch, as it was before it
 * was held: one that throws is reported (`reportError`) and the replay goes
 * on, so it cannot take the actions held behind it down with it.
 *
 * No JSX here on purpose: the module map names this file `useGraphStore.ts`,
 * and the provider is a single element.
 */
import {
  createContext,
  createElement,
  useCallback,
  useContext,
  useRef,
  useSyncExternalStore,
  type ReactElement,
  type ReactNode,
} from 'react';
import type { EffectRunner } from './effects';
import type { GraphView } from './graphData';
import { INITIAL, reduce, type GraphAction, type GraphUi } from './graphStore';
import { ensureModeSlices, needsModeSlices } from './store/registry';

export interface GraphStore {
  getState(): GraphUi;
  dispatch(action: GraphAction): void;
  subscribe(listener: () => void): () => void;
}

/** The two things `reduce` needs beyond the action (spec §2.1 `Ctx`). */
export interface GraphStoreCtx {
  /** The live Dexie view; read fresh on every dispatch. */
  getView(): GraphView;
  /** Injectable clock (`Date.now` by default) — the chain timer reads it. */
  now?(): number;
  initial?: GraphUi;
}

/**
 * Surfaces an error the way an uncaught throw would (the window `error`
 * event, the console) without unwinding the caller. `queueMicrotask` where
 * the platform has no `reportError`.
 */
function reportUncaught(error: unknown): void {
  if (typeof globalThis.reportError === 'function') {
    globalThis.reportError(error);
    return;
  }
  queueMicrotask(() => {
    throw error;
  });
}

export function createGraphStore(runner: EffectRunner, ctx: GraphStoreCtx): GraphStore {
  const now = ctx.now ?? Date.now;
  const listeners = new Set<() => void>();
  const queue: GraphAction[] = [];
  let state: GraphUi = ctx.initial ?? INITIAL;
  let flushing = false;
  /** Actions waiting for the lazy mode slices (null = nothing held). */
  let held: GraphAction[] | null = null;

  const notify = (): void => {
    for (const listener of [...listeners]) listener();
  };

  const release = (): void => {
    const actions = held ?? [];
    held = null;
    for (const action of actions) {
      if (needsModeSlices(state, action)) continue;
      try {
        dispatch(action);
      } catch (error) {
        // Runs in a promise callback: a rethrow would drop every action held
        // behind this one and surface only as an unhandled rejection.
        reportUncaught(error);
      }
    }
  };

  const step = (action: GraphAction): void => {
    if (held !== null) {
      held.push(action);
      return;
    }
    if (needsModeSlices(state, action)) {
      held = [action];
      void ensureModeSlices().then(release, release);
      return;
    }
    const result = reduce(state, action, { view: ctx.getView(), nowMs: now() });
    const changed = result.state !== state;
    state = result.state;
    if (result.effects.length > 0) runner.run(result.effects);
    if (changed) notify();
  };

  const dispatch = (action: GraphAction): void => {
    queue.push(action);
    if (flushing) return;
    flushing = true;
    try {
      let next = queue.shift();
      while (next !== undefined) {
        step(next);
        next = queue.shift();
      }
    } finally {
      // A throw inside one action must not leave the queue wedged.
      queue.length = 0;
      flushing = false;
    }
  };

  return {
    getState: () => state,
    dispatch,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

const StoreContext = createContext<GraphStore | null>(null);

export interface GraphStoreProviderProps {
  store: GraphStore;
  children: ReactNode;
}

export function GraphStoreProvider({ store, children }: GraphStoreProviderProps): ReactElement {
  return createElement(StoreContext.Provider, { value: store }, children);
}

export function useGraphStoreApi(): GraphStore {
  const store = useContext(StoreContext);
  if (store === null) throw new Error('useGraphStoreApi outside <GraphStoreProvider>');
  return store;
}

/**
 * Subscribe to a slice. The snapshot is memoised on `(state, selector)`, so a
 * selector that builds an object (`(s) => ({ a: s.a })`) is safe: the same
 * state returns the very same object and `useSyncExternalStore` never sees a
 * "snapshot changed while rendering" loop.
 */
export function useGraphUi<T>(selector: (state: GraphUi) => T): T {
  const store = useGraphStoreApi();
  const last = useRef<{ state: GraphUi; selector: (state: GraphUi) => T; value: T } | null>(null);
  const getSnapshot = useCallback((): T => {
    const state = store.getState();
    const cached = last.current;
    if (cached !== null && cached.state === state && cached.selector === selector) {
      return cached.value;
    }
    const value = selector(state);
    last.current = { state, selector, value };
    return value;
  }, [store, selector]);
  return useSyncExternalStore(store.subscribe, getSnapshot, getSnapshot);
}

export function useDispatch(): (action: GraphAction) => void {
  return useGraphStoreApi().dispatch;
}
