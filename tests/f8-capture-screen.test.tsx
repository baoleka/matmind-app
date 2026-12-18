/**
 * F8 Capture screen (SPEC §7 Capture; phase4 spec C-1..C-8, SM-2). Plain node:
 * the markup through `renderToStaticMarkup` (inside `<MemoryRouter>`), the
 * behaviour through a LIVE render in tests/helpers/fakeDom — typing, the
 * Ctrl / ⌘ + Enter chord, the share-target prefill, Clear, its Undo and the
 * query strip, what stands in the dock, the import error, the keyboard. Dexie
 * never runs: the repo's writes and live queries are pinned through module
 * wraps. Source scans cover what markup cannot show: the inline-style, alias
 * and history-state purges, and capture.css's sizing.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { act, useEffect, useLayoutEffect, useState } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import CaptureScreen, {
  afterSheetEntryPopped,
  isSaveChord,
  SavedPanel,
  saveChordLabel,
  stripShareQuery,
} from '../src/app/screens/capture/CaptureScreen';
import { AttachVideoSheet, attachRows } from '../src/app/screens/capture/AttachVideoSheet';
import { CAPTURE_COPY } from '../src/app/screens/capture/captureCopy';
import { INBOX_COPY } from '../src/app/screens/inbox/inboxCopy';
import { sheetHistoryKey, sheetHistoryState } from '../src/app/ui/kit/Sheet';
import { SignedInShell } from '../src/app/ui/layout/SignedInShell';
import type { AttachCandidate } from '../src/app/screens/capture/attachLogic';
import { HAPTIC_PATTERNS } from '../src/app/pwa/haptics';
import { makeApiError } from '../src/app/api/client';
import { keySequences, SHORTCUTS } from '../src/app/ui/layout/shortcuts';
import { parseVideoUrl, type ParsedVideo } from '../src/shared/video';
import type { InboxItemRow, InboxSource, PositionRow, TechniqueRow } from '../src/shared/types';
import { installFakeDom, reactProps, type FakeElement } from './helpers/fakeDom';
import { code } from './helpers/staticImports';
import { listDir } from './helpers/walk';

const T0 = '2026-09-27T08:00:00.000Z';

const data = vi.hoisted(() => ({
  /** AttachVideoSheet's one live query (positions + techniques). */
  rows: undefined as { positions: PositionRow[]; techniques: TechniqueRow[] } | undefined,
  /** Every createInboxItem call, in order. */
  created: [] as { text: string; source: InboxSource }[],
  /** The pending "Structure now" AI calls: settle one by hand, read its signal. */
  structure: [] as {
    resolve: (proposal: unknown) => void;
    reject: (error: unknown) => void;
    signal: AbortSignal | undefined;
  }[],
  /** The AI call answers late, whatever the abort (fetch rejects on abort by default). */
  answersAfterAbort: false,
  /** Every updateInboxItem call (the proposal a run stores), in order. */
  updates: [] as { id: string; patch: unknown }[],
  /** Hold each updateInboxItem pending until the test lets it finish. */
  holdUpdates: false,
  updateWaits: [] as (() => void)[],
  /** Hold syncBeforeAi (the sync before the AI call) until the test lets it finish. */
  holdSync: false,
  syncWaits: [] as (() => void)[],
  /** Every toast(message, options) call. */
  toasts: [] as { message: string; kind?: unknown; actionLabel?: string; onAction?: () => void }[],
}));

vi.mock('../src/app/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/app/api/client')>();
  return {
    ...actual,
    apiAiStructure: (_body: unknown, signal?: AbortSignal) =>
      new Promise((resolve, reject) => {
        data.structure.push({ resolve, reject, signal });
        // Like fetch: an abort rejects the pending call — unless the test
        // wants the answer that lands after the abort.
        if (data.answersAfterAbort) return;
        signal?.addEventListener('abort', () => {
          reject(new DOMException('The operation was aborted.', 'AbortError'));
        });
      }),
  };
});

vi.mock('../src/app/sync/syncBeforeAi', () => ({
  syncBeforeAi: (): Promise<void> => {
    if (!data.holdSync) return Promise.resolve();
    return new Promise<void>((resolve) => {
      data.syncWaits.push(resolve);
    });
  },
}));

vi.mock('../src/app/ui/kit/Toast', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/app/ui/kit/Toast')>();
  return {
    ...actual,
    toast: (message: string, options: { kind?: unknown; onAction?: () => void } = {}) => {
      data.toasts.push({ message, ...options });
    },
  };
});

vi.mock('dexie-react-hooks', () => ({ useLiveQuery: () => data.rows }));

vi.mock('../src/app/db/repo', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/app/db/repo')>();
  return {
    ...actual,
    useOpenInboxCount: () => undefined,
    updateInboxItem: (id: string, patch: unknown): Promise<void> => {
      data.updates.push({ id, patch });
      if (!data.holdUpdates) return Promise.resolve();
      return new Promise<void>((resolve) => {
        data.updateWaits.push(resolve);
      });
    },
    createInboxItem: async (text: string, source: InboxSource = 'typed'): Promise<InboxItemRow> => {
      data.created.push({ text, source });
      return {
        id: `01J${data.created.length}`,
        raw_text: text,
        source,
        status: 'pending',
        proposal_json: null,
        created_at: '2026-09-27T08:00:00.000Z',
        updated_at: '2026-09-27T08:00:00.000Z',
        deleted_at: null,
      };
    },
  };
});

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const CAPTURE_DIR = 'src/app/screens/capture';
const read = (rel: string): string => readFileSync(join(ROOT, rel), 'utf8');
const count = (s: string, re: RegExp): number => (s.match(re) ?? []).length;

/** plan §3.1 / owner decision O4: filled-accent elements in a rendered body. */
const ACCENT_FILLS = /\bk-fab\b|\bk-btn--primary\b|data-primary/g;

const SCREEN_TSX = read(`${CAPTURE_DIR}/CaptureScreen.tsx`);
const SHEET_TSX = read(`${CAPTURE_DIR}/AttachVideoSheet.tsx`);
const CAPTURE_CSS = read(`${CAPTURE_DIR}/capture.css`);
const CSS_CODE = code(CAPTURE_CSS, 'capture.css');
const TOKENS_CSS = read('src/app/ui/tokens.css');

/** The declarations of the first rule whose prelude is exactly `selector`. */
function ruleOf(css: string, selector: string): string {
  const esc = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?:^|\\n)${esc} \\{([^}]*)\\}`).exec(css)?.[1] ?? '';
}

/** The body of the first `@media <query> { … }` block (up to its closing column-0 brace). */
function mediaBlock(css: string, query: string): string {
  const start = css.indexOf(`@media ${query} {`);
  if (start < 0) return '';
  const end = css.indexOf('\n}', start);
  return css.slice(start, end);
}

function renderCapture(url = '/capture'): string {
  return renderToStaticMarkup(
    <MemoryRouter initialEntries={[url]}>
      <CaptureScreen />
    </MemoryRouter>,
  );
}

function inboxItem(over: Partial<InboxItemRow> = {}): InboxItemRow {
  return {
    id: '01JSAVED',
    raw_text: 'Knee cut: pin the far hip, then hide the far arm',
    source: 'typed',
    status: 'pending',
    proposal_json: null,
    created_at: T0,
    updated_at: T0,
    deleted_at: null,
    ...over,
  };
}

function position(id: string, name: string, sort: number): PositionRow {
  return {
    id,
    name,
    kind: 'position',
    type: null,
    notes_md: '',
    sort_order: sort,
    created_at: T0,
    updated_at: T0,
    deleted_at: null,
  };
}

function technique(id: string, positionId: string, name: string, sort: number): TechniqueRow {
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
    sort_order: sort,
    created_at: T0,
    updated_at: T0,
    deleted_at: null,
  };
}

const YOUTUBE_URL = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ';
const VIDEO: ParsedVideo = (() => {
  const parsed = parseVideoUrl(YOUTUBE_URL);
  if (parsed === null) throw new Error('fixture URL does not parse');
  return parsed;
})();

// ─── Live harness (fake DOM + stubbed window.location / history / navigator) ──

interface WindowStubs {
  search?: string;
  state?: unknown;
  finePointer?: boolean;
  userAgent?: string;
  /** Mount Capture at /capture beside an /inbox stand-in, so a navigation unmounts it. */
  routes?: boolean;
  /** Mount Capture inside the signed-in shell; `setAuthed` flips the sign-in. */
  gate?: SignInGate;
}

interface SignInGate {
  setAuthed: ((authed: boolean) => void) | null;
}

/** App's sign-in swap in small: the shell, and the login screen beside it. */
/** The window's address follows the router's navigations, as BrowserRouter's does. */
function AddressFollows() {
  const at = useLocation();
  useLayoutEffect(() => {
    // The harness's stub (mountCapture), never a real address.
    Object.assign(window.location, { pathname: at.pathname, search: at.search });
  }, [at]);
  return null;
}

function GatedCapture({ onGate }: { onGate: (setAuthed: (authed: boolean) => void) => void }) {
  const [authed, setAuthed] = useState(true);
  useEffect(() => onGate(setAuthed), [onGate]);
  return (
    <>
      <SignedInShell authed={authed}>
        <CaptureScreen />
      </SignedInShell>
      {!authed && <p>Sign in again</p>}
    </>
  );
}

interface Live {
  els: () => FakeElement[];
  find: (pred: (el: FakeElement) => boolean, what: string) => FakeElement;
  /** Every button with its accessible name (aria-label, else its text). */
  buttons: () => { el: FakeElement; name: string }[];
  textarea: () => FakeElement;
  /** Runs an element's React handler inside act and lets the promise chains settle. */
  fire: (el: FakeElement, handler: string, event?: unknown) => Promise<void>;
  replaceState: ReturnType<typeof vi.fn>;
  vibrate: ReturnType<typeof vi.fn>;
  text: () => string;
  close: () => void;
}

const settle = (): Promise<void> =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

async function mountCapture(url: string, stubs: WindowStubs = {}): Promise<Live> {
  const dom = installFakeDom();
  const navigatorBefore = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const vibrate = vi.fn(() => true);
  Object.defineProperty(globalThis, 'navigator', {
    value: { vibrate, onLine: true, userAgent: stubs.userAgent ?? 'Mozilla/5.0 (X11; Linux)' },
    configurable: true,
  });
  const location = { pathname: '/capture', search: stubs.search ?? '', hash: '' };
  const history: { state: unknown; replaceState: ReturnType<typeof vi.fn> } = {
    state: stubs.state ?? null,
    replaceState: vi.fn((state: unknown, _unused: string, next: string) => {
      history.state = state;
      const [path = '', query = ''] = next.split('?');
      location.pathname = path;
      location.search = query === '' ? '' : `?${query}`;
    }),
  };
  const matches = stubs.finePointer ?? false;
  Object.assign(globalThis.window, {
    location,
    history,
    matchMedia: () => ({
      matches,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }),
  });

  const { createRoot } = await import('react-dom/client');
  const container = dom.document.createElement('div');
  const root = createRoot(container as unknown as Element);
  await act(async () => {
    root.render(
      <MemoryRouter initialEntries={[url]}>
        <AddressFollows />
        {stubs.gate !== undefined ? (
          <GatedCapture
            onGate={(setAuthed) => {
              if (stubs.gate !== undefined) stubs.gate.setAuthed = setAuthed;
            }}
          />
        ) : stubs.routes === true ? (
          <Routes>
            <Route path="/capture" element={<CaptureScreen />} />
            <Route path="/inbox" element={<p>The inbox screen</p>} />
          </Routes>
        ) : (
          <CaptureScreen />
        )}
      </MemoryRouter>,
    );
  });
  await settle();

  const els = (): FakeElement[] => [...container.walk()];
  const find = (pred: (el: FakeElement) => boolean, what: string): FakeElement => {
    const el = els().find(pred);
    if (el === undefined) throw new Error(`no ${what}`);
    return el;
  };
  return {
    els,
    find,
    buttons: () =>
      els()
        .filter((el) => el.localName === 'button')
        .map((el) => ({ el, name: el.getAttribute('aria-label') ?? el.textContent })),
    textarea: () => find((el) => el.localName === 'textarea', 'the draft textarea'),
    fire: async (el, handler, event) => {
      const fn = reactProps(el)[handler];
      if (typeof fn !== 'function') throw new Error(`no ${handler} on <${el.localName}>`);
      await act(async () => {
        (fn as (e: unknown) => void)(event);
      });
      await settle();
    },
    replaceState: history.replaceState,
    vibrate,
    text: () => container.textContent,
    close: () => {
      act(() => root.unmount());
      dom.uninstall();
      if (navigatorBefore !== undefined) {
        Object.defineProperty(globalThis, 'navigator', navigatorBefore);
      } else {
        Reflect.deleteProperty(globalThis, 'navigator');
      }
    },
  };
}

/** A keydown as React hands it to onKeyDown. */
function keydown(key: string, mods: { ctrl?: boolean; meta?: boolean; composing?: boolean } = {}) {
  return {
    key,
    ctrlKey: mods.ctrl === true,
    metaKey: mods.meta === true,
    nativeEvent: { isComposing: mods.composing === true },
    preventDefault: vi.fn(),
  };
}

const named = (live: Live, needle: string) =>
  live.buttons().filter((b) => b.name.toLowerCase().includes(needle.toLowerCase()));

const dockOf = (live: Live): FakeElement =>
  live.find((el) => (el.getAttribute('class') ?? '').startsWith('k-dock'), 'the dock');

/** What stands in the dock above Save: the note just saved, a video to attach. */
const panels = (live: Live): FakeElement[] =>
  live.els().filter((el) => el.getAttribute('class') === 'k-box cp-note');

/** The saved panel's cross. */
const dismiss = (live: Live): FakeElement => {
  const [close] = live.buttons().filter((b) => b.name === CAPTURE_COPY.dismiss);
  if (close === undefined) throw new Error('no Close');
  return close.el;
};

afterEach(() => {
  data.rows = undefined;
  data.created = [];
  data.structure = [];
  data.toasts = [];
  data.answersAfterAbort = false;
  data.updates = [];
  data.holdUpdates = false;
  data.updateWaits = [];
  data.holdSync = false;
  data.syncWaits = [];
});

// ─── C-1 / C-4: the draft ─────────────────────────────────────────────────────

describe('the draft textarea (C-1, C-4, SM-2)', () => {
  const html = renderCapture();
  const tag = /<textarea[^>]*>/.exec(html)?.[0] ?? '';

  it('is k-input cp-draft, named "Capture note", with no inline height', () => {
    expect(tag).toContain('class="k-input cp-draft"');
    expect(tag).toContain('aria-label="Capture note"');
    expect(tag).not.toContain('style=');
    expect(code(SCREEN_TSX, 'CaptureScreen.tsx')).not.toMatch(/minHeight|42vh/);
    expect(CSS_CODE).not.toContain('42vh');
  });

  it('asks for sentence caps and spellcheck, no autocomplete, and keeps autoFocus', () => {
    // HTML attribute names are case-insensitive (React 19 serialises the camelCase prop name).
    expect(tag).toMatch(/autocapitalize="sentences"/i);
    expect(tag).toMatch(/spellcheck="true"/i);
    expect(tag).toMatch(/autocomplete="off"/i);
    expect(tag).toContain('autofocus=""');
    expect(code(SCREEN_TSX, 'CaptureScreen.tsx')).toMatch(
      /<textarea[\s\S]*?\bautoFocus\b[\s\S]*?\/>/,
    );
  });

  it('one focus mechanism on mount: no imperative focus() effect beside autoFocus', () => {
    const src = code(SCREEN_TSX, 'CaptureScreen.tsx');
    // The share-target merge, the unmount cancel of a pending post-attach
    // departure; the saved panel's unmount cancel of its structuring, the
    // two refs it reads its props through and its hold sent up; and (a layout
    // effect) the way a Clear's Undo reaches Capture — none touches focus.
    expect(count(src, /useEffect\(/g)).toBe(6);
    expect(count(src, /useLayoutEffect\(/g)).toBe(1);
    expect(src).toContain('useEffect(() => () => leaveRef.current?.(), []);');
    for (const effect of src.split(/use(?:Layout)?Effect\(/).slice(1)) {
      const body = effect.slice(0, effect.search(/,\s*\[[^\]]*\]\);/));
      expect(body.length).toBeGreaterThan(0);
      expect(body).not.toContain('.focus(');
    }
    expect(src).not.toMatch(/useEffect\(\(\) => \{\s*textareaRef\.current\?\.focus\(\)/);
    // Clear still hands focus back to the draft (an action, not a mount effect).
    expect(src).toMatch(/const clear = \(\): void => \{[\s\S]*?textareaRef\.current\?\.focus\(\);/);
  });

  it('has the screen: it fills the page down to the dock, then grows with its text', () => {
    const rule = ruleOf(CSS_CODE, '.k-input.cp-draft');
    // The page is a column when it has a dock (tokens.css), and the note its one
    // part that stretches; past the screen it grows and the page scrolls.
    expect(ruleOf(TOKENS_CSS, '.k-screen:has(> .k-dock)')).toContain('flex-direction: column;');
    expect(rule).toContain('flex: 1 0 auto;');
    expect(rule).toContain('field-sizing: content;');
    expect(rule).toContain('min-height: 8lh;');
    expect(rule).toContain('resize: none;');
    expect(rule).not.toContain('max-height');
    // The kit's own size: 16 px and up, or iOS zooms the page on focus.
    expect(rule).not.toContain('font-size');
    expect(rule).toContain('line-height: var(--lh-body);');
    expect(ruleOf(TOKENS_CSS, '.k-input')).toContain('font-size: var(--fs-body);');
  });

  it('keeps the caret clear of the dock while the draft has focus', () => {
    expect(ruleOf(CSS_CODE, 'html:has(.cp-draft:focus)')).toMatch(
      /scroll-padding-bottom: calc\(var\(--bar-h\) \+ [0-9.]+rem\);/,
    );
  });
});

// ─── C-2: the dock ────────────────────────────────────────────────────────────

describe('the dock (C-2, SM-2)', () => {
  const html = renderCapture();
  const dock = html.slice(html.indexOf('<div class="k-dock cp-dock">'));

  it('an empty page: Save to inbox alone (lg, full, disabled)', () => {
    const buttons = [...dock.matchAll(/<button[^>]*>([\s\S]*?)<\/button>/g)];
    expect(buttons.map((m) => (m[1] ?? '').replace(/<[^>]+>/g, ''))).toEqual(['Save to inbox']);
    const save = buttons[0]?.[0] ?? '';
    expect(save).toContain('class="k-btn k-btn--primary k-btn--full k-btn--lg"');
    expect(save).toContain('disabled=""');
    // plan §3.1 / O4: Save is the body's one filled button.
    expect(count(html, ACCENT_FILLS)).toBe(1);
    // SSR: no fine pointer, so no chord hint; no draft, so no Clear.
    expect(html).not.toContain('cp-save__hint');
    expect(html).not.toContain('Clear');
  });

  it('Import is in the header, by its icon; its name says the files it reads, the picker offers them', () => {
    const head = html.slice(html.indexOf('<header'), html.indexOf('</header>'));
    expect(head).toContain(`aria-label="${CAPTURE_COPY.importFile}"`);
    expect(head).toContain('lucide-file-up');
    for (const ext of ['.md', '.txt', '.docx']) expect(CAPTURE_COPY.importFile, ext).toContain(ext);
    const input = /<input[^>]*type="file"[^>]*>/.exec(html)?.[0] ?? '';
    expect(input).toContain('accept=".md,.txt,.docx,text/markdown,text/plain"');
  });

  it('is the kit’s dock: it sticks above the tab bar, and the folder has no bar of its own', () => {
    const rule = ruleOf(TOKENS_CSS, '.k-dock');
    expect(rule).toContain('position: sticky;');
    // A pixel under the bar, so no hairline of the page shows between the two.
    expect(rule).toContain('bottom: calc(var(--bar-h) - 1px);');
    expect(CSS_CODE).not.toContain('position: sticky');
  });

  it('nothing in it moves the note: a panel, an offer or an error stands above Save', () => {
    const src = code(SCREEN_TSX, 'CaptureScreen.tsx');
    const at = [
      '<textarea',
      '<Dock',
      '<SavedPanel\n            key=',
      'CAPTURE_COPY.videoHint',
      'role="alert" className="cp-error">\n            {barError}',
      '{CAPTURE_COPY.save}',
    ];
    const places = at.map((part) => src.lastIndexOf(part));
    expect(places).not.toContain(-1);
    expect([...places].sort((a, b) => a - b)).toEqual(places);
  });

  it('rides above the keyboard only because the viewport resizes the content', () => {
    expect(read('index.html')).toMatch(/content="[^"]*interactive-widget=resizes-content/);
  });

  it('the hidden file input is class cp-file (display: none), not an inline style', () => {
    const input = /<input[^>]*type="file"[^>]*>/.exec(html)?.[0] ?? '';
    expect(input).toContain('class="cp-file"');
    expect(input).toContain('aria-hidden="true"');
    expect(input).toContain('tabindex="-1"');
    expect(input).not.toContain('style=');
    expect(ruleOf(CSS_CODE, '.cp-file')).toContain('display: none;');
  });

  it('the whole screen renders without a single inline style', () => {
    expect(html).not.toContain('style=');
  });
});

// ─── C-3: Ctrl / ⌘ + Enter ────────────────────────────────────────────────────

describe('the save chord (C-3)', () => {
  it('isSaveChord: Enter with Ctrl or ⌘, never bare, never mid-composition', () => {
    const k = (key: string, ctrlKey = false, metaKey = false, isComposing = false) => ({
      key,
      ctrlKey,
      metaKey,
      isComposing,
    });
    expect(isSaveChord(k('Enter', true))).toBe(true);
    expect(isSaveChord(k('Enter', false, true))).toBe(true);
    expect(isSaveChord(k('Enter'))).toBe(false);
    expect(isSaveChord(k('s', true))).toBe(false);
    expect(isSaveChord(k('Enter', true, false, true))).toBe(false);
  });

  it('the shortcuts sheet lists the chord it binds, scoped to one screen', () => {
    const row = SHORTCUTS.find((s) => s.label === 'Capture: save the draft');
    expect(row).toEqual({
      keys: 'Control+Enter / Meta+Enter',
      label: 'Capture: save the draft',
      scope: 'screen',
    });
    for (const [combo = ''] of keySequences(row?.keys ?? '')) {
      const [modifier, key = ''] = combo.split('+');
      expect(
        isSaveChord({ key, ctrlKey: modifier === 'Control', metaKey: modifier === 'Meta' }),
      ).toBe(true);
    }
  });

  it('saveChordLabel: ⌘ on Apple hardware, Ctrl elsewhere', () => {
    expect(saveChordLabel('Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5)')).toBe('⌘↵');
    expect(saveChordLabel('Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X)')).toBe('⌘↵');
    expect(saveChordLabel('Mozilla/5.0 (Windows NT 10.0; Win64; x64)')).toBe('Ctrl+↵');
    expect(saveChordLabel('')).toBe('Ctrl+↵');
  });

  it('the handler is the Save button’s: preventDefault, haptic confirm, void save()', () => {
    const src = code(SCREEN_TSX, 'CaptureScreen.tsx');
    expect(src).toContain('onKeyDown={onDraftKeyDown}');
    const handler = /const onDraftKeyDown = [\s\S]*?\n {2}\};/.exec(src)?.[0] ?? '';
    expect(handler).toContain('event.preventDefault();');
    expect(handler).toContain("haptic('confirm');");
    expect(handler).toContain('void save();');
    expect(src).toMatch(/onClick=\{\(\) => void save\(\)\}/);
  });

  it('live: Ctrl+Enter saves the typed draft once, confirms, and shows the saved panel', async () => {
    const live = await mountCapture('/capture');
    try {
      await live.fire(live.textarea(), 'onChange', {
        target: { value: 'Knee cut: pin the far hip' },
      });
      expect(named(live, 'Clear')).toHaveLength(1);

      const plain = keydown('Enter');
      await live.fire(live.textarea(), 'onKeyDown', plain);
      expect(plain.preventDefault).not.toHaveBeenCalled();
      expect(data.created).toEqual([]);

      const chord = keydown('Enter', { ctrl: true });
      await live.fire(live.textarea(), 'onKeyDown', chord);
      expect(chord.preventDefault).toHaveBeenCalledTimes(1);
      expect(data.created).toEqual([{ text: 'Knee cut: pin the far hip', source: 'typed' }]);
      expect(live.vibrate.mock.calls).toEqual([[HAPTIC_PATTERNS.confirm]]);
      // The note is empty again, what was saved stands in the dock; nothing to
      // strip at a clean /capture.
      expect(reactProps(live.textarea()).value).toBe('');
      expect(live.text()).toContain('Saved to inbox');
      expect(named(live, 'View in inbox')).toHaveLength(1);
      expect(live.replaceState).not.toHaveBeenCalled();

      // An empty draft: the chord is swallowed, nothing saves, nothing buzzes.
      const empty = keydown('Enter', { meta: true });
      await live.fire(live.textarea(), 'onKeyDown', empty);
      expect(empty.preventDefault).toHaveBeenCalledTimes(1);
      expect(data.created).toHaveLength(1);
      expect(live.vibrate).toHaveBeenCalledTimes(1);

      // ⌘ + Enter saves too; an IME composition's Enter never does.
      await live.fire(live.textarea(), 'onChange', { target: { value: 'Frames first' } });
      await live.fire(
        live.textarea(),
        'onKeyDown',
        keydown('Enter', { meta: true, composing: true }),
      );
      expect(data.created).toHaveLength(1);
      await live.fire(live.textarea(), 'onKeyDown', keydown('Enter', { meta: true }));
      expect(data.created.map((c) => c.text)).toEqual([
        'Knee cut: pin the far hip',
        'Frames first',
      ]);
    } finally {
      live.close();
    }
  });

  it('live: the hint shows only with a fine pointer, spelled for the platform', async () => {
    const touch = await mountCapture('/capture');
    try {
      expect(
        touch.els().some((el) => (el.getAttribute('class') ?? '').includes('cp-save__hint')),
      ).toBe(false);
    } finally {
      touch.close();
    }
    const mac = await mountCapture('/capture', {
      finePointer: true,
      userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5)',
    });
    try {
      const hint = mac.find(
        (el) => (el.getAttribute('class') ?? '').includes('cp-save__hint'),
        'hint',
      );
      expect(hint.textContent).toBe('⌘↵ to save');
      expect(dockOf(mac).contains(hint)).toBe(true);
    } finally {
      mac.close();
    }
  });
});

// ─── C-8 / SR-6: the share query strip keeps the router's history state ───────

describe('stripShareQuery (C-8, SR-6)', () => {
  it('spreads window.history.state and keeps the guard; no null writer in the folder', () => {
    const fn = /export function stripShareQuery\(\): void \{[\s\S]*?\n\}/.exec(SCREEN_TSX)?.[0];
    expect(fn).toBeDefined();
    expect(fn).toContain("if (window.location.search !== '') {");
    expect(fn).toMatch(/replaceState\(\s*\{\s*\.\.\.window\.history\.state\s*\}/);
    expect(fn).toMatch(/window\.location\.pathname \+ window\.location\.hash/);
    for (const file of listDir(join(ROOT, CAPTURE_DIR))) {
      expect(read(`${CAPTURE_DIR}/${file}`), file).not.toMatch(
        /history\.(replace|push)State\(\s*null\b/,
      );
    }
  });

  it('live: a clean URL is left alone; a share query goes, the state survives as a copy', async () => {
    const dom = installFakeDom();
    const state = { usr: null, key: 'k7x2', idx: 3 };
    const replaceState = vi.fn();
    const location = { pathname: '/capture', search: '', hash: '#top' };
    Object.assign(globalThis.window, { location, history: { state, replaceState } });
    try {
      stripShareQuery();
      expect(replaceState).not.toHaveBeenCalled();
      location.search = '?text=hello&title=T';
      stripShareQuery();
      expect(replaceState).toHaveBeenCalledTimes(1);
      const [next, unused, url] = replaceState.mock.calls[0] ?? [];
      expect(next).toEqual(state);
      expect(next).not.toBe(state);
      expect(unused).toBe('');
      expect(url).toBe('/capture#top');
      // A null state (a raw entry) becomes {}, never null.
      Object.assign(globalThis.window, { history: { state: null, replaceState } });
      stripShareQuery();
      expect(replaceState.mock.calls[1]?.[0]).toEqual({});
    } finally {
      dom.uninstall();
    }
  });

  it('live SM-2: the share prefill, one Save to inbox, one Clear; Clear strips the query', async () => {
    const state = { usr: null, key: 'share1', idx: 4 };
    const live = await mountCapture('/capture?text=hello&title=T', {
      search: '?text=hello&title=T',
      state,
    });
    try {
      const textarea = live.textarea();
      expect(textarea.getAttribute('aria-label')).toBe('Capture note');
      expect(reactProps(textarea).value).toBe('T\nhello');
      expect(named(live, 'Save to inbox').map((b) => b.name)).toEqual(['Save to inbox']);
      const clear = named(live, 'Clear');
      expect(clear.map((b) => b.name)).toEqual(['Clear draft']);

      await live.fire(clear[0]?.el as FakeElement, 'onClick');
      expect(live.replaceState).toHaveBeenCalledTimes(1);
      const [next, , url] = live.replaceState.mock.calls[0] ?? [];
      expect(next).toEqual({ usr: null, key: 'share1', idx: 4 });
      expect(url).toBe('/capture');
      expect(reactProps(live.textarea()).value).toBe('');
      expect(named(live, 'Clear')).toEqual([]);
    } finally {
      live.close();
    }
  });

  it('live: Clear can be undone, over what was typed since, and the source comes back with it', async () => {
    const search = `?text=${encodeURIComponent('Shared: knee cut')}`;
    const live = await mountCapture(`/capture${search}`, { search });
    try {
      await live.fire(named(live, 'Clear')[0]?.el as FakeElement, 'onClick');
      const [said] = data.toasts;
      expect(said).toMatchObject({ message: 'Draft cleared.', actionLabel: 'Undo' });
      await live.fire(live.textarea(), 'onChange', { target: { value: 'And the far hip' } });
      await act(async () => said?.onAction?.());
      expect(reactProps(live.textarea()).value).toBe('Shared: knee cut\nAnd the far hip');
      await live.fire(live.textarea(), 'onKeyDown', keydown('Enter', { ctrl: true }));
      expect(data.created.map((c) => c.source)).toEqual(['share']);
    } finally {
      live.close();
    }
  });

  it('live: an Undo tapped once Capture is left brings the draft back, on Capture (review 2026-12-17, B3)', async () => {
    const live = await mountCapture('/capture', { routes: true });
    try {
      await live.fire(live.textarea(), 'onChange', { target: { value: 'A draft I want back' } });
      await live.fire(named(live, 'Clear')[0]?.el as FakeElement, 'onClick');
      const [said] = data.toasts;
      expect(said).toMatchObject({ message: 'Draft cleared.', actionLabel: 'Undo' });
      // Off to the Inbox while the toast is up: Capture goes.
      await live.fire(named(live, 'Inbox')[0]?.el as FakeElement, 'onClick');
      expect(live.text()).toContain('The inbox screen');
      await act(async () => said?.onAction?.());
      await settle();
      expect(live.text()).not.toContain('The inbox screen');
      expect(reactProps(live.textarea()).value).toBe('A draft I want back');
      // Once: the next Capture opens empty.
      await live.fire(named(live, 'Inbox')[0]?.el as FakeElement, 'onClick');
      expect(live.text()).toContain('The inbox screen');
    } finally {
      live.close();
    }
  });

  it('live: an Undo tapped on the sign-in screen over Capture brings the draft back as it shows (review 2026-12-17)', async () => {
    const gate: SignInGate = { setAuthed: null };
    const live = await mountCapture('/capture', { gate });
    try {
      await live.fire(live.textarea(), 'onChange', { target: { value: 'A draft I want back' } });
      await live.fire(named(live, 'Clear')[0]?.el as FakeElement, 'onClick');
      const [said] = data.toasts;
      // A 401 hides the shell; the toast, outside it, is still there.
      await act(async () => {
        gate.setAuthed?.(false);
      });
      expect(live.text()).toContain('Sign in again');
      await act(async () => said?.onAction?.());
      await settle();
      await act(async () => {
        gate.setAuthed?.(true);
      });
      await settle();
      expect(reactProps(live.textarea()).value).toBe('A draft I want back');
    } finally {
      live.close();
    }
  });

  it('live: a second Clear takes the first one’s toast: its Undo brings back the second draft (review 2026-12-17)', async () => {
    const live = await mountCapture('/capture');
    try {
      await live.fire(live.textarea(), 'onChange', { target: { value: 'The first draft' } });
      await live.fire(named(live, 'Clear')[0]?.el as FakeElement, 'onClick');
      await live.fire(live.textarea(), 'onChange', { target: { value: 'The second draft' } });
      await live.fire(named(live, 'Clear')[0]?.el as FakeElement, 'onClick');
      const [first, second] = data.toasts;
      // One keyed toast: the second replaces the first (kit Toast `replace`).
      expect(first).toMatchObject({ key: 'capture-cleared', replace: true });
      expect(second).toMatchObject({ key: 'capture-cleared', replace: true });
      await act(async () => second?.onAction?.());
      expect(reactProps(live.textarea()).value).toBe('The second draft');
    } finally {
      live.close();
    }
  });
});

// ─── C-8 follow-up: a pure-link attach strips the share entry itself ─────────

interface SimEntry {
  url: string;
  state: unknown;
}

/**
 * A session history over the fake DOM's window: push/replace are synchronous,
 * back() traverses on the next task and fires popstate (as browsers do).
 */
function simulateHistory(first: SimEntry) {
  const dom = installFakeDom();
  const entries: SimEntry[] = [first];
  let index = 0;
  const pops = new Set<() => void>();
  const location = { pathname: '', search: '', hash: '' };
  const current = (): SimEntry => entries[index] as SimEntry;
  const sync = (): void => {
    const [path = '', query = ''] = current().url.split('?');
    location.pathname = path;
    location.search = query === '' ? '' : `?${query}`;
  };
  const history = {
    get state(): unknown {
      return current().state;
    },
    pushState: vi.fn((state: unknown, _unused: string, url?: string) => {
      const at = current().url;
      entries.splice(index + 1);
      entries.push({ state, url: url ?? at });
      index += 1;
      sync();
    }),
    replaceState: vi.fn((state: unknown, _unused: string, url?: string) => {
      entries[index] = { state, url: url ?? current().url };
      sync();
    }),
    back: (): void => {
      setTimeout(() => {
        if (index === 0) return;
        index -= 1;
        sync();
        for (const listener of [...pops]) listener();
      }, 0);
    },
  };
  sync();
  Object.assign(globalThis.window, {
    location,
    history,
    addEventListener: (type: string, listener: () => void) => {
      if (type === 'popstate') pops.add(listener);
    },
    removeEventListener: (type: string, listener: () => void) => {
      if (type === 'popstate') pops.delete(listener);
    },
  });
  return {
    history,
    location,
    pops,
    entries: (): SimEntry[] => entries.map((e) => ({ ...e })),
    index: (): number => index,
    uninstall: (): void => dom.uninstall(),
  };
}

describe('afterSheetEntryPopped (C-8 follow-up: attach, then Back)', () => {
  const SHARE_URL = `/capture?url=${encodeURIComponent(YOUTUBE_URL)}`;
  const LANDING = { usr: null, key: 'share', idx: 0 };

  afterEach(() => {
    vi.useRealTimers();
  });

  it('source: the pure-link branch strips and navigates only inside the wait', () => {
    const fn = /const onVideoAttached = [\s\S]*?\n {2}\};/.exec(SCREEN_TSX)?.[0] ?? '';
    const pure = /if \(remaining === ''\) \{([\s\S]*?)\} else \{/.exec(fn)?.[1] ?? '';
    expect(pure).toMatch(
      /afterSheetEntryPopped\(\(\) => \{[\s\S]*stripShareQuery\(\);[\s\S]*navigate\(/,
    );
    expect(pure.slice(0, pure.indexOf('afterSheetEntryPopped('))).not.toContain('stripShareQuery');
    expect(SCREEN_TSX).toContain('useEffect(() => () => leaveRef.current?.(), []);');
  });

  it('live: the strip lands on the share entry, the sheet entry is gone, Back is clean', () => {
    vi.useFakeTimers();
    const sim = simulateHistory({ url: SHARE_URL, state: LANDING });
    try {
      // The attach sheet opens: Sheet pushes its entry over the landing.
      sim.history.pushState(sheetHistoryState(window.history.state, 'attach-video'), '');
      const navigate = vi.fn((to: string) => {
        sim.history.pushState({ usr: null, key: 'tech', idx: 1 }, '', to);
      });
      // onVideoAttached's pure-link branch …
      afterSheetEntryPopped(() => {
        stripShareQuery();
        navigate('/technique/ankle_pick');
      });
      expect(sim.history.replaceState).not.toHaveBeenCalled();
      expect(sim.pops.size).toBe(1);
      // … then the sheet unmounts while its entry is current and pops it.
      window.history.back();
      vi.advanceTimersByTime(0);

      expect(navigate).toHaveBeenCalledTimes(1);
      expect(sim.pops.size).toBe(0);
      expect(sim.entries()).toEqual([
        { url: '/capture', state: LANDING },
        { url: '/technique/ankle_pick', state: { usr: null, key: 'tech', idx: 1 } },
      ]);
      // Back from the owner: a clean Capture, no sheet marker to skip.
      window.history.back();
      vi.advanceTimersByTime(0);
      expect(sim.index()).toBe(0);
      expect(window.location.search).toBe('');
      expect(sheetHistoryKey(window.history.state)).toBeNull();
      vi.advanceTimersByTime(5000);
      expect(navigate).toHaveBeenCalledTimes(1);
    } finally {
      sim.uninstall();
    }
  });

  it('contrast: stripping while the sheet entry is current leaves the share URL behind', () => {
    const sim = simulateHistory({ url: SHARE_URL, state: LANDING });
    try {
      sim.history.pushState(sheetHistoryState(window.history.state, 'attach-video'), '');
      stripShareQuery();
      const [landing, sheet] = sim.entries();
      expect(landing?.url).toBe(SHARE_URL);
      expect(sheetHistoryKey(sheet?.state)).toBe('attach-video');
    } finally {
      sim.uninstall();
    }
  });

  it('a plain entry runs at once; a leftover sheet entry keeps waiting; one run only', () => {
    vi.useFakeTimers();
    const sim = simulateHistory({ url: '/capture', state: LANDING });
    try {
      const now = vi.fn();
      afterSheetEntryPopped(now);
      expect(now).toHaveBeenCalledTimes(1);
      expect(sim.pops.size).toBe(0);

      sim.history.pushState(sheetHistoryState(LANDING, 'other-sheet'), '');
      sim.history.pushState(sheetHistoryState(LANDING, 'attach-video'), '');
      const then = vi.fn();
      afterSheetEntryPopped(then);
      window.history.back();
      vi.advanceTimersByTime(0);
      // Landed on another sheet's leftover: the skipper's next back() is awaited.
      expect(sheetHistoryKey(window.history.state)).toBe('other-sheet');
      expect(then).not.toHaveBeenCalled();
      window.history.back();
      vi.advanceTimersByTime(0);
      expect(then).toHaveBeenCalledTimes(1);
      for (const listener of [...sim.pops]) listener();
      vi.advanceTimersByTime(5000);
      expect(then).toHaveBeenCalledTimes(1);
    } finally {
      sim.uninstall();
    }
  });

  it('the fallback runs once when no pop comes; the canceller stops everything', () => {
    vi.useFakeTimers();
    const sim = simulateHistory({ url: SHARE_URL, state: LANDING });
    try {
      sim.history.pushState(sheetHistoryState(LANDING, 'attach-video'), '');
      const late = vi.fn();
      afterSheetEntryPopped(late, 1000);
      vi.advanceTimersByTime(999);
      expect(late).not.toHaveBeenCalled();
      vi.advanceTimersByTime(1);
      expect(late).toHaveBeenCalledTimes(1);
      expect(sim.pops.size).toBe(0);

      const cancelled = vi.fn();
      const cancel = afterSheetEntryPopped(cancelled);
      cancel();
      expect(sim.pops.size).toBe(0);
      window.history.back();
      vi.advanceTimersByTime(5000);
      expect(cancelled).not.toHaveBeenCalled();
    } finally {
      sim.uninstall();
    }
  });
});

// ─── C-5: saved panel, video offer, import error ──────────────────────────────

describe('the saved panel, the video offer and the import error (C-5, SM-2)', () => {
  it('SavedPanel: what was saved, a cross, and the two things to do next', () => {
    const html = renderToStaticMarkup(
      <MemoryRouter>
        <SavedPanel item={inboxItem()} onDismiss={() => undefined} />
      </MemoryRouter>,
    );
    expect(html.startsWith('<section class="k-box cp-note" aria-label="Saved to inbox">')).toBe(
      true,
    );
    expect(count(html, />Saved to inbox</g)).toBe(1);
    expect(html).toContain('<strong class="cp-note__title">Saved to inbox</strong>');
    expect(html).toContain('<p class="cp-note__text">Knee cut: pin the far hip');
    expect(html).toContain('lucide-circle-check');
    const buttons = [...html.matchAll(/<button([^>]*)>([\s\S]*?)<\/button>/g)].map(
      (m) => /aria-label="([^"]+)"/.exec(m[1] ?? '')?.[1] ?? (m[2] ?? '').replace(/<[^>]+>/g, ''),
    );
    expect(buttons).toEqual(['Close', 'Structure now', 'View in inbox']);
    expect(html).not.toContain('style=');
  });

  it('the panel adds no filled button — Structure now is secondary (O4)', () => {
    const html = renderToStaticMarkup(
      <MemoryRouter>
        <SavedPanel item={inboxItem()} onDismiss={() => undefined} />
      </MemoryRouter>,
    );
    expect(html).toMatch(
      /<button type="button" class="k-btn k-btn--secondary"[^>]*>Structure now<\/button>/,
    );
    expect(count(html, ACCENT_FILLS)).toBe(0);
  });

  it('live: one filled button — Save to inbox — before, after a save and while typing again', async () => {
    const live = await mountCapture('/capture');
    /** The live body's filled buttons, by accessible name. */
    const fills = (): string[] =>
      live
        .els()
        .filter((el) => {
          const cls = el.getAttribute('class') ?? '';
          return /\b(k-fab|k-btn--primary)\b/.test(cls) || el.getAttribute('data-primary') !== null;
        })
        .map((el) => el.getAttribute('aria-label') ?? el.textContent);
    try {
      expect(fills()).toEqual(['Save to inbox']);
      await live.fire(live.textarea(), 'onChange', {
        target: { value: 'Knee cut: pin the far hip' },
      });
      await live.fire(live.textarea(), 'onKeyDown', keydown('Enter', { ctrl: true }));
      // The saved state: the panel (AI on by default) above the empty draft's Save.
      expect(live.text()).toContain('Saved to inbox');
      expect(named(live, 'Structure now')).toHaveLength(1);
      expect(fills()).toEqual(['Save to inbox']);
      // A second note begun: the panel goes (it no longer covers the note being
      // typed: review 2026-12-17, B2); Save is live, still the one fill.
      await live.fire(live.textarea(), 'onChange', { target: { value: 'Frames first' } });
      expect(live.text()).not.toContain('Saved to inbox');
      expect(fills()).toEqual(['Save to inbox']);
    } finally {
      live.close();
    }
  });

  it('live: the next note begun closes the saved panel, but not while it structures (review 2026-12-17, B2)', async () => {
    const live = await mountCapture('/capture');
    try {
      await live.fire(live.textarea(), 'onChange', { target: { value: 'Note A' } });
      await live.fire(live.textarea(), 'onKeyDown', keydown('Enter', { ctrl: true }));
      expect(live.text()).toContain('Saved to inbox');
      // Spaces are not a note yet.
      await live.fire(live.textarea(), 'onChange', { target: { value: '  ' } });
      expect(live.text()).toContain('Saved to inbox');
      const [structure] = named(live, 'Structure now');
      if (structure === undefined) throw new Error('no Structure now');
      await live.fire(structure.el, 'onClick');
      // Asked for: it stays while the AI works, its answer still to come.
      await live.fire(live.textarea(), 'onChange', { target: { value: 'Note B' } });
      expect(live.text()).toContain('Saved to inbox');
      expect(data.structure[0]?.signal?.aborted).toBe(false);
      // Closed by hand: the run stops, and settles before the page goes.
      const [close] = named(live, CAPTURE_COPY.dismiss);
      if (close === undefined) throw new Error('no close');
      await live.fire(close.el, 'onClick');
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
      expect(data.structure[0]?.signal?.aborted).toBe(true);
    } finally {
      live.close();
    }
  });

  it('live: structured while the next note is typed, Capture stays — the note is never lost (review 2026-12-17)', async () => {
    const live = await mountCapture('/capture', { routes: true });
    const panelClass = (): string =>
      live
        .find((el) => el.getAttribute('aria-label') === CAPTURE_COPY.saved, 'the panel')
        .getAttribute('class') ?? '';
    try {
      await live.fire(live.textarea(), 'onChange', { target: { value: 'Note A' } });
      await live.fire(live.textarea(), 'onKeyDown', keydown('Enter', { ctrl: true }));
      const [structure] = named(live, 'Structure now');
      if (structure === undefined) throw new Error('no Structure now');
      await live.fire(structure.el, 'onClick');
      expect(panelClass()).not.toContain('cp-note--compact');
      // The next note begun: the panel holds on one line.
      await live.fire(live.textarea(), 'onChange', { target: { value: 'Note B: the knee' } });
      expect(panelClass()).toContain('cp-note--compact');
      await act(async () => {
        data.structure[0]?.resolve({ entries: [] });
      });
      await settle();
      // Stored, and no departure: the note being typed is still here.
      expect(data.updates).toHaveLength(1);
      expect(live.text()).not.toContain('The inbox screen');
      expect(reactProps(live.textarea()).value).toBe('Note B: the knee');
      expect(live.text()).toContain(CAPTURE_COPY.structured);
      // It stays to be read while the note goes on; no Structure now again.
      await live.fire(live.textarea(), 'onChange', { target: { value: 'Note B: the knee cut' } });
      expect(live.text()).toContain(CAPTURE_COPY.structured);
      await live.fire(live.textarea(), 'onChange', { target: { value: '' } });
      expect(panelClass()).not.toContain('cp-note--compact');
      expect(named(live, 'Structure now')).toEqual([]);
      expect(named(live, CAPTURE_COPY.view)).toHaveLength(1);
    } finally {
      live.close();
    }
  });

  it('live: a failure while the next note is typed stays to be read, on one line (review 2026-12-17)', async () => {
    const live = await mountCapture('/capture');
    const alert = (): string | null =>
      live.els().find((el) => el.getAttribute('role') === 'alert')?.textContent ?? null;
    try {
      await live.fire(live.textarea(), 'onChange', { target: { value: 'Note A' } });
      await live.fire(live.textarea(), 'onKeyDown', keydown('Enter', { ctrl: true }));
      const [structure] = named(live, 'Structure now');
      if (structure === undefined) throw new Error('no Structure now');
      await live.fire(structure.el, 'onClick');
      await live.fire(live.textarea(), 'onChange', { target: { value: 'Note B: the knee' } });
      await act(async () => {
        data.structure[0]?.reject(
          makeApiError(422, 'x', JSON.stringify({ error: 'x', code: 'refusal' })),
        );
      });
      await settle();
      const said = `${INBOX_COPY.aiRefusal.title}. ${CAPTURE_COPY.refusedNext}`;
      expect(alert()).toBe(said);
      // The note goes on: the answer stays until closed.
      await live.fire(live.textarea(), 'onChange', { target: { value: 'Note B: the knee c' } });
      expect(alert()).toBe(said);
      await live.fire(dismiss(live), 'onClick');
      expect(alert()).toBeNull();
      expect(reactProps(live.textarea()).value).toBe('Note B: the knee c');
    } finally {
      live.close();
    }
  });

  it('a phone held sideways keeps that line to one: an ellipsis, the words whole for assistive tech (review 2026-12-17)', () => {
    const sideways = mediaBlock(CSS_CODE, '(orientation: landscape) and (max-height: 500px)');
    expect(sideways).toMatch(
      /\.cp-note--compact > \.cp-quiet,\s*\.cp-note--compact > \.cp-error \{\s*overflow: hidden;\s*white-space: nowrap;\s*text-overflow: ellipsis;\s*\}/,
    );
    // Cut short on screen only: never hidden, never a smaller size.
    expect(sideways).not.toMatch(/display: none|visibility: hidden|font-size/);
  });

  it('live: a shared YouTube link is offered in the dock, with its Attach', async () => {
    const search = `?url=${encodeURIComponent(YOUTUBE_URL)}`;
    const live = await mountCapture(`/capture${search}`, { search });
    try {
      const [offer, ...more] = panels(live);
      if (offer === undefined) throw new Error('no video offer');
      expect(more).toEqual([]);
      expect(dockOf(live).contains(offer)).toBe(true);
      expect(offer.textContent).toContain('YouTube video detected');
      expect(
        [...offer.walk()].some((el) => (el.getAttribute('class') ?? '').includes('lucide-video')),
      ).toBe(true);
      expect(named(live, 'Attach').map((b) => b.name)).toEqual(['Attach']);
    } finally {
      live.close();
    }
  });

  it.each([
    [
      'https://drive.google.com/file/d/3jj_kqd3EaacrUfL6S2GIdZLJpuBs4a57/view?usp=sharing&t=90',
      'Google Drive video detected',
    ],
    ['https://cdn.example.com/clips/kimura.mp4#t=90', 'Video file detected'],
  ])('live: a shared %s names its source in the offer', async (url, title) => {
    const search = `?url=${encodeURIComponent(url)}`;
    const live = await mountCapture(`/capture${search}`, { search });
    try {
      expect(panels(live).map((el) => el.textContent)).toEqual([expect.stringContaining(title)]);
    } finally {
      live.close();
    }
  });

  it('live: a shared link to another site is not offered (it stays in the draft)', async () => {
    const url = 'https://www.tiktok.com/@coach/video/7300000000000000000';
    const search = `?url=${encodeURIComponent(url)}`;
    const live = await mountCapture(`/capture${search}`, { search });
    try {
      expect(panels(live)).toEqual([]);
      expect(named(live, 'Attach')).toEqual([]);
    } finally {
      live.close();
    }
  });

  it('live: an unsupported file gives a role=alert cp-error in the dock', async () => {
    const live = await mountCapture('/capture');
    try {
      const input = live.find((el) => el.getAttribute('class') === 'cp-file', 'the file input');
      await live.fire(input, 'onChange', { target: { files: [{ name: 'notes.pdf' }] } });
      const error = live.find((el) => el.getAttribute('role') === 'alert', 'the alert');
      expect(error.localName).toBe('p');
      expect(error.getAttribute('class')).toBe('cp-error');
      expect(error.textContent).toBe('That kind of file can’t be read. Use .md, .txt or .docx.');
      expect(dockOf(live).contains(error)).toBe(true);
    } finally {
      live.close();
    }
  });

  it('live: a sign-in in between keeps the half-typed note (hidden, not unmounted)', async () => {
    // A 401 (the session revoked on the other device) or a logout swaps the
    // shell for the login screen; the note used to be thrown away with it.
    const gate: SignInGate = { setAuthed: null };
    const live = await mountCapture('/capture', { gate });
    try {
      await live.fire(live.textarea(), 'onChange', { target: { value: 'Half-typed at the gym' } });
      await act(async () => {
        gate.setAuthed?.(false);
      });
      expect(live.text()).toContain('Sign in again');
      await act(async () => {
        gate.setAuthed?.(true);
      });
      expect(live.text()).not.toContain('Sign in again');
      expect(reactProps(live.textarea()).value).toBe('Half-typed at the gym');
      expect(named(live, 'Save to inbox')).toHaveLength(1);
    } finally {
      live.close();
    }
  });

  it('live: a sign-in after saving a shared note does not bring the share back', async () => {
    // The share query stays in the router's location after Save strips the
    // URL by hand; shown again, the shell re-runs the share merge.
    const gate: SignInGate = { setAuthed: null };
    const search = `?text=${encodeURIComponent('Shared: knee cut from the bottom')}`;
    const live = await mountCapture(`/capture${search}`, { gate, search });
    try {
      expect(reactProps(live.textarea()).value).toBe('Shared: knee cut from the bottom');
      await live.fire(live.textarea(), 'onKeyDown', keydown('Enter', { ctrl: true }));
      expect(data.created).toHaveLength(1);
      expect(live.text()).toContain('Saved to inbox');
      await act(async () => {
        gate.setAuthed?.(false);
      });
      await act(async () => {
        gate.setAuthed?.(true);
      });
      expect(reactProps(live.textarea()).value).toBe('');
      expect(live.text()).toContain('Saved to inbox');
      expect(data.created).toHaveLength(1);
    } finally {
      live.close();
    }
  });

  it('live: a sign-in while Structure now runs leaves its button ready again', async () => {
    const gate: SignInGate = { setAuthed: null };
    const live = await mountCapture('/capture', { gate });
    try {
      await live.fire(live.textarea(), 'onChange', { target: { value: 'Knee cut: pin the hip' } });
      await live.fire(live.textarea(), 'onKeyDown', keydown('Enter', { ctrl: true }));
      const [structure] = named(live, 'Structure now');
      if (structure === undefined) throw new Error('no Structure now');
      await live.fire(structure.el, 'onClick');
      // A 401 hides the shell (its cleanup aborts the call), then the login.
      await act(async () => {
        gate.setAuthed?.(false);
      });
      expect(data.structure[0]?.signal?.aborted).toBe(true);
      await act(async () => {
        gate.setAuthed?.(true);
      });
      const [again] = named(live, 'Structure now');
      if (again === undefined) throw new Error('no Structure now after the login');
      expect(again.el.getAttribute('aria-busy')).not.toBe('true');
      expect(reactProps(again.el).disabled).not.toBe(true);
      expect(data.toasts).toEqual([]);
    } finally {
      live.close();
    }
  });

  it('live: Close cancels Structure now — its answer never pulls the next note off Capture', async () => {
    // The answer lands after the abort (a call that ignores it): the run's own
    // checks keep it from storing, navigating or toasting.
    data.answersAfterAbort = true;
    const live = await mountCapture('/capture', { routes: true });
    try {
      await live.fire(live.textarea(), 'onChange', { target: { value: 'Knee cut: pin the hip' } });
      await live.fire(live.textarea(), 'onKeyDown', keydown('Enter', { ctrl: true }));
      const [structure] = named(live, 'Structure now');
      if (structure === undefined) throw new Error('no Structure now');
      await live.fire(structure.el, 'onClick');
      await live.fire(dismiss(live), 'onClick');
      await live.fire(live.textarea(), 'onChange', { target: { value: 'Next note, half typed' } });

      // The AI answers after Close: nothing moves, nothing toasts.
      const call = data.structure[0];
      expect(call?.signal?.aborted).toBe(true);
      await act(async () => {
        call?.resolve({ entries: [] });
      });
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(live.text()).not.toContain('The inbox screen');
      expect(reactProps(live.textarea()).value).toBe('Next note, half typed');
      expect(data.toasts).toEqual([]);
      expect(data.updates).toEqual([]);
    } finally {
      live.close();
    }
  });

  it('live: saving the next note while one structures gives it its own panel and cancels the first', async () => {
    data.answersAfterAbort = true;
    const live = await mountCapture('/capture', { routes: true });
    try {
      await live.fire(live.textarea(), 'onChange', { target: { value: 'Note A' } });
      await live.fire(live.textarea(), 'onKeyDown', keydown('Enter', { ctrl: true }));
      const [structure] = named(live, 'Structure now');
      if (structure === undefined) throw new Error('no Structure now');
      await live.fire(structure.el, 'onClick');
      await live.fire(live.textarea(), 'onChange', { target: { value: 'Note B' } });
      await live.fire(live.textarea(), 'onKeyDown', keydown('Enter', { ctrl: true }));
      // B's panel is B's, not A's still "structuring".
      expect(live.text()).toContain('Note B');
      expect(live.text()).not.toContain('Note A');
      const [fresh] = named(live, 'Structure now');
      expect(fresh?.el.getAttribute('aria-busy')).not.toBe('true');

      const call = data.structure[0];
      expect(call?.signal?.aborted).toBe(true);
      await act(async () => {
        call?.resolve({ entries: [] });
      });
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(live.text()).not.toContain('The inbox screen');
      expect(data.toasts).toEqual([]);
      expect(data.updates).toEqual([]);
    } finally {
      live.close();
    }
  });

  it('live: a cancel during the sync before the AI call sends no AI request', async () => {
    data.holdSync = true;
    const live = await mountCapture('/capture', { routes: true });
    try {
      await live.fire(live.textarea(), 'onChange', { target: { value: 'Knee cut: pin the hip' } });
      await live.fire(live.textarea(), 'onKeyDown', keydown('Enter', { ctrl: true }));
      const [structure] = named(live, 'Structure now');
      if (structure === undefined) throw new Error('no Structure now');
      await live.fire(structure.el, 'onClick');
      expect(data.syncWaits).toHaveLength(1);
      await live.fire(dismiss(live), 'onClick');
      await act(async () => {
        data.syncWaits[0]?.();
      });
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(data.structure).toEqual([]);
      expect(data.updates).toEqual([]);
      expect(data.toasts).toEqual([]);
    } finally {
      live.close();
    }
  });

  it('live: a cancel that lands while the proposal is written lets the write finish — nothing navigates', async () => {
    data.holdUpdates = true;
    const live = await mountCapture('/capture', { routes: true });
    try {
      await live.fire(live.textarea(), 'onChange', { target: { value: 'Knee cut: pin the hip' } });
      await live.fire(live.textarea(), 'onKeyDown', keydown('Enter', { ctrl: true }));
      const [structure] = named(live, 'Structure now');
      if (structure === undefined) throw new Error('no Structure now');
      await live.fire(structure.el, 'onClick');
      // The AI answers before any cancel: the run starts storing its proposal.
      await act(async () => {
        data.structure[0]?.resolve({ entries: [] });
      });
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(data.updates).toHaveLength(1);
      // Close lands while that write is pending; then the write finishes.
      await live.fire(dismiss(live), 'onClick');
      expect(data.structure[0]?.signal?.aborted).toBe(true);
      await act(async () => {
        data.updateWaits[0]?.();
      });
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(live.text()).not.toContain('The inbox screen');
      expect(data.toasts).toEqual([]);
    } finally {
      live.close();
    }
  });

  it("live: a 401 on Structure now's own call toasts nothing — the unlock screen says it", async () => {
    // The api client dispatches the sign-in event, then throws the 401; the
    // shell's hide lands a task later, so the run is not aborted yet.
    const live = await mountCapture('/capture');
    try {
      await live.fire(live.textarea(), 'onChange', { target: { value: 'Knee cut: pin the hip' } });
      await live.fire(live.textarea(), 'onKeyDown', keydown('Enter', { ctrl: true }));
      const [structure] = named(live, 'Structure now');
      if (structure === undefined) throw new Error('no Structure now');
      await live.fire(structure.el, 'onClick');
      await act(async () => {
        data.structure[0]?.reject(makeApiError(401, 'Authentication required'));
      });
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(data.toasts).toEqual([]);
      const [again] = named(live, 'Structure now');
      if (again === undefined) throw new Error('no Structure now');
      expect(again.el.getAttribute('aria-busy')).not.toBe('true');
    } finally {
      live.close();
    }
  });

  it('live: an AI that does not answer is said in the panel, where Structure now is ready again', async () => {
    const live = await mountCapture('/capture');
    const failed = (code: string): unknown =>
      makeApiError(code === 'refusal' ? 422 : 502, 'x', JSON.stringify({ error: 'x', code }));
    try {
      await live.fire(live.textarea(), 'onChange', { target: { value: 'Knee cut: pin the hip' } });
      await live.fire(live.textarea(), 'onKeyDown', keydown('Enter', { ctrl: true }));
      // A refusal is not cured by trying again: it says what works (review
      // 2026-12-17, B5; the Inbox's own refusal callout says the same).
      for (const [error, line] of [
        [makeApiError(500, 'x'), `${INBOX_COPY.aiFailed.title}. ${CAPTURE_COPY.retry}`],
        [
          failed('refusal'),
          'The AI declined this note. It waits in your inbox: convert it manually there.',
        ],
        [failed('cut-off'), `${INBOX_COPY.aiCutOff.title}. ${CAPTURE_COPY.retry}`],
      ] as const) {
        await live.fire(named(live, 'Structure now')[0]?.el as FakeElement, 'onClick');
        await act(async () => {
          data.structure.at(-1)?.reject(error);
        });
        await settle();
        const alert = live.find((el) => el.getAttribute('role') === 'alert', 'the line');
        expect(alert.textContent).toBe(line);
        expect(panels(live)[0]?.contains(alert)).toBe(true);
        expect(named(live, 'Structure now')[0]?.el.getAttribute('aria-busy')).not.toBe('true');
      }
      // Not in a notice that goes away before it is read.
      expect(data.toasts).toEqual([]);
    } finally {
      live.close();
    }
  });

  it('live: a note over 1 MB is refused before it is queued, typed or imported', async () => {
    // Its inbox row would not fit D1 (2,000,000 bytes, with the AI proposal
    // to come): the write could only fail on every sync.
    const fits = `${'kimura '.repeat(142_857)}x`; // 1,000,000 bytes
    const big = `${fits}x`;
    const alert = (live: Live): string =>
      live.find((el) => el.getAttribute('role') === 'alert', 'the alert').textContent;
    const live = await mountCapture('/capture');
    try {
      await live.fire(live.textarea(), 'onChange', { target: { value: big } });
      await live.fire(live.textarea(), 'onKeyDown', keydown('Enter', { ctrl: true }));
      expect(data.created).toEqual([]);
      expect(alert(live)).toBe('Too long to save: over 1 MB of text. Split it into smaller notes.');

      await live.fire(live.textarea(), 'onChange', { target: { value: '' } });
      const input = live.find((el) => el.getAttribute('class') === 'cp-file', 'the file input');
      await live.fire(input, 'onChange', {
        target: { files: [{ name: 'notes.txt', text: async () => big }] },
      });
      expect(reactProps(live.textarea()).value).toBe('');
      expect(alert(live)).toBe(
        'That file is too long: over 1 MB of text. Split it into smaller files.',
      );

      // At the limit it still saves.
      await live.fire(live.textarea(), 'onChange', { target: { value: fits } });
      await live.fire(live.textarea(), 'onKeyDown', keydown('Enter', { ctrl: true }));
      expect(data.created.map((c) => c.text.length)).toEqual([1_000_000]);
    } finally {
      live.close();
    }
  });

  it('live: one unbroken 1 MB word types without a freeze; a link after it is still offered', async () => {
    // Every keystroke scans the draft for a video link. The regex this scan
    // replaced re-read a long word from each of its letters: minutes per
    // keystroke at this size, and Capture froze.
    const word = 'a'.repeat(1_000_000);
    const live = await mountCapture('/capture');
    try {
      const start = performance.now();
      await live.fire(live.textarea(), 'onChange', { target: { value: word } });
      expect(performance.now() - start).toBeLessThan(2_000);
      expect(panels(live)).toEqual([]);
      await live.fire(live.textarea(), 'onChange', {
        target: { value: `${word} ${YOUTUBE_URL}` },
      });
      expect(panels(live).map((el) => el.textContent)).toEqual([
        expect.stringContaining('YouTube video detected'),
      ]);
    } finally {
      live.close();
    }
  });
});

// ─── C-6: AttachVideoSheet on kit rows ────────────────────────────────────────

describe('AttachVideoSheet (C-6)', () => {
  const render = (): string =>
    renderToStaticMarkup(
      <AttachVideoSheet
        parsed={VIDEO}
        title=""
        onClose={() => undefined}
        onAttached={() => undefined}
      />,
    );

  it('a position is a strong row, each technique an indented child — kit classes, no inline style', () => {
    data.rows = {
      positions: [
        position('half_guard_bottom', 'Half Guard Bottom', 0),
        position('mount', 'Mount', 1),
      ],
      techniques: [
        technique('knee_shield', 'half_guard_bottom', 'Knee Shield', 0),
        technique('underhook_up', 'half_guard_bottom', 'Underhook Up', 1),
      ],
    };
    const html = render();
    const rows = [...html.matchAll(/<button type="button" class="(k-row[^"]*)"[^>]*>/g)];
    expect(rows.map((m) => m[1])).toEqual([
      'k-row k-row--tappable k-row--strong',
      'k-row k-row--tappable k-row--indent',
      'k-row k-row--tappable k-row--indent',
      'k-row k-row--tappable k-row--strong',
    ]);
    for (const m of rows) expect(m[0]).not.toContain('style=');
    expect(html).not.toMatch(/padding-left|font-weight/);
    // Names are never cut: the rows wrap.
    expect(html).toContain('<div class="k-card k-card--flush k-list--wrap">');
    // Right under their position, techniques do not repeat its name; a pick
    // attaches, so no chevron.
    expect(html).not.toContain('k-row__secondary');
    expect(html).not.toContain('k-row__chevron');
    expect(html).toContain('aria-label="Search positions and techniques"');
  });

  it('attachRows: a technique names its position only when that row is not above it', () => {
    const pos = (id: string, name: string): AttachCandidate => ({
      kind: 'position',
      id,
      name,
      positionName: null,
    });
    const tech = (id: string, name: string, parent: string): AttachCandidate => ({
      kind: 'technique',
      id,
      name,
      positionName: parent,
    });
    // "half": Half Guard Bottom matched (its family follows); Mount did not,
    // but its technique "Half Nelson" did.
    const rows = attachRows([
      pos('half_guard_bottom', 'Half Guard Bottom'),
      tech('knee_shield', 'Knee Shield', 'Half Guard Bottom'),
      tech('underhook_up', 'Underhook Up', 'Half Guard Bottom'),
      tech('half_nelson', 'Half Nelson', 'Mount'),
    ]);
    expect(rows.map((r) => [r.candidate.id, r.secondary])).toEqual([
      ['half_guard_bottom', undefined],
      ['knee_shield', undefined],
      ['underhook_up', undefined],
      ['half_nelson', 'Mount'],
    ]);
    // With no position listed at all, every technique names its own.
    expect(attachRows([tech('armbar', 'Armbar', 'Mount')])[0]?.secondary).toBe('Mount');
    expect(attachRows([])).toEqual([]);
  });

  it('nothing to attach it to yet, or nothing by that name: a line says which', () => {
    data.rows = { positions: [], techniques: [] };
    expect(render()).toContain(
      `<p class="cp-attach__empty" role="status">${CAPTURE_COPY.attachEmpty}</p>`,
    );
    expect(code(SHEET_TSX, 'AttachVideoSheet.tsx')).toContain(
      "{query.trim() === '' ? CAPTURE_COPY.attachEmpty : CAPTURE_COPY.attachNone}",
    );
  });

  it('source: ListRow with indent/strong by kind; the inline paddingLeft / fontWeight are gone', () => {
    const src = code(SHEET_TSX, 'AttachVideoSheet.tsx');
    expect(src).toContain('<ListRow');
    expect(src).toContain("indent={candidate.kind === 'technique' ? 1 : 0}");
    expect(src).toContain("strong={candidate.kind === 'position'}");
    expect(src).not.toMatch(/paddingLeft|fontWeight|role="listitem"/);
  });
});

// ─── §5 / §6.0 / H-*: the file gates ──────────────────────────────────────────

describe('Capture file gates (§5, §6.0)', () => {
  it('zero inline styles, no CSSProperties, no raw k-card strings, capture.css imported', () => {
    for (const [name, src] of [
      ['CaptureScreen.tsx', SCREEN_TSX],
      ['AttachVideoSheet.tsx', SHEET_TSX],
    ] as const) {
      expect(count(src, /style=\{\{/g), name).toBe(0);
      expect(count(src, /\bstyle=/g), name).toBe(0);
      expect(src, name).not.toContain('className="k-card');
      expect(src, name).not.toContain('className="k-section-label');
      expect(src, name).toContain("import './capture.css';");
    }
    for (const file of listDir(join(ROOT, CAPTURE_DIR))) {
      expect(read(`${CAPTURE_DIR}/${file}`), file).not.toContain('CSSProperties');
    }
  });

  it('zero legacy token aliases in the folder, capture.css included (§6.0)', () => {
    const ALIAS =
      /var\(--(?:text|muted|faint|surface-2|surface-3|success|warn|accent-soft|success-soft|warn-soft|danger-soft|gold|srs-[a-z]+|type-[a-z-]+|space-\d+|radius-(?:sm|md|lg|full)|fs-(?:xs|sm|md|lg|xl)|dur-med|spring|shadow-[123]|fab-glow|touch-target|tabbar-height)\)/g;
    for (const file of listDir(join(ROOT, CAPTURE_DIR))) {
      expect(read(`${CAPTURE_DIR}/${file}`).match(ALIAS) ?? [], file).toEqual([]);
    }
  });

  it('capture.css: cp-* only, reads only declared tokens, every font-size paired with its line-height', () => {
    const declared = new Set([...TOKENS_CSS.matchAll(/(--[a-z0-9-]+)\s*:/g)].map((m) => m[1]));
    const used = [...CAPTURE_CSS.matchAll(/var\((--[a-z0-9-]+)/g)].map((m) => m[1]);
    expect(used.length).toBeGreaterThan(0);
    expect(used.filter((name) => !declared.has(name))).toEqual([]);
    const defined = [...CSS_CODE.matchAll(/\.([a-z][a-z0-9_-]*)/g)].map((m) => m[1] ?? '');
    const own = defined.filter((cls) => !/^(k-|cp-)/.test(cls));
    expect(own).toEqual([]);
    const paired = /font-size: var\(--fs-([a-z]+)\);\n\s*line-height: ([^;]+);/g;
    for (const m of CSS_CODE.matchAll(paired)) expect(m[2]).toBe(`var(--lh-${m[1] ?? ''})`);
    expect(count(CSS_CODE, /font-size:/g)).toBe(count(CSS_CODE, paired));
  });

  it('capture.css: no :hover outside (hover: hover); the rise has both reduced-motion switches', () => {
    const outsideHover = CSS_CODE.replace(/@media \(hover: hover\) \{[\s\S]*?\n\}/g, '');
    expect(outsideHover).not.toContain(':hover');
    const animated = /\n([^{}]+?) \{[^}]*\banimation: cp-rise /.exec(CSS_CODE)?.[1] ?? '';
    const selectors = animated.split(',').map((s) => s.trim());
    expect(selectors).toEqual(['.cp-note']);
    const reduce = mediaBlock(CSS_CODE, '(prefers-reduced-motion: reduce)');
    const forced = /\n((?::root\[data-reduced-motion\] [^,{]+,?\s*)+)\{\s*animation: none;/.exec(
      CSS_CODE,
    )?.[1];
    for (const selector of selectors) {
      expect(reduce, selector).toContain(selector);
      expect(forced, selector).toContain(`:root[data-reduced-motion] ${selector}`);
    }
    expect(reduce).toContain('animation: none;');
    // transform + opacity only.
    const keyframes = /@keyframes cp-rise \{([\s\S]*?)\n\}/.exec(CSS_CODE)?.[1] ?? '';
    const props = [...keyframes.matchAll(/^\s*([a-z-]+):/gm)].map((m) => m[1]);
    expect(new Set(props)).toEqual(new Set(['opacity', 'transform']));
  });
});
