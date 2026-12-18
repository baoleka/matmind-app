/**
 * What stands around the map (SPEC §7) — PURE. ONE thing at a time at its
 * bottom, under the thumb: the card of what is in hand (a position, a focus, a
 * path, an end to tap, a quiz's question, a technique to recall, positions being
 * arranged), or, with nothing in hand, the two pills, Overview and Lists. On a
 * desktop the position, the question and the lists stand in the side panel
 * instead, one at a time too (`panelOf`). The screen draws them and the camera
 * frames above them (`coverOf`), from the same state.
 */
import type { GraphView } from './graphData';
import type { GraphAction, GraphUi } from './graphStore';
import type { TourDetent } from './learn/TourCard';
import type { Cover } from './motion/camera';
import { kindOf, positionOf } from './store/helpers';

export type Dock =
  /** The quiz's question: a phone's (a desktop asks it in the side panel). */
  | { kind: 'quiz' }
  /** A hidden technique, asked about. */
  | { kind: 'recall' }
  /** An end to tap: a chain's, or where a path from the focus leads. */
  | { kind: 'pick' }
  | { kind: 'arrange' }
  /** The path shown from the focus. */
  | { kind: 'path' }
  /** The position in hand: a phone's (a desktop shows it in the side panel). */
  | { kind: 'position'; id: string }
  /** The focus, when no position's card stands there to say it. */
  | { kind: 'focus'; id: string };

export type DockKind = Dock['kind'];

type DockUi = Pick<
  GraphUi,
  | 'arrange'
  | 'chain'
  | 'expanded'
  | 'focus'
  | 'isDesktop'
  | 'pathPreview'
  | 'quickNav'
  | 'quiz'
  | 'recall'
  | 'selected'
  | 'sheet'
  | 'tour'
>;

// ─── What is in hand ─────────────────────────────────────────────────────────

/** The position in hand: the selected one, or the open one a selected technique is in. */
export function positionInHand(
  ui: Pick<GraphUi, 'expanded' | 'selected'>,
  view: GraphView,
): string | null {
  if (ui.selected === null) return null;
  const position = positionOf(ui.selected, view);
  if (position !== ui.selected && !ui.expanded.has(position)) return null;
  return kindOf(position, view) === 'position' ? position : null;
}

/** The map waits for an end to be tapped: a chain's start or end, or a path's. */
const waitsForEnd = (ui: Pick<GraphUi, 'chain' | 'focus'>): boolean =>
  ui.chain.mode === 'pickStart' || ui.chain.mode === 'pickEnd' || ui.focus?.pathTo === true;

/** A list's row and a search's answer: they open the thing, or are the end the map waits for. */
export const openOrPick = (ui: Pick<GraphUi, 'chain' | 'focus'>, id: string): GraphAction =>
  waitsForEnd(ui) ? { type: 'node/tap', id } : { type: 'navigate', id };

// ─── The bottom of the map ───────────────────────────────────────────────────

export function dockOf(ui: DockUi, view: GraphView): Dock | null {
  // A rehearsal's step has its own card.
  if (ui.tour !== null) return null;
  // On a phone a sheet stands in this very place.
  if (!ui.isDesktop && (ui.sheet !== null || ui.quickNav)) return null;
  if (ui.quiz !== null) return ui.isDesktop || ui.quiz.done ? null : { kind: 'quiz' };
  if (ui.recall.pending !== null) return { kind: 'recall' };
  if (waitsForEnd(ui)) return { kind: 'pick' };
  if (ui.arrange) return { kind: 'arrange' };
  if (ui.pathPreview !== null) return { kind: 'path' };
  if (ui.focus !== null && focusUnsaid(ui, view, ui.focus.id)) {
    return { kind: 'focus', id: ui.focus.id };
  }
  const position = ui.isDesktop ? null : positionInHand(ui, view);
  return position === null ? null : { kind: 'position', id: position };
}

/**
 * Whether the focus needs a card of its own. Not when its position's card or
 * panel says it; nor on a phone when another position was tapped since, whose
 * card comes first. A focus on a technique is said by nothing else.
 */
function focusUnsaid(ui: DockUi, view: GraphView, focus: string): boolean {
  if (ui.isDesktop) {
    const panel = panelOf(ui, view);
    return panel.kind !== 'position' || panel.id !== focus;
  }
  const position = positionInHand(ui, view);
  return position === null || (position !== focus && position === positionOf(focus, view));
}

export interface Pills {
  /** The way back to the whole map. */
  overview: boolean;
  /** The lists, unless the side panel shows them already; a quiz's answers are in them. */
  lists: boolean;
}

export function pillsOf(ui: DockUi, view: GraphView): Pills {
  const overview = dockOf(ui, view) === null && ui.tour === null;
  const listed = ui.isDesktop && panelOf(ui, view).kind === 'lists';
  return { overview, lists: overview && ui.quiz === null && !listed };
}

// ─── The desktop's side panel ────────────────────────────────────────────────

export type Panel =
  /** The lists; `asked`: opened on purpose, over something else. */
  | { kind: 'lists'; asked: boolean }
  | { kind: 'sheet' }
  /** A tour or a quiz: its step or question, then its summary. */
  | { kind: 'mode' }
  | { kind: 'position'; id: string };

export function panelOf(ui: DockUi, view: GraphView): Panel {
  if (ui.quickNav && ui.quiz === null) return { kind: 'lists', asked: true };
  if (ui.sheet !== null) return { kind: 'sheet' };
  if (ui.tour !== null || ui.quiz !== null) return { kind: 'mode' };
  const position = positionInHand(ui, view);
  return position === null ? { kind: 'lists', asked: false } : { kind: 'position', id: position };
}

// ─── The row under the toolbar ───────────────────────────────────────────────

export type RowUi = Pick<GraphUi, 'lens' | 'pathPreview' | 'quiz' | 'recall' | 'tour'>;
type TrailUi = RowUi & Pick<GraphUi, 'focus' | 'history' | 'selected'>;

/**
 * Recall and the mastery lens speak in the row; the others want the map, and
 * names there would give a quiz's or a rehearsal's answers away.
 */
export const rowTaken = (s: RowUi): boolean =>
  s.recall.on || s.lens || s.tour !== null || s.quiz !== null || s.pathPreview !== null;

/** Previous selections shown at most. */
const TRAIL_MAX = 4;

/** The trail, newest first: never the thing that is selected or in focus now. */
export function selectTrail(s: TrailUi): readonly string[] {
  if (rowTaken(s)) return [];
  return s.history.filter((id) => id !== s.selected && id !== s.focus?.id).slice(0, TRAIL_MAX);
}

/** Whether the chips of the filters or of the trail stand there (overlays/chips.ts). */
export const chipsShown = (s: TrailUi & Pick<GraphUi, 'filters'>): boolean =>
  !rowTaken(s) &&
  (s.filters.type !== null || s.filters.conceptIds.length > 0 || selectTrail(s).length > 0);

// ─── What the camera keeps clear of ──────────────────────────────────────────

/** The step card's detent, per tour (`key` = the tour's `chain.startedAtMs`). */
export interface TourCardDetent {
  key: number;
  detent: TourDetent;
}

/** Before any tour: every new tour's card opens at half. */
export const TOUR_CARD_IDLE: TourCardDetent = { key: -1, detent: 'half' };

/** The detent the step card shows for the running tour (half on every new tour). */
export function tourDetentFor(ui: Pick<GraphUi, 'chain'>, card: TourCardDetent): TourDetent {
  return card.key === ui.chain.startedAtMs ? card.detent : 'half';
}

/** How much of the stage's bottom each card takes, px: the air under and over it included. */
export type DockHeights = Readonly<Record<DockKind, number>>;

/** Until a card has been on screen and measured (MapDock.tsx), at the usual text size. */
export const DOCK_PX: DockHeights = {
  quiz: 186,
  recall: 268,
  pick: 94,
  arrange: 94,
  path: 154,
  position: 214,
  focus: 154,
};

/**
 * What covers the bottom of the stage in state `ui`: the graph's own sheet
 * first (a video opened mid-tour sits over the step card), then a phone's step
 * card at its detent and its summaries at half, then the card in hand. The
 * first three are sheets the store does not model, so without this a step's fit
 * parks the step under the card.
 *
 * Read by the camera at RUN time, with the state the effect was emitted from:
 * `tour/start` frames its first step, and a tap its position, before any render
 * could hand the new card over.
 */
export function coverOf(
  ui: DockUi,
  view: GraphView,
  card: TourCardDetent,
  heights: DockHeights,
): Cover | null {
  if (!ui.isDesktop) {
    if (ui.sheet !== null) return ui.sheet.detent;
    if (ui.tour !== null) return ui.tour.summary ? 'half' : tourDetentFor(ui, card);
    if (ui.quiz?.done === true) return 'half';
  }
  const dock = dockOf(ui, view);
  return dock === null ? null : heights[dock.kind];
}
