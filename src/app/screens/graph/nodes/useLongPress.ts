/**
 * Long press on a graph node (Phase 1 spec §5.3, design plan §4.5 / §9 #2):
 * 400 ms, 8 px slop, aborts as soon as React Flow reports the node is being
 * dragged. React Flow has no long-press of its own (facts-reactflow §1) so
 * this is a plain pointer timer on the node's inner button.
 *
 * Three details that are easy to get wrong:
 * - the press must also die when the finger leaves the button or the browser
 *   steals the pointer (`pointercancel` on scroll / gesture start);
 * - `contextmenu` is suppressed so Android/iOS do not raise the system menu
 *   on top of ours (CSS adds `-webkit-touch-callout: none`);
 * - the `click` the browser synthesises after the press must be swallowed,
 *   or the tap classifier would ALSO see a node tap and toggle the cluster
 *   under the menu that just opened.
 *
 * No haptics here: `node/longPress` emits the `haptic('tick')` effect in the
 * reducer, so the feedback happens once, in one place.
 */
import { useCallback, useEffect, useRef } from 'react';
import type { PointerEvent as ReactPointerEvent, MouseEvent as ReactMouseEvent } from 'react';

export const LONG_PRESS = { ms: 400, slopPx: 8 } as const;

export interface LongPressOptions {
  onLongPress: () => void;
  /** Press duration in ms (default 400). */
  ms?: number;
  /** Movement that cancels the press, in CSS px (default 8). */
  slopPx?: number;
  /** React Flow's `NodeProps.dragging` — a drag always wins over a press. */
  dragging?: boolean;
  /** Arrange mode / implicit nodes: no menu at all. */
  disabled?: boolean;
}

/** Spread onto the pressable element (the node's inner `<button>`). */
export interface LongPressHandlers {
  onPointerDown: (event: ReactPointerEvent<HTMLElement>) => void;
  onPointerMove: (event: ReactPointerEvent<HTMLElement>) => void;
  onPointerUp: (event: ReactPointerEvent<HTMLElement>) => void;
  onPointerCancel: (event: ReactPointerEvent<HTMLElement>) => void;
  onPointerLeave: (event: ReactPointerEvent<HTMLElement>) => void;
  onContextMenu: (event: ReactMouseEvent<HTMLElement>) => void;
  onClick: (event: ReactMouseEvent<HTMLElement>) => void;
}

export function useLongPress({
  onLongPress,
  ms = LONG_PRESS.ms,
  slopPx = LONG_PRESS.slopPx,
  dragging = false,
  disabled = false,
}: LongPressOptions): LongPressHandlers {
  const timer = useRef<number | null>(null);
  const origin = useRef<{ x: number; y: number } | null>(null);
  /** Set when a press fired, so the trailing synthetic click is swallowed. */
  const fired = useRef(false);

  const cancel = useCallback(() => {
    if (timer.current !== null) {
      clearTimeout(timer.current);
      timer.current = null;
    }
    origin.current = null;
  }, []);

  // A drag that starts after the timer does (nodeDragThreshold is 6 px, the
  // slop is 8) still has to kill it.
  useEffect(() => {
    if (dragging) cancel();
  }, [dragging, cancel]);

  // Unmount / Activity hide: never leave a timer pointing at a dead node.
  useEffect(() => cancel, [cancel]);

  const onPointerDown = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      cancel();
      fired.current = false;
      if (disabled || dragging) return;
      // Primary pointer only: a right-click or a second finger is not a press.
      if (event.button !== 0 || !event.isPrimary) return;
      origin.current = { x: event.clientX, y: event.clientY };
      timer.current = window.setTimeout(() => {
        timer.current = null;
        origin.current = null;
        fired.current = true;
        onLongPress();
      }, ms);
    },
    [cancel, disabled, dragging, ms, onLongPress],
  );

  const onPointerMove = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      const start = origin.current;
      if (start === null || timer.current === null) return;
      if (Math.hypot(event.clientX - start.x, event.clientY - start.y) > slopPx) cancel();
    },
    [cancel, slopPx],
  );

  const onContextMenu = useCallback((event: ReactMouseEvent<HTMLElement>) => {
    event.preventDefault();
  }, []);

  const onClick = useCallback((event: ReactMouseEvent<HTMLElement>) => {
    if (!fired.current) return;
    fired.current = false;
    // Stop it reaching React Flow's node wrapper → the tap classifier.
    event.preventDefault();
    event.stopPropagation();
  }, []);

  return {
    onPointerDown,
    onPointerMove,
    onPointerUp: cancel,
    onPointerCancel: cancel,
    onPointerLeave: cancel,
    onContextMenu,
    onClick,
  };
}
