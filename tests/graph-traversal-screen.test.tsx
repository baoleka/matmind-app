/**
 * A Back or Forward at screen level (the adversarial review of the cloud-lows
 * branch: a quiz's rewrite of the bar, read again by the screen, lost what
 * the entry had parked).
 * - The browser fires `popstate`, then, when the traversal changed the
 *   fragment, a `hashchange` it queued (HTML: history traversal). Both report
 *   the one traversal, so GraphScreen.tsx reads it once — as the Back it is,
 *   one layer of the entry (SPEC §URL) — and does not read it again as a
 *   link, which applied the whole entry.
 * - A Back across router entries moves react-router's location key, and the
 *   screen reads the entry it landed on as a link, after the Back, which
 *   writes nothing then (SPEC §URL). A browser runs react-router's popstate
 *   listener before the graph's, and React renders its new location in the
 *   microtask checkpoint between them (the location effect with it), so the
 *   effect leaves both reads to the pop handler (review rounds 2 and 3: read
 *   there, the entry was read before the Back, or after it from the bar the
 *   Back had rewritten).
 *
 * LIVE: the real GraphScreen, store, reducer and effect runner on the fake DOM
 * (tests/helpers/fakeDom.ts), under a MemoryRouter, or a BrowserRouter over
 * the stand-in history, read and driven through the smoke hook every test
 * build installs; the window's listeners are recorded and fired by hand, in
 * the browser's order. Stood in: the data (the seed's view), the clock, the
 * stored layout (so `ready` lands at once), the canvas, the lazy mode
 * surfaces and keys, and the sheet body.
 */
import { act, Activity, useEffect, useLayoutEffect, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MatmindGraphHook } from '../src/app/screens/graph/smokeHook';
import {
  FakeElement,
  fireListeners,
  installFakeDom,
  recordListeners,
  type RecordedListener,
} from './helpers/fakeDom';

// Plain elements over the real module: the graph's motion drivers build their
// easings (`cubicBezier`) when they load.
vi.mock('motion/react', async (importOriginal) => {
  const { motionStandIn } = await import('./helpers/reviewHarness');
  return { ...(await importOriginal<typeof import('motion/react')>()), ...motionStandIn() };
});

vi.mock('../src/app/ui/useWallClock', async (importOriginal) => {
  const { T0 } = await import('./helpers/graphHarness');
  return {
    ...(await importOriginal<typeof import('../src/app/ui/useWallClock')>()),
    useWallClock: () => new Date(T0),
  };
});

vi.mock('../src/app/screens/graph/useGraphData', async (importOriginal) => {
  const { seedView } = await import('./helpers/graphHarness');
  const view = seedView();
  return {
    ...(await importOriginal<typeof import('../src/app/screens/graph/useGraphData')>()),
    useGraphView: () => view,
  };
});

vi.mock('../src/app/screens/graph/layout/persist', async (importOriginal) => {
  const { seedView, T0 } = await import('./helpers/graphHarness');
  const { layoutSkeleton } = await import('../src/app/screens/graph/layout/skeleton');
  const { skeletonInput } = await import('../src/app/screens/graph/layout/skeletonData');
  const { layoutFromResult, rowsFor } = await import('../src/app/screens/graph/store/helpers');
  const view = seedView();
  const layout = layoutFromResult(layoutSkeleton(skeletonInput(view)), view);
  const rows = rowsFor(layout, layout.keys(), T0);
  return {
    ...(await importOriginal<typeof import('../src/app/screens/graph/layout/persist')>()),
    loadLayout: () => Promise.resolve(rows),
    saveLayout: () => Promise.resolve(),
    pushLayout: () => Promise.resolve(),
  };
});

vi.mock('../src/app/screens/graph/GraphCanvas', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/app/screens/graph/GraphCanvas')>()),
  GraphCanvas: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
}));

vi.mock('../src/app/screens/graph/GraphModes', () => {
  const none = (): null => null;
  return {
    FlowModes: none,
    StageModes: none,
    ModeSheets: none,
    ModePanel: none,
    ModeWatchers: none,
    RecallToggle: none,
    RehearseFromHere: none,
  };
});

vi.mock('../src/app/screens/graph/GraphKeys', () => ({ GraphKeys: (): null => null }));

vi.mock('../src/app/screens/technique/TechniqueSheet', () => ({
  TechniqueSheetBody: (): null => null,
}));

const ORIGIN = 'https://matmind.test';
/** A step the 'app' mount runs once the graph shows, before the screen's passive effects. */
const onShow: { run: (() => void) | null } = { run: null };
/** A link from another screen: a concept the view knows, a technique not synced yet. */
const LINK = '/graph?concept=kuzushi&t=not_synced#not_synced';

let dom: ReturnType<typeof installFakeDom>;
let windowListeners: RecordedListener[];
const location = { pathname: '/graph', search: '', hash: '' };
const rect = { top: 0, bottom: 0, left: 0, right: 0, width: 0, height: 0 };
const history = { state: null as unknown };

/** The address bar as the browser shows it: where `go` left it. */
const href = (): string => `${ORIGIN}${location.pathname}${location.search}${location.hash}`;

function go(url: string): void {
  const at = new URL(url, ORIGIN);
  Object.assign(location, { pathname: at.pathname, search: at.search, hash: at.hash });
}

beforeEach(() => {
  dom = installFakeDom();
  windowListeners = recordListeners(globalThis.window as object);
  go(LINK);
  history.state = null;
  Object.defineProperty(location, 'href', { configurable: true, get: href });
  Object.assign(history, {
    pushState(state: unknown, _title: string, url?: string): void {
      history.state = state;
      if (url !== undefined) go(url);
    },
    replaceState(state: unknown, _title: string, url?: string): void {
      history.state = state;
      if (url !== undefined) go(url);
    },
    back: (): void => undefined,
  });
  const media = {
    matches: false,
    addEventListener: (): void => undefined,
    removeEventListener: (): void => undefined,
  };
  vi.stubGlobal('location', location);
  vi.stubGlobal('history', history);
  vi.stubGlobal('navigator', { vibrate: () => true });
  vi.stubGlobal('HTMLElement', FakeElement);
  vi.stubGlobal('requestAnimationFrame', () => 1);
  vi.stubGlobal('cancelAnimationFrame', () => undefined);
  Object.assign(globalThis.window as object, {
    location,
    history,
    innerHeight: 800,
    scrollY: 0,
    matchMedia: () => media,
    setTimeout: (run: () => void, ms: number) => setTimeout(run, ms),
    clearTimeout: (handle: ReturnType<typeof setTimeout>) => clearTimeout(handle),
  });
  Object.assign(dom.document, { querySelector: (): null => null });
  // No layout in the fake DOM: every box is empty.
  Object.assign(FakeElement.prototype, { getBoundingClientRect: () => rect });
});

afterEach(() => {
  onShow.run = null;
  Reflect.deleteProperty(FakeElement.prototype, 'getBoundingClientRect');
  vi.unstubAllGlobals();
  dom.uninstall();
  go('/graph');
});

/**
 * The screen mounted under `router`, and the smoke hook it installed: a
 * MemoryRouter, a BrowserRouter over the stand-in history, or that with the
 * graph kept in an <Activity> shown on `/graph` only, as App.tsx keeps it
 * (`navigate` is the router's, for a link to another screen).
 */
async function mount(router: 'memory' | 'browser' | 'app'): Promise<{
  hook: MatmindGraphHook;
  navigate: (to: string) => Promise<void>;
  unmount: () => Promise<void>;
}> {
  const { default: GraphScreen } = await import('../src/app/screens/graph/GraphScreen');
  const { GRAPH_HOOK_KEY } = await import('../src/app/screens/graph/smokeHook');
  const { BrowserRouter, MemoryRouter, useLocation, useNavigate } = await import('react-router');
  const { createRoot } = await import('react-dom/client');
  const container = dom.document.createElement('div');
  const root = createRoot(container as unknown as Element);
  const at = `${location.pathname}${location.search}${location.hash}`;
  const go: { to: ((to: string) => void) | null } = { to: null };
  function Navigator(): null {
    const navigate = useNavigate();
    useEffect(() => {
      go.to = (to) => {
        void navigate(to);
      };
    }, [navigate]);
    return null;
  }
  /** Runs `onShow.run` once, when the graph shows: after its commit, before its passive effects. */
  function ShowHook(): null {
    useLayoutEffect(() => {
      const run = onShow.run;
      onShow.run = null;
      run?.();
    });
    return null;
  }
  function KeptGraph(): ReactNode {
    const { pathname } = useLocation();
    return (
      <Activity mode={pathname === '/graph' ? 'visible' : 'hidden'}>
        <ShowHook />
        <GraphScreen />
      </Activity>
    );
  }
  await act(async () => {
    root.render(
      router === 'memory' ? (
        <MemoryRouter initialEntries={[at]}>
          <GraphScreen />
        </MemoryRouter>
      ) : router === 'browser' ? (
        <BrowserRouter>
          <GraphScreen />
        </BrowserRouter>
      ) : (
        <BrowserRouter>
          <Navigator />
          <KeptGraph />
        </BrowserRouter>
      ),
    );
  });
  const hook = (globalThis.window as unknown as Record<string, unknown>)[
    GRAPH_HOOK_KEY
  ] as MatmindGraphHook;
  return {
    hook,
    navigate: (to) =>
      act(async () => {
        go.to?.(to);
      }),
    unmount: () =>
      act(async () => {
        root.unmount();
      }),
  };
}

/**
 * When React renders the router's new location against the window's popstate
 * listeners: as a browser dispatches the event (after react-router's own
 * listener, before the graph's); within the event but after the graph's (its
 * listener first); or after the event.
 */
type Order =
  | 'React first, as in a browser'
  | "React within the event, after the graph's handler"
  | 'React after the handlers';
const ORDERS: readonly Order[] = [
  'React first, as in a browser',
  "React within the event, after the graph's handler",
  'React after the handlers',
];

/**
 * `event` as a browser dispatches it: each window listener in turn,
 * `window.event` set to the event while it runs, and a microtask checkpoint
 * after each one (HTML: clean up after running a callback). React renders a
 * transition started during a popstate in that checkpoint (an eager popstate
 * transition), so react-router's re-render, and the screen's location effect
 * with it, run between react-router's listener and the graph's.
 */
async function dispatchAsBrowser(
  event: { readonly type: string; readonly state?: unknown },
  graphFirst = false,
): Promise<void> {
  const g = globalThis as Record<string, unknown>;
  const w = globalThis.window as unknown as Record<string, unknown>;
  const listeners = windowListeners.filter((x) => x.type === event.type);
  if (graphFirst) listeners.reverse();
  g.IS_REACT_ACT_ENVIRONMENT = false;
  try {
    for (const l of listeners) {
      w.event = event;
      l.listener(event);
      for (let i = 0; i < 5; i++) await Promise.resolve();
      w.event = undefined;
    }
  } finally {
    g.IS_REACT_ACT_ENVIRONMENT = true;
  }
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

/**
 * The browser's Back or Forward onto `url`, whose entry holds `state`:
 * popstate, then, when the fragment changed, the hashchange it queued.
 */
async function traverse(url: string, state: unknown, order: Order): Promise<void> {
  const from = href();
  history.state = state;
  go(url);
  const to = href();
  if (order === 'React first, as in a browser') {
    await dispatchAsBrowser({ type: 'popstate', state });
  } else if (order === "React within the event, after the graph's handler") {
    await dispatchAsBrowser({ type: 'popstate', state }, true);
  } else {
    await act(async () => {
      fireListeners(windowListeners, 'popstate', { state });
    });
  }
  if (new URL(from).hash === new URL(to).hash) return;
  await act(async () => {
    fireListeners(windowListeners, 'hashchange', { oldURL: from, newURL: to });
  });
}

describe('a Back at screen level: one traversal, one read', () => {
  it('the hashchange a Back queues after its popstate is not read again as a link', async () => {
    const { hook, unmount } = await mount('memory');
    expect(hook.ready).toBe(true);
    // The link landed its concept; its technique waits for a sync.
    expect(hook.getState().filters.conceptIds).toEqual(['kuzushi']);
    expect(hook.getState().pendingDeepLink?.sheet?.id).toBe('not_synced');
    expect(href()).toBe(`${ORIGIN}${LINK}`);
    const linkState = history.state;

    // A sheet over the link's entry (a pushed entry, the same router key),
    // and the learner drops the chip on it.
    await act(async () => {
      hook.dispatch({ type: 'navigate', id: 'kimura' });
    });
    await act(async () => {
      hook.dispatch({ type: 'filters/concept', ids: [] });
    });
    const sheetEntry = href();
    expect(sheetEntry).toBe(`${ORIGIN}/graph?t=kimura#kimura`);

    // Back: the browser restores the link's entry and fires popstate, then
    // the hashchange it queued (the fragment changed).
    await act(async () => {
      history.state = linkState;
      go(LINK);
      fireListeners(windowListeners, 'popstate', { state: linkState });
    });
    expect(hook.getState().filters.conceptIds).toEqual([]);
    await act(async () => {
      fireListeners(windowListeners, 'hashchange', { oldURL: sheetEntry, newURL: href() });
    });

    // One layer: the sheet closes (its target cannot open yet, so it waits).
    // The chip the learner dropped stays dropped: the entry's concepts are
    // not this Back's layer.
    expect(hook.getState().sheet).toBeNull();
    expect(hook.getState().pendingDeepLink?.sheet?.id).toBe('not_synced');
    expect(hook.getState().filters.conceptIds).toEqual([]);
    await unmount();
  });
});

describe('a hashchange whose traversal was read already is not read again (cloud-lows review round 4)', () => {
  /** A link: a concept the view does not know (it waits), and a technique a question holds. */
  const L = '/graph?concept=ghost&t=kimura#kimura';

  it('a show whose effects ran after a traversal moved the history: its hashchange names a URL the read rewrote', async () => {
    const N = '/graph?concept=ghost&t=kimura#mount'; // only the fragment differs from L
    go('/graph');
    history.state = { usr: null, key: 'k1', idx: 1 };
    const { hook, navigate, unmount } = await mount('app');
    await act(async () => {
      hook.dispatch({ type: 'quiz/start' });
    });
    await navigate('/review');
    // The graph's show effects wait for the page transition; a traversal
    // (go(-n)) lands on L meanwhile, and the show reads it.
    onShow.run = () => {
      history.state = { usr: null, key: 'k0', idx: 0 };
      go(L);
    };
    await navigate(N);
    expect(hook.getState().pendingDeepLink).toMatchObject({ conceptIds: ['ghost'] });
    await act(async () => {
      fireListeners(windowListeners, 'hashchange', {
        oldURL: `${ORIGIN}${N}`,
        newURL: `${ORIGIN}${L}`,
      });
    });
    expect(hook.getState().pendingDeepLink).toMatchObject({ conceptIds: ['ghost'] });
    await unmount();
  });

  it('two traversals in one task: popstate, popstate, then both hashchanges', async () => {
    const E1 = '/graph#side_control_top';
    go('/graph#mount');
    history.state = { usr: null, key: 'k2', idx: 2 };
    const { hook, unmount } = await mount('browser');
    await act(async () => {
      hook.dispatch({ type: 'quiz/start' });
    });
    const from = href();
    history.state = { usr: null, key: 'k1', idx: 1 };
    go(E1);
    await dispatchAsBrowser({ type: 'popstate', state: history.state });
    history.state = { usr: null, key: 'k0', idx: 0 };
    go(L);
    await dispatchAsBrowser({ type: 'popstate', state: history.state });
    expect(hook.getState().pendingDeepLink).toMatchObject({ conceptIds: ['ghost'] });
    await act(async () => {
      fireListeners(windowListeners, 'hashchange', { oldURL: from, newURL: `${ORIGIN}${E1}` });
      fireListeners(windowListeners, 'hashchange', {
        oldURL: `${ORIGIN}${E1}`,
        newURL: `${ORIGIN}${L}`,
      });
    });
    expect(hook.getState().pendingDeepLink).toMatchObject({ conceptIds: ['ghost'] });
    await unmount();
  });
});

describe('a Back across router entries at screen level: the Back, then the entry read again as a link', () => {
  /** Two router entries: `older` under key k0, then /graph#mount under k1, the current one. */
  const onSecondEntry = async (): Promise<Awaited<ReturnType<typeof mount>>> => {
    go('/graph#mount');
    history.state = { usr: null, key: 'k1', idx: 1 };
    const mounted = await mount('browser');
    expect(mounted.hook.ready).toBe(true);
    return mounted;
  };
  const OLDER = { usr: null, key: 'k0', idx: 0 };

  it.each(ORDERS)(
    'a link with two layers the view lacks (%s): what the Back parks gives way to the whole link',
    async (order) => {
      const { hook, unmount } = await onSecondEntry();
      await traverse('/graph?concept=ghost&p=not_synced#not_synced', OLDER, order);
      // The Back's layer (the sheet) waits; the link read after it parks all of it.
      expect(hook.getState().pendingDeepLink).toMatchObject({
        conceptIds: ['ghost'],
        sheet: { kind: 'position', id: 'not_synced' },
        hashId: 'not_synced',
      });
      await unmount();
    },
  );

  it.each(ORDERS)(
    'during a question, onto a Tonight link to a position not synced yet (%s): the target waits, Tonight stays shut, the bar drops it',
    async (order) => {
      const { hook, unmount } = await onSecondEntry();
      await act(async () => {
        hook.dispatch({ type: 'quiz/start' });
      });
      expect(hook.getState().quiz?.picked).toBeNull();
      await traverse('/graph?nav=tonight#not_synced', OLDER, order);
      expect(hook.getState().quickNav).toBe(false);
      expect(hook.getState().pendingDeepLink).toMatchObject({
        hashId: 'not_synced',
        nav: 'tonight',
      });
      expect(href()).toBe(`${ORIGIN}/graph`);
      await unmount();
    },
  );

  it.each(ORDERS)(
    "the learner's own entry, reached back after a re-tap of the Graph tab (%s): its chip comes back with its selection",
    async (order) => {
      go('/graph?concept=kuzushi#mount');
      history.state = { usr: null, key: 'k0', idx: 0 };
      const { hook, navigate, unmount } = await mount('app');
      expect(hook.getState().filters.conceptIds).toEqual(['kuzushi']);
      const entry = history.state;
      await navigate('/graph'); // the Graph tab re-tapped: a new router entry
      await act(async () => {
        hook.dispatch({ type: 'filters/concept', ids: [] });
        hook.dispatch({ type: 'navigate', id: 'side_control_top' });
      });
      await traverse('/graph?concept=kuzushi#mount', entry, order);
      expect(hook.getState().selected).toBe('mount');
      expect(hook.getState().filters.conceptIds).toEqual(['kuzushi']);
      expect(href()).toBe(`${ORIGIN}/graph?concept=kuzushi#mount`);
      await unmount();
    },
  );

  it('a Back from another screen onto a graph entry: the graph shows during the popstate, and reads the entry at once', async () => {
    // No fragment, so no hashchange reads it either (Chromium queues none when
    // the path changes too).
    go('/graph?concept=kuzushi');
    history.state = { usr: null, key: 'k1', idx: 1 };
    const { hook, navigate, unmount } = await mount('app');
    expect(hook.getState().filters.conceptIds).toEqual(['kuzushi']);
    const graphEntry = history.state;
    await navigate('/review');
    expect(location.pathname).toBe('/review');
    // While the graph is hidden its state moves on, as a sync or a landing can.
    await act(async () => {
      hook.dispatch({ type: 'filters/concept', ids: ['theory_of_alignment'] });
    });
    expect(hook.getState().filters.conceptIds).toEqual(['theory_of_alignment']);
    // No pop handler of the graph listens to this Back: its Activity show reads the entry.
    await traverse('/graph?concept=kuzushi', graphEntry, 'React first, as in a browser');
    expect(hook.getState().filters.conceptIds).toEqual(['kuzushi']);
    await unmount();
  });

  it('a show whose effects ran after the history moved on keys the entry it read, so a Back on that entry stays on it', async () => {
    // A page transition holds the graph's effects back after the Graph tab
    // shows it, and a Back lands meanwhile: the effects read the entry the
    // Back landed on, while the router's rendered location is the tab's.
    go('/graph');
    history.state = { usr: null, key: 'k1', idx: 1 };
    const { hook, navigate, unmount } = await mount('app');
    await navigate('/review');
    const landed = { usr: null, key: 'k0', idx: 0 };
    onShow.run = () => {
      history.state = landed;
      go('/graph#mount');
    };
    await navigate('/graph#side_control_top');
    expect(hook.getState().selected).toBe('mount');
    // A sheet over that entry (the same key), then Back: one layer, the sheet.
    await act(async () => {
      hook.dispatch({ type: 'navigate', id: 'kimura' });
    });
    expect(hook.getState().sheet?.id).toBe('kimura');
    await traverse('/graph#mount', landed, 'React first, as in a browser');
    expect(hook.getState().sheet).toBeNull();
    expect(hook.getState().selected).toBe('kimura');
    expect(href()).toBe(`${ORIGIN}/graph#kimura`);
    await unmount();
  });
});
