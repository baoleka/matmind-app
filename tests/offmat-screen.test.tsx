/**
 * The Off the mat screen and its Week view (SPEC §7 "Off the mat"): one
 * stable frame (one <main>, one h1) while loading and loaded, the route, the
 * week's hero and belt, essentials, strip, context notes, the session cards
 * as accordions, and what a tap writes.
 */
import { act, useLayoutEffect } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HAPTIC_PATTERNS } from '../src/app/pwa/haptics';
import { addDays } from '../src/shared/day';
import { compScope, PROFILE_BELTS } from '../src/shared/offmatEntry';
import { foldOffmat, type OffmatData } from '../src/shared/offmatWeek';
import { FakeElement, installFakeDom, reactProps } from './helpers/fakeDom';

const writes = vi.hoisted(() => ({
  // offmatWrite.ts registers the drafts' toast as it loads.
  registerOffmatFlushReporter: vi.fn(() => () => undefined),
  setOffmatEntries: vi.fn<(writes: unknown[]) => Promise<number>>(() => Promise.resolve(1)),
  markSessionDone: vi.fn<(...args: unknown[]) => Promise<number>>(() => Promise.resolve(2)),
  clearSessionDone: vi.fn<(...args: unknown[]) => Promise<number>>(() => Promise.resolve(1)),
  flushOffmatDrafts: vi.fn(() => Promise.resolve()),
  draftOffmatEntry: vi.fn<(draft: unknown, options?: unknown) => void>(() => undefined),
  dropOffmatDraft: vi.fn<(scope: string, key: string) => void>(() => undefined),
  flushOffmatDraft: vi.fn<(scope: string, key: string) => Promise<boolean>>(() =>
    Promise.resolve(true),
  ),
  pendingDraft: vi.fn<(scope: string, key: string) => null>(() => null),
  logTimerToWeek: vi.fn<(...args: unknown[]) => Promise<number>>(() => Promise.resolve(2)),
}));
vi.mock('../src/app/db/offmat', () => writes);

const toasts = vi.hoisted(() => ({
  toast:
    vi.fn<(message: string, options?: { actionLabel?: string; onAction?: () => void }) => void>(),
}));
vi.mock('../src/app/ui/kit/Toast', () => toasts);

const screenData = vi.hoisted(() => ({ value: undefined as OffmatData | undefined }));
vi.mock('../src/app/screens/offmat/useOffmatData', () => ({
  useOffmatData: () => screenData.value,
}));

const { default: OffmatScreen } = await import('../src/app/screens/offmat/OffmatScreen');
const { WeekView } = await import('../src/app/screens/offmat/WeekView');
const { openCards } = await import('../src/app/screens/offmat/offmatPrefs');

const WEEK = '2026-10-26';
const TUESDAY = '2026-10-27';
const COMP = compScope('01JBQ8Z9K3M4N5P6Q7R8S9T0VW');
type Row = { scope: string; key: string; value: string };
const row = (scope: string, key: string, value: unknown): Row => ({
  scope,
  key,
  value: JSON.stringify(value),
});

beforeEach(() => {
  for (const fn of Object.values(writes)) fn.mockClear();
  toasts.toast.mockClear();
  openCards.set({});
});

describe('the frame', () => {
  it('loading: one <main>, one h1 "Off the mat", a status — the frame data will keep', () => {
    screenData.value = undefined;
    const html = renderToStaticMarkup(
      <MemoryRouter initialEntries={['/offmat']}>
        <OffmatScreen />
      </MemoryRouter>,
    );
    expect(html.match(/<main/g)).toHaveLength(1);
    expect(html.match(/<h1/g)).toHaveLength(1);
    expect(html).toContain('<h1 class="k-pagehead__title">Off the mat</h1>');
    expect(html).toContain('role="status"');
  });

  it('loaded: the same frame, the week inside it', () => {
    screenData.value = foldOffmat([]);
    const html = renderToStaticMarkup(
      <MemoryRouter initialEntries={['/offmat']}>
        <OffmatScreen />
      </MemoryRouter>,
    );
    expect(html.match(/<main/g)).toHaveLength(1);
    expect(html.match(/<h1/g)).toHaveLength(1);
    expect(html).toContain('Conditioning around the club');
    expect(html).toMatch(/<h2 class="om-weeknav__title" tabindex="-1">Week \d+<\/h2>/);
  });
});

function week(rows: Row[], todayKey = TUESDAY, monday = WEEK): string {
  return renderToStaticMarkup(
    <WeekView
      data={foldOffmat(rows)}
      monday={monday}
      todayKey={todayKey}
      openCards={{}}
      onWeek={() => undefined}
      onWhy={() => undefined}
      onStartTimer={() => undefined}
      onMargins={() => undefined}
    />,
  );
}

describe('the Week view', () => {
  it('an empty week: 5 essentials to tick, an empty belt, Week 44, this week', () => {
    const html = week([]);
    expect(html).toContain('Week 44');
    expect(html).toContain('26 Oct – 1 Nov · this week');
    expect(html).toContain('5 essentials to tick');
    expect(html).toContain('aria-label="Belt: 0 of 4 stripes taped');
    expect(html.match(/om-tape om-tape--empty/g)).toHaveLength(4);
    expect(html).not.toContain('Back to this week');
  });

  it('the belt is yours: its colour and its name; white, and just "Belt", until you pick one', () => {
    const none = week([]);
    expect(none).toMatch(
      /<div class="om-belt" data-belt="white" role="img" aria-label="Belt: 0 of/,
    );
    for (const belt of PROFILE_BELTS) {
      const html = week([row('profile', 'belt', belt), row(WEEK, 'done.run1', 1)]);
      expect(html).toContain(`class="om-belt" data-belt="${belt}"`);
      const name = `${belt.charAt(0).toUpperCase()}${belt.slice(1)} belt`;
      expect(html).toContain(`aria-label="${name}: 1 of 4 stripes taped`);
    }
  });

  it('a week in progress: what is left, stripes taped, the circuits in part', () => {
    const html = week([
      row(WEEK, 'done.run1', 1),
      row(WEEK, 'done.force1', 1),
      row(WEEK, 'weight.fasted', 80.2),
      row(WEEK, 'weight.afternoon', 81.5),
    ]);
    expect(html).toContain('4 essentials left'); // the weigh-in is the one done
    expect(html).toContain('Still to do: one 4×4 run, the HIIT, one circuit and the 4×4 measures.');
    expect(html).toContain('aria-label="Belt: 1 of 4 stripes taped');
    expect(html).toContain('om-tape om-tape--part');
  });

  it('a circuit just done: its empty boxes show the reps of the last one (3.11)', () => {
    const lastWeek = [
      row('2026-10-19', 'done.force1', 1),
      row('2026-10-19', 'force.force1.pushUp', 12),
    ];
    const html = week([...lastWeek, row(WEEK, 'done.force1', 1)]);
    expect(html).toContain('placeholder="last 12"');
    expect(html.match(/placeholder="last/g)).toHaveLength(1);
  });

  it('the strip: one item per day, today marked, a sentence for assistive tech', () => {
    const html = week([row(WEEK, 'done.run1', 1)]);
    expect(html.match(/<li class="om-day/g)).toHaveLength(7);
    expect(html).toContain('class="om-day is-today" aria-current="date"');
    expect(html).toContain('Monday 26: club at 19:00');
    expect(html).toContain('Tuesday 27: 4×4 done, Circuit planned');
    expect(html).toContain('Thursday 29: club at 07:00, HIIT planned');
    expect(html).toContain('Friday 30</span>'); // the eve of sparring: nothing
  });

  it('session cards: h3 accordion buttons, the next session open, the others closed', () => {
    const html = week([]);
    const heads = [
      ...html.matchAll(/<h3 class="om-sess__heading"><button[^>]*aria-expanded="(\w+)"/g),
    ];
    expect(heads.map((m) => m[1])).toEqual(['true', 'false', 'false', 'false', 'false']);
    // Planned order: Tue run1 + circuit 1, Thu HIIT, Sun run2 + circuit 2.
    const titles = [...html.matchAll(/class="om-sess__title">([^<]+)</g)].map((m) => m[1]);
    expect(titles).toEqual([
      '4×4 run #1',
      'Strength circuit #1',
      'HIIT 20/10',
      '4×4 run #2',
      'Strength circuit #2',
    ]);
    // The name holds the number; the meta never repeats it (review s3).
    expect(html).toContain('class="om-sess__meta">35 min · Tue 27</span>');
    expect(html).not.toContain('#1 · 35 min');
    expect(html).toContain('aria-label="4×4 run #1 done"');
    expect(html).toContain(
      'Suggested:</strong> Tuesday, a day off the mat. Never a 4×4 the day before your Saturday sparring.',
    );
    expect(html).toContain('Thursday, after your 07:00–08:00 session, the shortest of your week.');
    // Headings never skip a level: h1 (frame) → h2 sections → h3 cards.
    const levels = [...html.matchAll(/<h([1-6])/g)].map((m) => Number(m[1]));
    expect(levels[0]).toBe(2);
    for (let i = 1; i < levels.length; i += 1) {
      expect((levels[i] ?? 0) - (levels[i - 1] ?? 0)).toBeLessThanOrEqual(1);
    }
  });

  it('the steps and moves follow the week’s dose (taper week: optional HIIT, 1 block)', () => {
    const html = week([row(COMP, 'date', '2026-12-05')], '2026-11-30', '2026-11-30');
    expect(html).toContain('Taper: the last 4×4 is at D-8');
    expect(html).toContain('Taper: optional, short version');
    expect(html).toContain('1 block of 8 rounds');
    expect(html).toContain('Optional this week: HIIT 20/10 and Strength circuit #1');
    expect(html).toContain('om-sess is-off');
  });

  it('context: the competition’s phases, a heavy load, too long without a lighter week', () => {
    const club = (monday: string, rpe: number) => row(monday, 'rpe.s1', rpe);
    const html = week([
      row(COMP, 'name', 'Autumn Open'),
      row(COMP, 'date', '2026-11-14'),
      club('2026-10-19', 5),
      club('2026-10-12', 5),
      club('2026-10-05', 5),
      club('2026-09-28', 5),
      row(WEEK, 'rpe.s1', 9),
    ]);
    expect(html).toContain('Autumn Open · D-18 (Saturday 14 November)');
    expect(html).toContain('<strong>D-21 to D-15.</strong>');
    expect(html).toContain('Load 80% above the mean of the previous 4 weeks (600 AU).');
    expect(html).toContain('4 weeks without a lighter week. Plan one every 4 to 6 weeks.');
    expect(html).toContain('role="switch" aria-checked="false" aria-label="Lighter week"');
  });

  it('two competitions in one week: a note for each, the gi diet line with its own taper or eve (review 3)', () => {
    const B = compScope('01JBQ8Z9K3M4N5P6Q7R8S9T0VX');
    const rows = [
      row(COMP, 'name', 'Open A'),
      row(COMP, 'date', '2026-10-24'),
      row(COMP, 'type', 'fj-open'),
      row(COMP, 'state', 'archived'),
      row(B, 'name', 'Paris Gi'),
      row(B, 'date', '2026-11-03'),
      row(B, 'type', 'ibjjf-gi'),
    ];
    // Monday is A's recovery, Tuesday to Sunday B's taper (its D-2 on Sunday).
    const html = week(rows);
    expect(html).toContain('Open A: 3 days ago');
    expect(html).toContain('Paris Gi · D-7 (Tuesday 3 November)');
    expect(html.match(/class="k-callout k-callout--\w+ om-note"/g)).toHaveLength(2);
    expect(html.match(/Low-residue diet on D-2 and D-1\./g)).toHaveLength(1);
    // The next week opens on B's eve: the diet line still shows, once.
    const next = week(rows, '2026-11-02', '2026-11-02');
    expect(next).toContain('Paris Gi · D-1 (Tuesday 3 November)');
    expect(next).not.toContain('Open A');
    expect(next.match(/Low-residue diet on D-2 and D-1\./g)).toHaveLength(1);
  });

  it('the planner’s small rules (review s3): D-n from the day a session was done, “The week…” on another week, the lighter-week reminder turning a warning at 6', () => {
    // Autumn Open on Sat 14 Nov; run1 planned Tue 27 Oct (D-18), done Mon 26 (D-19).
    const comp = [row(COMP, 'name', 'Autumn Open'), row(COMP, 'date', '2026-11-14')];
    const html = week([...comp, row(WEEK, 'done.run1', 0)]);
    expect(html).toContain('35 min · done Mon 26 · D-19');
    const other = week([], TUESDAY, '2026-11-02');
    expect(other).toContain('The week off the mat');
    expect(other).toContain('The week’s days');
    // Nothing asked of it: no empty section (a landmark with nothing in it).
    expect(other).not.toContain('om-context');
    expect(week(comp, TUESDAY, '2026-11-02')).toContain('aria-label="The week’s context"');
    expect(week([])).toContain('This week off the mat');
    // Five weeks with data and no lighter week: a reminder; seven: a warning.
    const club = (n: number) =>
      Array.from({ length: n }, (_, i) => row(addDays(WEEK, -7 * (i + 1)), 'rpe.s1', 5));
    const note = (html: string) =>
      /<div class="k-callout k-callout--(\w+) om-note">(?:(?!<\/div>).)*without a lighter week/.exec(
        html,
      )?.[1];
    expect(note(week(club(5)))).toBe('info');
    expect(note(week(club(7)))).toBe('warning');
  });

  it('back-to-back events (no-gi Saturday, IBJJF gi Sunday): the gi one keeps its note and diet line (review 4)', () => {
    const NOGI = compScope('01JBQ8Z9K3M4N5P6Q7R8S9T0VA');
    const GI = compScope('01JBQ8Z9K3M4N5P6Q7R8S9T0VB');
    const DIET = 'Low-residue diet on D-2 and D-1.';
    const rows = (giDate: string) => [
      row(NOGI, 'name', 'Paris No-Gi'),
      row(NOGI, 'date', '2026-11-14'),
      row(NOGI, 'type', 'ibjjf-nogi'),
      row(GI, 'name', 'Paris Gi'),
      row(GI, 'date', giDate),
      row(GI, 'type', 'ibjjf-gi'),
    ];
    // Its D-2 and D-1 are the no-gi event's eve and day: still its line, once.
    const html = week(rows('2026-11-15'), '2026-11-09', '2026-11-09');
    expect(html).toContain('Paris Gi · D-6 (Sunday 15 November)');
    expect(html.match(new RegExp(DIET.replace(/\./g, '\\.'), 'g'))).toHaveLength(1);
    // The same day, the no-gi one created first: the gi one governs no day, yet has its note.
    const same = week(rows('2026-11-14'), '2026-11-09', '2026-11-09');
    expect(same).toContain('Paris Gi · D-5 (Saturday 14 November)');
    expect(same.match(new RegExp(DIET.replace(/\./g, '\\.'), 'g'))).toHaveLength(1);
  });

  it('“Optional” says “this week” only on the current week (review 4)', () => {
    const comp = [row(COMP, 'date', '2026-10-17'), row(COMP, 'state', 'archived')];
    const past = week(comp, TUESDAY, '2026-10-12');
    expect(past).toMatch(/<p class="om-ess__optional">Optional:/);
    const now = week([row(COMP, 'date', '2026-10-31')]);
    expect(now).toMatch(/<p class="om-ess__optional">Optional this week:/);
  });

  it('another week: “Back to this week”, no default-open card', () => {
    const html = week([], TUESDAY, '2026-11-02');
    expect(html).toContain('Back to this week');
    expect(html).not.toContain('aria-expanded="true"');
  });
});

describe('the next session first (the redesign, step 6)', () => {
  const COPY_HEADS = /<h2[^>]*id="om-(lead|sessions)-title"[^>]*>([^<]+)</g;
  const heads = (html: string) => [...html.matchAll(COPY_HEADS)].map((m) => m[2]);

  it('it stands above the belt, open, and holds the view’s one filled button', () => {
    const html = week([]);
    expect(heads(html)).toEqual(['Today', 'The other sessions']);
    expect(html.indexOf('om-sess-run1')).toBeLessThan(html.indexOf('om-belt'));
    expect(html.match(/k-btn--primary/g)).toHaveLength(1);
    expect(html).toMatch(/k-btn--primary[^>]*>(?:(?!<\/button>).)*Start timer/);
    // What to do comes before what it is.
    expect(html.indexOf('>Mark done<')).toBeLessThan(html.indexOf('class="om-steps"'));
  });

  it('a later one is "Next session"; a week with none left has no first card', () => {
    const done = [row(WEEK, 'done.run1', 1), row(WEEK, 'done.force1', 1)];
    expect(heads(week(done))).toEqual(['Next session', 'The other sessions']);
    const all = [
      ...done,
      row(WEEK, 'done.hiit', 1),
      row(WEEK, 'done.run2', 1),
      row(WEEK, 'done.force2', 1),
    ];
    const html = week(all);
    expect(heads(html)).toEqual(['Off-mat sessions']);
    expect(html).not.toContain('k-btn--primary');
  });

  it('a done session opens on its log, its steps folded under it', () => {
    const html = week([row(WEEK, 'done.run1', 1)]);
    const card = html.slice(html.indexOf('id="om-sess-run1"'));
    expect(card.indexOf('om-log-run1')).toBeGreaterThan(0);
    expect(card.indexOf('om-log-run1')).toBeLessThan(card.indexOf('>The session<'));
    expect(card.slice(0, card.indexOf('</article>'))).not.toContain('om-steps');
  });

  it('the essentials are buttons; each names its card', async () => {
    const { sessionOf } = await import('../src/app/screens/offmat/WeekView');
    const { weekContext } = await import('../src/shared/offmatWeek');
    const html = week([]);
    expect(html.match(/<button type="button" class="om-ess__item/g)).toHaveLength(5);
    const at = (rows: Row[], id: 'run' | 'hiit' | 'force' | 'weighIn' | 'measures') =>
      sessionOf(weekContext(foldOffmat(rows), WEEK), id)?.session.id;
    expect(at([], 'run')).toBe('run1');
    const run1 = [row(WEEK, 'done.run1', 1)];
    // The next one to do; the measures belong to the log of the one done.
    expect(at(run1, 'run')).toBe('run2');
    expect(at(run1, 'measures')).toBe('run1');
    expect(at([], 'measures')).toBe('run1');
    expect(at([], 'force')).toBe('force1');
    expect(at([], 'weighIn')).toBeUndefined();
  });

  it('one club session’s effort scale at a time: the last one up to today, not rated yet', async () => {
    const { clubToRate } = await import('../src/app/screens/offmat/WeekCards');
    const { weekContext } = await import('../src/shared/offmatWeek');
    const ctx = (rows: Row[] = []) => weekContext(foldOffmat(rows), WEEK);
    const first = clubToRate(ctx(), TUESDAY);
    expect(first?.day).toBe(0); // Monday's: Tuesday has none, the others are to come
    if (first === undefined) return;
    expect(clubToRate(ctx([row(WEEK, `rpe.${first.id}`, 6)]), TUESDAY)).toBeUndefined();
    const html = week([]);
    expect(html.match(/role="radiogroup" aria-label="[^"]*Monday[^"]*"/g)).toHaveLength(1);
    expect(html.match(/class="om-rpe"/g)).toHaveLength(1);
    expect(html.match(/>Rate it</g)).toHaveLength(4);
  });

  it('the weigh-in shows the way to the margins by federation', () => {
    expect(week([]).replace(/<[^>]*>/g, '')).toContain('See your margins by federation');
  });
});

describe('the views', () => {
  it('/offmat is the week; /offmat/timer, /progress and /compete their views; anything else none', async () => {
    const { viewOf } = await import('../src/app/screens/offmat/OffmatScreen');
    expect([undefined, 'timer', 'progress', 'compete', 'chrono', 'Week'].map(viewOf)).toEqual([
      'week',
      'timer',
      'progress',
      'compete',
      null,
      null,
    ]);
    screenData.value = foldOffmat([]);
    const html = renderToStaticMarkup(
      <MemoryRouter initialEntries={['/offmat/progress']}>
        <Routes>
          <Route path="/offmat/:view" element={<OffmatScreen />} />
        </Routes>
      </MemoryRouter>,
    );
    expect(html).toMatch(/role="radio" aria-checked="true"[^>]*>Progress</);
    expect(html).toContain('Your curves will show here');
  });
});

describe('Today’s links (they push; read once, then dropped)', () => {
  it('?session= prepares that session’s timer; ?open= opens its card; the address loses them', async () => {
    const { timer, resetTimerForTesting } = await import('../src/app/screens/offmat/timerStore');
    const { localDayKey, weekKey } = await import('../src/shared/day');
    const { useLocation } = await import('react-router');
    resetTimerForTesting();
    screenData.value = foldOffmat([]);
    const monday = weekKey(localDayKey(new Date()));
    const dom = installFakeDom();
    Object.assign(globalThis.window, { setTimeout, clearTimeout, setInterval, clearInterval });
    // The log's scroll into view waits on frames: none here (not what is tested).
    const frames = { requestAnimationFrame: () => 0, cancelAnimationFrame: () => undefined };
    Object.assign(globalThis, frames);
    const { createRoot } = await import('react-dom/client');
    const seen: string[] = [];
    function Where() {
      const location = useLocation();
      seen.push(`${location.pathname}${location.search}`);
      return null;
    }
    const mountAt = async (path: string) => {
      const container = dom.document.createElement('div');
      const root = createRoot(container as unknown as Element);
      await act(async () => {
        root.render(
          <MemoryRouter initialEntries={[path]}>
            <Routes>
              <Route path="/offmat" element={<OffmatScreen />} />
              <Route path="/offmat/:view" element={<OffmatScreen />} />
            </Routes>
            <Where />
          </MemoryRouter>,
        );
      });
      return root;
    };
    try {
      const timerRoot = await mountAt('/offmat/timer?session=run2');
      expect(timer.getSnapshot().target).toEqual({ monday, session: 'run2' });
      expect(seen.at(-1)).toBe('/offmat/timer');
      act(() => timerRoot.unmount());
      const weekRoot = await mountAt('/offmat?open=hiit');
      expect(openCards.get()[`${monday}.hiit`]).toBe(true);
      expect(seen.at(-1)).toBe('/offmat');
      act(() => weekRoot.unmount());
    } finally {
      dom.uninstall();
      resetTimerForTesting();
      Reflect.deleteProperty(globalThis, 'requestAnimationFrame');
      Reflect.deleteProperty(globalThis, 'cancelAnimationFrame');
    }
  });
});

describe('keyboard and screen readers (review s3, M1, M5)', () => {
  it('the week arrows keep focus on themselves; "Back to this week" moves it to the week title', async () => {
    screenData.value = foldOffmat([]);
    const dom = installFakeDom();
    // The screen's clock and toasts reach for the window's timers.
    Object.assign(globalThis.window, { setTimeout, clearTimeout, setInterval, clearInterval });
    const { createRoot } = await import('react-dom/client');
    const container = dom.document.createElement('div');
    const root = createRoot(container as unknown as Element);
    try {
      await act(async () => {
        root.render(
          <MemoryRouter initialEntries={['/offmat']}>
            <OffmatScreen />
          </MemoryRouter>,
        );
      });
      const find = (pred: (el: FakeElement) => boolean, what: string): FakeElement => {
        const el = [...container.walk()].find(pred);
        if (el === undefined) throw new Error(`no ${what}`);
        return el;
      };
      const next = find((el) => el.getAttribute('aria-label') === 'Next week', 'Next week');
      await act(async () => {
        (reactProps(next).onClick as () => void)();
      });
      // The same button, still in the page: focus stays where the user pressed.
      expect(find((el) => el.getAttribute('aria-label') === 'Next week', 'Next week')).toBe(next);
      const title = find((el) => el.getAttribute('class') === 'om-weeknav__title', 'the title');
      expect(title.getAttribute('tabindex')).toBe('-1');
      // Focus lands once the title names this week (review 4), never the week left.
      let focusedReading: string | null = null;
      Object.assign(title, {
        focus: () => {
          focusedReading = title.textContent;
        },
      });
      const back = find(
        (el) => el.localName === 'button' && el.textContent === 'Back to this week',
        'Back to this week',
      );
      await act(async () => {
        (reactProps(back).onClick as () => void)();
      });
      // This week's own number (the screen runs on the wall clock): a fixed
      // "Week 44" broke the day week 45 began.
      const { isoWeekOf, localDayKey, weekKey } = await import('../src/shared/day');
      const thisWeek = isoWeekOf(weekKey(localDayKey(new Date()))).week;
      expect(focusedReading).toBe(`Week ${thisWeek}`);
      expect(container.textContent).toContain('this week');
    } finally {
      act(() => root.unmount());
      dom.uninstall();
    }
  });

  it('the week label is a polite live region: a new week is announced', () => {
    const html = week([]);
    expect(html).toMatch(/<div class="om-weeknav__label" aria-live="polite" aria-atomic="true">/);
  });

  it('a session log is no landmark: several done sessions add no unnamed-alike regions', () => {
    const html = week([row(WEEK, 'done.run1', 1), row(WEEK, 'done.hiit', 3)]);
    expect(html).not.toContain('aria-labelledby="om-log-');
    expect(html.match(/<h4 class="om-log__title"/g)).toHaveLength(2);
  });
});

describe('what a tap writes', () => {
  async function mount(monday = WEEK, onWhy = vi.fn()) {
    const dom = installFakeDom();
    const { createRoot } = await import('react-dom/client');
    const container = dom.document.createElement('div');
    const root = createRoot(container as unknown as Element);
    await act(async () => {
      root.render(
        <WeekView
          data={foldOffmat([])}
          monday={monday}
          todayKey={TUESDAY}
          openCards={openCards.get()}
          onWeek={() => undefined}
          onWhy={onWhy}
          onStartTimer={() => undefined}
          onMargins={() => undefined}
        />,
      );
    });
    const els = (): FakeElement[] => [...container.walk()];
    const find = (pred: (el: FakeElement) => boolean, what: string): FakeElement => {
      const el = els().find(pred);
      if (el === undefined) throw new Error(`no ${what}`);
      return el;
    };
    const fire = async (el: FakeElement, handler: string, event: unknown = {}) => {
      const fn = reactProps(el)[handler];
      if (typeof fn !== 'function') throw new Error(`no ${handler} on <${el.localName}>`);
      await act(async () => {
        (fn as (e: unknown) => void)(event);
      });
    };
    return {
      find,
      fire,
      close: () => {
        act(() => root.unmount());
        dom.uninstall();
      },
    };
  }

  afterEach(() => {
    vi.useRealTimers();
  });

  it('ticking a session this week files today’s weekday and the default RPE, and opens it', async () => {
    const live = await mount();
    try {
      const box = live.find(
        (el) => el.getAttribute('aria-label') === 'Strength circuit #2 done',
        'the circuit #2 box',
      );
      await live.fire(box, 'onChange', { target: { checked: true } });
      expect(writes.markSessionDone).toHaveBeenCalledWith(WEEK, 'force2', 1, 7);
      expect(openCards.get()[`${WEEK}.force2`]).toBe(true);
    } finally {
      live.close();
    }
  });

  it('the box, an essential and the week’s arrows are felt, as the kit’s buttons (2026-12-29)', async () => {
    const live = await mount();
    const vibrate = vi.fn(() => true);
    vi.stubGlobal('navigator', { vibrate });
    vi.stubGlobal('requestAnimationFrame', () => 0);
    try {
      const box = live.find(
        (el) => el.getAttribute('aria-label') === 'Strength circuit #2 done',
        'the circuit #2 box',
      );
      await live.fire(box, 'onChange', { target: { checked: true } });
      expect(vibrate).toHaveBeenCalledTimes(1);
      const essential = live.find(
        (el) => (el.getAttribute('class') ?? '').startsWith('om-ess__item'),
        'an essential',
      );
      await live.fire(essential, 'onClick');
      expect(vibrate).toHaveBeenCalledTimes(2);
      for (const name of ['Previous week', 'Next week']) {
        await live.fire(
          live.find((el) => el.getAttribute('aria-label') === name, name),
          'onClick',
        );
      }
      expect(vibrate.mock.calls).toEqual(Array.from({ length: 4 }, () => [HAPTIC_PATTERNS.tick]));
    } finally {
      vi.unstubAllGlobals();
      live.close();
    }
  });

  it('in another week, a tick files the planned day', async () => {
    const live = await mount('2026-10-19');
    try {
      const box = live.find(
        (el) => el.getAttribute('aria-label') === '4×4 run #2 done',
        'the run #2 box',
      );
      await live.fire(box, 'onChange', { target: { checked: true } });
      expect(writes.markSessionDone).toHaveBeenCalledWith('2026-10-19', 'run2', 6, 8);
    } finally {
      live.close();
    }
  });

  it('the lighter-week switch writes the week’s deload; “Why” opens the exercise', async () => {
    const onWhy = vi.fn();
    const live = await mount(WEEK, onWhy);
    try {
      const toggle = live.find((el) => el.getAttribute('role') === 'switch', 'the switch');
      await live.fire(toggle, 'onClick');
      expect(writes.setOffmatEntries).toHaveBeenCalledWith([
        { scope: WEEK, key: 'deload', value: true },
      ]);
      const why = live.find(
        (el) => el.localName === 'button' && el.textContent === 'Why this exercise',
        'a Why button',
      );
      await live.fire(why, 'onClick');
      expect(onWhy).toHaveBeenCalledWith('L');
    } finally {
      live.close();
    }
  });

  it('a heading button opens or closes its card (remembered per device)', async () => {
    const live = await mount();
    try {
      const head = live.find(
        (el) => el.getAttribute('id') === 'om-sess-head-hiit',
        'the HIIT head',
      );
      expect(head.getAttribute('aria-expanded')).toBe('false');
      await live.fire(head, 'onClick');
      expect(openCards.get()[`${WEEK}.hiit`]).toBe(true);
    } finally {
      live.close();
    }
  });
});

describe('review of section 5', () => {
  it('"Log to my week" for last week’s card shows THAT week, on its log (M2)', async () => {
    const { timer, resetTimerForTesting } = await import('../src/app/screens/offmat/timerStore');
    vi.useFakeTimers();
    // Sunday 25 October, 23:40: "Start timer" on run #2 of the week of 19 October…
    vi.setSystemTime(new Date(2026, 9, 25, 23, 40));
    resetTimerForTesting();
    timer.prepareSession(
      {
        preset: 'run',
        dose: { rounds: 4, blocks: 2, tours: 3 },
        target: { monday: '2026-10-19', session: 'run2' },
        lastForce: {},
      },
      Date.now(),
    );
    timer.start(Date.now());
    // …finished at 00:20 on Monday, in the week of 26 October.
    vi.setSystemTime(new Date(2026, 9, 26, 0, 20));
    timer.tick(Date.now());
    expect(timer.getSnapshot().status).toBe('done');
    screenData.value = foldOffmat([]);
    const dom = installFakeDom();
    Object.assign(globalThis.window, { setTimeout, clearTimeout, setInterval, clearInterval });
    // The log's scroll into view waits on frames: none here (not what is tested).
    Object.assign(globalThis, { requestAnimationFrame: () => 0, cancelAnimationFrame: () => 0 });
    const { createRoot } = await import('react-dom/client');
    const container = dom.document.createElement('div');
    const root = createRoot(container as unknown as Element);
    const render = async () => {
      await act(async () => {
        root.render(
          <MemoryRouter initialEntries={['/offmat/timer']}>
            <Routes>
              <Route path="/offmat" element={<OffmatScreen />} />
              <Route path="/offmat/:view" element={<OffmatScreen />} />
            </Routes>
          </MemoryRouter>,
        );
      });
    };
    try {
      await render();
      const log = [...container.walk()].find(
        (el: FakeElement) => el.localName === 'button' && el.textContent === 'Log to my week',
      );
      if (log === undefined) throw new Error('no Log button');
      await act(async () => {
        (reactProps(log).onClick as () => void)();
        for (let i = 0; i < 6; i += 1) await Promise.resolve();
      });
      expect(writes.logTimerToWeek.mock.calls[0]?.slice(0, 3)).toEqual(['2026-10-19', 'run2', 6]);
      // The live query brings the tick back.
      screenData.value = foldOffmat([
        row('2026-10-19', 'done.run2', 6),
        row('2026-10-19', 'rpe.run2', 8),
      ]);
      await render();
      expect(container.byClass('om-weeknav__title')?.textContent).toBe('Week 43');
      expect(openCards.get()).toEqual({ '2026-10-19.run2': true });
      expect([...container.walk()].some((el) => el.getAttribute('id') === 'om-log-run2')).toBe(
        true,
      );
    } finally {
      act(() => root.unmount());
      dom.uninstall();
      resetTimerForTesting();
      vi.useRealTimers();
      Reflect.deleteProperty(globalThis, 'requestAnimationFrame');
      Reflect.deleteProperty(globalThis, 'cancelAnimationFrame');
    }
  });
});

describe('review of section 6', () => {
  /** A 4×4 #1 started from a card, 15 minutes in, then paused by leaving Off the mat. */
  async function pausedRun() {
    const { timer, timerPrefs, resetTimerForTesting } =
      await import('../src/app/screens/offmat/timerStore');
    const { DEFAULT_CONFIGS } = await import('../src/app/screens/offmat/timerEngine');
    timerPrefs.set({ preset: 'run', configs: structuredClone(DEFAULT_CONFIGS) });
    resetTimerForTesting();
    timer.prepareSession(
      {
        preset: 'run',
        dose: { rounds: 4, blocks: 2, tours: 3 },
        target: { monday: WEEK, session: 'run1' },
        lastForce: {},
      },
      Date.now(),
    );
    timer.start(Date.now());
    vi.setSystemTime(Date.now() + 15 * 60_000);
    timer.tick(Date.now());
    timer.pause(Date.now());
    return { timer, resetTimerForTesting, paused: timer.getSnapshot() };
  }
  async function mountAt(path: string) {
    const dom = installFakeDom();
    Object.assign(globalThis.window, { setTimeout, clearTimeout, setInterval, clearInterval });
    Object.assign(globalThis, { requestAnimationFrame: () => 0, cancelAnimationFrame: () => 0 });
    const { createRoot } = await import('react-dom/client');
    const container = dom.document.createElement('div');
    const root = createRoot(container as unknown as Element);
    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={[path]}>
          <Routes>
            <Route path="/offmat" element={<OffmatScreen />} />
            <Route path="/offmat/:view" element={<OffmatScreen />} />
          </Routes>
        </MemoryRouter>,
      );
    });
    const button = (text: string, within?: string): FakeElement => {
      const scope =
        within === undefined
          ? container
          : [...container.walk()].find((el) => el.getAttribute('id') === within);
      const el = [...(scope ?? container).walk()].find(
        (e) => e.localName === 'button' && e.textContent === text,
      );
      if (el === undefined) throw new Error(`no button ${text}`);
      return el;
    };
    const walk = () => [...container.walk()];
    return {
      button,
      /** The control of this accessible name. */
      named: (label: string): FakeElement => {
        const el = walk().find((e) => e.getAttribute('aria-label') === label);
        if (el === undefined) throw new Error(`no ${label}`);
        return el;
      },
      headings: (level: number) =>
        walk()
          .filter((e) => e.localName === `h${level}`)
          .map((e) => e.textContent),
      texts: (role?: string) =>
        walk()
          .filter((e) => role === undefined || e.getAttribute('role') === role)
          .map((e) => e.textContent),
      click: async (el: FakeElement) => {
        await act(async () => {
          (reactProps(el).onClick as () => void)();
        });
      },
      close: () => {
        act(() => root.unmount());
        dom.uninstall();
        Reflect.deleteProperty(globalThis, 'requestAnimationFrame');
        Reflect.deleteProperty(globalThis, 'cancelAnimationFrame');
      },
    };
  }
  const lastToast = () => toasts.toast.mock.calls.at(-1);

  it('Today’s "Start timer" over a paused session: that one is shown as it is, another waits for the toast’s choice (M2)', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 9, 27, 18, 0)); // Tuesday 27 October
    const { timer, resetTimerForTesting, paused } = await pausedRun();
    screenData.value = foldOffmat([]);
    try {
      const same = await mountAt('/offmat/timer?session=run1');
      expect(timer.getSnapshot()).toMatchObject({ status: 'paused', index: paused.index });
      expect(toasts.toast).not.toHaveBeenCalled();
      same.close();
      const other = await mountAt('/offmat/timer?session=hiit');
      expect(timer.getSnapshot()).toMatchObject({ status: 'paused', index: paused.index });
      const [message, options] = lastToast() ?? [];
      expect(message).toBe('4×4 run #1 is paused.');
      expect(options?.actionLabel).toBe('Start HIIT 20/10');
      act(() => options?.onAction?.());
      expect(timer.getSnapshot()).toMatchObject({
        status: 'ready',
        preset: 'hiit',
        target: { monday: WEEK, session: 'hiit' },
      });
      other.close();
    } finally {
      resetTimerForTesting();
      vi.useRealTimers();
    }
  });

  it('the week’s "Start timer" and Compete’s breathing keep a paused session too (M2)', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 9, 27, 18, 0));
    const { timer, resetTimerForTesting, paused } = await pausedRun();
    screenData.value = foldOffmat([]);
    try {
      const week = await mountAt('/offmat');
      await week.click(week.button('Start timer', 'om-sess-hiit'));
      expect(timer.getSnapshot()).toMatchObject({ status: 'paused', index: paused.index });
      expect(lastToast()?.[0]).toBe('4×4 run #1 is paused.');
      week.close();
      toasts.toast.mockClear();
      const compete = await mountAt('/offmat/compete');
      await compete.click(compete.button('D-Day routine'));
      await compete.click(compete.button('Breathing 4/6 on the timer'));
      expect(timer.getSnapshot()).toMatchObject({ status: 'paused', preset: 'run' });
      const [message, options] = lastToast() ?? [];
      expect(message).toBe('4×4 run #1 is paused.');
      act(() => options?.onAction?.());
      expect(timer.getSnapshot()).toMatchObject({ status: 'ready', preset: 'breath' });
      compete.close();
    } finally {
      resetTimerForTesting();
      vi.useRealTimers();
    }
  });

  it('a session has the screen to itself: its bar names it, its cross goes back to the week (the redesign, step 6)', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 9, 27, 18, 0));
    const { timer, resetTimerForTesting } = await pausedRun();
    screenData.value = foldOffmat([]);
    try {
      const live = await mountAt('/offmat/timer');
      const has = (text: string): boolean => live.texts().some((t) => t === text);
      const radios = () => live.texts('radio');
      // Paused: the bar for the page's head and the view switch; the programmes under the board.
      expect(live.headings(1)).toEqual(['4×4 run']);
      expect(radios().some((t) => t === 'Week')).toBe(false);
      expect(has('Programmes')).toBe(true);
      // Its cross says what it does: a paused timer stays paused (review 2026-12-17, D7).
      expect(live.named('Back to my week: the timer stays paused')).toBeDefined();
      // Running: nothing there can change, so it is not there.
      await act(async () => timer.start(Date.now()));
      expect(has('Programmes')).toBe(false);
      await live.click(live.named('Back to my week: the timer keeps going'));
      expect(live.headings(1)).toEqual(['Off the mat']);
      expect(timer.getSnapshot().status).toBe('running');
      expect(live.texts().some((t) => t.startsWith('Open the timer: 4×4 run'))).toBe(true);
      live.close();
    } finally {
      resetTimerForTesting();
      vi.useRealTimers();
    }
  });

  it('once over, "Log to my week" stands where Play was, filled; logged, the head comes back', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 9, 27, 18, 0));
    const { timer, resetTimerForTesting } = await pausedRun();
    screenData.value = foldOffmat([]);
    try {
      while (timer.getSnapshot().status !== 'done') timer.skip(Date.now());
      const live = await mountAt('/offmat/timer');
      expect(live.button('Log to my week').getAttribute('class')).toContain('k-btn--primary');
      expect(() => live.named('Start')).toThrow();
      expect(() => live.named('Next step')).toThrow();
      expect(live.named('Previous step')).toBeDefined();
      expect(live.headings(1)).toEqual(['4×4 run']);
      await act(async () => {
        timer.markLogged(Date.now(), timer.getSnapshot().startedAt);
      });
      expect(live.headings(1)).toEqual(['Off the mat']);
      live.close();
    } finally {
      resetTimerForTesting();
      vi.useRealTimers();
    }
  });

  it('"Add your log" (?open=) waits for the log to be shown before it focuses it (L3), the session’s name above it (3.6)', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 9, 27, 19, 0)); // Tuesday
    screenData.value = undefined; // the screen's own query has not landed yet
    const dom = installFakeDom();
    const scrollTo = vi.fn();
    Object.assign(globalThis.window, {
      setTimeout,
      clearTimeout,
      setInterval,
      clearInterval,
      scrollY: 0,
      scrollTo,
    });
    const frames: ((t: number) => void)[] = [];
    Object.assign(globalThis, {
      requestAnimationFrame: (cb: (t: number) => void) => frames.push(cb),
      cancelAnimationFrame: () => undefined,
      getComputedStyle: () => ({ top: '0px', fontSize: '16px' }),
    });
    const container = dom.document.createElement('div');
    dom.document.body.appendChild(container);
    Object.assign(dom.document, {
      getElementById: (id: string) =>
        [...container.walk()].find((el) => el.getAttribute('id') === id) ?? null,
      querySelector: (selector: string) =>
        [...container.walk()].find((el) => `.${el.getAttribute('class')}` === selector) ?? null,
    });
    const hiddenAbove = (el: FakeElement): boolean => {
      for (let n: unknown = el; n instanceof FakeElement; n = n.parentNode) {
        if (n.hasAttribute('hidden')) return true;
      }
      return false;
    };
    const focused: { id: string | null; hidden: boolean }[] = [];
    const proto = FakeElement.prototype as unknown as Record<string, unknown>;
    const savedFocus = proto.focus;
    Object.defineProperty(proto, 'parentElement', {
      configurable: true,
      get(this: FakeElement) {
        return this.parentNode instanceof FakeElement ? this.parentNode : null;
      },
    });
    proto.offsetHeight = 0;
    // The card stands 300 px down, its log further.
    proto.getBoundingClientRect = function (this: FakeElement) {
      return { top: this.getAttribute('id') === 'om-sess-run1' ? 300 : 900 };
    };
    proto.focus = function (this: FakeElement) {
      focused.push({ id: this.getAttribute('id'), hidden: hiddenAbove(this) });
    };
    /** A browser frame between a commit and its passive effects. */
    function Frame() {
      useLayoutEffect(() => {
        for (const cb of frames.splice(0)) cb(performance.now());
      });
      return null;
    }
    const tree = () => (
      <MemoryRouter initialEntries={['/offmat?open=run1']}>
        <Routes>
          <Route
            path="/offmat"
            element={
              <>
                <OffmatScreen />
                <Frame />
              </>
            }
          />
        </Routes>
      </MemoryRouter>
    );
    const { createRoot } = await import('react-dom/client');
    const root = createRoot(container as unknown as Element);
    try {
      await act(async () => {
        root.render(tree());
      });
      // Today's "Mark done" ticked run #1 (its card stays closed); the query lands.
      screenData.value = foldOffmat([row(WEEK, 'done.run1', 1), row(WEEK, 'rpe.run1', 8)]);
      await act(async () => {
        root.render(tree());
      });
      await act(async () => {
        root.render(tree());
      });
      const onLog = focused.filter((f) => f.id === 'om-log-run1');
      expect(onLog).toEqual([{ id: 'om-log-run1', hidden: false }]);
      expect(scrollTo.mock.lastCall).toEqual([{ top: 288, left: 0, behavior: 'instant' }]);
    } finally {
      act(() => root.unmount());
      dom.uninstall();
      proto.focus = savedFocus;
      Reflect.deleteProperty(proto, 'getBoundingClientRect');
      Reflect.deleteProperty(proto, 'parentElement');
      Reflect.deleteProperty(proto, 'offsetHeight');
      Reflect.deleteProperty(globalThis, 'requestAnimationFrame');
      Reflect.deleteProperty(globalThis, 'cancelAnimationFrame');
      Reflect.deleteProperty(globalThis, 'getComputedStyle');
      vi.useRealTimers();
    }
  });
});

describe('review of section 7', () => {
  it('a second offer while the first is up gets its own toast; its action starts what was asked last (L2)', async () => {
    const { timer, timerPrefs, resetTimerForTesting } =
      await import('../src/app/screens/offmat/timerStore');
    const { DEFAULT_CONFIGS } = await import('../src/app/screens/offmat/timerEngine');
    // The real toast list, fed the toasts the screen asked for.
    const { addToast } =
      await vi.importActual<typeof import('../src/app/ui/kit/Toast')>('../src/app/ui/kit/Toast');
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 9, 27, 18, 0));
    timerPrefs.set({ preset: 'run', configs: structuredClone(DEFAULT_CONFIGS) });
    resetTimerForTesting();
    timer.prepareSession(
      {
        preset: 'run',
        dose: { rounds: 4, blocks: 2, tours: 3 },
        target: { monday: WEEK, session: 'run1' },
        lastForce: {},
      },
      Date.now(),
    );
    timer.start(Date.now());
    vi.setSystemTime(Date.now() + 15 * 60_000);
    timer.tick(Date.now());
    timer.pause(Date.now());
    screenData.value = foldOffmat([]);
    const dom = installFakeDom();
    Object.assign(globalThis.window, { setTimeout, clearTimeout, setInterval, clearInterval });
    Object.assign(globalThis, { requestAnimationFrame: () => 0, cancelAnimationFrame: () => 0 });
    const { createRoot } = await import('react-dom/client');
    const container = dom.document.createElement('div');
    const root = createRoot(container as unknown as Element);
    const startTimerIn = (id: string): FakeElement => {
      const card = [...container.walk()].find((el) => el.getAttribute('id') === id);
      const button = [...(card ?? container).walk()].find(
        (el) => el.localName === 'button' && el.textContent === 'Start timer',
      );
      if (button === undefined) throw new Error(`no Start timer in ${id}`);
      return button;
    };
    try {
      await act(async () => {
        root.render(
          <MemoryRouter initialEntries={['/offmat']}>
            <Routes>
              <Route path="/offmat" element={<OffmatScreen />} />
              <Route path="/offmat/:view" element={<OffmatScreen />} />
            </Routes>
          </MemoryRouter>,
        );
      });
      // The HIIT card's "Start timer", then — the first toast still up — the circuit's.
      await act(async () => {
        (reactProps(startTimerIn('om-sess-hiit')).onClick as () => void)();
      });
      await act(async () => {
        root.render(
          <MemoryRouter initialEntries={['/offmat']} key="again">
            <Routes>
              <Route path="/offmat" element={<OffmatScreen />} />
              <Route path="/offmat/:view" element={<OffmatScreen />} />
            </Routes>
          </MemoryRouter>,
        );
      });
      await act(async () => {
        (reactProps(startTimerIn('om-sess-force1')).onClick as () => void)();
      });
      let live: ReturnType<typeof addToast> = [];
      toasts.toast.mock.calls.forEach(([message, options], i) => {
        live = addToast(live, { id: i + 1, message, ...options, leaving: null });
      });
      expect(live.map((t) => t.actionLabel)).toEqual([
        'Start HIIT 20/10',
        'Start Strength circuit #1',
      ]);
      act(() => live.at(-1)?.onAction?.());
      expect(timer.getSnapshot().target).toEqual({ monday: WEEK, session: 'force1' });
    } finally {
      act(() => root.unmount());
      dom.uninstall();
      resetTimerForTesting();
      vi.useRealTimers();
      Reflect.deleteProperty(globalThis, 'requestAnimationFrame');
      Reflect.deleteProperty(globalThis, 'cancelAnimationFrame');
    }
  });

  it('"Add your log" (?open=) stays on the log once the shell’s scroll reset for the address change has run (L1)', async () => {
    const { ScrollRestore } = await import('../src/app/ui/layout/ScrollRestore');
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 9, 27, 19, 0)); // Tuesday: run #1 done today
    screenData.value = undefined; // the screen's own query has not landed yet
    const LOG_TOP = 900;
    const dom = installFakeDom();
    const win = globalThis.window as unknown as Record<string, unknown>;
    Object.assign(win, {
      setTimeout,
      clearTimeout,
      setInterval,
      clearInterval,
      scrollY: 0,
      innerHeight: 800,
      scrollTo: (opts: { top: number }) => {
        win.scrollY = opts.top;
      },
    });
    const frames: ((t: number) => void)[] = [];
    Object.assign(globalThis, {
      requestAnimationFrame: (cb: (t: number) => void) => frames.push(cb),
      cancelAnimationFrame: () => undefined,
      getComputedStyle: () => ({ top: '0px', fontSize: '16px' }),
    });
    const container = dom.document.createElement('div');
    dom.document.body.appendChild(container);
    Object.assign(dom.document, {
      getElementById: (id: string) =>
        [...container.walk()].find((el) => el.getAttribute('id') === id) ?? null,
      querySelector: (selector: string) =>
        [...container.walk()].find((el) => `.${el.getAttribute('class')}` === selector) ?? null,
    });
    const focused: string[] = [];
    const proto = FakeElement.prototype as unknown as Record<string, unknown>;
    const savedFocus = proto.focus;
    Object.defineProperty(proto, 'parentElement', {
      configurable: true,
      get(this: FakeElement) {
        return this.parentNode instanceof FakeElement ? this.parentNode : null;
      },
    });
    proto.offsetHeight = 0;
    proto.getBoundingClientRect = () => {
      const y = win.scrollY as number;
      return { top: LOG_TOP - y, bottom: LOG_TOP + 40 - y };
    };
    proto.focus = function (this: FakeElement) {
      focused.push(this.getAttribute('id') ?? '?');
    };
    /** A browser frame right after the card-open commit, before the address change commits. */
    function FrameAfterOpen() {
      const open = openCards.use();
      useLayoutEffect(() => {
        for (const cb of frames.splice(0)) cb(performance.now());
      }, [open]);
      return null;
    }
    function KeySpy() {
      useLocation();
      return null;
    }
    const tree = () => (
      <MemoryRouter initialEntries={['/offmat?open=run1']}>
        <KeySpy />
        <ScrollRestore />
        <Routes>
          <Route
            path="/offmat"
            element={
              <>
                <OffmatScreen />
                <FrameAfterOpen />
              </>
            }
          />
        </Routes>
      </MemoryRouter>
    );
    const { createRoot } = await import('react-dom/client');
    const root = createRoot(container as unknown as Element);
    try {
      await act(async () => {
        root.render(tree());
      });
      screenData.value = foldOffmat([row(WEEK, 'done.run1', 1), row(WEEK, 'rpe.run1', 8)]);
      await act(async () => {
        root.render(tree());
      });
      await act(async () => {
        for (const cb of frames.splice(0)) cb(performance.now());
      });
      expect(focused).toContain('om-log-run1');
      // Focused with preventScroll: in view only if the page stays where the poll put it.
      expect(win.scrollY).toBe(LOG_TOP - 12);
    } finally {
      act(() => root.unmount());
      dom.uninstall();
      proto.focus = savedFocus;
      Reflect.deleteProperty(proto, 'getBoundingClientRect');
      Reflect.deleteProperty(proto, 'parentElement');
      Reflect.deleteProperty(proto, 'offsetHeight');
      Reflect.deleteProperty(globalThis, 'requestAnimationFrame');
      Reflect.deleteProperty(globalThis, 'cancelAnimationFrame');
      Reflect.deleteProperty(globalThis, 'getComputedStyle');
      vi.useRealTimers();
    }
  });
});
