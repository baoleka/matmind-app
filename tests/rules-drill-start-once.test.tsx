/**
 * Rules (SPEC §7 "Rules") — the drill's one-tap start, `?start=1`, is
 * followed once and then DROPPED from the history entry in place (a raw
 * `history.replaceState` with the router's state spread, as the technique
 * self-test's `?test=1`): the entry keeps its key, so the session started on
 * it is still found on Back / Forward inside Rules, while a remount on that
 * entry — the phone's Back after leaving Rules, a reload — opens on the
 * drill's choices instead of starting a session nobody asked for (review
 * 2026-12-17, D1).
 *
 * LIVE: the real RulesScreen and DrillPage under the real BrowserRouter, over
 * a stand-in browser history that keeps its entries, rewrites the current one
 * on `replaceState` and fires `popstate` on Back, as a browser does. Only the
 * data hook, the clock, the Sheet and the DB writers are stubbed.
 */
import { act, useEffect, type ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dropDrillStart, type DrillStartWindow } from '../src/app/screens/rules/drillStartUrl';
import { sheetHistoryState } from '../src/app/ui/kit/Sheet';
import type { RulesProfile } from '../src/shared/rules/types';
import {
  fireListeners,
  installFakeDom,
  reactProps,
  recordListeners,
  type FakeElement,
  type RecordedListener,
} from './helpers/fakeDom';

const h = vi.hoisted(() => ({
  data: undefined as unknown,
  navigate: null as null | ((to: string) => void),
  key: '' as string,
}));

const db = vi.hoisted(() => ({
  recordRuleAnswer: vi.fn<
    (answer: { itemId: string }) => Promise<{ id: string; advanced: boolean }>
  >(() => Promise.resolve({ id: 'x', advanced: true })),
  loadRuleAnswers: vi.fn(() => Promise.resolve([])),
}));
vi.mock('../src/app/db/rules', () => db);
vi.mock('../src/app/db/offmat', () => ({
  setOffmatEntries: vi.fn(() => Promise.resolve(3)),
  loadOffmatRows: vi.fn(() => Promise.resolve([])),
}));
vi.mock('../src/app/ui/kit/Toast', () => ({ toast: vi.fn() }));
vi.mock('../src/app/screens/rules/useRulesData', () => ({
  useRulesData: () => h.data,
}));
vi.mock('../src/app/ui/useWallClock', () => ({
  useWallClock: () => new Date('2026-10-27T09:00:00.000Z'),
}));
vi.mock('../src/app/ui/kit/Sheet', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/app/ui/kit/Sheet')>()),
  Sheet: ({ open, children }: { open: boolean; children: unknown }) => (open ? children : null),
}));

const BLUE: RulesProfile = { belt: 'blue', born: 1993, masters: false };
const ORIGIN = 'https://matmind.test';

/** The stand-in browser: its entries, the one shown, and every raw `replaceState`. */
const browser = {
  entries: [] as { state: unknown; url: string }[],
  index: 0,
  replaced: [] as { state: unknown; url: string }[],
};
const location = { origin: ORIGIN, pathname: '/', search: '', hash: '' };

function show(url: string): void {
  const at = new URL(url, ORIGIN);
  Object.assign(location, { pathname: at.pathname, search: at.search, hash: at.hash });
}

const here = (): string => `${location.pathname}${location.search}${location.hash}`;

const history = {
  get state(): unknown {
    return browser.entries[browser.index]?.state ?? null;
  },
  get length(): number {
    return browser.entries.length;
  },
  pushState(state: unknown, _title: string, url?: string): void {
    browser.entries.splice(browser.index + 1);
    browser.entries.push({ state, url: url ?? here() });
    browser.index = browser.entries.length - 1;
    if (url !== undefined) show(url);
  },
  replaceState(state: unknown, _title: string, url?: string): void {
    browser.entries[browser.index] = { state, url: url ?? here() };
    browser.replaced.push({ state, url: url ?? here() });
    if (url !== undefined) show(url);
  },
};

let dom: ReturnType<typeof installFakeDom>;
let windowListeners: RecordedListener[];

beforeEach(() => {
  dom = installFakeDom();
  windowListeners = recordListeners(globalThis.window as object);
  browser.entries = [{ state: null, url: '/' }];
  browser.index = 0;
  browser.replaced = [];
  show('/');
  Object.defineProperty(location, 'href', {
    configurable: true,
    get: () => `${ORIGIN}${here()}`,
  });
  vi.stubGlobal('location', location);
  vi.stubGlobal('history', history);
  Object.assign(globalThis.window as object, {
    location,
    history,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
  });
  db.recordRuleAnswer.mockClear();
});

afterEach(() => {
  vi.unstubAllGlobals();
  dom.uninstall();
});

/** The phone's Back: the browser shows the entry before, then tells the page. */
async function back(): Promise<void> {
  browser.index -= 1;
  const entry = browser.entries[browser.index];
  if (entry === undefined) throw new Error('nothing to go back to');
  show(entry.url);
  await act(async () => {
    fireListeners(windowListeners, 'popstate', { state: entry.state });
    await Promise.resolve();
  });
}

async function mountApp() {
  const { foldOffmat } = await import('../src/shared/offmatWeek');
  h.data = { answers: new Map(), offmat: foldOffmat([]), profile: BLUE };
  const { BrowserRouter, Routes, Route, useNavigate, useLocation } = await import('react-router');
  const RulesScreen = (await import('../src/app/screens/rules/RulesScreen')).default;
  function Spy(): null {
    const navigate = useNavigate();
    const at = useLocation();
    useEffect(() => {
      h.navigate = (to) => void navigate(to);
      h.key = at.key;
    });
    return null;
  }
  function Today(): ReactElement {
    return <p>TODAY SCREEN</p>;
  }
  const { createRoot } = await import('react-dom/client');
  const container = dom.document.createElement('div');
  const root = createRoot(container as unknown as Element);
  await act(async () => {
    root.render(
      <BrowserRouter>
        <Spy />
        <Routes>
          <Route path="/" element={<Today />} />
          <Route path="/rules" element={<RulesScreen />} />
          <Route path="/rules/topic/:topicId" element={<RulesScreen />} />
          <Route path="/rules/:view" element={<RulesScreen />} />
        </Routes>
      </BrowserRouter>,
    );
  });
  const buttons = () => [...container.walk()].filter((el) => el.localName === 'button');
  const fire = async (el: FakeElement) => {
    const fn = reactProps(el)['onClick'];
    if (typeof fn !== 'function') throw new Error(`no onClick on <${el.localName}>`);
    await act(async () => {
      (fn as (e: unknown) => void)({ button: 0, preventDefault() {}, stopPropagation() {} });
      await Promise.resolve();
    });
  };
  const click = async (text: RegExp) => {
    const el = buttons().find((b) => text.test(b.textContent));
    if (el === undefined) throw new Error(`no button ${String(text)}`);
    await fire(el);
  };
  const answer = async () => {
    const option = buttons().find((b) =>
      (b.getAttribute('class') ?? '').startsWith('ru-q__option'),
    );
    if (option === undefined) {
      await click(/Show the key points/);
      await click(/^0/);
    } else {
      await fire(option);
    }
  };
  const go = async (to: string) => {
    await act(async () => {
      h.navigate?.(to);
      await Promise.resolve();
    });
  };
  return {
    text: () => container.textContent,
    click,
    answer,
    go,
    unmount: async () => {
      await act(async () => {
        root.unmount();
      });
    },
  };
}

describe('the drill’s one-tap start is followed once, then gone from the address', () => {
  it('Today → drill (start=1): the entry is rewritten in place, its key kept', async () => {
    const app = await mountApp();
    await app.go('/rules/drill?start=1');
    expect(app.text()).toContain('Question 1 of 5');
    const entry = browser.entries[browser.index];
    expect(entry?.url).toBe('/rules/drill');
    expect((entry?.state as { key?: unknown } | null)?.key).toBe(h.key);
    // A reload reads the address bar: nothing asks to start there any more.
    expect(location.search).toBe('');
    await app.unmount();
  });

  it('finish, a tab to Today, the phone’s Back: the drill’s choices, no new session', async () => {
    const app = await mountApp();
    await app.go('/rules/drill?start=1');
    const entryKey = h.key;
    for (let i = 0; i < 6 && !app.text().includes('Session done'); i += 1) {
      await app.answer();
      await app.click(/^(Next|Finish)/);
    }
    expect(app.text()).toContain('Session done');
    const recorded = db.recordRuleAnswer.mock.calls.length;
    await app.go('/');
    expect(app.text()).toContain('TODAY SCREEN');
    await back();
    expect(h.key).toBe(entryKey);
    expect(app.text()).not.toMatch(/Question \d+ of \d+/);
    expect(app.text()).toMatch(/Start · \d+ questions?/);
    expect(db.recordRuleAnswer.mock.calls.length).toBe(recorded);
    await app.unmount();
  });

  it('with a focus: only start goes, the focus stays in the address', async () => {
    const app = await mountApp();
    await app.go('/rules/drill?focus=ibjjf&start=1');
    expect(app.text()).toContain('Question 1 of');
    expect(browser.entries[browser.index]?.url).toBe('/rules/drill?focus=ibjjf');
    await app.unmount();
  });
});

describe('dropDrillStart (the in-place write)', () => {
  const windowAt = (search: string, state: unknown) => {
    const writes: { state: unknown; url: string }[] = [];
    const win: DrillStartWindow = {
      location: { pathname: '/rules/drill', search, hash: '' },
      history: {
        state,
        replaceState: (next: unknown, _title: string, url?: string | URL | null) => {
          writes.push({ state: next, url: String(url) });
        },
      },
    };
    return { win, writes };
  };

  it('drops start, keeps every other param and the router’s state', () => {
    const state = { usr: null, key: 'k1', idx: 3 };
    const { win, writes } = windowAt('?focus=adcc&start=1', state);
    expect(dropDrillStart(win, 'k1')).toBe(true);
    expect(writes).toEqual([
      { state: { usr: null, key: 'k1', idx: 3 }, url: '/rules/drill?focus=adcc' },
    ]);
    expect(writes[0]?.state).not.toBe(state);
  });

  it('a fresh load’s first entry (no key: react-router’s "default")', () => {
    const { win, writes } = windowAt('?start=1', { idx: 0 });
    expect(dropDrillStart(win, 'default')).toBe(true);
    expect(writes.map((w) => w.url)).toEqual(['/rules/drill']);
  });

  it('leaves the address alone: another entry, a sheet’s entry, nothing to drop', () => {
    expect(dropDrillStart(windowAt('?start=1', { key: 'other', idx: 1 }).win, 'k1')).toBe(false);
    const sheet = sheetHistoryState({ usr: null, key: 'k1', idx: 1 }, 'rules-division');
    const covered = windowAt('?start=1', sheet);
    expect(dropDrillStart(covered.win, 'k1')).toBe(false);
    expect(covered.writes).toEqual([]);
    const plain = windowAt('?focus=ibjjf', { key: 'k1', idx: 1 });
    expect(dropDrillStart(plain.win, 'k1')).toBe(false);
    expect(plain.writes).toEqual([]);
  });

  it('a browser that refuses the write (Safari’s rate limit) costs the drill nothing', () => {
    const win: DrillStartWindow = {
      location: { pathname: '/rules/drill', search: '?start=1', hash: '' },
      history: {
        state: { key: 'k1', idx: 1 },
        replaceState: () => {
          throw new Error('SecurityError');
        },
      },
    };
    expect(dropDrillStart(win, 'k1')).toBe(false);
  });
});
