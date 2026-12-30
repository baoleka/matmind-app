/**
 * The Rules drill (SPEC §7 "Rules", `/rules/drill`): which questions a
 * session asks (yours only, due first then new in curriculum order,
 * federations alternating, focus, the per-session limit), the counts the hub
 * and Today show, and a session end to end — start, answer (recorded at the
 * question's rev), next, the summary with the misses.
 */
import { act, useState, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { HAPTIC_PATTERNS } from '../src/app/pwa/haptics';
import { answersByItem, type RuleAnswer } from '../src/shared/rules/progress';
import type { OrgId, RulesProfile } from '../src/shared/rules/types';
import type { DrillSession } from '../src/app/screens/rules/DrillPage';
import { installFakeDom, reactProps, type FakeElement } from './helpers/fakeDom';

const db = vi.hoisted(() => ({
  recordRuleAnswer: vi.fn(() => Promise.resolve({ id: 'x', advanced: true })),
  loadRuleAnswers: vi.fn(() => Promise.resolve([])),
}));
vi.mock('../src/app/db/rules', () => db);
vi.mock('../src/app/db/offmat', () => ({ setOffmatEntries: vi.fn(), loadOffmatRows: vi.fn() }));
vi.mock('../src/app/ui/kit/Toast', () => ({ toast: vi.fn() }));

const { drillCounts, drillItems, planDrill } = await import('../src/app/screens/rules/rulesModel');
const { DrillPage } = await import('../src/app/screens/rules/DrillPage');
const { foldOffmat } = await import('../src/shared/offmatWeek');

const BLUE: RulesProfile = { belt: 'blue', born: 1993, masters: false };
const YEAR = 2026;
const NOW = '2026-10-27T09:00:00.000Z';

let seq = 0;
const answered = (id: string, at: string, quality = 4): RuleAnswer => {
  seq += 1;
  return {
    id: `01JDRILL${String(seq).padStart(18, '0')}`,
    item_id: id,
    item_rev: 1,
    quality,
    advances: 1,
    reviewed_at: at,
  };
};

describe('planning a session', () => {
  it('asks only questions for your division; focus keeps one federation', () => {
    const all = drillItems(BLUE, YEAR, null);
    expect(all.some((i) => i.id === 'ibjjf.legal.heel_hook.c4')).toBe(true);
    expect(all.some((i) => i.id === 'ibjjf.legal.heel_hook.c6')).toBe(false);
    const adcc = drillItems(BLUE, YEAR, 'adcc');
    expect(adcc.length).toBeGreaterThan(0);
    expect(adcc.every((i) => i.org === 'adcc')).toBe(true);
  });

  it('a fresh start: the first new questions in curriculum order, federations alternating', () => {
    const plan = planDrill(drillItems(BLUE, YEAR, null), new Map(), NOW, 5);
    expect(plan).toHaveLength(5);
    expect(plan[0]?.topic).toBe('reaping');
    // Two federations side by side never repeat when both have questions left.
    expect(plan[0]?.org).not.toBe(plan[1]?.org);
  });

  it('due questions come first, then new ones; 0 new asks only the due', () => {
    const items = drillItems(BLUE, YEAR, null);
    const log = [answered('ibjjf.points.mount', '2026-10-01T09:00:00.000Z')];
    const plan = planDrill(items, answersByItem(log), NOW, 5);
    expect(plan[0]?.id).toBe('ibjjf.points.mount');
    expect(plan).toHaveLength(6);
    expect(planDrill(items, answersByItem(log), NOW, 0).map((i) => i.id)).toEqual([
      'ibjjf.points.mount',
    ]);
  });

  it('counts: due, and new up to the per-session setting', () => {
    const items = drillItems(BLUE, YEAR, null);
    const log = [answered('ibjjf.points.mount', '2026-10-01T09:00:00.000Z')];
    expect(drillCounts(items, answersByItem(log), NOW, 5)).toEqual({
      due: 1,
      fresh: 5,
      updated: 0,
    });
    expect(drillCounts(items, new Map(), NOW, 0)).toEqual({ due: 0, fresh: 0, updated: 0 });
  });

  it('a question whose rule changed counts as due — asked whatever the new-question setting', () => {
    const items = drillItems(BLUE, YEAR, null);
    // Answered at an older rev than the current one: its rule has changed.
    const log = [{ ...answered('ibjjf.points.mount', '2026-10-26T09:00:00.000Z'), item_rev: 0 }];
    expect(drillCounts(items, answersByItem(log), NOW, 0)).toEqual({
      due: 1,
      fresh: 0,
      updated: 1,
    });
    expect(planDrill(items, answersByItem(log), NOW, 0).map((i) => i.id)).toEqual([
      'ibjjf.points.mount',
    ]);
  });
});

const data = (profile: RulesProfile | null = BLUE) => ({
  answers: new Map(),
  offmat: foldOffmat([]),
  profile,
});

const noop = (): void => undefined;
const drillProps = (profile: RulesProfile | null = BLUE) => ({
  data: data(profile),
  year: YEAR,
  focus: null,
  onFocus: noop,
  session: null,
  onSession: noop,
  entryKey: 'entry',
  onNavigate: noop,
});

/** The drill as RulesScreen hosts it: the session and the focus held above the page. */
function DrillHost() {
  const [session, setSession] = useState<DrillSession | null>(null);
  const [focus, setFocus] = useState<OrgId | null>(null);
  return (
    <DrillPage
      data={data()}
      year={YEAR}
      focus={focus}
      onFocus={setFocus}
      session={session}
      onSession={setSession}
      entryKey="entry"
      onNavigate={noop}
    />
  );
}

describe('the page before a session', () => {
  it('focus, new per session, the counts and the start', () => {
    const html = renderToStaticMarkup(<DrillPage {...drillProps()} />);
    for (const text of [
      'Focus',
      'All three',
      'Grappling Ind.',
      'New questions per session',
      '0 questions due · 5 new',
      'Start · 5 questions',
    ]) {
      expect(html, text).toContain(text);
    }
  });

  it('no division yet: the questions for everyone, and a note to set it', () => {
    const html = renderToStaticMarkup(<DrillPage {...drillProps(null)} />);
    expect(html).toContain('Set your division on the Rules page');
    expect(html).toContain('Start ·');
  });
});

let dom: ReturnType<typeof installFakeDom> | null = null;

async function mount(element: ReactElement) {
  if (dom === null) throw new Error('no fake DOM');
  Object.assign(globalThis.window, { setTimeout, clearTimeout, setInterval, clearInterval });
  const { createRoot } = await import('react-dom/client');
  const container = dom.document.createElement('div');
  const root = createRoot(container as unknown as Element);
  await act(async () => {
    root.render(element);
  });
  const buttons = () => [...container.walk()].filter((el) => el.localName === 'button');
  const fire = async (el: FakeElement) => {
    const fn = reactProps(el)['onClick'];
    if (typeof fn !== 'function') throw new Error(`no onClick on <${el.localName}>`);
    await act(async () => {
      (fn as (e: unknown) => void)({});
      await Promise.resolve();
    });
  };
  const click = async (text: RegExp) => {
    const el = buttons().find((b) => text.test(b.textContent));
    if (el === undefined) throw new Error(`no button ${String(text)}`);
    await fire(el);
  };
  return {
    container,
    buttons,
    fire,
    click,
    unmount: async () => {
      await act(async () => {
        root.unmount();
      });
    },
  };
}

describe('a session', () => {
  beforeAll(() => {
    dom = installFakeDom();
  });
  afterAll(() => {
    dom?.uninstall();
    dom = null;
  });
  beforeEach(() => db.recordRuleAnswer.mockClear());

  it('a right answer is felt, a wrong one is not (2026-12-29)', async () => {
    const vibrate = vi.fn<(pattern: unknown) => boolean>(() => true);
    vi.stubGlobal('navigator', { vibrate });
    try {
      const seen = { right: 0, wrong: 0 };
      for (let run = 0; run < 6 && (seen.right === 0 || seen.wrong === 0); run += 1) {
        const m = await mount(<DrillHost />);
        await m.click(/^Start/);
        for (let i = 0; i < 5; i += 1) {
          const options = m
            .buttons()
            .filter((b) => (b.getAttribute('class') ?? '').startsWith('ru-q__option'));
          const option = options[run % Math.max(1, options.length)];
          if (option === undefined) {
            await m.click(/Show the key points/);
            await m.click(/^2/);
          } else {
            vibrate.mockClear();
            await m.fire(option);
            const right = (option.getAttribute('class') ?? '').includes('is-right');
            seen[right ? 'right' : 'wrong'] += 1;
            expect(vibrate.mock.calls).toEqual(right ? [[HAPTIC_PATTERNS.success]] : []);
          }
          await m.click(/^(Next|Finish)/);
        }
        await m.unmount();
      }
      expect(seen.right).toBeGreaterThan(0);
      expect(seen.wrong).toBeGreaterThan(0);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('start → answer → recorded at the question’s rev → next → … → the summary', async () => {
    const m = await mount(<DrillHost />);
    await m.click(/^Start/);
    expect(m.container.textContent).toContain('Question 1 of 5');
    for (let i = 0; i < 5; i += 1) {
      // Always the first option: some right, some wrong.
      const option = m
        .buttons()
        .find((b) => (b.getAttribute('class') ?? '').startsWith('ru-q__option'));
      if (option === undefined) {
        // An "explain it" card: reveal, then grade 2.
        await m.click(/Show the key points/);
        await m.click(/^2/);
      } else {
        await m.fire(option);
      }
      await m.click(/^(Next|Finish)/);
    }
    expect(db.recordRuleAnswer).toHaveBeenCalledTimes(5);
    for (const [input] of db.recordRuleAnswer.mock.calls as unknown as [{ rev: number }][]) {
      expect(input.rev).toBe(1);
    }
    expect(m.container.textContent).toContain('Session done');
    expect(m.container.textContent).toMatch(/\d of 5 right/);
    await m.unmount();
  });
});
