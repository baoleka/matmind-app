/**
 * The concrete `EffectRunner` (Phase 1 spec §1 / §6 / §7, G1).
 *
 * Every side effect the reducer can ask for lands in exactly one branch here:
 * camera, URL history, haptics, toasts, cluster emergence, the layout worker,
 * Dexie persistence, explicit node moves, timers, rehearsal logging and the
 * remembered home position. Two contracts matter more than the rest:
 *
 * - `cluster` and `moveNodes` must run SYNCHRONOUSLY inside `dispatch`,
 *   before `notify` (useGraphStore.ts): they park a MotionValue so the commit
 *   that mounts a strip already paints it at progress 0.
 * - Everything asynchronous re-enters through an action carrying an INTENT
 *   stamp and is dropped when the stamp is stale. The reducer drops stale
 *   stamps too (belt and braces), but dropping here as well means a cancelled
 *   auto-arrange never even wakes React.
 *
 * Every dependency has a browser default and an injectable seam, so the
 * runner is unit-testable under node (tests/graph-store-binding.test.ts) with
 * no DOM, no IndexedDB and no worker.
 *
 * History (plan §9 #1): opening a sheet PUSHES an entry, marked as the
 * graph's own, so Android back closes it. Closing the sheet any other way
 * (pane tap, X, Escape, drag) POPS that entry instead of replacing it —
 * replacing left a duplicate behind and made the next back press a dead one.
 * The pop is asynchronous: until its `popstate` lands, `ownPop()` answers
 * true for it (the screen must not reduce it as a platform back) and every
 * `url` effect waits, then the landed entry is rewritten for the state at
 * that moment. A write whose location has left `/graph` is dropped.
 *
 * The `back()` itself is deferred to a 0 ms timer and re-checked there (the
 * kit Sheet's `pendingBacks` rule): a close is often the first half of a
 * handler that navigates away next — the position sheet's "Open in Library"
 * — and a traversal queued under the router's push would carry the user OFF
 * the route they just opened. When the sheet's entry is no longer current by
 * then, it stays in history: its URL still names the sheet, so a back onto it
 * re-opens exactly what the user left from.
 *
 * Phase 2 (spec §5.5): the effects only a lazy slice asks for (a grade, a
 * rehearsal, the ripple, the bloom marks) are run by store/modeEffects.ts, from
 * the slices' own chunk. `fade` and `drawPath` run here, synchronously, before
 * `notify`, like `cluster`: the commit that re-dims the map or mounts a draw
 * overlay already reads the start of its animation. The React Flow root those
 * drivers touch is published by `GraphCanvas` (`setFlowRoot`), so the runner
 * needs no DOM query.
 */
import type { RefObject } from 'react';
import type { LayoutRow, MatMindDb } from '../../db/dexie';
import { getDb } from '../../db/dexie';
import { haptic as browserHaptic, type HapticKind } from '../../pwa/haptics';
import { toast as kitToast, type ToastOptions } from '../../ui/kit/Toast';
import type { GraphAction, GraphEffect, GraphUi, Quality } from './graphStore';
import { pushLayout, saveLayout } from './layout/persist';
import type { SkeletonInput, SkeletonResult } from './layout/skeletonData';
import { disposeSkeletonWorker, layoutInWorker } from './layout/skeletonClient';
import { clearClusters, runCluster } from './motion/cluster';
import { fadeMode, runFade, type FadeRoot } from './motion/fade';
import { clearMoves, runMoves } from './motion/moves';
import { clearDraws, resetDraw, runDraw } from './motion/pathDraw';
import type { RippleRoot, runRipple } from './motion/ripple';
import type { CameraApi } from './motion/CameraDriver';
import type { EffectHost } from './store/modeEffects';
import { modeEffects } from './store/registry';
import { isGraphPath, urlForState } from './urlState';

/** Where the graph remembers the position it should land on next session. */
export const HOME_KEY = 'matmind.graph.home';

/** The bits of `localStorage` the home memory needs (injectable for tests). */
export type HomeStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

function defaultStorage(): HomeStorage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

/** Last position the user selected, or null on a first-ever open (plan §9 #5). */
export function readHomeId(storage: HomeStorage | null = defaultStorage()): string | null {
  if (storage === null) return null;
  try {
    const id = storage.getItem(HOME_KEY);
    return id === null || id === '' ? null : id;
  } catch {
    return null;
  }
}

/**
 * Where the `home` camera lands (plan §4.3 "last focused position at Region
 * tier (or the Today suggestion's position)", §9 #5): the remembered position
 * while it is still placed on the map, else the position of Today's rehearse
 * suggestion (`GraphView.homeSuggestion`), else null — fit all at Map tier,
 * which now only an empty map or a suggestion-less library sees. So a fresh
 * profile, or a device whose storage was cleared, lands on the learner's
 * focus rather than the global overview (P5: "the overview is a mode").
 */
export function resolveHomeId(
  remembered: string | null,
  suggested: string | null,
  placed: (id: string) => boolean,
): string | null {
  if (remembered !== null && placed(remembered)) return remembered;
  if (suggested !== null && placed(suggested)) return suggested;
  return null;
}

export function writeHomeId(id: string, storage: HomeStorage | null = defaultStorage()): void {
  if (storage === null || id === '') return;
  try {
    storage.setItem(HOME_KEY, id);
  } catch {
    // Private mode / quota — the home memory is a convenience, never a gate.
  }
}

/** `history` + `location` reduced to what the `url` effect touches. */
export interface EffectUrl {
  /** The current `pathname + search + hash`, for the no-op guard. */
  current(): string;
  /** Pushes an entry MARKED as the graph's sheet entry (see `inPushedEntry`). */
  push(url: string): void;
  replace(url: string): void;
  /** False once the location has left `/graph` (default: always on the graph). */
  onGraph?(): boolean;
  /** True while the current entry is one `push` created in this document. */
  inPushedEntry?(): boolean;
  /** `history.back()`; without it a closing sheet replaces its entry instead. */
  back?(): void;
}

/** The `history.state` field that marks an entry the graph pushed for a sheet. */
export const SHEET_ENTRY_FIELD = 'graphSheet';

/**
 * Per-document stamp for that mark. `history.state` survives a reload, and
 * after one the entry before ours belongs to another document: `back()` would
 * reload the app instead of closing a sheet. Only a mark from THIS document
 * counts. (Not the kit Sheet's `sheet` field on purpose — its stale-entry
 * skipper must never see the graph's entries.)
 */
const DOCUMENT_STAMP = `${Date.now().toString(36)}.${Math.random().toString(36).slice(2)}`;

/** A popped entry that never reported back (back() at the first entry, a hidden tab). */
export const POP_TIMEOUT_MS = 600;

/**
 * react-router (declarative mode) keeps `{ idx, key, usr }` in `history.state`
 * and the shell reads both halves of it: `screens/technique/TechniqueScreen`
 * checks `idx` for its direct-entry guard (a shared link must fall back to the
 * graph instead of leaving the app) and `location.key` is what a scroll
 * restorer keys on. Writing `null` would erase the router's bookkeeping on
 * every selection, so the graph's URL writes CARRY THE EXISTING STATE
 * THROUGH — the same rule `ui/kit/Sheet.tsx` follows via `sheetHistoryState`.
 */
function keepHistoryState(): unknown {
  if (typeof history === 'undefined') return null;
  const current: unknown = history.state;
  return typeof current === 'object' && current !== null
    ? { ...(current as Record<string, unknown>) }
    : current;
}

/** The router's state carried through, plus the graph's sheet-entry mark. */
function markedHistoryState(): Record<string, unknown> {
  const current: unknown = typeof history === 'undefined' ? null : history.state;
  const base =
    typeof current === 'object' && current !== null ? (current as Record<string, unknown>) : {};
  return { ...base, [SHEET_ENTRY_FIELD]: DOCUMENT_STAMP };
}

/**
 * react-router's key for the entry a `history.state` belongs to, as its
 * `location.key` reads it: the state's `key`, or 'default' for an entry it
 * never stamped one on (a fresh load's first). The graph's own entries carry
 * the key of the router entry under them (`markedHistoryState`).
 */
export function routerKeyOf(state: unknown): string {
  const key =
    typeof state === 'object' && state !== null ? (state as { key?: unknown }).key : undefined;
  return typeof key === 'string' && key !== '' ? key : 'default';
}

/** Whether a `history.state` is an entry the graph pushed in this document. */
export function isPushedEntry(state: unknown): boolean {
  return (
    typeof state === 'object' &&
    state !== null &&
    (state as Record<string, unknown>)[SHEET_ENTRY_FIELD] === DOCUMENT_STAMP
  );
}

export function defaultUrl(): EffectUrl {
  return {
    current: () =>
      typeof location === 'undefined'
        ? ''
        : `${location.pathname}${location.search}${location.hash}`,
    push: (url) => history.pushState(markedHistoryState(), '', url),
    replace: (url) => history.replaceState(keepHistoryState(), '', url),
    onGraph: () => typeof location === 'undefined' || isGraphPath(location.pathname),
    inPushedEntry: () => typeof history !== 'undefined' && isPushedEntry(history.state),
    back: () => history.back(),
  };
}

/** Main-thread layout: dagre arrives in its own chunk, only when a worker failed. */
function layoutOnMainThread(input: SkeletonInput): Promise<SkeletonResult> {
  return import('./layout/skeleton').then(({ layoutSkeleton }) => layoutSkeleton(input));
}

export interface EffectTimers {
  setTimeout(fn: () => void, ms: number): number;
  clearTimeout(handle: number): void;
}

/** The React Flow root the fade and ripple drivers touch (an `HTMLElement` fits). */
export type EffectRoot = FadeRoot & RippleRoot;

/**
 * The graph's `.react-flow` element, published by `GraphCanvas` (a ref on
 * `<ReactFlow>`). Null before it mounts and while the Activity hides it (React
 * detaches refs of a hidden subtree), so nothing animates off screen.
 */
let flowRoot: EffectRoot | null = null;

export function setFlowRoot(root: EffectRoot | null): void {
  flowRoot = root;
}

function defaultTimers(): EffectTimers {
  return {
    setTimeout: (fn, ms) => (typeof window === 'undefined' ? 0 : window.setTimeout(fn, ms)),
    clearTimeout: (handle) => {
      if (typeof window !== 'undefined') window.clearTimeout(handle);
    },
  };
}

/** What `repo.recordReview` answers that the graph reports (spec §6: never predicted). */
export interface ReviewOutcome {
  advanced: boolean;
  nextReview: string | null;
}

export interface EffectDeps {
  /** Published by `<CameraDriver>`; null until it has mounted. */
  camera: RefObject<CameraApi | null>;
  dispatch(action: GraphAction): void;
  /** The state AFTER the reduce that emitted the effect (intent guards read it). */
  getState(): GraphUi;
  /** Reduced motion right now: OS preference OR the in-app toggle. */
  reduced(): boolean;
  nowIso(): string;

  /** Dexie handle for `persistLayout` (default: the app database, opened lazily). */
  db?: MatMindDb;
  /**
   * Overrides `db` entirely — the seam tests and the smoke harness use.
   * `insertOnly` is `!push`: derived rows never replace a stored row, and
   * `prune` deletes a stored row only when it is a derived one
   * (`layout/persist.saveLayout`, SPEC §4).
   */
  saveLayout?(
    rows: readonly LayoutRow[],
    remove: readonly string[],
    insertOnly: boolean,
    prune: readonly string[],
  ): Promise<void>;
  /**
   * `persistLayout { push: true }` (drag stop, the auto-arrange gesture): the
   * rows are queued for sync AFTER `saveLayout` resolved (SPEC §4, D4).
   * Default: `layout/persist.pushLayout` (mirror + outbox, one transaction).
   */
  pushLayout?(rows: readonly LayoutRow[]): Promise<void>;
  layoutInWorker?(input: SkeletonInput, id: number): Promise<SkeletonResult>;
  /**
   * The same layout on the main thread, for a browser that cannot start (or
   * keep) the module worker. Default: `layoutSkeleton` from a lazily
   * imported chunk, so dagre never weighs on the graph's first load.
   */
  layoutOnMainThread?(input: SkeletonInput): Promise<SkeletonResult>;
  disposeWorker?(): void;
  /**
   * `repo.recordRehearsal('chain', durationS, techniqueId)` — the graph logs
   * only chain rehearsals (the mode enum is not extended, spec §0 rule 2).
   */
  recordRehearsal?(durationS: number, techniqueId: string | null): Promise<unknown>;
  /** `repo.recordReview` — THE grade path; `advanced` is `canAdvanceSrs`'s call inside it. */
  recordReview?(techniqueId: string, quality: Quality): Promise<ReviewOutcome>;
  /** Bloom marks (`learn/marksRepo.putMarks`): idempotent, the next bake retries a failure. */
  marks?: { put(ids: readonly string[], seeded: boolean): Promise<void> };
  /** The flow root for fades and ripples (default: the one `GraphCanvas` publishes). */
  root?(): EffectRoot | null;
  toast?(message: string, options?: ToastOptions): void;
  haptic?(kind: HapticKind): void;
  url?: EffectUrl;
  timers?: EffectTimers;
  storage?: HomeStorage | null;
  /** Emergence / move drivers (injected in tests so nothing animates). */
  runCluster?: typeof runCluster;
  runMoves?: typeof runMoves;
  /** Phase 2 drivers (injected in tests to observe the order and the arguments). */
  runFade?: typeof runFade;
  runDraw?: typeof runDraw;
  resetDraw?: typeof resetDraw;
  runRipple?: typeof runRipple;
  /** Called by `dispose()` after the timers are cleared. */
  clearDrivers?(): void;
}

export interface EffectRunner {
  run(effects: readonly GraphEffect[]): void;
  /**
   * Call first thing on every `popstate`: true when it is the pop the runner
   * asked for (a closing sheet popping its own entry). The landed entry has
   * then been rewritten and the event must NOT be reduced as a platform back.
   */
  ownPop?(): boolean;
  /**
   * Call when the graph is shown on a BARE `/graph` (the tab bar's link has
   * no hash): rewrites the address bar to what the screen still shows. An
   * open sheet gets a marked entry of its own again, above the sheet-less
   * URL, exactly as if it had just been opened — so a refresh or a share
   * keeps it, and Android back closes it instead of leaving the tab.
   */
  showUrl?(): void;
  dispose(): void;
}

export function createEffectRunner(deps: EffectDeps): EffectRunner {
  const timers = deps.timers ?? defaultTimers();
  const url = deps.url ?? defaultUrl();
  const toast =
    deps.toast ?? ((message: string, options?: ToastOptions) => kitToast(message, options));
  const haptic = deps.haptic ?? browserHaptic;
  const cluster = deps.runCluster ?? runCluster;
  const moves = deps.runMoves ?? runMoves;
  const layout = deps.layoutInWorker ?? layoutInWorker;
  const layoutHere = deps.layoutOnMainThread ?? layoutOnMainThread;
  const storage = deps.storage === undefined ? defaultStorage() : deps.storage;
  const persist =
    deps.saveLayout ??
    ((rows, remove, insertOnly, prune) =>
      saveLayout(deps.db ?? getDb(), rows, remove, { insertOnly, prune }));
  const push = deps.pushLayout ?? pushLayout;
  const rootOf = deps.root ?? (() => flowRoot);
  const fade = deps.runFade ?? runFade;
  const draw = deps.runDraw ?? runDraw;
  const undraw = deps.resetDraw ?? resetDraw;

  const pending = new Set<number>();
  let disposed = false;
  const later = (fn: () => void, ms: number): void => {
    const handle = timers.setTimeout(() => {
      pending.delete(handle);
      fn();
    }, ms);
    pending.add(handle);
  };
  const host: EffectHost = {
    deps,
    timers,
    toast,
    root: rootOf,
    disposed: () => disposed,
    later,
  };
  /** A `back()` of ours whose `popstate` has not landed yet. */
  let popPending = false;
  let popTimer: number | null = null;

  const writeUrl = (push: boolean, rewrite: boolean): void => {
    const state = deps.getState();
    const next = urlForState(state);
    // A rewrite corrects the entry it lands on, pushed or not: never a pop.
    if (rewrite) {
      if (next !== url.current()) url.replace(next);
      return;
    }
    if (!push && state.sheet === null && url.back !== undefined && url.inPushedEntry?.() === true) {
      // The sheet's own entry is current: pop it rather than leave a
      // duplicate `/graph#id` behind it for the next back press to land on —
      // once this task is over (see the header), and every `url` effect
      // waits until then.
      popPending = true;
      popTimer = timers.setTimeout(startPop, 0);
      return;
    }
    if (next === url.current()) return;
    if (push) url.push(next);
    else url.replace(next);
  };

  /** The deferred half of a close: pop the sheet's entry if it is still current. */
  const startPop = (): void => {
    popTimer = null;
    if (disposed || url.onGraph?.() === false || url.inPushedEntry?.() !== true) {
      // A route was pushed over it in the same task (Open in Library): the
      // entry cannot be removed from here, and a `back()` would now leave
      // THAT route. Settle as if the pop had landed.
      landPop();
      return;
    }
    popTimer = timers.setTimeout(() => {
      popTimer = null;
      landPop();
    }, POP_TIMEOUT_MS);
    url.back?.();
  };

  /**
   * Our pop landed, timed out or was called off: write the URL the state
   * wants NOW. A `popstate` that beats the deferred `back()` settles it too —
   * that traversal already left the sheet's entry, so ours is cancelled.
   */
  const landPop = (): boolean => {
    if (!popPending) return false;
    popPending = false;
    if (popTimer !== null) {
      timers.clearTimeout(popTimer);
      popTimer = null;
    }
    if (disposed || url.onGraph?.() === false) return true;
    const state = deps.getState();
    const next = urlForState(state);
    // A sheet opened while the pop was in flight needs its entry after all.
    if (state.sheet !== null) url.push(next);
    else if (next !== url.current()) url.replace(next);
    return true;
  };

  const apply = (effect: GraphEffect): void => {
    switch (effect.kind) {
      case 'camera':
        // No driver yet (first paint) — nothing is waiting on `camera/settled`
        // because the reducer treats it as a pure hook point (spec §2.3).
        // A session's first camera is a cut (B11, `landOn`).
        deps.camera.current?.run(effect.goal, effect.intent, { cut: effect.cut === true });
        return;

      case 'url':
        // The router already shows another route: this write would land on
        // ITS entry (Review under a `/graph#x` address bar).
        if (url.onGraph?.() === false) return;
        // The pending pop rewrites the landed entry for the latest state.
        if (popPending) return;
        writeUrl(effect.push, effect.rewrite === true);
        return;

      case 'haptic':
        haptic(effect.pattern);
        return;

      case 'toast':
        if (effect.toastKind === undefined) toast(effect.message);
        else toast(effect.message, { kind: effect.toastKind });
        return;

      case 'cluster':
        cluster(effect.id, effect.dir, {
          n: effect.n,
          bulk: effect.bulk,
          reduced: deps.reduced(),
          // onComplete only (facts-motion G-M7): an interrupted collapse must
          // never unmount children the user has just re-expanded.
          onSettled: (value) => {
            deps.dispatch({ type: 'cluster/settled', id: effect.id, value });
          },
        });
        return;

      case 'moveNodes':
        moves(effect.moves, {
          ms: effect.ms,
          folds: effect.folds,
          reduced: deps.reduced(),
          // No dispatch: the reducer's scheduled `arrange/stage` is
          // independent, so a cancelled run simply never reports (spec §5.5).
          onSettled: () => undefined,
        });
        return;

      case 'runSkeleton': {
        const intent = effect.intent;
        const stale = (): boolean => disposed || deps.getState().layoutIntent !== intent;
        // `new Worker` may also throw synchronously (no module workers, CSP):
        // that has to reach the fallback too, not escape from `dispatch`.
        const inWorker = (): Promise<SkeletonResult> => {
          try {
            return layout(effect.input, intent);
          } catch (error) {
            return Promise.reject(error instanceof Error ? error : new Error(String(error)));
          }
        };
        void inWorker()
          // A worker that cannot run must not leave an empty map behind:
          // lay the skeleton out here instead (checklist F10). A stale run
          // is not worth the main-thread dagre pass.
          .catch((): Promise<SkeletonResult | null> =>
            stale() ? Promise.resolve(null) : layoutHere(effect.input),
          )
          .then((result) => {
            if (result === null || stale()) return;
            deps.dispatch({ type: 'layout/ready', intent, result });
          })
          .catch(() => {
            if (!disposed) toast('Could not lay the map out', { kind: 'error' });
          });
        return;
      }

      case 'persistLayout':
        // Mirror FIRST, unconditionally: a failed push (its own [graph_layout,
        // outbox] transaction) can never lose the local coordinates. The push
        // re-puts the same rows — an accepted, idempotent double write.
        // Derived rows (push:false) are insert-only: the map was read once,
        // at `ready`, so a row the sync stored since must win over them. For
        // the same reason `prune` spares every stored row that is not derived.
        void persist(effect.rows, effect.remove, !effect.push, effect.prune)
          .then(() => (effect.push ? push(effect.rows) : undefined))
          .catch(() => {
            toast('Could not save the map layout', { kind: 'error' });
          });
        return;

      case 'schedule': {
        const { intent, action, delayMs } = effect;
        later(() => {
          // Any intent bump cancelled the staged run that scheduled this.
          if (deps.getState().intent === intent) deps.dispatch(action);
        }, delayMs);
        return;
      }

      case 'rememberHome':
        writeHomeId(effect.id, storage);
        return;

      case 'drawPath':
        // Synchronous, before notify: the overlay the commit mounts starts
        // from the value this parks.
        if (effect.mode === 'in') draw(effect.edgeIds, { reduced: deps.reduced() });
        else undraw(effect.edgeIds, { reduced: deps.reduced() });
        return;

      case 'fade': {
        // Synchronous, before notify: `data-fade` must be on the root when
        // React commits the new dim levels.
        const root = rootOf();
        if (root !== null) fade(root, fadeMode(root), deps.reduced(), timers);
        return;
      }

      default:
        // Every other kind is a lazy slice's, and the runner came with the slice
        // that asks (store/registry.ts). A new kind that neither of the two
        // handles fails the type check here.
        modeEffects()?.(effect, host);
    }
  };

  const showUrl = (): void => {
    if (disposed || popPending || url.onGraph?.() === false) return;
    const state = deps.getState();
    const next = urlForState(state);
    if (next === url.current()) return;
    if (state.sheet === null || url.inPushedEntry?.() === true) {
      url.replace(next);
      return;
    }
    const under = urlForState({ ...state, sheet: null });
    if (under !== url.current()) url.replace(under);
    url.push(next);
  };

  return {
    run(effects) {
      if (disposed) return;
      for (const effect of effects) apply(effect);
    },
    ownPop: landPop,
    showUrl,
    dispose() {
      disposed = true;
      for (const handle of pending) timers.clearTimeout(handle);
      pending.clear();
      if (popTimer !== null) timers.clearTimeout(popTimer);
      popTimer = null;
      popPending = false;
      if (deps.clearDrivers !== undefined) {
        deps.clearDrivers();
        return;
      }
      clearClusters();
      clearMoves();
      clearDraws();
      (deps.disposeWorker ?? disposeSkeletonWorker)();
    },
  };
}
