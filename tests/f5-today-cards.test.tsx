/**
 * Today's cards, one by one (SPEC §7 Today): what a drill says and where it
 * leads, the week's sign with its names and its line, what is fading,
 * yesterday's captures, and when the sync has something to say. How they stand
 * together on the screen is tests/f4-today-screen.test.tsx.
 */
import { act } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DrillCard } from '../src/app/screens/today/DrillCard';
import { drillPlan, type DrillTechnique } from '../src/app/screens/today/drillPlan';
import { FadingCard } from '../src/app/screens/today/FadingCard';
import { QUEUE_PATIENCE_MS, SyncPill, syncNotice } from '../src/app/screens/today/SyncPill';
import type {
  FadingArea,
  FocusAreaModel,
  YesterdaysCaptures,
} from '../src/app/screens/today/todayLogic';
import { SIGN_NAMES, WeekCard, type WeekCardProps } from '../src/app/screens/today/WeekCard';
import { YesterdayCard } from '../src/app/screens/today/YesterdayCard';
import type { SyncStatus } from '../src/shared/types';
import { type FakeElement, installFakeDom, reactProps } from './helpers/fakeDom';

const sync = vi.hoisted(() => ({
  status: { state: 'idle', pending: 0, deadLettered: 0 } as unknown,
  asked: 0,
}));
vi.mock('../src/app/sync/engine', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/app/sync/engine')>()),
  useSyncStatus: () => sync.status,
  triggerSync: () => {
    sync.asked += 1;
  },
}));

const noop = (): void => undefined;

function text(html: string): string {
  return html
    .replace(/<[^>]*>/g, ' ')
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

const html = (element: React.ReactElement): string =>
  renderToStaticMarkup(<MemoryRouter>{element}</MemoryRouter>);

/** Every link: where it goes, what it says. */
const links = (markup: string): [string, string][] =>
  [...markup.matchAll(/<a [^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g)].map((m) => [
    m[1] ?? '',
    text(m[2] ?? ''),
  ]);

/** Mounts `element`; `press` runs a control's own handler, found by its words or its name. */
async function mount(element: React.ReactElement) {
  const dom = installFakeDom();
  const { createRoot } = await import('react-dom/client');
  const container = dom.document.createElement('div');
  dom.document.body.appendChild(container);
  const root = createRoot(container as unknown as Element);
  const show = (next: React.ReactElement): Promise<void> =>
    act(async () => root.render(<MemoryRouter>{next}</MemoryRouter>));
  await show(element);
  const control = (name: string): FakeElement => {
    const found = [...container.walk()].find(
      (el) =>
        el.localName === 'button' &&
        (el.textContent === name || el.getAttribute('aria-label') === name),
    );
    if (found === undefined) throw new Error(`no button "${name}"`);
    return found;
  };
  return {
    container,
    show,
    press: async (name: string): Promise<void> => {
      const onClick = reactProps(control(name)).onClick as () => void;
      await act(async () => onClick());
    },
    done: async (): Promise<void> => {
      await act(async () => root.unmount());
      dom.uninstall();
    },
  };
}

// ─── The drill ────────────────────────────────────────────────────────────────

const DOGFIGHT: DrillTechnique = {
  id: 'dogfight',
  name: 'Dogfight',
  type: 'sweep',
  priority: 1,
  trigger: 'Opponent flattens me',
  cue: 'Head on chest',
};

describe('drillPlan: a technique, and what calls for it', () => {
  it('a trigger is the moment; the cue is trimmed', () => {
    const plan = drillPlan(
      { ...DOGFIGHT, trigger: '  Opponent flattens me  ', cue: '  Head on chest ' },
      'Half Guard Bottom',
      true,
    );
    expect(plan).toMatchObject({
      techniqueId: 'dogfight',
      name: 'Dogfight',
      type: 'sweep',
      priority: 1,
      moment: { tag: 'When', text: 'Opponent flattens me' },
      cue: 'Head on chest',
      due: true,
    });
  });

  it('no trigger: the position it starts from; a blank cue is none', () => {
    const bare = { ...DOGFIGHT, trigger: '   ', cue: '  ' };
    expect(drillPlan(bare, 'Half Guard Bottom', false)).toMatchObject({
      moment: { tag: 'From', text: 'Half Guard Bottom' },
      cue: null,
      due: false,
    });
    expect(drillPlan(bare, null, false).moment).toEqual({ tag: 'From', text: 'your position' });
  });

  it('the ways on: a raw id in the graph’s hash (the Tonight list’s too), an encoded one in a path', () => {
    const id = 'entry_from_half_guard_/_failed_butterfly';
    expect(drillPlan({ ...DOGFIGHT, id }, null, false).hrefs).toMatchObject({
      graphHref: `/graph#${id}`,
      tonightHref: `/graph?nav=tonight#${id}`,
      rehearseHref: '/rehearse/entry_from_half_guard_%2F_failed_butterfly',
      techniqueHref: '/technique/entry_from_half_guard_%2F_failed_butterfly',
    });
  });
});

describe('DrillCard: the moment, the technique, its cue, the two ways on', () => {
  const plan = drillPlan(DOGFIGHT, 'Half Guard Bottom', true);
  const card = (over: Partial<Parameters<typeof DrillCard>[0]> = {}): string =>
    html(
      <DrillCard
        title="Tonight’s drill"
        drill={plan}
        mapHref="/graph?nav=tonight#dogfight"
        onNavigate={noop}
        {...over}
      />,
    );

  it('reads in that order, under its title', () => {
    expect(text(card())).toBe(
      'Tonight’s drill When Opponent flattens me Dogfight due Cue Head on chest Rehearse See on the map',
    );
    expect(card()).toMatch(/<h2 [^>]*>Tonight’s drill<\/h2>/);
    expect(card({ titleAs: 'h3' })).toMatch(/<h3 [^>]*>Tonight’s drill<\/h3>/);
    // The star is said too (StarredName), and the technique's colour is its bullet's alone.
    expect(card()).toContain('k-starred__star');
    expect(card()).toContain('k-catav');
  });

  it('the name opens the technique, the map is the caller’s: none, no link', () => {
    expect(links(card())).toEqual([
      ['/technique/dogfight', expect.stringMatching(/^Dogfight.* due$/)],
      ['/graph?nav=tonight#dogfight', 'See on the map'],
    ]);
    expect(links(card({ mapHref: null })).map(([to]) => to)).toEqual(['/technique/dogfight']);
  });

  it('not due: the word is not there; no cue: no cue line', () => {
    const quiet = card({ drill: drillPlan({ ...DOGFIGHT, cue: null }, null, false) });
    expect(quiet).not.toContain('td-drill__due');
    expect(text(quiet)).not.toContain('Cue');
  });

  it('LIVE: Rehearse is a quiet button, and starts on this technique', async () => {
    expect(card()).not.toContain('k-btn--primary');
    const went: string[] = [];
    const live = await mount(
      <DrillCard title="Drill" drill={plan} mapHref={null} onNavigate={(to) => went.push(to)} />,
    );
    await live.press('Rehearse');
    expect(went).toEqual(['/rehearse/dogfight']);
    await live.done();
  });
});

// ─── The week's sign ──────────────────────────────────────────────────────────

const area = (n: number, dueCount = 0): FocusAreaModel => ({
  name: `Position ${n}`,
  positionId: `position_${n}`,
  dueCount,
  totalCount: 6,
});

function week(over: Partial<WeekCardProps['model']> = {}): WeekCardProps['model'] {
  return {
    theme: {
      names: ['Position 1', 'Position 2'],
      positionIds: ['position_1', 'position_2'],
      carried: false,
      asked: 9,
      total: 17,
    },
    focusAreas: [area(1, 2), area(2)],
    queueCount: 8,
    reviewedTodayCount: 2,
    weekLine: '3 weeks on track · 4 of 5 days this week',
    ...over,
  };
}

const sign = (over: Partial<WeekCardProps['model']> = {}): string =>
  html(<WeekCard model={week(over)} onNavigate={noop} onPickTheme={noop} onKeepTheme={noop} />);

describe('WeekCard: the week as a station’s sign', () => {
  it('reads from the theme down to the one thing to do', () => {
    expect(text(sign())).toBe(
      'This week Change Position 1 2 due Position 2 9 of 17 done 2 today ' +
        '3 weeks on track · 4 of 5 days this week Review 8 cards',
    );
  });

  it('each name is the way to its Library page, with what it has due', () => {
    expect(links(sign())).toEqual([
      ['/library/position_1', 'Position 1 2 due'],
      ['/library/position_2', 'Position 2'],
    ]);
  });

  it(`up to ${SIGN_NAMES} names at the sign’s size; more step down, and every one is there`, () => {
    const of = (n: number): string =>
      sign({ focusAreas: Array.from({ length: n }, (_, i) => area(i + 1)) });
    expect(of(SIGN_NAMES)).toContain('<ul class="td-theme">');
    const twelve = of(12);
    expect(twelve).toContain('<ul class="td-theme td-theme--many">');
    expect(links(twelve)).toHaveLength(12);
  });

  it('the week’s cards are one line, named and read as "9 of 17"', () => {
    expect(sign()).toMatch(
      /role="progressbar" aria-label="Cards asked this week"[^>]*aria-valuenow="9"[^>]*aria-valuetext="9 of 17"/,
    );
  });

  it('every card asked: it says so, with a check, and nothing counts down', () => {
    const theme = { ...(week().theme ?? null), asked: 17, total: 17 } as NonNullable<
      WeekCardProps['model']['theme']
    >;
    const done = sign({ theme, queueCount: 0 });
    expect(text(done)).toContain('All 17 done 2 today');
    expect(done).toContain('lucide-check');
    expect(text(sign({ theme: { ...theme, asked: 1, total: 1 }, queueCount: 0 }))).toContain(
      'Its one card is done',
    );
    // Cards due again keep the button, all asked or not.
    expect(text(sign({ theme, queueCount: 3 }))).toMatch(/Review 3 cards$/);
  });

  it('LIVE: the queue, reviewing ahead, changing the theme and keeping it', async () => {
    const went: string[] = [];
    const asked: string[] = [];
    const card = (over: Partial<WeekCardProps['model']> = {}) => (
      <WeekCard
        model={week(over)}
        onNavigate={(to) => went.push(to)}
        onPickTheme={() => asked.push('pick')}
        onKeepTheme={() => asked.push('keep')}
      />
    );
    const live = await mount(card());
    await live.press('Review 8 cards');
    await live.press('Change');
    await live.show(card({ queueCount: 0 }));
    await live.press('Review ahead');
    const theme = week().theme;
    if (theme === null) throw new Error('no theme');
    await live.show(card({ theme: { ...theme, carried: true } }));
    await live.press('Keep');
    await live.press('Change');
    await live.show(card({ theme: null, focusAreas: [] }));
    await live.press('Pick a theme');
    expect(went).toEqual(['/review', '/review?all=1']);
    expect(asked).toEqual(['pick', 'keep', 'pick', 'pick']);
    await live.done();
  });
});

// ─── What is fading ───────────────────────────────────────────────────────────

const fading = (over: Partial<FadingArea> = {}): FadingArea => ({
  positionId: 'half_guard_top',
  name: 'Half Guard Top',
  meanR: 0.62,
  reviewedCount: 4,
  dueCount: 3,
  totalCount: 7,
  rescueHref: '/review?position=half_guard_top',
  ...over,
});

describe('FadingCard: the positions that slip the most', () => {
  it('the name opens the position; how well it holds is a bar and a number', () => {
    const card = html(<FadingCard areas={[fading()]} />);
    expect(text(card)).toBe('What’s fading Half Guard Top 62% 3 due · 7 total 5-min rescue');
    expect(card).toMatch(/<span class="k-meter" aria-hidden="true" style="--v:0.62"><\/span>/);
    expect(links(card)).toEqual([
      ['/library/half_guard_top', 'Half Guard Top'],
      ['/review?position=half_guard_top', '5-min rescue'],
    ]);
    // Two rescues on the screen are told apart by their names.
    expect(card).toContain('aria-label="5-min rescue: Half Guard Top"');
  });

  it('outside the week’s theme it is a score, with no rescue (the theme is the only review)', () => {
    expect(links(html(<FadingCard areas={[fading({ rescueHref: null })]} />))).toEqual([
      ['/library/half_guard_top', 'Half Guard Top'],
    ]);
  });

  it('nothing fades: one line says so', () => {
    const card = html(<FadingCard areas={[]} />);
    expect(text(card)).toBe('What’s fading Nothing: every area holds at 90% or more.');
    expect(card).not.toContain('<ul');
  });
});

// ─── Yesterday's captures ─────────────────────────────────────────────────────

const YESTERDAY: YesterdaysCaptures = {
  count: 4,
  items: [
    { kind: 'inbox', id: '01J0000000000000000000000A', title: 'Knee cut when they flatten' },
    { kind: 'technique', id: 'dogfight_/_roll', title: 'Dogfight Roll' },
    { kind: 'inbox', id: '01J0000000000000000000000B', title: 'Underhook first, then hip' },
    { kind: 'technique', id: 'old_school_sweep', title: 'Old School Sweep' },
  ],
  reviewHref: '/review?ids=dogfight_%2F_roll&ids=old_school_sweep',
  inboxHref: '/inbox',
};

describe('YesterdayCard: what you wrote down last night', () => {
  it('counts them all, lists three', () => {
    const card = html(<YesterdayCard yesterday={YESTERDAY} onNavigate={noop} />);
    expect(text(card)).toBe(
      'Yesterday’s captures (4) Knee cut when they flatten Dogfight Roll ' +
        'Underhook first, then hip Review them',
    );
    // A title may be a technique's name: it wraps, it is never cut.
    expect(card).toContain('class="k-titled__rows k-list--wrap"');
  });

  it('LIVE: each one opens what it is — the note, or the technique it became', async () => {
    const went: string[] = [];
    const live = await mount(
      <YesterdayCard yesterday={YESTERDAY} onNavigate={(to) => went.push(to)} />,
    );
    await live.press('Knee cut when they flatten');
    await live.press('Dogfight Roll');
    await live.press('Review them');
    expect(went).toEqual([
      '/inbox?item=01J0000000000000000000000A',
      '/technique/dogfight_%2F_roll',
      '/review?ids=dogfight_%2F_roll&ids=old_school_sweep',
    ]);
    await live.done();
  });

  it('nothing to review: the way to the Inbox instead; neither, no button', () => {
    const notes = { ...YESTERDAY, reviewHref: null };
    expect(text(html(<YesterdayCard yesterday={notes} onNavigate={noop} />))).toMatch(
      /Open inbox$/,
    );
    const none = html(
      <YesterdayCard yesterday={{ ...notes, inboxHref: null }} onNavigate={noop} />,
    );
    expect(none).not.toContain('k-btn');
  });
});

// ─── The sync's word ──────────────────────────────────────────────────────────

const status = (over: Partial<SyncStatus>): SyncStatus =>
  ({ state: 'idle', pending: 0, deadLettered: 0, ...over }) as SyncStatus;

describe('syncNotice: Today speaks of the sync only when there is something to say', () => {
  const quiet = { waited: false, said: false };

  it('nothing while all is sent, nor the second after a write, nor for a sync nobody asked about', () => {
    expect(syncNotice(status({}), quiet)).toBeNull();
    expect(syncNotice(status({ pending: 1 }), quiet)).toBeNull();
    expect(syncNotice(status({ state: 'syncing', pending: 2 }), quiet)).toBeNull();
  });

  it('no connection, with what waits for one', () => {
    expect(syncNotice(status({ state: 'offline' }), quiet)).toEqual({
      text: 'Offline',
      act: 'Sync now',
      dot: 'offline',
    });
    expect(syncNotice(status({ state: 'offline', pending: 1 }), quiet)?.text).toBe(
      'Offline · 1 change to send',
    );
    expect(syncNotice(status({ state: 'offline', pending: 3 }), quiet)?.text).toBe(
      'Offline · 3 changes to send',
    );
  });

  it('a sync that did not finish, a queue that does not leave', () => {
    expect(syncNotice(status({ state: 'error', pending: 2 }), quiet)).toEqual({
      text: 'The last sync didn’t finish',
      act: 'Sync now',
      dot: 'error',
    });
    expect(syncNotice(status({ pending: 2 }), { waited: true, said: false })).toEqual({
      text: '2 changes to send',
      act: 'Sync now',
      dot: 'idle',
    });
  });

  it('a change the server refused takes a decision: Settings lists it', () => {
    expect(syncNotice(status({ deadLettered: 1, pending: 4 }), quiet)).toEqual({
      text: '1 change not accepted',
      act: 'Open Settings',
      dot: 'error',
    });
  });

  it('what was said stays while the sync it asked for is under way', () => {
    expect(syncNotice(status({ state: 'syncing' }), { waited: false, said: true })).toEqual({
      text: 'Syncing…',
      act: 'Sync now',
      dot: 'syncing',
    });
  });
});

describe('SyncPill: the word under Today’s title', () => {
  beforeEach(() => {
    sync.status = status({});
    sync.asked = 0;
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('LIVE: silent, then a queue that stays, the tap that syncs, and silent again', async () => {
    const went: string[] = [];
    const pill = () => <SyncPill onNavigate={(to) => went.push(to)} />;
    const live = await mount(pill());
    const said = (): string => live.container.textContent;
    expect(said()).toBe('');
    const to = async (next: SyncStatus): Promise<void> => {
      sync.status = next;
      await live.show(pill());
    };
    await to(status({ pending: 2 }));
    expect(said()).toBe('');
    await act(async () => vi.advanceTimersByTime(QUEUE_PATIENCE_MS - 1));
    expect(said()).toBe('');
    await act(async () => vi.advanceTimersByTime(1));
    expect(said()).toBe('2 changes to send');
    await live.press('2 changes to send. Sync now');
    expect(sync.asked).toBe(1);
    await to(status({ state: 'syncing', pending: 2 }));
    expect(said()).toBe('Syncing…');
    await to(status({}));
    expect(said()).toBe('');
    // The next write has its own patience, not what was left of this one's.
    await to(status({ pending: 1 }));
    await act(async () => vi.advanceTimersByTime(QUEUE_PATIENCE_MS - 1));
    expect(said()).toBe('');
    expect(went).toEqual([]);
    await live.done();
  });

  it('LIVE: a refused change opens Settings, and asks for no sync', async () => {
    const went: string[] = [];
    sync.status = status({ deadLettered: 2 });
    const live = await mount(<SyncPill onNavigate={(to) => went.push(to)} />);
    await live.press('2 changes not accepted. Open Settings');
    expect(went).toEqual(['/settings']);
    expect(sync.asked).toBe(0);
    await live.done();
  });
});
