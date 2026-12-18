/**
 * The Library's list (SPEC §7 Library). First the two places filed here: the
 * Inbox, with what waits in it, and the rules. Then every position, in the
 * order you choose, each with how well its cards are known. The deck's upkeep
 * comes last. With words in the field, what they find takes the list's place.
 */
import { lazy, Suspense, useDeferredValue, useId, useRef } from 'react';
import { useOpenInboxCount, type PositionListEntry } from '../../db/repo';
import { onFieldKey, onResultKey } from '../../search/resultKeys';
import { TYPEAHEAD_PROPS } from '../../ui/kit/typeahead';
import { Inbox, Scale } from '../../ui/icons';
import { Card } from '../../ui/kit/Card';
import { InlineSelect } from '../../ui/kit/InlineSelect';
import { LinkCard, LinkCards } from '../../ui/kit/LinkCard';
import { ListRow } from '../../ui/kit/ListRow';
import { MasteryMarks } from '../../ui/kit/MasteryMarks';
import { SearchField } from '../../ui/kit/SearchField';
import { SectionLabel } from '../../ui/kit/SectionLabel';
import { Spinner } from '../../ui/kit/Spinner';
import { INBOX_COPY } from '../inbox/inboxCopy';
import { RULES_ENTRY_COPY } from '../rules/rulesEntryCopy';
import { groupPositions, LIBRARY_SORTS, positionRowLine, type LibrarySort } from './libraryLogic';
import { LibraryTools } from './LibraryTools';

const loadResults = () => import('./LibraryResults');
const LibraryResults = lazy(() => loadResults().then((m) => ({ default: m.LibraryResults })));

/** Stops on a row's line: more would push the name onto two lines on a phone. */
const ROW_MARKS = 8;

/** The places filed beside the positions. */
export function LibraryPlaces() {
  const waiting = useOpenInboxCount();
  return (
    <LinkCards label="Also in the Library">
      <LinkCard
        to="/inbox"
        icon={Inbox}
        title={INBOX_COPY.title}
        // The line is there while the count loads: nothing under it moves.
        hint={waiting === undefined ? ' ' : INBOX_COPY.toFile(waiting)}
      />
      <LinkCard
        to="/rules"
        icon={Scale}
        title={RULES_ENTRY_COPY.libraryTitle}
        hint={RULES_ENTRY_COPY.libraryHint}
      />
    </LinkCards>
  );
}

function PositionRows({
  entries,
  currentId,
  onOpen,
}: {
  entries: readonly PositionListEntry[];
  currentId: string | null;
  onOpen: (id: string) => void;
}) {
  return (
    <Card padding="none" className="k-list--wrap">
      {entries.map(({ position, techniqueCount, dueCount, marks }) => (
        <ListRow
          key={position.id}
          primary={position.name}
          secondary={positionRowLine(techniqueCount)}
          trailing={
            marks.length === 0 ? undefined : (
              <span className="lb-row__end">
                <MasteryMarks marks={marks} max={ROW_MARKS} />
                {/* The marks say it to a screen reader. */}
                {dueCount > 0 && (
                  <span className="lb-row__due" aria-hidden="true">
                    {dueCount} due
                  </span>
                )}
              </span>
            )
          }
          onClick={() => onOpen(position.id)}
          current={position.id === currentId}
        />
      ))}
    </Card>
  );
}

export interface LibraryListProps {
  entries: readonly PositionListEntry[];
  /** The search draft (immediate): the results follow it deferred. */
  text: string;
  onText: (text: string) => void;
  sort: LibrarySort;
  onSort: (sort: LibrarySort) => void;
  /** The position open beside the list (≥ 840 px), or null. */
  currentId: string | null;
  onOpen: (id: string) => void;
}

export function LibraryList({
  entries,
  text,
  onText,
  sort,
  onSort,
  currentId,
  onOpen,
}: LibraryListProps) {
  const field = useRef<HTMLInputElement | null>(null);
  const results = useRef<HTMLDivElement | null>(null);
  const resultsId = useId();
  // L-2: the results render behind the keystrokes, never in front of them.
  const query = useDeferredValue(text);
  const asked = query.trim() !== '';
  const groups = groupPositions(entries, sort);
  const order = (
    <InlineSelect label="Order" value={sort} onChange={onSort} options={LIBRARY_SORTS} />
  );

  return (
    <>
      {/* `/` comes here instead of opening the search over the page (App.tsx). */}
      <div role="search" data-page-search="" onFocus={() => void loadResults()}>
        <SearchField
          ref={field}
          label="Search techniques, positions, concepts and rules"
          placeholder="Search"
          value={text}
          onChange={onText}
          controls={asked ? resultsId : undefined}
          onKeyDown={(event) => onFieldKey(event, field, results)}
        />
      </div>
      {asked ? (
        // Keys from the rows themselves; the wrapper is no control.
        <div
          ref={results}
          id={resultsId}
          className="lb-results"
          {...TYPEAHEAD_PROPS}
          onKeyDown={(event) => onResultKey(event, field, results)}
        >
          <Suspense fallback={<Spinner />}>
            <LibraryResults query={query} currentId={currentId} onOpenPosition={onOpen} />
          </Suspense>
        </div>
      ) : (
        <>
          <div className="lb-places">
            <LibraryPlaces />
          </div>
          {groups.map(({ kind, label, entries: rows }, i) => (
            <section key={kind} aria-label={label}>
              <div className="lb-head">
                <SectionLabel as="h2">{label}</SectionLabel>
                {i === 0 && order}
              </div>
              <PositionRows entries={rows} currentId={currentId} onOpen={onOpen} />
            </section>
          ))}
          <LibraryTools />
        </>
      )}
    </>
  );
}
