/**
 * Pointer hover on the canvas (Phase 2 spec §1.1 / §3.3 / §3.12,
 * REQ-hover-1) — a tiny module store, deliberately OUTSIDE the reducer.
 *
 * Hover is the one piece of canvas state that changes at pointer speed and
 * has no learning meaning: routing it through `dispatch` would rebuild the
 * model and re-render every node each time the mouse crosses a disc. Two
 * fields ride here instead:
 *
 * - `hover` — the technique the pointer RESTS on (desktop only, 150 ms), which
 *   the HoverCard shows. Leaving clears it at once; resting on another node
 *   restarts the delay, so sweeping down a strip never flashes cards.
 * - `hint`  — the position a "Leads to" chip names, while the pointer or the
 *   focus is on the chip; its station draws the `.is-hint` ring. No delay.
 *
 * Nodes subscribe with `useIsHint(id)`, which snapshots a BOOLEAN, so moving
 * the hint re-renders the two stations whose answer changed, never all of them.
 * Touch never writes here: the node components gate on `pointerType ===
 * 'mouse'` (the `(hover: hover)` device class).
 */
import { useSyncExternalStore } from 'react';

/** The pointer must rest this long before the hover card may show. */
export const HOVER = { delayMs: 150 } as const;

export interface HoverState {
  readonly hover: string | null;
  readonly hint: string | null;
}

const IDLE: HoverState = { hover: null, hint: null };

let state: HoverState = IDLE;
let pending: ReturnType<typeof setTimeout> | null = null;
const listeners = new Set<() => void>();

function commit(next: HoverState): void {
  if (next.hover === state.hover && next.hint === state.hint) return;
  state = next;
  for (const listener of listeners) listener();
}

function cancelPending(): void {
  if (pending === null) return;
  clearTimeout(pending);
  pending = null;
}

export function getHover(): HoverState {
  return state;
}

export function subscribeHover(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * `id` → becomes the hover after `HOVER.delayMs` of rest (a later call —
 * another node, or `null` — cancels it); `null` → clears it at once.
 */
export function setHover(id: string | null): void {
  cancelPending();
  if (id === null) {
    commit({ ...state, hover: null });
    return;
  }
  if (id === state.hover) return;
  pending = setTimeout(() => {
    pending = null;
    commit({ ...state, hover: id });
  }, HOVER.delayMs);
}

/** The portal chip under the pointer points at `id` (or at nothing). Immediate. */
export function setHint(id: string | null): void {
  commit({ ...state, hint: id });
}

/** Back to idle (screen unmount, tests). */
export function resetHover(): void {
  cancelPending();
  commit(IDLE);
}

/** The whole hover state (HoverCard). */
export function useHover(): HoverState {
  return useSyncExternalStore(subscribeHover, getHover, getHover);
}

/** Whether `id` is the hinted portal target — a boolean snapshot, so only changed hexes render. */
export function useIsHint(id: string): boolean {
  const read = (): boolean => state.hint === id;
  return useSyncExternalStore(subscribeHover, read, read);
}
