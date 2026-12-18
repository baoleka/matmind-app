/**
 * useMediaQuery — a live boolean for one CSS media query (phase4 spec §1.1,
 * §4.3), the same shape as Phase 3's `useFinePointer`: `useSyncExternalStore`
 * over `matchMedia`, re-rendering when the query flips (a window resize, a
 * rotation), server snapshot `false`, and `matchMedia` guarded — tests run in
 * plain node, where `window` does not exist.
 *
 * The layout breakpoints are exactly two (plan §3.1 "Density"):
 * - `BP_RAIL` 840 px — the nav rail replaces the bottom tab bar and the
 *   Library becomes list + detail (`useWideLayout()`).
 * - `BP_PANEL` 1024 px — the graph's side panel (Phase 1; `PANEL_QUERY`, read
 *   by GraphScreen through `getLayoutQuery`).
 * Both hold still while a card's player is full screen — its Full screen, or the player's
 * own ⛶ — and up to a second after (`holdLayout`, below).
 * tokens.css writes the same literals in its media queries (`--bp-rail` /
 * `--bp-panel` document them there — `@media` cannot read a custom property).
 */
import { useCallback, useSyncExternalStore } from 'react';

export const BP_RAIL = 840;
export const BP_PANEL = 1024;

/** The rail + two-pane query (`useWideLayout`). */
export const WIDE_QUERY = `(min-width: ${BP_RAIL}px)`;

/** The graph's side-panel query (GraphScreen: the panel replaces the sheet). */
export const PANEL_QUERY = `(min-width: ${BP_PANEL}px)`;

function mediaQueryList(query: string): MediaQueryList | null {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return null;
  return window.matchMedia(query);
}

/** The query right now: false without `matchMedia` (node, old engines). */
export function getMediaQuery(query: string): boolean {
  return mediaQueryList(query)?.matches ?? false;
}

/** Calls `onChange` when the query flips; a no-op without `matchMedia`. */
export function subscribeMediaQuery(query: string, onChange: () => void): () => void {
  const list = mediaQueryList(query);
  if (list === null) return () => undefined;
  list.addEventListener('change', onChange);
  return () => list.removeEventListener('change', onChange);
}

const serverSnapshot = (): boolean => false;

export function useMediaQuery(query: string): boolean {
  const subscribe = useCallback(
    (onChange: () => void) => subscribeMediaQuery(query, onChange),
    [query],
  );
  const getSnapshot = useCallback(() => getMediaQuery(query), [query]);
  return useSyncExternalStore(subscribe, getSnapshot, serverSnapshot);
}

// ─── The layout held still while a card's Full screen is on ─────────────────
//
// The two layout breakpoints swap whole trees: the Library (840 px) renders
// list + detail instead of one pane, the graph (1024 px) a side panel instead
// of the sheet. A Drive card's Turn rotates a phone whose long side is ≥ 840 px
// past BP_RAIL, and a narrow desktop window widens in full screen: the tree
// swapped, the card unmounted, full screen closed, the video was lost and the
// app could stay turned (max review run 0, LibraryScreen.tsx:461). So the
// card holds the layout before it asks for full screen (`holdLayout`): the
// layout queries answer what they said then until the hold is released —
// once the card leaves full screen and a turned screen has turned back — and
// then follow the viewport again. A player's own ⛶ inside a card (YouTube's,
// a file's, Drive's without ours) holds it from its `fullscreenchange`: on a
// phone that comes before the landscape lock turns the screen; on a desktop
// the browser resizes the viewport first, so a narrow window can still swap
// the tree under it (known limit).

let held: ReadonlyMap<string, boolean> | null = null;
let holds = 0;
/** Bumped by the test seam: a release from before it no longer counts. */
let generation = 0;
const releaseListeners = new Set<() => void>();

/**
 * Holds WIDE_QUERY and PANEL_QUERY at their current answers until the
 * release it returns is called (once; again does nothing). Holds nest: the
 * layout follows the viewport again, and its readers re-render, when the
 * last one is released — one hold for the whole page let a late release
 * drop a newer Full screen's hold (B7 review round 2).
 */
export function holdLayout(): () => void {
  if (holds === 0) {
    held = new Map(
      [WIDE_QUERY, PANEL_QUERY].map((query) => [query, getMediaQuery(query)] as const),
    );
  }
  holds += 1;
  const taken = generation;
  let released = false;
  return () => {
    if (released || taken !== generation) return;
    released = true;
    holds -= 1;
    if (holds > 0) return;
    held = null;
    for (const onChange of releaseListeners) onChange();
  };
}

/** Test seam: no hold, and the releases still out (a deferred one) count for nothing. */
export function resetLayoutHoldForTesting(): void {
  generation += 1;
  holds = 0;
  held = null;
}

/** Whether the viewport reads as the held layout again (true when nothing is held). */
export function layoutMatchesHeld(): boolean {
  if (held === null) return true;
  for (const [query, value] of held) if (getMediaQuery(query) !== value) return false;
  return true;
}

/** A layout query right now: its held answer while the layout is held. */
export function getLayoutQuery(query: string): boolean {
  return held?.get(query) ?? getMediaQuery(query);
}

/** Calls `onChange` when the query flips or the hold is released. */
export function subscribeLayoutQuery(query: string, onChange: () => void): () => void {
  const off = subscribeMediaQuery(query, onChange);
  releaseListeners.add(onChange);
  return () => {
    off();
    releaseListeners.delete(onChange);
  };
}

/** `useMediaQuery` for a layout breakpoint: held still while a card's player is full screen. */
export function useLayoutQuery(query: string): boolean {
  const subscribe = useCallback(
    (onChange: () => void) => subscribeLayoutQuery(query, onChange),
    [query],
  );
  const getSnapshot = useCallback(() => getLayoutQuery(query), [query]);
  return useSyncExternalStore(subscribe, getSnapshot, serverSnapshot);
}

/** ≥ 840 px: the nav rail and the two-pane Library (phase4 spec D-2 / D-3). */
export function useWideLayout(): boolean {
  return useLayoutQuery(WIDE_QUERY);
}
