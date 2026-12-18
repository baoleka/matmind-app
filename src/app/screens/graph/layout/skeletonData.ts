/**
 * The position skeleton's data contract (Phase 1 spec §3.1): the dagre
 * options, the fixed position box, the input / result shapes, and the two
 * pure adapters around a layout run (`skeletonInput` builds the request from
 * a view, `skeletonPoints` reads a result back).
 *
 * Split from skeleton.ts so that the MAIN thread never imports dagre: the
 * reducer, the drawn map and the arrange planner need only this module, while
 * `layoutSkeleton` (dagre) runs in the worker (skeleton.worker.ts) and, when
 * the worker cannot start, in a lazily imported chunk (effects.ts). A static
 * import of skeleton.ts from main-thread code would put @dagrejs back on the
 * graph screen's critical path. skeleton.ts re-exports everything here, so
 * tests and scripts keep importing from one place.
 */
import type { XY } from '../geometry';
import type { GraphView } from '../graphData';

/**
 * dagre options. nodesep 56 / ranksep 136 (spec C5): the rows are 192 px
 * apart, centre to centre. They date from the map before the metro one, and
 * stay as they are: the arrangements saved on the devices were made with them,
 * and what an open strip needs is made when the map is drawn (drawn.ts).
 */
export const SKELETON = {
  rankdir: 'TB',
  ranker: 'network-simplex',
  nodesep: 56,
  ranksep: 136,
  edgesep: 24,
  marginx: 16,
  marginy: 16,
} as const;

/** Position node box (flowTypes SIZES.position, duplicated here so layout stays React-free). */
export const POSITION_W = 120;
export const POSITION_H = 56;

export interface SkeletonInput {
  nodes: ReadonlyArray<{ id: string; width: number; height: number }>;
  /** Directed; `weight` biases dagre to keep the edge short and straight (A-game = 3). */
  edges: ReadonlyArray<{ source: string; target: string; weight?: number }>;
  rankdir?: 'TB' | 'LR';
}

export interface SkeletonResult {
  /** Node ids sorted ascending (code-unit order) — the same order as `xy`. */
  ids: string[];
  /** CENTRES, packed `[x0, y0, x1, y1, …]`, rounded to 0.5 px. */
  xy: Float32Array<ArrayBuffer>;
  /** Overall layout extent reported by dagre (includes the margins). */
  width: number;
  height: number;
}

/** Round to the nearest 0.5 px — exactly representable in Float32. */
export function halfPx(v: number): number {
  return Math.round(v * 2) / 2;
}

/**
 * Skeleton input for a view: every position id (including implicit
 * `leads_to` targets — buildElements declares them as positions) at the fixed
 * 120×56 box, one edge per meta-edge, weight 3 when an A-game (priority 1)
 * technique is among the collapsed leads, else 1.
 */
export function skeletonInput(view: GraphView): SkeletonInput {
  return {
    nodes: view.positionIds.map((id) => ({ id, width: POSITION_W, height: POSITION_H })),
    edges: view.metaEdges.map((edge) => ({
      source: edge.data.source,
      target: edge.data.target,
      weight: edge.data.minPriority === 1 ? 3 : 1,
    })),
  };
}

/** `id → centre` view of a result (what the reducer stores and `planArrange` diffs). */
export function skeletonPoints(result: SkeletonResult): Map<string, XY> {
  const points = new Map<string, XY>();
  result.ids.forEach((id, i) => {
    points.set(id, { x: result.xy[2 * i] ?? 0, y: result.xy[2 * i + 1] ?? 0 });
  });
  return points;
}
