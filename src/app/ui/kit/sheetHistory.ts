/**
 * A sheet as a history entry: the pure parts, and who still owns one. An open
 * sheet with a `historyKey` pushes an entry marked with it, so the platform's
 * Back closes the sheet (kit/Sheet.tsx). An entry whose sheet is gone — a
 * route was pushed over it — is skipped when a traversal lands on it.
 *
 * Its own module, like modalDialog.ts: the shell's search host holds the key
 * of a sheet that is not mounted (Back from a result brings the results back),
 * and the Sheet brings motion/react, which stays out of the entry chunk.
 */

const HISTORY_FIELD = 'sheet';

/** History state for an open sheet: the router's fields survive, `sheet` marks the entry. */
export function sheetHistoryState(current: unknown, key: string): Record<string, unknown> {
  const base =
    typeof current === 'object' && current !== null ? (current as Record<string, unknown>) : {};
  return { ...base, [HISTORY_FIELD]: key };
}

/** The sheet key a history entry carries, or null for a plain router entry. */
export function sheetHistoryKey(state: unknown): string | null {
  if (typeof state !== 'object' || state === null) return null;
  const key = (state as Record<string, unknown>)[HISTORY_FIELD];
  return typeof key === 'string' ? key : null;
}

export function isSheetHistoryEntry(state: unknown, key: string): boolean {
  return sheetHistoryKey(state) === key;
}

/**
 * A traversal landed on an entry pushed by a sheet that is no longer mounted
 * (a route was pushed over the open sheet, then the user came back): the page
 * is already showing without the sheet, so the entry is skipped with another
 * back(). `mounted` = keys of the sheets currently holding an entry.
 */
export function isStaleSheetEntry(state: unknown, mounted: ReadonlySet<string>): boolean {
  const key = sheetHistoryKey(state);
  return key !== null && !mounted.has(key);
}

/** Holds per historyKey: the sheets (and the search host) that own their entries. */
const mountedHistoryKeys = new Map<string, number>();
let staleEntrySkipper: (() => void) | null = null;

/** One window-level listener that skips leftover sheet entries (isStaleSheetEntry). */
function ensureStaleEntrySkipper(): void {
  if (staleEntrySkipper !== null) return;
  staleEntrySkipper = () => {
    if (isStaleSheetEntry(window.history.state, new Set(mountedHistoryKeys.keys()))) {
      window.history.back();
    }
  };
  window.addEventListener('popstate', staleEntrySkipper);
}

/**
 * Owns `key`'s entries until the returned function is called (once): while it
 * is held, Back onto one of them is not skipped.
 */
export function holdSheetHistoryKey(key: string): () => void {
  ensureStaleEntrySkipper();
  mountedHistoryKeys.set(key, (mountedHistoryKeys.get(key) ?? 0) + 1);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    const count = (mountedHistoryKeys.get(key) ?? 1) - 1;
    if (count <= 0) mountedHistoryKeys.delete(key);
    else mountedHistoryKeys.set(key, count);
  };
}
