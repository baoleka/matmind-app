/**
 * The technique page's competition line (SPEC §7 "Rules"): which techniques
 * get one (a name that maps to a rule — never an armbar, a defence or a
 * reference page), what it says for the athlete's division in each
 * federation (gi and no-gi apart only where they differ; a gi-only
 * technique in gi alone), the line asking for a division, where "The rules"
 * goes — and that the technique page reaches the line only through a lazy
 * import (the graph sheet's tap never waits for the rules model).
 */
import { act, useEffect, useState, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { OffmatEntryRow, PositionRow, TechniqueRow } from '../src/shared/types';
import { installFakeDom, reactProps, type FakeElement } from './helpers/fakeDom';
import { staticClosure } from './helpers/staticImports';

const store = vi.hoisted(() => ({
  profile: [] as OffmatEntryRow[],
  /** Other off-mat rows (competitions) beside the profile. */
  comps: [] as OffmatEntryRow[],
}));
vi.mock('../src/app/db/offmat', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/app/db/offmat')>();
  return {
    ...actual,
    loadOffmatRowsFrom: () => Promise.resolve([...store.comps, ...store.profile]),
  };
});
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

const { default: CompetitionLine } = await import('../src/app/screens/rules/CompetitionLine');
const { TechniqueDetailView } = await import('../src/app/screens/technique/TechniqueDetail');

const NOW = '2026-10-27T08:00:00.000Z';
const profile = (belt: string, born = 1993): OffmatEntryRow[] => [
  { scope: 'profile', key: 'belt', value: JSON.stringify(belt), updated_at: NOW },
  { scope: 'profile', key: 'born', value: JSON.stringify(born), updated_at: NOW },
];

const POSITION: PositionRow = {
  id: 'saddle',
  name: 'Saddle',
  kind: 'position',
  type: null,
  notes_md: '',
  sort_order: 0,
  created_at: NOW,
  updated_at: NOW,
  deleted_at: null,
};
const technique = (name: string, type: string | null): TechniqueRow => ({
  id: 'x',
  position_id: POSITION.id,
  name,
  type,
  leads_to: null,
  trigger: null,
  priority: null,
  cue: null,
  gi_only: 0,
  in_gameplan: 1,
  notes_md: '',
  sort_order: 0,
  created_at: NOW,
  updated_at: NOW,
  deleted_at: null,
});

describe('which techniques get a line', () => {
  const page = (name: string, type: string | null): string =>
    renderToStaticMarkup(
      <MemoryRouter>
        <TechniqueDetailView
          detail={{
            technique: technique(name, type),
            position: POSITION,
            srs: undefined,
            status: 'new',
            sortKey: '',
            concepts: [],
          }}
          siblings={[]}
          positionsById={new Map([[POSITION.id, POSITION]])}
          context="page"
          onNavigate={() => undefined}
          onEdit={() => undefined}
        />
      </MemoryRouter>,
    );

  it('a heel hook: the line’s room, held while its chunk loads', () => {
    const html = page('Inside heel hook', 'submission');
    expect(html).toContain('class="t-competition"');
    expect(html).toContain('t-competition__placeholder');
  });

  it('an armbar, a defence, a sweep or a reference page: none', () => {
    expect(page('Armbar from guard', 'submission')).not.toContain('t-competition');
    expect(page('Heel hook defence', 'submission')).not.toContain('t-competition');
    expect(page('Scissor sweep', 'sweep')).not.toContain('t-competition');
    expect(page('Heel hook', 'reference')).not.toContain('t-competition');
  });

  it('the technique page reaches the line only through a lazy import', () => {
    const reach = [...staticClosure('src/app/screens/technique/TechniqueDetail.tsx')];
    for (const heavy of [
      'src/app/screens/rules/CompetitionLine.tsx',
      'src/app/screens/rules/rulesModel.ts',
      'src/shared/rules/legality.ts',
      'src/shared/rules/division.ts',
    ]) {
      expect(reach, heavy).not.toContain(heavy);
    }
    expect(reach.some((file) => file.startsWith('src/app/screens/rules/content/'))).toBe(false);
    expect(reach).toContain('src/shared/rules/techClass.ts');
  });
});

let dom: ReturnType<typeof installFakeDom> | null = null;

async function mount(element: ReactElement) {
  if (dom === null) throw new Error('no fake DOM');
  const { createRoot } = await import('react-dom/client');
  const container = dom.document.createElement('div');
  const root = createRoot(container as unknown as Element);
  const seen: string[] = [];
  function Probe() {
    const location = useLocation();
    useEffect(() => {
      seen.push(location.pathname);
    }, [location]);
    return null;
  }
  await act(async () => {
    root.render(
      <MemoryRouter initialEntries={['/technique/x']}>
        <Routes>
          <Route path="*" element={element} />
        </Routes>
        <Probe />
      </MemoryRouter>,
    );
  });
  for (let i = 0; i < 3; i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
  const items = (): string[] =>
    [...container.walk()].filter((el) => el.localName === 'li').map((el) => el.textContent);
  const click = async (label: string) => {
    const el = [...container.walk()].find(
      (e): e is FakeElement => e.localName === 'button' && e.textContent === label,
    );
    if (el === undefined) throw new Error(`no button ${label}`);
    const fn = reactProps(el)['onClick'];
    if (typeof fn !== 'function') throw new Error('no onClick');
    await act(async () => {
      (fn as (e: unknown) => void)({});
      await Promise.resolve();
    });
  };
  return {
    text: () => container.textContent,
    items,
    click,
    last: () => seen[seen.length - 1],
    unmount: async () => {
      await act(async () => {
        root.unmount();
      });
    },
  };
}

describe('what the line says', () => {
  beforeAll(() => {
    dom = installFakeDom();
    Object.assign(globalThis.window, { setTimeout, clearTimeout });
  });
  afterAll(() => {
    dom?.uninstall();
    dom = null;
  });
  beforeEach(() => {
    store.profile = [];
    store.comps = [];
  });

  it('a blue belt’s heel hook: DQ in IBJJF and at Grappling Industries, legal in ADCC', async () => {
    store.profile = profile('blue');
    const m = await mount(<CompetitionLine tech="heel_hook" />);
    expect(m.text()).toContain('In competition · Blue · Adult');
    expect(m.items()).toEqual(['IBJJFDQ', 'ADCCIllegal', 'Grappling Ind.DQ']);
    await m.click('The rules');
    expect(m.last()).toBe('/rules/topic/leg_locks');
    await m.unmount();
  });

  it('a brown belt’s heel hook: gi and no-gi apart where they differ', async () => {
    store.profile = profile('brown');
    const m = await mount(<CompetitionLine tech="heel_hook" />);
    expect(m.items()[0]).toBe('IBJJFDQGiLegalNo-gi');
    expect(m.items()[2]).toBe('Grappling Ind.DQGiLegalNo-gi');
    await m.unmount();
  });

  it('a gi-only technique: the gi verdicts alone (ADCC has no gi division)', async () => {
    store.profile = profile('brown');
    const m = await mount(<CompetitionLine tech="heel_hook" giOnly />);
    expect(m.items()).toEqual(['IBJJFDQ', 'ADCCNo-gi only', 'Grappling Ind.DQ']);
    await m.unmount();
  });

  it('no division yet: it asks, and "Set your division" opens the Rules hub', async () => {
    const m = await mount(<CompetitionLine tech="heel_hook" />);
    expect(m.text()).toContain('Set your belt and year of birth');
    await m.click('Set your division');
    expect(m.last()).toBe('/rules');
    await m.unmount();
  });

  it('counts the division in the next competition’s year, as the hub does (review s3)', async () => {
    // 20 December 2026; an IBJJF no-gi event on 5 January 2027. Born 1997 with
    // masters chosen: 29 now, 30 in 2027 — so masters (c5) for that event.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 11, 20, 9, 0, 0));
    try {
      store.profile = [
        ...profile('brown', 1997),
        { scope: 'profile', key: 'masters', value: 'true', updated_at: NOW },
      ];
      const scope = 'comp:01JBQ8Z9K3M4N5P6Q7R8S9T0VA';
      store.comps = [
        { scope, key: 'date', value: JSON.stringify('2027-01-05'), updated_at: NOW },
        { scope, key: 'type', value: JSON.stringify('ibjjf-nogi'), updated_at: NOW },
      ];
      const m = await mount(<CompetitionLine tech="heel_hook" />);
      expect(m.text()).toContain('In competition · Brown · Masters');
      // Masters brown/black sit in c5 in no-gi too: heel hooks are a DQ in both attires.
      expect(m.items()[0]).toBe('IBJJFDQ');
      await m.unmount();
    } finally {
      vi.useRealTimers();
    }
  });
});
