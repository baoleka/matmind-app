/**
 * Scroll restoration for the declarative router (phase4 spec §2.3, §4.2
 * SR-1..SR-6). react-router's own <ScrollRestoration> needs a data router
 * and throws under BrowserRouter, so the shell keeps its own.
 *
 * - Keyed ONLY on `location.key` (SR-2). A kit Sheet with `historyKey`
 *   pushes an entry carrying the SAME key, and so does the graph's selection
 *   (they spread `history.state`), so closing a sheet with Android Back is a
 *   POP that changes no key: nothing re-runs, nothing jumps. The Sheet's
 *   stale-entry skipper (a synthetic second pop) is invisible for the same
 *   reason.
 * - A new entry (PUSH / REPLACE) starts at the top; a POP (Back / Forward)
 *   returns to where that entry was left — 0 when it was never left.
 * - Saved in the layout-effect CLEANUP of the leaving key — the mutation
 *   phase of the next commit, before this sibling's routes swap their DOM
 *   (ScrollRestore renders ahead of them) — and on `visibilitychange` →
 *   hidden / `pagehide`. The map lives in this module: it survives
 *   re-renders, not a reload.
 * - The graph is left alone in both directions (SR-3): `.g-screen` is
 *   position: fixed (the document never scrolls there) and <Activity> keeps
 *   its inner scrollers for free, so no graph entry is saved and no
 *   `scrollTo` runs on `/graph*`.
 * - `key === 'default'` (the first entry of a fresh load, or any entry after
 *   a raw `pushState(null, …)`) is never restorable (SR-4).
 * - Bounded re-apply: a POP can land before the screen's data paints (one
 *   global Suspense, live queries), when the document is too short and
 *   `scrollTo` clamps. The target is re-applied each frame until the
 *   document can hold it, for at most SCROLL_RESTORE_FRAMES frames /
 *   SCROLL_RESTORE_MS — and the first wheel / touch / key of the user
 *   cancels it, so nobody who scrolls during a load gets yanked back.
 * - `history.scrollRestoration = 'manual'` is set once in main.tsx (SR-5).
 */
import { useLayoutEffect } from 'react';
import { useLocation, useNavigationType } from 'react-router';

/** Frames the restore target is re-applied while the page grows into it. */
export const SCROLL_RESTORE_FRAMES = 10;
/** …and the wall-clock bound on the same loop. */
export const SCROLL_RESTORE_MS = 300;

/** False on the graph (`/graph`, `/graph/…`) — never on a path that only starts with "graph". */
export function isRestorablePath(pathname: string): boolean {
  return !(pathname === '/graph' || pathname.startsWith('/graph/'));
}

/** False for the router's placeholder key (a fresh load, a state-less entry). */
export function isRestorableKey(key: string): boolean {
  return key !== 'default' && key !== '';
}

/** Where to scroll for this navigation: the saved offset on POP, the top otherwise; null = leave it. */
export function scrollTargetFor(
  navType: 'POP' | 'PUSH' | 'REPLACE',
  key: string,
  saved: ReadonlyMap<string, number>,
): number | null {
  if (!isRestorableKey(key)) return null;
  return navType === 'POP' ? (saved.get(key) ?? 0) : 0;
}

/** location.key → window.scrollY when that entry was left. */
const positions = new Map<string, number>();

/** Records the offset of the entry being left (not on the graph, not for a placeholder key). */
function save(key: string, pathname: string): void {
  if (!isRestorablePath(pathname) || !isRestorableKey(key)) return;
  positions.set(key, window.scrollY);
}

function scrollToY(top: number): void {
  window.scrollTo({ top, left: 0, behavior: 'instant' });
}

/** User input that ends a pending re-apply. */
const USER_SCROLL_EVENTS = ['wheel', 'touchstart', 'keydown'] as const;

export function useScrollRestore(): void {
  const { key, pathname } = useLocation();
  const navType = useNavigationType();

  useLayoutEffect(() => {
    if (typeof window === 'undefined') return undefined;
    let frame: number | null = null;
    const stop = (): void => {
      if (frame !== null) cancelAnimationFrame(frame);
      frame = null;
      for (const type of USER_SCROLL_EVENTS) window.removeEventListener(type, stop, true);
    };

    const target = isRestorablePath(pathname) ? scrollTargetFor(navType, key, positions) : null;
    if (target !== null) {
      scrollToY(target);
      const fits = (): boolean =>
        document.documentElement.scrollHeight >= target + window.innerHeight;
      if (target > 0 && !fits()) {
        const started = performance.now();
        let frames = 0;
        const reapply = (): void => {
          frame = null;
          frames += 1;
          scrollToY(target);
          const spent = frames >= SCROLL_RESTORE_FRAMES;
          const late = performance.now() - started >= SCROLL_RESTORE_MS;
          if (fits() || spent || late) stop();
          else frame = requestAnimationFrame(reapply);
        };
        for (const type of USER_SCROLL_EVENTS) {
          window.addEventListener(type, stop, { capture: true, passive: true });
        }
        frame = requestAnimationFrame(reapply);
      }
    }

    // Leaving the page (tab switch, app switch, bfcache) is a save point too.
    const onHide = (): void => {
      if (document.visibilityState === 'hidden') save(key, pathname);
    };
    const onPageHide = (): void => save(key, pathname);
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('pagehide', onPageHide);

    return () => {
      stop();
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('pagehide', onPageHide);
      save(key, pathname);
    };
    // Keyed on the entry only (SR-2): a same-key POP (a sheet closing) must not re-run.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
}
