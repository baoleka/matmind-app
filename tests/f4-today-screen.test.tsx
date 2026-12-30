/**
 * F4 Today screen markup + shell (Phase 3 spec §3.3 T-1..T-9, §6
 * `tests/f4-today-screen.test.tsx`; P3-T5). Plain node: `renderToStaticMarkup`
 * inside `<MemoryRouter>`, no Dexie, no DOM. `TodayView` is the presentational
 * seam (D21): it is rendered WITHOUT the tab bar, so the one filled button counts
 * the screen body only (owner decision O4 — the FAB is chrome). What each card
 * shows on its own is tests/f5-today-cards.test.tsx.
 *
 * The tab bar's Review badge reads useDueCount (its own small module, kept
 * out of todayHooks so the entry chunk stays small — follow-up A6); the
 * module is wrapped so a test can pin the hook's value (or make it throw)
 * while every other test sees the real hook (which, under SSR, has no value
 * yet → no badge). `useLiveQuery` is wrapped the same way, so the live
 * TodayScreen case (B17) can answer its one query on cue.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { act } from 'react';
import Dexie from 'dexie';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getDb, setDbForTesting, type MatMindDb } from '../src/app/db/dexie';
import { SIGN_NAMES } from '../src/app/screens/today/WeekCard';
import TodayScreen, { TodayView } from '../src/app/screens/today/TodayScreen';
import * as todayHooks from '../src/app/screens/today/todayHooks';
import { countDue as dueCountImpl } from '../src/app/screens/today/dueCount';
import { loadDueCount } from '../src/app/screens/today/useDueCount';
import {
  buildTodayModel,
  countDue,
  TODAY_COPY,
  type FadingArea,
  type TodayInputs,
  type TodayModel,
  type YesterdaysCaptures,
} from '../src/app/screens/today/todayLogic';
import SettingsScreen from '../src/app/screens/settings/SettingsScreen';
import { weeklyTarget } from '../src/app/screens/settings/settingsStore';
import { TabBar } from '../src/app/ui/layout/TabBar';
import {
  DEFAULT_WEEKLY_TARGET,
  WEEKLY_TARGET_MAX,
  WEEKLY_TARGET_MIN,
} from '../src/shared/constants';
import type { PositionRow, ReviewLogRow, TechniqueRow, WeeklyThemeRow } from '../src/shared/types';
import { queueCount, REVIEW_BUTTON, TODAY_HERO } from '../scripts/lib/todayHero.mjs';
import { displayMoments, displaySelectors } from './helpers/displayTier';
import { installFakeDom } from './helpers/fakeDom';
import { code } from './helpers/staticImports';
import { entryKind, listDir } from './helpers/walk';

const due = vi.hoisted(() => ({
  pinned: null as { value: number | undefined } | null,
  /** Make the hook throw during render (a failure the query itself did not contain). */
  throws: null as Error | null,
}));

vi.mock('../src/app/screens/today/useDueCount', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/app/screens/today/useDueCount')>();
  return {
    ...actual,
    useDueCount: (nowIso: string): number | undefined => {
      const real = actual.useDueCount(nowIso);
      if (due.throws !== null) throw due.throws;
      return due.pinned !== null ? due.pinned.value : real;
    },
  };
});

const live = vi.hoisted(() => ({
  /** Every useLiveQuery's answer while set (the real hook still runs); null = the real one. */
  pinned: null as { value: unknown } | null,
}));

vi.mock('dexie-react-hooks', async (importOriginal) => {
  const actual = await importOriginal<typeof import('dexie-react-hooks')>();
  const real = actual.useLiveQuery as (
    querier: () => unknown,
    deps?: unknown[],
    defaultResult?: unknown,
  ) => unknown;
  return {
    ...actual,
    useLiveQuery: (querier: () => unknown, deps?: unknown[], defaultResult?: unknown): unknown => {
      const value = real(querier, deps, defaultResult);
      return live.pinned !== null ? live.pinned.value : value;
    },
  };
});

/** The Off the mat card's own data (its hook, mocked: Today keeps its one live query). */
const offmatToday = vi.hoisted(() => ({ value: undefined as unknown }));
vi.mock('../src/app/screens/offmat/useOffmatToday', () => ({
  useOffmatToday: () => offmatToday.value,
}));

/** How many notes wait to be filed (the Inbox card's own query, mocked for the same reason). */
const inboxToday = vi.hoisted(() => ({ value: undefined as number | undefined }));
vi.mock('../src/app/db/repo', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/app/db/repo')>()),
  useOpenInboxCount: () => inboxToday.value,
}));

/** The Rules card's own data (its hook, mocked for the same reason). */
const rulesToday = vi.hoisted(() => ({ value: undefined as unknown }));
vi.mock('../src/app/screens/rules/useRulesToday', () => ({
  useRulesToday: () => rulesToday.value,
}));

afterEach(() => {
  due.pinned = null;
  due.throws = null;
  live.pinned = null;
  offmatToday.value = undefined;
  rulesToday.value = undefined;
  inboxToday.value = undefined;
});

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel: string): string => readFileSync(join(ROOT, rel), 'utf8');

const TODAY_TSX = read('src/app/screens/today/TodayScreen.tsx');
const TODAY_CSS = read('src/app/screens/today/today.css');
const TODAY_PARTS = [
  'DrillCard',
  'FadingCard',
  'SyncPill',
  'TodayScreen',
  'WeekCard',
  'YesterdayCard',
].map((name) => [`${name}.tsx`, read(`src/app/screens/today/${name}.tsx`)] as const);
const TABBAR_TSX = read('src/app/ui/layout/TabBar.tsx');
const TODAY_HOOKS_TS = read('src/app/screens/today/todayHooks.ts');
const USE_DUE_COUNT_TS = read('src/app/screens/today/useDueCount.ts');
const DUE_COUNT_TS = read('src/app/screens/today/dueCount.ts');
const REVIEW_CARD_TS = read('src/shared/reviewCard.ts');
const WEEKLY_THEME_TS = read('src/shared/weeklyTheme.ts');
const DAY_TS = read('src/shared/day.ts');
const IDS_TS = read('src/shared/ids.ts');
const SETTINGS_TSX = read('src/app/screens/settings/SettingsScreen.tsx');

/** Thursday 2026-09-24, 09:00 local — a training day, and a morning. */
const NOW = new Date(2026, 8, 24, 9, 0);
const NOW_ISO = NOW.toISOString();
const noop = (): void => undefined;

// ─── Fixtures ─────────────────────────────────────────────────────────────────

const POSITION: PositionRow = {
  id: 'standing',
  name: 'Standing',
  kind: 'position',
  type: null,
  notes_md: '',
  sort_order: 0,
  created_at: NOW_ISO,
  updated_at: NOW_ISO,
  deleted_at: null,
};

function technique(partial: Partial<TechniqueRow> = {}): TechniqueRow {
  return {
    id: 'ankle_pick',
    position_id: 'standing',
    name: 'Ankle Pick',
    type: 'takedown',
    leads_to: null,
    trigger: 'Opponent leans in or reaches',
    priority: 1,
    cue: 'Chop the heel',
    gi_only: 0,
    in_gameplan: 1,
    notes_md: '',
    sort_order: 0,
    created_at: '2026-09-01T10:00:00.000Z',
    updated_at: '2026-09-01T10:00:00.000Z',
    deleted_at: null,
    ...partial,
  };
}

function review(id: string, at: Date): ReviewLogRow {
  return {
    id,
    technique_id: 'ankle_pick',
    quality: 4,
    advances: 1,
    recalled_text: null,
    ai_suggested_quality: null,
    reviewed_at: at.toISOString(),
  };
}

/** Standing is this week's theme (the week of Monday 2026-09-21, §7 "Weekly theme"). */
const THEME_ROW: WeeklyThemeRow = {
  week_start: '2026-09-21',
  position_ids: '["standing"]',
  updated_at: '2026-09-21T07:00:00.000Z',
};

function inputs(over: Partial<TodayInputs> = {}): TodayInputs {
  return {
    positions: [POSITION],
    techniques: [technique()],
    srsStates: [],
    // Monday + Tuesday of this week: 2 active days so far.
    reviews: [review('r1', new Date(2026, 8, 21, 19)), review('r2', new Date(2026, 8, 22, 19))],
    rehearsals: [],
    weeklyThemes: [THEME_ROW],
    ...over,
  };
}

const FADING: FadingArea[] = [
  {
    positionId: 'half_guard_top',
    name: 'Half Guard Top',
    meanR: 0.62,
    reviewedCount: 4,
    dueCount: 3,
    totalCount: 7,
    rescueHref: '/review?position=half_guard_top',
  },
  {
    positionId: 'back_control',
    name: 'Back Control',
    meanR: 0.81,
    reviewedCount: 2,
    dueCount: 0,
    totalCount: 5,
    rescueHref: '/review?position=back_control&all=1&cap=6',
  },
];

const YESTERDAY: YesterdaysCaptures = {
  count: 4,
  items: [
    { kind: 'inbox', id: '01J0000000000000000000000A', title: 'Knee cut when they flatten' },
    { kind: 'inbox', id: '01J0000000000000000000000B', title: 'Underhook first, then hip' },
    { kind: 'technique', id: 'dogfight_roll', title: 'Dogfight Roll' },
    { kind: 'technique', id: 'old_school_sweep', title: 'Old School Sweep' },
  ],
  reviewHref: '/review?ids=dogfight_roll&ids=old_school_sweep',
  inboxHref: '/inbox',
};

/** A model with every section present: 12 queued, 3 reviewed today. */
function fullModel(over: Partial<TodayModel> = {}): TodayModel {
  const base = buildTodayModel(inputs(), NOW);
  return {
    ...base,
    queueCount: 12,
    reviewedTodayCount: 3,
    fading: { areas: FADING, evaluated: 4 },
    yesterday: YESTERDAY,
    ...over,
  };
}

function render(model: TodayModel, training = true): string {
  return renderToStaticMarkup(
    <MemoryRouter>
      <TodayView model={model} now={NOW} training={training} onNavigate={noop} />
    </MemoryRouter>,
  );
}

/** The week's sign: the one region the browser scripts wait on. */
const sign = (html: string): string =>
  html.match(
    new RegExp(`<section[^>]*aria-label="${escaped(TODAY_HERO)}"[^>]*>[\\s\\S]*?</section>`),
  )?.[0] ?? '';

/** The card whose title is `title` (kit TitledCard: named by its heading). */
function card(html: string, title: string): string {
  for (const [section = '', id = ''] of html.matchAll(
    /<section class="k-card k-titled[^"]*" aria-labelledby="([^"]+)">[\s\S]*?<\/section>/g,
  )) {
    const heading = new RegExp(`<h2 id="${id}"[^>]*>([\\s\\S]*?)</h2>`).exec(section)?.[1];
    if (heading !== undefined && text(heading) === title) return section;
  }
  return '';
}

/** As React writes an apostrophe in an attribute. */
const escaped = (value: string): string => value.replaceAll("'", '&#x27;');

/** Visible text: tags dropped, the entities React escapes decoded. */
function text(html: string): string {
  return html
    .replace(/<[^>]*>/g, ' ')
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

const count = (html: string, re: RegExp): number => html.match(re)?.length ?? 0;

/** plan §3.1 / owner decision O4: filled-accent elements in a rendered body. */
const ACCENT_FILLS = /\bk-fab\b|\bk-btn--primary\b|data-primary/g;

// ─── T-1 / T-2: the week's sign ───────────────────────────────────────────────

describe('TodayView: the week’s sign (T-1, T-2, T-4)', () => {
  const html = render(fullModel());

  it('one display moment (plan §3.1): the theme’s names, however many, under a page title', () => {
    const display = displaySelectors(join(ROOT, 'src'));
    expect(html).toMatch(/<h1 class="k-pagehead__title">Training day<\/h1>/);
    expect(displayMoments(html, display)).toEqual(['td-theme']);
    // Three positions share the sign: still one moment. More than it holds at
    // its own size step down together, never a second one.
    const areas = (n: number) =>
      Array.from({ length: n }, (_, i) => ({
        name: `Position ${i + 1}`,
        positionId: `p_${i + 1}`,
        dueCount: i,
        totalCount: 4,
      }));
    expect(displayMoments(render(fullModel({ focusAreas: areas(SIGN_NAMES) })), display)).toEqual([
      'td-theme',
    ]);
    expect(
      displayMoments(render(fullModel({ focusAreas: areas(SIGN_NAMES + 1) })), display),
    ).toEqual(['td-theme td-theme--many']);
  });

  it('the date over the title, which says what kind of day it is', () => {
    expect(html).toContain('<p class="k-pagehead__eyebrow">Thursday 24 September</p>');
    expect(render(fullModel(), false)).toMatch(/<h1 class="k-pagehead__title">Rest day<\/h1>/);
  });

  it('exactly one filled button in the screen body: "Review N cards", in the sign', () => {
    expect(count(html, ACCENT_FILLS)).toBe(1);
    expect(sign(html)).toMatch(
      /<button[^>]*class="k-btn k-btn--primary[^"]*"[^>]*>Review 12 cards<\/button>/,
    );
  });

  it('the browser scripts find that button and read its count (scripts/lib/todayHero.mjs)', () => {
    const button = (model: TodayModel): string =>
      /<button[^>]*class="k-btn k-btn--\w+ k-btn--full[^"]*"[^>]*>([^<]*)<\/button>/.exec(
        sign(render(model)),
      )?.[1] ?? '';
    for (const [queued, label] of [
      [12, 'Review 12 cards'],
      [1, 'Review 1 card'],
      [0, 'Review ahead'],
    ] as const) {
      const name = button(fullModel({ queueCount: queued }));
      expect(name).toBe(label);
      expect(name).toMatch(REVIEW_BUTTON);
      expect(queueCount(name)).toBe(queued);
    }
    // Never the Review summary's or the tab bar's own words.
    for (const other of ['Review 12 queued', 'Review them', "Review today's queue"]) {
      expect(other).not.toMatch(REVIEW_BUTTON);
    }
  });

  it('nothing left: no filled button, "Review ahead" is a quiet one', () => {
    const none = render(fullModel({ queueCount: 0 }));
    expect(count(none, ACCENT_FILLS)).toBe(0);
    expect(sign(none)).toMatch(
      /<button[^>]*class="k-btn k-btn--secondary[^"]*"[^>]*>Review ahead<\/button>/,
    );
  });

  it('how the weeks go and what was asked today, with no fire and no loss', () => {
    const model = fullModel();
    expect(sign(html)).toContain(`<p class="td-week__line">${model.weekLine}</p>`);
    expect(text(sign(html))).toContain('3 today');
    expect(html).not.toContain('lucide-flame');
    expect(html).not.toContain('🔥');
    expect(text(html)).not.toMatch(/streak/i);
    expect(text(sign(render(fullModel({ reviewedTodayCount: 0 }))))).not.toContain('today');
  });

  it('the week line follows the weekly target the container passes in (REQ-week-8)', () => {
    const line = (target: number): string =>
      /<p class="td-week__line">([^<]*)<\/p>/.exec(
        render(buildTodayModel(inputs(), NOW, target)),
      )?.[1] ?? '';
    expect(line(2)).toBe('1 week on track · 2 of 2 days this week');
    expect(line(6)).toBe('First week · 2 of 6 days so far');
  });

  it('every state is the "Today’s reviews" region the scripts wait on', () => {
    for (const model of [
      fullModel(),
      fullModel({ queueCount: 0 }),
      buildTodayModel(inputs({ weeklyThemes: [] }), NOW),
      buildTodayModel(inputs({ weeklyThemes: [{ ...THEME_ROW, week_start: '2026-09-14' }] }), NOW),
    ]) {
      expect(sign(render(model))).toContain('class="k-plate td-week"');
    }
  });
});

// ─── Weekly theme: the sign's states (§7) ─────────────────────────────────────

describe('TodayView: the weekly theme (owner decision 2026-10-08)', () => {
  it('the theme is on the screen once, and so is Change', () => {
    const html = render(fullModel());
    expect(text(sign(html))).toMatch(/^This week Change Standing /);
    expect(count(text(html), /\bStanding\b/g)).toBe(1);
    expect(count(html, />Change<\/button>/g)).toBe(1);
    expect(text(sign(html))).not.toContain('Keep');
  });

  it('a new week with no pick yet: the same theme, "Keep this theme?" and its queue still there', () => {
    const carried = buildTodayModel(
      inputs({ weeklyThemes: [{ ...THEME_ROW, week_start: '2026-09-14' }] }),
      NOW,
    );
    expect(carried.theme?.carried).toBe(true);
    const html = render({ ...carried, queueCount: 4 });
    expect(text(sign(html))).toMatch(/^New week Standing 1 due Keep this theme\? Keep Change /);
    expect(sign(html)).toMatch(
      /<button[^>]*class="k-btn k-btn--secondary[^"]*"[^>]*>Keep<\/button>/,
    );
    expect(count(html, />Change<\/button>/g)).toBe(1);
    // The question's two answers are one block: Change stood alone on a line at 390 px.
    expect(sign(html)).toMatch(
      /<div class="td-week__answers"><button[^>]*>Keep<\/button><button[^>]*>Change<\/button><\/div>/,
    );
    // The carried theme keeps running: its queue is still the one filled button.
    expect(sign(html)).toContain('>Review 4 cards</button>');
    expect(count(html, ACCENT_FILLS)).toBe(1);
  });

  it('this week picked, its position deleted since: last week runs on, no "New week" prompt', () => {
    // Wednesday: Monday's pick (a position deleted since) leaves no live
    // position; last week's Standing runs on. This week has a pick, so nothing
    // asks to keep it mid-week — Keep could not write over this week's row
    // (max review run 2, weeklyTheme.ts:95).
    const model = buildTodayModel(
      inputs({
        weeklyThemes: [
          { ...THEME_ROW, week_start: '2026-09-14' },
          { ...THEME_ROW, position_ids: '["deleted_position"]' },
        ],
      }),
      NOW,
    );
    expect(model.theme).toMatchObject({ names: ['Standing'], carried: false });
    const shown = text(sign(render(model)));
    expect(shown).toMatch(/^This week Change Standing /);
    expect(shown).not.toContain('New week');
    expect(shown).not.toContain('Keep');
  });

  it('no theme ever chosen: the sign asks for the first — no names, no line, one filled button', () => {
    const none = buildTodayModel(inputs({ weeklyThemes: [] }), NOW);
    expect(none.theme).toBeNull();
    const html = render(none);
    expect(sign(html)).toMatch(/<h2[^>]*>Pick this week’s theme<\/h2>/);
    expect(sign(html)).toMatch(
      /<button[^>]*class="k-btn k-btn--primary[^"]*"[^>]*>Pick a theme<\/button>/,
    );
    expect(html).not.toContain('td-theme');
    expect(html).not.toContain('role="progressbar"');
    expect(count(html, ACCENT_FILLS)).toBe(1);
    expect(displayMoments(html, displaySelectors(join(ROOT, 'src')))).toEqual([]);
  });

  it('a theme whose positions hold no card: it says so, and Change is the way out', () => {
    const empty = fullModel({
      theme: { names: ['Standing'], positionIds: ['standing'], carried: false, asked: 0, total: 0 },
      queueCount: 0,
    });
    const shown = sign(render(empty));
    expect(text(shown)).toContain(TODAY_COPY.noCards);
    expect(shown).not.toContain('role="progressbar"');
    expect(shown).not.toContain('Review ahead'); // there is nothing to review ahead either
    expect(count(shown, /<button/g)).toBe(1);
    expect(shown).toContain('>Change</button>');
  });
});

// ─── T-3: the order of the day ────────────────────────────────────────────────

describe('TodayView: the cards and their order (T-3)', () => {
  /** A page with every card on it. */
  async function fullPage(model: TodayModel = fullModel()): Promise<string> {
    const { OffmatTodayCard } = await import('../src/app/screens/offmat/OffmatTodayCard');
    const { RulesTodayCard } = await import('../src/app/screens/rules/RulesTodayCard');
    const { InboxTodayCard } = await import('../src/app/screens/inbox/InboxTodayCard');
    const { foldOffmat, todayOffmat } = await import('../src/shared/offmatWeek');
    // Tuesday 27 October: the 4×4 #1 and the circuit #1 are planned today.
    offmatToday.value = todayOffmat(foldOffmat([]), '2026-10-27');
    rulesToday.value = {
      counts: { due: 3, fresh: 5, updated: 0 },
      next: {
        scope: 'comp:x',
        name: 'City Open',
        date: '2026-11-08',
        days: 12,
        org: 'ibjjf',
        attire: 'gi',
      },
    };
    inboxToday.value = 2;
    return renderToStaticMarkup(
      <MemoryRouter>
        <TodayView
          model={model}
          now={NOW}
          training
          onNavigate={noop}
          offmat={<OffmatTodayCard now={NOW} onNavigate={noop} />}
          rules={<RulesTodayCard now={NOW} />}
          inbox={<InboxTodayCard />}
        />
      </MemoryRouter>,
    );
  }

  it('week, drill, off the mat, what waits elsewhere, fading, yesterday — and one filled button', async () => {
    const html = await fullPage();
    const order = [
      sign(html),
      card(html, 'Tonight’s drill'),
      card(html, 'Off the mat'),
      /<nav class="k-linkcards" aria-label="Also waiting">[\s\S]*?<\/nav>/.exec(html)?.[0] ?? '',
      card(html, 'What’s fading'),
      card(html, 'Yesterday’s captures (4)'),
    ];
    const at = order.map((part) => (part === '' ? -1 : html.indexOf(part)));
    expect(at).not.toContain(-1);
    expect(at).toEqual([...at].sort((a, b) => a - b));
    expect(text(order[2] ?? '')).toContain('Today: 4×4 run #1 and Strength circuit #1');
    expect(count(html, ACCENT_FILLS)).toBe(1);
  });

  it('two columns from 1024 px: the week and its drill in the first, the rest in the second', async () => {
    const html = await fullPage();
    const [, first = '', second = ''] = html.split('<div class="td-col">');
    expect(sign(first)).not.toBe('');
    expect(card(first, 'Tonight’s drill')).not.toBe('');
    expect(card(first, 'Off the mat')).toBe('');
    for (const title of ['Off the mat', 'What’s fading', 'Yesterday’s captures (4)']) {
      expect(card(second, title), title).not.toBe('');
    }
    // One screen width carries them (kit Screen variant="columns").
    expect(html).toContain('class="k-screen k-screen--columns');
    expect(TODAY_CSS).toMatch(
      /@media \(min-width: 1024px\) \{[\s\S]*?\.td-cols \{[^}]*flex-direction: row;/,
    );
  });

  it('what waits elsewhere: links, in the Library’s own words; nothing waits, nothing stands', async () => {
    const html = await fullPage();
    const links = [
      ...html.matchAll(/<a [^>]*class="k-linkcard[^"]*"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g),
    ].map((m) => [m[1], text(m[2] ?? '')]);
    expect(links).toEqual([
      ['/rules/ibjjf', 'City Open In 12 days · gi · the IBJJF rules'],
      ['/rules/drill?start=1', 'Rules 3 questions due'],
      ['/inbox', 'Inbox 2 notes to file'],
    ]);
    rulesToday.value = { counts: { due: 0, fresh: 5, updated: 0 }, next: null };
    const { RulesTodayCard } = await import('../src/app/screens/rules/RulesTodayCard');
    const { InboxTodayCard } = await import('../src/app/screens/inbox/InboxTodayCard');
    for (const none of [0, undefined]) {
      inboxToday.value = none;
      const quiet = renderToStaticMarkup(
        <MemoryRouter>
          <TodayView
            model={fullModel()}
            now={NOW}
            training
            onNavigate={noop}
            rules={<RulesTodayCard now={NOW} />}
            inbox={<InboxTodayCard />}
          />
        </MemoryRouter>,
      );
      // An empty block, which the kit takes off the page (`.k-linkcards:empty`).
      expect(quiet).toContain('<nav class="k-linkcards" aria-label="Also waiting"></nav>');
    }
    expect(read('src/app/ui/tokens.css')).toMatch(/\.k-linkcards:empty \{\s*display: none;/);
  });

  it('nothing reviewed yet: no fading card; afternoon or no capture: no yesterday card', () => {
    const html = render(fullModel({ fading: { areas: [], evaluated: 0 }, yesterday: null }));
    expect(text(html)).not.toContain('What’s fading');
    expect(text(html)).not.toContain('Yesterday');
  });

  it('the drill: tonight’s on a training day, "Rehearse today" on a rest day', () => {
    expect(text(card(render(fullModel()), 'Tonight’s drill'))).toContain('Ankle Pick');
    expect(text(card(render(fullModel(), false), 'Rehearse today'))).toContain('Ankle Pick');
  });

  it('the drill opens the map on the Tonight list AND on its technique (raw id)', () => {
    const drill = card(render(fullModel()), 'Tonight’s drill');
    const map = /<a [^>]*href="\/graph\?nav=tonight#ankle_pick"[^>]*>[\s\S]*?<\/a>/.exec(drill);
    expect(text(map?.[0] ?? '')).toBe('See on the map');
    expect(drill).not.toMatch(/href="\/graph#ankle_pick"/);
  });
});

// ─── T-8 / T-9: source contracts ──────────────────────────────────────────────

/** Compat aliases (tokens.css "compat" block) — Phase 4 deletes the block. */
const LEGACY_ALIAS =
  /var\(--(?:text|muted|faint|surface-2|surface-3|success|warn|gold|accent-soft|success-soft|warn-soft|danger-soft|srs-[a-z]+|type-[a-z-]+|space-\d+|radius-[a-z]+|fs-(?:xs|sm|md|lg|xl)|dur-med|spring|shadow-[123]|fab-glow|touch-target|tabbar-height)[),]/g;

describe('Today source contracts (T-8, T-9)', () => {
  it('no part of Today has an inline style or a Flame', () => {
    for (const [name, source] of TODAY_PARTS) {
      expect(count(source, /style=\{\{/g), name).toBe(0);
      expect(source, name).not.toMatch(/\bFlame\b/);
    }
    expect(TODAY_TSX).toContain("import './today.css';");
  });

  it('no legacy token alias in the files this task owns', () => {
    for (const [name, source] of [
      ...TODAY_PARTS,
      ['today.css', TODAY_CSS],
      ['TabBar.tsx', TABBAR_TSX],
      ['SettingsScreen.tsx', SETTINGS_TSX],
    ] as const) {
      expect(source.match(LEGACY_ALIAS) ?? [], name).toEqual([]);
    }
  });

  it('derives from ONE wall clock and the live weekly target', () => {
    expect(TODAY_TSX).toContain('useWallClock()');
    expect(TODAY_TSX).not.toContain("addEventListener('visibilitychange'");
    expect(TODAY_TSX).not.toMatch(/Date\.now\(\)/);
    expect(TODAY_TSX).toContain('weeklyTarget.use()');
    expect(TODAY_TSX).toMatch(/buildTodayModel\(inputs, now, target\)/);
  });

  it('the drill card links tonightHref, never graphHref (plan §11)', () => {
    expect(TODAY_TSX).toContain('drill.hrefs.tonightHref');
    expect(TODAY_TSX).not.toContain('graphHref');
  });

  it('loads yesterday-capable inbox rows and the weeks-on-track log window in one query', () => {
    expect(count(TODAY_TSX, /useLiveQuery\(/g)).toBe(1);
    expect(TODAY_TSX).toMatch(/inbox_items\.where\('created_at'\)\.aboveOrEqual\(/);
    expect(TODAY_TSX).toContain('activityWindowStart(now)');
  });
});

// ─── B17 / B19: one frame across loading and loaded; no dead row rule ─────────

describe('TodayScreen: one frame from loading to loaded (B17)', () => {
  it('LIVE: the answer swaps the body under the header — the frame is never remounted', async () => {
    // Entering Today crossfades the page: a frame replaced 20–120 ms in (the
    // spinner frame giving way to the data frame) flashed its header.
    const dom = installFakeDom();
    // useWallClock schedules its midnight refresh on `window`.
    Object.assign(globalThis.window, { setTimeout, clearTimeout });
    // Thursday 09:00: a training day, and the title says so from the first paint.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
    live.pinned = { value: undefined };
    const { createRoot } = await import('react-dom/client');
    const container = dom.document.createElement('div');
    const root = createRoot(container as unknown as Element);
    // A fresh element per render, so the re-render reaches the screen.
    const tree = () => (
      <MemoryRouter>
        <TodayScreen />
      </MemoryRouter>
    );
    /** The header's elements: the screen root, the date line, the title, the sync's place. */
    const FRAME = [
      'k-screen',
      'k-pagehead__eyebrow',
      'k-pagehead__title',
      'k-pagehead__subtitle',
    ] as const;
    try {
      await act(async () => {
        root.render(tree());
      });
      const frame = new Map(FRAME.map((cls) => [cls, container.byClass(cls)]));
      expect([...frame.values()]).not.toContain(null);
      expect(container.byClass('k-spinner')).not.toBeNull();
      expect(container.byClass('td-week')).toBeNull();
      const words = (): (string | undefined)[] =>
        FRAME.slice(1).map((cls) => container.byClass(cls)?.textContent);
      expect(words()).toEqual(['Thursday 24 September', 'Training day', '']);
      /** The frame elements that are no longer the ones the loading state mounted. */
      const replaced = (): string[] =>
        FRAME.filter((cls) => container.byClass(cls) !== frame.get(cls));

      // The live query answers: the body swaps, the frame stays.
      live.pinned = { value: inputs() };
      await act(async () => {
        root.render(tree());
      });
      expect(container.byClass('k-spinner')).toBeNull();
      expect(container.byClass('td-week')).not.toBeNull();
      expect(replaced()).toEqual([]);
      // …and says the same: no word of it changes when the data lands.
      expect(words()).toEqual(['Thursday 24 September', 'Training day', '']);

      // An empty gameplan is the same frame too.
      live.pinned = { value: inputs({ techniques: [] }) };
      await act(async () => {
        root.render(tree());
      });
      expect(container.textContent).toContain('Your gameplan is empty');
      // What to do next, in the user's words.
      expect(container.textContent).toContain('Capture a note');
      expect(container.textContent).not.toMatch(/npm|migrate/);
      expect(replaced()).toEqual([]);
    } finally {
      // Unmounting closes the live query's subscription (it would run later).
      await act(async () => {
        root.unmount();
      });
      vi.useRealTimers();
      dom.uninstall();
    }
  });
});

describe('today.css: no dead row rule (B19)', () => {
  /** Every stylesheet under src, comments stripped. */
  const srcCss = (dir = join(ROOT, 'src'), out: [string, string][] = []): [string, string][] => {
    for (const entry of listDir(dir)) {
      const full = join(dir, entry);
      const kind = entryKind(full);
      if (kind === null) continue;
      if (kind === 'dir') srcCss(full, out);
      else if (entry.endsWith('.css')) {
        out.push([full, code(readFileSync(full, 'utf8'), full)]);
      }
    }
    return out;
  };

  it('no stylesheet gives a kit row a bottom border, so none needs removing on the last row', () => {
    // The row's separator is the kit's inset ::after, already left off the
    // last row; `.k-row` itself has no border at all.
    const tokens = srcCss().find(([file]) => file.endsWith('tokens.css'))?.[1] ?? '';
    expect(/\n\.k-row \{([^}]*)\}/.exec(tokens)?.[1]).toContain('border: none;');
    expect(tokens).toMatch(/\.k-row:not\(:last-child\)::after,/);
    const drawn: string[] = [];
    let rowRules = 0;
    for (const [file, css] of srcCss()) {
      for (const rule of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        // A rule whose SUBJECT is a row (`.k-row`, `.k-row:last-child`, …), not a part of one.
        const subjects = (rule[1] ?? '')
          .split(',')
          .map((s) => s.trim())
          .filter((s) => /\.k-row(?::[\w-]+(?:\([^)]*\))?)*$/.test(s));
        if (subjects.length === 0) continue;
        rowRules += 1;
        for (const decl of (rule[2] ?? '').matchAll(
          /(?:^|[;\s])(border(?:-bottom|-block-end|-block)?)\s*:\s*([^;]+)/g,
        )) {
          if (!/^(?:none|0)$/.test((decl[2] ?? '').trim())) {
            drawn.push(`${file.slice(ROOT.length + 1)}: ${subjects.join(', ')}`);
          }
        }
      }
    }
    expect(rowRules).toBeGreaterThan(3); // not vacuous
    expect(drawn).toEqual([]);
    // So Today's own `.k-row:last-child { border-bottom: none }` had removed nothing.
    expect(TODAY_CSS.match(/[^{}]*\.k-row:last-child[^{]*\{[^}]*\}/g) ?? []).toEqual([]);
  });
});

// ─── Tab bar: the Review due badge ────────────────────────────────────────────

describe('TabBar Review badge', () => {
  const renderBar = (): string =>
    renderToStaticMarkup(
      <MemoryRouter>
        <TabBar />
      </MemoryRouter>,
    );
  /** The NavLink whose label is `name`. */
  const tab = (html: string, name: string): string =>
    new RegExp(
      `<a[^>]*class="k-tab[^"]*"[^>]*>(?:(?!</a>)[\\s\\S])*<span>${name}</span>(?:(?!</a>)[\\s\\S])*</a>`,
    ).exec(html)?.[0] ?? '';

  it('SSR (live query not loaded yet): no badge, still five SVGs', () => {
    const html = renderBar();
    expect(html).not.toContain('k-tab__badge');
    expect(count(html, /<svg/g)).toBe(5);
  });

  it('queue > 0: one neutral badge, inside the Review tab only, labelled "N queued"', () => {
    due.pinned = { value: 3 };
    const html = renderBar();
    expect(count(html, /k-tab__badge/g)).toBe(1);
    const review = tab(html, 'Review');
    // "queued", not "due": the weekly queue holds cards not yet asked this
    // week too (§7), and the link reads "Review 3 queued".
    expect(review).toMatch(
      /<span class="k-badge k-badge--neutral k-badge--sm k-tab__badge" role="img" aria-label="3 queued"><span class="k-badge__count">3<\/span><\/span>/,
    );
    for (const other of ['Today', 'Graph', 'Library']) {
      expect(tab(html, other), other).not.toContain('k-badge');
    }
    // Neutral: never the accent or the danger tint, and not an accent fill.
    expect(html).not.toMatch(/k-badge--(?:accent|danger)/);
    expect(count(html, ACCENT_FILLS)).toBe(1); // the FAB — chrome
    expect(count(html, /<svg/g)).toBe(5);
  });

  it('due 0: hidden', () => {
    due.pinned = { value: 0 };
    expect(renderBar()).not.toContain('k-tab__badge');
  });

  it('caps the visible count at 99+ but names the exact number', () => {
    due.pinned = { value: 120 };
    const html = renderBar();
    expect(html).toContain('aria-label="120 queued"');
    expect(html).toContain('<span class="k-badge__count">99+</span>');
  });

  it('counts against the shared wall clock (midnight-safe)', () => {
    expect(TABBAR_TSX).toContain('const now = useWallClock();');
    expect(TABBAR_TSX).toContain('const nowIso = now.toISOString();');
    expect(TABBAR_TSX).toContain('const queued = useDueCount(nowIso);');
    expect(TABBAR_TSX).toContain('<ReviewDueBadge nowIso={nowIso} />');
  });

  /** A database whose every read rejects, like a connection lost mid-life. */
  const LOST_DB = (() => {
    const lost = (): Promise<never> =>
      Promise.reject(new Error('UnknownError: Connection to Indexed Database server lost'));
    const table = { toArray: lost };
    // The badge also reads the weekly theme rows and this week's review_log
    // (an indexed range): every read the badge makes rejects — no TypeError
    // from a missing table may stand in for the lost connection.
    const indexed = { ...table, where: () => ({ aboveOrEqual: () => table }) };
    return {
      positions: table,
      techniques: table,
      srs_state: table,
      weekly_themes: table,
      review_log: indexed,
    } as unknown as MatMindDb;
  })();

  it('a failed due-count read is CONTAINED: undefined (no badge), never a rejection', async () => {
    // Plain node has no IndexedDB: the real Dexie read fails outright.
    const realRead = async (): Promise<unknown> => getDb().srs_state.toArray();
    await expect(realRead()).rejects.toThrow(/IndexedDB/);
    await expect(loadDueCount(NOW.toISOString())).resolves.toBeUndefined();
    // A connection lost mid-life (iOS after backgrounding): the tables reject.
    setDbForTesting(LOST_DB);
    try {
      await expect(loadDueCount(NOW.toISOString())).resolves.toBeUndefined();
    } finally {
      setDbForTesting(null);
    }
    expect(USE_DUE_COUNT_TS).toContain('useLiveQuery(() => loadThemeQueue(nowIso), [nowIso])');
    expect(USE_DUE_COUNT_TS).toContain('return (await loadThemeQueue(nowIso))?.count;');
  });

  it('LIVE: a mounted tab bar survives a failing IndexedDB (it sits outside the route boundary)', async () => {
    const dom = installFakeDom();
    // useWallClock schedules its midnight refresh on `window`.
    Object.assign(globalThis.window, { setTimeout, clearTimeout });
    // Dexie's liveQuery never runs a querier without an indexedDB: pretend one
    // exists, and hand the query a database whose reads all reject.
    const deps = Dexie.dependencies;
    const realIndexedDB = deps.indexedDB;
    deps.indexedDB = {} as IDBFactory;
    setDbForTesting(LOST_DB);
    const uncaught: unknown[] = [];
    try {
      const { createRoot } = await import('react-dom/client');
      const container = dom.document.createElement('div');
      const root = createRoot(container as unknown as Element, {
        onUncaughtError: (error) => uncaught.push(error),
      });
      await act(async () => {
        root.render(
          <MemoryRouter>
            <TabBar />
          </MemoryRouter>,
        );
      });
      // Let the live query run, fail inside, and settle.
      for (let i = 0; i < 5; i++) {
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 0));
        });
      }
      // A re-thrown query error would have unmounted the whole root.
      expect(uncaught).toEqual([]);
      expect(container.byClass('k-tabbar')).not.toBeNull();
      expect(container.byClass('k-tab__badge')).toBeNull();
      await act(async () => {
        root.unmount();
      });
    } finally {
      deps.indexedDB = realIndexedDB;
      setDbForTesting(null);
      dom.uninstall();
    }
  });

  it('LIVE: a badge that THROWS is caught by its own boundary — the bar and the Review tab stay, no badge (follow-up A6)', async () => {
    const dom = installFakeDom();
    Object.assign(globalThis.window, { setTimeout, clearTimeout });
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const uncaught: unknown[] = [];
    const caught: unknown[] = [];
    try {
      due.throws = new Error('DatabaseClosedError: the badge query threw during render');
      const { createRoot } = await import('react-dom/client');
      const container = dom.document.createElement('div');
      const root = createRoot(container as unknown as Element, {
        onUncaughtError: (error) => uncaught.push(error),
        onCaughtError: (error) => caught.push(error),
      });
      await act(async () => {
        root.render(
          <MemoryRouter>
            <TabBar />
          </MemoryRouter>,
        );
      });
      expect(uncaught).toEqual([]);
      expect(caught).toEqual([due.throws]);
      expect(container.byClass('k-tabbar')).not.toBeNull();
      expect(container.byClass('k-tab__badge')).toBeNull();
      expect(container.byClass('k-crash')).toBeNull();
      // All five slots still render, the Review tab included.
      expect(container.textContent).toContain('Review');
      expect(container.textContent).toContain('Library');
      expect(logged).toHaveBeenCalledWith('due badge crashed', due.throws, expect.anything());
      await act(async () => {
        root.unmount();
      });
    } finally {
      logged.mockRestore();
      dom.uninstall();
    }
  });

  it('the badge sits in its own small boundary: fallback null, reset by the wall clock', () => {
    expect(TABBAR_TSX).toMatch(
      /<ErrorBoundary fallback=\{null\} resetKey=\{nowIso\} label="due badge">\s*<ReviewDueBadge nowIso=\{nowIso\} \/>\s*<\/ErrorBoundary>/,
    );
    // The bar itself reads nothing from IndexedDB: only the badge calls the hook.
    expect(TABBAR_TSX.match(/useDueCount\(/g)).toHaveLength(1);
  });

  it('entry-chunk budget: the tab bar pulls the due count from its small modules, never todayHooks / todayLogic', () => {
    expect(TABBAR_TSX).toContain("import { useDueCount } from '../../screens/today/useDueCount';");
    expect(TABBAR_TSX).not.toMatch(/today\/today(Hooks|Logic)/);
    // useDueCount.ts → dueCount.ts (+ Dexie, + the wall clock the tab bar
    // already imports, for its wake: review round 5) only; dueCount.ts imports
    // types plus TWO value modules: the review-card sentinel
    // (shared/reviewCard.ts), which imports nothing at all, and the weekly
    // theme rule (shared/weeklyTheme.ts), which imports only the import-free
    // day.ts and ids.ts — so the shell gains those four leaves only.
    const importsOf = (src: string): string[] =>
      [...src.matchAll(/^import[^;]*from '([^']+)';/gm)].map((m) => m[1] ?? '');
    expect(importsOf(USE_DUE_COUNT_TS)).toEqual([
      'dexie-react-hooks',
      '../../db/dexie',
      '../../ui/useWallClock',
      './dueCount',
    ]);
    expect(TABBAR_TSX).toContain("import { useWallClock } from '../useWallClock';");
    expect(DUE_COUNT_TS).toMatch(/^import type \{[^}]*\} from '..\/..\/..\/shared\/types';$/m);
    expect(importsOf(DUE_COUNT_TS.replace(/^import type[^;]*;$/gm, ''))).toEqual([
      '../../../shared/reviewCard',
      '../../../shared/weeklyTheme',
    ]);
    expect(importsOf(WEEKLY_THEME_TS.replace(/^import type[^;]*;$/gm, ''))).toEqual([
      './day',
      './ids',
    ]);
    for (const leaf of [REVIEW_CARD_TS, DAY_TS, IDS_TS]) {
      expect(leaf).not.toMatch(/^\s*(?:import|export)\b[^;]*\bfrom\s+['"]/m);
      expect(leaf).not.toMatch(/\bimport\s*\(/);
    }
    expect(WEEKLY_THEME_TS).not.toMatch(/\bimport\s*\(/);
    // Screens keep one implementation: todayHooks and todayLogic re-export it.
    expect(todayHooks.loadDueCount).toBe(loadDueCount);
    expect(countDue).toBe(dueCountImpl);
    expect(TODAY_HOOKS_TS).toContain("export { loadDueCount, useDueCount } from './useDueCount';");
  });
});

// ─── Settings: weekly target stepper ──────────────────────────────────────────

describe('Settings weekly-target stepper', () => {
  const html = renderToStaticMarkup(
    <MemoryRouter>
      <SettingsScreen />
    </MemoryRouter>,
  );
  const row =
    /<div class="k-row">(?:(?!<div class="k-row">)[\s\S])*?Weekly target[\s\S]*?More days[\s\S]*?<\/button>/.exec(
      html,
    )?.[0] ?? '';

  it('renders the row: − · value · + , default 5, enabled inside 1–7', () => {
    expect(row).not.toBe('');
    // What counts is a review or a rehearsal (weeksOnTrack), not the training itself.
    expect(text(row)).toContain('Days a week you review or rehearse');
    expect(row).toMatch(/<button type="button" class="k-iconbtn" aria-label="Fewer days">/);
    expect(row).toMatch(/<strong class="k-num" aria-live="polite">5<\/strong>/);
    expect(row).toMatch(/<button type="button" class="k-iconbtn" aria-label="More days">/);
    expect(row).toContain('lucide-minus');
    expect(row).toContain('lucide-plus');
    expect(row).not.toContain('disabled');
    expect(row).not.toContain('k-row__chevron');
  });

  it('at the WEEKLY_TARGET_MIN / MAX bounds its button says so, and keeps its focus', () => {
    // SSR renders the server snapshot (the default 5): the bounds are pressed live in
    // f4-settings-screen. `disabled` would drop the focus of whoever is pressing (2026-12-29).
    expect([WEEKLY_TARGET_MIN, WEEKLY_TARGET_MAX]).toEqual([1, 7]);
    expect(SETTINGS_TSX).toContain('const target = weeklyTarget.use();');
    expect(SETTINGS_TSX).toMatch(
      /className="k-iconbtn"\s+aria-label="Fewer days"\s+aria-disabled=\{atMin \|\| undefined\}/,
    );
    expect(SETTINGS_TSX).toMatch(
      /className="k-iconbtn"\s+aria-label="More days"\s+aria-disabled=\{atMax \|\| undefined\}/,
    );
  });

  it('follow-up B2: the kit dims a .k-iconbtn at its bound (tokens.css, not a screen stylesheet)', () => {
    expect(read('src/app/ui/tokens.css')).toMatch(
      /\n\.k-iconbtn:disabled,\n\.k-iconbtn\[aria-disabled='true'\] \{\s*opacity: 0\.45;\s*cursor: not-allowed;\s*\}/,
    );
  });

  it('writes the persisted setting and notifies its live readers (Today, Review summary)', () => {
    let notified = 0;
    const off = weeklyTarget.subscribe(() => {
      notified += 1;
    });
    try {
      weeklyTarget.set(6);
      expect(weeklyTarget.get()).toBe(6);
      expect(notified).toBe(1);
    } finally {
      off();
      weeklyTarget.set(DEFAULT_WEEKLY_TARGET);
    }
    // Both readers subscribe through use(): Today's container and useWeekProgress.
    expect(TODAY_TSX).toContain('weeklyTarget.use()');
    expect(read('src/app/screens/today/todayHooks.ts')).toMatch(
      /export function useWeekProgress\(\)[\s\S]*?weeklyTarget\.use\(\)/,
    );
  });
});
