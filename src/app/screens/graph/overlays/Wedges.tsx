/**
 * Off-screen wedges + "Back to focus / step" (Phase 2 spec §3.4 / §4.3,
 * REQ-wedge-*).
 *
 * When something the learner is working with — the tour's next position, the
 * node you are on or being asked about, the focus, the preview's end, due
 * work — sits outside the camera's free rect (under the sheet, behind the
 * toolbar band, off the stage), a 28 px chip on the free rect's inset edge
 * points at it, and a tap glides there without touching the selection
 * (`wedge/go`). A "Back to focus" pill (a tour: "Back to step", aimed at the
 * you-are-here position) appears once that node has left the free rect
 * entirely.
 *
 * Split in two on purpose (REQ-wedge-3, "zero React renders per frame"):
 * - WHICH wedges exist is React: `selectWedgeTargets` on discrete state
 *   changes, one `<button hidden>` per target;
 * - WHERE they sit is imperative: a subscription on the React Flow store
 *   (`bindFrames`) turns every new `transform` into `style.transform`,
 *   `--angle` and `hidden` writes on the existing buttons — no state, no
 *   render. The dev / test / smoke render counter (`wedgesRenderCount`,
 *   mirrored on the host as `data-renders`) is how a device pass proves it.
 *
 * Why not `useOnViewportChange({ onChange })` as the spec sketches: React
 * Flow keeps ONE `onViewportChange` slot in its store and the hook overwrites
 * it without restoring it — mounting a second user would silently switch
 * off the TierController (`--zoom`, `data-tier`), the graph's only other
 * viewport watcher. The store subscription sees the same per-frame
 * `transform` (programmatic springs included) and composes.
 *
 * Wedges sit on the camera's free rect minus the row under the toolbar when
 * something stands in it (`wedgeFreeRect`: the filters and the trail, the
 * legend, the recall / quiz HUD), so a chip never lands on one; those panels
 * also paint above `.g-wedges`.
 *
 * Positions come from the model's geometry (`buildGeometry`: the drawn map
 * and its strips), never from node DOM, because `onlyRenderVisibleElements` unmounts
 * exactly the nodes a wedge exists for. At Map tier a technique is invisible,
 * so its wedge points at its position (REQ-wedge-7). Accessible names never
 * leak a hidden name: a technique masked by recall or asked by the tour is
 * "hidden", and during a quiz only the question is hinted (REQ-wedge-8/9).
 *
 * Mount inside `.g-stage`, as a sibling of the canvas (inside the React Flow
 * provider): `.g-wedges` covers the stage, which is exactly the flow's
 * screen space, so `flowToScreen` coordinates need no offset.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { useStoreApi } from '@xyflow/react';
import { ArrowRight, CircleDot, Icon, Play, RotateCw, type LucideIcon } from '../../../ui/icons';
import type { Rect, XY } from '../geometry';
import type { GraphView } from '../graphData';
import type { GraphAction, GraphUi } from '../graphStore';
import {
  backToFocusVisible,
  flowToScreen,
  selectWedgeTargets,
  stackWedges,
  wedgeGeometry,
  type WedgeKind,
  type WedgeTarget,
} from '../learn/wedges';
import { centre, freeRect, screenRect, type Cover } from '../motion/camera';
import { smokeEnabled } from '../smokeHook';
import { nameOf } from '../store/helpers';
import { buildGeometry } from '../useGraphModel';
import { askedTech } from '../askedTech';
import { nameMasked } from '../masking';
import { useDispatch, useGraphUi } from '../useGraphStore';
import '../graph-nav.css';

// ─── Pure model ──────────────────────────────────────────────────────────────

/** What the wedges read (`GraphUi` satisfies it). */
export type WedgeModelUi = Pick<
  GraphUi,
  | 'chain'
  | 'tour'
  | 'filters'
  | 'found'
  | 'focus'
  | 'pathPreview'
  | 'quiz'
  | 'recall'
  | 'tier'
  | 'layout'
  | 'stretch'
  | 'expanded'
  | 'mounted'
  | 'sheet'
  | 'quickNav'
  | 'isDesktop'
>;

export interface WedgeSpot extends WedgeTarget {
  /** The point the wedge aims at, flow coordinates. */
  centre: XY;
  /** Accessible name (never a hidden technique's name). */
  label: string;
}

export interface BackSpot {
  /** The node the pill brings back. */
  id: string;
  label: 'Back to focus' | 'Back to step';
  action: GraphAction;
  /** Its flow rect — the pill shows once the SCREEN rect leaves the free rect. */
  rect: Rect;
}

/** The chip's glyph per kind (REQ-wedge-1). */
export const WEDGE_GLYPH: Readonly<Record<WedgeKind, LucideIcon>> = {
  tour: ArrowRight,
  here: CircleDot,
  focus: CircleDot,
  preview: Play,
  due: RotateCw,
};

const noHome = (): null => null;

type Geometry = ReturnType<typeof buildGeometry>;

/** At Map tier techniques are invisible: aim at their position instead. */
function anchorOf(id: string, ui: Pick<GraphUi, 'tier'>, view: GraphView): string {
  const info = view.nodes.get(id);
  if (ui.tier === 'map' && info?.kind === 'option' && info.parent !== null) return info.parent;
  return id;
}

function anchorRect(id: string, ui: WedgeModelUi, view: GraphView, geo: Geometry): Rect | null {
  return geo.nodeRect(anchorOf(id, ui, view));
}

/** A technique whose name the canvas hides right now: the canvas's own rule (`nameMasked`). */
function nameHidden(id: string, ui: WedgeModelUi, view: GraphView): boolean {
  return nameMasked(ui, id, view);
}

/** The chip's accessible name. */
export function wedgeLabel(target: WedgeTarget, ui: WedgeModelUi, view: GraphView): string {
  const hidden = nameHidden(target.id, ui, view);
  const name = hidden ? 'hidden technique' : nameOf(view, target.id);
  switch (target.kind) {
    case 'tour':
      // Named once the step is no longer asked: shown, or under the summary.
      return ui.tour !== null && askedTech(ui) === null
        ? `Next position: ${name}`
        : 'Next position';
    case 'here':
      if (ui.quiz !== null) return `Question: ${name}`;
      if (ui.recall.pending?.id === target.id) return `Recalling: ${name}`;
      return `You are here: ${name}`;
    case 'focus':
      return `Focus: ${name}`;
    case 'preview':
      return `Route end: ${name}`;
    case 'due':
      if (view.nodes.get(target.id)?.kind === 'option') return `Due: ${name}`;
      return `${target.count} due in ${name}`;
  }
}

/** One spot per `selectWedgeTargets` target that has a place on the map. */
export function wedgeSpots(ui: WedgeModelUi, view: GraphView): WedgeSpot[] {
  const geo = buildGeometry(view, ui, noHome);
  return selectWedgeTargets(ui, view).flatMap((target): WedgeSpot[] => {
    const rect = anchorRect(target.id, ui, view, geo);
    if (rect === null) return [];
    return [{ ...target, centre: centre(rect), label: wedgeLabel(target, ui, view) }];
  });
}

/**
 * The back pill's target: the tour's you-are-here position (the step's
 * `pos`, else the tour start), else the focus node; null otherwise.
 */
export function backSpot(ui: WedgeModelUi, view: GraphView): BackSpot | null {
  const geo = buildGeometry(view, ui, noHome);
  if (ui.tour !== null && ui.chain.mode === 'playing') {
    const id = ui.chain.steps[ui.chain.index]?.pos ?? ui.chain.startId;
    if (id === null) return null;
    const rect = anchorRect(id, ui, view, geo);
    if (rect === null) return null;
    return { id, label: 'Back to step', action: { type: 'wedge/go', id }, rect };
  }
  if (ui.focus === null) return null;
  const rect = anchorRect(ui.focus.id, ui, view, geo);
  if (rect === null) return null;
  return { id: ui.focus.id, label: 'Back to focus', action: { type: 'focus/back' }, rect };
}

/** React Flow's `[tx, ty, zoom]`. */
export type FlowTransform = readonly [number, number, number];

export interface WedgePlacement {
  x: number;
  y: number;
  angleDeg: number;
}

/**
 * Screen placements (stage px) of the spots that are off the free rect,
 * stacked so no two sit closer than `WEDGE.stackPx` (REQ-wedge-5).
 */
export function placeWedges(
  spots: readonly WedgeSpot[],
  t: FlowTransform,
  free: Rect,
): Map<string, WedgePlacement> {
  const items: { id: string; x: number; y: number; angleDeg: number }[] = [];
  for (const spot of spots) {
    const g = wedgeGeometry(flowToScreen(spot.centre, t), free);
    if (g !== null) items.push({ id: spot.id, ...g });
  }
  return new Map(stackWedges(items).map(({ id, x, y, angleDeg }) => [id, { x, y, angleDeg }]));
}

/**
 * Where wedges may sit: the camera's free rect (`freeRect`, the same insets)
 * minus the row under the toolbar, as high as it stands (rowHeight.ts).
 */
export function wedgeFreeRect(
  size: { w: number; h: number },
  input: Pick<WedgeFrameInput, 'cover' | 'isDesktop' | 'topPx' | 'rowPx'>,
): Rect {
  const { cover, isDesktop, topPx, rowPx } = input;
  const free = freeRect(size, { cover, isDesktop, topPx });
  return { x: free.x, y: free.y + rowPx, w: free.w, h: Math.max(0, free.h - rowPx) };
}

/**
 * `--g-free-bottom`: how far up from the stage's bottom edge the camera's free
 * rect ends (a phone's sheet, or the card of what is in hand, never less than
 * the pills' band), so the pill floats where the camera frames its node. 0
 * before the stage has been measured.
 */
export function freeBottomPx(stageH: number, cover: Cover | null, isDesktop: boolean): number {
  if (stageH <= 0) return 0;
  return stageH - freeRect({ w: 1, h: stageH }, { cover, isDesktop, topPx: 0 }).h;
}

/** Whether the back pill shows under this transform. */
export function backShown(back: BackSpot | null, t: FlowTransform, free: Rect): boolean {
  if (back === null) return false;
  return backToFocusVisible(screenRect(back.rect, { x: t[0], y: t[1], zoom: t[2] }), free);
}

// ─── Per-frame binding (imperative, zero renders) ────────────────────────────

/** The slice of the React Flow store a frame reads. */
export interface FlowFrameState {
  transform: FlowTransform;
  width: number;
  height: number;
}

/** `useStoreApi()` fits (a test fake too). */
export interface FlowFrameSource {
  getState(): FlowFrameState;
  subscribe(listener: (state: FlowFrameState) => void): () => void;
}

/**
 * Calls `onFrame` for every store update that moved the viewport or resized
 * the stage — never for the store's other traffic (node lookups, selection).
 * Returns the unsubscribe.
 */
export function bindFrames(
  source: FlowFrameSource,
  onFrame: (state: FlowFrameState) => void,
): () => void {
  let last = source.getState();
  return source.subscribe((state) => {
    if (
      state.transform === last.transform &&
      state.width === last.width &&
      state.height === last.height
    ) {
      return;
    }
    last = state;
    onFrame(state);
  });
}

/** What a wedge element exposes to the frame writer (an `HTMLElement` fits). */
export interface WedgeElement {
  hidden: boolean;
  style: { transform: string; setProperty(name: string, value: string): void };
}

export interface WedgeFrameInput {
  spots: readonly WedgeSpot[];
  back: BackSpot | null;
  cover: Cover | null;
  isDesktop: boolean;
  topPx: number;
  /** How much the row under the toolbar takes (0 with nothing in it). */
  rowPx: number;
}

const px = (v: number): number => Math.round(v * 2) / 2;

/**
 * One frame: place every wedge (hide the ones on screen) inside
 * `wedgeFreeRect`, show or hide the back pill (its node leaving the camera's
 * free rect). Writes only what changed. An unmeasured stage hides everything.
 */
export function applyWedgeFrame(
  wedges: ReadonlyMap<string, WedgeElement>,
  back: WedgeElement | null,
  input: WedgeFrameInput,
  state: FlowFrameState,
): void {
  const measured = state.width > 0 && state.height > 0;
  const size = { w: state.width, h: state.height };
  const { cover, isDesktop, topPx } = input;
  const free = freeRect(size, { cover, isDesktop, topPx });
  const placed = measured
    ? placeWedges(input.spots, state.transform, wedgeFreeRect(size, input))
    : new Map<string, WedgePlacement>();
  for (const [id, el] of wedges) {
    const p = placed.get(id);
    if (p === undefined) {
      if (!el.hidden) el.hidden = true;
      continue;
    }
    const transform = `translate(${px(p.x)}px, ${px(p.y)}px)`;
    if (el.style.transform !== transform) el.style.transform = transform;
    el.style.setProperty('--angle', `${Math.round(p.angleDeg)}deg`);
    if (el.hidden) el.hidden = false;
  }
  if (back !== null) {
    const show = measured && backShown(input.back, state.transform, free);
    if (show) {
      back.style.setProperty('--g-free-bottom', `${freeBottomPx(size.h, cover, isDesktop)}px`);
    }
    if (back.hidden === show) back.hidden = !show;
  }
}

// ─── Dev / test / smoke render counter ───────────────────────────────────────

let renders = 0;

/** How many times `<Wedges>` has rendered (dev, unit tests and smoke builds only; 0 otherwise). */
export function wedgesRenderCount(): number {
  return renders;
}

/** Tests only. */
export function resetWedgesRenderCount(): void {
  renders = 0;
}

function countRender(): void {
  if (smokeEnabled()) renders += 1;
}

// ─── Component ───────────────────────────────────────────────────────────────

const selectChain = (s: GraphUi): GraphUi['chain'] => s.chain;
const selectTour = (s: GraphUi): GraphUi['tour'] => s.tour;
const selectFocus = (s: GraphUi): GraphUi['focus'] => s.focus;
const selectPreview = (s: GraphUi): GraphUi['pathPreview'] => s.pathPreview;
const selectQuiz = (s: GraphUi): GraphUi['quiz'] => s.quiz;
const selectRecall = (s: GraphUi): GraphUi['recall'] => s.recall;
const selectTier = (s: GraphUi): GraphUi['tier'] => s.tier;
const selectMounted = (s: GraphUi): GraphUi['mounted'] => s.mounted;
const selectLayout = (s: GraphUi): GraphUi['layout'] => s.layout;
const selectStretch = (s: GraphUi): number => s.stretch;
const selectExpanded = (s: GraphUi): GraphUi['expanded'] => s.expanded;
const selectDesktop = (s: GraphUi): boolean => s.isDesktop;
const selectSheet = (s: GraphUi): GraphUi['sheet'] => s.sheet;
const selectQuickNav = (s: GraphUi): boolean => s.quickNav;
const selectFilters = (s: GraphUi): GraphUi['filters'] => s.filters;
const selectFound = (s: GraphUi): GraphUi['found'] => s.found;

export interface WedgesProps {
  view: GraphView;
  /** Toolbar band height in stage px — the free rect's top (same as the camera's). */
  topPx: number;
  /** The row under it, as measured: the chips, recall's words or the legend (0: nothing there). */
  rowPx: number;
  /** What covers the stage's bottom: the same value the camera's free rect reads. */
  cover: Cover | null;
}

export function Wedges({ view, topPx, rowPx, cover }: WedgesProps) {
  countRender();
  const dispatch = useDispatch();
  const flowStore = useStoreApi();
  const chain = useGraphUi(selectChain);
  const tour = useGraphUi(selectTour);
  const focus = useGraphUi(selectFocus);
  const pathPreview = useGraphUi(selectPreview);
  const quiz = useGraphUi(selectQuiz);
  const recall = useGraphUi(selectRecall);
  const tier = useGraphUi(selectTier);
  const mounted = useGraphUi(selectMounted);
  const layout = useGraphUi(selectLayout);
  const stretch = useGraphUi(selectStretch);
  const expanded = useGraphUi(selectExpanded);
  const filters = useGraphUi(selectFilters);
  const found = useGraphUi(selectFound);
  const isDesktop = useGraphUi(selectDesktop);
  const sheet = useGraphUi(selectSheet);
  const quickNav = useGraphUi(selectQuickNav);

  const input = useMemo((): WedgeFrameInput => {
    const ui: WedgeModelUi = {
      chain,
      tour,
      filters,
      found,
      focus,
      pathPreview,
      quiz,
      recall,
      tier,
      mounted,
      layout,
      stretch,
      expanded,
      sheet,
      quickNav,
      isDesktop,
    };
    return {
      spots: wedgeSpots(ui, view),
      back: backSpot(ui, view),
      cover,
      isDesktop,
      topPx,
      rowPx,
    };
  }, [
    view,
    chain,
    tour,
    focus,
    pathPreview,
    quiz,
    recall,
    tier,
    mounted,
    layout,
    stretch,
    expanded,
    sheet,
    quickNav,
    cover,
    isDesktop,
    topPx,
    rowPx,
    filters,
    found,
  ]);

  const host = useRef<HTMLDivElement | null>(null);
  const wedges = useRef(new Map<string, HTMLButtonElement>());
  const back = useRef<HTMLButtonElement | null>(null);
  const latest = useRef(input);

  // A new target list (or free rect) places itself before the paint.
  useLayoutEffect(() => {
    latest.current = input;
    applyWedgeFrame(wedges.current, back.current, input, flowStore.getState());
  }, [input, flowStore]);

  // Every later frame: straight to the DOM.
  useEffect(
    () =>
      bindFrames(flowStore, (state) => {
        applyWedgeFrame(wedges.current, back.current, latest.current, state);
      }),
    [flowStore],
  );

  // The counter, readable from a browser probe (dev, unit tests and smoke builds).
  useLayoutEffect(() => {
    if (smokeEnabled() && host.current !== null) {
      host.current.dataset.renders = String(wedgesRenderCount());
    }
  });

  const register = useCallback(
    (id: string) => (element: HTMLButtonElement | null) => {
      if (element === null) wedges.current.delete(id);
      else wedges.current.set(id, element);
    },
    [],
  );

  const backSpotNow = input.back;
  return (
    <div className="g-wedges" ref={host}>
      {input.spots.map((spot) => (
        <button
          key={spot.id}
          ref={register(spot.id)}
          type="button"
          className="g-wedge"
          data-kind={spot.kind}
          data-id={spot.id}
          aria-label={spot.label}
          hidden
          onClick={() => dispatch({ type: 'wedge/go', id: spot.id })}
        >
          <span className="g-wedge-tri" aria-hidden="true" />
          <Icon icon={WEDGE_GLYPH[spot.kind]} size={16} className="g-wedge-glyph" />
          {spot.count > 1 && (
            <span className="g-wedge-count" aria-hidden="true">
              {spot.count}
            </span>
          )}
        </button>
      ))}
      {backSpotNow !== null && (
        <button
          ref={back}
          type="button"
          className="g-back"
          data-id={backSpotNow.id}
          hidden
          onClick={() => dispatch(backSpotNow.action)}
        >
          {backSpotNow.label}
        </button>
      )}
    </div>
  );
}
