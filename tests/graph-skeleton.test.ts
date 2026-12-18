/**
 * Graph v2 skeleton layout (Phase 1 spec §3.1, §9): golden parity with
 * tests/golden-skeleton.json (generated from the test deck, tests/fixtures/test-deck.json, by
 * scripts/gen-golden-skeleton.ts), input-order independence, DAG sanity,
 * margins, `skeletonInput` (implicit positions + A-game weights) and the
 * < 100 ms budget. Pure module — dagre runs in node, no worker.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { buildGraphView, type GraphView } from '../src/app/screens/graph/graphData';
import {
  POSITION_H,
  POSITION_W,
  SKELETON,
  halfPx,
  layoutSkeleton,
  skeletonInput,
  skeletonPoints,
  type SkeletonInput,
} from '../src/app/screens/graph/layout/skeleton';
import type {
  ConceptRow,
  PositionRow,
  SrsStateRow,
  TechniqueConceptRow,
  TechniqueRow,
} from '../src/shared/types';
import { readTestDeck } from './helpers/testDeck';

const NOW = '2026-07-09T12:00:00.000Z';
const T0 = '2026-01-01T00:00:00.000Z';

interface SeedFile {
  positions: PositionRow[];
  techniques: TechniqueRow[];
  concepts: ConceptRow[];
  technique_concepts: TechniqueConceptRow[];
  srs_state: SrsStateRow[];
}

interface Golden {
  skeleton: typeof SKELETON & { positionW: number; positionH: number };
  input: {
    nodes: { id: string; width: number; height: number }[];
    edges: { source: string; target: string; weight?: number }[];
  };
  result: { ids: string[]; xy: number[]; width: number; height: number };
  positions: Record<string, { x: number; y: number }>;
}

function read(rel: string): string {
  return readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');
}

const golden = JSON.parse(read('./golden-skeleton.json')) as Golden;

function loadSeedView(): GraphView {
  const seed = readTestDeck<SeedFile>();
  return buildGraphView({
    positions: seed.positions,
    techniques: seed.techniques,
    srsRows: seed.srs_state,
    concepts: seed.concepts,
    links: seed.technique_concepts,
    nowIso: NOW,
  });
}

/** Deterministic PRNG (mulberry32) so a failing shuffle is reproducible. */
function shuffled<T>(items: readonly T[], seed: number): T[] {
  let a = seed >>> 0;
  const rand = (): number => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    const tmp = out[i] as T;
    out[i] = out[j] as T;
    out[j] = tmp;
  }
  return out;
}

function position(id: string, name: string, sortOrder: number): PositionRow {
  return {
    id,
    name,
    kind: 'position',
    type: 'guard',
    notes_md: '',
    sort_order: sortOrder,
    created_at: T0,
    updated_at: T0,
    deleted_at: null,
  };
}

function technique(
  id: string,
  positionId: string,
  sortOrder: number,
  overrides: Partial<TechniqueRow> = {},
): TechniqueRow {
  return {
    id,
    position_id: positionId,
    name: id,
    type: 'sweep',
    leads_to: null,
    trigger: null,
    priority: null,
    cue: null,
    gi_only: 0,
    in_gameplan: 1,
    notes_md: '',
    sort_order: sortOrder,
    created_at: T0,
    updated_at: T0,
    deleted_at: null,
    ...overrides,
  };
}

describe('golden parity (tests/golden-skeleton.json)', () => {
  it('the golden was generated with the current constants', () => {
    expect(golden.skeleton).toEqual({ ...SKELETON, positionW: POSITION_W, positionH: POSITION_H });
    expect(golden.result.ids).toHaveLength(13);
    expect(golden.input.edges).toHaveLength(23);
  });

  it('skeletonInput(seed view) is exactly the golden input', () => {
    expect(skeletonInput(loadSeedView())).toEqual(golden.input);
  });

  it('layoutSkeleton(golden input) matches the golden result EXACTLY', () => {
    const result = layoutSkeleton(golden.input);
    expect(result.ids).toEqual(golden.result.ids);
    expect(Array.from(result.xy)).toEqual(golden.result.xy);
    expect(result.width).toBe(golden.result.width);
    expect(result.height).toBe(golden.result.height);
    expect(skeletonPoints(result)).toEqual(new Map(Object.entries(golden.positions)));
  });

  it('ids come out sorted and every centre sits on the 0.5 px grid', () => {
    const result = layoutSkeleton(golden.input);
    expect(result.ids).toEqual([...result.ids].sort());
    for (const v of result.xy) expect(Number.isInteger(v * 2)).toBe(true);
    expect(result.xy).toHaveLength(result.ids.length * 2);
  });

  it('a shuffled input produces the identical layout (insertion-order independence)', () => {
    for (const seed of [1, 2, 3, 42, 1337]) {
      const input: SkeletonInput = {
        nodes: shuffled(golden.input.nodes, seed),
        edges: shuffled(golden.input.edges, seed * 7),
      };
      const result = layoutSkeleton(input);
      expect(result.ids).toEqual(golden.result.ids);
      expect(Array.from(result.xy)).toEqual(golden.result.xy);
    }
  });

  it('runs the seed layout in under 100 ms', () => {
    layoutSkeleton(golden.input); // warm-up (JIT), the budget is for a steady-state run
    // Best of five: vitest runs files in parallel workers, so one wall-clock
    // sample also measures the scheduler (a single run hit 104 ms under a
    // full suite while the layout itself takes ~30 ms). The fastest run is
    // the layout's own cost — a real regression slows every run, this one too.
    let best = Infinity;
    for (let run = 0; run < 5; run++) {
      const started = performance.now();
      layoutSkeleton(golden.input);
      best = Math.min(best, performance.now() - started);
    }
    expect(best).toBeLessThan(100);
  });
});

describe('layoutSkeleton geometry', () => {
  it('on a DAG every edge points down (TB) and ranks are 192 px apart', () => {
    const result = layoutSkeleton({
      nodes: ['a', 'b', 'c'].map((id) => ({ id, width: POSITION_W, height: POSITION_H })),
      edges: [
        { source: 'a', target: 'b' },
        { source: 'b', target: 'c' },
        { source: 'a', target: 'c' },
      ],
    });
    const p = skeletonPoints(result);
    const a = p.get('a');
    const b = p.get('b');
    const c = p.get('c');
    if (a === undefined || b === undefined || c === undefined) throw new Error('missing node');
    expect(a.y).toBeLessThan(b.y);
    expect(b.y).toBeLessThan(c.y);
    expect(b.y - a.y).toBe(POSITION_H + SKELETON.ranksep);
    expect(c.y - b.y).toBe(POSITION_H + SKELETON.ranksep);
  });

  it('tolerates cycles (dagre reverses an edge) without throwing', () => {
    const result = layoutSkeleton({
      nodes: ['a', 'b'].map((id) => ({ id, width: POSITION_W, height: POSITION_H })),
      edges: [
        { source: 'a', target: 'b' },
        { source: 'b', target: 'a' },
      ],
    });
    const p = skeletonPoints(result);
    expect(p.get('a')?.y).not.toBe(p.get('b')?.y);
  });

  it('keeps every box inside the margins and the reported extent', () => {
    const result = layoutSkeleton(golden.input);
    result.ids.forEach((id, i) => {
      const x = result.xy[2 * i] ?? NaN;
      const y = result.xy[2 * i + 1] ?? NaN;
      expect(x - POSITION_W / 2).toBeGreaterThanOrEqual(SKELETON.marginx);
      expect(y - POSITION_H / 2).toBeGreaterThanOrEqual(SKELETON.marginy);
      expect(x + POSITION_W / 2).toBeLessThanOrEqual(result.width - SKELETON.marginx + 0.5);
      expect(y + POSITION_H / 2).toBeLessThanOrEqual(result.height - SKELETON.marginy + 0.5);
      expect(id).toBeTypeOf('string');
    });
  });

  it('boxes never overlap (nodesep / ranksep are respected)', () => {
    const p = [...skeletonPoints(layoutSkeleton(golden.input)).values()];
    for (let i = 0; i < p.length; i++) {
      for (let j = i + 1; j < p.length; j++) {
        const a = p[i];
        const b = p[j];
        if (a === undefined || b === undefined) throw new Error('missing');
        const apart = Math.abs(a.x - b.x) >= POSITION_W || Math.abs(a.y - b.y) >= POSITION_H;
        expect(apart).toBe(true);
      }
    }
  });

  it('drops self-loops, edges to unknown nodes and duplicate node ids', () => {
    const result = layoutSkeleton({
      nodes: [
        { id: 'a', width: POSITION_W, height: POSITION_H },
        { id: 'a', width: 1, height: 1 },
        { id: 'b', width: POSITION_W, height: POSITION_H },
      ],
      edges: [
        { source: 'a', target: 'a' },
        { source: 'a', target: 'ghost' },
        { source: 'a', target: 'b' },
      ],
    });
    expect(result.ids).toEqual(['a', 'b']);
    expect(result.xy).toHaveLength(4);
  });

  it('honours rankdir LR', () => {
    const input: SkeletonInput = {
      nodes: ['a', 'b'].map((id) => ({ id, width: POSITION_W, height: POSITION_H })),
      edges: [{ source: 'a', target: 'b' }],
      rankdir: 'LR',
    };
    const p = skeletonPoints(layoutSkeleton(input));
    expect(p.get('a')?.y).toBe(p.get('b')?.y);
    expect(p.get('a')?.x ?? NaN).toBeLessThan(p.get('b')?.x ?? NaN);
  });

  it('halfPx rounds to the nearest 0.5', () => {
    expect(halfPx(10.24)).toBe(10);
    expect(halfPx(10.26)).toBe(10.5);
    expect(halfPx(10.76)).toBe(11);
    expect(halfPx(-0.3)).toBe(-0.5);
  });
});

describe('skeletonInput', () => {
  it('includes implicit leads_to positions and A-game weights', () => {
    const view = buildGraphView({
      positions: [position('a', 'A', 0), position('b', 'B', 1)],
      techniques: [
        technique('t1', 'a', 0, { leads_to: 'Ghost Position', priority: 1 }),
        technique('t2', 'b', 0, { leads_to: 'a', priority: 2 }),
        technique('t3', 'b', 1, { leads_to: 'a', priority: 3 }),
      ],
      srsRows: [],
      concepts: [],
      links: [],
      nowIso: NOW,
    });
    const input = skeletonInput(view);
    // positionIds follows element order: the implicit node is declared when
    // a's technique first references it, i.e. before b.
    expect(input.nodes).toEqual([
      { id: 'a', width: POSITION_W, height: POSITION_H },
      { id: 'ghost_position', width: POSITION_W, height: POSITION_H },
      { id: 'b', width: POSITION_W, height: POSITION_H },
    ]);
    expect(input.edges).toEqual([
      { source: 'a', target: 'ghost_position', weight: 3 },
      { source: 'b', target: 'a', weight: 1 },
    ]);
    expect(input.rankdir).toBeUndefined();
  });

  it('on the seed, 19 of 23 meta-edges carry an A-game weight', () => {
    const input = skeletonInput(loadSeedView());
    expect(input.edges.filter((e) => e.weight === 3)).toHaveLength(19);
    expect(input.edges.every((e) => e.weight === 3 || e.weight === 1)).toBe(true);
  });
});
