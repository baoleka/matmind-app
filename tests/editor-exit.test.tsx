/**
 * How the Library's editors come and go (SPEC §7 Library, 2026-12-29): one
 * sheet slides in once its card is read — it used to be a sheet with a
 * spinner, then a second one from the bottom again — and slides away as it is
 * closed, where it used to vanish. What is still on screen for that third of
 * a second is the form as it was, and it takes no more taps.
 *
 * LIVE: the real screen, editors and sheet under the real BrowserRouter, on
 * the fake DOM with a browser history. The data hooks read an in-memory deck
 * that re-renders them at each write, as a live query does. The presence is
 * the animation library's own; an element with an `exit` stays until the test
 * says it has left the screen (`gone`).
 */
import { act, createElement, useEffect, useSyncExternalStore, type ComponentType } from 'react';
import { BrowserRouter, Route, Routes } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PositionListEntry } from '../src/app/db/repo';
import { EDITOR_COPY } from '../src/app/screens/library/editorCopy';
import { editorDrafts } from '../src/app/screens/library/editorDraft';
import { EDITOR_WAIT_MS } from '../src/app/screens/library/EditorSheet';
import LibraryScreen from '../src/app/screens/library/LibraryScreen';
import { CLOSING_ATTR } from '../src/app/ui/kit/modalDialog';
import { SHEET_ENTER_MS } from '../src/app/ui/kit/Sheet';
import type { TechniqueRow } from '../src/shared/types';
import { DECK_CARDS, DECK_POSITIONS, deckCard, deckPosition } from './helpers/dedupDeck';
import { installFakeBrowser, type FakeBrowser, type StartEntry } from './helpers/fakeBrowser';
import { FakeElement, installFakeDom, reactProps } from './helpers/fakeDom';

const deck = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  const state = {
    cards: new Map<string, TechniqueRow>(),
    /** The positions have not been read yet; then the card. */
    isListing: false,
    isReading: false,
    version: 0,
    toasts: [] as string[],
    refuse: false,
    exits: new Set<() => void>(),
    listeners,
    changed: (): void => {
      state.version += 1;
      for (const listener of listeners) listener();
    },
  };
  return state;
});

function useDeck<T>(read: () => T): T {
  useSyncExternalStore(
    (listener) => {
      deck.listeners.add(listener);
      return () => deck.listeners.delete(listener);
    },
    () => deck.version,
  );
  return read();
}

vi.mock('motion/react', async (importOriginal) => {
  const real = await importOriginal<typeof import('motion/react')>();
  const { motionStandIn } = await import('./helpers/reviewHarness');
  const standIn = motionStandIn();
  const plain = standIn.motion as Record<string, ComponentType<Record<string, unknown>>>;
  /** An element with an `exit` keeps its owner until that has played. */
  function Leaves({ tag, ...props }: { tag: string } & Record<string, unknown>) {
    const [isPresent, leave] = real.usePresence(props.exit !== undefined);
    useEffect(() => {
      if (isPresent || leave === null || leave === undefined) return undefined;
      deck.exits.add(leave);
      return () => void deck.exits.delete(leave);
    }, [isPresent, leave]);
    return createElement(plain[tag] as ComponentType<Record<string, unknown>>, props);
  }
  const tags = new Map<string, unknown>();
  return {
    ...standIn,
    AnimatePresence: real.AnimatePresence,
    useIsPresent: real.useIsPresent,
    usePresence: real.usePresence,
    motion: new Proxy(
      {},
      {
        get(_target, tag: string) {
          if (!tags.has(tag)) {
            tags.set(tag, (props: Record<string, unknown>) => <Leaves {...props} tag={tag} />);
          }
          return tags.get(tag);
        },
      },
    ),
  };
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
  toast: (message: string) => void deck.toasts.push(message),
}));
vi.mock('../src/app/db/repo', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/app/db/repo')>()),
  usePositionList: () =>
    useDeck(() =>
      deck.isListing
        ? undefined
        : DECK_POSITIONS.map((position): PositionListEntry => ({
            position,
            techniqueCount: 0,
            dueCount: 0,
            marks: [],
          })),
    ),
  useOpenInboxCount: () => 0,
  useConcepts: () => useDeck(() => (deck.isReading ? undefined : [])),
  useMedia: () => [],
  useDueTechniques: () => [],
  useTechnique: (id: string | undefined) =>
    useDeck(() => {
      if (id === undefined || deck.isReading) return undefined;
      const technique = deck.cards.get(id);
      return technique === undefined ? null : { technique, concepts: [] };
    }),
  // A write takes its time: the form has drawn that it is saving by then.
  writeTechnique: async (input: Partial<TechniqueRow> & { id: string }) => {
    await new Promise((resolve) => setTimeout(resolve, 0));
    if (deck.refuse) throw new Error('refused');
    deck.cards.set(input.id, {
      ...(deck.cards.get(input.id) ?? deckCard('knee_slide')),
      ...Object.fromEntries(Object.entries(input).filter(([, value]) => value !== undefined)),
    });
    deck.changed();
  },
  deleteTechnique: async (id: string) => {
    await new Promise((resolve) => setTimeout(resolve, 0));
    deck.cards.delete(id);
    deck.changed();
  },
}));
vi.mock('../src/app/screens/library/libraryData', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/app/screens/library/libraryData')>()),
  usePositionDetail: (id: string) => ({ position: deckPosition(id), entries: [] }),
  usePositionOptions: () => DECK_POSITIONS,
  useAllContentIds: () => useDeck(() => new Set([...deck.cards.keys()])),
  useLiveTechniqueRows: () => useDeck(() => [...deck.cards.values()]),
}));

const POSITION = deckCard('knee_slide').position_id;
const PAGE = `/library/${POSITION}`;
const EDIT: StartEntry = { url: `${PAGE}?edit=knee_slide`, state: { libraryEditor: true } };
const NEW = { url: `${PAGE}?new=1`, state: { libraryEditor: true } };

let dom: ReturnType<typeof installFakeDom>;
let browser: FakeBrowser;
let unmount: () => Promise<void> = async () => undefined;

beforeEach(() => {
  dom = installFakeDom();
  Object.assign(dom.document, { getElementById: () => null, visibilityState: 'visible' });
  Object.assign(globalThis.window, { scrollTo: () => undefined, scrollY: 0, innerHeight: 844 });
  vi.stubGlobal('navigator', { vibrate: () => true });
  vi.stubGlobal('HTMLElement', FakeElement);
  vi.stubGlobal('requestAnimationFrame', () => 1);
  vi.stubGlobal('cancelAnimationFrame', () => undefined);
  deck.cards = new Map(DECK_CARDS.map((row) => [row.id, row]));
});

afterEach(async () => {
  await unmount();
  deck.isListing = false;
  deck.isReading = false;
  deck.refuse = false;
  deck.toasts = [];
  deck.exits.clear();
  editorDrafts.set([]);
  vi.useRealTimers();
  vi.unstubAllGlobals();
  dom.uninstall();
});

async function open(...entries: StartEntry[]) {
  browser = installFakeBrowser(entries);
  const { createRoot } = await import('react-dom/client');
  const container = dom.document.createElement('div');
  const root = createRoot(container as unknown as Element);
  await act(async () =>
    root.render(
      <BrowserRouter>
        <Routes>
          <Route path="/library" element={<LibraryScreen />} />
          <Route path="/library/:positionId" element={<LibraryScreen />} />
          <Route path="*" element={<p>elsewhere</p>} />
        </Routes>
      </BrowserRouter>,
    ),
  );
  unmount = async () => {
    await act(async () => root.unmount());
    unmount = async () => undefined;
  };
  const all = (): FakeElement[] => [...container.walk()];
  const sheets = (): FakeElement[] => all().filter((e) => e.localName === 'dialog');
  const click = (el: FakeElement): void =>
    (reactProps(el).onClick as (e: unknown) => void)({
      currentTarget: el,
      target: el,
      preventDefault: () => undefined,
    });
  const inSheet = (test: (e: FakeElement) => boolean, what: string): FakeElement => {
    const el = sheets()
      .flatMap((sheet) => [...sheet.walk()])
      .find(test);
    if (el === undefined) throw new Error(`no ${what} in the editor`);
    return el;
  };
  return {
    sheets,
    inSheet,
    text: (): string =>
      sheets()
        .map((sheet) => sheet.textContent)
        .join(' | '),
    isLeaving: (): boolean => sheets().some((sheet) => sheet.getAttribute(CLOSING_ATTR) !== null),
    /** An editor is on its way: the page under it takes no taps. */
    waits: (): boolean => container.byClass('lb-sheet__cover') !== null,
    press: async (label: string): Promise<void> => {
      const el = inSheet(
        (e) =>
          e.localName === 'button' &&
          (e.getAttribute('aria-label') === label || new RegExp(label).test(e.textContent)),
        `"${label}"`,
      );
      await act(async () => click(el));
      // What it writes, then the step that takes it away.
      for (let i = 0; i < 2; i += 1) {
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 0));
        });
      }
    },
    type: async (label: string, value: string): Promise<void> => {
      const el = inSheet((e) => e.getAttribute('aria-label') === label, label);
      await act(async () => {
        (reactProps(el).onChange as (e: unknown) => void)({ target: { value } });
      });
    },
    /** A tap on what shows of the page round it, `at` that time. */
    tapScrim: async (at: number): Promise<void> => {
      const scrim = inSheet((e) => /k-sheet-backdrop/.test(e.getAttribute('class') ?? ''), 'scrim');
      await act(async () => (reactProps(scrim).onClick as (e: unknown) => void)({ timeStamp: at }));
    },
    /** Taps on the page itself, all before it draws anything new. */
    tapPage: async (label: string, times = 1): Promise<void> => {
      const el = all().find(
        (e) => e.localName === 'button' && e.getAttribute('aria-label') === label,
      );
      if (el === undefined) throw new Error(`no "${label}" on the page`);
      await act(async () => {
        for (let i = 0; i < times; i += 1) click(el);
      });
    },
    back: async (): Promise<void> => {
      await act(async () => browser.go(-1));
    },
    /** The sheet has slid off the screen. */
    gone: async (): Promise<void> => {
      await act(async () => {
        for (const leave of [...deck.exits]) leave();
      });
    },
  };
}

describe('Ctrl or ⌘ + Enter, from any of its fields', () => {
  /** The key as it goes up: the field first, then the sheet around it. */
  const chord = async (
    page: Awaited<ReturnType<typeof open>>,
    from: (el: FakeElement) => boolean,
  ): Promise<void> => {
    const field = page.inSheet(from, 'field');
    const box = page.inSheet((e) => e.getAttribute('class') === 'lb-sheet__keys', 'fields');
    const event = {
      key: 'Enter',
      ctrlKey: true,
      metaKey: false,
      nativeEvent: { isComposing: false },
      currentTarget: field,
      defaultPrevented: false,
      preventDefault: (): void => {
        event.defaultPrevented = true;
      },
    };
    await act(async () => {
      for (const el of [field, box]) {
        (reactProps(el).onKeyDown as ((e: unknown) => void) | undefined)?.(event);
      }
    });
    // No line break in the notes either.
    expect(event.defaultPrevented).toBe(true);
    for (let i = 0; i < 2; i += 1) {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
    }
  };
  const labelled = (label: string) => (e: FakeElement) => e.getAttribute('aria-label') === label;
  const isLine = (e: FakeElement): boolean => /k-textline/.test(e.getAttribute('class') ?? '');

  it('saves, as its Save does: once, and only when there is something to save', async () => {
    const page = await open('/library', PAGE, NEW);
    // No name yet: Save is off, and the key is swallowed.
    await chord(page, labelled('Technique name'));
    expect(page.isLeaving()).toBe(false);
    await page.type('Technique name', 'Lab Move');
    await chord(page, labelled('Technique name'));
    expect(deck.cards.has('lab_move')).toBe(true);
    expect(page.isLeaving()).toBe(true);
    expect(deck.toasts).toEqual([EDITOR_COPY.added('Lab Move')]);
  });

  it('from When and Cue too, which take no Enter of their own (review 2026-12-30)', async () => {
    const page = await open('/library', PAGE, NEW);
    await page.type('Technique name', 'Lab Move');
    await chord(page, isLine);
    expect(deck.cards.has('lab_move')).toBe(true);
    expect(page.isLeaving()).toBe(true);
  });
});

describe('closing', () => {
  it('the sheet slides away over the page it was opened from, then is gone', async () => {
    for (const how of ['Cancel', 'Save']) {
      const page = await open('/library', PAGE, EDIT);
      expect(page.sheets()).toHaveLength(1);
      await page.press(how);
      expect(browser.url(), how).toBe(PAGE);
      expect(page.sheets(), how).toHaveLength(1);
      expect(page.isLeaving(), how).toBe(true);
      await page.gone();
      expect(page.sheets(), how).toHaveLength(0);
      await unmount();
    }
  });

  it('on its way out it takes no more taps, and a second Back closes nothing more', async () => {
    const page = await open('/library', PAGE, EDIT);
    const sheet = page.sheets()[0] as FakeElement;
    expect(reactProps(sheet).onClickCapture).toBeUndefined();
    await page.press('Cancel');
    let stopped = 0;
    const tap = { preventDefault: () => (stopped += 1), stopPropagation: () => (stopped += 1) };
    (reactProps(sheet).onClickCapture as (e: unknown) => void)(tap);
    expect(stopped).toBe(2);
    // The scrim's tap, and what the browser sends for Escape or Android's Back.
    await page.tapScrim(performance.now() + 1000);
    expect(browser.url()).toBe(PAGE); // not back to /library
  });

  it('a new card, saved, never reads as its own double as it leaves', async () => {
    const page = await open('/library', PAGE, NEW);
    await page.type('Technique name', 'Lab Move');
    expect(page.text()).not.toMatch(/already/i);
    await page.press('Save');
    expect(deck.cards.has('lab_move')).toBe(true);
    expect(page.isLeaving()).toBe(true);
    expect(page.text()).not.toMatch(/already/i);
    // Saved once: its Save is not to be pressed again.
    const save = page.inSheet((e) => e.getAttribute('aria-label') === 'Save', 'Save');
    expect(save.getAttribute('aria-disabled')).toBe('true');
  });

  it('a card deleted from its editor never says it is gone as it leaves', async () => {
    const page = await open('/library', PAGE, EDIT);
    await page.press('^Delete technique$');
    await page.press('^(?:Tap|Press) again');
    expect(deck.cards.has('knee_slide')).toBe(false);
    expect(page.isLeaving()).toBe(true);
    expect(page.text()).not.toContain(EDITOR_COPY.missingTechnique);
    page.inSheet((e) => e.getAttribute('aria-label') === 'Technique name', 'form');
  });

  it('a save that fails leaves the form as it was, live again', async () => {
    deck.refuse = true;
    const page = await open('/library', PAGE, EDIT);
    await page.type('Technique name', 'Knee Cut');
    await page.press('Save');
    expect(deck.toasts).toEqual([EDITOR_COPY.saveFailed]);
    expect(page.isLeaving()).toBe(false);
    const save = page.inSheet((e) => e.getAttribute('aria-label') === 'Save', 'Save');
    expect(reactProps(save).disabled).not.toBe(true);
    // Deleted elsewhere meanwhile: this one is told.
    await act(async () => {
      deck.cards.delete('knee_slide');
      deck.changed();
    });
    expect(page.text()).toContain(EDITOR_COPY.missingTechnique);
  });

  it('left by Back, what was typed is kept: said once, with the sheet gone', async () => {
    const page = await open('/library', PAGE, EDIT);
    await page.type('Technique name', 'Knee Cut');
    await page.back();
    expect(page.isLeaving()).toBe(true);
    expect(deck.toasts).toEqual([]);
    await page.gone();
    expect(page.sheets()).toHaveLength(0);
    expect(deck.toasts).toEqual([EDITOR_COPY.draftKept]);
    expect(editorDrafts.get()).toHaveLength(1);
  });
});

describe('opening', () => {
  it('one sheet: nothing until its card is read, a spinner when that takes long', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    deck.isReading = true;
    const read = async (after: number) => {
      await act(async () => vi.advanceTimersByTime(after));
      const before = page.sheets().map((sheet) => sheet.byClass('k-spinner') !== null);
      await act(async () => {
        deck.isReading = false;
        deck.changed();
      });
      return before;
    };
    let page = await open('/library', PAGE, EDIT);
    expect(await read(EDITOR_WAIT_MS - 1)).toEqual([]);
    expect(page.sheets()).toHaveLength(1);
    expect(page.sheets()[0]?.byClass('k-spinner')).toBeNull();
    await unmount();

    deck.isReading = true;
    page = await open('/library', PAGE, EDIT);
    expect(await read(EDITOR_WAIT_MS)).toEqual([true]);
    expect(page.sheets()).toHaveLength(1);
    expect(page.sheets()[0]?.byClass('k-spinner')).toBeNull();
  });

  it('once: a second tap before it is drawn opens no other over it', async () => {
    // Nothing shows until the card is read, so the page still takes the second
    // tap of a double tap. It used to push the same editor again: Save then
    // closed one entry onto the other, and went on turning.
    for (const taps of [[2], [1, 1]]) {
      deck.isReading = true;
      const page = await open('/library', PAGE);
      for (const times of taps) await page.tapPage('New technique', times);
      expect(browser.urls(), String(taps)).toEqual(['/library', PAGE, NEW.url]);
      // Nor does it open what has come under the finger: the page waits too.
      expect(page.waits()).toBe(true);
      await act(async () => {
        deck.isReading = false;
        deck.changed();
      });
      expect(page.sheets()).toHaveLength(1);
      await page.type('Technique name', `Lab Move ${taps.length}`);
      await page.press('Save');
      expect(browser.url()).toBe(PAGE);
      expect(page.isLeaving()).toBe(true);
      await page.gone();
      expect(page.waits()).toBe(false);
      await unmount();
    }
  });

  it('the page under it takes no tap from the first: a row came under the finger (review 2026-12-30)', async () => {
    // From a card's own page. Its sheet is drawn an instant before it is open,
    // and nothing was over the list then, nor before the positions were read.
    [deck.isListing, deck.isReading] = [true, true];
    const page = await open('/library', EDIT);
    const read = (what: 'isListing' | 'isReading') =>
      act(async () => {
        deck[what] = false;
        deck.changed();
      });
    expect([page.sheets().length, page.waits()]).toEqual([0, true]);
    await read('isListing');
    expect([page.sheets().length, page.waits()]).toEqual([0, true]);
    await read('isReading');
    expect([page.sheets().length, page.waits()]).toEqual([1, true]);
    await page.press('Cancel');
    await page.gone();
    expect([page.sheets().length, page.waits()]).toEqual([0, false]);
    await unmount();

    // Only for an editor: the list itself is there to be tapped.
    deck.isListing = true;
    expect((await open('/library', PAGE)).waits()).toBe(false);
  });

  it('what shows round it closes it once it is up: before, that tap was meant for the page', async () => {
    const before = performance.now();
    const page = await open('/library', PAGE, EDIT);
    const after = performance.now();
    // Pressed before the sheet came, or as it slides in: the second tap of a double tap.
    await page.tapScrim(before - 50);
    await page.tapScrim(before + SHEET_ENTER_MS - 1);
    expect(page.isLeaving()).toBe(false);
    await page.tapScrim(after + SHEET_ENTER_MS);
    expect(page.isLeaving()).toBe(true);
    expect(browser.url()).toBe(PAGE);
  });
});
