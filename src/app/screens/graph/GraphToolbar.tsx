/**
 * The band over the map (SPEC §7): the search, the filters, and "Tools", which
 * holds everything else the map can do (MapTools.tsx). Three controls, so that
 * the map stays the thing on the screen.
 *
 * It owns no state. The field is `ui.filters.search`, the words as they are
 * typed; what they find (MapSearch.tsx) and the desktop's tools hang under it,
 * as its children.
 */
import type { ReactNode, RefObject } from 'react';
import { haptic } from '../../pwa/haptics';
import { Icon, ListFilter } from '../../ui/icons';
import { SearchField } from '../../ui/kit/SearchField';

export interface GraphToolbarProps {
  /** The band element, measured into the camera's free rect (`freeRect.topPx`). */
  bandRef?: RefObject<HTMLElement | null>;
  /** The words, as typed (`ui.filters.search`). */
  search: string;
  onSearch(value: string): void;
  /** The field took the focus: its answers are fetched, and shown again. */
  onFind(): void;
  /** Why it cannot search now, or null: a hidden name is not to be found. */
  searchOff: string | null;
  /** Focus target for the `/` shortcut. */
  inputRef?: RefObject<HTMLInputElement | null>;
  /** The list of answers (MapSearch.tsx). */
  results: ReactNode;
  /** Concept + type filters that are on: the count on the button. */
  filterCount: number;
  onOpenFilters(): void;
  toolsRef?: RefObject<HTMLButtonElement | null>;
  toolsOpen: boolean;
  onTools(): void;
  /** The desktop's tools, under their button. */
  children?: ReactNode;
}

export function GraphToolbar({
  bandRef,
  search,
  onSearch,
  onFind,
  searchOff,
  inputRef,
  results,
  filterCount,
  onOpenFilters,
  toolsRef,
  toolsOpen,
  onTools,
  children,
}: GraphToolbarProps) {
  return (
    <header className="g-toolbar" ref={bandRef}>
      {/* The focus of the field bubbles; the list under it has its own. */}
      <div
        className="g-toolbar__find"
        onFocus={(event) => {
          if (event.target === inputRef?.current) onFind();
        }}
      >
        <SearchField
          ref={inputRef}
          value={search}
          onChange={onSearch}
          label="Search the map"
          placeholder={searchOff ?? 'Search the map'}
          disabled={searchOff !== null}
        />
        {results}
      </div>
      <button
        type="button"
        className={filterCount > 0 ? 'g-tool is-on' : 'g-tool'}
        aria-label={filterCount > 0 ? `Filters, ${filterCount} on` : 'Filters'}
        onClick={() => {
          haptic('tick');
          onOpenFilters();
        }}
      >
        <Icon icon={ListFilter} size={20} />
        {filterCount > 0 && <span className="g-tool__count">{filterCount}</span>}
      </button>
      <button
        ref={toolsRef}
        type="button"
        className={toolsOpen ? 'g-tool g-tool--word is-on' : 'g-tool g-tool--word'}
        aria-expanded={toolsOpen}
        onClick={() => {
          haptic('tick');
          onTools();
        }}
      >
        Tools
      </button>
      {children}
    </header>
  );
}
