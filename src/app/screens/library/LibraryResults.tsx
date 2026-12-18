/**
 * What the Library's field finds (SPEC §7 Library, "Search"): the app's one
 * search (src/app/search), in the list's place while the field holds words.
 * The same answers in the same order as from any other screen, so a technique
 * opens in one tap here too; a position opens as it does from the list, beside
 * it when there is room.
 *
 * Loaded with the first focus of the field.
 */
import { useMemo } from 'react';
import { useNavigate } from 'react-router';
import { conceptGraphHref } from '../../nav';
import { haptic } from '../../pwa/haptics';
import { rememberOpened } from '../../search/recents';
import { SEARCH_COPY } from '../../search/searchCopy';
import { useSearchRows } from '../../search/searchData';
import { buildDeckIndex, countHits, entryPath, searchDeck } from '../../search/searchModel';
import { SearchResults } from '../../search/SearchResults';
import { Spinner } from '../../ui/kit/Spinner';
import { navigateWithTransition } from '../../ui/layout/transitions';
import '../../search/search.css';

export interface LibraryResultsProps {
  query: string;
  /** The position open beside the list, or null. */
  currentId: string | null;
  onOpenPosition: (id: string) => void;
}

export function LibraryResults({ query, currentId, onOpenPosition }: LibraryResultsProps) {
  const navigate = useNavigate();
  const rows = useSearchRows();
  const index = useMemo(() => (rows === undefined ? null : buildDeckIndex(rows)), [rows]);
  const results = useMemo(() => (index === null ? null : searchDeck(index, query)), [index, query]);
  if (results === null) {
    return (
      <div role="status" aria-label={SEARCH_COPY.loading}>
        <Spinner />
      </div>
    );
  }
  return (
    <>
      <p className="k-visually-hidden" role="status">
        {SEARCH_COPY.results(countHits(results))}
      </p>
      <div className="se-results">
        {/* Another query is another list: its groups fold, its definitions close. */}
        <SearchResults
          key={query}
          results={results}
          query={query}
          surface="library"
          currentKey={currentId === null ? undefined : `position:${currentId}`}
          onOpen={(entry) => {
            rememberOpened(entry.key);
            if (entry.kind === 'position') {
              onOpenPosition(entry.position.id);
              return;
            }
            const to = entryPath(entry);
            if (to === null) return;
            haptic('tick');
            navigateWithTransition(navigate, to);
          }}
          onRead={(entry) => {
            haptic('tick');
            rememberOpened(entry.key);
          }}
          onMap={(entry) => navigateWithTransition(navigate, conceptGraphHref(entry.concept.id))}
        />
      </div>
    </>
  );
}
