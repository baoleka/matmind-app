/**
 * Writing mode (SPEC §8 "A session"): the on-screen keyboard takes half of a
 * phone, so while it is up the tab bar gives its row to the text. It holds the
 * session's own attribute (useSessionMode.ts), so the same rules clear it.
 *
 * It follows the keyboard, not the focus. By the focus, the bar came back the
 * moment a finger pressed Save: the dock rose, the release landed on a tab and
 * the note was not saved. The page is cut when the keyboard opens and whole
 * again when it closes (`interactive-widget=resizes-content`, index.html), and
 * Android's Back, which closes it without moving the focus, counts too.
 *
 * Hidden (a sign-in over the app keeps the screens in a hidden Activity), it
 * forgets the keyboard: it is no longer watched, and the screen comes back
 * with it down (review 2026-12-17).
 */
import { useEffect, useState } from 'react';
import { getFinePointer } from './useFinePointer';
import { useSessionMode } from './useSessionMode';

/** More than an address bar coming or going (56 px), less than any keyboard. */
export const KEYBOARD_PX = 120;

export interface PageBox {
  width: number;
  height: number;
}

/**
 * The page's height before the keyboard came up, or null while it is down:
 * the next value after a resize from `before` to `now`. Only a drop with a
 * field in hand (`writing`) is a keyboard; a turned phone starts over.
 */
export function heightBehindKeyboard(
  behind: number | null,
  before: PageBox,
  now: PageBox,
  writing: boolean,
): number | null {
  if (now.width !== before.width) return null;
  if (behind !== null) return now.height > behind - KEYBOARD_PX ? null : behind;
  return writing && before.height - now.height > KEYBOARD_PX ? before.height : null;
}

const pageBox = (): PageBox => ({ width: window.innerWidth, height: window.innerHeight });

const writes = (element: Element | null): boolean =>
  element !== null && /^(?:TEXTAREA|INPUT)$/.test(element.tagName);

/** For a screen where one writes: the tab bar is away while the keyboard is up. */
export function useWritingMode(): void {
  const [up, setUp] = useState(false);

  useEffect(() => {
    // With a mouse there is no such keyboard: a short window is only short.
    if (getFinePointer()) return undefined;
    let before = pageBox();
    let behind: number | null = null;
    const onResize = (): void => {
      const now = pageBox();
      behind = heightBehindKeyboard(behind, before, now, writes(document.activeElement));
      before = now;
      setUp(behind !== null);
    };
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
      setUp(false);
    };
  }, []);

  useSessionMode(up);
}
