/**
 * The Inbox's Discarded fold, kept on the list's own history entry (review
 * 2026-12-17): reading a note leaves the list, and Back finds the fold as it
 * was left, so the scroll comes back to the row. Written in place — the
 * router's state and key spread back (ScrollRestore keys on the key) — so a
 * fresh visit starts folded, as before.
 */
const FIELD = 'inboxDiscarded';

/** The slice of `window` the fold rides on (a plain object in tests). */
export interface FoldWindow {
  history: { state: unknown; replaceState(state: unknown, unused: string): void };
}

const pageWindow = (): FoldWindow | undefined =>
  typeof window === 'undefined' ? undefined : window;

/** Was the fold left open on the current entry? */
export function discardedOpenOn(win: FoldWindow | undefined): boolean {
  try {
    const state: unknown = win?.history.state;
    return (
      typeof state === 'object' &&
      state !== null &&
      (state as Record<string, unknown>)[FIELD] === true
    );
  } catch {
    return false;
  }
}

/** The fold opened or closed: the current entry remembers it. */
export function keepDiscardedOpen(win: FoldWindow | undefined, open: boolean): void {
  if (win === undefined) return;
  try {
    const state: unknown = win.history.state;
    const base = typeof state === 'object' && state !== null ? state : {};
    win.history.replaceState({ ...base, [FIELD]: open }, '');
  } catch {
    // Folded again on the way back, as before.
  }
}

export const discardedOpenHere = (): boolean => discardedOpenOn(pageWindow());
export const keepDiscardedOpenHere = (open: boolean): void => keepDiscardedOpen(pageWindow(), open);
