/**
 * The search (SPEC §7 "Search"): one field over the techniques, the positions,
 * the concepts and the rules, from any screen, offline. A full-height sheet
 * whose head is the field, the keyboard up at once.
 *
 * Keyboard: the arrows walk the results, Enter opens the first one, any letter
 * goes back to the field. On a phone the keyboard's own Search key only puts
 * the keyboard away, and so does scrolling the results.
 *
 * A result opens over the sheet's history entry, with the words left in it:
 * Back shows the results again (SearchHost), on a phone without the keyboard.
 */
import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from 'react';
import { useLocation, useNavigate } from 'react-router';
import { haptic } from '../pwa/haptics';
import { conceptGraphHref } from '../nav';
import { X } from '../ui/icons';
import { IconButton } from '../ui/kit/IconButton';
import { SearchField } from '../ui/kit/SearchField';
import { moveSheetBackdrop, Sheet, type SheetSnap } from '../ui/kit/Sheet';
import { isSheetHistoryEntry } from '../ui/kit/sheetHistory';
import { Spinner } from '../ui/kit/Spinner';
import { useFinePointer } from '../ui/hooks/useFinePointer';
import { navigateUnderSheet } from '../ui/layout/transitions';
import { rememberOpened, searchRecents } from './recents';
import { onFieldKey, onResultKey } from './resultKeys';
import { TYPEAHEAD_PROPS } from '../ui/kit/typeahead';
import { SEARCH_COPY as COPY } from './searchCopy';
import { useSearchRows } from './searchData';
import { buildDeckIndex, countHits, entryPath, searchDeck, type SearchEntry } from './searchModel';
import { SearchResults, SearchStart, type ResultActions } from './SearchResults';
import {
  closeSearch,
  entryWithQuery,
  SEARCH_SHEET,
  setSearchQuery,
  tookSearchTop,
  useSearch,
} from './searchStore';
import './search.css';

const FULL: readonly SheetSnap[] = ['full'];

/** How long the sheet waits for a page whose code still has to load. */
const ARRIVE_MS = 400;

/** What the results scroll in: the sheet's content. */
function scrollerOf(results: RefObject<HTMLDivElement | null>): HTMLElement | null {
  const at = results.current;
  return at !== null && typeof at.closest === 'function'
    ? at.closest<HTMLElement>('.k-sheet__content')
    : null;
}

/**
 * Opens `to` behind the sheet, then slides the sheet off it. Closed first, the
 * sheet uncovered the page it was opened on for a moment, on the way to
 * another. The search's history entry keeps the words, and how far the results
 * were scrolled, for the way back.
 */
function useLeaveFor(query: string, place: () => number): (to: string) => void {
  const navigate = useNavigate();
  const { key } = useLocation();
  const [leftKey, setLeftKey] = useState<string | null>(null);
  const arrived = leftKey !== null && key !== leftKey;
  useEffect(() => {
    if (leftKey === null) return undefined;
    if (arrived) {
      moveSheetBackdrop(document.documentElement, window.scrollY);
      closeSearch();
      return undefined;
    }
    const timer = setTimeout(closeSearch, ARRIVE_MS);
    return () => clearTimeout(timer);
  }, [leftKey, arrived]);
  return (to) => {
    if (leftKey !== null) return; // a second tap while the first opens
    const { pathname, search } = window.location;
    if (`${pathname}${search}` === to) {
      // Already there: the sheet goes, and takes its entry with it.
      closeSearch();
      return;
    }
    const entry: unknown = window.history.state;
    if (isSheetHistoryEntry(entry, SEARCH_SHEET)) {
      window.history.replaceState(entryWithQuery(entry, query, place()), '');
    }
    setLeftKey(key);
    navigateUnderSheet(navigate, to);
  };
}

function SearchBody({
  id,
  query,
  top,
  scroller,
}: {
  id: string;
  query: string;
  /** Where Back left the results (0: nothing to give back). */
  top: number;
  scroller: () => HTMLElement | null;
}) {
  const rows = useSearchRows();
  const recentKeys = searchRecents.use();
  const index = useMemo(() => (rows === undefined ? null : buildDeckIndex(rows)), [rows]);
  const results = useMemo(() => (index === null ? null : searchDeck(index, query)), [index, query]);
  // Only results keep their order on the way back: "Recently opened" comes
  // back with the row just opened first, so it comes back at its top, that
  // row in sight (review 2026-12-17).
  const leaveFor = useLeaveFor(query, () =>
    query.trim() === '' ? 0 : (scroller()?.scrollTop ?? 0),
  );
  // Back from a result deep in the list: its groups unfold as they were left
  // (`searchMore`), then the list scrolls to where it was, once — before the
  // paint (review 2026-12-17).
  const ready = results !== null;
  // Other words are another list: it starts at its top, their best hits and
  // headings first, wherever the last one was left — the place Back gave
  // back included (review 2026-12-17). First of the two: a Back onto other
  // words starts from the top, then takes its place below.
  const listedFor = useRef(query);
  useLayoutEffect(() => {
    if (listedFor.current === query) return;
    listedFor.current = query;
    const at = scroller();
    if (at !== null) at.scrollTop = 0;
  }, [query, scroller]);
  useLayoutEffect(() => {
    if (!ready || top === 0) return;
    const at = scroller();
    if (at !== null) at.scrollTop = top;
    tookSearchTop();
  }, [ready, top, scroller]);
  const asked = query.trim() !== '';
  /**
   * "Recently opened" keeps the rows it shows where they are while it is on
   * screen: a concept read from it moves up for the next time, never under
   * the finger (review 2026-12-17); one opened elsewhere meanwhile comes in
   * first. Words typed then cleared show it anew.
   */
  const [shown, setShown] = useState<readonly string[] | null>(asked ? null : recentKeys);
  if (asked && shown !== null) setShown(null);
  if (!asked && shown === null) setShown(recentKeys);
  const startKeys =
    shown === null
      ? recentKeys
      : [
          ...recentKeys.filter((key) => !shown.includes(key)),
          ...shown.filter((key) => recentKeys.includes(key)),
        ];
  if (index === null || results === null) {
    return (
      <div role="status" aria-label={COPY.loading}>
        <Spinner />
      </div>
    );
  }
  const actions: ResultActions = {
    onOpen: (entry: SearchEntry) => {
      const to = entryPath(entry);
      if (to === null) return;
      haptic('tick');
      rememberOpened(entry.key);
      leaveFor(to);
    },
    onRead: (entry) => {
      haptic('tick');
      rememberOpened(entry.key);
    },
    onMap: (entry) => leaveFor(conceptGraphHref(entry.concept.id)),
  };
  return (
    <>
      <p className="k-visually-hidden" role="status">
        {asked ? COPY.results(countHits(results)) : ''}
      </p>
      <div id={id} className="se-results">
        {asked ? (
          // Another query is another list: its groups fold, its definitions close.
          <SearchResults key={query} results={results} query={query} surface="sheet" {...actions} />
        ) : (
          <SearchStart
            recent={startKeys.flatMap((key) => index.byKey.get(key) ?? [])}
            {...actions}
          />
        )}
      </div>
    </>
  );
}

function SearchHead({
  field,
  results,
  resultsId,
  query,
}: {
  field: RefObject<HTMLInputElement | null>;
  results: RefObject<HTMLDivElement | null>;
  resultsId: string;
  query: string;
}) {
  const finePointer = useFinePointer();
  // Back from a result is for reading the others: the words are there already,
  // and a phone's keyboard would cover half of them.
  const [fresh] = useState(query === '');
  return (
    <>
      {/* The head drags the sheet; a finger on the field moves its caret. */}
      <div className="se-field" onPointerDown={(event) => event.stopPropagation()}>
        <SearchField
          ref={field}
          value={query}
          onChange={setSearchQuery}
          label={COPY.field}
          placeholder={COPY.placeholder}
          controls={resultsId}
          onKeyDown={(event) => onFieldKey(event, field, results)}
          autoFocus={fresh || finePointer}
        />
      </div>
      <IconButton icon={X} label={COPY.close} onClick={closeSearch} />
    </>
  );
}

export function SearchSheet({ open }: { open: boolean }) {
  const { query, top } = useSearch();
  const field = useRef<HTMLInputElement | null>(null);
  const results = useRef<HTMLDivElement | null>(null);
  const resultsId = useId();
  const [scroller] = useState(() => () => scrollerOf(results));

  return (
    <Sheet
      open={open}
      onClose={closeSearch}
      title={COPY.title}
      initialSnap="full"
      snaps={FULL}
      historyKey={SEARCH_SHEET}
      header={<SearchHead field={field} results={results} resultsId={resultsId} query={query} />}
    >
      {/* Keys from the rows themselves; the wrapper is no control. */}
      <div
        ref={results}
        {...TYPEAHEAD_PROPS}
        onKeyDown={(event) => onResultKey(event, field, results)}
        onTouchMove={() => {
          if (document.activeElement === field.current) field.current?.blur();
        }}
      >
        <SearchBody id={resultsId} query={query} top={top} scroller={scroller} />
      </div>
    </Sheet>
  );
}
