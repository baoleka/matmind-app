/**
 * The overview's names (SPEC §7): how much room each takes under, over or
 * beside its station. PURE. Which side each goes on is worked out in the
 * worker (placeNames.ts).
 */
import type { Rect, XY } from '../geometry';
import { STATION } from '../layout/grid';
import { textWidth, wrapped } from '../layout/text';

/** Under, over, right, left. */
export type Side = 'b' | 't' | 'r' | 'l';

/**
 * A name's side, and its station's due count with it: on the corner away from
 * the name, or with a `-` on the other one away from it, where a neighbour is
 * in the way of the first (graph.css `.n-due`).
 */
export type Place = Side | `${Side}-`;

/** A name on the overview, in screen px (graph.css `.n-name`). */
const NAME = { maxW: 96, line: 1.2, gap: 4 } as const;

export interface NamedStation extends XY {
  id: string;
  name: string;
}

/** Screen size of a name: one line, or the fewest balanced ones (`text-wrap: balance`). */
export function nameSize(name: string, px: number): { w: number; h: number } {
  const full = textWidth(name, px);
  if (full <= NAME.maxW) return { w: full, h: px * NAME.line };
  const { lines } = wrapped(name, px, NAME.maxW);
  let low = full / lines;
  let high: number = NAME.maxW;
  while (high - low > 1) {
    const middle = (low + high) / 2;
    if (wrapped(name, px, middle).lines > lines) low = middle;
    else high = middle;
  }
  return { w: high, h: lines * px * NAME.line };
}

/** Where the name of a station sits on the overview, in flow px. */
export function nameBox(s: XY, size: { w: number; h: number }, at: Place, zoom: number): Rect {
  const side = at[0];
  const w = size.w / zoom;
  const h = size.h / zoom;
  const gap = NAME.gap / zoom;
  if (side === 'b') return { x: s.x - w / 2, y: s.y + STATION.halfH + gap, w, h };
  if (side === 't') return { x: s.x - w / 2, y: s.y - STATION.halfH - gap - h, w, h };
  if (side === 'r') return { x: s.x + STATION.overviewHalfW + gap, y: s.y - h / 2, w, h };
  return { x: s.x - STATION.overviewHalfW - gap - w, y: s.y - h / 2, w, h };
}
