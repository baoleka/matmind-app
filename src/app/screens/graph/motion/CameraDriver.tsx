/**
 * The camera (Phase 1 spec §6, corrections C1/G3/G4/G5/G10, design plan §4.7
 * "pan + zoom as ONE spring"). Renders nothing; it publishes a `CameraApi`
 * into the effect runner's ref and owns three MotionValues:
 *
 *   cx, cy = the FLOW point under the centre of the stage
 *   lz     = log2(zoom)
 *
 * Springing log2(zoom) rather than zoom is what makes a combined pan+zoom
 * read as one motion: equal ratios take equal time, so the map never lurches
 * at the end of a zoom-in. One rAF handler turns the three values into ONE
 * `setViewport()` per frame, so a camera move costs zero React renders
 * (facts-reactflow §7.8: viewport writes are imperative since 12.11.2).
 *
 * Gesture handoff (C1) is the subtle part. `XYPanZoom.setTransform` emits
 * d3 `start/zoom/end` synchronously with NO source event, and
 * `useOnViewportChange.onStart` only receives the viewport — it cannot tell a
 * finger from our own write, so using it would cancel the spring on frame 1.
 * The `<ReactFlow onMoveStart / onMove / onMoveEnd>` props DO carry the d3
 * `sourceEvent` (null when programmatic), so GraphCanvas hands the camera
 * over only for non-null events that actually MOVED the viewport — d3 also
 * emits start/end for a plain click, and React Flow delivers `onMoveEnd`
 * through `setTimeout(0)`, i.e. after the click's own camera move started —
 * and `driving` makes our own write unable to cancel itself even if that
 * ever changed.
 *
 * RUNTIME ASSERTION (T5 acceptance, re-verified on the device in T6/T7):
 * temporarily log inside GraphCanvas's `onMoveStart` and trigger a spring
 * move (tap a technique with the sheet open). The log must show ZERO non-null
 * events for the whole move, and the move must end in exactly one
 * `camera/settled` carrying the same intent the goal was stamped with. A
 * non-null event during a programmatic move would mean d3 started forwarding
 * source events and the handoff needs the `driving` guard instead.
 */
import { useCallback, useEffect, useMemo, useRef } from 'react';
import type { RefObject } from 'react';
import { useReactFlow, useStoreApi } from '@xyflow/react';
import { animate, cancelFrame, frame, useMotionValue } from 'motion/react';
import type { GraphView } from '../graphData';
import type { CameraGoal, GraphUi } from '../graphStore';
import { readHomeId, resolveHomeId } from '../effects';
import { sameViewport } from '../gestures';
import { MIN_ZOOM } from '../layout/grid';
import { buildGeometry, type AroundStations } from '../useGraphModel';
import { useDispatch, useGraphStoreApi } from '../useGraphStore';
import { useReducedMotionActive } from '../../settings/motionStore';
import {
  CAMERA_SPRING,
  FRAMES,
  aimsAgain,
  cameraMove,
  flowCentre,
  freeRect,
  hudTopPx,
  resolveGoal,
  type Cover,
  type Size,
  type Viewport,
} from './camera';

/** Shared with `<ReactFlow minZoom maxZoom>` — the camera clamps to the same range. */
export const MAX_ZOOM = 3;
export const ZOOM_RANGE: [number, number] = [MIN_ZOOM, MAX_ZOOM];

/** van Wijk fly duration for long jumps (G4). */
export const FLY_MS = 450;
/**
 * How long after the map was framed its lines and the sides of its names may
 * still change: a new map, or opening strips, asks for a plan
 * (lines/useMapPlan.ts), which comes a few frames after the goal. The goal is
 * then aimed again, in mid-flight.
 */
const PLAN_LATE_MS = 1200;
/** Reduced motion: a cut plus one short crossfade (`--g-fade`). */
export const CROSSFADE_MS = 150;
export const CROSSFADE_CLASS = 'g-crossfade';

export interface CameraApi {
  /** `cut`: jump there with no travel — a session's first camera (B11, `cameraMove`). */
  run(goal: CameraGoal, intent: number, o?: { cut?: boolean }): void;
  /** Hand the camera back to the finger: stop the springs, abandon the intent. */
  cancel(): void;
  /** Jump the MotionValues to a viewport (kills velocity). */
  resync(viewport?: Viewport): void;
}

/**
 * What covers the bottom of the stage in state `ui` (the free rect's bottom
 * inset). The screen passes dock.ts `coverOf`, which also knows the sheets the
 * store does not model (a tour's step card, the summaries) and the card of
 * what is in hand; alone, the canvas knows the graph's own sheet.
 */
export type CoverResolver = (ui: GraphUi) => Cover | null;

export const storeCover: CoverResolver = (ui) => ui.sheet?.detent ?? null;

export interface CameraDriverProps {
  /** The effect runner's camera ref; the driver publishes its API here. */
  api: RefObject<CameraApi | null>;
  view: GraphView;
  /** Toolbar band height in screen px, subtracted from the free rect. */
  topPx: number;
  /** The row under it, air included; 0 while there is none (overlays/rowHeight.ts). */
  rowPx?: number;
  /** What covers the stage's bottom, read at run time from the fresh state. */
  coverOf?: CoverResolver;
  /** The overview's names and lines: the map is framed with them. */
  around?: AroundStations;
  /**
   * True while the reduced-motion crossfade holds `.g-crossfade` on the root
   * (B8): GraphCanvas's class keeper puts it back when React Flow rewrites
   * the root's `class` mid-fade (an OS theme flip), as it does the mode
   * classes.
   */
  fading: RefObject<boolean>;
}

export function CameraDriver({
  api,
  view,
  topPx,
  rowPx = 0,
  coverOf = storeCover,
  around,
  fading,
}: CameraDriverProps) {
  // The two viewport helpers, NOT the `useReactFlow()` object: that object is
  // re-created whenever `viewportInitialized` flips, and it flips twice per
  // Activity hide / show (React Flow's StoreUpdater resets the whole flow
  // store in its cleanup, so `panZoom` goes null, then a fresh instance).
  // Keyed on it, `camera` changed identity right after a show and the publish
  // effect below re-ran its `resync()`, jumping the values and killing the
  // spring a deep link had just started. These two come from a `useMemo([])`.
  const { getViewport, setViewport } = useReactFlow();
  const flowStore = useStoreApi();
  const store = useGraphStoreApi();
  const dispatch = useDispatch();

  const cx = useMotionValue(0);
  const cy = useMotionValue(0);
  const lz = useMotionValue(0);

  /** True around our own `setViewport`, so a write can never cancel itself. */
  const driving = useRef(false);
  /** Intent of the run in flight; null when nothing is ours to finish. */
  const intentRef = useRef<number | null>(null);
  const flying = useRef(false);
  const live = useRef(0);
  const scheduled = useRef(false);
  const fadeTimer = useRef<number | null>(null);
  const viewRef = useRef(view);
  const topRef = useRef(topPx);
  const rowRef = useRef(rowPx);
  const coverRef = useRef(coverOf);
  const aroundRef = useRef(around);
  /** The last goal, until a finger takes the map elsewhere: it may be aimed again. */
  const framed = useRef<{ goal: CameraGoal; intent: number; cut: boolean; at: number } | null>(
    null,
  );
  const reducedRef = useRef(false);

  // Value `animate()` ignores <MotionConfig reducedMotion> (facts-motion
  // 3.4.5 / G-M4), so the branch is taken here, from both switches — read
  // LIVE, since motion's own hook never sees an OS change (G-M1).
  const reduced = useReducedMotionActive();

  useEffect(() => {
    viewRef.current = view;
  }, [view]);
  useEffect(() => {
    topRef.current = topPx;
  }, [topPx]);
  useEffect(() => {
    coverRef.current = coverOf;
  }, [coverOf]);
  useEffect(() => {
    reducedRef.current = reduced;
  }, [reduced]);

  const stageSize = useCallback((): Size => {
    const { width, height } = flowStore.getState();
    return { w: width, h: height };
  }, [flowStore]);

  /** One `setViewport` per frame from the three values. */
  const write = useCallback(() => {
    scheduled.current = false;
    const size = stageSize();
    const zoom = 2 ** lz.get();
    const next: Viewport = {
      x: size.w / 2 - cx.get() * zoom,
      y: size.h / 2 - cy.get() * zoom,
      zoom,
    };
    const current = getViewport();
    if (current.x === next.x && current.y === next.y && current.zoom === next.zoom) return;
    driving.current = true;
    try {
      void setViewport(next);
    } finally {
      driving.current = false;
    }
  }, [cx, cy, lz, getViewport, setViewport, stageSize]);

  useEffect(() => {
    const schedule = (): void => {
      if (scheduled.current) return;
      scheduled.current = true;
      frame.render(write);
    };
    const offs = [cx.on('change', schedule), cy.on('change', schedule), lz.on('change', schedule)];
    return () => {
      for (const off of offs) off();
      cancelFrame(write);
      scheduled.current = false;
    };
  }, [cx, cy, lz, write]);

  const resync = useCallback(
    (viewport?: Viewport) => {
      const v = viewport ?? getViewport();
      const centre = flowCentre(v, stageSize());
      cx.jump(centre.x);
      cy.jump(centre.y);
      lz.jump(Math.log2(v.zoom > 0 ? v.zoom : MIN_ZOOM));
    },
    [cx, cy, lz, getViewport, stageSize],
  );

  /**
   * Park the three MotionValues. Any goal that does NOT animate them (the fly
   * and the reduced-motion cut) has to call this first: the per-frame writer
   * below keeps turning them into `setViewport` calls, and one of those calls
   * ENDS a running d3 transition (facts-reactflow §2) — a fly started while a
   * spring was still in flight was landing on the spring's target instead of
   * its own (tap a position, then double-tap it inside the 450 ms spring).
   */
  const stopSprings = useCallback(() => {
    cx.stop();
    cy.stop();
    lz.stop();
    live.current = 0;
    cancelFrame(write);
    scheduled.current = false;
  }, [cx, cy, lz, write]);

  const cancel = useCallback(() => {
    if (driving.current) return;
    framed.current = null;
    stopSprings();
    intentRef.current = null;
    if (flying.current) {
      // Interrupt the d3 transition: setting the CURRENT transform ends it
      // where the finger took over (facts-reactflow §2, d3 semantics).
      flying.current = false;
      void setViewport(getViewport());
    }
  }, [getViewport, setViewport, stopSprings]);

  /**
   * Reduced-motion cut: one 150 ms fade of the nodes / edges layers. The
   * class is held (`fading`) for GraphCanvas's keeper while it runs (B8).
   */
  const crossfade = useCallback(() => {
    const dom = flowStore.getState().domNode;
    if (dom === null) return;
    if (fadeTimer.current !== null) window.clearTimeout(fadeTimer.current);
    fading.current = true;
    dom.classList.remove(CROSSFADE_CLASS);
    // Flush the removal so a repeated cut restarts the animation.
    dom.getBoundingClientRect();
    dom.classList.add(CROSSFADE_CLASS);
    fadeTimer.current = window.setTimeout(() => {
      fadeTimer.current = null;
      fading.current = false;
      dom.classList.remove(CROSSFADE_CLASS);
    }, CROSSFADE_MS);
  }, [fading, flowStore]);

  const settle = useCallback(
    (intent: number) => {
      dispatch({ type: 'camera/settled', intent });
    },
    [dispatch],
  );

  const run = useCallback(
    (goal: CameraGoal, intent: number, o?: { cut?: boolean }) => {
      const cut = o?.cut === true;
      const size = stageSize();
      framed.current = { goal, intent, cut, at: performance.now() };
      if (size.w === 0 || size.h === 0) {
        settle(intent);
        return;
      }
      const ui = store.getState();
      // G3: a sheet is read from its DETENT TOKEN, never from a measurement,
      // so the sheet and the camera land in the same commit. The row under the
      // toolbar comes off the top too, so a target is never framed under it.
      const free = freeRect(size, {
        cover: coverRef.current(ui),
        isDesktop: ui.isDesktop,
        topPx: topRef.current,
        hudTop: hudTopPx(ui, goal.kind, rowRef.current),
      });
      const from = getViewport();
      const to = resolveGoal(
        goal,
        buildGeometry(
          viewRef.current,
          ui,
          () =>
            resolveHomeId(readHomeId(), viewRef.current.homeSuggestion, (id) => ui.layout.has(id)),
          aroundRef.current,
        ),
        free,
        from,
        size,
        ZOOM_RANGE,
      );
      if (to === null || sameViewport(to, from)) {
        // "Nothing animates on actions repeated dozens of times" (G5).
        settle(intent);
        return;
      }
      if (flying.current) {
        flying.current = false;
        void setViewport(getViewport());
      }
      intentRef.current = intent;

      // Reduced motion: every move is a cut plus one crossfade. A session's
      // first camera is a cut too (B11): the map was not on screen yet.
      const move = cameraMove(from, to, size, { reduced: reducedRef.current, cut });
      if (move === 'cut') {
        stopSprings();
        void setViewport(to);
        resync(to);
        if (reducedRef.current) crossfade();
        settle(intent);
        return;
      }

      if (move === 'fly') {
        stopSprings();
        flying.current = true;
        void setViewport(to, { duration: FLY_MS }).then(() => {
          flying.current = false;
          if (intentRef.current !== intent) return;
          resync();
          settle(intent);
        });
        return;
      }

      // A retarget mid-spring must inherit the current velocity, so only a
      // cold start re-bases the values (facts-motion 3.2.4).
      if (live.current === 0) resync(from);
      live.current = 3;
      const target = flowCentre(to, size);
      let done = 0;
      const onComplete = (): void => {
        if (intentRef.current !== intent) return;
        done += 1;
        if (done < 3) return;
        live.current = 0;
        settle(intent);
      };
      animate(cx, target.x, { ...CAMERA_SPRING, onComplete });
      animate(cy, target.y, { ...CAMERA_SPRING, onComplete });
      animate(lz, Math.log2(to.zoom), { ...CAMERA_SPRING, onComplete });
    },
    [
      crossfade,
      cx,
      cy,
      lz,
      getViewport,
      resync,
      setViewport,
      settle,
      stageSize,
      stopSprings,
      store,
    ],
  );

  useEffect(() => {
    aroundRef.current = around;
    const last = framed.current;
    if (last === null || !FRAMES.has(last.goal.kind)) return;
    if (performance.now() - last.at < PLAN_LATE_MS) run(last.goal, last.intent, { cut: last.cut });
  }, [around, run]);

  // Recall's words or the mastery legend came in over what was framed, or wrap
  // on one more line than the last ones.
  useEffect(() => {
    const grew = rowPx > rowRef.current;
    rowRef.current = rowPx;
    const last = framed.current;
    const atRest = live.current === 0 && !flying.current;
    if (grew && last !== null && aimsAgain(last.goal.kind, atRest)) run(last.goal, last.intent);
  }, [rowPx, run]);

  const camera = useMemo<CameraApi>(() => ({ run, cancel, resync }), [run, cancel, resync]);

  useEffect(() => {
    api.current = camera;
    resync();
    return () => {
      if (api.current === camera) api.current = null;
    };
  }, [api, camera, resync]);

  // Rotation / keyboard / sheet-driven resizes and the Activity show: the
  // MotionValues are in flow space, so they only need re-basing, and a
  // selected node may have slid under the sheet (spec §6).
  useEffect(() => {
    const dom = flowStore.getState().domNode;
    if (dom === null || typeof ResizeObserver === 'undefined') return;
    let first = true;
    const observer = new ResizeObserver(() => {
      // The initial callback is the observation starting, not a resize: the
      // publish effect (mount) or the screen's viewport restore (Activity
      // show) has already based the values, and re-basing here `jump()`s
      // them, which stops a spring started in between (a deep link
      // dispatched on the show) without it ever settling.
      if (first) {
        first = false;
        return;
      }
      resync();
      const selected = store.getState().selected;
      if (selected === null) return;
      dispatch({ type: 'camera/request', goal: { kind: 'reveal', id: selected, rect: 'node' } });
    });
    observer.observe(dom);
    return () => observer.disconnect();
  }, [dispatch, flowStore, resync, store]);

  // An Activity hide ends every move in flight. React Flow drops its panZoom
  // on hide, so a fly's d3 transition never reports 'end' and `flying` stayed
  // true for good (the next goal then "interrupted" a fly that no longer
  // existed); the show re-bases the values anyway. Nothing settles for the
  // abandoned intent, which the reducer never waits on.
  useEffect(
    () => () => {
      if (fadeTimer.current !== null) window.clearTimeout(fadeTimer.current);
      // The keeper stops holding the class with the fade it belonged to.
      fading.current = false;
      flying.current = false;
      live.current = 0;
      intentRef.current = null;
    },
    [fading],
  );

  return null;
}
