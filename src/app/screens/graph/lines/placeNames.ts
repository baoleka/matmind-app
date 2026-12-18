/**
 * Which side of its station each name of the overview goes on (SPEC §7), so
 * that EVERY one is shown, clear of the other names, of the stations and, where
 * it can be, of the lines. PURE, worker-side like the router.
 *
 * A name keeps its size on screen at any zoom, so the boxes (names.ts) are
 * worked out at the zoom that fits the whole map: closer in, there is only more
 * room. With a card at the bottom the whole map is framed a little farther out
 * (`FARTHER`): names keep clear of each other there too, where they can.
 */
import type { Rect, XY } from '../geometry';
import { STATION } from '../layout/grid';
import { nameBox, nameSize, type NamedStation, type Side } from './names';

const SIDES: readonly Side[] = ['b', 't', 'r', 'l'];

/** The due count on a station's corner, screen px. */
const BADGE = { size: 22, inset: 8 } as const;

export interface NamesInput {
  stations: readonly NamedStation[];
  lines: readonly (readonly XY[])[];
  /** The zoom the names are judged at. */
  zoom: number;
  /** Font size, screen px. */
  px: number;
  /** What the screen shows at that zoom. */
  bounds: Rect;
  /** What a name may not cover, beside the stations: an open strip's beads. */
  blocks?: readonly Rect[];
}

/** The due count sits on the corner away from the name (graph.css `.n-due`). */
function badgeBox(s: XY, side: Side, zoom: number): Rect {
  const size = BADGE.size / zoom;
  const out = size - BADGE.inset / zoom;
  return {
    x: side === 'r' ? s.x - STATION.overviewHalfW - out : s.x + STATION.overviewHalfW + out - size,
    y: side === 't' ? s.y + STATION.halfH + out - size : s.y - STATION.halfH - out,
    w: size,
    h: size,
  };
}

/** The whole map above a card: its zoom against the one with nothing in hand. */
const FARTHER = 0.85;

const overlap = (a: Rect, b: Rect): number =>
  Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) *
  Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));

/** Length of the segment `p`–`q` inside `box`. */
function inside(p: XY, q: XY, box: Rect): number {
  let from = 0;
  let to = 1;
  for (const [start, delta, low, high] of [
    [p.x, q.x - p.x, box.x, box.x + box.w],
    [p.y, q.y - p.y, box.y, box.y + box.h],
  ] as const) {
    if (delta === 0) {
      if (start <= low || start >= high) return 0;
      continue;
    }
    const a = (low - start) / delta;
    const b = (high - start) / delta;
    from = Math.max(from, Math.min(a, b));
    to = Math.min(to, Math.max(a, b));
  }
  return to <= from ? 0 : (to - from) * Math.hypot(q.x - p.x, q.y - p.y);
}

/** Prices. A name over another name or a station is never worth it; over a line, if it must. */
const COST = {
  /** Under the station reads best, then over it. */
  side: { b: 0, t: 5, r: 8, l: 8 },
  name: 1000,
  station: 1000,
  badge: 500,
  /** Any of these, but only from a little farther out. */
  farther: 150,
  out: 800,
  line: 12,
  /** Per screen px of line under the name. */
  under: 1,
} as const;

/** The side each name goes on. */
export function placeNames(input: NamesInput): Map<string, Side> {
  const { stations, lines, zoom, px, bounds, blocks = [] } = input;
  const sizes = stations.map((s) => nameSize(s.name, px));
  const boxesAt = (z: number): Record<Side, Rect>[] =>
    stations.map((s, i) => {
      const size = sizes[i] ?? { w: 0, h: 0 };
      return Object.fromEntries(SIDES.map((side) => [side, nameBox(s, size, side, z)])) as Record<
        Side,
        Rect
      >;
    });
  const boxes = boxesAt(zoom);
  const out = zoom * FARTHER;
  const wider = boxesAt(out);
  const capsules = stations.map((s): Rect => ({
    x: s.x - STATION.overviewHalfW,
    y: s.y - STATION.halfH,
    w: 2 * STATION.overviewHalfW,
    h: 2 * STATION.halfH,
  }));
  /** What never depends on the other names. */
  const alone = stations.map(
    (_, i) =>
      Object.fromEntries(
        SIDES.map((side) => {
          const box = boxes[i]?.[side];
          const wide = wider[i]?.[side];
          if (box === undefined || wide === undefined) return [side, 0];
          const area = box.w * box.h;
          let cost: number = COST.side[side];
          const cut = area - overlap(box, bounds);
          if (cut > 0.5) cost += COST.out * (0.2 + cut / area);
          const clear = (of: Rect): void => {
            if (overlap(box, of) > 0) cost += COST.station;
            else if (overlap(wide, of) > 0) cost += COST.farther;
          };
          capsules.forEach((capsule, k) => {
            if (k !== i) clear(capsule);
          });
          blocks.forEach(clear);
          for (const line of lines) {
            let length = 0;
            line.forEach((p, k) => {
              const prev = line[k - 1];
              if (prev !== undefined) length += inside(prev, p, box);
            });
            if (length > 0) cost += COST.line + length * zoom * COST.under;
          }
          return [side, cost];
        }),
      ) as Record<Side, number>,
  );
  const between = (i: number, side: Side, k: number, other: Side): number => {
    const sa = stations[i];
    const sb = stations[k];
    const hits = (at: readonly Record<Side, Rect>[], z: number): number => {
      const a = at[i]?.[side];
      const b = at[k]?.[other];
      if (a === undefined || b === undefined || sa === undefined || sb === undefined) return 0;
      const names = overlap(a, b);
      return (
        (names > 0 ? COST.name * (0.3 + names / (a.w * a.h)) : 0) +
        (overlap(a, badgeBox(sb, other, z)) > 0 ? COST.badge : 0) +
        (overlap(b, badgeBox(sa, side, z)) > 0 ? COST.badge : 0)
      );
    };
    const cost = hits(boxes, zoom);
    return cost > 0 || hits(wider, out) === 0 ? cost : COST.farther;
  };
  const costOf = (chosen: readonly Side[], i: number, side: Side): number =>
    chosen.reduce(
      (sum, other, k) => (k === i ? sum : sum + between(i, side, k, other)),
      alone[i]?.[side] ?? 0,
    );

  // From four starts, each name takes its best side until none wants to move.
  let best: Side[] = [];
  let bestCost = Infinity;
  for (const start of SIDES) {
    const chosen = stations.map(() => start);
    for (let pass = 0; pass < 8; pass += 1) {
      let moved = false;
      stations.forEach((_, i) => {
        const now = chosen[i] ?? start;
        let to = now;
        let cost = costOf(chosen, i, now);
        for (const side of SIDES) {
          const other = costOf(chosen, i, side);
          if (other < cost - 0.01) {
            to = side;
            cost = other;
          }
        }
        if (to !== now) {
          chosen[i] = to;
          moved = true;
        }
      });
      if (!moved) break;
    }
    const total = chosen.reduce((sum, side, i) => sum + costOf(chosen, i, side), 0);
    if (total < bestCost) {
      best = chosen;
      bestCost = total;
    }
  }
  return new Map(stations.map((s, i) => [s.id, best[i] ?? 'b']));
}
