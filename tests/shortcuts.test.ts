/**
 * Keyboard shortcuts (phase4 spec §2.4, §7; residual minor 4): the pure
 * registry in src/app/ui/layout/shortcuts.ts — chord targets, the collision
 * check (a chord PREFIX that equals an owner's single key collides, and only
 * a binding that stands down in that owner's scope is exempt), who owns the
 * keyboard, the typing guard, the per-key decision — the mirrors of the
 * graph's and GradeRow's key tables against their sources, and the LIVE
 * useShortcuts listener in the fake DOM (capture phase, bails, the `g`
 * chord and `/` standing down on the graph and over a GradeRow).
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createElement } from 'react';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installFakeDom } from './helpers/fakeDom';
import { coveredByModalDialog, OPEN_MODAL_DIALOG } from '../src/app/ui/kit/modalDialog';
import { TYPEAHEAD_ATTR } from '../src/app/ui/kit/typeahead';
import {
  CHORD_TIMEOUT_MS,
  chordTarget,
  globalBindingLive,
  GRAPH_KEYS,
  HELP_KEY,
  isGraphRoute,
  isTypingTarget,
  keyboardOwner,
  keySequences,
  modalDialogOpen,
  NAV_CHORD,
  NAV_TARGETS,
  OWNER_KEYS,
  REVIEW_KEYS,
  SCOPE_LABELS,
  SEARCH_KEY,
  shortcutCollisions,
  shortcutDecision,
  SHORTCUTS,
  type Shortcut,
} from '../src/app/ui/layout/shortcuts';
import { useShortcuts, type UseShortcutsOptions } from '../src/app/ui/layout/useShortcuts';

const read = (rel: string): string =>
  readFileSync(fileURLToPath(new URL(`../${rel}`, import.meta.url)), 'utf8');

const EXPECTED_TARGETS: Record<string, string> = {
  t: '/',
  g: '/graph',
  c: '/capture',
  r: '/review',
  l: '/library',
  i: '/inbox',
  s: '/settings',
  h: '/rehearse',
  w: '/offmat',
  u: '/rules',
};

describe('the g chord', () => {
  it('is g, with a 1200 ms window', () => {
    expect(NAV_CHORD).toBe('g');
    expect(CHORD_TIMEOUT_MS).toBe(1200);
    expect(HELP_KEY).toBe('?');
    expect(SEARCH_KEY).toBe('/');
  });

  it('chordTarget maps all ten letters and nothing else', () => {
    expect({ ...NAV_TARGETS }).toEqual(EXPECTED_TARGETS);
    for (const [second, to] of Object.entries(EXPECTED_TARGETS)) {
      expect(chordTarget(second), second).toBe(to);
    }
    for (const other of ['x', 'G', 'L', '', ' ', '?', 'toString', 'constructor', '__proto__']) {
      expect(chordTarget(other), other).toBeNull();
    }
  });

  it('every NAV_TARGETS value is a real route in routes.tsx (or the graph Activity)', () => {
    const routes = read('src/app/routes.tsx');
    const paths = new Set([...routes.matchAll(/<Route path="([^"]+)"/g)].map((m) => m[1]));
    for (const to of Object.values(NAV_TARGETS)) expect(paths.has(to), to).toBe(true);
  });

  it('SHORTCUTS lists every chord once, labelled with its screen, plus the search and the ? sheet', () => {
    const global = SHORTCUTS.filter((s) => s.scope === 'global');
    expect(global.map((s) => s.keys)).toEqual([
      ...Object.keys(EXPECTED_TARGETS).map((second) => `g ${second}`),
      '/',
      '?',
    ]);
    expect(global.find((s) => s.keys === '/')?.label).toBe('Search');
    expect(global.find((s) => s.keys === 'g l')?.label).toBe('Go to Library');
    expect(global.find((s) => s.keys === '?')?.label).toBe('Show keyboard shortcuts');
  });

  it('SHORTCUTS has no duplicate keys within a scope, and every scope has a label', () => {
    for (const scope of Object.keys(SCOPE_LABELS)) {
      const rows = SHORTCUTS.filter((s) => s.scope === scope);
      // One surface at a time, except `screen`: each of its rows is another
      // screen's, and Capture and the editors share the chord (2026-12-29).
      const keys = rows.map((s) => (scope === 'screen' ? `${s.label}: ${s.keys}` : s.keys));
      expect(new Set(keys).size, scope).toBe(rows.length);
      // The sheet keys its rows by their label.
      expect(new Set(rows.map((s) => s.label)).size, scope).toBe(rows.length);
    }
    // Across scopes: `/` searches everything, and the map when it is the
    // graph's; Ctrl / ⌘ + Enter is the main button of whatever you are typing;
    // the graph's recall card and Review both take 0–5 (each scope is its own
    // list in the sheet).
    const all = SHORTCUTS.map((s) => s.keys);
    const chord = 'Control+Enter / Meta+Enter';
    expect(all.filter((keys, i) => all.indexOf(keys) !== i)).toEqual([
      '/',
      '0 / 1 / 2 / 3 / 4 / 5',
      chord,
      chord,
    ]);
    expect(SHORTCUTS.filter((s) => s.keys === chord).map((s) => `${s.scope}: ${s.label}`)).toEqual([
      'review: Typed recall: check it, or reveal',
      'screen: Capture: save the draft',
      'screen: Card or position editor: save',
    ]);
    for (const s of SHORTCUTS) expect(SCOPE_LABELS[s.scope]).toBeTruthy();
  });

  it('keySequences: " / " separates alternatives, a space the keys of a sequence', () => {
    expect(keySequences('g l')).toEqual([['g', 'l']]);
    expect(keySequences('g / x')).toEqual([['g'], ['x']]);
    expect(keySequences('/')).toEqual([['/']]);
    expect(keySequences('Shift+ArrowRight')).toEqual([['Shift+ArrowRight']]);
    expect(keySequences('Control+Enter / Meta+Enter')).toEqual([['Control+Enter'], ['Meta+Enter']]);
  });
});

describe('shortcutCollisions (residual minor 4: prefixes count)', () => {
  it('is empty: the global set never fires on a key a live owner uses', () => {
    expect(shortcutCollisions()).toEqual([]);
  });

  it("detects the g PREFIX against the graph's bare g once nothing stands down", () => {
    const all = shortcutCollisions(SHORTCUTS, OWNER_KEYS, () => true);
    const chords = Object.keys(EXPECTED_TARGETS).map(
      (second) => `g ${second} (prefix "g") collides with graph`,
    );
    expect(all).toEqual([...chords, '/ (key "/") collides with graph']);
    // …and no chord collides with Review's keys (its first key is not a digit).
    expect(all.some((line) => line.endsWith('review'))).toBe(false);
  });

  it('detects a single key and a prefix in any alternative, per owner', () => {
    const extra: Shortcut[] = [
      { keys: '/', label: 'Search', scope: 'global' },
      { keys: 'k / 3 x', label: 'Odd', scope: 'global' },
      { keys: 'm', label: 'Graph-only', scope: 'graph' },
    ];
    expect(shortcutCollisions(extra, OWNER_KEYS, () => true)).toEqual([
      '/ (key "/") collides with graph',
      'k / 3 x (prefix "3") collides with graph',
      'k / 3 x (prefix "3") collides with review',
    ]);
    // A scoped (non-global) binding is never checked: the owner defines it.
    expect(shortcutCollisions([extra[2] as Shortcut])).toEqual([]);
  });

  it('globalBindingLive: the chord and / stand down on the graph, everything over a GradeRow', () => {
    for (const s of SHORTCUTS.filter((x) => x.scope === 'global')) {
      expect(globalBindingLive(s.keys, null), s.keys).toBe(true);
      expect(globalBindingLive(s.keys, 'review'), s.keys).toBe(false);
      expect(globalBindingLive(s.keys, 'graph'), s.keys).toBe(s.keys === '?');
    }
  });

  it('keyboardOwner: the graph route first, then a mounted GradeRow', () => {
    expect(keyboardOwner('/graph', false)).toBe('graph');
    expect(keyboardOwner('/graph/x', true)).toBe('graph');
    expect(keyboardOwner('/review', true)).toBe('review');
    expect(keyboardOwner('/technique/armbar', true)).toBe('review');
    expect(keyboardOwner('/library', false)).toBeNull();
    expect(keyboardOwner('/graphology', false)).toBeNull();
    expect(isGraphRoute('/graph')).toBe(true);
    expect(isGraphRoute('/graphs')).toBe(false);
  });
});

describe('the owner key tables mirror their sources', () => {
  it('GRAPH_KEYS holds every key the graph keyboard reads (keyboard.ts + GraphKeys.tsx)', () => {
    const keyboard = read('src/app/screens/graph/keyboard.ts');
    const graphKeys = read('src/app/screens/graph/GraphKeys.tsx');
    const literals = new Set<string>();
    // keyboard.ts switches on the key; GraphKeys.tsx compares event.key.
    for (const m of keyboard.matchAll(/case '([^']+)':/g)) literals.add(m[1] ?? '');
    for (const m of keyboard.matchAll(/key\.key === '([^']+)'/g)) literals.add(m[1] ?? '');
    for (const m of graphKeys.matchAll(/event\.key === '([^']+)'/g)) literals.add(m[1] ?? '');
    const sources = keyboard;
    expect(literals.size).toBeGreaterThan(20);
    // The recall card grades with /^[0-5]$/.
    expect(sources).toContain('/^[0-5]$/');
    for (const d of ['0', '1', '2', '3', '4', '5']) literals.add(d);
    for (const key of literals) expect(GRAPH_KEYS, key).toContain(key);
  });

  it('REVIEW_KEYS is GradeRow: the digits 0–5 and Enter', () => {
    expect([...REVIEW_KEYS].sort()).toEqual(['0', '1', '2', '3', '4', '5', 'Enter']);
    const gradeRow = read('src/app/ui/kit/GradeRow.tsx');
    expect(gradeRow).toContain("new Set(['Enter', ' '])");
    expect(gradeRow).toContain("document.addEventListener('keydown', onKey, { capture: true })");
  });
});

describe('isTypingTarget / modalDialogOpen', () => {
  /** A duck-typed element: `matches` answers for the selectors it is listed under. */
  const el = (
    tag: string,
    opts: { editable?: boolean; inDialog?: boolean; queryThrows?: boolean } = {},
  ) => {
    const dialog = { contains: (): boolean => opts.inDialog === true };
    const node = {
      matches: (selector: string): boolean =>
        selector === 'input, textarea, select, [contenteditable]' &&
        (['input', 'textarea', 'select'].includes(tag) || opts.editable === true),
      isContentEditable: false,
      ownerDocument: {
        querySelector: (sel: string): unknown => {
          if (opts.queryThrows === true) throw new Error('unsupported :modal');
          return sel === OPEN_MODAL_DIALOG && opts.inDialog !== undefined ? dialog : null;
        },
      },
    };
    return node as unknown as EventTarget;
  };

  it('null and non-elements are not typing targets', () => {
    expect(isTypingTarget(null)).toBe(false);
    expect(isTypingTarget({} as EventTarget)).toBe(false);
  });

  it('fields, selects and editing hosts are; a plain element is not', () => {
    for (const tag of ['input', 'textarea', 'select'])
      expect(isTypingTarget(el(tag)), tag).toBe(true);
    expect(isTypingTarget(el('div', { editable: true }))).toBe(true);
    expect(isTypingTarget(el('button'))).toBe(false);
  });

  it('a row of a type-ahead list is: what it types goes on into its field (review 2026-12-17)', () => {
    const row = (inList: boolean) =>
      ({
        matches: (): boolean => false,
        closest: (sel: string): unknown => (sel === `[${TYPEAHEAD_ATTR}]` && inList ? {} : null),
        isContentEditable: false,
        ownerDocument: { querySelector: (): null => null },
      }) as unknown as EventTarget;
    // The Library's results: a letter or a digit typed on a row goes on in the field…
    expect(isTypingTarget(row(true))).toBe(true);
    expect(isTypingTarget(row(true), 'g')).toBe(true);
    expect(isTypingTarget(row(true), '3')).toBe(true);
    // …but "/" and "?" stay the app's (review 2026-12-17): "/" moves to the
    // field and leaves its words alone (SPEC §7 Library), "?" opens the keys.
    expect(isTypingTarget(row(true), SEARCH_KEY)).toBe(false);
    expect(isTypingTarget(row(true), HELP_KEY)).toBe(false);
    expect(isTypingTarget(row(false))).toBe(false);
  });

  it('anything inside an open modal dialog is; outside it is not; an old engine is not', () => {
    expect(isTypingTarget(el('button', { inDialog: true }))).toBe(true);
    expect(isTypingTarget(el('button', { inDialog: false }))).toBe(false);
    expect(isTypingTarget(el('button', { queryThrows: true }))).toBe(false);
  });

  it('a modal dialog on its way out (the kit Sheet marks it data-closing) owns no key (B14)', () => {
    // A selector-aware stand-in: an open modal <dialog>, closing or not.
    const doc = (closing: boolean) => ({
      querySelector: (sel: string): unknown => {
        const dialog = { contains: (): boolean => true };
        if (sel === 'dialog:modal') return dialog;
        if (sel === 'dialog:modal:not([data-closing])') return closing ? null : dialog;
        throw new Error(`unexpected selector ${sel}`);
      },
    });
    const inside = (closing: boolean) =>
      ({
        matches: (): boolean => false,
        isContentEditable: false,
        ownerDocument: doc(closing),
      }) as unknown as EventTarget;
    // Still open: the dialog owns the keyboard, as before.
    expect(modalDialogOpen(doc(false) as unknown as Document)).toBe(true);
    expect(isTypingTarget(inside(false))).toBe(true);
    // Closing (its 300–600 ms exit): a `g` chord typed now is not swallowed.
    expect(modalDialogOpen(doc(true) as unknown as Document)).toBe(false);
    expect(isTypingTarget(inside(true))).toBe(false);
    expect(OPEN_MODAL_DIALOG).toBe('dialog:modal:not([data-closing])');
  });

  it('modalDialogOpen reads dialog:modal and tolerates engines without :modal', () => {
    expect(modalDialogOpen(null)).toBe(false);
    expect(modalDialogOpen({ querySelector: () => ({}) } as unknown as Document)).toBe(true);
    expect(modalDialogOpen({ querySelector: () => null } as unknown as Document)).toBe(false);
    const throwing = {
      querySelector: () => {
        throw new Error('unsupported');
      },
    };
    expect(modalDialogOpen(throwing as unknown as Document)).toBe(false);
  });
});

describe('shortcutDecision', () => {
  const key = (k: string, extra: { repeat?: boolean; isComposing?: boolean } = {}) => ({
    key: k,
    ...extra,
  });

  it('g arms, a target letter within the window navigates', () => {
    expect(shortcutDecision(key('g'), null, 0, null)).toEqual({ kind: 'arm' });
    expect(shortcutDecision(key('l'), 0, 500, null)).toEqual({ kind: 'navigate', to: '/library' });
    expect(shortcutDecision(key('l'), 0, CHORD_TIMEOUT_MS, null)).toEqual({
      kind: 'navigate',
      to: '/library',
    });
    expect(shortcutDecision(key('g'), 0, 100, null)).toEqual({ kind: 'navigate', to: '/graph' });
  });

  it('a late or non-target second key passes (the chord is dropped)', () => {
    expect(shortcutDecision(key('l'), 0, CHORD_TIMEOUT_MS + 1, null)).toEqual({ kind: 'pass' });
    expect(shortcutDecision(key('x'), 0, 100, null)).toEqual({ kind: 'pass' });
    expect(shortcutDecision(key('l'), null, 100, null)).toEqual({ kind: 'pass' });
  });

  it('? opens the sheet, even while a chord is pending', () => {
    expect(shortcutDecision(key('?'), null, 0, null)).toEqual({ kind: 'help' });
    expect(shortcutDecision(key('?'), 0, 10, null)).toEqual({ kind: 'help' });
  });

  it('/ opens the search, even while a chord is pending; not where another / or a grade is', () => {
    expect(shortcutDecision(key('/'), null, 0, null)).toEqual({ kind: 'search' });
    expect(shortcutDecision(key('/'), 0, 10, null)).toEqual({ kind: 'search' });
    expect(shortcutDecision(key('/'), null, 0, 'graph')).toEqual({ kind: 'pass' });
    expect(shortcutDecision(key('/'), null, 0, 'review')).toEqual({ kind: 'pass' });
  });

  it('on the graph the chord stands down (its g is "got it"); ? still works', () => {
    expect(shortcutDecision(key('g'), null, 0, 'graph')).toEqual({ kind: 'pass' });
    // Armed on another screen, then the graph took over: the second key is the graph's.
    expect(shortcutDecision(key('l'), 0, 100, 'graph')).toEqual({ kind: 'pass' });
    expect(shortcutDecision(key('?'), null, 0, 'graph')).toEqual({ kind: 'help' });
  });

  it('over a GradeRow nothing fires', () => {
    expect(shortcutDecision(key('g'), null, 0, 'review')).toEqual({ kind: 'pass' });
    expect(shortcutDecision(key('l'), 0, 100, 'review')).toEqual({ kind: 'pass' });
    expect(shortcutDecision(key('?'), null, 0, 'review')).toEqual({ kind: 'pass' });
  });

  it('auto-repeat and IME composition never act', () => {
    expect(shortcutDecision(key('g', { repeat: true }), null, 0, null)).toEqual({ kind: 'pass' });
    expect(shortcutDecision(key('?', { isComposing: true }), null, 0, null)).toEqual({
      kind: 'pass',
    });
  });
});

// ─── LIVE: the listener in the fake DOM ──────────────────────────────────────

interface Registered {
  type: string;
  listener: (event: unknown) => void;
  options: unknown;
}

interface FakeKey {
  key: string;
  target: unknown;
  defaultPrevented: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  metaKey: boolean;
  repeat: boolean;
  isComposing: boolean;
  prevented: number;
  preventDefault(): void;
}

function keydown(key: string, extra: Partial<FakeKey> = {}): FakeKey {
  const e: FakeKey = {
    key,
    target: null,
    defaultPrevented: false,
    ctrlKey: false,
    altKey: false,
    metaKey: false,
    repeat: false,
    isComposing: false,
    prevented: 0,
    preventDefault() {
      e.prevented += 1;
      e.defaultPrevented = true;
    },
    ...extra,
  };
  return e;
}

describe('useShortcuts (live, fake DOM)', () => {
  let uninstall: () => void = () => undefined;
  let registered: Registered[] = [];
  let gradeRows: { closest: (s: string) => unknown }[] = [];
  let pathname = '/library';
  let now = 10_000;

  beforeEach(() => {
    const dom = installFakeDom();
    uninstall = dom.uninstall;
    registered = [];
    gradeRows = [];
    pathname = '/library';
    Object.assign(dom.document, {
      addEventListener(type: string, listener: (event: unknown) => void, options: unknown) {
        registered.push({ type, listener, options });
      },
      removeEventListener(type: string, listener: (event: unknown) => void) {
        registered = registered.filter((r) => r.type !== type || r.listener !== listener);
      },
      querySelector: () => null,
      querySelectorAll: () => gradeRows,
    });
    Object.assign(globalThis.window, {
      location: {
        get pathname() {
          return pathname;
        },
      },
    });
    vi.spyOn(Date, 'now').mockImplementation(() => now);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    uninstall();
  });

  async function mount(opts: UseShortcutsOptions) {
    const { createRoot } = await import('react-dom/client');
    const container = document.createElement('div');
    const root = createRoot(container);
    function Harness(props: UseShortcutsOptions) {
      useShortcuts(props);
      return null;
    }
    await act(async () => {
      root.render(createElement(Harness, opts));
    });
    return root;
  }

  const fire = (e: FakeKey): FakeKey => {
    for (const r of registered.filter((x) => x.type === 'keydown')) r.listener(e);
    return e;
  };

  it('one document keydown listener, in the capture phase; none while disabled', async () => {
    // React's own root listener (selectionchange) lands on the document too.
    const keydowns = (): Registered[] => registered.filter((r) => r.type === 'keydown');
    const off = await mount({
      enabled: false,
      onNavigate: () => undefined,
      onSearch: () => undefined,
      onHelp: () => undefined,
    });
    expect(keydowns()).toEqual([]);
    await act(async () => off.unmount());
    const root = await mount({
      enabled: true,
      onNavigate: () => undefined,
      onSearch: () => undefined,
      onHelp: () => undefined,
    });
    expect(keydowns()).toHaveLength(1);
    expect(keydowns()[0]?.options).toEqual({ capture: true });
    await act(async () => root.unmount());
    expect(keydowns()).toEqual([]);
  });

  it('g l navigates, / searches and ? opens the sheet; every key is claimed', async () => {
    const onNavigate = vi.fn();
    const onSearch = vi.fn();
    const onHelp = vi.fn();
    const root = await mount({ enabled: true, onNavigate, onSearch, onHelp });
    const g = fire(keydown('g'));
    now += 300;
    const l = fire(keydown('l'));
    expect(onNavigate).toHaveBeenCalledWith('/library');
    expect(g.prevented + l.prevented).toBe(2);
    // Claimed, so the search's field does not open with a "/" typed in it.
    expect(fire(keydown('/')).prevented).toBe(1);
    expect(onSearch).toHaveBeenCalledTimes(1);
    const help = fire(keydown('?'));
    expect(onHelp).toHaveBeenCalledTimes(1);
    expect(help.prevented).toBe(1);
    // A key it does not act on is left alone.
    expect(fire(keydown('x')).prevented).toBe(0);
    await act(async () => root.unmount());
  });

  it('the chord expires after CHORD_TIMEOUT_MS', async () => {
    const onNavigate = vi.fn();
    const root = await mount({
      enabled: true,
      onNavigate,
      onSearch: () => undefined,
      onHelp: () => undefined,
    });
    fire(keydown('g'));
    now += CHORD_TIMEOUT_MS + 1;
    expect(fire(keydown('l')).prevented).toBe(0);
    expect(onNavigate).not.toHaveBeenCalled();
    await act(async () => root.unmount());
  });

  it('bails on handled keys, modifiers and typing targets', async () => {
    const onNavigate = vi.fn();
    const onSearch = vi.fn();
    const onHelp = vi.fn();
    const root = await mount({ enabled: true, onNavigate, onSearch, onHelp });
    const field = { matches: () => true, isContentEditable: false, ownerDocument: null };
    for (const extra of [
      { defaultPrevented: true },
      { ctrlKey: true },
      { metaKey: true },
      { altKey: true },
      { target: field },
    ]) {
      fire(keydown('g', extra));
      now += 10;
      fire(keydown('l', extra));
      fire(keydown('/', extra));
      fire(keydown('?', extra));
    }
    expect(onNavigate).not.toHaveBeenCalled();
    expect(onSearch).not.toHaveBeenCalled();
    expect(onHelp).not.toHaveBeenCalled();
    // Typing between g and l drops the chord.
    fire(keydown('g'));
    fire(keydown('l', { target: field }));
    fire(keydown('l'));
    expect(onNavigate).not.toHaveBeenCalled();
    await act(async () => root.unmount());
  });

  it('on the graph route the chord and / stand down and reach the graph untouched; ? works', async () => {
    const onNavigate = vi.fn();
    const onSearch = vi.fn();
    const onHelp = vi.fn();
    pathname = '/graph';
    const root = await mount({ enabled: true, onNavigate, onSearch, onHelp });
    const g = fire(keydown('g'));
    const l = fire(keydown('l'));
    const slash = fire(keydown('/'));
    expect(g.prevented + l.prevented + slash.prevented).toBe(0);
    expect(onNavigate).not.toHaveBeenCalled();
    expect(onSearch).not.toHaveBeenCalled();
    fire(keydown('?'));
    expect(onHelp).toHaveBeenCalledTimes(1);
    await act(async () => root.unmount());
  });

  it('while a GradeRow outside the graph is mounted nothing here fires', async () => {
    const onNavigate = vi.fn();
    const onSearch = vi.fn();
    const onHelp = vi.fn();
    const root = await mount({ enabled: true, onNavigate, onSearch, onHelp });
    gradeRows = [{ closest: () => null }];
    fire(keydown('g'));
    fire(keydown('l'));
    fire(keydown('/'));
    fire(keydown('?'));
    expect(onNavigate).not.toHaveBeenCalled();
    expect(onSearch).not.toHaveBeenCalled();
    expect(onHelp).not.toHaveBeenCalled();
    // A GradeRow inside the (hidden) graph does not count.
    gradeRows = [{ closest: (s: string) => (s === '.g-screen' ? {} : null) }];
    fire(keydown('g'));
    fire(keydown('l'));
    expect(onNavigate).toHaveBeenCalledWith('/library');
    await act(async () => root.unmount());
  });
});

describe('coveredByModalDialog (the kit Sheet’s Escape, GradeRow’s digits)', () => {
  const page = { name: 'page' } as unknown as Node;
  const inside = { name: 'inside' } as unknown as Node;
  const doc = (open: boolean, throws = false) =>
    ({
      querySelector: (sel: string): unknown => {
        if (throws) throw new Error('unsupported :modal');
        if (sel !== OPEN_MODAL_DIALOG) throw new Error(`unexpected selector ${sel}`);
        return open ? { contains: (node: unknown): boolean => node === inside } : null;
      },
    }) as unknown as Document;

  it('covered under an open modal it is not in; not inside it, with none open, or without :modal', () => {
    expect(coveredByModalDialog(page, doc(true))).toBe(true);
    expect(coveredByModalDialog(inside, doc(true))).toBe(false);
    expect(coveredByModalDialog(page, doc(false))).toBe(false);
    expect(coveredByModalDialog(page, doc(true, true))).toBe(false);
    expect(coveredByModalDialog(page, null)).toBe(false);
    // Nothing to ask about: any open modal covers it.
    expect(coveredByModalDialog(null, doc(true))).toBe(true);
  });
});
