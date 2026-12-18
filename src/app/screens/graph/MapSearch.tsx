/**
 * What the words over the map find (SPEC §7 "Search"), as a list under the
 * field: the app's one search (src/app/search), asked only about what the map
 * shows. A technique opens its sheet and a position its strip, wherever the
 * camera was; a concept lights its techniques. Meanwhile the map dims what the
 * words do not find, the concepts' techniques included (`filters/found`).
 *
 * It takes no tap away from the map: there is no veil, and a press beside the
 * list closes it and does what it does. The words stay, and so does the
 * dimming, until something is opened or they are cleared. While the map waits
 * for an end (dock.ts), a technique or a position found here is that end.
 *
 * Keyboard, as in the search of the other screens: ↓ goes to the list, ↑ ↓ walk
 * it, Enter opens the first answer, Escape comes back to the field; a letter
 * typed on a row goes on in the field.
 *
 * Loaded with the first focus of the field.
 */
import {
  useEffect,
  useEffectEvent,
  useId,
  useMemo,
  useRef,
  type KeyboardEvent as ReactKeyboardEvent,
  type RefObject,
} from 'react';
import { isOnMap } from '../../../shared/graph';
import { countNoun } from '../../../shared/plural';
import { haptic } from '../../pwa/haptics';
import { rememberOpened } from '../../search/recents';
import { useSearchRows } from '../../search/searchData';
import {
  buildDeckIndex,
  countHits,
  searchDeck,
  type DeckIndex,
  type SearchEntry,
  type SearchKind,
  type SearchResults as Results,
  type SearchRows,
} from '../../search/searchModel';
import { SearchResults } from '../../search/SearchResults';
import { openSearch } from '../../search/searchStore';
import { getFinePointer } from '../../ui/hooks/useFinePointer';
import { Icon, Search } from '../../ui/icons';
import { ListRow } from '../../ui/kit/ListRow';
import { TextLink } from '../../ui/kit/TextLink';
import { openOrPick } from './dock';
import { useGraphStoreApi } from './useGraphStore';
import { TYPEAHEAD_PROPS } from '../../ui/kit/typeahead';
// Registers the lazy mode slices before this chunk can dispatch (store/registry.ts).
import './store/modeSlices';
import '../../search/search.css';

/** The rules are not on the map. */
const KINDS: readonly SearchKind[] = ['technique', 'position', 'concept'];

/** A pause in the typing before the map dims: every key would flash it. */
export const SETTLE_MS = 200;

export interface MapDeck {
  index: DeckIndex;
  /** The techniques on the map that carry a concept. */
  tagged: ReadonlyMap<string, readonly string[]>;
}

/** The deck as the map shows it: no reference pages, no card off the map, no concept without one on it. */
export function mapDeck(rows: SearchRows): MapDeck {
  const positions = rows.positions.filter((position) => position.kind === 'position');
  const byId = new Map(positions.map((position) => [position.id, position]));
  const techniques = rows.techniques.filter((technique) => {
    const position = byId.get(technique.position_id);
    return position !== undefined && isOnMap(technique, position);
  });
  const shown = new Set(techniques.map((technique) => technique.id));
  const tagged = new Map<string, string[]>();
  for (const { concept_id: concept, technique_id: technique } of rows.links) {
    if (!shown.has(technique)) continue;
    const list = tagged.get(concept);
    if (list === undefined) tagged.set(concept, [technique]);
    else list.push(technique);
  }
  const concepts = rows.concepts.filter((concept) => tagged.has(concept.id));
  return { index: buildDeckIndex({ ...rows, positions, techniques, concepts }), tagged };
}

/** The map's nodes the results stand for: what stays lit. */
export function foundIds(results: Results, tagged: MapDeck['tagged']): ReadonlySet<string> {
  return new Set(
    results.groups.flatMap(({ hits }) =>
      hits.flatMap(({ item }) => {
        if (item.kind === 'technique') return [item.technique.id];
        if (item.kind === 'position') return [item.position.id];
        return item.kind === 'concept' ? (tagged.get(item.concept.id) ?? []) : [];
      }),
    ),
  );
}

export interface MapSearchProps {
  query: string;
  /** Shown; put away, the words still dim the map. */
  open: boolean;
  field: RefObject<HTMLInputElement | null>;
  onClose(): void;
}

export function MapSearch({ query, open, field, onClose }: MapSearchProps) {
  const store = useGraphStoreApi();
  const { dispatch } = store;
  const id = useId();
  const list = useRef<HTMLDivElement | null>(null);
  const rows = useSearchRows();
  const deck = useMemo(() => (rows === undefined ? null : mapDeck(rows)), [rows]);
  const results = useMemo(
    () => (deck === null ? null : searchDeck(deck.index, query, KINDS)),
    [deck, query],
  );
  const found = useMemo(
    () => (deck === null || results === null ? null : foundIds(results, deck.tagged)),
    [deck, results],
  );

  useEffect(() => {
    if (found === null) return undefined;
    const timer = setTimeout(() => dispatch({ type: 'filters/found', ids: found }), SETTLE_MS);
    return () => clearTimeout(timer);
  }, [dispatch, found]);

  const buttonsOf = (): HTMLButtonElement[] =>
    list.current === null ? [] : [...list.current.querySelectorAll<HTMLButtonElement>('button')];
  const firstRow = (): HTMLButtonElement | null =>
    list.current?.querySelector<HTMLButtonElement>('button.k-row') ?? null;

  // The field is the toolbar's: its keys are read here, where the list is.
  const onFieldKey = useEffectEvent((event: KeyboardEvent) => {
    if (event.isComposing || !open) return;
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      firstRow()?.focus();
    } else if (event.key === 'Enter') {
      event.preventDefault();
      if (getFinePointer()) firstRow()?.click();
      else field.current?.blur();
    }
  });
  const onPress = useEffectEvent((event: PointerEvent) => {
    const at = event.target;
    if (!(at instanceof Node) || list.current === null) return;
    if (list.current.contains(at) || field.current?.parentElement?.contains(at) === true) return;
    field.current?.blur();
    onClose();
  });
  useEffect(() => {
    const input = field.current;
    input?.addEventListener('keydown', onFieldKey);
    return () => input?.removeEventListener('keydown', onFieldKey);
  }, [field]);
  useEffect(() => {
    if (!open) return undefined;
    window.addEventListener('pointerdown', onPress, true);
    return () => window.removeEventListener('pointerdown', onPress, true);
  }, [open]);

  const shown = open && deck !== null && results !== null && found !== null;
  // The field names its list only while there is one: an `aria-controls` with
  // nothing behind it is an error to a screen reader.
  useEffect(() => {
    const input = field.current;
    if (!shown || input === null) return undefined;
    input.setAttribute('aria-controls', id);
    return () => {
      input.removeAttribute('aria-controls');
    };
  }, [field, id, shown]);

  if (!shown) return null;

  const onListKey = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const buttons = buttonsOf();
      const at = buttons.findIndex((button) => button === document.activeElement);
      const next = event.key === 'ArrowDown' ? buttons[at + 1] : buttons[at - 1];
      if (next !== undefined) next.focus();
      else if (event.key === 'ArrowUp') field.current?.focus();
    } else if (event.key === 'Escape') {
      // Not the map's: GraphKeys reads a handled Escape as none.
      event.preventDefault();
      field.current?.focus();
    } else if (event.key.length === 1 && event.key !== ' ') {
      field.current?.focus();
    }
  };

  /** Something is opened: the words have done their work. */
  const leave = (entry: SearchEntry): void => {
    haptic('tick');
    rememberOpened(entry.key);
    field.current?.blur();
    dispatch({ type: 'filters/search', value: '' });
  };
  const asked = query.trim();
  return (
    <div
      id={id}
      ref={list}
      className="g-find"
      {...TYPEAHEAD_PROPS}
      onKeyDown={onListKey}
      onTouchMove={() => {
        if (document.activeElement === field.current) field.current?.blur();
      }}
    >
      <div className="g-find__head">
        <p role="status">
          {results.groups.length === 0
            ? `Nothing on the map for “${asked}”`
            : `${countNoun(countHits(results), 'result')} on the map`}
        </p>
        {results.groups.length > 0 && (
          <TextLink
            onClick={() => {
              dispatch({ type: 'filters/found', ids: found });
              dispatch({ type: 'filters/show' });
              field.current?.blur();
              onClose();
            }}
          >
            Show them all
          </TextLink>
        )}
      </div>
      {results.groups.length > 0 && (
        <SearchResults
          key={query}
          results={results}
          query={query}
          surface="map"
          onOpen={(entry) => {
            leave(entry);
            if (entry.kind === 'technique') {
              dispatch(openOrPick(store.getState(), entry.technique.id));
            } else if (entry.kind === 'position') {
              dispatch(openOrPick(store.getState(), entry.position.id));
            }
          }}
          onConcept={(entry) => {
            leave(entry);
            dispatch({ type: 'filters/concept', ids: [entry.concept.id] });
          }}
          onRead={() => undefined}
          onMap={() => undefined}
        />
      )}
      <ListRow
        leading={
          <span className="se-glyph">
            <Icon icon={Search} size={24} />
          </span>
        }
        primary={`Search everything for “${asked}”`}
        separator="none"
        onClick={() => {
          haptic('tick');
          onClose();
          openSearch(query);
        }}
      />
    </div>
  );
}
