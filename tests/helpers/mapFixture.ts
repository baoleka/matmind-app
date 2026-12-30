/**
 * The map as the app draws it, for the tests that frame or measure it: the
 * seed's first layout, a stage of a given size, and the plan of its lines and
 * names, made by the same pure functions the workers run (layout/skeleton.ts,
 * lines/plan.ts) from the same asks (lines/useMapPlan.ts). And small made-up
 * maps (`deckOf`), for what the seed has no case of.
 */
import type { Rect, XY } from '../../src/app/screens/graph/geometry';
import { buildGraphView, type GraphView } from '../../src/app/screens/graph/graphData';
import type { GraphUi } from '../../src/app/screens/graph/graphStore';
import { drawnOf, stretchFor } from '../../src/app/screens/graph/layout/drawn';
import { FIT_MARGIN } from '../../src/app/screens/graph/layout/grid';
import type { LayoutPoint } from '../../src/app/screens/graph/layout/persist';
import {
  layoutSkeleton,
  skeletonInput,
  skeletonPoints,
} from '../../src/app/screens/graph/layout/skeleton';
import type { Place } from '../../src/app/screens/graph/lines/names';
import {
  planClosed,
  planOpen,
  type Plan,
  type Stage,
} from '../../src/app/screens/graph/lines/plan';
import { closedAsk, inSteps, openAsk } from '../../src/app/screens/graph/lines/useMapPlan';
import { freeRect, type Size } from '../../src/app/screens/graph/motion/camera';
import type { AroundStations } from '../../src/app/screens/graph/useGraphModel';
import type { TechniqueRow } from '../../src/shared/types';
import { SEED, T0, seedTechnique } from './graphHarness';

/** A screen's stage (the part of it the map has), and the toolbar over its top. */
export interface Screen {
  size: Size;
  isDesktop: boolean;
  topPx: number;
}

const screen = (w: number, h: number, isDesktop = false): Screen => ({
  size: { w, h },
  isDesktop,
  topPx: 56,
});

export const SCREENS = {
  /** A usual phone, its tab bar taken off. */
  phone: screen(390, 780),
  /** The narrowest the app supports. */
  small: screen(320, 504),
  /** A phone on its side. */
  landscape: screen(844, 326),
  desktop: screen(1280, 800, true),
} as const;

/** The arrangement a first launch gives a view. */
export function firstLayout(view: GraphView): Map<string, LayoutPoint> {
  const points = skeletonPoints(layoutSkeleton(skeletonInput(view)));
  return new Map([...points].map(([id, p]) => [id, { ...p, source: 'auto' }]));
}

type Landed = Pick<
  GraphUi,
  'ready' | 'layoutStatus' | 'layout' | 'isDesktop' | 'aspect' | 'stretch'
>;

/** The state with the first layout landed on a screen: what `createHarness` starts from. */
export function landedOn(at: Screen, layout: ReadonlyMap<string, LayoutPoint>): Landed {
  const { size, isDesktop, topPx } = at;
  const free = freeRect(size, { cover: null, isDesktop, topPx });
  // As the screen measures it (GraphScreen `measureAspect`).
  const aspect = (free.h - 2 * FIT_MARGIN) / (free.w - 2 * FIT_MARGIN);
  return {
    ready: true,
    layoutStatus: 'ready',
    layout,
    isDesktop,
    aspect,
    stretch: isDesktop ? 1 : stretchFor(layout, aspect),
  };
}

/** The plans of what is drawn now: the closed map's, and the one of the open strips. */
export interface MadePlans {
  stage: Stage;
  closed: Plan;
  open: Plan | null;
}

type DrawnUi = Pick<GraphUi, 'layout' | 'stretch' | 'expanded'>;

/** The overview's names, screen px (GraphCanvas `namePx`). */
const namePx = (at: Screen): number => (at.isDesktop ? 13 : 12);

const closedPlans = new Map<string, Plan>();
const openPlans = new Map<string, Plan>();

/** A plan is a pure function of its ask, and costs: each is made once per test file. */
function once<A>(made: Map<string, Plan>, ask: A, make: (ask: A) => Plan): Plan {
  const key = JSON.stringify(ask);
  let plan = made.get(key);
  if (plan === undefined) {
    plan = make(ask);
    made.set(key, plan);
  }
  return plan;
}

export function plansOf(view: GraphView, ui: DrawnUi, at: Screen): MadePlans {
  const free = freeRect(at.size, { cover: null, isDesktop: at.isDesktop, topPx: at.topPx });
  const stage: Stage = { w: inSteps(free.w), h: inSteps(free.h), px: namePx(at) };
  const drawn = drawnOf(view, ui);
  const closed = once(closedPlans, closedAsk(view, drawn.closed, stage), planClosed);
  const ask = openAsk(view, drawn, stage, ui.expanded, closed);
  return { stage, closed, open: ask === null ? null : once(openPlans, ask, planOpen) };
}

const pointsById = (plan: Plan | null): Map<string, readonly XY[]> =>
  new Map(plan?.lines.map((line) => [line.id, line.points]));

/** What the camera is told stands around the stations (GraphCanvas `around`). */
export function aroundOf(view: GraphView, ui: DrawnUi, at: Screen): AroundStations {
  const { stage, closed, open } = plansOf(view, ui, at);
  return {
    sides: new Map<string, Place>((open ?? closed).sides),
    lines: pointsById(closed),
    open: pointsById(open),
    px: stage.px,
  };
}

/** A technique of a made-up map: its kind, where it leads, what it is called. */
export interface MadeTechnique {
  type: TechniqueRow['type'];
  to?: string;
  name?: string;
  aGame?: boolean;
}

/** `half_guard` → Half Guard. */
const titled = (id: string): string =>
  id.replace(
    /(^|_)([a-z])/g,
    (_, gap: string, ch: string) => (gap === '' ? '' : ' ') + ch.toUpperCase(),
  );

/** A made-up map: each position with its techniques, `<position>_<n>`. */
export function deckOf(positions: Readonly<Record<string, readonly MadeTechnique[]>>): GraphView {
  const [position] = SEED.positions;
  if (position === undefined) throw new Error('deckOf: the seed has no position');
  const technique = seedTechnique('single_leg');
  const ids = Object.keys(positions);
  return buildGraphView({
    positions: ids.map((id, i) => ({
      ...position,
      id,
      name: titled(id),
      kind: 'position',
      notes_md: '',
      sort_order: i,
    })),
    techniques: ids.flatMap((id, i) =>
      (positions[id] ?? []).map(({ type, to, name, aGame }, n) => ({
        ...technique,
        id: `${id}_${n}`,
        position_id: id,
        name: name ?? `${titled(id)} Move ${n}`,
        type,
        leads_to: to ?? null,
        priority: aGame === true ? 1 : 2,
        sort_order: i * 100 + n,
      })),
    ),
    srsRows: [],
    concepts: [],
    links: [],
    nowIso: T0,
  });
}

// ─── Geometry, as an eye reads it ───────────────────────────────────────────

/** How much two boxes share, px². */
export const sharedArea = (a: Rect, b: Rect): number =>
  Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) *
  Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));

type Segment = readonly [XY, XY];

/** The straight pieces of a polyline (no piece of no length). */
export const segmentsOf = (points: readonly XY[]): Segment[] =>
  points.flatMap((p, i): Segment[] => {
    const prev = points[i - 1];
    return prev === undefined || (prev.x === p.x && prev.y === p.y) ? [] : [[prev, p]];
  });

/** Along, across, or exactly between the two: the only ways a line of the map runs. */
export const isMapLine = (points: readonly XY[]): boolean =>
  segmentsOf(points).every(([a, b]) => {
    const dx = Math.abs(b.x - a.x);
    const dy = Math.abs(b.y - a.y);
    return dx < 1e-6 || dy < 1e-6 || Math.abs(dx - dy) < 1e-6;
  });

/** How far `p` is from a polyline. */
export function distanceTo(p: XY, points: readonly XY[]): number {
  return Math.min(
    ...segmentsOf(points).map(([a, b]) => {
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const t = Math.max(
        0,
        Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy)),
      );
      return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
    }),
  );
}

/** The length two polylines run along together, and the places where they only meet. */
export function meetings(p: readonly XY[], q: readonly XY[]): { along: number; at: XY[] } {
  let along = 0;
  const at: XY[] = [];
  const add = (point: XY): void => {
    if (!at.some((o) => Math.hypot(o.x - point.x, o.y - point.y) < 0.5)) at.push(point);
  };
  for (const [a, b] of segmentsOf(p)) {
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    const u = { x: (b.x - a.x) / len, y: (b.y - a.y) / len };
    for (const [c, d] of segmentsOf(q)) {
      const v = { x: d.x - c.x, y: d.y - c.y };
      const cross = u.x * v.y - u.y * v.x;
      if (Math.abs(cross) < 1e-6) {
        if (Math.abs((c.x - a.x) * u.y - (c.y - a.y) * u.x) > 0.5) continue;
        const s = (c.x - a.x) * u.x + (c.y - a.y) * u.y;
        const e = (d.x - a.x) * u.x + (d.y - a.y) * u.y;
        const from = Math.max(0, Math.min(s, e));
        const to = Math.min(len, Math.max(s, e));
        if (to - from > 0.5) along += to - from;
        else if (to - from > -0.5) add({ x: a.x + u.x * from, y: a.y + u.y * from });
        continue;
      }
      const t = ((c.x - a.x) * v.y - (c.y - a.y) * v.x) / cross;
      const w = ((c.x - a.x) * u.y - (c.y - a.y) * u.x) / cross;
      if (t > -0.5 && t < len + 0.5 && w > -1e-3 && w < 1 + 1e-3) {
        add({ x: a.x + u.x * t, y: a.y + u.y * t });
      }
    }
  }
  return { along, at };
}
