/**
 * The Library's order (SPEC §7 Library). `?sort=` says the order of the entry
 * it is on; an entry without one (the tab bar's link, the app just opened)
 * shows the last order picked on this device. Picking one PUSHES it: a
 * deliberate change earns a back step.
 */
import { useLocation, useSearchParams } from 'react-router';
import { entryKeyOf } from '../../ui/layout/entryKey';
import { createSetting } from '../settings/settingsStore';
import { LIBRARY_SORT_PARAM, parseLibrarySort, withParam, type LibrarySort } from './libraryLogic';

/** The last order picked, per device. */
export const lastSort = createSetting<LibrarySort>(
  'matmind.library-sort',
  parseLibrarySort,
  String,
);

/** The slice of `window` the stamp reads and writes (a plain object in tests). */
export interface SortWindow {
  location: Pick<Location, 'pathname' | 'search' | 'hash'>;
  history: Pick<History, 'state' | 'replaceState'>;
}

/**
 * The entry about to be left says the order it was shown in, when its address
 * said none: Back would otherwise show it in the one picked since, a step that
 * changes nothing. In place, so it keeps its key, and its scroll with it.
 */
export function stampSort(win: SortWindow, entryKey: string, sort: LibrarySort): void {
  try {
    const state: unknown = win.history.state;
    if (entryKeyOf(state) !== entryKey) return;
    const { pathname, search, hash } = win.location;
    const params = new URLSearchParams(search);
    if (params.has(LIBRARY_SORT_PARAM)) return;
    params.set(LIBRARY_SORT_PARAM, sort);
    win.history.replaceState(state, '', `${pathname}?${params.toString()}${hash}`);
  } catch {
    // A browser that refuses the write: Back shows the order picked last.
  }
}

/** The order shown, and what picking another one does. */
export function useLibrarySort(): [LibrarySort, (next: LibrarySort) => void] {
  const [searchParams, setSearchParams] = useSearchParams();
  const { key } = useLocation();
  const last = lastSort.use();
  const own = searchParams.get(LIBRARY_SORT_PARAM);
  const sort = own === null ? last : parseLibrarySort(own);
  return [
    sort,
    (next) => {
      stampSort(window, key, sort);
      lastSort.set(next);
      setSearchParams((prev) => withParam(prev, LIBRARY_SORT_PARAM, next));
    },
  ];
}
