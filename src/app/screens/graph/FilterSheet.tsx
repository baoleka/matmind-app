/**
 * Filter sheet (Phase 1 spec §7) — the only place the graph's toolbar
 * filters are chosen: concepts and one technique type. Both feed the SAME
 * dim channel (`composedMatchIds` in `useGraphModel`), so nothing here knows
 * how dimming is drawn.
 *
 * Concept chips list only concepts that actually tag a node
 * (`nodes.length > 0` — the registry carries the whole concepts.yaml), with
 * the five fundamentals pinned first (they apply everywhere, so they are the
 * broad strokes; the same word as the Why tab's) and the rest grouped by
 * `LAYER_NAMES`. Each chip carries its
 * node count, which is what makes "is this worth filtering by" answerable
 * without tapping.
 *
 * Concepts are MULTI-select toggles since phase 2 P2-T8 (spec §3.13, owner
 * decision O2): each chip is an `aria-pressed` button that adds or removes
 * its own id and never touches the others; the selection lights the UNION of
 * the tagged techniques (`?concept=a,b`). Selected chips come first inside
 * their group — ordered by the selection the sheet OPENED with, so a chip
 * never jumps from under the finger while the learner is still tapping.
 * "Clear concepts" shows once at least one is selected.
 *
 * This sheet IS modal (the app default): it is a focused task with nothing on
 * the map to keep tapping, so it gets the scrim, the focus trap and Escape
 * from the kit. The graph's OWN technique/position sheet is the non-modal one
 * (§1 CORRECTION) — the two are siblings and never nest.
 */
import { useState } from 'react';
import { LAYER_NAMES } from '../../../shared/constants';
import { haptic } from '../../pwa/haptics';
import { CATEGORY_TYPES, categoryLabel } from '../../ui/category';
import { CategoryAvatar } from '../../ui/kit/CategoryAvatar';
import { Button } from '../../ui/kit/Button';
import { SectionLabel } from '../../ui/kit/SectionLabel';
import { Sheet } from '../../ui/kit/Sheet';
import type { ConceptEntry } from './graphData';
import { normalizeConceptIds } from './graphLogic';

export interface FilterSheetProps {
  open: boolean;
  onClose: () => void;
  concepts: readonly ConceptEntry[];
  /** The selected concept ids; `[]` = no concept filter. */
  conceptIds: readonly string[];
  /** The WHOLE next selection (a chip toggles one id; Clear sends `[]`). */
  onConcept: (conceptIds: readonly string[]) => void;
  /** null = no type filter. */
  type: string | null;
  onType: (type: string | null) => void;
  /**
   * "Clear filters": the concepts and the type in ONE step, so no narrower
   * filter opens its matches on the way (adversarial review round 17).
   */
  onClear: () => void;
}

interface ConceptGroup {
  key: string;
  title: string;
  items: ConceptEntry[];
}

/** The selection with `id` added, or removed when present — every other id kept. */
export function toggleConceptId(ids: readonly string[], id: string): string[] {
  return normalizeConceptIds(ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]);
}

/** Stable partition: the `first` ids lead, each side keeps its order. */
function selectedFirst(items: ConceptEntry[], first: ReadonlySet<string>): ConceptEntry[] {
  if (first.size === 0) return items;
  return [
    ...items.filter((concept) => first.has(concept.id)),
    ...items.filter((concept) => !first.has(concept.id)),
  ];
}

/**
 * Fundamentals first, then one group per layer, ascending. Empty concepts
 * dropped. Inside every group the `selected` concepts lead (the group order,
 * and the order within each side, are unchanged).
 */
export function conceptGroups(
  concepts: readonly ConceptEntry[],
  selected: readonly string[] = [],
): ConceptGroup[] {
  const first = new Set(selected);
  const used = concepts.filter((concept) => concept.nodes.length > 0);
  const universals = used.filter((concept) => concept.universal);
  const byLayer = new Map<number, ConceptEntry[]>();
  for (const concept of used) {
    if (concept.universal) continue;
    const list = byLayer.get(concept.layer);
    if (list !== undefined) list.push(concept);
    else byLayer.set(concept.layer, [concept]);
  }
  const groups: ConceptGroup[] = [];
  if (universals.length > 0) {
    groups.push({
      key: 'universal',
      title: 'Fundamentals',
      items: selectedFirst(universals, first),
    });
  }
  for (const layer of [...byLayer.keys()].sort((a, b) => a - b)) {
    groups.push({
      key: `l${layer}`,
      title: LAYER_NAMES[layer] ?? `Layer ${layer}`,
      items: selectedFirst(
        (byLayer.get(layer) ?? []).slice().sort((a, b) => a.name.localeCompare(b.name)),
        first,
      ),
    });
  }
  return groups;
}

export type FilterSheetBodyProps = Omit<FilterSheetProps, 'open' | 'onClose'> & {
  /** The ids whose chips lead their group (the selection the sheet opened with). */
  order: readonly string[];
};

/** The sheet's content, hook-free (markup and handler tests call it directly). */
export function FilterSheetBody({
  concepts,
  conceptIds,
  onConcept,
  type,
  onType,
  onClear,
  order,
}: FilterSheetBodyProps) {
  const groups = conceptGroups(concepts, order);
  const selected = new Set(conceptIds);
  const active = conceptIds.length > 0 || type !== null;

  return (
    <div className="g-filter">
      <div>
        <SectionLabel>Type</SectionLabel>
        <div className="g-filter-chips" role="group" aria-label="Filter by type">
          {CATEGORY_TYPES.map((name) => {
            const on = type === name;
            return (
              <button
                key={name}
                type="button"
                className={`g-filter-chip${on ? ' is-active' : ''}`}
                aria-pressed={on}
                onClick={() => {
                  haptic('tick');
                  onType(on ? null : name);
                }}
              >
                <CategoryAvatar type={name} size={20} />
                {categoryLabel(name)}
              </button>
            );
          })}
        </div>
      </div>

      {groups.map((group) => (
        <div key={group.key}>
          <SectionLabel>{group.title}</SectionLabel>
          <div className="g-filter-chips" role="group" aria-label={group.title}>
            {group.items.map((concept) => {
              const on = selected.has(concept.id);
              return (
                <button
                  key={concept.id}
                  type="button"
                  className={`g-filter-chip${on ? ' is-active' : ''}`}
                  aria-pressed={on}
                  onClick={() => {
                    haptic('tick');
                    onConcept(toggleConceptId(conceptIds, concept.id));
                  }}
                >
                  {concept.name}
                  <span className="g-filter-count">{concept.nodes.length}</span>
                </button>
              );
            })}
          </div>
        </div>
      ))}

      {groups.length === 0 && <p className="g-no-notes">No concepts tagged yet.</p>}

      {/* Under the chips, never above them: appearing there would push
          every chip down from under the finger that just selected one. */}
      {conceptIds.length > 0 && (
        <Button variant="secondary" full onClick={() => onConcept([])}>
          {`Clear concepts (${conceptIds.length})`}
        </Button>
      )}

      <Button variant="secondary" full disabled={!active} onClick={onClear}>
        Clear filters
      </Button>
    </div>
  );
}

export function FilterSheet({ open, onClose, conceptIds, ...rest }: FilterSheetProps) {
  // The order key: the selection as the sheet OPENED (re-read at every
  // opening), not the live one — see the header.
  const [opened, setOpened] = useState({ open, ids: conceptIds });
  if (opened.open !== open) setOpened({ open, ids: conceptIds });
  return (
    <Sheet open={open} onClose={onClose} title="Filters">
      <FilterSheetBody {...rest} conceptIds={conceptIds} order={opened.ids} />
    </Sheet>
  );
}
