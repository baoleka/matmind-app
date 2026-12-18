/**
 * Session mode (SPEC §8 "A session"): while a Review card, a rehearsal, a
 * Rules drill or a timer is running, the tab bar steps aside on a phone, so
 * the screen's own action sits under the thumb and nothing pulls you out by
 * accident. The screen shows its own way out (a cross), always.
 *
 * `<html data-session>` carries it, ref-counted like the sheet's
 * `data-sheet-modal`: two sessions overlapping for a frame (a route change)
 * never leave the attribute behind or drop it early. tokens.css reads it:
 * `--tabbar-h: 0px`, and the bar slides out.
 */
import { useLayoutEffect } from 'react';

export const SESSION_ATTR = 'data-session';

type SessionRoot = Pick<HTMLElement, 'setAttribute' | 'removeAttribute'>;

const holds = new WeakMap<SessionRoot, number>();

/** Marks a session as running; the returned function ends it (once). */
export function holdSession(root: SessionRoot): () => void {
  const held = holds.get(root) ?? 0;
  if (held === 0) root.setAttribute(SESSION_ATTR, '');
  holds.set(root, held + 1);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    const left = (holds.get(root) ?? 1) - 1;
    if (left > 0) {
      holds.set(root, left);
      return;
    }
    holds.delete(root);
    root.removeAttribute(SESSION_ATTR);
  };
}

/** Holds session mode while `active` (and while the screen is mounted). */
export function useSessionMode(active: boolean): void {
  useLayoutEffect(() => {
    if (!active) return;
    return holdSession(document.documentElement);
  }, [active]);
}
