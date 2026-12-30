/**
 * `GraphView × GraphUi → React Flow nodes, and the map's lines` (Phase 1 spec
 * §5.1 / §4.2, design plan §4.3 / §4.4).
 *
 * THE bakery: every visual channel — mastery fill, retrievability alpha, ring
 * width, hue, glyph, badges, the dim channel, a line's strength — is computed
 * here, once per view, and handed to the components as plain `data`. Node
 * components never compute an encoding and never subscribe to the viewport
 * (the tier is CSS, spec §4.1), so a pan costs zero React work and an SRS-only
 * refresh re-bakes `data` without disturbing node identity.
 *
 * Identity is load-bearing: React Flow's `adoptUserNodes` skips a node whose
 * object is referentially equal to the previous one (facts-reactflow §7.9), so
 * `ModelCache` hands back the PREVIOUS object whenever nothing inside it
 * changed. Without it every keystroke in the search pill would re-process
 * every node. The lines are kept the same way for lines/LinesLayer.tsx.
 *
 * WHERE things are is not decided here: stations are where the drawn map has
 * them (layout/drawn.ts), stops where their strip has them (layout/strip.ts),
 * and a line only says which one it is and how it looks; its route is the
 * plan's (lines/useMapPlan.ts).
 *
 * Geometry lives here too (`buildGeometry`) because the camera must resolve a
 * goal against the state of the commit being dispatched: the effect runner
 * calls `camera.run()` synchronously inside `dispatch`, BEFORE `notify`, so
 * the React Flow store still holds the OLD nodes and asking it where a
 * just-opened strip sits would miss it entirely.
 *
 * Pure except for the thin `useGraphModel` wrapper (no DOM, no React Flow
 * runtime): tests/graph-model.test.ts drives `buildModel` on the real seed.
 *
 * Phase 2 (spec §3.0): the mode flags — recall masks, the tour's ghost /
 * alternatives / you-are-here / drawn route, the quiz's question / pick /
 * answer, focus rings, the path preview, the Detail-tier trigger label — and
 * the ONE dim ladder (`learn/dim.ts` `dimLevel`: filter, focus, tour route,
 * quiz; the lowest proposal wins) are baked here too, so a mode change is a
 * data change on what it touches and nothing else. The model reads the narrow
 * `ModelUi` below, never the chrome (menu, quick-nav, lens, trail, pacing,
 * grades), so those leave every node and line object untouched.
 */
import { useDeferredValue, useMemo, useState } from 'react';
import { retrievability } from '../../../shared/srs';
import type { CategoryTone } from '../../ui/category';
import type { Rect, XY } from './geometry';
import {
  duePulseIds,
  masteryLevel,
  nodeAlpha,
  positionAggregate,
  ringWidth,
  typeGlyph,
  typeHue,
} from './encoding';
import { positionLabels, type GraphNodeInfo, type GraphView, type NodeSrsInfo } from './graphData';
import { chainHighlight, conceptMatchIds, type ChainStep } from './graphLogic';
import {
  selectDimIds,
  type GraphUi,
  type PathPreview,
  type QuizUi,
  type RecallUi,
  type TourUi,
} from './graphStore';
import { POSITION_FLAGS_IDLE, SIZES, TECHNIQUE_FLAGS_IDLE, Z, type AppNode } from './flowTypes';
import { drawnOf } from './layout/drawn';
import { destinationOf, stripOf } from './layout/strip';
import { linksOf, stripLinksOf, wayIdOf } from './lines/links';
import { nameBox, nameSize, type Place } from './lines/names';
import { DIM, dimLevel, type DimCtx, type DimKind } from './learn/dim';
import { previewEdges, selectFocusSet } from './learn/focus';
import type { QuizQuestion } from './learn/quiz';
import { drawnEdges, stepShown, tourAlternatives } from './learn/tour';
import type { GoalGeometry } from './motion/camera';
import { positionOf } from './store/helpers';
import { askedTech } from './askedTech';

/**
 * The slice of `GraphUi` the model reads (everything else is chrome). The
 * Phase 2 modes are narrowed to the fields a flag depends on, so a pacing
 * tick, a calibration count or a quiz result never rebuilds the model; a full
 * `GraphUi` still satisfies it.
 */
export type ModelUi = Pick<
  GraphUi,
  | 'layout'
  | 'stretch'
  | 'drag'
  | 'expanded'
  | 'mounted'
  | 'selected'
  | 'filters'
  | 'found'
  | 'chain'
  | 'arrange'
  | 'isDesktop'
  | 'tier'
  | 'focus'
  | 'pathPreview'
> & {
  recall: Pick<RecallUi, 'on' | 'revealed'>;
  quiz: Pick<QuizUi, 'questions' | 'index' | 'picked'> | null;
  tour: Pick<TourUi, 'phase' | 'shownTo' | 'summary'> | null;
};

/** One line as it looks now; where it runs is the plan's business (lines/useMapPlan.ts). */
export interface LineState {
  id: string;
  /** From station `a` to station `b`. */
  a: string;
  b: string;
  tone: CategoryTone;
  /** It leaves an open strip rather than the station itself. */
  open: boolean;
  /** How much of its colour it keeps: 1, or less when dimmed or beside a selection. */
  level: number;
  /** A quiz asks where it goes. */
  hidden: boolean;
}

/** The lines inside an open strip. */
export interface StripState {
  id: string;
  /** How much of its colour each track keeps. */
  levels: readonly number[];
  /** The technique in hand, selected or in focus, when it is one of its stops. */
  mark: string | null;
}

/**
 * A step shown on the map: a rehearsal's route, a path preview, a quiz's
 * answer. `id` is the edge it draws (`pe_` into the technique, `le_` out of it
 * to where it leads), and the key of how much of it is drawn
 * (motion/pathDraw.ts).
 */
export interface RouteState {
  id: string;
  part: 'in' | 'out';
  position: string;
  technique: string;
  /** Shown whole, not drawn step by step. */
  preview: boolean;
  /** The quiz's answer: drawn once, nothing runs along it. */
  answer: boolean;
}

export interface GraphModel {
  nodes: AppNode[];
  lines: readonly LineState[];
  strips: readonly StripState[];
  routes: readonly RouteState[];
}

/** What is left of a line's colour beside a selected position's own lines. */
export const FAINT = 0.24;

// ─── Per-view memos (keyed by view identity) ─────────────────────────────────

const structureKeys = new WeakMap<GraphView, string>();
const positionSets = new WeakMap<GraphView, ReadonlySet<string>>();
const pulseSets = new WeakMap<GraphView, ReadonlySet<string>>();

/**
 * Cheap change key for `structure/reconcile` (G11): positions, element count
 * and node ids. SRS-only emissions leave it untouched — they change `srs`
 * data and `nowIso`, not the shape of the graph — so the screen re-bakes the
 * encodings without tearing down expansion, selection or the layout.
 */
export function structureKey(view: GraphView): string {
  const cached = structureKeys.get(view);
  if (cached !== undefined) return cached;
  const key = `${view.positionIds.join('|')}#${view.elements.length}#${[...view.nodes.keys()].join('|')}`;
  structureKeys.set(view, key);
  return key;
}

/**
 * Change key for `concepts/reconcile`: the concepts the view knows, which
 * `structureKey` leaves out (a concept is no node). Adversarial review round
 * 14: a sync that only added or dropped a concept reached neither the
 * filter's prune nor a parked concept's landing.
 */
export function conceptsKey(view: GraphView): string {
  return view.concepts
    .map((c) => c.id)
    .sort()
    .join('|');
}

/** Every position id on the map, implicit `leads_to` targets included. */
function positionIdSet(view: GraphView): ReadonlySet<string> {
  const cached = positionSets.get(view);
  if (cached !== undefined) return cached;
  const set: ReadonlySet<string> = new Set(view.positionIds);
  positionSets.set(view, set);
  return set;
}

function pulseIds(view: GraphView): ReadonlySet<string> {
  const cached = pulseSets.get(view);
  if (cached !== undefined) return cached;
  const set: ReadonlySet<string> = duePulseIds(view.nodes);
  pulseSets.set(view, set);
  return set;
}

const NO_IDS: ReadonlySet<string> = new Set();

// ─── Mode flags (Phase 2 spec §3.0) ──────────────────────────────────────────

/** What the Phase 2 modes contribute to one bake, computed once per `buildModel`. */
interface ModeFlags {
  /**
   * The one dim ladder's inputs. `filter` is filled just in time: the model
   * adds an id when it bakes that id's Phase 1 `dimmed` flag, and
   * `dimLevel` only ever asks about the id it is handed.
   */
  dim: DimCtx & { filter: Set<string> | null };
  /** Played route (`chain.mode === 'playing'`) ∪ path preview: the `chain` flag. */
  chainEdges: ReadonlySet<string>;
  previewEdges: ReadonlySet<string>;
  /** Edges shown drawn: revealed tour steps, the preview, the quiz answer after its pick. */
  drawn: ReadonlySet<string>;
  /** A tour is on: undrawn route edges are hidden. */
  touring: boolean;
  /** The tour's current step, and whether it is still being asked. */
  step: ChainStep | null;
  asking: boolean;
  /**
   * Techniques of the steps the tour shows — by `drawnEdges`' rule
   * (`stepShown`: up to the pass's high-water mark, Prev included), so a name
   * and its route edges show together. Recall never masks them: the tour
   * masks its own step while asking and unmasks it on reveal (REQ-tour-4).
   */
  tourShown: ReadonlySet<string>;
  alts: ReadonlySet<string>;
  question: QuizQuestion | null;
  picked: string | null;
  /** `le_<q.tech>__<q.answer>`. */
  answerEdge: string | null;
  focusId: string | null;
}

/** Nodes a path preview lights: both ends and every node on its route. */
function previewNodeIds(p: PathPreview, view: GraphView): string[] {
  const ids = [p.from, p.to];
  if (p.steps.length > 0) {
    ids.push(...chainHighlight(positionOf(p.reverse ? p.to : p.from, view), p.steps).nodeIds);
  }
  return ids;
}

function modeFlags(view: GraphView, ui: ModelUi, filtering: boolean): ModeFlags {
  const chain = ui.chain;
  const startId = chain.mode === 'playing' ? chain.startId : null;
  const route = startId === null ? null : chainHighlight(startId, chain.steps);
  const tour = startId === null ? null : ui.tour;

  const path = ui.pathPreview;
  const previewEdgeIds = path === null ? [] : previewEdges(path, view);
  const preview: ReadonlySet<string> = new Set(previewEdgeIds);

  const step = tour === null ? null : (chain.steps[chain.index] ?? null);
  const alts: ReadonlySet<string> = step === null ? NO_IDS : new Set(tourAlternatives(view, step));

  const quiz = ui.quiz;
  const question = quiz === null ? null : (quiz.questions[quiz.index] ?? null);
  const picked = quiz === null ? null : quiz.picked;
  const answerEdge = question === null ? null : `le_${question.tech}__${question.answer}`;

  const drawn = new Set<string>(previewEdgeIds);
  const tourShown = new Set<string>();
  if (tour !== null && startId !== null) {
    for (const id of drawnEdges(chain.steps, tour.shownTo)) drawn.add(id);
    chain.steps.forEach((routeStep, i) => {
      if (stepShown(i, tour.shownTo)) tourShown.add(routeStep.tech);
    });
  }
  // §3.0's formula covers the tour and the preview; the quiz's `drawPath in`
  // after the pick needs the answer edge flagged too, or it draws nothing.
  if (answerEdge !== null && picked !== null) drawn.add(answerEdge);

  const routeEdges: ReadonlySet<string> = new Set(route?.edgeIds ?? []);
  const chainEdges: ReadonlySet<string> =
    preview.size === 0 ? routeEdges : new Set([...routeEdges, ...preview]);

  return {
    dim: {
      filter: filtering ? new Set<string>() : null,
      // Picking where a path leads: any station may be it, so none is dimmed.
      // The path found is alone: the other ways around its start would hide it.
      focus:
        path !== null
          ? { nodes: new Set(previewNodeIds(path, view)), edges: preview }
          : ui.focus?.pathTo === true
            ? null
            : selectFocusSet(ui, view),
      route:
        tour === null || route === null
          ? null
          : { nodes: new Set(route.nodeIds), edges: routeEdges, alts },
      quiz: question === null ? null : { tech: question.tech },
    },
    chainEdges,
    previewEdges: preview,
    drawn,
    touring: tour !== null,
    step,
    asking: askedTech({ tour, chain }) !== null,
    tourShown,
    alts,
    question,
    picked,
    answerEdge,
    focusId: ui.focus?.id ?? null,
  };
}

/** The Phase 2 root classes on `.react-flow` (§3.0): graph.css keys the modes on them. */
export const MODE_CLASSES = [
  'is-recall',
  'is-lens',
  'is-focus-mode',
  'is-tour',
  'is-quiz',
  'is-preview',
] as const;
export type ModeClass = (typeof MODE_CLASSES)[number];

/**
 * The root classes that are on, in `MODE_CLASSES` order. `.is-tour` ⇔ a tour
 * runs and `.is-preview` ⇔ a path preview is up — together "a route is on
 * screen", which the accent ownership rule (owner decision O5) keys on.
 */
export function modeClasses(
  ui: Pick<GraphUi, 'lens' | 'focus' | 'pathPreview'> & {
    recall: Pick<RecallUi, 'on'>;
    tour: object | null;
    quiz: object | null;
  },
): ModeClass[] {
  const on: Record<ModeClass, boolean> = {
    'is-recall': ui.recall.on,
    'is-lens': ui.lens,
    'is-focus-mode': ui.focus !== null,
    'is-tour': ui.tour !== null,
    'is-quiz': ui.quiz !== null,
    'is-preview': ui.pathPreview !== null,
  };
  return MODE_CLASSES.filter((name) => on[name]);
}

// ─── Identity cache ──────────────────────────────────────────────────────────

export interface ModelCache {
  nodes: Map<string, AppNode>;
  lines: readonly LineState[];
  strips: readonly StripState[];
  routes: readonly RouteState[];
}

export function createModelCache(): ModelCache {
  return { nodes: new Map(), lines: [], strips: [], routes: [] };
}

function shallowEqual(a: object, b: object): boolean {
  const keys = Object.keys(a) as (keyof typeof a)[];
  if (keys.length !== Object.keys(b).length) return false;
  for (const key of keys) if (a[key] !== b[key]) return false;
  return true;
}

function sameNode(prev: AppNode, next: AppNode): boolean {
  return (
    prev.type === next.type &&
    prev.parentId === next.parentId &&
    prev.position.x === next.position.x &&
    prev.position.y === next.position.y &&
    prev.draggable === next.draggable &&
    prev.zIndex === next.zIndex &&
    prev.width === next.width &&
    prev.height === next.height &&
    shallowEqual(prev.data, next.data)
  );
}

function keepNode(cache: ModelCache | null, node: AppNode): AppNode {
  if (cache === null) return node;
  const prev = cache.nodes.get(node.id);
  if (prev !== undefined && sameNode(prev, node)) return prev;
  cache.nodes.set(node.id, node);
  return node;
}

const sameStrip = (a: StripState, b: StripState): boolean =>
  a.id === b.id &&
  a.mark === b.mark &&
  a.levels.length === b.levels.length &&
  a.levels.every((level, i) => level === b.levels[i]);

/** The previous list when every item of the new one equals its own (items are kept one by one too). */
function keepList<T extends object>(
  prev: readonly T[],
  next: readonly T[],
  same: (a: T, b: T) => boolean = shallowEqual,
): readonly T[] {
  const kept = next.map((item, i) => {
    const before = prev[i];
    return before !== undefined && same(before, item) ? before : item;
  });
  return kept.length === prev.length && kept.every((item, i) => item === prev[i]) ? prev : kept;
}

// ─── Map-tier mount cap (plan §5.3 as amended by §9 #3 / Phase 1 C8) ─────────

/**
 * The most technique nodes the model keeps MOUNTED (CSS-hidden and inert) at
 * Map tier, where a strip shows as small stops drawn with its lines. Up to it,
 * a Map → Region flip is a 150 ms CSS crossfade. Past it — many positions
 * open, e.g. Expand all on a large library — the techniques are not emitted at
 * Map at all (plan §5.3 "technique nodes unmounted at Map tier"), trading that
 * crossfade for not carrying hundreds of invisible rows through every frame.
 */
export const MAP_MOUNT_MAX = 80;

/** Technique nodes the mounted clusters would emit (the count `MAP_MOUNT_MAX` caps). */
export function mountedTechniqueCount(view: GraphView, mounted: ReadonlySet<string>): number {
  let total = 0;
  for (const id of mounted) total += view.nodes.get(id)?.children.length ?? 0;
  return total;
}

// ─── Encoding helpers ────────────────────────────────────────────────────────

/** `retrievability` over the graph's projection of an SM-2 row. */
function retrievabilityOf(srs: NodeSrsInfo | null, nowIso: string): number {
  if (srs === null) return 1;
  return retrievability(
    {
      last_review: srs.lastReview,
      interval_days: srs.intervalDays,
      repetitions: srs.repetitions,
    },
    nowIso,
  );
}

/** A technique's trigger for its "When …" line at Detail tier, or null. */
function triggerOf(node: GraphNodeInfo | undefined): string | null {
  const text = node?.trigger?.trim() ?? '';
  return text === '' ? null : text;
}

/** Trigger / cue: the disc's accessible description (the pointer gets the hover card). */
function descriptionOf(node: GraphNodeInfo): string | null {
  const parts = [node.trigger, node.cue].filter((s): s is string => s !== null && s !== '');
  return parts.length === 0 ? null : parts.join(' — ');
}

function childSrs(view: GraphView, ids: readonly string[]): NodeSrsInfo[] {
  const out: NodeSrsInfo[] = [];
  for (const id of ids) {
    const srs = view.nodes.get(id)?.srs;
    if (srs !== undefined && srs !== null) out.push(srs);
  }
  return out;
}

/**
 * The position whose lines keep their strength while the others step back: the
 * selected position, or the one the selected technique is in.
 */
function focusPositionOf(view: GraphView, selected: string | null): string | null {
  if (selected === null) return null;
  const info = view.nodes.get(selected);
  if (info === undefined) return selected;
  return info.kind === 'position' ? info.id : info.parent;
}

// ─── buildModel ──────────────────────────────────────────────────────────────

/** How far a technique slides down its track as its strip opens, flow px. */
const DROP_PX = 48;

/**
 * The React Flow nodes and the lines for a view + ui slice.
 *
 * - positions come from `view.positionIds` (implicit `leads_to` targets
 *   included) where the DRAWN map has them — `nodeOrigin=[0.5,0.5]`, so that
 *   point IS the node position (G9) — or under the finger that drags one;
 * - techniques are React Flow CHILD nodes of their position (`parentId` + their
 *   strip row in parent space), so dragging a station takes its strip along;
 * - a technique's node is its whole ROW, name included: the tap target, and
 *   what React Flow keeps while any of it is on screen;
 * - the dim channel is the ONE filter output (`composedMatchIds`): a position
 *   stays lit while it holds a match, so a filtered cluster reads as a
 *   container rather than vanishing, while its non-matching children dim;
 * - node ORDER is the DOM order, hence the Tab order: each mounted cluster's
 *   techniques follow their own position in the strip's reading order (React
 *   Flow only needs a parent before its children), so Tab from an open station
 *   reaches its techniques next instead of walking every other station first.
 *   Paint order is `zIndex` (zIndexMode is manual), not the array.
 *
 * A line keeps as much of its colour as the least dimmed of its techniques. A
 * rehearsal's next step is the exception: its line looks like any line off the
 * route until it is revealed, or the map would give the answer away.
 */
export function buildModel(
  view: GraphView,
  ui: ModelUi,
  nowIso: string,
  cache: ModelCache | null = null,
  sides: ReadonlyMap<string, Place> = NO_SIDES,
): GraphModel {
  const dimIds = selectDimIds(ui, view);
  const lit = (id: string): boolean => dimIds === null || dimIds.has(id);
  const pulse = pulseIds(view);
  const labels = positionLabels(view);
  const drawn = drawnOf(view, ui);
  const mode = modeFlags(view, ui, dimIds !== null);
  const focusPosition = focusPositionOf(view, ui.selected);
  const positionsDraggable = ui.isDesktop || ui.arrange;

  /** A position dims only when neither it nor any child matches. */
  const positionDim = new Map<string, boolean>();
  const posDimmed = (id: string): boolean => {
    const cached = positionDim.get(id);
    if (cached !== undefined) return cached;
    const children = view.nodes.get(id)?.children ?? [];
    const dimmed = dimIds !== null && !lit(id) && !children.some((child) => lit(child));
    positionDim.set(id, dimmed);
    return dimmed;
  };

  /**
   * The one dim ladder's level for an element whose Phase 1 filter flag is
   * `dimmed` (spec §3.0 / §4.9): the flag joins the filter set just before
   * `dimLevel` reads it.
   */
  const dimOf = (id: string, kind: DimKind, dimmed: boolean): number | null => {
    if (dimmed) mode.dim.filter?.add(id);
    return dimLevel(id, kind, mode.dim);
  };

  const nodes: AppNode[] = [];
  const nodeIds = new Set<string>();
  const strips: StripState[] = [];
  const routes: RouteState[] = [];

  const question = mode.question;
  const correct = question !== null && mode.picked === question.answer;
  const step = mode.step;
  /**
   * The quiz's question position while unanswered: where its techniques lead
   * is the question, so its lines and every "→ destination" of its strip wait
   * for the pick (plan §2 P1 "ask before you show", §4.6).
   */
  const askedFrom = question !== null && mode.picked === null ? question.pos : null;
  /**
   * Concept overlay ring (plan §4.6, REQ-concept-2): the techniques tagged
   * with ANY selected concept (the filter's own union), null with no concept
   * filter. The dim ladder is unchanged; the ring rides on top of it.
   */
  const conceptIds = ui.filters.conceptIds;
  const tagged = conceptIds.length === 0 ? null : conceptMatchIds(conceptIds, view.concepts);
  /** A technique whose name is hidden: not revealed yet in recall, or the tour's question. */
  const hidesName = (id: string): boolean =>
    (ui.recall.on && !ui.recall.revealed.has(id) && !mode.tourShown.has(id)) ||
    (step !== null && mode.asking && step.tech === id);
  /** Map tier over the mount cap: no technique node (their stops are drawn with the lines). */
  const namesOff = ui.tier === 'map' && mountedTechniqueCount(view, ui.mounted) > MAP_MOUNT_MAX;

  /** The edge a technique stands on in its strip, and the one to where it leads. */
  const edgeLevel = (edgeId: string, technique: string): number => {
    if (mode.touring && mode.chainEdges.has(edgeId) && !mode.drawn.has(edgeId)) return DIM.edge;
    return dimOf(edgeId, 'edge', dimIds !== null && !lit(technique)) ?? 1;
  };
  const showRoute = (
    id: string,
    part: RouteState['part'],
    position: string,
    tech: string,
  ): void => {
    if (!mode.chainEdges.has(id) && !mode.drawn.has(id)) return;
    if (id === mode.answerEdge && mode.picked === null) return;
    routes.push({
      id,
      part,
      position,
      technique: tech,
      preview: mode.previewEdges.has(id),
      answer: !mode.chainEdges.has(id),
    });
  };

  // A selection brings its own lines forward; a mode or a filter that dims says what counts.
  const asked = mode.touring || question !== null || ui.pathPreview !== null || ui.focus !== null;
  const moded = asked || dimIds !== null;
  // A name recall still hides does not show where it goes either.
  const chosen = hidesName(ui.selected ?? '') ? undefined : view.nodes.get(ui.selected ?? '');
  const selectedTech = chosen?.kind === 'option' ? chosen : null;
  const leadsTo = selectedTech === null || asked ? null : destinationOf(view, selectedTech);
  // Pointed at: where the selected technique leads, or the start picked for a chain.
  const goal = ui.chain.mode === 'pickEnd' ? ui.chain.startId : leadsTo;
  /** How much of its colour a line from `from` keeps: beside a selection's own, the others recede. */
  const strength = (from: string, techniques: readonly string[], level: number): number =>
    moded ||
    focusPosition === null ||
    (from === focusPosition && (selectedTech === null || techniques.includes(selectedTech.id)))
      ? level
      : Math.min(level, FAINT);

  for (const positionId of view.positionIds) {
    const at = ui.drag?.id === positionId ? ui.drag : drawn.at.get(positionId);
    if (at === undefined) continue;
    const info = view.nodes.get(positionId);
    const positionLabel = labels.get(positionId) ?? info?.name ?? positionId;
    const children = info?.children ?? [];
    const { meanLevel, dueCount } = positionAggregate(childSrs(view, children));
    const dimmed = posDimmed(positionId);
    nodeIds.add(positionId);
    nodes.push(
      keepNode(cache, {
        id: positionId,
        type: 'position',
        position: { x: at.x, y: at.y },
        width: SIZES.position.w,
        height: SIZES.position.h,
        draggable: positionsDraggable,
        zIndex: Z.position,
        data: {
          label: positionLabel,
          childCount: children.length,
          meanLevel,
          dueCount,
          expanded: ui.expanded.has(positionId),
          selected: ui.selected === positionId,
          goal: goal === positionId,
          dimmed,
          implicit: info === undefined,
          side: sides.get(positionId) ?? 'b',
          ...POSITION_FLAGS_IDLE,
          here: positionId === (step?.pos ?? question?.pos),
          focus: mode.focusId === positionId,
          answer:
            question !== null && mode.picked !== null && !correct && question.answer === positionId,
          pick: mode.picked === positionId ? (correct ? 'ok' : 'bad') : null,
          dim: dimOf(positionId, 'position', dimmed),
        },
      }),
    );
    for (const childId of children) {
      const to = view.nodes.get(childId)?.children[0];
      showRoute(`pe_${positionId}__${childId}`, 'in', positionId, childId);
      if (to !== undefined) showRoute(`le_${childId}__${to}`, 'out', positionId, childId);
    }

    if (!ui.mounted.has(positionId)) continue;
    const strip = stripOf(view, positionId);
    strips.push({
      id: positionId,
      mark: [ui.selected, mode.focusId].find((id) => id !== null && strip.stops.has(id)) ?? null,
      levels: strip.tracks.map(({ stops }) =>
        strength(
          positionId,
          stops,
          Math.max(...stops.map((id) => edgeLevel(`pe_${positionId}__${id}`, id))),
        ),
      ),
    });
    if (namesOff) continue;
    for (const childId of strip.order) {
      const stop = strip.stops.get(childId);
      const child = view.nodes.get(childId);
      if (stop === undefined || child === undefined) continue;
      const childDimmed = dimIds !== null && !lit(childId);
      const level = masteryLevel(child.srs);
      const asked = step !== null && mode.asking && step.tech === childId;
      const masked = hidesName(childId);
      const to = destinationOf(view, child);
      nodeIds.add(childId);
      nodes.push(
        keepNode(cache, {
          id: childId,
          type: 'technique',
          parentId: positionId,
          position: {
            x: SIZES.position.w / 2 + stop.row.x + stop.row.w / 2,
            y: SIZES.position.h / 2 + stop.row.y + stop.row.h / 2,
          },
          width: stop.row.w,
          height: stop.row.h,
          draggable: false,
          zIndex: Z.technique,
          data: {
            label: child.name,
            type: child.type,
            hue: typeHue(child.type),
            glyph: typeGlyph(child.type),
            level,
            alpha: nodeAlpha(retrievabilityOf(child.srs, nowIso), level, childDimmed),
            ring: ringWidth(child.srs?.easeFactor ?? 2.5),
            due: child.srs?.dueToday ?? false,
            pulse: pulse.has(childId),
            aGame: child.priority === 1,
            gi: child.giOnly,
            video: child.hasVideo,
            selected: ui.selected === childId,
            dimmed: childDimmed,
            clusterId: positionId,
            index: stop.index,
            side: stop.side,
            drop: Math.min(DROP_PX, stop.y),
            to: to === null ? null : (labels.get(to) ?? to),
            toHidden: askedFrom === positionId,
            when:
              ui.tier === 'detail' && ui.selected === childId && !asked ? triggerOf(child) : null,
            // Masked (recall, the tour's ask step): the cue is part of the
            // question, so assistive tech gets it only once the disc shows.
            description: masked ? null : descriptionOf(child),
            positionLabel,
            ...TECHNIQUE_FLAGS_IDLE,
            masked,
            ghost: asked,
            alt: mode.alts.has(childId),
            question: question !== null && question.tech === childId,
            focus: mode.focusId === childId,
            // A tagged technique the rest of the filter (search ∩ type) dims
            // gets no ring: the ring marks what the filter lights.
            concept: tagged !== null && tagged.has(childId) && !childDimmed,
            dim: dimOf(childId, 'technique', childDimmed),
          },
        }),
      );
    }
  }

  const lines: LineState[] = [];
  for (const link of [
    ...linksOf(view).filter((l) => !ui.expanded.has(l.a)),
    ...[...ui.expanded].flatMap((id) => stripLinksOf(view, id)),
  ]) {
    const { id, a, b, tone, techniques } = link;
    const level = Math.max(...techniques.map((t) => edgeLevel(`le_${t}__${b}`, t)));
    lines.push({
      id,
      a,
      b,
      tone,
      open: link.track !== null,
      level: strength(a, techniques, level),
      hidden: a === askedFrom,
    });
  }

  if (cache === null) return { nodes, lines, strips, routes };
  for (const id of [...cache.nodes.keys()]) if (!nodeIds.has(id)) cache.nodes.delete(id);
  cache.lines = keepList(cache.lines, lines);
  cache.strips = keepList(cache.strips, strips, sameStrip);
  cache.routes = keepList(cache.routes, routes);
  return { nodes, lines: cache.lines, strips: cache.strips, routes: cache.routes };
}

const NO_SIDES: ReadonlyMap<string, Place> = new Map();

// ─── Camera geometry ─────────────────────────────────────────────────────────

/** What the plan of the map (lines/useMapPlan.ts) puts around the stations. */
export interface AroundStations {
  /** The side each name is on, on the overview; a station without one shows none yet. */
  sides: ReadonlyMap<string, Place>;
  /** The names' size, screen px. */
  px: number;
  /** The closed map's lines: some run around its outermost stations. */
  lines: ReadonlyMap<string, readonly XY[]>;
  /** The lines that leave the open strips. */
  open: ReadonlyMap<string, readonly XY[]>;
}

const NO_LINES: ReadonlyMap<string, readonly XY[]> = new Map();
const NOTHING_AROUND: AroundStations = { sides: NO_SIDES, px: 0, lines: NO_LINES, open: NO_LINES };

/**
 * `GoalGeometry` over the reducer's own state (spec §6). Built fresh per
 * `camera.run()` — it is cheap (the drawn map and the strips are kept,
 * layout/drawn.ts) and it must describe the commit being dispatched, not the
 * last painted frame.
 */
export function buildGeometry(
  view: GraphView,
  ui: Pick<GraphUi, 'layout' | 'stretch' | 'expanded' | 'mounted' | 'tier'>,
  homeId: () => string | null,
  around: AroundStations = NOTHING_AROUND,
): GoalGeometry {
  const positions = positionIdSet(view);
  const { at } = drawnOf(view, ui);

  const kindOf = (id: string): 'position' | 'technique' | null => {
    const info = view.nodes.get(id);
    if (info !== undefined) return info.kind === 'position' ? 'position' : 'technique';
    return positions.has(id) ? 'position' : null;
  };

  const stationRect = (centre: { x: number; y: number }): Rect => ({
    x: centre.x - SIZES.position.w / 2,
    y: centre.y - SIZES.position.h / 2,
    w: SIZES.position.w,
    h: SIZES.position.h,
  });

  const nodeRect = (id: string): Rect | null => {
    const centre = at.get(id);
    if (centre !== undefined) return stationRect(centre);
    const parent = view.nodes.get(id)?.parent ?? null;
    const from = parent === null ? undefined : at.get(parent);
    const row = parent === null ? undefined : stripOf(view, parent).stops.get(id)?.row;
    if (from === undefined || row === undefined) return null;
    return { x: from.x + row.x, y: from.y + row.y, w: row.w, h: row.h };
  };

  /** The station, and its strip while it is open: its words to both sides, and its whole height. */
  const clusterRect = (id: string, far = false): Rect | null => {
    const centre = at.get(id);
    if (centre === undefined) return nodeRect(id);
    const station = stationRect(centre);
    const strip = ui.mounted.has(id) ? stripOf(view, id) : null;
    if (strip === null || strip.bottom === 0) return station;
    const reach = far ? { l: strip.core, r: strip.core } : strip.reach;
    const l = Math.max(reach.l, SIZES.position.w / 2);
    const r = Math.max(reach.r, SIZES.position.w / 2);
    return { x: centre.x - l, y: station.y, w: l + r, h: centre.y + strip.bottom - station.y };
  };

  const allRect = (far = false): Rect | null => {
    const rects = view.positionIds.flatMap((id) => clusterRect(id, far) ?? []);
    if (rects.length === 0) return null;
    if (ui.expanded.size === 0) {
      for (const { x, y } of [...around.lines.values()].flat()) rects.push({ x, y, w: 0, h: 0 });
    }
    const x = Math.min(...rects.map((r) => r.x));
    const y = Math.min(...rects.map((r) => r.y));
    const w = Math.max(...rects.map((r) => r.x + r.w)) - x;
    const h = Math.max(...rects.map((r) => r.y + r.h)) - y;
    return { x, y, w, h };
  };

  const stripRect = (id: string): Rect | null => clusterRect(view.nodes.get(id)?.parent ?? id);

  const nameRect = (id: string, zoom: number): Rect | null => {
    const centre = at.get(id);
    const side = around.sides.get(id);
    if (centre === undefined || side === undefined) return null;
    return nameBox(centre, nameSize(positionLabels(view).get(id) ?? id, around.px), side, zoom);
  };

  return {
    tier: ui.tier,
    positionIds: view.positionIds,
    kindOf,
    nodeRect,
    clusterRect,
    stripRect,
    nameRect,
    wayOf: (id) => around.open.get(wayIdOf(view, id) ?? '') ?? [],
    allRect,
    homeId,
  };
}

// ─── Hook ────────────────────────────────────────────────────────────────────

/**
 * `buildModel` with the identity cache kept across renders and what the search
 * found DEFERRED (spec §7): a keystroke re-renders the toolbar immediately and
 * the dim channel is re-baked at React's leisure, so typing never blocks on
 * the whole node set.
 */
export function useGraphModel(
  view: GraphView,
  ui: ModelUi,
  nowIso: string,
  sides: ReadonlyMap<string, Place>,
): GraphModel {
  const [cache] = useState(createModelCache);
  const found = useDeferredValue(ui.found);
  const { layout, stretch, drag, expanded, mounted, selected, chain } = ui;
  // The words being typed are the field's: the map waits for what they find.
  const { conceptIds, type } = ui.filters;
  const { arrange, isDesktop, tier, focus, pathPreview } = ui;
  // The Phase 2 modes by the fields a flag reads: a pacing tick, a mark or a
  // grade result replaces `tour` / `quiz` / `recall` without a rebuild.
  const recallOn = ui.recall.on;
  const revealed = ui.recall.revealed;
  const questions = ui.quiz?.questions ?? null;
  const quizIndex = ui.quiz?.index ?? 0;
  const picked = ui.quiz?.picked ?? null;
  const tourPhase = ui.tour?.phase ?? null;
  const tourShownTo = ui.tour?.shownTo ?? -1;
  const tourSummary = ui.tour?.summary ?? false;
  return useMemo(
    () =>
      buildModel(
        view,
        {
          layout,
          stretch,
          drag,
          expanded,
          mounted,
          selected,
          filters: { search: '', conceptIds, type },
          found,
          chain,
          arrange,
          isDesktop,
          tier,
          focus,
          pathPreview,
          recall: { on: recallOn, revealed },
          quiz: questions === null ? null : { questions, index: quizIndex, picked },
          tour:
            tourPhase === null
              ? null
              : { phase: tourPhase, shownTo: tourShownTo, summary: tourSummary },
        },
        nowIso,
        cache,
        sides,
      ),
    [
      view,
      layout,
      stretch,
      drag,
      expanded,
      mounted,
      selected,
      conceptIds,
      type,
      found,
      chain,
      arrange,
      isDesktop,
      tier,
      focus,
      pathPreview,
      recallOn,
      revealed,
      questions,
      quizIndex,
      picked,
      tourPhase,
      tourShownTo,
      tourSummary,
      nowIso,
      cache,
      sides,
    ],
  );
}
