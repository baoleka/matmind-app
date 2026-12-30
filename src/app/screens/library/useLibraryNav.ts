/**
 * Library navigation hooks (phase4 spec §3.1 L-3 / L-6, §3.2 R-8, §4.3 D-3):
 * how the Library moves through history without fighting the shell's scroll
 * restoration (ui/layout/useScrollRestore — every PUSH / REPLACE starts at
 * the top, every POP returns to where its entry was left).
 *
 * - `useEditorParams` — the editors are search params. Opening one PUSHES an
 *   entry marked `libraryEditor`; closing it pops that entry (history back)
 *   instead of replacing it, so no duplicate entry is left behind and the
 *   page comes back exactly where it was. The card's own page pushes its
 *   editor the same way (`cardEditor`), so Save and Cancel come back to the
 *   card. An editor reached by any other link (no mark: a deep link, Review's
 *   "Add a trigger") closes by stripping its param with a replace, as before.
 * - `useListBack` — a position opened from the list goes back through
 *   history (the list returns with its query, sort and scroll); one reached
 *   any other way (a deep link, the graph's "Open in Library") links to the
 *   list instead of leaving the Library.
 * - `<SameViewScroll>` — a navigation that changes the URL but not the view
 *   around the user's place (an editor param, the sort, the open position
 *   beside the list at ≥ 840px) keeps the window scroll the shell would
 *   otherwise reset to the top.
 * - `<PaneScrollSave>` + `usePaneScroll` — the two-pane detail (≥ 840px) is
 *   its own scroller, which the shell's window restoration never sees: they
 *   give it the same per-entry memory (Back from a technique returns to the
 *   place in the pane the user left, even though the screen remounted).
 *
 * Every history step that could fire twice (a double tap on Cancel or Back)
 * is guarded per VISIT to an entry (`useOncePerVisit`): a second
 * `navigate(-1)` would leave the screen, yet a Forward back onto the same
 * entry must close / go back again. And an editor is opened from, and closes,
 * its own entry only (`isAtEntry`): the second tap of a double tap opens no
 * twin over it, and a save still being written when Back was pressed lands on
 * the page under it.
 */
import { useCallback, useLayoutEffect, useRef, type RefObject } from 'react';
import { useLocation, useNavigate, useNavigationType, useSearchParams } from 'react-router';
import type { PageHeaderBack } from '../../ui/kit/PageHeader';
import { isAtEntry } from '../../ui/layout/entryKey';
import {
  isRestorableKey,
  SCROLL_RESTORE_FRAMES,
  SCROLL_RESTORE_MS,
} from '../../ui/layout/useScrollRestore';
import {
  entryState,
  hasEntryFlag,
  paneScrollTarget,
  withoutEditorParams,
  withParam,
  type EditorParam,
} from './libraryLogic';

export interface EditorParams {
  /** Open an editor: push `?<key>=<value>` (the list's own params stay). */
  open: (key: EditorParam, value: string) => void;
  /** Close whichever editor is open (see the header). */
  close: () => void;
  /** Close it once its card is gone (deleted, merged): never back to that card's own page. */
  closeGone: () => void;
}

/**
 * A guard for a history step that must run once per VISIT to the current
 * entry: `take()` is true the first time, false until the entry changes. A
 * double tap reaches a handler twice before its `navigate(-1)` lands (the
 * second would leave the screen). It re-arms on every change of entry, not
 * per `location.key`: a Forward back onto an entry already left brings the
 * SAME key back, and a guard keyed on it would swallow every later close.
 */
export function useOncePerVisit(): () => boolean {
  const { key } = useLocation();
  const spent = useRef(false);
  useLayoutEffect(() => {
    spent.current = false;
  }, [key]);
  return useCallback(() => {
    if (spent.current) return false;
    spent.current = true;
    return true;
  }, []);
}

/**
 * The address the browser shows; '' where there is none. A navigation moves it
 * at once and the screen after, in a transition: what lands in between reads
 * here that the user has already gone.
 */
export function pageAddress(): string {
  const at = typeof window === 'undefined' ? undefined : window.location;
  return at === undefined ? '' : at.pathname + at.search;
}

export function useEditorParams(): EditorParams {
  const location = useLocation();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const take = useOncePerVisit();
  const fromCard = hasEntryFlag(location.state, 'cardEditor');
  const pushed = fromCard || hasEntryFlag(location.state, 'libraryEditor');
  const { key } = location;

  const open = useCallback(
    (param: EditorParam, value: string) => {
      // The second tap of a double tap. Nothing shows until the card is read, so
      // the page still takes it, and an editor over itself would close onto itself.
      if (searchParams.get(param) === value || !isAtEntry(key)) return;
      setSearchParams((prev) => withParam(withoutEditorParams(prev), param, value), {
        state: entryState('libraryEditor'),
      });
    },
    [searchParams, key, setSearchParams],
  );

  const leave = useCallback(
    (back: boolean) => {
      if (!isAtEntry(key) || !take()) return;
      if (back) void navigate(-1);
      else setSearchParams((prev) => withoutEditorParams(prev), { replace: true });
    },
    [key, take, navigate, setSearchParams],
  );
  const close = useCallback(() => leave(pushed), [leave, pushed]);
  const closeGone = useCallback(() => leave(pushed && !fromCard), [leave, pushed, fromCard]);

  return { open, close, closeGone };
}

/** The accessible name of a position page's back control (R-8). */
export const BACK_TO_LIBRARY = 'Back to library';

/** A position page's back control: history when the list opened it, else a link to `listHref`. */
export function useListBack(listHref: string): PageHeaderBack {
  const location = useLocation();
  const navigate = useNavigate();
  const take = useOncePerVisit();
  const onBack = useCallback(() => {
    if (take()) void navigate(-1);
  }, [take, navigate]);
  return hasEntryFlag(location.state, 'libraryList')
    ? { onBack, label: BACK_TO_LIBRARY }
    : { to: listHref, label: BACK_TO_LIBRARY };
}

/**
 * Keeps the window scroll across a navigation whose `view` is unchanged — a
 * null component, rendered as the screen's FIRST child: its layout cleanup
 * reads the offset, and React runs a fiber's layout cleanup after its own
 * subtree's DOM changes but before its later siblings', so nothing the
 * commit changes elsewhere in the screen can have moved (or clamped) the
 * offset yet. The restore runs after useScrollRestore's reset (the shell
 * renders ahead of the routes), in the same frame, so nothing jumps.
 */
export function SameViewScroll({ view }: { view: string }): null {
  const { key } = useLocation();
  const navType = useNavigationType();
  const left = useRef<{ view: string; y: number } | null>(null);
  useLayoutEffect(() => {
    const previous = left.current;
    if (previous !== null && previous.view === view && navType !== 'POP' && previous.y > 0) {
      window.scrollTo({ top: previous.y, left: 0, behavior: 'instant' });
    }
    return () => {
      left.current = { view, y: window.scrollY };
    };
    // Keyed on the entry, like useScrollRestore: `view` / `navType` are read for that entry.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return null;
}

// ─── The detail pane's own scroll (≥ 840px — phase4 spec D-4, L-6) ──────────

/** location.key → the detail pane's scrollTop when that entry was left. */
const paneOffsets = new Map<string, number>();

/**
 * The offset a restore is still growing into (the pane's data lands a frame
 * or two after the screen mounts, and until then `scrollTop` clamps): the
 * saved place of that entry is the target, not the clamped reading. Cleared
 * once the pane holds it, the budget runs out or the user scrolls.
 */
let panePending: { key: string; top: number } | null = null;

/** User input that ends a pending re-apply (as the shell's window restore). */
const PANE_USER_EVENTS = ['wheel', 'touchstart', 'keydown'] as const;

/**
 * Saves the pane's offset when an entry is left. A null component rendered
 * AHEAD of the screen (like SameViewScroll): its layout cleanup runs before
 * the screen's own DOM changes — a new position's content, or the whole
 * screen's removal — so the reading is the offset the user left, never one
 * clamped by content that is already going away.
 */
export function PaneScrollSave({ pane }: { pane: RefObject<HTMLElement | null> }): null {
  const { key } = useLocation();
  useLayoutEffect(
    () => () => {
      const el = pane.current;
      if (el === null || !isRestorableKey(key)) return;
      paneOffsets.set(key, panePending?.key === key ? panePending.top : el.scrollTop);
    },
    [key, pane],
  );
  return null;
}

/**
 * Scrolls the pane for each entry (`paneScrollTarget`): back to where it was
 * left on a POP, to the top when another position opens. `view` is what the
 * pane shows (the open position id, '' for none). A restore the pane cannot
 * hold yet is re-applied each frame until it can, within the shell's budget
 * (SCROLL_RESTORE_FRAMES / SCROLL_RESTORE_MS); the user's first wheel, touch
 * or key ends it. Call it in the screen body (its layout effect runs after
 * the pane's ref is attached); pair it with <PaneScrollSave> rendered first.
 */
export function usePaneScroll(pane: RefObject<HTMLElement | null>, view: string): void {
  const { key } = useLocation();
  const navType = useNavigationType();
  const shown = useRef<string | null>(null);

  useLayoutEffect(() => {
    const previous = shown.current;
    shown.current = view;
    const el = pane.current;
    if (el === null) return undefined;
    const saved = isRestorableKey(key) ? paneOffsets.get(key) : undefined;
    const top = paneScrollTarget(navType, saved, previous, view);
    if (top === null) return undefined;
    el.scrollTo({ top, left: 0, behavior: 'instant' });
    const fits = (): boolean => el.scrollHeight >= top + el.clientHeight;
    if (top === 0 || fits()) {
      panePending = null;
      return undefined;
    }

    const pending = { key, top };
    panePending = pending;
    const started = performance.now();
    let frames = 0;
    let frame: number | null = null;
    // Stops the loop (a cleanup: leaving mid-restore keeps `panePending`).
    const unlisten = (): void => {
      if (frame !== null) cancelAnimationFrame(frame);
      frame = null;
      for (const type of PANE_USER_EVENTS) window.removeEventListener(type, settle, true);
    };
    // Ends the restore: the pane holds its place, the budget ran out, or the user took over.
    const settle = (): void => {
      unlisten();
      if (panePending === pending) panePending = null;
    };
    const reapply = (): void => {
      frame = null;
      frames += 1;
      el.scrollTo({ top, left: 0, behavior: 'instant' });
      const spent = frames >= SCROLL_RESTORE_FRAMES;
      const late = performance.now() - started >= SCROLL_RESTORE_MS;
      if (fits() || spent || late) settle();
      else frame = requestAnimationFrame(reapply);
    };
    for (const type of PANE_USER_EVENTS) {
      window.addEventListener(type, settle, { capture: true, passive: true });
    }
    frame = requestAnimationFrame(reapply);
    // Leaving mid-restore stops the loop but keeps `panePending`, so PaneScrollSave
    // (whichever of the two cleanups runs first) saves the target, not the clamped offset.
    return unlisten;
    // Keyed on the entry, like the shell's restore: `view` / `navType` are read for that entry.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
}
