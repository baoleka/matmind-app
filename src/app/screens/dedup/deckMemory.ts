/**
 * What the deck check keeps on this device (SPEC §7 Library "Find
 * duplicates"), in `localStorage`:
 * - the last merges made here: what each changed (`MergeSnapshot`) and the
 *   two names, so "Recently merged" can undo one after the sheet closed;
 * - the pairs whose merge was undone here, longer than that list lasts, so
 *   a later check asks about them instead of merging them again;
 * - the last "Keep both" pairs the server sent, so a check run offline does
 *   not ask again about a pair the owner already kept apart.
 * A convenience, never the source of truth (the merge is in the synced rows,
 * the kept pairs in D1): an empty, blocked or corrupt storage reads as
 * nothing, and every read and write is guarded. Type-only imports: the
 * technique screens read `mergedInto` without loading the matcher.
 */
import type { MergeSnapshot } from '../../../shared/cardMerge';
import type { KeepPair } from '../../../shared/deckCheck';

export const RECENT_MERGES_KEY = 'matmind.recent-merges';
/** How many merges the list keeps. */
export const RECENT_MERGES_MAX = 20;

export interface RecentMerge {
  snapshot: MergeSnapshot;
  survivorName: string;
  absorbedName: string;
  /** Undone already (kept, so the list says so instead of offering it again). */
  undone: boolean;
}

function storage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

function isRecentMerge(value: unknown): value is RecentMerge {
  if (typeof value !== 'object' || value === null) return false;
  const row = value as Partial<RecentMerge>;
  return (
    typeof row.survivorName === 'string' &&
    typeof row.absorbedName === 'string' &&
    typeof row.undone === 'boolean' &&
    typeof row.snapshot === 'object' &&
    row.snapshot !== null &&
    typeof row.snapshot.id === 'string' &&
    typeof row.snapshot.mergedAt === 'string' &&
    typeof row.snapshot.survivorBefore?.id === 'string' &&
    typeof row.snapshot.absorbedBefore?.id === 'string' &&
    typeof row.snapshot.appended === 'string' &&
    typeof row.snapshot.filled === 'object' &&
    row.snapshot.filled !== null &&
    typeof row.snapshot.inGameplan === 'object' &&
    row.snapshot.inGameplan !== null &&
    Array.isArray(row.snapshot.addedTags) &&
    Array.isArray(row.snapshot.absorbedTags) &&
    Array.isArray(row.snapshot.movedMedia)
  );
}

/** The kept merges, newest first ([] when storage is empty, blocked or corrupt). */
export function loadRecentMerges(): RecentMerge[] {
  try {
    const raw = storage()?.getItem(RECENT_MERGES_KEY) ?? null;
    if (raw === null) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter(isRecentMerge) : [];
  } catch {
    return [];
  }
}

function save(list: readonly RecentMerge[]): void {
  try {
    storage()?.setItem(RECENT_MERGES_KEY, JSON.stringify(list.slice(0, RECENT_MERGES_MAX)));
  } catch {
    // Full or blocked storage: the list is a convenience; the merge stands.
  }
}

/** Keep a merge at the top of the list. */
export function rememberMerge(merge: Omit<RecentMerge, 'undone'>): void {
  save([{ ...merge, undone: false }, ...loadRecentMerges()]);
}

// ─── The pairs whose merge was undone ────────────────────────────────────────

export const UNDONE_PAIRS_KEY = 'matmind.undone-merge-pairs';
/** How many undone pairs the device keeps (the newest): a pair is two ids. */
export const UNDONE_PAIRS_MAX = 500;

/** A pair in one order, as text (shared/deckCheck.ts `pairKey`, not imported: type-only module). */
function pairText([a, b]: readonly [string, string]): string {
  return a < b ? `${a} ${b}` : `${b} ${a}`;
}

/**
 * The undone pairs kept apart from the recent list: that list keeps its last
 * RECENT_MERGES_MAX merges whatever their state, so an undone merge left it
 * after that many later merges, and after a reload the next check merged
 * the pair the owner undid (max review run 3, deckMemory.ts:82).
 */
function loadUndonePairs(): (readonly [string, string])[] {
  try {
    const raw = storage()?.getItem(UNDONE_PAIRS_KEY) ?? null;
    if (raw === null) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.flatMap((pair: unknown) => {
      if (!Array.isArray(pair) || pair.length !== 2) return [];
      const [a, b] = pair as unknown[];
      return typeof a === 'string' && typeof b === 'string' && a !== '' && b !== ''
        ? [[a, b] as const]
        : [];
    });
  } catch {
    return [];
  }
}

function rememberUndonePairs(pairs: readonly (readonly [string, string])[]): void {
  const fresh = new Set(pairs.map(pairText));
  const kept = loadUndonePairs().filter((pair) => !fresh.has(pairText(pair)));
  try {
    storage()?.setItem(
      UNDONE_PAIRS_KEY,
      JSON.stringify([...pairs, ...kept].slice(0, UNDONE_PAIRS_MAX)),
    );
  } catch {
    // Full or blocked storage: this session still knows (`undoneHere`).
  }
}

/**
 * The card `id` was merged into on this device, following later merges of
 * that card too (undone merges skipped), or null.
 */
export function mergedInto(id: string): { id: string; name: string } | null {
  const merges = loadRecentMerges().filter((merge) => !merge.undone);
  let found: { id: string; name: string } | null = null;
  let at = id;
  for (let hop = 0; hop < merges.length; hop += 1) {
    const next = merges.find((merge) => merge.snapshot.absorbedBefore.id === at);
    if (next === undefined) break;
    found = { id: next.snapshot.survivorBefore.id, name: next.survivorName };
    at = found.id;
  }
  return found;
}

/** A merge as an undo marks it: its `id` (two merges never share one) and its two cards. */
export type UndoneMergeRef = Pick<MergeSnapshot, 'id'> & {
  survivorBefore: { id: string };
  absorbedBefore: { id: string };
};

/** Merges undone in this session, by id: their two cards (known even when storage is blocked). */
const undoneHere = new Map<string, readonly [string, string]>();

/** Tests: forget this session's undos (module state outlives one test). */
export function forgetUndoneForTesting(): void {
  undoneHere.clear();
}

/** Whether the merge `id` was undone (in this session, or as the device's list says). */
export function isMergeUndone(id: string): boolean {
  return (
    undoneHere.has(id) ||
    loadRecentMerges().some((merge) => merge.snapshot.id === id && merge.undone)
  );
}

/** Mark merges as undone. */
export function markMergesUndone(merges: readonly UndoneMergeRef[]): void {
  for (const merge of merges) {
    undoneHere.set(merge.id, [merge.survivorBefore.id, merge.absorbedBefore.id]);
  }
  rememberUndonePairs(
    merges.map((merge) => [merge.survivorBefore.id, merge.absorbedBefore.id] as const),
  );
  const undone = new Set(merges.map((merge) => merge.id));
  save(
    loadRecentMerges().map((merge) =>
      undone.has(merge.snapshot.id) ? { ...merge, undone: true } : merge,
    ),
  );
}

/**
 * The two cards of each merge undone on this device — in this session, as
 * the recent list says, or as the undone pairs kept beyond it: a check asks
 * about them rather than merging them again.
 */
export function undoneMergePairs(): (readonly [string, string])[] {
  const pairs = new Map(undoneHere);
  for (const merge of loadRecentMerges()) {
    if (merge.undone) {
      pairs.set(merge.snapshot.id, [
        merge.snapshot.survivorBefore.id,
        merge.snapshot.absorbedBefore.id,
      ]);
    }
  }
  const out = [...pairs.values()];
  const known = new Set(out.map(pairText));
  for (const pair of loadUndonePairs()) {
    if (!known.has(pairText(pair))) out.push(pair);
  }
  return out;
}

/** The merges this device knows that are still in effect (an undo checks them). */
export function mergesInEffect(): MergeSnapshot[] {
  return loadRecentMerges()
    .filter((merge) => !merge.undone)
    .map((merge) => merge.snapshot);
}

// ─── The kept pairs, as last seen ────────────────────────────────────────────

export const KEEP_PAIRS_CACHE_KEY = 'matmind.keep-pairs';

/** The kept pairs as the server last sent them ([] when none are stored). */
export function loadKeptPairsCache(): KeepPair[] {
  try {
    const raw = storage()?.getItem(KEEP_PAIRS_CACHE_KEY) ?? null;
    if (raw === null) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.flatMap((pair: unknown) => {
      if (!Array.isArray(pair) || pair.length !== 2) return [];
      const [a, b] = pair as unknown[];
      if (typeof a !== 'string' || typeof b !== 'string' || a === '' || b === '' || a === b) {
        return [];
      }
      // The pairs' one stored order (shared/deckCheck.ts normalizeKeepPair).
      const kept: KeepPair = a < b ? [a, b] : [b, a];
      return [kept];
    });
  } catch {
    return [];
  }
}

export function saveKeptPairsCache(pairs: readonly KeepPair[]): void {
  try {
    storage()?.setItem(KEEP_PAIRS_CACHE_KEY, JSON.stringify(pairs));
  } catch {
    // Full or blocked storage: an offline check may ask about a kept pair.
  }
}
