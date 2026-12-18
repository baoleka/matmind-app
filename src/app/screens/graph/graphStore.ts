/**
 * Graph v2 interaction core (Phase 1 spec §2, design plan §4.5; Phase 2 spec
 * §2) — PURE.
 *
 * `reduce(state, action, ctx) → { state, effects }` (G1): every side effect
 * — camera, URL, haptics, toasts, cluster emergence, the layout worker,
 * Dexie persistence, node moves, timers, rehearsal logging, SRS grades,
 * ripples, path draws, fades — is emitted as a typed `GraphEffect` and
 * executed by the injected runner (`effects.ts`). The reducer never touches
 * the DOM, timers, React Flow or Dexie, so every transition-table row is a
 * table test.
 *
 * Phase 2 composition (spec §2.5, plan §10.6): Phase 1's reducer is
 * `reduceCore`, unchanged except for the rows Phase 2 redefines (the chain
 * rows moved to the tour, `peel` walks `peelLayers(s)`, the pane tap peels
 * the two transient Phase 2 cards). `reduce` runs the mode slices of
 * `store/slices.ts` `activeSlices()` in priority order (tour → quiz →
 * recall → focus → nav → lens → bloom) in front of it: a slice returns
 * `null` for an action it does not own; a slice that needs the behaviour
 * below it calls the `core` it is handed — the rest of the chain, ending in
 * `reduceCore` — so every slice that prunes on `structure/reconcile` gets
 * its turn. The helpers the slices share live in `store/helpers.ts` (no
 * runtime cycle: `store/*` never value-imports this module). Two post-passes
 * follow the chain, whichever slice reduced the action: recall's re-mask of a
 * name shown only while in sight (`remaskOutOfSight`), then the URL sync — a
 * transition that changes the URL the state reads with no write of its own
 * rewrites it, as does a link whose location names a selection now masked,
 * and a location read after which the graph shows other than it says with
 * nothing parked (`syncUrl`, `readLeavesMore`). Tour, quiz, recall,
 * lens and bloom load lazily (`store/registry.ts`, plan Item 2 step 3): the
 * chain is rebuilt when they register, and until then their actions are the
 * core's no-ops.
 *
 * Invariants (tested in tests/graph-store.test.ts and after every harness
 * dispatch):
 * - a branch that changes nothing returns the SAME state reference;
 * - `intent` bumps on every selection / camera change and on `arrange/auto`;
 *   every `camera` effect is stamped with the new intent; `cluster/settled`,
 *   `layout/ready`, `arrange/stage`, `camera/settled` and `tour/tick`
 *   carrying a stale stamp are dropped, as is a `review(s)/recorded` whose
 *   `gradeSeq` stamp nobody is waiting for (each ended recall session still
 *   waits for its grades in flight, `recallTails`, and a summary closed
 *   mid-grading for its batch's last report: both are still reported);
 * - any intent bump while an auto-arrange is in flight cancels it
 *   (`arranging = null`); the skeleton result is discarded unless the
 *   `move` stage already applied it;
 * - `mounted ⊇ expanded`; an id leaves `mounted` only through
 *   `cluster/settled(0)` while it is not in `expanded`;
 * - `tour !== null ⇔ chain.mode === 'playing'`; `recall.pending ⇒
 *   recall.on`; a quiz excludes focus, preview, tour and recall; a tour
 *   excludes focus, preview and quiz (spec §2.1);
 * - words that are blank find nothing: `filters.search` blank ⇒ `found === null`.
 *
 * Type re-exports: `Tier` (tiers.ts), `CameraGoal` / `SheetDetent`
 * (motion/camera.ts), `XY` (geometry.ts), `LayoutPoint`
 * (layout/persist.ts), `Move` (layout/arrange.ts), `SkeletonInput` /
 * `SkeletonResult` (layout/skeleton.ts), `LayoutRow` (db/dexie.ts),
 * `GradeOutcome` / `Confidence` / `Calibration` (learn/grades.ts),
 * `QuizQuestion` (learn/quiz.ts), `QuickNavMode` (graphLogic.ts) — types
 * only, gathered here so the components import one module.
 */
import type { LayoutRow } from '../../db/dexie';
import type { HapticKind } from '../../pwa/haptics';
import type { ToastKind } from '../../ui/kit/Toast';
import type { GraphView } from './graphData';
import {
  composedMatchIds,
  normalizeConceptIds,
  sameConceptIds,
  type ChainStep,
  type GraphFilterState,
  type QuickNavMode,
} from './graphLogic';
import { planArrange, type Move } from './layout/arrange';
import { drawnOf, savedAt, stretchOf, type FoldRun } from './layout/drawn';
import type { LayoutPoint } from './layout/persist';
import { skeletonInput, type SkeletonInput, type SkeletonResult } from './layout/skeletonData';
import type { Calibration, Confidence, GradeOutcome, Quality } from './learn/grades';
import type { QuizQuestion } from './learn/quiz';
import type { CameraGoal, SheetDetent } from './motion/camera';
import { chainPick } from './store/chainPick';
import {
  ARRANGE_MS,
  BULK,
  CHAIN_IDLE,
  NO_EFFECTS,
  RECALL_IDLE,
  applyConcepts,
  applyLink,
  beginMove,
  bump,
  cameraFx,
  childCount,
  close,
  fitIds,
  haptic,
  isBulk,
  isDerivedRow,
  isoOf,
  keep,
  kindOf,
  landOn,
  landingWrite,
  lastOf,
  layoutFromResult,
  navigateTo,
  open,
  placeMissing,
  positionOf,
  remaskOutOfSight,
  reveal,
  rewriteUrl,
  rowsFor,
  same,
  sameLink,
  select,
  selectAppliedFilters,
  settleLayout,
  sheetFor,
  showMatches,
  stripUrl,
  andThen,
  toast,
  unlandedPart,
  url,
  without,
  withoutHaptics,
} from './store/helpers';
import { LAZY_SLICE_ACTIONS, STATIC_SLICE_ACTIONS, registryVersion } from './store/registry';
import { activeSlices } from './store/slices';
import type { Tier } from './tiers';
import {
  actionForPopstate,
  hasLinkContent,
  selectionHidden,
  urlForLink,
  urlForState,
} from './urlState';

export type { LayoutRow } from '../../db/dexie';
export type { XY } from './geometry';
export type { ChainStep, GraphFilterState, QuickNavMode } from './graphLogic';
export type { Move } from './layout/arrange';
export type { LayoutPoint } from './layout/persist';
export type { SkeletonInput, SkeletonResult } from './layout/skeletonData';
export type { Calibration, Confidence, GradeOutcome, Quality } from './learn/grades';
export type { QuizQuestion } from './learn/quiz';
export type { CameraGoal, SheetDetent } from './motion/camera';
export type { Tier } from './tiers';
export { ARRANGE_MS, BULK, CHAIN_IDLE, RECALL_IDLE, selectAppliedFilters };

// ─── Types (Phase 1 spec §2.1) ───────────────────────────────────────────────

export type SheetKind = 'technique' | 'position';

export interface SheetState {
  kind: SheetKind;
  id: string;
  detent: SheetDetent;
}

/**
 * `location ↔ state` (urlState.ts): `#id`, `?concept=`, `?t=` / `?p=` (plan
 * §9 #7), and `?nav=tonight` (Phase 2 — opens quick-nav on its Tonight tab;
 * it coexists with `#id`, which names the node to land on).
 */
export interface DeepLink {
  hashId: string | null;
  /**
   * `?concept=a,b` as written (split on the RAW commas, decoded, blanks
   * dropped; not yet sorted — the reducer normalises). `[]` = no concept.
   */
  conceptIds: readonly string[];
  sheet: { kind: SheetKind; id: string } | null;
  nav: 'tonight' | null;
}

export interface ChainUi {
  mode: null | 'pickStart' | 'pickEnd' | 'playing';
  startId: string | null;
  steps: ChainStep[];
  index: number;
  /** `ctx.nowMs` at play start; `recordRehearsal` measures from it. */
  startedAtMs: number;
}

export interface ArrangeRun {
  /** == the intent at `arrange/auto`; any later bump cancels the run. */
  intent: number;
  stage: 'collapse' | 'awaitLayout' | 'move' | 'reopen';
  /** Clusters to re-open in stage 3. */
  reopen: string[];
  /** Worker reply, if it arrived before the collapse stage ended. */
  result: SkeletonResult | null;
}

// ─── Phase 2 state (spec §2.1) ───────────────────────────────────────────────

/** A long-press route preview while focused (REQ-preview-*). */
export interface PathPreview {
  from: string;
  to: string;
  steps: ChainStep[];
  reverse: boolean;
  /** Both ends share a position: the `me_` edge between them, if any. */
  adjacentEdge: string | null;
}

/** The recall card: ask → shown (revealed) → grading (write in flight, `seq` = its `gradeSeq`). */
export type RecallPending =
  | { id: string; phase: 'ask'; confidence: Confidence }
  | { id: string; phase: 'shown'; confidence: Confidence }
  | { id: string; phase: 'grading'; confidence: Confidence; seq: number; quality: Quality };

export interface RecallUi {
  on: boolean;
  revealed: ReadonlySet<string>;
  pending: RecallPending | null;
  /** Insertion order = grading order (a re-grade moves to the end). */
  outcomes: ReadonlyMap<string, GradeOutcome>;
  /** `outcomeText` of the most recent write (HUD sub-line). */
  lastOutcome: string | null;
  calib: Calibration;
  /** "Revealed without grading" is toasted once per session. */
  lookupToasted: boolean;
  /**
   * This session's grade writes still in flight (`gradeSeq` → its card), apart
   * from `pending` (adversarial review round 3): a card cleared while its
   * grade is written — its ×, Escape, another technique asked, a tour — still
   * gets that grade counted, with its Sure / Unsure, or its failure said.
   */
  writes: ReadonlyMap<number, RecallWrite>;
  /**
   * Techniques named only while in sight (selected, or open in its sheet):
   * what was in sight as recall turned on, and a grade whose write failed — on
   * its card (the retry card) or after the card was cleared. Once out of sight
   * each is masked again, re-askable, unless it is the card's or a grade of it
   * is still being written; a grade that saves, or is refused, takes it out
   * and names it for the session (adversarial review rounds 5 to 7,
   * REQ-recall-7).
   */
  sightOnly: ReadonlySet<string>;
}

/** A recall grade in flight: whose it is, and the Sure / Unsure it was asked with. */
export interface RecallWrite {
  id: string;
  confidence: Confidence;
}

/**
 * A recall session that ENDED (its toggle, the Escape peel, a quiz taking
 * over) with grades still being written (B6): its session toast waits for
 * the last of those writes (`review/recorded` of each seq in `writes`), so
 * the line counts them (the calibration too, by each one's confidence), and
 * an error toast says when one failed (store/recall.ts `lateRecorded`).
 * Each ended session waits on its own (`recallTails`): a second session can
 * end while the first one's write is still in flight (adversarial review
 * round 4: it used to replace the first one's tail).
 */
export interface RecallTail {
  writes: ReadonlyMap<number, RecallWrite>;
  /** The session as it ended, then each late grade as it lands. */
  outcomes: ReadonlyMap<string, GradeOutcome>;
  calib: Calibration;
}

export interface QuizResult {
  tech: string;
  picked: string;
  correct: boolean;
  /** The `gradeSeq` of its `recordReview`. */
  seq: number;
}

export interface QuizUi {
  questions: QuizQuestion[];
  index: number;
  picked: string | null;
  /** The position this question opened, closed with it; null when it was open already. */
  opened: string | null;
  results: QuizResult[];
  startedAtMs: number;
  done: boolean;
}

export type TourPause = 'video' | 'hidden' | 'summary';

/** Present ⇔ `chain.mode === 'playing'` (the chain keeps startId / steps / index / startedAtMs). */
export interface TourUi {
  phase: 'ask' | 'shown';
  /** `seconds` ∈ [2, 10], default 4. */
  pacing: { auto: boolean; seconds: number };
  /** Any member ⇒ pacing ticks are not armed. */
  paused: ReadonlySet<TourPause>;
  pausedAtMs: number | null;
  /** Honest duration (L5): paused time never counts. */
  pausedMs: number;
  loop: boolean;
  loops: number;
  marks: ReadonlyMap<string, 'hit' | 'miss'>;
  /** Step indices revealed at least once (`revealedSteps = revealedIdx.size`). */
  revealedIdx: ReadonlySet<number>;
  /**
   * The furthest step revealed in this pass (−1: none yet), a high-water
   * mark (A10): steps 0..shownTo stay drawn and named whatever the index —
   * Prev never hides them, and Next onto one shows it at once (`shown`, no
   * re-ask, no re-draw). A loop wrap starts a new pass (−1); a branch at
   * step i keeps i (the steps after it are new).
   */
  shownTo: number;
  nudged: boolean;
  /**
   * How the tour began: 'pick' (A→B), 'preview' (a path preview's Play),
   * 'drill' (a DRILL of `steps[0].tech`: Tonight's "Rehearse chain", the
   * quiz's drill, a technique's "Rehearse from here" — the log names that
   * technique), 'here' (a position's "Rehearse from here", follow-up B5).
   * Internal only: the Tonight TAB's `?nav=tonight` is quick-nav state.
   */
  origin: 'pick' | 'preview' | 'drill' | 'here';
  target: string;
  truncated: boolean;
  summary: boolean;
  /** The summary's batch grade: `failed` writes, and grades `refused` as no longer review cards. */
  grading: {
    seq: number;
    done: number;
    total: number;
    advanced: number;
    failed: number;
    refused: number;
  } | null;
}

export interface GraphUi {
  /** Creation gate passed (first non-empty view). */
  ready: boolean;
  layoutStatus: 'unloaded' | 'loading' | 'ready';
  /**
   * The saved position CENTRES. Never what is drawn: that is worked out from
   * them, from `stretch` and from what is open (`layout/drawn.ts` `drawnOf`).
   */
  layout: ReadonlyMap<string, LayoutPoint>;
  /**
   * How much taller than saved this screen draws the map, so it fills a phone
   * held upright (`stretchFor`). Set with the layout and when the screen's
   * shape changes, never by a drag: the map must not move under the finger.
   */
  stretch: number;
  /** The station under the finger, where it is DRAWN; saved on the drop. */
  drag: { id: string; x: number; y: number } | null;
  /**
   * Phase 5: the points of positions that left the view without a tombstone
   * (`store/helpers.settleLayout`). Never rendered; revived into `layout`
   * where they were when their position comes back (SPEC §4).
   */
  dormant: ReadonlyMap<string, LayoutPoint>;
  /** INTENT: clusters the user wants open. */
  expanded: ReadonlySet<string>;
  /** RENDER: clusters whose children are in nodes[] (⊇ expanded while collapsing). */
  mounted: ReadonlySet<string>;
  selected: string | null;
  sheet: SheetState | null;
  /** Long-press menu on a position (plan §9 #2). */
  menu: { id: string } | null;
  /** Focus mode (Phase 2, store/focus.ts). `pathTo`: the next tap says where a path from it leads. */
  focus: { id: string; degree: 1 | 2; pathTo?: true } | null;
  /** `filters.search` is the LIVE input. */
  filters: GraphFilterState;
  /**
   * What those words find on the map: the search engine's answer, read where
   * its index is (MapSearch.tsx). null = nothing asked, or no answer yet.
   */
  found: ReadonlySet<string> | null;
  chain: ChainUi;
  /** Phone Arrange mode (positions draggable). */
  arrange: boolean;
  /** Staged auto-arrange in flight. */
  arranging: ArrangeRun | null;
  /** Written by the TierController only. */
  tier: Tier;
  /** The panel query (`PANEL_QUERY`, ≥ 1024 px), held while a card's player is full screen. */
  isDesktop: boolean;
  /** How many times higher than wide the map's free room is; 0 before it is known. */
  aspect: number;
  quickNav: boolean;
  /** Last 5 selected ids, newest first, deduped (Phase 2 trail). */
  history: string[];
  /** Camera / selection epoch. */
  intent: number;
  /** Skeleton-run epoch. */
  layoutIntent: number;
  /** Link received before the layout was ready. */
  pendingDeepLink: DeepLink | null;
  // ── Phase 2 (spec §2.1) ──
  pathPreview: PathPreview | null;
  recall: RecallUi;
  /** Ended recall sessions still waiting for their grades (B6), oldest first. */
  recallTails: readonly RecallTail[];
  /**
   * The quiz's grade writes still in flight (their `gradeSeq`), whether or
   * not their quiz is still on: one that lands after the quiz ended still
   * says when it failed or was refused (adversarial review round 2).
   */
  quizWrites: ReadonlySet<number>;
  quiz: QuizUi | null;
  tour: TourUi | null;
  /** Mastery lens. */
  lens: boolean;
  /** Techniques blooming right now (cleared by `bloom/settled`). */
  blooms: ReadonlySet<string>;
  /** Quick-nav tab, lifted so `?nav=tonight` can open it (DEC-20: default Due). */
  quickNavTab: QuickNavMode;
  /** Grade epoch: bumps per `recordReview(s)` effect; its returns carry it. */
  gradeSeq: number;
}

export const INITIAL: GraphUi = {
  ready: false,
  layoutStatus: 'unloaded',
  layout: new Map(),
  stretch: 1,
  drag: null,
  dormant: new Map(),
  expanded: new Set(),
  mounted: new Set(),
  selected: null,
  sheet: null,
  menu: null,
  focus: null,
  filters: { search: '', conceptIds: [], type: null },
  found: null,
  chain: CHAIN_IDLE,
  arrange: false,
  arranging: null,
  tier: 'region',
  isDesktop: false,
  aspect: 0,
  quickNav: false,
  history: [],
  intent: 0,
  layoutIntent: 0,
  pendingDeepLink: null,
  pathPreview: null,
  recall: RECALL_IDLE,
  recallTails: [],
  quizWrites: new Set(),
  quiz: null,
  tour: null,
  lens: false,
  blooms: new Set(),
  quickNavTab: 'due',
  gradeSeq: 0,
};

export type GraphAction =
  | {
      type: 'ready';
      rows: LayoutRow[];
      link: DeepLink | null;
      isDesktop: boolean;
      /** How many times higher than wide the map's free room is (`stretch`). */
      aspect?: number;
    }
  | { type: 'layout/ready'; intent: number; result: SkeletonResult }
  /** Per-frame from onNodesChange (no persist). */
  | { type: 'layout/drag'; id: string; x: number; y: number }
  /** onNodeDragStop (snap + persist). */
  | { type: 'arrange/moved'; id: string; x: number; y: number }
  | { type: 'arrange/set'; on: boolean }
  | { type: 'arrange/auto' }
  | { type: 'arrange/stage'; intent: number; stage: 'move' | 'reopen' }
  | { type: 'node/tap'; id: string }
  | { type: 'node/doubleTap'; id: string }
  | { type: 'node/longPress'; id: string }
  | { type: 'pane/tap' }
  | { type: 'pane/doubleTap' }
  /** `rehearse` = "Rehearse from here" (store/tour.ts `tour/fromHere` on the menu's position). */
  | { type: 'menu/pick'; item: 'focus' | 'arrange' | 'notes' | 'rehearse' }
  | { type: 'menu/dismiss' }
  | { type: 'sheet/close' }
  | { type: 'sheet/detent'; detent: SheetDetent }
  /** A position's notes (its card). */
  | { type: 'sheet/openPosition'; id: string }
  /** A position put away: its strip, its card, a focus on it. */
  | { type: 'position/close'; id: string }
  /** Sheet onNavigate, quick-nav pick, keyboard. */
  | { type: 'navigate'; id: string }
  /** Initial + hashchange + Activity show + a Back across router entries, read again. */
  | { type: 'deeplink'; link: DeepLink }
  /**
   * Android back / browser back. `crosses`: it crossed router entries, and the
   * screen reads the entry it landed on as a link right after (GraphScreen.tsx),
   * so the Back writes nothing to the address bar: that read writes.
   */
  | { type: 'popstate'; link: DeepLink; crosses?: boolean }
  | { type: 'filters/search'; value: string }
  /** What the words find on the map (`GraphUi.found`). */
  | { type: 'filters/found'; ids: ReadonlySet<string> | null }
  /** Opens every position holding something the filters leave lit, and frames them. */
  | { type: 'filters/show' }
  /**
   * The whole concept selection (P2-T8): `[]` clears; the reducer sorts and
   * de-duplicates, so any order names the same filter.
   */
  | { type: 'filters/concept'; ids: readonly string[] }
  | { type: 'filters/type'; value: string | null }
  /** FilterSheet's "Clear filters": the concepts and the type at once. */
  | { type: 'filters/clear' }
  | { type: 'quickNav/set'; open: boolean }
  | { type: 'chain/toggle' }
  /** Phase 2: an alias of the tour's reveal / next / prev (spec §2.4). */
  | { type: 'chain/step'; delta: 1 | -1 }
  | { type: 'expandAll' }
  | { type: 'collapseAll' }
  /** The plain map again, whole: nothing open, nothing selected (a mode keeps its own). */
  | { type: 'overview' }
  | { type: 'cluster/settled'; id: string; value: 0 | 1 }
  | { type: 'camera/settled'; intent: number }
  /** Toolbar zoom ±, fit, resize re-reveal. */
  | { type: 'camera/request'; goal: CameraGoal }
  | { type: 'tier/set'; tier: Tier }
  | { type: 'viewport/set'; isDesktop: boolean; aspect?: number }
  /** `structureKey(view)` changed. */
  | { type: 'structure/reconcile' }
  /**
   * `conceptsKey(view)` changed: a sync added or dropped a concept. The screen
   * sends it whenever that key moves, after the same emission's
   * `structure/reconcile` too (it is idempotent there), and it ends no tour.
   */
  | { type: 'concepts/reconcile' }
  /** Escape / back. */
  | { type: 'peel' }
  | { type: 'focus/clear' }
  /**
   * The two `peel` layers the spec describes inline ("selection → selected =
   * null", "expansion → close([last expanded])"): `peel` must return an
   * action the smoke hook / screen can dispatch, so they are actions too.
   */
  | { type: 'selection/clear' }
  | { type: 'expansion/close'; id: string }
  // ── Phase 2 (spec §2.2) ──
  | { type: 'focus/set'; id: string; degree?: 1 | 2 }
  | { type: 'focus/degree'; degree: 1 | 2 }
  /** "Path to…": the next tap on the map is where the path leads (`preview/set`). */
  | { type: 'focus/pathTo'; on: boolean }
  | { type: 'focus/back' }
  | { type: 'preview/set'; id: string }
  | { type: 'preview/clear' }
  | { type: 'preview/play' }
  | { type: 'portal/go'; id: string }
  | { type: 'trail/pick'; id: string }
  | { type: 'wedge/go'; id: string }
  | { type: 'recall/toggle'; on?: boolean }
  | { type: 'recall/prompt'; id: string }
  | { type: 'recall/confidence'; value: Confidence }
  | { type: 'recall/reveal' }
  /** `quality` (a GradeRow grade) overrides the binary map when it is an integer 0–5. */
  | { type: 'recall/grade'; hit: boolean; quality?: number }
  | { type: 'recall/skip' }
  | {
      type: 'review/recorded';
      seq: number;
      id: string;
      ok: true;
      quality: Quality;
      advanced: boolean;
      nextReview: string | null;
    }
  /**
   * A failed write. `refused`: `recordReview` refused it (NotAReviewCardError:
   * no longer a review card, SPEC §3), nothing to retry.
   */
  | { type: 'review/recorded'; seq: number; id: string; ok: false; refused?: boolean }
  | {
      type: 'reviews/recorded';
      seq: number;
      done: number;
      total: number;
      advanced: number;
      /** Writes that failed (a retry could work). */
      failed: number;
      /** Grades `recordReview` refused (no longer review cards): not failures. */
      refused: number;
      lastId: string;
      lastOk: boolean;
    }
  | { type: 'quiz/start' }
  | { type: 'quiz/pick'; positionId: string }
  | { type: 'quiz/next' }
  | { type: 'quiz/exit' }
  | {
      type: 'tour/start';
      startId: string;
      targetId: string;
      origin: TourUi['origin'];
      steps?: ChainStep[];
    }
  /**
   * "From here to an A-game finish" from any position or technique (plan
   * §4.6, follow-up B5): `learn/tourPlan.ts` `rehearseFrom` picks the route.
   */
  | { type: 'tour/fromHere'; id: string }
  | { type: 'tour/reveal' }
  | { type: 'tour/next' }
  | { type: 'tour/prev' }
  | { type: 'tour/branch'; techId: string }
  | { type: 'tour/pacing'; auto?: boolean; seconds?: number }
  | { type: 'tour/loop'; on: boolean }
  | { type: 'tour/mark'; hit: boolean; index?: number }
  | { type: 'tour/tick'; intent: number }
  | { type: 'tour/pause'; by: TourPause }
  | { type: 'tour/resume'; by: TourPause }
  | { type: 'tour/finish' }
  | { type: 'tour/exit'; log?: boolean }
  | { type: 'tour/gradeMarked' }
  | { type: 'tour/closeSummary' }
  /** Stateless: `same(s)` + `recordRehearsal` (the "Log anyway" toast action). */
  | { type: 'rehearsal/logLate'; durationS: number; techniqueId: string | null }
  | { type: 'lens/toggle' }
  | { type: 'bloom/detected'; ids: string[]; silent: string[] }
  | { type: 'bloom/settled'; id: string }
  | { type: 'quickNav/tab'; tab: QuickNavMode };

export type GraphEffect =
  /**
   * `cut`: a session's first camera (`landOn`, B11) jumps there with no
   * travel — nothing was on screen to travel from (React Flow's default
   * viewport, the layout landing after it).
   */
  | { kind: 'camera'; intent: number; goal: CameraGoal; cut?: true }
  /**
   * Write the URL for the state (the runner reads `urlForState(store.get())`):
   * pushed when a sheet opens, else replacing the current entry —
   * which pops a sheet entry the graph pushed when no sheet is open any more.
   * `rewrite` only ever replaces the entry it lands on (a correction, never a
   * history move: adversarial review round 8, a pop there bounced Forward).
   */
  | { kind: 'url'; push: boolean; rewrite?: boolean }
  | { kind: 'haptic'; pattern: HapticKind }
  /**
   * `toastKind` is the kit toast's `kind` (absent = info): a failed write
   * the learner has to know about is an `'error'` (REQ-recall-7, REQ-quiz-11).
   */
  | { kind: 'toast'; message: string; toastKind?: ToastKind }
  | { kind: 'cluster'; id: string; dir: 'in' | 'out'; n: number; bulk: boolean }
  | { kind: 'runSkeleton'; intent: number; input: SkeletonInput }
  /**
   * `push: true` = user-initiated (drag stop, auto-arrange) → also enqueue a
   * sync mutation. `push: false` = derived → local and insert-only: it never
   * replaces a row the sync stored after `ready` read the map (SPEC §4).
   * `remove` = tombstoned positions, deleted outright. `prune` = positions
   * that left the view without a tombstone: the persist layer deletes only a
   * DERIVED stored row there (`auto`, never synced), a synced one stays
   * dormant (`store/helpers.settleLayout`).
   */
  | {
      kind: 'persistLayout';
      rows: LayoutRow[];
      remove: string[];
      prune: string[];
      push: boolean;
    }
  /** `folds`: the run the lines follow too, null when the closed map itself changes. */
  | { kind: 'moveNodes'; moves: Move[]; folds: FoldRun | null; ms: number }
  | { kind: 'schedule'; intent: number; action: GraphAction; delayMs: number }
  /** `repo.recordRehearsal('chain', durationS, techniqueId ?? null)`. */
  | { kind: 'recordRehearsal'; durationS: number; techniqueId?: string | null }
  | { kind: 'rememberHome'; id: string }
  // ── Phase 2 (spec §2.3) ──
  /** `repo.recordReview` → `review/recorded { seq }`. */
  | { kind: 'recordReview'; seq: number; techniqueId: string; quality: Quality }
  /** Sequential `repo.recordReview` → `reviews/recorded { seq }` after each. */
  | { kind: 'recordReviews'; seq: number; items: { techniqueId: string; quality: Quality }[] }
  | { kind: 'ripple'; waves: string[][]; tone: 'hit' | 'miss'; delayMs?: number }
  | { kind: 'drawPath'; edgeIds: string[]; mode: 'in' | 'reset' }
  | { kind: 'fade' }
  | { kind: 'persistMarks'; ids: string[]; seeded: boolean }
  | { kind: 'toastAction'; message: string; label: string; action: GraphAction; ms: number };

export interface Ctx {
  view: GraphView;
  nowMs: number;
}

export interface Step {
  state: GraphUi;
  effects: readonly GraphEffect[];
}

/** A reducer over the whole state (Phase 1 `reduceCore`, or the rest of the slice chain). */
export type CoreReduce = (s: GraphUi, a: GraphAction, ctx: Ctx) => Step;

/**
 * A Phase 2 mode slice (spec §2.5): `null` = not mine. `core` is everything
 * below the slice (the later slices, then `reduceCore`) — a slice that needs
 * Phase 1 semantics calls it instead of importing `reduceCore`.
 */
export type Slice = (s: GraphUi, a: GraphAction, ctx: Ctx, core: CoreReduce) => Step | null;

/** Peel layers (spec §2.4, DEC-1): transient cards, the sheet, focus, then modes in the order a user layers them. */
export const PEEL_ORDER = [
  'menu',
  'quickNav',
  'recallCard',
  'pathPreview',
  'sheet',
  'tourSummary',
  'focus',
  'search',
  'selection',
  'expansion',
  'chain',
  'quiz',
  'recall',
  'lens',
  'arrange',
] as const;
export type Layer = (typeof PEEL_ORDER)[number];
/** Phase 1 name of `Layer`. */
export type PeelLayer = Layer;

/** Layers a pane tap may peel (one per tap) — Phase 1 spec §2.3 + the two Phase 2 cards. */
const PANE_PEEL: readonly Layer[] = [
  'menu',
  'quickNav',
  'recallCard',
  'pathPreview',
  'sheet',
  'focus',
  'selection',
];

/**
 * A tour or a quiz owns Escape: nothing under the mode peels until it ends —
 * but a sheet opened over it (a technique looked up after a pick) closes
 * first, or ending the mode would leave it up.
 */
const TOUR_PEEL: readonly Layer[] = ['menu', 'quickNav', 'sheet', 'tourSummary', 'chain'];
const QUIZ_PEEL: readonly Layer[] = ['menu', 'quickNav', 'sheet', 'quiz'];

// ─── Reducer (spec §2.3; Phase 2 composition §2.5) ───────────────────────────

/**
 * Phase 2 actions `reduceCore` leaves to the slices: without a slice they
 * are no-ops. Listing one here is what lets the core switch below stay
 * exhaustive over every other action. Declared by owner in
 * store/registry.ts (the static nav slice, the lazy ones), so the store's hold
 * (`needsModeSlices`) reads the same lists.
 */
const SLICE_ACTIONS = [...STATIC_SLICE_ACTIONS, ...LAZY_SLICE_ACTIONS] as const;
type SliceAction = Extract<GraphAction, { type: (typeof SLICE_ACTIONS)[number] }>;
const SLICE_TYPES: ReadonlySet<string> = new Set(SLICE_ACTIONS);
const isSliceAction = (a: GraphAction): a is SliceAction => SLICE_TYPES.has(a.type);

/**
 * Phase 1's reducer (spec §2.3), exported for the slices' tests and for
 * `chainPick`. Recursive steps (`peel`, `pane/tap`, `popstate`, the
 * `chain/step` alias) go back through the COMPOSED `reduce`, so a peeled
 * `recall/skip` or a popped `navigate` still reaches its slice — all but a
 * popped concept layer, which `applyConcepts` applies here (no slice acts on a
 * filter-only change; round 20).
 */
export function reduceCore(s: GraphUi, a: GraphAction, ctx: Ctx): Step {
  if (isSliceAction(a)) return same(s);
  const view = ctx.view;
  switch (a.type) {
    case 'ready': {
      if (s.ready) return same(s);
      const alive = new Set(view.positionIds);
      const layout = new Map<string, LayoutPoint>();
      // Phase 5: a row whose position is not in the view is deleted only when
      // the position is tombstoned (`remove`) or the row is one this device
      // derived (`prune`). Any other row is synced spatial memory (its content
      // row not pulled yet, an implicit target briefly gone): it stays stored
      // and dormant, for `structure/reconcile` to revive (settleLayout).
      const dormant = new Map<string, LayoutPoint>();
      const remove: string[] = [];
      const prune: string[] = [];
      for (const row of a.rows) {
        const id = row.position_id;
        const point: LayoutPoint = { x: row.x, y: row.y, source: row.source };
        if (alive.has(id)) layout.set(id, point);
        else if (view.tombstoned.has(id)) remove.push(id);
        else if (isDerivedRow(row)) prune.push(id);
        else dormant.set(id, point);
      }
      const aspect = a.aspect ?? 0;
      let next: GraphUi = { ...s, ready: true, isDesktop: a.isDesktop, aspect, layout, dormant };
      const effects: GraphEffect[] = [];
      const gone = remove.length > 0 || prune.length > 0;
      // Phase 5: rows that are ALL hand drags, with gaps, mean this device
      // never derived a skeleton, or a bootstrap discarded it. Derived rows
      // never travel (D4), so the gaps get the skeleton, as on the device
      // that pushed the drags; `layout/ready` keeps these rows over it.
      // Placing the gaps one by one (`placeMissing`) would stack them into a
      // grid. Any `auto` row means this map was derived here, or reset by an
      // Auto-arrange: then a gap is a newer position, and it is placed.
      const restored =
        view.positionIds.some((id) => !layout.has(id)) &&
        [...layout.values()].every((p) => p.source === 'user');
      if (layout.size === 0 || restored) {
        next = { ...next, layoutStatus: 'loading', layoutIntent: s.layoutIntent + 1 };
        effects.push({
          kind: 'runSkeleton',
          intent: next.layoutIntent,
          input: skeletonInput(view),
        });
        if (gone) {
          effects.push({ kind: 'persistLayout', rows: [], remove, prune, push: false });
        }
      } else {
        const placed = placeMissing(layout, view);
        next = { ...next, layoutStatus: 'ready', stretch: stretchOf(next) };
        if (placed.length > 0 || gone) {
          effects.push({
            kind: 'persistLayout',
            rows: rowsFor(layout, placed, isoOf(ctx)),
            remove,
            prune,
            push: false, // derived placement + prune stay local (D4)
          });
        }
      }
      // `ready` opens no cluster of its own: a filter the learner set before it
      // opened its matches then, and a position they closed since stays closed
      // (round 17: expanding the filter's matches here re-opened them). What
      // the link lands opens what it names (`landOn`).
      const step: Step = { state: next, effects };
      // What the mount read parked, less what the learner chose since (`readyLink`).
      const link = readyLink(s, a.link);
      if (step.state.layoutStatus !== 'ready') {
        return { state: { ...step.state, pendingDeepLink: link }, effects: step.effects };
      }
      // What the link cannot land is parked again (`applyLink`); a link the
      // learner's choices emptied leaves nothing behind (round 15: the mount
      // read's link stayed parked, and the next sync put its concepts in the
      // learner's filter).
      const landed = andThen(
        { state: { ...step.state, pendingDeepLink: null }, effects: step.effects },
        (t) => landOn(t, link, ctx),
      );
      // A landing of what the bar no longer holds writes what landed, as any does.
      return sameLink(link, a.link) ? landed : landingWrite(s, landed);
    }

    case 'layout/ready': {
      if (a.intent !== s.layoutIntent) return same(s);
      const run = s.arranging;
      if (run !== null) {
        if (run.stage === 'collapse') {
          return { state: { ...s, arranging: { ...run, result: a.result } }, effects: NO_EFFECTS };
        }
        if (run.stage === 'awaitLayout') return beginMove(s, run, a.result, ctx);
        return same(s);
      }
      // A reply that outlived a cancelled arrange must not replace a ready layout.
      if (s.layoutStatus !== 'loading') return same(s);
      // `s.layout` is empty for a first layout, and holds the restored hand
      // drags when `ready` found gaps (Phase 5). Those rows are kept, not
      // re-written, so they keep their synced stamps. Only the skeleton fill
      // (and a revived dormant point, insert-only) is persisted. A kept point
      // whose position left meanwhile goes dormant, or is dropped when the
      // position was tombstoned (settleLayout).
      const settled = settleLayout(s.layout, s.dormant, view);
      const kept = s.layout;
      const layout = layoutFromResult(a.result, view, settled.live);
      const derived = [...layout.keys()].filter((id) => !kept.has(id));
      const next: GraphUi = {
        ...s,
        layout,
        stretch: stretchOf({ ...s, layout }),
        dormant: settled.dormant,
        layoutStatus: 'ready',
        pendingDeepLink: null,
      };
      const effects: GraphEffect[] =
        derived.length > 0 || settled.remove.length > 0 || settled.prune.length > 0
          ? [
              {
                kind: 'persistLayout',
                rows: rowsFor(layout, derived, isoOf(ctx)),
                remove: settled.remove,
                prune: settled.prune,
                push: false, // the skeleton is deterministic: every device derives it (D4)
              },
            ]
          : [];
      const laid: Step = { state: next, effects };
      // What is parked lands as it is, over a selection or a chip the learner
      // picked while the layout ran (round 18; SPEC's URL paragraph names the
      // window): `readyLink`'s rule cannot tell those here from what a Back
      // set (its one layer, its whole entry parked), nor from a choice a later
      // read must beat.
      const landed = andThen(laid, (t) => landOn(t, s.pendingDeepLink, ctx));
      // A link parked while the first layout ran: the user may have moved on
      // meanwhile, so what landed is written (adversarial review round 8).
      return landingWrite(s, landed);
    }

    case 'layout/drag': {
      if (!(s.arrange || s.isDesktop)) return same(s);
      if (!s.layout.has(a.id)) return same(s);
      const now = s.drag;
      if (now !== null && now.id === a.id && now.x === a.x && now.y === a.y) return same(s);
      return { state: { ...s, drag: { id: a.id, x: a.x, y: a.y } }, effects: NO_EFFECTS };
    }

    case 'arrange/moved': {
      if (!(s.arrange || s.isDesktop)) return same(s);
      if (!s.layout.has(a.id)) return same(s);
      const p = savedAt(s, drawnOf(view, s), a.id, { x: a.x, y: a.y });
      const layout = new Map(s.layout);
      layout.set(a.id, { x: p.x, y: p.y, source: 'user' });
      return {
        state: { ...s, layout, drag: null },
        effects: [
          // A hand drag travels to the other device (D4).
          {
            kind: 'persistLayout',
            rows: rowsFor(layout, [a.id], isoOf(ctx)),
            remove: [],
            prune: [],
            push: true,
          },
          haptic('tick'),
        ],
      };
    }

    case 'arrange/set': {
      if (s.arrange === a.on && s.menu === null) return same(s);
      if (a.on) return arranging(s);
      const ended: GraphUi = { ...arrangeEnded(s), menu: null, drag: null };
      if (ended.stretch === s.stretch) return { state: ended, effects: NO_EFFECTS };
      // Every station is drawn elsewhere: the whole map is shown again.
      const next = bump(ended);
      return { state: next, effects: [cameraFx(next.intent, { kind: 'overview' })] };
    }

    case 'arrange/auto': {
      if (s.arranging !== null || s.layoutStatus !== 'ready') return same(s);
      const intent = s.intent + 1;
      const layoutIntent = s.layoutIntent + 1;
      const mountedIds = [...s.mounted];
      const bulk = isBulk(mountedIds, view);
      const effects: GraphEffect[] = mountedIds.map((id) => ({
        kind: 'cluster',
        id,
        dir: 'out',
        n: childCount(id, view),
        bulk,
      }));
      effects.push(
        { kind: 'runSkeleton', intent: layoutIntent, input: skeletonInput(view) },
        {
          kind: 'schedule',
          intent,
          action: { type: 'arrange/stage', intent, stage: 'move' },
          delayMs: ARRANGE_MS.collapse,
        },
      );
      // The run closes the sheet, so `?t=` / `?p=` has to leave the URL with
      // it (as `chain/toggle` does): a stale query would re-open the sheet on
      // reload and turn the next Android back into a dead press.
      if (s.sheet !== null) effects.push(url(false));
      return {
        state: {
          ...s,
          intent,
          layoutIntent,
          arranging: { intent, stage: 'collapse', reopen: [...s.expanded], result: null },
          expanded: new Set(),
          sheet: null,
          chain: CHAIN_IDLE,
        },
        effects,
      };
    }

    case 'arrange/stage': {
      const run = s.arranging;
      if (run === null || run.intent !== a.intent) return same(s);
      if (a.stage === 'move') {
        if (run.stage !== 'collapse') return same(s);
        if (run.result === null) {
          return {
            state: { ...s, arranging: { ...run, stage: 'awaitLayout' } },
            effects: NO_EFFECTS,
          };
        }
        return beginMove(s, run, run.result, ctx);
      }
      if (run.stage !== 'move') return same(s);
      return open({ ...s, arranging: null }, run.reopen, ctx);
    }

    case 'node/tap': {
      const kind = kindOf(a.id, view);
      if (kind === null) return same(s);
      // A technique stands for the position it is in.
      if (picking(s)) return chainPick(s, positionOf(a.id, view), ctx, reduceCore);
      if (s.arrange) return same(s);
      if (s.menu !== null) return { state: { ...s, menu: null }, effects: NO_EFFECTS };
      if (kind === 'position') {
        // One no card of the Library stands for has no techniques to open: its
        // card says so (overlays/PositionCard.tsx).
        const closed = view.nodes.has(a.id) && !s.expanded.has(a.id);
        if (s.selected === a.id && !closed) return closePosition(s, a.id, ctx);
        if (closed) {
          return andThen(open(s, [a.id], ctx), (t) =>
            select(t, a.id, null, reveal(a.id, 'cluster'), ctx),
          );
        }
        return select(s, a.id, null, reveal(a.id, 'node'), ctx);
      }
      if (s.selected === a.id && s.sheet?.id === a.id) {
        return { state: bump({ ...s, sheet: null }), effects: [url(false), haptic('tick')] };
      }
      return navigateTo(s, a.id, 'none', ctx);
    }

    case 'node/doubleTap': {
      const kind = kindOf(a.id, view);
      if (kind === null) return same(s);
      const detail: CameraGoal = { kind: 'detail', id: a.id };
      // The classifier emits the FIRST tap at once (G2), so on a selected,
      // expanded position this action lands after a `node/tap` that collapsed
      // and deselected it. Re-selecting here makes the pair end selected AND
      // expanded (spec §9: a double tap never collapses). Chain picks and
      // Arrange mode own their taps, so they keep the plain zoom.
      if (kind === 'position' && s.chain.mode === null && !s.arrange) {
        const sheet = s.sheet?.id === a.id ? s.sheet : null;
        return andThen(open(s, [a.id], ctx), (t) =>
          // The first tap already ticked; one gesture, one haptic.
          withoutHaptics(select(t, a.id, sheet, detail, ctx)),
        );
      }
      const opened = kind === 'position' ? open(s, [a.id], ctx) : same(s);
      const next = bump(opened.state);
      return {
        state: next,
        effects: [...opened.effects, cameraFx(next.intent, detail)],
      };
    }

    case 'node/longPress': {
      if (s.arrange || view.nodes.get(a.id)?.kind !== 'position') return same(s);
      return { state: { ...s, menu: { id: a.id }, quickNav: false }, effects: [haptic('tick')] };
    }

    case 'pane/tap': {
      // Beside a station while an end is being picked: the pick goes on.
      if (s.chain.mode !== null || s.focus?.pathTo === true) return same(s);
      const peeled = peel(s, PANE_PEEL);
      return peeled === null ? same(s) : reduce(s, peeled, ctx);
    }

    case 'pane/doubleTap': {
      const next = bump(s);
      return {
        state: next,
        effects: [cameraFx(next.intent, { kind: 'fit', ids: fitIds(s, view) })],
      };
    }

    case 'menu/pick': {
      // 'focus' belongs to store/focus.ts and 'rehearse' to store/tour.ts
      // (without them the pick is inert).
      if (s.menu === null || a.item === 'focus' || a.item === 'rehearse') return same(s);
      if (a.item === 'arrange') return arranging(s);
      const id = s.menu.id;
      return select(s, id, sheetFor('position', id, s), reveal(id, 'node'), ctx);
    }

    case 'menu/dismiss':
      return s.menu === null ? same(s) : { state: { ...s, menu: null }, effects: NO_EFFECTS };

    case 'sheet/close': {
      if (s.sheet === null) return same(s);
      return { state: bump({ ...s, sheet: null }), effects: [url(false)] };
    }

    case 'sheet/detent': {
      if (s.sheet === null || s.sheet.detent === a.detent) return same(s);
      const next = bump({ ...s, sheet: { ...s.sheet, detent: a.detent } });
      return { state: next, effects: [cameraFx(next.intent, reveal(s.sheet.id, 'node'))] };
    }

    case 'sheet/openPosition': {
      if (view.nodes.get(a.id)?.kind !== 'position') return same(s);
      return select(s, a.id, sheetFor('position', a.id, s), reveal(a.id, 'node'), ctx);
    }

    case 'position/close': {
      if (kindOf(a.id, view) !== 'position') return same(s);
      const closed = closePosition(s, a.id, ctx);
      if (s.focus?.id !== a.id) return closed;
      return andThen(closed, (t) => composedReduce()(t, { type: 'focus/clear' }, ctx));
    }

    case 'navigate':
      return navigateTo(s, a.id, 'keep', ctx);

    case 'deeplink': {
      if (!s.ready || s.layoutStatus !== 'ready') {
        if (sameLink(s.pendingDeepLink, a.link)) return same(s);
        return { state: { ...s, pendingDeepLink: a.link }, effects: NO_EFFECTS };
      }
      return applyLink(s, a.link, ctx);
    }

    case 'popstate': {
      // A sheet the popped location names that the view does not have yet
      // cannot open: the one open closes instead, so Back off its entry is
      // never a dead press, and the target waits, parked (round 10).
      const sheetWaits =
        a.link.sheet !== null && s.sheet !== null && kindOf(a.link.sheet.id, view) === null;
      const layer: GraphAction | null = sheetWaits
        ? { type: 'sheet/close' }
        : actionForPopstate(a.link, s);
      // One layer per Back (`actionForPopstate`: the sheet, else the `#id`,
      // else the concepts); the rest of the entry is rewritten to what the
      // graph shows (`readLeavesMore`, round 21). A concept layer is a location
      // read's (`applyConcepts`): the known concepts replace the selection,
      // none included, and what they add opens (round 20); one the view does
      // not know waits parked below.
      const step =
        layer === null
          ? same(s)
          : layer.type === 'filters/concept'
            ? applyConcepts(s, layer.ids, ctx)
            : stripUrl(reduce(s, layer, ctx));
      // The popped location replaces what an older one left parked (a Back
      // off a link whose target never synced must not write it into this
      // entry), and what its one layer asks for that the view lacks waits as
      // a link's does: before the first layout, all of it (adversarial review
      // round 10), less what a quiz question holds (store/quiz.ts, round 29);
      // after it, that layer's part only (round 22).
      const parked =
        !s.ready || s.layoutStatus !== 'ready'
          ? hasLinkContent(a.link)
            ? a.link
            : null
          : backUnlanded(a.link, layer, sheetWaits, view);
      if (sameLink(step.state.pendingDeepLink, parked)) return step;
      return { state: { ...step.state, pendingDeepLink: parked }, effects: step.effects };
    }

    case 'filters/search': {
      // Until the new words are looked up, the map stays as the old ones left
      // it: no flash between two keys. Blank words find nothing.
      const found = a.value.trim() === '' ? null : s.found;
      if (s.filters.search === a.value && s.found === found) return same(s);
      return {
        state: { ...s, filters: { ...s.filters, search: a.value }, found },
        effects: NO_EFFECTS,
      };
    }

    case 'filters/found': {
      // An answer that comes after the words were cleared is nobody's.
      const ids = s.filters.search.trim() === '' ? null : a.ids;
      if (sameIds(ids, s.found)) return same(s);
      return { state: { ...s, found: ids }, effects: NO_EFFECTS };
    }

    case 'filters/show': {
      if (selectDimIds(s, view) === null) return same(s);
      const shown: GraphUi = { ...s, selected: null, sheet: null, menu: null };
      const step = showMatches(shown, ctx);
      const moved = s.selected !== null || s.sheet !== null;
      return { state: step.state, effects: moved ? [...step.effects, url(false)] : step.effects };
    }

    case 'filters/concept': {
      // Only the concept term changes: search and type are left as they are.
      // A concept the view does not know joins no filter (a stale chip), so
      // the filter only ever holds concepts the view knows (rounds 12-14; a
      // Back's concept layer goes through `applyConcepts`, which keeps the
      // same rule and parks the unknown ones).
      const conceptIds = normalizeConceptIds(a.ids).filter((id) =>
        view.concepts.some((c) => c.id === id),
      );
      if (sameConceptIds(conceptIds, s.filters.conceptIds)) return same(s);
      const step = showMatches({ ...s, filters: { ...s.filters, conceptIds } }, ctx);
      return { state: step.state, effects: [...step.effects, url(false)] };
    }

    case 'filters/type': {
      if (s.filters.type === a.value) return same(s);
      return showMatches({ ...s, filters: { ...s.filters, type: a.value } }, ctx);
    }

    case 'filters/clear': {
      // One step to the search alone (if any), so no narrower filter opens
      // its matches on the way (adversarial review round 17: two actions
      // bulk-expanded the type's clusters in between).
      const hadConcepts = s.filters.conceptIds.length > 0;
      if (!hadConcepts && s.filters.type === null) return same(s);
      const step = showMatches(
        { ...s, filters: { ...s.filters, conceptIds: [], type: null } },
        ctx,
      );
      return hadConcepts ? { state: step.state, effects: [...step.effects, url(false)] } : step;
    }

    case 'quickNav/set': {
      if (s.quickNav === a.open && s.menu === null) return same(s);
      return { state: { ...s, quickNav: a.open, menu: null }, effects: NO_EFFECTS };
    }

    case 'chain/toggle': {
      // What to tap, and the way out, are the mode bar's (learn/ModeBar.tsx).
      if (s.chain.mode !== null) {
        return { state: { ...s, chain: CHAIN_IDLE }, effects: [haptic('tick')] };
      }
      if (s.quiz !== null) return same(s);
      // Both ends are picked on the whole map, with nothing else in hand.
      const plain: GraphUi = {
        ...arrangeEnded(s),
        focus: withoutPath(s.focus),
        recall: s.recall.pending === null ? s.recall : { ...s.recall, pending: null },
      };
      return andThen(overview(plain, ctx), (t) => ({
        state: { ...t, chain: { ...CHAIN_IDLE, mode: 'pickStart' } },
        effects: NO_EFFECTS,
      }));
    }

    case 'chain/step': {
      // Phase 2 alias (spec §2.4): the tour's Reveal-or-Next / Prev.
      const tour = s.tour;
      if (tour === null) return same(s);
      const alias: GraphAction =
        a.delta === -1
          ? { type: 'tour/prev' }
          : { type: tour.phase === 'ask' ? 'tour/reveal' : 'tour/next' };
      return reduce(s, alias, ctx);
    }

    case 'expandAll':
      return open(s.menu === null ? s : { ...s, menu: null }, view.positionIds, ctx);

    case 'collapseAll':
      return close(s.menu === null ? s : { ...s, menu: null }, [...s.expanded], ctx);

    case 'overview':
      return overview(s, ctx);

    case 'cluster/settled': {
      if (a.value !== 0 || s.expanded.has(a.id) || !s.mounted.has(a.id)) return same(s);
      return { state: { ...s, mounted: without(s.mounted, a.id) }, effects: NO_EFFECTS };
    }

    case 'camera/settled':
      // Stale stamps are dropped; a current one arms the tour's pacing (store/tour.ts).
      return same(s);

    case 'camera/request': {
      const next = bump(s);
      return { state: next, effects: [cameraFx(next.intent, a.goal)] };
    }

    case 'tier/set':
      return s.tier === a.tier ? same(s) : { state: { ...s, tier: a.tier }, effects: NO_EFFECTS };

    case 'viewport/set': {
      const aspect = a.aspect ?? s.aspect;
      if (s.isDesktop === a.isDesktop) {
        if (aspect === s.aspect) return same(s);
        const turned: GraphUi = { ...s, aspect };
        return { state: { ...turned, stretch: stretchOf(turned) }, effects: NO_EFFECTS };
      }
      const changed: GraphUi = {
        ...s,
        isDesktop: a.isDesktop,
        aspect,
        sheet: s.sheet === null ? null : { ...s.sheet, detent: 'half' },
      };
      const resized: GraphUi = { ...changed, stretch: stretchOf(changed) };
      if (s.selected === null) return { state: resized, effects: NO_EFFECTS };
      const next = bump(resized);
      return { state: next, effects: [cameraFx(next.intent, reveal(s.selected, 'node'))] };
    }

    case 'structure/reconcile': {
      const alive = new Set(view.positionIds);
      const known = (id: string): boolean => view.nodes.has(id) || alive.has(id);
      const expanded = keep(s.expanded, (id) => alive.has(id));
      const mounted = keep(s.mounted, (id) => alive.has(id));
      const selected = s.selected !== null && known(s.selected) ? s.selected : null;
      const sheet = s.sheet !== null && known(s.sheet.id) ? s.sheet : null;
      const focus = s.focus !== null && known(s.focus.id) ? s.focus : null;
      const menu = s.menu !== null && known(s.menu.id) ? s.menu : null;
      const history = s.history.every(known) ? s.history : s.history.filter(known);
      const chainEnded = s.chain.mode === 'playing';
      // A concept the view no longer knows leaves the filter, and no cluster
      // opens (`knownConcepts`; adversarial review rounds 13 to 16).
      const filters = knownConcepts(s.filters, view);

      const effects: GraphEffect[] = [];
      let layoutIntent = s.layoutIntent;
      let arranging = s.arranging;
      // A skeleton in flight was computed for the old structure: run it again.
      const rerun =
        s.layoutStatus === 'loading' ||
        (arranging !== null &&
          (arranging.stage === 'collapse' || arranging.stage === 'awaitLayout'));
      if (rerun) {
        layoutIntent += 1;
        effects.push({ kind: 'runSkeleton', intent: layoutIntent, input: skeletonInput(view) });
        if (arranging !== null) arranging = { ...arranging, result: null };
      }
      let layout = s.layout;
      let dormant = s.dormant;
      if (s.layoutStatus === 'ready') {
        // A position that left without a tombstone keeps its point dormant
        // (and its synced row); one that came back gets its dormant point
        // back, re-written insert-only in case a derived row was pruned.
        const settled = settleLayout(s.layout, s.dormant, view);
        const next = settled.live;
        const placed = placeMissing(next, view);
        const { revived, remove, prune } = settled;
        if (revived.length > 0 || remove.length > 0 || prune.length > 0 || placed.length > 0) {
          layout = next;
          dormant = settled.dormant;
          effects.push({
            kind: 'persistLayout',
            rows: rowsFor(next, [...revived, ...placed], isoOf(ctx)),
            remove,
            prune,
            push: false, // derived placement + prune stay local (D4)
          });
        }
      }

      let reconciled: Step;
      if (
        expanded === s.expanded &&
        mounted === s.mounted &&
        selected === s.selected &&
        sheet === s.sheet &&
        focus === s.focus &&
        menu === s.menu &&
        history === s.history &&
        filters === s.filters &&
        !chainEnded &&
        layout === s.layout && // `dormant` only ever moves with `layout`
        !rerun
      ) {
        reconciled = same(s);
      } else {
        if (selected !== s.selected || sheet !== s.sheet) effects.push(url(false));
        if (chainEnded) effects.push(toast('The map changed: chain ended'));
        reconciled = {
          state: {
            ...s,
            expanded,
            mounted,
            selected,
            sheet,
            focus,
            menu,
            history,
            filters,
            chain: chainEnded ? CHAIN_IDLE : s.chain,
            layout,
            // A position placed here changes the map's shape (review 2026-12-17).
            stretch: layout === s.layout ? s.stretch : stretchOf({ ...s, layout }),
            dormant,
            layoutIntent,
            arranging,
          },
          effects,
        };
      }
      // A link that named something the old view did not have (applyLink
      // parked it) lands now if the new view has it. Before the layout is
      // ready the parked link belongs to `layout/ready` instead.
      const parked = reconciled.state.pendingDeepLink;
      if (parked === null || !s.ready || s.layoutStatus !== 'ready') return reconciled;
      // The location may have moved on while the link waited: write what
      // landed (adversarial review round 7: the bar kept the old `#<id>`).
      return landingWrite(
        s,
        andThen(reconciled, (t) => applyLink(t, parked, ctx, true)),
      );
    }

    case 'concepts/reconcile': {
      // A sync added or dropped a concept: one the view no longer knows leaves
      // the filter, and a parked link's concepts the view now knows land
      // (adversarial review round 14: a sync that moved no structure sent no
      // reconcile, so neither happened).
      const filters = knownConcepts(s.filters, view);
      const pruned = same(filters === s.filters ? s : { ...s, filters });
      const parked = pruned.state.pendingDeepLink;
      if (parked === null || parked.conceptIds.length === 0) return pruned;
      if (!s.ready || s.layoutStatus !== 'ready') return pruned;
      return landingWrite(
        s,
        andThen(pruned, (t) => applyLink(t, parked, ctx, true)),
      );
    }

    case 'peel': {
      const peeled = peel(s);
      return peeled === null ? same(s) : reduce(s, peeled, ctx);
    }

    case 'focus/clear':
      return s.focus === null ? same(s) : { state: { ...s, focus: null }, effects: NO_EFFECTS };

    case 'selection/clear': {
      if (s.selected === null) return same(s);
      return { state: bump({ ...s, selected: null, sheet: null }), effects: [url(false)] };
    }

    case 'expansion/close':
      return close(s, [a.id], ctx);
  }
}

/** The chain player waits for a start or an end. */
const picking = (s: Pick<GraphUi, 'chain'>): boolean =>
  s.chain.mode === 'pickStart' || s.chain.mode === 'pickEnd';

const withoutPath = (focus: GraphUi['focus']): GraphUi['focus'] =>
  focus?.pathTo === true ? { id: focus.id, degree: focus.degree } : focus;

/** The strip of `id` closes, and nothing of it stays selected or open in a sheet. */
function closePosition(s: GraphUi, id: string, ctx: Ctx): Step {
  const inIt = (other: string | undefined | null): boolean =>
    other !== undefined && other !== null && positionOf(other, ctx.view) === id;
  const closed = close(s, [id], ctx);
  const next = bump({
    ...closed.state,
    selected: inIt(s.selected) ? null : s.selected,
    sheet: inIt(s.sheet?.id) ? null : s.sheet,
  });
  const effects = [...closed.effects, url(false), haptic('tick')];
  // Opening dived into it; with the last one closed, a phone comes back up to
  // the whole map.
  if (!s.isDesktop && next.expanded.size === 0) {
    effects.push(cameraFx(next.intent, { kind: 'overview' }));
  }
  return { state: next, effects };
}

/**
 * Arrange mode: a drag moves the positions, on the whole map in sight (a place
 * is chosen among the others). An end still to pick is no longer asked for, and
 * on a phone what covers the map goes.
 */
/**
 * Arrange ends. Its drops kept the stretch, so nothing moved under the finger;
 * now nothing is, and it is worked out again from the layout as dropped, so
 * what is drawn is what a reload draws (review 2026-12-17).
 */
function arrangeEnded(s: GraphUi): GraphUi {
  if (!s.arrange) return s;
  return { ...s, arrange: false, stretch: stretchOf(s) };
}

function arranging(s: GraphUi): Step {
  // Not under a rehearsal's or a quiz's card, where its Done would have no
  // place (review 2026-12-17): the tools say so; a menu that asked closes.
  if (!s.arrange && (s.tour !== null || s.quiz !== null)) {
    return {
      state: s.menu === null ? s : { ...s, menu: null },
      effects: [toast('Arrange: not during a rehearsal or a quiz')],
    };
  }
  // A recall card that asks holds the bottom of the map, where Arrange's Done
  // goes: the question goes, as for a rehearsal, with its still-masked
  // selection, which the URL would name once no card holds it back
  // (enterMode 'tour'; review 2026-12-17).
  const pending = s.recall.pending;
  const asking = pending !== null && pending.phase === 'ask' && pending.id === s.selected;
  const state: GraphUi = {
    ...s,
    arrange: true,
    menu: null,
    drag: null,
    sheet: s.isDesktop ? s.sheet : null,
    quickNav: s.isDesktop && s.quickNav,
    focus: withoutPath(s.focus),
    chain: picking(s) ? CHAIN_IDLE : s.chain,
    recall: pending === null ? s.recall : { ...s.recall, pending: null },
    selected: asking ? null : s.selected,
  };
  if (s.arrange) return { state, effects: NO_EFFECTS };
  const next = bump(state);
  const effects: GraphEffect[] = [haptic('tick'), cameraFx(next.intent, { kind: 'overview' })];
  if (state.sheet !== s.sheet) effects.push(url(false));
  return { state: next, effects };
}

/**
 * The whole map, plain: what was open closes, what was selected or focused is
 * let go. A step, a question, a card, a drag or an end still to pick stays as
 * it is: then only the camera moves.
 */
function overview(s: GraphUi, ctx: Ctx): Step {
  const held =
    s.tour !== null ||
    s.quiz !== null ||
    s.arrange ||
    s.recall.pending !== null ||
    s.focus?.pathTo === true;
  const steps: GraphAction[] = [];
  if (!held) {
    if (s.menu !== null) steps.push({ type: 'menu/dismiss' });
    if (s.quickNav) steps.push({ type: 'quickNav/set', open: false });
    if (s.focus !== null) steps.push({ type: 'focus/clear' });
    if (s.selected !== null) steps.push({ type: 'selection/clear' });
    if (s.sheet !== null) steps.push({ type: 'sheet/close' });
    steps.push({ type: 'collapseAll' });
  }
  steps.push({ type: 'camera/request', goal: { kind: 'overview' } });
  const run = composedReduce();
  return steps.reduce<Step>((step, action) => andThen(step, (t) => run(t, action, ctx)), {
    state: s,
    effects: [haptic('tick')],
  });
}

const sameIds = (a: ReadonlySet<string> | null, b: ReadonlySet<string> | null): boolean =>
  a === b || (a !== null && b !== null && a.size === b.size && [...a].every((id) => b.has(id)));

/**
 * `reduceCore` behind the active mode slices, in priority order (spec §2.5):
 * each slice receives the rest of the chain as its `core`. Built once per
 * `registryVersion()`: the lazy slices registering (store/registry.ts) is the
 * only thing that changes it, so a dispatch pays one integer compare.
 */
let composed: CoreReduce = reduceCore;
let composedAt = -1;

function composedReduce(): CoreReduce {
  const version = registryVersion();
  if (version !== composedAt) {
    composed = activeSlices().reduceRight<CoreReduce>(
      (next, slice) => (s, a, ctx) => slice(s, a, ctx, next) ?? next(s, a, ctx),
      reduceCore,
    );
    composedAt = version;
  }
  return composed;
}

/**
 * The filter without the concepts the view no longer knows (adversarial
 * review rounds 13 and 14), the same object when it knows them all. The
 * prune opens no cluster, so pruning never re-opens one the learner
 * collapsed: a collapsed position holding a match stays lit (the dim
 * channel, `buildModel`), so what the filter's other terms match still shows
 * (rounds 14 to 16: expanding matches here re-opened such clusters, path
 * after path). What a sync lands opens what it brings (`applyLink`).
 */
function knownConcepts(filters: GraphFilterState, view: GraphView): GraphFilterState {
  const conceptIds = filters.conceptIds.filter((id) => view.concepts.some((c) => c.id === id));
  return conceptIds.length === filters.conceptIds.length ? filters : { ...filters, conceptIds };
}

/**
 * The link `ready` lands: what the last location read parked (the screen's
 * mount read), else the bar it reads — less what the learner chose before
 * `ready`, as the toolbar, quick-nav and the filters are live: a selection of
 * theirs is the target, and a concept they picked keeps the link's concepts
 * out (adversarial review rounds 12 to 14).
 */
function readyLink(s: GraphUi, bar: DeepLink | null): DeepLink | null {
  const link = hasLinkContent(s.pendingDeepLink) ? s.pendingDeepLink : bar;
  if (link === null) return null;
  const chose = s.selected !== null;
  const picked = s.filters.conceptIds.length > 0;
  if (!chose && !picked) return link;
  return {
    hashId: chose ? s.selected : link.hashId,
    sheet: chose ? null : link.sheet,
    nav: link.nav,
    conceptIds: picked ? [] : link.conceptIds,
  };
}

/**
 * Actions whose state FOLLOWS the location: they write nothing back when it
 * already says what the graph shows (spec §2.5). `syncUrl` rewrites the entry
 * when it names a masked selection and when the read leaves the graph showing
 * other than it says with nothing parked (`readLeavesMore`: a Back's one layer,
 * a link that leaves the chips alone, a sheet a `#<technique>` opens; round
 * 21), and a parked link's landing writes — `layout/ready`'s, and `ready`'s
 * when it lands what a link read parked rather than the bar it reads (rounds 7
 * to 14).
 */
const LINK_ACTIONS: ReadonlySet<GraphAction['type']> = new Set([
  'ready',
  'layout/ready',
  'deeplink',
  'popstate',
]);

/** The link a link action landed: its own, or what a link read parked before it. */
function landedLink(before: GraphUi, a: GraphAction): DeepLink | null {
  switch (a.type) {
    case 'ready':
      return readyLink(before, a.link);
    case 'deeplink':
    case 'popstate':
      return a.link;
    case 'layout/ready':
      return before.pendingDeepLink;
    default:
      return null;
  }
}

/** Whether a link's location names `id` (`#<id>` or its sheet). */
const linkNames = (link: DeepLink | null, id: string | null): boolean =>
  id !== null && link !== null && (link.hashId === id || link.sheet?.id === id);

/**
 * The URL follows state that many transitions change without a `url` effect
 * of their own: `?nav=tonight` is in it exactly while quick-nav shows Tonight
 * (the long-press menu, a tour started from the Tonight tab, a quiz or a chain
 * pick close the panel, and a stale `?nav=tonight` would re-open it on the
 * next Activity show, refresh or share); `#<id>` is out of it while the
 * selection's name is asked about (`selectionHidden`: a tour step that turns
 * to ask, or to show, the selected technique, round 6). So whenever the URL
 * the state reads changes and nothing else writes it, a rewrite follows
 * (round 11). A link action writes nothing back when the location already
 * says what the graph shows. It rewrites the entry when the location names
 * the selection now asked about (Back onto an entry written before the tour
 * asked it, rounds 7 and 8), and when a location read leaves the graph showing
 * other than it says with nothing parked (`readLeavesMore`, round 21). Each is
 * a rewrite of the current entry, never a history move (`rewriteUrl`: a pop
 * there bounced a Forward press, round 8). A Back across router entries
 * writes nothing: the screen reads its entry as a link right after, and that
 * read writes (`crosses`).
 */
function syncUrl(before: GraphUi, a: GraphAction, step: Step): Step {
  // A Back across router entries leaves the bar on its entry for the read as a
  // link that follows it, which writes as a link's does (cloud-lows review
  // round 3: rewritten first, the read wrote nothing when its link matched).
  if (a.type === 'popstate' && a.crosses === true) return stripUrl(step);
  if (step.effects.some((fx) => fx.kind === 'url')) return step;
  const rewrite = LINK_ACTIONS.has(a.type)
    ? (selectionHidden(step.state) && linkNames(landedLink(before, a), step.state.selected)) ||
      readLeavesMore(before, a, step.state)
    : !Object.is(before, step.state) && urlForState(before) !== urlForState(step.state);
  return rewrite ? { state: step.state, effects: [...step.effects, rewriteUrl] } : step;
}

/**
 * A location read — a link, an Activity show, Back or Forward, the first read
 * `ready` lands — after which the graph shows other than the location says,
 * with nothing of it parked: a link that names no concept leaves the chips
 * alone (and an open sheet, unless it names another target), a sheet wins over
 * the `#id`, a sheet link selects its technique and a `#<technique>` opens its
 * sheet, and a Back applies one layer of its entry
 * (`actionForPopstate`: its sheet, else its `#id`, else its concepts). The
 * entry is rewritten to what the graph shows, so the next Activity show
 * changes nothing (adversarial review round 21: Back off a sheet left the base
 * entry's `#id` in the bar under another selection); a refresh or a share
 * reads it cold, and a cold `#<technique>` opens its sheet. A part parked — a
 * Back's only from its one layer (`backUnlanded`, round 22) — keeps its
 * location's bar until it lands or the graph writes the bar: any later write,
 * a quiz holding part of the read (store/quiz.ts `unheld`, round 24), the
 * rewrite of an entry naming a selection now asked about; the tab bar's bare
 * `/graph` is the runner's to rewrite (`showUrl`).
 */
function readLeavesMore(before: GraphUi, a: GraphAction, s: GraphUi): boolean {
  if (a.type !== 'deeplink' && a.type !== 'popstate' && a.type !== 'ready') return false;
  // A second `ready` is a no-op, and stays one.
  if (a.type === 'ready' && before.ready) return false;
  if (s.pendingDeepLink !== null) return false;
  const link = a.link ?? NO_LINK;
  if (a.type === 'deeplink' && !hasLinkContent(link)) return false;
  return urlForState(s) !== urlForLink(link);
}

/**
 * What of a Back's one layer the view cannot land yet, parked until a sync
 * brings it: its target — a sheet the view does not have (closing the open
 * one, `sheetWaits`, or opening one, a technique's `navigate` or a position's
 * `sheet/openPosition`) with its `#id`, or an `#id` it does not have — or the
 * concepts it does not know. The entry's other layers are no Back's to apply,
 * so nothing of them waits (adversarial review round 22: parking the whole
 * entry's unknown parts kept its other layers in the bar under the state the
 * Back left — a recall-masked `#id` among them — and landed them later; round
 * 23: a sheet layer with no sheet open parked nothing). An entry naming
 * another `#id` than its sheet (`?t=a#b`, written by hand: the graph writes
 * none) keeps it in the bar while the sheet waits. A Back that crosses router
 * entries (the location key changes) writes nothing, and the screen's pop
 * handler then reads the entry it landed on as a link (`crosses`), which
 * applies it as a link does.
 */
function backUnlanded(
  link: DeepLink,
  layer: GraphAction | null,
  sheetWaits: boolean,
  view: GraphView,
): DeepLink | null {
  const part = unlandedPart(link, view);
  if (part === null || layer === null) return null;
  if (sheetWaits || layer.type === 'navigate' || layer.type === 'sheet/openPosition') {
    if (part.sheet === null && part.hashId === null) return null;
    return { ...part, conceptIds: [] };
  }
  if (layer.type === 'filters/concept' && part.conceptIds.length > 0) {
    return { ...NO_LINK, conceptIds: part.conceptIds };
  }
  return null;
}

/** A location that names nothing (a bare `/graph`). */
const NO_LINK: DeepLink = { hashId: null, conceptIds: [], sheet: null, nav: null };

/**
 * Whatever moved the stations (a strip that opened or closed, an auto-arrange,
 * a drop, a phone turned sideways), they slide there: the one place that says
 * so, from what was drawn before the action to what is drawn after it. A
 * station under the finger is already where it is; its drop slides the rest.
 */
function withMoves(before: GraphUi, step: Step, ctx: Ctx): Step {
  const s = step.state;
  if (before.layoutStatus !== 'ready' || s.layoutStatus !== 'ready' || s.drag !== null) return step;
  // A peeled layer went through here already (`peel`, `pane/tap`, a Back).
  if (step.effects.some((fx) => fx.kind === 'moveNodes')) return step;
  const from = drawnOf(ctx.view, before);
  const to = drawnOf(ctx.view, s);
  if (from === to && before.drag === null) return step;
  const was = new Map(from.at);
  if (before.drag !== null) was.set(before.drag.id, before.drag);
  const moves = planArrange(was, to.at);
  if (moves.length === 0) return step;
  const folds = from.closed === to.closed ? { from: from.folds, to: to.folds } : null;
  const ms = folds === null ? ARRANGE_MS.move : ARRANGE_MS.fold;
  return { state: s, effects: [...step.effects, { kind: 'moveNodes', moves, folds, ms }] };
}

/**
 * The graph reducer: Phase 2 slices, then Phase 1 (spec §2.5); then the
 * recall re-mask, whichever slice reduced the action (store/helpers.ts
 * `remaskOutOfSight`), the moves, then the URL sync.
 */
export function reduce(s: GraphUi, a: GraphAction, ctx: Ctx): Step {
  return syncUrl(s, a, withMoves(s, remaskOutOfSight(composedReduce()(s, a, ctx)), ctx));
}

// ─── Peel (Escape / back / pane tap) ─────────────────────────────────────────

/**
 * The layers `peel` walks in state `s` (spec §2.4): a tour peels only its
 * transient layers and then exits, a quiz exits; otherwise the full order.
 */
export function peelLayers(s: GraphUi): readonly Layer[] {
  if (s.tour !== null) return TOUR_PEEL;
  if (s.quiz !== null) return QUIZ_PEEL;
  return PEEL_ORDER;
}

/** The first peelable layer of `layers`, in order, as the action that peels it; null when nothing is. */
export function peel(s: GraphUi, layers: readonly Layer[] = peelLayers(s)): GraphAction | null {
  for (const layer of layers) {
    switch (layer) {
      case 'menu':
        if (s.menu !== null) return { type: 'menu/dismiss' };
        break;
      case 'quickNav':
        if (s.quickNav) return { type: 'quickNav/set', open: false };
        break;
      case 'recallCard':
        // Any card, a grading one too: its write stays tracked in
        // `recall.writes` (adversarial review round 3), so the skip loses no
        // grade, and Escape never reaches past the card to its cluster.
        if (s.recall.pending !== null) return { type: 'recall/skip' };
        break;
      case 'pathPreview':
        if (s.pathPreview !== null) return { type: 'preview/clear' };
        break;
      case 'sheet':
        if (s.sheet !== null) return { type: 'sheet/close' };
        break;
      case 'tourSummary':
        if (s.tour?.summary === true) return { type: 'tour/closeSummary' };
        break;
      case 'focus':
        // The end being picked first: the focus it starts from stays.
        if (s.focus?.pathTo === true) return { type: 'focus/pathTo', on: false };
        if (s.focus !== null) return { type: 'focus/clear' };
        break;
      case 'search':
        if (s.filters.search !== '') return { type: 'filters/search', value: '' };
        break;
      case 'selection':
        if (s.selected !== null) return { type: 'selection/clear' };
        break;
      case 'expansion': {
        const last = lastOf(s.expanded);
        if (last !== null) return { type: 'expansion/close', id: last };
        break;
      }
      case 'chain':
        if (s.tour !== null) return { type: 'tour/exit' };
        if (s.chain.mode !== null) return { type: 'chain/toggle' };
        break;
      case 'quiz':
        if (s.quiz !== null) return { type: 'quiz/exit' };
        break;
      case 'recall':
        if (s.recall.on) return { type: 'recall/toggle', on: false };
        break;
      case 'lens':
        if (s.lens) return { type: 'lens/toggle' };
        break;
      case 'arrange':
        if (s.arrange) return { type: 'arrange/set', on: false };
        break;
    }
  }
  return null;
}

// ─── Selectors ───────────────────────────────────────────────────────────────

/** Ids that stay lit (null = no filter active) — computed once per model build. */
export function selectDimIds(
  s: Pick<GraphUi, 'filters' | 'found'>,
  view: Pick<GraphView, 'nodes' | 'concepts'>,
): ReadonlySet<string> | null {
  return composedMatchIds(selectAppliedFilters(s), view.nodes, view.concepts);
}
