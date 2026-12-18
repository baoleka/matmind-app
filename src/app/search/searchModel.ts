/**
 * What the search can find, and where each thing leads (SPEC §7 "Search"):
 * the deck's rows and the rules' pages as documents for the engine
 * (shared/search.ts), one index per group. Pure: no React, no Dexie.
 */
import { isOnMap } from '../../shared/graph';
import { notesLines } from '../../shared/markdown';
import { compareTechniqueOrder } from '../../shared/order';
import {
  buildSearchIndex,
  search,
  TIER,
  type SearchHit,
  type SearchIndex,
} from '../../shared/search';
import type {
  ConceptRow,
  PositionRow,
  TechniqueConceptRow,
  TechniqueRow,
} from '../../shared/types';
import { libraryPositionPath, techniquePath } from '../nav';
import {
  RULE_PAGES,
  searchTechniques,
  techniquePageKey,
  type RulePage,
} from '../screens/rules/rulesSearch';
import { categoryLabel, positionKindLabel } from '../ui/category';

/** The groups of results, in the order ties are shown. */
export const SEARCH_KINDS = ['technique', 'position', 'concept', 'rule'] as const;
export type SearchKind = (typeof SEARCH_KINDS)[number];

export type SearchEntry =
  | { kind: 'technique'; key: string; technique: TechniqueRow; position: PositionRow }
  | { kind: 'position'; key: string; position: PositionRow; techniques: number }
  /** `onMap`: its techniques the map shows (a concept without any has nothing to light there). */
  | { kind: 'concept'; key: string; concept: ConceptRow; onMap: number }
  | { kind: 'rule'; key: string; page: RulePage };

type EntryOf<K extends SearchKind> = Extract<SearchEntry, { kind: K }>;

/** The live rows the search reads (searchData.ts). */
export interface SearchRows {
  techniques: readonly TechniqueRow[];
  positions: readonly PositionRow[];
  concepts: readonly ConceptRow[];
  links: readonly TechniqueConceptRow[];
}

export interface DeckIndex {
  groups: { readonly [K in SearchKind]: SearchIndex<EntryOf<K>> };
  /** Every entry by its key: what the recently opened ones are read from. */
  byKey: ReadonlyMap<string, SearchEntry>;
}

const said = (...parts: (string | null)[]): string[] =>
  parts.flatMap((part) => (part === null || part.trim() === '' ? [] : [part.trim()]));

/** "Half Guard Top · Pass": where a technique sits and what it is. */
export function techniqueWhere(technique: TechniqueRow, position: PositionRow): string {
  return said(
    position.name,
    technique.type === null ? null : categoryLabel(technique.type.trim()),
  ).join(' · ');
}

export function buildDeckIndex(rows: SearchRows): DeckIndex {
  const positions = new Map(rows.positions.map((position) => [position.id, position]));
  const techniques = rows.techniques.flatMap((technique): EntryOf<'technique'>[] => {
    const position = positions.get(technique.position_id);
    if (position === undefined) return [];
    return [{ kind: 'technique', key: `technique:${technique.id}`, technique, position }];
  });
  // The A-game first, then the Library's order: what a tie keeps.
  techniques.sort(
    (a, b) =>
      (a.technique.priority ?? 9) - (b.technique.priority ?? 9) ||
      a.position.sort_order - b.position.sort_order ||
      compareTechniqueOrder(a.technique, b.technique),
  );
  const held = new Map<string, number>();
  const onMap = new Set<string>();
  for (const { technique, position } of techniques) {
    held.set(position.id, (held.get(position.id) ?? 0) + 1);
    if (isOnMap(technique, position)) onMap.add(technique.id);
  }
  const tagged = new Map<string, number>();
  for (const link of rows.links) {
    if (!onMap.has(link.technique_id)) continue;
    tagged.set(link.concept_id, (tagged.get(link.concept_id) ?? 0) + 1);
  }
  const positionEntries = [...rows.positions]
    .sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name))
    .map((position): EntryOf<'position'> => ({
      kind: 'position',
      key: `position:${position.id}`,
      position,
      techniques: held.get(position.id) ?? 0,
    }));
  const conceptEntries = [...rows.concepts]
    .sort((a, b) => a.layer - b.layer || a.name.localeCompare(b.name))
    .map((concept): EntryOf<'concept'> => ({
      kind: 'concept',
      key: `concept:${concept.id}`,
      concept,
      onMap: tagged.get(concept.id) ?? 0,
    }));
  const ruleEntries = RULE_PAGES.map((page): EntryOf<'rule'> => ({
    kind: 'rule',
    key: `rule:${page.key}`,
    page,
  }));
  return {
    groups: {
      technique: buildSearchIndex(
        techniques.map((item) => ({
          item,
          name: item.technique.name,
          context: said(item.position.name, item.technique.type),
          cues: said(item.technique.trigger, item.technique.cue),
          body: () => notesLines(item.technique.notes_md),
        })),
      ),
      position: buildSearchIndex(
        positionEntries.map((item) => ({
          item,
          name: item.position.name,
          context: [positionKindLabel(item.position)],
          body: () => notesLines(item.position.notes_md),
        })),
      ),
      concept: buildSearchIndex(
        conceptEntries.map((item) => ({
          item,
          name: item.concept.name,
          body: () => notesLines(item.concept.description),
        })),
      ),
      rule: buildSearchIndex(
        ruleEntries.map((item) => ({
          item,
          name: item.page.name,
          context: item.page.words,
        })),
      ),
    },
    byKey: new Map(
      [...techniques, ...positionEntries, ...conceptEntries, ...ruleEntries].map((entry) => [
        entry.key,
        entry,
      ]),
    ),
  };
}

// ─── Asking ──────────────────────────────────────────────────────────────────

export interface SearchGroup {
  kind: SearchKind;
  hits: readonly SearchHit<SearchEntry>[];
}

export interface SearchResults {
  /** The groups that found something, the best hit's first. */
  groups: readonly SearchGroup[];
  /** Nothing says the query: these are one letter away from it. */
  near: boolean;
}

/**
 * The rules' group. The techniques a question names are for "Can I…?"'s own
 * matcher to say (rulesSearch.ts: "choke" is not the spinal lock "without a
 * choke", "are heel hooks legal" is the heel hook); the section's other pages
 * are found like everything else.
 */
function ruleHits(index: DeckIndex, query: string): readonly SearchHit<SearchEntry>[] {
  const pages = search(index.groups.rule, query).filter(
    (hit) => hit.item.page.kind !== 'technique',
  );
  const asked = searchTechniques(query).flatMap((tech): SearchHit<SearchEntry>[] => {
    const entry = index.byKey.get(`rule:${techniquePageKey(tech)}`);
    return entry === undefined ? [] : [{ item: entry, tier: TIER.context, line: null }];
  });
  return [...pages, ...asked].sort((a, b) => a.tier - b.tier);
}

/**
 * A group's place. The rules come after what the deck names and before what
 * only its notes mention: "closed guard" is the position and its techniques
 * first, "heel hook" the rule first while no card is called that.
 */
function groupRank({ kind, hits }: SearchGroup): number {
  const tier = hits[0]?.tier ?? Number.MAX_SAFE_INTEGER;
  return kind === 'rule' ? Math.max(tier, TIER.context + 0.5) : tier;
}

function ask(
  index: DeckIndex,
  query: string,
  kinds: readonly SearchKind[],
  loose: boolean,
): SearchGroup[] {
  return kinds
    .map((kind): SearchGroup => ({
      kind,
      hits:
        kind !== 'rule'
          ? search<SearchEntry>(index.groups[kind], query, { loose })
          : loose
            ? // "Can I…?" answers no slip: its techniques are left out, as a
              // close word could name what its matcher refuses (review 2026-12-17).
              search(index.groups.rule, query, { loose }).filter(
                (hit) => hit.item.page.kind !== 'technique',
              )
            : ruleHits(index, query),
    }))
    .filter((group) => group.hits.length > 0)
    .sort((a, b) => groupRank(a) - groupRank(b));
}

/**
 * Every group's answer to `query` (`kinds`: these groups only); a slip of one
 * letter only when no group has one.
 */
export function searchDeck(
  index: DeckIndex,
  query: string,
  kinds: readonly SearchKind[] = SEARCH_KINDS,
): SearchResults {
  if (query.trim() === '') return { groups: [], near: false };
  const groups = ask(index, query, kinds, false);
  if (groups.length > 0) return { groups, near: false };
  const close = ask(index, query, kinds, true);
  return { groups: close, near: close.length > 0 };
}

export const countHits = (results: SearchResults): number =>
  results.groups.reduce((sum, group) => sum + group.hits.length, 0);

// ─── Where a result leads ────────────────────────────────────────────────────

/** The place a result opens; null for a concept, whose definition opens where it stands. */
export function entryPath(entry: SearchEntry): string | null {
  switch (entry.kind) {
    case 'technique':
      return techniquePath(entry.technique.id);
    case 'position':
      return libraryPositionPath(entry.position.id);
    case 'rule':
      return entry.page.to;
    case 'concept':
      return null;
  }
}

// ─── Recently opened ─────────────────────────────────────────────────────────

export const RECENTS_MAX = 6;

/** The stored keys; anything else in storage is no list. */
export function parseRecents(raw: string | null): readonly string[] {
  if (raw === null) return [];
  try {
    const value: unknown = JSON.parse(raw);
    if (!Array.isArray(value)) return [];
    return value.filter((key): key is string => typeof key === 'string').slice(0, RECENTS_MAX);
  } catch {
    return [];
  }
}

export function withRecent(recents: readonly string[], key: string): readonly string[] {
  return [key, ...recents.filter((other) => other !== key)].slice(0, RECENTS_MAX);
}
