/**
 * The search's answers (SPEC §7 "Search"), drawn as the rest of the app draws
 * these things: a technique is its line's stop, a position its station, a
 * concept and a rule a quiet glyph. A row opens its place, but a concept: it
 * has no page of its own, so its definition opens where it stands, with the
 * way to its techniques on the map when it has any. On the map itself
 * (graph/MapSearch.tsx) that way is the row (`onConcept`).
 */
import { useId, useState } from 'react';
import { techniqueDisplayName } from '../../shared/names';
import { notesLines } from '../../shared/markdown';
import { countNoun } from '../../shared/plural';
import { lineAround, type SearchHit, type SearchLine } from '../../shared/search';
import { DEFAULT_TECHNIQUE_TYPE, layerName } from '../screens/technique/techniqueLogic';
import { positionKindLabel } from '../ui/category';
import { Lightbulb, Scale, Search } from '../ui/icons';
import { Button } from '../ui/kit/Button';
import { CategoryAvatar } from '../ui/kit/CategoryAvatar';
import { EmptyState } from '../ui/kit/EmptyState';
import { ListRow, RowGlyph } from '../ui/kit/ListRow';
import { PositionAvatar } from '../ui/kit/PositionAvatar';
import { SectionLabel } from '../ui/kit/SectionLabel';
import { TextLink } from '../ui/kit/TextLink';
import { SEARCH_COPY as COPY } from './searchCopy';
import {
  techniqueWhere,
  type SearchEntry,
  type SearchGroup,
  type SearchResults as Results,
} from './searchModel';
import { keepUnfoldedHere, unfoldedHere, type UnfoldSurface } from './searchStore';

/** Rows a group shows before "Show N more". */
export const PER_GROUP = 5;

type ConceptEntry = Extract<SearchEntry, { kind: 'concept' }>;

export interface ResultActions {
  /** Opens the entry's place. */
  onOpen: (entry: SearchEntry) => void;
  /** What a concept's row does where its definition is not what is asked for. */
  onConcept?: (entry: ConceptEntry) => void;
  /** A concept's definition was opened (it counts as opened). */
  onRead: (entry: SearchEntry) => void;
  /** A concept's techniques on the map. */
  onMap: (entry: ConceptEntry) => void;
  /** The entry that is open beside the results (the Library's list pane). */
  currentKey?: string;
}

/** The line that explains a hit, its words from the query set in weight. */
export function FoundLine({ line }: { line: SearchLine }) {
  const { text, marks } = lineAround(line);
  const parts = marks.map(([at, end], i) => ({
    before: text.slice(marks[i - 1]?.[1] ?? 0, at),
    word: text.slice(at, end),
    at,
  }));
  return (
    <span className="se-line">
      {parts.map(({ before, word, at }) => (
        <span key={at}>
          {before}
          <mark className="se-mark">{word}</mark>
        </span>
      ))}
      {text.slice(marks[marks.length - 1]?.[1] ?? 0)}
    </span>
  );
}

function Under({ where, line }: { where: string; line: SearchLine | null }) {
  return (
    <>
      <span className="se-where">{where}</span>
      {line !== null && <FoundLine line={line} />}
    </>
  );
}

function ConceptRow({
  entry,
  line,
  onRead,
  onMap,
}: {
  entry: ConceptEntry;
  line: SearchLine | null;
  onRead: ResultActions['onRead'];
  onMap: ResultActions['onMap'];
}) {
  const [open, setOpen] = useState(false);
  const { concept, onMap: techniques } = entry;
  return (
    <>
      <ListRow
        leading={<RowGlyph icon={Lightbulb} />}
        primary={concept.name}
        secondary={<Under where={layerName(concept.layer)} line={open ? null : line} />}
        expanded={open}
        separator={open ? 'none' : 'inset'}
        onClick={() => {
          if (!open) onRead(entry);
          setOpen(!open);
        }}
      />
      {open && (
        <div className="se-def">
          {notesLines(concept.description).map((text, i) => (
            <p key={i} className="se-def__line">
              {text}
            </p>
          ))}
          {techniques > 0 ? (
            <TextLink onClick={() => onMap(entry)}>{COPY.onMap(techniques)}</TextLink>
          ) : (
            <p className="se-def__none">{COPY.noTechnique}</p>
          )}
        </div>
      )}
    </>
  );
}

function ResultRow({
  hit,
  onOpen,
  onConcept,
  onRead,
  onMap,
  currentKey,
}: { hit: SearchHit<SearchEntry> } & ResultActions) {
  const { item, line } = hit;
  switch (item.kind) {
    case 'technique': {
      const { technique, position } = item;
      // An untyped technique is a `transition` everywhere (its stop on the map).
      const type = technique.type?.trim() ?? '';
      return (
        <ListRow
          leading={<CategoryAvatar type={type === '' ? DEFAULT_TECHNIQUE_TYPE : type} />}
          primary={techniqueDisplayName(technique)}
          secondary={<Under where={techniqueWhere(technique, position)} line={line} />}
          onClick={() => onOpen(item)}
        />
      );
    }
    case 'position':
      return (
        <ListRow
          leading={<PositionAvatar position={item.position} />}
          primary={item.position.name}
          secondary={
            <Under
              where={`${positionKindLabel(item.position)} · ${countNoun(item.techniques, 'technique')}`}
              line={line}
            />
          }
          onClick={() => onOpen(item)}
          current={item.key === currentKey}
        />
      );
    case 'concept':
      if (onConcept === undefined) {
        return <ConceptRow entry={item} line={line} onRead={onRead} onMap={onMap} />;
      }
      return (
        <ListRow
          leading={<RowGlyph icon={Lightbulb} />}
          primary={item.concept.name}
          secondary={<Under where={countNoun(item.onMap, 'technique')} line={line} />}
          onClick={() => onConcept(item)}
        />
      );
    case 'rule':
      return (
        <ListRow
          leading={<RowGlyph icon={Scale} />}
          primary={item.page.name}
          secondary={<Under where={item.page.hint} line={line} />}
          onClick={() => onOpen(item)}
        />
      );
  }
}

function ResultGroup({
  group,
  all,
  onMore,
  ...actions
}: { group: SearchGroup; all: boolean; onMore: () => void } & ResultActions) {
  const headingId = useId();
  const shown = all ? group.hits : group.hits.slice(0, PER_GROUP);
  const left = group.hits.length - shown.length;
  return (
    <section aria-labelledby={headingId}>
      <SectionLabel as="h2" id={headingId}>
        {COPY.groups[group.kind]}
      </SectionLabel>
      <div className="se-list k-list--wrap">
        {shown.map((hit) => (
          <ResultRow key={hit.item.key} hit={hit} {...actions} />
        ))}
      </div>
      {left > 0 && (
        <Button variant="ghost" full onClick={onMore}>
          {COPY.more(left)}
        </Button>
      )}
    </section>
  );
}

export function SearchResults({
  results,
  query,
  surface,
  onOpen,
  onConcept,
  onMap,
  ...actions
}: {
  results: Results;
  query: string;
  /** Which list this is: each keeps its own unfolded groups (`UnfoldSurface`). */
  surface: UnfoldSurface;
} & ResultActions) {
  // The groups this list shows whole, for these words (each surface keys it by
  // them): read from the history entry it opens on, so Back finds them as they
  // were left, and written on the entry current when a row takes the owner
  // away, whichever it is — a wide Library's list is left from its own entry
  // and from a position's (review 2026-12-17).
  const [unfolded, setUnfolded] = useState<readonly string[]>(() => unfoldedHere(query, surface));
  const leaving =
    <A extends unknown[]>(go: (...args: A) => void) =>
    (...args: A): void => {
      keepUnfoldedHere(query, surface, unfolded);
      go(...args);
    };
  if (results.groups.length === 0) {
    return <EmptyState icon={Search} title={COPY.noneTitle(query.trim())} body={COPY.none} />;
  }
  return (
    <>
      {results.near && <p className="se-near">{COPY.near(query.trim())}</p>}
      {results.groups.map((group) => (
        <ResultGroup
          key={group.kind}
          group={group}
          all={unfolded.includes(group.kind)}
          onMore={() => {
            setUnfolded((was) => (was.includes(group.kind) ? was : [...was, group.kind]));
            keepUnfoldedHere(query, surface, [group.kind]);
          }}
          {...actions}
          onOpen={leaving(onOpen)}
          onConcept={onConcept === undefined ? undefined : leaving(onConcept)}
          onMap={leaving(onMap)}
        />
      ))}
    </>
  );
}

/** Nothing typed yet: what was opened from here last, or how to ask. */
export function SearchStart({
  recent,
  ...actions
}: { recent: readonly SearchEntry[] } & ResultActions) {
  const headingId = useId();
  if (recent.length === 0) {
    return <EmptyState icon={Search} title={COPY.hintTitle} body={COPY.hint} />;
  }
  return (
    <section aria-labelledby={headingId}>
      <SectionLabel as="h2" id={headingId}>
        {COPY.recent}
      </SectionLabel>
      <div className="se-list k-list--wrap">
        {recent.map((item) => (
          <ResultRow key={item.key} hit={{ item, tier: 0, line: null }} {...actions} />
        ))}
      </div>
    </section>
  );
}
