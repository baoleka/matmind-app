/**
 * The chips under the toolbar (SPEC §7) — PURE: what narrows the map, each
 * with its own way out (the type, then the concepts), then the way back
 * (REQ-trail-*, TheBrain's "past thoughts"): the last things opened, the
 * latest first (a phone's row is cut at its end), less the one in hand.
 *
 * A mode takes the whole row (dock.ts `rowTaken`). A filter stays on meanwhile,
 * counted on the toolbar's button.
 */
import { categoryLabel } from '../../../ui/category';
import { rowTaken, selectTrail, type RowUi } from '../dock';
import type { ConceptEntry, GraphView } from '../graphData';
import type { GraphAction, GraphUi } from '../graphStore';
import { nameOf } from '../store/helpers';

export interface TrailChip {
  id: string;
  name: string;
  kind: 'position' | 'technique';
  /** Technique type or position kind (its glyph, and a technique's colour). */
  type: string;
}

/** The trail as chips, the latest first (empty = no trail). */
export function trailChips(
  s: RowUi & Pick<GraphUi, 'focus' | 'history' | 'selected'>,
  view: GraphView,
): TrailChip[] {
  return selectTrail(s).map((id) => {
    const info = view.nodes.get(id);
    return {
      id,
      name: nameOf(view, id),
      kind: info?.kind === 'option' ? 'technique' : 'position',
      type: info?.type ?? 'guard',
    };
  });
}

export interface FilterChip {
  key: string;
  name: string;
  /** The technique type, for its glyph; null for a concept. */
  type: string | null;
  /** What takes it off. */
  clear: GraphAction;
}

export function filterChips(
  s: RowUi & Pick<GraphUi, 'filters'>,
  concepts: readonly ConceptEntry[],
): FilterChip[] {
  if (rowTaken(s)) return [];
  const { type, conceptIds } = s.filters;
  const chips: FilterChip[] = conceptIds.map((id) => ({
    key: `concept:${id}`,
    name: concepts.find((concept) => concept.id === id)?.name ?? id,
    type: null,
    clear: { type: 'filters/concept', ids: conceptIds.filter((other) => other !== id) },
  }));
  if (type === null) return chips;
  const clear: GraphAction = { type: 'filters/type', value: null };
  return [{ key: `type:${type}`, name: categoryLabel(type), type, clear }, ...chips];
}
