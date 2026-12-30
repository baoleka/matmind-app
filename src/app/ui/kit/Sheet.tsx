/**
 * Sheet v2 — the universal bottom surface (design plan §3.2 "Sheet").
 *
 * Detents: `peek` (88px, handle only — the graph's minimised state), `half`
 * (55% of the viewport, the default) and `full` (92%). Two modes:
 *
 * - `modal` (default): rendered inside a native <dialog> opened with
 *   showModal(), so the top layer, focus containment and the inertness of
 *   everything behind are the browser's. A scrim, a body scroll lock and a
 *   manual Tab trap (for browsers without showModal) complete the contract:
 *   focus moves into the sheet on open, the opener regains it on close (or,
 *   when the opener is gone, hidden, `<body>` or will not take focus, the
 *   owner's `returnFocus` on the same page, watched while the screen settles:
 *   `FOCUS_WATCH_FRAMES` frames and `FOCUS_WATCH_MS`, both). The
 *   page behind recedes to scale 0.96 as a rounded card (holdSheetBackdrop
 *   + tokens.css; not under reduced motion).
 * - `modal={false}`: no scrim, no scroll lock, no focus trap. The sheet is a
 *   role="region" floating above live content and pointer events outside it
 *   reach whatever is behind (the graph keeps taking taps — audit D2).
 *
 * Drag physics follow Vaul: only the grabber/header start a drag; the body
 * scrolls only at `full` (at half/peek the content is locked and a vertical
 * drag anywhere on it moves the sheet; at full a downward drag from
 * scrollTop 0 does); a fling faster than 400 px/s moves one detent in its
 * direction, a slow release settles on the nearest detent, and dragging more
 * than 25% of the visible height below the lowest detent dismisses. The snap
 * spring is `springs.gesture`; reduced motion (OS or the in-app toggle,
 * through MotionConfig) swaps the slide for a fade.
 *
 * Detent ownership: uncontrolled by default (`initialSnap` seeds internal
 * state at open; drags, flings and the grip move it and report through
 * `onSnapChange`). With `snap` set the sheet is CONTROLLED: it shows that
 * detent, a gesture or `snapTo()` only REQUESTS a change through
 * `onSnapChange`, and the owner moves it by passing a new `snap` — so a
 * reducer-driven detent (the graph's `sheet/detent`) reaches the surface
 * while it stays open, without remounting it (a `key` per detent would
 * destroy the drag state and replay the enter animation).
 *
 * `bottomInset` is fixed chrome the sheet must stop at (the tab bar under
 * the graph's non-modal sheet): every detent, the height and the dismiss
 * threshold are then measured against the viewport MINUS that inset, so the
 * sheet's visible part ends where the chrome begins instead of under it.
 *
 * `historyKey` makes the open sheet a history entry so Android back closes
 * it (see sheetHistoryState / isSheetHistoryEntry for the pure parts). The
 * entry is popped when the sheet unmounts while it is still current, so close
 * the sheet before pushing a route from inside it. When a route is pushed
 * over an open sheet anyway, the entry left behind is skipped the next time a
 * traversal lands on it (isStaleSheetEntry) — Back never needs two presses.
 */
import { useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
import type {
  KeyboardEvent as ReactKeyboardEvent,
  MouseEvent as ReactMouseEvent,
  PointerEvent as ReactPointerEvent,
  ReactNode,
  Ref,
  RefObject,
} from 'react';
import {
  AnimatePresence,
  animate,
  motion,
  useDragControls,
  useIsPresent,
  usePresence,
  useMotionValue,
  useReducedMotionConfig,
} from 'motion/react';
import { haptic } from '../../pwa/haptics';
import { Icon, X } from '../icons';
import { sheetExitSpring, springs, tween } from '../motion';
import { CLOSING_ATTR, coveredByModalDialog } from './modalDialog';
import { holdSheetHistoryKey, isSheetHistoryEntry, sheetHistoryState } from './sheetHistory';

export {
  isSheetHistoryEntry,
  isStaleSheetEntry,
  sheetHistoryKey,
  sheetHistoryState,
} from './sheetHistory';

export type SheetSnap = 'peek' | 'half' | 'full';

/** Why the sheet asked to close — consumers may ignore it (`() => void` fits). */
export type SheetCloseReason = 'escape' | 'backdrop' | 'drag' | 'button' | 'keyboard' | 'history';

/** Visible size per detent: px for peek, fraction of the viewport otherwise. */
export const SHEET_DETENTS = { peek: 88, half: 0.55, full: 0.92 } as const;

/** @deprecated compat — the v1 single "peek" snap is now `half`. */
export const SHEET_PEEK_FRACTION: number = SHEET_DETENTS.half;

/** Release speed (px/s) above which a drag flings to the next detent. */
export const SHEET_FLING_VELOCITY = 400;
/** Fraction of the visible height, dragged below the lowest detent, that dismisses. */
export const SHEET_DISMISS_FRACTION = 0.25;

/** A sheet is up by then: a tap on its scrim before was meant for the page it came over. */
export const SHEET_ENTER_MS = 300;

const SNAP_EPSILON = 1;
const DRAG_START_SLOP = 6;
const SCROLL_LOCKOUT_MS = 100;

/** y-offset (px from the viewport top) of the sheet's top edge at each detent. */
export interface SheetDetentOffsets {
  peek: number;
  half: number;
  full: number;
}

export interface SheetSnapOptions {
  /** Detents the sheet may rest at. Default: half + full, plus peek when not dismissible. */
  snaps?: readonly SheetSnap[];
  /** Whether dragging or flinging below the lowest detent may dismiss (default true). */
  allowDismiss?: boolean;
}

/** Viewport pixels covered by the sheet at a detent (occlusion for the graph camera). */
export function sheetVisibleHeight(snap: SheetSnap, viewportH: number): number {
  if (snap === 'peek') return Math.min(SHEET_DETENTS.peek, viewportH);
  return Math.round(viewportH * SHEET_DETENTS[snap]);
}

export function sheetDetentOffsets(viewportH: number): SheetDetentOffsets {
  return {
    peek: viewportH - sheetVisibleHeight('peek', viewportH),
    half: viewportH - sheetVisibleHeight('half', viewportH),
    full: viewportH - sheetVisibleHeight('full', viewportH),
  };
}

export function defaultSheetSnaps(allowDismiss: boolean): readonly SheetSnap[] {
  return allowDismiss ? ['half', 'full'] : ['peek', 'half', 'full'];
}

/**
 * What a detent request (grip, drag release, fling, arrow key, `snapTo`)
 * does, exported for unit tests:
 * - `settle`: already there — re-settle the surface on its detent;
 * - `set`: uncontrolled — the sheet moves itself (internal state);
 * - `request`: controlled — `onSnapChange(next)` asks the owner; the sheet
 *   stays on `current` until the owner passes the new `snap`.
 */
export function sheetSnapRequest(
  current: SheetSnap,
  next: SheetSnap,
  controlled: boolean,
): 'settle' | 'set' | 'request' {
  if (next === current) return 'settle';
  return controlled ? 'request' : 'set';
}

/** Detents ordered from the top of the screen down (smallest y-offset first). */
function orderSnaps(snaps: readonly SheetSnap[], offsets: SheetDetentOffsets): SheetSnap[] {
  return [...snaps].sort((a, b) => offsets[a] - offsets[b]);
}

/**
 * Pure snap decision (Vaul rules), exported for unit tests.
 * y = current y-offset of the sheet's top edge (px from the viewport top),
 * vy = release velocity (px/s, positive = downwards).
 */
export function decideSheetSnap(
  y: number,
  vy: number,
  viewportH: number,
  detentsPx: SheetDetentOffsets,
  options: SheetSnapOptions = {},
): SheetSnap | 'dismiss' {
  const allowDismiss = options.allowDismiss ?? true;
  const ordered = orderSnaps(options.snaps ?? defaultSheetSnaps(allowDismiss), detentsPx);
  const top = ordered[0];
  const lowest = ordered[ordered.length - 1];
  if (top === undefined || lowest === undefined) return allowDismiss ? 'dismiss' : 'full';

  if (vy > SHEET_FLING_VELOCITY) {
    const below = ordered.find((s) => detentsPx[s] > y + SNAP_EPSILON);
    if (below !== undefined) return below;
    return allowDismiss ? 'dismiss' : lowest;
  }
  if (vy < -SHEET_FLING_VELOCITY) {
    const above = [...ordered].reverse().find((s) => detentsPx[s] < y - SNAP_EPSILON);
    return above ?? top;
  }

  const lowestY = detentsPx[lowest];
  if (allowDismiss && y > lowestY + (viewportH - lowestY) * SHEET_DISMISS_FRACTION) {
    return 'dismiss';
  }
  let nearest = top;
  for (const s of ordered) {
    if (Math.abs(detentsPx[s] - y) < Math.abs(detentsPx[nearest] - y)) nearest = s;
  }
  return nearest;
}

export interface SheetHandle {
  /** The detent the sheet shows (or last showed). */
  getSnap(): SheetSnap;
  /** Viewport pixels the open sheet covers from the bottom (0 when closed). */
  getVisibleHeight(): number;
  /**
   * Move to a detent programmatically (no haptic). Uncontrolled: the sheet
   * goes there. Controlled (`snap` set): forwarded to `onSnapChange` — the
   * owner decides. No-op while closed, when already there, or when `s` is
   * not one of the sheet's `snaps`.
   */
  snapTo(s: SheetSnap): void;
}

export interface SheetProps {
  open: boolean;
  onClose: (reason: SheetCloseReason) => void;
  children: ReactNode;
  /** Accessible name, and the sheet's heading beside its Close (the one sheet header). */
  title?: string;
  /**
   * The body carries its own heading and its own Close (kit SheetHeader): `title`
   * stays the accessible name and no header row is drawn.
   */
  titleHidden?: boolean;
  /** Detent when opening (default half). Ignored while `snap` is set. */
  initialSnap?: SheetSnap;
  /**
   * Controlled detent (see the module doc): the sheet shows it and only
   * requests changes through `onSnapChange`. `undefined` = uncontrolled.
   */
  snap?: SheetSnap;
  /** Scrim + native <dialog> + focus trap (default). false = floating region over live content. */
  modal?: boolean;
  /** false: no grip, no drag. */
  draggable?: boolean;
  /** false: dragging below the lowest detent rubber-bands instead of closing. */
  dismissible?: boolean;
  /** Detents the sheet may rest at (default half + full; peek joins when not dismissible). */
  snaps?: readonly SheetSnap[];
  /**
   * Uncontrolled: the detent the sheet now shows (also once at open).
   * Controlled: the detent the user (or `snapTo`) asks for — echo it back
   * through `snap` to accept it.
   */
  onSnapChange?: (snap: SheetSnap) => void;
  /** Push a history entry while open so the platform back gesture closes the sheet. */
  historyKey?: string;
  /** Replaces the default header row (title + Close) — e.g. Cancel / title / Save. */
  header?: ReactNode;
  /** Room for two columns on a desktop (an editor: the notes beside their preview). */
  wide?: boolean;
  /**
   * Px of fixed chrome below the sheet (e.g. the tab bar under a non-modal
   * sheet): detents and height are measured above it. Default 0.
   */
  bottomInset?: number;
  /**
   * Modal only: where focus goes on close when the opener is no usable target
   * (`closeFocusTarget`: gone — a pick can remove the very button that opened
   * the sheet —, hidden, or `<body>`). Read when the sheet closes, retried
   * while the screen behind settles (`FOCUS_WATCH_FRAMES` / `_MS`), never over
   * a focus move of the user's, and only ever focused inside the page host the
   * sheet renders in (`restoreFocusAfterClose`).
   */
  returnFocus?: () => HTMLElement | null;
  ref?: Ref<SheetHandle>;
}

/**
 * Where focus goes when a modal sheet closes: back to its opener while the
 * opener is a usable target — in the document, rendered, and not `<body>`
 * (Safari and Firefox on macOS focus nothing on a tap, so the "opener" can be
 * the body) — else to the owner's `returnFocus` fallback when THAT is usable
 * and inside `scope`, the page the sheet was opened on (a sheet a route
 * change closed must not pull focus onto the next route's page), else
 * nowhere: never a detached or hidden node (a button of the hidden graph
 * Activity would swallow the focus call and leave focus on `<body>`).
 */
export function closeFocusTarget(
  opener: Element | null,
  fallback: (() => HTMLElement | null) | undefined,
  body: Element | null,
  scope: Element | null = null,
): HTMLElement | null {
  if (usableFocusTarget(opener, body)) return opener;
  const next = fallback?.() ?? null;
  if (!usableFocusTarget(next, body)) return null;
  return scope === null || (scope.isConnected && scope.contains(next)) ? next : null;
}

function usableFocusTarget(el: Element | null, body: Element | null): el is HTMLElement {
  if (el === null || typeof (el as HTMLElement).focus !== 'function') return false;
  if (!el.isConnected || el === body || el === body?.parentElement) return false;
  // `display: none` (a hidden Activity, a collapsed panel) cannot take focus.
  const rects = (el as HTMLElement).getClientRects?.();
  return rects === undefined || rects.length > 0;
}

/** What a focus restore reads and schedules with: the DOM in the app, stubs in the tests. */
export interface FocusRestoreEnv {
  body: Element | null;
  activeElement: () => Element | null;
  /** Milliseconds on a monotonic clock (`performance.now()`). */
  now: () => number;
  nextFrame: (callback: () => void) => void;
  /**
   * Listens for the user's own input — a pointerdown or a keydown, capture
   * phase — while the watch lasts; returns the unsubscribe.
   */
  onInput: (callback: () => void) => () => void;
}

/**
 * How long a closed sheet's focus is watched: until BOTH are spent — a high
 * refresh rate burns frames fast (30 frames are 250 ms at 120 Hz), a long
 * render burns time without frames.
 */
export const FOCUS_WATCH_FRAMES = 30;
export const FOCUS_WATCH_MS = 600;

/**
 * Focuses the first of `closeFocusTarget`'s targets that TAKES focus — the
 * opener while it is usable, else the owner's fallback — and returns it, or
 * null when none did. A `focus()` can do nothing on a node that looks usable
 * (a disabled or loading button, an inert ancestor, `visibility: hidden`):
 * such a node is never "placed", so the watch keeps trying, and the fallback
 * gets its turn in the same attempt (review round 5).
 */
function placeFocus(
  opener: Element | null,
  fallback: (() => HTMLElement | null) | undefined,
  env: FocusRestoreEnv,
  scope: Element | null,
): HTMLElement | null {
  if (usableFocusTarget(opener, env.body)) {
    opener.focus();
    if (env.activeElement() === opener) return opener;
  }
  const next = closeFocusTarget(null, fallback, env.body, scope);
  if (next === null || next === opener) return null;
  next.focus();
  return env.activeElement() === next ? next : null;
}

/**
 * Focus after a modal sheet closed (`closeFocusTarget`). The screen behind
 * can still be settling: a pick that starts a Review session behind a
 * spinner has no target yet, and one that removes the button focus just
 * went back to (Today's "Pick this week's theme" gives way to the ring)
 * drops focus to `<body>` a frame later. So while the watch lasts (`frames`
 * and `ms`, both), focus on `<body>` tries again (`placeFocus`: the opener,
 * then the fallback) — unless it is the user's: focus moved elsewhere, or
 * on `<body>` after their own pointerdown or key while the target focus took
 * is still on screen (a click on text — or on a button Safari and Firefox on
 * macOS do not focus). Without an input, focus that took and was then lost
 * (the target turned disabled or inert a frame later) is never the user's
 * (review round 5).
 */
export function restoreFocusAfterClose(
  opener: Element | null,
  fallback: (() => HTMLElement | null) | undefined,
  env: FocusRestoreEnv,
  scope: Element | null = null,
  frames = FOCUS_WATCH_FRAMES,
  ms = FOCUS_WATCH_MS,
): void {
  let placed = placeFocus(opener, fallback, env, scope);
  if (fallback === undefined) return;
  let acted = false;
  const stopListening = env.onInput(() => {
    acted = true;
  });
  const deadline = env.now() + ms;
  const watch = (left: number): void => {
    if (left <= 0 && env.now() >= deadline) {
      stopListening();
      return;
    }
    env.nextFrame(() => {
      const active = env.activeElement();
      if (active !== null && active !== env.body) {
        if (active === placed) watch(left - 1);
        else stopListening();
        return;
      }
      if (acted && placed !== null && usableFocusTarget(placed, env.body)) {
        stopListening();
        return;
      }
      placed = placeFocus(opener, fallback, env, scope) ?? placed;
      watch(left - 1);
    });
  };
  watch(frames);
}

/** The page hosts a modal sheet's focus fallback is limited to (see SheetBody). */
const PAGE_HOSTS = '.k-page, .g-screen';

const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

function viewportHeight(): number {
  return typeof window !== 'undefined' ? window.innerHeight : 800;
}

/** The attribute tokens.css keys the receding page on (plan §3.2 "background scale 0.96"). */
export const SHEET_MODAL_ATTR = 'data-sheet-modal';

/** The part of <html> a backdrop hold writes — structural, so tests can pass a stub. */
export interface SheetBackdropRoot {
  setAttribute(name: string, value: string): void;
  removeAttribute(name: string): void;
  style: { setProperty(name: string, value: string): void };
}

const backdropHolds = new WeakMap<SheetBackdropRoot, number>();

/**
 * While a native modal sheet is up, the routed page behind it scales to 0.96
 * as a card (tokens.css, "Modal sheet: the page behind recedes"). The first
 * hold records the document's scroll offset (`--sheet-scroll-y`, the
 * page's on-screen middle) and sets `data-sheet-modal`; the last release
 * removes the attribute. Ref-counted, so a sheet over a sheet keeps the page
 * back until both are gone; the release is idempotent. The scroll offset
 * stays set after release, so the way back scales about the same point.
 */
export function holdSheetBackdrop(root: SheetBackdropRoot, scrollY: number): () => void {
  const held = backdropHolds.get(root) ?? 0;
  if (held === 0) {
    moveSheetBackdrop(root, scrollY);
    root.setAttribute(SHEET_MODAL_ATTR, '');
  }
  backdropHolds.set(root, held + 1);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    const left = (backdropHolds.get(root) ?? 1) - 1;
    if (left > 0) {
      backdropHolds.set(root, left);
      return;
    }
    backdropHolds.delete(root);
    root.removeAttribute(SHEET_MODAL_ATTR);
  };
}

/**
 * The page behind an open sheet was swapped for another one (a search result
 * opens under the search): it scales about its own middle, not about where
 * the first one was scrolled to.
 */
export function moveSheetBackdrop(root: Pick<SheetBackdropRoot, 'style'>, scrollY: number): void {
  root.style.setProperty('--sheet-scroll-y', `${Math.max(0, Math.round(scrollY))}px`);
}

function swallowClick(e: ReactMouseEvent): void {
  e.preventDefault();
  e.stopPropagation();
}

/** history.back() calls scheduled by an unmounting sheet, cancellable by an immediate remount. */
const pendingBacks = new Map<string, ReturnType<typeof setTimeout>>();

export function Sheet({
  open,
  onClose,
  children,
  title,
  titleHidden = false,
  initialSnap = 'half',
  snap,
  modal = true,
  draggable = true,
  dismissible = true,
  snaps,
  onSnapChange,
  historyKey,
  header,
  wide = false,
  bottomInset = 0,
  returnFocus,
  ref,
}: SheetProps) {
  const controlled = snap !== undefined;
  const snapRef = useRef<SheetSnap>(snap ?? initialSnap);
  /** The open body's `snapTo` (null while closed / unmounted). */
  const snapToRef = useRef<((s: SheetSnap) => void) | null>(null);
  useImperativeHandle(
    ref,
    () => ({
      getSnap: () => snapRef.current,
      getVisibleHeight: () =>
        open ? sheetVisibleHeight(snapRef.current, Math.max(0, viewportHeight() - bottomInset)) : 0,
      snapTo: (s: SheetSnap) => {
        if (open) snapToRef.current?.(s);
      },
    }),
    [open, bottomInset],
  );
  // The detent on screen: always tracked for the handle; reported to the
  // owner only when uncontrolled (a controlled owner already knows it).
  const reportSnap = useCallback(
    (shown: SheetSnap) => {
      snapRef.current = shown;
      if (!controlled) onSnapChange?.(shown);
    },
    [controlled, onSnapChange],
  );
  const requestSnap = useCallback(
    (next: SheetSnap) => {
      onSnapChange?.(next);
    },
    [onSnapChange],
  );

  // An owner leaving an <AnimatePresence> of its own (a closed editor of the
  // Library) takes its sheet with it: the exit plays, then the owner goes. Not
  // AnimatePresence's `propagate`, which draws the sheet twice as soon as the
  // owner renders again on its way out (13.3).
  const [isOwnerHere, letOwnerGo] = usePresence();
  useEffect(() => {
    if (!isOwnerHere && snapToRef.current === null) letOwnerGo?.(); // it was closed already
  }, [isOwnerHere, letOwnerGo]);

  return (
    <AnimatePresence onExitComplete={() => letOwnerGo?.()}>
      {open && isOwnerHere && (
        <SheetBody
          onClose={onClose}
          title={title}
          titleHidden={titleHidden}
          initialSnap={initialSnap}
          controlledSnap={snap}
          modal={modal}
          draggable={draggable}
          dismissible={dismissible}
          snaps={snaps ?? defaultSheetSnaps(dismissible)}
          onSnapShown={reportSnap}
          onSnapRequest={requestSnap}
          snapToRef={snapToRef}
          historyKey={historyKey}
          header={header}
          wide={wide}
          bottomInset={bottomInset}
          returnFocus={returnFocus}
        >
          {children}
        </SheetBody>
      )}
    </AnimatePresence>
  );
}

interface SheetBodyProps {
  onClose: (reason: SheetCloseReason) => void;
  children: ReactNode;
  title?: string;
  titleHidden: boolean;
  initialSnap: SheetSnap;
  /** `undefined` = uncontrolled (internal state seeded from `initialSnap`). */
  controlledSnap: SheetSnap | undefined;
  modal: boolean;
  draggable: boolean;
  dismissible: boolean;
  snaps: readonly SheetSnap[];
  /** The detent on screen changed (and once at mount). */
  onSnapShown: (snap: SheetSnap) => void;
  /** Controlled only: the user / `snapTo` asks for this detent. */
  onSnapRequest: (snap: SheetSnap) => void;
  snapToRef: RefObject<((s: SheetSnap) => void) | null>;
  historyKey?: string;
  header?: ReactNode;
  wide: boolean;
  bottomInset: number;
  returnFocus?: () => HTMLElement | null;
}

function SheetBody({
  onClose,
  children,
  title,
  titleHidden,
  initialSnap,
  controlledSnap,
  modal,
  draggable,
  dismissible,
  snaps,
  onSnapShown,
  onSnapRequest,
  snapToRef,
  historyKey,
  header,
  wide,
  bottomInset,
  returnFocus,
}: SheetBodyProps) {
  const [internalSnap, setInternalSnap] = useState<SheetSnap>(controlledSnap ?? initialSnap);
  // Controlled: follow the prop, and keep the internal state on it so a
  // switch back to uncontrolled continues from the detent on screen
  // (React's "adjust state while rendering" pattern — no effect, no flash).
  if (controlledSnap !== undefined && controlledSnap !== internalSnap) {
    setInternalSnap(controlledSnap);
  }
  const controlled = controlledSnap !== undefined;
  const snap = controlledSnap ?? internalSnap;
  const [vh, setVh] = useState(viewportHeight);
  const reduced = useReducedMotionConfig();
  const dragControls = useDragControls();
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const sheetRef = useRef<HTMLDivElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const closingRef = useRef(false);
  const dragMovedRef = useRef(false);
  const nativeModalRef = useRef(false);
  const openedAtRef = useRef(0);
  const openerRef = useRef<Element | null>(null);
  // The page the sheet was opened on: the only place a fallback may focus.
  const scopeRef = useRef<Element | null>(null);
  const gestureRef = useRef<{ id: number; x: number; y: number } | null>(null);
  const contentDragRef = useRef(false);
  const lastScrollRef = useRef(0);
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);
  // Read at close (the modal effect's cleanup), so the latest fallback wins.
  const returnFocusRef = useRef(returnFocus);
  useEffect(() => {
    returnFocusRef.current = returnFocus;
  }, [returnFocus]);
  // false while AnimatePresence plays the exit — the parent accepted a close.
  const isPresent = useIsPresent();
  const presentRef = useRef(true);
  useEffect(() => {
    presentRef.current = isPresent;
  }, [isPresent]);
  // Single source of truth for the sheet's y: motion drives it for the
  // animate prop, drag and the settle-back, so onDragEnd reads the REAL
  // position even when a drag grabbed the sheet mid-animation.
  const y = useMotionValue(0);

  // The frame the detents live in: the viewport above any fixed bottom
  // chrome. `vh` itself stays the off-screen start and dismiss bound; the exit
  // aims past it.
  const frameH = Math.max(0, vh - bottomInset);
  const offsets = sheetDetentOffsets(frameH);
  const ordered = orderSnaps(snaps, offsets);
  const topSnap = ordered[0] ?? 'full';
  const lowestSnap = ordered[ordered.length - 1] ?? topSnap;
  const targetY = offsets[snap];
  const contentLocked = draggable && snap !== 'full';
  const snapTransition = reduced ? tween('fast') : springs.gesture;

  const requestClose = useCallback((reason: SheetCloseReason) => {
    // Already on its way out: a second Back or Escape closes nothing more.
    if (presentRef.current) onCloseRef.current(reason);
  }, []);

  useEffect(() => {
    onSnapShown(snap);
  }, [snap, onSnapShown]);

  useEffect(() => {
    const onResize = () => setVh(viewportHeight());
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // Modal: native <dialog> (top layer, inert background, native focus
  // containment) with the `open` attribute as the fallback, scroll lock, and
  // the focus contract — remember the opener, keep a child's autoFocus
  // (showModal would move focus to the first focusable), hand focus back.
  useEffect(() => {
    if (!modal) return;
    const dialog = dialogRef.current;
    if (dialog === null) return;
    // The opener is remembered once per mount: a re-run of this effect
    // (StrictMode) sees the dialog itself focused, which is not where focus
    // goes back on close.
    const active = document.activeElement;
    if (openerRef.current === null && active !== null && !dialog.contains(active)) {
      openerRef.current = active;
    }
    // The sheet renders in place (no portal), so its page host is an
    // ancestor — each route's `.k-page` (one per screen, routes.tsx) or the
    // graph's `.g-screen`, the hosts the backdrop scales (tokens.css). None
    // means no limit.
    scopeRef.current = dialog.closest(PAGE_HOSTS);
    const preFocused = active instanceof HTMLElement && dialog.contains(active) ? active : null;
    if (!dialog.open) {
      let native = false;
      if (typeof dialog.showModal === 'function') {
        try {
          dialog.showModal();
          native = true;
        } catch {
          dialog.setAttribute('open', '');
        }
      } else {
        dialog.setAttribute('open', '');
      }
      nativeModalRef.current = native;
      openedAtRef.current = performance.now();
    }
    if (preFocused !== null) preFocused.focus();
    else if (!dialog.contains(document.activeElement)) dialog.focus();

    // Escape on a native modal dialog arrives as `cancel` (the browser's
    // close watcher); `close` only fires when the browser force-closed it.
    const onCancel = (e: Event) => {
      e.preventDefault();
      requestClose('escape');
    };
    // `close` means the browser force-closed the dialog (an uncancelable
    // `cancel`: e.g. a second Escape with no user activation since the first).
    // Forward it; when the consumer declines (EditorSheet's two-step discard
    // keeps `open`), the still-present sheet would be a display:none dialog
    // holding live state and the scroll lock — re-open it. The check waits a
    // frame plus a task so an accepting parent's re-render (AnimatePresence
    // exit → isPresent false) has landed first. A `close` that arrives while
    // the dialog is open again is stale: this effect's own cleanup closed it
    // (StrictMode's effect re-run, or a hidden <Activity>) and the re-run
    // opened it, but `close` is dispatched a task later — forwarding it shut
    // every modal sheet right after it opened in development.
    const onNativeClose = () => {
      if (!dialog.isConnected || dialog.open) return;
      requestClose('escape');
      requestAnimationFrame(() => {
        setTimeout(() => {
          if (!dialog.isConnected || dialog.open || !presentRef.current) return;
          try {
            dialog.showModal();
          } catch {
            dialog.setAttribute('open', '');
          }
        }, 0);
      });
    };
    dialog.addEventListener('cancel', onCancel);
    dialog.addEventListener('close', onNativeClose);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      dialog.removeEventListener('cancel', onCancel);
      dialog.removeEventListener('close', onNativeClose);
      // The effect that opened the dialog closes it. On unmount the dialog
      // goes anyway; hidden by an <Activity> (the signed-in shell under the
      // login screen, ui/layout/SignedInShell.tsx) it stays in the document,
      // and an open modal there would keep the top layer and make every other
      // element — the login form — inert. Shown again, this effect re-runs
      // and opens it. (The `open`-attribute fallback blocks nothing.)
      if (nativeModalRef.current && dialog.open) dialog.close();
      document.body.style.overflow = prevOverflow;
      // The opener, or — when it is gone, hidden, <body> or will not take
      // focus — the owner's fallback on the same page, watched for
      // FOCUS_WATCH_FRAMES frames and FOCUS_WATCH_MS while the screen settles.
      restoreFocusAfterClose(
        openerRef.current,
        returnFocusRef.current,
        {
          body: document.body,
          activeElement: () => document.activeElement,
          now: () => performance.now(),
          nextFrame: (callback) => {
            requestAnimationFrame(callback);
          },
          onInput: (callback) => {
            document.addEventListener('pointerdown', callback, true);
            document.addEventListener('keydown', callback, true);
            return () => {
              document.removeEventListener('pointerdown', callback, true);
              document.removeEventListener('keydown', callback, true);
            };
          },
        },
        scopeRef.current,
      );
    };
  }, [modal, requestClose]);

  // The page behind recedes (plan §3.2 "background scale 0.96") — only
  // over a NATIVE modal: showModal() lifts the dialog into the top layer,
  // out of the scaled page's transform, while the `open`-attribute fallback
  // would shrink with it. Released as soon as the exit starts, so the page
  // grows back while the sheet slides away, not after.
  useEffect(() => {
    if (!modal || !isPresent || !nativeModalRef.current) return;
    return holdSheetBackdrop(document.documentElement, window.scrollY);
  }, [modal, isPresent]);

  // Escape closes (non-modal, and modal without a native showModal — a
  // native modal dialog reports Escape through `cancel` above). A sheet
  // sitting under someone else's modal dialog leaves Escape to that dialog.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || nativeModalRef.current) return;
      if (coveredByModalDialog(sheetRef.current)) return;
      requestClose('escape');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [requestClose]);

  // URL state: one history entry per open sheet so the platform back gesture
  // closes it. A remount right after unmount (StrictMode) cancels the
  // scheduled back() instead of popping a fresh entry.
  useEffect(() => {
    if (historyKey === undefined) return;
    const key = historyKey;
    const release = holdSheetHistoryKey(key);
    const pending = pendingBacks.get(key);
    if (pending !== undefined) {
      clearTimeout(pending);
      pendingBacks.delete(key);
    } else if (!isSheetHistoryEntry(window.history.state, key)) {
      window.history.pushState(sheetHistoryState(window.history.state, key), '');
    }
    // Close once per departure from our entry: landing on another sheet's
    // leftover entry closes this sheet AND (skipper above) pops that entry,
    // whose popstate must not close again. Traversing back onto ours re-arms.
    let closed = false;
    const onPop = () => {
      if (isSheetHistoryEntry(window.history.state, key)) {
        closed = false;
        return;
      }
      if (closed) return;
      closed = true;
      requestClose('history');
    };
    window.addEventListener('popstate', onPop);
    return () => {
      window.removeEventListener('popstate', onPop);
      release();
      // Our entry is current → pop it. Otherwise a route was pushed over the
      // open sheet: the entry behind it cannot be removed from here and is
      // skipped by the stale-entry listener when a traversal lands on it.
      if (!isSheetHistoryEntry(window.history.state, key)) return;
      pendingBacks.set(
        key,
        setTimeout(() => {
          pendingBacks.delete(key);
          if (isSheetHistoryEntry(window.history.state, key)) window.history.back();
        }, 0),
      );
    };
  }, [historyKey, requestClose]);

  // Body scroll only at full: below it the browser must never claim a
  // downward drag from scrollTop 0 (touch-action can't express "only when
  // scrolled"), so the first touchmove decides and cancels the native scroll.
  useEffect(() => {
    const el = contentRef.current;
    if (el === null || !draggable || contentLocked) return;
    let start: { x: number; y: number } | null = null;
    const onTouchStart = (e: TouchEvent) => {
      const t = e.touches[0];
      start = t !== undefined ? { x: t.clientX, y: t.clientY } : null;
    };
    const onTouchMove = (e: TouchEvent) => {
      if (contentDragRef.current) {
        e.preventDefault();
        return;
      }
      if (start === null) return;
      const t = e.touches[0];
      if (t === undefined) return;
      const dy = t.clientY - start.y;
      const dx = t.clientX - start.x;
      const canDrag =
        dy > 0 &&
        dy >= Math.abs(dx) &&
        el.scrollTop <= 0 &&
        performance.now() - lastScrollRef.current >= SCROLL_LOCKOUT_MS;
      if (canDrag) e.preventDefault();
      else start = null;
    };
    el.addEventListener('touchstart', onTouchStart, { passive: true });
    el.addEventListener('touchmove', onTouchMove, { passive: false });
    return () => {
      el.removeEventListener('touchstart', onTouchStart);
      el.removeEventListener('touchmove', onTouchMove);
    };
  }, [draggable, contentLocked]);

  // Manual Tab trap — the native modal dialog contains focus by itself; this
  // keeps Tab cycling inside the sheet everywhere else too.
  const trapTab = (e: ReactKeyboardEvent<HTMLElement>) => {
    if (e.key !== 'Tab') return;
    const root = dialogRef.current ?? sheetRef.current;
    if (root === null) return;
    const focusables = root.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR);
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    if (first === undefined || last === undefined) {
      e.preventDefault(); // nothing tabbable — keep focus on the sheet itself
      return;
    }
    const active = document.activeElement;
    if (e.shiftKey) {
      if (active === first || active === root) {
        e.preventDefault();
        last.focus();
      }
    } else if (active === last) {
      e.preventDefault();
      first.focus();
    }
  };

  const goTo = (next: SheetSnap) => {
    const action = sheetSnapRequest(snap, next, controlled);
    if (action === 'settle') {
      animate(y, offsets[next], snapTransition);
      return;
    }
    haptic('tick');
    if (action === 'set') {
      setInternalSnap(next);
      return;
    }
    // Controlled: settle back on the detent on screen FIRST, then ask. An
    // owner that accepts re-renders with the new `snap`, whose `animate`
    // target retargets this same MotionValue (interruptible, no jump); one
    // that refuses leaves the sheet where it already is.
    animate(y, offsets[snap], snapTransition);
    onSnapRequest(next);
  };

  // `SheetHandle.snapTo` — programmatic, so no haptic and no re-settle.
  const snapTo = (next: SheetSnap) => {
    if (!snaps.includes(next)) return;
    const action = sheetSnapRequest(snap, next, controlled);
    if (action === 'set') setInternalSnap(next);
    else if (action === 'request') onSnapRequest(next);
  };
  useEffect(() => {
    snapToRef.current = snapTo;
    return () => {
      if (snapToRef.current === snapTo) snapToRef.current = null;
    };
  });

  /** A dismissible sheet with one detent has nowhere else to go: its grip closes it. */
  const oneDetent = dismissible && ordered.length === 1;

  /** Grip tap: half → full → half (peek → half). */
  const cycleSnap = () => {
    if (oneDetent) {
      requestClose('button');
      return;
    }
    if (snap === 'full') {
      const below = ordered[ordered.indexOf('full') + 1];
      goTo(below ?? 'full');
    } else {
      goTo(ordered.includes('full') ? 'full' : topSnap);
    }
  };

  const stepSnap = (direction: 1 | -1) => {
    const index = ordered.indexOf(snap);
    const next = ordered[index + direction];
    if (next !== undefined) goTo(next);
    else if (direction === 1 && dismissible) requestClose('keyboard');
  };

  const startHandleDrag = (e: ReactPointerEvent) => {
    dragMovedRef.current = false;
    dragControls.start(e);
  };

  const onContentPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!draggable) return;
    gestureRef.current = { id: e.pointerId, x: e.clientX, y: e.clientY };
  };

  const onContentPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const g = gestureRef.current;
    if (g === null || e.pointerId !== g.id) return;
    const dx = e.clientX - g.x;
    const dy = e.clientY - g.y;
    if (Math.abs(dx) < DRAG_START_SLOP && Math.abs(dy) < DRAG_START_SLOP) return;
    gestureRef.current = null;
    if (Math.abs(dy) <= Math.abs(dx)) return; // sideways: sibling swipe, not a sheet drag
    if (!contentLocked) {
      // At full the content scrolls; only a downward drag from the top moves the sheet.
      if (dy < 0 || (contentRef.current?.scrollTop ?? 0) > 0) return;
      if (performance.now() - lastScrollRef.current < SCROLL_LOCKOUT_MS) return;
    }
    contentDragRef.current = true;
    dragMovedRef.current = false;
    dragControls.start(e);
  };

  const endContentGesture = () => {
    gestureRef.current = null;
    contentDragRef.current = false;
  };

  const gripLabel = oneDetent
    ? 'Drag down or tap to dismiss'
    : snap === 'full'
      ? 'Drag down to shrink or dismiss'
      : snap === 'half'
        ? 'Drag to expand or dismiss'
        : 'Drag to expand';

  const ownHeader = header === undefined && title !== undefined && !titleHidden;
  const showHeader = header !== undefined || ownHeader;

  const surface = (
    <motion.div
      ref={sheetRef}
      className={`k-sheet${showHeader ? ' k-sheet--headed' : ''}${wide ? ' k-sheet--wide' : ''}`}
      role={modal ? undefined : 'region'}
      aria-label={modal ? undefined : title}
      tabIndex={-1}
      drag={draggable ? 'y' : false}
      dragListener={false}
      dragControls={dragControls}
      dragMomentum={false}
      dragConstraints={{
        top: offsets[topSnap],
        bottom: dismissible ? vh : offsets[lowestSnap],
      }}
      dragElastic={{ top: 0.05, bottom: dismissible ? 0 : 0.2 }}
      style={{
        y,
        height:
          bottomInset > 0
            ? `calc((100dvh - ${bottomInset}px) * ${SHEET_DETENTS.full})`
            : `calc(100dvh * ${SHEET_DETENTS.full})`,
      }}
      initial={reduced ? { y: targetY, opacity: 0 } : { y: vh }}
      animate={reduced ? { y: targetY, opacity: 1 } : { y: targetY }}
      exit={
        reduced
          ? { opacity: 0 }
          : { y: vh + 2 * sheetExitSpring.restDelta, transition: sheetExitSpring }
      }
      transition={snapTransition}
      onDragStart={() => {
        dragMovedRef.current = true;
      }}
      onDragEnd={(_e, info) => {
        contentDragRef.current = false;
        if (closingRef.current) return;
        const next = decideSheetSnap(y.get(), info.velocity.y, frameH, offsets, {
          snaps,
          allowDismiss: dismissible,
        });
        if (next === 'dismiss') {
          closingRef.current = true;
          haptic('tick');
          requestClose('drag');
          return;
        }
        goTo(next);
      }}
    >
      <div className="k-sheet__handle" onPointerDown={draggable ? startHandleDrag : undefined}>
        {draggable && (
          <button
            type="button"
            className="k-sheet__grip"
            aria-label={gripLabel}
            onClick={() => {
              if (dragMovedRef.current) {
                dragMovedRef.current = false;
                return;
              }
              cycleSnap();
            }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowUp') {
                e.preventDefault();
                stepSnap(-1);
              } else if (e.key === 'ArrowDown') {
                e.preventDefault();
                stepSnap(1);
              }
            }}
          />
        )}
        {header !== undefined && <div className="k-sheet__header">{header}</div>}
        {ownHeader && (
          <div className="k-sheet__header">
            <h2 className="k-sheet__heading">{title}</h2>
            <button
              type="button"
              className="k-iconbtn"
              aria-label="Close"
              onClick={() => requestClose('button')}
            >
              <Icon icon={X} size={24} />
            </button>
          </div>
        )}
      </div>
      <div
        ref={contentRef}
        className={`k-sheet__content${contentLocked ? ' k-sheet__content--locked' : ''}`}
        onPointerDown={onContentPointerDown}
        onPointerMove={onContentPointerMove}
        onPointerUp={endContentGesture}
        onPointerCancel={endContentGesture}
        onScroll={() => {
          lastScrollRef.current = performance.now();
        }}
      >
        {children}
      </div>
    </motion.div>
  );

  if (!modal) return surface;

  return (
    <dialog
      ref={dialogRef}
      className="k-sheet-dialog"
      aria-label={title}
      aria-modal="true"
      tabIndex={-1}
      onKeyDown={trapTab}
      // The exit has started (AnimatePresence): still :modal while it animates
      // out, but the keyboard is the page's again (modalDialog.ts, B14), and
      // nothing in it is pressed any more: the second of two quick taps would
      // save twice, or go back two pages.
      {...(isPresent ? {} : { [CLOSING_ATTR]: '', onClickCapture: swallowClick })}
    >
      <motion.div
        className="k-sheet-backdrop"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={tween('base')}
        // The second tap of the double tap that opened it would close it again.
        onClick={(e) => {
          if (e.timeStamp - openedAtRef.current >= SHEET_ENTER_MS) requestClose('backdrop');
        }}
      />
      {surface}
    </dialog>
  );
}
