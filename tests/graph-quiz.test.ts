/**
 * Fill-in-the-map quiz plan (Phase 2 spec §4.8, REQ-quiz-*): the pool
 * (techniques with a leads-to), the need ranking (due, most overdue first →
 * reviewed by ease → new last), the interleave (no two consecutive questions
 * from one position when avoidable), the cap and determinism; and the
 * reducer half (store/quiz.ts): start / pick (4 or 1 through recordReview) /
 * next / exit / reconcile, and taps owned by the quiz.
 */
import { describe, expect, it } from 'vitest';
import type { DeepLink } from '../src/app/screens/graph/graphStore';
import { keyAction } from '../src/app/screens/graph/keyboard';
import { planQuiz, type QuizQuestion } from '../src/app/screens/graph/learn/quiz';
import { quizSummaryModel } from '../src/app/screens/graph/learn/QuizSummary';
import { rippleHops } from '../src/app/screens/graph/learn/ripple';
import { NOT_GRADED_NOTICE } from '../src/shared/reviewCard';
import { parseDeepLink } from '../src/app/screens/graph/urlState';
import {
  T0,
  createHarness,
  reviewed,
  seedTechnique,
  seedView,
  withSrs,
} from './helpers/graphHarness';

const view = seedView();

describe('planQuiz', () => {
  it('pool = techniques with a leads-to; the answer is where it leads, pos its position', () => {
    const all = planQuiz(view, T0, 100);
    const pool = [...view.nodes.values()].filter(
      (n) => n.kind === 'option' && n.children.length > 0,
    );
    expect(all).toHaveLength(pool.length);
    for (const q of all) {
      const node = view.nodes.get(q.tech);
      expect(q.answer).toBe(node?.children[0]);
      expect(q.pos).toBe(node?.parent);
    }
    // Submissions (no leads-to) are never asked.
    expect(all.some((q) => q.tech === 'rear_naked_choke')).toBe(false);
  });

  it('caps at max (default 10)', () => {
    expect(planQuiz(view, T0)).toHaveLength(10);
    expect(planQuiz(view, T0, 3)).toHaveLength(3);
  });

  it('interleaves: consecutive questions never share a position when avoidable', () => {
    const qs = planQuiz(view, T0, 100);
    // The pool spans many positions, so only the tail may be forced to repeat.
    let repeats = 0;
    for (let i = 1; i < qs.length; i++) if (qs[i]?.pos === qs[i - 1]?.pos) repeats++;
    const first10 = qs.slice(0, 10);
    for (let i = 1; i < first10.length; i++) expect(first10[i]?.pos).not.toBe(first10[i - 1]?.pos);
    expect(repeats).toBeLessThanOrEqual(2);
  });

  it('ranks need: due (most overdue first) → reviewed by ease ascending → new last', () => {
    let v = view;
    v = withSrs(v, 'dogfight', reviewed(10, 3)); // not due, ease 2.5
    v = withSrs(v, 'hip_bump_sweep', reviewed(10, 3, { easeFactor: 1.9 })); // not due, ease 1.9
    v = withSrs(v, 'knee_slide', reviewed(3, 4)); // 1 d overdue
    v = withSrs(v, 'guard_pull', reviewed(3, 8)); // 5 d overdue
    const qs = planQuiz(v, T0, 6).map((q) => q.tech);
    expect(qs.slice(0, 4)).toEqual(['guard_pull', 'knee_slide', 'hip_bump_sweep', 'dogfight']);
    // Then the new ones.
    const newOnes = qs.slice(4);
    for (const id of newOnes) expect(v.nodes.get(id)?.srs?.repetitions).toBe(0);
  });

  it('interleave beats rank when two top items share a position', () => {
    let v = view;
    v = withSrs(v, 'ankle_pick', reviewed(3, 9)); // standing, most overdue
    v = withSrs(v, 'foot_sweep', reviewed(3, 8)); // standing, next
    v = withSrs(v, 'knee_slide', reviewed(3, 4)); // half_guard_top
    const qs = planQuiz(v, T0, 3).map((q) => q.tech);
    expect(qs).toEqual(['ankle_pick', 'knee_slide', 'foot_sweep']);
  });

  it('is deterministic for a fixed now, and a later now re-ranks by dueness', () => {
    expect(planQuiz(view, T0)).toEqual(planQuiz(view, T0));
    let v = withSrs(view, 'hip_bump_sweep', reviewed(10, 3, { easeFactor: 1.5 })); // due T0 + 7 d
    v = withSrs(v, 'dogfight', reviewed(5, 3)); // due T0 + 2 d, ease 2.5
    expect(planQuiz(v, T0, 2).map((q) => q.tech)).toEqual(['hip_bump_sweep', 'dogfight']);
    const later = new Date(Date.parse(T0) + 3 * 86_400_000).toISOString();
    expect(planQuiz(v, later, 2).map((q) => q.tech)).toEqual(['dogfight', 'hip_bump_sweep']);
  });

  it('an empty pool yields no questions (no technique has a leads-to)', () => {
    const v = seedView(T0, (s) => ({
      ...s,
      techniques: s.techniques.map((t) => ({ ...t, leads_to: null })),
    }));
    expect(planQuiz(v, T0)).toEqual([]);
    expect(seedTechnique('dogfight').leads_to).not.toBeNull(); // the shared seed is untouched
  });
});

// ─── Reducer half: store/quiz.ts (spec §2.6 Quiz, REQ-quiz-*) ────────────────

describe('quiz reducer', () => {
  const READY = { ready: true, layoutStatus: 'ready' } as const;
  const QS = planQuiz(view, T0, 10);
  const question = (i: number): QuizQuestion => {
    const q = QS[i];
    if (q === undefined) throw new Error(`no question ${i}`);
    return q;
  };
  const Q0 = question(0);
  const Q1 = question(1);
  const wrongFor = (answer: string): string => (answer === 'mount' ? 'standing' : 'mount');
  const started = () => {
    const h = createHarness(view, READY);
    h.dispatch({ type: 'quiz/start' });
    h.clear();
    return h;
  };

  it('start: ten planned questions, the first one’s position opened, the whole map in sight', () => {
    const h = createHarness(view, READY);
    h.dispatch({ type: 'focus/set', id: 'mount' });
    h.dispatch({ type: 'recall/toggle' });
    h.dispatch({ type: 'navigate', id: 'entry_to_slx' });
    h.dispatch({ type: 'quickNav/set', open: true });
    h.clear();
    const before = h.state();
    h.dispatch({ type: 'quiz/start' });
    const s = h.state();
    expect(s.quiz).toEqual({
      questions: QS,
      index: 0,
      picked: null,
      opened: Q0.pos,
      results: [],
      startedAtMs: h.now(),
      done: false,
    });
    expect(s.focus).toBeNull();
    expect(s.recall.on).toBe(false);
    expect(s.sheet).toBeNull();
    expect(s.quickNav).toBe(false);
    expect(s.intent).toBe(before.intent + 1);
    expect(h.effects[0]).toEqual({ kind: 'fade' });
    expect(h.of('url')).toEqual([{ kind: 'url', push: false }]); // the sheet closed
    // Any position may be the answer: they are all there to tap, none dimmed by a search.
    expect(h.of('camera')).toEqual([
      { kind: 'camera', intent: s.intent, goal: { kind: 'overview' } },
    ]);
    expect(s.filters.search).toBe('');
    expect(s.found).toBeNull();
    expect(s.expanded.has(Q0.pos)).toBe(true);
  });

  it('opens one position at a time: each question’s own closes with it, not one that was open before', () => {
    const h = started();
    const open = new Set<string>(h.state().expanded);
    expect([...open]).toEqual([Q0.pos]);
    for (let i = 0; i < QS.length - 1; i += 1) {
      const q = question(i);
      h.dispatch({ type: 'quiz/pick', positionId: q.answer });
      h.dispatch({ type: 'quiz/next' });
      // Only the one now asked about: ten would crowd the map.
      expect([...h.state().expanded], `question ${i + 2}`).toEqual([question(i + 1).pos]);
      expect(h.state().quiz?.opened).toBe(question(i + 1).pos);
    }
    // A position the learner had open stays open after its question.
    const own = createHarness(view, READY);
    own.dispatch({ type: 'node/tap', id: Q0.pos });
    own.dispatch({ type: 'quiz/start' });
    expect(own.state().quiz?.opened).toBeNull();
    own.dispatch({ type: 'quiz/pick', positionId: Q0.answer });
    own.dispatch({ type: 'quiz/next' });
    expect(own.state().expanded.has(Q0.pos)).toBe(true);
    expect(own.state().expanded.has(Q1.pos)).toBe(true);
  });

  it('an empty pool: a toast, not started', () => {
    const bare = seedView(undefined, (seed) => ({
      ...seed,
      techniques: seed.techniques.map((t) => ({ ...t, leads_to: null })),
    }));
    const h = createHarness(bare, READY);
    const s = h.state();
    const step = h.dispatch({ type: 'quiz/start' });
    expect(step.state).toBe(s);
    expect(step.effects).toEqual([
      { kind: 'toast', message: 'Nothing to quiz yet: add leads-to links' },
    ]);
  });

  it('a correct pick: recordReview 4, the answer edge draws in, success haptic — no ripple yet', () => {
    const h = started();
    h.dispatch({ type: 'node/tap', id: Q0.answer });
    const s = h.state();
    expect(s.quiz?.picked).toBe(Q0.answer);
    expect(s.quiz?.results).toEqual([{ tech: Q0.tech, picked: Q0.answer, correct: true, seq: 1 }]);
    expect(s.gradeSeq).toBe(1);
    // Plan §10.8: the ripple waits for the write (review/recorded), never the pick.
    expect(h.effects).toEqual([
      { kind: 'recordReview', seq: 1, techniqueId: Q0.tech, quality: 4 },
      { kind: 'drawPath', edgeIds: [`le_${Q0.tech}__${Q0.answer}`], mode: 'in' },
      { kind: 'haptic', pattern: 'success' },
    ]);
  });

  it('the ripple fires on review/recorded ok for THAT gradeSeq — a correct answer only', () => {
    const h = started();
    h.dispatch({ type: 'quiz/pick', positionId: Q0.answer });
    h.clear();
    h.resolveReview(true);
    expect(h.effects).toEqual([{ kind: 'ripple', waves: rippleHops(view, Q0.tech), tone: 'hit' }]);
    // A saved WRONG answer: no ripple (spec §2.6 "ripple iff correct").
    h.dispatch({ type: 'quiz/next' });
    h.dispatch({ type: 'quiz/pick', positionId: wrongFor(Q1.answer) });
    h.clear();
    h.resolveReview(true);
    expect(h.of('ripple')).toEqual([]);
    // A seq nobody is waiting for (another pick's, or stale): nothing.
    const s = h.state();
    h.dispatch({
      type: 'review/recorded',
      seq: 99,
      id: Q0.tech,
      ok: true,
      quality: 4,
      advanced: true,
      nextReview: null,
    });
    expect(h.state()).toBe(s);
    expect(h.of('ripple')).toEqual([]);
  });

  it('a late return still ripples its own answer after the learner moved on', () => {
    const h = started();
    h.dispatch({ type: 'quiz/pick', positionId: Q0.answer }); // seq 1
    h.dispatch({ type: 'quiz/next' });
    h.clear();
    h.dispatch({
      type: 'review/recorded',
      seq: 1,
      id: Q0.tech,
      ok: true,
      quality: 4,
      advanced: true,
      nextReview: null,
    });
    expect(h.effects).toEqual([{ kind: 'ripple', waves: rippleHops(view, Q0.tech), tone: 'hit' }]);
  });

  it('a wrong pick: recordReview 1 (a failed retrieval), the answer revealed, no haptic', () => {
    const h = started();
    const wrong = wrongFor(Q0.answer);
    h.dispatch({ type: 'quiz/pick', positionId: wrong });
    expect(h.state().quiz?.results[0]).toEqual({
      tech: Q0.tech,
      picked: wrong,
      correct: false,
      seq: 1,
    });
    expect(h.effects).toEqual([
      { kind: 'recordReview', seq: 1, techniqueId: Q0.tech, quality: 1 },
      { kind: 'drawPath', edgeIds: [`le_${Q0.tech}__${Q0.answer}`], mode: 'in' },
    ]);
  });

  it('owns the canvas: technique taps, pane taps, long-presses and a second pick are ignored', () => {
    const h = started();
    const s = h.state();
    for (const a of [
      { type: 'node/tap', id: Q0.tech },
      { type: 'pane/tap' },
      { type: 'node/longPress', id: Q0.pos },
    ] as const) {
      expect(h.dispatch(a).state).toBe(s);
    }
    h.dispatch({ type: 'quiz/pick', positionId: Q0.answer });
    const picked = h.state();
    expect(h.dispatch({ type: 'node/tap', id: wrongFor(Q0.answer) }).state).toBe(picked);
  });

  it('next: resets the answered edge, opens the next question’s position; the last one → done', () => {
    const h = started();
    h.dispatch({ type: 'quiz/pick', positionId: Q0.answer });
    const before = h.state();
    h.clear();
    h.dispatch({ type: 'quiz/next' });
    const s = h.state();
    expect(s.quiz?.index).toBe(1);
    expect(s.quiz?.picked).toBeNull();
    expect(s.intent).toBe(before.intent + 1);
    expect(h.effects[0]).toEqual({
      kind: 'drawPath',
      edgeIds: [`le_${Q0.tech}__${Q0.answer}`],
      mode: 'reset',
    });
    expect(h.of('camera').map((c) => c.goal)).toEqual([{ kind: 'overview' }]);
    // Next before a pick is refused.
    expect(h.dispatch({ type: 'quiz/next' }).state).toBe(s);
    for (let i = 1; i < QS.length; i++) {
      const q = h.state().quiz?.questions[h.state().quiz?.index ?? 0];
      h.dispatch({ type: 'quiz/pick', positionId: q?.answer ?? '' });
      h.dispatch({ type: 'quiz/next' });
    }
    expect(h.state().quiz?.done).toBe(true);
    expect(h.state().quiz?.results).toHaveLength(QS.length);
  });

  it('exit: dim and hidden edges restored, the answered count toasted (none when 0)', () => {
    const h = started();
    h.dispatch({ type: 'quiz/pick', positionId: Q0.answer });
    h.clear();
    h.dispatch({ type: 'peel' });
    expect(h.state().quiz).toBeNull();
    expect(h.effects).toEqual([
      { kind: 'fade' },
      { kind: 'drawPath', edgeIds: QS.map((q) => `le_${q.tech}__${q.answer}`), mode: 'reset' },
      { kind: 'toast', message: 'Quiz ended: 1 answered' },
    ]);
    const quiet = started();
    quiet.dispatch({ type: 'quiz/exit' });
    expect(quiet.of('toast')).toEqual([]);
  });

  it('the results’ drill (a tour started over the quiz) ends it with the same exit (B3)', () => {
    const h = started();
    // Every question answered, the first one wrong: the results sheet is up.
    for (let i = 0; i < QS.length; i++) {
      const q = question(i);
      h.dispatch({ type: 'quiz/pick', positionId: i === 0 ? wrongFor(q.answer) : q.answer });
      h.dispatch({ type: 'quiz/next' });
    }
    expect(h.state().quiz?.done).toBe(true);
    const drill = quizSummaryModel(h.state().quiz, view)?.drill;
    if (drill == null) throw new Error('the first miss has a drill');
    h.clear();
    h.dispatch(drill);
    expect(h.state().quiz).toBeNull();
    expect(h.state().tour?.origin).toBe('drill');
    // As Done / × / Escape give it: every answer edge reset (the last pick's
    // is still drawn — `next` on the last question resets nothing), the count.
    expect(h.effects).toContainEqual({
      kind: 'drawPath',
      edgeIds: QS.map((q) => `le_${q.tech}__${q.answer}`),
      mode: 'reset',
    });
    expect(h.of('toast').map((t) => t.message)).toContain(`Quiz ended: ${QS.length} answered`);
    expect(h.of('fade')).toHaveLength(1);
  });

  it('a failed write is an ERROR toast and no ripple (no retry UI); success changes nothing but the write set', () => {
    const h = started();
    h.dispatch({ type: 'quiz/pick', positionId: Q0.answer });
    h.clear();
    const s = h.state();
    expect(s.quizWrites.size).toBe(1);
    h.resolveReview(true);
    // Only the write left the in-flight set (quizWrites); the quiz is untouched.
    const after = h.state();
    expect(after.quiz).toBe(s.quiz);
    expect(after.quizWrites.size).toBe(0);
    expect({ ...after, quizWrites: s.quizWrites }).toEqual(s);
    h.dispatch({ type: 'quiz/next' });
    h.dispatch({ type: 'quiz/pick', positionId: Q1.answer });
    h.clear();
    h.resolveReview(false);
    // REQ-quiz-11: an error toast; the correct pick's ripple never plays.
    expect(h.effects).toEqual([
      { kind: 'toast', message: 'Could not save the grade', toastKind: 'error' },
    ]);
    expect(h.state().quiz?.results).toHaveLength(2);
  });

  it('a refused write (no longer a review card) is a neutral notice, not an error; no ripple', () => {
    const h = started();
    h.dispatch({ type: 'quiz/pick', positionId: Q0.answer });
    h.clear();
    h.resolveReview(false, { refused: true });
    expect(h.effects).toEqual([{ kind: 'toast', message: NOT_GRADED_NOTICE }]);
    expect(h.state().quiz?.results).toHaveLength(0); // review8 #6: a refusal is no answer
  });

  it('a quiz grade’s return is never applied by recall', () => {
    const h = createHarness(view, READY);
    h.dispatch({ type: 'recall/toggle' });
    h.dispatch({ type: 'quiz/start' });
    h.dispatch({ type: 'quiz/pick', positionId: Q0.answer });
    h.resolveReview(true, { advanced: true });
    expect(h.state().recall.outcomes.size).toBe(0);
    expect(h.state().recall.lastOutcome).toBeNull();
  });

  it('structure/reconcile removing an UPCOMING question drops it; the quiz goes on', () => {
    const h = started();
    const later = QS.slice(1).find((q) => q.tech !== Q0.tech && q.answer !== Q0.pos);
    if (later === undefined) throw new Error('no independent later question');
    const changed = seedView(undefined, (seed) => ({
      ...seed,
      techniques: seed.techniques.filter((t) => t.id !== later.tech),
    }));
    const n = createHarness(changed, h.state());
    n.dispatch({ type: 'structure/reconcile' });
    const quiz = n.state().quiz;
    expect(quiz?.index).toBe(0);
    expect(quiz?.questions[0]).toEqual(Q0);
    expect(quiz?.questions).toEqual(QS.filter((q) => q.tech !== later.tech));
    expect(n.of('toast')).toEqual([]);
  });

  it('start: no leftover selection (it would read as a pick); a running quiz is never replaced', () => {
    const h = createHarness(view, READY);
    h.dispatch({ type: 'navigate', id: 'half_guard_bottom' });
    h.clear();
    h.dispatch({ type: 'quiz/start' });
    expect(h.state().selected).toBeNull();
    expect(h.of('url')).toEqual([{ kind: 'url', push: false }]); // `#id` leaves the URL
    h.dispatch({ type: 'quiz/pick', positionId: Q0.answer });
    const s = h.state();
    // `q` / a second start mid-quiz: the 1 answer stays, to be summarised by quiz/exit.
    expect(h.dispatch({ type: 'quiz/start' }).state).toBe(s);
    expect(h.state().quiz?.results).toHaveLength(1);
  });

  it('next: a clean slate — no selection, no sheet looked up after the pick', () => {
    const h = started();
    h.dispatch({ type: 'navigate', id: Q0.answer });
    h.dispatch({ type: 'quiz/pick', positionId: Q0.answer });
    h.dispatch({ type: 'navigate', id: Q0.tech }); // a lookup after the pick is fine
    expect(h.state().sheet?.kind).toBe('technique');
    h.clear();
    h.dispatch({ type: 'quiz/next' });
    const s = h.state();
    expect(s.selected).toBeNull();
    expect(s.sheet).toBeNull();
    expect(h.of('url')).toEqual([{ kind: 'url', push: false }]);
  });

  it('an unanswered question is never spoiled by a location (popstate, deep link) or a key', () => {
    const h = started();
    const s = h.state();
    const link = (patch: Partial<DeepLink>): DeepLink => ({
      hashId: null,
      conceptIds: [],
      sheet: null,
      nav: null,
      ...patch,
    });
    // A technique lookup or a position sheet would name where it leads.
    expect(h.dispatch({ type: 'navigate', id: Q0.tech }).state).toBe(s);
    expect(h.dispatch({ type: 'sheet/openPosition', id: Q0.pos }).state).toBe(s);
    h.dispatch({ type: 'popstate', link: link({ sheet: { kind: 'technique', id: Q0.tech } }) });
    expect(h.state().sheet).toBeNull();
    h.dispatch({ type: 'popstate', link: link({ sheet: { kind: 'position', id: Q0.pos } }) });
    expect(h.state().sheet).toBeNull();
    h.dispatch({ type: 'popstate', link: link({ hashId: Q0.tech }) });
    expect(h.state().selected).not.toBe(Q0.tech);
    h.dispatch({
      type: 'deeplink',
      link: link({ hashId: Q0.tech, sheet: { kind: 'technique', id: Q0.tech } }),
    });
    expect(h.state().sheet).toBeNull();
    expect(h.state().selected).not.toBe(Q0.tech);
    // A position in a link still lands (it names no answer).
    h.dispatch({ type: 'deeplink', link: link({ hashId: Q0.pos }) });
    expect(h.state().selected).toBe(Q0.pos);
    expect(h.state().quiz?.picked).toBeNull();
    // Answered: lookups are open again.
    h.dispatch({ type: 'quiz/pick', positionId: Q0.answer });
    h.dispatch({ type: 'popstate', link: link({ sheet: { kind: 'technique', id: Q0.tech } }) });
    expect(h.state().sheet).toMatchObject({ kind: 'technique', id: Q0.tech });
  });

  describe("a Back's own hold and rewrite, before the first layout (cloud-lows review rounds 2-3)", () => {
    // The popstate holds and rewrites itself. A Back across router entries
    // writes nothing: the screen reads the entry it landed on as a link right
    // after, which holds the same and rewrites (tests/graph-url-history.test.ts).
    const entry = (patch: Partial<DeepLink>): DeepLink => ({
      hashId: null,
      conceptIds: [],
      sheet: null,
      nav: null,
      ...patch,
    });
    const back = (link: DeepLink) => {
      const h = createHarness(view, { ready: true, layoutStatus: 'loading' });
      h.dispatch({ type: 'quiz/start' });
      h.clear();
      h.dispatch({ type: 'popstate', link });
      return h;
    };
    const KIMURA = { kind: 'technique', id: 'kimura' } as const;
    const REWRITE = { kind: 'url', push: false, rewrite: true } as const;

    it.each([
      ['a Tonight entry naming a technique', entry({ nav: 'tonight', hashId: 'kimura' })],
      [
        'a sheet entry with a concept',
        entry({ sheet: KIMURA, hashId: 'kimura', conceptIds: ['kuzushi'] }),
      ],
    ])('%s: what the quiz does not hold waits, and the bar is rewritten', (_, link) => {
      const h = back(link);
      expect(h.state().sheet).toBeNull();
      expect(h.state().pendingDeepLink).toEqual({ ...link, sheet: null, hashId: null });
      expect(h.of('url')).toEqual([REWRITE]);
    });

    it('a sheet entry: nothing is left to wait, and the bar is rewritten', () => {
      const h = back(entry({ sheet: KIMURA, hashId: 'kimura' }));
      expect(h.state().sheet).toBeNull();
      expect(h.state().pendingDeepLink).toBeNull();
      expect(h.of('url')).toEqual([REWRITE]);
    });
  });

  it('keyboard traversal, a quick-nav pick or a trail chip never opens a technique sheet mid-question', () => {
    const h = createHarness(view, READY);
    h.dispatch({ type: 'navigate', id: Q0.tech }); // in the trail from before the quiz
    h.dispatch({ type: 'quiz/start' });
    h.clear();
    // Arrow keys: onto the question's position (allowed: no sheet), then ↓
    // onto its first technique — the reducer holds it (GraphKeys does too:
    // `quizHidesAnswer`, graph-screen.test.tsx).
    const first = keyAction({ key: 'ArrowRight' }, h.state(), view);
    expect(first?.type).toBe('navigate');
    h.dispatch({ type: 'navigate', id: Q0.pos });
    expect(h.state().selected).toBe(Q0.pos);
    expect(h.state().sheet).toBeNull();
    h.clear();
    const down = keyAction({ key: 'ArrowDown' }, h.state(), view);
    const tech = view.nodes.get(Q0.pos)?.children[0];
    expect(down).toEqual({ type: 'navigate', id: tech });
    const s = h.state();
    if (down !== null) expect(h.dispatch(down).state).toBe(s);
    // A quick-nav pick is `navigate` (and the drawer is not even mounted
    // during a quiz: GraphScreen renders it only while `quiz === null`).
    expect(h.dispatch({ type: 'navigate', id: Q0.tech }).state).toBe(s);
    // A trail chip reaches the core's `navigate` from under this slice.
    expect(s.history).toContain(Q0.tech);
    expect(h.dispatch({ type: 'trail/pick', id: Q0.tech }).state).toBe(s);
    expect(h.of('url')).toEqual([]);
    // Answered: the same lookups open again.
    h.dispatch({ type: 'quiz/pick', positionId: Q0.answer });
    h.dispatch({ type: 'trail/pick', id: Q0.tech });
    expect(h.state().sheet).toMatchObject({ kind: 'technique', id: Q0.tech });
  });

  it('Escape: a sheet over the quiz closes first, then the quiz ends', () => {
    const h = started();
    h.dispatch({ type: 'quiz/pick', positionId: Q0.answer });
    h.dispatch({ type: 'navigate', id: Q0.tech });
    expect(h.state().sheet).not.toBeNull();
    h.dispatch({ type: 'peel' });
    expect(h.state().sheet).toBeNull();
    expect(h.state().quiz).not.toBeNull();
    h.dispatch({ type: 'peel' });
    expect(h.state().quiz).toBeNull();
  });

  it('structure/reconcile removing the CURRENT question’s technique ends the quiz with a toast', () => {
    const h = started();
    const changed = seedView(undefined, (seed) => ({
      ...seed,
      techniques: seed.techniques.filter((t) => t.id !== Q0.tech),
    }));
    const n = createHarness(changed, h.state());
    n.dispatch({ type: 'structure/reconcile' });
    expect(n.state().quiz).toBeNull();
    expect(n.of('toast').at(-1)).toEqual({ kind: 'toast', message: 'The map changed: quiz ended' });
    // An unrelated change keeps it.
    expect(QS.some((q) => q.tech === 'kimura')).toBe(false); // a submission: no leads-to
    const other = seedView(undefined, (seed) => ({
      ...seed,
      techniques: seed.techniques.filter((t) => t.id !== 'kimura'),
    }));
    const kept = createHarness(other, h.state());
    kept.dispatch({ type: 'structure/reconcile' });
    expect(kept.state().quiz).not.toBeNull();
  });
});

describe('a quiz grade that lands after its quiz ended (adversarial review round 2)', () => {
  const READY = { ready: true, layoutStatus: 'ready' } as const;
  /** A quiz started and its first question answered: that grade's write in flight. */
  function picked() {
    const h = createHarness(view, READY);
    h.dispatch({ type: 'quiz/start' });
    const q = h.state().quiz?.questions[0];
    if (q === undefined) throw new Error('no question');
    h.dispatch({ type: 'quiz/pick', positionId: q.answer });
    h.clear();
    return h;
  }
  const messages = (h: ReturnType<typeof picked>) => h.of('toast').map((t) => t.message);

  it('exited (×, Escape, q) before the write returns: a failed write still says so', () => {
    const h = picked();
    h.dispatch({ type: 'quiz/exit' });
    h.clear();
    h.resolveReview(false);
    expect(h.of('toast')).toEqual([
      { kind: 'toast', message: 'Could not save the grade', toastKind: 'error' },
    ]);
  });

  it('exited, then the repo refuses it: the neutral notice, not an error', () => {
    const h = picked();
    h.dispatch({ type: 'quiz/exit' });
    h.clear();
    h.resolveReview(false, { refused: true });
    expect(messages(h)).toEqual([NOT_GRADED_NOTICE]);
  });

  it('exited, then the write lands: nothing to say, no ripple on a map that left the quiz', () => {
    const h = picked();
    h.dispatch({ type: 'quiz/exit' });
    h.clear();
    h.resolveReview(true);
    expect(h.effects).toEqual([]);
  });

  it("the results' drill (a tour) starts before the last write returns, then it fails: said", () => {
    const h = createHarness(view, READY);
    h.dispatch({ type: 'quiz/start' });
    const quiz = h.state().quiz;
    if (quiz === null) throw new Error('no quiz');
    // Every answer wrong, so the results offer a drill.
    for (let i = 0; i < quiz.questions.length; i++) {
      const q = h.state().quiz?.questions[h.state().quiz?.index ?? 0];
      if (q === undefined) break;
      const wrong = view.positionIds.find((id) => id !== q.answer) ?? q.answer;
      h.dispatch({ type: 'quiz/pick', positionId: wrong });
      if (i < quiz.questions.length - 1) h.resolveReview(true);
      h.dispatch({ type: 'quiz/next' });
    }
    expect(h.state().quiz?.done).toBe(true);
    const drill = quizSummaryModel(h.state().quiz, view)?.drill ?? null;
    if (drill === null) throw new Error('no drill');
    h.dispatch(drill);
    expect(h.state().quiz).toBeNull();
    h.clear();
    h.resolveReview(false);
    expect(messages(h)).toContain('Could not save the grade');
  });

  it('while the quiz is on, nothing changed: a failed write is said once', () => {
    const h = picked();
    h.resolveReview(false);
    expect(messages(h)).toEqual(['Could not save the grade']);
  });
});

// Adversarial review round 8: a link parked before the quiz (its technique not
// synced yet) landed on `structure/reconcile` during an unanswered question
// and opened that technique's sheet — the quiz holds back a deep link's sheet,
// but not this landing.
describe('a parked link landing during a question', () => {
  it('opens no technique sheet while the question is unanswered', () => {
    const V0 = seedView();
    const V1 = seedView(T0, (seed) => ({
      ...seed,
      techniques: seed.techniques.map((t) => (t.id === 'dogfight' ? { ...t, in_gameplan: 0 } : t)),
    }));
    const before = createHarness(V1, { ready: true, layoutStatus: 'ready' });
    before.dispatch({ type: 'deeplink', link: parseDeepLink({ hash: '', search: '?t=dogfight' }) });
    expect(before.state().pendingDeepLink?.sheet?.id).toBe('dogfight');
    before.dispatch({ type: 'quiz/start' });
    expect(before.state().quiz?.picked).toBeNull();
    const h = createHarness(V0, before.state());
    h.dispatch({ type: 'structure/reconcile' });
    expect(h.state().quiz).not.toBeNull();
    expect(h.state().sheet).toBeNull();
  });
});

// Adversarial review round 9: the hold covered `structure/reconcile` only; a
// link parked by the first layout landed on `layout/ready` over the question.
describe('a link parked by the first layout, landing during a question', () => {
  it('opens no sheet while the question is unanswered', async () => {
    const { layoutSkeleton } = await import('../src/app/screens/graph/layout/skeleton');
    const h = createHarness(view);
    h.dispatch({
      type: 'ready',
      rows: [],
      link: parseDeepLink({ hash: '', search: '?t=dogfight' }),
      isDesktop: false,
    });
    const run = h.of('runSkeleton').at(-1);
    if (run === undefined) throw new Error('no skeleton run');
    h.dispatch({ type: 'quiz/start' });
    expect(h.state().quiz?.picked).toBeNull();
    h.dispatch({
      type: 'layout/ready',
      intent: run.intent,
      result: await layoutSkeleton(run.input),
    });
    expect(h.state().quiz).not.toBeNull();
    expect(h.state().sheet).toBeNull();
  });
});
