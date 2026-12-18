/**
 * Graph element derivation (SPEC §7, §10) — port of legacy
 * ~/bjj-study-tools/tools/build.py `generate_graph_elements` /
 * `derive_meta_edges`, driven by rows instead of gameplan.yaml.
 *
 * Parity notes:
 * - Element order follows (sort_order, id) — the yaml order equivalent — so
 *   the dagre layout stays deterministic across builds.
 * - Only `kind='position'` positions and `in_gameplan=1` review-card
 *   techniques are graph material: thematic positions and reference pages
 *   (`type = 'reference'`, shared/reviewCard.ts) are notes-only, so no map
 *   node, quick-nav list, quiz, recall or tour ever offers one; tombstoned
 *   rows and techniques of excluded positions are dropped.
 * - `leads_to` targets that match no map position become implicit position
 *   nodes (legacy behavior), typed 'top'. Unlike legacy, a target with a row
 *   always reads that row's name, never the raw `leads_to`: the editor writes
 *   ids there, and a name written there can have changed since.
 * - gi-only techniques get the legacy " · gi" label suffix.
 */
import { sanitizeId } from './ids';
import { isReference } from './reviewCard';
import type { PositionRow, TechniqueRow } from './types';

export interface GraphNode {
  data: {
    id: string;
    label: string;
    kind: 'position' | 'option';
    parent?: string;
    type?: string;
    priority?: number;
    giOnly?: boolean;
    /** Legacy hasNotes flag (used for styling nodes that have content). */
    hasNotes?: boolean;
  };
}

export interface GraphEdge {
  data: {
    id: string;
    source: string;
    target: string;
    kind: 'parent' | 'leads' | 'meta';
    /**
     * Legacy edge priority: the technique's priority, defaulted to 2
     * (`priority or 2`). Chain-player weight = priority === 1 ? 1 : 2.
     * On meta edges this is the min priority among collapsed leads.
     */
    priority?: number;
    /** meta edges: number of collapsed leads. */
    count?: number;
    /** meta edges: min priority among collapsed leads. */
    minPriority?: number;
    /** meta edges: ids of the techniques the edge collapses. */
    via?: string[];
  };
}

export type GraphElement = GraphNode | GraphEdge;

const DEFAULT_POSITION_TYPE = 'guard';
const DEFAULT_OPTION_TYPE = 'transition';
const IMPLICIT_POSITION_TYPE = 'top';

function bySortOrderThenId(
  a: { sort_order: number; id: string },
  b: { sort_order: number; id: string },
): number {
  if (a.sort_order !== b.sort_order) return a.sort_order - b.sort_order;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

export interface GraphInput {
  positions: PositionRow[];
  techniquesByPosition: Map<string, TechniqueRow[]>;
}

/** A position the map draws: live, and a real position (a thematic one is notes-only). */
function isMapPosition(p: Pick<PositionRow, 'deleted_at' | 'kind'>): boolean {
  return p.deleted_at === null && p.kind === 'position';
}

/** A technique the map draws under a map position: live, on the game plan, not a reference page. */
function isMapTechnique(t: Pick<TechniqueRow, 'deleted_at' | 'in_gameplan' | 'type'>): boolean {
  return t.deleted_at === null && t.in_gameplan === 1 && !isReference(t); // a page is notes-only
}

/**
 * Whether the graph shows this technique as a node (the rule `prepare`
 * applies): a `/graph#<id>` link to anything else opens the bare map, so the
 * technique detail shares its own page instead.
 */
export function isOnMap(
  technique: Pick<TechniqueRow, 'deleted_at' | 'in_gameplan' | 'type'>,
  position: Pick<PositionRow, 'deleted_at' | 'kind'>,
): boolean {
  return isMapPosition(position) && isMapTechnique(technique);
}

/**
 * Filter + order rows into graph material — THE single definition of what is
 * on the graph. Exported so screen-level derivations (graphData.buildGraphView)
 * consume the same rules instead of a copy that can drift.
 */
export function prepare(
  positions: readonly PositionRow[],
  techniques: readonly TechniqueRow[],
): GraphInput {
  const livePositions = positions.filter(isMapPosition).sort(bySortOrderThenId);

  const techniquesByPosition = new Map<string, TechniqueRow[]>();
  for (const position of livePositions) techniquesByPosition.set(position.id, []);
  for (const technique of techniques) {
    if (!isMapTechnique(technique)) continue;
    techniquesByPosition.get(technique.position_id)?.push(technique);
  }
  for (const list of techniquesByPosition.values()) list.sort(bySortOrderThenId);

  return { positions: livePositions, techniquesByPosition };
}

/**
 * A map position's node. One builder for both ways in, the position's own turn
 * in the list and a technique that leads there first, so they cannot differ.
 */
function positionNode(position: PositionRow): GraphNode {
  return {
    data: {
      id: position.id,
      label: position.name,
      kind: 'position',
      type: position.type ?? DEFAULT_POSITION_TYPE,
      hasNotes: position.notes_md !== '',
    },
  };
}

export function buildElements(
  positions: readonly PositionRow[],
  techniques: readonly TechniqueRow[],
): GraphElement[] {
  const input = prepare(positions, techniques);
  const nodes: GraphNode[] = [];
  const edges: GraphEdge[] = [];
  const defined = new Set<string>();

  // Every row, so a place kept off the map (deleted, notes-only) has its name.
  const rows = new Map(positions.map((position) => [position.id, position] as const));

  for (const position of input.positions) {
    if (!defined.has(position.id)) {
      nodes.push(positionNode(position));
      defined.add(position.id);
    }

    for (const technique of input.techniquesByPosition.get(position.id) ?? []) {
      const giOnly = technique.gi_only === 1;
      if (!defined.has(technique.id)) {
        nodes.push({
          data: {
            id: technique.id,
            label: giOnly ? `${technique.name} · gi` : technique.name,
            kind: 'option',
            parent: position.id,
            type: technique.type ?? DEFAULT_OPTION_TYPE,
            priority: technique.priority ?? undefined,
            giOnly,
            hasNotes: technique.notes_md !== '',
          },
        });
        defined.add(technique.id);
      }

      edges.push({
        data: {
          id: `pe_${position.id}__${technique.id}`,
          source: position.id,
          target: technique.id,
          kind: 'parent',
          priority: technique.priority ?? 2,
        },
      });

      if (technique.leads_to !== null && technique.leads_to !== '') {
        // leads_to may hold a position id or a raw name; sanitizeId is
        // idempotent on ids, so normalizing is always safe (legacy parity).
        const targetId = sanitizeId(technique.leads_to);
        if (!defined.has(targetId)) {
          const target = rows.get(targetId);
          nodes.push(
            target !== undefined && isMapPosition(target)
              ? positionNode(target) // reached before its own turn
              : {
                  // Implicit position: referenced by leads_to, not on the map.
                  data: {
                    id: targetId,
                    label: target?.name ?? technique.leads_to,
                    kind: 'position',
                    type: IMPLICIT_POSITION_TYPE,
                    hasNotes: false,
                  },
                },
          );
          defined.add(targetId);
        }
        edges.push({
          data: {
            id: `le_${technique.id}__${targetId}`,
            source: technique.id,
            target: targetId,
            kind: 'leads',
            priority: technique.priority ?? 2,
          },
        });
      }
    }
  }

  return [...nodes, ...edges];
}

/**
 * Collapsed position→position edges from techniques' leads_to — port of
 * legacy `derive_meta_edges`: deduplicated on (source, target), keeping the
 * collapsed technique ids in `via`, a `count`, and the best (min) priority so
 * A-game routes stay emphasized on the collapsed skeleton.
 */
export function deriveMetaEdges(
  positions: readonly PositionRow[],
  techniques: readonly TechniqueRow[],
): GraphEdge[] {
  const input = prepare(positions, techniques);
  const meta = new Map<string, GraphEdge>();

  for (const position of input.positions) {
    for (const technique of input.techniquesByPosition.get(position.id) ?? []) {
      if (technique.leads_to === null || technique.leads_to === '') continue;
      const targetId = sanitizeId(technique.leads_to);
      // Legacy: `option.get("priority") or 2` — null/0 both fall back to 2.
      const priority =
        technique.priority !== null && technique.priority !== 0 ? technique.priority : 2;
      const key = `${position.id}\u0000${targetId}`;
      const existing = meta.get(key);
      if (existing !== undefined) {
        existing.data.via?.push(technique.id);
        existing.data.count = (existing.data.count ?? 0) + 1;
        const min = Math.min(existing.data.minPriority ?? priority, priority);
        existing.data.minPriority = min;
        existing.data.priority = min;
      } else {
        meta.set(key, {
          data: {
            id: `me_${position.id}__${targetId}`,
            source: position.id,
            target: targetId,
            kind: 'meta',
            priority,
            count: 1,
            minPriority: priority,
            via: [technique.id],
          },
        });
      }
    }
  }

  return [...meta.values()];
}

interface AdjacencyEntry {
  target: string;
  weight: number;
}

/**
 * Chain-player route (SPEC §7): Dijkstra over the directed non-meta edges
 * (parent + leads — a position→position hop always passes through a
 * technique node), weight = priority === 1 ? 1 : 2, meta edges EXCLUDED —
 * mirrors the legacy CLI's `aStar` call in `_js_path_player`.
 *
 * Returns the technique-node ids along the route in order (the chain steps),
 * `[]` when from === to, or null when either endpoint is missing or no route
 * exists.
 */
export function findChain(
  fromPositionId: string,
  toPositionId: string,
  elements: readonly GraphElement[],
): string[] | null {
  const nodeKinds = new Map<string, 'position' | 'option'>();
  const adjacency = new Map<string, AdjacencyEntry[]>();

  for (const element of elements) {
    const data = element.data;
    if ('source' in data) {
      if (data.kind === 'meta') continue;
      const weight = data.priority === 1 ? 1 : 2;
      const list = adjacency.get(data.source);
      if (list !== undefined) list.push({ target: data.target, weight });
      else adjacency.set(data.source, [{ target: data.target, weight }]);
    } else {
      nodeKinds.set(data.id, data.kind);
    }
  }

  if (!nodeKinds.has(fromPositionId) || !nodeKinds.has(toPositionId)) return null;
  if (fromPositionId === toPositionId) return [];

  const dist = new Map<string, number>([[fromPositionId, 0]]);
  const prev = new Map<string, string>();
  const visited = new Set<string>();

  for (;;) {
    let current: string | null = null;
    let best = Infinity;
    for (const [node, d] of dist) {
      if (!visited.has(node) && d < best) {
        best = d;
        current = node;
      }
    }
    if (current === null) return null; // frontier exhausted — unreachable
    if (current === toPositionId) break;
    visited.add(current);

    for (const edge of adjacency.get(current) ?? []) {
      const candidate = best + edge.weight;
      const known = dist.get(edge.target);
      if (known === undefined || candidate < known) {
        dist.set(edge.target, candidate);
        prev.set(edge.target, current);
      }
    }
  }

  const path: string[] = [];
  let cursor: string | undefined = toPositionId;
  while (cursor !== undefined && cursor !== fromPositionId) {
    path.unshift(cursor);
    cursor = prev.get(cursor);
  }

  return path.filter((id) => nodeKinds.get(id) === 'option');
}
