/**
 * Imperative toast (SPEC §8): call toast('...') anywhere; ToastHost renders
 * the queue. Consecutive duplicates are coalesced so sync loops cannot spam
 * the stack. The stack is a manual popover: modal sheets open a native
 * <dialog> in the top layer, and only another top-layer element renders
 * above it — a toast arriving after a dialog opened re-shows the popover so
 * it sits on top of that dialog (toastPopoverAction decides; dismissals
 * never touch the popover).
 *
 * The toast contract (plan §3.2 "Sonner defaults", phase4 spec §4.7):
 * - TO-2 stacked: the cards overlap in one grid cell, newest in front, the
 *   older ones peeking above at scale 0.95 — CSS only (tokens.css Toast
 *   section); hovering or focusing the stack fans it back out.
 * - TO-3 4 s, paused while the pointer is over a toast, while focus is
 *   inside one, and while the page is hidden; resuming continues the
 *   REMAINING time (the pure `ToastClock`), never restarts it.
 * - TO-4 swipe to dismiss: a drag sideways or down moves the card through
 *   `--toast-dx` / `--toast-dy` (style.setProperty — no inline style prop);
 *   `swipeDismisses` decides on release, else it snaps back. A drag past
 *   the slop never counts as the tap that dismisses.
 * - TO-5 a real exit: every dismissal marks the item `leaving` (the exit
 *   keyframes, aria-hidden, no pointer events, ignored by coalescing and by
 *   MAX_VISIBLE); it is removed on animationend, or by a fallback timer
 *   because a hidden tab plays no animation. The card leaves from where it
 *   sat (follow-up A3): `leaveToast` records its depth among the live cards
 *   (`exitDepth`), the card renders it as `data-exiting`, and tokens.css
 *   takes an exiting card out of the live stacking and holds that depth's
 *   peek — so a 4th toast that evicts the oldest never turns it into the
 *   4th-from-last child (no peek) mid-exit.
 * Everything is CSS + small pure helpers: ToastHost lives in the eager shell
 * chunk, and importing motion/react here would pull the whole animation
 * runtime out of the lazy screen chunks into the entry.
 */
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type AnimationEvent as ReactAnimationEvent,
  type FocusEvent as ReactFocusEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { haptic } from '../../pwa/haptics';
import { Check, Icon, TriangleAlert, type LucideIcon } from '../icons';

export type ToastKind = 'info' | 'success' | 'error';

/** It worked, it failed — or it only says something, and needs no sign. */
export function toastSign(kind: ToastKind | undefined): LucideIcon | null {
  if (kind === 'success') return Check;
  return kind === 'error' ? TriangleAlert : null;
}

export interface ToastOptions {
  kind?: ToastKind;
  /** Optional action button (e.g. "Reload" on the PWA update toast). */
  actionLabel?: string;
  onAction?: () => void;
  /** Auto-dismiss delay in ms; 0 = sticky until acted on. Default 4000, 8000 with an action. */
  duration?: number;
  /**
   * The toast's own identity, when its words may repeat another's (two
   * merges whose cards share their names, each with its own Undo): a keyed
   * toast is coalesced only with the same key, never by its words.
   */
  key?: string;
  /**
   * With `key`: take the live toast of that key's place — it leaves, this
   * one joins in front — instead of being dropped. The PWA's "Updated —
   * reload…" replaces "New version ready" in a window another window's
   * Reload took over: dropped, the stale words stayed (B4 review round 2,
   * updateFlow.ts:90). A swipe still dismisses it like any toast.
   */
  replace?: boolean;
}

type Listener = (message: string, options: ToastOptions) => void;

let listener: Listener | null = null;

/** Registered by ToastHost; last registration wins. */
export function registerToastListener(fn: Listener | null): void {
  listener = fn;
}

export function toast(message: string, options: ToastOptions = {}): void {
  if (listener) listener(message, options);
  else console.info(`[toast] ${message}`);
}

/** Registered by ToastHost, with its listener. */
let dismisser: ((key: string) => void) | null = null;

/** Takes the notice of that key down, if it is up: what it says, or offers, no longer holds. */
export function dismissToast(key: string): void {
  dismisser?.(key);
}

/** The stack's element while there is one, and how far it is raised. */
let stack: HTMLElement | null = null;
let lift = 0;

function raise(): void {
  stack?.style.setProperty('--toast-lift', `${lift}px`);
}

/**
 * Raises the notices by `px`, over what a screen keeps at its bottom (the
 * graph's card or sheet); 0 puts them back. Written on the stack alone: every
 * element under <html> would inherit it, and be restyled with it.
 */
export function liftToasts(px: number): void {
  lift = px;
  raise();
}

/** How a toast leaves: the default drop-and-fade, or continuing a swipe. */
export type ToastExit = 'fade' | 'left' | 'right' | 'down';

export interface ToastItem extends ToastOptions {
  id: number;
  message: string;
  /** null while shown; the exit being played once dismissed (TO-5). */
  leaving: ToastExit | null;
  /**
   * The card this one replaces holds the focus (the document's active
   * element, which a window losing focus keeps): its action takes it once
   * mounted — the leaving card is aria-hidden, then gone, and the focus fell
   * to <body> (B4 review round 4). Read from the DOM, not from the cards'
   * focus events: tapping Reload in another window blurs this one first.
   */
  takeFocus?: boolean;
  /**
   * Set with `leaving`: the live toasts in front of this one when its exit
   * began (0 = the front card, 1 and 2 = the peeking ones). Rendered as
   * `data-exiting`, so the exit starts from that stack position (A3).
   */
  exitDepth?: number;
}

export const MAX_VISIBLE = 3;
export const DEFAULT_DURATION = 4000;
/** With a button: long enough to see what went, and to want it back. */
export const ACTION_DURATION = 8000;
/** The exit keyframes' length (tokens.css `--dur-fast`: exits are faster than entries). */
export const TOAST_EXIT_MS = 150;
/** Removal fallback: a hidden tab fires no animationend. */
export const TOAST_EXIT_FALLBACK_MS = TOAST_EXIT_MS + 100;
let nextId = 1;

// ─── The list (pure) ─────────────────────────────────────────────────────────

/**
 * Adds a toast: an identical visible message is coalesced instead of
 * stacked (a keyed toast: the same key — or, with `replace`, that toast
 * leaves and this one joins in front), and past MAX_VISIBLE the oldest auto-dismissing toast is sent
 * out — never the one just added. Sticky toasts (duration 0, e.g. the
 * one-shot PWA "New version ready" prompt) only leave via their action or
 * tap; if everything older is sticky the stack briefly exceeds MAX_VISIBLE
 * instead. Leaving toasts count for neither rule.
 */
export function addToast(prev: readonly ToastItem[], item: ToastItem): readonly ToastItem[] {
  const live = prev.filter((t) => t.leaving === null);
  const same = (t: ToastItem): boolean =>
    t.key !== undefined || item.key !== undefined ? t.key === item.key : t.message === item.message;
  if (live.some(same)) {
    if (item.replace !== true || item.key === undefined) return prev;
    // The live card leaves (its fade) and the new one joins in front — the
    // newest card, so the stack re-shows above a sheet opened since, and with
    // its own dismiss clock (it kept the old card's id: B4 review round 3).
    let next = prev;
    for (const t of live) if (same(t)) next = leaveToast(next, t.id, 'fade');
    return [...next, item];
  }
  const next = [...prev, item];
  if (live.length + 1 <= MAX_VISIBLE) return next;
  const evict = live.find((t) => t.duration !== 0);
  // Evicted BEFORE the new card joins: its depth is the one it was painted at.
  return evict === undefined ? next : [...leaveToast(prev, evict.id, 'fade'), item];
}

/** A toast's depth among the live cards: how many live toasts are newer (in front). */
export function toastDepth(items: readonly ToastItem[], id: number): number {
  const at = items.findIndex((t) => t.id === id);
  if (at < 0) return 0;
  return items.slice(at + 1).filter((t) => t.leaving === null).length;
}

/**
 * Starts a toast's exit (a no-op when it is gone or already leaving),
 * recording the depth it leaves from (`exitDepth`, A3).
 */
export function leaveToast(
  prev: readonly ToastItem[],
  id: number,
  exit: ToastExit,
): readonly ToastItem[] {
  const target = prev.find((t) => t.id === id);
  if (target === undefined || target.leaving !== null) return prev;
  const exitDepth = toastDepth(prev, id);
  return prev.map((t) => (t.id === id ? { ...t, leaving: exit, exitDepth } : t));
}

/** Drops a toast whose exit finished. */
export function removeToast(prev: readonly ToastItem[], id: number): readonly ToastItem[] {
  return prev.some((t) => t.id === id) ? prev.filter((t) => t.id !== id) : prev;
}

/** An exit keyframe (`k-toast-out*`, or the reduced-motion `k-toast-fade-out`). */
export function isToastExitAnimation(name: string): boolean {
  return /^k-toast-(?:out|fade-out)\b/.test(name);
}

// ─── The dismiss clock (pure, TO-3) ──────────────────────────────────────────

/** Time left before auto-dismiss; `runningSince` = when it last resumed, null = paused. */
export interface ToastClock {
  remaining: number;
  runningSince: number | null;
}

/** A clock that starts running at `now` with `duration` ms to go. */
export function startToastClock(duration: number, now: number): ToastClock {
  return { remaining: duration, runningSince: now };
}

/** Banks the time run since the last resume; a no-op when already paused. */
export function pauseToastClock(clock: ToastClock, now: number): ToastClock {
  if (clock.runningSince === null) return clock;
  const ran = Math.max(0, now - clock.runningSince);
  return { remaining: Math.max(0, clock.remaining - ran), runningSince: null };
}

/** Runs again from `now` with what was left; a no-op when already running. */
export function resumeToastClock(clock: ToastClock, now: number): ToastClock {
  if (clock.runningSince !== null) return clock;
  return { remaining: clock.remaining, runningSince: now };
}

/** Time left at `now` (never negative, never more than `remaining`). */
export function toastTimeLeft(clock: ToastClock, now: number): number {
  if (clock.runningSince === null) return clock.remaining;
  return Math.max(0, clock.remaining - Math.max(0, now - clock.runningSince));
}

// ─── The swipe (pure, TO-4) ──────────────────────────────────────────────────

/** Distance along the drag axis that dismisses, px. */
export const SWIPE_DISMISS_PX = 45;
/** Release speed along the drag axis that dismisses, px/ms. */
export const SWIPE_DISMISS_SPEED = 0.11;
/** Movement before a press becomes a drag (and stops counting as a tap), px. */
export const SWIPE_SLOP_PX = 6;

export interface ToastSwipe {
  dx: number;
  dy: number;
  /** Press → release, ms. */
  ms: number;
}

/** The axis a drag moves along: sideways when |dx| ≥ |dy|, else vertical. */
export function swipeAxis(dx: number, dy: number): 'x' | 'y' {
  return Math.abs(dx) >= Math.abs(dy) ? 'x' : 'y';
}

/** A press that moved past the slop is a drag, not a tap. */
export function swipeStarted(dx: number, dy: number): boolean {
  return Math.hypot(dx, dy) > SWIPE_SLOP_PX;
}

/** The card's offset while dragging: sideways either way, or down — never up. */
export function swipeOffset(dx: number, dy: number, axis: 'x' | 'y'): { x: number; y: number } {
  return axis === 'x' ? { x: dx, y: 0 } : { x: 0, y: Math.max(0, dy) };
}

/**
 * Dismiss on release? Distance ≥ 45 px or speed ≥ 0.11 px/ms along the drag
 * axis. Sideways counts either way; vertically only DOWN — an upward drag
 * never dismisses.
 */
export function swipeDismisses({ dx, dy, ms }: ToastSwipe): boolean {
  const distance = swipeAxis(dx, dy) === 'x' ? Math.abs(dx) : dy;
  if (distance <= 0) return false;
  if (distance >= SWIPE_DISMISS_PX) return true;
  return ms > 0 && distance / ms >= SWIPE_DISMISS_SPEED;
}

/** The exit that continues a dismissing swipe. */
export function swipeExit(dx: number, dy: number): ToastExit {
  if (swipeAxis(dx, dy) === 'y') return 'down';
  return dx < 0 ? 'left' : 'right';
}

/** A press that starts on the action button is the button's, never a drag. */
export function startsOnAction(target: EventTarget | null): boolean {
  const el = target as { closest?: (selector: string) => unknown } | null;
  return typeof el?.closest === 'function' && el.closest('.k-toast__action') !== null;
}

// ─── The popover ─────────────────────────────────────────────────────────────

/** What the popover was showing over when it was last (re)shown. */
export interface ToastPopoverShow<T> {
  /** id of the newest toast at that time (0 = none yet); ids are monotonic. */
  newestId: number;
  /** The `<dialog open>` elements at that time — already under the popover. */
  dialogs: ReadonlySet<T>;
}

/**
 * Popover step for an `items` change. Hiding and re-showing replays every
 * visible toast's enter animation, so it only happens when a toast was ADDED
 * and a dialog that opened since the last show now covers the stack;
 * dismissals, evictions and toasts over an already-covered dialog leave the
 * popover alone.
 */
export function toastPopoverAction<T>(input: {
  isOpen: boolean;
  newestId: number | undefined;
  lastShow: ToastPopoverShow<T>;
  openDialogs: readonly T[];
}): 'show' | 'reshow' | 'none' {
  if (!input.isOpen) return 'show';
  if (input.newestId === undefined || input.newestId <= input.lastShow.newestId) return 'none';
  const covered = input.openDialogs.some((dialog) => !input.lastShow.dialogs.has(dialog));
  return covered ? 'reshow' : 'none';
}

// ─── The host ────────────────────────────────────────────────────────────────

function subscribeVisibility(onChange: () => void): () => void {
  document.addEventListener('visibilitychange', onChange);
  return () => document.removeEventListener('visibilitychange', onChange);
}

const pageHidden = (): boolean => document.visibilityState === 'hidden';
const pageShownOnServer = (): boolean => false;

export function ToastHost() {
  const [items, setItems] = useState<readonly ToastItem[]>([]);
  // The toast under the pointer / holding focus. Derived against the live
  // list below, so a toast that leaves while hovered or focused (its
  // pointerleave / blur may never fire) cannot keep the others paused.
  const [hoveredId, setHoveredId] = useState<number | null>(null);
  const [focusedId, setFocusedId] = useState<number | null>(null);
  // Each card's element: a replace of the card that holds the focus hands it on.
  const cardEls = useRef(new Map<number, HTMLElement>());
  const hidden = useSyncExternalStore(subscribeVisibility, pageHidden, pageShownOnServer);

  useEffect(() => {
    registerToastListener((message, options) => {
      setItems((prev) => {
        const active = typeof document === 'undefined' ? null : document.activeElement;
        const takeFocus =
          options.replace === true &&
          options.key !== undefined &&
          options.actionLabel !== undefined &&
          active !== null &&
          prev.some(
            (t) =>
              t.leaving === null &&
              t.key === options.key &&
              (cardEls.current.get(t.id)?.contains(active) ?? false),
          );
        return addToast(prev, {
          id: nextId++,
          message,
          ...options,
          leaving: null,
          ...(takeFocus ? { takeFocus } : {}),
        });
      });
      if (options.kind === 'error') haptic('warn');
      else if (options.kind === 'success') haptic('success');
    });
    dismisser = (key) =>
      setItems((prev) => {
        const up = prev.find((t) => t.key === key && t.leaving === null);
        return up === undefined ? prev : leaveToast(prev, up.id, 'fade');
      });
    return () => {
      registerToastListener(null);
      dismisser = null;
    };
  }, []);

  // Stable identities: an inline closure here would restart every visible
  // toast's dismiss clock whenever the list changes.
  const leave = useCallback((id: number, exit: ToastExit) => {
    setItems((prev) => leaveToast(prev, id, exit));
  }, []);
  const remove = useCallback((id: number) => {
    setItems((prev) => removeToast(prev, id));
  }, []);
  const hover = useCallback((id: number, on: boolean) => {
    setHoveredId((current) => (on ? id : current === id ? null : current));
  }, []);
  const element = useCallback((id: number, el: HTMLElement | null) => {
    if (el === null) cardEls.current.delete(id);
    else cardEls.current.set(id, el);
  }, []);
  const focus = useCallback((id: number, on: boolean) => {
    setFocusedId((current) => (on ? id : current === id ? null : current));
  }, []);

  const isLive = (id: number | null): boolean =>
    id !== null && items.some((t) => t.id === id && t.leaving === null);
  const paused = hidden || isLive(hoveredId) || isLive(focusedId);

  // Top layer: the stack stays an open popover (so the live region persists)
  // and is re-shown when a toast arrives after a modal <dialog> sheet opened,
  // which is the only case where it would otherwise sit under the dialog.
  const hostRef = useRef<HTMLDivElement | null>(null);
  const shownRef = useRef<ToastPopoverShow<Element>>({ newestId: 0, dialogs: new Set() });
  useLayoutEffect(() => {
    stack = hostRef.current;
    raise();
    return () => {
      stack = null;
    };
  }, []);
  useEffect(() => {
    const el = hostRef.current;
    if (el === null || typeof el.showPopover !== 'function') return;
    const newestId = items[items.length - 1]?.id;
    try {
      const openDialogs = Array.from(document.querySelectorAll('dialog[open]'));
      const action = toastPopoverAction({
        isOpen: el.matches(':popover-open'),
        newestId,
        lastShow: shownRef.current,
        openDialogs,
      });
      if (action === 'none') return;
      if (action === 'reshow') el.hidePopover();
      el.showPopover();
      shownRef.current = {
        newestId: newestId ?? shownRef.current.newestId,
        dialogs: new Set(openDialogs),
      };
    } catch {
      // Not connected / already toggled — the stack still renders in flow.
    }
  }, [items]);

  return (
    <div ref={hostRef} className="k-toasts" popover="manual" aria-live="polite">
      {items.map((item) => (
        <ToastCard
          key={item.id}
          item={item}
          paused={paused}
          onLeave={leave}
          onRemove={remove}
          onHover={hover}
          onFocusChange={focus}
          onElement={element}
        />
      ))}
    </div>
  );
}

interface ToastCardProps {
  item: ToastItem;
  paused: boolean;
  onLeave: (id: number, exit: ToastExit) => void;
  onRemove: (id: number) => void;
  onHover: (id: number, on: boolean) => void;
  onFocusChange: (id: number, on: boolean) => void;
  /** The card's element, or null once it is gone (the host reads the focus in it). */
  onElement: (id: number, el: HTMLElement | null) => void;
}

interface Drag {
  pointerId: number;
  x: number;
  y: number;
  t: number;
  /** null until the press moves past the slop. */
  axis: 'x' | 'y' | null;
}

function setSwipeOffset(el: HTMLElement, x: number, y: number): void {
  el.style.setProperty('--toast-dx', `${x}px`);
  el.style.setProperty('--toast-dy', `${y}px`);
}

function ToastCard({
  item,
  paused,
  onLeave,
  onRemove,
  onHover,
  onFocusChange,
  onElement,
}: ToastCardProps) {
  const duration =
    item.duration ?? (item.actionLabel === undefined ? DEFAULT_DURATION : ACTION_DURATION);
  const sign = toastSign(item.kind);
  const leaving = item.leaving !== null;
  const clockRef = useRef<ToastClock | null>(null);
  const dragRef = useRef<Drag | null>(null);
  // A drag past the slop swallows the click that follows its release.
  const draggedRef = useRef(false);
  const [dragging, setDragging] = useState(false);
  const actionRef = useRef<HTMLButtonElement | null>(null);
  const itemId = item.id;
  const setElement = useCallback(
    (el: HTMLDivElement | null) => {
      onElement(itemId, el);
    },
    [onElement, itemId],
  );
  const takeFocus = item.takeFocus === true;
  useEffect(() => {
    if (takeFocus) actionRef.current?.focus();
  }, [takeFocus]);

  // TO-3: the clock runs only while nothing pauses it; each pause banks the
  // time run so far and the next run continues from what is left.
  useEffect(() => {
    if (duration === 0 || leaving || paused) return;
    const clock = resumeToastClock(
      clockRef.current ?? { remaining: duration, runningSince: null },
      Date.now(),
    );
    clockRef.current = clock;
    const timer = setTimeout(() => onLeave(item.id, 'fade'), clock.remaining);
    return () => {
      clearTimeout(timer);
      clockRef.current = pauseToastClock(clockRef.current ?? clock, Date.now());
    };
  }, [duration, leaving, paused, item.id, onLeave]);

  // TO-5: removed on animationend — or here, when a hidden tab plays no exit.
  useEffect(() => {
    if (!leaving) return;
    const timer = setTimeout(() => onRemove(item.id), TOAST_EXIT_FALLBACK_MS);
    return () => clearTimeout(timer);
  }, [leaving, item.id, onRemove]);

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    draggedRef.current = false;
    if (leaving || e.button !== 0 || startsOnAction(e.target)) return;
    dragRef.current = {
      pointerId: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      t: e.timeStamp,
      axis: null,
    };
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Capture is a nicety (the drag keeps tracking off the card).
    }
  };

  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (drag === null || drag.pointerId !== e.pointerId) return;
    const dx = e.clientX - drag.x;
    const dy = e.clientY - drag.y;
    let axis = drag.axis;
    if (axis === null) {
      if (!swipeStarted(dx, dy)) return;
      axis = swipeAxis(dx, dy);
      dragRef.current = { ...drag, axis };
      draggedRef.current = true;
      setDragging(true);
    }
    const offset = swipeOffset(dx, dy, axis);
    setSwipeOffset(e.currentTarget, offset.x, offset.y);
  };

  const endDrag = (e: ReactPointerEvent<HTMLDivElement>, release: boolean) => {
    const drag = dragRef.current;
    if (drag === null || drag.pointerId !== e.pointerId) return;
    dragRef.current = null;
    if (drag.axis === null) return; // a tap: the click decides
    setDragging(false);
    const offset = swipeOffset(e.clientX - drag.x, e.clientY - drag.y, drag.axis);
    const swipe = { dx: offset.x, dy: offset.y, ms: e.timeStamp - drag.t };
    if (release && swipeDismisses(swipe)) {
      // The exit keyframes start from where the finger left the card.
      setSwipeOffset(e.currentTarget, offset.x, offset.y);
      onLeave(item.id, swipeExit(offset.x, offset.y));
    } else {
      setSwipeOffset(e.currentTarget, 0, 0); // snaps back over --dur-fast
    }
  };

  const onAnimationEnd = (e: ReactAnimationEvent<HTMLDivElement>) => {
    if (leaving && e.target === e.currentTarget && isToastExitAnimation(e.animationName)) {
      onRemove(item.id);
    }
  };

  const onBlur = (e: ReactFocusEvent<HTMLDivElement>) => {
    const next = e.relatedTarget as Node | null;
    if (next === null || !e.currentTarget.contains(next)) onFocusChange(item.id, false);
  };

  const classes = [
    'k-toast',
    item.kind === 'success' ? 'k-toast--success' : item.kind === 'error' ? 'k-toast--error' : '',
    dragging ? 'k-toast--dragging' : '',
    leaving ? 'k-toast--leaving' : '',
    item.leaving !== null && item.leaving !== 'fade' ? `k-toast--exit-${item.leaving}` : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div
      ref={setElement}
      className={classes}
      role="status"
      aria-hidden={leaving ? true : undefined}
      data-exiting={leaving ? (item.exitDepth ?? 0) : undefined}
      onClick={
        item.actionLabel === undefined
          ? () => {
              if (draggedRef.current) {
                draggedRef.current = false;
                return;
              }
              onLeave(item.id, 'fade');
            }
          : undefined
      }
      onPointerEnter={() => onHover(item.id, true)}
      onPointerLeave={() => onHover(item.id, false)}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={(e) => endDrag(e, true)}
      onPointerCancel={(e) => endDrag(e, false)}
      onFocus={() => onFocusChange(item.id, true)}
      onBlur={onBlur}
      onAnimationEnd={onAnimationEnd}
    >
      {sign !== null && <Icon icon={sign} size={20} className="k-toast__icon" />}
      <span className="k-toast__msg">{item.message}</span>
      {item.actionLabel !== undefined && (
        <button
          ref={actionRef}
          type="button"
          className="k-toast__action"
          onClick={() => {
            item.onAction?.();
            onLeave(item.id, 'fade');
          }}
        >
          {item.actionLabel}
        </button>
      )}
    </div>
  );
}
