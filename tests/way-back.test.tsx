/**
 * Coming back to where you were (SPEC §7 Library, Technique detail, Inbox,
 * Rehearse): Save and Cancel on a card opened from its own page come back to
 * it, Cancel after "Convert manually" to the note, Back to the tab that was
 * being read, and the Library and Rehearse open the way they were last set.
 *
 * LIVE: the real screens under the real BrowserRouter, on the fake DOM with a
 * browser history (helpers/fakeBrowser.ts). The data hooks are stubbed; the
 * editor's sheet is its Cancel, its Save and the form.
 */
import { act, type ReactNode } from 'react';
import { BrowserRouter, Route, Routes } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PositionListEntry } from '../src/app/db/repo';
import { CARD_EDITOR_ENTRY } from '../src/app/nav';
import { editorDrafts } from '../src/app/screens/library/editorDraft';
import LibraryScreen from '../src/app/screens/library/LibraryScreen';
import { lastSort, stampSort } from '../src/app/screens/library/librarySort';
import { lastSetup } from '../src/app/screens/rehearse/lastSetup';
import RehearseScreen from '../src/app/screens/rehearse/RehearseScreen';
import { ALL_PHASE_INDEXES, PHASES } from '../src/app/screens/rehearse/rehearseLogic';
import type { TechniqueDetailModel } from '../src/app/screens/technique/TechniqueDetail';
import TechniqueScreen, { TECHNIQUE_HEADING } from '../src/app/screens/technique/TechniqueScreen';
import { keepTab, tabOn } from '../src/app/screens/technique/tabEntry';
import type { TechniqueRow } from '../src/shared/types';
import { DECK_CARDS, DECK_POSITIONS, deckCard, deckPosition } from './helpers/dedupDeck';
import { installFakeBrowser, type FakeBrowser, type StartEntry } from './helpers/fakeBrowser';
import { installFakeDom, reactProps, type FakeElement } from './helpers/fakeDom';

const state = vi.hoisted(() => ({
  written: [] as string[],
  deleted: [] as string[],
  merged: [] as [string, unknown][],
  /** The technique page's read has not answered yet. */
  isReading: false,
  /** A write waits for it. */
  hold: null as Promise<void> | null,
}));

vi.mock('motion/react', async () => {
  const { motionStandIn } = await import('./helpers/reviewHarness');
  return motionStandIn();
});
vi.mock('dexie-react-hooks', () => ({ useLiveQuery: () => undefined }));
vi.mock('../src/app/ui/useWallClock', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/app/ui/useWallClock')>()),
  useWallClock: () => new Date('2026-12-29T12:00:00.000Z'),
}));
vi.mock('../src/app/ui/hooks/useMediaQuery', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/app/ui/hooks/useMediaQuery')>()),
  useWideLayout: () => false,
}));
vi.mock('../src/app/ui/kit/Toast', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/app/ui/kit/Toast')>()),
  toast: () => undefined,
}));

vi.mock('../src/app/db/repo', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/app/db/repo')>()),
  usePositionList: () =>
    DECK_POSITIONS.map((position): PositionListEntry => ({
      position,
      techniqueCount: 0,
      dueCount: 0,
      marks: [],
    })),
  useOpenInboxCount: () => 0,
  useConcepts: () => [],
  useMedia: () => [],
  useDueTechniques: () => [],
  useTechnique: (id: string | undefined) => {
    const technique = DECK_CARDS.find((row) => row.id === id);
    return technique === undefined ? null : { technique, concepts: [] };
  },
  writeTechnique: async ({ id }: { id: string }) => {
    await state.hold;
    state.written.push(id);
  },
  deleteTechnique: async (id: string) => void state.deleted.push(id),
  updateInboxItem: async (id: string, patch: { status?: unknown }) =>
    void state.merged.push([id, patch.status]),
}));
vi.mock('../src/app/screens/today/todayHooks', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/app/screens/today/todayHooks')>()),
  useRehearseSuggestion: () => null,
}));
vi.mock('../src/app/screens/library/libraryData', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/app/screens/library/libraryData')>()),
  usePositionDetail: (id: string) => ({ position: deckPosition(id), entries: [] }),
  usePositionOptions: () => DECK_POSITIONS,
  useAllContentIds: () => new Set([...DECK_POSITIONS, ...DECK_CARDS].map((row) => row.id)),
  useLiveTechniqueRows: () => DECK_CARDS,
}));
vi.mock('../src/app/screens/library/EditorSheet', () => ({
  EditorSheet: (props: { onClose: () => void; onSave?: () => void; children?: ReactNode }) => (
    <div className="stub-sheet">
      <button type="button" aria-label="Cancel" onClick={props.onClose} />
      <button type="button" aria-label="Save" onClick={() => props.onSave?.()} />
      {props.children}
    </div>
  ),
}));
vi.mock('../src/app/screens/technique/TechniqueDetail', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/app/screens/technique/TechniqueDetail')>()),
  useTechniqueDetailModel: (id: string): TechniqueDetailModel => {
    const technique = DECK_CARDS.find((row) => row.id === id);
    const siblings = DECK_CARDS.filter((row) => row.position_id === technique?.position_id);
    return {
      detail: state.isReading
        ? undefined
        : technique === undefined
          ? null
          : {
              technique,
              position: deckPosition(technique.position_id),
              srs: undefined,
              status: 'new',
              sortKey: '',
              concepts: [],
            },
      siblings,
      positionsById: new Map(DECK_POSITIONS.map((row) => [row.id, row])),
    };
  },
}));

const CARD: TechniqueRow = deckCard('knee_slide');
const CARD_PAGE = '/technique/knee_slide';
const POSITION_PAGE = `/library/${CARD.position_id}`;
const CARD_EDITOR = { url: `${POSITION_PAGE}?edit=knee_slide`, state: CARD_EDITOR_ENTRY };

let dom: ReturnType<typeof installFakeDom>;
let browser: FakeBrowser;
let unmount: () => Promise<void> = async () => undefined;

beforeEach(() => {
  dom = installFakeDom();
  Object.assign(dom.document, { getElementById: () => null, visibilityState: 'visible' });
  Object.assign(globalThis.window, { scrollTo: () => undefined, scrollY: 0 });
  vi.stubGlobal('navigator', { vibrate: () => true });
  vi.stubGlobal('requestAnimationFrame', () => 1);
  vi.stubGlobal('cancelAnimationFrame', () => undefined);
});

afterEach(async () => {
  await unmount();
  state.written = [];
  state.deleted = [];
  state.merged = [];
  state.isReading = false;
  state.hold = null;
  editorDrafts.set([]);
  lastSort.set('default');
  lastSetup.set({ quick: false, phases: ALL_PHASE_INDEXES });
  vi.unstubAllGlobals();
  dom.uninstall();
});

async function open(...entries: StartEntry[]) {
  browser = installFakeBrowser(entries);
  const { createRoot } = await import('react-dom/client');
  const container = dom.document.createElement('div');
  const root = createRoot(container as unknown as Element);
  const screens = () => (
    <BrowserRouter>
      <Routes>
        <Route path="/library" element={<LibraryScreen />} />
        <Route path="/library/:positionId" element={<LibraryScreen />} />
        <Route path="/technique/*" element={<TechniqueScreen />} />
        <Route path="/rehearse" element={<RehearseScreen />} />
        <Route path="*" element={<p>elsewhere</p>} />
      </Routes>
    </BrowserRouter>
  );
  await act(async () => root.render(screens()));
  unmount = async () => {
    await act(async () => root.unmount());
    unmount = async () => undefined;
  };
  const all = (): FakeElement[] => [...container.walk()];
  const named = (label: string): FakeElement => {
    const el = all().find(
      (e) =>
        e.localName === 'button' &&
        [e.getAttribute('aria-label'), e.textContent.trim()].includes(label),
    );
    if (el === undefined) throw new Error(`no "${label}" in: ${container.textContent}`);
    return el;
  };
  return {
    container,
    all,
    named,
    press: async (label: string, times = 1): Promise<void> => {
      const el = named(label);
      const event = { currentTarget: el, target: el, preventDefault: () => undefined };
      await act(async () => {
        for (let i = 0; i < times; i += 1) (reactProps(el).onClick as (e: unknown) => void)(event);
      });
      // A save, a delete: their writes, then the step they take.
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
    },
    back: async (): Promise<void> => {
      await act(async () => browser.go(-1));
    },
    rerender: async (): Promise<void> => {
      await act(async () => root.render(screens()));
    },
  };
}

describe('a card opened for editing from its own page', () => {
  it('its Edit marks the entry it opens', async () => {
    const page = await open('/', CARD_PAGE);
    await page.press('Edit');
    expect(browser.url()).toBe(CARD_EDITOR.url);
    expect(browser.state()).toEqual(CARD_EDITOR_ENTRY);
  });

  it('a double tap on it opens one editor: the page is not drawn again between the two', async () => {
    const page = await open('/', CARD_PAGE);
    await page.press('Edit', 2);
    expect(browser.urls()).toEqual(['/', CARD_PAGE, CARD_EDITOR.url]);
  });

  it('Cancel and Save come back to the card, one step each', async () => {
    for (const how of ['Cancel', 'Save']) {
      const page = await open('/', CARD_PAGE, CARD_EDITOR);
      await page.press(how, how === 'Cancel' ? 2 : 1);
      expect(browser.url(), how).toBe(CARD_PAGE);
      expect(browser.urls(), how).toEqual(['/', CARD_PAGE, CARD_EDITOR.url]);
      await unmount();
    }
    expect(state.written).toEqual(['knee_slide']);
  });

  it('deleted, it has no page to come back to: its position, as before', async () => {
    const page = await open('/', CARD_PAGE, CARD_EDITOR);
    await page.press('Delete technique');
    const confirm = page
      .all()
      .find((e) => e.localName === 'button' && /^(?:Tap|Press) again/.test(e.textContent));
    if (confirm === undefined) throw new Error('the delete did not ask again');
    await page.press(confirm.textContent.trim());
    expect(state.deleted).toEqual(['knee_slide']);
    expect(browser.url()).toBe(POSITION_PAGE);
    expect(browser.urls()).toEqual(['/', CARD_PAGE, POSITION_PAGE]);
  });

  it('opened by any other link, closing stays in the Library, as before', async () => {
    const page = await open('/review', CARD_EDITOR.url);
    await page.press('Cancel');
    expect(browser.url()).toBe(POSITION_PAGE);
    expect(browser.urls()).toEqual(['/review', POSITION_PAGE]);
  });
});

const NOTE = '/inbox?item=i1';
const CONVERT = {
  url: '/library',
  state: {
    techniqueEditorPrefill: { name: 'Lab Move', notesMd: '- One step', inboxItemId: 'i1' },
  },
};

/** A new card's position: Save asks for one. */
async function pickMount(page: Awaited<ReturnType<typeof open>>): Promise<void> {
  const place = page
    .all()
    .find((e) => e.localName === 'select' && e.textContent.includes(deckPosition('mount').name));
  if (place === undefined) throw new Error('no position select');
  await act(async () => {
    (reactProps(place).onChange as (e: unknown) => void)({ target: { value: 'mount' } });
  });
}

describe('"Convert manually"', () => {
  it('Cancel goes back to the note, once', async () => {
    const page = await open('/', NOTE, CONVERT);
    await page.press('Cancel', 2);
    expect(browser.url()).toBe(NOTE);
    expect(state.merged).toEqual([]);
  });

  it('Save stays in the Library, the note merged', async () => {
    const page = await open('/', NOTE, CONVERT);
    await pickMount(page);
    await page.press('Save');
    expect(state.written).toHaveLength(1);
    expect(state.merged).toEqual([['i1', 'merged']]);
    expect(browser.url()).toBe('/library');
    expect(browser.state()).toBeNull();
    expect(page.container.byClass('stub-sheet')).toBeNull();
  });
});

describe('a save still being written as Back is pressed', () => {
  // It lands on the page that is under the editor by then, and has no step of
  // its own left to take: it used to leave that page too.
  const FROM = {
    'a position': [POSITION_PAGE, { url: CARD_EDITOR.url, state: { libraryEditor: true } }],
    "the card's own page": [CARD_PAGE, CARD_EDITOR],
    'a link of its own': ['/review', CARD_EDITOR.url],
    'a note, "Convert manually"': [NOTE, CONVERT],
  } as const;

  for (const [from, entries] of Object.entries(FROM)) {
    for (const when of ['the page under it is there', 'only the address has moved'] as const) {
      it(`from ${from}: ${when}`, async () => {
        let land: () => void = () => undefined;
        state.hold = new Promise((resolve) => (land = resolve));
        const page = await open('/', ...entries);
        if (from.startsWith('a note')) await pickMount(page);
        await page.press('Save');
        expect(state.written).toEqual([]);
        if (when === 'only the address has moved') {
          await act(async () => {
            browser.go(-1);
            land();
            for (let i = 0; i < 20; i += 1) await Promise.resolve();
          });
        } else {
          await page.back();
          await act(async () => land());
        }
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 0));
        });
        expect(state.written).toHaveLength(1);
        const [under] = entries;
        expect(browser.url()).toBe(under);
        expect(browser.urls()).toEqual([
          '/',
          ...entries.map((e) => (typeof e === 'string' ? e : e.url)),
        ]);
      });
    }
  }

  it('the note is merged all the same', async () => {
    let land: () => void = () => undefined;
    state.hold = new Promise((resolve) => (land = resolve));
    const page = await open('/', NOTE, CONVERT);
    await pickMount(page);
    await page.press('Save');
    await page.back();
    await act(async () => land());
    expect(state.merged).toEqual([['i1', 'merged']]);
  });
});

describe("the Library's order", () => {
  const order = (page: Awaited<ReturnType<typeof open>>): FakeElement => {
    const el = page
      .all()
      .find((e) => e.localName === 'select' && e.textContent.includes('Most due'));
    if (el === undefined) throw new Error('no order');
    return el;
  };
  const pick = async (page: Awaited<ReturnType<typeof open>>, value: string): Promise<void> => {
    await act(async () => {
      (reactProps(order(page)).onChange as (e: unknown) => void)({ target: { value } });
    });
  };
  const shown = (page: Awaited<ReturnType<typeof open>>): unknown => reactProps(order(page)).value;

  it('is the last one picked on this device; an address with its own keeps it', async () => {
    let page = await open('/library');
    expect(shown(page)).toBe('default');
    await pick(page, 'name');
    expect(browser.url()).toBe('/library?sort=name');
    await unmount();

    page = await open('/', '/library');
    expect(shown(page)).toBe('name');
    await unmount();

    page = await open('/', '/library?sort=due');
    expect(shown(page)).toBe('due');
    expect(lastSort.get()).toBe('name');
  });

  it('Back finds each order again, the one never picked too, before it leaves', async () => {
    lastSort.set('name');
    const page = await open('/', '/library');
    await pick(page, 'due');
    await pick(page, 'default');
    expect(browser.urls()).toEqual([
      '/',
      '/library?sort=name',
      '/library?sort=due',
      '/library?sort=default',
    ]);
    await page.back();
    expect(shown(page)).toBe('due');
    await page.back();
    expect(shown(page)).toBe('name');
    await page.back();
    expect(page.container.textContent).toBe('elsewhere');
    // Back shows an order again; it does not pick it.
    expect(lastSort.get()).toBe('default');
  });

  it('the entry left is stamped in place: its key kept, only while it is the current one', () => {
    const written: unknown[] = [];
    const entry = (key: string, search: string) => ({
      location: { pathname: '/library', search, hash: '' },
      history: {
        state: { usr: null, key, idx: 2 },
        replaceState: (...args: unknown[]) => void written.push(args),
      },
    });
    stampSort(entry('k1', '?q=arm%20bar'), 'k1', 'recent');
    expect(written).toEqual([
      [{ usr: null, key: 'k1', idx: 2 }, '', '/library?q=arm+bar&sort=recent'],
    ]);
    stampSort(entry('k2', ''), 'k1', 'recent'); // another entry by now
    stampSort(entry('k1', '?sort=due'), 'k1', 'recent'); // it said its order
    expect(written).toHaveLength(1);
    const refuses = entry('k1', '');
    refuses.history.replaceState = () => {
      throw new Error('too many');
    };
    expect(() => stampSort(refuses, 'k1', 'recent')).not.toThrow();
  });
});

describe('the technique page', () => {
  const tab = (page: Awaited<ReturnType<typeof open>>): string | undefined =>
    page
      .all()
      .find((e) => e.getAttribute('role') === 'radio' && e.getAttribute('aria-checked') === 'true')
      ?.textContent.trim();
  const crumb = (page: Awaited<ReturnType<typeof open>>): string | undefined =>
    page.container.byClass('k-pagehead__crumb')?.textContent;

  it('Back finds the tab that was being read; the next card opens on Steps', async () => {
    const page = await open('/', CARD_PAGE);
    expect(tab(page)).toBe('Steps');
    await page.press('Why');
    // The router's own fields stay on the entry, its place in the stack too.
    expect(globalThis.window.history.state).toMatchObject({ key: 'start-1', idx: 1 });
    await page.press('Edit');
    await page.back();
    expect(browser.url()).toBe(CARD_PAGE);
    expect(tab(page)).toBe('Why');

    await unmount();
    const next = await open('/', CARD_PAGE);
    expect(tab(next)).toBe('Steps');
  });

  it('a tab an older version wrote, or none, reads as none', () => {
    const win = (kept: unknown) => ({
      history: { state: kept, replaceState: () => undefined },
    });
    expect(tabOn(undefined)).toBeUndefined();
    expect(tabOn(win(null))).toBeUndefined();
    expect(tabOn(win({ techniqueTab: 'gone' }))).toBeUndefined();
    expect(tabOn(win({ techniqueTab: 'flow' }))).toBe('flow');
    const refuses = win(null);
    refuses.history.replaceState = () => {
      throw new Error('too many');
    };
    expect(() => keepTab(refuses, 'flow')).not.toThrow();
  });

  it('while the next card is read, the line above its title still says the position', async () => {
    const page = await open('/', CARD_PAGE);
    const name = deckPosition(CARD.position_id).name;
    expect(crumb(page)).toBe(name);
    state.isReading = true;
    await page.rerender();
    expect(crumb(page)).toBe(name);
    // Read, and not there: the page says what it is, no position's name.
    state.isReading = false;
    await unmount();
    const gone = await open('/', '/technique/no_such_card');
    expect(crumb(gone)).toBe(TECHNIQUE_HEADING);
  });
});

describe("Rehearse's setup", () => {
  /** The length picked, then the phases that are in. */
  const set = (page: Awaited<ReturnType<typeof open>>): string[] =>
    page
      .all()
      .filter(
        (e) =>
          (e.getAttribute('role') === 'radio' && e.getAttribute('aria-checked') === 'true') ||
          e.getAttribute('aria-pressed') === 'true',
      )
      .map((e) => e.textContent.replace(/ · .*/, '').trim());
  const names = PHASES.map((phase) => phase.name);

  it('opens as it was last set; every phase taken out reads as all of them', async () => {
    let page = await open('/', '/rehearse');
    expect(set(page)).toEqual(['Full', ...names]);
    await page.press('Quick, half the time');
    await page.press(`${names[0]} · 30s`);
    await unmount();

    page = await open('/', '/rehearse');
    expect(set(page)).toEqual(['Quick, half the time', ...names.slice(1)]);
    // The last ones out: none is in, here and now, and the next visit has them all.
    for (const [index, phase] of PHASES.entries()) {
      if (index > 0) await page.press(`${phase.name} · ${Math.floor(phase.durationS / 2)}s`);
    }
    expect(set(page)).toEqual(['Quick, half the time']);
    await unmount();

    page = await open('/', '/rehearse');
    expect(set(page)).toEqual(['Quick, half the time', ...names]);
  });

  it('what is kept survives a bad value, and "every phase" stays every phase', () => {
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => void store.set(key, value),
    });
    lastSetup.set({ quick: true, phases: ALL_PHASE_INDEXES });
    // None listed: a phase added in a later version is in as well.
    expect(store.get(lastSetup.key)).toBe('{"quick":true,"phases":[]}');
    expect(lastSetup.get()).toEqual({ quick: true, phases: ALL_PHASE_INDEXES });
    for (const [raw, phases] of [
      ['not json', ALL_PHASE_INDEXES],
      ['null', ALL_PHASE_INDEXES],
      ['{"phases":[2,0,9,"1"]}', [0, 2]],
    ] as const) {
      store.set(lastSetup.key, raw);
      expect(lastSetup.get(), raw).toEqual({ quick: false, phases });
    }
  });
});
