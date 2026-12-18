/**
 * The self-test param after a grade (owner decision 2026-10-09, SPEC §7
 * Technique detail): a recorded grade drops `?test=1` from the history entry
 * the test was opened on, so a reload, or Back / Forward onto that entry,
 * shows the notes instead of re-veiling a graded test.
 *
 * A raw `history.replaceState` with the state SPREAD (react-router's
 * `{ usr, key, idx }`, as Capture's `stripShareQuery` does), not a router
 * navigation: the entry keeps its key, so the shell's ScrollRestore (keyed on
 * it, SR-2) does not send a long page back to the top and the detail is not
 * remounted. The router's location keeps `?test=1` until the next navigation,
 * which no reader on the page minds: the test has already ended in StepsTab.
 */
import { isSelfTestSearch, withoutSelfTest } from '../../nav';
import { sheetHistoryKey } from '../../ui/kit/Sheet';

/** The slice of `window` the strip reads and writes (a plain object in tests). */
export interface SelfTestWindow {
  location: Pick<Location, 'pathname' | 'search' | 'hash'>;
  history: Pick<History, 'state' | 'replaceState'>;
}

/**
 * Drops `?test=1` from the CURRENT entry when it is still the one the test was
 * opened on (`entryKey`, react-router's key for it) and no sheet has pushed an
 * entry over it: a grade that lands after a swipe to a sibling (a new key),
 * after another route (another entry), or under an open sheet leaves every
 * URL alone. A grade that lands after a tab switch on the same page still
 * strips it. Returns whether it wrote.
 */
export function stripSelfTestParam(win: SelfTestWindow, entryKey: string): boolean {
  const state: unknown = win.history.state;
  const fields = typeof state === 'object' && state !== null ? state : {};
  if (entryKeyOf(fields) !== entryKey) return false;
  if (sheetHistoryKey(state) !== null) return false;
  const { pathname, search, hash } = win.location;
  if (!isSelfTestSearch(search)) return false;
  win.history.replaceState({ ...fields }, '', pathname + withoutSelfTest(search) + hash);
  return true;
}

/**
 * react-router's key for the entry a history state belongs to: its `key`, or
 * 'default' when there is none — a fresh load's first entry, which
 * BrowserRouter only stamps `{ idx: 0 }` (a deep link, or a reload of
 * `?test=1`), is `location.key === 'default'`.
 */
function entryKeyOf(fields: object): string {
  const key = (fields as { key?: unknown }).key;
  return typeof key === 'string' && key !== '' ? key : 'default';
}
