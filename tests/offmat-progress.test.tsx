/**
 * Off the mat — the Progress view and its charts (SPEC §7 "Off the mat",
 * Progress): before any logged week, what will be tracked and a way to
 * start; then the tiles, the two weekly charts (one focus stop each, the
 * arrows reading a week out loud, the load's 4-week mean and "!" flags), the
 * indicators with their verdicts, and every value in a table.
 */
import { act } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { addDays } from '../src/shared/day';
import { foldOffmat } from '../src/shared/offmatWeek';
import { installFakeDom, reactProps, type FakeElement } from './helpers/fakeDom';

const { ProgressView } = await import('../src/app/screens/offmat/ProgressView');
const { niceMax, WeeklyBars } = await import('../src/app/screens/offmat/charts');

const WEEK = '2026-10-26'; // ISO week 44
type Row = { scope: string; key: string; value: string };
const row = (scope: string, key: string, value: unknown): Row => ({
  scope,
  key,
  value: JSON.stringify(value),
});
const back = (k: number) => addDays(WEEK, -7 * k);

/** Six weeks: runs and HIIT done, club RPE, a heavy week 3 weeks ago. */
function history(): Row[] {
  const rows: Row[] = [];
  for (const k of [5, 4, 3, 2, 1, 0]) {
    const m = back(k);
    rows.push(row(m, 'done.run1', 1), row(m, 'done.hiit', 3));
    if (k !== 0) rows.push(row(m, 'done.run2', 6));
    for (let i = 0; i < 4; i += 1) rows.push(row(m, `dist.run1.${i}`, 900 + (5 - k) * 20));
    rows.push(row(m, 'hr.run1.end', 178), row(m, 'hr.run1.after', 140 - (5 - k)));
    rows.push(row(m, 'hiit.rounds', k <= 1 ? 10 : 8), row(m, 'hiit.blocks', 2));
    for (const s of ['s1', 's2', 's3', 's4']) rows.push(row(m, `rpe.${s}`, k === 2 ? 10 : 5));
    rows.push(row(m, 'weight.afternoon', 81.5));
  }
  return rows;
}

const view = (rows: Row[]) =>
  renderToStaticMarkup(
    <ProgressView data={foldOffmat(rows)} monday={WEEK} onFillWeek={() => undefined} />,
  );

describe('before the first logged week', () => {
  it('says what will be tracked, and offers to fill this week in', () => {
    const html = view([]);
    expect(html).toContain('Last 12 weeks');
    expect(html).toContain('Your curves will show here from your first logged week.');
    expect(html).toMatch(/<button[^>]*>Fill in this week<\/button>/);
    for (const name of ['4×4 pace', 'Heart-rate recovery', 'HIIT 20/10', 'Afternoon weight']) {
      expect(html).toContain(`>${name}</h4>`);
    }
    expect(html.match(/No data yet/g)).toHaveLength(4);
    expect(html).not.toContain('role="group"');
  });
});

describe('with six weeks logged', () => {
  const html = view(history());

  it('the window and the tiles: weeks tracked, off-mat done, mean load', () => {
    expect(html).toContain('Last 12 weeks · W33 to W44');
    expect(html).toMatch(/<dt>Weeks tracked<\/dt><dd>6<\/dd>/);
    expect(html).toMatch(/<dt>Off-mat done<\/dt><dd>\d+%<\/dd>/);
    expect(html).toMatch(/<dt>Mean load<\/dt><dd>[\d,]+ <small>AU<\/small><\/dd>/);
  });

  it('two charts, one focus stop each, read out at the latest week with data', () => {
    expect(html.match(/role="group" aria-roledescription="chart"/g)).toHaveLength(2);
    expect(html.match(/tabindex="0"/g)).toHaveLength(2);
    expect(html).toContain('Week 44 · 26 Oct – 1 Nov: ');
    // The drawing itself is hidden; the readout and the table carry the values.
    expect(html.match(/<svg width="100%" height="180" aria-hidden="true"/g)).toHaveLength(2);
  });

  it('the load chart: its legend, the mean of the 4 weeks before, a flag on the heavy week', () => {
    expect(html).toContain('Mean of the 4 weeks before');
    expect(html).toContain('More than 30% above it');
    expect(html).toContain('class="om-chart__line"');
    expect(html.match(/class="om-chart__flag"/g)?.length).toBeGreaterThanOrEqual(1);
  });

  it('the indicators, in the planner’s order, with a verdict each', () => {
    const names = [...html.matchAll(/<h4 class="om-ind__name"[^>]*>([^<]+)</g)].map((m) => m[1]);
    expect(names).toEqual([
      '4×4 pace',
      'Both 4×4 runs',
      'Heart-rate recovery',
      'HIIT 20/10',
      'Strength circuit',
      'Afternoon weight',
    ]);
    expect(html).toContain('Target reached'); // HIIT at 10, the weight stable
    expect(html).toContain('Since the start: +');
  });

  it('every value in a table, one row per logged week', () => {
    expect(html).toMatch(
      /<details class="om-more"><summary class="k-disc__head"><span class="k-disc__label">See every value in a table<\/span><svg[^>]*k-disc__chevron/,
    );
    expect(html.match(/<tr><th scope="row">W\d+/g)).toHaveLength(6);
  });
});

describe('review of section 5', () => {
  it('a competition week with data but nothing planned says so, not "no data" (L8)', () => {
    const html = view([
      row('comp:01JBQ8Z9K3M4N5P6Q7R8S9T0VA', 'date', '2026-11-01'),
      row(WEEK, 'weight.afternoon', 81.9),
      row(WEEK, 'rpe.s1', 5),
    ]);
    expect(html).toContain('Week 44 · 26 Oct – 1 Nov: no session planned');
    expect(html).not.toContain('Week 44 · 26 Oct – 1 Nov: no data');
  });
});

describe('WeeklyBars', () => {
  const bars = [
    { label: 'W42', value: 40, current: false, readout: 'Week 42: 40' },
    { label: 'W43', value: null, current: false, readout: 'Week 43: no data' },
    { label: 'W44', value: 80, current: true, readout: 'Week 44: 80', flag: true },
  ];

  it('the arrows, Home and End move the week read out; a tap picks one', async () => {
    const dom = installFakeDom();
    const { createRoot } = await import('react-dom/client');
    const container = dom.document.createElement('div');
    const root = createRoot(container as unknown as Element);
    try {
      await act(async () => {
        root.render(
          <WeeklyBars
            label="Test chart"
            bars={bars}
            max={100}
            tick={(t) => `${t}`}
            endLabel={(v) => `${v}`}
          />,
        );
      });
      const find = (pred: (el: FakeElement) => boolean): FakeElement => {
        const el = [...container.walk()].find(pred);
        if (el === undefined) throw new Error('missing');
        return el;
      };
      const readout = () => find((el) => el.localName === 'figcaption').textContent;
      const plot = find((el) => el.getAttribute('role') === 'group');
      const key = async (k: string, mods: Record<string, boolean> = {}) => {
        const preventDefault = vi.fn();
        await act(async () => {
          (reactProps(plot).onKeyDown as (e: unknown) => void)({ key: k, ...mods, preventDefault });
        });
        return preventDefault;
      };
      expect(readout()).toBe('Week 44: 80');
      await key('ArrowLeft');
      expect(readout()).toBe('Week 43: no data');
      await key('Home');
      expect(readout()).toBe('Week 42: 40');
      await key('End');
      expect(readout()).toBe('Week 44: 80');
      // Alt/Ctrl/Meta + arrows are the browser's (Back, Forward): untouched (review s5, L10).
      for (const mod of ['altKey', 'ctrlKey', 'metaKey']) {
        expect(await key('ArrowLeft', { [mod]: true }), mod).not.toHaveBeenCalled();
        expect(readout(), mod).toBe('Week 44: 80');
      }
      const hits = [...container.walk()].filter((el) =>
        (el.getAttribute('class') ?? '').includes('om-chart__hit'),
      );
      const hit = reactProps(hits[0] as FakeElement);
      await act(async () => {
        (hit.onClick as () => void)();
      });
      expect(readout()).toBe('Week 42: 40');
      // Not on the way down: a finger that scrolls the page from a chart
      // touches a week without asking for it.
      for (const early of ['onPointerDown', 'onMouseDown', 'onTouchStart', 'onPointerEnter']) {
        expect(hit[early], early).toBeUndefined();
      }
    } finally {
      act(() => root.unmount());
      dom.uninstall();
    }
  });

  it('draws no bar for a week without data, flags the flagged one, labels the last value', () => {
    const html = renderToStaticMarkup(
      <WeeklyBars label="T" bars={bars} max={100} tick={(t) => `${t}`} endLabel={(v) => `${v}%`} />,
    );
    expect(html.match(/class="om-chart__bar"/g)).toHaveLength(2);
    expect(html.match(/class="om-chart__flag"/g)).toHaveLength(1);
    expect(html).toMatch(/class="om-chart__end"[^>]*text-anchor="end"[^>]*>80%</);
    expect(html).toMatch(/class="om-chart__x is-current"[^>]*>W44</);
  });

  it('niceMax rounds a scale’s top up to 1, 2, 2.5 or 5 × 10ⁿ', () => {
    expect([0, 1, 7, 18, 24, 3049, 4345].map(niceMax)).toEqual([1, 1, 10, 20, 25, 5000, 5000]);
  });
});
