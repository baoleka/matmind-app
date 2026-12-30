/**
 * The plan of the map (SPEC §7): where its lines run and which side each name
 * is on. PURE; worker-side (lines.worker.ts).
 *
 * The closed map is planned once for a layout, whatever is open: the lines,
 * then the names, then the lines once more to clear the names, then the names
 * for good.
 * An open position only asks for the lines that leave its strip
 * (`planOpen`): all the others are the closed map's own, through the folds
 * (layout/drawn.ts).
 */
import type { Rect, XY } from '../geometry';
import { FAR_ZOOM, FIT_MARGIN, MIN_ZOOM, STATION } from '../layout/grid';
import { nameBox, nameSize, type NamedStation, type Place } from './names';
import { placeCounts, placeNames, type NamesInput } from './placeNames';
import { routeLines, type Line, type Link } from './router';

/** The free part of the screen, in px, and the names' size there. */
export interface Stage {
  w: number;
  h: number;
  px: number;
}

export interface ClosedPlanInput {
  stations: readonly NamedStation[];
  links: readonly Link[];
  stage: Stage;
}

export interface OpenPlanInput extends ClosedPlanInput {
  /** The room each open strip takes: no line crosses it. */
  strips: readonly Rect[];
  /** What is left of them on the overview, where the techniques are away: no name covers it. */
  beads: readonly Rect[];
  /** The other lines, already through the folds. */
  fixed: readonly Line[];
}

export interface Plan {
  lines: readonly Line[];
  /** Station id → the side of its name on the overview, and its count's corner. */
  sides: readonly (readonly [string, Place])[];
}

/**
 * The zoom that fits the stations (and the `beads` of open strips) in the
 * stage, as the camera does (motion/camera.ts), and what it shows. A map too
 * big for the farthest zoom is panned, along the side that is too long: there,
 * and only there, it has no edge.
 */
export function fitOf(
  stations: readonly XY[],
  stage: Stage,
  beads: readonly Rect[] = [],
): { zoom: number; bounds: Rect } {
  const boxes: Rect[] = [
    ...stations.map((s) => ({
      x: s.x - STATION.halfW,
      y: s.y - STATION.halfH,
      w: 2 * STATION.halfW,
      h: 2 * STATION.halfH,
    })),
    ...beads,
  ];
  const x0 = Math.min(...boxes.map((b) => b.x));
  const y0 = Math.min(...boxes.map((b) => b.y));
  const w = Math.max(...boxes.map((b) => b.x + b.w)) - x0;
  const h = Math.max(...boxes.map((b) => b.y + b.h)) - y0;
  const fit = Math.min(
    beads.length > 0 ? FAR_ZOOM : 1,
    (stage.w - 2 * FIT_MARGIN) / w,
    (stage.h - 2 * FIT_MARGIN) / h,
  );
  const zoom = Math.max(MIN_ZOOM, fit);
  const margin = FIT_MARGIN / zoom;
  const along = (screen: number, map: number): number =>
    map + 2 * margin > screen / zoom + 1 ? map + 4 * margin : screen / zoom;
  const shown = { w: along(stage.w, w), h: along(stage.h, h) };
  return { zoom, bounds: { ...shown, x: x0 + (w - shown.w) / 2, y: y0 + (h - shown.h) / 2 } };
}

export function planClosed({ stations, links, stage }: ClosedPlanInput): Plan {
  if (stations.length === 0) return { lines: [], sides: [] };
  const { zoom, bounds } = fitOf(stations, stage);
  const over = (lines: readonly Line[]): NamesInput => ({
    stations,
    lines: lines.map((line) => line.points),
    zoom,
    px: stage.px,
    bounds,
  });
  const now = routeLines({ stations, links, passes: 2 });
  const first = placeNames(over(now));
  const names = stations.map((s) =>
    nameBox(s, nameSize(s.name, stage.px), first.get(s.id) ?? 'b', zoom),
  );
  const lines = routeLines({ stations, links, names, now, passes: 1 });
  const asked = over(lines);
  return { lines, sides: [...placeCounts(asked, placeNames(asked))] };
}

export function planOpen(input: OpenPlanInput): Plan {
  const { stations, links, stage, strips, beads, fixed } = input;
  const lines = routeLines({ stations, links, strips, fixed, passes: 2 });
  const { zoom, bounds } = fitOf(stations, stage, beads);
  const asked: NamesInput = {
    stations,
    lines: [...fixed, ...lines].map((line) => line.points),
    zoom,
    px: stage.px,
    bounds,
    blocks: beads,
  };
  return { lines, sides: [...placeCounts(asked, placeNames(asked))] };
}
