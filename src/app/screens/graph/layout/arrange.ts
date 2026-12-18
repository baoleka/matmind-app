/**
 * New-position placement and arrange planning (Phase 1 spec §3.3, design
 * plan §4.2) — pure. The frozen map must never re-run dagre because a row
 * appeared: a new position is dropped next to its first neighbour instead,
 * and only an explicit auto-arrange moves what already exists.
 */
import type { GraphEdge } from '../../../../shared/graph';
import type { XY } from '../geometry';
import { POSITION_H, POSITION_W, SKELETON } from './skeletonData';

export interface Move {
  id: string;
  from: XY;
  to: XY;
}

/** Clearance a candidate box keeps from every persisted box. */
export const PLACE_MARGIN_PX = 8;
/** Snap grid shared with React Flow's `snapGrid` (flowTypes SNAP_GRID). */
export const SNAP_PX = 8;
/** Centre-to-centre distance between rows / columns of the skeleton. */
const ROW_STEP = POSITION_H + SKELETON.ranksep;
const COL_STEP = POSITION_W + SKELETON.nodesep;

export function snap8(p: XY): XY {
  return { x: Math.round(p.x / SNAP_PX) * SNAP_PX, y: Math.round(p.y / SNAP_PX) * SNAP_PX };
}

/** Two 120×56 boxes at these centres are closer than the margin allows. */
function overlaps(a: XY, b: XY): boolean {
  return (
    Math.abs(a.x - b.x) < POSITION_W + PLACE_MARGIN_PX &&
    Math.abs(a.y - b.y) < POSITION_H + PLACE_MARGIN_PX
  );
}

/**
 * Where a position that has no persisted row goes. Neighbour = the first
 * meta-edge partner in edge order that HAS a row: as target, its source is
 * upstream → one row below it; as source, its target is downstream → one row
 * above it. No neighbour → below the bottom-most row at the minimum x (an
 * empty map → the dagre margin corner). The candidate slides right by one
 * column until its box (+8 px margin) overlaps no persisted box, then snaps
 * to 8. Never runs dagre; never moves anyone else.
 */
export function placeNewPosition(
  id: string,
  metaEdges: readonly GraphEdge[],
  layout: ReadonlyMap<string, XY>,
): XY {
  let candidate: XY | null = null;
  for (const edge of metaEdges) {
    const { source, target } = edge.data;
    if (source === target) continue;
    if (target === id) {
      const upstream = layout.get(source);
      if (upstream !== undefined) {
        candidate = { x: upstream.x, y: upstream.y + ROW_STEP };
        break;
      }
    } else if (source === id) {
      const downstream = layout.get(target);
      if (downstream !== undefined) {
        candidate = { x: downstream.x, y: downstream.y - ROW_STEP };
        break;
      }
    }
  }

  if (candidate === null) {
    let minX = Infinity;
    let maxY = -Infinity;
    for (const [otherId, p] of layout) {
      if (otherId === id) continue;
      minX = Math.min(minX, p.x);
      maxY = Math.max(maxY, p.y);
    }
    candidate = Number.isFinite(minX)
      ? { x: minX, y: maxY + ROW_STEP }
      : { x: SKELETON.marginx + POSITION_W / 2, y: SKELETON.marginy + POSITION_H / 2 };
  }

  const others = [...layout].filter(([otherId]) => otherId !== id).map(([, p]) => p);
  return snap8(slideClear(candidate, others));
}

/**
 * Slide `candidate` right by one skeleton column until its box (+8 px
 * margin) overlaps none of `others`; y never changes, nothing is snapped.
 * Shared by `placeNewPosition` and the Phase 5 skeleton fill of a
 * bootstrap-restored layout (store/helpers.ts `layoutFromResult`).
 */
export function slideClear(candidate: XY, others: readonly XY[]): XY {
  let here: XY = candidate;
  // Bounded: every slide clears at least one box, so `others.length + 1` steps suffice.
  for (let step = 0; step <= others.length; step++) {
    const at = here;
    if (!others.some((p) => overlaps(at, p))) break;
    here = { x: at.x + COL_STEP, y: at.y };
  }
  return here;
}

const byId = (a: { id: string }, b: { id: string }): number =>
  a.id < b.id ? -1 : a.id > b.id ? 1 : 0;

/**
 * Moves an auto-arrange has to animate: ids present in BOTH maps whose
 * position changed by more than 0.5 px on either axis, in id order. Ids only
 * in `next` are new (placed, not moved); ids only in `prev` are gone.
 */
export function planArrange(prev: ReadonlyMap<string, XY>, next: ReadonlyMap<string, XY>): Move[] {
  const moves: Move[] = [];
  for (const [id, to] of next) {
    const from = prev.get(id);
    if (from === undefined) continue;
    if (Math.abs(to.x - from.x) <= 0.5 && Math.abs(to.y - from.y) <= 0.5) continue;
    moves.push({ id, from: { x: from.x, y: from.y }, to: { x: to.x, y: to.y } });
  }
  return moves.sort(byId);
}
