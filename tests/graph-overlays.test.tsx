/**
 * What floats over the map (graph-nav.css; Phase 2 spec §3.1–§3.5, §3.9, §3.10,
 * §3.12): the long-press menu, the mastered rings, the edge arrows, the chips
 * under the toolbar, the two pills, the hover card and the lens's legend. The
 * card at the bottom of the map has its own file, tests/graph-dock.test.tsx.
 *
 * Three layers per surface, tested separately:
 * - the pure model (which chips / arrows / rings exist, where, with which
 *   accessible name) on the real seed, laid out as a first launch lays it out;
 * - the markup, `renderToStaticMarkup` inside a real graph store and a bare
 *   `<ReactFlowProvider>`. `<NodeToolbar>` and `<ViewportPortal>` are portals
 *   a server render cannot produce, so every toolbar surface exports its
 *   body, and the flow-space overlays render plain markup for
 *   `OverlayLayer`'s slot;
 * - the handlers, by walking the returned element tree and calling the
 *   props React would call (no DOM in this suite).
 *
 * The per-frame half of the arrows is driven directly: `bindFrames` against
 * a fake React Flow store and `applyWedgeFrame` against fake elements —
 * exactly the code path the component runs, which never touches React. The
 * zero-render guarantee is proven on a LIVE render instead (react-dom/client
 * on tests/helpers/fakeDom): 120 viewport updates through the real React
 * Flow store move the mounted arrow while the dev render counter stays at 1.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { act, useLayoutEffect, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ReactFlowProvider, useStoreApi } from '@xyflow/react';
import type { GraphView } from '../src/app/screens/graph/graphData';
import { INITIAL, type GraphAction, type GraphUi } from '../src/app/screens/graph/graphStore';
import { drawnOf } from '../src/app/screens/graph/layout/drawn';
import { stripOf } from '../src/app/screens/graph/layout/strip';
import { BLOOM } from '../src/app/screens/graph/learn/bloom';
import { WEDGE } from '../src/app/screens/graph/learn/wedges';
import { LongPressMenu, LongPressMenuBody } from '../src/app/screens/graph/LongPressMenu';
import { centre, freeRect } from '../src/app/screens/graph/motion/camera';
import { clearClusters } from '../src/app/screens/graph/motion/cluster';
import {
  Blooms,
  BloomRings,
  bloomSpots,
  bloomsToSettle,
} from '../src/app/screens/graph/overlays/Blooms';
import { ChipRow, ChipRowBody } from '../src/app/screens/graph/overlays/ChipRow';
import { filterChips, trailChips } from '../src/app/screens/graph/overlays/chips';
import {
  HoverCard,
  HoverCardBody,
  hoverCardModel,
} from '../src/app/screens/graph/overlays/HoverCard';
import { resetHover } from '../src/app/screens/graph/overlays/hoverStore';
import {
  LEGEND_SWATCHES,
  LensLegend,
  LensLegendBody,
  selectLegendVisible,
} from '../src/app/screens/graph/overlays/LensLegend';
import { MapPills } from '../src/app/screens/graph/overlays/MapPills';
import { GraphDefs } from '../src/app/screens/graph/overlays/OverlayLayer';
import {
  WEDGE_GLYPH,
  Wedges,
  applyWedgeFrame,
  backShown,
  backSpot,
  bindFrames,
  freeBottomPx,
  placeWedges,
  resetWedgesRenderCount,
  wedgeFreeRect,
  wedgeSpots,
  wedgesRenderCount,
  type FlowFrameState,
  type FlowTransform,
  type WedgeElement,
  type WedgeFrameInput,
  type WedgeSpot,
} from '../src/app/screens/graph/overlays/Wedges';
import { buildGeometry } from '../src/app/screens/graph/useGraphModel';
import { GraphStoreProvider } from '../src/app/screens/graph/useGraphStore';
import { IconButton } from '../src/app/ui/kit/IconButton';
import { reviewed, seedView, T0, withSrs } from './helpers/graphHarness';
import { installFakeDom } from './helpers/fakeDom';
import { firstLayout } from './helpers/mapFixture';
import { after, call, count, elements, esc, renderMap, storeOf } from './helpers/mapRender';
import { code } from './helpers/staticImports';
import { listDir } from './helpers/walk';

// ─── Fixtures ────────────────────────────────────────────────────────────────

const view = seedView();
const layout = firstLayout(view);

/** A laid-out, ready map with `patch` on top. */
function ui(patch: Partial<GraphUi> = {}): GraphUi {
  return { ...INITIAL, ready: true, layoutStatus: 'ready', layout, tier: 'region', ...patch };
}

/** The same map after `actions`. */
const reduced = (actions: GraphAction[], init: Partial<GraphUi> = {}, v = view): GraphUi =>
  after(v, { ...ui(), ...init }, actions);

const render = (node: ReactNode, state: GraphUi = ui(), v: GraphView = view): string =>
  renderMap(node, state, v);

/** Where a station is drawn. */
function station(id: string, state: GraphUi): { x: number; y: number } {
  const at = drawnOf(view, state).at.get(id);
  if (at === undefined) throw new Error(`no station for ${id}`);
  return at;
}

/** Where a technique's stop is drawn, on its position's open strip. */
function stopAt(id: string, state: GraphUi): { x: number; y: number } {
  const parent = view.nodes.get(id)?.parent;
  const stop = parent == null ? undefined : stripOf(view, parent).stops.get(id);
  if (parent == null || stop === undefined) throw new Error(`no stop for ${id}`);
  const at = station(parent, state);
  return { x: at.x + stop.x, y: at.y + stop.y };
}

const NAV_CSS = readFileSync(
  fileURLToPath(new URL('../src/app/screens/graph/graph-nav.css', import.meta.url)),
  'utf8',
);
const src = (rel: string): string =>
  readFileSync(fileURLToPath(new URL(`../src/app/screens/graph/${rel}`, import.meta.url)), 'utf8');

/** The declaration block of `selector` in graph-nav.css ('' when absent). */
function block(selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?:^|\\n)${escaped}\\s*\\{([^}]*)\\}`).exec(NAV_CSS)?.[1] ?? '';
}

afterEach(() => {
  clearClusters();
  resetHover();
});

// ─── Long-press menu (REQ-menu-1 / REQ-focus-1) ─────────────────────────────

describe('LongPressMenu: Focus / Rehearse from here / Arrange / Open notes', () => {
  it('shows exactly four items, Focus first, then the flow rehearsal (follow-up B5)', () => {
    const html = renderToStaticMarkup(<LongPressMenuBody label="Mount" onPick={() => {}} />);
    expect(count(html, 'class="g-menu-item"')).toBe(4);
    const labels = [...html.matchAll(/<span>([^<]+)<\/span>/g)].map((m) => m[1]);
    expect(labels).toEqual(['Focus', 'Rehearse from here', 'Arrange', 'Open notes']);
    expect(html).toContain('role="group"');
    expect(html).toContain('aria-label="Mount actions"');
    expect(html).toContain('g-menu--node nodrag nopan');
  });

  it('each item picks its menu/pick name', () => {
    const picked: string[] = [];
    const tree = LongPressMenuBody({ onPick: (item) => picked.push(item) });
    for (const button of elements(tree).filter((el) => el.type === 'button')) {
      call(button, 'onClick');
    }
    expect(picked).toEqual(['focus', 'rehearse', 'arrange', 'notes']);
  });

  it('renders nothing without a menu id', () => {
    expect(render(<LongPressMenu id={null} onPick={() => {}} />)).toBe('');
  });
});

// ─── Shared defs (OverlayLayer) ─────────────────────────────────────────────

describe('OverlayLayer: shared defs', () => {
  it('defines #g-glow once: a 2 px blur merged under the source', () => {
    const html = renderToStaticMarkup(<GraphDefs />);
    expect(count(html, 'id="g-glow"')).toBe(1);
    expect(html).toMatch(/<filter id="g-glow"[^>]*>\s*<feGaussianBlur stdDeviation="2"/);
    expect(html).toContain('<feMergeNode in="blur"></feMergeNode>');
    expect(html).toContain('<feMergeNode in="SourceGraphic"></feMergeNode>');
  });
});

// ─── Mastered rings (REQ-bloom-*) ───────────────────────────────────────────

describe('Blooms', () => {
  const base = ui();
  const openHgb = reduced([{ type: 'node/tap', id: 'half_guard_bottom' }]);

  it('rings the stop on an open strip, the station when it is closed or at Map tier', () => {
    const stop = stopAt('entry_to_slx', openHgb);
    expect(stop).not.toEqual(station('half_guard_bottom', openHgb));
    const blooms = new Set(['entry_to_slx']);
    expect(bloomSpots(blooms, openHgb, view)).toEqual([{ id: 'entry_to_slx', ...stop }]);
    expect(bloomSpots(blooms, base, view)).toEqual([
      { id: 'entry_to_slx', ...station('half_guard_bottom', base) },
    ]);
    const far: GraphUi = { ...openHgb, tier: 'map' };
    expect(bloomSpots(blooms, far, view)).toEqual([
      { id: 'entry_to_slx', ...station('half_guard_bottom', far) },
    ]);
  });

  it(`never more than ${BLOOM.cap} rings; an unknown id is left out and settled`, () => {
    const ids = ['entry_to_slx', 'dogfight', 'underhook_reversal', 'knee_shield_recovery'];
    const spots = bloomSpots(new Set(ids), openHgb, view);
    expect(spots.map((s) => s.id)).toEqual(ids.slice(0, BLOOM.cap));
    const withGhost = new Set(['ghost_move', 'entry_to_slx']);
    expect(bloomSpots(withGhost, openHgb, view).map((s) => s.id)).toEqual(['entry_to_slx']);
    expect(bloomsToSettle(withGhost, openHgb, view, false)).toEqual(['ghost_move']);
  });

  it('one svg ring per bloom: r 14 → 42 through #g-glow, staggered; settles on completion', () => {
    const spots = bloomSpots(new Set(['entry_to_slx', 'dogfight']), openHgb, view);
    const html = renderToStaticMarkup(
      <BloomRings spots={spots} reduced={false} onSettled={() => {}} />,
    );
    expect(count(html, 'class="g-bloom"')).toBe(2);
    expect(count(html, `r="${BLOOM.r0}"`)).toBe(2);
    expect(html).toContain('filter="url(#g-glow)"');
    expect(html).toContain('aria-hidden="true"');
    for (const s of spots) expect(html).toContain(`transform:translate(${s.x}px, ${s.y}px)`);

    const settled: string[] = [];
    const tree = BloomRings({ spots, reduced: false, onSettled: (id) => settled.push(id) });
    const circles = elements(tree).filter((el) => el.props.onAnimationComplete !== undefined);
    expect(circles).toHaveLength(2);
    const transitions = circles.map((c) => c.props.transition as { delay: number });
    expect(transitions.map((t) => t.delay)).toEqual([0, BLOOM.staggerMs / 1000]);
    for (const circle of circles) call(circle, 'onAnimationComplete');
    expect(settled).toEqual(['entry_to_slx', 'dogfight']);
  });

  it('reduced motion: renders nothing and settles every bloom (mark kept, no ring)', () => {
    const blooms = new Set(['entry_to_slx', 'dogfight']);
    const spots = bloomSpots(blooms, openHgb, view);
    expect(renderToStaticMarkup(<BloomRings spots={spots} reduced onSettled={() => {}} />)).toBe(
      '',
    );
    const toSettle = bloomsToSettle(blooms, openHgb, view, true);
    expect(toSettle).toEqual(['entry_to_slx', 'dogfight']);
    // What the component's effect does with that list: the reducer drains `blooms`.
    const store = storeOf({ ...openHgb, blooms }, view);
    for (const id of toSettle) store.dispatch({ type: 'bloom/settled', id });
    expect(store.getState().blooms.size).toBe(0);
    // …and the effect is the component's only bloom/settled source besides the ring.
    const source = src('overlays/Blooms.tsx');
    expect(source).toMatch(/useEffect\(\(\) => \{\s*for \(const id of bloomsToSettle\(/);
    expect(source).toContain("dispatch({ type: 'bloom/settled', id })");
    // The CSS keeps the ring off under both reduced-motion switches.
    expect(NAV_CSS).toMatch(
      /@media \(prefers-reduced-motion: reduce\) \{\s*\.g-bloom \{\s*display: none;/,
    );
    expect(NAV_CSS).toMatch(/:root\[data-reduced-motion\] \.g-bloom \{\s*display: none;/);
  });

  it('the connected overlay draws the store blooms', () => {
    const html = render(<Blooms view={view} />, { ...openHgb, blooms: new Set(['dogfight']) });
    expect(count(html, 'class="g-bloom"')).toBe(1);
    expect(html).toContain('data-id="dogfight"');
  });
});

// ─── The edge arrows + the back pill (REQ-wedge-*) ──────────────────────────

const STAGE = { w: 390, h: 780 };
const TOP = 56;

function frameState(t: FlowTransform, size = STAGE): FlowFrameState {
  return { transform: t, width: size.w, height: size.h };
}

/** A transform that puts flow point `p` at screen point `s` (zoom 1). */
const lookAt = (p: { x: number; y: number }, s: { x: number; y: number }): FlowTransform => [
  s.x - p.x,
  s.y - p.y,
  1,
];

class FakeElement implements WedgeElement {
  hidden = true;
  writes = 0;
  readonly props = new Map<string, string>();
  private t = '';
  readonly style = {
    get transform(): string {
      return this.owner.t;
    },
    set transform(v: string) {
      this.owner.t = v;
      this.owner.writes += 1;
    },
    setProperty: (name: string, value: string): void => {
      this.props.set(name, value);
    },
    owner: this as FakeElement,
  };
}

describe('Wedges: model', () => {
  it('a tour aims at the next position first, then you-are-here; names only once shown', () => {
    const tour = reduced([
      { type: 'tour/start', startId: 'half_guard_bottom', targetId: 'mount', origin: 'pick' },
    ]);
    const step = tour.chain.steps[0];
    expect(step?.next).not.toBeNull();
    const spots = wedgeSpots(tour, view);
    expect(spots.slice(0, 2).map((s) => [s.kind, s.id])).toEqual([
      ['tour', step?.next],
      ['here', step?.pos],
    ]);
    expect(spots[0]?.label).toBe('Next position');
    expect(spots[0]?.centre).toEqual(station(step?.next ?? '', tour));
    expect(spots[1]?.label).toBe(`You are here: ${view.nodes.get(step?.pos ?? '')?.name}`);
    const shown = reduced([
      { type: 'tour/start', startId: 'half_guard_bottom', targetId: 'mount', origin: 'pick' },
      { type: 'tour/reveal' },
    ]);
    expect(wedgeSpots(shown, view)[0]?.label).toBe(
      `Next position: ${view.nodes.get(step?.next ?? '')?.name}`,
    );
  });

  it('never names a hidden technique: recall prompt and recall-masked focus', () => {
    const recall = reduced([
      { type: 'node/tap', id: 'half_guard_bottom' },
      { type: 'recall/toggle' },
      { type: 'recall/prompt', id: 'entry_to_slx' },
    ]);
    expect(recall.recall.pending?.id).toBe('entry_to_slx');
    const here = wedgeSpots(recall, view).find((s) => s.id === 'entry_to_slx');
    expect(here?.kind).toBe('here');
    expect(here?.label).toBe('Recalling: hidden technique');
    for (const s of wedgeSpots(recall, view)) expect(s.label).not.toContain('Entry to SLX');
  });

  it('a quiz hints only the question (never the answer)', () => {
    const quiz = reduced([{ type: 'quiz/start' }]);
    const q = quiz.quiz?.questions[quiz.quiz.index];
    const spots = wedgeSpots(quiz, view);
    expect(spots.map((s) => [s.kind, s.id])).toEqual([['here', q?.tech]]);
    expect(spots[0]?.label).toBe(`Question: ${view.nodes.get(q?.tech ?? '')?.name}`);
    expect(spots.some((s) => s.id === q?.answer)).toBe(false);
  });

  it('Map tier: techniques are aimed through their position; due work names the count', () => {
    const map = reduced([{ type: 'node/tap', id: 'half_guard_bottom' }], { tier: 'map' });
    const focused = { ...map, focus: { id: 'entry_to_slx', degree: 1 as const } };
    const focusSpot = wedgeSpots(focused, view).find((s) => s.kind === 'focus');
    expect(focusSpot?.id).toBe('entry_to_slx');
    expect(focusSpot?.centre).toEqual(station('half_guard_bottom', map));
    // Nearer, at its own row, the name as much as the stop.
    const near = reduced([{ type: 'node/tap', id: 'half_guard_bottom' }]);
    const row = buildGeometry(view, near, () => null).nodeRect('entry_to_slx');
    if (row === null) throw new Error('no row');
    const itself = wedgeSpots({ ...near, focus: { id: 'entry_to_slx', degree: 1 } }, view);
    expect(itself.find((s) => s.kind === 'focus')?.centre).toEqual(centre(row));
    const stop = stopAt('entry_to_slx', near);
    expect(stop.x).toBeGreaterThanOrEqual(row.x);
    expect(stop.x).toBeLessThanOrEqual(row.x + row.w);
    expect(stop.y).toBe(centre(row).y);
    const due = wedgeSpots(map, view).filter((s) => s.kind === 'due');
    expect(due.length).toBeGreaterThan(0);
    expect(due.length).toBeLessThanOrEqual(WEDGE.cap);
    for (const d of due) {
      expect(view.nodes.get(d.id)?.kind).toBe('position');
      expect(d.label).toBe(`${d.count} due in ${view.nodes.get(d.id)?.name}`);
    }
  });

  it('placement: nothing while inside the free rect; on the inset edge and stacked when out', () => {
    const free = freeRect(STAGE, { cover: 'half', isDesktop: false, topPx: TOP });
    const a: WedgeSpot = { id: 'a', kind: 'due', count: 1, label: 'a', centre: { x: 0, y: 0 } };
    const b: WedgeSpot = { ...a, id: 'b', centre: { x: 4, y: 0 } };
    const inside = lookAt(a.centre, { x: free.x + free.w / 2, y: free.y + free.h / 2 });
    expect(placeWedges([a, b], inside, free).size).toBe(0);
    // Both far below the free rect (under the half sheet): one edge, stacked apart.
    const below = lookAt(a.centre, { x: free.w / 2, y: free.y + free.h + 200 });
    const placed = placeWedges([a, b], below, free);
    const pa = placed.get('a');
    const pb = placed.get('b');
    expect(pa?.y).toBe(free.y + free.h - WEDGE.margin);
    expect(pa?.angleDeg).toBeCloseTo(90, 5);
    expect(
      Math.hypot((pa?.x ?? 0) - (pb?.x ?? 0), (pa?.y ?? 0) - (pb?.y ?? 0)),
    ).toBeGreaterThanOrEqual(WEDGE.stackPx - 1e-9);
  });

  it('the row under the toolbar (chips / legend / recall) comes off the arrows’ area', () => {
    const opts = { cover: null, isDesktop: false, topPx: TOP };
    const cam = freeRect(STAGE, opts);
    expect(wedgeFreeRect(STAGE, { ...opts, rowPx: 0 })).toEqual(cam);
    // A target just under the toolbar: in view with nothing there, else an arrow
    // under the row, one line high or the three of the legend on a small phone.
    const spot: WedgeSpot = { id: 'a', kind: 'due', count: 1, label: 'a', centre: { x: 0, y: 0 } };
    const t = lookAt(spot.centre, { x: cam.w / 2, y: cam.y + 30 });
    expect(placeWedges([spot], t, wedgeFreeRect(STAGE, { ...opts, rowPx: 0 })).size).toBe(0);
    for (const rowPx of [56, 90]) {
      const below = wedgeFreeRect(STAGE, { ...opts, rowPx });
      expect(below).toEqual({ x: cam.x, y: cam.y + rowPx, w: cam.w, h: cam.h - rowPx });
      expect(placeWedges([spot], t, below).get('a')?.y).toBe(cam.y + rowPx + WEDGE.margin);
    }
  });

  it('the back pill: focus → "Back to focus" (focus/back), tour → "Back to step" (glide to the step)', () => {
    const focused = reduced([{ type: 'focus/set', id: 'half_guard_bottom' }]);
    const back = backSpot(focused, view);
    expect(back?.label).toBe('Back to focus');
    expect(back?.action).toEqual({ type: 'focus/back' });
    const tour = reduced([
      { type: 'tour/start', startId: 'half_guard_bottom', targetId: 'mount', origin: 'pick' },
    ]);
    const step = tour.chain.steps[0];
    expect(backSpot(tour, view)).toMatchObject({
      label: 'Back to step',
      id: step?.pos,
      action: { type: 'wedge/go', id: step?.pos },
    });
    expect(backSpot(ui(), view)).toBeNull();

    const free = freeRect(STAGE, { cover: null, isDesktop: false, topPx: TOP });
    const rect = back?.rect ?? { x: 0, y: 0, w: 0, h: 0 };
    const onScreen = lookAt(centre(rect), { x: free.w / 2, y: free.y + free.h / 2 });
    expect(backShown(back ?? null, onScreen, free)).toBe(false);
    const gone = lookAt(centre(rect), { x: -400, y: free.y + free.h / 2 });
    expect(backShown(back ?? null, gone, free)).toBe(true);
    expect(backShown(null, gone, free)).toBe(false);
  });
});

describe('Wedges: per-frame path (imperative, zero renders)', () => {
  const focused = reduced([{ type: 'focus/set', id: 'half_guard_bottom' }]);
  const spots = wedgeSpots(focused, view);
  const input: WedgeFrameInput = {
    spots,
    back: backSpot(focused, view),
    cover: null,
    isDesktop: false,
    topPx: TOP,
    rowPx: 0,
  };
  const free = freeRect(STAGE, { cover: null, isDesktop: false, topPx: TOP });
  const target = spots.find((s) => s.kind === 'focus');
  if (target === undefined) throw new Error('no focus wedge');
  const on = lookAt(target.centre, { x: free.w / 2, y: free.y + free.h / 2 });
  const off = lookAt(target.centre, { x: free.w + 300, y: free.y + free.h / 2 });

  function fakes(): { wedges: Map<string, FakeElement>; back: FakeElement } {
    return {
      wedges: new Map(spots.map((s) => [s.id, new FakeElement()])),
      back: new FakeElement(),
    };
  }

  it('shows the focus wedge and the back pill only once the focus is off screen', () => {
    const { wedges, back } = fakes();
    const el = wedges.get(target.id) as FakeElement;
    applyWedgeFrame(wedges, back, input, frameState(on));
    expect(el.hidden).toBe(true);
    expect(back.hidden).toBe(true);
    applyWedgeFrame(wedges, back, input, frameState(off));
    expect(el.hidden).toBe(false);
    expect(el.style.transform).toMatch(/^translate\(-?[\d.]+px, -?[\d.]+px\)$/);
    expect(el.props.get('--angle')).toBe('0deg');
    expect(back.hidden).toBe(false);
    // The same frame again writes nothing new.
    const writes = el.writes;
    applyWedgeFrame(wedges, back, input, frameState(off));
    expect(el.writes).toBe(writes);
    // An unmeasured stage hides everything.
    applyWedgeFrame(wedges, back, input, frameState(off, { w: 0, h: 0 }));
    expect(el.hidden).toBe(true);
    expect(back.hidden).toBe(true);
  });

  it('the pill stands over what covers the map’s bottom, told to it alone', () => {
    for (const cover of [null, 'peek', 'half', 214] as const) {
      const { wedges, back } = fakes();
      applyWedgeFrame(wedges, back, { ...input, cover }, frameState(off));
      expect(back.hidden, String(cover)).toBe(false);
      expect(back.props.get('--g-free-bottom'), String(cover)).toBe(
        `${freeBottomPx(STAGE.h, cover, false)}px`,
      );
    }
  });

  it('bindFrames fires on a new transform or size only — never for the store’s other traffic', () => {
    let state: FlowFrameState & { other: number } = { ...frameState(on), other: 0 };
    const listeners = new Set<(s: FlowFrameState) => void>();
    const source = {
      getState: () => state,
      subscribe(listener: (s: FlowFrameState) => void) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    };
    const set = (next: Partial<typeof state>): void => {
      state = { ...state, ...next };
      for (const l of listeners) l(state);
    };
    const frames: FlowTransform[] = [];
    const off1 = bindFrames(source, (s) => frames.push(s.transform));
    set({ other: 1 });
    expect(frames).toHaveLength(0);
    set({ transform: off });
    set({ width: 400 });
    expect(frames).toEqual([off, off]);
    off1();
    set({ transform: on });
    expect(frames).toHaveLength(2);
  });

  it('120 pan frames through the React Flow store move the LIVE <Wedges> and re-render it zero times', async () => {
    // A real client render (react-dom/client on tests/helpers/fakeDom): the
    // component's own subscription (`bindFrames(useStoreApi(), …)`) is what
    // moves the wedge, and the dev render counter proves no frame re-renders
    // it. A per-frame hook (useStore / useViewport / useOnViewportChange)
    // would re-render it on every one of the 120 store updates below.
    const dom = installFakeDom();
    try {
      const { createRoot } = await import('react-dom/client');
      const container = dom.document.createElement('div');
      const root = createRoot(container as unknown as Element);
      const graph = storeOf(focused, view);
      const flow: { api: ReturnType<typeof useStoreApi> | null } = { api: null };
      /** Hands the provider's React Flow store out (an effect: never during render). */
      function FlowProbe({ onStore }: { onStore: (api: ReturnType<typeof useStoreApi>) => void }) {
        const api = useStoreApi();
        useLayoutEffect(() => onStore(api), [api, onStore]);
        return null;
      }
      resetWedgesRenderCount();
      await act(async () => {
        root.render(
          <GraphStoreProvider store={graph}>
            <ReactFlowProvider>
              <FlowProbe
                onStore={(api) => {
                  flow.api = api;
                }}
              />
              <Wedges view={view} topPx={TOP} rowPx={0} cover={null} />
            </ReactFlowProvider>
          </GraphStoreProvider>,
        );
      });
      const api = flow.api;
      if (api === null) throw new Error('no React Flow store');
      const mounted = wedgesRenderCount();
      expect(mounted).toBe(1);
      const host = container.byClass('g-wedges');
      const wedge = [...(host?.walk() ?? [])].find(
        (el) => el.getAttribute('data-id') === target.id,
      );
      if (host === null || wedge === undefined) throw new Error('no focus wedge rendered');
      // Unmeasured stage: hidden. Measured, the focus off to the right: shown.
      expect(wedge.hidden).toBe(true);
      await act(async () => {
        api.setState({ width: STAGE.w, height: STAGE.h, transform: [off[0], off[1], off[2]] });
      });
      expect(wedge.hidden).toBe(false);

      const seen = new Set<unknown>();
      for (let i = 1; i <= 120; i++) {
        await act(async () => {
          api.setState({ transform: [off[0] + i * 3, off[1] + i, 1] });
        });
        seen.add(wedge.style.transform);
      }
      expect(wedge.hidden).toBe(false);
      expect(seen.size).toBeGreaterThan(100); // written on (nearly) every frame
      expect(wedgesRenderCount()).toBe(mounted);
      expect(host.dataset.renders).toBe(String(mounted)); // the browser-probe mirror

      // Not vacuous: a change Wedges DOES read (the graph store) re-renders it.
      await act(async () => {
        graph.dispatch({ type: 'focus/degree', degree: 2 });
      });
      expect(wedgesRenderCount()).toBeGreaterThan(mounted);

      // Unmounted, the subscription is gone: frames write nothing.
      const last = wedge.style.transform;
      await act(async () => {
        root.unmount();
      });
      api.setState({ transform: [off[0] - 500, off[1], 1] });
      expect(wedge.style.transform).toBe(last);
    } finally {
      dom.uninstall();
    }
  });

  it('the component reads the viewport through the store subscription only', () => {
    const source = code(src('overlays/Wedges.tsx'), 'overlays/Wedges.tsx');
    // React Flow keeps ONE onViewportChange slot: a second user would switch
    // the TierController off. And no per-frame hook may re-render the layer.
    expect(source).not.toMatch(/useOnViewportChange\(/);
    expect(source).not.toMatch(/useViewport\(/);
    expect(source).not.toMatch(/\buseStore\(/);
    expect(source).toMatch(/bindFrames\(flowStore,/);
    expect(src('TierController.tsx')).toMatch(/useOnViewportChange\(\{ onChange \}\)/);
  });
});

describe('Wedges: markup', () => {
  it('one hidden button per target (kind, glyph, name) and a hidden back pill', () => {
    const focused = reduced([{ type: 'focus/set', id: 'half_guard_bottom' }]);
    const spots = wedgeSpots(focused, view);
    const html = render(<Wedges view={view} topPx={TOP} rowPx={0} cover={null} />, focused);
    expect(count(html, 'class="g-wedge"')).toBe(spots.length);
    for (const s of spots) {
      expect(html).toContain(
        `data-kind="${s.kind}" data-id="${s.id}" aria-label="${s.label}" hidden=""`,
      );
    }
    // Every kind has its own glyph, but the two of where one is.
    expect(count(html, 'g-wedge-glyph')).toBe(spots.length);
    expect(new Set(Object.values(WEDGE_GLYPH)).size).toBe(4);
    expect(WEDGE_GLYPH.here).toBe(WEDGE_GLYPH.focus);
    expect(html).toMatch(
      /<button type="button" class="g-back" data-id="half_guard_bottom" hidden="">Back to focus<\/button>/,
    );
    expect(render(<Wedges view={view} topPx={TOP} rowPx={0} cover={null} />, ui())).not.toContain(
      'g-back',
    );
  });

  it('stylesheet: hidden stays hidden, the pointer turns with --angle, the pill rides --g-free-bottom', () => {
    expect(NAV_CSS).toMatch(/\.g-wedge\[hidden\],\s*\.g-back\[hidden\] \{\s*display: none;/);
    expect(block('.g-wedge-tri')).toMatch(
      /transform:\s*rotate\(var\(--angle\)\) translateX\(19px\)/,
    );
    expect(block('.g-wedges')).toMatch(/pointer-events:\s*none/);
    expect(block('.g-wedge')).toMatch(/pointer-events:\s*auto/);
    expect(block('.g-wedge::before')).toMatch(/inset:\s*-8px/);
    expect(block('.g-back')).toMatch(/bottom:\s*calc\(var\(--g-free-bottom\) \+ var\(--sp-4\)\)/);
    expect(block('.g-back')).toMatch(/min-height:\s*var\(--touch\)/);
    // The card, the chips and the legend paint above the arrows; the toolbar band above both.
    const z = (sel: string): number => Number(/z-index:\s*(\d+)/.exec(block(sel))?.[1]);
    const wedges = z('.g-wedges');
    for (const hud of ['.g-dock', '.g-chips', '.react-flow__panel.g-legend-panel.top.center']) {
      expect(z(hud), hud).toBeGreaterThan(wedges);
      expect(z(hud), hud).toBeLessThan(12);
    }
  });
});

// ─── The chips under the toolbar ────────────────────────────────────────────

describe('the chips under the toolbar', () => {
  const history = ['mount', 'entry_to_slx', 'half_guard_bottom', 'standing', 'closed_guard'];
  const trail = ui({ history });

  it('the trail: the last four things opened, the latest first, named in full', () => {
    expect(trailChips(trail, view)).toEqual([
      { id: 'mount', name: 'Mount', kind: 'position', type: view.nodes.get('mount')?.type },
      { id: 'entry_to_slx', name: 'Entry to SLX', kind: 'technique', type: 'transition' },
      expect.objectContaining({ id: 'half_guard_bottom', name: 'Half Guard Bottom' }),
      expect.objectContaining({ id: 'standing', kind: 'position' }),
    ]);
    // Never what is in hand: the selected thing, and the one in focus.
    expect(trailChips({ ...trail, selected: 'mount' }, view).map((c) => c.id)).toEqual([
      'entry_to_slx',
      'half_guard_bottom',
      'standing',
      'closed_guard',
    ]);
    const focused = { ...trail, selected: 'mount', focus: { id: 'standing', degree: 1 as const } };
    expect(trailChips(focused, view).map((c) => c.id)).toEqual([
      'entry_to_slx',
      'half_guard_bottom',
      'closed_guard',
    ]);
  });

  it('the filters on, each with what takes it off and leaves the others', () => {
    const concepts = [
      { id: 'kuzushi', name: 'Kuzushi', layer: 1, universal: true, description: '', nodes: [] },
      { id: 'frames', name: 'Frames', layer: 1, universal: true, description: '', nodes: [] },
    ];
    const s = ui({
      filters: { ...INITIAL.filters, type: 'sweep', conceptIds: ['kuzushi', 'frames'] },
    });
    expect(filterChips(s, concepts)).toEqual([
      {
        key: 'type:sweep',
        name: 'Sweep',
        type: 'sweep',
        clear: { type: 'filters/type', value: null },
      },
      {
        key: 'concept:kuzushi',
        name: 'Kuzushi',
        type: null,
        clear: { type: 'filters/concept', ids: ['frames'] },
      },
      {
        key: 'concept:frames',
        name: 'Frames',
        type: null,
        clear: { type: 'filters/concept', ids: ['kuzushi'] },
      },
    ]);
    expect(filterChips(ui(), concepts)).toEqual([]);
    // A search is written in its field: no chip says it again.
    expect(filterChips(ui({ filters: { ...INITIAL.filters, search: 'arm' } }), concepts)).toEqual(
      [],
    );
  });

  it('a mode takes the row: recall, the lens, a rehearsal, the quiz, a path', () => {
    const start = ui({ history, filters: { ...INITIAL.filters, type: 'sweep' } });
    const tour = reduced([
      { type: 'tour/start', startId: 'half_guard_bottom', targetId: 'mount', origin: 'pick' },
    ]).tour;
    const path = reduced([
      { type: 'focus/set', id: 'half_guard_bottom' },
      { type: 'preview/set', id: 'mount' },
    ]).pathPreview;
    expect(tour).not.toBeNull();
    expect(path).not.toBeNull();
    const modes: Partial<GraphUi>[] = [
      { recall: { ...start.recall, on: true } },
      { lens: true },
      { tour },
      { quiz: reduced([{ type: 'quiz/start' }]).quiz },
      { pathPreview: path },
    ];
    expect(trailChips(start, view)).toHaveLength(4);
    expect(filterChips(start, view.concepts)).toHaveLength(1);
    for (const mode of modes) {
      expect(trailChips({ ...start, ...mode }, view), Object.keys(mode)[0]).toEqual([]);
      expect(filterChips({ ...start, ...mode }, view.concepts), Object.keys(mode)[0]).toEqual([]);
    }
  });

  it('one row: the filters, then the trail, each group named and each chip by what it does', () => {
    const html = render(
      <ChipRow view={view} onHeight={() => {}} />,
      ui({ history, filters: { ...INITIAL.filters, type: 'sweep' } }),
    );
    expect(html).toContain('role="group" aria-label="Filters on"');
    expect(html).toContain('role="group" aria-label="Recent"');
    expect(html.indexOf('Filters on')).toBeLessThan(html.indexOf('aria-label="Recent"'));
    expect(html).toContain('aria-label="Remove the filter Sweep"');
    expect(html).toContain('aria-label="Recent: Entry to SLX"');
    expect(count(html, 'class="g-chip"')).toBe(4);
    expect(count(html, 'class="g-chip is-on"')).toBe(1);
    expect(render(<ChipRow view={view} onHeight={() => {}} />, ui())).toBe('');
  });

  it('a cross takes its filter off, a chip of the trail opens its thing; only a press moves', () => {
    const cleared: string[] = [];
    const picked: string[] = [];
    const tree = ChipRowBody({
      filters: filterChips(ui({ filters: { ...INITIAL.filters, type: 'sweep' } }), []),
      trail: trailChips(trail, view),
      onClear: (chip) => cleared.push(chip.key),
      onPick: (id) => picked.push(id),
    });
    for (const b of elements(tree).filter((el) => el.type === 'button')) call(b, 'onClick');
    expect(cleared).toEqual(['type:sweep']);
    expect(picked).toEqual(history.slice(0, 4));
    expect(block('.g-chip')).toContain('transition: transform var(--dur-fast) var(--ease-out);');
    expect(block('.g-chip')).not.toMatch(/animation|transition:(?! transform )/);
    // Names are whole: the row scrolls, no chip is cut.
    expect(block('.g-chips')).toMatch(/overflow-x:\s*auto/);
    expect(block('.g-chip')).toMatch(/white-space:\s*nowrap/);
    expect(block('.g-chip')).not.toMatch(/ellipsis|max-width/);
  });
});

// ─── The pills ──────────────────────────────────────────────────────────────

describe('MapPills', () => {
  const heard: string[] = [];
  const props = {
    onOverview: () => heard.push('overview'),
    onLists: () => heard.push('lists'),
    onZoom: (factor: number) => heard.push(factor > 1 ? 'in' : 'out'),
  };
  const buttons = (node: ReactNode): string[] =>
    elements(node)
      .filter((el) => el.type === 'button')
      .map((el) => {
        call(el, 'onClick');
        return heard[heard.length - 1] ?? '';
      });

  it('Overview and Lists, each when its place is free; − and + only where they are wanted', () => {
    const both = { overview: true, lists: true };
    expect(buttons(MapPills({ pills: both, zoom: false, ...props }))).toEqual([
      'overview',
      'lists',
    ]);
    expect(buttons(MapPills({ pills: both, zoom: true, ...props }))).toEqual([
      'overview',
      'out',
      'in',
      'lists',
    ]);
    expect(
      buttons(MapPills({ pills: { overview: true, lists: false }, zoom: false, ...props })),
    ).toEqual(['overview']);
    // A card stands there: nothing beside it, − and + included.
    expect(
      buttons(MapPills({ pills: { overview: false, lists: false }, zoom: true, ...props })),
    ).toEqual([]);
  });

  it('one press of − undoes one of +', () => {
    const factors: number[] = [];
    const tree = MapPills({
      pills: { overview: true, lists: true },
      zoom: true,
      ...props,
      onZoom: (factor) => factors.push(factor),
    });
    for (const label of ['Zoom in', 'Zoom out']) {
      call(
        elements(tree).find((el) => el.props['aria-label'] === label),
        'onClick',
      );
    }
    expect((factors[0] ?? 0) * (factors[1] ?? 0)).toBeCloseTo(1, 9);
    expect(factors[0]).toBeGreaterThan(1);
  });
});

// ─── Hover card (REQ-hover-1) ────────────────────────────────────────────────

describe('HoverCard', () => {
  it('name, When, cue and the mastery line for a hovered technique', () => {
    const card = hoverCardModel('entry_to_slx', ui(), view, T0);
    const info = view.nodes.get('entry_to_slx');
    expect(card).toEqual({
      id: 'entry_to_slx',
      name: info?.name,
      trigger: info?.trigger,
      cue: info?.cue,
      status: 'new',
      when: 'Due',
    });
    const html = renderToStaticMarkup(<HoverCardBody card={card ?? (null as never)} />);
    expect(html).toContain('class="g-hover" aria-hidden="true"');
    expect(html).toContain(`<span class="k-when__text">${esc(info?.trigger ?? '')}</span>`);
    expect(html).toContain(`<span class="k-cue__text">${esc(info?.cue ?? '')}</span>`);
    expect(html).toContain('k-mastery--new');
  });

  it('a card not due reads its next review', () => {
    const v = withSrs(view, 'entry_to_slx', reviewed(10, 2));
    expect(hoverCardModel('entry_to_slx', ui(), v, T0)?.when).toBe('Next review in 8 days');
  });

  it('hidden in recall, tour and quiz; never for positions or nothing', () => {
    const s = ui();
    expect(
      hoverCardModel('entry_to_slx', { ...s, recall: { ...s.recall, on: true } }, view, T0),
    ).toBe(null);
    const tour = reduced([
      { type: 'tour/start', startId: 'half_guard_bottom', targetId: 'mount', origin: 'pick' },
    ]);
    expect(hoverCardModel('entry_to_slx', tour, view, T0)).toBeNull();
    const quiz = reduced([{ type: 'quiz/start' }]);
    expect(hoverCardModel('entry_to_slx', quiz, view, T0)).toBeNull();
    expect(hoverCardModel('half_guard_bottom', s, view, T0)).toBeNull();
    expect(hoverCardModel(null, s, view, T0)).toBeNull();
    expect(render(<HoverCard view={view} nowIso={T0} />)).toBe('');
  });

  it('never animated, never in the pointer’s way, gone on touch devices', () => {
    expect(block('.g-hover')).toMatch(/pointer-events:\s*none/);
    expect(block('.g-hover')).not.toMatch(/transition|animation/);
    expect(NAV_CSS).toMatch(/@media \(hover: none\) \{\s*\.g-hover \{\s*display: none;/);
    expect(src('overlays/HoverCard.tsx')).toMatch(
      /useEffect\(\(\) => store\.subscribe\(\(\) => setHover\(null\)\), \[store\]\)/,
    );
  });
});

// ─── Lens legend (REQ-lens-3) ────────────────────────────────────────────────

describe('LensLegend', () => {
  it('four mastery swatches, "faded = rusty", "pulsing = due" and a close', () => {
    const html = renderToStaticMarkup(<LensLegendBody onClose={() => {}} />);
    expect(html).toContain('role="group" aria-label="Mastery legend"');
    expect(count(html, 'class="g-legend-swatch"')).toBe(4);
    for (const s of LEGEND_SWATCHES) {
      expect(html).toContain(`data-level="${s.level}"`);
      // The very stop the rows show, filled to the same level as the map's discs.
      expect(html).toContain(`<i class="k-stop" data-level="${s.level}" aria-hidden="true"></i>`);
      expect(html).toContain(`aria-label="Mastery: ${s.status}"`);
      expect(html).toContain(`>${s.word}</span>`);
    }
    expect(html).toContain('faded = rusty');
    expect(html).toContain('pulsing = due');
    expect(html).toContain('aria-label="Close the mastery lens"');
  });

  it('shown with the lens, unless recall speaks in the row', () => {
    const s = ui();
    expect(selectLegendVisible(s)).toBe(false);
    expect(selectLegendVisible({ ...s, lens: true })).toBe(true);
    expect(selectLegendVisible({ ...s, lens: true, recall: { ...s.recall, on: true } })).toBe(
      false,
    );
    const html = render(<LensLegend onHeight={() => {}} />, ui({ lens: true }));
    expect(html).toContain('react-flow__panel g-legend-panel top center');
    expect(render(<LensLegend onHeight={() => {}} />, ui())).toBe('');
    // Under the toolbar, at the place the screen's one variable says.
    expect(block('.react-flow__panel.g-legend-panel.top.center')).toMatch(/top:\s*var\(--g-top\)/);
    expect(block('.g-chips')).toMatch(/top:\s*var\(--g-top\)/);
  });

  it('wraps on a phone: every entry readable, and no side-scroller a keyboard cannot reach', () => {
    expect(block('.g-legend-items')).toMatch(/flex-wrap:\s*wrap/);
    expect(block('.g-legend-items')).not.toMatch(/overflow|mask-image/);
  });

  it('× turns the lens off', () => {
    let closes = 0;
    const tree = LensLegendBody({ onClose: () => (closes += 1) });
    call(
      elements(tree).find((el) => el.type === IconButton),
      'onClick',
    );
    expect(closes).toBe(1);
  });
});

// ─── Stylesheet rules shared by every overlay ───────────────────────────────

describe('graph-nav.css', () => {
  const LEGACY = [
    '--faint',
    '--muted',
    '--text',
    '--surface-2',
    '--surface-3',
    '--success',
    '--warn',
    '--gold',
    '--srs-',
    '--space-',
    '--radius-',
    '--fs-xs',
    '--fs-sm',
    '--fs-md',
    '--fs-lg',
    '--fs-xl',
    '--dur-med',
    '--spring',
    '--touch-target',
    '--tabbar-height',
  ];

  it('uses no legacy token alias', () => {
    const used = [...NAV_CSS.matchAll(/var\((--[a-z0-9-]+)\)/g)].map((m) => m[1] ?? '');
    for (const name of used) {
      for (const alias of LEGACY) {
        const hit = alias.endsWith('-') ? name.startsWith(alias) : name === alias;
        expect(hit, `${name} is a legacy alias`).toBe(false);
      }
    }
  });

  it('animates one thing, the card that comes; at once under reduced motion', () => {
    // What a finger holds down gives (SPEC §8 "Press"); nothing else has a transition.
    const moves = [...NAV_CSS.matchAll(/\btransition\s*:\s*([^;]+);/g)].map((m) => m[1]);
    expect(new Set(moves)).toEqual(new Set(['transform var(--dur-fast) var(--ease-out)']));
    expect([...NAV_CSS.matchAll(/\banimation\s*:\s*([^;]+);/g)].map((m) => m[1])).toEqual([
      'g-rise var(--dur-fast) var(--ease-out)',
    ]);
    expect([...NAV_CSS.matchAll(/@keyframes\s+(\S+)/g)].map((m) => m[1])).toEqual(['g-rise']);
    expect(block('.g-dock')).toMatch(/animation:\s*g-rise/);
  });

  it('ink fills the filters that are on; the accent, what needs you now', () => {
    const fills = (token: string): (string | undefined)[] =>
      [
        ...NAV_CSS.matchAll(
          new RegExp(`([^{}]+)\\{[^}]*background:\\s*var\\(${token}\\)\\s*;`, 'g'),
        ),
      ].map((m) => (m[1] ?? '').trim().split('\n').pop()?.trim());
    expect(fills('--text-1')).toEqual(['.g-chip.is-on']);
    // The next step of a rehearsal and due work: the arrow, then its pointer.
    expect(fills('--accent')).toEqual([
      ".g-wedge[data-kind='due']",
      ".g-wedge[data-kind='due'] .g-wedge-tri",
    ]);
  });

  it('every overlay class is styled here, and none of one that is gone', () => {
    for (const cls of [
      '.g-dock',
      '.g-card__name',
      '.g-to',
      '.g-focusbar',
      '.g-chips',
      '.g-chip',
      '.g-wedges',
      '.g-wedge',
      '.g-wedge-tri',
      '.g-back',
      '.g-hover',
      '.g-legend',
      '.g-bloom',
    ]) {
      expect(NAV_CSS.includes(`${cls} `) || NAV_CSS.includes(`${cls}.`), cls).toBe(true);
    }
    expect(NAV_CSS).not.toMatch(/\.g-(portal|focus-hud|trail|preview|edge-label)\b/);
  });
});

// ─── Shared hover store hygiene ─────────────────────────────────────────────

describe('overlay module hygiene', () => {
  beforeEach(() => {
    resetHover();
  });

  it('only icons.tsx imports lucide-react; no overlay imports a spring literal', () => {
    for (const file of [
      ...listDir(fileURLToPath(new URL('../src/app/screens/graph/overlays', import.meta.url))).map(
        (name) => `overlays/${name}`,
      ),
      'LongPressMenu.tsx',
    ]) {
      const text = src(file);
      expect(text, file).not.toMatch(/from 'lucide-react'/);
      expect(text, file).not.toMatch(/type:\s*'spring'/);
    }
  });
});
