/**
 * The Rules screens (SPEC §7 "Rules"): the view model (the next competition
 * a rulebook applies to, "Can I…?" search and verdicts, the athlete's buckets
 * per attire), the route's views, and what the hub, a federation page and
 * the comparison render for a blue belt — and before a division is set.
 */
import { readFileSync } from 'node:fs';
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import { compScope } from '../src/shared/offmatEntry';
import { foldOffmat } from '../src/shared/offmatWeek';
import type { Belt, RulesProfile } from '../src/shared/rules/types';
import { CAN_I_PARAM, rulesCanIPath } from '../src/app/nav';
import { cascadedValue, type ElementModel } from './helpers/cssCascade';

vi.mock('../src/app/db/offmat', () => ({
  setOffmatEntries: vi.fn(() => Promise.resolve(3)),
  loadOffmatRows: vi.fn(() => Promise.resolve([])),
}));
vi.mock('../src/app/ui/kit/Toast', () => ({ toast: vi.fn() }));

const { canI, bucketsFor, nextCompetition, searchTechniques } =
  await import('../src/app/screens/rules/rulesModel');
const { RulesHub, divisionLine } = await import('../src/app/screens/rules/RulesHub');
const { FederationPage } = await import('../src/app/screens/rules/FederationPage');
const { ComparePage, compareRows, differs } = await import('../src/app/screens/rules/ComparePage');
const { viewOf } = await import('../src/app/screens/rules/RulesScreen');
const { DivisionForm, parseBorn } = await import('../src/app/screens/rules/DivisionForm');
const { SourceLine } = await import('../src/app/screens/rules/RulesBits');

const RULES_CSS = readFileSync(
  new URL('../src/app/screens/rules/rules.css', import.meta.url),
  'utf8',
);

const TODAY = '2026-10-27';
const YEAR = 2026;
const BLUE: RulesProfile = { belt: 'blue', born: 1993, masters: false };

type Row = { scope: string; key: string; value: string };
const row = (scope: string, key: string, value: unknown): Row => ({
  scope,
  key,
  value: JSON.stringify(value),
});
const comp = (ulidTail: string, date: string, type: string, state = 'active'): Row[] => {
  const scope = compScope(`01JBQ8Z9K3M4N5P6Q7R8S9T0${ulidTail}`);
  return [
    row(scope, 'name', `Open ${ulidTail}`),
    row(scope, 'date', date),
    row(scope, 'type', type),
    row(scope, 'state', state),
  ];
};

const data = (profile: RulesProfile | null = BLUE, rows: Row[] = []) => ({
  answers: new Map(),
  offmat: foldOffmat(rows),
  profile,
});

describe('the next competition a rulebook applies to', () => {
  it('the nearest active IBJJF one, today to 21 days out, with its attire', () => {
    const offmat = foldOffmat([
      ...comp('VA', '2026-11-10', 'ibjjf-nogi'),
      ...comp('VB', '2026-11-05', 'ibjjf-gi'),
    ]);
    expect(nextCompetition(offmat, TODAY)).toMatchObject({
      org: 'ibjjf',
      attire: 'gi',
      date: '2026-11-05',
      days: 9,
    });
  });

  it('none past, beyond 21 days, archived, or of a federation the app does not teach', () => {
    expect(nextCompetition(foldOffmat(comp('VA', '2026-10-20', 'ibjjf-gi')), TODAY)).toBeNull();
    expect(nextCompetition(foldOffmat(comp('VA', '2026-11-30', 'ibjjf-gi')), TODAY)).toBeNull();
    expect(
      nextCompetition(foldOffmat(comp('VA', '2026-11-05', 'ibjjf-gi', 'archived')), TODAY),
    ).toBeNull();
    expect(nextCompetition(foldOffmat(comp('VA', '2026-11-05', 'fj-open')), TODAY)).toBeNull();
    expect(nextCompetition(foldOffmat(comp('VA', TODAY, 'ibjjf-gi')), TODAY)?.days).toBe(0);
  });
});

describe('Can I…?', () => {
  it('finds techniques by name and by the words people use', () => {
    expect(searchTechniques('heel')).toEqual(['heel_hook']);
    expect(searchTechniques('Saddle')).toEqual(['knee_reaping']);
    expect(searchTechniques('kneebar')).toContain('knee_bar');
    expect(searchTechniques('kani basami')).toEqual(['scissor_takedown']);
    expect(searchTechniques('can opener')).toEqual(['can_opener']);
    expect(searchTechniques('full nelson')).toEqual(['neck_crank']);
    expect(searchTechniques('')).toHaveLength(24);
    expect(searchTechniques('zzz')).toEqual([]);
  });

  it('a whole name comes first, though a longer one holds it: the search links with names', () => {
    expect(searchTechniques('Toe hold')[0]).toBe('toe_hold');
    expect(searchTechniques('toe hold').length).toBeGreaterThan(1);
    expect(searchTechniques('Knee bar')[0]).toBe('knee_bar');
  });

  it('a blue belt: heel hook DQ in IBJJF and Grappling Industries; ADCC is no-gi only', () => {
    expect(canI('heel_hook', BLUE, 'gi', YEAR)).toEqual([
      { org: 'ibjjf', consequence: 'dq', graded: [] },
      { org: 'adcc', consequence: 'na', graded: [] },
      { org: 'grappling', consequence: 'dq', graded: [] },
    ]);
    // Knee reaping carries its graded cases (the page's own): the body limit is a DQ.
    expect(
      canI('knee_reaping', BLUE, 'gi', YEAR)[0]?.graded.find(
        (g) => g.case === 'foot_past_body_limit',
      )?.consequence,
    ).toBe('dq');
    // ADCC European Opens: heel hooks for professionals only.
    expect(canI('heel_hook', BLUE, 'nogi', YEAR).map((v) => v.consequence)).toEqual([
      'dq',
      'illegal',
      'dq',
    ]);
    // A chart that doesn't list it: null (the screen says so).
    expect(canI('small_joint', BLUE, 'gi', YEAR)[2]?.consequence).toBeNull();
  });

  it('buckets per attire, merged when the same', () => {
    expect(bucketsFor('ibjjf', BLUE, YEAR)).toEqual([{ bucket: 'c4', attires: ['gi', 'nogi'] }]);
    expect(bucketsFor('adcc', BLUE, YEAR)).toEqual([{ bucket: 'ai', attires: ['nogi'] }]);
    const purple: RulesProfile = { belt: 'purple', born: 1993, masters: false };
    expect(bucketsFor('grappling', purple, YEAR)).toEqual([
      { bucket: 'c3', attires: ['gi'] },
      { bucket: 'c4_nogi', attires: ['nogi'] },
    ]);
  });
});

describe('the screen', () => {
  it('routes the views it knows, and only those', () => {
    expect(viewOf(undefined)).toBe('hub');
    expect(viewOf('ibjjf')).toBe('ibjjf');
    expect(viewOf('compare')).toBe('compare');
    expect(viewOf('drill')).toBe('drill');
    expect(viewOf('IBJJF')).toBeNull();
    expect(viewOf('topic')).toBeNull();
  });

  it('a year of birth is four digits in range', () => {
    expect(parseBorn('1993')).toBe(1993);
    expect(parseBorn(' 1993 ')).toBe(1993);
    expect(parseBorn('95')).toBeNull();
    expect(parseBorn('1890')).toBeNull();
    expect(parseBorn('')).toBeNull();
  });

  it('the division line', () => {
    expect(divisionLine(BLUE, YEAR)).toBe('Blue · Adult · born 1993');
    expect(divisionLine({ belt: 'purple', born: 1990, masters: true }, YEAR)).toBe(
      'Purple · Masters · born 1990',
    );
    // A belt from Settings alone: "Adult" is only what it takes you for, so it says why.
    expect(divisionLine({ belt: 'brown', born: null, masters: false }, YEAR)).toBe(
      'Brown · Adult · year of birth not set',
    );
  });
});

const noop = () => undefined;
const render = (element: ReactElement): string =>
  renderToStaticMarkup(<MemoryRouter>{element}</MemoryRouter>);

describe('the hub', () => {
  it('answers before a division is set, for the belt picked there, an adult', () => {
    const hub = (asked: string) =>
      render(
        <RulesHub
          data={data(null)}
          asked={asked}
          year={YEAR}
          next={null}
          attire="gi"
          onAttire={noop}
          onEditDivision={noop}
          onNavigate={noop}
        />,
      );
    const html = hub('Heel hook (inside or outside)');
    expect(html).toContain('Can I…?');
    expect(html).toMatch(/<select class="k-inselect__native" aria-label="Belt"/);
    // Nobody's belt is assumed: it starts where everybody does.
    expect(html).toMatch(/<option value="white" selected="">White<\/option>/);
    expect(html.match(/class="ru-cani__name"/g)).toHaveLength(1);
    expect(html).toContain('DQ');
    // The way to a real division, and the drill, are there too: one filled button.
    expect(html).toContain('Set your division');
    expect(html).toContain('Start · 5 questions');
    expect(html.match(/k-btn--primary/g)?.length ?? 0).toBe(1);
  });

  it('the division sheet starts on the belt picked there, and on white when none was', () => {
    const start = (picked?: Belt) =>
      /<option value="(\w+)" selected="">/.exec(
        render(<DivisionForm profile={null} picked={picked} year={YEAR} />),
      )?.[1];
    expect(start('brown')).toBe('brown');
    expect(start()).toBe('white');
  });

  it('nothing typed: what is asked often, and the whole list folded', () => {
    const html = render(
      <RulesHub
        data={data()}
        year={YEAR}
        next={null}
        attire="gi"
        onAttire={noop}
        onEditDivision={noop}
        onNavigate={noop}
      />,
    );
    expect(html).not.toContain('ru-cani__name');
    expect(html).toContain('Knee bar');
    expect(html).toContain('All 24 techniques');
    expect(html).not.toContain('Calf slicer');
  });

  it('the next competition: its rules, its drill, and the way to your plan for it', () => {
    const next = nextCompetition(foldOffmat(comp('VA', '2026-11-05', 'ibjjf-gi')), TODAY);
    const html = render(
      <RulesHub
        data={data()}
        year={YEAR}
        next={next}
        attire="gi"
        onAttire={noop}
        onEditDivision={noop}
        onNavigate={noop}
      />,
    );
    expect(html).toContain('href="/rules/drill?focus=ibjjf&amp;start=1"');
    expect(html).toMatch(/href="\/offmat\/compete"[^>]*>.*?Your plan for/);
  });

  it('with a division: the line, Can I…?, the rulebooks and the comparison', () => {
    const html = render(
      <RulesHub
        data={data()}
        year={YEAR}
        next={null}
        attire="gi"
        onAttire={noop}
        onEditDivision={noop}
        onNavigate={noop}
      />,
    );
    expect(html).toContain('Blue · Adult · born 1993');
    expect(html).toContain('Can I…?');
    for (const name of ['IBJJF', 'ADCC', 'Grappling Industries', 'Compare the three']) {
      expect(html).toContain(name);
    }
    expect(html).toContain('Checked on 27 Oct 2026');
    // The drill card's button is the screen's one filled button.
    expect(html).toContain('Drill');
    expect(html.match(/k-btn--primary/g)?.length ?? 0).toBe(1);
    // The question comes first: it is what one opens the rules for at a venue.
    expect(html.indexOf('Can I…?')).toBeLessThan(html.indexOf('Blue · Adult · born 1993'));
    expect(html.indexOf('Can I…?')).toBeLessThan(html.indexOf('k-btn--primary'));
  });

  it('opens asked (`/rules?q=`, the search’s rules): the field holds it, only its answer shows', () => {
    const hub = (asked?: string): string =>
      render(
        <RulesHub
          data={data()}
          asked={asked}
          year={YEAR}
          next={null}
          attire="gi"
          onAttire={noop}
          onEditDivision={noop}
          onNavigate={noop}
        />,
      );
    const asked = hub('Heel hook (inside or outside)');
    expect(asked).toContain('value="Heel hook (inside or outside)"');
    expect(asked.match(/class="ru-cani__name"/g)).toHaveLength(1);
    expect(hub()).toContain('value=""');
    // The screen reads it from the address under the one name the links write.
    expect(rulesCanIPath('Toe hold & co')).toBe('/rules?q=Toe%20hold%20%26%20co');
    expect(CAN_I_PARAM).toBe('q');
  });
});

describe('a federation page', () => {
  const page = (org: 'ibjjf' | 'adcc' | 'grappling', profile: RulesProfile | null = BLUE) =>
    renderToStaticMarkup(
      <FederationPage
        org={org}
        data={data(profile)}
        year={YEAR}
        attire="gi"
        onEditDivision={noop}
      />,
    );

  it('IBJJF for a blue belt: 6 minutes, heel hooks and knee bars banned, reaping graded', () => {
    const html = page('ibjjf');
    expect(html).toContain('6 minutes');
    expect(html).toContain('Heel hook (inside or outside)');
    expect(html).toContain('Knee bar');
    expect(html).toContain('Your reaping foot crosses their midline → Penalty');
    expect(html).toContain('Your reaping foot goes past their far side (the body limit) → DQ');
    expect(html).toContain('2-2-2-3-4-4');
    // Every block cites the official document.
    expect(html.replace(/<[^>]+>/g, '')).toContain('IBJJF Rules Book · ');
    expect(html).toContain('rel="noopener noreferrer"');
  });

  it('the match lengths say what they count, and "2 points" is one figure', () => {
    const html = page('ibjjf');
    expect(html).toContain('<caption>Match length, in minutes</caption>');
    expect(html).toContain('<td class="k-num">2 points</td>');
    const cell: ElementModel = {
      tag: 'td',
      classes: ['k-num'],
      parent: { tag: 'table', classes: ['ru-table'] },
    };
    expect(cascadedValue(RULES_CSS, 'white-space', cell)).toBe('nowrap');
  });

  it('the jump row fades at the screen’s edges, on a ground that does not', () => {
    // The chips stopped dead at the page's margin, "Match" cut in two.
    const html = page('ibjjf');
    expect(html).toMatch(
      /<nav class="ru-jump" aria-label="Sections"><div class="k-chips"><button[^>]*>For you</,
    );
    const nav: ElementModel = { tag: 'nav', classes: ['ru-jump'] };
    expect(cascadedValue(RULES_CSS, 'background', nav)).toBe('var(--bg)');
    expect(cascadedValue(RULES_CSS, 'margin-inline', nav)).toBe('calc(var(--gutter) * -1)');
    expect(cascadedValue(RULES_CSS, 'mask-image', nav)).toBeNull();
    // A section lands clear of it: 64 px of row, then 16 of room.
    const section: ElementModel = { tag: 'section', classes: ['ru-section'] };
    expect(cascadedValue(RULES_CSS, 'scroll-margin-top', section)).toBe(
      'calc(var(--safe-t) + var(--touch) + var(--sp-8))',
    );
  });

  it('a label stands as far from its section as on every other page', () => {
    const section: ElementModel = { tag: 'section', classes: ['ru-section'] };
    const label: ElementModel = { tag: 'h2', classes: ['k-section-label'], parent: section };
    // 24 px of page over it, 12 − 4 under it.
    expect(cascadedValue(RULES_CSS, 'gap', { tag: 'div', classes: ['ru-screen'] })).toBe(
      'var(--sp-6)',
    );
    expect(cascadedValue(RULES_CSS, 'gap', section)).toBe('var(--sp-3)');
    expect(cascadedValue(RULES_CSS, 'margin', label)).toBe('0 0 calc(var(--sp-1) * -1)');
  });

  it('a source’s sign follows its title’s last word, onto the next line if need be', () => {
    const html = renderToStaticMarkup(
      <SourceLine src={{ doc: 'ibjjf-rules-2024', loc: '3.1 p. 17' }} />,
    );
    expect(html).toMatch(
      /class="ru-source__link">IBJJF Rules <span class="ru-source__end">Book<svg[^>]*>.*<\/svg><\/span><\/a>/,
    );
    const end: ElementModel = { tag: 'span', classes: ['ru-source__end'] };
    expect(cascadedValue(RULES_CSS, 'white-space', end)).toBe('nowrap');
    // A box of its own put the sign at the far edge of a title of two lines.
    expect(
      cascadedValue(RULES_CSS, 'display', { tag: 'a', classes: ['ru-source__link'] }),
    ).toBeNull();
  });

  it('ADCC says its rules are the European Opens’, notes the Americas, and gives professionals, Trials and Worlds apart', () => {
    const html = page('adcc');
    expect(html).toContain('European Opens rules');
    expect(html).toContain('Opens in the Americas');
    expect(html).toContain('Also banned at European Opens');
    expect(html).toContain('For professionals, at Trials and at the World Championship');
    expect(html).toContain('the first 3 min score no points');
  });

  it('no division yet: the page still teaches the whole chart', () => {
    const html = page('grappling', null);
    expect(html).toContain('Set your belt and year of birth');
    expect(html).toContain('Brown–black gi');
    expect(html).toContain('Advanced no-gi');
  });
});

describe('the comparison', () => {
  it('shows mount and the body triangle differ, sweeps agree', () => {
    const rows = compareRows(BLUE, 'nogi', YEAR);
    const differsAt = (key: string): boolean | undefined => {
      const found = rows.find((r) => r.key === key);
      return found === undefined ? undefined : differs(found);
    };
    const find = (key: string) => rows.find((r) => r.key === key);
    expect(differsAt('points.mount')).toBe(true);
    expect(differsAt('bodyTriangle')).toBe(true);
    expect(differsAt('points.sweep')).toBe(false);
    expect(find('tech.heel_hook')?.cells.adcc.text).toBe('Illegal');
  });

  it('a verdict is level with its federation’s name, with a glyph or without', () => {
    const cell = (kids: string): ElementModel => ({
      tag: 'div',
      classes: [kids],
    });
    for (const kind of ['ru-verdicts__item', 'ru-compare__cell']) {
      const dd: ElementModel = { tag: 'dd', classes: [], parent: cell(kind) };
      const badge: ElementModel = { tag: 'span', classes: ['k-badge', 'ru-verdict'], parent: dd };
      expect(cascadedValue(RULES_CSS, 'align-self', badge), kind).toBe('flex-start');
      expect(cascadedValue(RULES_CSS, 'min-height', badge), kind).toBe(
        'calc(var(--lh-small) + 4px)',
      );
    }
    expect(RULES_CSS).toMatch(
      /\.ru-verdicts__item dd,\s*\.ru-compare__cell dd:has\(> \.ru-verdict\) \{\s*display: flex;\s*flex-direction: column;/,
    );
    // The names take the same 2 px over and under.
    expect(RULES_CSS).toMatch(
      /\.ru-compare__cell:has\(> dd > \.ru-verdict\) dt \{\s*padding-block: 2px;/,
    );
    // Beside a name of two lines it keeps to the middle.
    const head: ElementModel = { tag: 'div', classes: ['ru-verdict-row__head'] };
    const alone: ElementModel = { tag: 'span', classes: ['k-badge', 'ru-verdict'], parent: head };
    expect(cascadedValue(RULES_CSS, 'align-self', alone)).toBeNull();
  });

  it('renders the three federations for every row', () => {
    const html = renderToStaticMarkup(
      <ComparePage data={data()} year={YEAR} attire="gi" onAttire={noop} />,
    );
    expect(html).toContain('Grappling Ind.');
    expect(html).toContain('differs');
    expect(html).toContain('No-gi only');
  });
});
