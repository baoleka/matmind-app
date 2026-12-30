/**
 * Rules (SPEC §7 "Rules") — what RulesScreen keeps, or starts afresh, across
 * its own navigations (review of sections 3–6, s36): "Next hard call" asks
 * the next topic's own questions from the first; a drill session survives
 * "Learn more" and Back, and so does its summary's list of misses; "Check
 * yourself" never links to the page it is on; the hub's drill card counts
 * what the drill opens on; a drill question's headings go one level at a
 * time. RulesScreen is mounted for real inside a MemoryRouter with the app's
 * three /rules routes (one element at one place, as routes.tsx renders it);
 * only the data hook, the clock, the Sheet and the DB writers are stubbed.
 */
import { act, useEffect, type ReactElement } from 'react';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { installFakeDom, reactProps, type FakeElement } from './helpers/fakeDom';
import type { RulesProfile } from '../src/shared/rules/types';

const h = vi.hoisted(() => ({
  data: undefined as unknown,
  navigate: null as null | ((to: string | number) => void),
  path: '' as string,
  search: '' as string,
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
vi.mock('../src/app/ui/kit/Sheet', () => ({
  Sheet: ({ open, children }: { open: boolean; children: unknown }) => (open ? children : null),
}));

const BLUE: RulesProfile = { belt: 'blue', born: 1993, masters: false };

let dom: ReturnType<typeof installFakeDom> | null = null;

async function mountAt(path: string, data?: unknown) {
  if (dom === null) throw new Error('no fake DOM');
  Object.assign(globalThis.window, { setTimeout, clearTimeout, setInterval, clearInterval });
  const { foldOffmat } = await import('../src/shared/offmatWeek');
  h.data = data ?? { answers: new Map(), offmat: foldOffmat([]), profile: BLUE };
  const { MemoryRouter, Routes, Route, useNavigate, useLocation } = await import('react-router');
  const RulesScreen = (await import('../src/app/screens/rules/RulesScreen')).default;
  function Spy(): null {
    const navigate = useNavigate();
    const location = useLocation();
    useEffect(() => {
      h.navigate = (to) => void navigate(to as string);
      h.path = location.pathname;
      h.search = location.search;
      h.key = location.key;
    });
    return null;
  }
  const { createRoot } = await import('react-dom/client');
  const container = dom.document.createElement('div');
  const root = createRoot(container as unknown as Element);
  const tree: ReactElement = (
    <MemoryRouter initialEntries={[path]}>
      <Spy />
      <Routes>
        <Route path="/rules" element={<RulesScreen />} />
        <Route path="/rules/topic/:topicId" element={<RulesScreen />} />
        <Route path="/rules/:view" element={<RulesScreen />} />
      </Routes>
    </MemoryRouter>
  );
  await act(async () => {
    root.render(tree);
  });
  const buttons = () => [...container.walk()].filter((el) => el.localName === 'button');
  /** Buttons, and the links of the hub (a way on is a link when it only goes). */
  const ways = () =>
    [...container.walk()].filter((el) => el.localName === 'button' || el.localName === 'a');
  const fire = async (el: FakeElement) => {
    const fn = reactProps(el)['onClick'];
    if (typeof fn !== 'function') throw new Error(`no onClick on <${el.localName}>`);
    await act(async () => {
      (fn as (e: unknown) => void)({ button: 0, preventDefault() {}, stopPropagation() {} });
      await Promise.resolve();
    });
  };
  const click = async (text: RegExp) => {
    const el = ways().find((b) => text.test(b.textContent));
    if (el === undefined)
      throw new Error(`no button ${String(text)} in: ${container.textContent.slice(0, 300)}`);
    await fire(el);
  };
  /** Answer the card on screen: the first option, or reveal + grade 0 on an explain card. */
  const answerFirst = async () => {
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
  const back = async () => {
    await act(async () => {
      h.navigate?.(-1);
      await Promise.resolve();
    });
  };
  return {
    container,
    text: () => container.textContent,
    click,
    answerFirst,
    back,
    unmount: async () => {
      await act(async () => {
        root.unmount();
      });
    },
  };
}

describe('RulesScreen navigations', () => {
  beforeAll(() => {
    dom = installFakeDom();
  });
  afterAll(() => {
    dom?.uninstall();
    dom = null;
  });

  it('"Next hard call" starts the next topic\'s Check yourself at question 1', async () => {
    const m = await mountAt('/rules/topic/reaping');
    expect(m.text()).toMatch(/Question 1 of \d/);
    for (let i = 0; i < 3; i += 1) {
      await m.answerFirst();
      await m.click(/^Next(?! hard call)/);
    }
    expect(m.text()).toMatch(/Question 4 of \d/);
    await m.click(/^Next hard call/);
    expect(h.path).toBe('/rules/topic/leg_locks');
    // The leg-lock page's own first question — not the reaping page's position.
    const asked = /Question (\d+) of (\d+)/.exec(m.text());
    const done = /(\d+) of (\d+) right\. They come back in your drill\./.exec(m.text());
    expect({ asked: asked?.[0] ?? null, doneCard: done?.[0] ?? null }).toEqual({
      asked: expect.stringMatching(/^Question 1 of /),
      doneCard: null,
    });
    await m.unmount();
  });

  it('finish reaping\'s Check yourself, "Next hard call": leg locks asks its own questions', async () => {
    const m = await mountAt('/rules/topic/reaping');
    for (let i = 0; i < 6; i += 1) {
      await m.answerFirst();
      await m.click(/^Next(?! hard call)/);
    }
    expect(m.text()).toMatch(/\d of 6 right\. They come back in your drill\./);
    await m.click(/^Next hard call/);
    expect(h.path).toBe('/rules/topic/leg_locks');
    // Expected: "Question 1 of N" for leg locks. Actual: reaping's done card, nothing asked.
    expect(m.text()).toMatch(/Question 1 of \d/);
    await m.unmount();
  });

  it('Check yourself has no "Learn more": every question it asks is the page\'s own', async () => {
    const m = await mountAt('/rules/topic/reaping');
    await m.answerFirst();
    expect(m.text()).not.toContain('Learn more');
    await m.unmount();
  });

  it('a drill question: heading levels go up one at a time (axe heading-order, best-practice gate)', async () => {
    const m = await mountAt('/rules/drill');
    await m.click(/^Start/);
    const levels = [...m.container.walk()]
      .filter((el) => /^h[1-6]$/.test(el.localName))
      .map((el) => Number(el.localName.slice(1)));
    const jumps = levels.filter((lvl, i) => i > 0 && lvl > (levels[i - 1] ?? 0) + 1);
    expect({ levels, jumps }).toEqual({ levels, jumps: [] });
    await m.unmount();
  });

  it('"Learn more" mid-session, then Back: the drill session is still there', async () => {
    const m = await mountAt('/rules/drill');
    await m.click(/^Start/);
    expect(m.text()).toContain('Question 1 of 5');
    await m.answerFirst();
    await m.click(/^Learn more/);
    expect(h.path).not.toBe('/rules/drill');
    await m.back();
    expect(h.path).toBe('/rules/drill');
    // Expected: the frozen session, at the question answered. Actual: a new start screen.
    expect(m.text()).toContain('Question 1 of 5');
    await m.unmount();
  });

  it("the summary's misses: open one, Back, the list is still there for the next", async () => {
    const m = await mountAt('/rules/drill');
    await m.click(/^Start/);
    for (let i = 0; i < 5; i += 1) {
      // A wrong pick when the first option is right is fine: we only need >= 1 miss.
      await m.answerFirst();
      await m.click(/^(Next|Finish)/);
    }
    expect(m.text()).toContain('Session done');
    expect(m.text()).toContain('To go over again');
    const before = m.text();
    // Open the first miss (a ListRow is a <button> inside the misses list).
    const misses = [...m.container.walk()].filter(
      (el) =>
        el.localName === 'button' &&
        before.includes('To go over again') &&
        (el.getAttribute('class') ?? '').includes('k-row--tappable'),
    );
    expect(misses.length).toBeGreaterThan(0);
    const first = misses[0];
    if (first === undefined) throw new Error('no miss row');
    const fn = reactProps(first)['onClick'];
    await act(async () => {
      (fn as (e: unknown) => void)({});
      await Promise.resolve();
    });
    expect(h.path).not.toBe('/rules/drill');
    await m.back();
    expect(h.path).toBe('/rules/drill');
    expect(m.text()).toContain('To go over again');
    await m.unmount();
  });

  it('the hub\'s drill card counts what Drill opens (all three), and "Drill this ruleset" opens the next competition\'s', async () => {
    const { foldOffmat } = await import('../src/shared/offmatWeek');
    const { compScope } = await import('../src/shared/offmatEntry');
    const { answersByItem } = await import('../src/shared/rules/progress');
    const { drillItems } = await import('../src/app/screens/rules/rulesModel');
    const { localDayKey } = await import('../src/shared/day');
    const scope = compScope('01JBQ8Z9K3M4N5P6Q7R8S9T0VA');
    const inNine = new Date('2026-10-27T09:00:00.000Z');
    inNine.setDate(inNine.getDate() + 9);
    const offmat = foldOffmat([
      { scope, key: 'name', value: JSON.stringify('City Open') },
      { scope, key: 'date', value: JSON.stringify(localDayKey(inNine)) },
      { scope, key: 'type', value: JSON.stringify('ibjjf-gi') },
    ]);
    // One question per federation answered a month ago: all three due.
    const all = drillItems(BLUE, 2026, null);
    const log = (['ibjjf', 'adcc', 'grappling'] as const).map((org, i) => {
      const item = all.find((it) => it.org === org && it.kind === 'points');
      if (item === undefined) throw new Error(org);
      return {
        id: `01JNAVCOUNT${String(i).padStart(15, '0')}`,
        item_id: item.id,
        item_rev: 1,
        quality: 4,
        advances: 1 as const,
        reviewed_at: '2026-09-27T09:00:00.000Z',
      };
    });
    const m = await mountAt('/rules', { answers: answersByItem(log), offmat, profile: BLUE });
    const counts = () =>
      [...m.container.walk()]
        .map((el) => el.textContent)
        .find((text) => /^\d+ questions? due · \d+ new$/.test(text)) ?? null;
    const onHub = counts();
    expect(onHub).toBe('3 questions due · 5 new');
    await m.click(/^Choose what to drill$/);
    expect(h.path).toBe('/rules/drill');
    expect(counts()).toBe(onHub);
    await m.back();
    // One tap from its first question; the summary's way back is its own choices.
    await m.click(/^Drill this ruleset$/);
    expect(`${h.path}${h.search}`).toBe('/rules/drill?focus=ibjjf&start=1');
    expect(m.text()).toContain('Question 1 of 6');
    for (let i = 0; i < 7 && !m.text().includes('Session done'); i += 1) {
      await m.answerFirst();
      await m.click(/^(Next|Finish)/);
    }
    await m.click(/^Back to the drill$/);
    expect(counts()).toBe('1 question due · 5 new');
    await m.unmount();
  });

  describe('review s3', () => {
    /** One competition 9 days out (IBJJF gi), so the hub offers "Drill this ruleset". */
    const withComp = async () => {
      const { foldOffmat } = await import('../src/shared/offmatWeek');
      const { compScope } = await import('../src/shared/offmatEntry');
      const { localDayKey } = await import('../src/shared/day');
      const scope = compScope('01JBQ8Z9K3M4N5P6Q7R8S9T0VA');
      const at = new Date('2026-10-27T09:00:00.000Z');
      at.setDate(at.getDate() + 9);
      return {
        answers: new Map(),
        offmat: foldOffmat([
          { scope, key: 'date', value: JSON.stringify(localDayKey(at)) },
          { scope, key: 'type', value: JSON.stringify('ibjjf-gi') },
        ]),
        profile: BLUE,
      };
    };

    it('"Learn more" then Back: the question comes back answered (its Next), recorded once', async () => {
      db.recordRuleAnswer.mockClear();
      const m = await mountAt('/rules/drill');
      await m.click(/^Start/);
      await m.answerFirst();
      expect(db.recordRuleAnswer).toHaveBeenCalledTimes(1);
      await m.click(/^Learn more/);
      await m.back();
      expect(h.path).toBe('/rules/drill');
      expect(m.text()).toContain('Question 1 of 5');
      expect(m.text()).toMatch(/Next|Finish/);
      expect(m.text()).toMatch(/Right|Not quite/);
      expect(db.recordRuleAnswer).toHaveBeenCalledTimes(1);
      await m.unmount();
    });

    it('a fresh drill (the hub’s "Drill this ruleset") never shows an old session', async () => {
      const m = await mountAt('/rules', await withComp());
      // The hub's Start asks at once.
      await m.click(/^Start · 5 questions$/);
      expect(`${h.path}${h.search}`).toBe('/rules/drill?start=1');
      await m.answerFirst();
      await m.click(/^Next/);
      expect(m.text()).toContain('Question 2 of 5');
      await m.back();
      expect(h.path).toBe('/rules');
      await m.click(/^Drill this ruleset$/);
      expect(`${h.path}${h.search}`).toBe('/rules/drill?focus=ibjjf&start=1');
      expect(m.text()).toContain('Question 1 of 5');
      expect(m.text()).not.toMatch(/Right|Not quite/);
      await m.unmount();
    });

    it('a finished session, Back, then the hub’s Drill: the start screen, not the old summary', async () => {
      const m = await mountAt('/rules', await withComp());
      await m.click(/^Choose what to drill$/);
      await m.click(/^Start/);
      for (let i = 0; i < 6 && !m.text().includes('Session done'); i += 1) {
        await m.answerFirst();
        await m.click(/^(Next|Finish)/);
      }
      expect(m.text()).toContain('Session done');
      await m.back();
      await m.click(/^Choose what to drill$/);
      expect(m.text()).not.toContain('Session done');
      expect(m.text()).toMatch(/Start · /);
      await m.unmount();
    });

    it('"Learn more" then Back in a drill the hub started: the same question, not a new session', async () => {
      const m = await mountAt('/rules');
      await m.click(/^Start · /);
      await m.answerFirst();
      await m.click(/^Next/);
      await m.answerFirst();
      await m.click(/^Learn more/);
      await m.back();
      expect(`${h.path}${h.search}`).toBe('/rules/drill?start=1');
      expect(m.text()).toContain('Question 2 of 5');
      expect(m.text()).toMatch(/Right|Not quite/);
      await m.unmount();
    });

    it('Back to a session never moves focus (the restored scroll stays); Start and Next do', async () => {
      const { FakeElement } = await import('./helpers/fakeDom');
      const focus = vi.spyOn(FakeElement.prototype, 'focus');
      const m = await mountAt('/rules/drill');
      await m.click(/^Start/);
      expect(focus).toHaveBeenCalled();
      await m.answerFirst();
      await m.click(/^Learn more/);
      focus.mockClear();
      await m.back();
      expect(focus).not.toHaveBeenCalled();
      focus.mockRestore();
      await m.unmount();
    });
  });
});

describe('"Can I…?" (3.3)', () => {
  beforeAll(() => {
    dom = installFakeDom();
  });
  afterAll(() => {
    dom?.uninstall();
    dom = null;
  });

  it('a technique tapped: its answer comes into view, no further than it takes; words typed move nothing', async () => {
    const m = await mountAt('/rules');
    const answer = () => m.container.byClass('ru-answer');
    expect(answer()?.scrolled).toEqual([]);
    await m.click(/^Toe hold$/);
    expect(answer()?.textContent).toContain('Toe hold');
    expect(answer()?.scrolled).toEqual([{ block: 'nearest' }]);
    const field = m.container.byClass('k-search__input');
    await act(async () => {
      (reactProps(field as FakeElement).onChange as (e: unknown) => void)({
        target: { value: 'heel' },
      });
    });
    expect(answer()?.textContent).toContain('Heel hook');
    expect(answer()?.scrolled).toHaveLength(1);
    await m.unmount();
  });
});

describe('"Set your division" starts on the belt picked for "Can I…?" (review 2026-12-17, D6)', () => {
  beforeAll(() => {
    dom = installFakeDom();
  });
  afterAll(() => {
    dom?.uninstall();
    dom = null;
  });

  it('no division yet, Brown picked: the form opens on Brown, and Save stores brown', async () => {
    const { foldOffmat } = await import('../src/shared/offmatWeek');
    const offmat = await import('../src/app/db/offmat');
    const save = offmat.setOffmatEntries as unknown as ReturnType<typeof vi.fn>;
    save.mockClear();
    const m = await mountAt('/rules', {
      answers: new Map(),
      offmat: foldOffmat([]),
      profile: null,
    });
    const selects = () => [...m.container.walk()].filter((el) => el.localName === 'select');
    const beltPick = selects().find((el) => el.getAttribute('aria-label') === 'Belt');
    if (beltPick === undefined) throw new Error('no belt pick on the hub');
    await act(async () => {
      (reactProps(beltPick).onChange as (e: unknown) => void)({ target: { value: 'brown' } });
    });
    await m.click(/^Set your division$/);
    const form = [...m.container.walk()].find((el) => el.localName === 'form');
    if (form === undefined) throw new Error('no division form');
    const formBelt = [...form.walk()].find((el) => el.localName === 'select');
    expect(reactProps(formBelt as FakeElement).value).toBe('brown');
    await act(async () => {
      (reactProps(form).onSubmit as (e: unknown) => void)({ preventDefault() {} });
      await Promise.resolve();
    });
    const rows = save.mock.calls[0]?.[0] as { key: string; value: unknown }[] | undefined;
    expect(rows?.find((r) => r.key === 'belt')?.value).toBe('brown');
    await m.unmount();
  });

  /** The form alone, re-rendered as the live query would. Born 2000: no masters to offer in 2026. */
  async function form() {
    if (dom === null) throw new Error('no fake DOM');
    const offmat = await import('../src/app/db/offmat');
    const save = offmat.setOffmatEntries as unknown as ReturnType<typeof vi.fn>;
    save.mockClear();
    const { DivisionForm } = await import('../src/app/screens/rules/DivisionForm');
    const { createRoot } = await import('react-dom/client');
    const container = dom.document.createElement('div');
    const root = createRoot(container as unknown as Element);
    const stored = (profile: RulesProfile | null) =>
      act(async () => root.render(<DivisionForm profile={profile} year={2026} />));
    const el = (tag: string): FakeElement => {
      const found = [...container.walk()].find((e) => e.localName === tag);
      if (found === undefined) throw new Error(`no <${tag}>`);
      return found;
    };
    const change = (tag: string, value: string) =>
      act(async () => {
        (reactProps(el(tag)).onChange as (e: unknown) => void)({ target: { value } });
      });
    await stored(null);
    return {
      stored,
      belt: () => reactProps(el('select')).value,
      tapBelt: (belt: string) => change('select', belt),
      typeBorn: (year: string) => change('input', year),
      saved: async () => {
        await act(async () => {
          (reactProps(el('form')).onSubmit as (e: unknown) => void)({ preventDefault() {} });
          await Promise.resolve();
        });
        return save.mock.calls[0]?.[0] as unknown;
      },
      unmount: () => act(async () => root.unmount()),
    };
  }

  it('a belt that arrives while the sheet is open shows there, and a Save of the year leaves it', async () => {
    const f = await form();
    expect(f.belt()).toBe('white');
    await f.typeBorn('2000');
    await f.stored({ belt: 'purple', born: null, masters: false });
    expect(f.belt()).toBe('purple');
    expect(await f.saved()).toEqual([{ scope: 'profile', key: 'born', value: 2000 }]);
    await f.unmount();
  });

  it('a belt tapped in the sheet is the last word, whatever arrives meanwhile', async () => {
    const f = await form();
    await f.tapBelt('brown');
    await f.stored({ belt: 'purple', born: null, masters: false });
    expect(f.belt()).toBe('brown');
    expect(await f.saved()).toEqual([{ scope: 'profile', key: 'belt', value: 'brown' }]);
    await f.unmount();
  });

  it('no belt anywhere: a Save stores the one the sheet shows', async () => {
    const f = await form();
    await f.typeBorn('2000');
    expect(await f.saved()).toEqual([
      { scope: 'profile', key: 'belt', value: 'white' },
      { scope: 'profile', key: 'born', value: 2000 },
    ]);
    await f.unmount();
  });
});
