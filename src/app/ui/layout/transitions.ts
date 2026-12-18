/**
 * Page transitions (phase4 spec §1.1, §4.1 VT-1..VT-10).
 *
 * Every route element (routes.tsx `page()`) and the graph's <Activity>
 * (App.tsx) sit in a `<ViewTransition default="none" enter={PAGE_ENTER}
 * exit={PAGE_EXIT}>`: the screen that mounts fades in with the
 * view-transition class `page-in`, the one that unmounts fades out with
 * `page-out` (tokens.css "Page crossfade" — opacity only, both
 * reduced-motion switches zero it). `default="none"` keeps every other
 * Transition inside a screen (a deferred search, a Suspense reveal, the
 * graph's filters) from snapshotting the whole page.
 *
 * Only a Transition-marked update animates a <ViewTransition>. BrowserRouter
 * already wraps its location updates in `startTransition`, so a <NavLink>
 * click cross-fades with no extra code. A PROGRAMMATIC navigation reaches the
 * router synchronously from inside whatever scope called it, so one that
 * should cross-fade (the `g` chord, the Library pane, useSmartBack's
 * fallback) goes through `navigateWithTransition`. Browser Back / Forward is
 * a popstate, which React finishes synchronously: an instant cut by design
 * (VT-8). A `flushSync` anywhere in the commit aborts the whole transition
 * (VT-10) — the first suspect if a crossfade ever stops playing.
 *
 * Under an open sheet the pages swap without a fade (`navigateUnderSheet`):
 * the browser paints a crossfade over everything, the sheet included, and the
 * sheet sliding off the new page is the motion already.
 */
import { addTransitionType, startTransition } from 'react';
import type { NavigateFunction } from 'react-router';

/** The type of a navigation made behind an open sheet. */
const UNDER_SHEET = 'under-sheet';

/** The view-transition class a mounting page enters with. */
export const PAGE_ENTER = { default: 'page-in', [UNDER_SHEET]: 'none' } as const;
/** The view-transition class an unmounting page exits with. */
export const PAGE_EXIT = { default: 'page-out', [UNDER_SHEET]: 'none' } as const;

/** `navigate(to)` inside a Transition, so the route <ViewTransition>s cross-fade it. */
export function navigateWithTransition(navigate: NavigateFunction, to: string): void {
  startTransition(() => {
    void navigate(to);
  });
}

/**
 * `navigate(to)` behind a sheet that closes once the page is there: the pages
 * swap at once, with no fade.
 */
export function navigateUnderSheet(navigate: NavigateFunction, to: string): void {
  startTransition(() => {
    addTransitionType(UNDER_SHEET);
    void navigate(to);
  });
}
