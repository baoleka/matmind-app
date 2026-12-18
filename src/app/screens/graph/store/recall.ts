/**
 * Recall mode slice (Phase 2 spec §2.6 "Recall", REQ-recall-*, §6) — PURE.
 *
 * Technique names are hidden; tapping one asks "what is this?" (optionally
 * Sure / Unsure), Reveal shows it, and the learner grades the attempt. Every
 * grade goes through `recordReview` exactly once per tap: Got it → 4,
 * Missed → 1, or an explicit integer 0–5 from the long-press GradeRow
 * (anything else is refused at this boundary — `same(s)`). `advances` is
 * `canAdvanceSrs`'s call inside the repo; the slice never gates or
 * predicts it, and only reports what the write returned (`outcomeText`,
 * `sessionLine`). The ripple plays after the write, never before it.
 *
 * One haptic owner per grade (spec §6, phase3 D5): a GradeRow grade (it
 * always carries `quality`) already fired `haptic('confirm')`, so the
 * slice adds none; a direct Got it adds a tick, a direct Missed nothing.
 *
 * Grades are stamped with `gradeSeq`, and every write in flight is kept
 * apart from the card on screen (`recall.writes`): a return for the card on
 * screen applies to it; a return for a card the learner already left (its ×,
 * Escape, another technique asked, A graded then B prompted) is still
 * reported for that card alone — success records its outcome; failure masks
 * it again so it can be re-asked, or, while it is still in sight (`inSight`:
 * selected, or open in its sheet), once it leaves sight (`sightOnly`) —
 * without touching the card on screen;
 * the returns a session that ENDED with writes in flight waits on (its
 * `recallTails` entry, B6) give that session's toast once the last one
 * lands, every grade counted; anything else is stale (`same(s)`). A grade
 * `recordReview` REFUSED (`refused`: no longer a review card, SPEC §3) is no
 * failure: the card on screen is dropped rather than re-armed, the name
 * stays revealed (not re-askable), and the toast is neutral. The Sure /
 * Unsure calibration counts each grade once, when its write is RECORDED, by
 * the confidence it was asked with (a failed write that is retried counts
 * once; a refused or failed one never).
 *
 * A prompt names nothing it hides: the URL drops `#<id>` while the card
 * asks (`urlForState`) and is rewritten on reveal / skip; the live region
 * reads "Hidden technique in <position>" (GraphKeys `nameMasked`). It is also the
 * body's one filled button (plan §3.1, O4): it closes a path preview (its
 * Rehearse) and the lists.
 */
import { NOT_GRADED_NOTICE } from '../../../../shared/reviewCard';
import type {
  Ctx,
  GraphAction,
  GraphEffect,
  GraphUi,
  RecallTail,
  RecallUi,
  Slice,
  Step,
} from '../graphStore';
import { previewEdges } from '../learn/focus';
import {
  calibration,
  calibrationLine,
  isQuality,
  outcomeText,
  qualityFor,
  sessionLine,
  type GradeOutcome,
} from '../learn/grades';
import { rippleHops } from '../learn/ripple';
import { enterMode } from './enterMode';
import {
  RECALL_IDLE,
  bump,
  cameraFx,
  haptic,
  inSight,
  open,
  push5,
  reveal,
  same,
  toast,
  url,
} from './helpers';

const FADE: GraphEffect = { kind: 'fade' };

function addTo(set: ReadonlySet<string>, id: string): ReadonlySet<string> {
  if (set.has(id)) return set;
  const next = new Set(set);
  next.add(id);
  return next;
}

function removeFrom(set: ReadonlySet<string>, id: string): ReadonlySet<string> {
  if (!set.has(id)) return set;
  const next = new Set(set);
  next.delete(id);
  return next;
}

const withRecall = (s: GraphUi, recall: RecallUi): GraphUi =>
  recall === s.recall ? s : { ...s, recall };

/** A technique whose name recall mode is hiding right now (the keyboard asks it with `{ view }`). */
export function isHidden(s: Pick<GraphUi, 'recall'>, id: string, ctx: Pick<Ctx, 'view'>): boolean {
  return s.recall.on && ctx.view.nodes.get(id)?.kind === 'option' && !s.recall.revealed.has(id);
}

function toggle(s: GraphUi, on: boolean | undefined, ctx: Ctx): Step {
  const turnOn = on ?? !s.recall.on;
  if (turnOn) {
    if (s.recall.on || s.quiz !== null) return same(s);
    const entered = enterMode(s, 'recall');
    // What is in sight keeps its name while it is: the open technique's
    // sheet, and the selected technique, which its node and the URL name
    // (adversarial review round 5: masked, it was asked about right after
    // being read). Once out of sight it is masked, askable (round 6).
    const revealed = new Set<string>();
    if (s.sheet?.kind === 'technique') revealed.add(s.sheet.id);
    if (s.selected !== null && ctx.view.nodes.get(s.selected)?.kind === 'option') {
      revealed.add(s.selected);
    }
    return {
      state: {
        ...entered,
        recall: { ...RECALL_IDLE, on: true, revealed, sightOnly: revealed },
        // Search would leak the names, in its results and by dimming (REQ-recall-11).
        filters: { ...entered.filters, search: '' },
        found: null,
      },
      effects: [],
    };
  }
  if (!s.recall.on) return same(s);
  const end = endSession(s);
  return {
    state: { ...s, recall: RECALL_IDLE, recallTails: end.recallTails },
    effects: [FADE, ...end.effects],
  };
}

/** The session toast: the session line, plus the Sure / Unsure calibration line; none before a grade. */
function sessionToast(
  outcomes: ReadonlyMap<string, GradeOutcome>,
  calib: RecallUi['calib'],
): GraphEffect[] {
  if (outcomes.size === 0) return [];
  const calibLine = calibrationLine(calib);
  const line = sessionLine(outcomes);
  return [toast(calibLine === null ? line : `${line} · ${calibLine}`)];
}

/**
 * What a recall session owes the learner when it ENDS, whatever ended it
 * (plan §10.3): the session line, plus the Sure / Unsure calibration line,
 * once at least one grade was logged — nothing otherwise. Its own toggle
 * (toolbar, `r`, the HUD's Done, the Escape peel) and a quiz taking over
 * (`quiz/start`: the toolbar, `q`, the HUD's Quiz) both report it. A tour
 * does not end the session (recall stays on through it).
 */
function sessionEndFx(recall: RecallUi): GraphEffect[] {
  return recall.on ? sessionToast(recall.outcomes, recall.calib) : [];
}

/**
 * ENDING a recall session — its toggle, the Escape peel, a quiz taking over
 * (B6): the session toast now (`sessionEndFx`), or, while any of its grades
 * is still being written (`recall.writes`, the card on screen or one
 * cleared before its write landed), a `recallTails` entry the toast waits on
 * (`lateRecorded`), so its line counts them. Older sessions still waiting
 * keep theirs (two sessions can end inside one write).
 */
export function endSession(s: Pick<GraphUi, 'recall' | 'recallTails'>): {
  recallTails: readonly RecallTail[];
  effects: GraphEffect[];
} {
  const { recall, recallTails } = s;
  if (!recall.on || recall.writes.size === 0) {
    return { recallTails, effects: sessionEndFx(recall) };
  }
  const tail: RecallTail = {
    writes: recall.writes,
    outcomes: recall.outcomes,
    calib: recall.calib,
  };
  return { recallTails: [...recallTails, tail], effects: [] };
}

function prompt(s: GraphUi, id: string, ctx: Ctx): Step {
  if (!isHidden(s, id, ctx) || s.recall.pending?.id === id) return same(s);
  const parent = ctx.view.nodes.get(id)?.parent;
  const opened = open(s, parent === null || parent === undefined ? [] : [parent], ctx);
  const preview = s.pathPreview;
  const state = bump({
    ...opened.state,
    recall: { ...s.recall, pending: { id, phase: 'ask', confidence: null } },
    selected: id,
    sheet: null,
    menu: null,
    // One filled button (O4): the card's Reveal replaces the path card's
    // Rehearse and the lists' Rehearse chain.
    pathPreview: null,
    quickNav: false,
    history: push5(s.history, id),
  });
  const effects: GraphEffect[] = [];
  if (preview !== null) {
    effects.push(FADE, {
      kind: 'drawPath',
      edgeIds: previewEdges(preview, ctx.view),
      mode: 'reset',
    });
  }
  // `url` keeps `#<id>` off while the card asks (urlForState); it drops a
  // closed sheet's `?t=` / `?p=` and the closed lists' `?nav=tonight`.
  effects.push(
    ...opened.effects,
    cameraFx(state.intent, reveal(id, 'node')),
    haptic('tick'),
    url(false),
  );
  return { state, effects };
}

function revealCard(s: GraphUi): Step {
  const pending = s.recall.pending;
  if (pending === null || pending.phase !== 'ask') return same(s);
  return {
    state: {
      ...s,
      recall: {
        ...s.recall,
        pending: { id: pending.id, phase: 'shown', confidence: pending.confidence },
        revealed: addTo(s.recall.revealed, pending.id),
      },
    },
    // The name is out: the URL may carry `#<id>` again.
    effects: [haptic('tick'), url(false)],
  };
}

function grade(s: GraphUi, a: Extract<GraphAction, { type: 'recall/grade' }>): Step {
  const pending = s.recall.pending;
  if (pending === null || pending.phase !== 'shown') return same(s);
  // The wire schema takes integers 0–5 only: refuse anything else here, before
  // `qualityFor` would silently fall back to the binary map.
  if (a.quality !== undefined && !isQuality(a.quality)) return same(s);
  const quality = qualityFor(a.hit, a.quality);
  const seq = s.gradeSeq + 1;
  const effects: GraphEffect[] = [{ kind: 'recordReview', seq, techniqueId: pending.id, quality }];
  if (quality >= 3 && a.quality === undefined) effects.push(haptic('tick'));
  return {
    state: {
      ...s,
      gradeSeq: seq,
      recall: {
        ...s.recall,
        pending: { id: pending.id, phase: 'grading', confidence: pending.confidence, seq, quality },
        writes: new Map(s.recall.writes).set(seq, {
          id: pending.id,
          confidence: pending.confidence,
        }),
      },
    },
    effects,
  };
}

function addOutcome(
  outcomes: ReadonlyMap<string, GradeOutcome>,
  id: string,
  o: GradeOutcome,
): ReadonlyMap<string, GradeOutcome> {
  const next = new Map(outcomes);
  next.delete(id); // a re-grade moves to the end: insertion order = grading order
  next.set(id, o);
  return next;
}

function withOutcome(recall: RecallUi, id: string, o: GradeOutcome, ctx: Ctx): RecallUi {
  return {
    ...recall,
    outcomes: addOutcome(recall.outcomes, id, o),
    lastOutcome: outcomeText(o, new Date(ctx.nowMs).toISOString()),
  };
}

type ReviewRecorded = Extract<GraphAction, { type: 'review/recorded' }>;

/**
 * A grade an ENDED session was waiting for (B6, `recallTails[at]`): counted
 * (and its Sure / Unsure) when it saved; an error toast when the write
 * failed, or the neutral notice when it was refused (no longer a review
 * card, SPEC §3). That session's toast comes with the LAST of its writes,
 * and its entry goes. No ripple and no card: the session is over (a quiz
 * may be asking, another session may be on).
 */
function lateRecorded(s: GraphUi, at: number, a: ReviewRecorded): Step {
  const tail = s.recallTails[at];
  const write = tail?.writes.get(a.seq);
  if (tail === undefined || write === undefined) return same(s);
  let outcomes = tail.outcomes;
  let calib = tail.calib;
  const effects: GraphEffect[] = [];
  if (a.ok) {
    const outcome = { quality: a.quality, advanced: a.advanced, nextReview: a.nextReview };
    outcomes = addOutcome(outcomes, a.id, outcome);
    calib = calibration(calib, write.confidence, a.quality >= 3);
  } else if (a.refused === true) {
    effects.push(toast(NOT_GRADED_NOTICE));
  } else {
    effects.push(toast('Could not save the grade', 'error'));
  }
  const writes = new Map(tail.writes);
  writes.delete(a.seq);
  const recallTails = [...s.recallTails];
  if (writes.size > 0) {
    recallTails[at] = { writes, outcomes, calib };
    return { state: { ...s, recallTails }, effects };
  }
  recallTails.splice(at, 1);
  effects.push(...sessionToast(outcomes, calib));
  return { state: { ...s, recallTails }, effects };
}

function recorded(s: GraphUi, a: ReviewRecorded, ctx: Ctx): Step {
  const at = s.recallTails.findIndex((tail) => tail.writes.has(a.seq));
  if (at >= 0) return lateRecorded(s, at, a);
  // Only this session's own writes (`recall.writes`): anything else is stale.
  const write = s.recall.writes.get(a.seq);
  if (write === undefined) return same(s);
  const writes = new Map(s.recall.writes);
  writes.delete(a.seq);
  const pending = s.recall.pending;
  // The card on screen is this write's (else it was cleared or moved past).
  const current = pending?.phase === 'grading' && pending.seq === a.seq;
  if (!a.ok && a.refused === true) {
    // Refused: no longer a review card (SPEC §3). Nothing to retry, so the
    // card is dropped, never re-armed; its name stays revealed, so no tap can
    // ask (and refuse) it again — a failed grade's retry refused included
    // (adversarial review round 7). Not counted in the calibration.
    return {
      state: withRecall(s, {
        ...s.recall,
        writes,
        pending: current ? null : pending,
        revealed: addTo(s.recall.revealed, a.id),
        sightOnly: removeFrom(s.recall.sightOnly, a.id),
      }),
      effects: [toast(NOT_GRADED_NOTICE)],
    };
  }
  if (!a.ok) {
    let recall: RecallUi = { ...s.recall, writes };
    if (current) {
      // Back to the revealed card so the learner can retry (REQ-recall-7).
      // Cleared without a retry, it is not graded: masked once out of sight
      // (`sightOnly`, adversarial review round 6) — not while a retry is still
      // being written, whose save or refusal names it for the session (round 7).
      recall = {
        ...recall,
        pending: { id: pending.id, phase: 'shown', confidence: pending.confidence },
        sightOnly: addTo(recall.sightOnly, a.id),
      };
    } else if (pending?.id !== a.id) {
      // A card cleared before its write failed goes back to "not yet graded":
      // masked again, re-askable. While the learner still has it in sight
      // (selected after its × / Escape / pane tap, or open in its sheet) the
      // URL and the sheet name it, so its name stays until it leaves sight
      // (`sightOnly`, `remaskOutOfSight`: adversarial review rounds 4 to 6).
      recall = inSight(s, a.id)
        ? { ...recall, sightOnly: addTo(recall.sightOnly, a.id) }
        : {
            ...recall,
            revealed: removeFrom(recall.revealed, a.id),
            sightOnly: removeFrom(recall.sightOnly, a.id),
          };
    }
    return {
      state: withRecall(s, recall),
      effects: [toast('Could not save the grade', 'error')],
    };
  }
  const outcome: GradeOutcome = {
    quality: a.quality,
    advanced: a.advanced,
    nextReview: a.nextReview,
  };
  // A write that did happen is always reported, its Sure / Unsure counted
  // once by the confidence it was asked with — the card on screen, or one
  // cleared before its write landed (`recall.writes` kept it).
  const recall = withOutcome(
    {
      ...s.recall,
      writes,
      pending: current ? null : pending,
      calib: calibration(s.recall.calib, write.confidence, a.quality >= 3),
      // Graded: named for the rest of the session, in sight or not.
      revealed: addTo(s.recall.revealed, a.id),
      sightOnly: removeFrom(s.recall.sightOnly, a.id),
    },
    a.id,
    outcome,
    ctx,
  );
  return {
    state: { ...s, recall },
    effects: [
      {
        kind: 'ripple',
        waves: rippleHops(ctx.view, a.id),
        tone: a.quality >= 3 ? 'hit' : 'miss',
      },
    ],
  };
}

export const reduceRecall: Slice = (s, a, ctx, core) => {
  switch (a.type) {
    case 'recall/toggle':
      return toggle(s, a.on, ctx);
    case 'recall/prompt':
      return prompt(s, a.id, ctx);
    case 'recall/confidence': {
      const pending = s.recall.pending;
      if (pending === null || pending.phase !== 'ask' || pending.confidence === a.value)
        return same(s);
      return {
        state: { ...s, recall: { ...s.recall, pending: { ...pending, confidence: a.value } } },
        effects: [],
      };
    }
    case 'recall/reveal':
      return revealCard(s);
    case 'recall/grade':
      return grade(s, a);
    case 'recall/skip': {
      const pending = s.recall.pending;
      if (pending === null) return same(s);
      return {
        state: {
          ...s,
          recall: { ...s.recall, pending: null, revealed: addTo(s.recall.revealed, pending.id) },
        },
        // Skipping shows the name: the URL may carry `#<id>` again.
        effects: [url(false)],
      };
    }
    case 'review/recorded':
      return recorded(s, a, ctx);
    default:
      break;
  }
  if (!s.recall.on) return null;
  switch (a.type) {
    case 'node/tap': {
      if (s.tour !== null || s.quiz !== null || s.arrange || s.chain.mode !== null) break;
      if (s.focus?.pathTo === true) break; // a tap picks where the path leads
      const pending = s.recall.pending;
      if (pending?.id === a.id && pending.phase === 'ask') return revealCard(s);
      if (isHidden(s, a.id, ctx)) return prompt(s, a.id, ctx);
      break;
    }
    case 'navigate': {
      // A user lookup (quick-nav, sibling swipe, popped `?t=`) reveals the
      // name WITHOUT a grade (REQ-recall-10) — before the core runs, so the
      // focus slice treats the id as a revealed one (it re-centres on it).
      if (!isHidden(s, a.id, ctx)) break;
      const r = core({ ...s, recall: lookedUp(s.recall, a.id) }, a, ctx);
      return lookupToast(s, r);
    }
    case 'filters/search':
      // Search is off in recall mode: it names what it finds (REQ-recall-11).
      // A clear leaks nothing and keeps the peel walk moving.
      return a.value === '' ? null : same(s);
    case 'filters/found':
      return a.ids === null ? null : same(s);
    case 'structure/reconcile':
      return dropVanishedCard(unmaskSheet(s, core(s, a, ctx), ctx), ctx);
    default:
      break;
  }
  return unmaskSheet(s, core(s, a, ctx), ctx);
};

/**
 * The graph changed under an open card (`structure/reconcile`): a card whose
 * technique is no longer an option node of the view — made a reference page,
 * deleted, taken off the game plan, on another device — is dropped, like a
 * quiz question that died (REQ-quiz-12). Its card and grade row go with it,
 * so no key or tap can grade a technique the map no longer shows (a
 * reference page is never graded, SPEC §3). A grade already in flight is
 * still reported when it returns (`recorded`: a card left behind).
 */
function dropVanishedCard(r: Step, ctx: Ctx): Step {
  const pending = r.state.recall.pending;
  if (pending === null || ctx.view.nodes.get(pending.id)?.kind === 'option') return r;
  return {
    state: { ...r.state, recall: { ...r.state.recall, pending: null } },
    effects: r.effects,
  };
}

/**
 * `id` looked up (REQ-recall-10): revealed without a grade. A card still
 * asking about it is dropped — the sheet showed the answer, so a later
 * Reveal → Got it would grade a name that was read, not recalled.
 */
function lookedUp(recall: RecallUi, id: string): RecallUi {
  const pending = recall.pending;
  const asked = pending !== null && pending.phase === 'ask' && pending.id === id;
  return {
    ...recall,
    revealed: addTo(recall.revealed, id),
    pending: asked ? null : pending,
    lookupToasted: true,
  };
}

/** "Revealed without grading", once per recall session. */
function lookupToast(before: GraphUi, r: Step): Step {
  if (before.recall.lookupToasted) return r;
  return { state: r.state, effects: [...r.effects, toast('Revealed without grading')] };
}

/**
 * A technique sheet shows the technique's name, so one that opened on a
 * hidden name by any path other than `navigate` — a deep link (`#<id>`,
 * `?t=<id>`), a parked link landing on `structure/reconcile`, a trail chip
 * — is the same user lookup: the name is revealed without a grade and the
 * canvas label unmasks with it (the model reads `revealed`). A card's own
 * prompt opens no sheet, so it is never unmasked here; a link to the very
 * technique a card asks about drops that card (`lookedUp`).
 */
function unmaskSheet(before: GraphUi, r: Step, ctx: Ctx): Step {
  const s = r.state;
  const sheet = s.sheet;
  if (sheet === null || sheet.kind !== 'technique' || !isHidden(s, sheet.id, ctx)) return r;
  return lookupToast(before, {
    state: { ...s, recall: lookedUp(s.recall, sheet.id) },
    effects: r.effects,
  });
}
