/**
 * The words over the map (src/app/screens/graph/MapSearch.tsx, SPEC §7
 * "Search"): what of the deck they are asked about, what stays lit, and the
 * list of answers live on the fake DOM against the real reducer: a row opens
 * its thing (or is the end the map waits for), a concept lights its
 * techniques, the map dims after a pause, and the keys and presses around it.
 * What the words find is the app's one search: tests/search-deck.test.ts.
 */
import { readFileSync } from 'node:fs';
import { act, useRef, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PositionRow, TechniqueRow } from '../src/shared/types';
import type { GraphUi } from '../src/app/screens/graph/graphStore';
import { searchRecents } from '../src/app/search/recents';
import { searchDeck, type SearchKind, type SearchRows } from '../src/app/search/searchModel';
import { closeSearch, getSearch } from '../src/app/search/searchStore';
import {
  GraphStoreProvider,
  useGraphUi,
  type GraphStore,
} from '../src/app/screens/graph/useGraphStore';
import {
  FakeElement,
  FakeNode,
  fireListeners,
  installFakeDom,
  reactProps,
  recordListeners,
  type RecordedListener,
} from './helpers/fakeDom';
import { SEED, seedTechnique, seedView } from './helpers/graphHarness';
import { after, storeOf } from './helpers/mapRender';
import { TYPEAHEAD_ATTR } from '../src/app/ui/kit/typeahead';

const ROWS: SearchRows = {
  positions: SEED.positions.filter((row) => row.deleted_at === null),
  techniques: SEED.techniques.filter((row) => row.deleted_at === null),
  concepts: SEED.concepts.filter((row) => row.deleted_at === null),
  links: SEED.technique_concepts.filter((row) => row.deleted_at === null),
};
const rows: { current: SearchRows | undefined } = { current: undefined };
vi.mock('../src/app/search/searchData', () => ({ useSearchRows: () => rows.current }));

const { MapSearch, SETTLE_MS, foundIds, mapDeck } =
  await import('../src/app/screens/graph/MapSearch');

const view = seedView();
const KINDS: readonly SearchKind[] = ['technique', 'position', 'concept'];
const READY: Partial<GraphUi> = { ready: true, layoutStatus: 'ready' };

// ─── What of the deck, and what stays lit ────────────────────────────────────

describe('the deck as the map shows it', () => {
  const found = (query: string, deck: SearchRows = ROWS): string[] => {
    const { index, tagged } = mapDeck(deck);
    return [...foundIds(searchDeck(index, query, KINDS), tagged)].sort();
  };

  it('is the map’s own: every technique and position it draws, and no more', () => {
    const { index } = mapDeck(ROWS);
    const drawn = [...view.nodes.values()];
    const ids = (kind: string): string[] =>
      drawn.flatMap((node) => (node.kind === kind ? [node.id] : [])).sort();
    const entries = [...index.byKey.values()];
    expect(entries.flatMap((e) => (e.kind === 'technique' ? [e.technique.id] : [])).sort()).toEqual(
      ids('option'),
    );
    expect(entries.flatMap((e) => (e.kind === 'position' ? [e.position.id] : [])).sort()).toEqual(
      ids('position'),
    );
  });

  it('no reference page, no card kept for its notes, no technique of a page that is no position', () => {
    const page: PositionRow = {
      ...(ROWS.positions[0] as PositionRow),
      id: 'theory',
      name: 'Zebra Theory',
      kind: 'thematic',
    };
    const over = (id: string, patch: Partial<TechniqueRow>): TechniqueRow => ({
      ...seedTechnique('knee_slide'),
      id,
      name: `Zebra ${id}`,
      ...patch,
    });
    const deck: SearchRows = {
      ...ROWS,
      positions: [...ROWS.positions, page],
      techniques: [
        ...ROWS.techniques,
        over('on_the_map', {}),
        over('reference_page', { type: 'reference' }),
        over('notes_only', { in_gameplan: 0 }),
        over('of_the_page', { position_id: 'theory' }),
      ],
    };
    expect(found('zebra', deck)).toEqual(['on_the_map']);
  });

  it('finds by name, type, notes and concept, as the old search of the map did', () => {
    expect(found('knee slide')).toContain('knee_slide');
    const sweeps = [...view.nodes.values()].filter((node) => node.type === 'sweep');
    expect(sweeps.length).toBeGreaterThan(1);
    for (const sweep of sweeps) expect(found('sweep')).toContain(sweep.id);
    // A concept lights every technique of the map that carries it.
    const concept = view.concepts.find((c) => c.nodes.length > 2);
    if (concept === undefined) throw new Error('seed: no concept with three techniques');
    for (const id of concept.nodes) expect(found(concept.name)).toContain(id);
    const deck: SearchRows = {
      ...ROWS,
      techniques: ROWS.techniques.map((row) =>
        row.id === 'knee_slide' ? { ...row, notes_md: '- Never let the zygote breathe' } : row,
      ),
    };
    expect(found('zygote', deck)).toEqual(['knee_slide']);
  });

  it('a position stays lit by itself; words that say nothing light nothing', () => {
    expect(found('mount')).toContain('mount');
    expect(found('qqqqqq')).toEqual([]);
  });

  it('a concept no technique of the map carries is not offered; the rules are not on the map', () => {
    const concept = ROWS.concepts[0];
    if (concept === undefined) throw new Error('seed: no concept');
    const deck: SearchRows = {
      ...ROWS,
      concepts: [...ROWS.concepts, { ...concept, id: 'zebra', name: 'Zebra' }],
    };
    const { index } = mapDeck(deck);
    expect(searchDeck(index, 'zebra', KINDS).groups).toEqual([]);
    expect(searchDeck(index, 'heel hook', KINDS).groups.map((g) => g.kind)).not.toContain('rule');
  });
});

// ─── The list, live ──────────────────────────────────────────────────────────

let dom: ReturnType<typeof installFakeDom>;
let onWindow: RecordedListener[];
const onElements = new Map<FakeElement, RecordedListener[]>();
let fine = false;

beforeEach(() => {
  vi.useFakeTimers();
  dom = installFakeDom();
  fine = false;
  rows.current = ROWS;
  Object.assign(globalThis.window, {
    matchMedia: () => ({
      matches: fine,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }),
  });
  onWindow = recordListeners(globalThis.window);
  vi.stubGlobal('Node', FakeNode);
  vi.spyOn(FakeElement.prototype, 'focus').mockImplementation(function (this: FakeElement) {
    dom.document.activeElement = this;
  });
  vi.spyOn(FakeElement.prototype, 'blur').mockImplementation(function (this: FakeElement) {
    if (dom.document.activeElement === this) dom.document.activeElement = null;
  });
  onElements.clear();
  Object.assign(FakeElement.prototype, {
    addEventListener(
      this: FakeElement,
      type: string,
      listener: (event: unknown) => void,
      capture = false,
    ) {
      onElements.set(this, [...(onElements.get(this) ?? []), { type, listener, capture }]);
    },
    querySelector(this: FakeElement, selector: string) {
      const [tag, cls] = selector.split('.');
      return (
        [...this.walk()].find(
          (el) =>
            el.localName === tag &&
            (cls === undefined || (el.getAttribute('class') ?? '').split(' ').includes(cls)),
        ) ?? null
      );
    },
    querySelectorAll(this: FakeElement, selector: string) {
      return [...this.walk()].filter((el) => el.localName === selector);
    },
    click(this: FakeElement) {
      (reactProps(this).onClick as () => void)();
    },
  });
  Object.defineProperty(FakeElement.prototype, 'parentElement', {
    configurable: true,
    get(this: FakeElement) {
      return this.parentNode;
    },
  });
});

afterEach(() => {
  act(() => {
    closeSearch();
    searchRecents.set([]);
  });
  for (const key of [
    'addEventListener',
    'querySelector',
    'querySelectorAll',
    'click',
    'parentElement',
  ]) {
    Reflect.deleteProperty(FakeElement.prototype, key);
  }
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  dom.uninstall();
  vi.useRealTimers();
});

const selectSearch = (s: GraphUi): string => s.filters.search;

/** The field and its list as GraphScreen mounts them: none without a word. */
function Band() {
  const field = useRef<HTMLInputElement | null>(null);
  const query = useGraphUi(selectSearch);
  const [open, setOpen] = useState(true);
  return (
    <div>
      <label>
        <input ref={field} />
      </label>
      {query.trim() !== '' && (
        <MapSearch query={query} open={open} field={field} onClose={() => setOpen(false)} />
      )}
    </div>
  );
}

interface Live {
  store: GraphStore;
  ui(): GraphUi;
  text(): string;
  field: FakeElement;
  /** The list, or null when it is put away. */
  list(): FakeElement | null;
  rows(): FakeElement[];
  row(start: string): FakeElement;
  press(start: string): void;
  type(words: string): void;
  key(name: string): { prevented: boolean };
  unmount(): void;
}

async function mount(words: string, state: GraphUi = after(view, READY, [])): Promise<Live> {
  const { createRoot } = await import('react-dom/client');
  const container = dom.document.createElement('div');
  const root = createRoot(container as unknown as Element);
  const store = storeOf(state, view);
  store.dispatch({ type: 'filters/search', value: words });
  await act(async () => {
    root.render(
      <GraphStoreProvider store={store}>
        <Band />
      </GraphStoreProvider>,
    );
    await Promise.resolve();
  });
  const field = [...container.walk()].find((el) => el.localName === 'input');
  if (field === undefined) throw new Error('no field');
  const list = (): FakeElement | null => container.byClass('g-find');
  const buttons = (): FakeElement[] =>
    list() === null
      ? []
      : [...(list() as FakeElement).walk()].filter((el) => el.localName === 'button');
  const row = (start: string): FakeElement => {
    const el = buttons().find((b) => b.textContent.startsWith(start));
    if (el === undefined) throw new Error(`no "${start}" in: ${container.textContent}`);
    return el;
  };
  const event = (name: string) => {
    const e = {
      key: name,
      ctrlKey: false,
      metaKey: false,
      altKey: false,
      isComposing: false,
      prevented: false,
      preventDefault() {
        e.prevented = true;
      },
    };
    return e;
  };
  return {
    store,
    ui: () => store.getState(),
    text: () => container.textContent,
    field,
    list,
    rows: () => buttons().filter((b) => (b.getAttribute('class') ?? '').includes('k-row')),
    row,
    press: (start) => {
      act(() => (reactProps(row(start)).onClick as () => void)());
    },
    type: (value) => {
      act(() => store.dispatch({ type: 'filters/search', value }));
    },
    key(name) {
      const e = event(name);
      const inField = dom.document.activeElement === field;
      act(() => {
        if (inField) fireListeners(onElements.get(field) ?? [], 'keydown', e);
        else (reactProps(list() as FakeElement).onKeyDown as (e: unknown) => void)(e);
      });
      return e;
    },
    unmount: () => act(() => root.unmount()),
  };
}

describe('the answers over the map', () => {
  it('are said and listed as everywhere else, with how many', async () => {
    const live = await mount('knee slide');
    const list = live.list() as FakeElement;
    const said = [...list.walk()].find((el) => el.getAttribute('role') === 'status');
    expect(said?.textContent).toMatch(/^\d+ results? on the map$/);
    expect(live.row('Knee Slide').textContent).toContain('Half Guard Top · Pass');
    live.unmount();
  });

  it('the map dims once the typing pauses, not at every letter', async () => {
    const live = await mount('kne');
    act(() => void vi.advanceTimersByTime(SETTLE_MS - 50));
    live.type('knee slide');
    act(() => void vi.advanceTimersByTime(SETTLE_MS - 50));
    expect(live.ui().found).toBeNull();
    act(() => void vi.advanceTimersByTime(50));
    expect(live.ui().found?.has('knee_slide')).toBe(true);
    expect(live.ui().expanded.size, 'a search opens nothing by itself').toBe(0);
    live.unmount();
  });

  it('a technique opens its sheet, and the words have done their work', async () => {
    const live = await mount('knee slide');
    act(() => void vi.advanceTimersByTime(SETTLE_MS));
    live.field.focus();
    live.press('Knee Slide');
    expect(live.ui().sheet).toMatchObject({ kind: 'technique', id: 'knee_slide' });
    expect(live.ui()).toMatchObject({ filters: { search: '' }, found: null });
    expect(live.list()).toBeNull();
    expect(dom.document.activeElement).toBeNull();
    expect(searchRecents.get()[0]).toBe('technique:knee_slide');
    live.unmount();
  });

  it('a position opens its techniques', async () => {
    const live = await mount('half guard top');
    live.press('Half Guard Top');
    expect(live.ui().selected).toBe('half_guard_top');
    expect(live.ui().expanded.has('half_guard_top')).toBe(true);
    expect(live.ui().filters.search).toBe('');
    live.unmount();
  });

  it('a concept lights its techniques: the filter, as one picks it in the filters', async () => {
    const concept = view.concepts.find((c) => c.nodes.length > 2);
    if (concept === undefined) throw new Error('seed: no concept');
    const live = await mount(concept.name);
    live.press(concept.name);
    expect(live.ui().filters).toMatchObject({ search: '', conceptIds: [concept.id] });
    live.unmount();
  });

  it('while the map waits for an end, what is found is that end', async () => {
    const live = await mount('mount', after(view, READY, [{ type: 'chain/toggle' }]));
    expect(live.ui().chain.mode).toBe('pickStart');
    live.press('Mount');
    expect(live.ui().chain).toMatchObject({ mode: 'pickEnd', startId: 'mount' });
    expect(live.ui().sheet).toBeNull();
    live.unmount();
  });

  it('“Show them all” opens every match on the map and puts the list away, the words kept', async () => {
    const live = await mount('sweep');
    live.press('Show them all');
    const { filters, found, expanded } = live.ui();
    expect(filters.search).toBe('sweep');
    expect(found?.size).toBeGreaterThan(1);
    for (const id of found ?? []) {
      const parent = view.nodes.get(id)?.parent;
      if (parent != null) expect(expanded.has(parent), id).toBe(true);
    }
    expect(live.list()).toBeNull();
    live.unmount();
  });

  it('nothing there: it says so, and the whole app is one tap away with the same words', async () => {
    const live = await mount('heel hook legal');
    expect(live.text()).toContain('Nothing on the map for “heel hook legal”');
    expect(live.text()).not.toContain('Show them all');
    live.press('Search everything for “heel hook legal”');
    expect(getSearch()).toEqual({ open: true, query: 'heel hook legal', top: 0 });
    expect(live.list()).toBeNull();
    live.unmount();
  });

  it('is not there before the deck is', async () => {
    rows.current = undefined;
    const live = await mount('knee slide');
    expect(live.list()).toBeNull();
    live.unmount();
  });
});

describe('the keys and the presses around it', () => {
  it('↓ goes to the first answer, ↑ ↓ walk the list and come back, Escape is the list’s own', async () => {
    const live = await mount('knee');
    live.field.focus();
    live.key('ArrowDown');
    expect(dom.document.activeElement).toBe(live.rows()[0]);
    live.key('ArrowDown');
    expect(dom.document.activeElement).not.toBe(live.rows()[0]);
    live.key('ArrowUp');
    expect(dom.document.activeElement).toBe(live.rows()[0]);
    const escape = live.key('Escape');
    expect(escape.prevented, 'handled: the map peels nothing (GraphKeys)').toBe(true);
    expect(dom.document.activeElement).toBe(live.field);
    live.unmount();
  });

  it('is a type-ahead list: a key typed on a row is typing, so no grade and no shortcut take it', async () => {
    const live = await mount('knee');
    expect(live.list()?.getAttribute(TYPEAHEAD_ATTR)).toBe('');
    live.unmount();
  });

  it('a letter typed on a row goes on in the field; a space or a shortcut does not', async () => {
    const live = await mount('knee');
    live.field.focus();
    live.key('ArrowDown');
    live.key(' ');
    expect(dom.document.activeElement).toBe(live.rows()[0]);
    live.key('s');
    expect(dom.document.activeElement).toBe(live.field);
    live.unmount();
  });

  it('Enter opens the first answer with a mouse; on a phone it puts the keyboard away', async () => {
    const phone = await mount('knee slide');
    phone.field.focus();
    phone.key('Enter');
    expect(dom.document.activeElement).toBeNull();
    expect(phone.ui().sheet).toBeNull();
    phone.unmount();
    fine = true;
    const desk = await mount('knee slide');
    desk.field.focus();
    desk.key('Enter');
    expect(desk.ui().sheet).toMatchObject({ id: 'knee_slide' });
    desk.unmount();
  });

  it('a press beside the list puts it away and is still the map’s; one on it or in the field is not', async () => {
    const live = await mount('knee');
    const pointerdown = (target: FakeElement) =>
      act(() => fireListeners(onWindow, 'pointerdown', { target }));
    pointerdown(live.field);
    pointerdown(live.rows()[0] as FakeElement);
    expect(live.list()).not.toBeNull();
    expect(onWindow.find((l) => l.type === 'pointerdown')?.capture).toBe(true);
    pointerdown(dom.document.createElement('div'));
    expect(live.list()).toBeNull();
    expect(live.ui().filters.search, 'the words still dim the map').toBe('knee');
    expect(onWindow.some((l) => l.type === 'pointerdown')).toBe(false);
    live.unmount();
  });

  it('the field names the list it drives while there is one, and nothing else ever', async () => {
    const live = await mount('knee');
    const named = () => live.field.getAttribute('aria-controls');
    expect(named()).toBe(live.list()?.getAttribute('id'));
    expect(named()).toMatch(/./);
    // Put away by a press beside it, and gone with the words: an id with
    // nothing behind it is an error to a screen reader (axe, critical).
    act(() =>
      fireListeners(onWindow, 'pointerdown', { target: dom.document.createElement('div') }),
    );
    expect(live.list()).toBeNull();
    expect(named()).toBeNull();
    live.unmount();

    const again = await mount('knee');
    expect(again.field.getAttribute('aria-controls')).toMatch(/./);
    again.type('');
    expect(again.field.getAttribute('aria-controls')).toBeNull();
    again.unmount();

    rows.current = undefined;
    const early = await mount('knee');
    expect(early.list()).toBeNull();
    expect(early.field.getAttribute('aria-controls'), 'the deck is not there yet').toBeNull();
    early.unmount();
  });

  it('a finger that scrolls the list puts the keyboard away', async () => {
    const live = await mount('knee');
    live.field.focus();
    act(() => (reactProps(live.list() as FakeElement).onTouchMove as () => void)());
    expect(dom.document.activeElement).toBeNull();
    live.unmount();
  });

  it('GraphScreen shows it on the words alone, and not while a name may not be found', () => {
    const screen = readFileSync('src/app/screens/graph/GraphScreen.tsx', 'utf8');
    expect(screen).toMatch(/searchOff === null && ui\.filters\.search\.trim\(\) !== ''/);
  });
});
