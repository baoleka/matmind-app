/**
 * The perf harness's synthetic graph (Phase 5 spec §2.2, P5-T3):
 * `scripts/perf/synthetic.mjs` is pinned here against the real row schemas,
 * `buildGraphView` and `srsStatus`, so the 300-node fixture `npm run
 * graph:perf` measures cannot drift from what the app actually renders.
 */
import { describe, expect, it } from 'vitest';
import {
  PERF_SEARCH_TERM,
  buildSyntheticGraph,
  type SyntheticGraph,
} from '../scripts/perf/synthetic.mjs';
import { buildGraphView } from '../src/app/screens/graph/graphData';
import { foundIds, mapDeck } from '../src/app/screens/graph/MapSearch';
import { searchDeck } from '../src/app/search/searchModel';
import {
  positionMutationRowSchema,
  srsStateRowSchema,
  techniqueMutationRowSchema,
} from '../src/shared/schemas';
import { retrievability, srsStatus } from '../src/shared/srs';
import type { SrsStatus } from '../src/shared/types';

const NOW = '2026-09-27T12:00:00.000Z';
const graph: SyntheticGraph = buildSyntheticGraph({ now: NOW });
const view = buildGraphView({
  positions: graph.positions,
  techniques: graph.techniques,
  srsRows: graph.srs_state,
  concepts: [],
  links: [],
  nowIso: NOW,
});

/** The position → position skeleton the dagre layout ranks (meta-edges). */
function skeleton(): { out: Map<string, Set<string>>; into: Map<string, Set<string>> } {
  const out = new Map<string, Set<string>>();
  const into = new Map<string, Set<string>>();
  for (const id of view.positionIds) {
    out.set(id, new Set());
    into.set(id, new Set());
  }
  for (const edge of view.metaEdges) {
    out.get(edge.data.source)?.add(edge.data.target);
    into.get(edge.data.target)?.add(edge.data.source);
  }
  return { out, into };
}

describe('scripts/perf/synthetic.mjs (Phase 5 spec §2.2)', () => {
  it('pins 40 positions, 260 techniques (7 / 6 alternately) and 300 graph nodes', () => {
    expect(graph.positions).toHaveLength(40);
    expect(graph.techniques).toHaveLength(260);
    expect(graph.srs_state).toHaveLength(260);
    expect(graph.positions.map((p) => p.id)).toEqual(
      Array.from({ length: 40 }, (_, i) => `perf_pos_${String(i).padStart(2, '0')}`),
    );
    const perPosition = graph.positions.map(
      (p) => graph.techniques.filter((t) => t.position_id === p.id).length,
    );
    expect(perPosition).toEqual(Array.from({ length: 40 }, (_, i) => (i % 2 === 0 ? 7 : 6)));
    // Every leads_to names a real position: no implicit node joins the map.
    expect(view.nodes.size).toBe(300);
    expect(view.positionIds).toHaveLength(40);
  });

  it('every row has the real row shape, a perf_ id and no duplicate key', () => {
    const srsLocalRow = srsStateRowSchema.omit({ updated_seq: true }).strict();
    for (const row of graph.positions) positionMutationRowSchema.strict().parse(row);
    for (const row of graph.techniques) techniqueMutationRowSchema.strict().parse(row);
    for (const row of graph.srs_state) srsLocalRow.parse(row);
    const ids = [...graph.positions.map((p) => p.id), ...graph.techniques.map((t) => t.id)];
    expect(ids.every((id) => id.startsWith('perf_'))).toBe(true);
    expect(new Set(ids).size).toBe(ids.length);
    expect(graph.srs_state.map((s) => s.technique_id)).toEqual(graph.techniques.map((t) => t.id));
    expect(graph.techniques.every((t) => t.in_gameplan === 1 && t.deleted_at === null)).toBe(true);
  });

  it('spreads srs_state over all five srsStatus buckets, with a spread of last_review', () => {
    const counts = new Map<SrsStatus, number>();
    for (const row of graph.srs_state) {
      const status = srsStatus(row, NOW);
      counts.set(status, (counts.get(status) ?? 0) + 1);
    }
    expect(Object.fromEntries(counts)).toEqual({
      new: 52,
      due: 52,
      learning: 52,
      reviewing: 52,
      mastered: 52,
    });
    // Enough due cards to exercise the due-pulse cap (≤ 3 pulsing at once).
    expect(counts.get('due')).toBeGreaterThan(3);
    const reviewed = graph.srs_state.filter((row) => row.last_review !== null);
    expect(reviewed.every((row) => (row.last_review ?? '') <= NOW)).toBe(true);
    const faded = new Set(reviewed.map((row) => retrievability(row, NOW).toFixed(2)));
    expect(faded.size).toBeGreaterThan(20);
  });

  it('leads_to on 40 %: 104 meta-edges, 364 edges; priority 1 on 25 %, gi_only on 15 %', () => {
    const leads = graph.techniques.filter((t) => t.leads_to !== null);
    expect(leads).toHaveLength(104);
    const names = new Set(graph.positions.map((p) => p.name));
    expect(leads.every((t) => names.has(t.leads_to ?? ''))).toBe(true);
    expect(view.metaEdges).toHaveLength(104);
    const edges = view.elements.filter((element) => 'source' in element.data);
    expect(edges).toHaveLength(260 + 104);
    expect(graph.techniques.filter((t) => t.priority === 1)).toHaveLength(65);
    expect(graph.techniques.filter((t) => t.gi_only === 1)).toHaveLength(39);
    expect(new Set(graph.techniques.map((t) => t.type))).toEqual(
      new Set(['sweep', 'pass', 'submission', 'transition', 'escape', 'takedown', 'other']),
    );
  });

  it('the skeleton is one connected DAG of 8 layers with one sink and hubs of degree ≥ 5', () => {
    const { out, into } = skeleton();
    // Kahn's topological sort: every node drains ⇔ no cycle; depth = layers.
    const indegree = new Map([...into].map(([id, set]) => [id, set.size]));
    const depth = new Map<string, number>();
    const queue = [...indegree].filter(([, n]) => n === 0).map(([id]) => id);
    for (const id of queue) depth.set(id, 1);
    for (let i = 0; i < queue.length; i++) {
      const id = queue[i] ?? '';
      for (const next of out.get(id) ?? []) {
        depth.set(next, Math.max(depth.get(next) ?? 0, (depth.get(id) ?? 0) + 1));
        const left = (indegree.get(next) ?? 0) - 1;
        indegree.set(next, left);
        if (left === 0) queue.push(next);
      }
    }
    expect(queue).toHaveLength(40);
    expect(Math.max(...depth.values())).toBe(8);
    expect([...out].filter(([, set]) => set.size === 0).map(([id]) => id)).toEqual(['perf_pos_39']);
    expect([...out.values()].some((set) => set.size >= 5)).toBe(true);
    expect([...into.values()].some((set) => set.size >= 5)).toBe(true);
    // Weakly connected: a walk over both directions reaches every position.
    const seen = new Set(['perf_pos_00']);
    const walk = ['perf_pos_00'];
    while (walk.length > 0) {
      const id = walk.pop() ?? '';
      for (const next of [...(out.get(id) ?? []), ...(into.get(id) ?? [])]) {
        if (!seen.has(next)) {
          seen.add(next);
          walk.push(next);
        }
      }
    }
    expect(seen.size).toBe(40);
  });

  it(`the S6 search term "${PERF_SEARCH_TERM}" matches exactly 80 nodes`, () => {
    const { positions, techniques } = graph;
    const { index, tagged } = mapDeck({ positions, techniques, concepts: [], links: [] });
    const results = searchDeck(index, PERF_SEARCH_TERM, ['technique', 'position', 'concept']);
    const found = foundIds(results, tagged);
    expect(found.size).toBe(80);
    for (const id of found) expect(view.nodes.has(id), id).toBe(true);
  });

  it('is deterministic: two calls give identical rows, another seed another graph', () => {
    expect(buildSyntheticGraph({ now: NOW })).toEqual(buildSyntheticGraph({ now: NOW }));
    expect(buildSyntheticGraph()).toEqual(buildSyntheticGraph());
    const other = buildSyntheticGraph({ now: NOW, seed: 2 });
    expect(other.techniques.map((t) => t.leads_to)).not.toEqual(
      graph.techniques.map((t) => t.leads_to),
    );
  });
});
