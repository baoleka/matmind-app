/**
 * What Enter does while you type.
 *
 * With Ctrl or ⌘: the main button of what you are writing, without leaving
 * the keys — Capture's Save, Review's Check or Reveal, an editor's Save. Each
 * screen calls that button's own handler: the chord is a second way in, never
 * a second action.
 *
 * Alone, in a one-line field on a phone: its keyboard goes away, so the key
 * that says "Done" or "Search" does it. A computer has no keyboard to put
 * away, and the field keeps its focus.
 */
import type { KeyboardEvent } from 'react';
import { getFinePointer } from '../hooks/useFinePointer';

/** What the chord reads of a keydown (a plain object in the tests). */
export interface SaveChordKey {
  key: string;
  metaKey: boolean;
  ctrlKey: boolean;
  isComposing?: boolean;
}

/** Ctrl + Enter or ⌘ + Enter (C-3) — never the Enter that ends an IME composition. */
export function isSaveChord(e: SaveChordKey): boolean {
  return e.key === 'Enter' && (e.metaKey || e.ctrlKey) && e.isComposing !== true;
}

/** The same, asked of a React key event. */
export function pressesSave(event: KeyboardEvent): boolean {
  return isSaveChord({
    key: event.key,
    metaKey: event.metaKey,
    ctrlKey: event.ctrlKey,
    isComposing: event.nativeEvent.isComposing,
  });
}

/** The chord as this keyboard spells it: ⌘ on Apple hardware, Ctrl elsewhere. */
export function saveChordLabel(userAgent: string): string {
  return /Mac|iPhone|iPad|iPod/.test(userAgent) ? '⌘↵' : 'Ctrl+↵';
}

/** The `onKeyDown` of a one-line field: a phone's Enter puts its keyboard away. */
export function closesKeyboard(event: KeyboardEvent<HTMLElement>): void {
  if (event.key !== 'Enter' || event.ctrlKey || event.metaKey) return;
  if (event.nativeEvent.isComposing || getFinePointer()) return;
  event.preventDefault();
  event.currentTarget.blur();
}
