/**
 * Recall mode reducer (Phase 2 spec §2.6 Recall, §6, REQ-recall-*): names
 * hidden; tap → ask card (optional Sure / Unsure) → reveal → Got it (4) /
 * Missed (1) or an explicit GradeRow grade (integer 0–5, anything else
 * refused). Every grade is ONE `recordReview` effect stamped with
 * `gradeSeq`; its return applies only to the card it belongs to; the ripple
 * plays after a successful write only; no client gate on `advances`
 * (REQ-recall-16) and no toast per tap (the HUD reports inline).
 */
import { describe, expect, it } from 'vitest';
import type { DeepLink, GraphAction, Quality } from '../src/app/screens/graph/graphStore';
import { outcomeText, sessionLine } from '../src/app/screens/graph/learn/grades';
import { rippleHops } from '../src/app/screens/graph/learn/ripple';
import { keyAction } from '../src/app/screens/graph/keyboard';
import { previewEdges } from '../src/app/screens/graph/learn/focus';
import { isHidden } from '../src/app/screens/graph/store/recall';
import { urlForState } from '../src/app/screens/graph/urlState';
import { NOT_GRADED_NOTICE } from '../src/shared/reviewCard';
import { createHarness, seedView, T0 } from './helpers/graphHarness';

const view = seedView();
const READY = { ready: true, layoutStatus: 'ready' } as const;
const HGB = 'half_guard_bottom';
const ENTRY = 'entry_to_slx';
const DOGFIGHT = 'dogfight';
const NEXT = '2026-07-12T12:00:00.000Z';

function recallOn() {
  const h = createHarness(view, READY);
  h.dispatch({ type: 'recall/toggle' });
  h.clear();
  return h;
}

/** Recall on, `id` prompted and revealed, effects cleared. */
function shown(id = ENTRY) {
  const h = recallOn();
  h.dispatch({ type: 'recall/prompt', id });
  h.dispatch({ type: 'recall/reveal' });
  h.clear();
  return h;
}

describe('recall/toggle', () => {
  it('on: names hidden, the open technique pre-revealed, search cleared, no message (its row says so)', () => {
    const h = createHarness(view, READY);
    h.dispatch({ type: 'navigate', id: ENTRY });
    h.dispatch({ type: 'filters/search', value: 'kimura' });
    h.dispatch({ type: 'filters/found', ids: new Set(['kimura']) });
    h.clear();
    h.dispatch({ type: 'recall/toggle' });
    const r = h.state().recall;
    expect(r.on).toBe(true);
    expect([...r.revealed]).toEqual([ENTRY]);
    expect(r.pending).toBeNull();
    expect(h.state().filters.search).toBe('');
    expect(h.state().found).toBeNull();
    expect(h.effects).toEqual([]);
  });

  it('on without a technique sheet: nothing revealed; on again → same reference', () => {
    const h = recallOn();
    expect(h.state().recall.revealed.size).toBe(0);
    const s = h.state();
    expect(h.dispatch({ type: 'recall/toggle', on: true }).state).toBe(s);
  });

  it('off after grading: one fade and the session line (+ calibration) as a toast', () => {
    const h = shown();
    h.dispatch({ type: 'recall/grade', hit: true });
    h.resolveReview(true, { advanced: true, nextReview: NEXT });
    const outcomes = h.state().recall.outcomes;
    h.clear();
    h.dispatch({ type: 'recall/toggle' });
    expect(h.state().recall.on).toBe(false);
    expect(h.state().recall.revealed.size).toBe(0);
    expect(h.effects).toEqual([
      { kind: 'fade' },
      { kind: 'toast', message: sessionLine(outcomes) },
    ]);
  });

  it('off with a stated confidence appends the calibration line', () => {
    const h = recallOn();
    h.dispatch({ type: 'recall/prompt', id: ENTRY });
    h.dispatch({ type: 'recall/confidence', value: 'sure' });
    h.dispatch({ type: 'recall/reveal' });
    h.dispatch({ type: 'recall/grade', hit: false });
    h.resolveReview(true);
    expect(h.state().recall.calib).toEqual({
      sureHit: 0,
      sureMiss: 1,
      unsureHit: 0,
      unsureMiss: 0,
    });
    h.clear();
    h.dispatch({ type: 'recall/toggle', on: false });
    expect(h.of('toast')[0]?.message).toBe(
      `${sessionLine(new Map([[ENTRY, { quality: 1, advanced: true, nextReview: null }]]))} · Sure: 0/1 right`,
    );
  });

  it('off with nothing graded: only the fade', () => {
    const h = recallOn();
    h.dispatch({ type: 'recall/toggle' });
    expect(h.effects).toEqual([{ kind: 'fade' }]);
  });
});

// Plan §10.3: the session toast (session line + Sure / Unsure calibration)
// whenever recall ENDS with ≥ 1 grade logged — whatever ended it.
describe('leaving recall by any path reports the session', () => {
  /** Recall on; ENTRY asked (Sure), revealed, Got it, saved; effects cleared. */
  function graded() {
    const h = recallOn();
    h.dispatch({ type: 'recall/prompt', id: ENTRY });
    h.dispatch({ type: 'recall/confidence', value: 'sure' });
    h.dispatch({ type: 'recall/reveal' });
    h.dispatch({ type: 'recall/grade', hit: true });
    h.resolveReview(true, { advanced: true, nextReview: NEXT });
    h.clear();
    return h;
  }
  type H = ReturnType<typeof graded>;
  const SESSION = `${sessionLine(
    new Map([[ENTRY, { quality: 4, advanced: true, nextReview: NEXT }]]),
  )} · Sure: 1/1 right`;
  const sessionToasts = (h: H) => h.of('toast').filter((t) => t.message === SESSION);

  it.each<[string, (h: H) => GraphAction]>([
    ['the toolbar / sheet-header toggle', () => ({ type: 'recall/toggle' })],
    ['the recall HUD’s Done', () => ({ type: 'recall/toggle', on: false })],
    ['the r key', (h) => keyAction({ key: 'r' }, h.state(), view) ?? { type: 'peel' }],
    ['the recall HUD’s Quiz / the toolbar’s Quiz', () => ({ type: 'quiz/start' })],
    ['the q key', (h) => keyAction({ key: 'q' }, h.state(), view) ?? { type: 'peel' }],
  ])('%s', (_name, action) => {
    const h = graded();
    h.dispatch(action(h));
    expect(h.state().recall.on).toBe(false);
    expect(sessionToasts(h)).toHaveLength(1);
  });

  it('the Escape peel (walked down to the recall layer)', () => {
    const h = graded();
    for (let i = 0; i < 10 && h.state().recall.on; i++) h.dispatch({ type: 'peel' });
    expect(h.state().recall.on).toBe(false);
    expect(sessionToasts(h)).toHaveLength(1);
  });

  it('a tour does not end the session: recall stays on, the toast waits for its end', () => {
    const h = graded();
    h.dispatch({ type: 'tour/start', startId: HGB, targetId: 'mount', origin: 'drill' });
    expect(h.state().recall.on).toBe(true);
    expect(h.state().recall.outcomes.size).toBe(1);
    expect(sessionToasts(h)).toHaveLength(0);
    h.dispatch({ type: 'tour/exit' });
    h.dispatch({ type: 'recall/toggle' });
    expect(sessionToasts(h)).toHaveLength(1);
  });

  it('a quiz ending an UNGRADED session toasts nothing (nothing was logged)', () => {
    const h = recallOn();
    h.dispatch({ type: 'recall/prompt', id: ENTRY });
    h.dispatch({ type: 'recall/reveal' });
    h.clear();
    h.dispatch({ type: 'quiz/start' });
    expect(h.state().recall.on).toBe(false);
    expect(h.of('toast')).toEqual([]);
  });

  // B6: the session ends while the card's grade is still being written.
  /** `graded()`, then DOGFIGHT asked (Unsure), revealed, Got it: its write in flight. */
  function writing() {
    const h = graded();
    h.dispatch({ type: 'recall/prompt', id: DOGFIGHT });
    h.dispatch({ type: 'recall/confidence', value: 'unsure' });
    h.dispatch({ type: 'recall/reveal' });
    h.dispatch({ type: 'recall/grade', hit: true });
    h.clear();
    return h;
  }
  const BOTH = `${sessionLine(
    new Map([
      [ENTRY, { quality: 4, advanced: true, nextReview: NEXT }],
      [DOGFIGHT, { quality: 4, advanced: true, nextReview: NEXT }],
    ]),
  )} · Sure: 1/1 right · Unsure: 1/1 right`;
  const recallToasts = (h: H) => h.of('toast').filter((t) => t.message.startsWith('Recall ·'));

  it.each<[string, GraphAction]>([
    ['its toggle', { type: 'recall/toggle' }],
    ['a quiz taking over', { type: 'quiz/start' }],
  ])('%s with a grade still saving: the session toast waits and counts it (B6)', (_n, action) => {
    const h = writing();
    h.dispatch(action);
    expect(h.state().recall.on).toBe(false);
    expect(recallToasts(h)).toEqual([]);
    h.resolveReview(true, { advanced: true, nextReview: NEXT });
    expect(recallToasts(h)).toEqual([{ kind: 'toast', message: BOTH }]);
    expect(h.state().recallTails).toEqual([]);
    // The session is over (a quiz may be asking): no ripple, no card.
    expect(h.of('ripple')).toEqual([]);
    expect(h.state().recall.pending).toBeNull();
  });

  it('a late write that failed: an error toast, then the session line without it (B6)', () => {
    const h = writing();
    h.dispatch({ type: 'recall/toggle' });
    h.resolveReview(false);
    expect(h.of('toast')).toEqual([
      { kind: 'toast', message: 'Could not save the grade', toastKind: 'error' },
      { kind: 'toast', message: SESSION },
    ]);
    expect(h.state().recallTails).toEqual([]);
  });

  // B6 by Escape (adversarial review round 2): the peel never skips a card
  // whose grade is being written — it clears itself when the write lands, and
  // an Escape that reaches the recall layer first ends the session as its
  // toggle does, leaving the tail.
  /** Escape until recall is off; returns the peel actions taken. */
  function escapeUntilRecallOff(h: H): string[] {
    const peeled: string[] = [];
    for (let i = 0; i < 20 && h.state().recall.on; i++) {
      const before = h.state().recall.pending?.phase ?? 'none';
      h.dispatch({ type: 'peel' });
      peeled.push(before);
    }
    return peeled;
  }

  it('Escape with a grade still saving: the card is skipped, its write kept; the session toast waits and counts it (B6)', () => {
    const h = writing();
    escapeUntilRecallOff(h);
    expect(h.state().recall.on).toBe(false);
    expect(h.state().recallTails.map((t) => t.writes.size)).toEqual([1]);
    expect(recallToasts(h)).toEqual([]);
    h.resolveReview(true, { advanced: true, nextReview: NEXT });
    expect(recallToasts(h)).toEqual([{ kind: 'toast', message: BOTH }]);
  });

  it('Escape, then the late write fails: the error toast, then the session line (B6)', () => {
    const h = writing();
    escapeUntilRecallOff(h);
    h.resolveReview(false);
    expect(h.of('toast')).toEqual([
      { kind: 'toast', message: 'Could not save the grade', toastKind: 'error' },
      { kind: 'toast', message: SESSION },
    ]);
  });

  it('Escape once, the write lands, Escape on: the grade and its Unsure are both counted (B6)', () => {
    const h = writing();
    h.dispatch({ type: 'peel' });
    // Escape skips the grading card; its write is kept apart (`recall.writes`).
    expect(h.state().recall.pending).toBeNull();
    expect([...h.state().recall.writes.keys()]).toEqual([2]);
    h.resolveReview(true, { advanced: true, nextReview: NEXT });
    escapeUntilRecallOff(h);
    expect(recallToasts(h)).toEqual([{ kind: 'toast', message: BOTH }]);
  });

  // Adversarial review round 3: any path may clear the card while its grade
  // is being written — the card's ×, asking another technique, a tour — and
  // the write is still counted (with its Sure / Unsure) or reported.
  it.each<[string, (h: H) => void]>([
    ['the card’s ×', (h) => h.dispatch({ type: 'recall/skip' })],
    [
      'asking another technique',
      (h) => h.dispatch({ type: 'node/tap', id: 'knee_shield_recovery' }),
    ],
    [
      'a tour starting',
      (h) => {
        h.dispatch({
          type: 'tour/start',
          startId: 'half_guard_bottom',
          targetId: 'mount',
          origin: 'drill',
        });
        h.dispatch({ type: 'tour/exit' });
      },
    ],
  ])('%s while grading, then the session ends: the toast waits and counts it', (_n, clearCard) => {
    const h = writing();
    clearCard(h);
    h.dispatch({ type: 'recall/toggle', on: false });
    expect(h.state().recall.on).toBe(false);
    expect(recallToasts(h)).toEqual([]);
    h.resolveReview(true, { advanced: true, nextReview: NEXT });
    expect(recallToasts(h)).toEqual([{ kind: 'toast', message: BOTH }]);
  });

  it.each<[string, (h: H) => void]>([
    ['the card’s ×', (h) => h.dispatch({ type: 'recall/skip' })],
    [
      'asking another technique',
      (h) => h.dispatch({ type: 'node/tap', id: 'knee_shield_recovery' }),
    ],
  ])(
    '%s while grading, the session ends, the write fails: the error toast, then the line',
    (_n, clearCard) => {
      const h = writing();
      clearCard(h);
      h.dispatch({ type: 'recall/toggle', on: false });
      h.resolveReview(false);
      expect(h.of('toast')).toEqual([
        { kind: 'toast', message: 'Could not save the grade', toastKind: 'error' },
        { kind: 'toast', message: SESSION },
      ]);
    },
  );

  it('the card’s × while grading, the session still on: the late grade counts with its Unsure', () => {
    const h = writing();
    h.dispatch({ type: 'recall/skip' });
    h.resolveReview(true, { advanced: true, nextReview: NEXT });
    h.dispatch({ type: 'recall/toggle', on: false });
    expect(recallToasts(h)).toEqual([{ kind: 'toast', message: BOTH }]);
  });

  it('Escape while grading skips the card at once: it never collapses the card’s cluster', () => {
    const h = writing();
    const parent = view.nodes.get(DOGFIGHT)?.parent ?? '';
    h.dispatch({ type: 'peel' });
    expect(h.state().recall.pending).toBeNull();
    expect(h.state().mounted.has(parent)).toBe(true);
  });

  // Adversarial review round 4: a failed write re-masked the card it was for
  // while the learner still had it in sight — selected after its ×, Escape or
  // a pane tap (the URL went on naming the technique it hid), or open in its
  // sheet (a name the canvas masked, re-revealed by the next action with a
  // stray "Revealed without grading").
  it.each<[string, GraphAction]>([
    ['the card’s ×', { type: 'recall/skip' }],
    ['Escape', { type: 'peel' }],
    ['a pane tap', { type: 'pane/tap' }],
  ])(
    '%s while grading, then the write fails: still selected, so its name stays (and the URL agrees)',
    (_n, clear) => {
      const h = writing();
      h.dispatch(clear);
      h.resolveReview(false);
      const s = h.state();
      expect(s.selected).toBe(DOGFIGHT);
      expect(isHidden(s, DOGFIGHT, { view })).toBe(false);
      expect(urlForState(s)).toContain(`#${DOGFIGHT}`);
      expect(h.of('toast')).toContainEqual({
        kind: 'toast',
        message: 'Could not save the grade',
        toastKind: 'error',
      });
    },
  );

  it('× while grading, its sheet opened, then the write fails: the sheet keeps its name, no stray lookup', () => {
    const h = writing();
    h.dispatch({ type: 'recall/skip' });
    h.dispatch({ type: 'node/tap', id: DOGFIGHT }); // revealed now: a tap opens its sheet
    expect(h.state().sheet).toMatchObject({ kind: 'technique', id: DOGFIGHT });
    h.resolveReview(false);
    expect(isHidden(h.state(), DOGFIGHT, { view })).toBe(false);
    h.clear();
    h.dispatch({ type: 'tier/set', tier: h.state().tier === 'region' ? 'detail' : 'region' });
    expect(h.of('toast')).toEqual([]);
  });

  it('× while grading, another technique asked, then the write fails: out of sight, so masked again', () => {
    const h = writing();
    h.dispatch({ type: 'recall/skip' });
    h.dispatch({ type: 'node/tap', id: 'knee_shield_recovery' });
    h.resolveReview(false);
    expect(h.state().selected).toBe('knee_shield_recovery');
    expect(isHidden(h.state(), DOGFIGHT, { view })).toBe(true);
  });

  // Adversarial review round 5: recall turning on masked a technique still
  // selected (its sheet closed) while the URL named it; and a failed grade kept
  // in sight stayed revealed for the rest of the session, so recall could never
  // ask it again (REQ-recall-7).
  it('recall turned on with a technique selected, its sheet closed: its name stays, as the URL names it', () => {
    const h = createHarness(view, READY);
    h.dispatch({ type: 'node/tap', id: DOGFIGHT });
    h.dispatch({ type: 'sheet/close' });
    expect(h.state().selected).toBe(DOGFIGHT);
    h.dispatch({ type: 'recall/toggle' });
    expect(isHidden(h.state(), DOGFIGHT, { view })).toBe(false);
    expect(urlForState(h.state())).toContain(`#${DOGFIGHT}`);
  });

  it('× while grading, the write fails, recall off and on: still selected, so still named', () => {
    const h = writing();
    h.dispatch({ type: 'recall/skip' });
    h.resolveReview(false);
    h.dispatch({ type: 'recall/toggle' });
    h.dispatch({ type: 'recall/toggle' });
    expect(h.state().selected).toBe(DOGFIGHT);
    expect(isHidden(h.state(), DOGFIGHT, { view })).toBe(false);
  });

  it.each<[string, GraphAction]>([
    ['the selection cleared', { type: 'selection/clear' }],
    ['its position tapped', { type: 'node/tap', id: HGB }],
  ])(
    'a failed grade kept in sight is masked again once out of sight (%s): re-askable',
    (_n, away) => {
      const h = writing();
      h.dispatch({ type: 'recall/skip' });
      h.resolveReview(false);
      expect(isHidden(h.state(), DOGFIGHT, { view })).toBe(false);
      h.dispatch(away);
      expect(h.state().selected).not.toBe(DOGFIGHT);
      expect(isHidden(h.state(), DOGFIGHT, { view })).toBe(true);
      expect(urlForState(h.state())).not.toContain(`#${DOGFIGHT}`);
      h.dispatch({ type: 'node/tap', id: DOGFIGHT });
      expect(h.state().recall.pending).toMatchObject({ id: DOGFIGHT, phase: 'ask' });
    },
  );

  // Adversarial review round 6: what was named for being in sight stayed
  // named for the whole session — the selected technique as recall turned on,
  // and a failed grade whose retry card was cleared after the failure — so
  // recall could never ask it. Both are named only while in sight now.
  it('the selected technique as recall turns on is named only while in sight: once it leaves, askable', () => {
    const h = createHarness(view, READY);
    h.dispatch({ type: 'node/tap', id: DOGFIGHT });
    h.dispatch({ type: 'sheet/close' });
    h.dispatch({ type: 'recall/toggle' });
    expect(isHidden(h.state(), DOGFIGHT, { view })).toBe(false);
    h.dispatch({ type: 'selection/clear' });
    expect(isHidden(h.state(), DOGFIGHT, { view })).toBe(true);
    h.dispatch({ type: 'node/tap', id: DOGFIGHT });
    expect(h.state().recall.pending).toMatchObject({ id: DOGFIGHT, phase: 'ask' });
  });

  it('the open sheet as recall turns on: named while open and selected, askable once it leaves', () => {
    const h = createHarness(view, READY);
    h.dispatch({ type: 'navigate', id: DOGFIGHT });
    h.dispatch({ type: 'recall/toggle' });
    h.dispatch({ type: 'sheet/close' });
    expect(isHidden(h.state(), DOGFIGHT, { view })).toBe(false);
    h.dispatch({ type: 'selection/clear' });
    expect(isHidden(h.state(), DOGFIGHT, { view })).toBe(true);
  });

  it.each<[string, (h: H) => void]>([
    ['×', (h) => h.dispatch({ type: 'recall/skip' })],
    ['Escape', (h) => h.dispatch({ type: 'peel' })],
    ['a pane tap', (h) => h.dispatch({ type: 'pane/tap' })],
    [
      'another technique asked',
      (h) => h.dispatch({ type: 'node/tap', id: 'knee_shield_recovery' }),
    ],
    [
      'a tour',
      (h) => {
        h.dispatch({ type: 'tour/start', startId: HGB, targetId: 'mount', origin: 'drill' });
        h.dispatch({ type: 'tour/exit' });
      },
    ],
  ])(
    'the write fails on the card, its retry card is then cleared (%s): askable once out of sight',
    (_n, clear) => {
      const h = writing();
      h.resolveReview(false);
      expect(h.state().recall.pending).toMatchObject({ id: DOGFIGHT, phase: 'shown' });
      clear(h);
      h.dispatch({ type: 'selection/clear' });
      expect(isHidden(h.state(), DOGFIGHT, { view })).toBe(true);
      h.dispatch({ type: 'recall/prompt', id: DOGFIGHT });
      expect(h.state().recall.pending).toMatchObject({ id: DOGFIGHT, phase: 'ask' });
    },
  );

  it('a retried grade that saves is graded: named for the rest of the session', () => {
    const h = writing();
    h.resolveReview(false);
    h.dispatch({ type: 'recall/grade', hit: true }); // the retry
    h.resolveReview(true, { advanced: true, nextReview: NEXT });
    h.dispatch({ type: 'selection/clear' });
    expect(isHidden(h.state(), DOGFIGHT, { view })).toBe(false);
  });

  // Adversarial review round 7: a failure on the card put its technique in
  // `sightOnly`, and the re-mask then hid it while its RETRY was still being
  // written; the retry saving (or being refused) never named it again, so a
  // saved grade was asked again, or a refused card refused again.
  /** `writing()`, its write failed on the card: the retry card, its technique named while in sight. */
  function retryCard(): H {
    const h = writing();
    h.resolveReview(false);
    expect(h.state().recall.pending).toMatchObject({ id: DOGFIGHT, phase: 'shown' });
    return h;
  }

  it('the retry in flight, ×, out of sight, the retry saves: graded, so named for the session', () => {
    const h = retryCard();
    h.dispatch({ type: 'recall/grade', hit: true });
    h.dispatch({ type: 'recall/skip' });
    h.dispatch({ type: 'selection/clear' });
    h.resolveReview(true, { advanced: true, nextReview: NEXT });
    expect(h.state().recall.outcomes.has(DOGFIGHT)).toBe(true);
    expect(isHidden(h.state(), DOGFIGHT, { view })).toBe(false);
  });

  it('the retry in flight, another technique asked, the retry saves: never asked again', () => {
    const h = retryCard();
    h.dispatch({ type: 'recall/grade', hit: true });
    h.dispatch({ type: 'node/tap', id: 'knee_shield_recovery' });
    h.resolveReview(true, { advanced: true, nextReview: NEXT });
    h.dispatch({ type: 'recall/skip' });
    h.dispatch({ type: 'recall/prompt', id: DOGFIGHT });
    expect(h.state().recall.pending?.id).not.toBe(DOGFIGHT);
  });

  it.each<[string, (h: H) => void]>([
    ['on the card', () => undefined],
    [
      'after ×, out of sight',
      (h) => {
        h.dispatch({ type: 'recall/skip' });
        h.dispatch({ type: 'selection/clear' });
      },
    ],
  ])('the retry refused %s: named for the session, never asked (and refused) again', (_n, away) => {
    const h = retryCard();
    h.dispatch({ type: 'recall/grade', hit: true });
    away(h);
    h.resolveReview(false, { refused: true });
    h.dispatch({ type: 'selection/clear' });
    expect(isHidden(h.state(), DOGFIGHT, { view })).toBe(false);
  });

  it('a tour started over a retry card re-masks it at once: a stale camera/settled keeps the state', () => {
    const h = retryCard();
    h.dispatch({ type: 'node/tap', id: HGB }); // a position: the card stays, the selection moves
    h.dispatch({ type: 'tour/start', startId: HGB, targetId: 'mount', origin: 'drill' });
    expect(isHidden(h.state(), DOGFIGHT, { view })).toBe(true);
    const s = h.state();
    expect(h.dispatch({ type: 'camera/settled', intent: s.intent - 1 }).state).toBe(s);
  });

  // Adversarial review round 4: a second session that ended inside the first
  // one's write replaced its tail, so that grade was never counted (or its
  // failure never said). Each ended session now waits for its own writes.
  /** `writing()`, its session ended; a second one grades ENTRY Missed (seq 3) and ends too. */
  function twoSessions() {
    const h = writing(); // DOGFIGHT's write (seq 2) in flight
    h.dispatch({ type: 'recall/toggle' }); // ends: waits on seq 2
    h.dispatch({ type: 'recall/toggle' }); // a new session
    h.dispatch({ type: 'recall/prompt', id: ENTRY });
    h.dispatch({ type: 'recall/reveal' });
    h.dispatch({ type: 'recall/grade', hit: false }); // seq 3 in flight
    h.dispatch({ type: 'recall/toggle' }); // ends: waits on seq 3
    h.clear();
    return h;
  }
  const landed = (seq: number, id: string, quality: Quality): GraphAction => ({
    type: 'review/recorded',
    seq,
    id,
    ok: true,
    quality,
    advanced: true,
    nextReview: NEXT,
  });
  const MISSED = sessionLine(new Map([[ENTRY, { quality: 1, advanced: true, nextReview: NEXT }]]));

  it('two sessions ended inside one write: each waits for its own writes, then says its own line', () => {
    const h = twoSessions();
    expect(recallToasts(h)).toEqual([]);
    expect(h.state().recallTails.map((t) => [...t.writes.keys()])).toEqual([[2], [3]]);
    h.dispatch(landed(3, ENTRY, 1)); // the second session's write lands first
    expect(recallToasts(h)).toEqual([{ kind: 'toast', message: MISSED }]);
    h.clear();
    h.dispatch(landed(2, DOGFIGHT, 4)); // then the first one's: DOGFIGHT and its Unsure count
    expect(recallToasts(h)).toEqual([{ kind: 'toast', message: BOTH }]);
    expect(h.state().recallTails).toEqual([]);
  });

  it('two sessions ended inside one write, the older write fails: its error toast, then its line', () => {
    const h = twoSessions();
    h.dispatch({ type: 'review/recorded', seq: 2, id: DOGFIGHT, ok: false });
    expect(h.of('toast')).toEqual([
      { kind: 'toast', message: 'Could not save the grade', toastKind: 'error' },
      { kind: 'toast', message: SESSION },
    ]);
    expect(h.state().recallTails.map((t) => [...t.writes.keys()])).toEqual([[3]]);
  });
});

describe('prompt / reveal / skip', () => {
  it('a tap on a hidden technique prompts: card, selection, no sheet, history, camera, tick, url', () => {
    const h = recallOn();
    const before = h.state();
    h.dispatch({ type: 'node/tap', id: ENTRY });
    const s = h.state();
    expect(s.recall.pending).toEqual({ id: ENTRY, phase: 'ask', confidence: null });
    expect(s.selected).toBe(ENTRY);
    expect(s.sheet).toBeNull();
    expect(s.history[0]).toBe(ENTRY);
    expect(s.expanded.has(HGB)).toBe(true);
    expect(s.intent).toBe(before.intent + 1);
    expect(h.effects).toEqual([
      { kind: 'cluster', id: HGB, dir: 'in', n: 4, bulk: false },
      { kind: 'camera', intent: s.intent, goal: { kind: 'reveal', id: ENTRY, rect: 'node' } },
      { kind: 'haptic', pattern: 'tick' },
      { kind: 'url', push: false },
    ]);
  });

  it('the second tap on the asked node reveals it', () => {
    const h = recallOn();
    h.dispatch({ type: 'node/tap', id: ENTRY });
    h.clear();
    h.dispatch({ type: 'node/tap', id: ENTRY });
    expect(h.state().recall.pending).toEqual({ id: ENTRY, phase: 'shown', confidence: null });
    expect(h.state().recall.revealed.has(ENTRY)).toBe(true);
    // The name is out: the URL may carry `#<id>` again (it was held back while asking).
    expect(h.effects).toEqual([
      { kind: 'haptic', pattern: 'tick' },
      { kind: 'url', push: false },
    ]);
  });

  it('confidence is stated in the ask phase only', () => {
    const h = recallOn();
    h.dispatch({ type: 'recall/prompt', id: ENTRY });
    h.dispatch({ type: 'recall/confidence', value: 'unsure' });
    expect(h.state().recall.pending?.confidence).toBe('unsure');
    h.dispatch({ type: 'recall/reveal' });
    const s = h.state();
    expect(h.dispatch({ type: 'recall/confidence', value: 'sure' }).state).toBe(s);
    expect(s.recall.pending?.confidence).toBe('unsure');
  });

  it('skip (and the recallCard peel) reveals the name without a grade', () => {
    const h = recallOn();
    h.dispatch({ type: 'recall/prompt', id: ENTRY });
    h.dispatch({ type: 'recall/skip' });
    expect(h.state().recall.pending).toBeNull();
    expect(h.state().recall.revealed.has(ENTRY)).toBe(true);
    expect(h.of('recordReview')).toEqual([]);
  });

  it('a revealed technique taps like Phase 1 (select + sheet)', () => {
    const h = recallOn();
    h.dispatch({ type: 'recall/prompt', id: ENTRY });
    h.dispatch({ type: 'recall/skip' });
    h.dispatch({ type: 'node/tap', id: ENTRY });
    expect(h.state().sheet?.id).toBe(ENTRY);
  });

  it('positions and already-revealed ids are never prompted', () => {
    const h = recallOn();
    const s = h.state();
    expect(h.dispatch({ type: 'recall/prompt', id: HGB }).state).toBe(s);
    h.dispatch({ type: 'node/tap', id: HGB });
    expect(h.state().recall.pending).toBeNull();
  });
});

describe('recall/grade → recordReview (spec §6)', () => {
  it('Got it → quality 4 + a tick; the card waits in grading with its seq', () => {
    const h = shown();
    h.dispatch({ type: 'recall/grade', hit: true });
    expect(h.effects).toEqual([
      { kind: 'recordReview', seq: 1, techniqueId: ENTRY, quality: 4 },
      { kind: 'haptic', pattern: 'tick' },
    ]);
    expect(h.state().gradeSeq).toBe(1);
    expect(h.state().recall.pending).toEqual({
      id: ENTRY,
      phase: 'grading',
      confidence: null,
      seq: 1,
      quality: 4,
    });
  });

  it('Missed → quality 1 and no haptic (a failure is never punished)', () => {
    const h = shown();
    h.dispatch({ type: 'recall/grade', hit: false });
    expect(h.effects).toEqual([{ kind: 'recordReview', seq: 1, techniqueId: ENTRY, quality: 1 }]);
  });

  it.each([0, 1, 2, 3, 4, 5])(
    'a GradeRow grade %i wins and emits NO haptic (the row owns it)',
    (q) => {
      const h = shown();
      h.dispatch({ type: 'recall/grade', hit: q >= 3, quality: q });
      expect(h.effects).toEqual([{ kind: 'recordReview', seq: 1, techniqueId: ENTRY, quality: q }]);
    },
  );

  it.each([2.5, 6, -1, Number.NaN])('an invalid grade %s is refused (same reference)', (q) => {
    const h = shown();
    const s = h.state();
    expect(h.dispatch({ type: 'recall/grade', hit: true, quality: q }).state).toBe(s);
    expect(h.effects).toEqual([]);
  });

  it('only a revealed card grades', () => {
    const h = recallOn();
    h.dispatch({ type: 'recall/prompt', id: ENTRY });
    const s = h.state();
    expect(h.dispatch({ type: 'recall/grade', hit: true }).state).toBe(s);
  });
});

describe('review/recorded', () => {
  it('ok: card done, outcome kept (reviewFeedback wording), ripple AFTER the write', () => {
    const h = shown();
    h.dispatch({ type: 'recall/grade', hit: true });
    h.clear();
    h.resolveReview(true, { advanced: true, nextReview: NEXT });
    const r = h.state().recall;
    expect(r.pending).toBeNull();
    const outcome = { quality: 4 as const, advanced: true, nextReview: NEXT };
    expect(r.outcomes.get(ENTRY)).toEqual(outcome);
    expect(r.lastOutcome).toBe(outcomeText(outcome, T0));
    expect(r.lastOutcome).toBe('Graded 4/5 — next review in 3 days');
    expect(h.effects).toEqual([{ kind: 'ripple', waves: rippleHops(view, ENTRY), tone: 'hit' }]);
    // No toast per tap: the HUD reports inline.
    expect(h.of('toast')).toEqual([]);
  });

  it('ok with a miss: neutral ripple tone', () => {
    const h = shown();
    h.dispatch({ type: 'recall/grade', hit: false });
    h.clear();
    h.resolveReview(true, { advanced: true });
    expect(h.of('ripple')[0]?.tone).toBe('miss');
  });

  it('!ok: back to the revealed card to retry, an ERROR toast, nothing recorded, no ripple', () => {
    const h = shown();
    h.dispatch({ type: 'recall/grade', hit: true, quality: 5 });
    h.clear();
    h.resolveReview(false);
    expect(h.state().recall.pending).toEqual({ id: ENTRY, phase: 'shown', confidence: null });
    expect(h.state().recall.outcomes.size).toBe(0);
    // REQ-recall-7: an error-kind toast (the kit's red variant + warn haptic).
    expect(h.effects).toEqual([
      { kind: 'toast', message: 'Could not save the grade', toastKind: 'error' },
    ]);
  });

  it('a refused write (no longer a review card): the card is dropped, never re-armed; a neutral notice', () => {
    const h = shown();
    const calib = h.state().recall.calib;
    h.dispatch({ type: 'recall/grade', hit: true });
    h.clear();
    h.resolveReview(false, { refused: true });
    // No "shown" card to retry: a retry could only be refused again.
    expect(h.state().recall.pending).toBeNull();
    expect(h.state().recall.revealed.has(ENTRY)).toBe(true);
    expect(h.state().recall.outcomes.size).toBe(0);
    expect(h.state().recall.calib).toBe(calib);
    expect(h.effects).toEqual([{ kind: 'toast', message: NOT_GRADED_NOTICE }]);
    // The name stays revealed: a tap on it asks nothing, so it cannot be graded again.
    h.dispatch({ type: 'node/tap', id: ENTRY });
    expect(h.state().recall.pending).toBeNull();
  });

  it('a refused write for a card left behind: B untouched, A stays revealed (not re-askable)', () => {
    const h = shown(ENTRY);
    h.dispatch({ type: 'recall/grade', hit: true }); // A: seq 1
    h.dispatch({ type: 'recall/prompt', id: DOGFIGHT });
    const b = h.state().recall.pending;
    h.clear();
    h.dispatch({ type: 'review/recorded', seq: 1, id: ENTRY, ok: false, refused: true });
    expect(h.state().recall.pending).toBe(b);
    expect(h.state().recall.revealed.has(ENTRY)).toBe(true);
    expect(h.effects).toEqual([{ kind: 'toast', message: NOT_GRADED_NOTICE }]);
  });

  it('a seq nobody waits for any more (its ended session already reported it) → same reference', () => {
    const h = shown();
    h.dispatch({ type: 'recall/grade', hit: true });
    h.dispatch({ type: 'recall/toggle' });
    h.resolveReview(true); // the ended session's late grade: reported once (B6)
    const s = h.state();
    expect(s.recallTails).toEqual([]);
    const step = h.dispatch({
      type: 'review/recorded',
      seq: 1,
      id: ENTRY,
      ok: true,
      quality: 4,
      advanced: true,
      nextReview: null,
    });
    expect(step.state).toBe(s);
    expect(step.effects).toEqual([]);
  });

  it('no client gate: grading the same technique twice emits a second write (logged-only is the repo’s call)', () => {
    const h = shown();
    h.dispatch({ type: 'recall/grade', hit: true });
    h.resolveReview(true, { advanced: true });
    // A new session hides it again once it is no longer selected (a selected
    // technique keeps its name); grade it a second time the same day.
    h.dispatch({ type: 'selection/clear' });
    h.dispatch({ type: 'recall/toggle' });
    h.dispatch({ type: 'recall/toggle' });
    h.dispatch({ type: 'recall/prompt', id: ENTRY });
    h.dispatch({ type: 'recall/reveal' });
    h.dispatch({ type: 'recall/grade', hit: true });
    expect(h.of('recordReview').map((e) => e.seq)).toEqual([1, 2]);
    h.resolveReview(true, { advanced: false });
    expect(h.state().recall.outcomes.get(ENTRY)?.advanced).toBe(false);
    expect(h.state().recall.lastOutcome).toBe(
      outcomeText({ quality: 4, advanced: false, nextReview: null }, T0),
    );
  });

  it('quick A-then-B: A failing restores only A (masked again), B’s card is untouched', () => {
    const h = shown(ENTRY);
    h.dispatch({ type: 'recall/grade', hit: true }); // A: seq 1
    h.dispatch({ type: 'recall/prompt', id: DOGFIGHT });
    h.dispatch({ type: 'recall/reveal' });
    h.dispatch({ type: 'recall/grade', hit: false }); // B: seq 2
    const b = h.state().recall.pending;
    expect(b).toMatchObject({ id: DOGFIGHT, phase: 'grading', seq: 2 });
    h.clear();
    h.dispatch({ type: 'review/recorded', seq: 1, id: ENTRY, ok: false });
    expect(h.state().recall.pending).toBe(b);
    expect(h.state().recall.revealed.has(ENTRY)).toBe(false);
    expect(h.state().recall.revealed.has(DOGFIGHT)).toBe(true);
    expect(h.effects).toEqual([
      { kind: 'toast', message: 'Could not save the grade', toastKind: 'error' },
    ]);
    // A is askable again.
    h.resolveReview(true);
    h.dispatch({ type: 'node/tap', id: ENTRY });
    expect(h.state().recall.pending).toMatchObject({ id: ENTRY, phase: 'ask' });
  });

  it('A saved after the learner moved on: A’s outcome is still reported, B untouched', () => {
    const h = shown(ENTRY);
    h.dispatch({ type: 'recall/grade', hit: true });
    h.dispatch({ type: 'recall/prompt', id: DOGFIGHT });
    const b = h.state().recall.pending;
    h.dispatch({
      type: 'review/recorded',
      seq: 1,
      id: ENTRY,
      ok: true,
      quality: 4,
      advanced: true,
      nextReview: NEXT,
    });
    expect(h.state().recall.pending).toBe(b);
    expect(h.state().recall.outcomes.get(ENTRY)).toEqual({
      quality: 4,
      advanced: true,
      nextReview: NEXT,
    });
  });

  it('outcomes keep grading order; a re-grade moves to the end', () => {
    const h = recallOn();
    for (const id of [ENTRY, DOGFIGHT]) {
      h.dispatch({ type: 'recall/prompt', id });
      h.dispatch({ type: 'recall/reveal' });
      h.dispatch({ type: 'recall/grade', hit: true });
      h.resolveReview(true);
    }
    expect([...h.state().recall.outcomes.keys()]).toEqual([ENTRY, DOGFIGHT]);
  });
});

describe('lookups and search while recall is on', () => {
  it('navigate to a hidden technique reveals it without a grade; one toast per session', () => {
    const h = recallOn();
    h.dispatch({ type: 'navigate', id: ENTRY });
    expect(h.state().recall.revealed.has(ENTRY)).toBe(true);
    expect(h.state().recall.lookupToasted).toBe(true);
    expect(h.state().sheet?.id).toBe(ENTRY);
    expect(h.of('recordReview')).toEqual([]);
    expect(h.of('toast')).toEqual([{ kind: 'toast', message: 'Revealed without grading' }]);
    h.clear();
    h.dispatch({ type: 'navigate', id: DOGFIGHT });
    expect(h.state().recall.revealed.has(DOGFIGHT)).toBe(true);
    expect(h.of('toast')).toEqual([]);
  });

  // REQ-recall-10: a technique sheet shows its name — every way one opens
  // on a hidden technique is a lookup, revealed WITHOUT a grade.
  const at = (patch: Partial<DeepLink>): DeepLink => ({
    hashId: null,
    conceptIds: [],
    sheet: null,
    nav: null,
    ...patch,
  });
  it.each<[string, GraphAction]>([
    [
      'a deep link ?t=<id>',
      { type: 'deeplink', link: at({ sheet: { kind: 'technique', id: ENTRY } }) },
    ],
    ['a deep link #<id>', { type: 'deeplink', link: at({ hashId: ENTRY }) }],
    [
      'a Today drill link ?nav=tonight#<id>',
      { type: 'deeplink', link: at({ hashId: ENTRY, nav: 'tonight' }) },
    ],
    [
      'a popped ?t=<id> (back / forward)',
      { type: 'popstate', link: at({ sheet: { kind: 'technique', id: ENTRY } }) },
    ],
    ['a popped #<id>', { type: 'popstate', link: at({ hashId: ENTRY }) }],
    ['a quick-nav pick', { type: 'navigate', id: ENTRY }],
  ])('%s opening a hidden technique’s sheet reveals it, toasts, grades nothing', (_n, a) => {
    const h = recallOn();
    h.dispatch(a);
    const s = h.state();
    expect(s.sheet).toMatchObject({ kind: 'technique', id: ENTRY });
    expect(s.recall.revealed.has(ENTRY)).toBe(true);
    expect(isHidden(s, ENTRY, { view })).toBe(false);
    expect(h.of('recordReview')).toEqual([]);
    expect(h.of('toast').filter((t) => t.message === 'Revealed without grading')).toHaveLength(1);
  });

  it('the lookup toast is once per session, whichever path looked up', () => {
    const h = recallOn();
    h.dispatch({ type: 'deeplink', link: at({ hashId: ENTRY }) });
    h.dispatch({ type: 'popstate', link: at({ sheet: { kind: 'technique', id: DOGFIGHT } }) });
    h.dispatch({ type: 'navigate', id: 'knee_shield_recovery' });
    expect(h.state().recall.revealed).toEqual(new Set([ENTRY, DOGFIGHT, 'knee_shield_recovery']));
    expect(h.of('toast').filter((t) => t.message === 'Revealed without grading')).toHaveLength(1);
  });

  it('a link to the technique a card is ASKING about drops the card (no grade after reading it)', () => {
    const h = recallOn();
    h.dispatch({ type: 'node/tap', id: ENTRY });
    expect(h.state().recall.pending).toMatchObject({ id: ENTRY, phase: 'ask' });
    h.dispatch({ type: 'deeplink', link: at({ sheet: { kind: 'technique', id: ENTRY } }) });
    expect(h.state().recall.pending).toBeNull();
    expect(h.state().recall.revealed.has(ENTRY)).toBe(true);
    const s = h.state();
    expect(h.dispatch({ type: 'recall/reveal' }).state).toBe(s);
    expect(h.dispatch({ type: 'recall/grade', hit: true }).state).toBe(s);
    expect(h.of('recordReview')).toEqual([]);
  });

  it('a card asking about ANOTHER technique survives a lookup', () => {
    const h = recallOn();
    h.dispatch({ type: 'node/tap', id: ENTRY });
    h.dispatch({ type: 'popstate', link: at({ sheet: { kind: 'technique', id: DOGFIGHT } }) });
    expect(h.state().recall.revealed.has(DOGFIGHT)).toBe(true);
    expect(h.state().recall.revealed.has(ENTRY)).toBe(false);
    // The card is still up (the sheet is another technique's).
    expect(h.state().recall.pending).toMatchObject({ id: ENTRY, phase: 'ask' });
  });

  it('a parked link landing on structure/reconcile is a lookup too', () => {
    const without = seedView(undefined, (seed) => ({
      ...seed,
      techniques: seed.techniques.filter((t) => t.id !== ENTRY),
    }));
    const h = createHarness(without, READY);
    h.dispatch({ type: 'recall/toggle' });
    h.dispatch({ type: 'deeplink', link: at({ sheet: { kind: 'technique', id: ENTRY } }) });
    expect(h.state().pendingDeepLink).not.toBeNull();
    const n = createHarness(view, h.state());
    n.dispatch({ type: 'structure/reconcile' });
    expect(n.state().sheet).toMatchObject({ kind: 'technique', id: ENTRY });
    expect(n.state().recall.revealed.has(ENTRY)).toBe(true);
    expect(n.of('toast')).toContainEqual({ kind: 'toast', message: 'Revealed without grading' });
  });

  // Review round 1: a card whose technique left the map (made a reference
  // page, deleted, taken off the game plan, on another device) is dropped on
  // `structure/reconcile`, like a quiz question that died — no key or tap can
  // grade it any more (a reference page is never graded, SPEC §3).
  it.each([
    ['asking', 'ask'],
    ['revealed', 'shown'],
  ] as const)(
    'structure/reconcile removing the technique of an %s card drops the card; no grade key reaches recordReview',
    (_label, phase) => {
      const h = phase === 'ask' ? recallOn() : shown(ENTRY);
      if (phase === 'ask') h.dispatch({ type: 'recall/prompt', id: ENTRY });
      expect(h.state().recall.pending).toMatchObject({ id: ENTRY, phase });
      const without = seedView(undefined, (seed) => ({
        ...seed,
        techniques: seed.techniques.filter((t) => t.id !== ENTRY),
      }));
      const n = createHarness(without, h.state());
      n.dispatch({ type: 'structure/reconcile' });
      expect(n.state().recall.pending).toBeNull();
      expect(n.state().recall.on).toBe(true);
      n.dispatch({ type: 'recall/reveal' });
      for (const key of ['4', '0', 'g', 'x']) {
        const action = keyAction({ key }, n.state(), without);
        if (action !== null) n.dispatch(action);
      }
      n.dispatch({ type: 'recall/grade', hit: true });
      expect(n.of('recordReview')).toEqual([]);
    },
  );

  it('structure/reconcile that keeps the asked technique keeps the card', () => {
    const h = shown(ENTRY);
    const pending = h.state().recall.pending;
    const without = seedView(undefined, (seed) => ({
      ...seed,
      techniques: seed.techniques.filter((t) => t.id !== 'kimura'),
    }));
    const n = createHarness(without, h.state());
    n.dispatch({ type: 'structure/reconcile' });
    expect(n.state().recall.pending).toEqual(pending);
    n.dispatch({ type: 'recall/grade', hit: true });
    expect(n.of('recordReview')).toEqual([
      { kind: 'recordReview', seq: 1, techniqueId: ENTRY, quality: 4 },
    ]);
  });

  it('a prompt is not a lookup: the asked name stays hidden, nothing toasts', () => {
    const h = recallOn();
    h.dispatch({ type: 'node/tap', id: ENTRY });
    expect(h.state().recall.revealed.has(ENTRY)).toBe(false);
    expect(h.of('toast')).toEqual([]);
  });

  it.each<[string, GraphAction]>([
    ['filters/search', { type: 'filters/search', value: 'kim' }],
    ['filters/found', { type: 'filters/found', ids: new Set(['kimura']) }],
  ])('%s is a no-op (names would leak through the dim channel)', (_name, a) => {
    const h = recallOn();
    const s = h.state();
    expect(h.dispatch(a).state).toBe(s);
  });

  it('a tour keeps recall on but drops the card; a quiz turns recall off', () => {
    const h = recallOn();
    h.dispatch({ type: 'recall/prompt', id: ENTRY });
    h.dispatch({ type: 'tour/start', startId: HGB, targetId: 'mount', origin: 'pick' });
    expect(h.state().recall.on).toBe(true);
    expect(h.state().recall.pending).toBeNull();
    const q = recallOn();
    q.dispatch({ type: 'quiz/start' });
    expect(q.state().recall.on).toBe(false);
    const s = q.state();
    expect(q.dispatch({ type: 'recall/toggle' }).state).toBe(s);
  });
});

describe('a prompt names nothing it hides (URL) and takes the body’s one accent', () => {
  it('the URL drops `#<id>` while the card asks; reveal and skip write it back', () => {
    const h = recallOn();
    h.dispatch({ type: 'node/tap', id: ENTRY });
    expect(h.state().selected).toBe(ENTRY);
    expect(urlForState(h.state())).toBe('/graph');
    h.clear();
    h.dispatch({ type: 'recall/reveal' });
    expect(h.of('url')).toEqual([{ kind: 'url', push: false }]);
    expect(urlForState(h.state())).toBe(`/graph#${ENTRY}`);

    const k = recallOn();
    k.dispatch({ type: 'recall/prompt', id: DOGFIGHT });
    expect(urlForState(k.state())).toBe('/graph');
    k.clear();
    k.dispatch({ type: 'peel' }); // the recallCard layer = skip: the name shows
    expect(k.state().recall.pending).toBeNull();
    expect(k.of('url')).toEqual([{ kind: 'url', push: false }]);
    expect(urlForState(k.state())).toBe(`/graph#${DOGFIGHT}`);
  });

  // A4: a mode entered over an asking card must never let a later URL write
  // name the masked technique (`#<id>` is its name, sanitised).
  it.each<[string, GraphAction]>([
    [
      'a tour (Tonight’s Rehearse chain)',
      { type: 'tour/start', startId: HGB, targetId: 'mount', origin: 'drill' },
    ],
    ['a quiz', { type: 'quiz/start' }],
    ['focus mode', { type: 'focus/set', id: HGB }],
    ['a chain pick', { type: 'chain/toggle' }],
  ])('%s entered over an asking card never writes the masked id into the URL', (_n, a) => {
    const h = recallOn();
    h.dispatch({ type: 'node/tap', id: ENTRY });
    expect(urlForState(h.state())).toBe('/graph');
    h.dispatch(a);
    /** The name is still masked (recall on, not revealed): no URL may carry it. */
    const leaks = (): boolean => {
      const s = h.state();
      return isHidden(s, ENTRY, { view }) && urlForState(s).includes(`#${ENTRY}`);
    };
    expect(leaks()).toBe(false);
    // Later URL writes of the mode: a sheet opened and closed (a tour step's
    // ▶ Video, a position sheet), a peel.
    for (const next of [
      { type: 'sheet/openPosition', id: HGB },
      { type: 'sheet/close' },
      { type: 'peel' },
    ] as const) {
      h.dispatch(next);
      expect(leaks(), next.type).toBe(false);
    }
  });

  it('a tour over an asking card drops the card AND its masked selection (a url write follows)', () => {
    const h = recallOn();
    h.dispatch({ type: 'node/tap', id: ENTRY });
    h.clear();
    h.dispatch({ type: 'tour/start', startId: HGB, targetId: 'mount', origin: 'drill' });
    const s = h.state();
    expect(s.recall.on).toBe(true);
    expect(s.recall.pending).toBeNull();
    expect(s.recall.revealed.has(ENTRY)).toBe(false); // dropped, not revealed
    expect(s.selected).toBeNull();
    expect(h.of('url')).toEqual([{ kind: 'url', push: false }]);
    expect(urlForState(s)).toBe('/graph');
    // The tour's own step still lands normally: exit, then the URL is clean.
    h.dispatch({ type: 'tour/exit' });
    expect(urlForState(h.state())).not.toContain(ENTRY);
  });

  it('a REVEALED card’s selection survives a tour (the name is out: nothing to hide)', () => {
    const h = recallOn();
    h.dispatch({ type: 'node/tap', id: ENTRY });
    h.dispatch({ type: 'recall/reveal' });
    h.dispatch({ type: 'tour/start', startId: HGB, targetId: 'mount', origin: 'drill' });
    expect(h.state().selected).toBe(ENTRY);
  });

  it('a position selected in recall mode keeps its hash (only the asked card is held back)', () => {
    const h = recallOn();
    h.dispatch({ type: 'navigate', id: HGB });
    expect(urlForState(h.state())).toBe(`/graph#${HGB}`);
  });

  it('a prompt clears a path preview (Play) — fade + the route reset — and closes quick-nav', () => {
    const h = createHarness(view, READY);
    h.dispatch({ type: 'focus/set', id: HGB });
    h.dispatch({ type: 'preview/set', id: 'mount' });
    h.dispatch({ type: 'quickNav/set', open: true });
    const preview = h.state().pathPreview;
    expect(preview).not.toBeNull();
    h.dispatch({ type: 'recall/toggle' });
    h.clear();
    h.dispatch({ type: 'node/tap', id: ENTRY });
    const s = h.state();
    expect(s.recall.pending?.id).toBe(ENTRY);
    expect(s.pathPreview).toBeNull();
    expect(s.quickNav).toBe(false);
    expect(s.focus?.id).toBe(HGB); // focus mode itself stays
    if (preview === null) return;
    expect(h.effects.slice(0, 2)).toEqual([
      { kind: 'fade' },
      { kind: 'drawPath', edgeIds: previewEdges(preview, view), mode: 'reset' },
    ]);
  });

  it('a preview set while a card asks keeps the card; setting it closes quick-nav', () => {
    const h = recallOn();
    h.dispatch({ type: 'focus/set', id: HGB });
    h.dispatch({ type: 'node/tap', id: ENTRY });
    h.dispatch({ type: 'quickNav/set', open: true });
    h.dispatch({ type: 'node/longPress', id: 'mount' });
    const s = h.state();
    expect(s.pathPreview?.to).toBe('mount');
    expect(s.recall.pending).toEqual({ id: ENTRY, phase: 'ask', confidence: null });
    expect(s.quickNav).toBe(false);
  });
});

describe('Sure / Unsure calibration counts what was RECORDED', () => {
  it('a failed write that is retried counts once', () => {
    const h = recallOn();
    h.dispatch({ type: 'recall/prompt', id: ENTRY });
    h.dispatch({ type: 'recall/confidence', value: 'sure' });
    h.dispatch({ type: 'recall/reveal' });
    h.dispatch({ type: 'recall/grade', hit: true });
    expect(h.state().recall.calib.sureHit).toBe(0); // sent, not recorded
    h.resolveReview(false);
    expect(h.state().recall.pending?.phase).toBe('shown');
    expect(h.state().recall.calib.sureHit).toBe(0);
    h.dispatch({ type: 'recall/grade', hit: true });
    h.resolveReview(true);
    expect(h.state().recall.calib).toEqual({
      sureHit: 1,
      sureMiss: 0,
      unsureHit: 0,
      unsureMiss: 0,
    });
    h.clear();
    h.dispatch({ type: 'recall/toggle', on: false });
    expect(h.of('toast')[0]?.message).toMatch(/ · Sure: 1\/1 right$/);
  });

  it('a write that failed and was never retried does not count', () => {
    const h = recallOn();
    h.dispatch({ type: 'recall/prompt', id: ENTRY });
    h.dispatch({ type: 'recall/confidence', value: 'unsure' });
    h.dispatch({ type: 'recall/reveal' });
    h.dispatch({ type: 'recall/grade', hit: false });
    h.resolveReview(false);
    h.dispatch({ type: 'recall/skip' });
    expect(h.state().recall.calib).toEqual({
      sureHit: 0,
      sureMiss: 0,
      unsureHit: 0,
      unsureMiss: 0,
    });
  });
});
