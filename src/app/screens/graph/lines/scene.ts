/**
 * What the lines' layer draws (SPEC §7) — PURE. The model says which lines
 * there are and how strong each one is, the plan where they run; a scene puts
 * the two together, in drawing order.
 *
 * - The CLOSED map's lines stay in the scene whatever is open: one that gives
 *   way to its strip's lines is only `away`, so it fades and the others are
 *   not touched. Their points are the closed map's: the layer takes them
 *   through the folds as they are open on that frame (`pointsNow`).
 * - An OPEN strip's lines run on from its bottom, over the others.
 * - Lines that share track are drawn as one BUNDLE, so a branch reads as a
 *   branch; where two bundles cross, the upper one has a rim of map colour
 *   around it: a bridge.
 * - When some lines are dimmed, the others are drawn once more above them all
 *   (`lit`): a faint line never covers one that counts.
 */
import type { CategoryTone } from '../../../ui/category';
import type { XY } from '../geometry';
import type { GraphView } from '../graphData';
import { foldLine, type DrawnMap, type Fold } from '../layout/drawn';
import { GRID } from '../layout/grid';
import { destinationOf, stripOf } from '../layout/strip';
import type { GraphModel, RouteState } from '../useGraphModel';
import { linksOf, wayIdOf } from './links';
import { bundlesOf } from './path';
import type { MapPlan } from './useMapPlan';

/** Points on the closed map (through the folds), or drawn ones that go with a station. */
export interface Track {
  points: readonly XY[];
  /** The station it moves with; null = the closed map. */
  with: string | null;
}

export interface SceneLine extends Track {
  id: string;
  /** Its identity on screen: another route is another line. */
  key: string;
  tone: CategoryTone;
  a: string;
  b: string;
  level: number;
  /** Not shown now: its strip is open, or a quiz asks where it goes. */
  away: boolean;
}

/** Lines drawn as one, the rim under all of them. */
export interface Bundle {
  key: string;
  tone: CategoryTone;
  lines: readonly SceneLine[];
  /** Lines of the layer below it runs together with: their colour closes the rim's gap. */
  over: readonly SceneLine[];
}

export interface SceneRoute extends Track {
  state: RouteState;
  tone: CategoryTone;
}

export interface Scene {
  closed: readonly Bundle[];
  open: readonly Bundle[];
  lit: readonly Bundle[];
  routes: readonly SceneRoute[];
}

/** Which tone is over which where two cross: the commonest moves on top. */
const ORDER: readonly CategoryTone[] = [
  'position',
  'escape',
  'submission',
  'other',
  'takedown',
  'pass',
  'transition',
  'sweep',
];
const byTone = (a: { tone: CategoryTone }, b: { tone: CategoryTone }): number =>
  ORDER.indexOf(a.tone) - ORDER.indexOf(b.tone);

const keyOf = (id: string, points: readonly XY[]): string =>
  `${id}@${points.map((p) => `${p.x},${p.y}`).join(' ')}`;

/** `lines` in bundles; `below`: the lines already drawn under them. */
function bundled(
  lines: readonly SceneLine[],
  below: readonly SceneLine[],
  folds: readonly Fold[],
): Bundle[] {
  const all = [...lines, ...below];
  const roots = bundlesOf(
    all.map((line) => ({ tone: line.tone, points: pointsNow(line, folds, NOWHERE) })),
  );
  const bundles = new Map<number, { lines: SceneLine[]; over: SceneLine[] }>();
  all.forEach((line, i) => {
    const root = roots[i] ?? i;
    const bundle = bundles.get(root) ?? { lines: [], over: [] };
    (i < lines.length ? bundle.lines : bundle.over).push(line);
    bundles.set(root, bundle);
  });
  return [...bundles.values()]
    .flatMap(({ lines: own, over }) => {
      const first = own[0];
      return first === undefined ? [] : [{ key: first.id, tone: first.tone, lines: own, over }];
    })
    .sort(byTone);
}

/** How far a station still is from where it goes; null at rest. */
export type Lag = (id: string) => XY | null;
const NOWHERE: Lag = () => null;

/** The points of a track on this frame. */
export function pointsNow(track: Track, folds: readonly Fold[], lag: Lag): readonly XY[] {
  if (track.with === null) return foldLine(track.points, folds);
  const by = lag(track.with);
  return by === null ? track.points : track.points.map((p) => ({ x: p.x + by.x, y: p.y + by.y }));
}

/** The part of a polyline between its start and the height `y`, going down. */
export function upTo(points: readonly XY[], y: number): XY[] {
  const out: XY[] = [];
  for (const [i, p] of points.entries()) {
    const prev = points[i - 1];
    if (p.y >= y && prev !== undefined) {
      const t = p.y === prev.y ? 0 : (y - prev.y) / (p.y - prev.y);
      out.push({ x: prev.x + (p.x - prev.x) * t, y });
      return out;
    }
    out.push(p);
  }
  return out;
}

/** The rest of it, from the height `y` down. */
export function downFrom(points: readonly XY[], y: number): XY[] {
  return upTo(
    [...points].reverse().map((p) => ({ x: p.x, y: -p.y })),
    -y,
  )
    .reverse()
    .map((p) => ({ x: p.x, y: -p.y }));
}

export interface SceneInput {
  view: GraphView;
  drawn: DrawnMap;
  plan: MapPlan;
  model: Pick<GraphModel, 'lines' | 'routes'>;
  mounted: ReadonlySet<string>;
  /** The station under the finger. */
  drag: ({ id: string } & XY) | null;
}

export function sceneOf({ view, drawn, plan, model, mounted, drag }: SceneInput): Scene {
  const at = (id: string): XY | undefined => (drag?.id === id ? drag : drawn.at.get(id));
  const states = new Map(model.lines.map((line) => [line.id, line]));

  /** A line of the station under the finger is a straight thread to it until the drop. */
  const thread = (a: string, b: string, from: XY | undefined): XY[] | null => {
    const to = at(b);
    return drag === null ||
      (a !== drag.id && b !== drag.id) ||
      from === undefined ||
      to === undefined
      ? null
      : [from, to];
  };

  const closed = linksOf(view).flatMap(({ id, a, b, tone }): SceneLine[] => {
    const points = plan.closed.get(id);
    const state = states.get(id);
    const away = state === undefined || state.hidden;
    const look = { level: state?.level ?? 1, away };
    const pulled = thread(a, b, at(a));
    if (pulled !== null) {
      return [{ id, key: `${id}@`, tone, a, b, points: pulled, with: b, ...look }];
    }
    if (points === undefined) return [];
    return [{ id, key: keyOf(id, points), tone, a, b, points, with: null, ...look }];
  });

  const open = model.lines.flatMap(({ id, a, b, tone, level, hidden, open: runsOn }) => {
    if (!runsOn || hidden) return [];
    const points = plan.open.get(id);
    const [start, next] = points ?? [];
    const pulled = thread(a, b, at(a));
    const look = { id, tone, a, b, level, away: false, with: a };
    if (pulled !== null) return [{ ...look, key: `${id}@`, points: pulled }];
    if (points === undefined || start === undefined || next === undefined) return [];
    // It starts under the strip's plate, or its first turn would have no room to round.
    const lead = { x: start.x, y: start.y - 2 * GRID };
    return [{ ...look, key: keyOf(id, points), points: [lead, ...points] }];
  });

  const shown = closed.filter((line) => !line.away);
  const dimmed = [...shown, ...open].some((line) => line.level < 1);
  const lit = dimmed ? [...shown, ...open].filter((line) => line.level === 1) : [];
  return {
    closed: bundled(closed, [], drawn.folds),
    open: bundled(open, shown, drawn.folds),
    lit: lit.length === 0 ? [] : bundled(lit, [], drawn.folds),
    routes: model.routes.flatMap((state) =>
      routeOf(view, state, at(state.position), plan, mounted),
    ),
  };
}

/** Where a step of a route runs: down its strip to the technique, and from there to where it leads. */
function routeOf(
  view: GraphView,
  state: RouteState,
  at: XY | undefined,
  plan: MapPlan,
  mounted: ReadonlySet<string>,
): SceneRoute[] {
  const technique = view.nodes.get(state.technique);
  const to = technique === undefined ? null : destinationOf(view, technique);
  const strip = stripOf(view, state.position);
  const stop = strip.stops.get(state.technique);
  if (at === undefined || stop === undefined) return [];
  const { tone } = stop;
  if (!mounted.has(state.position)) {
    const points = to === null ? undefined : plan.closed.get(`${state.position}|${to}|${tone}`);
    return state.part === 'in' || points === undefined ? [] : [{ state, tone, points, with: null }];
  }
  const track = strip.tracks[stop.track]?.points.map((p) => ({ x: at.x + p.x, y: at.y + p.y }));
  if (track === undefined) return [];
  if (state.part === 'in') {
    return [{ state, tone, points: upTo(track, at.y + stop.y), with: state.position }];
  }
  const on = plan.open.get(wayIdOf(view, state.technique) ?? '');
  if (on === undefined) return [];
  return [
    { state, tone, points: [...downFrom(track, at.y + stop.y), ...on], with: state.position },
  ];
}
