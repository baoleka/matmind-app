/**
 * What to rehearse (SPEC §7 Rehearse): a sheet over the setup, so the list
 * never stands between the settings and Start. Free practice, then every
 * review card, the most due first; words in the field ask the app's one search
 * engine ("slx", a trigger, one letter wrong), best answer first.
 */
import { useMemo, useState } from 'react';
import type { CardEntry } from '../../db/repo';
import { techniqueDisplayName } from '../../../shared/names';
import { buildSearchIndex, lineAround, search, type SearchLine } from '../../../shared/search';
import { masteryLevel } from '../../../shared/srs';
import { useFinePointer } from '../../ui/hooks/useFinePointer';
import { Check, Eye, Icon } from '../../ui/icons';
import { CategoryAvatar } from '../../ui/kit/CategoryAvatar';
import { ListRow, RowGlyph } from '../../ui/kit/ListRow';
import { MasteryGlyph } from '../../ui/kit/MasteryGlyph';
import { SearchField } from '../../ui/kit/SearchField';
import { SectionLabel } from '../../ui/kit/SectionLabel';
import { Sheet } from '../../ui/kit/Sheet';
import { SEARCH_COPY } from '../../search/searchCopy';
import { DEFAULT_TECHNIQUE_TYPE } from '../technique/techniqueLogic';
import { REHEARSE_COPY as COPY } from './rehearseCopy';

export interface TechniquePickerProps {
  open: boolean;
  onClose: () => void;
  /** Every review card, the most due first. */
  cards: readonly CardEntry[];
  /** The chosen technique; null = free practice. */
  chosenId: string | null;
  onChoose: (id: string | null) => void;
}

interface Match {
  entry: CardEntry;
  /** The line that explains an answer its name does not. */
  line: SearchLine | null;
}

/** The cards a query finds; `near`: nothing says it, these are one letter away. */
export function matchCards(
  cards: readonly CardEntry[],
  index: ReturnType<typeof cardIndex>,
  query: string,
): { matches: readonly Match[]; near: boolean } {
  if (query.trim() === '') {
    return { matches: cards.map((entry) => ({ entry, line: null })), near: false };
  }
  const exact = search(index, query);
  const hits = exact.length > 0 ? exact : search(index, query, { loose: true });
  return {
    matches: hits.map(({ item, line }) => ({ entry: item, line })),
    near: exact.length === 0 && hits.length > 0,
  };
}

export function cardIndex(cards: readonly CardEntry[]) {
  return buildSearchIndex(
    cards.map((entry) => ({
      item: entry,
      name: entry.technique.name,
      context: [entry.position.name, entry.technique.type ?? ''],
      cues: [entry.technique.trigger ?? '', entry.technique.cue ?? ''],
    })),
  );
}

const CHOSEN = <Icon icon={Check} size={20} label={COPY.chosen} className="rh-check" />;

export function TechniqueList({
  cards,
  query,
  chosenId,
  onChoose,
}: Pick<TechniquePickerProps, 'cards' | 'chosenId' | 'onChoose'> & { query: string }) {
  const index = useMemo(() => cardIndex(cards), [cards]);
  const { matches, near } = useMemo(() => matchCards(cards, index, query), [cards, index, query]);
  const asked = query.trim();
  return (
    <>
      {asked === '' ? (
        <div className="rh-list k-list--wrap">
          <ListRow
            leading={<RowGlyph icon={Eye} />}
            primary={COPY.freePractice}
            secondary={COPY.freeHint}
            chevron={false}
            trailing={chosenId === null ? CHOSEN : undefined}
            onClick={() => onChoose(null)}
          />
        </div>
      ) : (
        <p className="rh-found" role="status">
          {matches.length === 0
            ? SEARCH_COPY.noneTitle(asked)
            : near
              ? SEARCH_COPY.near(asked)
              : SEARCH_COPY.results(matches.length)}
        </p>
      )}
      {asked === '' && matches.length > 0 && <SectionLabel as="h3">{COPY.byDue}</SectionLabel>}
      <div className="rh-list k-list--wrap k-list--virtual">
        {matches.map(({ entry, line }) => (
          <ListRow
            key={entry.technique.id}
            leading={<CategoryAvatar type={entry.technique.type ?? DEFAULT_TECHNIQUE_TYPE} />}
            primary={techniqueDisplayName(entry.technique)}
            secondary={
              <>
                {entry.position.name}
                {line !== null && <span className="rh-line">{lineAround(line).text}</span>}
              </>
            }
            chevron={false}
            trailing={
              <span className="rh-row__end">
                <MasteryGlyph status={entry.status} level={masteryLevel(entry.srs)} size={20} />
                {chosenId === entry.technique.id && CHOSEN}
              </span>
            }
            onClick={() => onChoose(entry.technique.id)}
          />
        ))}
      </div>
    </>
  );
}

export function TechniquePicker({
  open,
  onClose,
  cards,
  chosenId,
  onChoose,
}: TechniquePickerProps) {
  const [query, setQuery] = useState('');
  const finePointer = useFinePointer();
  const close = (): void => {
    setQuery('');
    onClose();
  };
  return (
    <Sheet
      open={open}
      onClose={close}
      title={COPY.choose}
      initialSnap="full"
      draggable={false}
      historyKey="rehearse-technique"
    >
      <SearchField
        label={COPY.search}
        value={query}
        onChange={setQuery}
        // On a touch screen the keyboard would cover the list, and most picks are in its first rows.
        autoFocus={finePointer}
      />
      <TechniqueList
        cards={cards}
        query={query}
        chosenId={chosenId}
        onChoose={(id) => {
          onChoose(id);
          close();
        }}
      />
    </Sheet>
  );
}
