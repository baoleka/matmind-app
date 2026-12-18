/**
 * The graph's address bar over a browser history in miniature: the REAL
 * reducer and effect runner (effects.ts), and the screen's location handlers
 * as GraphScreen.tsx wires them — every `popstate` goes to `runner.ownPop()`
 * first (the `hashchange` a traversal queues after it is that traversal, not
 * read again), an Activity show re-reads the location as a `deeplink` and a
 * bare `/graph` gets the kept state written back (`runner.showUrl`). Entries carry
 * the graph's push mark and react-router's key (a router push opens a new
 * key, the graph's own push carries the current entry's, a replace keeps it),
 * Back and Forward move a cursor (an entry of another route is read by no
 * graph handler and takes no graph write), and the screen's pop handler reads
 * one that changes the key twice: as the Back, which writes nothing then, and
 * the entry it landed on as a link. Timers run on a virtual clock, so a
 * closing sheet's deferred `back()` lands before its timeout. Adversarial
 * review rounds 8 to 10 broke the URL rules in this world; their probes are
 * archived under ~/.claude/plans/matmind-specs/backlog-sweep/.
 */
import type { GraphView } from '../../src/app/screens/graph/graphData';
import {
  createEffectRunner,
  type EffectRunner,
  type EffectUrl,
  type ReviewOutcome,
} from '../../src/app/screens/graph/effects';
import {
  INITIAL,
  reduce,
  type GraphAction,
  type GraphEffect,
  type GraphUi,
  type SkeletonResult,
} from '../../src/app/screens/graph/graphStore';
import { conceptsKey, structureKey } from '../../src/app/screens/graph/useGraphModel';
import { hasLinkContent, isGraphPath, parseDeepLink } from '../../src/app/screens/graph/urlState';
import { T0, T0_MS } from './graphHarness';

export interface HistoryWorld {
  /** Dispatch, run the effects, then every timer due within a second (a pop, its timeout). */
  act(a: GraphAction): readonly GraphEffect[];
  /**
   * The browser's Back: the screen reduces the landed location unless it is
   * the runner's own pop, then, when the Back crossed router entries, reads
   * that entry as a link too (GraphScreen's pop handler).
   */
  back(): void;
  forward(): void;
  /** An Activity show: the screen re-reads the location (a graph one only). */
  reread(): void;
  /**
   * A Back while another route shows: the graph's Activity is hidden, so no
   * handler of its sees it; when it lands on a graph entry, the Activity show
   * re-reads it. With a graph entry current the graph is on screen, and this
   * is a plain `back()`.
   */
  hiddenBack(): void;
  /** Another screen's link: the router opens `url` as a new, unmarked entry (a new key), and the screen reads it. */
  routerPush(url: string): void;
  bar(): string;
  /** Every entry, the current one marked `>`, the graph's pushed ones `(pushed)`. */
  entries(): string[];
  index(): number;
  pushedAt(i: number): boolean;
  state(): GraphUi;
  view(): GraphView;
  setView(view: GraphView): void;
  /**
   * A sync emission: the view becomes `next`, and the screen's effects
   * dispatch what changed — `structure/reconcile` when `structureKey` moved,
   * then `concepts/reconcile` when `conceptsKey` did (GraphScreen.tsx).
   * Returns the actions dispatched. While another route shows, the hidden
   * graph's data effects are torn down: nothing changes, and the view waits
   * for `catchUp` (cloud-lows review round 3: reconciled at once, a parked
   * link landed that the real screen's show had let go).
   */
  sync(next: GraphView): readonly GraphAction[];
  /** The view of a sync the hidden graph has not seen yet, or null. */
  missedSync(): GraphView | null;
  /**
   * The graph, shown again, catches up: its data effects re-mount, and the
   * view a sync brought while it was hidden arrives after the show's location
   * read, dispatched as `sync` does. Returns the actions dispatched (none
   * while hidden, or with nothing missed).
   */
  catchUp(): readonly GraphAction[];
  /** `back()` calls the runner made itself (a closing sheet popping its entry). */
  ownBacks(): number;
  /** The effects of the last call, nested dispatches included. */
  last(): readonly GraphEffect[];
}

const ORIGIN = 'https://matmind.test';

export function historyWorld(
  view0: GraphView,
  start = '/graph',
  init: Partial<GraphUi> = { ready: true, layoutStatus: 'ready' },
): HistoryWorld {
  let view = view0;
  let state: GraphUi = { ...INITIAL, ...init };
  /** The last router key handed out: `routerPush` opens the next. */
  let keys = 0;
  const entries: { url: string; pushed: boolean; key: number }[] = [
    { url: start, pushed: false, key: keys },
  ];
  let index = 0;
  let clock = 0;
  let handle = 0;
  let ownBacks = 0;
  /** The last sync that came while another route showed, for the graph's next show. */
  let hiddenView: GraphView | null = null;
  let last: GraphEffect[] = [];
  const timers = new Map<number, { due: number; run: () => void }>();

  const url: EffectUrl = {
    current: () => entries[index]?.url ?? '',
    push(next) {
      const key = entries[index]?.key ?? 0;
      entries.splice(index + 1);
      entries.push({ url: next, pushed: true, key });
      index = entries.length - 1;
    },
    replace(next) {
      entries[index] = {
        url: next,
        pushed: entries[index]?.pushed === true,
        key: entries[index]?.key ?? 0,
      };
    },
    onGraph: () => isGraphPath(new URL(entries[index]?.url ?? '/graph', ORIGIN).pathname),
    inPushedEntry: () => entries[index]?.pushed === true,
    back() {
      ownBacks += 1;
      if (index === 0) return;
      index -= 1;
      timers.set(++handle, { due: clock, run: onPop });
    },
  };

  const location = () => {
    const at = new URL(entries[index]?.url ?? '/graph', ORIGIN);
    return parseDeepLink({ hash: at.hash, search: at.search });
  };

  const dispatch = (a: GraphAction): void => {
    const step = reduce(state, a, { view, nowMs: T0_MS + clock });
    state = step.state;
    last.push(...step.effects);
    runner.run(step.effects);
  };

  const onGraph = (): boolean => url.onGraph?.() !== false;

  /**
   * The screen's pop handler (GraphScreen.tsx): the Back, then, when it
   * crossed router entries, the entry it landed on read as a link (the Back
   * writes nothing then; that read writes).
   */
  function onPop(crosses = false): void {
    const link = location();
    const own = runner.ownPop?.() === true;
    if (!onGraph()) return;
    if (!own) dispatch({ type: 'popstate', link, crosses });
    if (crosses) read(link);
  }

  /** `link` read as a link (an Activity show, a router push, a Back across router entries). */
  function read(link = location()): void {
    if (!onGraph()) return;
    dispatch({ type: 'deeplink', link });
    if (!hasLinkContent(link)) runner.showUrl?.();
  }

  /** The view becomes `next`; the screen's effects dispatch what changed. */
  function reconcile(next: GraphView): GraphAction[] {
    const actions: GraphAction[] = [];
    if (structureKey(next) !== structureKey(view)) actions.push({ type: 'structure/reconcile' });
    if (conceptsKey(next) !== conceptsKey(view)) actions.push({ type: 'concepts/reconcile' });
    view = next;
    for (const action of actions) dispatch(action);
    return actions;
  }

  const runner: EffectRunner = createEffectRunner({
    camera: { current: null },
    dispatch,
    getState: () => state,
    reduced: () => true,
    nowIso: () => T0,
    url,
    timers: {
      setTimeout: (run, ms) => {
        timers.set(++handle, { due: clock + ms, run });
        return handle;
      },
      clearTimeout: (h) => {
        timers.delete(h);
      },
    },
    toast: () => undefined,
    haptic: () => undefined,
    storage: null,
    root: () => null,
    // The skeleton never answers by itself: a test dispatches `layout/ready`.
    layoutInWorker: () => new Promise<SkeletonResult>(() => undefined),
    saveLayout: () => Promise.resolve(),
    pushLayout: () => Promise.resolve(),
    recordRehearsal: () => Promise.resolve(),
    recordReview: () => new Promise<ReviewOutcome>(() => undefined),
    marks: { put: () => Promise.resolve() },
    runCluster: () => undefined,
    runMoves: () => undefined,
    runFade: () => undefined,
    runDraw: () => undefined,
    resetDraw: () => undefined,
    runRipple: () => 0,
    clearDrivers: () => undefined,
  });

  /** Runs every timer due within the next second, in due order; never the long schedules. */
  const settle = (): void => {
    for (let guard = 0; guard < 100; guard++) {
      let next: [number, { due: number; run: () => void }] | null = null;
      for (const entry of timers) {
        if (entry[1].due > clock + 1000) continue;
        if (next === null || entry[1].due < next[1].due) next = entry;
      }
      if (next === null) return;
      timers.delete(next[0]);
      clock = Math.max(clock, next[1].due);
      next[1].run();
    }
  };

  const traverse = (to: number): void => {
    last = [];
    if (to < 0 || to >= entries.length) return;
    const crosses = entries[to]?.key !== entries[index]?.key;
    index = to;
    onPop(crosses);
    settle();
  };

  const world: HistoryWorld = {
    act(a) {
      last = [];
      dispatch(a);
      settle();
      return last;
    },
    back: () => traverse(index - 1),
    forward: () => traverse(index + 1),
    reread() {
      last = [];
      read();
      settle();
    },
    hiddenBack() {
      if (onGraph()) {
        world.back();
        return;
      }
      last = [];
      if (index === 0) return;
      index -= 1;
      world.reread();
    },
    routerPush(next) {
      entries.splice(index + 1);
      entries.push({ url: next, pushed: false, key: ++keys });
      index = entries.length - 1;
      world.reread();
    },
    bar: () => entries[index]?.url ?? '',
    entries: () =>
      entries.map((e, i) => `${i === index ? '> ' : '  '}${e.url}${e.pushed ? ' (pushed)' : ''}`),
    index: () => index,
    pushedAt: (i) => entries[i]?.pushed === true,
    state: () => state,
    view: () => view,
    setView(next) {
      view = next;
    },
    sync(next) {
      last = [];
      if (!onGraph()) {
        hiddenView = next;
        return [];
      }
      const actions = reconcile(next);
      settle();
      return actions;
    },
    missedSync: () => hiddenView,
    catchUp() {
      last = [];
      const missed = hiddenView;
      if (missed === null || !onGraph()) return [];
      hiddenView = null;
      const actions = reconcile(missed);
      settle();
      return actions;
    },
    ownBacks: () => ownBacks,
    last: () => last,
  };
  return world;
}
