/**
 * F8 Inbox screen (SPEC §7 Inbox): the list and the notes you discarded, one
 * note and its ways out, the merge preview and its entry cards. Plain node:
 * `renderToStaticMarkup` (inside `<MemoryRouter>` for the routed screen), no
 * Dexie; the live queries and the writes are pinned through thin module wraps.
 * The merge preview is rendered from a real `buildMergePlan` plan, so the cards
 * show what the Inbox would show. The live cases run the real tree in the fake
 * DOM: discard, undo and restore, an AI that does not answer, and an entry's
 * switch, notes and details. Source scans cover what markup cannot show.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { act, useState, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildMergePlan,
  updateEntryInPlan,
  type MergeEntryDraft,
  type MergePlan,
} from '../src/app/screens/inbox/inboxLogic';
import { EntryCard } from '../src/app/screens/inbox/EntryCard';
import {
  changedDetails,
  detailsMeta,
  detailsNeedYou,
  leadsToSelect,
  REFERENCE_TYPE_HINT,
  REFERENCE_TYPE_OPTION_LABEL,
  REFERENCE_TYPE_PICKED_HINT,
  textOrNull,
  typeSelectHint,
  typeSelectOptions,
  typeSelectPlaceholder,
} from '../src/app/screens/inbox/entryFields';
import { discardedOpenOn, keepDiscardedOpen } from '../src/app/screens/inbox/discardedFold';
import { INBOX_COPY } from '../src/app/screens/inbox/inboxCopy';
import InboxScreen from '../src/app/screens/inbox/InboxScreen';
import { MergePreview } from '../src/app/screens/inbox/MergePreview';
import { makeApiError } from '../src/app/api/client';
import { TECHNIQUE_TYPES } from '../src/app/screens/library/libraryLogic';
import { categoryLabel } from '../src/app/ui/category';
import { REFERENCE_TYPE } from '../src/shared/reviewCard';
import type {
  InboxItemRow,
  PositionRow,
  StructureProposal,
  TechniqueRow,
} from '../src/shared/types';
import {
  FakeElement,
  fireListeners,
  installFakeDom,
  reactProps,
  recordListeners,
} from './helpers/fakeDom';
import { code } from './helpers/staticImports';
import { listDir } from './helpers/walk';

interface ToastCall {
  message: string;
  kind?: unknown;
  key?: string;
  actionLabel?: string;
  onAction?: () => void;
}

const data = vi.hoisted(() => ({
  items: undefined as InboxItemRow[] | undefined,
  discarded: undefined as InboxItemRow[] | undefined,
  item: undefined as InboxItemRow | null | undefined,
  aiEnabled: true,
  /** What the AI structuring call rejects with (the live Structure with AI case). */
  structureError: null as unknown,
  /** The writes asked of the repo, in order; a write in `fails` rejects. */
  writes: [] as string[],
  fails: [] as string[],
  /** Every toast(message, options) call. */
  toasts: [] as ToastCall[],
}));

vi.mock('../src/app/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/app/api/client')>();
  return { ...actual, apiAiStructure: () => Promise.reject(data.structureError) };
});

vi.mock('../src/app/sync/syncBeforeAi', () => ({ syncBeforeAi: () => Promise.resolve() }));

vi.mock('../src/app/ui/kit/Toast', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/app/ui/kit/Toast')>();
  return {
    ...actual,
    toast: (message: string, options: Omit<ToastCall, 'message'> = {}) => {
      data.toasts.push({ message, ...options });
    },
  };
});

vi.mock('../src/app/db/repo', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/app/db/repo')>();
  const write = (what: string): Promise<void> => {
    data.writes.push(what);
    return data.fails.includes(what) ? Promise.reject(new Error(what)) : Promise.resolve();
  };
  return {
    ...actual,
    useInboxItems: (status?: string) => (status === 'discarded' ? data.discarded : data.items),
    useInboxItem: () => data.item,
    useConcepts: () => [],
    discardInboxItem: (id: string) => write(`discard ${id}`),
    restoreInboxItem: (id: string) => write(`restore ${id}`),
  };
});

vi.mock('../src/app/screens/settings/settingsStore', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/app/screens/settings/settingsStore')>();
  return { ...actual, useAiEnabled: () => data.aiEnabled };
});

vi.mock('../src/app/screens/library/libraryData', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/app/screens/library/libraryData')>();
  return { ...actual, usePositionOptions: () => POSITIONS };
});

// useLocalContent (InboxItem's own live query) never resolves here.
vi.mock('dexie-react-hooks', () => ({ useLiveQuery: () => undefined }));

afterEach(() => {
  data.items = undefined;
  data.discarded = undefined;
  data.item = undefined;
  data.aiEnabled = true;
  data.structureError = null;
  data.writes = [];
  data.fails = [];
  data.toasts = [];
  vi.unstubAllGlobals();
});

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel: string): string => readFileSync(join(ROOT, rel), 'utf8');
const INBOX_DIR = 'src/app/screens/inbox';
const INBOX_FILES = listDir(join(ROOT, INBOX_DIR)).map((file) => `${INBOX_DIR}/${file}`);
/** The folder's code, comments aside. */
const CODE = new Map(
  INBOX_FILES.filter((file) => /\.tsx?$/.test(file)).map((file) => [file, code(read(file), file)]),
);
const INBOX_CSS = read(`${INBOX_DIR}/inbox.css`);
const count = (text: string, re: RegExp): number => text.match(re)?.length ?? 0;

/** plan §3.1 / owner decision O4: filled-accent elements in a rendered body. */
const ACCENT_FILLS = /\bk-fab\b|\bk-btn--primary\b|data-primary/g;
/** The screen body: `<main class="k-screen…">…</main>`. */
const body = (html: string): string =>
  /<main class="k-screen[^"]*">[\s\S]*<\/main>/.exec(html)?.[0] ?? '';

const T0 = '2026-07-01T10:00:00.000Z';

function position(id: string, name: string, over: Partial<PositionRow> = {}): PositionRow {
  return {
    id,
    name,
    kind: 'position',
    type: null,
    notes_md: '',
    sort_order: 0,
    created_at: T0,
    updated_at: T0,
    deleted_at: null,
    ...over,
  };
}

function technique(
  id: string,
  positionId: string,
  name: string,
  over: Partial<TechniqueRow> = {},
): TechniqueRow {
  return {
    id,
    position_id: positionId,
    name,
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

function inboxItem(id: string, over: Partial<InboxItemRow> = {}): InboxItemRow {
  return {
    id,
    raw_text: 'smoke offline note 1751364000000 — knee cut, hide the far arm',
    source: 'typed',
    status: 'pending',
    proposal_json: null,
    created_at: T0,
    updated_at: T0,
    deleted_at: null,
    ...over,
  };
}

const POSITIONS: PositionRow[] = [
  position('half_guard_bottom', 'Half Guard Bottom'),
  position('side_control_top', 'Side Control Top', { sort_order: 1 }),
];

const KNEE_CUT = technique('knee_cut', 'half_guard_bottom', 'Knee Cut', {
  notes_md: 'Line one.\nLine two.',
  type: 'pass',
});

const PROPOSAL: StructureProposal = {
  targets: [
    {
      positionId: 'half_guard_bottom',
      entries: [
        {
          action: 'append',
          techniqueId: 'knee_cut',
          name: 'Knee Cut',
          notesMd: '- Hide the far arm',
        },
        {
          action: 'new',
          name: 'Old School',
          notesMd: '',
          metadata: { type: 'guard pass', leadsTo: 'Side Control Top', trigger: 'they flatten' },
        },
      ],
    },
    {
      newPosition: { name: 'Crucifix', kind: 'position' },
      entries: [{ action: 'new', name: 'Crucifix Choke', notesMd: '- Trap the arm' }],
    },
    {
      positionId: 'ghost_position',
      entries: [{ action: 'update', techniqueId: 'missing', name: 'Missing', notesMd: 'x' }],
    },
  ],
  summary: 'Adds to Knee Cut and two new techniques.',
};

const PLAN: MergePlan = buildMergePlan(PROPOSAL, POSITIONS, [KNEE_CUT]);

function entryOf(plan: MergePlan, name: string): MergeEntryDraft {
  for (const target of plan.targets) {
    const hit = target.entries.find((entry) => entry.name === name);
    if (hit !== undefined) return hit;
  }
  throw new Error(`no entry ${name}`);
}

const noop = (): void => undefined;

function renderEntry(entry: MergeEntryDraft): string {
  return renderToStaticMarkup(<EntryCard entry={entry} positions={POSITIONS} onPatch={noop} />);
}

function renderPreview(plan: MergePlan = PLAN): string {
  return renderToStaticMarkup(
    <MergePreview
      item={inboxItem('01J', { status: 'proposed', proposal_json: JSON.stringify(PROPOSAL) })}
      plan={plan}
      positions={POSITIONS}
      applying={false}
      onPatchEntry={noop}
      onApply={noop}
      onConvertManually={noop}
      onDiscard={noop}
    />,
  );
}

function routed(url: string): ReactNode {
  return (
    <MemoryRouter initialEntries={[url]}>
      <Routes>
        <Route path="/inbox" element={<InboxScreen />} />
        <Route path="/library" element={<p>The Library</p>} />
      </Routes>
    </MemoryRouter>
  );
}

const renderScreen = (url: string): string => renderToStaticMarkup(routed(url));

/** The words of some markup, tags dropped. */
const text = (html: string): string => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

/** The filled buttons' labels, in order. */
const fills = (html: string): string[] =>
  [
    ...html.matchAll(/<button[^>]*class="[^"]*\bk-btn--primary\b[^"]*"[^>]*>([\s\S]*?)<\/button>/g),
  ].map((m) => text(m[1] ?? '').trim());

// ─── A live tree in the fake DOM ─────────────────────────────────────────────

interface Live {
  container: FakeElement;
  all(): FakeElement[];
  find(pred: (el: FakeElement) => boolean, what: string): FakeElement;
  button(name: string): FakeElement;
  click(el: FakeElement): Promise<void>;
  /** The connection goes: what the browser says, then its event. */
  goOffline(): Promise<void>;
  cleanup(): Promise<void>;
}

async function live(node: ReactNode): Promise<Live> {
  // Online, as the AI's button needs (Node 21+ has a navigator without onLine).
  vi.stubGlobal('navigator', { onLine: true });
  const dom = installFakeDom();
  const onWindow = recordListeners(globalThis.window);
  const { createRoot } = await import('react-dom/client');
  const container = dom.document.createElement('div');
  const root = createRoot(container as unknown as Element);
  await act(async () => {
    root.render(node);
  });
  const all = (): FakeElement[] => [...container.walk()];
  const find: Live['find'] = (pred, what) => {
    const el = all().find(pred);
    if (el === undefined) throw new Error(`no ${what}`);
    return el;
  };
  return {
    container,
    all,
    find,
    button: (name) =>
      find(
        (el) =>
          el.localName === 'button' &&
          (el.getAttribute('aria-label') === name || el.textContent === name),
        name,
      ),
    click: async (el) => {
      const { onClick, disabled } = reactProps(el);
      expect(disabled).not.toBe(true);
      if (typeof onClick !== 'function') throw new Error(`no onClick on <${el.localName}>`);
      await act(async () => {
        (onClick as () => void)();
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
    },
    goOffline: async () => {
      vi.stubGlobal('navigator', { onLine: false });
      await act(async () => fireListeners(onWindow, 'offline'));
    },
    cleanup: async () => {
      await act(async () => root.unmount());
      dom.uninstall();
    },
  };
}

const cls = (el: FakeElement): string => el.getAttribute('class') ?? '';

/** `<label class="k-field__label" for="…">text</label>` pairs, in order. */
function fieldLabels(html: string): { id: string; text: string }[] {
  return [...html.matchAll(/<label class="k-field__label" for="([^"]+)">([^<]*)<\/label>/g)].map(
    (m) => ({ id: m[1] ?? '', text: m[2] ?? '' }),
  );
}

/** The `<option …>label</option>` tag whose visible text is `label`. */
function optionTag(html: string, label: string): string {
  return (
    new RegExp(`<option[^>]*>${label.replace(/[()]/g, '\\$&')}</option>`).exec(html)?.[0] ?? ''
  );
}

// ─── The list ─────────────────────────────────────────────────────────────────

describe('InboxScreen list', () => {
  it('while loading: the header and a spinner, no claim about what waits', () => {
    const html = renderScreen('/inbox');
    expect(html).toContain('>Inbox</h1>');
    expect(html).toContain('k-spinner');
    expect(html).not.toContain('to file');
  });

  it('nothing to file: said once, with the three ways a note gets in and Capture', () => {
    data.items = [inboxItem('A', { status: 'merged' })];
    const html = renderScreen('/inbox');
    expect(html).toContain('<h2 class="k-empty__title">Nothing to file</h2>');
    expect(count(html, /Nothing to file/g)).toBe(1);
    expect(html).not.toContain('k-pagehead__subtitle');
    expect(text(html)).toContain('share text from another app, or import a file');
    expect(html).toContain('>Go to Capture</button>');
  });

  it('the notes to file are kit rows in one flush, virtual card, each by its first words', () => {
    data.items = [
      inboxItem('A'),
      inboxItem('B', { raw_text: 'armbar from mount', status: 'proposed', source: 'share' }),
      inboxItem('C', { raw_text: 'gone', status: 'merged' }),
    ];
    const html = renderScreen('/inbox');
    expect(html).toContain('<p class="k-pagehead__subtitle">2 notes to file</p>');
    expect(html).toContain('<div class="k-card k-card--flush k-list--virtual k-list--wrap">');
    expect(count(html, /<button type="button" class="k-row k-row--tappable"/g)).toBe(2);
    // The smoke clicks the first 40 characters of the note as visible text.
    expect(html).toContain(inboxItem('A').raw_text.slice(0, 40));
    expect(html).toContain('Shared · ');
    expect(text(html)).not.toContain('gone');
  });

  it('what the AI has already read says so, with a word and a check', () => {
    data.items = [inboxItem('A'), inboxItem('B', { status: 'proposed' })];
    const html = renderScreen('/inbox');
    expect(count(html, /class="ib-ready"/g)).toBe(1);
    expect(html).toMatch(/<span class="ib-ready"><svg[^>]*lucide-circle-check[\s\S]*?<\/svg>Ready/);
  });

  it('the notes you discarded wait under them, folded, with their count', () => {
    data.items = [inboxItem('A')];
    data.discarded = [inboxItem('D', { raw_text: 'grip fighting idea', status: 'discarded' })];
    const html = renderScreen('/inbox');
    expect(html).toMatch(
      /<div class="k-disc ib-discarded"><button type="button" class="k-disc__head" aria-expanded="false">/,
    );
    expect(text(html)).toMatch(/Discarded 1\b/);
    // Folded, they are not in the page at all.
    expect(html).not.toContain('grip fighting idea');
    // None, no section.
    data.discarded = [];
    expect(renderScreen('/inbox')).not.toContain('ib-discarded');
    // And they are there when nothing is left to file.
    data.items = [];
    data.discarded = [inboxItem('D', { status: 'discarded' })];
    expect(renderScreen('/inbox')).toContain('ib-discarded');
  });

  it('Restore, named by the note, brings it back and says so; the focus stays in the list', async () => {
    data.items = [];
    data.discarded = [inboxItem('D', { raw_text: 'grip fighting idea', status: 'discarded' })];
    const focused: FakeElement[] = [];
    const focus = vi.spyOn(FakeElement.prototype, 'focus').mockImplementation(function (
      this: FakeElement,
    ) {
      focused.push(this);
    });
    const ui = await live(routed('/inbox'));
    try {
      await ui.click(ui.find((el) => cls(el) === 'k-disc__head', 'the Discarded head'));
      expect(ui.container.textContent).toContain(INBOX_COPY.discardedHint);
      await ui.click(ui.button('Restore “grip fighting idea”'));
      expect(data.writes).toEqual(['restore D']);
      expect(data.toasts).toEqual([{ message: 'Back in your inbox.', kind: 'success' }]);
      // The row it was pressed on is gone with the note.
      expect(focused.map(cls)).toEqual(['ib-list']);

      // Not saved: said, and nothing moves.
      data.fails = ['restore D'];
      data.toasts = [];
      await ui.click(ui.button('Restore “grip fighting idea”'));
      expect(data.toasts).toEqual([{ message: 'That did not save. Try again.', kind: 'error' }]);
      expect(focused).toHaveLength(1);
    } finally {
      focus.mockRestore();
      await ui.cleanup();
    }
  });
});

describe('the Discarded fold is kept on the list’s own entry (review 2026-12-17, B4)', () => {
  it('discardedOpenOn / keepDiscardedOpen: in place, nothing else touched, never a throw', () => {
    const win = {
      history: {
        state: null as unknown,
        replaceState: vi.fn((state: unknown) => {
          win.history.state = state;
        }),
      },
    };
    expect(discardedOpenOn(win)).toBe(false);
    keepDiscardedOpen(win, true);
    expect(win.history.state).toEqual({ inboxDiscarded: true });
    expect(discardedOpenOn(win)).toBe(true);
    expect(discardedOpenOn(undefined)).toBe(false);
    keepDiscardedOpen(undefined, true);
    const angry = {
      history: {
        get state(): unknown {
          throw new Error('SecurityError');
        },
        replaceState: () => {
          throw new Error('rate limited');
        },
      },
    };
    expect(discardedOpenOn(angry)).toBe(false);
    expect(() => keepDiscardedOpen(angry, true)).not.toThrow();
  });

  it('opened, then a note read and Back: it is open again, on the entry as it was', async () => {
    data.items = [];
    data.discarded = [inboxItem('D', { raw_text: 'grip fighting idea', status: 'discarded' })];
    const ui = await live(routed('/inbox'));
    // The list's entry, as the router writes it (its key is what ScrollRestore keys on).
    const history = {
      state: { usr: null, key: 'list', idx: 0 } as unknown,
      replaceState: vi.fn((state: unknown) => {
        history.state = state;
      }),
    };
    Object.assign(globalThis.window, { history });
    try {
      const head = () => ui.find((el) => cls(el) === 'k-disc__head', 'the Discarded head');
      expect(head().getAttribute('aria-expanded')).toBe('false');
      await ui.click(head());
      expect(history.state).toEqual({ usr: null, key: 'list', idx: 0, inboxDiscarded: true });
      // The note read: the list goes…
      await ui.click(
        ui.find(
          (el) => el.textContent.includes('grip fighting idea') && el.localName === 'button',
          'the note',
        ),
      );
      expect(ui.container.textContent).not.toContain(INBOX_COPY.discardedHint);
      // …and Back brings it, the fold open.
      await ui.click(ui.button('Back to inbox'));
      expect(head().getAttribute('aria-expanded')).toBe('true');
      // Closed again: so it stays.
      await ui.click(head());
      expect(history.state).toMatchObject({ key: 'list', inboxDiscarded: false });
    } finally {
      await ui.cleanup();
    }
  });
});

// ─── One note ─────────────────────────────────────────────────────────────────

describe('InboxScreen item view', () => {
  it('a back control labelled "Back to inbox", and how and when the note came in', () => {
    data.item = inboxItem('A');
    const html = renderScreen('/inbox?item=A');
    expect(html).toContain('>Inbox note</h1>');
    expect(html).toContain('aria-label="Back to inbox"');
    expect(html).toMatch(/<p class="k-pagehead__subtitle">Typed · [^<]+<\/p>/);
  });

  it('no proposal yet: the note, the AI in the dock, the two other ways under the note', () => {
    data.item = inboxItem('A');
    const html = renderScreen('/inbox?item=A');
    expect(html).toContain(
      `<div class="k-card"><p class="ib-raw">${inboxItem('A').raw_text}</p></div>`,
    );
    const dock = html.slice(html.indexOf('<div class="k-dock">'));
    expect(dock).toContain('>Structure with AI</button>');
    const ways = html.slice(html.indexOf('ib-ways'), html.indexOf('<div class="k-dock">'));
    expect(ways).toContain('>Convert manually</button>');
    expect(ways).toContain('>Discard note</button>');
    expect(count(html, />Convert manually<\/button>/g)).toBe(1);
  });

  it('with the AI off, converting by hand is the main way, once', () => {
    data.item = inboxItem('A');
    data.aiEnabled = false;
    const html = body(renderScreen('/inbox?item=A'));
    expect(html).not.toContain('Structure with AI');
    expect(fills(html)).toEqual(['Convert manually']);
    expect(count(html, />Convert manually<\/button>/g)).toBe(1);
    expect(html).toContain('>Discard note</button>');
  });

  it('without a connection: the AI waits, said in words, and the note can still be converted', async () => {
    data.item = inboxItem('A');
    const ui = await live(routed('/inbox?item=A'));
    try {
      expect(ui.container.textContent).not.toContain('Needs a connection');
      await ui.goOffline();
      expect(ui.container.textContent).toContain(INBOX_COPY.structureOffline);
      expect(reactProps(ui.button('Structure with AI')).disabled).toBe(true);
      expect(reactProps(ui.button('Convert manually')).disabled).not.toBe(true);
    } finally {
      await ui.cleanup();
    }
  });

  it('a missing note says so and offers the way back', () => {
    data.item = null;
    const html = renderScreen('/inbox?item=gone');
    expect(html).toContain('<h2 class="k-empty__title">Note not found</h2>');
    expect(html).toContain('>Back to inbox</button>');
  });

  it('B13: a stored proposal shows a spinner until its plan is built — never the no-proposal actions', () => {
    // The local content query has not answered (it never does here), so the
    // editable plan is not built yet: the note IS proposed, so "Structure
    // with AI" / "Convert manually" / "Discard note" must not flash first.
    data.item = inboxItem('A', { status: 'proposed', proposal_json: JSON.stringify(PROPOSAL) });
    const html = body(renderScreen('/inbox?item=A'));
    expect(html).toContain('<div class="k-spinner" role="status" aria-label="Loading">');
    for (const label of ['Structure with AI', 'Convert manually', 'Discard note']) {
      expect(html, label).not.toContain(`>${label}</button>`);
    }
    expect(html).not.toContain('ib-raw');
    // A proposal that does not parse is no proposal: the note and its actions.
    data.item = inboxItem('B', { status: 'proposed', proposal_json: '{"targets":' });
    const broken = body(renderScreen('/inbox?item=B'));
    expect(broken).not.toContain('k-spinner');
    expect(broken).toContain('>Structure with AI</button>');
    expect(count(broken, />Convert manually<\/button>/g)).toBe(1);
  });

  it('a discarded note opens on its text, with one thing to do: bring it back', async () => {
    data.item = inboxItem('A', { status: 'discarded' });
    const html = body(renderScreen('/inbox?item=A'));
    expect(html).toContain('>Discarded note</h1>');
    expect(html).toContain(inboxItem('A').raw_text);
    expect(fills(html)).toEqual(['Restore']);
    expect(html).not.toContain('Structure with AI');
    const ui = await live(routed('/inbox?item=A'));
    try {
      await ui.click(ui.button('Restore'));
      expect(data.writes).toEqual(['restore A']);
    } finally {
      await ui.cleanup();
    }
  });

  it('a filed note says where it went, and cannot be filed twice', () => {
    data.item = inboxItem('A', { status: 'merged', proposal_json: JSON.stringify(PROPOSAL) });
    const html = body(renderScreen('/inbox?item=A'));
    expect(html).toContain('>Filed note</h1>');
    expect(text(html)).toContain('Its moves are in your library.');
    expect(fills(html)).toEqual(['Back to inbox']);
    expect(html).not.toContain('Structure with AI');
  });
});

// ─── Discard, and back ────────────────────────────────────────────────────────

describe('Discard note', () => {
  it('goes back to the list at once, and its notice brings the note back', async () => {
    data.item = inboxItem('A');
    data.items = [];
    const ui = await live(routed('/inbox?item=A'));
    try {
      await ui.click(ui.button('Discard note'));
      expect(data.writes).toEqual(['discard A']);
      expect(ui.find((el) => el.localName === 'h1', 'the title').textContent).toBe('Inbox');
      const [said] = data.toasts;
      expect(said).toMatchObject({ message: 'Note discarded.', actionLabel: 'Undo' });
      // Two notes discarded in a row: each its own Undo.
      expect(said?.key).toBe('discard:A');
      await act(async () => said?.onAction?.());
      expect(data.writes).toEqual(['discard A', 'restore A']);
    } finally {
      await ui.cleanup();
    }
  });

  it('a write that fails leaves the note where it is, and says so', async () => {
    data.item = inboxItem('A');
    data.fails = ['discard A'];
    const ui = await live(routed('/inbox?item=A'));
    try {
      await ui.click(ui.button('Discard note'));
      expect(data.toasts).toEqual([{ message: 'That did not save. Try again.', kind: 'error' }]);
      expect(ui.find((el) => el.localName === 'h1', 'the title').textContent).toBe('Inbox note');
      expect(ui.button('Structure with AI')).toBeDefined();
    } finally {
      await ui.cleanup();
    }
  });
});

// ─── The AI does not answer (SPEC §5 "401", reviews 16–17) ────────────────────

describe('Structure with AI live (fake DOM)', () => {
  const failed = (code: string): unknown =>
    makeApiError(code === 'refusal' ? 422 : 502, 'x', JSON.stringify({ error: 'x', code }));

  it('a 401 says nothing here — the unlock screen says why; any other failure stays on the note', async () => {
    data.item = inboxItem('A');
    const ui = await live(routed('/inbox?item=A'));
    const alert = (): string =>
      ui.all().find((el) => el.getAttribute('role') === 'alert')?.textContent ?? '';
    const structure = async (error: unknown): Promise<void> => {
      data.structureError = error;
      await ui.click(ui.button('Structure with AI'));
      expect(ui.button('Structure with AI').getAttribute('aria-busy')).not.toBe('true');
    };
    try {
      await structure(makeApiError(401, 'Authentication required'));
      expect(alert()).toBe('');

      await structure(makeApiError(500, 'Internal Server Error'));
      expect(alert()).toContain('The AI did not finish');
      expect(alert()).toContain('Try again, or convert the note manually.');

      await structure(failed('refusal'));
      expect(alert()).toContain('The AI declined this note');
      await structure(failed('cut-off'));
      expect(alert()).toContain('The AI’s answer was cut off');
      // On the note, not in a notice that goes away before it is read.
      expect(data.toasts).toEqual([]);
    } finally {
      await ui.cleanup();
    }
  });
});

// ─── The merge preview ────────────────────────────────────────────────────────

describe('MergePreview', () => {
  const html = renderPreview();

  it('one section per position, named by its heading, its entries in cards', () => {
    expect(count(html, /<section class="ib-target" aria-labelledby="[^"]+">/g)).toBe(3);
    expect(count(html, /<article class="k-card ib-entry">/g)).toBe(4);
    expect(html).toMatch(/<h2 id="[^"]+" class="ib-target__name">Half Guard Bottom<\/h2>/);
    const named = [...html.matchAll(/<section class="ib-target" aria-labelledby="([^"]+)">/g)];
    for (const [, id] of named) expect(html).toContain(`<h2 id="${id}"`);
  });

  it('the raw note is a real disclosure, shut', () => {
    expect(html).toMatch(
      /<div class="k-disc"><button type="button" class="k-disc__head" aria-expanded="false">/,
    );
    expect(html).toContain('<span class="k-disc__label">Your note, as captured</span>');
    expect(html).not.toContain('class="ib-raw"');
    expect(html).toContain('lucide-chevron-down');
  });

  it('a position it makes says "New position"; one the AI named wrong says so too', () => {
    expect(html).toMatch(
      /<p class="ib-target__new">New position<\/p><h2 id="[^"]+" class="ib-target__name">Crucifix<\/h2>/,
    );
    expect(text(html)).toContain('The AI named a position you don’t have, so this adds it.');
    expect(text(html)).toContain('The AI named a card you don’t have, so this makes a new one.');
  });

  it('Apply, with its count, stands in the dock; the other ways are under the entries', () => {
    const dock = html.slice(html.indexOf('<div class="k-dock">'));
    // The count flips with every switch: tabular (SPEC §8).
    expect(dock).toContain('<span>Apply <span class="k-num">4</span> changes</span></button>');
    const ways = html.slice(html.indexOf('ib-ways'), html.indexOf('<div class="k-dock">'));
    expect(ways).toContain('>Convert manually</button>');
    expect(ways).toContain('>Discard note</button>');
    expect(html).toContain('<p class="ib-summary">Adds to Knee Cut and two new techniques.</p>');
  });
});

// ─── One filled button per screen body (plan §3.1, owner decision O4) ────────

describe('at most one filled button in the Inbox body (O4)', () => {
  it('merge preview: Apply n is the one fill; Convert manually and Discard note are not', () => {
    const html = renderPreview();
    expect(count(html, ACCENT_FILLS)).toBe(1);
    expect(fills(html)).toEqual(['Apply 4 changes']);
  });

  it('merge preview with nothing left in: still the one (disabled) Apply', () => {
    const none = PLAN.targets
      .flatMap((target) => target.entries)
      .reduce((plan, entry) => updateEntryInPlan(plan, entry.key, { accepted: false }), PLAN);
    const html = renderPreview(none);
    expect(count(html, ACCENT_FILLS)).toBe(1);
    expect(html).toMatch(/<button[^>]*class="k-btn k-btn--primary[^"]*"[^>]*disabled=""/);
  });

  it('item view, no proposal yet: Structure with AI is the one fill in the screen body', () => {
    data.item = inboxItem('A');
    const html = body(renderScreen('/inbox?item=A'));
    expect(html).not.toBe('');
    expect(count(html, ACCENT_FILLS)).toBe(1);
    expect(fills(html)).toEqual(['Structure with AI']);
  });

  it('the list: no fill with notes to file; with none, only "Go to Capture"', () => {
    data.items = [inboxItem('A'), inboxItem('B', { status: 'proposed' })];
    expect(count(body(renderScreen('/inbox')), ACCENT_FILLS)).toBe(0);
    data.items = [inboxItem('A', { status: 'merged' })];
    const zero = body(renderScreen('/inbox'));
    expect(count(zero, ACCENT_FILLS)).toBe(1);
    expect(fills(zero)).toEqual(['Go to Capture']);
  });
});

// ─── The entry card ───────────────────────────────────────────────────────────

describe('EntryCard', () => {
  const head = (html: string): string => text(/<h3[^>]*>([\s\S]*?)<\/h3>/.exec(html)?.[1] ?? '');

  it('its head says where it goes, with an icon and one switch named for the entry', () => {
    const html = renderEntry(entryOf(PLAN, 'Knee Cut'));
    expect(head(html).trim()).toBe('Add to “Knee Cut”');
    expect(html).toMatch(/<svg[^>]*lucide-merge[^>]*ib-head__icon/);
    expect(html).toContain('role="switch" aria-checked="true" aria-label="Include Knee Cut"');
    // A new card's head holds its name for whoever reads the page by headings.
    const fresh = renderEntry(entryOf(PLAN, 'Crucifix Choke'));
    expect(fresh).toContain('New card<span class="k-visually-hidden">: Crucifix Choke</span>');
    expect(fresh).toMatch(/<svg[^>]*lucide-plus[^>]*ib-head__icon/);
  });

  it('left out: "Left out" and its name at full contrast, nothing to fill in, nothing dimmed', () => {
    const html = renderEntry({ ...entryOf(PLAN, 'Knee Cut'), accepted: false });
    expect(head(html).trim()).toBe('Left out');
    expect(html).toMatch(/<svg[^>]*lucide-x[^>]*ib-head__icon/);
    expect(html).toContain('<p class="ib-name">Knee Cut</p>');
    expect(html).not.toContain('<input');
    expect(html).not.toContain('<select');
    expect(html).not.toContain('opacity');
    expect(html).not.toContain('style=');
    expect(html).toContain('role="switch" aria-checked="false" aria-label="Include Knee Cut"');
  });

  it('what stands under the head starts under its words, the left-out name like the reasons (2026-12-29)', () => {
    // The head: a 20 px icon, --sp-2, its words. The name began under the icon.
    expect(INBOX_CSS).toMatch(
      /\.ib-why,\s*\.ib-entry \.ib-name \{\s*margin: calc\(var\(--sp-3\) \* -1\) 0 0 calc\(20px \+ var\(--sp-2\)\);\s*\}/,
    );
    const own = [...INBOX_CSS.matchAll(/\.ib-name \{([^}]*)\}/g)].at(-1)?.[1];
    expect(own).toContain('font-weight: 600;');
    expect(own).not.toContain('margin');
  });

  it('Type and Leads to stand side by side only with 13rem each, room for a position’s name (2026-12-29)', () => {
    // On a 390 px phone each had 157 px, and "Half Guard Bottom" was cut in its own box.
    expect(INBOX_CSS).toMatch(
      /\.ib-fields \{[^}]*minmax\(min\(100%, max\(13rem, calc\(\(100% - var\(--sp-3\)\) \/ 2\)\)\), 1fr\)/,
    );
  });

  it('an update says it replaces the notes of the card', () => {
    const update = buildMergePlan(
      {
        targets: [
          {
            positionId: 'half_guard_bottom',
            // An update that keeps every line of the card replaces its notes
            // (one that would delete lines is added as new lines instead).
            entries: [
              {
                action: 'update',
                techniqueId: 'knee_cut',
                name: 'Knee Cut',
                notesMd: 'Line one.\nLine two.\ny',
              },
            ],
          },
        ],
        summary: '',
      },
      POSITIONS,
      [KNEE_CUT],
    );
    const html = renderEntry(entryOf(update, 'Knee Cut'));
    expect(head(html).trim()).toBe('Update “Knee Cut”');
    expect(html).toContain(
      '<p class="k-field__hint">Replaces the current notes, or only adds if the card changes before you apply.</p>',
    );
  });

  it('a new card reads as Review will ask it: its name, its When, its notes', () => {
    const html = renderEntry(entryOf(PLAN, 'Old School'));
    const order = ['New card', '>Name</label>', 'k-when', '>Notes</', '>Details</span>'];
    const at = order.map((part) => html.indexOf(part));
    expect(at).not.toContain(-1);
    expect([...at].sort((x, y) => x - y)).toEqual(at);
    expect(text(html)).toContain('they flatten');
    // Its name, typed on a phone, as in the technique editor.
    expect(html).toMatch(/<input[^>]*autoCapitalize="words"[^>]*enterKeyHint="done"[^>]*value="/);
    // No notes yet: straight to the box.
    expect(html).toMatch(/<textarea id="[^"]+-notes" class="k-input k-textarea">/);
    expect(html).toContain('>Done editing</button>');
  });

  it('what is added stands under the end of the card’s notes, named and on the green ground', () => {
    const html = renderEntry(entryOf(PLAN, 'Knee Cut'));
    const now = html.slice(
      html.indexOf('ib-diff__part--now'),
      html.indexOf('ib-diff__part--added'),
    );
    const added = html.slice(html.indexOf('ib-diff__part--added'), html.indexOf('>Details<'));
    expect(text(now)).toContain('Current notes');
    expect(text(now)).toContain('Line one. Line two.');
    expect(text(added)).toContain('Added');
    expect(added).toContain('lucide-plus');
    expect(text(added)).toContain('Hide the far arm');
    expect(html).toContain('>Edit notes</button>');
  });
});

describe('an entry’s Details: folded, and open by themselves when one needs a look', () => {
  const open = (html: string): boolean => /<div class="k-disc k-disc--open ib-details">/.test(html);
  const meta = (html: string): string => text(/k-disc__meta">([^<]*)</.exec(html)?.[1] ?? '');

  it('shut, they say what they hold: a new card’s fields, or what changes on a card', () => {
    const choke = renderEntry(entryOf(PLAN, 'Crucifix Choke'));
    expect(open(choke)).toBe(false);
    expect(meta(choke)).toBe('None filled');
    const knee = renderEntry(entryOf(PLAN, 'Knee Cut'));
    expect(open(knee)).toBe(false);
    expect(meta(knee)).toBe('No change');

    const filled: MergeEntryDraft = {
      ...entryOf(PLAN, 'Crucifix Choke'),
      type: 'sweep',
      leadsTo: 'side_control_top',
      priority: 1,
      giOnly: true,
    };
    expect(detailsMeta(filled, POSITIONS)).toBe('Sweep · to Side Control Top · A-game · gi only');
    const changed: MergeEntryDraft = { ...entryOf(PLAN, 'Knee Cut'), cue: 'Hips low', priority: 1 };
    expect(changedDetails(changed)).toEqual(['Cue', 'Priority']);
    expect(detailsMeta(changed, POSITIONS)).toBe('Changes Cue and Priority');
  });

  it('open: a type or a place the AI made up, or a change to a card you have', () => {
    // "guard pass" is none of the app's types.
    expect(open(renderEntry(entryOf(PLAN, 'Old School')))).toBe(true);
    const needs = (over: Partial<MergeEntryDraft>, name = 'Crucifix Choke'): boolean =>
      detailsNeedYou({ ...entryOf(PLAN, name), ...over }, POSITIONS);
    expect(needs({})).toBe(false);
    expect(needs({ type: 'sweep', leadsTo: 'side_control_top' })).toBe(false);
    expect(needs({ type: 'guard pass' })).toBe(true);
    expect(needs({ leadsTo: 'north_south' })).toBe(true);
    expect(needs({}, 'Knee Cut')).toBe(false);
    expect(needs({ cue: 'Hips low' }, 'Knee Cut')).toBe(true);
    // Without the positions yet, a place is loading, not unknown.
    expect(detailsNeedYou({ ...entryOf(PLAN, 'Crucifix Choke'), leadsTo: 'x' }, [])).toBe(false);
  });

  it('every field has a real label naming its control by id', () => {
    const html = renderEntry(entryOf(PLAN, 'Old School'));
    const labels = fieldLabels(html);
    expect(labels.map((l) => l.text)).toEqual(['Name', 'Notes', 'Type', 'Leads to', 'When', 'Cue']);
    const suffixes = ['name', 'notes', 'type', 'leads', 'trigger', 'cue'];
    labels.forEach(({ id }, i) => {
      expect(id.endsWith(`-${suffixes[i]}`), id).toBe(true);
      expect(count(html, new RegExp(`id="${id}"`, 'g')), id).toBe(1);
    });
    expect(html).toContain('>What you see just before it.</p>');
    // Priority and Gi only keep their kit controls under a visible label.
    expect(html).toContain('<div class="k-field__label">Priority</div>');
    expect(html).toContain('<div class="k-field__label">Gi only</div>');
    // No placeholder or aria-label standing in for one.
    expect(html).not.toContain('placeholder=');
    for (const name of ['Name', 'Notes', 'Type', 'Leads to', 'When', 'Cue']) {
      expect(html).not.toContain(`aria-label="${name}"`);
    }
  });

  it('type and leads to are selects, never free text, in the words of the app', () => {
    const html = renderEntry(entryOf(PLAN, 'Old School'));
    expect(html).toMatch(/<select id="[^"]+-type" class="k-input k-select">/);
    expect(html).toMatch(/<select id="[^"]+-leads" class="k-input k-select">/);
    expect(count(html, /<input /g)).toBe(1); // the name
    // When and cue are sentences: whole, over as many lines as they need.
    expect(count(html, /<textarea id="[^"]+-(?:trigger|cue)" class="k-input k-textline"/g)).toBe(2);
    for (const type of TECHNIQUE_TYPES) {
      expect(optionTag(html, categoryLabel(type))).toContain(`value="${type}"`);
    }
  });

  it('an unlisted type and an unknown place stay selected, as they are', () => {
    const patched = updateEntryInPlan(PLAN, entryOf(PLAN, 'Old School').key, {
      leadsTo: 'north_south',
    });
    const html = renderEntry(entryOf(patched, 'Old School'));
    const custom = optionTag(html, 'guard pass (custom)');
    expect(custom).toContain('value="guard pass"');
    expect(custom).toContain('disabled=""');
    expect(custom).toContain('selected=""');
    const unknown = optionTag(html, 'north_south (no page yet)');
    expect(unknown).toContain('disabled=""');
    expect(unknown).toContain('selected=""');
  });

  it('a leads-to name that matches a live position selects that position', () => {
    const html = renderEntry(entryOf(PLAN, 'Old School'));
    expect(optionTag(html, 'Side Control Top')).toContain('value="side_control_top"');
    expect(optionTag(html, 'Side Control Top')).toContain('selected=""');
    expect(html).not.toContain('(no page yet)');
  });
});

// ─── The select mapping (I-10) ────────────────────────────────────────────────

describe('select ↔ draft mapping (I-10)', () => {
  it('textOrNull: blank clears, anything else is written as typed', () => {
    expect(textOrNull('')).toBeNull();
    expect(textOrNull('   ')).toBeNull();
    expect(textOrNull('sweep')).toBe('sweep');
    expect(textOrNull(' When they post ')).toBe(' When they post ');
  });

  it('typeSelectOptions: the editor list; an unlisted value leads, disabled', () => {
    const listed = TECHNIQUE_TYPES.map((value) => ({ value, label: categoryLabel(value) }));
    expect(typeSelectOptions(null)).toEqual(listed);
    expect(typeSelectOptions('')).toEqual(listed);
    expect(typeSelectOptions('sweep')).toEqual(listed);
    expect(typeSelectOptions('Sweep')).toEqual([
      { value: 'Sweep', label: 'Sweep (custom)', disabled: true },
      ...listed,
    ]);
  });

  it('typeSelectOptions: the reference sentinel is named for what it is', () => {
    // An append onto a reference page keeps `type = 'reference'` (buildMergePlan).
    const listed = TECHNIQUE_TYPES.map((value) => ({ value, label: categoryLabel(value) }));
    expect(TECHNIQUE_TYPES).not.toContain(REFERENCE_TYPE);
    // The page's own name everywhere else (the Library's rows, the editor).
    expect(REFERENCE_TYPE_OPTION_LABEL).toBe('Reference page');
    expect(REFERENCE_TYPE_HINT).toBe('Not a review card. A type makes it one.');
    // Onto a row that was a page at plan time: the page is listed first, enabled.
    expect(typeSelectOptions(REFERENCE_TYPE, true)).toEqual([
      { value: REFERENCE_TYPE, label: REFERENCE_TYPE_OPTION_LABEL },
      ...listed,
    ]);
    // A sentinel the AI wrote onto a card row stays visible as it is, not offered.
    expect(typeSelectOptions(REFERENCE_TYPE)).toEqual([
      { value: REFERENCE_TYPE, label: REFERENCE_TYPE_OPTION_LABEL, disabled: true },
      ...listed,
    ]);
  });

  it('a listed pick on a reference page keeps the page pickable and "—" away (keyed on the plan-time row)', () => {
    const listed = TECHNIQUE_TYPES.map((value) => ({ value, label: categoryLabel(value) }));
    // Before any pick, and after a pick of "sweep": the same options, no "—".
    for (const type of [REFERENCE_TYPE, 'sweep', null]) {
      expect(typeSelectOptions(type, true), String(type)).toEqual([
        { value: REFERENCE_TYPE, label: REFERENCE_TYPE_OPTION_LABEL },
        ...listed,
      ]);
      expect(typeSelectPlaceholder(type, true), String(type)).toBeUndefined();
    }
    // Rendered: an append onto a page, after the learner picked "sweep".
    const typeSelect = (html: string): string =>
      /<select[^>]*id="[^"]*-type"[^>]*>(.*?)<\/select>/s.exec(html)?.[1] ?? '';
    const onCard = entryOf(PLAN, 'Knee Cut');
    const existing = onCard.existing;
    if (existing === null) throw new Error('Knee Cut is an append');
    const pagePicked = {
      ...onCard,
      existing: { ...existing, type: REFERENCE_TYPE },
      type: 'sweep',
    };
    const html = renderEntry(pagePicked);
    const select = typeSelect(html);
    expect(select).toContain(
      `<option value="${REFERENCE_TYPE}">${REFERENCE_TYPE_OPTION_LABEL}</option>`,
    );
    expect(select).not.toContain('<option value="">');
    // The hint follows the pick (review round 3): a listed type is what the apply writes.
    expect(html).toContain(REFERENCE_TYPE_PICKED_HINT);
    expect(html).not.toContain(REFERENCE_TYPE_HINT);
    // Onto a card, no hint.
    expect(renderEntry(onCard)).not.toContain(REFERENCE_TYPE_HINT);
    expect(renderEntry(onCard)).not.toContain(REFERENCE_TYPE_PICKED_HINT);
  });

  it('the Type hint on a reference page follows the pick, and the select is described by it (review round 3)', () => {
    expect(REFERENCE_TYPE_PICKED_HINT).toBe('Applying makes it a review card.');
    // Only on a row that was a page at plan time, keyed on the current pick.
    expect(typeSelectHint(REFERENCE_TYPE, true)).toBe(REFERENCE_TYPE_HINT);
    for (const type of ['sweep', 'pass', null]) {
      expect(typeSelectHint(type, true), String(type)).toBe(REFERENCE_TYPE_PICKED_HINT);
      expect(typeSelectHint(type, false), String(type)).toBeUndefined();
    }
    expect(typeSelectHint(REFERENCE_TYPE, false)).toBeUndefined();

    const onCard = entryOf(PLAN, 'Knee Cut');
    const existing = onCard.existing;
    if (existing === null) throw new Error('Knee Cut is an append');
    const onPage = { ...onCard, existing: { ...existing, type: REFERENCE_TYPE } };
    /** The Type select's opening tag and the hint paragraph under it. */
    const described = (html: string) => {
      const tag = /<select[^>]*id="([^"]*-type)"[^>]*>/.exec(html);
      if (tag === null) throw new Error('no Type select');
      const [openTag, id] = tag;
      const describedBy = /aria-describedby="([^"]*)"/.exec(openTag)?.[1];
      const hint =
        describedBy === undefined
          ? undefined
          : new RegExp(`<p class="k-field__hint" id="${describedBy}">([^<]*)</p>`).exec(html)?.[1];
      return { id, describedBy, hint };
    };
    // Untouched: the page says what it is, and the select is described by that line.
    const untouched = described(renderEntry({ ...onPage, type: REFERENCE_TYPE }));
    expect(untouched.describedBy).toBe(`${untouched.id}-hint`);
    expect(untouched.hint).toBe(REFERENCE_TYPE_HINT);
    // A listed pick: the line says what the apply does.
    const picked = described(renderEntry({ ...onPage, type: 'sweep' }));
    expect(picked.describedBy).toBe(`${picked.id}-hint`);
    expect(picked.hint).toBe(REFERENCE_TYPE_PICKED_HINT);
    // Onto a card (open on a change of its cue): no hint, so nothing describes the select.
    expect(described(renderEntry({ ...onCard, cue: 'Hips low' })).describedBy).toBeUndefined();
  });

  it('typeSelectPlaceholder: no "—" on a reference page (it would write an untyped review card)', () => {
    expect(typeSelectPlaceholder(REFERENCE_TYPE)).toBeUndefined();
    for (const type of [null, '', 'sweep', 'guard pass']) {
      expect(typeSelectPlaceholder(type), String(type)).toBe('—');
    }
    // The entry card wires it: an append onto a page renders no empty option
    // in its Type select; onto a card it still does.
    const typeSelect = (html: string): string =>
      /<select[^>]*id="[^"]*-type"[^>]*>(.*?)<\/select>/s.exec(html)?.[1] ?? '';
    // (A cue of its own keeps the details open, so the select is there.)
    const onCard = { ...entryOf(PLAN, 'Knee Cut'), cue: 'Hips low' };
    const onPage = { ...onCard, type: REFERENCE_TYPE };
    expect(typeSelect(renderEntry(onCard))).toContain('<option value="">—</option>');
    // Open: a type the AI wrote on a card that has another is a change.
    const pageSelect = typeSelect(renderEntry(onPage));
    expect(pageSelect).toContain(REFERENCE_TYPE_OPTION_LABEL);
    expect(pageSelect).not.toContain('<option value="">');
  });

  it('leadsToSelect: ids and names resolve to a live position; the rest is implicit', () => {
    const options = POSITIONS.map((row) => ({ value: row.id, label: row.name }));
    expect(leadsToSelect(null, POSITIONS)).toEqual({ value: '', implicit: false, options });
    expect(leadsToSelect('side_control_top', POSITIONS)).toEqual({
      value: 'side_control_top',
      implicit: false,
      options,
    });
    expect(leadsToSelect('Side Control Top', POSITIONS).value).toBe('side_control_top');
    expect(leadsToSelect('mount', POSITIONS)).toEqual({
      value: 'mount',
      implicit: true,
      options: [{ value: 'mount', label: 'mount (no page yet)', disabled: true }, ...options],
    });
  });
});

// ─── Live: an entry's switch, its notes, its details ─────────────────────────

describe('MergePreview live (fake DOM)', () => {
  function Harness() {
    const [plan, setPlan] = useState(PLAN);
    return (
      <MergePreview
        item={inboxItem('01J', { status: 'proposed' })}
        plan={plan}
        positions={POSITIONS}
        applying={false}
        onPatchEntry={(key, patch) => setPlan((p) => updateEntryInPlan(p, key, patch))}
        onApply={noop}
        onConvertManually={noop}
        onDiscard={noop}
      />
    );
  }

  it('the switch leaves an entry out and brings it back; Edit notes opens the labelled box, the cursor in it', async () => {
    const focused: string[] = [];
    const focus = vi.spyOn(FakeElement.prototype, 'focus').mockImplementation(function (
      this: FakeElement,
    ) {
      focused.push(this.localName);
    });
    const ui = await live(<Harness />);
    try {
      // A box that is there from the start (an entry with no notes) takes nothing.
      expect(focused).toEqual([]);
      const card = (): FakeElement => {
        let el: FakeElement | null = ui.button('Include Knee Cut');
        while (el !== null && el.localName !== 'article') el = el.parentElement;
        if (el === null) throw new Error('no Knee Cut card');
        return el;
      };
      const within = (pred: (el: FakeElement) => boolean, what: string): FakeElement => {
        const el = [...card().walk()].find(pred);
        if (el === undefined) throw new Error(`no ${what}`);
        return el;
      };

      expect(card().textContent).toContain('Add to “Knee Cut”');
      await ui.click(ui.button('Include Knee Cut'));
      expect(card().textContent).toContain('Left out');
      expect(card().textContent).not.toContain('Edit notes');
      expect(ui.button('Include Knee Cut').getAttribute('aria-checked')).toBe('false');
      // The count follows the switch.
      expect(ui.container.textContent).toContain('Apply 3 changes');
      await ui.click(ui.button('Include Knee Cut'));
      expect(ui.container.textContent).toContain('Apply 4 changes');

      // Edit notes: the drawn parts give way to the box the label names.
      await ui.click(
        within((e) => e.localName === 'button' && e.textContent === 'Edit notes', 'it'),
      );
      const textarea = within((e) => e.localName === 'textarea', 'the notes box');
      const label = within(
        (e) => e.localName === 'label' && e.textContent === 'Notes',
        'its label',
      );
      expect(label.getAttribute('for')).toBe(textarea.getAttribute('id'));
      expect(focused).toEqual(['textarea']);
      await ui.click(within((e) => e.textContent === 'Done editing', 'Done editing'));
      expect([...card().walk()].some((e) => e.localName === 'textarea')).toBe(false);
      expect(focused).toEqual(['textarea']);
    } finally {
      await ui.cleanup();
      focus.mockRestore();
    }
  });

  it('Details open when a field starts to need a look, and never shut by themselves', async () => {
    const ui = await live(<Harness />);
    try {
      const details = (name: string): FakeElement => {
        let el: FakeElement | null = ui.button(`Include ${name}`);
        while (el !== null && el.localName !== 'article') el = el.parentElement;
        const at = [...(el?.walk() ?? [])].find(
          (e) => cls(e) === 'k-disc__head' && e.textContent.startsWith('Details'),
        );
        if (at === undefined) throw new Error(`no details of ${name}`);
        return at;
      };
      // "guard pass" needs a look: open from the start, and shut only by hand.
      expect(details('Old School').getAttribute('aria-expanded')).toBe('true');
      await ui.click(details('Old School'));
      expect(details('Old School').getAttribute('aria-expanded')).toBe('false');

      expect(details('Crucifix Choke').getAttribute('aria-expanded')).toBe('false');
      await ui.click(details('Crucifix Choke'));
      expect(details('Crucifix Choke').getAttribute('aria-expanded')).toBe('true');
      const type = ui
        .all()
        .filter((e) => e.localName === 'select' && /-type$/.test(e.getAttribute('id') ?? ''))[0];
      if (type === undefined) throw new Error('no Type select');
      const { onChange } = reactProps(type);
      await act(async () => {
        (onChange as (event: unknown) => void)({ target: { value: 'sweep' } });
      });
      expect(details('Crucifix Choke').getAttribute('aria-expanded')).toBe('true');
      expect(details('Crucifix Choke').textContent).toContain('Sweep');
    } finally {
      await ui.cleanup();
    }
  });

  it('the raw note opens and shuts, aria-expanded following', async () => {
    const ui = await live(<Harness />);
    try {
      const raw = ui.find(
        (e) => cls(e) === 'k-disc__head' && e.textContent.startsWith('Your note'),
        'raw toggle',
      );
      const shown = (): FakeElement | undefined => ui.all().find((e) => cls(e) === 'ib-raw');
      expect(raw.getAttribute('aria-expanded')).toBe('false');
      expect(shown()).toBeUndefined();
      await ui.click(raw);
      expect(raw.getAttribute('aria-expanded')).toBe('true');
      // The button names the very block it opened.
      expect(raw.getAttribute('aria-controls')).toBe(shown()?.parentElement?.getAttribute('id'));
      await ui.click(raw);
      expect(shown()).toBeUndefined();
    } finally {
      await ui.cleanup();
    }
  });
});

// ─── Sources (§5, §6.0, §8) ───────────────────────────────────────────────────

describe('inbox sources', () => {
  it('§5: zero inline styles, the kit’s pieces rather than their class strings', () => {
    for (const [file, text] of CODE) {
      expect(count(text, /style=/g), file).toBe(0);
      expect(text, file).not.toContain('CSSProperties');
      expect(text, file).not.toContain('opacity');
      expect(text, file).not.toContain('className="k-card"');
      expect(text, file).not.toContain('className="k-section-label"');
      expect(text, file).not.toMatch(/[▾▸]/);
    }
    expect(read(`${INBOX_DIR}/InboxScreen.tsx`)).toContain("import './inbox.css';");
  });

  it('§8 words: the screens say nothing of their own — every sentence is in inboxCopy.ts', () => {
    for (const [file, text] of CODE) {
      if (!file.endsWith('.tsx')) continue;
      // JSX text of two words or more, or a quoted sentence.
      expect(text.match(/>\s*[A-Z][a-z]+ [a-z][^<{]*</g) ?? [], file).toEqual([]);
    }
  });

  it('inbox.css: ib-* only (a kit part inside one), no opacity, every :hover for pointers', () => {
    const css = code(INBOX_CSS, 'inbox.css');
    expect(css).not.toContain('opacity');
    const outside = css.replace(/@media \(hover: hover\) \{[\s\S]*?\n\}/g, '');
    expect(outside).not.toContain(':hover');
    for (const m of css.matchAll(/([^{}]+)\{/g)) {
      const selector = (m[1] ?? '').trim();
      if (selector.startsWith('@')) continue;
      for (const one of selector.split(/,\n/)) expect(one.trim(), selector).toMatch(/^\.ib-/);
    }
  });

  it('an entry says what it does in words and an icon: no state bar, no hue of its own', () => {
    const css = code(INBOX_CSS, 'inbox.css');
    expect(css).not.toContain('box-shadow');
    // What is added is green, the app's "added": never the "needs you now" accent.
    expect(css).toContain('--ground: color-mix(in oklab, var(--positive) 14%, var(--surface));');
    expect(css).not.toContain('--accent');
    // Every font-size carries its paired line-height.
    for (const m of css.matchAll(/font-size: var\(--fs-([a-z]+)\);\n\s*line-height: ([^;]+);/g)) {
      expect(m[2], m[0]).toBe(`var(--lh-${m[1]})`);
    }
    expect(count(css, /font-size:/g)).toBe(
      count(css, /font-size: var\(--fs-[a-z]+\);\n\s*line-height:/g),
    );
  });
});
