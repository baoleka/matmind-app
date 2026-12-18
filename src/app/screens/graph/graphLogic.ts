/**
 * [F6a] Pure interaction logic for the graph screen (SPEC §7) — ported from
 * the legacy `_js_graph` / `_js_quick_nav` / `_js_search_filter` / `_js_modes`
 * in ~/bjj-study-tools/tools/build.py. No DOM, no React Flow — unit
 * testable under node.
 */
import { findChain, type GraphElement } from '../../../shared/graph';
import { worstSrsStatus } from '../../../shared/srs';
import type { SrsStatus } from '../../../shared/types';
import { safeDecodeId } from '../../nav';
import type { ConceptEntry, GraphNodeInfo } from './graphData';

// ─── SRS severity aggregation (shared worst-child rule, srs.ts) ──────────────

/** Position id → worst child SRS status (heat mode + due glow aggregation). */
export function positionAggregates(
  nodes: ReadonlyMap<string, GraphNodeInfo>,
): Map<string, SrsStatus> {
  const byPosition = new Map<string, SrsStatus[]>();
  for (const node of nodes.values()) {
    if (node.kind !== 'option' || node.parent === null || node.srs === null) continue;
    const list = byPosition.get(node.parent);
    if (list !== undefined) list.push(node.srs.status);
    else byPosition.set(node.parent, [node.srs.status]);
  }
  const aggregates = new Map<string, SrsStatus>();
  for (const [positionId, statuses] of byPosition) {
    const worst = worstSrsStatus(statuses);
    if (worst !== null) aggregates.set(positionId, worst);
  }
  return aggregates;
}

// ─── Filters (legacy _js_search_filter) ──────────────────────────────────────

/** Legacy type-chip filter: exact node type match. */
export function typeMatchIds(type: string, nodes: ReadonlyMap<string, GraphNodeInfo>): Set<string> {
  const matches = new Set<string>();
  for (const node of nodes.values()) if (node.type === type) matches.add(node.id);
  return matches;
}

/**
 * Concept overlay (phase 2 spec §3.13, owner decision O2): the UNION of the
 * selected concepts' tagged technique ids — a technique matches when ANY
 * selected concept tags it, so adding a concept widens the term. Unknown ids
 * contribute nothing; `[]` matches nothing (callers treat it as inactive).
 */
export function conceptMatchIds(
  conceptIds: readonly string[],
  concepts: readonly ConceptEntry[],
): Set<string> {
  const matches = new Set<string>();
  for (const concept of concepts) {
    if (!conceptIds.includes(concept.id)) continue;
    for (const id of concept.nodes) matches.add(id);
  }
  return matches;
}

/**
 * The canonical concept selection: blanks dropped, de-duplicated and sorted
 * by UTF-16 code unit (the default `sort()` order — never `localeCompare`:
 * the order feeds the URL, which must not depend on the device's locale).
 * The reducer stores ONLY this form, so `?concept=` and the dim set are
 * deterministic.
 */
export function normalizeConceptIds(ids: readonly string[]): string[] {
  return [...new Set(ids.filter((id) => id !== ''))].sort();
}

/** Element-wise equality of two concept selections (order-sensitive: compare normalised lists). */
export function sameConceptIds(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((id, i) => id === b[i]);
}

/** The three toolbar filter selections — the screen's source of truth. */
export interface GraphFilterState {
  /** The search field's words. What they find is `GraphUi.found` (MapSearch.tsx). */
  search: string;
  /**
   * Selected concept ids, normalised (`normalizeConceptIds`: sorted, unique,
   * no blanks); `[]` = inactive. Multi-select since phase 2 P2-T8.
   */
  conceptIds: readonly string[];
  /** Type-chip value; null = inactive. */
  type: string | null;
}

/** The filters as the dim channel reads them: what the search found instead of its words. */
export interface AppliedFilters extends Pick<GraphFilterState, 'conceptIds' | 'type'> {
  found: ReadonlySet<string> | null;
}

/**
 * Compose the three filters into THE one match set for the single 'dimmed'
 * channel: the intersection of every ACTIVE filter's matches (search ∩
 * concept-union ∩ type), or null when none is active (no dim at all).
 * Individual filters must never write the dim channel directly — each used
 * to clobber the others' state (and the ?concept= deep link) whenever it
 * applied its own set. Several concepts form ONE term (their union), so a
 * second concept widens what stays lit and never narrows it.
 */
export function composedMatchIds(
  filters: AppliedFilters,
  nodes: ReadonlyMap<string, GraphNodeInfo>,
  concepts: readonly ConceptEntry[],
): ReadonlySet<string> | null {
  const active: ReadonlySet<string>[] = [];
  if (filters.found !== null) active.push(filters.found);
  if (filters.conceptIds.length > 0) active.push(conceptMatchIds(filters.conceptIds, concepts));
  if (filters.type !== null) active.push(typeMatchIds(filters.type, nodes));
  let result: ReadonlySet<string> | null = null;
  for (const set of active) {
    // (id: string) annotation: contextual inference here trips TS circularity
    // (the loop-carried `result` type depends on this very expression).
    result = result === null ? set : new Set([...result].filter((id: string) => set.has(id)));
  }
  return result;
}

/**
 * Technique (option) ids present on the graph — the domain the technique
 * sheet's sibling-swipe ring is allowed to navigate. Non-gameplan siblings
 * are absent here; passing this to the sheet keeps the swipe from landing
 * on ids the graph cannot select.
 */
export function visibleTechniqueIds(nodes: ReadonlyMap<string, GraphNodeInfo>): Set<string> {
  const ids = new Set<string>();
  for (const node of nodes.values()) if (node.kind === 'option') ids.add(node.id);
  return ids;
}

/**
 * Parents that must expand so every match is visible (legacy
 * expandForMatches). Returns the position ids to remove from collapsedSet.
 */
export function parentsToExpand(
  matchIds: ReadonlySet<string>,
  nodes: ReadonlyMap<string, GraphNodeInfo>,
  collapsed: ReadonlySet<string>,
): string[] {
  const parents = new Set<string>();
  for (const id of matchIds) {
    const parent = nodes.get(id)?.parent;
    if (parent !== null && parent !== undefined && collapsed.has(parent)) parents.add(parent);
  }
  return [...parents];
}

/**
 * The lists' tabs (learn/lists.ts; `gaps` and `tonight` have their own pure
 * models, Phase 2 spec §3.11). Here because the store holds the open one.
 */
export type QuickNavMode = 'due' | 'weak' | 'new' | 'agame' | 'nogi' | 'all' | 'gaps' | 'tonight';

// ─── Chain player (legacy _js_modes, shared findChain §10) ───────────────────

export interface ChainStep {
  /** Position the step starts from (the technique's parent). */
  pos: string | null;
  /** Technique node id. */
  tech: string;
  /** Position the technique leads to (null on a dead end). */
  next: string | null;
}

export type ChainRouteResult =
  { kind: 'ok'; steps: ChainStep[] } | { kind: 'no-route' } | { kind: 'adjacent' };

/**
 * Route start → target over the shared findChain (Dijkstra, priority-1
 * weight 1 else 2, meta edges excluded), then one step per technique with
 * its from-position and leads-to target (legacy startChain step building).
 */
export function buildChainRoute(
  startId: string,
  targetId: string,
  elements: readonly GraphElement[],
  nodes: ReadonlyMap<string, GraphNodeInfo>,
): ChainRouteResult {
  const techIds = findChain(startId, targetId, elements);
  if (techIds === null) return { kind: 'no-route' };
  if (techIds.length === 0) return { kind: 'adjacent' };
  const steps: ChainStep[] = techIds.map((tech, i) => {
    const info = nodes.get(tech);
    const nextTech = techIds[i + 1];
    const nextViaLeads = info?.children[0];
    const next =
      nextViaLeads ?? (nextTech !== undefined ? (nodes.get(nextTech)?.parent ?? null) : targetId);
    return { pos: info?.parent ?? null, tech, next };
  });
  return { kind: 'ok', steps };
}

export interface ChainHighlight {
  nodeIds: string[];
  edgeIds: string[];
}

/**
 * Element ids to highlight for a route: every position/technique on the
 * path plus the parent (`pe_`) and leads (`le_`) edges between them — the
 * same deterministic edge ids the shared builder assigns.
 */
export function chainHighlight(startId: string, steps: readonly ChainStep[]): ChainHighlight {
  const nodeIds = new Set<string>([startId]);
  const edgeIds = new Set<string>();
  for (const step of steps) {
    if (step.pos !== null) {
      nodeIds.add(step.pos);
      edgeIds.add(`pe_${step.pos}__${step.tech}`);
    }
    nodeIds.add(step.tech);
    if (step.next !== null) {
      nodeIds.add(step.next);
      edgeIds.add(`le_${step.tech}__${step.next}`);
    }
  }
  return { nodeIds: [...nodeIds], edgeIds: [...edgeIds] };
}

// ─── Deep links (legacy _js_deep_links) ──────────────────────────────────────

/** Raw node id from a location.hash value ('' when none) — nav.ts decoding. */
export function idFromHash(hash: string): string {
  return safeDecodeId(hash.startsWith('#') ? hash.slice(1) : hash);
}
