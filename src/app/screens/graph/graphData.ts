/**
 * [F6a] Graph view model — pure derivation from Dexie rows (SPEC §7).
 *
 * The legacy viewer worked off a baked-in NOTES_DATA map; here the same shape
 * is derived live: node info (parent/children/siblings/trigger/cue/priority/
 * gi/notes/SRS), the concept registry with per-concept node lists, and the
 * graph elements from the shared builders (graph.ts). Pure and
 * deterministic given `nowIso` so it is unit-testable under node.
 */
import {
  buildElements,
  deriveMetaEdges,
  prepare,
  type GraphEdge,
  type GraphElement,
  type GraphInput,
} from '../../../shared/graph';
import { sanitizeId } from '../../../shared/ids';
import { srsStatus } from '../../../shared/srs';
import { pickSuggestion } from '../today/suggestion';
import type {
  ConceptRow,
  MediaRow,
  PositionRow,
  SrsStateRow,
  SrsStatus,
  TechniqueConceptRow,
  TechniqueRow,
  WeeklyThemeRow,
} from '../../../shared/types';

export interface NodeSrsInfo {
  status: SrsStatus;
  easeFactor: number;
  intervalDays: number;
  /** ISO timestamp of the next review; null when no srs row exists yet. */
  nextReview: string | null;
  /** next_review <= now (missing row counts as due — repo semantics, §3). */
  dueToday: boolean;
  /**
   * ISO timestamp of the last advancing review; null when never reviewed (or
   * no srs row). Feeds `retrievability` (graph v2 opacity channel) without a
   * second srs_state lookup.
   */
  lastReview: string | null;
  /**
   * SM-2 repetitions (0 = never successfully reviewed, or reset by a q < 3
   * grade; 0 when no srs row exists). `masteryLevel` (fill) reads it
   * instead of inferring reps from `status` (Phase 1 spec §4.2, Phase 2
   * spec §1.2).
   */
  repetitions: number;
}

export interface GraphNodeInfo {
  id: string;
  name: string;
  kind: 'position' | 'option';
  type: string;
  /** Parent position id for techniques; null for positions. */
  parent: string | null;
  /** Positions: option ids. Techniques: leads_to target id (0..1). */
  children: string[];
  /** Other option ids under the same position (techniques only). */
  siblings: string[];
  trigger: string | null;
  priority: number | null;
  cue: string | null;
  giOnly: boolean;
  notes: string;
  /** Techniques only; positions carry null (aggregate computed separately). */
  srs: NodeSrsInfo | null;
  /**
   * Names of tagged (link-derived) concepts for search. Deliberate deviation
   * from legacy: build.py also injected the 5 UNIVERSAL concept names into
   * every node, so searching e.g. "posture" matched the entire graph — pure
   * noise. Universals still surface on every technique's Why tab
   * (TechniqueDetail merges them); search stays specific on purpose.
   */
  conceptNames: string[];
  /** At least one live video attached (media table) — drives the node badge. */
  hasVideo: boolean;
}

export interface ConceptEntry {
  id: string;
  name: string;
  layer: number;
  universal: boolean;
  description: string;
  /** Graph technique ids tagged with this concept. */
  nodes: string[];
}

export interface GraphView {
  /** Shared buildElements output: nodes + parent/leads edges. */
  elements: GraphElement[];
  /** Collapsed position→position skeleton edges. */
  metaEdges: GraphEdge[];
  /** Node info in graph order (positions interleaved with their options). */
  nodes: Map<string, GraphNodeInfo>;
  /** All live concepts sorted by (layer, name), with node lists. */
  concepts: ConceptEntry[];
  /** Every position node id in the elements (incl. implicit leads_to targets). */
  positionIds: string[];
  /**
   * Ids of tombstoned position rows (`deleted_at` set). Their `graph_layout`
   * rows are deleted; any other position missing from `positionIds` keeps
   * its synced layout row, dormant, for its return (Phase 5, SPEC §4).
   */
  tombstoned: ReadonlySet<string>;
  /**
   * The position of Today's rehearse suggestion (`pickSuggestion` at the
   * view's instant) when it is on the map, else null — the home camera's
   * fallback when no position is remembered (plan §4.3 "last focused position
   * at Region tier (or the Today suggestion's position)", §9 #5).
   */
  homeSuggestion: string | null;
}

const labelsByView = new WeakMap<GraphView, ReadonlyMap<string, string>>();

/**
 * What each position is called on the map. An implicit one is not in
 * `view.nodes`: its name only exists on the element the shared builder made
 * (its row's name, or the raw `leads_to` text when no row has that id).
 */
export function positionLabels(view: GraphView): ReadonlyMap<string, string> {
  const cached = labelsByView.get(view);
  if (cached !== undefined) return cached;
  const labels = new Map<string, string>();
  for (const { data } of view.elements) {
    if (!('source' in data) && data.kind === 'position') labels.set(data.id, data.label);
  }
  labelsByView.set(view, labels);
  return labels;
}

export interface GraphViewInput {
  positions: readonly PositionRow[];
  techniques: readonly TechniqueRow[];
  srsRows: readonly SrsStateRow[];
  concepts: readonly ConceptRow[];
  links: readonly TechniqueConceptRow[];
  /** Optional so pure callers without the media table stay valid. */
  media?: readonly MediaRow[];
  /**
   * The weekly_themes rows (§7 "Weekly theme"): the home suggestion drills
   * the theme, like Today's. Optional, like `media`.
   */
  weeklyThemes?: readonly WeeklyThemeRow[];
  nowIso: string;
}

const DEFAULT_POSITION_TYPE = 'guard';
const DEFAULT_OPTION_TYPE = 'transition';

export function buildGraphView(input: GraphViewInput): GraphView {
  const { nowIso } = input;

  const elements = buildElements(input.positions, input.techniques);
  const metaEdges = deriveMetaEdges(input.positions, input.techniques);

  const positionIds: string[] = [];
  for (const element of elements) {
    const data = element.data;
    if (!('source' in data) && data.kind === 'position') positionIds.push(data.id);
  }

  // Graph material comes from the shared prepare() — the SAME filter/order
  // rules that build the cy elements, so map and canvas can never drift.
  const material: GraphInput = prepare(input.positions, input.techniques);
  const livePositions = material.positions;
  const byPosition = material.techniquesByPosition;

  const srsByTechnique = new Map(input.srsRows.map((row) => [row.technique_id, row] as const));

  // Owners with at least one live video (kind disambiguates shared ids).
  const videoOwners = new Set<string>();
  for (const row of input.media ?? []) {
    if (row.deleted_at === null) videoOwners.add(`${row.owner_kind}\u0000${row.owner_id}`);
  }

  const liveConcepts = input.concepts
    .filter((row) => row.deleted_at === null)
    .sort((a, b) => a.layer - b.layer || a.name.localeCompare(b.name));
  const conceptById = new Map(liveConcepts.map((row) => [row.id, row] as const));

  // technique -> concept names; concept -> technique ids (alive links only).
  const conceptNamesByTechnique = new Map<string, string[]>();
  const nodesByConcept = new Map<string, string[]>();
  for (const link of input.links) {
    if (link.deleted_at !== null) continue;
    const concept = conceptById.get(link.concept_id);
    if (concept === undefined) continue;
    const names = conceptNamesByTechnique.get(link.technique_id);
    if (names !== undefined) names.push(concept.name);
    else conceptNamesByTechnique.set(link.technique_id, [concept.name]);
    const nodeList = nodesByConcept.get(link.concept_id);
    if (nodeList !== undefined) nodeList.push(link.technique_id);
    else nodesByConcept.set(link.concept_id, [link.technique_id]);
  }

  const nodes = new Map<string, GraphNodeInfo>();
  for (const position of livePositions) {
    const options = byPosition.get(position.id) ?? [];
    const optionIds = options.map((o) => o.id);
    nodes.set(position.id, {
      id: position.id,
      name: position.name,
      kind: 'position',
      type: position.type ?? DEFAULT_POSITION_TYPE,
      parent: null,
      children: optionIds,
      siblings: [],
      trigger: null,
      priority: null,
      cue: null,
      giOnly: false,
      notes: position.notes_md,
      srs: null,
      conceptNames: [],
      hasVideo: videoOwners.has(`position\u0000${position.id}`),
    });

    for (const option of options) {
      const srsRow = srsByTechnique.get(option.id);
      const status = srsStatus(srsRow, nowIso);
      const leads =
        option.leads_to !== null && option.leads_to !== '' ? [sanitizeId(option.leads_to)] : [];
      nodes.set(option.id, {
        id: option.id,
        name: option.name,
        kind: 'option',
        type: option.type ?? DEFAULT_OPTION_TYPE,
        parent: position.id,
        children: leads,
        siblings: optionIds.filter((id) => id !== option.id),
        trigger: option.trigger,
        priority: option.priority,
        cue: option.cue,
        giOnly: option.gi_only === 1,
        notes: option.notes_md,
        srs: {
          status,
          easeFactor: srsRow?.ease_factor ?? 2.5,
          intervalDays: srsRow?.interval_days ?? 0,
          nextReview: srsRow?.next_review ?? null,
          dueToday: srsRow === undefined || srsRow.next_review <= nowIso,
          lastReview: srsRow?.last_review ?? null,
          repetitions: srsRow?.repetitions ?? 0,
        },
        conceptNames: conceptNamesByTechnique.get(option.id) ?? [],
        hasVideo: videoOwners.has(`technique\u0000${option.id}`),
      });
    }
  }

  const concepts: ConceptEntry[] = liveConcepts.map((row) => ({
    id: row.id,
    name: row.name,
    layer: row.layer,
    universal: row.universal === 1,
    description: row.description,
    nodes: (nodesByConcept.get(row.id) ?? []).filter((id) => nodes.has(id)),
  }));

  const suggestion = pickSuggestion(
    {
      positions: input.positions,
      techniques: input.techniques,
      srsStates: input.srsRows,
      weeklyThemes: input.weeklyThemes ?? [],
    },
    nowIso,
  );
  const suggested = suggestion?.technique.position_id ?? null;
  const homeSuggestion =
    suggested !== null && nodes.get(suggested)?.kind === 'position' ? suggested : null;

  const tombstoned = new Set<string>();
  for (const position of input.positions) {
    if (position.deleted_at !== null) tombstoned.add(position.id);
  }

  return { elements, metaEdges, nodes, concepts, positionIds, tombstoned, homeSuggestion };
}
