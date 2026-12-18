/**
 * The edge arrows (Phase 2 spec §4.3, REQ-wedge-*): target priority + cap 5,
 * the Map-tier position fallback, the quiz answer never hinted, the recall
 * `here` graft, due kept in recall but only for what the map shows, the
 * geometry against the camera's `freeRect` (sheet inset via `sheetInsetPx`, kit
 * parity pinned in tests/graph-camera.test.ts) — on hand-picked points and on
 * every seed position's real strip — stacking and "back to focus". `wedge/go`
 * is a reducer row (tests/graph-store.test.ts).
 */
import { describe, expect, it } from 'vitest';
import { CHAIN_IDLE, INITIAL } from '../src/app/screens/graph/graphStore';
import { buildChainRoute } from '../src/app/screens/graph/graphLogic';
import { focusSet } from '../src/app/screens/graph/learn/focus';
import {
  WEDGE,
  backToFocusVisible,
  flowToScreen,
  selectWedgeTargets,
  stackWedges,
  wedgeGeometry,
  type WedgeUiInput,
} from '../src/app/screens/graph/learn/wedges';
import type { Rect, XY } from '../src/app/screens/graph/geometry';
import { stripOf } from '../src/app/screens/graph/layout/strip';
import {
  centreOn,
  freeRect,
  sheetInsetPx,
  zoomForTier,
} from '../src/app/screens/graph/motion/camera';
import { reviewed, seedView, withSrs } from './helpers/graphHarness';

const view = seedView();
const PHONE = { w: 390, h: 844 };
const HALF = freeRect(PHONE, { cover: 'half', isDesktop: false, topPx: 56 });

const idle: WedgeUiInput = {
  chain: CHAIN_IDLE,
  filters: INITIAL.filters,
  found: null,
  tour: null,
  focus: null,
  pathPreview: null,
  quiz: null,
  recall: { pending: null },
  tier: 'region',
  mounted: new Set(),
  sheet: null,
  quickNav: false,
  isDesktop: false,
};

/** A view where nothing is due (every technique reviewed yesterday, 10-day interval). */
function quietView() {
  let v = view;
  for (const node of view.nodes.values()) {
    if (node.kind === 'option') v = withSrs(v, node.id, reviewed(10, 1));
  }
  return v;
}

describe('WEDGE constants', () => {
  it('28 px chips, whole on the screen with a count on their corner, cap 5', () => {
    expect(WEDGE).toEqual({ margin: 24, chipPx: 28, stackPx: 34, cap: 5 });
    // The count stands 8 px past the chip's side (graph-nav.css `.g-wedge-count`).
    expect(WEDGE.margin).toBeGreaterThanOrEqual(WEDGE.chipPx / 2 + 8);
    expect(WEDGE.stackPx).toBeGreaterThan(WEDGE.chipPx);
  });
});

describe('selectWedgeTargets', () => {
  it('priority tour → here → focus → preview → due, each id once, cap 5', () => {
    const steps = (() => {
      const r = buildChainRoute('half_guard_bottom', 'back_control', view.elements, view.nodes);
      return r.kind === 'ok' ? r.steps : [];
    })();
    const ui: WedgeUiInput = {
      ...idle,
      chain: { ...CHAIN_IDLE, mode: 'playing', startId: 'half_guard_bottom', steps, index: 0 },
      tour: { phase: 'ask' },
      recall: { pending: { id: 'kimura' } },
      focus: { id: 'mount', degree: 1 },
      pathPreview: { to: 'north_south' },
      mounted: new Set(['standing']),
    };
    const out = selectWedgeTargets(ui, view);
    expect(out.slice(0, 5).map((w) => [w.id, w.kind])).toEqual([
      ['back_control', 'tour'],
      ['half_guard_bottom', 'here'],
      ['kimura', 'here'],
      ['mount', 'focus'],
      ['north_south', 'preview'],
    ]);
    expect(out).toHaveLength(WEDGE.cap);
  });

  it('a focus that is also the preview target is listed once, at its highest priority', () => {
    const out = selectWedgeTargets(
      { ...idle, focus: { id: 'mount', degree: 1 }, pathPreview: { to: 'mount' } },
      quietView(),
    );
    expect(out).toEqual([{ id: 'mount', kind: 'focus', count: 1 }]);
  });

  it('due techniques of open strips, most overdue first; a closed position contributes none', () => {
    let v = quietView();
    v = withSrs(v, 'ankle_pick', { ...reviewed(3, 5), repetitions: 2 }); // 2 d overdue
    v = withSrs(v, 'foot_sweep', { ...reviewed(3, 4), repetitions: 2 }); // 1 d overdue
    v = withSrs(v, 'kimura', { ...reviewed(3, 9), repetitions: 2 }); // overdue, its strip closed
    const out = selectWedgeTargets({ ...idle, mounted: new Set(['standing']) }, v);
    expect(out).toEqual([
      { id: 'ankle_pick', kind: 'due', count: 1 },
      { id: 'foot_sweep', kind: 'due', count: 1 },
    ]);
  });

  it('Map tier: due work points at POSITIONS, most due first, with the count', () => {
    let v = quietView();
    v = withSrs(v, 'ankle_pick', reviewed(3, 5));
    v = withSrs(v, 'foot_sweep', reviewed(3, 5));
    v = withSrs(v, 'kimura', reviewed(3, 5));
    const out = selectWedgeTargets({ ...idle, tier: 'map' }, v);
    expect(out).toEqual([
      { id: 'standing', kind: 'due', count: 2 },
      { id: 'side_control_top', kind: 'due', count: 1 },
    ]);
  });

  it('due work is pointed at only in what the map shows: not what a filter or a focus dims', () => {
    const all = new Set(view.positionIds);
    const due = (patch: Partial<WedgeUiInput>): string[] =>
      selectWedgeTargets({ ...idle, mounted: all, ...patch }, view)
        .filter((w) => w.kind === 'due')
        .map((w) => w.id);
    expect(due({})).toHaveLength(WEDGE.cap);
    const submissions = due({ filters: { ...INITIAL.filters, type: 'submission' } });
    expect(submissions.length).toBeGreaterThan(0);
    for (const id of submissions) expect(view.nodes.get(id)?.type, id).toBe('submission');
    expect(due({ found: new Set(['kimura']) })).toEqual(['kimura']);
    expect(due({ found: new Set() })).toEqual([]);
    const near = focusSet(view, 'half_guard_bottom', 1).nodes;
    const focused = due({ focus: { id: 'half_guard_bottom', degree: 1 } });
    expect(focused.length).toBeGreaterThan(0);
    for (const id of focused) expect(near.has(id), id).toBe(true);
    // On the overview too: a position counts only what is lit in it.
    expect(selectWedgeTargets({ ...idle, tier: 'map', found: new Set(['kimura']) }, view)).toEqual([
      { id: 'side_control_top', kind: 'due', count: 1 },
    ]);
  });

  it('behind a phone’s sheet nothing due is pointed at: the arrows would stand on the names left', () => {
    const at = (patch: Partial<WedgeUiInput>) =>
      selectWedgeTargets({ ...idle, mounted: new Set(view.positionIds), ...patch }, view);
    const sheet = { kind: 'technique', id: 'dogfight', detent: 'half' } as const;
    expect(at({})).toHaveLength(WEDGE.cap);
    expect(at({ sheet })).toEqual([]);
    expect(at({ quickNav: true })).toEqual([]);
    // A desktop's panel stands beside the map, not on it.
    expect(at({ sheet, isDesktop: true })).toHaveLength(WEDGE.cap);
    // What is in hand is still shown the way to.
    expect(at({ sheet, focus: { id: 'mount', degree: 1 } })).toEqual([
      { id: 'mount', kind: 'focus', count: 1 },
    ]);
  });

  it('a rehearsal or a path on the map is the only thing to point at', () => {
    const mounted = new Set(view.positionIds);
    const path = { ...idle, mounted, pathPreview: { to: 'mount' } };
    expect(selectWedgeTargets(path, view)).toEqual([{ id: 'mount', kind: 'preview', count: 1 }]);
    const steps = [{ pos: 'standing', tech: 'guard_pull', next: 'closed_guard' }];
    const tour: WedgeUiInput = {
      ...idle,
      mounted,
      chain: { ...CHAIN_IDLE, mode: 'playing', startId: 'standing', steps, index: 0 },
      tour: { phase: 'ask' },
    };
    expect(selectWedgeTargets(tour, view).map((w) => [w.id, w.kind])).toEqual([
      ['closed_guard', 'tour'],
      ['standing', 'here'],
    ]);
  });

  it('quiz: only the question technique — the answer position is never hinted', () => {
    const ui: WedgeUiInput = {
      ...idle,
      quiz: { questions: [{ tech: 'dogfight' }, { tech: 'kimura' }], index: 0 },
      focus: { id: 'back_control', degree: 1 }, // would otherwise point at the answer
      mounted: new Set(['standing']),
    };
    expect(selectWedgeTargets(ui, view)).toEqual([{ id: 'dogfight', kind: 'here', count: 1 }]);
  });

  it('recall: the pending card’s node is a `here` target and due wedges stay (they carry no name)', () => {
    let v = quietView();
    v = withSrs(v, 'ankle_pick', reviewed(3, 5));
    const out = selectWedgeTargets(
      { ...idle, recall: { pending: { id: 'dogfight' } }, mounted: new Set(['standing']) },
      v,
    );
    expect(out).toEqual([
      { id: 'dogfight', kind: 'here', count: 1 },
      { id: 'ankle_pick', kind: 'due', count: 1 },
    ]);
  });

  it('seed data: every technique is due (new cards) — the cap holds', () => {
    const out = selectWedgeTargets({ ...idle, mounted: new Set(['single_leg_x']) }, view);
    expect(out).toHaveLength(WEDGE.cap);
    expect(out.every((w) => w.kind === 'due')).toBe(true);
  });
});

describe('geometry', () => {
  it('flowToScreen: p · zoom + [tx, ty]', () => {
    expect(flowToScreen({ x: 100, y: -20 }, [15, 30, 1.5])).toEqual({ x: 165, y: 0 });
  });

  it('wedgeGeometry: none for what is in sight; on the inset edge, aimed at it, for the rest', () => {
    const free = { x: 0, y: 56, w: 390, h: 400 };
    expect(wedgeGeometry({ x: 200, y: 200 }, free)).toBeNull();
    // In the free rect is in sight, right to its edge: no arrow at something one can see.
    for (const p of [
      { x: 4, y: 200 },
      { x: 0, y: 56 },
      { x: 390, y: 456 },
    ]) {
      expect(wedgeGeometry(p, free)).toBeNull();
    }
    expect(wedgeGeometry({ x: -50, y: 200 }, free)).toEqual({ x: 24, y: 200, angleDeg: 180 });
    expect(wedgeGeometry({ x: 200, y: 0 }, free)).toEqual({ x: 200, y: 80, angleDeg: -90 });
    expect(wedgeGeometry({ x: 500, y: 300 }, free)).toEqual({ x: 366, y: 300, angleDeg: 0 });
    const corner = wedgeGeometry({ x: 500, y: 700 }, free);
    expect(corner).toMatchObject({ x: 366, y: 432 });
    expect(corner?.angleDeg).toBeCloseTo((Math.atan2(700 - 432, 500 - 366) * 180) / Math.PI, 9);
  });

  it('the sheet inset comes from sheetInsetPx: a node under the half sheet gets a bottom wedge', () => {
    const sheetTop = PHONE.h - sheetInsetPx('half', PHONE.h);
    expect(HALF.y + HALF.h).toBe(sheetTop);
    const underSheet = { x: 195, y: sheetTop + 40 };
    expect(wedgeGeometry(underSheet, HALF)).toEqual({
      x: 195,
      y: sheetTop - WEDGE.margin,
      angleDeg: 90,
    });
    const aboveSheet = { x: 195, y: sheetTop - 40 };
    expect(wedgeGeometry(aboveSheet, HALF)).toBeNull();
  });

  it('stackWedges: closer than 34 px → shifted 34 px clockwise along the edge', () => {
    const top = stackWedges([
      { id: 'a', x: 100, y: 68, angleDeg: -90 },
      { id: 'b', x: 110, y: 68, angleDeg: -90 },
      { id: 'c', x: 300, y: 68, angleDeg: -90 },
    ]);
    expect(top.map((w) => [w.id, Math.round(w.x), Math.round(w.y)])).toEqual([
      ['a', 100, 68],
      ['b', 144, 68], // top edge: clockwise = right
      ['c', 300, 68],
    ]);
    const right = stackWedges([
      { id: 'a', x: 378, y: 200, angleDeg: 0 },
      { id: 'b', x: 378, y: 205, angleDeg: 0 },
    ]);
    expect(Math.round(right[1]?.y ?? 0)).toBe(239); // right edge: clockwise = down
    const bottom = stackWedges([
      { id: 'a', x: 200, y: 444, angleDeg: 90 },
      { id: 'b', x: 200, y: 444, angleDeg: 90 },
      { id: 'c', x: 200, y: 444, angleDeg: 90 },
    ]);
    expect(bottom.map((w) => Math.round(w.x))).toEqual([200, 166, 132]); // bottom: clockwise = left
  });

  it('backToFocusVisible only once the node rect is ENTIRELY outside the free rect', () => {
    const free = { x: 0, y: 56, w: 390, h: 400 };
    expect(backToFocusVisible({ x: 100, y: 100, w: 28, h: 28 }, free)).toBe(false);
    expect(backToFocusVisible({ x: -20, y: 100, w: 28, h: 28 }, free)).toBe(false); // partly in
    expect(backToFocusVisible({ x: -28, y: 100, w: 28, h: 28 }, free)).toBe(true);
    expect(backToFocusVisible({ x: 100, y: 456, w: 28, h: 28 }, free)).toBe(true);
    expect(backToFocusVisible({ x: 100, y: 20, w: 28, h: 40 }, free)).toBe(false); // straddles the top
    expect(backToFocusVisible({ x: 100, y: 20, w: 28, h: 30 }, free)).toBe(true); // under the toolbar
  });
});

// ─── The arrows on real strips ───────────────────────────────────────────────

/** `r` shrunk by `m` on every side: where the arrows stand. */
function inset(r: Rect, m: number): Rect {
  return { x: r.x + m, y: r.y + m, w: r.w - 2 * m, h: r.h - 2 * m };
}

function contains(r: Rect, p: XY): boolean {
  return p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h;
}

const EPS = 1e-9;

/** `p` lies on the boundary of `r` (inside it and on one of its four edges). */
function onBoundary(r: Rect, p: XY): boolean {
  const inside =
    p.x >= r.x - EPS && p.x <= r.x + r.w + EPS && p.y >= r.y - EPS && p.y <= r.y + r.h + EPS;
  const onEdge =
    Math.abs(p.x - r.x) < EPS ||
    Math.abs(p.x - (r.x + r.w)) < EPS ||
    Math.abs(p.y - r.y) < EPS ||
    Math.abs(p.y - (r.y + r.h)) < EPS;
  return inside && onEdge;
}

/** Distance from `p` to `r` (0 inside) — computed independently of `wedgeGeometry`. */
function distToRect(r: Rect, p: XY): number {
  const dx = Math.max(r.x - p.x, 0, p.x - (r.x + r.w));
  const dy = Math.max(r.y - p.y, 0, p.y - (r.y + r.h));
  return Math.hypot(dx, dy);
}

describe('the arrows on real strips (camera centred on the position, half sheet)', () => {
  it('the free rect is the phone half-sheet one: toolbar on top, sheetInsetPx at the bottom', () => {
    expect(HALF).toEqual({
      x: 0,
      y: 56,
      w: PHONE.w,
      h: PHONE.h - 56 - sheetInsetPx('half', PHONE.h),
    });
  });

  it('every seed position: a stop in sight has none, any other an anchor on the inset edge aimed at it', () => {
    const seen = { inSight: 0, out: 0, underSheet: 0 };
    const box = inset(HALF, WEDGE.margin);
    for (const id of view.positionIds) {
      for (const tier of ['region', 'detail'] as const) {
        const v = centreOn({ x: 0, y: 0 }, zoomForTier(tier), HALF);
        const t = [v.x, v.y, v.zoom] as const;
        expect(wedgeGeometry(flowToScreen({ x: 0, y: 0 }, t), HALF), id).toBeNull();
        for (const [tech, stop] of stripOf(view, id).stops) {
          const at = `${tech} @${tier}`;
          const c = flowToScreen(stop, t);
          const w = wedgeGeometry(c, HALF);
          if (contains(HALF, c)) {
            seen.inSight += 1;
            expect(w, at).toBeNull();
            continue;
          }
          seen.out += 1;
          if (c.y > HALF.y + HALF.h) seen.underSheet += 1;
          if (w === null) throw new Error(`${at}: an arrow expected`);
          expect(onBoundary(box, w), `${at}: on the inset edge`).toBe(true);
          const d = Math.hypot(c.x - w.x, c.y - w.y);
          expect(d, `${at}: the nearest point of it`).toBeCloseTo(distToRect(box, c), 9);
          const a = (w.angleDeg * Math.PI) / 180;
          expect(w.x + d * Math.cos(a), `${at}: aimed (x)`).toBeCloseTo(c.x, 6);
          expect(w.y + d * Math.sin(a), `${at}: aimed (y)`).toBeCloseTo(c.y, 6);
        }
      }
    }
    // The seed exercises both, stops under the sheet among them.
    expect(seen.inSight).toBeGreaterThan(0);
    expect(seen.underSheet).toBeGreaterThan(0);
    expect(seen.out).toBeGreaterThanOrEqual(seen.underSheet);
  });
});
