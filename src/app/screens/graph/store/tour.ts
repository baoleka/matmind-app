/**
 * Flow rehearsal — the tour slice (Phase 2 spec §2.6 "Tour", REQ-tour-*,
 * plan L5 honest logging) — PURE.
 *
 * A tour plays a chain route one step at a time: ask ("what comes next from
 * here?") → reveal → next. It is present exactly while
 * `chain.mode === 'playing'` (the Phase 1 chain keeps startId / steps /
 * index / startedAtMs; `TourUi` holds the rest).
 *
 * - Pacing is intent-epoch driven: a `tour/tick` is scheduled on
 *   `camera/settled` (the countdown starts when the step is on screen) or
 *   when pacing / resume re-arms it, stamped with the current `intent`; any
 *   manual reveal / next / prev / branch / pause bumps `intent`, so the old
 *   tick is dropped by the guard — no timer registry, no cancel effect.
 * - Logging is honest: `rehearsal_log` only when ≥ 1 step was revealed,
 *   duration without paused time (an ongoing pause included), and
 *   `technique_id = steps[0].tech` for drill tours only.
 * - Grades from the summary go through `recordReviews` (sequential
 *   `repo.recordReview`, 4 / 1) — never predicted, never gated here.
 *
 * While a tour is on, every action this slice does not own still passes
 * through it: the rest of the chain reduces it, and the slice then keeps
 * the tour consistent (a chain the core ended ends the tour; a technique
 * sheet opening pauses pacing for the video, closing it resumes).
 */
import { pluralNoun } from '../../../../shared/plural';
import { buildChainRoute, chainHighlight, type ChainStep } from '../graphLogic';
import type {
  Ctx,
  GraphAction,
  GraphEffect,
  GraphUi,
  Slice,
  Step,
  TourPause,
  TourUi,
} from '../graphStore';
import { qualityFor, type Quality } from '../learn/grades';
import { RIPPLE, rippleHops } from '../learn/ripple';
import { routeEdges, tourAlternatives } from '../learn/tour';
import { TOUR, gradedCount, nudgeDue, tourDurationS } from '../learn/tourClock';
import { rehearseFrom, tourBranch } from '../learn/tourPlan';
import { enterMode } from './enterMode';
import { quizEndFx } from './quiz';
import {
  CHAIN_IDLE,
  bump,
  cameraFx,
  haptic,
  nameOf,
  open,
  same,
  stepIds,
  toast,
  url,
} from './helpers';

// ─── Small constructors ──────────────────────────────────────────────────────

const FADE: GraphEffect = { kind: 'fade' };

const draw = (edgeIds: string[], mode: 'in' | 'reset'): GraphEffect => ({
  kind: 'drawPath',
  edgeIds,
  mode,
});

/**
 * One fit per step over [pos, tech, next], never below the legible zoom:
 * `keep` holds the position's strip (the ghosted technique and the dimmed
 * alternatives a tap branches to) on screen when the next position is too
 * far to share the frame (motion/camera.ts `STRIP_LEGIBLE_ZOOM`).
 */
const fitStep = (intent: number, step: ChainStep): GraphEffect =>
  cameraFx(intent, {
    kind: 'fit',
    ids: stepIds(step),
    keep: stepIds({ ...step, next: null }),
  });

/** A step's own `pe_` / `le_` edges (what one reveal draws). */
function stepEdges(step: ChainStep): string[] {
  const ids: string[] = [];
  if (step.pos !== null) ids.push(`pe_${step.pos}__${step.tech}`);
  if (step.next !== null) ids.push(`le_${step.tech}__${step.next}`);
  return ids;
}

const routeOf = (s: GraphUi): string[] => routeEdges(s.chain.startId ?? '', s.chain.steps);

function addTo<T>(set: ReadonlySet<T>, v: T): ReadonlySet<T> {
  if (set.has(v)) return set;
  const next = new Set(set);
  next.add(v);
  return next;
}

function removeFrom<T>(set: ReadonlySet<T>, v: T): ReadonlySet<T> {
  if (!set.has(v)) return set;
  const next = new Set(set);
  next.delete(v);
  return next;
}

/** Paused time so far, the ongoing pause included. */
export function pausedSoFar(tour: TourUi, nowMs: number): number {
  return tour.pausedMs + (tour.pausedAtMs === null ? 0 : Math.max(0, nowMs - tour.pausedAtMs));
}

/** Honest duration (L5), whole seconds ≥ 1. */
function durationOf(s: GraphUi, tour: TourUi, nowMs: number): number {
  return tourDurationS(nowMs, s.chain.startedAtMs, pausedSoFar(tour, nowMs));
}

/**
 * Drill tours — every DRILL of `steps[0].tech` (Tonight's "Rehearse chain",
 * the quiz's drill, a technique's "Rehearse from here") — log against the
 * drilled technique (spec §6); others log none.
 */
function techniqueIdOf(s: GraphUi, tour: TourUi): string | null {
  return tour.origin === 'drill' ? (s.chain.steps[0]?.tech ?? null) : null;
}

/** The fresh tour a `tour/start` builds. */
function freshTour(origin: TourUi['origin'], target: string): TourUi {
  return {
    phase: 'ask',
    pacing: { auto: false, seconds: TOUR.pacingDefault },
    paused: new Set(),
    pausedAtMs: null,
    pausedMs: 0,
    loop: false,
    loops: 0,
    marks: new Map(),
    revealedIdx: new Set(),
    shownTo: -1,
    nudged: false,
    origin,
    target,
    truncated: false,
    summary: false,
    grading: null,
  };
}

/** `schedule` the next pacing tick when the tour is auto-paced and nothing holds it (spec §2.6 `armPacing`). */
function armPacing(next: GraphUi): GraphEffect[] {
  const tour = next.tour;
  if (tour === null || !tour.pacing.auto || tour.paused.size > 0 || tour.summary) return [];
  return [
    {
      kind: 'schedule',
      intent: next.intent,
      action: { type: 'tour/tick', intent: next.intent },
      delayMs: tour.pacing.seconds * 1000,
    },
  ];
}

/** The 10-minute nudge (REQ-tour-11): once, on unpaused time, checked on every reveal / next. */
function withNudge(step: Step, ctx: Ctx): Step {
  const tour = step.state.tour;
  if (tour === null) return step;
  if (!nudgeDue(ctx.nowMs, step.state.chain.startedAtMs, pausedSoFar(tour, ctx.nowMs), tour.nudged))
    return step;
  return {
    state: { ...step.state, tour: { ...tour, nudged: true } },
    effects: [
      ...step.effects,
      {
        kind: 'toastAction',
        message: '10 minutes, good session. Finish?',
        label: 'Finish',
        action: { type: 'tour/finish' },
        ms: 6000,
      },
    ],
  };
}

function pauseTour(tour: TourUi, by: TourPause, nowMs: number): TourUi {
  if (tour.paused.has(by)) return tour;
  return { ...tour, paused: addTo(tour.paused, by), pausedAtMs: tour.pausedAtMs ?? nowMs };
}

function resumeTour(tour: TourUi, by: TourPause, nowMs: number): TourUi {
  if (!tour.paused.has(by)) return tour;
  const paused = removeFrom(tour.paused, by);
  if (paused.size > 0) return { ...tour, paused };
  return { ...tour, paused, pausedMs: pausedSoFar(tour, nowMs), pausedAtMs: null };
}

// ─── Transitions ─────────────────────────────────────────────────────────────

const noChainFrom = (id: string, ctx: Ctx): GraphEffect =>
  toast(`No chain from ${nameOf(ctx.view, id)} yet`);

function start(s: GraphUi, a: Extract<GraphAction, { type: 'tour/start' }>, ctx: Ctx): Step {
  if (s.arrange) return same(s);
  let steps: ChainStep[] = a.steps ?? [];
  if (a.steps === undefined) {
    const route = buildChainRoute(a.startId, a.targetId, ctx.view.elements, ctx.view.nodes);
    if (route.kind === 'ok') steps = route.steps;
  }
  const first = steps[0];
  if (first === undefined) return { state: s, effects: [noChainFrom(a.startId, ctx)] };
  const entered: GraphUi = {
    ...enterMode(s, 'tour'),
    chain: { mode: 'playing', startId: a.startId, steps, index: 0, startedAtMs: ctx.nowMs },
    tour: freshTour(a.origin, a.targetId),
  };
  const opened = open(entered, chainHighlight(a.startId, steps).nodeIds, ctx);
  const state = bump(opened.state);
  const effects: GraphEffect[] = [FADE];
  // The mode closed the sheet (`?t=` / `?p=`) or dropped the recall card's
  // masked selection: the URL follows.
  if (s.sheet !== null || s.selected !== state.selected) effects.push(url(false));
  effects.push(...opened.effects);
  // A tour already running ends by the exit rule: its route resets and
  // its rehearsal is offered, never dropped silently. A quiz the tour ends
  // (the results' drill) gives its own exit: its answer edges reset, its
  // answered count (B3).
  if (s.tour !== null) effects.push(...endedFx(s, s.tour, ctx));
  if (s.quiz !== null) effects.push(...quizEndFx(s.quiz));
  effects.push(draw(routeEdges(a.startId, steps), 'reset'), fitStep(state.intent, first));
  return { state, effects };
}

/**
 * "Rehearse from here" (plan §4.6, follow-up B5): a tour from ANY position
 * or technique to the A-game finish `rehearseFrom` picks. Refused (the
 * state untouched but for the menu) during a quiz or arrange mode; a node
 * with nothing past it toasts "No chain from <name> yet", as Tonight does.
 */
function fromHere(s: GraphUi, id: string, ctx: Ctx): Step {
  if (s.quiz !== null || s.arrange) return same(s);
  const route = rehearseFrom(ctx.view, id);
  if (route === null) {
    return { state: s, effects: [noChainFrom(id, ctx)] };
  }
  return start(s, { type: 'tour/start', ...route }, ctx);
}

function revealStep(s: GraphUi, ctx: Ctx): Step {
  const tour = s.tour;
  const i = s.chain.index;
  const step = s.chain.steps[i];
  if (tour === null || tour.phase !== 'ask' || tour.summary || step === undefined) return same(s);
  const state = bump({
    ...s,
    tour: {
      ...tour,
      phase: 'shown',
      revealedIdx: addTo(tour.revealedIdx, i),
      shownTo: Math.max(tour.shownTo, i),
    },
  });
  return withNudge(
    {
      state,
      effects: [draw(stepEdges(step), 'in'), fitStep(state.intent, step), haptic('tick')],
    },
    ctx,
  );
}

/**
 * A technique sheet open on the step the tour asks about shows its name, so
 * the step is revealed with it — opened by a lookup (keyboard ↓, quick-nav),
 * or still open as a loop wraps back onto it (adversarial review round 7: the
 * sheet and the URL named it while the canvas and the live region masked
 * it). The state and the path draw of a reveal, not its camera fit: the
 * sheet's own move stands.
 */
function revealOpened(r: Step): Step {
  const s = r.state;
  const tour = s.tour;
  const i = s.chain.index;
  const step = s.chain.steps[i];
  const sheet = s.sheet;
  if (tour === null || tour.phase !== 'ask' || tour.summary || step === undefined) return r;
  if (sheet?.kind !== 'technique' || sheet.id !== step.tech) return r;
  return {
    state: {
      ...s,
      tour: {
        ...tour,
        phase: 'shown',
        revealedIdx: addTo(tour.revealedIdx, i),
        shownTo: Math.max(tour.shownTo, i),
      },
    },
    effects: [...r.effects, draw(stepEdges(step), 'in')],
  };
}

function finish(s: GraphUi, tour: TourUi, ctx: Ctx): Step {
  if (tour.revealedIdx.size === 0) {
    const state = bump({ ...s, tour: null, chain: CHAIN_IDLE });
    return {
      state,
      effects: [toast('Nothing revealed, so not logged'), FADE, draw(routeOf(s), 'reset')],
    };
  }
  const durationS = durationOf(s, tour, ctx.nowMs);
  const state = bump({ ...s, tour: { ...pauseTour(tour, 'summary', ctx.nowMs), summary: true } });
  return {
    state,
    effects: [
      { kind: 'recordRehearsal', durationS, techniqueId: techniqueIdOf(s, tour) },
      haptic('success'),
    ],
  };
}

function nextStep(s: GraphUi, ctx: Ctx): Step {
  const tour = s.tour;
  if (tour === null || tour.phase !== 'shown' || tour.summary) return same(s);
  const i = s.chain.index;
  const last = i >= s.chain.steps.length - 1;
  if (last && !tour.loop) return finish(s, tour, ctx);
  const index = last ? 0 : i + 1;
  const step = s.chain.steps[index];
  if (step === undefined) return same(s);
  // A loop wrap starts a new pass: the route resets and every step is asked
  // again. Otherwise a step this pass already revealed (back after a Prev)
  // shows at once: its edges are still drawn and its name still out (A10).
  const shownTo = last ? -1 : tour.shownTo;
  const state = bump({
    ...s,
    chain: { ...s.chain, index },
    tour: {
      ...tour,
      phase: index <= shownTo ? 'shown' : 'ask',
      shownTo,
      loops: last ? tour.loops + 1 : tour.loops,
    },
  });
  const effects: GraphEffect[] = last ? [draw(routeOf(s), 'reset')] : [];
  effects.push(fitStep(state.intent, step));
  return withNudge({ state, effects }, ctx);
}

function prevStep(s: GraphUi): Step {
  const tour = s.tour;
  const index = s.chain.index - 1;
  const step = s.chain.steps[index];
  if (tour === null || tour.summary || step === undefined) return same(s);
  const state = bump({ ...s, chain: { ...s.chain, index }, tour: { ...tour, phase: 'shown' } });
  // Prev never resets: `shownTo` keeps the later steps revealed, their
  // edges drawn (spec §4.6, A10).
  return { state, effects: [fitStep(state.intent, step)] };
}

function branch(s: GraphUi, techId: string, ctx: Ctx): Step {
  const tour = s.tour;
  const i = s.chain.index;
  const current = s.chain.steps[i];
  if (tour === null || tour.summary || current === undefined) return same(s);
  if (!tourAlternatives(ctx.view, current).includes(techId)) return same(s);
  const b = tourBranch(ctx.view, s.chain.steps, i, techId, tour.target);
  const step = b.steps[i];
  if (step === undefined) return same(s);
  const startId = s.chain.startId ?? step.pos ?? techId;
  const branched: GraphUi = {
    ...s,
    chain: { ...s.chain, steps: b.steps },
    tour: {
      ...tour,
      phase: 'shown',
      // Steps after `i` were replaced: their reveals belong to techniques
      // the new route no longer plays (the summary would list them as
      // revealed, and `tour/mark {index}` would grade them), and the new
      // ones were never revealed in this pass.
      revealedIdx: new Set([...[...tour.revealedIdx].filter((k) => k < i), i]),
      shownTo: i,
      truncated: b.truncated,
    },
  };
  const opened = open(branched, chainHighlight(startId, b.steps).nodeIds, ctx);
  const state = bump(opened.state);
  return {
    state,
    effects: [
      draw(s.chain.steps.slice(i).flatMap(stepEdges), 'reset'),
      draw(stepEdges(step), 'in'),
      ...opened.effects,
      fitStep(state.intent, step),
      toast(`Branched: ${nameOf(ctx.view, techId)}`),
    ],
  };
}

function pacing(s: GraphUi, a: Extract<GraphAction, { type: 'tour/pacing' }>): Step {
  const tour = s.tour;
  if (tour === null) return same(s);
  const auto = a.auto ?? tour.pacing.auto;
  const wanted = a.seconds ?? tour.pacing.seconds;
  const seconds = Number.isFinite(wanted)
    ? Math.min(TOUR.pacingMax, Math.max(TOUR.pacingMin, Math.round(wanted)))
    : tour.pacing.seconds;
  if (auto === tour.pacing.auto && seconds === tour.pacing.seconds) return same(s);
  const state = bump({ ...s, tour: { ...tour, pacing: { auto, seconds } } });
  return { state, effects: armPacing(state) };
}

function mark(s: GraphUi, a: Extract<GraphAction, { type: 'tour/mark' }>): Step {
  const tour = s.tour;
  if (tour === null) return same(s);
  let index: number;
  if (a.index === undefined) {
    if (tour.phase !== 'shown' || tour.summary) return same(s);
    index = s.chain.index;
  } else {
    if (!tour.summary || tour.grading !== null || !tour.revealedIdx.has(a.index)) return same(s);
    index = a.index;
  }
  const tech = s.chain.steps[index]?.tech;
  const value = a.hit ? 'hit' : 'miss';
  if (tech === undefined || tour.marks.get(tech) === value) return same(s);
  const marks = new Map(tour.marks);
  marks.set(tech, value);
  return { state: { ...s, tour: { ...tour, marks } }, effects: [] };
}

/**
 * Marked techniques in step order. Marks left by a branched-away step follow,
 * in marking order: they were set on a step the learner DID reveal and
 * recall (a mark needs the shown phase), so their grade is still honest.
 */
function markedItems(s: GraphUi, tour: TourUi): { techniqueId: string; quality: Quality }[] {
  const order: string[] = [];
  for (const step of s.chain.steps) {
    if (tour.marks.has(step.tech) && !order.includes(step.tech)) order.push(step.tech);
  }
  for (const tech of tour.marks.keys()) if (!order.includes(tech)) order.push(tech);
  return order.map((tech) => ({
    techniqueId: tech,
    quality: qualityFor(tour.marks.get(tech) === 'hit'),
  }));
}

function gradeMarked(s: GraphUi): Step {
  const tour = s.tour;
  if (tour === null || !tour.summary || tour.marks.size === 0 || tour.grading !== null)
    return same(s);
  const seq = s.gradeSeq + 1;
  const items = markedItems(s, tour);
  return {
    state: {
      ...s,
      gradeSeq: seq,
      tour: {
        ...tour,
        grading: { seq, done: 0, total: items.length, advanced: 0, failed: 0, refused: 0 },
      },
    },
    effects: [{ kind: 'recordReviews', seq, items }],
  };
}

type ReviewsRecorded = Extract<GraphAction, { type: 'reviews/recorded' }>;

/**
 * A batch's final line, once its last write returned: what was graded and
 * advanced, the failed writes — an ERROR toast then, as recall and the quiz
 * report theirs (B5) — and the refusals, which are no failure: the step is
 * no longer a review card (SPEC §3).
 */
function gradedToast(a: ReviewsRecorded): GraphEffect {
  const failed = a.failed > 0 ? ` · ${a.failed} failed` : '';
  const refused =
    a.refused > 0
      ? ` · ${a.refused} not graded (no longer ${pluralNoun(a.refused, 'a review card', 'review cards')})`
      : '';
  const message = `Graded ${gradedCount(a)}: ${a.advanced} advanced${failed}${refused}`;
  return a.failed > 0 ? toast(message, 'error') : toast(message);
}

function reviewsRecorded(s: GraphUi, a: ReviewsRecorded, ctx: Ctx): Step {
  const tour = s.tour;
  if (tour === null || tour.grading === null || tour.grading.seq !== a.seq) {
    // Not the open summary's batch. One whose summary closed mid-grading
    // (Done, Escape, a drag down) is still reported when it ends (B4): every
    // report is cumulative, so its last one carries the whole batch. Its
    // progress and ripples went with the summary (the marks give the tone).
    // A seq this store never issued is stale.
    if (a.seq > s.gradeSeq || a.done < a.total) return same(s);
    return { state: s, effects: [gradedToast(a)] };
  }
  const grading = {
    seq: a.seq,
    done: a.done,
    total: a.total,
    advanced: a.advanced,
    failed: a.failed,
    refused: a.refused,
  };
  const effects: GraphEffect[] = [];
  if (a.lastOk && a.done <= RIPPLE.batchCap) {
    effects.push({
      kind: 'ripple',
      waves: rippleHops(ctx.view, a.lastId),
      tone: tour.marks.get(a.lastId) === 'hit' ? 'hit' : 'miss',
      delayMs: (a.done - 1) * RIPPLE.batchStaggerMs,
    });
  }
  if (a.done === a.total) effects.push(gradedToast(a));
  return { state: { ...s, tour: { ...tour, grading } }, effects };
}

/**
 * The tour-exit rule (spec §2.6, REQ-tour-15, plan §2 P11), read on the
 * state BEFORE the tour ended: with ≥ 2 revealed steps the rehearsal was
 * real, so it is offered as "Rehearsal not logged — Log anyway" with the
 * honest numbers; with fewer, "Chain cancelled". Never silent: an explicit
 * close (×, Escape, the chain button), a tour another mode ended (a quiz,
 * an auto-arrange, a new tour — `followCore`, `start`) and a graph change
 * (`graphChanged`, whose own toast stands in for "Chain cancelled") say the
 * same thing.
 */
function exitNotice(s: GraphUi, tour: TourUi, ctx: Ctx): GraphEffect {
  if (tour.revealedIdx.size < TOUR.exitPromptMin) return toast('Chain cancelled');
  return {
    kind: 'toastAction',
    message: 'Rehearsal not logged',
    label: 'Log anyway',
    action: {
      type: 'rehearsal/logLate',
      durationS: durationOf(s, tour, ctx.nowMs),
      techniqueId: techniqueIdOf(s, tour),
    },
    ms: 4000,
  };
}

/**
 * What a tour that ENDS owes the canvas and the learner, from the state
 * before it ended: the route's drawn edges reset, and — unless its summary
 * already logged it — the exit notice. `fade` is left to the caller (the
 * transition that ended the tour may carry its own).
 */
function endedFx(s: GraphUi, tour: TourUi, ctx: Ctx): GraphEffect[] {
  const reset = draw(routeOf(s), 'reset');
  return tour.summary ? [reset] : [reset, exitNotice(s, tour, ctx)];
}

function exit(s: GraphUi, log: boolean | undefined, ctx: Ctx): Step {
  const tour = s.tour;
  if (tour === null || tour.summary) return same(s);
  if (log === true) return finish(s, tour, ctx);
  const state = bump({ ...s, tour: null, chain: CHAIN_IDLE });
  return { state, effects: [FADE, ...endedFx(s, tour, ctx)] };
}

/**
 * A graph change (`structure/reconcile`) ends a PLAYING tour by the exit
 * rule too (B2), on top of `r`, the rest of the chain's reconcile: Phase 1
 * ends the chain with its "The map changed: chain ended" toast, which says
 * why; the route resets, the dim fades, and with ≥ 2 reveals the rehearsal
 * is offered ("Log anyway") with its honest numbers, so the reveals made so
 * far are never dropped silently. With fewer, that toast is the notice:
 * "Chain cancelled" would only say it again.
 */
function graphChanged(s: GraphUi, tour: TourUi, r: Step, ctx: Ctx): Step {
  const fade = r.effects.some((fx) => fx.kind === 'fade') ? [] : [FADE];
  const offer = tour.revealedIdx.size < TOUR.exitPromptMin ? [] : [exitNotice(s, tour, ctx)];
  return {
    state: r.state,
    effects: [...r.effects, ...fade, draw(routeOf(s), 'reset'), ...offer],
  };
}

/**
 * After the rest of the chain reduced an action mid-tour: a tour another
 * mode ended — `quiz/start` (enterMode('quiz') drops it), `arrange/auto`
 * (the core ends the chain) — ends by the exit rule, exactly as × would
 * (`endedFx`: route reset + "Chain cancelled" / "Log anyway"); a technique
 * sheet opening pauses the pacing for the video, closing it resumes (spec
 * §2.6 `sheet/*` row). Folded into a transition that already bumped
 * `intent`, the pause does not bump again.
 *
 * The tour's OWN endings (exit, finish, closeSummary) never come through
 * here: they are this slice's cases, and the Phase 1 actions that reach them
 * by re-entering the composed reducer (`peel`, `chain/step`, …) are passed
 * through untouched (see `RECURSIVE`), so the notice is given once.
 *
 * Pacing stays armed through it: a transition that moved `intent` (the
 * pending tick now carries a stale one) re-arms here unless it also moved
 * the camera — then `camera/settled` of the new intent re-arms, as for a
 * step. Without this a position sheet opened and closed mid-tour (no pause
 * of its own, no camera on close) left an auto-paced tour stalled.
 */
function followCore(s: GraphUi, r: Step, ctx: Ctx): Step {
  const next = r.state;
  const before = s.tour;
  let tour = next.tour;
  if (before === null || Object.is(next, s)) return r;
  if (tour === null || next.chain.mode !== 'playing') {
    // Another mode ended the tour: `quiz/start` (enterMode('quiz') drops it)
    // or `arrange/auto` (the core ends the chain). Same rule as ×.
    const fade = r.effects.some((fx) => fx.kind === 'fade') ? [] : [FADE];
    return {
      state: tour === null ? next : { ...next, tour: null },
      effects: [...r.effects, ...fade, ...endedFx(s, before, ctx)],
    };
  }
  const opened = next.sheet?.kind === 'technique' && s.sheet?.kind !== 'technique';
  const closed = s.sheet !== null && next.sheet === null;
  if (opened) tour = pauseTour(tour, 'video', ctx.nowMs);
  if (closed) tour = resumeTour(tour, 'video', ctx.nowMs);
  let state = next;
  if (tour !== next.tour) {
    const withTour: GraphUi = { ...next, tour };
    state = next.intent === s.intent ? bump(withTour) : withTour;
  }
  const stale = state.intent !== s.intent && !r.effects.some((fx) => fx.kind === 'camera');
  const armed = stale ? armPacing(state) : [];
  if (state === next && armed.length === 0) return r;
  return { state, effects: armed.length === 0 ? r.effects : [...r.effects, ...armed] };
}

// ─── Slice ───────────────────────────────────────────────────────────────────

/**
 * Phase 1 actions whose whole transition is ONE nested pass through the
 * composed reducer with a concrete action (the peeled layer, the aliased
 * beat, the popped location's action, a pane peel): this slice already
 * reduced and followed that inner action, so following the outer one again
 * would repeat the exit notice of a tour it ended. A popped concept layer is
 * the exception: the core applies it (`applyConcepts`) without a nested pass,
 * and a filter-only change gives this slice nothing to follow.
 */
const RECURSIVE: ReadonlySet<GraphAction['type']> = new Set([
  'peel',
  'chain/step',
  'popstate',
  'pane/tap',
]);

export const reduceTour: Slice = (s, a, ctx, core) => {
  const r = tourStep(s, a, ctx, core);
  return r === null ? null : revealOpened(r);
};

const tourStep: Slice = (s, a, ctx, core) => {
  switch (a.type) {
    case 'tour/start':
      return start(s, a, ctx);
    case 'tour/fromHere':
      return fromHere(s, a.id, ctx);
    case 'menu/pick': {
      if (a.item !== 'rehearse') break;
      const menu = s.menu;
      if (menu === null) return same(s);
      return fromHere({ ...s, menu: null }, menu.id, ctx);
    }
    case 'tour/reveal':
      return revealStep(s, ctx);
    case 'tour/next':
      return nextStep(s, ctx);
    case 'tour/prev':
      return prevStep(s);
    case 'tour/branch':
      return branch(s, a.techId, ctx);
    case 'tour/pacing':
      return pacing(s, a);
    case 'tour/loop': {
      const tour = s.tour;
      if (tour === null || tour.loop === a.on) return same(s);
      return { state: { ...s, tour: { ...tour, loop: a.on } }, effects: [] };
    }
    case 'tour/mark':
      return mark(s, a);
    case 'tour/tick': {
      const tour = s.tour;
      if (
        a.intent !== s.intent ||
        tour === null ||
        !tour.pacing.auto ||
        tour.paused.size > 0 ||
        tour.summary
      )
        return same(s);
      return tour.phase === 'ask' ? revealStep(s, ctx) : nextStep(s, ctx);
    }
    case 'tour/pause': {
      const tour = s.tour;
      if (tour === null || tour.paused.has(a.by)) return same(s);
      return { state: bump({ ...s, tour: pauseTour(tour, a.by, ctx.nowMs) }), effects: [] };
    }
    case 'tour/resume': {
      const tour = s.tour;
      if (tour === null || !tour.paused.has(a.by)) return same(s);
      const state = bump({ ...s, tour: resumeTour(tour, a.by, ctx.nowMs) });
      return { state, effects: armPacing(state) };
    }
    case 'tour/finish': {
      const tour = s.tour;
      if (tour === null || tour.summary) return same(s);
      return finish(s, tour, ctx);
    }
    case 'tour/exit':
      return exit(s, a.log, ctx);
    case 'tour/gradeMarked':
      return gradeMarked(s);
    case 'reviews/recorded':
      return reviewsRecorded(s, a, ctx);
    case 'tour/closeSummary': {
      if (s.tour?.summary !== true) return same(s);
      // A batch still grading goes on, and its last report is still toasted (B4).
      const state = bump({ ...s, tour: null, chain: CHAIN_IDLE });
      return { state, effects: [FADE, draw(routeOf(s), 'reset')] };
    }
    case 'rehearsal/logLate':
      if (!Number.isFinite(a.durationS) || a.durationS < 1) return same(s);
      return {
        state: s,
        effects: [
          { kind: 'recordRehearsal', durationS: a.durationS, techniqueId: a.techniqueId },
          haptic('success'),
        ],
      };
    case 'camera/settled': {
      const tour = s.tour;
      if (a.intent !== s.intent || tour === null || tour.summary) return null;
      const armed = armPacing(s);
      return armed.length === 0 ? null : { state: s, effects: armed };
    }
    default:
      break;
  }

  const tour = s.tour;
  if (tour === null) return null;
  switch (a.type) {
    case 'node/tap': {
      const step = s.chain.steps[s.chain.index];
      if (step === undefined || tour.summary) return same(s);
      if (tourAlternatives(ctx.view, step).includes(a.id)) return branch(s, a.id, ctx);
      if (a.id === step.tech && tour.phase === 'ask') return revealStep(s, ctx);
      return same(s);
    }
    case 'chain/toggle':
      // The toolbar's chain button mid-tour = exit (as the `chain` peel layer).
      return exit(s, undefined, ctx);
    case 'structure/reconcile': {
      // Phase 1 ends the playing chain with its "Graph changed" toast, and
      // the tour ends with it by the exit rule (`graphChanged`) — but not a
      // finished tour's summary: the rehearsal is logged, the marks are
      // technique ids (a step made a reference page since is counted "not
      // graded" by the grade's refusal), and a batch in flight keeps its
      // progress. The rest of the view reconciles under the summary.
      if (tour.summary) {
        const under: GraphUi = { ...s, tour: null, chain: CHAIN_IDLE };
        const r = core(under, a, ctx);
        if (r.state === under && r.effects.length === 0) return same(s);
        if (r.state.tour !== null || r.state.chain !== CHAIN_IDLE) return r;
        return { state: { ...r.state, tour, chain: s.chain }, effects: r.effects };
      }
      return graphChanged(s, tour, core({ ...s, tour: null }, a, ctx), ctx);
    }
    default:
      if (RECURSIVE.has(a.type)) return null;
      return followCore(s, core(s, a, ctx), ctx);
  }
};
