/**
 * F4 Settings screen markup (phase4 spec §7 `tests/f4-settings-screen.test.tsx`;
 * P4-T5): §3.4 S-1..S-10, §3.6 SM-5, §5. Plain node: `renderToStaticMarkup`
 * inside `<MemoryRouter>`, no Dexie, no DOM — the stats live query is pinned
 * through a module wrap and the sync status through the engine's own test
 * seam. Live fake-DOM cases drive the text size, the haptics gate, the armed
 * button's timing and the Hardest-5 link. Source scans cover what markup
 * cannot show: the inline-style and alias purges and the stylesheet rules.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { act, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HAPTIC_PATTERNS } from '../src/app/pwa/haptics';
import SettingsScreen from '../src/app/screens/settings/SettingsScreen';
import { AccountSection, passwordProblem } from '../src/app/screens/settings/AccountSection';
import { weeklyTarget } from '../src/app/screens/settings/settingsStore';
import {
  hapticsHint,
  resyncBlockReasons,
  SETTINGS_COPY,
  syncWords,
} from '../src/app/screens/settings/settingsCopy';
import { SettingsStats, statTiles } from '../src/app/screens/settings/StatsSection';
import { BlockedReasons } from '../src/app/screens/settings/SyncSection';
import { computeSrsStats } from '../src/app/screens/settings/settingsLogic';
import {
  DEFAULT_WEEKLY_TARGET,
  WEEKLY_TARGET_MAX,
  WEEKLY_TARGET_MIN,
} from '../src/shared/constants';
import { PROFILE_BELTS, type ProfileBelt } from '../src/shared/offmatEntry';
import { getTextSize, setTextSize } from '../src/app/screens/settings/textSizeStore';
import { setHapticsEnabled } from '../src/app/screens/settings/hapticsStore';
import { setSyncEngineForTesting, type SyncEngine } from '../src/app/sync/engine';
import { CONFIRM_ARM_MS } from '../src/app/ui/kit/ConfirmButton';
import { BUILD, buildDateLabel } from '../src/app/buildInfo';
import { techniquePath } from '../src/app/nav';
import type {
  PositionRow,
  ReviewLogRow,
  SrsStateRow,
  SyncStatus,
  TechniqueRow,
} from '../src/shared/types';
import { cascadedValue, type ElementModel } from './helpers/cssCascade';
import { installFakeDom, reactProps, type FakeElement } from './helpers/fakeDom';
import { code } from './helpers/staticImports';
import { entryKind, listDir } from './helpers/walk';

interface StatsInputs {
  positions: PositionRow[];
  techniques: TechniqueRow[];
  srsStates: SrsStateRow[];
  reviews: ReviewLogRow[];
}

const data = vi.hoisted(() => ({
  /** What the stats' live query returns (undefined = still loading). */
  inputs: undefined as StatsInputs | undefined,
  /** The belt stored (undefined = still loading, null = never picked). */
  belt: undefined as ProfileBelt | null | undefined,
  /** The belt's loader: only its identity counts, `useLiveQuery` below answers for it. */
  loadProfileBelt: (): Promise<ProfileBelt | null> => Promise.resolve(null),
  /** The off-mat writer: what the Belt row hands it. */
  setOffmatEntries: vi.fn<(writes: readonly unknown[]) => Promise<number>>(),
  toast: vi.fn<(message: string, options?: unknown) => void>(),
}));

vi.mock('../src/app/ui/kit/Toast', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/app/ui/kit/Toast')>()),
  toast: data.toast,
}));

// Settings reads two live queries: the belt's own loader, and the stats. (No
// import in here: the off-mat store loads dexie-react-hooks itself, and the
// two would wait for each other.)
vi.mock('dexie-react-hooks', () => ({
  useLiveQuery: (query: unknown) => (query === data.loadProfileBelt ? data.belt : data.inputs),
}));

vi.mock('../src/app/db/offmat', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/app/db/offmat')>()),
  loadProfileBelt: data.loadProfileBelt,
  setOffmatEntries: data.setOffmatEntries,
}));

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel: string): string => readFileSync(join(ROOT, rel), 'utf8');
const SETTINGS_DIR = 'src/app/screens/settings';
const SETTINGS_TSX = read(`${SETTINGS_DIR}/SettingsScreen.tsx`);
const SYNC_TSX = read(`${SETTINGS_DIR}/SyncSection.tsx`);
const ACCOUNT_TSX = read(`${SETTINGS_DIR}/AccountSection.tsx`);
const STATS_TSX = read(`${SETTINGS_DIR}/StatsSection.tsx`);
const BELT_TSX = read(`${SETTINGS_DIR}/BeltRow.tsx`);
/** The screen, its three section files and its belt row: the source scans read all five. */
const SCREEN_FILES = [SETTINGS_TSX, SYNC_TSX, ACCOUNT_TSX, STATS_TSX, BELT_TSX] as const;
const SETTINGS_CSS = read(`${SETTINGS_DIR}/settings.css`);
const TOKENS_CSS = read('src/app/ui/tokens.css');

const count = (s: string, re: RegExp): number => (s.match(re) ?? []).length;

/** plan §3.1 / owner decision O4: filled-accent elements in a rendered body. */
const ACCENT_FILLS = /\bk-fab\b|\bk-btn--primary\b|data-primary/g;
/** The screen body: `<main class="k-screen…">…</main>`. */
const body = (html: string): string =>
  /<main class="k-screen[^"]*">[\s\S]*<\/main>/.exec(html)?.[0] ?? '';
const text = (html: string): string =>
  html
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&#x27;/g, "'");

// ─── Fixtures ─────────────────────────────────────────────────────────────────

const T0 = '2026-09-01T10:00:00.000Z';

function position(id: string): PositionRow {
  return {
    id,
    name: id,
    kind: 'position',
    type: null,
    notes_md: '',
    sort_order: 0,
    created_at: T0,
    updated_at: T0,
    deleted_at: null,
  };
}

function technique(id: string, name: string): TechniqueRow {
  return {
    id,
    position_id: 'half_guard',
    name,
    type: 'sweep',
    leads_to: null,
    trigger: null,
    priority: null,
    cue: null,
    gi_only: 0,
    in_gameplan: 1,
    notes_md: '',
    sort_order: 0,
    created_at: T0,
    updated_at: T0,
    deleted_at: null,
  };
}

function srs(techniqueId: string, ease: number, over: Partial<SrsStateRow> = {}): SrsStateRow {
  return {
    technique_id: techniqueId,
    ease_factor: ease,
    interval_days: 6,
    repetitions: 2,
    next_review: '2099-01-01T00:00:00.000Z',
    last_review: T0,
    seed_ease_factor: 2.5,
    seed_interval_days: 0,
    seed_repetitions: 0,
    seed_next_review: null,
    seed_last_review: null,
    updated_at: T0,
    ...over,
  };
}

function review(id: string, techniqueId: string, quality: number): ReviewLogRow {
  return {
    id,
    technique_id: techniqueId,
    quality,
    advances: 1,
    recalled_text: null,
    ai_suggested_quality: null,
    reviewed_at: T0,
  };
}

/** Six techniques (Hardest 5 shows five); the hardest id carries a `/` and a space. */
const INPUTS: StatsInputs = {
  positions: [position('half_guard')],
  techniques: [
    technique('x/y sweep', 'X/Y Sweep'),
    technique('old_school', 'Old School'),
    technique('dogfight', 'Dogfight'),
    technique('plan_b', 'Plan B'),
    technique('knee_lever', 'Knee Lever'),
    technique('waiter', 'Waiter'),
  ],
  srsStates: [
    srs('x/y sweep', 1.3, { next_review: '2020-01-01T00:00:00.000Z' }),
    srs('old_school', 1.7),
    srs('dogfight', 2.1, { interval_days: 40, repetitions: 6 }),
    srs('plan_b', 2.3),
    srs('knee_lever', 2.6),
  ],
  reviews: [review('r1', 'x/y sweep', 2), review('r2', 'old_school', 4), review('r3', 'plan_b', 5)],
};

const EMPTY: StatsInputs = { positions: [], techniques: [], srsStates: [], reviews: [] };

/** A sync engine whose status the test sets; bootstrap is a spy. */
function fakeEngine(
  status: SyncStatus,
  bootstrap: () => Promise<void> = async () => {},
  discardFailed: () => Promise<void> = async () => {},
) {
  const engine: Pick<
    SyncEngine,
    'getStatus' | 'subscribe' | 'bootstrap' | 'triggerSync' | 'discardFailed'
  > = {
    getStatus: () => status,
    subscribe: () => () => undefined,
    bootstrap,
    triggerSync: () => undefined,
    discardFailed,
  };
  setSyncEngineForTesting(engine as unknown as SyncEngine);
}

afterEach(() => {
  data.inputs = undefined;
  data.belt = undefined;
  data.setOffmatEntries.mockReset();
  data.toast.mockReset();
  setSyncEngineForTesting(null);
  Reflect.deleteProperty(globalThis, 'navigator');
  setHapticsEnabled(true);
  setTextSize('md');
  vi.useRealTimers();
});

function renderSettings(): string {
  fakeEngine({ state: 'idle', pending: 0, deadLettered: 0 });
  return renderToStaticMarkup(
    <MemoryRouter initialEntries={['/settings']}>
      <SettingsScreen />
    </MemoryRouter>,
  );
}

/** The markup from a section's heading to the next one (or the end). */
function section(html: string, name: string): string {
  const start = html.search(new RegExp(`<h2 class="k-section-label[^"]*">${name}</h2>`));
  expect(start, name).toBeGreaterThan(-1);
  const rest = html.slice(start + 1);
  const next = rest.search(/<h2 class="k-section-label/);
  return next === -1 ? rest : rest.slice(0, next);
}

/** The screen with the sync in a given state. */
function renderWith(status: SyncStatus): string {
  fakeEngine(status);
  return renderToStaticMarkup(
    <MemoryRouter initialEntries={['/settings']}>
      <SettingsScreen />
    </MemoryRouter>,
  );
}

/** Stub `navigator` (node 20 has none): `vibrate` makes haptics supported. */
function stubNavigator(vibrate?: (pattern: number | number[]) => boolean): void {
  Object.defineProperty(globalThis, 'navigator', {
    value: vibrate === undefined ? {} : { vibrate },
    configurable: true,
    writable: true,
  });
}

// ─── The order (redesign 2026-12): what you change most first ────────────────

describe('the sections, what you change most first', () => {
  it('real headings, in order: training, look, AI, sync, backup · figures, account, danger, about', () => {
    data.inputs = INPUTS;
    const html = renderSettings();
    expect(
      [...html.matchAll(/<h2 class="k-section-label[^"]*">([^<]+)<\/h2>/g)].map((m) => m[1]),
    ).toEqual([
      'Training',
      'Appearance',
      'AI',
      'Sync',
      'Backup',
      'Stats',
      'Hardest 5',
      'Account and security',
      'Danger zone',
      'About',
    ]);
    // Never a bare label: each section can be reached by its heading.
    expect(html).not.toContain('<div class="k-section-label');
  });

  it('two columns from 840 px, the second starting at the figures', () => {
    const html = renderSettings();
    const [, first = '', second = ''] = html.split('<div class="st-col">');
    expect(html.split('<div class="st-col">')).toHaveLength(3);
    expect(first).toContain('>Backup</h2>');
    expect(first).not.toContain('>Stats</h2>');
    expect(second).toContain('>Stats</h2>');
    expect(html).toContain('k-screen--wide');
    expect(SETTINGS_CSS).toMatch(
      /@media \(min-width: 840px\) \{\s*\.st-body \{[^}]*grid-template-columns: repeat\(2, minmax\(0, 1fr\)\);/,
    );
  });

  it('opens on no password field: the form is folded', () => {
    const html = renderSettings();
    expect(html).not.toContain('type="password"');
    expect(section(html, 'Account and security')).toMatch(
      /<button[^>]*class="k-disc__head"[^>]*aria-expanded="false"|<button[^>]*aria-expanded="false"[^>]*class="k-disc__head"/,
    );
  });
});

// ─── Appearance (S-1..S-4) ────────────────────────────────────────────────────

describe('Appearance: theme, text size, reduce motion, haptics (S-1..S-4)', () => {
  it('holds, in order, two segmented controls (Theme, Text size) and two switches (Reduce motion, Haptics)', () => {
    const app = section(renderSettings(), 'Appearance');
    const groups = [...app.matchAll(/role="radiogroup" aria-label="([^"]+)"/g)].map((m) => m[1]);
    const switches = [
      ...app.matchAll(/role="switch" aria-checked="\w+" aria-label="([^"]+)"/g),
    ].map((m) => m[1]);
    expect(groups).toEqual(['Theme', 'Text size']);
    expect(switches).toEqual(['Reduce motion', 'Haptics']);
    const at = ['Theme', 'Text size', 'Reduce motion', 'Haptics'].map((n) =>
      app.indexOf(`aria-label="${n}"`),
    );
    expect([...at].sort((a, b) => a - b)).toEqual(at);
  });

  it('Text size is S / M / L / XL (M by default)', () => {
    const app = section(renderSettings(), 'Appearance');
    const seg = /aria-label="Text size" class="k-seg">([\s\S]*?)<\/div>/.exec(app)?.[1] ?? '';
    expect([...seg.matchAll(/>([^<]+)<\/button>/g)].map((m) => m[1])).toEqual([
      'S',
      'M',
      'L',
      'XL',
    ]);
    expect(seg).toMatch(
      /aria-checked="true" tabindex="0" class="k-seg__opt k-seg__opt--on"[^>]*>M</,
    );
  });

  it('theme and reduce motion are the Phase 0 controls, bound as before (not rebuilt)', () => {
    expect(SETTINGS_TSX).toMatch(
      /options=\{THEME_OPTIONS\}\s+value=\{theme\}\s+onChange=\{setTheme\}\s+ariaLabel="Theme"/,
    );
    expect(SETTINGS_TSX).toMatch(
      /label="Reduce motion"\s+hint=\{SETTINGS_COPY\.reduceMotionHint\}\s+on=\{reducedMotion === 'reduce'\}\s+onChange=\{\(on\) => setReducedMotion\(on \? 'reduce' : 'system'\)\}/,
    );
  });

  it('text size writes the store only — SegmentedControl owns the one tick (S-2)', () => {
    expect(SETTINGS_TSX).toMatch(
      /options=\{TEXT_SIZE_OPTIONS\}\s+value=\{textSize\}\s+onChange=\{setTextSize\}\s+ariaLabel="Text size"/,
    );
  });

  it('haptics unsupported (no navigator.vibrate): the switch is disabled, off, and says why (S-4)', () => {
    stubNavigator();
    const app = section(renderSettings(), 'Appearance');
    const sw = /<button[^>]*aria-label="Haptics"[^>]*>/.exec(app)?.[0] ?? '';
    expect(sw).toContain('aria-checked="false"');
    expect(sw).toContain('disabled=""');
    expect(text(app)).toContain('Not supported in this browser');
    expect(text(app)).not.toContain('Short vibrations on confirmations');
  });

  it('haptics supported: the switch is live, on by default, "Short vibrations on confirmations" (S-3)', () => {
    stubNavigator(() => true);
    const app = section(renderSettings(), 'Appearance');
    const sw = /<button[^>]*aria-label="Haptics"[^>]*>/.exec(app)?.[0] ?? '';
    expect(sw).toContain('aria-checked="true"');
    expect(sw).not.toContain('disabled');
    expect(text(app)).toContain('Haptics');
    expect(text(app)).toContain('Short vibrations on confirmations');
    expect(hapticsHint(true)).toBe('Short vibrations on confirmations');
    expect(hapticsHint(false)).toBe('Not supported in this browser');
  });

  it('the haptics gate stays in haptic(): the only navigator.vibrate call under src is pwa/haptics.ts', () => {
    const offenders: string[] = [];
    const walk = (dir: string): void => {
      for (const name of listDir(join(ROOT, dir))) {
        const rel = `${dir}/${name}`;
        const kind = entryKind(join(ROOT, rel));
        if (kind === null) continue;
        if (kind === 'dir') walk(rel);
        else if (/\.tsx?$/.test(name) && /navigator\.vibrate\(/.test(read(rel))) {
          offenders.push(rel);
        }
      }
    };
    walk('src');
    expect(offenders).toEqual(['src/app/pwa/haptics.ts']);
    expect(code(SETTINGS_TSX, 'SettingsScreen.tsx')).not.toMatch(/getHapticsEnabled/);
  });

  it('a switch is its whole row, and says what it does (SwitchRow)', () => {
    stubNavigator(() => true);
    const html = renderSettings();
    const rows = [...html.matchAll(/<label class="k-row k-row--switch">([\s\S]*?)<\/label>/g)].map(
      (m) => m[1] ?? '',
    );
    expect(rows).toHaveLength(3);
    for (const row of rows) {
      const hint = /<span id="([^"]+)" class="k-row__secondary">([^<]+)<\/span>/.exec(row);
      expect(hint?.[2]?.length ?? 0).toBeGreaterThan(10);
      expect(row).toContain(`aria-describedby="${hint?.[1] ?? ''}"`);
    }
    expect(text(section(html, 'AI'))).toContain(SETTINGS_COPY.aiHint);
  });
});

// ─── Stats (S-5..S-7) ─────────────────────────────────────────────────────────

describe('Stats: tiles, mastery chips, Hardest 5 (S-5..S-7)', () => {
  const expected = (): ReturnType<typeof computeSrsStats> =>
    computeSrsStats(
      INPUTS.positions,
      INPUTS.techniques,
      INPUTS.srsStates,
      INPUTS.reviews,
      new Date().toISOString(),
    );

  it('while loading: the same boxes, so nothing under them moves when the figures land', () => {
    // A line, "Loading…", stood there: Account, Danger zone and About went down
    // by 680 px under a finger already on its way to them.
    const boxes = (html: string): number[] =>
      [/class="st-stat"/g, /class="st-mastery__chip"/g, /class="k-row k-row--tappable"/g].map(
        (one) => count(section(html, 'Stats') + section(html, 'Hardest 5'), one),
      );
    const waiting = renderSettings();
    data.inputs = INPUTS;
    expect(boxes(waiting)).toEqual([5, 5, 5]);
    expect(boxes(waiting)).toEqual(boxes(renderSettings()));
    // Held out of sight: no figure is read, or read out, that is not one.
    expect(waiting).toMatch(/<section class="st-await" aria-busy="true"><h2[^>]*>Stats</);
    expect(waiting).toMatch(/<section class="st-await st-await--all"><h2[^>]*>Hardest 5</);
    const stats: ElementModel = { tag: 'section', classes: ['st-await'] };
    for (const figure of ['st-stat__value', 'st-mastery__count']) {
      const at = (parent?: ElementModel): string | null =>
        cascadedValue(SETTINGS_CSS, 'visibility', { tag: 'span', classes: [figure], parent });
      expect(at(stats), figure).toBe('hidden');
      expect(at(), figure).toBeNull();
    }
    expect(
      cascadedValue(SETTINGS_CSS, 'visibility', { tag: 'section', classes: ['st-await--all'] }),
    ).toBe('hidden');
  });

  it('five .st-stat tiles in the legacy order, and no ListRow inside .st-stats', () => {
    data.inputs = INPUTS;
    const html = renderSettings();
    const grid = /<dl class="st-stats">([\s\S]*?)<\/dl>/.exec(html)?.[1] ?? '';
    expect(count(grid, /class="st-stat"/g)).toBe(5);
    expect(grid).not.toContain('k-row');
    const tiles = [
      ...grid.matchAll(
        /<dt class="st-stat__label">([^<]+)<\/dt><dd class="st-stat__value k-num">([^<]+)<\/dd>/g,
      ),
    ].map((m) => ({ label: m[1], value: m[2] }));
    expect(tiles).toEqual(statTiles(expected()));
    expect(tiles.map((t) => t.label)).toEqual([
      'Total cards',
      'Reviewed at least once',
      'Total reviews logged',
      'Average quality',
      'Average ease',
    ]);
    expect(tiles[0]?.value).toBe('6');
    expect(tiles[3]?.value).toBe('3.7');
  });

  it('the grid is two columns (the first tile spans both), one under 360px', () => {
    expect(SETTINGS_CSS).toMatch(/\.st-stats \{[^}]*grid-template-columns: 1fr 1fr;/);
    expect(SETTINGS_CSS).toMatch(/\.st-stat:first-child \{\s*grid-column: 1 \/ -1;\s*\}/);
    expect(SETTINGS_CSS).toMatch(
      /@media \(max-width: 359\.98px\) \{\s*\.st-stats \{\s*grid-template-columns: 1fr;\s*\}\s*\}/,
    );
    expect(SETTINGS_CSS).toMatch(/\.st-stat__label \{[^}]*font-size: var\(--fs-small\);/);
    expect(SETTINGS_CSS).toMatch(/\.st-stat__label \{[^}]*color: var\(--text-2\);/);
    expect(SETTINGS_CSS).toMatch(/\.st-stat__value \{[^}]*font-size: var\(--fs-title\);/);
    expect(SETTINGS_CSS).toMatch(/\.st-stat__value \{[^}]*color: var\(--text-1\);/);
  });

  it('the count by mastery: five chips, glyph + word + number, no border hack (S-6)', () => {
    data.inputs = INPUTS;
    const html = renderSettings();
    const list = /<ul class="st-mastery" aria-label="Cards by mastery">([\s\S]*?)<\/ul>/.exec(html);
    const chips = [...(list?.[1] ?? '').matchAll(/<li class="st-mastery__chip">([\s\S]*?)<\/li>/g)];
    expect(chips).toHaveLength(5);
    const stats = expected();
    for (const [i, status] of ['due', 'new', 'learning', 'reviewing', 'mastered'].entries()) {
      const chip = chips[i]?.[1] ?? '';
      expect(chip).toContain(`k-mastery--${status}`);
      expect(chip).toContain(`<span class="k-mastery__label">${status}</span>`);
      expect(chip).toContain(
        `<span class="st-mastery__count k-num">${stats.byStatus[status as keyof typeof stats.byStatus]}</span>`,
      );
    }
    // The words are the kit's (quiet, and only "due" in the accent's text tier).
    expect(SETTINGS_CSS).not.toContain('.k-mastery__label');
    expect(SETTINGS_CSS).not.toMatch(/border-bottom/);
  });

  it('Hardest 5 is a SectionLabel when techniques exist, and absent without', () => {
    data.inputs = INPUTS;
    expect(renderSettings()).toContain('<h2 class="k-section-label">Hardest 5</h2>');
    data.inputs = EMPTY;
    const empty = renderSettings();
    expect(empty).toContain('st-stats');
    expect(empty).not.toContain('Hardest 5');
  });

  it('each hardest row: a 20px stop, the name, its ease as a plain figure — never inline (S-7)', () => {
    data.inputs = INPUTS;
    const html = renderSettings();
    const rows = section(html, 'Hardest 5');
    const stats = expected();
    const found = [
      ...rows.matchAll(
        /k-mastery--(\w+) k-mastery--20"[^>]*><i class="k-stop"[\s\S]*?class="k-row__primary">([^<]+)<\/div>[\s\S]*?<span class="k-num st-ease">([^<]+)<\/span>/g,
      ),
    ].map((m) => ({ glyph: m[1], name: m[2], ease: m[3] }));
    expect(found).toEqual(
      stats.hardest.map((h) => ({
        glyph: h.status,
        name: h.name,
        ease: h.ease.toFixed(2),
      })),
    );
    expect(found[0]?.name).toBe('X/Y Sweep');
    // The stats markup carries no inline style (the kit Toggle's disabled opacity is elsewhere).
    expect(section(html, 'Stats')).not.toMatch(/style="/);
    expect(rows).not.toMatch(/style="/);
    // A mark's colour is never the colour of words (SPEC §8).
    expect(SETTINGS_CSS).not.toContain('var(--m-');
  });

  it('SettingsStats renders the stats it is given (the presentational seam)', () => {
    const html = renderToStaticMarkup(
      <SettingsStats stats={expected()} onOpenTechnique={() => undefined} />,
    );
    expect(count(html, /class="st-stat"/g)).toBe(5);
    expect(count(html, /class="k-row k-row--tappable"/g)).toBe(5);
    // Read: nothing of it is held back any more.
    expect(html).not.toContain('st-await');
    expect(html).not.toContain('aria-busy');
  });
});

// ─── Sync, notes, danger zone (S-8) ───────────────────────────────────────────

describe('Sync says where it stands, in words', () => {
  it('syncWords: what it is doing, then what waits, plural-aware', () => {
    expect(syncWords({ state: 'idle', pending: 0 })).toEqual({
      title: 'Everything is synced',
      hint: null,
    });
    expect(syncWords({ state: 'idle', pending: 1 }).title).toBe('1 change to send');
    expect(syncWords({ state: 'syncing', pending: 0 })).toEqual({ title: 'Syncing…', hint: null });
    expect(syncWords({ state: 'syncing', pending: 3 }).hint).toBe('3 changes to send');
    expect(syncWords({ state: 'offline', pending: 0 })).toEqual({
      title: 'Offline',
      hint: 'Nothing waits to be sent.',
    });
    expect(syncWords({ state: 'offline', pending: 2 }).hint).toBe(
      '2 changes to send once you’re back online',
    );
    expect(syncWords({ state: 'error', pending: 0 })).toEqual({
      title: 'The last sync didn’t finish',
      hint: 'It tries again by itself.',
    });
    expect(syncWords({ state: 'error', pending: 1 }).hint).toBe(
      '1 change to send. It tries again by itself.',
    );
  });

  it('one line with its icon, announced when it changes; a count only when something waits', () => {
    const clean = section(renderSettings(), 'Sync');
    expect(clean).toContain('<div role="status">');
    expect(clean).toContain('lucide-circle-check');
    expect(text(clean)).toContain('Everything is synced');
    expect(text(clean.slice(clean.indexOf('</h2>')))).not.toMatch(/\d/);
    const offline = section(renderWith({ state: 'offline', pending: 3, deadLettered: 0 }), 'Sync');
    expect(offline).toContain('lucide-cloud-off');
    expect(text(offline)).toContain('3 changes to send once you’re back online');
    const failed = section(renderWith({ state: 'error', pending: 0, deadLettered: 0 }), 'Sync');
    expect(failed).toContain('st-sync--error');
    expect(text(failed)).toContain('The last sync didn’t finish');
    // Waiting is not done: never the green check over "2 changes to send".
    const waiting = section(renderWith({ state: 'idle', pending: 2, deadLettered: 0 }), 'Sync');
    expect(waiting).not.toContain('lucide-circle-check');
    expect(waiting).not.toContain('st-sync--done');
    expect(clean).toContain('st-sync--done');
  });

  it('refused changes: their own line and the way to drop them; neither without one', () => {
    const some = section(renderWith({ state: 'idle', pending: 0, deadLettered: 2 }), 'Sync');
    expect(text(some)).toContain('2 failed changes');
    expect(text(some)).toContain(SETTINGS_COPY.failedHint);
    expect(text(some)).toContain('Discard failed changes');
    const none = renderSettings();
    expect(none).not.toContain('failed change');
    expect(none).not.toContain('Discard failed changes');
  });
});

describe('Notes and the danger zone (S-8)', () => {
  it('resyncBlockReasons: nothing when clean, what to do first per blocker, plural-aware', () => {
    expect(resyncBlockReasons({ pending: 0, deadLettered: 0 })).toEqual([]);
    // Pending changes are pushed by the resync's own drain, never lost: the
    // reason only asks for a sync first (max review run 5, SettingsScreen.tsx:441).
    expect(resyncBlockReasons({ pending: 1, deadLettered: 0 })).toEqual([
      'Sync first: 1 change hasn’t been sent yet.',
    ]);
    expect(resyncBlockReasons({ pending: 2, deadLettered: 1 })).toEqual([
      'Sync first: 2 changes haven’t been sent yet.',
      'Discard the failed change first: it is only on this device.',
    ]);
    expect(resyncBlockReasons({ pending: 0, deadLettered: 3 })).toEqual([
      'Discard the 3 failed changes first: they are only on this device.',
    ]);
  });

  it('BlockedReasons: a line each, warning tone + triangle, nothing when allowed', () => {
    expect(renderToStaticMarkup(<BlockedReasons reasons={[]} />)).toBe('');
    const html = renderToStaticMarkup(<BlockedReasons reasons={['a.', 'b.']} />);
    expect(html).toMatch(/^<p class="st-note st-note--warning"><svg[^>]*lucide-triangle-alert/);
    expect(count(html, /<p class="st-note st-note--warning">/g)).toBe(2);
    expect(text(html)).toBe('a.b.');
    expect(count(SYNC_TSX, /<BlockedReasons reasons=\{reasons\} \/>/g)).toBe(1);
  });

  it('a blocked reload: its button disabled, the reasons under it', () => {
    const danger = section(
      renderWith({ state: 'idle', pending: 2, deadLettered: 1 }),
      'Danger zone',
    );
    expect(danger).toMatch(/<button[^>]*disabled=""[^>]*>Reload from the server<\/button>/);
    expect(count(danger, /class="st-note st-note--warning"/g)).toBe(2);
    expect(danger.indexOf('st-note--warning')).toBeGreaterThan(
      danger.indexOf('Reload from the server</button>'),
    );
  });

  it('one action, not two names of it: the old pair both called the same resync', () => {
    const html = renderSettings();
    expect(count(html, />Reload from the server<\/button>/g)).toBe(1);
    expect(html).not.toContain('Force full resync');
    expect(html).not.toContain('re-bootstrap');
    expect(count(code(SYNC_TSX, 'SyncSection.tsx'), /await bootstrap\(\)/g)).toBe(1);
  });

  it('failed changes: "Discard failed changes" shows, and two taps drop them once', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    const discardFailed = vi.fn(async () => undefined);
    fakeEngine(
      { state: 'idle', pending: 0, deadLettered: 2 },
      async () => undefined,
      discardFailed,
    );
    const dom = installFakeDom();
    const { createRoot } = await import('react-dom/client');
    const container = dom.document.createElement('div');
    const root = createRoot(container as unknown as Element);
    try {
      await act(async () => {
        root.render(
          <MemoryRouter initialEntries={['/settings']}>
            <SettingsScreen />
          </MemoryRouter>,
        );
      });
      const button = (label: string): FakeElement => {
        const el = [...container.walk()].find(
          (e) => e.localName === 'button' && e.textContent === label,
        );
        if (el === undefined) throw new Error(`no button "${label}"`);
        return el;
      };
      act(() => {
        (reactProps(button('Discard failed changes')).onClick as () => void)();
      });
      expect(discardFailed).not.toHaveBeenCalled();
      await act(async () => {
        (reactProps(button('Tap again to discard')).onClick as () => void)();
      });
      expect(discardFailed).toHaveBeenCalledTimes(1);
    } finally {
      act(() => root.unmount());
      dom.uninstall();
    }
  });

  it('clean status: no warning anywhere', () => {
    const html = renderSettings();
    expect(html).not.toContain('st-note--warning');
    expect(html).not.toContain('st-sync--error');
  });

  it('the danger zone: a danger heading over a plain Card, what it does before the button', () => {
    const html = renderSettings();
    expect(html).toContain(
      '<h2 class="k-section-label k-section-label--danger">Danger zone</h2><div class="k-card st-card">',
    );
    const danger = section(html, 'Danger zone');
    expect(danger.indexOf('Replaces everything on this device')).toBeLessThan(
      danger.indexOf('>Reload from the server<'),
    );
    // Red is said once, by the heading and the button: no red box around the text.
    expect(SETTINGS_CSS).not.toContain('st-card--danger');
  });

  it('no line reads as a loss: nothing on Settings says "lost"', () => {
    const said = [
      renderSettings(),
      renderWith({ state: 'offline', pending: 2, deadLettered: 1 }),
      renderWith({ state: 'error', pending: 1, deadLettered: 3 }),
    ].map(text);
    for (const words of said) expect(words).not.toMatch(/\blos[et]\b|permanently|rejected/i);
  });
});

// ─── Account (redesign 2026-12): the password, then the two ways out ─────────

describe('Account and security', () => {
  it('passwordProblem: the first thing to fix, before anything is sent', () => {
    expect(passwordProblem('', 'a long enough one', 'a long enough one')).toBe(
      SETTINGS_COPY.passwordMissing,
    );
    expect(passwordProblem('old', 'short', 'short')).toBe(SETTINGS_COPY.passwordShort);
    expect(passwordProblem('old', 'a long enough one', 'another long one')).toBe(
      SETTINGS_COPY.passwordsDiffer,
    );
    expect(passwordProblem('old', 'a long enough one', 'a long enough one')).toBeNull();
  });

  it('the folded password, then "other devices", then this one: two secondary actions', () => {
    const html = renderToStaticMarkup(<AccountSection />);
    const at = ['Change password', 'Log out other devices', 'Log out on this device'].map((label) =>
      html.indexOf(label),
    );
    for (const i of at) expect(i).toBeGreaterThan(-1);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    // Logging out destroys nothing (the cards stay), so it is not a red button.
    expect(html).not.toContain('k-btn--danger');
    expect(text(html)).toContain(SETTINGS_COPY.logoutHint);
  });

  it('live: opened, the form says what is wrong under its fields, not in a notice', async () => {
    const dom = installFakeDom();
    const { createRoot } = await import('react-dom/client');
    const container = dom.document.createElement('div');
    const root = createRoot(container as unknown as Element);
    const buttons = (label: string): FakeElement[] =>
      [...container.walk()].filter((e) => e.localName === 'button' && e.textContent === label);
    try {
      await act(async () => {
        root.render(<AccountSection />);
      });
      expect(container.byClass('st-form')).toBeNull();
      act(() => {
        (reactProps(buttons('Change password')[0] as FakeElement).onClick as () => void)();
      });
      const form = container.byClass('st-form');
      if (form === null) throw new Error('the form did not open');
      const names = [...form.walk()]
        .filter((e) => e.localName === 'input')
        .map((e) => e.getAttribute('aria-label'));
      expect(names).toEqual(['Current password', 'New password', 'Confirm new password']);
      await act(async () => {
        (reactProps(form).onSubmit as (event: { preventDefault: () => void }) => void)({
          preventDefault: () => undefined,
        });
      });
      const alert = [...container.walk()].find((e) => e.getAttribute('role') === 'alert');
      expect(alert?.textContent).toBe(SETTINGS_COPY.passwordMissing);
    } finally {
      act(() => root.unmount());
      dom.uninstall();
    }
  });
});

// ─── Training: your belt ──────────────────────────────────────────────────────

describe('Belt: the first row of Training', () => {
  const training = (): string => section(renderSettings(), 'Training');
  const options = (html: string): (string | undefined)[] =>
    [...html.matchAll(/<option value="([^"]*)"[^>]*>([^<]+)<\/option>/g)].map((m) => m[2]);
  const picked = (html: string): string | undefined =>
    /<option value="[^"]*" selected="">([^<]+)<\/option>/.exec(html)?.[1];
  const NAMES = ['White', 'Blue', 'Purple', 'Brown', 'Black'];

  it('says what it changes, above the weekly target', () => {
    data.belt = 'blue';
    const html = training();
    expect(html.indexOf('>Belt</div>')).toBeGreaterThan(-1);
    expect(html.indexOf('>Belt</div>')).toBeLessThan(html.indexOf('>Weekly target</div>'));
    expect(text(html)).toContain(SETTINGS_COPY.beltHint);
  });

  it('while it loads: its room is held, out of sight, and no belt that could be the wrong one', () => {
    data.belt = undefined;
    const html = training();
    expect(html).toContain('>Belt</div>');
    expect(html).not.toContain('data-belt');
    // The same control, so nothing under the row moves when the belt lands.
    expect(html).toMatch(
      /st-beltpick--loading"><span class="st-belt"[^>]*><\/span><span class="k-inselect"/,
    );
    expect(SETTINGS_CSS).toMatch(/\.st-beltpick--loading \{\s*visibility: hidden;\s*\}/);
    data.belt = null;
    expect(training()).not.toContain('st-beltpick--loading');
  });

  it('the list is as wide as its longest name, so the row is as tall whatever the belt', () => {
    expect(SETTINGS_CSS).toMatch(
      /\.st-beltpick \.k-inselect__native \{\s*field-sizing: fixed;\s*\}/,
    );
  });

  it('never picked: "Not set", then the five belts; drawn white, as Today draws it', () => {
    data.belt = null;
    const html = training();
    expect(options(html)).toEqual(['Not set', ...NAMES]);
    expect(picked(html)).toBe('Not set');
    expect(html).toContain('<span class="st-belt" data-belt="white" aria-hidden="true"></span>');
  });

  it('picked: its name and its colour, and no way to "Not set"', () => {
    for (const [i, belt] of PROFILE_BELTS.entries()) {
      data.belt = belt;
      const html = training();
      expect(options(html)).toEqual(NAMES);
      expect(picked(html)).toBe(NAMES[i]);
      expect(html).toContain(`data-belt="${belt}"`);
      expect(html).toMatch(/<select class="k-inselect__native" aria-label="Belt"/);
    }
  });

  it('live: a pick shows at once and writes that one input; stored, the other device’s next pick shows', async () => {
    fakeEngine({ state: 'idle', pending: 0, deadLettered: 0 });
    data.belt = 'blue';
    let settle = { resolve: (): void => undefined, reject: (): void => undefined };
    data.setOffmatEntries.mockImplementation(
      () =>
        new Promise<number>((resolve, reject) => {
          settle = { resolve: () => resolve(1), reject: () => reject(new Error('disk full')) };
        }),
    );
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    /** The live query's next word: Settings renders again on it. */
    const stored = (belt: ProfileBelt): Promise<void> => {
      data.belt = belt;
      return act(async () => {
        root.render(
          <MemoryRouter initialEntries={['/settings']}>
            <SettingsScreen />
          </MemoryRouter>,
        );
      });
    };
    const dom = installFakeDom();
    const { createRoot } = await import('react-dom/client');
    const container = dom.document.createElement('div');
    const root = createRoot(container as unknown as Element);
    const drawn = (): string | null | undefined =>
      [...container.walk()]
        .find((e) => e.getAttribute('class') === 'st-belt')
        ?.getAttribute('data-belt');
    const pick = async (value: string): Promise<void> => {
      const select = [...container.walk()].find((e) => e.localName === 'select');
      if (select === undefined) throw new Error('no select');
      await act(async () => {
        (reactProps(select).onChange as (e: unknown) => void)({ target: { value } });
      });
    };
    try {
      await stored('blue');
      expect(drawn()).toBe('blue');
      await pick('purple');
      expect(drawn()).toBe('purple');
      expect(data.setOffmatEntries.mock.calls).toEqual([
        [[{ scope: 'profile', key: 'belt', value: 'purple' }]],
      ]);
      // Written, then echoed: the pick is spent, and the store has the last word again.
      await act(async () => {
        settle.resolve();
        await Promise.resolve();
      });
      await stored('purple');
      expect(drawn()).toBe('purple');
      await stored('black');
      expect(drawn()).toBe('black');
      expect(data.toast).not.toHaveBeenCalled();
      // A write that fails: said, and the stored belt is back.
      await pick('white');
      expect(drawn()).toBe('white');
      await act(async () => {
        settle.reject();
        await Promise.resolve();
      });
      expect(drawn()).toBe('black');
      expect(data.toast.mock.calls).toEqual([['Not saved. Try again.', { kind: 'error' }]]);
      expect(warn).toHaveBeenCalledTimes(1);
    } finally {
      act(() => root.unmount());
      dom.uninstall();
      warn.mockRestore();
    }
  });

  it('live: "Not set" writes nothing', async () => {
    fakeEngine({ state: 'idle', pending: 0, deadLettered: 0 });
    data.belt = null;
    const dom = installFakeDom();
    const { createRoot } = await import('react-dom/client');
    const container = dom.document.createElement('div');
    const root = createRoot(container as unknown as Element);
    try {
      await act(async () => {
        root.render(
          <MemoryRouter initialEntries={['/settings']}>
            <SettingsScreen />
          </MemoryRouter>,
        );
      });
      const select = [...container.walk()].find((e) => e.localName === 'select');
      const unset = [...container.walk()].find((e) => e.textContent === 'Not set');
      if (select === undefined || unset === undefined) throw new Error('no "Not set"');
      await act(async () => {
        (reactProps(select).onChange as (e: unknown) => void)({
          target: { value: reactProps(unset).value },
        });
      });
      expect(data.setOffmatEntries).not.toHaveBeenCalled();
    } finally {
      act(() => root.unmount());
      dom.uninstall();
    }
  });
});

// ─── Training (S-9) ───────────────────────────────────────────────────────────

describe('the weekly-target stepper keeps its contract (S-9)', () => {
  it('ListRow "Weekly target", no chevron: k-iconbtn Minus · strong.k-num · k-iconbtn Plus', () => {
    const training = section(renderSettings(), 'Training');
    expect(training).toMatch(/^[\s\S]*?<div class="k-row">[\s\S]*Weekly target/);
    expect(training).toMatch(
      /<button type="button" class="k-iconbtn" aria-label="Fewer days">[\s\S]*?lucide-minus[\s\S]*?<strong class="k-num" aria-live="polite">5<\/strong><button type="button" class="k-iconbtn" aria-label="More days">[\s\S]*?lucide-plus/,
    );
    expect(training).not.toContain('k-row__chevron');
  });

  it('live: a tap moves it by a day, from 1 to 7, and is felt (2026-12-29)', async () => {
    fakeEngine({ state: 'idle', pending: 0, deadLettered: 0 });
    const dom = installFakeDom();
    const vibrate = vi.fn(() => true);
    vi.stubGlobal('navigator', { vibrate });
    const { createRoot } = await import('react-dom/client');
    const container = dom.document.createElement('div');
    const root = createRoot(container as unknown as Element);
    const tap = async (name: string): Promise<void> => {
      const el = [...container.walk()].find((e) => e.getAttribute('aria-label') === name);
      if (el === undefined) throw new Error(`no "${name}"`);
      await act(async () => (reactProps(el).onClick as () => void)());
    };
    try {
      await act(async () => {
        root.render(
          <MemoryRouter initialEntries={['/settings']}>
            <SettingsScreen />
          </MemoryRouter>,
        );
      });
      const days: number[] = [];
      for (const name of ['More days', 'More days', 'Fewer days']) {
        await tap(name);
        days.push(weeklyTarget.get());
      }
      expect(days).toEqual([6, WEEKLY_TARGET_MAX, 6]);
      expect(vibrate.mock.calls).toEqual(Array.from({ length: 3 }, () => [HAPTIC_PATTERNS.tick]));
      const atEnd = (name: string): string | null =>
        [...container.walk()]
          .find((e) => e.getAttribute('aria-label') === name)
          ?.getAttribute('aria-disabled') ?? null;
      expect(atEnd('Fewer days')).toBeNull();
      for (let i = 0; i < 5; i += 1) await tap('Fewer days');
      expect(weeklyTarget.get()).toBe(WEEKLY_TARGET_MIN);
      // At its end it says so and does nothing, but stays there to be left: a
      // `disabled` button dropped the focus of whoever was pressing it.
      expect(atEnd('Fewer days')).toBe('true');
      const felt = vibrate.mock.calls.length;
      await tap('Fewer days');
      expect(weeklyTarget.get()).toBe(WEEKLY_TARGET_MIN);
      expect(vibrate).toHaveBeenCalledTimes(felt);
      expect(atEnd('More days')).toBeNull();
    } finally {
      act(() => root.unmount());
      dom.uninstall();
      vi.unstubAllGlobals();
      weeklyTarget.set(DEFAULT_WEEKLY_TARGET);
    }
  });
});

// ─── Settings ConfirmButton + fuse (S-10, P5-T7) ─────────────────────────────

describe('Settings ConfirmButton: the 5-second two-step confirm and its fuse (S-10, P5-T7)', () => {
  it("every confirm is the kit ConfirmButton, drawing the kit's fuse (S-10; kit-wide since 2026-10-09)", () => {
    expect(CONFIRM_ARM_MS).toBe(5000);
    // Log out, reload from the server, and "Discard failed changes".
    expect(SCREEN_FILES.reduce((n, src) => n + count(src, /<ConfirmButton\b/g), 0)).toBe(3);
    // The fuse (its CSS pinned in tests/kit-primitives.test.tsx) is the
    // kit's: no Settings frame or fuse of its own any more.
    for (const src of SCREEN_FILES) expect(src).not.toMatch(/frame=|armedFuse|st-armed/);
    expect(SETTINGS_CSS).not.toMatch(/st-armed|st-fuse/);
  });

  it('live: a tap arms, CONFIRM_ARM_MS later it disarms by itself; a second tap inside the window fires once', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    const bootstrap = vi.fn(async () => undefined);
    fakeEngine({ state: 'idle', pending: 0, deadLettered: 0 }, bootstrap);
    const dom = installFakeDom();
    const { createRoot } = await import('react-dom/client');
    const container = dom.document.createElement('div');
    const root = createRoot(container as unknown as Element);
    try {
      await act(async () => {
        root.render(
          <MemoryRouter initialEntries={['/settings']}>
            <SettingsScreen />
          </MemoryRouter>,
        );
      });
      const button = (label: string): FakeElement => {
        const el = [...container.walk()].find(
          (e) => e.localName === 'button' && e.textContent === label,
        );
        if (el === undefined) throw new Error(`no button "${label}"`);
        return el;
      };
      const click = (el: FakeElement): void => {
        act(() => {
          (reactProps(el).onClick as () => void)();
        });
      };
      const wrapper = (el: FakeElement): string =>
        (el.parentNode as FakeElement | null)?.getAttribute('class') ?? '';

      click(button('Reload from the server'));
      expect(wrapper(button('Tap again to reload'))).toBe('k-fuse k-fuse--block k-fuse--on');
      act(() => {
        vi.advanceTimersByTime(CONFIRM_ARM_MS - 1);
      });
      expect(wrapper(button('Tap again to reload'))).toBe('k-fuse k-fuse--block k-fuse--on');
      act(() => {
        vi.advanceTimersByTime(1);
      });
      expect(wrapper(button('Reload from the server'))).toBe('k-fuse k-fuse--block');
      expect(bootstrap).not.toHaveBeenCalled();

      click(button('Reload from the server'));
      await act(async () => {
        (reactProps(button('Tap again to reload')).onClick as () => void)();
      });
      expect(bootstrap).toHaveBeenCalledTimes(1);
      expect(wrapper(button('Reload from the server'))).toBe('k-fuse k-fuse--block');
    } finally {
      act(() => root.unmount());
      dom.uninstall();
    }
  });

  it('live: the reload shows it is working until it has landed, and takes no other tap (2026-12-29)', async () => {
    let land = (): void => undefined;
    fakeEngine(
      { state: 'idle', pending: 0, deadLettered: 0 },
      () => new Promise<void>((resolve) => (land = resolve)),
    );
    const dom = installFakeDom();
    const { createRoot } = await import('react-dom/client');
    const container = dom.document.createElement('div');
    const root = createRoot(container as unknown as Element);
    const button = (label: string): FakeElement => {
      const el = [...container.walk()].find(
        (e) => e.localName === 'button' && e.textContent === label,
      );
      if (el === undefined) throw new Error(`no button "${label}"`);
      return el;
    };
    const tap = (label: string): Promise<void> =>
      act(async () => (reactProps(button(label)).onClick as () => void)());
    try {
      await act(async () => {
        root.render(
          <MemoryRouter initialEntries={['/settings']}>
            <SettingsScreen />
          </MemoryRouter>,
        );
      });
      await tap('Reload from the server');
      await tap('Tap again to reload');
      const busy = button('Reload from the server');
      expect(busy.byClass('k-spinner__disc')).not.toBeNull();
      expect(busy.getAttribute('aria-busy')).toBe('true');
      expect(busy.getAttribute('aria-disabled')).toBe('true');
      await act(async () => land());
      const done = button('Reload from the server');
      expect(done.byClass('k-spinner__disc')).toBeNull();
      expect(done.hasAttribute('aria-disabled')).toBe(false);
      expect(data.toast.mock.calls.at(-1)?.[1]).toEqual({ kind: 'success' });
    } finally {
      act(() => root.unmount());
      dom.uninstall();
    }
  });
});

// ─── Live: text size, the haptics gate, the Hardest-5 link ────────────────────

describe('Settings live (fake DOM)', () => {
  async function mount(ui: ReactElement) {
    const dom = installFakeDom();
    const { createRoot } = await import('react-dom/client');
    const container = dom.document.createElement('div');
    const root = createRoot(container as unknown as Element);
    await act(async () => {
      root.render(ui);
    });
    const find = (pred: (el: FakeElement) => boolean, what: string): FakeElement => {
      const el = [...container.walk()].find(pred);
      if (el === undefined) throw new Error(`no ${what}`);
      return el;
    };
    const click = (el: FakeElement): void => {
      act(() => {
        (reactProps(el).onClick as () => void)();
      });
    };
    const cleanup = (): void => {
      act(() => root.unmount());
      dom.uninstall();
    };
    return { dom, container, find, click, cleanup };
  }

  const settings = (
    <MemoryRouter initialEntries={['/settings']}>
      <SettingsScreen />
    </MemoryRouter>
  );

  it('picking a text size sets <html data-text-size>; M removes it (S-2)', async () => {
    fakeEngine({ state: 'idle', pending: 0, deadLettered: 0 });
    const { dom, find, click, cleanup } = await mount(settings);
    try {
      const option = (label: string): FakeElement =>
        find(
          (e) =>
            e.getAttribute('role') === 'radio' &&
            e.textContent === label &&
            (e.parentNode as FakeElement).getAttribute('aria-label') === 'Text size',
          `text size ${label}`,
        );
      click(option('XL'));
      expect(dom.document.documentElement.dataset.textSize).toBe('xl');
      expect(option('XL').getAttribute('aria-checked')).toBe('true');
      expect(getTextSize()).toBe('xl');
      click(option('S'));
      expect(dom.document.documentElement.dataset.textSize).toBe('sm');
      click(option('M'));
      expect('textSize' in dom.document.documentElement.dataset).toBe(false);
      expect(getTextSize()).toBe('md');
    } finally {
      cleanup();
    }
  });

  it('haptics off ⇒ no control vibrates; switching on confirms with exactly one tick (S-3)', async () => {
    const vibrate = vi.fn<(pattern: number | number[]) => boolean>(() => true);
    stubNavigator(vibrate);
    fakeEngine({ state: 'idle', pending: 0, deadLettered: 0 });
    const { find, click, cleanup } = await mount(settings);
    try {
      const byLabel = (label: string): FakeElement =>
        find((e) => e.getAttribute('aria-label') === label, label);
      const radio = (label: string): FakeElement =>
        find((e) => e.getAttribute('role') === 'radio' && e.textContent === label, label);

      expect(byLabel('Haptics').getAttribute('aria-checked')).toBe('true');
      // Off: the switch's own tick is the last vibration.
      click(byLabel('Haptics'));
      expect(byLabel('Haptics').getAttribute('aria-checked')).toBe('false');
      expect(vibrate).toHaveBeenCalledTimes(1);
      vibrate.mockClear();
      // Every other control still calls haptic('tick'); the gate swallows it.
      click(radio('L'));
      click(radio('XL'));
      click(byLabel('Reduce motion'));
      click(byLabel('AI assistance'));
      expect(vibrate).not.toHaveBeenCalled();
      // On: exactly one confirming tick (the switch's own fired while still off).
      click(byLabel('Haptics'));
      expect(byLabel('Haptics').getAttribute('aria-checked')).toBe('true');
      expect(vibrate).toHaveBeenCalledTimes(1);
    } finally {
      cleanup();
    }
  });

  it('a Hardest-5 row opens techniquePath(id) — the id is encoded, never hand-built (S-7)', async () => {
    data.inputs = INPUTS;
    fakeEngine({ state: 'idle', pending: 0, deadLettered: 0 });
    function Where() {
      const location = useLocation();
      return <p className="where">{location.pathname}</p>;
    }
    const { container, find, click, cleanup } = await mount(
      <MemoryRouter initialEntries={['/settings']}>
        <Routes>
          <Route path="/settings" element={<SettingsScreen />} />
          <Route path="/technique/*" element={<Where />} />
        </Routes>
      </MemoryRouter>,
    );
    try {
      click(
        find(
          (e) => e.localName === 'button' && e.textContent.startsWith('X/Y Sweep'),
          'X/Y Sweep row',
        ),
      );
      expect(container.byClass('where')?.textContent).toBe(techniquePath('x/y sweep'));
      expect(techniquePath('x/y sweep')).toBe('/technique/x%2Fy%20sweep');
    } finally {
      cleanup();
    }
  });
});

// ─── SM-5 + the file gates (§5, §6.0) ─────────────────────────────────────────

// ─── One filled button per screen body (plan §3.1, owner decision O4) ────────

describe('Settings fills no button (O4: at most one per body)', () => {
  // Nothing on Settings "needs you now": every action is secondary, and the
  // destructive ones are danger (armed is always danger) — never an accent fill.
  it('loading, with stats, and with a blocked reload: zero filled buttons in the body', () => {
    const loading = body(renderSettings());
    expect(loading).not.toBe('');
    expect(count(loading, ACCENT_FILLS)).toBe(0);
    data.inputs = INPUTS;
    expect(count(body(renderSettings()), ACCENT_FILLS)).toBe(0);
    const blocked = body(renderWith({ state: 'idle', pending: 2, deadLettered: 1 }));
    expect(blocked).toContain('Reload from the server');
    expect(count(blocked, ACCENT_FILLS)).toBe(0);
  });
});

describe('Settings file gates', () => {
  it('SM-5: exactly one button named /Download backup/', () => {
    const html = renderSettings();
    const names = [...html.matchAll(/<button[^>]*>([\s\S]*?)<\/button>/g)].map((m) =>
      text(m[1] ?? ''),
    );
    expect(names.filter((n) => /Download backup/.test(n))).toEqual(['Download backup (.zip)']);
  });

  it('zero inline styles, no CSSProperties, no raw k-card / k-section-label strings', () => {
    for (const file of listDir(join(ROOT, SETTINGS_DIR))) {
      expect(read(`${SETTINGS_DIR}/${file}`), file).not.toContain('CSSProperties');
    }
    for (const src of SCREEN_FILES) {
      expect(count(src, /\bstyle=/g)).toBe(0);
      expect(src).not.toContain('className="k-card');
      expect(src).not.toContain('className="k-section-label');
      expect(src).toContain("import './settings.css';");
    }
  });

  it('zero legacy token aliases in the Settings files and settings.css (§6.0)', () => {
    const ALIAS =
      /var\(--(?:text|muted|faint|surface-2|surface-3|success|warn|accent-soft|success-soft|warn-soft|danger-soft|gold|srs-[a-z]+|type-[a-z-]+|space-\d+|radius-(?:sm|md|lg|full)|fs-(?:xs|sm|md|lg|xl)|dur-med|spring|shadow-[123]|fab-glow|touch-target|tabbar-height)\)/g;
    for (const src of [...SCREEN_FILES, SETTINGS_CSS]) expect(src.match(ALIAS) ?? []).toEqual([]);
  });

  it('back is useSmartBack("/"), the Hardest-5 link is techniquePath (B-1, S-7)', () => {
    const src = code(SETTINGS_TSX, 'SettingsScreen.tsx');
    expect(src).toContain("useSmartBack('/')");
    expect(src).toContain('back={{ onBack: back }}');
    expect(code(STATS_TSX, 'StatsSection.tsx')).toContain('navigate(techniquePath(id))');
    for (const file of SCREEN_FILES) {
      expect(file).not.toContain('navigate(-1)');
      expect(file).not.toContain('encodeURIComponent');
      expect(file).not.toContain("'/technique/");
    }
  });

  it("settings.css: every :hover under (hover: hover), no animation of its own (the fuse is the kit's)", () => {
    const css = code(SETTINGS_CSS, 'settings.css');
    const outsideHover = css.replace(/@media \(hover: hover\) \{[\s\S]*?\n\}/g, '');
    expect(outsideHover).not.toContain(':hover');
    const animated = [...css.matchAll(/^\s*([^{}\n]+?) \{[^}]*\banimation: ([a-z-]+) /gm)];
    // Its one animation, the armed fuse, is the kit's now (tokens.css
    // `k-fuse`, both switches pinned in tests/kit-primitives.test.tsx): a new
    // one here must bring both switches too.
    expect(animated.map((m) => m[2])).toEqual([]);
    for (const m of animated) {
      const selector = (m[1] ?? '').trim();
      const esc = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      expect(css, selector).toMatch(
        new RegExp(
          `@media \\(prefers-reduced-motion: reduce\\) \\{\\s*${esc} \\{\\s*animation: none;`,
        ),
      );
      expect(css, selector).toMatch(
        new RegExp(`:root\\[data-reduced-motion\\] ${esc} \\{\\s*animation: none;`),
      );
    }
  });

  it('XL never clips Settings text: rows wrap, a wrapping button label balances (S-2)', () => {
    expect(SETTINGS_CSS).toMatch(
      /\.st-body \.k-row__primary,\s*\.st-body \.k-row__secondary \{[^}]*white-space: normal;[^}]*text-overflow: clip;/,
    );
    expect(SETTINGS_CSS).toMatch(/\.st-body \.k-btn \{[^}]*text-wrap: balance;/);
    expect(renderSettings()).toContain('<div class="st-body">');
  });

  it('settings.css reads only custom properties tokens.css declares', () => {
    const declared = new Set([...TOKENS_CSS.matchAll(/(--[a-z0-9-]+)\s*:/g)].map((m) => m[1]));
    const used = [...SETTINGS_CSS.matchAll(/var\((--[a-z0-9-]+)/g)].map((m) => m[1]);
    expect(used.length).toBeGreaterThan(0);
    expect(used.filter((name) => !declared.has(name))).toEqual([]);
  });
});

// ─── About: the build stamp (which build this device runs) ───────────────────

describe('About: the build this device runs', () => {
  it('the stamp reaches the bundle: a git short sha (vite.config.ts define), never "unknown" in the repo', () => {
    expect(BUILD.sha).toMatch(/^[0-9a-f]{7,}(-dirty)?$/);
    expect(BUILD.committedAt).not.toBeNull();
    expect(Number.isNaN(Date.parse(BUILD.committedAt ?? ''))).toBe(false);
  });

  it('the last section: "Build", the commit date on this clock, the sha as an uncapitalised id', () => {
    const html = renderSettings();
    const labels = [...html.matchAll(/<h2 class="k-section-label[^"]*">([^<]+)<\/h2>/g)].map(
      (m) => m[1],
    );
    expect(labels.at(-1)).toBe('About');
    const about = section(html, 'About');
    expect(about).toContain('Build');
    expect(about).toContain(`<span class="st-build">${BUILD.sha}</span>`);
    expect(about).toContain(`Committed ${buildDateLabel(BUILD.committedAt) ?? ''}`);
    // A sha is an id: as git prints it, in mono.
    expect(SETTINGS_CSS).not.toContain('text-transform');
    expect(SETTINGS_CSS).toMatch(/\.st-build \{[^}]*font-family: var\(--font-mono\);/);
  });

  it('buildDateLabel: day, short month, year and time; null without a usable date', () => {
    const label = buildDateLabel('2026-09-29T19:37:00Z') ?? '';
    expect(label).toMatch(/29 Sept? 2026/);
    expect(label).toMatch(/\d{2}:\d{2}/);
    expect(buildDateLabel(null)).toBeNull();
    expect(buildDateLabel('not a date')).toBeNull();
  });
});
