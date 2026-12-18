/**
 * Tap classifier (Phase 1 spec G2 / C3) — pure, clock injected.
 *
 * A node tap is emitted IMMEDIATELY (the cluster must open on the first
 * tap); a second tap on the same id within `doubleTapMs` becomes
 * `node/doubleTap` and the second single tap is swallowed, so the reducer
 * never sees the expand → collapse → expand flicker. The first tap moves the
 * map, so the second may find something else under the finger, or nothing: in
 * the same place (`samePlacePx`) it is still the first one's double.
 *
 * A pane tap is delayed `paneDelayMs` so a second pane tap inside the window
 * becomes `pane/doubleTap` (fit) instead of two peels. A node tap cancels a
 * pending pane tap (the pane tap would otherwise peel the selection it just
 * made); a pane tap elsewhere resets the node double-tap memory.
 *
 * Also here, pure the same way: the camera hand-over to a finger
 * (`createGestureHandoff`, C1), which GraphCanvas binds React Flow's move
 * events to.
 */
import type { XY } from './geometry';
import type { GraphAction } from './graphStore';

export const TAP = { doubleTapMs: 300, paneDelayMs: 250, samePlacePx: 24 } as const;

export interface TapConfig {
  doubleTapMs: number;
  paneDelayMs: number;
  samePlacePx: number;
}

/** What was under the tap, and where on the screen it was. */
export type TapInput = ({ kind: 'node'; id: string } | { kind: 'pane' }) & XY;

export type TapOutput = Extract<
  GraphAction,
  { type: 'node/tap' | 'node/doubleTap' | 'pane/tap' | 'pane/doubleTap' }
>;

/** Injected clock: timer functions shaped like the browser globals, `now` in ms. */
export interface TapClock {
  now(): number;
  setTimeout(fn: () => void, ms: number): number;
  clearTimeout(handle: number): void;
}

export interface TapClassifier {
  tap(input: TapInput): void;
  /** Cancel a pending pane tap (unmount / Activity hide). */
  dispose(): void;
}

export function createTapClassifier(
  config: TapConfig,
  clock: TapClock,
  emit: (out: TapOutput) => void,
): TapClassifier {
  let lastNode: ({ id: string; at: number } & XY) | null = null;
  let panePending: number | null = null;

  const cancelPane = (): void => {
    if (panePending === null) return;
    clock.clearTimeout(panePending);
    panePending = null;
  };

  return {
    tap(input) {
      const at = clock.now();
      const { x, y } = input;
      const last = lastNode;
      lastNode = null;
      if (
        last !== null &&
        at - last.at < config.doubleTapMs &&
        ((input.kind === 'node' && input.id === last.id) ||
          Math.hypot(x - last.x, y - last.y) <= config.samePlacePx)
      ) {
        emit({ type: 'node/doubleTap', id: last.id });
        return;
      }
      if (input.kind === 'node') {
        cancelPane();
        lastNode = { id: input.id, at, x, y };
        emit({ type: 'node/tap', id: input.id });
        return;
      }
      if (panePending !== null) {
        cancelPane();
        emit({ type: 'pane/doubleTap' });
        return;
      }
      panePending = clock.setTimeout(() => {
        panePending = null;
        emit({ type: 'pane/tap' });
      }, config.paneDelayMs);
    },
    dispose: cancelPane,
  };
}

// ─── Camera hand-over (C1) ───────────────────────────────────────────────────

/** A React Flow viewport (`@xyflow/react` `Viewport`, structurally). */
export interface FlowViewport {
  x: number;
  y: number;
  zoom: number;
}

/** The camera surface a finger takes over (`CameraApi`). */
export interface HandoffCamera {
  cancel(): void;
  resync(viewport: FlowViewport): void;
}

/** React Flow's `onMoveStart` / `onMove` / `onMoveEnd`, as a machine. */
export interface GestureHandoff {
  start(event: object | null, viewport: FlowViewport): void;
  move(event: object | null, viewport: FlowViewport): void;
  end(event: object | null, viewport: FlowViewport): void;
}

export const sameViewport = (a: FlowViewport, b: FlowViewport): boolean =>
  a.x === b.x && a.y === b.y && a.zoom === b.zoom;

/**
 * The camera is handed to the finger only on a REAL gesture (C1): React
 * Flow's move events carry the d3 `sourceEvent`, `null` for our own spring or
 * fly — and only once the viewport actually MOVED: d3 emits start / end for
 * a plain click too, and React Flow delivers `onMoveEnd` through
 * `setTimeout(0)`, AFTER the click's own camera move started, so re-basing
 * the camera on a tap killed the very spring the tap asked for.
 *
 * The first move cancels the camera; the end re-bases it where the finger
 * left the map and reports `camera/settled` for the current intent — the
 * glide a pan interrupted never settles by itself, and a tour step's pacing
 * countdown waits on it (D4). A camera move that started after the hand-over
 * (a newer intent: a tap inside that `setTimeout(0)`) re-based itself from
 * the live viewport and is left to finish.
 */
export function createGestureHandoff(deps: {
  camera: () => HandoffCamera | null;
  intent: () => number;
  dispatch: (action: GraphAction) => void;
}): GestureHandoff {
  /** The gesture in flight: where it started, whether it moved, the intent it took over. */
  let gesture: { start: FlowViewport; moved: boolean; intent: number } | null = null;
  return {
    start(event, viewport) {
      if (event === null) return;
      gesture = { start: viewport, moved: false, intent: 0 };
    },
    move(event, viewport) {
      const g = gesture;
      if (event === null || g === null || g.moved || sameViewport(viewport, g.start)) return;
      g.moved = true;
      deps.camera()?.cancel();
      g.intent = deps.intent();
    },
    end(event, viewport) {
      if (event === null) return;
      const g = gesture;
      gesture = null;
      if (g === null || !g.moved || deps.intent() !== g.intent) return;
      deps.camera()?.resync(viewport);
      deps.dispatch({ type: 'camera/settled', intent: deps.intent() });
    },
  };
}
