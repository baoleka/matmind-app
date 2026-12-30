/**
 * The keyboard shortcut registry (phase4 spec §2.4) — pure, node-testable.
 *
 * Global bindings are a `g` chord (`g l` → Library, …), `/` for the search
 * and `?` for the shortcuts sheet. A prefix, because the bare letters are taken: the graph
 * (Phase 1/2 `keyAction`) owns `/ Escape f 1 2 r m q` and, in its modes,
 * `g x s u p l h n`, the digits, Space, Enter and the arrows; Review's
 * `GradeRow` owns `0`–`5` (and Enter natively presses its buttons).
 *
 * The prefix itself still collides: `g` is the graph's recall "got it"
 * (residual minor 4). So the chord stands down wherever another surface owns
 * the keyboard — `keyboardOwner()`: on the graph route, and while a
 * `GradeRow` outside the graph is mounted (Review, a technique self-test),
 * where `/` and `?` stand down too. `/` stands down on the graph as well: there
 * it searches the map. `shortcutCollisions()` checks a global binding's
 * FIRST key against every owner's key set, so a prefix that collides with a
 * single key counts, and only a binding that stands down in that owner's
 * scope is exempt. `GRAPH_KEYS` / `REVIEW_KEYS` are mirrors, declared here
 * only for that check (tests/shortcuts.test.ts pins them to the sources).
 *
 * `SHORTCUTS` is the one table ShortcutsSheet renders. The keys themselves
 * are bound elsewhere — the chords from NAV_TARGETS / NAV_CHORD / HELP_KEY,
 * the graph's in screens/graph/keyboard.ts, the grades in GradeRow — so the
 * rows are checked against them: tests/shortcuts.test.ts for the chords,
 * tests/graph-keyboard.test.ts for each graph mode's rows against
 * `keyAction` (they had drifted: Enter and 0–5 on the recall card, Space on
 * the chain tour, were missing — max review run 5, shortcuts.ts:20).
 */
import { OPEN_MODAL_DIALOG } from '../kit/modalDialog';
import { inTypeahead } from '../kit/typeahead';

export type ShortcutScope = 'global' | 'graph' | 'review' | 'screen';

export interface Shortcut {
  /**
   * Keys as `KeyboardEvent.key` spells them: `' / '` separates alternatives,
   * a space separates the keys of a sequence (`'g l'`: g, then l), `+` joins
   * a held modifier (`'Shift+ArrowRight'`).
   */
  keys: string;
  label: string;
  scope: ShortcutScope;
}

/** The first key of every navigation chord. */
export const NAV_CHORD = 'g';
/** A chord's second key must follow within this window. */
export const CHORD_TIMEOUT_MS = 1200;

/** Second key of the `g` chord → route. */
export const NAV_TARGETS: Readonly<Record<string, string>> = {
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

/** The screen each chord opens, in the sheet's order. */
const NAV_LABELS: readonly (readonly [second: string, label: string])[] = [
  ['t', 'Today'],
  ['g', 'Graph'],
  ['c', 'Capture'],
  ['r', 'Review'],
  ['l', 'Library'],
  ['i', 'Inbox'],
  ['s', 'Settings'],
  ['h', 'Rehearse'],
  ['w', 'Off the mat'],
  ['u', 'Rules'],
];

/** The key that opens the search (on the graph, the map's own). */
export const SEARCH_KEY = '/';

/** The key that opens the shortcuts sheet (`e.key`, so an unshifted `?` layout works too). */
export const HELP_KEY = '?';

/** The main button of what you are typing (`isSaveChord`, kit/enterKey.ts). */
const SAVE_CHORD = 'Control+Enter / Meta+Enter';

export const SHORTCUTS: readonly Shortcut[] = [
  ...NAV_LABELS.map(([second, label]): Shortcut => ({
    keys: `${NAV_CHORD} ${second}`,
    label: `Go to ${label}`,
    scope: 'global',
  })),
  { keys: SEARCH_KEY, label: 'Search', scope: 'global' },
  { keys: HELP_KEY, label: 'Show keyboard shortcuts', scope: 'global' },
  { keys: '/', label: 'Search the map', scope: 'graph' },
  { keys: 'Escape', label: 'Close the top layer', scope: 'graph' },
  { keys: 'ArrowUp / ArrowDown / ArrowLeft / ArrowRight', label: 'Walk the map', scope: 'graph' },
  { keys: 'Shift+ArrowRight', label: 'Follow the first leads-to', scope: 'graph' },
  { keys: 'f', label: 'Focus on the selection', scope: 'graph' },
  { keys: '1 / 2', label: 'Focus depth', scope: 'graph' },
  { keys: 'r', label: 'Recall mode', scope: 'graph' },
  { keys: 'm', label: 'Mastery lens', scope: 'graph' },
  { keys: 'q', label: 'Start or end a quiz', scope: 'graph' },
  { keys: 'Enter', label: 'Quiz: pick the focused position', scope: 'graph' },
  { keys: 'n', label: 'Quiz: next question', scope: 'graph' },
  { keys: 'Space / Enter', label: 'Recall card: reveal', scope: 'graph' },
  { keys: 'g / x', label: 'Recall card: got it / missed', scope: 'graph' },
  { keys: '0 / 1 / 2 / 3 / 4 / 5', label: 'Recall card: grade it', scope: 'graph' },
  { keys: 's / u', label: 'Recall card: sure / unsure', scope: 'graph' },
  { keys: 'ArrowRight / Space', label: 'Chain tour: reveal, then next', scope: 'graph' },
  { keys: 'ArrowLeft', label: 'Chain tour: previous', scope: 'graph' },
  { keys: 'p / l', label: 'Chain tour: auto-pacing / loop', scope: 'graph' },
  { keys: 'h / n', label: 'Chain tour: mark hit / miss', scope: 'graph' },
  { keys: SAVE_CHORD, label: 'Typed recall: check it, or reveal', scope: 'review' },
  { keys: '0 / 1 / 2 / 3 / 4 / 5', label: 'Grade the card', scope: 'review' },
  { keys: SAVE_CHORD, label: 'Capture: save the draft', scope: 'screen' },
  { keys: SAVE_CHORD, label: 'Card or position editor: save', scope: 'screen' },
  { keys: 'ArrowDown / ArrowUp', label: 'Search: move through the results', scope: 'screen' },
  {
    keys: '1 / 2 / 3 / 4',
    label: 'Rules drill: pick an answer (then Enter: next question)',
    scope: 'screen',
  },
];

/**
 * Where each scope is active, in the sheet's words. `screen` is for a single
 * screen's own keys (Capture's Ctrl / ⌘ + Enter, bound on its draft; an
 * editor's; the search's arrows); a scope with no binding is not shown.
 */
export const SCOPE_LABELS: Readonly<Record<ShortcutScope, string>> = {
  global: 'Everywhere',
  graph: 'Graph',
  review: 'Review and self-tests',
  screen: 'Other screens',
};

/**
 * Every key the graph's keyboard acts on (`screens/graph/keyboard.ts`
 * `keyAction` + `GraphKeys.tsx`): mode keys, the tour / quiz / recall-card
 * keys, the digits the recall card grades with, and the arrows.
 */
export const GRAPH_KEYS: readonly string[] = [
  // Always: search, peel, the mode keys.
  ...['/', 'Escape', 'f', '1', '2', 'r', 'm', 'q'],
  // The recall card: got it / missed, sure / unsure, and the grades 0–5.
  ...['g', 'x', 's', 'u', '0', '3', '4', '5'],
  // The chain tour: pacing, loop, hit / miss; the quiz: next.
  ...['p', 'l', 'h', 'n'],
  // Reveal / next / pick, and the arrows (traversal; the tour's prev / next).
  ...[' ', 'Spacebar', 'Enter', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'],
];

/** GradeRow's keys: the six grades, and Enter (which presses a focused grade button). */
export const REVIEW_KEYS: readonly string[] = ['0', '1', '2', '3', '4', '5', 'Enter'];

/** A surface that owns the keyboard while it is up; global bindings stand down there. */
export type KeyboardOwner = 'graph' | 'review';

/** Each owner's keys — what `shortcutCollisions()` compares the global bindings against. */
export const OWNER_KEYS: Readonly<Record<KeyboardOwner, readonly string[]>> = {
  graph: GRAPH_KEYS,
  review: REVIEW_KEYS,
};

/** The route the graph screen owns (mounted in App.tsx's <Activity>, not by a route). */
export function isGraphRoute(pathname: string): boolean {
  return pathname === '/graph' || pathname.startsWith('/graph/');
}

/** Who owns the keyboard right now: the graph route, then a mounted (non-graph) GradeRow. */
export function keyboardOwner(pathname: string, gradeRowMounted: boolean): KeyboardOwner | null {
  if (isGraphRoute(pathname)) return 'graph';
  if (gradeRowMounted) return 'review';
  return null;
}

/**
 * Whether a global binding fires while `owner` has the keyboard. The chord
 * never does (its `g` is the graph's "got it"; a GradeRow is mid-grade), nor
 * does `/` (the graph searches its map with it); `?` does on the graph (the
 * map has no `?`) but not over a GradeRow.
 */
export function globalBindingLive(keys: string, owner: KeyboardOwner | null): boolean {
  if (owner === null) return true;
  if (owner === 'review' || keys === SEARCH_KEY) return false;
  return !keySequences(keys).some((sequence) => sequence.length > 1 && sequence[0] === NAV_CHORD);
}

/** `keys` parsed: its alternatives, each a sequence of keys (see `Shortcut.keys`). */
export function keySequences(keys: string): string[][] {
  return keys.split(' / ').map((alternative) => alternative.split(' ').filter(Boolean));
}

/**
 * Global bindings that would fire on a key an owner already uses: a single
 * key, or a chord's FIRST key (a prefix collides with the single key it
 * shares), checked in every owner scope where the binding is live. `[]` =
 * conflict-free. The defaults are the live tables; tests pass variants.
 */
export function shortcutCollisions(
  shortcuts: readonly Shortcut[] = SHORTCUTS,
  owners: Readonly<Record<KeyboardOwner, readonly string[]>> = OWNER_KEYS,
  live: (keys: string, owner: KeyboardOwner) => boolean = globalBindingLive,
): string[] {
  const out: string[] = [];
  for (const shortcut of shortcuts) {
    if (shortcut.scope !== 'global') continue;
    for (const [owner, keys] of Object.entries(owners) as [KeyboardOwner, readonly string[]][]) {
      if (!live(shortcut.keys, owner)) continue;
      for (const sequence of keySequences(shortcut.keys)) {
        const first = sequence[0] ?? '';
        if (!keys.includes(first)) continue;
        const kind = sequence.length > 1 ? 'prefix' : 'key';
        out.push(`${shortcut.keys} (${kind} "${first}") collides with ${owner}`);
      }
    }
  }
  return out;
}

/** The route the chord's second key opens, or null. */
export function chordTarget(second: string): string | null {
  return Object.hasOwn(NAV_TARGETS, second) ? (NAV_TARGETS[second] ?? null) : null;
}

/** `target` as an Element — duck-typed, so node tests can pass plain objects. */
function asElement(target: EventTarget | null): Element | null {
  if (target === null || typeof target !== 'object') return null;
  return typeof (target as { matches?: unknown }).matches === 'function'
    ? (target as Element)
    : null;
}

/**
 * A native modal <dialog> is open (it owns the keyboard: focus, Escape) —
 * not one on its way out (`OPEN_MODAL_DIALOG`: a chord typed during a
 * sheet's exit animation is the page's, B14).
 */
export function modalDialogOpen(doc: Pick<Document, 'querySelector'> | null): boolean {
  if (doc === null || typeof doc.querySelector !== 'function') return false;
  try {
    return doc.querySelector(OPEN_MODAL_DIALOG) !== null;
  } catch {
    return false; // :modal unsupported → no native modal dialogs either
  }
}

/** Keys a result row leaves to the app: a search never holds them (`/` goes to the field, `?` is help). */
const PAST_TYPEAHEAD: ReadonlySet<string> = new Set([SEARCH_KEY, HELP_KEY]);

/**
 * The keystroke belongs to what has focus: a text field, a select, an
 * editing host — or anything inside an open modal <dialog> (mirrors the kit
 * Sheet's `coveredByModalDialog`). A result row that sends what is typed on it
 * into its search field holds every key but `/` and `?` (review 2026-12-17).
 */
export function isTypingTarget(target: EventTarget | null, key?: string): boolean {
  const el = asElement(target);
  if (el === null) return false;
  try {
    if (el.matches('input, textarea, select, [contenteditable]')) return true;
    if ((el as { isContentEditable?: unknown }).isContentEditable === true) return true;
    if (inTypeahead(el)) return key === undefined || !PAST_TYPEAHEAD.has(key);
    const dialog = el.ownerDocument?.querySelector(OPEN_MODAL_DIALOG) ?? null;
    return dialog !== null && dialog.contains(el);
  } catch {
    return false;
  }
}

/** The slice of a keydown the decision reads (a plain object in tests). */
export interface ShortcutKey {
  key: string;
  repeat?: boolean;
  isComposing?: boolean;
}

export type ShortcutDecision =
  /** Not a shortcut here: leave the event alone (a pending chord is dropped). */
  | { kind: 'pass' }
  /** The chord's first key: wait CHORD_TIMEOUT_MS for the second. */
  | { kind: 'arm' }
  | { kind: 'navigate'; to: string }
  | { kind: 'search' }
  | { kind: 'help' };

/**
 * What one keydown means, given when the chord was armed (null = not armed)
 * and who owns the keyboard. Modifiers, typing targets and open dialogs are
 * screened out before this (useShortcuts).
 */
export function shortcutDecision(
  e: ShortcutKey,
  armedAt: number | null,
  now: number,
  owner: KeyboardOwner | null,
): ShortcutDecision {
  if (e.repeat === true || e.isComposing === true) return { kind: 'pass' };
  const armed = armedAt !== null && now - armedAt <= CHORD_TIMEOUT_MS;
  if (armed && globalBindingLive(`${NAV_CHORD} ${e.key}`, owner)) {
    const to = chordTarget(e.key);
    if (to !== null) return { kind: 'navigate', to };
  }
  if (e.key === SEARCH_KEY && globalBindingLive(SEARCH_KEY, owner)) return { kind: 'search' };
  if (e.key === HELP_KEY && globalBindingLive(HELP_KEY, owner)) return { kind: 'help' };
  if (e.key === NAV_CHORD && !armed && globalBindingLive(`${NAV_CHORD} ${NAV_CHORD}`, owner)) {
    return { kind: 'arm' };
  }
  return { kind: 'pass' };
}
