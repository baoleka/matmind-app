/**
 * Where the map's lines run now, and the side of each name (SPEC §7).
 *
 * Two plans, each asked for once and kept (lines/plans.ts): the closed map's,
 * which is the same whatever is open, and the one of what is open, for the
 * lines that leave its strips. Until a plan is there its lines are missing,
 * never wrong: the layer draws them when they come (lines/LinesLayer.tsx).
 * After a drop, the lines of the last plan stay where both their stations did.
 */
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import type { Rect, XY } from '../geometry';
import { positionLabels, type GraphView } from '../graphData';
import { GRID, STATION } from '../layout/grid';
import { drawnOf, foldLine, type DrawnInput, type DrawnMap } from '../layout/drawn';
import { stripOf } from '../layout/strip';
import { linksOf, stripLinksOf } from './links';
import type { NamedStation, Place } from './names';
import type { ClosedPlanInput, OpenPlanInput, Plan, Stage } from './plan';
import { askPlan, planFor, plansVersion, subscribePlans } from './plans';

export interface MapPlan {
  /** The closed map's own lines, on the closed map: the layer takes them through the folds. */
  closed: ReadonlyMap<string, readonly XY[]>;
  /** The lines that leave the open strips, where they are drawn. */
  open: ReadonlyMap<string, readonly XY[]>;
  sides: ReadonlyMap<string, Place>;
}

/** Between a station's edge and the top of its strip's plate: the names start under it. */
const PLATE_TOP = STATION.halfH + 6;
/** Free rows at a strip's foot, where its lines are already on their own. */
const PLATE_FOOT = GRID / 2;
/** Half a stop as the overview draws it (LinesLayer `g-stops`). */
const BEAD = 12;

/** The room an open strip takes: what no line may cross, and what its plate covers. */
export function plateOf(at: XY, strip: { half: number; bottom: number }): Rect {
  return {
    x: at.x - strip.half,
    y: at.y + PLATE_TOP,
    w: 2 * strip.half,
    h: strip.bottom - PLATE_TOP - PLATE_FOOT,
  };
}

/** Its tracks and their stops, drawn small on the overview. */
function beadsOf(at: XY, strip: { bottom: number; core: number }): Rect {
  const half = strip.core + BEAD;
  return { x: at.x - half, y: at.y + STATION.halfH, w: 2 * half, h: strip.bottom - STATION.halfH };
}

function namedOf(view: GraphView, at: ReadonlyMap<string, XY>): NamedStation[] {
  const labels = positionLabels(view);
  return view.positionIds.flatMap((id) => {
    const p = at.get(id);
    return p === undefined ? [] : [{ id, x: p.x, y: p.y, name: labels.get(id) ?? id }];
  });
}

/** What the closed map's plan is made from. */
export function closedAsk(
  view: GraphView,
  closed: ReadonlyMap<string, XY>,
  stage: Stage,
): ClosedPlanInput {
  return {
    stations: namedOf(view, closed),
    links: linksOf(view).map(({ id, a, b, tone }) => ({ id, a, b, tone })),
    stage,
  };
}

/** What the open strips' plan is made from; null with nothing open. */
export function openAsk(
  view: GraphView,
  drawn: DrawnMap,
  stage: Stage,
  expanded: ReadonlySet<string>,
  closed: Plan,
): OpenPlanInput | null {
  const open = view.positionIds.flatMap((id) => {
    const at = drawn.at.get(id);
    const strip = expanded.has(id) ? stripOf(view, id) : null;
    return at === undefined || strip === null || strip.bottom === 0 ? [] : [{ id, at, strip }];
  });
  if (open.length === 0) return null;
  return {
    stations: namedOf(view, drawn.at),
    links: open.flatMap(({ id, at, strip }) =>
      stripLinksOf(view, id).map((link) => ({
        id: link.id,
        a: link.a,
        b: link.b,
        tone: link.tone,
        from: {
          x: at.x + (strip.tracks[link.track ?? 0]?.exit ?? 0),
          y: at.y + strip.bottom,
        },
      })),
    ),
    stage,
    strips: open.map(({ at, strip }) => plateOf(at, strip)),
    beads: open.map(({ at, strip }) => beadsOf(at, strip)),
    fixed: closed.lines
      .filter((line) => !expanded.has(line.a))
      .map((line) => ({ ...line, points: foldLine(line.points, drawn.folds) })),
  };
}

const NO_LINES: ReadonlyMap<string, readonly XY[]> = new Map();
const NO_SIDES: ReadonlyMap<string, Place> = new Map();

const linesById = (plan: Plan | undefined): ReadonlyMap<string, readonly XY[]> =>
  plan === undefined ? NO_LINES : new Map(plan.lines.map((line) => [line.id, line.points]));

/** A closed map and its plan. */
export interface Planned {
  at: ReadonlyMap<string, XY>;
  plan: Plan;
}

const samePlace = (a: XY | undefined, b: XY | undefined): boolean =>
  a !== undefined && b !== undefined && a.x === b.x && a.y === b.y;

/** What is left of an earlier plan on the map `now`: the lines neither end of which moved. */
export function stillRight(last: Planned | null, now: ReadonlyMap<string, XY>): Plan | undefined {
  if (last === null) return undefined;
  const { at, plan } = last;
  const stays = (id: string): boolean => samePlace(at.get(id), now.get(id));
  return {
    lines: plan.lines.filter((line) => stays(line.a) && stays(line.b)),
    sides: plan.sides.filter(([id]) => stays(id)),
  };
}

/** The plan is asked for with a stage in whole steps: a few px of a resize ask for nothing. */
const STAGE_STEP = 16;
export const inSteps = (v: number): number =>
  Math.max(STAGE_STEP, Math.floor(v / STAGE_STEP) * STAGE_STEP);

export function useMapPlan(
  view: GraphView,
  ui: DrawnInput,
  free: { w: number; h: number },
  namePx: number,
): MapPlan {
  // Renders again when a plan arrives: `planFor` then has it.
  useSyncExternalStore(subscribePlans, plansVersion, plansVersion);
  const { layout, stretch, expanded } = ui;
  const drawn = drawnOf(view, { layout, stretch, expanded });
  const { closed: at } = drawn;
  const w = inSteps(free.w);
  const h = inSteps(free.h);

  const closed = useMemo(() => {
    const ask = closedAsk(view, at, { w, h, px: namePx });
    return { ask, key: JSON.stringify(ask) };
  }, [view, at, w, h, namePx]);
  const closedPlan = planFor(closed.key);
  const [last, setLast] = useState<Planned | null>(null);
  if (closedPlan !== undefined && (last?.plan !== closedPlan || last.at !== at)) {
    setLast({ at, plan: closedPlan });
  }

  const open = useMemo(() => {
    if (closedPlan === undefined || expanded.size === 0) return null;
    const ask = openAsk(view, drawn, { w, h, px: namePx }, expanded, closedPlan);
    return ask === null ? null : { ask, key: JSON.stringify(ask) };
  }, [view, drawn, w, h, namePx, expanded, closedPlan]);
  const openPlan = open === null ? undefined : planFor(open.key);

  const ready = free.w > 0 && free.h > 0 && closed.ask.stations.length > 0;
  useEffect(() => {
    if (ready && closedPlan === undefined) askPlan(closed.key, closed.ask);
  }, [ready, closed, closedPlan]);
  useEffect(() => {
    if (ready && open !== null && openPlan === undefined) askPlan(open.key, open.ask);
  }, [ready, open, openPlan]);

  return useMemo(() => {
    const base = closedPlan ?? stillRight(last, at);
    const named = openPlan ?? base;
    return {
      closed: linesById(base),
      open: linesById(openPlan),
      sides: named === undefined ? NO_SIDES : new Map(named.sides),
    };
  }, [closedPlan, openPlan, last, at]);
}
