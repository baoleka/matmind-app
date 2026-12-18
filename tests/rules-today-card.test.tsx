/**
 * Today's ways to the Rules (SPEC §7 Today, "Rules"): when they show — rule
 * questions due (a changed rule's included), a competition the app teaches
 * within 21 days — and when they stay away; what each says and where it
 * goes; their data hook (the REAL `useRulesToday`, over mocked
 * storage: the hub's own counts, the next competition, the division year);
 * and its light imports — the rules model loads lazily, the rules' wording
 * never.
 */
import { act, useEffect, useState } from 'react';
import { MemoryRouter } from 'react-router';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { compScope } from '../src/shared/offmatEntry';
import type { OffmatEntryRow, RuleReviewLogRow } from '../src/shared/types';
import { installFakeDom } from './helpers/fakeDom';
import { staticClosure } from './helpers/staticImports';

const store = vi.hoisted(() => ({
  answers: [] as RuleReviewLogRow[],
  offmat: [] as OffmatEntryRow[],
}));
vi.mock('../src/app/db/rules', () => ({
  loadRuleAnswers: () => Promise.resolve(store.answers),
  recordRuleAnswer: vi.fn(),
}));
vi.mock('../src/app/db/offmat', () => ({
  loadOffmatRowsFrom: () => Promise.resolve(store.offmat),
  loadOffmatRows: () => Promise.resolve(store.offmat),
}));
// The clock's wake (Today's wall clock re-reads at that instant).
const wakes = vi.hoisted(() => ({ at: [] as (string | null)[] }));
vi.mock('../src/app/ui/useWallClock', () => ({
  useClockWake: (at: string | null) => {
    wakes.at.push(at);
  },
}));
// The live query, reduced to "read once after mount" (no Dexie here).
vi.mock('dexie-react-hooks', () => ({
  useLiveQuery: (querier: () => Promise<unknown>) => {
    const [value, setValue] = useState<unknown>(undefined);
    useEffect(() => {
      void querier().then(setValue);
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);
    return value;
  },
}));

const { RulesTodayCard } = await import('../src/app/screens/rules/RulesTodayCard');
// The card imports the rules model lazily; load it once up front so the
// card's own import resolves within a tick.
await import('../src/app/screens/rules/rulesPlan');

/** Tuesday 27 October 2026, 09:00 local. */
const NOW = new Date(2026, 9, 27, 9, 0, 0);
const AT = '2026-10-27T08:00:00.000Z';

let seq = 0;
const entry = (scope: string, key: string, value: unknown): OffmatEntryRow => {
  seq += 1;
  return { scope, key, value: JSON.stringify(value), updated_at: AT, updated_seq: seq };
};
const profile = (belt = 'blue', born = 1993): OffmatEntryRow[] => [
  entry('profile', 'belt', belt),
  entry('profile', 'born', born),
];
const comp = (id: string, date: string, type: string, name?: string): OffmatEntryRow[] => {
  const scope = compScope(id);
  return [
    entry(scope, 'date', date),
    entry(scope, 'type', type),
    ...(name === undefined ? [] : [entry(scope, 'name', name)]),
  ];
};
const answer = (itemId: string, at: string, rev = 1): RuleReviewLogRow => {
  seq += 1;
  return {
    id: `01JTODAY${String(seq).padStart(18, '0')}`,
    item_id: itemId,
    item_rev: rev,
    quality: 4,
    advances: 1,
    answer: '4',
    reviewed_at: at,
    updated_seq: seq,
  };
};

let dom: ReturnType<typeof installFakeDom> | null = null;

async function mount() {
  if (dom === null) throw new Error('no fake DOM');
  const { createRoot } = await import('react-dom/client');
  const container = dom.document.createElement('div');
  const root = createRoot(container as unknown as Element);
  await act(async () => {
    root.render(
      <MemoryRouter>
        <RulesTodayCard now={NOW} />
      </MemoryRouter>,
    );
  });
  // The lazy rules model and the read land on later ticks.
  for (let i = 0; i < 5; i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
  return {
    text: () => container.textContent,
    /** Each way on: where it goes, its title, what it adds. */
    ways: () =>
      [...container.walk()]
        .filter((el) => el.localName === 'a')
        .map((el) => [
          el.getAttribute('href'),
          el.byClass('k-linkcard__title')?.textContent,
          el.byClass('k-linkcard__hint')?.textContent,
        ]),
    unmount: async () => {
      await act(async () => {
        root.unmount();
      });
    },
  };
}

describe('the card', () => {
  beforeAll(() => {
    dom = installFakeDom();
    Object.assign(globalThis.window, { setTimeout, clearTimeout });
  });
  afterAll(() => {
    dom?.uninstall();
    dom = null;
  });
  beforeEach(() => {
    store.answers = [];
    store.offmat = [];
  });

  it('nothing due and no competition near: no card at all', async () => {
    store.offmat = profile();
    const m = await mount();
    expect(m.text()).toBe('');
    await m.unmount();
  });

  it('a question due: the count, and the way to the drill', async () => {
    store.offmat = profile();
    store.answers = [answer('ibjjf.points.mount', '2026-10-01T09:00:00.000Z')];
    const m = await mount();
    expect(m.ways()).toEqual([['/rules/drill?start=1', 'Rules', '1 question due']]);
    await m.unmount();
  });

  it('a changed rule counts as due and says so', async () => {
    store.offmat = profile();
    store.answers = [answer('ibjjf.points.mount', '2026-10-26T09:00:00.000Z', 0)];
    const m = await mount();
    expect(m.ways()).toEqual([
      ['/rules/drill?start=1', 'Rules', '1 question due · a rule changed, 1 asks again'],
    ]);
    await m.unmount();
  });

  it('an IBJJF gi competition in 12 days: its name, when it is, and the way to its rules', async () => {
    store.offmat = [
      ...profile(),
      ...comp('01JBQ8Z9K3M4N5P6Q7R8S9T0VA', '2026-11-08', 'ibjjf-gi', 'City Open'),
    ];
    const m = await mount();
    expect(m.ways()).toEqual([['/rules/ibjjf', 'City Open', 'In 12 days · gi · the IBJJF rules']]);
    await m.unmount();
  });

  it('both: the competition first, then the questions', async () => {
    store.offmat = [
      ...profile(),
      ...comp('01JBQ8Z9K3M4N5P6Q7R8S9T0VB', '2026-11-01', 'grappling-nogi'),
    ];
    store.answers = [answer('ibjjf.points.mount', '2026-10-01T09:00:00.000Z')];
    const m = await mount();
    expect(m.ways()).toEqual([
      [
        '/rules/grappling',
        'Grappling Industries competition',
        'In 5 days · no-gi · the Grappling Industries rules',
      ],
      ['/rules/drill?start=1', 'Rules', '1 question due'],
    ]);
    await m.unmount();
  });

  it('wakes Today’s clock when the next rule question comes due (review s3)', async () => {
    store.offmat = profile();
    // Answered this morning (right, the first time): due again a day later, to the instant.
    store.answers = [answer('ibjjf.points.mount', '2026-10-27T06:00:00.000Z')];
    wakes.at = [];
    const m = await mount();
    expect(wakes.at).toContain('2026-10-28T06:00:00.000Z');
    await m.unmount();
  });

  it('no card for a competition the app does not teach, nor one more than 21 days away', async () => {
    store.offmat = [
      ...profile(),
      ...comp('01JBQ8Z9K3M4N5P6Q7R8S9T0VC', '2026-11-01', 'fj-open'),
      ...comp('01JBQ8Z9K3M4N5P6Q7R8S9T0VD', '2026-12-01', 'ibjjf-nogi'),
    ];
    const m = await mount();
    expect(m.text()).toBe('');
    await m.unmount();
  });
});

describe('Today stays light', () => {
  it('the card never statically reaches the rules model or the rules’ wording', () => {
    const reach = [...staticClosure('src/app/screens/rules/RulesTodayCard.tsx')];
    for (const heavy of [
      'src/app/screens/rules/rulesPlan.ts',
      'src/app/screens/rules/rulesModel.ts',
      'src/app/screens/rules/rulesCopy.ts',
      'src/shared/rules/questions.ts',
      'src/shared/rules/legality.ts',
      'src/shared/rules/scenarios.ts',
    ]) {
      expect(reach, heavy).not.toContain(heavy);
    }
    expect(reach.some((file) => file.startsWith('src/app/screens/rules/content/'))).toBe(false);
  });
});
