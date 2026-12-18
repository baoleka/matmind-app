/**
 * In-app full screen for a card's player (SPEC §7 Video). The Fullscreen API
 * takes the frame that holds the player — the iframe itself never moves, so it
 * never reloads and keeps its time, and the top layer escapes the sheets' CSS
 * transforms. Inside, the screen can be turned: the installed app is locked
 * to portrait by its manifest, so a horizontal clip could not fill the screen
 * otherwise. Leaving full screen (the Exit button, Android Back) unlocks the
 * screen, which returns to the manifest's portrait.
 *
 * Max review run 0 (fullscreen.ts):
 * - Ours is the frame — and, once it is, anything inside it: Drive's own ⛶
 *   takes the iframe, a child of the frame, and read as leaving — unlock under
 *   Drive's full screen, the turn lost, focus pulled out of the player (:47).
 *   A player's own full screen on a card that is not ours (YouTube's, a
 *   file's, Drive's without ours) stays the player's (B7 review round 1:
 *   "inside the frame" alone made it ours on every card, its hidden bar
 *   taking the focus and the Space key).
 * - Only the card that was full screen resets and unlocks: every card used to
 *   unlock the page on any full-screen change, cancelling the landscape lock a
 *   YouTube or file player takes for its own full screen (:51).
 * - Turn is offered on a touch screen only — desktop Chrome has `lock()` and
 *   refuses it (:84); a turn superseded mid-rotation (Exit, Back) is an
 *   AbortError, not a screen that can't turn, and a tap while one is pending
 *   is ignored, one turn at a time (:78).
 * - A card that unmounts while full screen unlocks then: the browser's exit
 *   event comes after its listener is gone (:55); a card shown again (the
 *   graph's Activity) re-reads the full-screen element (:44).
 * - The layout breakpoints hold still while OUR Full screen is on
 *   (`holdLayout`, taken before the request), so a Turn past 840 px no longer
 *   swaps the Library's tree and unmounts the card (LibraryScreen.tsx:461);
 *   leaving a turned screen lets go once the viewport reads as held again,
 *   or after TURN_BACK_MS (B7 review rounds 1–2: released with the screen
 *   still landscape, the tree swapped). Each hold is its session's own, so a
 *   late release never drops a newer one. A player's own ⛶ inside a card
 *   holds it too, from its `fullscreenchange` — before the landscape lock
 *   turns a phone; a desktop resizes the viewport first, so a narrow window
 *   can still swap the tree under it (known limit).
 */
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import {
  holdLayout,
  layoutMatchesHeld,
  PANEL_QUERY,
  subscribeMediaQuery,
  WIDE_QUERY,
} from '../hooks/useMediaQuery';
import { useFinePointer } from '../hooks/useFinePointer';

export type Turn = 'landscape' | 'portrait';

/** `lock()` exists in browsers that can turn the screen, but not in TS's DOM lib. */
type TurnableOrientation = ScreenOrientation & { lock?: (orientation: Turn) => Promise<void> };

function screenOrientation(): TurnableOrientation | null {
  if (typeof screen === 'undefined' || screen.orientation === undefined) return null;
  return screen.orientation;
}

/** Back to the manifest's portrait; a no-op where the screen can't be unlocked (Safari). */
function unlockScreen(): void {
  try {
    screenOrientation()?.unlock?.();
  } catch {
    // Nothing to unlock here.
  }
}

/** How long a turned screen may take to turn back before the layout lets go anyway. */
export const TURN_BACK_MS = 1000;

/**
 * Calls `release` once the viewport reads as the held layout again after a
 * turn — on an orientation `change` or a layout query flipping, when it
 * reads so — or after TURN_BACK_MS whatever it reads. Not on the first
 * `change` alone, nor at once: a turn superseded mid-rotation (Exit, Back)
 * may still land landscape after the exit, and letting go then swapped the
 * tree (B7 review round 2). `settled`: no turn of ours is in flight (a
 * player's own full screen ended), so a layout that already reads as held
 * lets go at once.
 */
function afterTurnBack(release: () => void, settled = false): void {
  if (settled && layoutMatchesHeld()) {
    release();
    return;
  }
  const orientation = screenOrientation();
  const offs: (() => void)[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  const finish = (): void => {
    if (timer === undefined) return;
    clearTimeout(timer);
    timer = undefined;
    for (const off of offs) off();
    release();
  };
  const check = (): void => {
    if (layoutMatchesHeld()) finish();
  };
  timer = setTimeout(finish, TURN_BACK_MS);
  offs.push(subscribeMediaQuery(WIDE_QUERY, check), subscribeMediaQuery(PANEL_QUERY, check));
  try {
    orientation?.addEventListener('change', check);
    offs.push(() => {
      try {
        orientation?.removeEventListener('change', check);
      } catch {
        // No events here.
      }
    });
  } catch {
    // No events here: the layout queries or the timer will do it.
  }
}

/** Whether this browser can show an element full screen (an iPhone, say, can't). */
export function fullscreenSupported(): boolean {
  return typeof document !== 'undefined' && document.fullscreenEnabled === true;
}

export interface Fullscreen {
  /**
   * This card's Full screen is on: its frame is the full-screen element — or,
   * once it is, something inside it (Drive's own ⛶). A player's own full
   * screen alone (YouTube's, a file's) is not this card's.
   */
  active: boolean;
  /** Where the screen was turned to; null = as the app holds it. */
  turned: Turn | null;
  /** The screen can be turned here (a touch screen, and it hasn't refused). */
  canTurn: boolean;
  enter: () => void;
  exit: () => void;
  turn: () => void;
}

export function useFullscreen(frameRef: RefObject<HTMLElement | null>): Fullscreen {
  const [active, setActive] = useState(false);
  const [turned, setTurned] = useState<Turn | null>(null);
  const [turnRefused, setTurnRefused] = useState(false);
  const finePointer = useFinePointer();
  /** This card's Full screen is on (see `active`). */
  const mine = useRef(false);
  /** The turn this card locked; read by the listener, the cleanup and the next turn. */
  const turnedRef = useRef<Turn | null>(null);
  /** A lock() still pending: one turn at a time. */
  const turning = useRef(false);
  /** The release of the layout hold this card's Full screen took (null: none). */
  const ownHold = useRef<(() => void) | null>(null);
  /** The release of the hold a player's own full screen inside this card took. */
  const playerHold = useRef<(() => void) | null>(null);

  useEffect(() => {
    /** This card left full screen: unlock what it turned, let its hold go. */
    const leave = (): void => {
      if (!mine.current) return;
      mine.current = false;
      setActive(false);
      setTurned(null);
      const release = ownHold.current;
      ownHold.current = null;
      if (turnedRef.current !== null || turning.current) {
        turnedRef.current = null;
        unlockScreen(); // back to the manifest's portrait (a pending lock aborts)
        if (release !== null) afterTurnBack(release); // still landscape this instant
      } else if (release !== null) {
        // No turn of ours — but Drive's own ⛶ nested in ours may have taken a
        // landscape lock, and Back leaves both while it is still landscape:
        // at once only when the viewport already reads as held (B7 review
        // round 3).
        afterTurnBack(release, true);
      }
    };
    const sync = (): void => {
      const frame = frameRef.current;
      // `?? null`: undefined where the browser has no Fullscreen API (an iPhone).
      const element = typeof document === 'undefined' ? null : (document.fullscreenElement ?? null);
      const inside = frame !== null && element !== null && frame.contains(element);
      const ours = inside && (element === frame || mine.current);
      if (ours) {
        mine.current = true;
        // Shown again while full screen (an Activity hid it): hold again.
        ownHold.current ??= holdLayout();
        setActive(true);
      } else {
        leave();
      }
      // A player's own full screen inside this card (YouTube's, a file's,
      // Drive's without ours): not this card's — no bar, no focus — but the
      // layout holds still while it lasts. On a phone the landscape lock it
      // takes turns the screen AFTER this event, past 840 px, and the swapped
      // tree unmounted the player (B7 review round 2).
      if (inside && !ours) {
        playerHold.current ??= holdLayout();
      } else if (!inside && playerHold.current !== null) {
        const release = playerHold.current;
        playerHold.current = null;
        afterTurnBack(release, true); // the browser unlocks; the screen turns back
      }
    };
    sync(); // shown again (the graph's Activity): an exit missed meanwhile
    document.addEventListener('fullscreenchange', sync);
    return () => {
      document.removeEventListener('fullscreenchange', sync);
      leave(); // unmounted or hidden while full screen: the exit event comes too late
      // A hold taken but never this card's (gone before the browser answered).
      ownHold.current?.();
      ownHold.current = null;
      const player = playerHold.current;
      playerHold.current = null;
      if (player !== null) afterTurnBack(player, true);
    };
  }, [frameRef]);

  const enter = useCallback(() => {
    const frame = frameRef.current;
    if (frame === null) return;
    // Before the viewport changes: a Turn or a wider window must not swap the
    // tree. A hold of this card's own; a second tap's hold replaces it.
    const release = holdLayout();
    ownHold.current?.();
    ownHold.current = release;
    frame.requestFullscreen().catch(() => {
      // Refused: nothing changes.
      if (mine.current || ownHold.current !== release) return;
      ownHold.current = null;
      release();
    });
  }, [frameRef]);

  const exit = useCallback(() => {
    if (document.fullscreenElement !== null) {
      document.exitFullscreen().catch(() => undefined);
    }
  }, []);

  const turn = useCallback(() => {
    const orientation = screenOrientation();
    if (orientation === null || orientation.lock === undefined) {
      setTurnRefused(true);
      return;
    }
    if (turning.current) return; // a second lock() would abort the first
    const next: Turn = turnedRef.current === 'landscape' ? 'portrait' : 'landscape';
    let locking: Promise<void>;
    try {
      locking = orientation.lock(next);
    } catch {
      setTurnRefused(true); // threw instead of rejecting: no turn here
      return;
    }
    turning.current = true;
    locking
      .then(
        () => {
          if (!mine.current) {
            unlockScreen(); // full screen ended while it turned
            return;
          }
          turnedRef.current = next;
          setTurned(next);
        },
        (error: unknown) => {
          // Superseded (Exit, Back, the next lock): the screen can still turn.
          if ((error as { name?: unknown } | null)?.name !== 'AbortError') setTurnRefused(true);
        },
      )
      .finally(() => {
        turning.current = false;
      });
  }, []);

  return {
    active,
    turned,
    canTurn: !finePointer && !turnRefused && screenOrientation()?.lock !== undefined,
    enter,
    exit,
    turn,
  };
}
