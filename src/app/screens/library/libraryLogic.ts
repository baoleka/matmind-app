/**
 * [F7] Pure logic for the Library screens & editors (SPEC §7) — kept free of
 * React/Dexie so tests run under plain node.
 *
 * Rules encoded here (§7 Library):
 * - Links always encodeURIComponent ids; the router hands params decoded,
 *   read as is (never decoded again: nav.ts). The builders and `safeDecode`
 *   — the graph fragment's decoder — live in src/app/nav.ts (re-exported below).
 * - Renames never change ids; ONLY creation derives id = sanitizeId(name),
 *   suffixing `_2` (then `_3`, …) on collision.
 */
import { deriveContentId, sanitizeId } from '../../../shared/ids';
import { countNoun } from '../../../shared/plural';
import {
  CATEGORY_TYPES,
  categoryLabel,
  hasPositionType,
  positionKindLabel,
} from '../../ui/category';
import { PRIORITY_NAMES } from '../../ui/kit/Badge';
import type { SelectOption } from '../../ui/kit/SelectField';
import { compareTechniqueOrder } from '../../../shared/order';
import { isReference, REFERENCE_TYPE } from '../../../shared/reviewCard';
import type { ConceptRow, PositionRow, TechniqueRow } from '../../../shared/types';
import type { PositionListEntry } from '../../db/repo';

// ─── URL helpers (§7 URL safety) ─────────────────────────────────────────────

// Canonical in src/app/nav.ts — thin re-exports so existing imports/tests keep working.
export {
  safeDecodeId as safeDecode,
  libraryPositionPath,
  techniqueEditPath,
  techniquePath,
} from '../../nav';

// ─── Id derivation (creation only) ───────────────────────────────────────────

/**
 * Derive the id for a NEWLY created entity — the one rule in shared/ids.ts
 * (`deriveContentId`): sanitizeId of the trimmed name, `_2` (`_3`, …) while
 * it collides; `takenIds` holds positions AND techniques, tombstones
 * included. Returns '' for a blank name (callers must validate).
 */
export const deriveNewId = deriveContentId;

// ─── Technique row presentation ──────────────────────────────────────────────

// Canonical ordering in src/shared/order.ts — re-exported under the legacy name.
export { compareTechniqueOrder as compareTechniqueRows };

export function sortTechniqueRows<T extends TechniqueRow>(rows: readonly T[]): T[] {
  return [...rows].sort(compareTechniqueOrder);
}

// One spelling of a name, in src/shared/names.ts — re-exported for this section.
export { techniqueDisplayName } from '../../../shared/names';

/**
 * Editor type-select options — the technique/position types in legend order
 * (position kinds first), the same list the graph's filter sheet shows.
 */
export const TECHNIQUE_TYPES: readonly string[] = CATEGORY_TYPES;

/**
 * The Type select's options. A stored type the list lacks (the AI's, an old
 * import's) stays, selected and greyed: what is not touched is not changed.
 */
export function typeOptions(type: string | null): SelectOption[] {
  const listed = TECHNIQUE_TYPES.map((value) => ({ value, label: categoryLabel(value) }));
  if (type === null || type === '' || TECHNIQUE_TYPES.includes(type)) return listed;
  return [{ value: type, label: `${type} (custom)`, disabled: true }, ...listed];
}

/** The same for a position: only the three kinds its sign can draw (ui/category.ts). */
export function positionTypeOptions(type: string): SelectOption[] {
  const listed = TECHNIQUE_TYPES.filter(hasPositionType).map((value) => ({
    value,
    label: positionKindLabel({ kind: 'position', type: value }),
  }));
  if (type === '' || hasPositionType(type)) return listed;
  return [{ value: type, label: categoryLabel(type), disabled: true }, ...listed];
}

// ─── "Review card" switch (reference pages, shared/reviewCard.ts) ────────────

/** The technique editor's Review-card switch and Type select, as the form holds them. */
export interface EditorTypeState {
  /** On = a review card; off = a reference page (`type = 'reference'`). */
  reviewCard: boolean;
  /** The Type select's value ('' = no type). Kept while the switch is off. */
  type: string;
}

/**
 * The form's starting state for a stored type: a reference page starts with
 * the switch off and a blank Type select (the sentinel is not a type the
 * select offers); anything else starts on, with its type.
 */
export function editorTypeState(type: string | null): EditorTypeState {
  if (isReference({ type })) return { reviewCard: false, type: '' };
  return { reviewCard: true, type: type ?? '' };
}

/**
 * The `type` the editor writes: the reference sentinel while the switch is
 * off (the hidden Type select is ignored), else the select's value, blank →
 * null. Turning the switch back on restores the type the select held.
 */
export function editorTypeValue(state: EditorTypeState): string | null {
  if (!state.reviewCard) return REFERENCE_TYPE;
  return state.type === '' ? null : state.type;
}

// ─── Priority segmented control (1 / 2 / none) ───────────────────────────────

export type PriorityChoice = '1' | '2' | 'none';

export function priorityToChoice(priority: number | null): PriorityChoice {
  return priority === 1 ? '1' : priority === 2 ? '2' : 'none';
}

/** The control's choices, in the words every screen uses (kit `PRIORITY_NAMES`). */
export const PRIORITY_OPTIONS: readonly { value: PriorityChoice; label: string }[] = [
  { value: '1', label: PRIORITY_NAMES[1] },
  { value: '2', label: PRIORITY_NAMES[2] },
  { value: 'none', label: 'None' },
];

export function choiceToPriority(choice: PriorityChoice): number | null {
  return choice === '1' ? 1 : choice === '2' ? 2 : null;
}

// ─── Leads-to select init (§7 editor) ────────────────────────────────────────

export interface LeadsToInit {
  /** Initial select value — a position id, the raw stored value, or ''. */
  value: string;
  /** true → value references no live position (implicit / name-only target). */
  implicit: boolean;
}

/**
 * Initial value for the editor's leads-to select. Migrated rows store raw
 * NAMES ('Side Control Top') while the options hold position ids, so the
 * select silently fell back to "Nowhere / terminal" — inviting destructive
 * "fixes". Resolve via sanitizeId when a live position matches (saving then
 * writes the id); otherwise keep the raw value and flag it implicit so the
 * editor can show it as a disabled-but-selected option that round-trips
 * unchanged on an untouched save.
 */
export function initialLeadsToValue(
  leadsTo: string | null,
  positionIds: ReadonlySet<string>,
): LeadsToInit {
  if (leadsTo === null || leadsTo === '') return { value: '', implicit: false };
  const id = sanitizeId(leadsTo);
  if (positionIds.has(id)) return { value: id, implicit: false };
  return { value: leadsTo, implicit: true };
}

/**
 * The Leads-to select's options: every position; first, greyed and selected,
 * a stored place that has no page here, so an untouched save keeps it.
 */
export function leadsToOptions(
  init: LeadsToInit,
  positions: readonly PositionRow[],
): SelectOption[] {
  const listed = positions.map((row) => ({ value: row.id, label: row.name }));
  if (!init.implicit) return listed;
  return [{ value: init.value, label: `${init.value} (no page yet)`, disabled: true }, ...listed];
}

// ─── Concept picker helpers ──────────────────────────────────────────────────

export interface ConceptLayerGroup {
  layer: number;
  concepts: ConceptRow[];
}

/**
 * Group concepts by layer (ascending), names sorted within a layer; an
 * optional case-insensitive search matches name or description. Empty groups
 * are dropped.
 */
export function groupConceptsByLayer(
  concepts: readonly ConceptRow[],
  query = '',
): ConceptLayerGroup[] {
  const q = query.trim().toLowerCase();
  const matches =
    q === ''
      ? [...concepts]
      : concepts.filter(
          (c) => c.name.toLowerCase().includes(q) || c.description.toLowerCase().includes(q),
        );
  const byLayer = new Map<number, ConceptRow[]>();
  for (const concept of matches) {
    const bucket = byLayer.get(concept.layer);
    if (bucket) bucket.push(concept);
    else byLayer.set(concept.layer, [concept]);
  }
  return [...byLayer.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([layer, group]) => ({
      layer,
      concepts: group.sort((a, b) => a.name.localeCompare(b.name)),
    }));
}

export interface ConceptTagDiff {
  add: string[];
  remove: string[];
}

/** Editors stage tags in a draft set; on save only the delta is written. */
export function diffConceptTags(
  initial: Iterable<string>,
  draft: Iterable<string>,
): ConceptTagDiff {
  const before = new Set(initial);
  const after = new Set(draft);
  const add: string[] = [];
  const remove: string[] = [];
  for (const id of after) if (!before.has(id)) add.push(id);
  for (const id of before) if (!after.has(id)) remove.push(id);
  return { add, remove };
}

// ─── The list's order and its sections ───────────────────────────────────────

export type LibrarySort = 'default' | 'name' | 'due' | 'recent';

export const LIBRARY_SORTS: readonly { value: LibrarySort; label: string }[] = [
  { value: 'default', label: 'Your order' },
  { value: 'name', label: 'A–Z' },
  { value: 'due', label: 'Most due' },
  { value: 'recent', label: 'Recently edited' },
];

/** `?sort=` → a sort mode; anything unknown (or absent) is the default order. */
export function parseLibrarySort(raw: string | null): LibrarySort {
  return LIBRARY_SORTS.find((sort) => sort.value === raw)?.value ?? 'default';
}

/** The Library's landing order — repo.usePositionList's comparator. */
function compareDefault(a: PositionListEntry, b: PositionListEntry): number {
  return (
    a.position.sort_order - b.position.sort_order || a.position.name.localeCompare(b.position.name)
  );
}

/** ISO `updated_at`, or null when a row carries none (sorted last). */
function recency(entry: PositionListEntry): string | null {
  const value: unknown = entry.position.updated_at;
  return typeof value === 'string' && value !== '' ? value : null;
}

function compareRecent(a: PositionListEntry, b: PositionListEntry): number {
  const ra = recency(a);
  const rb = recency(b);
  if (ra === rb) return 0;
  if (ra === null) return 1;
  if (rb === null) return -1;
  return ra < rb ? 1 : -1;
}

/**
 * A NEW array in `mode` order (never mutates): default = sort_order then
 * name (a stable no-op on the repo's own order), name = A–Z, due = most due
 * first, recent = latest `updated_at` first (missing last); ties fall back to
 * the default order.
 */
export function sortPositions(
  entries: readonly PositionListEntry[],
  mode: LibrarySort,
): PositionListEntry[] {
  const compare: (a: PositionListEntry, b: PositionListEntry) => number =
    mode === 'name'
      ? (a, b) => a.position.name.localeCompare(b.position.name)
      : mode === 'due'
        ? (a, b) => b.dueCount - a.dueCount || compareDefault(a, b)
        : mode === 'recent'
          ? (a, b) => compareRecent(a, b) || compareDefault(a, b)
          : compareDefault;
  return [...entries].sort(compare);
}

/** One section of the list. */
export interface PositionGroup {
  kind: PositionRow['kind'];
  label: string;
  entries: PositionListEntry[];
}

/** The list's sections, each in `mode` order; one with nothing in it is left out. */
export function groupPositions(
  entries: readonly PositionListEntry[],
  mode: LibrarySort,
): PositionGroup[] {
  const sorted = sortPositions(entries, mode);
  const groups: PositionGroup[] = [
    { kind: 'position', label: 'Positions', entries: [] },
    { kind: 'thematic', label: 'Thematic notes', entries: [] },
  ];
  for (const group of groups) {
    group.entries = sorted.filter((entry) => entry.position.kind === group.kind);
  }
  return groups.filter((group) => group.entries.length > 0);
}

/** What a position's row says under its name. */
export function positionRowLine(techniqueCount: number): string {
  return techniqueCount === 0 ? 'No techniques yet' : countNoun(techniqueCount, 'technique');
}

// ─── The two-pane detail's own scroll (≥ 840 px — phase4 spec D-4, L-6) ──────

/**
 * Where the detail pane scrolls when a history entry is shown — the pane is
 * its own scroller, so the shell's window restoration (§4.2) never reaches
 * it: on a POP (Back / Forward), the offset that entry was left at
 * (`saved`); otherwise the top when a different position opens (`view`
 * changed, or the pane is new); otherwise null — leave it (an editor param,
 * the sort, a new query around the same position).
 */
export function paneScrollTarget(
  navType: 'POP' | 'PUSH' | 'REPLACE',
  saved: number | undefined,
  previousView: string | null,
  view: string,
): number | null {
  if (navType === 'POP' && saved !== undefined) return saved;
  return previousView === view ? null : 0;
}

// ─── URL + router state (no new URL scheme — phase4 spec D-3, L-2, L-6) ──────

/** The list's search text (`?q=`, written with replace: typing never stacks entries). */
export const LIBRARY_QUERY_PARAM = 'q';
/** The list's order (`?sort=`, pushed: a deliberate change earns a back step; absent = default). */
export const LIBRARY_SORT_PARAM = 'sort';

/**
 * The editors are search params (linkable, closed by removing them):
 * `?new=position` (list), `?editpos=1`, `?new=1`, `?edit=<techniqueId>` (a position).
 */
export const EDITOR_PARAMS = ['new', 'edit', 'editpos'] as const;
export type EditorParam = (typeof EDITOR_PARAMS)[number];

/** `params` with `key` set to `value` — or removed when `value` is null / ''. A new object. */
export function withParam(
  params: URLSearchParams,
  key: string,
  value: string | null,
): URLSearchParams {
  const next = new URLSearchParams(params);
  if (value === null || value === '') next.delete(key);
  else next.set(key, value);
  return next;
}

/** `params` without any editor param (the list and position state stay). */
export function withoutEditorParams(params: URLSearchParams): URLSearchParams {
  const next = new URLSearchParams(params);
  for (const key of EDITOR_PARAMS) next.delete(key);
  return next;
}

/**
 * The list's own URL state as a search string (`?q=…&sort=…`, or ''): it
 * rides along into a position's URL, so the list pane beside the detail keeps
 * its filter and the way back to the list restores it.
 */
export function listSearch(params: URLSearchParams): string {
  const next = new URLSearchParams();
  for (const key of [LIBRARY_QUERY_PARAM, LIBRARY_SORT_PARAM]) {
    const value = params.get(key);
    if (value !== null && value !== '') next.set(key, value);
  }
  const search = next.toString();
  return search === '' ? '' : `?${search}`;
}

/**
 * Router-state flags a Library navigation leaves on the entry it pushes:
 * `libraryList` — the list opened this position (its back goes back through
 * history, so the list returns with its scroll); `libraryEditor` — an editor
 * was opened by a push (closing it pops that entry instead of stacking one);
 * `cardEditor` — the same, pushed by the card's own page (`CARD_EDITOR_ENTRY`,
 * nav.ts).
 */
export type LibraryEntryFlag = 'libraryList' | 'libraryEditor' | 'cardEditor';
export type LibraryEntryState = Readonly<Partial<Record<LibraryEntryFlag, true>>>;

/** The router state that marks an entry the Library pushes with `flag`. */
export function entryState(flag: Exclude<LibraryEntryFlag, 'cardEditor'>): LibraryEntryState {
  return flag === 'libraryList' ? { libraryList: true } : { libraryEditor: true };
}

/** Whether `state` (a location's router state) carries `flag`. */
export function hasEntryFlag(state: unknown, flag: LibraryEntryFlag): boolean {
  return (
    typeof state === 'object' && state !== null && (state as Record<string, unknown>)[flag] === true
  );
}
