/**
 * The search sheet, live (src/app/search/SearchSheet.tsx and SearchResults.tsx,
 * SPEC §7 "Search"): what it shows before a word, while typing and when nothing
 * says it; a concept that opens where it stands; the arrows, Enter and a letter;
 * what opening a result does to the page, the history entry and the sheet. The
 * kit Sheet is a plain box here (tests/sheet.test.tsx has the real one), the
 * rows come from this file, the router is real. What the search finds is
 * tests/search-deck.test.ts.
 */
import { readFileSync } from 'node:fs';
import { act, useEffect, type ReactNode } from 'react';
import { MemoryRouter, useLocation } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ConceptRow, TechniqueRow } from '../src/shared/types';
import type { SearchRows } from '../src/app/search/searchModel';
import { cascadedValue } from './helpers/cssCascade';
import { card, position, T0 } from './helpers/dedupDeck';
import { FakeElement, installFakeDom, reactProps } from './helpers/fakeDom';
import { TYPEAHEAD_ATTR } from '../src/app/ui/kit/typeahead';

const backdrop = vi.fn();

vi.mock('../src/app/ui/kit/Sheet', () => ({
  Sheet: (props: {
    open: boolean;
    title: string;
    historyKey?: string;
    snaps?: readonly string[];
    header?: ReactNode;
    children?: ReactNode;
  }) =>
    props.open ? (
      <div
        data-sheet={props.title}
        data-history={props.historyKey}
        data-snaps={props.snaps?.join(' ')}
      >
        {props.header}
        {props.children}
      </div>
    ) : null,
  moveSheetBackdrop: (...args: unknown[]) => {
    backdrop(...args);
  },
}));

/** Navigations asked for; `lands: false` = the page's code never arrives. */
const nav = { asked: [] as string[], lands: true };
vi.mock('../src/app/ui/layout/transitions', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/app/ui/layout/transitions')>();
  return {
    ...real,
    navigateUnderSheet: (...[navigate, to]: Parameters<typeof real.navigateUnderSheet>) => {
      nav.asked.push(to);
      if (nav.lands) real.navigateUnderSheet(navigate, to);
    },
  };
});

const rows: { current: SearchRows | undefined } = { current: undefined };
vi.mock('../src/app/search/searchData', () => ({ useSearchRows: () => rows.current }));

const { SearchSheet } = await import('../src/app/search/SearchSheet');
const { PER_GROUP } = await import('../src/app/search/SearchResults');
const { rememberOpened, searchRecents } = await import('../src/app/search/recents');
const { closeSearch, entryQuery, getSearch, openSearch, setSearchQuery } =
  await import('../src/app/search/searchStore');

const technique = (id: string, positionId: string, name: string, type = 'pass'): TechniqueRow =>
  card(id, positionId, name, type, null, null);

const concept = (id: string, name: string, description: string): ConceptRow => ({
  id,
  name,
  layer: 2,
  universal: 0,
  description,
  updated_at: T0,
  deleted_at: null,
});

const DECK: SearchRows = {
  positions: [position('half_guard_top', 'Half Guard Top'), position('mount', 'Mount')],
  techniques: [
    technique('knee_slide', 'half_guard_top', 'Knee Slide'),
    { ...technique('americana', 'mount', 'Americana', 'submission'), notes_md: '- Torque it' },
    ...Array.from({ length: 7 }, (_, i) =>
      technique(`underhook_${i}`, 'half_guard_top', `Underhook ${i}`),
    ),
  ],
  concepts: [
    concept('torque', 'Torque', 'Rotational force.\n\nTurn the limb like a key.'),
    concept('posture', 'Posture', 'Head over hips.'),
  ],
  links: [{ technique_id: 'americana', concept_id: 'torque', updated_at: T0, deleted_at: null }],
};

// ─── A live sheet ────────────────────────────────────────────────────────────

let dom: ReturnType<typeof installFakeDom>;
/** `location.pathname + search` of the router. */
let at = '';
const entry = { state: null as unknown };
let fine = false;

function Probe() {
  const { pathname, search } = useLocation();
  useEffect(() => {
    at = `${pathname}${search}`;
  }, [pathname, search]);
  return null;
}

beforeEach(() => {
  dom = installFakeDom();
  fine = false;
  entry.state = { usr: null, key: 'home', idx: 0, sheet: 'search' };
  Object.assign(globalThis.window, {
    location: { pathname: '/', search: '' },
    scrollY: 0,
    setTimeout,
    clearTimeout,
    matchMedia: () => ({
      matches: fine,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }),
    history: {
      get state() {
        return entry.state;
      },
      replaceState: (state: unknown) => {
        entry.state = state;
      },
    },
  });
  vi.spyOn(FakeElement.prototype, 'focus').mockImplementation(function (this: FakeElement) {
    dom.document.activeElement = this;
  });
  vi.spyOn(FakeElement.prototype, 'blur').mockImplementation(() => {
    dom.document.activeElement = null;
  });
  Object.assign(FakeElement.prototype, {
    querySelectorAll(this: FakeElement, selector: string) {
      return [...this.walk()].filter((el) => el.localName === selector);
    },
    click(this: FakeElement) {
      press(this);
    },
  });
  rows.current = DECK;
  nav.asked = [];
  nav.lands = true;
  backdrop.mockClear();
});

afterEach(() => {
  act(() => {
    closeSearch();
    searchRecents.set([]);
  });
  vi.restoreAllMocks();
  Reflect.deleteProperty(FakeElement.prototype, 'querySelectorAll');
  Reflect.deleteProperty(FakeElement.prototype, 'click');
  dom.uninstall();
});

const call = (el: FakeElement, handler: string, event: object = {}): void => {
  const fn = reactProps(el)[handler];
  if (typeof fn !== 'function') throw new Error(`no ${handler} on <${el.localName}>`);
  (fn as (event: object) => void)(event);
};
const press = (el: FakeElement): void => call(el, 'onClick');

/** A key as React hands it; returns whether the page's own effect was stopped. */
const key = (name: string, over: object = {}) => {
  const event = {
    key: name,
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    nativeEvent: { isComposing: false },
    prevented: false,
    preventDefault() {
      event.prevented = true;
    },
    ...over,
  };
  return event;
};

async function mount(query = '') {
  const { createRoot } = await import('react-dom/client');
  const container = dom.document.createElement('div');
  const root = createRoot(container as unknown as Element);
  function Live() {
    return (
      <MemoryRouter initialEntries={['/']}>
        <Probe />
        <Open />
      </MemoryRouter>
    );
  }
  act(() => openSearch(query));
  await act(async () => {
    root.render(<Live />);
    await Promise.resolve();
  });
  const all = (tag: string): FakeElement[] =>
    [...container.walk()].filter((el) => el !== container && el.localName === tag);
  const one = (what: string, found: FakeElement | undefined): FakeElement => {
    if (found === undefined) throw new Error(`no ${what} in: ${container.textContent}`);
    return found;
  };
  return {
    container,
    all,
    text: () => container.textContent,
    field: () => one('field', all('input')[0]),
    /** The row or button whose text starts so. */
    button: (text: string) =>
      one(
        text,
        all('button').find((el) => el.textContent.startsWith(text)),
      ),
    /** The box the results sit in: the one that hears their keys. */
    results: () =>
      one(
        'results box',
        all('div').find((el) => typeof reactProps(el).onTouchMove === 'function'),
      ),
    type: (words: string) =>
      act(() => {
        setSearchQuery(words);
      }),
    unmount: () => act(() => root.unmount()),
  };
}

/** The sheet as the host shows it: open while the store says so. */
function Open() {
  return <SearchSheet open={useOpen()} />;
}
const { useSearch } = await import('../src/app/search/searchStore');
const useOpen = (): boolean => useSearch().open;

// ─── What it shows ───────────────────────────────────────────────────────────

describe('the search sheet', () => {
  it('is one full-height sheet with its own history entry; its head is the field and Close', async () => {
    const m = await mount();
    const [sheet] = m.all('div');
    expect(sheet?.getAttribute('data-sheet')).toBe('Search');
    expect(sheet?.getAttribute('data-history')).toBe('search');
    expect(sheet?.getAttribute('data-snaps')).toBe('full');
    expect(m.field().getAttribute('aria-label')).toBe(
      'Search techniques, positions, concepts and rules',
    );
    act(() => {
      const close = m.all('button').find((el) => el.getAttribute('aria-label') === 'Close');
      if (close === undefined) throw new Error('no Close');
      press(close);
    });
    expect(getSearch().open).toBe(false);
    expect(m.text()).toBe('');
    m.unmount();
  });

  it('says it is loading before the deck is here', async () => {
    rows.current = undefined;
    const m = await mount();
    const status = m.all('div').find((el) => el.getAttribute('role') === 'status');
    expect(status?.getAttribute('aria-label')).toBe('Loading your deck');
    m.unmount();
  });

  it('before a word: how to ask, then what was opened from here last', async () => {
    const m = await mount();
    expect(m.text()).toContain('Find anything in your deck');
    act(() => {
      rememberOpened('technique:knee_slide');
      rememberOpened('technique:deleted_since');
      rememberOpened('position:mount');
    });
    expect(m.text()).not.toContain('Find anything');
    expect(m.text()).toContain('Recently opened');
    // The last one first; a card that is gone is simply not there.
    expect(
      m
        .all('button')
        .filter((el) => (el.getAttribute('class') ?? '').includes('k-row'))
        .map((el) => el.textContent),
    ).toEqual(['MountPosition · 1 technique', 'Knee SlideHalf Guard Top · Pass']);
    m.unmount();
  });

  it('results come in labelled groups, and a screen reader hears how many', async () => {
    const m = await mount('torque');
    const sections = m.all('section');
    expect(
      sections.map((el) => {
        const heading = [...el.walk()].find((node) => node.localName === 'h2');
        expect(el.getAttribute('aria-labelledby')).toBe(heading?.getAttribute('id'));
        return heading?.textContent;
      }),
    ).toEqual(['Concepts', 'Techniques']);
    const status = m.all('p').find((el) => el.getAttribute('role') === 'status');
    expect(status?.textContent).toBe('2 results');
    // The line that explains a hit marks the words that were found.
    const marks = m.all('mark').map((el) => el.textContent);
    expect(marks).toEqual(['Torque']);
    expect(m.button('Americana').textContent).toBe('AmericanaMount · SubmissionTorque it');
    m.type('');
    expect(status?.textContent).toBe('');
    m.unmount();
  });

  it('a long group shows five and says how many more; other words fold it again', async () => {
    const m = await mount('underhook');
    const names = () => m.all('button').filter((el) => el.textContent.startsWith('Underhook'));
    expect(PER_GROUP).toBe(5);
    expect(names()).toHaveLength(5);
    act(() => press(m.button('Show 2 more')));
    expect(names()).toHaveLength(7);
    expect(m.text()).not.toContain('more');
    m.type('underhoo');
    expect(names()).toHaveLength(5);
    m.unmount();
  });

  it('Back finds a group as it was left: open for the same words, folded for others (review 2026-12-17)', async () => {
    const names = (m: { all(tag: string): FakeElement[] }) =>
      m.all('button').filter((el) => el.textContent.startsWith('Underhook'));
    const m = await mount('underhook');
    act(() => press(m.button('Show 2 more')));
    expect(names(m)).toHaveLength(7);
    m.unmount();
    // A result opened, then Back: the sheet comes back on its entry, the same words in it.
    const back = await mount('underhook');
    expect(names(back)).toHaveLength(7);
    expect(back.text()).not.toContain('Show 2 more');
    back.unmount();
    // Other words on that entry are another list.
    const other = await mount('underhoo');
    expect(names(other)).toHaveLength(5);
    other.unmount();
  });

  it('a row opened from another entry carries the groups shown whole there too (review 2026-12-17)', async () => {
    // The wide Library's list stays mounted across its own entry and a
    // position's: what it shows unfolded goes on the entry a row leaves from.
    const m = await mount('underhook');
    act(() => press(m.button('Show 2 more')));
    entry.state = { usr: null, key: 'list', idx: 1, sheet: 'search' };
    await act(async () => {
      press(
        m.all('button').filter((el) => el.textContent.startsWith('Underhook'))[6] as FakeElement,
      );
      await Promise.resolve();
    });
    expect(entry.state).toMatchObject({
      key: 'list',
      searchMore: { query: 'underhook', kinds: ['technique'], surface: 'sheet' },
    });
    m.unmount();
  });

  it('Back gives the place back to results, never to "Recently opened", which comes back reordered (review 2026-12-17)', async () => {
    // A scroller of the fake DOM: the sheet's content, scrolled down.
    Object.assign(FakeElement.prototype, { closest: () => ({ scrollTop: 640 }) });
    try {
      const m = await mount('knee');
      await act(async () => {
        press(m.button('Knee Slide'));
        await Promise.resolve();
      });
      expect(entry.state).toMatchObject({ searchQuery: 'knee', searchTop: 640 });
      m.unmount();
      act(() => rememberOpened('position:mount'));
      entry.state = { usr: null, key: 'home', idx: 0, sheet: 'search' };
      const recents = await mount();
      await act(async () => {
        press(recents.button('Mount'));
        await Promise.resolve();
      });
      expect(at).toBe('/library/mount');
      expect(entry.state).not.toHaveProperty('searchTop');
      recents.unmount();
    } finally {
      Reflect.deleteProperty(FakeElement.prototype, 'closest');
    }
  });

  it('new words start their list at the top, the place Back gave back included (review 2026-12-17)', async () => {
    const content = { scrollTop: 0 };
    Object.assign(FakeElement.prototype, { closest: () => content });
    try {
      const m = await mount('knee');
      // Back onto the results, left 1007 px down (the host's `openSearch`
      // from the entry): given back, once.
      act(() => openSearch('knee', 1007));
      expect(content.scrollTop).toBe(1007);
      // Other words are another list: their best hits and headings first.
      m.type('knee slide');
      expect(content.scrollTop).toBe(0);
      // Scrolled down meanwhile, then other words again.
      content.scrollTop = 300;
      m.type('knee sli');
      expect(content.scrollTop).toBe(0);
      // The same words rendered again keep where the finger left them.
      content.scrollTop = 120;
      m.type('knee sli');
      expect(content.scrollTop).toBe(120);
      // A Back onto another entry, other words and a place at once: the place.
      act(() => openSearch('underhook', 640));
      expect(content.scrollTop).toBe(640);
      m.unmount();
    } finally {
      Reflect.deleteProperty(FakeElement.prototype, 'closest');
    }
  });

  it('nothing found: says so with the words; one letter off: says what is close', async () => {
    const m = await mount('zzzz');
    expect(m.text()).toContain('Nothing for “zzzz”');
    m.type('mounr');
    expect(m.text()).toContain('Nothing says “mounr”. Close to it:');
    expect(m.button('Mount')).toBeDefined();
    m.unmount();
  });
});

// ─── A concept ───────────────────────────────────────────────────────────────

describe('a concept in the results', () => {
  it('opens its definition where it stands, with the way to its techniques on the map', async () => {
    const m = await mount('torque');
    expect(m.button('Torque').getAttribute('aria-expanded')).toBe('false');
    act(() => press(m.button('Torque')));
    expect(m.button('Torque').getAttribute('aria-expanded')).toBe('true');
    const lines = m
      .all('p')
      .filter((el) => el.getAttribute('class') === 'se-def__line')
      .map((el) => el.textContent);
    expect(lines).toEqual(['Rotational force.', 'Turn the limb like a key.']);
    expect(at).toBe('/');
    expect(searchRecents.get()).toEqual(['concept:torque']);
    await act(async () => {
      press(m.button('See its technique on the map'));
      await Promise.resolve();
    });
    expect(at).toBe('/graph?concept=torque');
    m.unmount();
  });

  it('its definition stands clear of the name it hangs under', () => {
    // Its first line touched the row's box, closer to the name than its own lines are apart.
    const css = readFileSync(new URL('../src/app/search/search.css', import.meta.url), 'utf8');
    expect(cascadedValue(css, 'padding', { tag: 'div', classes: ['se-def'] })).toMatch(
      /^var\(--sp-2\) /,
    );
  });

  it('read from "Recently opened", it opens where it stands: the list moves next time (review 2026-12-17, E5)', async () => {
    act(() => {
      rememberOpened('concept:torque');
      rememberOpened('technique:knee_slide');
      rememberOpened('position:mount');
    });
    const m = await mount();
    const rows = (): string[] =>
      m
        .all('button')
        .filter((el) => (el.getAttribute('class') ?? '').includes('k-row'))
        .map((el) => el.textContent.split(/(?=[A-Z][a-z]+ ·)|Position|Half/)[0] ?? '');
    const before = rows();
    expect(before[0]).toMatch(/^Mount/);
    expect(before.at(-1)).toMatch(/^Torque/);
    act(() => press(m.button('Torque')));
    expect(m.button('Torque').getAttribute('aria-expanded')).toBe('true');
    expect(searchRecents.get()[0]).toBe('concept:torque');
    // Where the finger was: nothing moved.
    expect(rows()).toEqual(before);
    // The list shown again (words typed, then cleared): the last one read first.
    m.type('knee');
    m.type('');
    expect(rows()[0]).toMatch(/^Torque/);
    m.unmount();
  });

  it('closes on a second tap, and says when no technique carries it', async () => {
    const m = await mount('posture');
    act(() => press(m.button('Posture')));
    expect(m.text()).toContain('No technique is tagged with it yet.');
    expect(m.text()).not.toContain('on the map');
    act(() => press(m.button('Posture')));
    expect(m.text()).not.toContain('No technique is tagged');
    m.unmount();
  });
});

// ─── Opening a result ────────────────────────────────────────────────────────

describe('opening a result', () => {
  it('opens the page under the sheet, then closes; its entry keeps the words for Back', async () => {
    const m = await mount('knee');
    await act(async () => {
      press(m.button('Knee Slide'));
      await Promise.resolve();
    });
    expect(at).toBe('/technique/knee_slide');
    expect(getSearch().open).toBe(false);
    // The router's own fields and the sheet's mark survive beside the words.
    expect(entry.state).toEqual({
      usr: null,
      key: 'home',
      idx: 0,
      sheet: 'search',
      searchQuery: 'knee',
    });
    expect(entryQuery(entry.state)).toBe('knee');
    expect(searchRecents.get()).toEqual(['technique:knee_slide']);
    // The page behind is another one now: it recedes about its own top.
    expect(backdrop).toHaveBeenCalledTimes(1);
    m.unmount();
  });

  it('waits 400 ms at most for a page still loading, and a second tap meanwhile is none', async () => {
    const m = await mount('knee');
    vi.useFakeTimers();
    try {
      nav.lands = false;
      act(() => press(m.button('Knee Slide')));
      act(() => press(m.button('Knee Slide')));
      expect(nav.asked).toEqual(['/technique/knee_slide']);
      act(() => {
        vi.advanceTimersByTime(399);
      });
      expect(getSearch().open).toBe(true);
      act(() => {
        vi.advanceTimersByTime(1);
      });
      expect(getSearch().open).toBe(false);
      m.unmount();
    } finally {
      vi.useRealTimers();
    }
  });

  it('the place you are already at only closes the sheet', async () => {
    Object.assign(globalThis.window, { location: { pathname: '/library/mount', search: '' } });
    const m = await mount('mount');
    act(() => press(m.button('Mount')));
    expect(getSearch().open).toBe(false);
    expect(nav.asked).toEqual([]);
    // Nothing was opened over the sheet: its entry holds nothing to come back to.
    expect(entryQuery(entry.state)).toBe('');
    m.unmount();
  });
});

// ─── Keys ────────────────────────────────────────────────────────────────────

describe('the keyboard', () => {
  it('the results box is a type-ahead list: a key typed on a row is typing, no grade, no shortcut', async () => {
    const m = await mount('torque');
    expect(m.results().getAttribute(TYPEAHEAD_ATTR)).toBe('');
    m.unmount();
  });

  it('the arrows walk the results from the field and back', async () => {
    const m = await mount('torque');
    const down = key('ArrowDown');
    act(() => call(m.field(), 'onKeyDown', down));
    expect(down.prevented).toBe(true);
    const active = () => dom.document.activeElement;
    expect(active()).toBe(m.button('Torque'));
    act(() => call(m.results(), 'onKeyDown', key('ArrowDown')));
    expect(active()).toBe(m.button('Americana'));
    // The last one holds.
    act(() => call(m.results(), 'onKeyDown', key('ArrowDown')));
    expect(active()).toBe(m.button('Americana'));
    act(() => call(m.results(), 'onKeyDown', key('ArrowUp')));
    expect(active()).toBe(m.button('Torque'));
    act(() => call(m.results(), 'onKeyDown', key('ArrowUp')));
    expect(active()).toBe(m.field());
    m.unmount();
  });

  it('a letter on a result goes on in the field; a space or a shortcut does not', async () => {
    const m = await mount('torque');
    act(() => call(m.field(), 'onKeyDown', key('ArrowDown')));
    for (const event of [key(' '), key('Enter'), key('Tab'), key('c', { ctrlKey: true })]) {
      act(() => call(m.results(), 'onKeyDown', event));
      expect(dom.document.activeElement, event.key).toBe(m.button('Torque'));
      expect(event.prevented, event.key).toBe(false);
    }
    const letter = key('s');
    act(() => call(m.results(), 'onKeyDown', letter));
    expect(dom.document.activeElement).toBe(m.field());
    // The browser writes it there itself.
    expect(letter.prevented).toBe(false);
    m.unmount();
  });

  it('Enter opens the first result with a mouse, and on a phone only puts the keyboard away', async () => {
    const phone = await mount('knee');
    act(() => {
      phone.field().focus();
      call(phone.field(), 'onKeyDown', key('Enter'));
    });
    expect(dom.document.activeElement).toBeNull();
    expect(at).toBe('/');
    phone.unmount();

    fine = true;
    const desk = await mount('knee');
    await act(async () => {
      call(desk.field(), 'onKeyDown', key('Enter'));
      await Promise.resolve();
    });
    expect(at).toBe('/technique/knee_slide');
    desk.unmount();
  });

  it('an unfinished composition keeps its own Enter and arrows', async () => {
    const m = await mount('torque');
    const composing = key('ArrowDown', { nativeEvent: { isComposing: true } });
    act(() => call(m.field(), 'onKeyDown', composing));
    expect(composing.prevented).toBe(false);
    m.unmount();
  });

  it('scrolling the results with a finger puts the keyboard away', async () => {
    const m = await mount('torque');
    act(() => m.field().focus());
    act(() => call(m.results(), 'onTouchMove'));
    expect(dom.document.activeElement).toBeNull();
    m.unmount();
  });

  it('the keyboard comes up on an empty search; back on the results of a phone, it stays down', async () => {
    const empty = await mount();
    expect(empty.field().hasAttribute('autofocus')).toBe(true);
    empty.unmount();
    const back = await mount('knee');
    expect(back.field().hasAttribute('autofocus')).toBe(false);
    back.unmount();
    fine = true;
    const desk = await mount('knee');
    expect(desk.field().hasAttribute('autofocus')).toBe(true);
    desk.unmount();
  });
});
