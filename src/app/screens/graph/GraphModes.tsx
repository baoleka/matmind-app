/**
 * The Phase 2 surfaces of the graph screen (spec §1.2 "GraphScreen mounts
 * overlays / HUDs / cards", §3, §5.1) — ONE lazily loaded module, so none of
 * them sits on the graph's load path (plan §7 bundle budget: the screen chunk
 * carries the map and the reducer, these arrive right after it and render
 * nothing until a mode needs them). GraphScreen mounts each export under its
 * own `<Suspense fallback={null}>`.
 *
 * Where each one lives decides its z-order (P2-T5 / P2-T6 handoff), so the
 * exports follow the slots:
 *
 *   FlowModes    GraphCanvas `children` → OverlayLayer's ViewportPortal
 *                (flow coordinates): the mastered rings.
 *   StageModes   `.g-stage` children, siblings of the canvas (screen
 *                coordinates): the edge arrows (z 10) under the row of the
 *                chips, the lens legend or the recall HUD, and the card
 *                at the bottom (z 11) — plus the hover card on its node (a
 *                NodeToolbar needs the React Flow provider only).
 *   ModeSheets   the phone's non-modal sheets next to the graph's own: the
 *                tour's step card and the tour / quiz summaries.
 *   ModePanel    the same three on desktop, and the quiz's question, in the
 *                side panel (the desktop
 *                "sheet" is the panel, and the camera's free rect already
 *                excludes it — a bottom sheet there would cover the steps
 *                the camera frames); PositionPanel, the position in hand,
 *                stands there too (overlays/PositionCard.tsx).
 *   ModeWatchers renders nothing: the "mastered" bloom marks (spec §3.10:
 *                Dexie live query, first-run backfill, bloom detection on a
 *                visible bake), the tour's 'hidden' pause (a hidden tab or
 *                Activity) and the hover card's reset.
 *   SheetActions the action bar in both sheet headers: Rehearse from here
 *                (plan §4.6 Flow rehearsal, follow-up B5), Focus, the recall
 *                switch (a technique's; owner decision O3), then the sheet's
 *                own last entry.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useStore } from '@xyflow/react';
import { useLiveQuery } from 'dexie-react-hooks';
import { CircleDot, Eye, EyeOff, Play } from '../../ui/icons';
import { ActionBar, type ActionItem } from '../../ui/kit/ActionBar';
import { liftToasts } from '../../ui/kit/Toast';
import type { DockKind } from './dock';
import type { GraphView } from './graphData';
import type { GraphAction, GraphUi } from './graphStore';
import { bloomCandidates, type BloomMarks } from './learn/bloom';
import { loadMarks, putMarks } from './learn/marksRepo';
import { rehearseFrom } from './learn/tourPlan';
import { QuizCard, quizCardActions, quizCardModel } from './learn/QuizCard';
import {
  QuizSummary,
  QuizSummaryBody,
  quizSummaryActions,
  quizSummaryModel,
} from './learn/QuizSummary';
import { RecallHud } from './learn/RecallHud';
import {
  TourCard,
  TourCardBody,
  TourCardHeader,
  tourCardActions,
  tourCardModel,
  type TourDetent,
} from './learn/TourCard';
import {
  TourSummary,
  TourSummaryBody,
  tourSummaryActions,
  tourSummaryModel,
} from './learn/TourSummary';
import { CHROME_BOTTOM_PX, coverPx, type Cover } from './motion/camera';
import { Blooms } from './overlays/Blooms';
import { ChipRow } from './overlays/ChipRow';
import { HoverCard } from './overlays/HoverCard';
import { resetHover } from './overlays/hoverStore';
import { LensLegend } from './overlays/LensLegend';
import { MapDock } from './overlays/MapDock';
import { Wedges } from './overlays/Wedges';
import { useDispatch, useGraphUi } from './useGraphStore';
// Registers the lazy mode slices before this chunk can dispatch (store/registry.ts).
import './store/modeSlices';

export { PositionPanel } from './overlays/PositionCard';

// ─── Flow space ──────────────────────────────────────────────────────────────

export function FlowModes({ view }: { view: GraphView }) {
  return <Blooms view={view} />;
}

// ─── Stage (screen space) ────────────────────────────────────────────────────

export interface StageModesProps {
  view: GraphView;
  nowIso: string;
  /** The toolbar band — the same `topPx` the camera's free rect gets. */
  topPx: number;
  /** The row under it as it was measured, for the arrows' free rect. */
  rowPx: number;
  /** What covers the bottom of the stage (dock.ts `coverOf`), for the arrows' free rect. */
  cover: Cover | null;
  /** How much the row under the toolbar takes of its top (0 once it is gone). */
  onRowHeight(px: number): void;
  /** How much of its bottom the card in hand takes. */
  onDockHeight(kind: DockKind, px: number): void;
}

/** The air the camera keeps over the pills (`CHROME_BOTTOM_PX`): a notice brings its own. */
const OVER_PILLS_PX = 12;

/**
 * A notice comes in above what stands at the bottom of the map, the card in
 * hand, a sheet or the pills: never over the next tap. A sheet at full leaves
 * no room above it, and the notice its usual place.
 */
export const noticeLiftPx = (cover: Cover | null, stageH: number): number =>
  cover === null ? CHROME_BOTTOM_PX - OVER_PILLS_PX : cover === 'full' ? 0 : coverPx(cover, stageH);

const selectHeight = (s: { height: number }): number => s.height;

function useNoticesAbove(cover: Cover | null): void {
  const px = noticeLiftPx(cover, useStore(selectHeight));
  useLayoutEffect(() => {
    liftToasts(px);
    return () => liftToasts(0);
  }, [px]);
}

export function StageModes({
  view,
  nowIso,
  topPx,
  rowPx,
  cover,
  onRowHeight,
  onDockHeight,
}: StageModesProps) {
  useNoticesAbove(cover);
  return (
    <>
      <Wedges view={view} topPx={topPx} rowPx={rowPx} cover={cover} />
      {/* One row under the toolbar: recall HUD > lens legend > chips (each yields by itself). */}
      <ChipRow view={view} onHeight={onRowHeight} />
      <LensLegend onHeight={onRowHeight} />
      <RecallHud onHeight={onRowHeight} />
      <MapDock view={view} nowIso={nowIso} onHeight={onDockHeight} />
      <HoverCard view={view} nowIso={nowIso} />
    </>
  );
}

// ─── Phone sheets ────────────────────────────────────────────────────────────

export interface ModeSheetsProps {
  view: GraphView;
  /** Px of fixed chrome under the sheets (the tab bar), as GraphScreen measures it. */
  bottomInset: number;
  /** The step card's detent — lifted, because the camera's free rect reads it. */
  tourDetent: TourDetent;
  onTourDetent(detent: TourDetent): void;
  /** ▶ Video: the technique sheet on its Video tab (pacing pauses while it is open). */
  onVideo(techId: string): void;
}

export function ModeSheets({
  view,
  bottomInset,
  tourDetent,
  onTourDetent,
  onVideo,
}: ModeSheetsProps) {
  return (
    <>
      <TourCard
        view={view}
        bottomInset={bottomInset}
        detent={tourDetent}
        onDetentChange={onTourDetent}
        onVideo={onVideo}
      />
      <TourSummary view={view} bottomInset={bottomInset} />
      <QuizSummary view={view} bottomInset={bottomInset} />
    </>
  );
}

// ─── Desktop panel ───────────────────────────────────────────────────────────

const selectTour = (s: GraphUi): GraphUi['tour'] => s.tour;
const selectChain = (s: GraphUi): GraphUi['chain'] => s.chain;
const selectQuiz = (s: GraphUi): GraphUi['quiz'] => s.quiz;

export function ModePanel({ view, onVideo }: { view: GraphView; onVideo(techId: string): void }) {
  const dispatch = useDispatch();
  const tour = useGraphUi(selectTour);
  const chain = useGraphUi(selectChain);
  const quiz = useGraphUi(selectQuiz);
  // The seconds stepper is the card's own state, per tour (TourCard does the same).
  const [stepper, setStepper] = useState({ key: chain.startedAtMs, open: false });
  if (stepper.key !== chain.startedAtMs) setStepper({ key: chain.startedAtMs, open: false });

  const card = tourCardModel({ tour, chain }, view);
  if (card !== null) {
    const actions = tourCardActions(
      dispatch,
      tour,
      (open) => setStepper((s) => ({ ...s, open })),
      onVideo,
    );
    return (
      <>
        <div className="k-sheet__header">
          <TourCardHeader card={card} detent="half" actions={actions} />
        </div>
        <div className="g-panel-body">
          <TourCardBody card={card} stepper={stepper.open} actions={actions} />
        </div>
      </>
    );
  }
  const tourSummary = tourSummaryModel({ tour, chain }, view);
  if (tourSummary !== null) {
    return (
      <>
        <div className="k-sheet__header">
          <h2 className="k-sheet__heading">Chain complete</h2>
        </div>
        <div className="g-panel-body">
          <TourSummaryBody summary={tourSummary} {...tourSummaryActions(dispatch)} />
        </div>
      </>
    );
  }
  const question = quizCardModel(quiz, view);
  if (question !== null) {
    return (
      <div className="g-panel-body g-side">
        <QuizCard card={question} {...quizCardActions(dispatch)} />
      </div>
    );
  }
  const quizSummary = quizSummaryModel(quiz, view);
  if (quizSummary !== null) {
    return (
      <>
        <div className="k-sheet__header">
          <h2 className="k-sheet__heading">Quiz results</h2>
        </div>
        <div className="g-panel-body">
          <QuizSummaryBody summary={quizSummary} {...quizSummaryActions(dispatch, quizSummary)} />
        </div>
      </>
    );
  }
  return null;
}

// ─── Mastered marks (spec §3.10, REQ-bloom-*) ────────────────────────────────

/**
 * What one bake asks of the marks, given what this session already sent
 * (the live query lags the write by a tick, and a bloom that settled in
 * between must not bloom twice):
 * - `seed`: first run on this device and nothing to mark — record the flag
 *   alone (`putMarks([], true)`; the reducer never sees `seeded`, so it
 *   cannot emit it — P2-T1 / P2-T2 handoff) — unless this session already
 *   sent marks, whose `persistMarks` carries the flag;
 * - `detect`: `bloom/detected { ids, silent }` (unseeded → all silent, the
 *   reducer then persists them with the flag);
 * - null: nothing to do.
 */
export function marksStep(
  view: GraphView,
  marks: BloomMarks,
  sent: ReadonlySet<string>,
  blooms: ReadonlySet<string>,
): { kind: 'seed' } | { kind: 'detect'; ids: string[]; silent: string[] } | null {
  const known = sent.size === 0 ? marks.ids : new Set([...marks.ids, ...sent]);
  const { ids, silent } = bloomCandidates(view, { ids: known, seeded: marks.seeded }, blooms);
  if (ids.length + silent.length > 0) return { kind: 'detect', ids, silent };
  // Anything sent this session went out as `persistMarks { seeded: true }`,
  // which writes the flag after the marks; seeding here too could set the
  // flag without them if that write failed.
  return marks.seeded || sent.size > 0 ? null : { kind: 'seed' };
}

const selectBlooms = (s: GraphUi): GraphUi['blooms'] => s.blooms;

/** `document.visibilityState === 'visible'`, live. */
function useDocumentVisible(): boolean {
  const [visible, setVisible] = useState(
    () => typeof document === 'undefined' || document.visibilityState === 'visible',
  );
  useEffect(() => {
    const sync = (): void => setVisible(document.visibilityState === 'visible');
    sync();
    document.addEventListener('visibilitychange', sync);
    return () => document.removeEventListener('visibilitychange', sync);
  }, []);
  return visible;
}

/**
 * Renders nothing. Bloom detection runs on every bake of the view while the
 * page is visible (a mastery reached on another device blooms when the
 * learner is looking, not in a background tab) and while the graph's
 * Activity is shown (its effects are torn down when hidden).
 *
 * A tour paces a learner who is looking (spec §3.8): a hidden browser tab or
 * the graph's hidden Activity pauses it ('hidden'), and paused time never
 * counts toward the logged duration. The Activity hide runs the cleanup; the
 * show re-runs the effect, which resumes. Both actions are `same(s)` without
 * a tour.
 */
export function ModeWatchers({ view }: { view: GraphView }) {
  const dispatch = useDispatch();

  useEffect(() => {
    const sync = (): void => {
      dispatch({
        type: document.visibilityState === 'hidden' ? 'tour/pause' : 'tour/resume',
        by: 'hidden',
      });
    };
    sync();
    document.addEventListener('visibilitychange', sync);
    return () => {
      document.removeEventListener('visibilitychange', sync);
      dispatch({ type: 'tour/pause', by: 'hidden' });
    };
  }, [dispatch]);

  // The hover card's module store outlives the screen: clear it on hide.
  useEffect(() => () => resetHover(), []);

  const blooms = useGraphUi(selectBlooms);
  const marks = useLiveQuery(() => loadMarks(), []);
  const visible = useDocumentVisible();
  const sent = useRef(new Set<string>());
  const seeding = useRef(false);

  useEffect(() => {
    if (marks === undefined || !visible) return;
    const next = marksStep(view, marks, sent.current, blooms);
    if (next === null) return;
    if (next.kind === 'seed') {
      if (seeding.current) return;
      seeding.current = true;
      void putMarks([], true).catch(() => {
        seeding.current = false; // the next bake retries
      });
      return;
    }
    for (const id of [...next.ids, ...next.silent]) sent.current.add(id);
    dispatch({ type: 'bloom/detected', ids: next.ids, silent: next.silent });
  }, [view, marks, blooms, visible, dispatch]);

  return null;
}

// ─── The sheet's actions ─────────────────────────────────────────────────────

/** A tour, a quiz or arrange mode runs: a new tour would drop the first, the reducer refuses the others. */
export const rehearseBlocked = (s: Pick<GraphUi, 'tour' | 'quiz' | 'arrange'>): boolean =>
  s.tour !== null || s.quiz !== null || s.arrange;

export interface SheetActionsModel {
  id: string;
  kind: 'technique' | 'position';
  /** A chain leads from it, and nothing blocks a new tour (`rehearseBlocked`). */
  rehearse: boolean;
  /** The map is focused on it already: the same button leaves the focus. */
  focused: boolean;
  /** Recall mode is on (a technique's bar only). */
  recall: boolean;
}

/**
 * What the map can do with the open thing, each as a named button (hook-free,
 * so tests press them). Every one of these used to need a long press or an
 * unlabelled icon:
 * - Rehearse: the chain from here to an A-game finish (`tour/fromHere`: the
 *   reducer picks the route and closes the sheet as the tour starts). Offered
 *   only when a chain leads from it.
 * - Focus: dims everything but its neighbours; pressed while it is on.
 * - Recall (a technique): hides the names of the whole map (owner decision O3:
 *   the switch rides in the sheet's header).
 */
export function sheetActions(
  model: SheetActionsModel,
  dispatch: (action: GraphAction) => void,
): ActionItem[] {
  const { id, kind } = model;
  const items: ActionItem[] = [];
  if (model.rehearse) {
    items.push({
      label: 'Rehearse',
      icon: Play,
      ariaLabel: 'Rehearse from here',
      onClick: () => dispatch({ type: 'tour/fromHere', id }),
    });
  }
  items.push({
    label: 'Focus',
    icon: CircleDot,
    pressed: model.focused,
    onClick: () =>
      dispatch(model.focused ? { type: 'focus/clear' } : { type: 'focus/set', id, degree: 1 }),
  });
  if (kind === 'technique') {
    items.push({
      label: 'Recall',
      icon: model.recall ? EyeOff : Eye,
      ariaLabel: 'Recall mode',
      pressed: model.recall,
      onClick: () => dispatch({ type: 'recall/toggle' }),
    });
  }
  return items;
}

const selectRecallOn = (s: GraphUi): boolean => s.recall.on;

/** The bar in a technique's or a position's sheet header, ended by the sheet's own entry. */
export function SheetActions({
  view,
  id,
  kind,
  last,
  label,
}: {
  view: GraphView;
  id: string;
  kind: 'technique' | 'position';
  last: ActionItem;
  label: string;
}) {
  const dispatch = useDispatch();
  const recall = useGraphUi(selectRecallOn);
  const focused = useGraphUi((s) => s.focus?.id === id);
  const blocked = useGraphUi(rehearseBlocked);
  const leads = useMemo(() => rehearseFrom(view, id) !== null, [view, id]);
  const actions = sheetActions(
    { id, kind, rehearse: leads && !blocked, focused, recall },
    dispatch,
  );
  return <ActionBar label={label} actions={[...actions, last]} />;
}
