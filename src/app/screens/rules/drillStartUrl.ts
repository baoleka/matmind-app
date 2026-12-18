/**
 * The drill's one-tap start after it is followed (SPEC §7 "Rules"; review
 * 2026-12-17): `?start=1` goes from the history entry it was opened on, in
 * place, so a remount on that entry — the phone's Back after leaving Rules, a
 * reload — opens on the drill's choices instead of starting a new session.
 *
 * A raw `history.replaceState` with the router's state SPREAD, as the
 * technique self-test's `?test=1` (technique/selfTestUrl.ts), not a router
 * navigation: the entry keeps its key, so the session started on it is still
 * found there (`sessionHere`) and the shell's scroll restoration, keyed on
 * it, is left alone. The router's own location keeps `?start=1` until the
 * next navigation; RulesScreen's `startedKey` covers that while it stays
 * mounted.
 */
import { DRILL_START_PARAM } from '../../nav';
import { sheetHistoryKey } from '../../ui/kit/Sheet';

/** The slice of `window` the drop reads and writes (a plain object in tests). */
export interface DrillStartWindow {
  location: Pick<Location, 'pathname' | 'search' | 'hash'>;
  history: Pick<History, 'state' | 'replaceState'>;
}

/**
 * Drops `?start=1` from the CURRENT entry when it is still the one the drill
 * was opened on (`entryKey`) and no sheet has pushed an entry over it; every
 * other param stays. Returns whether it wrote. A browser that refuses the
 * write (Safari limits how often a page may replace its entry) costs the
 * drill nothing: the address keeps the param, as before this existed.
 */
export function dropDrillStart(win: DrillStartWindow, entryKey: string): boolean {
  try {
    const state: unknown = win.history.state;
    const fields = typeof state === 'object' && state !== null ? state : {};
    if (entryKeyOf(fields) !== entryKey) return false;
    if (sheetHistoryKey(state) !== null) return false;
    const { pathname, search, hash } = win.location;
    const params = new URLSearchParams(search);
    if (params.get(DRILL_START_PARAM) !== '1') return false;
    params.delete(DRILL_START_PARAM);
    const rest = params.toString();
    win.history.replaceState(
      { ...fields },
      '',
      `${pathname}${rest === '' ? '' : `?${rest}`}${hash}`,
    );
    return true;
  } catch {
    return false;
  }
}

/**
 * react-router's key for the entry a history state belongs to: its `key`, or
 * 'default' for a fresh load's first entry (BrowserRouter stamps only
 * `{ idx: 0 }` there).
 */
function entryKeyOf(fields: object): string {
  const key = (fields as { key?: unknown }).key;
  return typeof key === 'string' && key !== '' ? key : 'default';
}
