/**
 * Rules (SPEC §7 "Rules") — what the views say (review of sections 3–6, s36,
 * and the facts' round 2): Compare in gi never counts ADCC's "No-gi only" as
 * a difference; the reaping page's leg tangles follow the attire picked and
 * say which; "Can I…?" names only the techniques a query is about; a
 * penalty-ladder question's options never read as the ladder; a Save keeps a
 * masters choice made for a later year; picking the attire the next
 * competition has goes back to following it.
 */
import { act } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { RulesProfile } from '../src/shared/rules/types';
import { installFakeDom, reactProps } from './helpers/fakeDom';

const db = vi.hoisted(() => ({
  setOffmatEntries: vi.fn<(rows: unknown) => Promise<number>>(() => Promise.resolve(3)),
  loadOffmatRows: vi.fn(() => Promise.resolve([])),
}));
vi.mock('../src/app/db/rules', () => ({ recordRuleAnswer: vi.fn(), loadRuleAnswers: vi.fn() }));
vi.mock('../src/app/db/offmat', () => db);
vi.mock('../src/app/ui/kit/Toast', () => ({ toast: vi.fn() }));
// The fake DOM has no <select> (React reads `options`); the belt picker is not under test.
vi.mock('../src/app/ui/kit/SelectField', () => ({ SelectField: () => null }));

const { compareRows, differs } = await import('../src/app/screens/rules/ComparePage');
const { TopicPage } = await import('../src/app/screens/rules/TopicPage');
const { searchTechniques } = await import('../src/app/screens/rules/rulesModel');
const { attireToStore } = await import('../src/app/screens/rules/rulesPrefs');
const { buildRuleItems } = await import('../src/shared/rules/questions');
const { ORG_RULES } = await import('../src/shared/rules/legality');
const { foldOffmat } = await import('../src/shared/offmatWeek');

const BLUE: RulesProfile = { belt: 'blue', born: 1993, masters: false };
const BROWN: RulesProfile = { belt: 'brown', born: 1993, masters: false };

describe('Compare in gi', () => {
  it('"Only the differences" keeps a technique row only when IBJJF and Grappling Industries differ', () => {
    const rows = compareRows(BLUE, 'gi', 2026).filter((r) => r.key.startsWith('tech.'));
    const agreeing = rows.filter((r) => r.cells.ibjjf.text === r.cells.grappling.text);
    expect(agreeing.length).toBeGreaterThan(0);
    expect(agreeing.filter((r) => differs(r)).map((r) => r.key)).toEqual([]);
  });

  it('the match length: ADCC reads "No-gi only" in gi, its clock in no-gi', () => {
    const clock = (attire: 'gi' | 'nogi') =>
      compareRows(BLUE, attire, 2026).find((r) => r.key === 'clock')?.cells.adcc.text;
    expect(clock('gi')).toBe('No-gi only');
    expect(clock('nogi')).toMatch(/min/);
  });
});

describe('the reaping page’s leg tangles', () => {
  const page = (profile: RulesProfile | null, attire: 'gi' | 'nogi') =>
    renderToStaticMarkup(
      <TopicPage
        topic="reaping"
        data={{ answers: new Map(), offmat: foldOffmat([]), profile }}
        year={2026}
        attire={attire}
        onAttire={() => undefined}
        onNavigate={() => undefined}
      />,
    );
  const tangles = (html: string) =>
    html.slice(html.indexOf('Leg tangles'), html.indexOf('For your division'));

  it('a brown belt in no-gi (reaping legal): no penalty or DQ line, as "For your division" says', () => {
    const html = page(BROWN, 'nogi');
    expect(html.slice(html.indexOf('For your division'))).toMatch(/Knee reaping.*?IBJJF.*?Legal/s);
    expect(tangles(html)).not.toMatch(/IBJJF \((gi|no-gi)\): (Penalty|DQ)/);
  });

  it('a blue belt in gi: each line names the attire, and the saddle reads as the DQ it is', () => {
    const t = tangles(page(BLUE, 'gi'));
    expect(t).toContain('IBJJF (gi): Penalty');
    expect(t).toMatch(/far side \(the body limit\) — IBJJF \(gi\): DQ/);
    expect(t).not.toContain('Becomes one when: your reaping foot goes past their far side');
  });
});

describe('the leg tangles before a division is set', () => {
  const tangles = (profile: RulesProfile | null) => {
    const html = renderToStaticMarkup(
      <TopicPage
        topic="reaping"
        data={{ answers: new Map(), offmat: foldOffmat([]), profile }}
        year={2026}
        attire="nogi"
        onAttire={() => undefined}
        onNavigate={() => undefined}
      />,
    );
    return html.slice(html.indexOf('Leg tangles'), html.indexOf('Common mistakes'));
  };

  it('a white belt’s: never the adult black belt’s, for whom reaping is legal in no-gi', () => {
    const none = tangles(null);
    expect(none).toContain('IBJJF (no-gi): Penalty');
    expect(tangles({ belt: 'black', born: null, masters: false })).not.toContain('Penalty');
    // The lines themselves are a white belt's (the page's ids aside).
    const lines = (html: string) => html.replace(/<[^>]*>/g, ' ');
    const white = tangles({ belt: 'white', born: null, masters: false });
    expect(lines(white).startsWith(lines(none).slice(0, 400))).toBe(true);
  });
});

describe('Can I…? matches', () => {
  it('a query names only the techniques it is about', () => {
    expect({
      'single leg x': searchTechniques('single leg x'),
      headlock: searchTechniques('headlock'),
      'rolling kneebar': searchTechniques('rolling kneebar'),
      suplex: searchTechniques('suplex'),
      lift: searchTechniques('lift'),
      'body lock': searchTechniques('body lock'),
    }).toEqual({
      'single leg x': [],
      headlock: [],
      'rolling kneebar': ['knee_bar'],
      suplex: [],
      lift: [],
      'body lock': [],
    });
    expect(searchTechniques('flying')).not.toContain('jumping_closed_guard');
    expect(searchTechniques('inside heel hook')).toEqual(['heel_hook']);
    expect(searchTechniques('head outside')).toEqual(['head_outside_single']);
  });
});

describe('penalty-ladder questions', () => {
  it('the options never read as the ladder: no rung sits at its own place', () => {
    const ladder = buildRuleItems().filter((i) => i.kind === 'ladder');
    expect(ladder.length).toBeGreaterThan(0);
    const leaked = ladder.filter(
      (i) => i.options.indexOf(i.answer) === Number(i.params['rung']) - 1,
    );
    expect(leaked.map((i) => i.id)).toEqual([]);
  });

  it('each federation declares them: the same steps as its ladder', () => {
    for (const org of ['ibjjf', 'grappling'] as const) {
      const rules = ORG_RULES[org];
      expect([...rules.options.ladder].sort()).toEqual([...(rules.ladder?.value ?? [])].sort());
    }
    expect(ORG_RULES.adcc.options.ladder).toEqual([]);
  });
});

describe('the division form', () => {
  let dom: ReturnType<typeof installFakeDom> | null = null;
  beforeAll(() => {
    dom = installFakeDom();
  });
  afterAll(() => {
    dom?.uninstall();
    dom = null;
  });

  it('a Save made in a year before masters keeps the masters choice made for a later one', async () => {
    if (dom === null) throw new Error('no DOM');
    Object.assign(globalThis.window, { setTimeout, clearTimeout, setInterval, clearInterval });
    const { DivisionForm } = await import('../src/app/screens/rules/DivisionForm');
    const { createRoot } = await import('react-dom/client');
    const container = dom.document.createElement('div');
    const root = createRoot(container as unknown as Element);
    // Born 1997: 29 in 2026, 30 in 2027 (masters chosen for a 2027 competition).
    await act(async () => {
      root.render(
        <DivisionForm profile={{ belt: 'blue', born: 1997, masters: true }} year={2026} />,
      );
    });
    const form = [...container.walk()].find((el) => el.localName === 'form');
    if (form === undefined) throw new Error('no form');
    await act(async () => {
      (reactProps(form)['onSubmit'] as (e: unknown) => void)({ preventDefault() {} });
      await Promise.resolve();
    });
    const rows = db.setOffmatEntries.mock.calls[0]?.[0] as { key: string; value: unknown }[];
    expect(rows.some((r) => r.key === 'masters')).toBe(false);
    // Nothing changed in the form: nothing is written (the other device's
    // edit of an input stays — max review run 2, CompeteView.tsx:137).
    expect(rows).toEqual([]);
    await act(async () => {
      root.unmount();
    });
  });
});

describe('the attire preference', () => {
  it('picking the next competition’s attire goes back to following it (stored: none)', () => {
    expect(attireToStore('gi', 'gi')).toBeNull();
    expect(attireToStore('nogi', 'gi')).toBe('nogi');
    expect(attireToStore('nogi', 'nogi')).toBeNull();
  });
});

describe('the rulebook page’s tables', () => {
  it('every header cell has a name (axe empty-table-header): the corners say what the rows are', async () => {
    const { FederationPage } = await import('../src/app/screens/rules/FederationPage');
    const html = renderToStaticMarkup(
      <FederationPage
        org="ibjjf"
        data={{ answers: new Map(), offmat: foldOffmat([]), profile: BLUE }}
        year={2026}
        attire="gi"
        onEditDivision={() => undefined}
      />,
    );
    expect(html).toContain('<table');
    expect(html).not.toMatch(/<th[^>]*><\/th>/);
  });
});
