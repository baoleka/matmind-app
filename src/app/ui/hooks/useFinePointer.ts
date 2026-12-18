/**
 * useFinePointer — true on a device with a hovering, precise pointer (a
 * mouse or trackpad), false on touch (phase3 spec D18, R-3 / R-7 / S-3).
 *
 * Screens use it to decide autofocus: on a phone, focusing the recall line
 * raises the keyboard over the situation it asks about, and focusing a
 * grade button paints a ring nobody asked for; with a mouse, focus is what
 * makes Enter / digits work straight away.
 *
 * `useSyncExternalStore` over `matchMedia('(hover: hover) and (pointer:
 * fine)')`, re-rendering when the pointer changes (a tablet docking a
 * trackpad). The server snapshot is `false`, and `matchMedia` is guarded —
 * tests run in plain node, where `window` does not exist.
 */
import { useSyncExternalStore } from 'react';

export const FINE_POINTER_QUERY = '(hover: hover) and (pointer: fine)';

function finePointerQuery(): MediaQueryList | null {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return null;
  return window.matchMedia(FINE_POINTER_QUERY);
}

/** The pointer right now: false without `matchMedia` (node, old engines). */
export function getFinePointer(): boolean {
  return finePointerQuery()?.matches ?? false;
}

/** Calls `onChange` when the media query flips; a no-op without `matchMedia`. */
export function subscribeFinePointer(onChange: () => void): () => void {
  const query = finePointerQuery();
  if (query === null) return () => undefined;
  query.addEventListener('change', onChange);
  return () => query.removeEventListener('change', onChange);
}

export function useFinePointer(): boolean {
  return useSyncExternalStore(subscribeFinePointer, getFinePointer, () => false);
}
