/**
 * Where the search shows (SPEC §7 "Search"), beside the shortcuts in the
 * shell. The sheet's code is loaded and the closed sheet mounted once the app
 * is idle: the first tap then opens it at once with the keyboard up (iOS gives
 * the keyboard only to the tap itself). Tapped before that, it opens when it
 * arrives, and says so if it cannot.
 *
 * Back from a result shows the results again. A result opens OVER the sheet's
 * history entry, with the words left in it; this host owns the entry's key
 * while the sheet is gone (kit/sheetHistory.ts), so Back lands on it and
 * opens the search as it was. Back once more leaves it. A reload on the entry
 * does the same.
 */
import { lazy, Suspense, useEffect, useState } from 'react';
import { ErrorBoundary } from '../ui/kit/ErrorBoundary';
import { holdSheetHistoryKey, isSheetHistoryEntry } from '../ui/kit/sheetHistory';
import { toast } from '../ui/kit/Toast';
import { SEARCH_COPY } from './searchCopy';
import {
  closeSearch,
  entryQuery,
  entryTop,
  getSearch,
  openSearch,
  SEARCH_SHEET,
  useSearch,
} from './searchStore';

const load = () => import('./SearchSheet');

// Rendered only once `load` has succeeded: a `lazy` keeps its first failure
// for good, and one dropped request must not cost the search its session.
const SearchSheet = lazy(() => load().then((m) => ({ default: m.SearchSheet })));

function whenIdle(run: () => void): () => void {
  if (typeof requestIdleCallback === 'function') {
    const id = requestIdleCallback(run, { timeout: 5000 });
    return () => cancelIdleCallback(id);
  }
  const id = setTimeout(run, 2000);
  return () => clearTimeout(id);
}

/** Whether the sheet's code is here: asked for when idle, and by a tap that found none. */
function useSheetCode(wanted: boolean): boolean {
  const [here, setHere] = useState(false);
  useEffect(() => {
    if (here) return undefined;
    let live = true;
    const ask = (onFail: () => void): void => {
      load().then(
        () => {
          if (live) setHere(true);
        },
        () => {
          if (live) onFail();
        },
      );
    };
    const cancel = wanted
      ? ask(() => {
          closeSearch();
          toast(SEARCH_COPY.failed, { kind: 'error' });
        })
      : whenIdle(() => ask(() => undefined));
    return () => {
      live = false;
      cancel?.();
    };
  }, [here, wanted]);
  return here;
}

export function SearchHost() {
  const { open } = useSearch();
  const here = useSheetCode(open);

  useEffect(() => {
    const release = holdSheetHistoryKey(SEARCH_SHEET);
    const backToResults = (): void => {
      const entry: unknown = window.history.state;
      if (isSheetHistoryEntry(entry, SEARCH_SHEET) && !getSearch().open) {
        openSearch(entryQuery(entry), entryTop(entry));
      }
    };
    backToResults();
    window.addEventListener('popstate', backToResults);
    return () => {
      window.removeEventListener('popstate', backToResults);
      release();
    };
  }, []);

  if (!here) return null;
  return (
    <ErrorBoundary fallback={null} label="search">
      <Suspense fallback={null}>
        <SearchSheet open={open} />
      </Suspense>
    </ErrorBoundary>
  );
}
