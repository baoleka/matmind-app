/**
 * The self-test param after a grade (owner decision 2026-10-09, SPEC §7
 * Technique detail): Rehearse's "Grade what you recalled" lands on
 * `/technique/<id>?test=1`, every step veiled. A RECORDED grade drops the
 * param from that history entry IN PLACE — a raw `history.replaceState` with
 * the router's state spread (`stripSelfTestParam`, like Capture's
 * `stripShareQuery`) — so a reload, or Back / Forward onto the entry, shows the
 * notes instead of re-veiling a graded test.
 *
 * The entry keeps its key, so the shell's ScrollRestore (keyed on it) leaves
 * the page where it was: a grade at the bottom of a long test does not jump to
 * the top (adversarial review round 1). The strip needs the entry the test was
 * opened on to still be current: a grade that lands after a tab switch on the
 * same page strips it; one that lands after a swipe to a sibling, another
 * route or under a sheet's entry leaves every URL alone. Stopping a test, or
 * a grade the repo refuses, keeps the param.
 *
 * LIVE: the real TechniqueScreen, TechniqueDetailView and StepsTab, and the
 * shell's real ScrollRestore, under a declarative MemoryRouter (the app's
 * BrowserRouter mode) on the fake DOM. A fake browser history is kept in step
 * with the router's navigations — as BrowserRouter writes it — and records
 * every raw write. Only the detail's Dexie model and `recordReview` are faked.
 */
import { act, createElement, useEffect } from 'react';
import {
  MemoryRouter,
  Route,
  Routes,
  useLocation,
  useNavigate,
  type Location,
  type NavigateFunction,
} from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TechniqueDetailModel } from '../src/app/screens/technique/TechniqueDetail';
import TechniqueScreen from '../src/app/screens/technique/TechniqueScreen';
import { stripSelfTestParam, type SelfTestWindow } from '../src/app/screens/technique/selfTestUrl';
import { techniqueSelfTestPath, withoutSelfTest } from '../src/app/nav';
import { sheetHistoryState } from '../src/app/ui/kit/Sheet';
import { ScrollRestore } from '../src/app/ui/layout/ScrollRestore';
import type { PositionRow, TechniqueRow } from '../src/shared/types';
import { FakeElement, installFakeDom, reactProps } from './helpers/fakeDom';

const NOW = '2026-10-09T10:00:00.000Z';

const fake = vi.hoisted(() => ({
  calls: [] as { techniqueId: string; quality: number }[],
  /** Set: recordReview waits for it before resolving. */
  gate: null as Promise<void> | null,
}));

vi.mock('motion/react', async () => {
  const { motionStandIn } = await import('./helpers/reviewHarness');
  return motionStandIn();
});
vi.mock('dexie-react-hooks', () => ({ useLiveQuery: () => undefined }));

vi.mock('../src/app/db/repo', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/app/db/repo')>();
  return {
    ...actual,
    recordReview: async (techniqueId: string, quality: number) => {
      fake.calls.push({ techniqueId, quality });
      if (fake.gate !== null) await fake.gate;
      if (techniqueId === 'now_a_reference_page') {
        throw new actual.NotAReviewCardError(techniqueId);
      }
      return {
        reviewId: 'r1',
        advanced: true,
        nextReview: '2026-10-10T10:00:00.000Z',
        repetitions: 1,
        reviewedAt: NOW,
      };
    },
  };
});

const position: PositionRow = {
  id: 'standing',
  name: 'Standing',
  kind: 'position',
  type: null,
  notes_md: '',
  sort_order: 0,
  created_at: NOW,
  updated_at: NOW,
  deleted_at: null,
};

/** A card; with no notes, its self-test shows the grade row at once. */
function card(id: string, name: string, notesMd = ''): TechniqueRow {
  return {
    id,
    position_id: 'standing',
    name,
    type: 'takedown',
    leads_to: null,
    trigger: 'Opponent stands tall, far from the grips',
    priority: null,
    cue: 'Grips first',
    gi_only: 0,
    in_gameplan: 1,
    notes_md: notesMd,
    sort_order: 0,
    created_at: NOW,
    updated_at: NOW,
    deleted_at: null,
  };
}

/** Twelve steps: the grade row only shows at the bottom of a long page. */
const LONG_NOTES = Array.from({ length: 12 }, (_, i) => `- Step ${i + 1}: drive and finish`).join(
  '\n',
);

const CARDS = new Map<string, TechniqueRow>([
  ['guard_pull', card('guard_pull', 'Guard Pull')],
  ['ankle_pick', card('ankle_pick', 'Ankle Pick', LONG_NOTES)],
  ['now_a_reference_page', card('now_a_reference_page', 'Gone Reference')],
]);

vi.mock('../src/app/screens/technique/TechniqueDetail', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../src/app/screens/technique/TechniqueDetail')>();
  return {
    ...actual,
    useTechniqueDetailModel: (techniqueId: string): TechniqueDetailModel => {
      const technique = CARDS.get(techniqueId);
      return {
        detail:
          technique === undefined
            ? null
            : { technique, position, srs: undefined, status: 'new', sortKey: '', concepts: [] },
        siblings: [...CARDS.values()],
        positionsById: new Map([[position.id, position]]),
      };
    },
  };
});

/** The fake browser: its URL and entry state, and every raw `replaceState`. */
const browser = {
  state: null as unknown,
  location: { pathname: '', search: '', hash: '' },
  writes: [] as { state: unknown; url: string }[],
};

let dom: ReturnType<typeof installFakeDom>;
let scrollCalls: number[] = [];
let scrollY = 0;
let loc: Location | null = null;
let nav: NavigateFunction = () => undefined;

beforeEach(() => {
  dom = installFakeDom();
  vi.stubGlobal('navigator', { vibrate: () => true });
  fake.calls.length = 0;
  fake.gate = null;
  browser.state = null;
  browser.location = { pathname: '', search: '', hash: '' };
  browser.writes = [];
  scrollCalls = [];
  scrollY = 0;
  loc = null;
  const history = {
    get state(): unknown {
      return browser.state;
    },
    replaceState(state: unknown, _unused: string, url?: string): void {
      browser.state = state;
      // The entry's own fields alone (its tab, technique/tabEntry.ts): the URL stays.
      if (url === undefined) return;
      browser.writes.push({ state, url });
      const next = new URL(url, 'https://matmind.test');
      browser.location = { pathname: next.pathname, search: next.search, hash: next.hash };
    },
  };
  Object.defineProperty(globalThis.window, 'scrollY', { get: () => scrollY, configurable: true });
  Object.defineProperty(globalThis.window, 'location', {
    get: () => browser.location,
    configurable: true,
  });
  Object.assign(globalThis.window, {
    history,
    innerHeight: 800,
    scrollTo(opts: { top: number }) {
      scrollCalls.push(opts.top);
      scrollY = opts.top;
    },
    // The shared wall clock ("since Jul 1", "next review …") aims its next tick.
    setTimeout: () => 0,
    clearTimeout: () => undefined,
  });
  Object.defineProperty(dom.document.documentElement, 'scrollHeight', {
    get: () => 6000,
    configurable: true,
  });
  Object.assign(dom.document, { visibilityState: 'visible' });
  Object.assign(globalThis, {
    requestAnimationFrame: () => 1,
    cancelAnimationFrame: () => undefined,
  });
});

afterEach(() => {
  Reflect.deleteProperty(globalThis, 'requestAnimationFrame');
  Reflect.deleteProperty(globalThis, 'cancelAnimationFrame');
  vi.unstubAllGlobals();
  dom.uninstall();
});

/**
 * Publishes the router's location and, on every NAVIGATION (a new key), writes
 * the browser's URL and entry state as BrowserRouter does: `{ usr, key, idx }`.
 * A raw `replaceState` is not a navigation, so nothing here undoes it.
 */
function Spy() {
  const location = useLocation();
  const navigate = useNavigate();
  useEffect(() => {
    loc = location;
    nav = navigate;
  });
  const { key, pathname, search, hash, state } = location;
  useEffect(() => {
    // A fresh load's first entry: BrowserRouter writes `{ idx: 0 }`, no key.
    browser.state = key === 'default' ? { idx: 0 } : { usr: state ?? null, key, idx: 1 };
    browser.location = { pathname, search, hash };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  return null;
}

async function mount(entries: string[]) {
  const { createRoot } = await import('react-dom/client');
  const container = dom.document.createElement('div');
  const root = createRoot(container as unknown as Element);
  await act(async () => {
    root.render(
      createElement(
        MemoryRouter,
        { initialEntries: entries, initialIndex: entries.length - 1 },
        createElement(ScrollRestore),
        createElement(Spy),
        createElement(
          Routes,
          null,
          createElement(Route, { path: '/technique/*', element: createElement(TechniqueScreen) }),
          createElement(Route, {
            path: '/rehearse',
            element: createElement('p', null, 'Rehearse'),
          }),
        ),
      ),
    );
  });
  const all = (): FakeElement[] => [...container.walk()];
  const press = async (el: FakeElement | undefined): Promise<void> => {
    if (el === undefined) throw new Error('nothing to press');
    const event = { currentTarget: el, target: el, preventDefault: () => undefined };
    await act(async () => {
      (reactProps(el).onClick as (e: typeof event) => void)(event);
    });
  };
  return {
    container,
    press,
    gradeButton: (q: number) => all().find((el) => el.getAttribute('data-q') === String(q)),
    button: (text: string) =>
      all().find((el) => el.tagName.toLowerCase() === 'button' && el.textContent.trim() === text),
    tab: (label: string) =>
      all().find((el) => el.getAttribute('role') === 'radio' && el.textContent.trim() === label),
    /** Lifts every veil of a test, so its grade row shows. */
    revealAll: async () => {
      const veils = all().filter((el) =>
        (el.getAttribute('class') ?? '').split(' ').includes('k-reveal__veil'),
      );
      expect(veils.length).toBeGreaterThan(0);
      for (const veil of veils) await press(veil);
    },
    unmount: async () => {
      await act(async () => {
        root.unmount();
      });
    },
  };
}

/** Holds recordReview's write until the returned opener runs. */
function holdTheWrite(): () => Promise<void> {
  let open = (): void => undefined;
  fake.gate = new Promise<void>((resolve) => {
    open = resolve;
  });
  return async () => {
    await act(async () => {
      open();
      await fake.gate;
    });
  };
}

describe('withoutSelfTest', () => {
  it('drops only the self-test flag', () => {
    expect(withoutSelfTest('?test=1')).toBe('');
    expect(withoutSelfTest('')).toBe('');
    expect(withoutSelfTest('?a=b&test=1')).toBe('?a=b');
    expect(withoutSelfTest('?test=1&a=b')).toBe('?a=b');
    expect(withoutSelfTest(new URL(techniqueSelfTestPath('x/y'), 'https://m').search)).toBe('');
  });
});

describe('stripSelfTestParam', () => {
  const win = (state: unknown, search = '?test=1'): SelfTestWindow & { written: unknown[] } => {
    const written: unknown[] = [];
    return {
      written,
      location: { pathname: '/technique/a%2Fb', search, hash: '#h' },
      history: {
        state,
        replaceState: (s: unknown, _t: string, url?: string | URL | null) => {
          written.push([s, url]);
        },
      },
    };
  };

  it('rewrites the entry it was opened on, its state spread, its path, other params and hash kept', () => {
    const w = win({ usr: { from: 'rehearse' }, key: 'k1', idx: 3 }, '?a=b&test=1');
    expect(stripSelfTestParam(w, 'k1')).toBe(true);
    expect(w.written).toEqual([
      [{ usr: { from: 'rehearse' }, key: 'k1', idx: 3 }, '/technique/a%2Fb?a=b#h'],
    ]);
  });

  it("a fresh load's first entry: no key in the state is react-router's 'default' key", () => {
    // BrowserRouter writes `{ idx: 0 }` over a fresh load's entry (no key, no
    // usr) and calls its location key 'default': a deep link or a reload of
    // `?test=1` must still be stripped after its grade.
    const fresh = win({ idx: 0 });
    expect(stripSelfTestParam(fresh, 'default')).toBe(true);
    expect(fresh.written).toEqual([[{ idx: 0 }, '/technique/a%2Fb#h']]);
    expect(stripSelfTestParam(win(null), 'default')).toBe(true);
    expect(stripSelfTestParam(win({ idx: 0 }), 'k1')).toBe(false);
  });

  it('leaves any other entry alone: another key, a sheet entry over it, no param', () => {
    const other = win({ usr: null, key: 'k2', idx: 3 });
    expect(stripSelfTestParam(other, 'k1')).toBe(false);
    const sheet = win(sheetHistoryState({ usr: null, key: 'k1', idx: 3 }, 'editor'));
    expect(stripSelfTestParam(sheet, 'k1')).toBe(false);
    const plain = win({ usr: null, key: 'k1', idx: 3 }, '');
    expect(stripSelfTestParam(plain, 'k1')).toBe(false);
    for (const w of [other, sheet, plain]) expect(w.written).toEqual([]);
  });
});

describe('the self-test param after a grade (owner decision 2026-10-09)', () => {
  it('a recorded grade strips ?test=1 from its entry in place: same key, state kept, no navigation', async () => {
    const view = await mount(['/rehearse', '/technique/guard_pull?test=1']);
    const key = loc?.key;
    expect(browser.location.search).toBe('?test=1');
    expect(view.container.byClass('k-graderow')).not.toBeNull();

    await view.press(view.gradeButton(4));

    expect(fake.calls).toEqual([{ techniqueId: 'guard_pull', quality: 4 }]);
    expect(browser.writes).toHaveLength(1);
    expect(browser.writes[0]?.url).toBe('/technique/guard_pull');
    expect(browser.writes[0]?.state).toEqual({ usr: null, key, idx: 1 });
    // No router navigation: the entry (and its key) is the same one.
    expect(loc?.key).toBe(key);
    // The page shows the notes, not a test: no grade row, no prompt.
    expect(view.container.byClass('k-graderow')).toBeNull();
    expect(view.container.textContent).toContain('No notes yet.');
    await view.unmount();
  });

  it('a revealed test graded at the bottom of a long page stays where it was (no jump to the top)', async () => {
    const view = await mount(['/rehearse', '/technique/ankle_pick?test=1']);
    await view.revealAll();
    scrollY = 2400; // the learner scrolled down to the grade row
    const before = scrollCalls.length;
    await view.press(view.gradeButton(5));
    expect(fake.calls).toEqual([{ techniqueId: 'ankle_pick', quality: 5 }]);
    expect(browser.writes.map((w) => w.url)).toEqual(['/technique/ankle_pick']);
    expect(scrollCalls.slice(before)).toEqual([]);
    expect(scrollY).toBe(2400);
    // The notes are in the clear, the test offered again.
    expect(view.container.byClass('k-reveal__veil')).toBeNull();
    expect(view.container.textContent).toContain('Step 12: drive and finish');
    expect(view.button('Test yourself')).toBeDefined();
    await view.unmount();
  });

  it('a deep link or a reload of ?test=1 (the first entry, key "default") is stripped too', async () => {
    const view = await mount(['/technique/guard_pull?test=1']);
    expect(loc?.key).toBe('default');
    await view.press(view.gradeButton(4));
    expect(browser.writes).toEqual([{ state: { idx: 0 }, url: '/technique/guard_pull' }]);
    await view.unmount();
  });

  it('Stop test leaves ?test=1: nothing was graded, a reload asks again', async () => {
    const view = await mount(['/rehearse', '/technique/ankle_pick?test=1']);
    await view.press(view.button('Stop test'));
    expect(fake.calls).toEqual([]);
    expect(browser.writes).toEqual([]);
    expect(browser.location.search).toBe('?test=1');
    await view.unmount();
  });

  it('a grade the repo refuses (no longer a review card) leaves the URL alone', async () => {
    const view = await mount(['/rehearse', '/technique/now_a_reference_page?test=1']);
    await view.press(view.gradeButton(4));
    expect(fake.calls).toEqual([{ techniqueId: 'now_a_reference_page', quality: 4 }]);
    expect(browser.writes).toEqual([]);
    await view.unmount();
  });

  it('a test started with "Test yourself" on the plain route grades without a write', async () => {
    const view = await mount(['/rehearse', '/technique/ankle_pick']);
    await view.press(view.button('Test yourself'));
    await view.revealAll();
    const focus = vi.spyOn(FakeElement.prototype, 'focus');
    await view.press(view.gradeButton(3));
    expect(fake.calls).toEqual([{ techniqueId: 'ankle_pick', quality: 3 }]);
    expect(browser.writes).toEqual([]);
    // The grade row went, and the focus with it: the next test's button takes it.
    expect(focus.mock.contexts).toEqual([view.button('Test yourself')]);
    expect(focus).toHaveBeenCalledWith({ preventScroll: true });
    // Stopped by hand, the button pressed is the same one: nothing to move.
    await view.press(view.button('Test yourself'));
    await view.press(view.button('Stop test'));
    expect(focus).toHaveBeenCalledTimes(1);
    focus.mockRestore();
    await view.unmount();
  });

  it('a grade still saving when the learner switches tab on the same page still strips it', async () => {
    const open = holdTheWrite();
    const view = await mount(['/rehearse', '/technique/guard_pull?test=1']);
    await view.press(view.gradeButton(5));
    // The Steps tab (and the StepsTab that awaits the write) goes away…
    await view.press(view.tab('Why'));
    await open();
    // …but the page and its entry are the test's: the param goes.
    expect(fake.calls).toEqual([{ techniqueId: 'guard_pull', quality: 5 }]);
    expect(browser.writes.map((w) => w.url)).toEqual(['/technique/guard_pull']);
    await view.unmount();
  });

  it('a grade that lands after a swipe to a sibling, or after another route, never touches the URL', async () => {
    let open = holdTheWrite();
    const view = await mount(['/rehearse', '/technique/guard_pull?test=1']);
    await view.press(view.gradeButton(4));
    // A swipe replaces the page with a sibling's (a new entry key).
    await act(async () => {
      await nav('/technique/ankle_pick', { replace: true });
    });
    await open();
    expect(browser.writes).toEqual([]);
    expect(browser.location.pathname).toBe('/technique/ankle_pick');

    // Same with the whole route gone: back on Rehearse, it stays there.
    open = holdTheWrite();
    await act(async () => {
      await nav('/technique/guard_pull?test=1');
    });
    await view.press(view.gradeButton(2));
    await act(async () => {
      await nav('/rehearse');
    });
    await open();
    expect(browser.writes).toEqual([]);
    expect(browser.location.pathname).toBe('/rehearse');
    await view.unmount();
  });
});
