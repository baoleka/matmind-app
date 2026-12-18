/**
 * Where the search lives in the shell (src/app/search/SearchHost.tsx and
 * searchStore.ts, SPEC §7 "Search"): the sheet's code comes when the app is
 * idle, or at the tap that finds none; a load that fails says so and the next
 * tap asks again; Back onto a result's entry, or a reload on it, shows the
 * results again, because the host owns the entry's key while the sheet is
 * gone. The sheet is a stub here: tests/search-sheet.test.tsx has the real one.
 */
import { act } from 'react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  fireListeners,
  installFakeDom,
  recordListeners,
  type RecordedListener,
} from './helpers/fakeDom';
import { SEARCH_COPY } from '../src/app/search/searchCopy';
import { holdSheetHistoryKey } from '../src/app/ui/kit/sheetHistory';

const toasts = vi.hoisted(() => vi.fn());
vi.mock('../src/app/ui/kit/Toast', () => ({ toast: toasts }));

/** The sheet's chunk: the stub, after `fails` dropped requests. */
const chunk = vi.hoisted(() => ({ fails: 1 }));
vi.mock('../src/app/search/SearchSheet', () => {
  if (chunk.fails > 0) {
    chunk.fails -= 1;
    throw new Error('Failed to fetch dynamically imported module');
  }
  return { SearchSheet: ({ open }: { open: boolean }) => <i data-open={String(open)} /> };
});

const { SearchHost } = await import('../src/app/search/SearchHost');
const {
  closeSearch,
  entryQuery,
  entryTop,
  entryWithQuery,
  keepUnfolded,
  tookSearchTop,
  unfoldedOn,
  getSearch,
  openSearch,
  SEARCH_SHEET,
  setSearchQuery,
} = await import('../src/app/search/searchStore');

let dom: ReturnType<typeof installFakeDom>;
let listeners: RecordedListener[] = [];
/** What the host asked `requestIdleCallback` for. */
let idle: (() => void)[] = [];
const history = { state: null as unknown, back: vi.fn() };

const entry = (over: object = {}): Record<string, unknown> => ({
  usr: null,
  key: 'k1',
  idx: 2,
  ...over,
});
const searchEntry = (query: string): Record<string, unknown> =>
  entryWithQuery(entry({ sheet: SEARCH_SHEET }), query);

// One page for the file: the listener that skips a leftover entry is set once.
beforeAll(() => {
  dom = installFakeDom();
  listeners = recordListeners(globalThis.window);
  Object.assign(globalThis.window, { history });
});

afterAll(() => {
  dom.uninstall();
});

beforeEach(() => {
  idle = [];
  history.state = entry();
  history.back.mockClear();
  toasts.mockClear();
  vi.stubGlobal('requestIdleCallback', (run: () => void) => idle.push(run));
  vi.stubGlobal('cancelIdleCallback', (id: number) => {
    idle[id - 1] = () => undefined;
  });
});

afterEach(() => {
  act(() => closeSearch());
  vi.unstubAllGlobals();
});

async function mount() {
  const { createRoot } = await import('react-dom/client');
  const container = dom.document.createElement('div');
  const root = createRoot(container as unknown as Element);
  const settle = async (run: () => void = () => undefined): Promise<void> => {
    await act(async () => {
      run();
      // The chunk's promise, then React's lazy, then the commit.
      for (let i = 0; i < 5; i += 1) await new Promise((done) => setTimeout(done));
    });
  };
  await settle(() => root.render(<SearchHost />));
  return {
    settle,
    /** 'true' / 'false' = the sheet is mounted, open or closed; null = not here yet. */
    sheet: () =>
      [...container.walk()].find((el) => el.localName === 'i')?.getAttribute('data-open') ?? null,
    pop: async (state: unknown) => {
      history.state = state;
      await settle(() => fireListeners(listeners, 'popstate', { state }));
    },
    unmount: () => settle(() => root.unmount()),
  };
}

describe('the sheet’s code', () => {
  // First in the file: the chunk, once here, stays.
  it('a load that fails closes the search and says so; the next tap asks again', async () => {
    const m = await mount();
    await m.settle(() => openSearch());
    expect(m.sheet()).toBeNull();
    expect(getSearch().open).toBe(false);
    expect(toasts).toHaveBeenCalledExactlyOnceWith(SEARCH_COPY.failed, { kind: 'error' });
    await m.settle(() => openSearch());
    expect(m.sheet()).toBe('true');
    expect(toasts).toHaveBeenCalledTimes(1);
    await m.unmount();
  });

  it('comes when the app is idle, and the sheet then waits closed for the first tap', async () => {
    const m = await mount();
    expect(m.sheet()).toBeNull();
    expect(idle).toHaveLength(1);
    await m.settle(() => idle[0]?.());
    expect(m.sheet()).toBe('false');
    await m.settle(() => openSearch());
    expect(m.sheet()).toBe('true');
    await m.unmount();
  });

  it('a tap before that asks for it at once, and the search opens when it is here', async () => {
    const m = await mount();
    await m.settle(() => openSearch());
    expect(m.sheet()).toBe('true');
    expect(toasts).not.toHaveBeenCalled();
    await m.unmount();
  });
});

describe('Back from a result, and a reload there', () => {
  it('an entry left by a result opens the search on its words', async () => {
    const m = await mount();
    await m.pop(searchEntry('half guard'));
    expect(getSearch()).toEqual({ open: true, query: 'half guard', top: 0 });
    await m.unmount();
  });

  it('and on the place it was left at, once (review 2026-12-17)', async () => {
    const m = await mount();
    await m.pop(entryWithQuery(entry({ sheet: SEARCH_SHEET }), 'guard', 1007));
    expect(getSearch()).toEqual({ open: true, query: 'guard', top: 1007 });
    await m.unmount();
  });

  it('so does the app starting on that entry', async () => {
    history.state = searchEntry('knee');
    const m = await mount();
    expect(getSearch()).toEqual({ open: true, query: 'knee', top: 0 });
    await m.unmount();
  });

  it('any other entry opens nothing, and an open search keeps the words being typed', async () => {
    const m = await mount();
    await m.pop(entry());
    await m.pop(entry({ sheet: 'attach-video' }));
    expect(getSearch().open).toBe(false);
    await m.settle(() => {
      openSearch('knee');
      setSearchQuery('knee sl');
    });
    await m.pop(searchEntry('knee'));
    expect(getSearch()).toEqual({ open: true, query: 'knee sl', top: 0 });
    await m.unmount();
  });

  it('the host owns the entry’s key: Back is not skipped past it, and is again once it is gone', async () => {
    const m = await mount();
    await m.pop(searchEntry('knee'));
    expect(history.back).not.toHaveBeenCalled();
    // Another sheet's leftover entry still is.
    await m.pop(entry({ sheet: 'attach-video' }));
    expect(history.back).toHaveBeenCalledTimes(1);
    await m.unmount();
  });

  it('a key held twice is released twice, and a release counts once', () => {
    const first = holdSheetHistoryKey('some-sheet');
    const second = holdSheetHistoryKey('some-sheet');
    const skipped = (): boolean => {
      history.back.mockClear();
      history.state = entry({ sheet: 'some-sheet' });
      fireListeners(listeners, 'popstate');
      return history.back.mock.calls.length > 0;
    };
    first();
    first();
    expect(skipped()).toBe(false);
    second();
    expect(skipped()).toBe(true);
  });
});

describe('the store and the entry', () => {
  it('opens empty or on words, and closing keeps the words for the exit', () => {
    openSearch();
    expect(getSearch()).toEqual({ open: true, query: '', top: 0 });
    setSearchQuery('slx');
    closeSearch();
    // The sheet slides away showing what it showed.
    expect(getSearch()).toEqual({ open: false, query: 'slx', top: 0 });
    openSearch();
    expect(getSearch()).toEqual({ open: true, query: '', top: 0 });
  });

  it('Back gives the place back once; typing starts from the top (review 2026-12-17)', () => {
    openSearch('guard', 1007);
    expect(getSearch()).toEqual({ open: true, query: 'guard', top: 1007 });
    tookSearchTop();
    expect(getSearch().top).toBe(0);
    openSearch('guard', 640);
    setSearchQuery('guards');
    expect(getSearch()).toEqual({ open: true, query: 'guards', top: 0 });
  });

  it('the words ride on the entry beside the router’s own fields', () => {
    const left = entryWithQuery(entry({ sheet: SEARCH_SHEET }), 'armbar');
    expect(left).toEqual({
      usr: null,
      key: 'k1',
      idx: 2,
      sheet: 'search',
      searchQuery: 'armbar',
    });
    expect(entryQuery(left)).toBe('armbar');
    for (const state of [null, undefined, 'x', 3, {}, { searchQuery: 4 }]) {
      expect(entryQuery(state)).toBe('');
    }
    expect(entryWithQuery(null, 'a')).toEqual({ searchQuery: 'a' });
  });

  it('and how far the results were scrolled, once, never an older place (review 2026-12-17)', () => {
    const left = entryWithQuery(entry({ sheet: SEARCH_SHEET }), 'guard', 1007.4);
    expect(left).toMatchObject({
      key: 'k1',
      sheet: 'search',
      searchQuery: 'guard',
      searchTop: 1007,
    });
    expect(entryTop(left)).toBe(1007);
    // Left again from the top: the older place goes.
    const again = entryWithQuery(left, 'guard', 0);
    expect(again).not.toHaveProperty('searchTop');
    expect(entryTop(again)).toBe(0);
    for (const state of [
      null,
      undefined,
      'x',
      {},
      { searchTop: '9' },
      { searchTop: -4 },
      { searchTop: NaN },
    ]) {
      expect(entryTop(state)).toBe(0);
    }
  });

  it('a group unfolded ("Show N more") rides on the entry with its words, for the way back (review 2026-12-17)', () => {
    const writes: unknown[] = [];
    const win = {
      history: {
        state: { usr: null, key: 'k1', idx: 2, sheet: 'search', searchQuery: 'guard' } as unknown,
        replaceState(state: unknown) {
          this.state = state;
          writes.push(state);
        },
      },
    };
    expect(unfoldedOn(win, 'guard', 'sheet')).toEqual([]);
    keepUnfolded(win, 'guard', 'sheet', ['technique']);
    keepUnfolded(win, 'guard', 'sheet', ['technique']);
    keepUnfolded(win, 'guard', 'sheet', ['rule']);
    expect(unfoldedOn(win, 'guard', 'sheet')).toEqual(['technique', 'rule']);
    // The router's fields and the words stay as they were.
    expect(win.history.state).toMatchObject({
      key: 'k1',
      idx: 2,
      sheet: 'search',
      searchQuery: 'guard',
    });
    // Other words are another list: nothing unfolded there, and a new unfold starts afresh.
    expect(unfoldedOn(win, 'guar', 'sheet')).toEqual([]);
    keepUnfolded(win, 'guar', 'sheet', ['concept']);
    expect(unfoldedOn(win, 'guar', 'sheet')).toEqual(['concept']);
    expect(unfoldedOn(win, 'guard', 'sheet')).toEqual([]);
    // Nothing to keep: no write.
    keepUnfolded(win, 'guar', 'sheet', []);
    expect(writes).toHaveLength(4);
    // Another list of the same results reads only its own: the map's search
    // unfolded "guard", and the sheet opened from it carries that field.
    keepUnfolded(win, 'guard', 'map', ['technique']);
    expect(unfoldedOn(win, 'guard', 'map')).toEqual(['technique']);
    expect(unfoldedOn(win, 'guard', 'sheet')).toEqual([]);
    expect(unfoldedOn(win, 'guard', 'library')).toEqual([]);
    for (const state of [
      null,
      undefined,
      'x',
      {},
      { searchMore: 3 },
      { searchMore: { query: 'guard' } },
    ]) {
      expect(
        unfoldedOn({ history: { state, replaceState: () => undefined } }, 'guard', 'sheet'),
      ).toEqual([]);
    }
    // No window (server render), or a browser that refuses the write: nothing kept, nothing thrown.
    expect(unfoldedOn(undefined, 'guard', 'sheet')).toEqual([]);
    expect(() => keepUnfolded(undefined, 'guard', 'sheet', ['rule'])).not.toThrow();
    const refusing = {
      history: {
        state: null,
        replaceState: () => {
          throw new Error('SecurityError');
        },
      },
    };
    expect(() => keepUnfolded(refusing, 'guard', 'sheet', ['rule'])).not.toThrow();
  });
});
