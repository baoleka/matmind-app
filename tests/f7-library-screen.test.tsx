/**
 * The Library screen (SPEC §7 Library): the list, a position's page, the
 * search in the list's place. Plain node:
 * `renderToStaticMarkup` inside `<MemoryRouter>`, no Dexie, no DOM. The live
 * queries are pinned through thin module wraps (the f4-today-screen pattern)
 * and `useWideLayout` is pinned per case, so the narrow and the two-pane
 * layouts both render. Source scans cover what markup cannot show: the
 * inline-style purge, the alias purge and the route swap.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { act, StrictMode, useEffect, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  BrowserRouter,
  MemoryRouter,
  Route,
  Routes,
  useLocation,
  useNavigate,
  useNavigationType,
  type NavigateFunction,
} from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PositionListEntry, TechniqueDetail } from '../src/app/db/repo';
import type { PositionDetail, TechniqueListEntry } from '../src/app/screens/library/libraryData';
import type { SearchRows } from '../src/app/search/searchModel';
import { LibraryResults } from '../src/app/screens/library/LibraryResults';
import LibraryScreen from '../src/app/screens/library/LibraryScreen';
import { libraryPositionPath } from '../src/app/nav';
import {
  JUMP_FROM,
  LibraryPositionView,
  REFERENCE_ROW_LABEL,
} from '../src/app/screens/library/LibraryPositionView';
import { CancelButton } from '../src/app/screens/library/EditorSheet';
import { EDITOR_COPY, REVIEW_CARD_HINT } from '../src/app/screens/library/editorCopy';
import { editorDrafts } from '../src/app/screens/library/editorDraft';
import { lastSort } from '../src/app/screens/library/librarySort';
import { RemoveVideoButton } from '../src/app/screens/library/VideoManager';
import { BACK_TO_LIBRARY } from '../src/app/screens/library/useLibraryNav';
import { CONFIRM_ARM_MS } from '../src/app/ui/kit/ConfirmButton';
import { ListRow } from '../src/app/ui/kit/ListRow';
import { REFERENCE_TYPE } from '../src/shared/reviewCard';
import type { PositionRow, TechniqueRow } from '../src/shared/types';
import { installFakeBrowser } from './helpers/fakeBrowser';
import { installFakeDom, reactProps, type FakeElement } from './helpers/fakeDom';
import { code } from './helpers/staticImports';
import { listDir } from './helpers/walk';
import { TYPEAHEAD_ATTR } from '../src/app/ui/kit/typeahead';

const data = vi.hoisted(() => ({
  list: undefined as PositionListEntry[] | undefined,
  /** Notes waiting in the Inbox; undefined = not counted yet. */
  waiting: 0 as number | undefined,
  /** The deck as the search reads it. */
  rows: undefined as SearchRows | undefined,
  detail: undefined as PositionDetail | null | undefined,
  detailIds: [] as string[],
  /** The technique editor's row (`?edit=<id>`); null = not found. */
  technique: null as TechniqueDetail | null,
  wide: false,
}));

// The screens read the shared wall clock (its due-ness, max review run 1):
// a fixed instant here, the fake DOM having no timers.
vi.mock('../src/app/ui/useWallClock', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/app/ui/useWallClock')>()),
  useWallClock: () => new Date('2026-10-20T12:00:00.000Z'),
}));

vi.mock('../src/app/db/repo', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/app/db/repo')>();
  return {
    ...actual,
    usePositionList: () => data.list,
    useOpenInboxCount: () => data.waiting,
    useMedia: () => [],
    useConcepts: () => [],
    useTechnique: () => data.technique,
  };
});

vi.mock('../src/app/screens/library/libraryData', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/app/screens/library/libraryData')>();
  return {
    ...actual,
    usePositionDetail: (id: string) => {
      data.detailIds.push(id);
      return data.detail;
    },
    usePositionOptions: () => (data.list ?? []).map((entry) => entry.position),
    useAllContentIds: () => new Set<string>(),
    // The editor's same-name check (SPEC §3) reads the live rows.
    useLiveTechniqueRows: () => (data.technique !== null ? [data.technique.technique] : []),
  };
});

vi.mock('../src/app/search/searchData', () => ({ useSearchRows: () => data.rows }));

// A closed editor goes at once here: how its sheet leaves is tests/editor-exit.test.tsx's.
vi.mock('motion/react', async (importOriginal) => ({
  ...(await importOriginal<typeof import('motion/react')>()),
  AnimatePresence: ({ children }: { children?: ReactNode }) => <>{children}</>,
}));

// The position editor is a stub here: it only has to show that it opened and
// hand back its onClose.
vi.mock('../src/app/screens/library/PositionEditor', () => ({
  PositionEditor: ({ onClose }: { onClose: () => void }) => (
    <button type="button" aria-label="Close position editor" onClick={onClose}>
      stub
    </button>
  ),
}));

vi.mock('../src/app/ui/hooks/useMediaQuery', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/app/ui/hooks/useMediaQuery')>();
  return { ...actual, useWideLayout: () => data.wide };
});

afterEach(() => {
  data.list = undefined;
  data.waiting = 0;
  data.rows = undefined;
  data.detail = undefined;
  data.detailIds = [];
  data.technique = null;
  data.wide = false;
  // What a test left unsaved is kept in the module here: not the next one's.
  editorDrafts.set([]);
  lastSort.set('default');
});

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel: string): string => readFileSync(join(ROOT, rel), 'utf8');
const LIB_DIR = 'src/app/screens/library';
const LIB_FILES = listDir(join(ROOT, LIB_DIR)).map((file) => `${LIB_DIR}/${file}`);
const count = (text: string, re: RegExp): number => text.match(re)?.length ?? 0;

/** plan §3.1 / owner decision O4: filled-accent elements in a rendered body. */
const ACCENT_FILLS = /\bk-fab\b|\bk-btn--primary\b|data-primary/g;
/** The screen body: `<main class="k-screen…">…</main>` (a modal editor sheet renders after it). */
const body = (html: string): string =>
  /<main class="k-screen[^"]*">[\s\S]*<\/main>/.exec(html)?.[0] ?? '';
/** The filled-accent buttons' labels, in order. */
const fills = (html: string): string[] =>
  [
    ...html.matchAll(/<button[^>]*class="[^"]*\bk-btn--primary\b[^"]*"[^>]*>([\s\S]*?)<\/button>/g),
  ].map((m) => (m[1] ?? '').replace(/<[^>]+>/g, ''));

const T0 = '2026-07-09T13:08:38.299Z';

function position(id: string, over: Partial<PositionRow> = {}): PositionRow {
  return {
    id,
    name: id,
    kind: 'position',
    type: 'guard',
    notes_md: '',
    sort_order: 0,
    created_at: T0,
    updated_at: T0,
    deleted_at: null,
    ...over,
  };
}

function technique(id: string, over: Partial<TechniqueRow> = {}): TechniqueRow {
  return {
    id,
    position_id: 'standing',
    name: id,
    type: null,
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
    ...over,
  };
}

const LIST: PositionListEntry[] = [
  {
    position: position('standing', { name: 'Standing', type: 'top', sort_order: 0 }),
    techniqueCount: 4,
    dueCount: 2,
    marks: [
      { level: 3, due: false },
      { level: 1, due: false },
      { level: 2, due: true },
      { level: 0, due: true },
    ],
  },
  {
    position: position('closed_guard', { name: 'Closed Guard', sort_order: 1 }),
    techniqueCount: 1,
    dueCount: 1,
    marks: [{ level: 2, due: true }],
  },
  {
    position: position('entry_/_x', { name: 'Entry / X', sort_order: 2 }),
    techniqueCount: 2,
    dueCount: 0,
    marks: [
      { level: 2, due: false },
      { level: 0, due: false },
    ],
  },
  {
    position: position('escapes', { name: 'Escapes', kind: 'thematic', type: null, sort_order: 3 }),
    techniqueCount: 2,
    dueCount: 0,
    marks: [],
  },
];

const DETAIL: PositionDetail = {
  position: position('standing', {
    name: 'Standing',
    type: 'top',
    notes_md: 'Win the grips first.',
  }),
  entries: [
    {
      technique: technique('single_leg', {
        name: 'Single Leg',
        type: 'takedown',
        priority: 1,
        trigger: 'they square up',
      }),
      status: 'learning',
      level: 1,
    },
    {
      technique: technique('snap_down', { name: 'Snap Down', gi_only: 1 }),
      status: 'new',
      level: 0,
    },
  ],
};

function render(url: string, state?: unknown): string {
  return renderToStaticMarkup(
    <MemoryRouter initialEntries={[state === undefined ? url : { pathname: url, state }]}>
      <Routes>
        <Route path="/library" element={<LibraryScreen />} />
        <Route path="/library/:positionId" element={<LibraryScreen />} />
      </Routes>
    </MemoryRouter>,
  );
}

function renderAt(url: string, el: ReactElement): string {
  return renderToStaticMarkup(<MemoryRouter initialEntries={[url]}>{el}</MemoryRouter>);
}

/** The tappable position rows (buttons; no nested button inside one). */
function positionRows(html: string): string[] {
  return [
    ...html.matchAll(
      /<button type="button" class="k-row k-row--tappable[^"]*"[^>]*>[\s\S]*?<\/button>/g,
    ),
  ].map((m) => m[0]);
}

/** The positions' own rows: the tools at the end are rows too. */
const listRows = (html: string): string[] =>
  positionRows(html.slice(0, html.indexOf('>Tools</h2>')));

/** The techniques' rows: two controls each, the pencil last. */
const techniqueRows = (html: string): string[] =>
  html.match(
    /<div class="k-row k-row--split">[\s\S]*?<span class="k-row__action">[\s\S]*?<\/span><\/div>/g,
  ) ?? [];

// ─── The list ────────────────────────────────────────────────────────────────

const FIELD = 'Search techniques, positions, concepts and rules';
const text = (html: string): string => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

describe('LibraryScreen list', () => {
  it('SSR while loading: the header and a spinner, no search yet', () => {
    const html = render('/library');
    expect(html).toContain('<h1 class="k-pagehead__title">Library</h1>');
    expect(html).toContain('k-spinner');
    expect(html).not.toContain('type="search"');
  });

  it('one search field, named for all it finds, over everything else', () => {
    data.list = LIST;
    const html = render('/library');
    expect(count(html, /<input[^>]*type="search"/g)).toBe(1);
    const input = /<input[^>]*type="search"[^>]*>/.exec(html)?.[0] ?? '';
    expect(input).toContain('class="k-input k-search__input"');
    expect(input).toContain(`aria-label="${FIELD}"`);
    expect(input).toContain('placeholder="Search"');
    expect(input).toContain('value=""');
    // The box `/` looks for (App.tsx): the page's own search, not the sheet.
    expect(html).toContain('<div role="search" data-page-search="">');
    const order = ['k-pagehead', 'k-search__input', 'k-linkcards', 'k-section-label'];
    const at = order.map((name) => html.indexOf(name));
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    // The editor's own field is "Technique name": no other name holds it.
    expect(html.toLowerCase()).not.toContain('technique name');
  });

  it('the list has its own field, so its header has no magnifier; a position’s page has one', () => {
    const magnifier = '<button type="button" class="k-iconbtn" aria-label="Search" title="Search">';
    for (const wide of [false, true]) {
      data.wide = wide;
      data.list = LIST;
      expect(render('/library'), `wide ${wide}`).not.toContain(magnifier);
    }
    data.wide = false;
    expect(render('/library/standing')).toContain(magnifier);
  });

  it('the Inbox and the rules come first, as links, each with what is there', () => {
    data.list = LIST;
    const hint = (waiting: number | undefined): string => {
      data.waiting = waiting;
      const html = render('/library');
      expect(html).toContain('<nav class="k-linkcards" aria-label="Also in the Library">');
      expect(html.indexOf('k-linkcards')).toBeLessThan(html.indexOf('>Positions</h2>'));
      const [inbox = '', rules = ''] = html.match(/<a class="k-linkcard"[\s\S]*?<\/a>/g) ?? [];
      expect(inbox).toContain('href="/inbox"');
      expect(inbox).toContain('<span class="k-linkcard__title">Inbox</span>');
      expect(rules).toContain('href="/rules"');
      expect(rules).toContain('<span class="k-linkcard__title">Rules</span>');
      expect(rules).toContain('<span class="k-linkcard__hint">Is it legal?</span>');
      return /<span class="k-linkcard__hint">([^<]*)</.exec(inbox)?.[1] ?? 'no line';
    };
    expect(hint(0)).toBe('Nothing to file');
    expect(hint(1)).toBe('1 note to file');
    expect(hint(12)).toBe('12 notes to file');
    // Not counted yet: the line keeps its place, so nothing under it moves.
    expect(hint(undefined)).toBe('\u00a0');
  });

  it('the order is one quiet choice, at the end of the first section’s line', () => {
    data.list = LIST;
    const html = render('/library');
    expect(html).toMatch(
      /<div class="lb-head"><h2 class="k-section-label">Positions<\/h2><span class="k-inselect"><select class="k-inselect__native" aria-label="Order">/,
    );
    expect(count(html, /<select /g)).toBe(1);
    const options = [...html.matchAll(/<option value="([^"]*)"([^>]*)>([^<]*)</g)];
    expect(options.map((m) => [m[1], m[3]])).toEqual([
      ['default', 'Your order'],
      ['name', 'A–Z'],
      ['due', 'Most due'],
      ['recent', 'Recently edited'],
    ]);
    expect(options.filter((m) => m[2]?.includes('selected')).map((m) => m[1])).toEqual(['default']);
    const sorted = render('/library?sort=name');
    expect(sorted).toMatch(/<option value="name" selected="">/);
    // A–Z: Closed Guard, Entry / X, Standing (positions); Escapes (thematic).
    const names = listRows(sorted).map((row) => /k-row__primary">([^<]*)</.exec(row)?.[1]);
    expect(names).toEqual(['Closed Guard', 'Entry / X', 'Standing', 'Escapes']);
  });

  it('a row: the name, how many techniques, how well its cards are known, how many are due', () => {
    data.list = LIST;
    const rows = listRows(render('/library'));
    expect(rows).toHaveLength(4);
    const [standing = '', closed = '', entry = '', escapes = ''] = rows;
    expect(standing).toContain('<div class="k-row__primary">Standing</div>');
    expect(standing).toContain('<div class="k-row__secondary">4 techniques</div>');
    // The marks say it in words to a screen reader; "2 due" repeats it for the eye.
    expect(standing).toMatch(/class="k-marks[^"]*" role="img" aria-label="[^"]*2 due[^"]*"/);
    expect(count(standing, /class="k-stop[ "]/g)).toBe(4);
    expect(standing).toContain('<span class="lb-row__due" aria-hidden="true">2 due</span>');
    expect(closed).toContain('<span class="lb-row__due" aria-hidden="true">1 due</span>');
    // Nothing due says nothing; a position without a card has nothing at its end.
    expect(entry).toContain('k-marks');
    expect(entry).not.toContain('lb-row__due');
    expect(escapes).not.toContain('lb-row__end');
    // The name leads: no disc in front of it, no pill beside it.
    for (const row of rows) expect(row).not.toMatch(/k-catav|k-badge/);
  });

  it('a long deck is sampled, never cut: at most eight stops, the due ones among them', () => {
    data.list = [
      {
        position: position('p', { name: 'Single Leg X' }),
        techniqueCount: 40,
        dueCount: 1,
        marks: [
          ...Array.from({ length: 39 }, () => ({ level: 1 as const, due: false })),
          { level: 2 as const, due: true },
        ],
      },
    ];
    const [row = ''] = listRows(render('/library'));
    expect(count(row, /class="k-stop[ "]/g)).toBe(8);
    expect(row).toContain('>1 due<');
    expect(row).not.toMatch(/\+\d/);
  });

  it('positions, then thematic notes: a section each, named, its names wrapping', () => {
    data.list = LIST;
    const html = render('/library');
    expect(html).toMatch(
      /<section aria-label="Positions">[\s\S]*<section aria-label="Thematic notes">/,
    );
    expect(html).toContain('<h2 class="k-section-label">Thematic notes</h2>');
    expect(count(html, /class="k-card k-card--flush k-list--wrap"/g)).toBe(2);
    expect(html).not.toContain('style="padding');
    data.list = LIST.slice(0, 3);
    expect(render('/library')).not.toContain('Thematic notes');
    // No thematic note above it: the choice still sits on the first section there is.
    data.list = LIST.slice(3);
    expect(render('/library')).toMatch(/Thematic notes<\/h2><span class="k-inselect">/);
  });

  it('a position’s techniques wrap too, in both layouts', () => {
    data.list = LIST;
    data.detail = DETAIL;
    for (const wide of [false, true]) {
      data.wide = wide;
      expect(render('/library/standing'), `wide ${wide}`).toContain(
        'class="k-card k-card--flush lb-techlist k-list--virtual k-list--wrap"',
      );
    }
  });

  it('the deck’s tools: one card at the very end of the list, a row each', () => {
    data.list = LIST;
    const html = render('/library');
    const at = html.indexOf('>Tools</h2>');
    expect(at).toBeGreaterThan(html.indexOf('Thematic notes</h2>'));
    const card = html.slice(at);
    expect(positionRows(card).map((row) => text(row).trim())).toEqual([
      'Find duplicates Merge cards that say the same thing',
      'Check formatting Make every card read as steps',
    ]);
    // Nothing after them, and no filled button asks for them.
    expect(card).not.toContain('<section');
    expect(card).not.toMatch(ACCENT_FILLS);
  });

  it('with words in the field, what they find takes the list’s place — places and tools too', () => {
    data.list = LIST;
    const html = render('/library?q=leg');
    const input = /<input[^>]*type="search"[^>]*>/.exec(html)?.[0] ?? '';
    expect(input).toContain('value="leg"');
    const results = /aria-controls="([^"]+)"/.exec(input)?.[1];
    expect(results).toBeDefined();
    expect(html).toContain(`id="${results ?? ''}"`);
    // Its rows send a typed letter on into the field: a type-ahead list (no shortcut, no grade).
    expect(html).toMatch(new RegExp(`<div[^>]*id="${results ?? ''}"[^>]*${TYPEAHEAD_ATTR}=""`));
    for (const gone of ['k-linkcards', 'k-inselect', '>Tools<', '>Positions<']) {
      expect(html, gone).not.toContain(gone);
    }
    // Only spaces is no question.
    expect(render('/library?q=%20%20')).toContain('k-linkcards');
  });

  it('an empty library: what to do, no search, and the two places still there', () => {
    data.list = [];
    const html = render('/library');
    expect(html).toContain('<h2 class="k-empty__title">Your library is empty</h2>');
    expect(html).toContain('lucide-library');
    expect(html).not.toContain('type="search"');
    expect(html).toContain('href="/inbox"');
    expect(html).toContain('href="/rules"');
    // Words for the person using it, never for who deploys it.
    expect(html).not.toMatch(/npm|migrate/);
  });
});

// ─── The search in the list's place ──────────────────────────────────────────

/** The same deck as the search reads it. */
const ROWS: SearchRows = {
  positions: LIST.map((entry) => entry.position),
  techniques: [
    technique('single_leg', { name: 'Single Leg', type: 'takedown', cue: 'Ear to the chest' }),
    technique('snap_down', { name: 'Snap Down' }),
  ],
  concepts: [],
  links: [],
};

describe('LibraryResults: the app’s one search, here', () => {
  const results = (query: string, currentId: string | null = null): string =>
    renderAt(
      '/library',
      <LibraryResults query={query} currentId={currentId} onOpenPosition={() => undefined} />,
    );

  it('a technique is a row of its own, found by its name, its cue or its position', () => {
    data.rows = ROWS;
    const names = positionRows(results('single leg')).map((row) => text(row).trim());
    expect(names[0]).toBe('Single Leg Standing · Takedown');
    // What the rules say about it comes with it, as from any other screen.
    expect(names.slice(1).join()).toContain('Single leg with your head outside');
    expect(text(results('ear to'))).toContain('Single Leg');
    const byPosition = positionRows(results('standing')).map((row) => text(row).trim());
    expect(byPosition[0]).toContain('Standing');
    expect(byPosition.some((row) => row.includes('Snap Down'))).toBe(true);
  });

  it('says how many to a screen reader; nothing found says so with the words', () => {
    data.rows = ROWS;
    expect(results('snap')).toContain('<p class="k-visually-hidden" role="status">1 result</p>');
    const none = results('zzz top');
    expect(none).toContain('Nothing for “zzz top”');
    expect(none).toContain('No results');
  });

  it('the position open beside the list is the current row', () => {
    data.rows = ROWS;
    const open = positionRows(results('standing', 'standing'));
    expect(open.filter((row) => row.includes('aria-current="page"'))).toHaveLength(1);
    expect(open.find((row) => row.includes('aria-current'))).toContain('>Standing<');
    expect(results('standing')).not.toContain('aria-current');
  });

  it('while the deck loads: a spinner that says so', () => {
    expect(results('leg')).toContain(
      '<div class="k-spinner" role="status" aria-label="Loading your deck">',
    );
  });
});

// ─── A position (R-4..R-8, D-3) ────────────────────────────────────────────────

describe('LibraryScreen on /library/:positionId', () => {
  it('narrow: the position page alone, with a back control (the list is hidden, not unmounted)', () => {
    data.list = LIST;
    data.detail = DETAIL;
    const html = render('/library/standing?q=leg&sort=due');
    expect(html).toContain('<h1 class="k-pagehead__title">Standing</h1>');
    // R-8: a Link back to the list, its ?q= / ?sort= kept (no list entry flag here).
    expect(html).toContain(
      '<a class="k-iconbtn k-pagehead__back" aria-label="Back to library" href="/library?q=leg&amp;sort=due"',
    );
    // A hidden <Activity> renders nothing on the server: the list is not in the page.
    expect(html).not.toContain('type="search"');
    expect(html).not.toContain('k-screen--wide');
  });

  it('narrow, opened from the list: the back control goes back through history', () => {
    data.list = LIST;
    data.detail = DETAIL;
    const html = render('/library/standing', { libraryList: true });
    expect(html).toContain(
      '<button type="button" class="k-iconbtn k-pagehead__back" aria-label="Back to library">',
    );
  });

  it('R-8: the loading and not-found states keep the back control', () => {
    data.detail = undefined;
    const loading = render('/library/standing');
    expect(loading).toContain('<h1 class="k-pagehead__title">Library</h1>');
    expect(loading).toContain('k-pagehead__back');
    expect(loading).toContain('k-spinner');
    data.detail = null;
    const missing = render('/library/standing');
    expect(missing).toContain('k-pagehead__back');
    expect(missing).toContain('Position not found');
    // Its address is its id, and a new name does not change that: only a deletion ends here.
    expect(missing).toContain('It may have been deleted on another device.');
  });

  it('the position editors render from the screen, in both layouts, only for a live position', () => {
    data.list = LIST;
    data.detail = DETAIL;
    for (const wide of [false, true]) {
      data.wide = wide;
      const editpos = render('/library/standing?editpos=1');
      expect(count(editpos, /aria-label="Close position editor"/g), `wide ${wide}`).toBe(1);
      const create = render('/library/standing?new=1');
      expect(count(create, /aria-label="Technique name"/g), `wide ${wide}`).toBe(1);
      // An id the list does not hold (deleted, unknown): its page says so, no editor opens.
      data.detail = null;
      expect(render('/library/ghost?editpos=1')).not.toContain('Close position editor');
      expect(render('/library/ghost?new=1')).not.toContain('Technique name');
      data.detail = DETAIL;
    }
    // The view only opens them: rendered alone, it hosts no editor.
    const alone = renderAt(
      '/library/standing?editpos=1&new=1',
      <LibraryPositionView positionId="standing" />,
    );
    expect(alone).toContain('aria-label="Edit position"');
    expect(alone).not.toContain('Close position editor');
    expect(alone).not.toContain('Technique name');
  });

  it('deep link: the router decodes the id once, and the screen queries it as is', () => {
    data.detail = null;
    render('/library/entry_%2F_x');
    expect(data.detailIds).toContain('entry_/_x');
    render('/library/100%25_pass');
    expect(data.detailIds).toContain('100%_pass');
    // A second decode turned '%30' into '0': another id (max review run 5, nav.ts:10).
    render(libraryPositionPath('kesa_70%30_pressure'));
    expect(data.detailIds).toContain('kesa_70%30_pressure');
    expect(data.detailIds).not.toContain('kesa_700_pressure');
  });

  it('R-4/R-5/R-6: one kit row per technique — two sibling buttons, avatar, flush virtual list', () => {
    data.detail = DETAIL;
    const html = render('/library/standing');
    expect(html).toContain('class="k-card k-card--flush lb-techlist k-list--virtual k-list--wrap"');
    const rows = techniqueRows(html);
    expect(rows).toHaveLength(2);
    for (const row of rows) {
      expect(count(row, /<button /g)).toBe(2);
      expect(row).toMatch(
        /^<div class="k-row k-row--split"><button type="button" class="k-row__main">/,
      );
      expect(row).toContain(
        '<span class="k-row__action"><button type="button" class="k-iconbtn" aria-label="Edit ',
      );
      expect(row).toContain('k-catav k-catav--36');
      expect(row).not.toContain('style="padding');
    }
    const [single, snap] = rows;
    // The category is named for screen readers; an untyped technique is a
    // `transition`, as on its graph node and its header chip.
    expect(single).toContain('role="img" aria-label="takedown"');
    expect(snap).toContain('role="img" aria-label="transition"');
    expect(snap).toContain('data-tone="transition"');
    expect(html).not.toContain('data-tone="other"');
    // The A-game star goes with the name's last word; under it, when to do it.
    expect(single).toMatch(
      /k-row__primary">Single <span class="k-starred">Leg<svg[^>]*aria-label="A-game"/,
    );
    expect(single).toContain('<div class="k-row__secondary">When they square up</div>');
    expect(snap).toContain('<div class="k-row__primary">Snap Down · gi</div>');
    expect(snap).not.toContain('k-row__secondary');
    expect(html).toContain(
      '<h2 class="k-section-label">Techniques · <span class="k-num">2</span></h2>',
    );
  });

  it('a row’s line and its end: B-game in words before the When, "due" in words under its stop', () => {
    const row = (
      over: Partial<TechniqueRow>,
      status: TechniqueListEntry['status'] = 'learning',
    ) => {
      data.detail = {
        ...DETAIL,
        entries: [
          { technique: technique('t', { name: 'Tripod Pass', ...over }), status, level: 2 },
        ],
      };
      return techniqueRows(render('/library/standing'))[0];
    };
    const line = (html: string | undefined): string | undefined =>
      /<div class="k-row__secondary">([^<]*)</.exec(html ?? '')?.[1];
    expect(line(row({ priority: 2, trigger: 'When he frames' }))).toBe('B-game · When he frames');
    expect(line(row({ priority: 2 }))).toBe('B-game');
    expect(line(row({ trigger: 'He frames' }))).toBe('When he frames');
    // A blank trigger is no trigger, as in Review.
    expect(line(row({ trigger: '   ' }))).toBeUndefined();
    const due = row({}, 'due') ?? '';
    expect(due).toContain('role="img" aria-label="Mastery: due"');
    expect(due).toContain('data-level="2"');
    expect(due).toContain('<span class="lb-row__due" aria-hidden="true">due</span>');
    expect(row({})).not.toContain('lb-row__due');
  });

  it('techniques first, then the notes, then the videos: each a heading under the title', () => {
    data.list = LIST;
    data.detail = DETAIL;
    for (const wide of [false, true]) {
      data.wide = wide;
      const html = render('/library/standing');
      const tag = wide ? 'h3' : 'h2';
      const headings = [
        ...html.matchAll(new RegExp(`<${tag} class="k-section-label">([\\s\\S]*?)</${tag}>`, 'g')),
      ].map((m) => text(m[1] ?? '').trim());
      expect(headings, `wide ${wide}`).toEqual(['Techniques · 2', 'Notes', 'Videos']);
      expect(html, `wide ${wide}`).toContain('aria-label="Video link"');
    }
  });

  it('no notes: no empty Notes section', () => {
    data.detail = { ...DETAIL, position: { ...DETAIL.position, notes_md: '  \n ' } };
    const html = render('/library/standing');
    expect(html).not.toContain('>Notes<');
    expect(html).toContain('>Videos</h2>');
  });

  it('long notes show their start, then all of them on request; short ones have no button', () => {
    data.detail = DETAIL;
    expect(render('/library/standing')).not.toContain('Show all notes');
    const long = Array.from({ length: 12 }, (_, i) => `- line ${i}`).join('\n');
    data.detail = { ...DETAIL, position: { ...DETAIL.position, notes_md: long } };
    const html = render('/library/standing');
    expect(html).toContain('>Show all notes</button>');
    // The cut is for the eye: every line is in the page.
    expect(html).toContain('line 11');
  });

  it('over a long list, the way straight down to the notes and the videos', () => {
    const many = (n: number): PositionDetail => ({
      ...DETAIL,
      entries: Array.from({ length: n }, (_, i) => ({
        technique: technique(`t${i}`, { name: `Pass ${i}` }),
        status: 'new' as const,
        level: 0 as const,
      })),
    });
    const jump = (html: string): string | undefined =>
      /<button type="button" class="k-link"><span class="k-link__text">([^<]*)</.exec(html)?.[1];
    data.detail = many(JUMP_FROM);
    expect(jump(render('/library/standing'))).toBeUndefined();
    data.detail = many(JUMP_FROM + 1);
    const html = render('/library/standing');
    expect(jump(html)).toBe('Notes and videos');
    expect(html).toContain('class="lb-after" tabindex="-1" aria-label="Notes and videos"');
    const bare = many(JUMP_FROM + 1);
    data.detail = { ...bare, position: { ...bare.position, notes_md: '' } };
    expect(jump(render('/library/standing'))).toBe('Videos');
  });

  it('wide (≥ 840px): list + detail in one wide screen, the open row current, no back control', () => {
    data.wide = true;
    data.list = LIST;
    data.detail = DETAIL;
    const html = render('/library/standing');
    expect(html).toContain('<main class="k-screen k-screen--wide">');
    expect(html).toMatch(
      /<div class="lb-split"><section class="lb-split__list" aria-label="Browse">/,
    );
    expect(html).toContain('<section class="lb-split__detail" aria-label="Position">');
    // Every region of the page has its own name (axe: landmark-unique). The
    // column held the name of its first section, "Positions".
    const regions = [...html.matchAll(/<section [^>]*aria-label="([^"]+)"/g)].map((m) => m[1]);
    expect(regions).toContain('Positions');
    expect(new Set(regions).size).toBe(regions.length);
    expect(count(html, /type="search"/g)).toBe(1);
    const current = positionRows(html).filter((row) => row.includes('aria-current="page"'));
    expect(current).toHaveLength(1);
    expect(current[0]).toContain('class="k-row k-row--tappable k-row--current"');
    expect(current[0]).toContain('>Standing<');
    // The pane: an h2 header, no back control, the page's only h1 is "Library".
    expect(html).toMatch(/<h2 id="[^"]+" class="lb-pane__title">Standing<\/h2>/);
    expect(html).not.toContain('k-pagehead__back');
    expect(count(html, /<h1 /g)).toBe(1);
    // A5: the header's "New position" sits right above the pane's "New
    // technique" — the same + glyph, so each carries its words on screen.
    const labelled = (words: string): string =>
      new RegExp(
        `<button type="button" class="k-btn k-btn--secondary">(<svg[^>]*>[\\s\\S]*?</svg>)${words}</button>`,
      ).exec(html)?.[1] ?? '';
    const [position, technique] = [labelled('New position'), labelled('New technique')];
    expect(position).toContain('lucide-plus');
    expect(technique).toContain('lucide-plus');
    expect(position).toContain('aria-hidden="true"');
    expect(html.indexOf('New position')).toBeLessThan(html.indexOf('New technique'));
    // Their accessible names are their visible words, so no aria-label repeats them.
    expect(html).not.toContain('aria-label="New position"');
    expect(html).not.toContain('aria-label="New technique"');
    // The pencil beside them stays an icon button of its own glyph.
    expect(html).toContain('aria-label="Edit position"');
  });

  it('A5 round 1: the pane head wraps, so the labelled actions never squeeze the name mid-word', () => {
    // Beside the ~180px "New technique" a 840–874px pane left the title
    // ~112px and `overflow-wrap: anywhere` split "Competition & Progression".
    // The heading's basis is its one-line (max-content) width: the actions
    // stay beside a name that fits next to them and drop under it otherwise,
    // at the right edge. Chromium pins the geometry at 840–874 (smoke:
    // "desktop 840–874: the Library pane head keeps every position name whole").
    const css = code(read(`${LIB_DIR}/library.css`), `${LIB_DIR}/library.css`);
    const rule = (selector: string): string =>
      new RegExp(`\\n${selector.replace(/[.]/g, '\\.')} \\{([^}]*)\\}`).exec(css)?.[1] ?? '';
    const head = rule('.lb-pane__head');
    expect(head).toContain('display: flex;');
    expect(head).toContain('flex-wrap: wrap;');
    const heading = rule('.lb-pane__heading');
    expect(heading).toContain('flex: 1 1 auto;');
    expect(heading).toContain('min-width: 0;');
    const actions = rule('.lb-pane__actions');
    expect(actions).toContain('flex: none;');
    expect(actions).toContain('margin-left: auto;');
    // The name still breaks anywhere as a last resort (a word wider than the pane).
    expect(rule('.lb-pane__title')).toContain('overflow-wrap: anywhere;');
    expect(read('scripts/smoke.mjs')).toContain(
      "step('desktop 840–874: the Library pane head keeps every position name whole'",
    );
  });

  it('the line between the panes is the split’s own, as tall as the taller one (2026-12-29)', () => {
    // As the detail's border it stopped at 651 px of 844 beside a short position.
    const css = code(read(`${LIB_DIR}/library.css`), `${LIB_DIR}/library.css`);
    expect(css).toMatch(
      /\.lb-split::after \{\s*content: '';\s*position: absolute;\s*inset-block: 0;\s*left: calc\(var\(--pane-list-w\) \+ var\(--sp-5\)\);\s*width: 1px;\s*background: var\(--border\);\s*\}/,
    );
    expect(css).toMatch(/\.lb-split \{\s*position: relative;/);
    expect(/\.lb-split__detail \{([^}]*)\}/.exec(css)?.[1]).not.toContain('border');
  });

  it('a stop stands in one column with or without its "due" (2026-12-29)', () => {
    // The word is 23.7 px wide and the stop 18: each was centred on its own width.
    const css = code(read(`${LIB_DIR}/library.css`), `${LIB_DIR}/library.css`);
    expect(css).toMatch(/\.lb-techlist \.lb-row__end \{[^}]*min-width: 1\.5rem;/);
  });

  it('narrow (< 840px): one + at a time, so both stay icon buttons named by aria-label', () => {
    data.list = LIST;
    const list = render('/library');
    expect(list).toMatch(
      /<button type="button" class="k-iconbtn" aria-label="New position" title="New position">/,
    );
    expect(list).not.toContain('New technique');
    data.detail = DETAIL;
    const position = render('/library/standing');
    expect(position).toMatch(
      /<button type="button" class="k-iconbtn" aria-label="New technique" title="New technique">/,
    );
    expect(position).not.toMatch(/>New (?:position|technique)</);
  });

  it('wide, nothing open: the detail pane invites a pick', () => {
    data.wide = true;
    data.list = LIST;
    const html = render('/library');
    expect(html).toContain('<h2 class="k-empty__title">Pick a position</h2>');
    expect(html).not.toContain('aria-current');
  });
});

// ─── One filled button per screen body (plan §3.1, owner decision O4) ────────

describe('at most one filled button in the Library body (O4)', () => {
  const EMPTY_POSITION: PositionDetail = { ...DETAIL, entries: [] };

  it('the list, a search miss and an open position hold no fill, in both layouts', () => {
    for (const wide of [false, true]) {
      data.wide = wide;
      data.list = LIST;
      data.detail = DETAIL;
      for (const url of ['/library', '/library?q=zzz%20top', '/library/standing']) {
        const html = body(render(url));
        expect(html, `wide ${wide} ${url}`).not.toBe('');
        expect(count(html, ACCENT_FILLS), `wide ${wide} ${url}`).toBe(0);
      }
    }
  });

  it('an empty library fills only "New position"; an empty position only "Add technique"', () => {
    for (const wide of [false, true]) {
      data.wide = wide;
      data.list = [];
      const empty = body(render('/library'));
      expect(count(empty, ACCENT_FILLS), `wide ${wide}`).toBe(1);
      expect(fills(empty), `wide ${wide}`).toEqual(['New position']);
      data.list = LIST;
      data.detail = EMPTY_POSITION;
      const position = body(render('/library/standing'));
      expect(count(position, ACCENT_FILLS), `wide ${wide}`).toBe(1);
      expect(fills(position), `wide ${wide}`).toEqual(['Add technique']);
    }
  });

  it('the modal editor sheet is its own surface: its Save is its one fill, the body keeps one', () => {
    data.list = LIST;
    data.detail = EMPTY_POSITION;
    const html = render('/library/standing?new=1');
    const screenBody = body(html);
    expect(fills(screenBody)).toEqual(['Add technique']);
    const sheet = html.slice(html.indexOf(screenBody) + screenBody.length);
    expect(sheet).toContain('aria-label="Technique name"');
    expect(count(sheet, ACCENT_FILLS)).toBe(1);
  });
});

describe('LibraryPositionView variants', () => {
  it('screen renders the back control; pane does not', () => {
    data.detail = DETAIL;
    const screen = renderAt(
      '/library/standing',
      <LibraryPositionView
        positionId="standing"
        back={{ to: '/library', label: 'Back to library' }}
      />,
    );
    expect(screen).toContain('k-pagehead__back');
    expect(screen).toContain('<main class="k-screen">');
    const pane = renderAt(
      '/library/standing',
      <LibraryPositionView positionId="standing" variant="pane" />,
    );
    expect(pane).not.toContain('k-pagehead__back');
    expect(pane).not.toContain('<main');
    expect(pane).toContain('<section class="lb-pane"');
  });
});

describe('ListRow secondaryAction (R-4) — the kit markup this screen relies on', () => {
  it('with an action: div.k-row--split > button.k-row__main + span.k-row__action, two buttons', () => {
    const html = renderToStaticMarkup(
      <ListRow
        primary="Knee Cut"
        onClick={() => undefined}
        secondaryAction={
          <button type="button" className="k-iconbtn" aria-label="Edit Knee Cut">
            ✎
          </button>
        }
      />,
    );
    expect(html).toMatch(
      /^<div class="k-row k-row--split"><button type="button" class="k-row__main">/,
    );
    expect(html).toContain('<span class="k-row__action"><button type="button" class="k-iconbtn"');
    expect(count(html, /<button /g)).toBe(2);
  });

  it('without one: the unchanged button.k-row.k-row--tappable', () => {
    const html = renderToStaticMarkup(<ListRow primary="Mount" onClick={() => undefined} />);
    expect(html).toMatch(
      /^<button type="button" class="k-row k-row--tappable"><div class="k-row__body">/,
    );
  });
});

// ─── Live: what each control writes to history (L-2, L-3, L-6, OQ-9) ──────────

interface Seen {
  url: string;
  nav: string;
  state: unknown;
}

describe('LibraryScreen live (fake DOM): URL state and history', () => {
  it('typing REPLACES ?q=, the order PUSHES ?sort=, a result PUSHES its page', async () => {
    data.list = LIST;
    data.rows = ROWS;
    data.detail = null; // an open position renders its not-found state (no Dexie here)
    const dom = installFakeDom();
    installFakeBrowser(['/library']);
    const { createRoot } = await import('react-dom/client');
    const container = dom.document.createElement('div');
    const root = createRoot(container as unknown as Element);
    const seen: Seen[] = [];
    const probe: { navigate: NavigateFunction | null } = { navigate: null };
    function Probe() {
      const location = useLocation();
      const nav = useNavigationType();
      const navigate = useNavigate();
      useEffect(() => {
        probe.navigate = navigate;
      }, [navigate]);
      useEffect(() => {
        seen.push({ url: location.pathname + location.search, nav, state: location.state });
      }, [location, nav]);
      return null;
    }
    try {
      await act(async () => {
        root.render(
          <BrowserRouter>
            <Routes>
              <Route path="/library" element={<LibraryScreen />} />
              <Route path="/library/:positionId" element={<LibraryScreen />} />
              <Route path="/technique/:id" element={<p>technique</p>} />
            </Routes>
            <Probe />
          </BrowserRouter>,
        );
      });
      const els = (): FakeElement[] => [...container.walk()];
      const search = (): FakeElement => {
        const el = els().find(
          (e) => e.localName === 'input' && (e as unknown as { type?: unknown }).type === 'search',
        );
        if (el === undefined) throw new Error('no search input');
        return el;
      };
      const valueOf = (el: FakeElement): unknown => (el as unknown as { value?: unknown }).value;
      const call = (el: FakeElement, name: string, event: unknown = {}): void => {
        const fn = reactProps(el)[name];
        if (typeof fn !== 'function') throw new Error(`no ${name} on <${el.localName}>`);
        act(() => {
          (fn as (event: unknown) => void)(event);
        });
      };
      const last = (): Seen => seen[seen.length - 1] ?? { url: '', nav: '', state: null };

      // L-2: every keystroke replaces the entry (typing never stacks history).
      call(search(), 'onChange', { target: { value: 'l' } });
      call(search(), 'onChange', { target: { value: 'leg' } });
      expect(last()).toMatchObject({ url: '/library?q=leg', nav: 'REPLACE' });
      expect(valueOf(search())).toBe('leg');
      expect(seen.filter((s) => s.nav === 'PUSH')).toHaveLength(0);

      // Words in the field: what they find stands where the list was.
      const select = (): FakeElement | undefined => els().find((e) => e.localName === 'select');
      expect(select()).toBeUndefined();
      call(search(), 'onChange', { target: { value: '' } });
      expect(last()).toMatchObject({ url: '/library', nav: 'REPLACE' });

      // OQ-9: an order is a deliberate change — pushed, yours by its name too:
      // an address without one shows the last picked (tests/way-back.test.tsx).
      const order = (value: string): void => {
        const el = select();
        if (el === undefined) throw new Error('no order');
        call(el, 'onChange', { target: { value } });
      };
      order('name');
      expect(last()).toMatchObject({ url: '/library?sort=name', nav: 'PUSH' });
      order('default');
      expect(last()).toMatchObject({ url: '/library?sort=default', nav: 'PUSH' });
      order('due');
      expect(last()).toMatchObject({ url: '/library?sort=due', nav: 'PUSH' });

      // A position found opens as it does from the list: pushed, the list's ?q= / ?sort=
      // riding along, marked as the list's.
      await act(async () => {
        await import('../src/app/screens/library/LibraryResults');
      });
      call(search(), 'onChange', { target: { value: 'stand' } });
      await act(async () => {
        await Promise.resolve();
      });
      const row = (starts: string): FakeElement => {
        const el = els().find(
          (e) =>
            (e.getAttribute('class') ?? '').startsWith('k-row k-row--tappable') &&
            e.textContent.startsWith(starts),
        );
        if (el === undefined) throw new Error(`no ${starts} row in: ${container.textContent}`);
        return el;
      };
      call(row('Standing'), 'onClick');
      expect(last()).toMatchObject({
        url: '/library/standing?q=stand&sort=due',
        nav: 'PUSH',
        state: { libraryList: true },
      });
      // The list is hidden, not unmounted: the same input element, its draft intact.
      const input = search();
      expect(valueOf(input)).toBe('stand');
      // Its back control is history (the list opened it).
      const back = els().find((e) => e.getAttribute('aria-label') === 'Back to library');
      expect(back?.localName).toBe('button');
      if (back === undefined) throw new Error('no back control');
      call(back, 'onClick');
      await act(async () => {
        await Promise.resolve();
      });
      expect(last()).toMatchObject({ url: '/library?sort=due&q=stand', nav: 'POP' });
      expect(search()).toBe(input);

      // A technique opens from here in one tap, and Back finds the words again.
      call(search(), 'onChange', { target: { value: 'single' } });
      await act(async () => {
        await Promise.resolve();
      });
      await act(async () => {
        (reactProps(row('Single Leg'))['onClick'] as () => void)();
        await Promise.resolve();
      });
      expect(last()).toMatchObject({ url: '/technique/single_leg', nav: 'PUSH' });
      await act(async () => {
        await probe.navigate?.(-1);
      });
      expect(valueOf(search())).toBe('single');

      // L-6: a ?q= this input did not write (a link, Back / Forward) is adopted.
      await act(async () => {
        await probe.navigate?.('/library?q=mount');
      });
      expect(valueOf(search())).toBe('mount');
      await act(async () => {
        await probe.navigate?.(-1);
      });
      expect(valueOf(search())).toBe('single');

      // Editors: opening pushes a marked entry; closing pops it (no duplicate entry left).
      const plus = els().find((e) => e.getAttribute('aria-label') === 'New position');
      if (plus === undefined) throw new Error('no New position');
      call(plus, 'onClick');
      expect(last()).toMatchObject({
        url: '/library?sort=due&q=single&new=position',
        nav: 'PUSH',
        state: { libraryEditor: true },
      });
      const close = els().find((e) => e.getAttribute('aria-label') === 'Close position editor');
      if (close === undefined) throw new Error('the editor did not open');
      const replaces = seen.filter((x) => x.nav === 'REPLACE').length;
      // A double tap reaches the same handler twice before the pop lands: one pop only.
      const onClose = reactProps(close)['onClick'] as () => void;
      act(() => {
        onClose();
        onClose();
      });
      await act(async () => {
        await Promise.resolve();
      });
      expect(last()).toMatchObject({ url: '/library?sort=due&q=single', nav: 'POP' });
      expect(seen.filter((x) => x.nav === 'REPLACE')).toHaveLength(replaces);
      expect(els().some((e) => e.getAttribute('aria-label') === 'Close position editor')).toBe(
        false,
      );
    } finally {
      await act(async () => {
        root.unmount();
      });
      dom.uninstall();
    }
  });
});

describe('LibraryScreen live (fake DOM): history guards and the layout switch', () => {
  /** A live LibraryScreen in the fake DOM, with a probe on the router. */
  async function mountLibrary(url: string) {
    const dom = installFakeDom();
    installFakeBrowser([url]);
    const { createRoot } = await import('react-dom/client');
    const container = dom.document.createElement('div');
    const root = createRoot(container as unknown as Element);
    const seen: (Seen & { key: string })[] = [];
    const probe: { navigate: NavigateFunction | null } = { navigate: null };
    function Probe() {
      const location = useLocation();
      const nav = useNavigationType();
      const navigate = useNavigate();
      useEffect(() => {
        probe.navigate = navigate;
      }, [navigate]);
      useEffect(() => {
        seen.push({
          url: location.pathname + location.search,
          nav,
          state: location.state,
          key: location.key,
        });
      }, [location, nav]);
      return null;
    }
    // A fresh element tree per render, so a re-render reaches LibraryScreen
    // (the same element object would bail out); the router keeps its history.
    const tree = () => (
      <BrowserRouter>
        <Routes>
          <Route path="/library" element={<LibraryScreen />} />
          <Route path="/library/:positionId" element={<LibraryScreen />} />
        </Routes>
        <Probe />
      </BrowserRouter>
    );
    await act(async () => {
      root.render(tree());
    });
    const byLabel = (label: string): FakeElement | undefined =>
      [...container.walk()].find((e) => e.getAttribute('aria-label') === label);
    const tap = async (label: string, times = 1): Promise<void> => {
      const el = byLabel(label);
      if (el === undefined) throw new Error(`no ${label}`);
      const onClick = reactProps(el)['onClick'] as () => void;
      act(() => {
        for (let i = 0; i < times; i += 1) onClick();
      });
      await act(async () => {
        await Promise.resolve();
      });
    };
    const go = async (delta: number): Promise<void> => {
      await act(async () => {
        await probe.navigate?.(delta);
      });
    };
    const last = () => seen[seen.length - 1] ?? { url: '', nav: '', state: null, key: '' };
    const rerender = async (): Promise<void> => {
      await act(async () => {
        root.render(tree());
      });
    };
    const unmount = async (): Promise<void> => {
      await act(async () => {
        root.unmount();
      });
      dom.uninstall();
    };
    return { container, seen, byLabel, tap, go, last, rerender, unmount };
  }

  it('a guarded close / back runs again when Forward returns to the same entry (same key)', async () => {
    data.list = LIST;
    data.detail = null; // the page's not-found state: its back control is all this needs
    const lib = await mountLibrary('/library');
    try {
      // useListBack: list → position → header back → Forward → header back again.
      const row = [...lib.container.walk()].find(
        (e) =>
          (e.getAttribute('class') ?? '').startsWith('k-row k-row--tappable') &&
          e.textContent.includes('Standing'),
      );
      if (row === undefined) throw new Error('no Standing row');
      act(() => {
        (reactProps(row)['onClick'] as () => void)();
      });
      const opened = lib.last();
      expect(opened).toMatchObject({ url: '/library/standing', nav: 'PUSH' });
      await lib.tap(BACK_TO_LIBRARY, 2); // a double tap: one step back only
      expect(lib.last()).toMatchObject({ url: '/library', nav: 'POP' });
      await lib.go(1);
      expect(lib.last()).toMatchObject({ url: '/library/standing', nav: 'POP', key: opened.key });
      await lib.tap(BACK_TO_LIBRARY);
      expect(lib.last()).toMatchObject({ url: '/library', nav: 'POP' });

      // useEditorParams: open → close → Forward (the editor again) → close again.
      await lib.tap('New position');
      const editing = lib.last();
      expect(editing).toMatchObject({ url: '/library?new=position', nav: 'PUSH' });
      await lib.tap('Close position editor', 2);
      expect(lib.last()).toMatchObject({ url: '/library', nav: 'POP' });
      expect(lib.byLabel('Close position editor')).toBeUndefined();
      await lib.go(1);
      expect(lib.last()).toMatchObject({ url: '/library?new=position', key: editing.key });
      await lib.tap('Close position editor', 2);
      expect(lib.last()).toMatchObject({ url: '/library', nav: 'POP' });
      expect(lib.byLabel('Close position editor')).toBeUndefined();
      // Never past the list: each visit stepped back exactly once (after the initial load).
      expect(lib.seen.slice(1).filter((x) => x.url === '/library' && x.nav === 'POP')).toHaveLength(
        4,
      );
    } finally {
      await lib.unmount();
    }
  });

  it('an open position editor survives crossing 840px both ways — the same element, not a remount', async () => {
    data.list = LIST;
    data.detail = DETAIL;
    const lib = await mountLibrary('/library/standing?editpos=1');
    try {
      const editor = lib.byLabel('Close position editor');
      expect(editor).toBeDefined();
      expect(lib.container.byClass('lb-split__detail')).toBeNull();
      data.wide = true; // a rotation to landscape, an unfold, a window resize
      await lib.rerender();
      expect(lib.container.byClass('lb-split__detail')).not.toBeNull();
      expect(lib.byLabel('Close position editor')).toBe(editor);
      data.wide = false;
      await lib.rerender();
      expect(lib.container.byClass('lb-split__detail')).toBeNull();
      expect(lib.byLabel('Close position editor')).toBe(editor);
    } finally {
      await lib.unmount();
    }
  });
});

describe('LibraryScreen live (fake DOM): the two-pane detail keeps its scroll per entry (D-4)', () => {
  it('Back returns the pane to where it was left — across a remount, a clamp and StrictMode', async () => {
    data.wide = true;
    data.list = LIST;
    data.detail = null; // the pane's not-found state (no Dexie here); the layout below is faked
    const dom = installFakeDom();
    // The layout the fake DOM lacks: every element is a 700px viewport onto
    // `layout.height` px of content, and its scrollTop clamps like a browser's.
    const layout = { height: 2000 };
    const VIEWPORT = 700;
    const createElement = dom.document.createElement.bind(dom.document);
    dom.document.createElement = (tag: string): FakeElement => {
      const el = createElement(tag);
      let top = 0;
      const clamp = (y: number): number => Math.max(0, Math.min(y, layout.height - VIEWPORT));
      Object.defineProperties(el, {
        clientHeight: { get: () => VIEWPORT },
        scrollHeight: { get: () => layout.height },
        scrollTop: {
          get: () => top,
          set: (y: number) => {
            top = clamp(y);
          },
        },
        scrollTo: {
          value: (options: { top: number }) => {
            top = clamp(options.top);
          },
        },
      });
      return el;
    };
    // Frames run only when the test says so.
    const g = globalThis as Record<string, unknown>;
    const savedFrames = [g['requestAnimationFrame'], g['cancelAnimationFrame']] as const;
    const frames = new Map<number, (time: number) => void>();
    let nextFrame = 0;
    g['requestAnimationFrame'] = (callback: (time: number) => void): number => {
      nextFrame += 1;
      frames.set(nextFrame, callback);
      return nextFrame;
    };
    g['cancelAnimationFrame'] = (id: number): void => {
      frames.delete(id);
    };
    const runFrame = (): void => {
      const due = [...frames.values()];
      frames.clear();
      act(() => {
        for (const callback of due) callback(performance.now());
      });
    };

    const { createRoot } = await import('react-dom/client');
    const container = dom.document.createElement('div');
    const root = createRoot(container as unknown as Element);
    const probe: { navigate: NavigateFunction | null } = { navigate: null };
    function Probe() {
      const navigate = useNavigate();
      useEffect(() => {
        probe.navigate = navigate;
      }, [navigate]);
      return null;
    }
    const go = async (to: string | number, state?: unknown): Promise<void> => {
      await act(async () => {
        await (typeof to === 'number' ? probe.navigate?.(to) : probe.navigate?.(to, { state }));
      });
    };
    const pane = (): FakeElement & { scrollTop: number } => {
      const el = container.byClass('lb-split__detail');
      if (el === null) throw new Error('no detail pane');
      return el as FakeElement & { scrollTop: number };
    };
    try {
      await act(async () => {
        root.render(
          <StrictMode>
            <MemoryRouter initialEntries={['/library']}>
              <Routes>
                <Route path="/library" element={<LibraryScreen />} />
                <Route path="/library/:positionId" element={<LibraryScreen />} />
                <Route path="/technique/:id" element={<p>technique</p>} />
              </Routes>
              <Probe />
            </MemoryRouter>
          </StrictMode>,
        );
      });

      // The list opens a position; the user scrolls its pane.
      await go('/library/standing', { libraryList: true });
      const first = pane();
      expect(first.scrollTop).toBe(0);
      first.scrollTop = 348;

      // Another position starts at its top; Back returns to 348 (same pane element).
      await go('/library/closed_guard', { libraryList: true });
      expect(pane()).toBe(first);
      expect(first.scrollTop).toBe(0);
      await go(-1);
      expect(first.scrollTop).toBe(348);

      // Same position, new entry (the sort; an editor alike): the pane stays put.
      await go('/library/standing?sort=name');
      expect(first.scrollTop).toBe(348);

      // Out to a technique — the Library unmounts — and Back while the pane's
      // content is still loading: the new pane clamps at 0, and StrictMode's
      // simulated unmount must not save that clamp over the entry's 348.
      await go('/technique/single_leg');
      expect(container.byClass('lb-split__detail')).toBeNull();
      layout.height = 300;
      await go(-1);
      const second = pane();
      expect(second).not.toBe(first);
      expect(second.scrollTop).toBe(0);
      expect(frames.size).toBeGreaterThan(0);
      // The data lands: the next frame puts the pane back where it was left.
      layout.height = 2000;
      runFrame();
      expect(second.scrollTop).toBe(348);
      expect(frames.size).toBe(0);

      // And once more with the content already there: restored on the spot.
      await go(1);
      await go(-1);
      expect(pane().scrollTop).toBe(348);
      expect(frames.size).toBe(0);
    } finally {
      await act(async () => {
        root.unmount();
      });
      g['requestAnimationFrame'] = savedFrames[0];
      g['cancelAnimationFrame'] = savedFrames[1];
      dom.uninstall();
    }
  });
});

// ─── Item 3: reference pages in the Library (SPEC §3, §7) ─────────────────────

describe('reference pages: a Library row, never a review card (item 3)', () => {
  const page = technique('belt_progression_reference', {
    name: 'Belt Progression Reference',
    type: REFERENCE_TYPE,
    priority: 1,
    trigger: 'a leftover trigger',
  });
  const card = technique('single_leg', { name: 'Single Leg', type: 'takedown' });
  const detailOf = (row: TechniqueRow): TechniqueDetail => ({
    technique: row,
    position: DETAIL.position,
    srs: undefined,
    status: 'due',
    sortKey: '',
    concepts: [],
  });
  const switchOf = (html: string): string =>
    /<button type="button" role="switch"[^>]*aria-label="Review card"[^>]*>/.exec(html)?.[0] ?? '';

  it('the row: the neutral book, "Reference, not a review card", no mastery glyph', () => {
    data.detail = {
      position: DETAIL.position,
      entries: [
        { technique: card, status: 'due', level: 2 },
        { technique: page, status: 'due', level: 0 },
      ],
    };
    const html = render('/library/standing');
    const [cardRow, pageRow] = techniqueRows(html);
    expect(REFERENCE_ROW_LABEL).toBe('Reference, not a review card');
    expect(pageRow).toContain(`<div class="k-row__secondary">${REFERENCE_ROW_LABEL}</div>`);
    expect(pageRow).toContain('role="img" aria-label="reference"');
    expect(pageRow).toContain('lucide-book-open');
    expect(pageRow).toContain('data-tone="position"');
    expect(pageRow).not.toContain('k-mastery');
    // Its leftover priority and trigger are not a card's meta line.
    expect(pageRow).not.toContain('A-game');
    expect(pageRow).not.toContain('a leftover trigger');
    // Still a row: it opens the page and its pencil opens the editor.
    expect(count(pageRow ?? '', /<button /g)).toBe(2);
    expect(pageRow).toContain('aria-label="Edit Belt Progression Reference"');
    // The card beside it keeps its mastery glyph.
    expect(cardRow).toContain('k-mastery--due');
    expect(cardRow).not.toContain(REFERENCE_ROW_LABEL);
    // The Library still lists (and counts) it.
    expect(html).toContain(
      '<h2 class="k-section-label">Techniques · <span class="k-num">2</span></h2>',
    );
  });

  it('the editor on a reference page: the "Review card" switch off, no Type select', () => {
    data.list = LIST;
    data.detail = DETAIL;
    data.technique = detailOf(page);
    const html = render('/library/standing?edit=belt_progression_reference');
    expect(switchOf(html)).toContain('aria-checked="false"');
    expect(html).toContain(REVIEW_CARD_HINT.off);
    expect(html).not.toContain(REVIEW_CARD_HINT.on);
    expect(html).not.toMatch(/<select id="[^"]+-type"/);
    expect(html).not.toMatch(/<label class="k-field__label" for="[^"]+-type">Type<\/label>/);
    // The other fields are all there.
    expect(html).toMatch(/<select id="[^"]+-position"/);
    expect(html).toContain('aria-label="Technique name"');
  });

  it('the editor on a card (and a new technique): the switch on, the Type select shown', () => {
    data.list = LIST;
    data.detail = DETAIL;
    data.technique = detailOf(card);
    for (const url of ['/library/standing?edit=single_leg', '/library/standing?new=1']) {
      const html = render(url);
      expect(switchOf(html), url).toContain('aria-checked="true"');
      expect(html, url).toContain(REVIEW_CARD_HINT.on);
      expect(html, url).toMatch(/<select id="[^"]+-type" class="k-input k-select">/);
    }
    expect(REVIEW_CARD_HINT).toEqual({
      on: 'Asked in Review and counted when due.',
      off: 'A reference page: kept in the Library, off the map, never asked in Review.',
    });
  });

  it('both editor switches are described by their hint line (a screen reader reads the consequence)', () => {
    data.list = LIST;
    data.detail = DETAIL;
    for (const row of [page, card]) {
      data.technique = detailOf(row);
      const html = render(`/library/standing?edit=${row.id}`);
      for (const [label, hint] of [
        ['Review card', row === page ? REVIEW_CARD_HINT.off : REVIEW_CARD_HINT.on],
        ['Gi only', EDITOR_COPY.giOnlyHint],
      ] as const) {
        const button = new RegExp(`<button [^>]*aria-label="${label}"[^>]*>`).exec(html)?.[0];
        const id = /aria-describedby="([^"]+)"/.exec(button ?? '')?.[1];
        expect(id, `${row.id}: ${label}`).toBeDefined();
        expect(html, `${row.id}: ${label}`).toContain(
          `<span id="${id ?? ''}" class="k-row__secondary">${hint}</span>`,
        );
      }
    }
  });

  it('source: the switch drives the write — off writes the sentinel, the select only while on', () => {
    const editor = read(`${LIB_DIR}/TechniqueEditor.tsx`);
    expect(editor).toMatch(
      /<SwitchRow\s+label="Review card"\s+hint=\{reviewCard \? REVIEW_CARD_HINT\.on : REVIEW_CARD_HINT\.off\}\s+on=\{reviewCard\}\s+onChange=\{setReviewCard\}\s+\/>/,
    );
    // An edit's type resolves against the stored row (review8 #1: resolveTypeWrite).
    expect(editor).toContain('written: editorTypeValue({ reviewCard, type }),');
    expect(editor).toContain(': { type: editorTypeValue({ reviewCard, type }) }),');
    expect(editor).toMatch(/\{reviewCard \? \(\s*<SelectField\s+id=\{`\$\{uid\}-type`\}/);
    expect(editor).toContain('...editorTypeState(existing?.type ?? null),');
    expect(editor).toContain('reviewCard !== initial.reviewCard ||');
  });
});

// ─── SM-4: Inbox "Convert manually" → the prefilled technique editor ──────────

describe('the techniqueEditorPrefill hand-off (§3.6 SM-4)', () => {
  it('router state opens the technique editor, prefilled, named "Technique name" exactly once', () => {
    data.list = LIST;
    const html = render('/library', {
      techniqueEditorPrefill: { name: 'smoke offline note', notesMd: '- a', inboxItemId: 'i1' },
    });
    const named = [...html.matchAll(/<(?:input|textarea|select)[^>]*aria-label="[^"]*"[^>]*>/g)]
      .map((m) => m[0])
      .filter((tag) => /aria-label="[^"]*technique name/i.test(tag));
    expect(named).toHaveLength(1);
    expect(named[0]).toContain('value="smoke offline note"');
    // The kit SelectField: a real label for the type select, no aria-label override.
    expect(html).toMatch(/<label class="k-field__label" for="[^"]+-type">Type<\/label>/);
    expect(html).toMatch(/<select id="[^"]+-type" class="k-input k-select">/);
  });

  it('malformed state opens nothing', () => {
    data.list = LIST;
    const html = render('/library', { techniqueEditorPrefill: { name: 1 } });
    expect(html).not.toMatch(/technique name/i);
  });
});

// ─── Source scans (§5, §6.0, D-3) ───────────────────────────────────────────────

describe('library sources', () => {
  it('§5: zero inline styles and no CSSProperties factory in the folder', () => {
    for (const file of LIB_FILES.filter((f) => f.endsWith('.tsx'))) {
      const src = read(file);
      expect(count(src, /style=\{\{/g), file).toBe(0);
      expect(count(src, /\bstyle=\{/g), file).toBe(0);
    }
    for (const file of LIB_FILES) expect(read(file), file).not.toContain('CSSProperties');
  });

  it('§5: kit primitives, not their raw class strings; DueBadge and the local SelectField are gone', () => {
    for (const file of LIB_FILES.filter((f) => f.endsWith('.tsx'))) {
      const src = read(file);
      expect(src, file).not.toContain('className="k-card"');
      expect(src, file).not.toContain('className="k-section-label"');
      expect(src, file).not.toContain('DueBadge');
    }
    const sheet = read(`${LIB_DIR}/EditorSheet.tsx`);
    expect(sheet).not.toMatch(/function SelectField|<select/);
    for (const editor of ['PositionEditor.tsx', 'TechniqueEditor.tsx']) {
      expect(read(`${LIB_DIR}/${editor}`)).toContain("from '../../ui/kit/SelectField'");
    }
  });

  it('§6.0: no legacy token alias anywhere in the folder, library.css included', () => {
    const ALIAS =
      /var\(--(?:text|muted|faint|surface-2|surface-3|success|warn|accent-soft|success-soft|warn-soft|danger-soft|gold|srs-(?:mastered|reviewing|learning|due|new)|type-[a-z-]+|space-[0-9]+|radius-(?:sm|md|lg|full)|fs-(?:xs|sm|md|lg|xl)|dur-med|spring|shadow-[123]|fab-glow|touch-target|tabbar-height)\)/g;
    for (const file of LIB_FILES) expect(read(file).match(ALIAS) ?? [], file).toEqual([]);
  });

  it('library.css: lb-* only, every :hover inside @media (hover: hover)', () => {
    const css = code(read(`${LIB_DIR}/library.css`), `${LIB_DIR}/library.css`);
    const outside = css.replace(/@media \(hover: hover\) \{[\s\S]*?\n\}/g, '');
    expect(outside).not.toContain(':hover');
    expect(css).toContain('@media (hover: hover)');
    // Only the screen's own classes (a kit class appears only as a scope).
    for (const m of css.matchAll(/([^{}]+)\{/g)) {
      const selector = (m[1] ?? '').trim();
      if (selector.startsWith('@')) continue;
      expect(selector, selector).toMatch(/\.lb-/);
    }
    for (const file of ['LibraryScreen.tsx', 'LibraryPositionView.tsx', 'EditorSheet.tsx']) {
      expect(read(`${LIB_DIR}/${file}`)).toContain("import './library.css';");
    }
  });

  it('R-6: a concept chip draws its focus ring inside its paint-contained layer group', () => {
    const picker = read(`${LIB_DIR}/ConceptPicker.tsx`);
    expect(picker).toContain('className="lb-cp__groups k-list--virtual"');
    expect(picker).toContain('className="lb-cp__group"');
    expect(read(`${LIB_DIR}/library.css`)).toMatch(
      /\n\.lb-cp__group \.k-chip:focus-visible \{\s*outline-offset: -2px;\s*\}/,
    );
  });

  it('D-3: both library routes render the same LibraryScreen; the position screen is gone', () => {
    const routes = read('src/app/routes.tsx');
    expect(routes).toContain('<Route path="/library" element={page(<LibraryScreen />)} />');
    expect(routes).toContain(
      '<Route path="/library/:positionId" element={page(<LibraryScreen />)} />',
    );
    expect(routes).not.toContain('LibraryPositionScreen');
    expect(LIB_FILES).not.toContain(`${LIB_DIR}/LibraryPositionScreen.tsx`);
  });

  it('L-2 / OQ-9: ?q= is written with replace, ?sort= pushed', () => {
    const src = read(`${LIB_DIR}/LibraryScreen.tsx`);
    expect(src).toMatch(/withParam\(prev, LIBRARY_QUERY_PARAM, next\), \{ replace: true \}/);
    // The results follow the keystrokes deferred, never in front of them (L-2).
    expect(read(`${LIB_DIR}/LibraryList.tsx`)).toContain('useDeferredValue(text)');
    expect(read(`${LIB_DIR}/librarySort.ts`)).toContain(
      'setSearchParams((prev) => withParam(prev, LIBRARY_SORT_PARAM, next));',
    );
  });
});

// ─── The kit fuse on every two-step confirm (owner decision 2026-10-09) ──────

describe("the library's two-step confirms draw the kit fuse (owner decision 2026-10-09)", () => {
  it("the editor's Cancel: the fuse runs while the discard is armed", () => {
    const html = (armed: boolean): string =>
      renderToStaticMarkup(<CancelButton armed={armed} onClick={() => undefined} />);
    expect(html(false)).toMatch(/^<span class="k-fuse"><button[^>]*>Cancel<\/button><\/span>$/);
    expect(html(true)).toMatch(
      /^<span class="k-fuse k-fuse--on"><button[^>]*>Tap again to discard<\/button><\/span>$/,
    );
    // Its words are its name: called "Cancel" while it asks again, it never said so aloud.
    expect(html(true)).not.toContain('aria-label');
    // The same question, asked by Escape, in a live line that was there before it.
    expect(code(read(`${LIB_DIR}/EditorSheet.tsx`), 'EditorSheet.tsx')).toMatch(
      /<div role="status">\s*\{discardArmed === 'escape' && \(/,
    );
  });

  it("the editor's head: the title in the middle, clear of Save when Cancel is armed too (2026-12-29)", () => {
    // Measured in Chromium at 320, 360 and 390 px, M to XL: at 320 px the armed Cancel
    // pushed the title 58 px under Save (88 at XL), and it moved 48 px at 390.
    const css = code(read(`${LIB_DIR}/library.css`), `${LIB_DIR}/library.css`);
    const rule = (selector: string): string =>
      css.split(`\n${selector} {`)[1]?.split('}')[0] ?? `no rule ${selector}`;
    const head = '.k-sheet__header:has(> .lb-sheet__title)';
    expect(rule(head)).toContain(
      'grid-template-columns: minmax(min-content, 1fr) auto minmax(min-content, 1fr);',
    );
    // 8 px of the head and 8 of the button: the words are on the fields' own 16.
    expect(rule(head)).toContain('padding-inline: var(--sp-2);');
    expect(rule(`${head} > .k-fuse > .k-btn`)).toContain('padding-inline: var(--sp-2);');
    expect(rule(`${head} > .k-fuse--on > .k-btn`)).toContain('text-wrap: balance;');
    expect(rule(`${head} > .k-fuse--on::after`)).toContain('bottom: 2px;');
    expect(rule('.lb-sheet__title')).toContain('white-space: normal;');
  });

  it('the page under an editor takes no taps, from before it is drawn', () => {
    const css = code(read(`${LIB_DIR}/library.css`), `${LIB_DIR}/library.css`);
    expect(css).toMatch(
      /\n\.lb-sheet__cover \{\s*position: fixed;\s*inset: 0;\s*z-index: var\(--z-sheet\);\s*\}/,
    );
  });

  it('LIVE: the video remove arms for the kit window, fuse on, and a second tap removes once', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    const dom = installFakeDom();
    const { createRoot } = await import('react-dom/client');
    const container = dom.document.createElement('div');
    const root = createRoot(container as unknown as Element);
    const onConfirm = vi.fn();
    try {
      await act(async () => {
        root.render(<RemoveVideoButton onConfirm={onConfirm} />);
      });
      const button = (): FakeElement => {
        const el = [...container.walk()].find((e) => e.localName === 'button');
        if (el === undefined) throw new Error('no button');
        return el;
      };
      const state = (): string =>
        `${(button().parentNode as FakeElement).getAttribute('class') ?? ''} | ` +
        `${button().getAttribute('aria-label') ?? ''}`;
      const tap = (): void => {
        act(() => {
          (reactProps(button()).onClick as () => void)();
        });
      };
      expect(state()).toBe('k-fuse | Remove video');
      tap();
      expect(state()).toBe('k-fuse k-fuse--on | Tap again to remove video');
      act(() => {
        vi.advanceTimersByTime(CONFIRM_ARM_MS - 1);
      });
      expect(state()).toBe('k-fuse k-fuse--on | Tap again to remove video');
      act(() => {
        vi.advanceTimersByTime(1);
      });
      expect(state()).toBe('k-fuse | Remove video');
      expect(onConfirm).not.toHaveBeenCalled();
      tap();
      tap();
      expect(onConfirm).toHaveBeenCalledTimes(1);
      expect(state()).toBe('k-fuse | Remove video');
    } finally {
      await act(async () => {
        root.unmount();
      });
      dom.uninstall();
      vi.useRealTimers();
    }
  });
});
