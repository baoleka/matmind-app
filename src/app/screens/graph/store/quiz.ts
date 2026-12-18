/**
 * Fill-in-the-map quiz slice (Phase 2 spec §2.6 "Quiz", REQ-quiz-*) — PURE.
 *
 * "Where does <technique> lead?" — the learner taps the position. Each pick
 * is a real retrieval attempt of the leads-to relation, so it is written
 * through `recordReview` with the binary map (correct → 4, wrong → 1; never
 * 3 for a miss, never 5 from a tap); `advances` stays `canAdvanceSrs`'s
 * call. The quiz writes no `rehearsal_log` (DEC-11). While a quiz runs it
 * owns the canvas: technique taps, pane taps and long-presses are inert.
 *
 * An unanswered question is never spoiled by a location either: `navigate`
 * to a technique (a popped `?t=` / `#<technique>`) and a position sheet do
 * nothing while it is open, and a link's sheet and technique are left out of
 * what it lands — both sheets name where the techniques lead — and out of
 * what a Back parks before the first layout, where the core parks its whole
 * entry (round 29: they opened once the quiz had ended and the layout
 * landed). A sheet the view does not have yet names nothing on the map, so
 * it is not held: it waits, parked, as outside a quiz (a Back's target does,
 * round 23, and the screen's re-read after a Back must not let it go), and a
 * sync that brings it during the question lands it held (`holdLink` reads
 * the view it lands in). What is held back leaves the address bar too,
 * whether the link
 * lands later (`layout/ready`, `structure/reconcile`) or is read during the
 * question: this slice rewrites the bar to what the graph shows (`unheld`,
 * rounds 10, 12, 23 and 29), and a held part does not come back when the quiz
 * ends. That
 * write is the graph's own, so a part of the link still parked leaves the bar
 * with it, and the next location read lets it go (round 24; SPEC §URL). A
 * Back across router entries writes nothing (`crosses`): the screen reads the
 * entry it landed on as a link right after, which holds the same and
 * rewrites. A
 * held read onto a sheet's pushed entry leaves that entry without its sheet,
 * so after the quiz a Back off it closes nothing (a known dead Back,
 * tests/graph-url-fuzz.test.ts). A location's `?nav=tonight` opens nothing
 * during a quiz either, in any phase (a question asked, answered, or the
 * results up), read (a link, a Back or a Forward) or landing (`ready` too):
 * the lists are hidden while a quiz runs, so Tonight opened behind it, an
 * Escape only closed it unseen (`QUIZ_PEEL` peels quick-nav first) and it
 * showed when the quiz ended (round 27 for a question asked; round 28's F2
 * for a pick and the results). store/nav.ts leaves it alone while a quiz
 * runs (`quizRuns`), and this slice rewrites the bar after a read that named
 * it, as after one it holds part of. A link still parked keeps it, so its
 * landing after the quiz keeps lists the learner opened meanwhile open, as
 * any parked `?nav=tonight#<id>` does (round 28: stripped here, it was lost,
 * and that landing closed them); nothing reopens the lists when the
 * quiz ends. Each question starts with no selection and no sheet, so nothing
 * left over from before reads as a pick.
 */
import type {
  Ctx,
  DeepLink,
  GraphAction,
  GraphEffect,
  GraphUi,
  QuizQuestion,
  QuizUi,
  Slice,
  Step,
} from '../graphStore';
import { NOT_GRADED_NOTICE } from '../../../../shared/reviewCard';
import { qualityFor } from '../learn/grades';
import { planQuiz } from '../learn/quiz';
import { rippleHops } from '../learn/ripple';
import { hasLinkContent } from '../urlState';
import { enterMode } from './enterMode';
import {
  bump,
  cameraFx,
  close,
  haptic,
  isoOf,
  kindOf,
  open,
  questionAsked,
  rewriteUrl,
  same,
  toast,
  url,
} from './helpers';
import { endSession } from './recall';

const FADE: GraphEffect = { kind: 'fade' };

/** Any position may be the answer: they are all in sight, the question's strip among them. */
const askFrom = (intent: number): GraphEffect => cameraFx(intent, { kind: 'overview' });

/** The hidden `le_` edge a question asks for. */
const answerEdge = (q: { tech: string; answer: string }): string => `le_${q.tech}__${q.answer}`;

function start(s: GraphUi, ctx: Ctx): Step {
  // A running quiz is ended by `quiz/exit` (its results are summarised), never replaced.
  if (s.arrange || s.quiz !== null) return same(s);
  const questions = planQuiz(ctx.view, isoOf(ctx), 10);
  const first = questions[0];
  if (first === undefined) {
    return { state: s, effects: [toast('Nothing to quiz yet: add leads-to links')] };
  }
  const quiz: QuizUi = {
    questions,
    index: 0,
    picked: null,
    opened: s.expanded.has(first.pos) ? null : first.pos,
    results: [],
    startedAtMs: ctx.nowMs,
    done: false,
  };
  // A recall session the quiz ends reports like its own toggle (plan §10.3),
  // its toast waiting for a grade still being written (B6); a running tour's
  // exit notice is the tour slice's (`followCore`).
  const end = endSession(s);
  const opened = open(
    {
      ...enterMode(s, 'quiz'),
      quiz,
      selected: null,
      recallTails: end.recallTails,
      // Any position may be the answer: a search would leave some of them dim.
      filters: { ...s.filters, search: '' },
      found: null,
    },
    [first.pos],
    ctx,
  );
  const state = bump(opened.state);
  const effects: GraphEffect[] = [FADE, ...end.effects];
  // The mode closed the sheet and the selection: `?t=` / `?p=` / `#id` leave the URL.
  if (s.sheet !== null || s.selected !== null) effects.push(url(false));
  effects.push(...opened.effects, askFrom(state.intent));
  return { state, effects };
}

function pick(s: GraphUi, positionId: string, ctx: Ctx): Step {
  const quiz = s.quiz;
  const q = quiz?.questions[quiz.index];
  if (quiz === null || q === undefined || quiz.done || quiz.picked !== null) return same(s);
  if (kindOf(positionId, ctx.view) !== 'position') return same(s);
  const correct = positionId === q.answer;
  const seq = s.gradeSeq + 1;
  const state: GraphUi = {
    ...s,
    gradeSeq: seq,
    quizWrites: new Set([...s.quizWrites, seq]),
    quiz: {
      ...quiz,
      picked: positionId,
      results: [...quiz.results, { tech: q.tech, picked: positionId, correct, seq }],
    },
  };
  const effects: GraphEffect[] = [
    { kind: 'recordReview', seq, techniqueId: q.tech, quality: qualityFor(correct) },
    { kind: 'drawPath', edgeIds: [answerEdge(q)], mode: 'in' },
  ];
  // The haptic answers the pick; the ripple waits for the write (plan §10.8).
  if (correct) effects.push(haptic('success'));
  return { state, effects };
}

function next(s: GraphUi, ctx: Ctx): Step {
  const quiz = s.quiz;
  const prev = quiz?.questions[quiz.index];
  if (quiz === null || prev === undefined || quiz.picked === null || quiz.done) return same(s);
  const reset: GraphEffect = { kind: 'drawPath', edgeIds: [answerEdge(prev)], mode: 'reset' };
  const upcoming = quiz.questions[quiz.index + 1];
  if (upcoming === undefined) {
    return { state: { ...s, quiz: { ...quiz, done: true } }, effects: [] };
  }
  // The last question's position closes with it, or ten of them would pile up
  // and crowd the whole map.
  const stays = quiz.opened === upcoming.pos;
  const closed = close(s, stays || quiz.opened === null ? [] : [quiz.opened], ctx);
  const own = stays || !closed.state.expanded.has(upcoming.pos);
  // A clean slate: the last pick (or a sheet opened after it) must not stay
  // selected, where it would read as — or be keyed as — the next answer.
  const opened = open(
    {
      ...closed.state,
      quiz: {
        ...quiz,
        index: quiz.index + 1,
        picked: null,
        opened: own ? upcoming.pos : null,
      },
      selected: null,
      sheet: null,
    },
    [upcoming.pos],
    ctx,
  );
  const state = bump(opened.state);
  const effects: GraphEffect[] = [reset];
  if (s.sheet !== null || s.selected !== null) effects.push(url(false));
  effects.push(...closed.effects, ...opened.effects, askFrom(state.intent));
  return { state, effects };
}

/**
 * What a quiz owes the canvas and the learner when it ENDS, whatever ended
 * it: every answer edge reset (the last pick's is still drawn — `next` on the
 * last question resets nothing) and the answered count, once one was given.
 * `fade` is left to the caller. Its own exit (Done, ×, Escape) and a tour
 * started over it (the results' drill, store/tour.ts `start`) both give it.
 */
export function quizEndFx(quiz: QuizUi): GraphEffect[] {
  const effects: GraphEffect[] = [
    { kind: 'drawPath', edgeIds: quiz.questions.map(answerEdge), mode: 'reset' },
  ];
  const n = quiz.results.length;
  if (n > 0) effects.push(toast(`Quiz ended: ${n} answered`));
  return effects;
}

function exit(s: GraphUi): Step {
  const quiz = s.quiz;
  if (quiz === null) return same(s);
  return { state: { ...s, quiz: null }, effects: [FADE, ...quizEndFx(quiz)] };
}

/** The view still has the question's technique and its answer position. */
const alive = (q: QuizQuestion, ctx: Ctx): boolean =>
  ctx.view.nodes.get(q.tech)?.kind === 'option' && kindOf(q.answer, ctx.view) === 'position';

/**
 * REQ-quiz-12: the CURRENT question losing its technique or its answer ends
 * the quiz; an upcoming question that died is dropped so the quiz never
 * asks about a node that is gone (answered ones stay: their grades are
 * written). Null when nothing changes.
 */
function reconcileQuiz(s: GraphUi, quiz: QuizUi, ctx: Ctx): GraphUi | 'end' | null {
  const current = quiz.questions[quiz.index];
  if (current === undefined || !alive(current, ctx)) return 'end';
  const upcoming = quiz.questions.slice(quiz.index + 1);
  if (upcoming.every((q) => alive(q, ctx))) return null;
  const questions = [
    ...quiz.questions.slice(0, quiz.index + 1),
    ...upcoming.filter((q) => alive(q, ctx)),
  ];
  return { ...s, quiz: { ...quiz, questions } };
}

export const reduceQuiz: Slice = (s, a, ctx, core) => {
  switch (a.type) {
    case 'quiz/start':
      return start(s, ctx);
    case 'quiz/pick':
      return pick(s, a.positionId, ctx);
    case 'quiz/next':
      return next(s, ctx);
    case 'quiz/exit':
      return exit(s);
    default:
      break;
  }
  if (a.type === 'review/recorded' && s.quizWrites.has(a.seq)) return written(s, a, ctx);
  const quiz = s.quiz;
  if (quiz === null) return null;
  const asking = questionAsked(s);
  switch (a.type) {
    case 'navigate':
    case 'trail/pick':
      // A popped `?t=` / `#<technique>`, a key, a trail chip: the sheet would
      // name the answer. (`trail/pick` reaches the core's `navigate` from
      // store/nav.ts, under this slice, so it is held here too.)
      return asking && kindOf(a.id, ctx.view) === 'option' ? same(s) : null;
    case 'sheet/openPosition':
      return asking ? same(s) : null;
    case 'deeplink': {
      const link = a.link;
      // While a question is asked, a sheet the view has and a technique `#id`
      // are held (`holdLink`); the rest is read.
      const rest = asking ? (holdLink(link, ctx) ?? { ...link, sheet: null, hashId: null }) : link;
      if (rest === link && link.nav === null) return null;
      // What is held back leaves the bar, a part parked or not (round 23: the
      // store's rewrite waits for a parked part, so the held sheet stayed); a
      // `?nav=tonight` opens nothing during the quiz, in any phase
      // (store/nav.ts), so the bar is rewritten to what the graph shows then
      // too (round 27; round 28, F2).
      return unheld(core(s, { ...a, link: rest }, ctx));
    }
    case 'popstate': {
      // A Back or Forward onto a `?nav=tonight` entry opens nothing during the
      // quiz, in any phase (store/nav.ts), so the entry is rewritten to what
      // the graph shows (round 27; round 28, F2). While a question is asked,
      // its sheet and technique are held as the one layer it applies
      // (`navigate`, `sheet/openPosition`). Before the first layout the core
      // parks the whole entry: what the quiz holds is left out of it and out of
      // the bar, as on a landing (round 29: it landed once the quiz had ended
      // and the layout landed).
      if (!asking && a.link.nav === null) return null;
      const r = core(s, a, ctx);
      const parked = r.state.pendingDeepLink;
      const whole = !s.ready || s.layoutStatus !== 'ready';
      const held = asking && whole && parked !== null ? holdLink(parked, ctx) : parked;
      if (held === parked) return a.link.nav === null ? r : unheld(r);
      return unheld({ state: { ...r.state, pendingDeepLink: held }, effects: r.effects });
    }
    case 'node/tap':
      if (!quiz.done && quiz.picked === null && ctx.view.positionIds.includes(a.id)) {
        return pick(s, a.id, ctx);
      }
      return same(s);
    case 'pane/tap':
    case 'node/longPress':
      return same(s);
    case 'review/recorded':
      return recorded(s, quiz, a, ctx);
    case 'ready': {
      // A quiz started before the data: the link the mount read parked lands
      // here, held back while a question is asked as on the other landings
      // (adversarial review round 14), and a bar that names `?nav=tonight`,
      // which opens nothing during the quiz, is rewritten as a held read's is
      // (round 27; round 28, F2).
      if (s.ready) return null;
      const parked = s.pendingDeepLink;
      const heldParked = asking && parked !== null ? holdLink(parked, ctx) : parked;
      const heldBar = asking && a.link !== null ? holdLink(a.link, ctx) : a.link;
      if (heldParked === parked && heldBar === a.link && a.link?.nav !== 'tonight') return null;
      return unheld(core({ ...s, pendingDeepLink: heldParked }, { ...a, link: heldBar }, ctx));
    }
    case 'layout/ready': {
      // A link parked while the first layout ran lands here: held back as on a
      // reconcile while the question is open (adversarial review round 9).
      const parked = s.pendingDeepLink;
      // Only a reply that lands (the first layout's own): a stale one keeps the link.
      if (!asking || parked === null || s.layoutStatus !== 'loading') return null;
      if (a.intent !== s.layoutIntent) return null;
      const held = holdLink(parked, ctx);
      // What is held back leaves the address bar too, whatever else the link
      // carried (adversarial review rounds 10 and 12).
      return held === parked ? null : unheld(core({ ...s, pendingDeepLink: held }, a, ctx));
    }
    case 'structure/reconcile': {
      // A link parked before the question (its target not in the view yet)
      // lands on this reconcile: while the question is open its sheet and its
      // technique are held back, as a deep link's are (adversarial review
      // round 8: the landing opened the technique's sheet).
      const parked = s.pendingDeepLink;
      const held = asking && parked !== null ? holdLink(parked, ctx) : parked;
      const base = held === parked ? s : { ...s, pendingDeepLink: held };
      const reconciled = reconcileQuiz(base, quiz, ctx);
      if (reconciled === 'end') {
        const r = core({ ...s, quiz: null }, a, ctx);
        return {
          state: r.state,
          effects: [...r.effects, FADE, toast('The map changed: quiz ended')],
        };
      }
      if (reconciled === null && base === s) return null;
      const r = core(reconciled ?? base, a, ctx);
      // What is held back leaves the address bar too, as on `layout/ready`.
      return base === s ? r : unheld(r);
    }
    default:
      return null;
  }
};

/**
 * A landing or a read with part of its link held back: the address bar, which
 * may still be the link as it arrived, is rewritten to what the graph shows,
 * so the held-back sheet leaves it (the runner replaces only a bar that
 * differs). A part still parked leaves it too: the write is the graph's own.
 */
function unheld(step: Step): Step {
  if (step.effects.some((fx) => fx.kind === 'url')) return step;
  return { state: step.state, effects: [...step.effects, rewriteUrl] };
}

/**
 * A link without what would name an open question's answer: no sheet the view
 * has (a position's names where techniques lead, a technique's names it), no
 * technique target; null when nothing else is left of it. A sheet the view
 * does not have yet names nothing on the map, so it stays to wait, parked, as
 * a Back's target does (round 23), and the landing a sync brings it to is
 * held then. Its `?nav=tonight` stays, for a landing after the quiz:
 * store/nav.ts opens nothing with it during the quiz (round 28).
 */
function holdLink(link: DeepLink, ctx: Ctx): DeepLink | null {
  const sheet = link.sheet !== null && kindOf(link.sheet.id, ctx.view) !== null ? null : link.sheet;
  const hashId =
    link.hashId !== null && kindOf(link.hashId, ctx.view) === 'option' ? null : link.hashId;
  if (sheet === link.sheet && hashId === link.hashId) return link;
  const held: DeepLink = { ...link, sheet, hashId };
  return hasLinkContent(held) ? held : null;
}

/**
 * A quiz grade's write returned: it leaves `quizWrites`. While its quiz is on
 * (the result is there), `recorded` answers it; once that quiz has ended —
 * exited, a tour started over it, the graph changed — a failure is still an
 * error toast and a refusal the neutral notice (REQ-quiz-11), a success says
 * nothing (no ripple on a map that left the quiz).
 */
function written(s: GraphUi, a: Extract<GraphAction, { type: 'review/recorded' }>, ctx: Ctx): Step {
  const writes = new Set(s.quizWrites);
  writes.delete(a.seq);
  const state: GraphUi = { ...s, quizWrites: writes };
  const quiz = state.quiz;
  if (quiz !== null && quiz.results.some((r) => r.seq === a.seq)) {
    return recorded(state, quiz, a, ctx) ?? { state, effects: [] };
  }
  if (a.ok) return { state, effects: [] };
  if (a.refused === true) return { state, effects: [toast(NOT_GRADED_NOTICE)] };
  return { state, effects: [toast('Could not save the grade', 'error')] };
}

/**
 * A quiz grade's return (matched by its `gradeSeq`): a saved correct answer
 * ripples along its chain now — after the write, never on the pick (plan
 * §10.8: the ripple never lies); a failure is reported as an error and the
 * result is kept locally (REQ-quiz-11, no retry UI); a refusal (no longer a
 * review card, SPEC §3) gets the neutral notice instead.
 */
function recorded(
  s: GraphUi,
  quiz: QuizUi,
  a: Extract<GraphAction, { type: 'review/recorded' }>,
  ctx: Ctx,
): Step | null {
  const result = quiz.results.find((r) => r.seq === a.seq);
  if (result === undefined) return null;
  if (!a.ok) {
    // A refusal (no longer a review card, SPEC §3) is not a failed write, and
    // not an answer: it leaves the results, so neither the score nor "Drill
    // these" counts a technique that is no card.
    if (a.refused === true) {
      const results = quiz.results.filter((r) => r.seq !== a.seq);
      return { state: { ...s, quiz: { ...quiz, results } }, effects: [toast(NOT_GRADED_NOTICE)] };
    }
    return { state: s, effects: [toast('Could not save the grade', 'error')] };
  }
  if (!result.correct) return same(s);
  return {
    state: s,
    effects: [{ kind: 'ripple', waves: rippleHops(ctx.view, result.tech), tone: 'hit' }],
  };
}
