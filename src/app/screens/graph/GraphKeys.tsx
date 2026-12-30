/**
 * The graph's keyboard (Phase 1 spec §7; Phase 2 spec §5.6) — a component
 * that renders nothing and owns the one `keydown` listener of the map.
 *
 * Loaded lazily by GraphScreen (its own small chunk, fetched right after the
 * map): no key can matter before the map has painted, and `keyAction`'s mode
 * table would otherwise sit on the graph's load path (plan §7 budget). The
 * polite live region that announces a selection rides along (spec §7
 * keyboard: arrows move the selection, and without it a screen-reader user
 * heard nothing at all).
 *
 * `/` focuses search, Escape peels ONE layer, every other key goes through
 * `keyAction` — the tour, quiz and recall-card keys first, then the mode
 * keys (f, 1, 2, r, m, q), then the arrows' traversal, where DOM focus
 * follows (`focusNode`), so Enter / Space act on the node the arrows reached
 * and a screen reader lands on it. The peel chain must stay authoritative
 * over the non-modal sheets, which install their OWN window keydown
 * listener: without a stop one would close itself on the same Escape that
 * peels the long-press menu, or close the sheet while the peel clears the
 * selection (two layers, one key).
 *
 * Hence DOCUMENT, not window. A bubbling keydown reaches `document` before
 * `window` whatever the registration order, so `stopPropagation()` here
 * always wins. On `window` it only won while this listener was registered
 * first — true on first open, reversed by every Activity show, which re-runs
 * child effects (the Sheet's) before this parent's. React's own handlers sit
 * on the root container, below `document`, so a component that handles
 * Escape itself and calls `preventDefault()` still goes first (the search's
 * list); the desktop Tools' window CAPTURE listener still pre-empts this one.
 */
import { useCallback, useEffect, useRef } from 'react';
import type { RefObject } from 'react';
import { OPEN_MODAL_DIALOG } from '../../ui/kit/modalDialog';
import type { GraphView } from './graphData';
import type { GraphAction, GraphUi } from './graphStore';
import { keyAction } from './keyboard';
import { HIDDEN_NAME, nameMasked } from './masking';
import { useDispatch, useGraphStoreApi, useGraphUi } from './useGraphStore';
// Registers the lazy mode slices before this chunk can dispatch (store/registry.ts).
import './store/modeSlices';

/**
 * Frames a keyboard traversal waits for its target's button to become
 * focusable: a technique mounts with its cluster, and from Map tier it stays
 * `visibility: hidden` until the camera has carried it into Region (~1 s).
 */
const FOCUS_FRAMES = 60;

/** A text field owns the keystroke — `/` and the arrows must not steal it. */
function isTextTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return (
    target.isContentEditable ||
    target.tagName === 'INPUT' ||
    target.tagName === 'TEXTAREA' ||
    target.tagName === 'SELECT'
  );
}

/**
 * Chrome that owns its own arrow keys: the sheets, the desktop panel, a menu,
 * the toolbar with what hangs under it, the card and the pills at the bottom of
 * the map, the chips, and the cards and HUDs over it — the recall card, the
 * quiz / recall / lens row — and the edge arrows. Escape still peels from
 * anywhere (that is the whole point of the chain), but map traversal must not
 * fire while the user is walking a list or a segmented control inside them.
 */
function inChrome(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    target.closest(
      '.k-sheet, .g-panel, .g-menu, .g-toolbar, .g-dock, .g-pills, .g-chips, .react-flow__node-toolbar, .react-flow__panel, .g-wedges',
    ) !== null
  );
}

/** A mode surface whose own keys still work while DOM focus is inside it. */
export type KeySurface = 'tourCard' | 'recallCard' | 'quizCard' | 'hud';

/**
 * The mode surface `target` sits in (the step card, the recall card, the quiz
 * card, the HUD row), if any.
 */
export function surfaceOf(target: EventTarget | null): KeySurface | null {
  if (typeof HTMLElement === 'undefined' || !(target instanceof HTMLElement)) return null;
  if (target.closest('.g-tour-head, .g-tour-body, .g-tour-controls, .g-tour-stepper') !== null) {
    return 'tourCard';
  }
  if (target.closest('.g-recall-card') !== null) return 'recallCard';
  // The quiz card moved from the HUD row into the dock / the panel (chrome):
  // its n and q work from inside it, as they did there (review 2026-12-17).
  if (target.closest('.g-quiz') !== null) return 'quizCard';
  if (target.closest('.g-hud-panel') !== null) return 'hud';
  return null;
}

/**
 * Enter / Space activate the focused control natively — a button, a link, a
 * radio of a segmented control, anything outside the map's own nodes — so
 * the graph never claims them there (a card's Sure or Skip, a HUD's Next or
 * ×, an edge arrow, a "Leads to" chip). On a node button (or with nothing
 * focused) the mode keys keep them: Enter reveals the asked card, picks the
 * station.
 */
function activatesNatively(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    target.closest('.react-flow__node') === null &&
    target.closest(
      'button, a[href], summary, [role="button"], [role="radio"], [role="checkbox"], [role="switch"], [role="tab"], [role="menuitem"], [role="option"], [role="link"]',
    ) !== null
  );
}

/** The map node whose button `target` is (its `data-id`), or null. */
function nodeOf(target: EventTarget | null): string | null {
  if (!(target instanceof HTMLElement)) return null;
  return target.closest('.react-flow__node')?.getAttribute('data-id') ?? null;
}

/**
 * A native modal dialog (the FilterSheet) owns Escape while it is open — not
 * one on its way out (`OPEN_MODAL_DIALOG`): during its exit the peel chain
 * runs, as the Sheet's own listener and the shortcut layer read it too (B14,
 * adversarial review round 2).
 */
function modalDialogOpen(): boolean {
  try {
    return document.querySelector(OPEN_MODAL_DIALOG) !== null;
  } catch {
    return false; // :modal unsupported → no native modal dialogs either
  }
}

/** The node's own button (a station or a stop) once it is rendered and focusable. */
function nodeButton(id: string): HTMLElement | null {
  return document.querySelector<HTMLElement>(
    `.react-flow__node[data-id="${CSS.escape(id)}"] button`,
  );
}

/**
 * A key the graph may act on while DOM focus is inside chrome (the sheets,
 * the panel, a menu, the toolbar, the lists, a card or HUD over the map):
 * only a mode surface's own keys, pressed inside that surface — tour keys in
 * the step card, recall keys (g / x / s / u / 0–5) in the recall card, quiz
 * keys (n / q) in the quiz card, quiz and recall keys in the HUD row — and
 * never Space / Enter there, which
 * activate the focused button natively (and that button already dispatches).
 */
export function chromeMayUse(
  action: GraphAction,
  key: string,
  surface: KeySurface | null,
): boolean {
  if (surface === null || key === ' ' || key === 'Enter') return false;
  switch (surface) {
    case 'tourCard':
      return action.type.startsWith('tour/');
    case 'recallCard':
      return action.type.startsWith('recall/');
    case 'quizCard':
      return action.type.startsWith('quiz/');
    case 'hud':
      return action.type.startsWith('quiz/') || action.type.startsWith('recall/');
  }
}

/**
 * An unanswered quiz question is on screen: opening a TECHNIQUE (its sheet
 * shows where it leads — the answer) is held back; positions stay reachable,
 * so the arrows walk to a station and Enter picks it (P2-T2 handoff concern).
 */
export function quizHidesAnswer(
  ui: Pick<GraphUi, 'quiz'>,
  action: GraphAction,
  view: GraphView,
): boolean {
  if (ui.quiz === null || ui.quiz.done || ui.quiz.picked !== null) return false;
  return action.type === 'navigate' && view.nodes.get(action.id)?.kind === 'option';
}

export { nameMasked } from './masking';

/**
 * What the polite live region says after a selection, with what its badge says
 * of the cards due. A technique whose name the canvas masks (a recall prompt
 * selects the card's technique; the tour's ask step) reads exactly as its
 * disc's aria-label does — "Hidden technique in <position>" — or the region
 * would speak the answer before Reveal.
 */
export function announce(
  view: GraphView,
  ui: Pick<GraphUi, 'selected' | 'expanded' | 'recall' | 'tour' | 'chain'>,
): string {
  const id = ui.selected;
  if (id === null) return '';
  const info = view.nodes.get(id);
  if (info === undefined) return '';
  const isDue = (card: string): boolean => view.nodes.get(card)?.srs?.dueToday === true;
  if (info.kind === 'position') {
    const n = info.children.length;
    const open = ui.expanded.has(id) ? 'expanded' : 'collapsed';
    const due = info.children.filter(isDue).length;
    return `${info.name}, position, ${open}, ${n} technique${n === 1 ? '' : 's'}${due > 0 ? `, ${due} due` : ''}`;
  }
  const parent = info.parent === null ? undefined : view.nodes.get(info.parent)?.name;
  const place = parent === undefined ? '' : ` in ${parent}`;
  if (nameMasked(ui, id, view)) return HIDDEN_NAME + place;
  return `${info.name}, technique${place}${isDue(id) ? ', due' : ''}`;
}

export interface GraphKeysProps {
  view: GraphView;
  /** The toolbar's search input (`/` focuses it; Escape in it clears it first). */
  searchRef: RefObject<HTMLInputElement | null>;
}

/** The map's keyboard listener, and the live region that reads out the selection. */
export function GraphKeys({ view, searchRef }: GraphKeysProps) {
  const dispatch = useDispatch();
  const store = useGraphStoreApi();
  const viewRef = useRef(view);
  useEffect(() => {
    viewRef.current = view;
  }, [view]);

  const focusRetry = useRef<number | null>(null);
  useEffect(() => {
    const stopFocusing = (): void => {
      if (focusRetry.current !== null) cancelAnimationFrame(focusRetry.current);
      focusRetry.current = null;
    };
    /** Focus the target's button once it is mounted, rendered and visible. */
    const focusNode = (id: string): void => {
      stopFocusing();
      let frames = 0;
      const attempt = (): void => {
        focusRetry.current = null;
        const button = nodeButton(id);
        if (button !== null) {
          button.focus({ preventScroll: true });
          if (document.activeElement === button) return;
        }
        frames += 1;
        if (frames < FOCUS_FRAMES) focusRetry.current = requestAnimationFrame(attempt);
      };
      focusRetry.current = requestAnimationFrame(attempt);
    };
    /** Drop DOM focus from a map node (it would otherwise answer the next Enter). */
    const blurNode = (): void => {
      stopFocusing();
      const active = document.activeElement;
      if (active instanceof HTMLElement && active.closest('.react-flow__node') !== null) {
        active.blur();
      }
    };
    const onKey = (event: KeyboardEvent): void => {
      if (event.defaultPrevented) return;
      const inText = isTextTarget(event.target);
      if (event.key === 'Escape') {
        if (modalDialogOpen()) return;
        const input = searchRef.current;
        if (inText && event.target === input && input !== null && input.value !== '') {
          dispatch({ type: 'filters/search', value: '' });
        } else {
          dispatch({ type: 'peel' });
        }
        event.stopPropagation();
        return;
      }
      // The search field owns its keys; so do the browser's and the OS's shortcuts.
      if (inText || event.ctrlKey || event.metaKey || event.altKey) return;
      const chrome = inChrome(event.target);
      if (event.key === '/' && !chrome) {
        event.preventDefault();
        searchRef.current?.focus();
        return;
      }
      const activation = event.key === 'Enter' || event.key === ' ';
      if (activation && activatesNatively(event.target)) return;
      const state = store.getState();
      const action = keyAction(
        { key: event.key, shiftKey: event.shiftKey, node: nodeOf(event.target) },
        state,
        viewRef.current,
      );
      if (action === null || action.type === 'peel') return;
      if (chrome && !chromeMayUse(action, event.key, surfaceOf(event.target))) return;
      if (quizHidesAnswer(state, action, viewRef.current)) return;
      event.preventDefault();
      dispatch(action);
      if (action.type === 'navigate' || action.type === 'recall/prompt') focusNode(action.id);
      // A new question: the station keyboard focus was left on is not its answer
      // (Enter there would pick it); the HUD's live line reads the question.
      if (action.type === 'quiz/next' || action.type === 'quiz/start') blurNode();
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      stopFocusing();
    };
  }, [dispatch, store, searchRef]);

  const selectLine = useCallback((s: GraphUi): string => announce(view, s), [view]);
  const line = useGraphUi(selectLine);
  return (
    <p className="g-live" aria-live="polite" aria-atomic="true">
      {line}
    </p>
  );
}
