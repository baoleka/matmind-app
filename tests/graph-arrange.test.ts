/**
 * New-position placement and arrange planning (Phase 1 spec §3.3): upstream /
 * downstream / no-neighbour placement, sliding right on overlap (with the
 * 8 px margin), snapping, `planArrange` (moved ids only, id order), `snap8`.
 */
import { describe, expect, it } from 'vitest';
import type { XY } from '../src/app/screens/graph/geometry';
import {
  PLACE_MARGIN_PX,
  placeNewPosition,
  planArrange,
  snap8,
} from '../src/app/screens/graph/layout/arrange';
import { POSITION_H, POSITION_W, SKELETON } from '../src/app/screens/graph/layout/skeleton';
import type { GraphEdge } from '../src/shared/graph';

const ROW = POSITION_H + SKELETON.ranksep; // 192
const COL = POSITION_W + SKELETON.nodesep; // 176

function meta(source: string, target: string): GraphEdge {
  return { data: { id: `me_${source}__${target}`, source, target, kind: 'meta' } };
}

const layoutOf = (entries: Record<string, XY>): Map<string, XY> => new Map(Object.entries(entries));

describe('snap8', () => {
  it('rounds both axes to the 8 px grid', () => {
    expect(snap8({ x: 13, y: 3 })).toEqual({ x: 16, y: 0 });
    expect(snap8({ x: 100, y: 292 })).toEqual({ x: 104, y: 296 });
    expect(snap8({ x: -13, y: -5 })).toEqual({ x: -16, y: -8 });
    expect(snap8({ x: 104, y: 232 })).toEqual({ x: 104, y: 232 });
  });
});

describe('placeNewPosition', () => {
  it('as a meta-edge target: one row below its upstream source', () => {
    const layout = layoutOf({ a: { x: 104, y: 40 } });
    expect(placeNewPosition('n', [meta('a', 'n')], layout)).toEqual({ x: 104, y: 40 + ROW });
  });

  it('as a meta-edge source: one row above its downstream target', () => {
    const layout = layoutOf({ b: { x: 104, y: 232 } });
    expect(placeNewPosition('n', [meta('n', 'b')], layout)).toEqual({ x: 104, y: 232 - ROW });
  });

  it('takes the FIRST partner in edge order, whichever role', () => {
    const layout = layoutOf({ a: { x: 104, y: 40 }, b: { x: 496, y: 616 } });
    expect(placeNewPosition('n', [meta('n', 'b'), meta('a', 'n')], layout)).toEqual({
      x: 496,
      y: 616 - ROW,
    });
    expect(placeNewPosition('n', [meta('a', 'n'), meta('n', 'b')], layout)).toEqual({
      x: 104,
      y: 40 + ROW,
    });
  });

  it('skips partners without a row and self-loops', () => {
    const layout = layoutOf({ a: { x: 104, y: 40 } });
    const edges = [meta('n', 'n'), meta('ghost', 'n'), meta('n', 'ghost2'), meta('a', 'n')];
    expect(placeNewPosition('n', edges, layout)).toEqual({ x: 104, y: 40 + ROW });
  });

  it('no neighbour: below the bottom-most row at the minimum x', () => {
    const layout = layoutOf({
      a: { x: 280, y: 40 },
      b: { x: 104, y: 40 },
      c: { x: 456, y: 232 },
    });
    expect(placeNewPosition('n', [], layout)).toEqual({ x: 104, y: 232 + ROW });
    // an unrelated edge set counts as "no neighbour" too
    expect(placeNewPosition('n', [meta('a', 'b')], layout)).toEqual({ x: 104, y: 232 + ROW });
  });

  it('empty map: the dagre margin corner, snapped', () => {
    const corner = snap8({
      x: SKELETON.marginx + POSITION_W / 2,
      y: SKELETON.marginy + POSITION_H / 2,
    });
    expect(placeNewPosition('n', [], new Map())).toEqual(corner);
    expect(corner).toEqual({ x: 80, y: 48 });
  });

  it('slides right by one column while the candidate box overlaps a persisted box', () => {
    const layout = layoutOf({
      a: { x: 104, y: 40 },
      b: { x: 104, y: 232 },
      c: { x: 104 + COL, y: 232 },
    });
    expect(placeNewPosition('n', [meta('a', 'n')], layout)).toEqual({
      x: 104 + 2 * COL,
      y: 232,
    });
  });

  it('overlap includes the 8 px margin (strict)', () => {
    const touching = layoutOf({
      a: { x: 104, y: 40 },
      b: { x: 104 + POSITION_W + PLACE_MARGIN_PX - 1, y: 232 },
    });
    // one column right (280) is still within 128 px of b at 231 → two slides
    expect(placeNewPosition('n', [meta('a', 'n')], touching)).toEqual({
      x: 104 + 2 * COL,
      y: 232,
    });
    const clear = layoutOf({
      a: { x: 104, y: 40 },
      b: { x: 104 + POSITION_W + PLACE_MARGIN_PX, y: 232 },
    });
    expect(placeNewPosition('n', [meta('a', 'n')], clear)).toEqual({ x: 104, y: 232 });
  });

  it('ignores a stale row of the id itself and snaps the result to 8', () => {
    const layout = layoutOf({ a: { x: 100, y: 40 }, n: { x: 100, y: 232 } });
    expect(placeNewPosition('n', [meta('a', 'n')], layout)).toEqual({ x: 104, y: 232 });
  });
});

describe('planArrange', () => {
  it('lists only ids in both maps that moved more than 0.5 px, in id order', () => {
    const prev = layoutOf({ c: { x: 5, y: 5 }, a: { x: 0, y: 0 }, b: { x: 10, y: 10 } });
    const next = layoutOf({
      b: { x: 10, y: 10.4 },
      c: { x: 9, y: 5 },
      a: { x: 0, y: 1 },
      d: { x: 1, y: 1 },
    });
    expect(planArrange(prev, next)).toEqual([
      { id: 'a', from: { x: 0, y: 0 }, to: { x: 0, y: 1 } },
      { id: 'c', from: { x: 5, y: 5 }, to: { x: 9, y: 5 } },
    ]);
  });

  it('returns [] when nothing moved and copies points (no aliasing)', () => {
    const prev = layoutOf({ a: { x: 0, y: 0 } });
    expect(planArrange(prev, layoutOf({ a: { x: 0.5, y: -0.5 } }))).toEqual([]);
    const to = { x: 3, y: 3 };
    const [move] = planArrange(prev, layoutOf({ a: to }));
    expect(move?.to).toEqual(to);
    expect(move?.to).not.toBe(to);
  });
});
