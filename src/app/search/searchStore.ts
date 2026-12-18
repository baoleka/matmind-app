/**
 * Opening the search (SPEC §7 "Search") from anywhere: the header's magnifier
 * and the `/` key call `openSearch()`, the shell's <SearchHost/> shows it. A
 * store, like the toast's, because what opens it sits in the kit, which knows
 * nothing of the shell. It loads with the app, so it stays this small;
 * everything else comes with the sheet.
 */
import { useSyncExternalStore } from 'react';

export interface SearchState {
  open: boolean;
  query: string;
  /**
   * Where the results were scrolled when one was opened, given back once
   * when Back reopens them (0: the top, and nothing to give back).
   */
  top: number;
}

const CLOSED: SearchState = { open: false, query: '', top: 0 };

let state: SearchState = CLOSED;
const listeners = new Set<() => void>();

function set(next: SearchState): void {
  state = next;
  for (const listener of listeners) listener();
}

/** Opens the search: empty, or on the words and the place it was left with (Back from a result). */
export function openSearch(query = '', top = 0): void {
  set({ open: true, query, top });
}

/** The place given back has been taken: the next render starts from the top. */
export function tookSearchTop(): void {
  if (state.top !== 0) set({ ...state, top: 0 });
}

export function closeSearch(): void {
  if (state.open) set({ ...state, open: false });
}

export function setSearchQuery(query: string): void {
  if (query !== state.query) set({ ...state, query, top: 0 });
}

export function getSearch(): SearchState {
  return state;
}

export function useSearch(): SearchState {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getSearch,
    () => CLOSED,
  );
}

// ─── The entry a result leaves behind ────────────────────────────────────────

/** The sheet's history key. */
export const SEARCH_SHEET = 'search';

const QUERY_FIELD = 'searchQuery';
const TOP_FIELD = 'searchTop';

/**
 * The search's history entry with the words that led to a result, and how far
 * its results were scrolled, for the way back.
 */
export function entryWithQuery(entry: unknown, query: string, top = 0): Record<string, unknown> {
  const base = typeof entry === 'object' && entry !== null ? entry : {};
  // An older place never stays behind: a result opened from the top comes back to the top.
  const rest = Object.fromEntries(Object.entries(base).filter(([field]) => field !== TOP_FIELD));
  return top > 0
    ? { ...rest, [QUERY_FIELD]: query, [TOP_FIELD]: Math.round(top) }
    : { ...rest, [QUERY_FIELD]: query };
}

/** The words an entry was left with ('' for any other entry). */
export function entryQuery(entry: unknown): string {
  if (typeof entry !== 'object' || entry === null) return '';
  const query = (entry as Record<string, unknown>)[QUERY_FIELD];
  return typeof query === 'string' ? query : '';
}

/** How far the results were scrolled when the entry was left (0 for any other entry). */
export function entryTop(entry: unknown): number {
  if (typeof entry !== 'object' || entry === null) return 0;
  const top = (entry as Record<string, unknown>)[TOP_FIELD];
  return typeof top === 'number' && Number.isFinite(top) && top > 0 ? top : 0;
}

const MORE_FIELD = 'searchMore';

/**
 * Which list of results unfolded the groups: three show the same results (the
 * search sheet, the map's search, the Library's list), and an entry built from
 * another one carries its fields (a sheet's, the map's), so each reads only
 * its own (review 2026-12-17).
 */
export type UnfoldSurface = 'sheet' | 'map' | 'library';

/** The slice of `window` the unfolded groups ride on (a plain object in tests). */
export interface UnfoldWindow {
  history: { state: unknown; replaceState(state: unknown, unused: string): void };
}

const pageWindow = (): UnfoldWindow | undefined =>
  typeof window === 'undefined' ? undefined : window;

/**
 * The groups this list of results unfolded ("Show N more") on the current
 * history entry for these words: Back to it (the Library's, the sheet's) finds
 * them open, so the row opened from there is on the page again and the scroll
 * can come back to it (review 2026-12-17). Other words, or another list: none.
 */
export function unfoldedOn(
  win: UnfoldWindow | undefined,
  query: string,
  surface: UnfoldSurface,
): string[] {
  try {
    const state = win?.history.state;
    if (typeof state !== 'object' || state === null) return [];
    const more = (state as Record<string, unknown>)[MORE_FIELD];
    if (typeof more !== 'object' || more === null) return [];
    const {
      query: asked,
      kinds,
      surface: by,
    } = more as { query?: unknown; kinds?: unknown; surface?: unknown };
    if (asked !== query || by !== surface || !Array.isArray(kinds)) return [];
    return kinds.filter((kind): kind is string => typeof kind === 'string');
  } catch {
    return [];
  }
}

/**
 * Keeps on the current entry that these groups are unfolded for these words,
 * beside the router's own fields (a raw `replaceState`: the entry keeps its key
 * and its address). A browser that refuses the write costs nothing: Back folds
 * them.
 */
export function keepUnfolded(
  win: UnfoldWindow | undefined,
  query: string,
  surface: UnfoldSurface,
  more: readonly string[],
): void {
  if (win === undefined || more.length === 0) return;
  try {
    const state: unknown = win.history.state;
    const base = typeof state === 'object' && state !== null ? state : {};
    const kinds = [...new Set([...unfoldedOn(win, query, surface), ...more])];
    win.history.replaceState({ ...base, [MORE_FIELD]: { query, kinds, surface } }, '');
  } catch {
    // Folded again on the way back, as before.
  }
}

/** `unfoldedOn` / `keepUnfolded` on the page's own window. */
export const unfoldedHere = (query: string, surface: UnfoldSurface): string[] =>
  unfoldedOn(pageWindow(), query, surface);
export const keepUnfoldedHere = (
  query: string,
  surface: UnfoldSurface,
  more: readonly string[],
): void => keepUnfolded(pageWindow(), query, surface, more);
