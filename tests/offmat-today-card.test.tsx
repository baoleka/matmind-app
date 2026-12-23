/**
 * Today's Off the mat card (SPEC §7 Today, "Off the mat"): what it says in
 * each state (planned, done, the week complete, rest before the sparring, a
 * club day, nothing), the competition and lighter-week lines, its title (the
 * way to the week), its secondary and ghost actions (links that push; "Mark
 * done" ticks today), and its light imports — no timer, no charts, no
 * research texts, no screen copy.
 */
import { act } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { compScope } from '../src/shared/offmatEntry';
import { foldOffmat, todayOffmat, type TodayOffmat } from '../src/shared/offmatWeek';
import { installFakeDom, reactProps, type FakeElement } from './helpers/fakeDom';
import { staticClosure } from './helpers/staticImports';

const db = vi.hoisted(() => ({
  // offmatWrite.ts registers the drafts' toast as it loads.
  registerOffmatFlushReporter: vi.fn(() => () => undefined),
  markSessionDone: vi.fn<(...args: unknown[]) => Promise<number>>(() => Promise.resolve(2)),
  loadOffmatRowsFrom: vi.fn(() => Promise.resolve([])),
}));
vi.mock('../src/app/db/offmat', () => db);
const toasts = vi.hoisted(() => ({ toast: vi.fn() }));
vi.mock('../src/app/ui/kit/Toast', () => toasts);
const hook = vi.hoisted(() => ({ value: undefined as TodayOffmat | undefined }));
vi.mock('../src/app/screens/offmat/useOffmatToday', () => ({
  useOffmatToday: () => hook.value,
}));

const { offmatTodayModel } = await import('../src/app/screens/offmat/offmatTodayModel');
const { OffmatTodayCard } = await import('../src/app/screens/offmat/OffmatTodayCard');

type Row = { scope: string; key: string; value: string };
const row = (scope: string, key: string, value: unknown): Row => ({
  scope,
  key,
  value: JSON.stringify(value),
});
const WEEK = '2026-10-26';
const today = (day: string, rows: Row[] = []) => todayOffmat(foldOffmat(rows), day);
const NOW = new Date(2026, 9, 27, 9);

beforeEach(() => {
  db.markSessionDone.mockClear();
  toasts.toast.mockClear();
  hook.value = undefined;
});

describe('what the card says', () => {
  it('planned today: the sessions, where they land', () => {
    const m = offmatTodayModel(today('2026-10-27'));
    expect(m.state).toBe('planned');
    expect(m.headline).toBe('Today: 4×4 run #1 and Strength circuit #1');
    expect(m.detail).toBe('A day off the mat.');
    expect(m.session?.session.id).toBe('run1');
    // One session on a club day: the HIIT after the shortest club session.
    const hiit = offmatTodayModel(today('2026-10-29'));
    expect(hiit.headline).toBe('Today: HIIT 20/10 · 15 min');
    expect(hiit.detail).toBe('After your club session.');
  });

  it('done today: what was done, then what comes next', () => {
    const m = offmatTodayModel(
      today('2026-10-27', [row(WEEK, 'done.run1', 1), row(WEEK, 'done.force1', 1)]),
    );
    expect(m.state).toBe('done');
    expect(m.headline).toBe('Done today: 4×4 run #1 and Strength circuit #1');
    expect(m.detail).toBe('Next: HIIT 20/10 on Thursday.');
  });

  it('a club day, the eve of the big sparring, a free day, the week complete', () => {
    expect(offmatTodayModel(today('2026-10-26'))).toMatchObject({
      state: 'club',
      headline: 'Club today, 19:00–21:00',
      detail: 'Next: 4×4 run #1 on Tuesday.',
    });
    expect(offmatTodayModel(today('2026-10-30'))).toMatchObject({
      state: 'rest',
      headline: 'Rest today: big sparring tomorrow',
    });
    const all = ['run1', 'run2', 'hiit', 'force1', 'force2'].map((s) => row(WEEK, `done.${s}`, 0));
    const done = [
      ...all,
      row(WEEK, 'weight.fasted', 80),
      row(WEEK, 'weight.afternoon', 81),
      row(WEEK, 'dist.run1.0', 900),
      row(WEEK, 'dist.run2.0', 900),
      row(WEEK, 'hr.run1.end', 175),
      row(WEEK, 'hr.run1.after', 140),
      row(WEEK, 'hr.run2.end', 175),
      row(WEEK, 'hr.run2.after', 140),
    ];
    expect(offmatTodayModel(today('2026-10-28', done)).state).toBe('complete');
  });

  it('a competition governing today, or a lighter week, adds its line', () => {
    const comp = compScope('01JBQ8Z9K3M4N5P6Q7R8S9T0VW');
    const c = (date: string) => [row(comp, 'name', 'Autumn Open'), row(comp, 'date', date)];
    expect(offmatTodayModel(today('2026-10-27', c('2026-11-05'))).context).toBe(
      'Autumn Open · D-9: last 4×4 at D-8.',
    );
    expect(offmatTodayModel(today('2026-10-27', c('2026-10-31'))).context).toBe(
      'Autumn Open · D-4: taper, no 4×4.',
    );
    // The eve and the day itself are the headline (review s6, below), not a line under it.
    expect(offmatTodayModel(today('2026-10-27', c('2026-10-28')))).toMatchObject({
      state: 'competition',
      headline: 'Autumn Open tomorrow',
      detail: 'Rest today.',
      context: null,
    });
    expect(offmatTodayModel(today('2026-10-27', [row(WEEK, 'deload', true)])).context).toBe(
      'Lighter week: about 70% of the usual dose.',
    );
  });
});

const card = (onNavigate: (to: string) => void = () => undefined) => (
  <MemoryRouter>
    <OffmatTodayCard now={NOW} onNavigate={onNavigate} />
  </MemoryRouter>
);

async function mount() {
  const dom = installFakeDom();
  const { createRoot } = await import('react-dom/client');
  const container = dom.document.createElement('div');
  const root = createRoot(container as unknown as Element);
  const onNavigate = vi.fn();
  await act(async () => {
    root.render(card(onNavigate));
  });
  const button = (text: string) => {
    const el = [...container.walk()].find(
      (e: FakeElement) => e.localName === 'button' && e.textContent === text,
    );
    if (el === undefined) throw new Error(`no button ${text}`);
    return el;
  };
  const click = async (el: FakeElement) => {
    await act(async () => {
      (reactProps(el).onClick as () => void)();
      await Promise.resolve();
      await Promise.resolve();
    });
  };
  return {
    button,
    click,
    onNavigate,
    headline: () => container.byClass('td-offmat__headline')?.textContent,
    rerender: async () => {
      await act(async () => {
        root.render(card(onNavigate));
      });
    },
    close: () => {
      act(() => root.unmount());
      dom.uninstall();
    },
  };
}

describe('the card', () => {
  it('nothing until its data is in; then the belt, the day and secondary or ghost actions only', () => {
    expect(renderToStaticMarkup(card())).toBe('');
    hook.value = today('2026-10-27');
    const html = renderToStaticMarkup(card());
    expect(html).toContain('om-belt om-belt--compact');
    expect(html).toMatch(/k-btn--secondary[^"]*">Start timer</);
    // Two sessions planned on Tuesday: the button says which one it ticks (review s6).
    expect(html).toMatch(/k-btn--ghost[^"]*">Mark 4×4 run #1 done</);
    expect(html).not.toContain('k-btn--primary');
    // One on Thursday: the headline names it, the button need not.
    hook.value = today('2026-10-29');
    expect(renderToStaticMarkup(card())).toMatch(/k-btn--ghost[^"]*">Mark done</);
  });

  it('draws the belt you picked, white until you do', () => {
    const drawn = () =>
      /<div class="om-belt om-belt--compact" data-belt="(\w+)"[^>]* aria-label="([^":]+):/
        .exec(renderToStaticMarkup(card()))
        ?.slice(1);
    hook.value = today('2026-10-27');
    expect(drawn()).toEqual(['white', 'Belt']);
    hook.value = today('2026-10-27', [row('profile', 'belt', 'black')]);
    expect(drawn()).toEqual(['black', 'Black belt']);
  });

  it('its title is the way to the week, whatever the day holds', () => {
    for (const day of ['2026-10-26', '2026-10-27', '2026-10-30', '2026-11-01']) {
      hook.value = today(day);
      const heading = /<h2 [^>]*>([\s\S]*?)<\/h2>/.exec(renderToStaticMarkup(card()))?.[1] ?? '';
      expect(heading, day).toMatch(/^<a [^>]*href="\/offmat"/);
      expect(heading.replace(/<[^>]*>/g, ''), day).toBe('Off the mat');
    }
  });

  it('Start timer pushes its link; Mark done ticks today with its default RPE', async () => {
    hook.value = today('2026-10-27');
    const live = await mount();
    try {
      await live.click(live.button('Start timer'));
      expect(live.onNavigate).toHaveBeenLastCalledWith('/offmat/timer?session=run1');
      await live.click(live.button('Mark 4×4 run #1 done'));
      expect(db.markSessionDone).toHaveBeenCalledWith(WEEK, 'run1', 1, 8);
      // Its log is one tap away while it is fresh.
      const [message, options] = toasts.toast.mock.calls.at(-1) ?? [];
      expect(message).toBe('4×4 run #1 ticked.');
      expect(options?.actionLabel).toBe('Log it');
      options?.onAction?.();
      expect(live.onNavigate).toHaveBeenLastCalledWith('/offmat?open=run1');
    } finally {
      live.close();
    }
  });

  it('done today: Add your log opens that session’s log', async () => {
    hook.value = today('2026-10-27', [row(WEEK, 'done.run1', 1)]);
    const live = await mount();
    try {
      // Still something planned (the circuit): "Start timer" for it.
      await live.click(live.button('Start timer'));
      expect(live.onNavigate).toHaveBeenLastCalledWith('/offmat/timer?session=force1');
    } finally {
      live.close();
    }
    hook.value = today('2026-10-27', [row(WEEK, 'done.run1', 1), row(WEEK, 'done.force1', 1)]);
    const done = await mount();
    try {
      await done.click(done.button('Add your log'));
      expect(done.onNavigate).toHaveBeenLastCalledWith('/offmat?open=run1');
    } finally {
      done.close();
    }
  });
});

describe('Today stays light', () => {
  it('the card never reaches the timer, the charts, the research texts or the screen’s copy', () => {
    const reach = [...staticClosure('src/app/screens/offmat/OffmatTodayCard.tsx')];
    for (const heavy of [
      'src/app/screens/offmat/timerStore.ts',
      'src/app/screens/offmat/timerEngine.ts',
      'src/app/pwa/audio.ts',
      'src/app/screens/offmat/charts.tsx',
      'src/app/screens/offmat/researchCopy.ts',
      'src/app/screens/offmat/offmatCopy.ts',
      'src/shared/offmatStats.ts',
      'src/shared/offmatComp.ts',
    ]) {
      expect(reach, heavy).not.toContain(heavy);
    }
  });
});

describe('review of section 6', () => {
  it('what today is about leads: the competition day and its eve, a club session before rest, every slot (L5)', () => {
    const comp = compScope('01JBQ8Z9K3M4N5P6Q7R8S9T0VW');
    // D-Day on the club's Saturday: the competition, not "Club today".
    expect(
      offmatTodayModel(
        today('2026-10-31', [row(comp, 'name', 'Autumn Open'), row(comp, 'date', '2026-10-31')]),
      ),
    ).toMatchObject({
      state: 'competition',
      headline: 'Autumn Open today',
      detail: 'Follow your D-Day routine.',
      context: null,
    });
    // Wednesday's slot moved to Friday, the eve of Saturday's big sparring: club tonight.
    expect(offmatTodayModel(today('2026-10-30', [row('profile', 'club.s2.day', 4)]))).toMatchObject(
      {
        state: 'club',
        headline: 'Club today, 19:00–21:00',
        detail: 'No off-mat work: big sparring tomorrow.',
      },
    );
    // Monday's slot moved to a late Wednesday class: both of Wednesday's, in time order.
    const late = [
      row('profile', 'club.s1.day', 2),
      row('profile', 'club.s1.start', '21:30'),
      row('profile', 'club.s1.end', '23:00'),
    ];
    expect(offmatTodayModel(today('2026-10-28', late)).headline).toBe(
      'Club today, 19:00–21:00 and 21:30–23:00',
    );
  });

  it('two sessions today: "Mark" names the one it ticks, and holds a moment so a double tap ticks nothing else (M1)', async () => {
    vi.useFakeTimers();
    hook.value = today('2026-10-27');
    const live = await mount();
    try {
      const mark = live.button('Mark 4×4 run #1 done');
      await live.click(mark);
      expect(db.markSessionDone).toHaveBeenCalledTimes(1);
      expect(db.markSessionDone).toHaveBeenLastCalledWith(WEEK, 'run1', 1, 8);
      // The tick comes back from the store: the circuit is now the one planned…
      hook.value = today('2026-10-27', [row(WEEK, 'done.run1', 1)]);
      await live.rerender();
      // …but the button the finger is on still holds: the second tap ticks nothing.
      const held = live.button('Ticked');
      expect(held.getAttribute('aria-disabled')).toBe('true');
      await live.click(held);
      expect(db.markSessionDone).toHaveBeenCalledTimes(1);
      // A moment later it acts on the next one, which the headline now names alone.
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1500);
      });
      expect(live.headline()).toBe('Today: Strength circuit #1 · 20 min');
      await live.click(live.button('Mark done'));
      expect(db.markSessionDone).toHaveBeenLastCalledWith(WEEK, 'force1', 1, 7);
    } finally {
      live.close();
      vi.useRealTimers();
    }
  });
});
