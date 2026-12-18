/**
 * The canvas (Phase 1 spec §5.1) — `<ReactFlow>` plus every handler, living
 * INSIDE the provider so the camera driver, the tier controller and the
 * overlays can all use React Flow hooks.
 *
 * Three rules this file exists to enforce:
 *
 * 1. Nothing is inlined into a `<ReactFlow>` prop. `nodeTypes`, `proOptions`,
 *    `snapGrid` and `nodeOrigin` are module-scope constants (flowTypes.ts) and
 *    every handler is a `useCallback`; a fresh object would remount every node
 *    and warn (error002, facts-reactflow §9.1).
 * 2. Taps go through the pure classifier (G2), never straight to the reducer:
 *    the first tap on a node is emitted immediately (the cluster must open
 *    now), a second within 300 ms becomes `node/doubleTap` and the single tap
 *    is swallowed, and a pane tap waits 250 ms so a double tap is a fit
 *    rather than two peels.
 * 3. The camera is handed to the finger only on a REAL gesture (C1): these
 *    props carry the d3 `sourceEvent`, which is `null` for our own writes —
 *    and only once the viewport actually MOVED. d3 emits start / end for a
 *    plain click too (mousedown / mouseup, touchstart / touchend), and React
 *    Flow delivers `onMoveEnd` through `setTimeout(0)`, i.e. AFTER the click
 *    has already started its own camera move: re-basing the camera there
 *    killed the very spring the tap asked for. The move handlers drive the
 *    pure `createGestureHandoff` (gestures.ts), where that is tested.
 *
 * Accessibility: the root is named ("Gameplan map"), React Flow's node
 * description is rewritten for the keys this map really uses, and the lines
 * are one `aria-hidden` drawing (lines/LinesLayer.tsx): the relationships are
 * in the strips' names, the sheet and the keyboard traversal.
 *
 * `onNodesChange` applies only drag positions: dimensions are fixed per tier,
 * selection is ours (`elementsSelectable={false}`), and nothing else may edit
 * the model behind the reducer's back.
 *
 * Phase 2 (spec §1.2 / §3.0 / §3.8):
 * - the mode root classes (`.is-recall .is-lens .is-focus-mode .is-tour
 *   .is-quiz .is-preview`, `modeClasses`) are TOGGLED on the `.react-flow`
 *   element in a layout effect, never passed as `className`: the camera's
 *   reduced-motion cut adds `.g-crossfade` to the same element imperatively,
 *   and React rewriting `className` on a mode change would strip it mid-fade.
 *   A layout effect lands in the same frame as the new node data. React Flow
 *   still rewrites its wrapper's whole `class` attribute by itself — the
 *   `colorMode="system"` light/dark flip when the OS scheme changes, with no
 *   render of this component — so a MutationObserver on that attribute
 *   (`keepModeClasses`, bound to the element in the ref callback) puts the
 *   classes the store wants back before the next paint, and `.g-crossfade`
 *   too while the camera's `fading` flag says its cut is still fading (B8);
 * - the root element is published for the effect runner (`setFlowRoot`), so
 *   the fade and ripple drivers need no DOM query;
 * - a finger pan that ends after the camera was handed over reports
 *   `camera/settled` for the current intent: a tour step whose glide the
 *   user interrupted is still on screen, so its pacing countdown arms;
 * - `--g-top` on `.g-stage` is the height of the toolbar band: the row under
 *   it (the chips, a mode's HUD) starts there;
 * - `--g-sheet-lift` lifts the pills over the phone sheet at peek
 *   (`sheetLiftPx`). It is written on `.g-pills` alone, and the "Back to
 *   focus" pill's own inset on that pill (overlays/Wedges.tsx): a custom
 *   property is inherited, so a new value on `.g-stage` restyles every
 *   station and line in it, which a tap has no time for.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import type { MouseEvent as ReactMouseEvent, ReactNode, RefObject } from 'react';
import { ReactFlow, useReactFlow, useStore } from '@xyflow/react';
import type {
  AriaLabelConfig,
  NodeChange,
  NodeMouseHandler,
  OnInit,
  OnMove,
  OnNodeDrag,
} from '@xyflow/react';
import '@xyflow/react/dist/base.css';
import { NODE_ORIGIN, PRO_OPTIONS, SNAP_GRID, nodeTypes, type AppNode } from './flowTypes';
import { setFlowRoot } from './effects';
import {
  createGestureHandoff,
  createTapClassifier,
  TAP,
  type TapClassifier,
  type TapClock,
} from './gestures';
import type { XY } from './geometry';
import type { GraphView } from './graphData';
import type { GraphUi } from './graphStore';
import { drawnOf } from './layout/drawn';
import { MIN_ZOOM } from './layout/grid';
import { LinesLayer } from './lines/LinesLayer';
import { stationNear } from './lines/nearest';
import { useMapPlan } from './lines/useMapPlan';
import { freeRect, SHEET_INSET, type Cover } from './motion/camera';
import {
  CROSSFADE_CLASS,
  CameraDriver,
  MAX_ZOOM,
  storeCover,
  type CameraApi,
  type CoverResolver,
} from './motion/CameraDriver';
import { OverlayLayer } from './overlays/OverlayLayer';
import { TierController } from './TierController';
import { MODE_CLASSES, modeClasses, useGraphModel } from './useGraphModel';
import { useTheme } from '../../ui/theme';
import { useDispatch, useGraphStoreApi, useGraphUi } from './useGraphStore';

/** The browser clock the tap classifier runs on (injected so it stays pure). */
const CLOCK: TapClock = {
  now: () => performance.now(),
  setTimeout: (fn, ms) => window.setTimeout(fn, ms),
  clearTimeout: (handle) => {
    window.clearTimeout(handle);
  },
};

const selectSelf = (state: GraphUi): GraphUi => state;

/** The keys this map really uses — React Flow's defaults describe node dragging and Delete. */
const KEYS =
  'Arrow keys move between positions and techniques, Enter or Space opens or expands the ' +
  'focused one, slash searches, Escape steps back.';

/** Module scope: a fresh object per render would re-merge the store's config. */
const ARIA_LABELS: Partial<AriaLabelConfig> = {
  'node.a11yDescription.default': KEYS,
  'node.a11yDescription.keyboardDisabled': KEYS,
};

/**
 * `--g-sheet-lift` on `.g-pills`: how far the pills rise so that the phone
 * sheet does not cover them at PEEK (plan §4.5 "Quick-nav stays reachable at
 * peek height"): its detents sit above the tab bar (checklist F4), so at peek
 * its whole 88 px lies over their band. At half / full the sheet is the task
 * and covers them; a desktop has no bottom sheet.
 */
export function sheetLiftPx(cover: Cover | null, isDesktop: boolean): number {
  return !isDesktop && cover === 'peek' ? SHEET_INSET.peek : 0;
}

const selectHeight = (s: { height: number }): number => s.height;
const selectWidth = (s: { width: number }): number => s.width;

/** The overview's names, screen px (graph.css `.n-name`). */
const namePx = (isDesktop: boolean): number => (isDesktop ? 13 : 12);

/** React Flow draws no edge: the lines are LinesLayer's. */
const NO_EDGES: never[] = [];

/** The part of the `.react-flow` element the mode-class writers touch (a test fake fits). */
export interface ModeClassHost {
  readonly classList: Pick<DOMTokenList, 'add' | 'contains' | 'remove'>;
}

/**
 * Puts exactly the `on` mode classes on the root and leaves every other class
 * (`react-flow`, `dark`, `.g-crossfade`) alone. A class already right is not
 * written, so the keeper's own writes settle after one round instead of
 * feeding its observer forever.
 */
export function applyModeClasses(element: ModeClassHost, on: readonly string[]): void {
  for (const name of MODE_CLASSES) {
    const want = on.includes(name);
    if (element.classList.contains(name) === want) continue;
    if (want) element.classList.add(name);
    else element.classList.remove(name);
  }
}

const isModeClass = (name: string): boolean => (MODE_CLASSES as readonly string[]).includes(name);

/**
 * What the keeper restores: exactly the wanted MODE classes, and any other
 * wanted class put back when missing — the camera's `.g-crossfade` while a
 * reduced-motion cut fades (B8). A class it does not own is never removed
 * here: the camera's own timer takes `.g-crossfade` off.
 */
export function applyKeptClasses(element: ModeClassHost, wanted: readonly string[]): void {
  applyModeClasses(element, wanted);
  for (const name of wanted) {
    if (!isModeClass(name) && !element.classList.contains(name)) element.classList.add(name);
  }
}

/** The MutationObserver surface the keeper uses (the real constructor fits). */
export type ClassObserverCtor<E> = new (callback: () => void) => {
  observe(target: E, options: MutationObserverInit): void;
  disconnect(): void;
};

/**
 * Keeps the mode classes on the root across ANY rewrite of its `class`
 * attribute that React makes without rendering GraphCanvas: React Flow's
 * wrapper renders `cc(['react-flow', className, colorModeClassName])`, and
 * with the theme on System (`colorMode="system"`) its own matchMedia listener
 * re-renders that wrapper on an OS light/dark flip — as a theme picked in
 * Settings does through `colorMode` — replacing the attribute and dropping
 * every imperatively added class. `modeKey` does not change then, so the
 * layout effect never re-runs. The observer's callback is a microtask, so the
 * classes are back before the next paint (a running crossfade animation is
 * not even restarted). `current()` reads the classes wanted now: the store's
 * modes, plus `.g-crossfade` while the camera holds it (`applyKeptClasses`).
 * Returns the disconnect.
 */
export function keepModeClasses<E extends ModeClassHost>(
  element: E,
  current: () => readonly string[],
  Observer: ClassObserverCtor<NoInfer<E>>,
): () => void {
  const observer = new Observer(() => {
    applyKeptClasses(element, current());
  });
  observer.observe(element, { attributes: true, attributeFilter: ['class'] });
  return () => {
    observer.disconnect();
  };
}

const pointOf = (event: ReactMouseEvent): XY => ({ x: event.clientX, y: event.clientY });

export interface GraphCanvasProps {
  view: GraphView;
  /** The view's instant (the shared wall clock) — retrievability reads it (spec §4.2). */
  nowIso: string;
  /** Toolbar band height in screen px, for the camera's free rect. */
  topPx: number;
  /** The row under it, for the camera. */
  rowPx?: number;
  /** The effect runner's camera ref; `<CameraDriver>` publishes into it. */
  camera: RefObject<CameraApi | null>;
  /** Screen-fixed HUD (top-right of the stage). */
  hud?: ReactNode;
  /** Flow-space overlays (the mastered rings). */
  children?: ReactNode;
  /** React Flow `onError`, forwarded to the smoke hook's `errors[]` (G6). */
  onFlowError?: (code: string, message: string) => void;
  /** React Flow `onInit`, for the smoke hook (spec §5.1 / §8). */
  onInit?: OnInit<AppNode>;
  /** What covers the stage's bottom: dock.ts `coverOf`. */
  coverOf?: CoverResolver;
}

export function GraphCanvas({
  view,
  nowIso,
  topPx,
  rowPx,
  camera,
  hud,
  children,
  onFlowError,
  onInit,
  coverOf = storeCover,
}: GraphCanvasProps) {
  const dispatch = useDispatch();
  const store = useGraphStoreApi();
  const rf = useReactFlow();
  // React Flow's own colours follow the APP's theme: a forced Light / Dark
  // wins over the OS, and only "System" lets its matchMedia follow the OS
  // (the preference values are its ColorMode values).
  const colorMode = useTheme();
  const ui = useGraphUi(selectSelf);
  const stageW = useStore(selectWidth);
  const stageH = useStore(selectHeight);
  // The plan is the overview's: what is free with nothing in hand, whatever is open now.
  const free = freeRect({ w: stageW, h: stageH }, { cover: null, isDesktop: ui.isDesktop, topPx });
  const px = namePx(ui.isDesktop);
  const plan = useMapPlan(view, ui, free, px);
  const model = useGraphModel(view, ui, nowIso, plan.sides);
  const around = useMemo(
    () => ({ sides: plan.sides, lines: plan.closed, open: plan.open, px }),
    [plan.sides, plan.closed, plan.open, px],
  );

  // ── The `.react-flow` root: published to the effect runner, mode classes,
  // and the free-bottom channel on the stage around it.
  const root = useRef<HTMLDivElement | null>(null);
  /** The mode classes the store wants now — what the keeper restores. */
  const modeOn = useRef<readonly string[]>([]);
  /** The camera's reduced-motion crossfade is running (CameraDriver raises it, B8). */
  const fading = useRef(false);
  const releaseKeeper = useRef<(() => void) | null>(null);
  const onRoot = useCallback((element: HTMLDivElement | null) => {
    // The keeper lives exactly as long as the element is attached (the
    // Activity detaching the hidden graph, a remount), not as long as a
    // layout effect.
    releaseKeeper.current?.();
    releaseKeeper.current = null;
    root.current = element;
    setFlowRoot(element);
    if (element === null) return;
    applyModeClasses(element, modeOn.current);
    releaseKeeper.current = keepModeClasses(
      element,
      () => (fading.current ? [...modeOn.current, CROSSFADE_CLASS] : modeOn.current),
      MutationObserver,
    );
  }, []);

  const modeKey = modeClasses(ui).join(' ');
  useLayoutEffect(() => {
    const on = modeKey === '' ? [] : modeKey.split(' ');
    modeOn.current = on;
    const element = root.current;
    if (element !== null) applyModeClasses(element, on);
  }, [modeKey]);

  useLayoutEffect(() => {
    const stage = root.current?.closest<HTMLElement>('.g-stage');
    stage?.style.setProperty('--g-top', `${topPx}px`);
  }, [topPx]);
  const cover = coverOf(ui);
  const lift = sheetLiftPx(cover, ui.isDesktop);
  useLayoutEffect(() => {
    const stage = root.current?.closest('.g-stage');
    const pills = stage?.querySelector<HTMLElement>('.g-pills');
    pills?.style.setProperty('--g-sheet-lift', `${lift}px`);
  }, [lift]);

  const classifier = useRef<TapClassifier | null>(null);
  useEffect(() => {
    const created = createTapClassifier(TAP, CLOCK, dispatch);
    classifier.current = created;
    return () => {
      created.dispose();
      classifier.current = null;
    };
  }, [dispatch]);

  const onNodeClick = useCallback<NodeMouseHandler<AppNode>>((event, node) => {
    classifier.current?.tap({ kind: 'node', id: node.id, ...pointOf(event) });
  }, []);

  // On the overview a station is smaller than a fingertip: a tap beside one is
  // a tap on it.
  const onPaneClick = useCallback(
    (event: ReactMouseEvent) => {
      const state = store.getState();
      const point = pointOf(event);
      const at = rf.screenToFlowPosition(point);
      const id =
        state.tier === 'map' ? stationNear(at, drawnOf(view, state).at, rf.getZoom()) : null;
      classifier.current?.tap({
        ...(id === null ? { kind: 'pane' } : { kind: 'node', id }),
        ...point,
      });
    },
    [rf, store, view],
  );

  const onNodesChange = useCallback(
    (changes: NodeChange<AppNode>[]) => {
      for (const change of changes) {
        if (change.type !== 'position' || change.dragging !== true) continue;
        const position = change.position;
        if (position === undefined) continue;
        dispatch({ type: 'layout/drag', id: change.id, x: position.x, y: position.y });
      }
    },
    [dispatch],
  );

  const onNodeDragStop = useCallback<OnNodeDrag<AppNode>>(
    (_event, node) => {
      if (node.type !== 'position') return;
      dispatch({ type: 'arrange/moved', id: node.id, x: node.position.x, y: node.position.y });
    },
    [dispatch],
  );

  // C1: act only on a real gesture (`event === null` is our own spring / fly)
  // that really moved the map; its end reports `camera/settled` (§3.8). The
  // machine is gestures.ts `createGestureHandoff` (tested there).
  const handoff = useMemo(
    () =>
      createGestureHandoff({
        camera: () => camera.current,
        intent: () => store.getState().intent,
        dispatch,
      }),
    [camera, store, dispatch],
  );
  const onMoveStart = useCallback<OnMove>((e, v) => handoff.start(e, v), [handoff]);
  const onMove = useCallback<OnMove>((e, v) => handoff.move(e, v), [handoff]);
  const onMoveEnd = useCallback<OnMove>((e, v) => handoff.end(e, v), [handoff]);

  const onError = useCallback(
    (code: string, message: string) => {
      // Replacing React Flow's default handler silences its own log, and
      // error002/004/008 are exactly what the smoke run must catch (G6).
      if (import.meta.env.DEV) console.warn(`[react-flow] ${code}: ${message}`);
      onFlowError?.(code, message);
    },
    [onFlowError],
  );

  return (
    <ReactFlow<AppNode>
      ref={onRoot}
      id="g"
      aria-label="Gameplan map"
      ariaLabelConfig={ARIA_LABELS}
      nodes={model.nodes}
      edges={NO_EDGES}
      nodeTypes={nodeTypes}
      nodeOrigin={NODE_ORIGIN}
      zIndexMode="manual"
      minZoom={MIN_ZOOM}
      maxZoom={MAX_ZOOM}
      fitView={false}
      nodesDraggable={ui.isDesktop || ui.arrange}
      nodesConnectable={false}
      connectOnClick={false}
      elementsSelectable={false}
      nodesFocusable={false}
      edgesFocusable={false}
      selectNodesOnDrag={false}
      zoomOnDoubleClick={false}
      panOnScroll={false}
      zoomOnScroll
      zoomOnPinch
      panOnDrag
      onlyRenderVisibleElements
      snapToGrid
      snapGrid={SNAP_GRID}
      proOptions={PRO_OPTIONS}
      colorMode={colorMode}
      deleteKeyCode={null}
      selectionKeyCode={null}
      multiSelectionKeyCode={null}
      nodeClickDistance={8}
      paneClickDistance={8}
      nodeDragThreshold={6}
      onNodeClick={onNodeClick}
      onPaneClick={onPaneClick}
      onNodesChange={onNodesChange}
      onNodeDragStop={onNodeDragStop}
      onMoveStart={onMoveStart}
      onMove={onMove}
      onMoveEnd={onMoveEnd}
      onError={onError}
      onInit={onInit}
    >
      <TierController />
      <LinesLayer view={view} ui={ui} model={model} plan={plan} />
      <CameraDriver
        api={camera}
        view={view}
        topPx={topPx}
        rowPx={rowPx}
        coverOf={coverOf}
        around={around}
        fading={fading}
      />
      <OverlayLayer hud={hud}>{children}</OverlayLayer>
    </ReactFlow>
  );
}
