/**
 * The Why tab inside the graph's technique sheet, at screen level (adversarial
 * review round 15): `onSheetNavigate` (GraphScreen.tsx) does nothing for a
 * concept the view does not know yet — the sheet stays open and the learner's
 * filter stands, where dispatching it would close the sheet and clear the
 * filter (the reducer keeps only concepts the view knows) — and a known one
 * closes the sheet and shows that concept.
 *
 * LIVE: the real GraphScreen, store, reducer and effect runner on the fake DOM
 * (tests/helpers/fakeDom.ts), under a MemoryRouter, read and driven through
 * the smoke hook every test build installs. Stood in: the data (the seed's
 * view), the clock, the stored layout (so `ready` lands at once), the canvas,
 * the lazy mode surfaces and keys, and the sheet body, which hands the test
 * the `onNavigate` the screen gives it (the Why tab's taps go through it).
 */
import { act, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MatmindGraphHook } from '../src/app/screens/graph/smokeHook';
import type { TechniqueNavTarget } from '../src/app/screens/technique/techniqueLogic';
import { FakeElement, installFakeDom } from './helpers/fakeDom';

/** What the stand-in sheet body was last rendered with. */
const body = vi.hoisted(() => ({
  techniqueId: null as string | null,
  onNavigate: null as ((target: TechniqueNavTarget) => void) | null,
}));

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
  TechniqueSheetBody: (props: {
    techniqueId: string;
    onNavigate: (target: TechniqueNavTarget) => void;
  }): null => {
    body.techniqueId = props.techniqueId;
    body.onNavigate = props.onNavigate;
    return null;
  },
}));

/** A technique of the seed, tagged with concepts its Why tab lists. */
const TECH = 'kimura';
const CHIP = 'kuzushi';
const OTHER = 'theory_of_alignment';

let dom: ReturnType<typeof installFakeDom>;
const location = { pathname: '/graph', search: '', hash: '' };
const rect = { top: 0, bottom: 0, left: 0, right: 0, width: 0, height: 0 };

beforeEach(() => {
  dom = installFakeDom();
  const go = (url: string): void => {
    const at = new URL(url, 'https://matmind.test');
    Object.assign(location, { pathname: at.pathname, search: at.search, hash: at.hash });
  };
  const history = {
    state: null as unknown,
    pushState(state: unknown, _title: string, url: string): void {
      history.state = state;
      go(url);
    },
    replaceState(state: unknown, _title: string, url: string): void {
      history.state = state;
      go(url);
    },
    back: (): void => undefined,
  };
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
  Reflect.deleteProperty(FakeElement.prototype, 'getBoundingClientRect');
  vi.unstubAllGlobals();
  dom.uninstall();
  Object.assign(location, { pathname: '/graph', search: '', hash: '' });
  body.techniqueId = null;
  body.onNavigate = null;
});

describe("the graph's technique sheet: a Why-tab tap (round 15)", () => {
  it('on a concept the view does not know yet does nothing; on a known one it closes the sheet and shows that concept', async () => {
    const { default: GraphScreen } = await import('../src/app/screens/graph/GraphScreen');
    const { GRAPH_HOOK_KEY } = await import('../src/app/screens/graph/smokeHook');
    const { MemoryRouter } = await import('react-router');
    const { createRoot } = await import('react-dom/client');
    // Loaded ahead: the sheet's lazy import then resolves at once, inside `act`.
    await import('../src/app/screens/technique/TechniqueSheet');

    const container = dom.document.createElement('div');
    const root = createRoot(container as unknown as Element);
    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={['/graph']}>
          <GraphScreen />
        </MemoryRouter>,
      );
    });
    const hook = (globalThis.window as unknown as Record<string, unknown>)[
      GRAPH_HOOK_KEY
    ] as MatmindGraphHook;
    expect(hook.ready).toBe(true);
    // The learner's chip, then the technique's sheet: its Why tab is up.
    await act(async () => {
      hook.dispatch({ type: 'filters/concept', ids: [CHIP] });
      hook.dispatch({ type: 'navigate', id: TECH });
    });
    expect(body.techniqueId).toBe(TECH);
    const tap = body.onNavigate;
    if (tap === null) throw new Error('the sheet body never rendered');

    await act(async () => {
      tap({ kind: 'concept', id: 'not_synced_yet' });
    });
    expect(hook.getState().sheet).toMatchObject({ kind: 'technique', id: TECH });
    expect(hook.getState().filters.conceptIds).toEqual([CHIP]);

    await act(async () => {
      tap({ kind: 'concept', id: OTHER });
    });
    expect(hook.getState().sheet).toBeNull();
    expect(hook.getState().filters.conceptIds).toEqual([OTHER]);

    await act(async () => {
      root.unmount();
    });
  });
});
