/**
 * Phase 2 learning surfaces (P2-T6; phase2 spec §3.6–§3.8, §5.1–§5.4, §6,
 * §7.2 "graph-surfaces"): the recall card and HUD, the quiz's question and
 * results, the tour step card and its summary.
 *
 * Three layers per surface, like tests/graph-overlays.test.tsx:
 * - the pure model on the real seed, reached through the REAL composed
 *   reducer (the harness checks the §2.1 invariants after every dispatch);
 * - the markup, `renderToStaticMarkup` of the hook-free bodies, and of the
 *   connected Sheets / Panels inside a graph store;
 * - the handlers, by walking the returned element tree and calling the
 *   props React would call, and the store actions each surface dispatches,
 *   run through the harness (so "one haptic owner per grade", the 4 / 1
 *   map and the tour's controls are checked end to end).
 *
 * The GradeRow's internals are pinned in tests/kit-primitives.test.tsx:
 * here only its PRESENCE (`.k-graderow`) and the props the graph passes
 * (`keyboard={false}`, `disabled`, the preview hint) are asserted, so Phase 3
 * can restructure the row without touching this file.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isValidElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MotionConfig } from 'motion/react';
import { describe, expect, it, vi } from 'vitest';
import { Button } from '../src/app/ui/kit/Button';
import { GradeRow } from '../src/app/ui/kit/GradeRow';
import { IconButton } from '../src/app/ui/kit/IconButton';
import type { GraphNodeInfo, GraphView } from '../src/app/screens/graph/graphData';
import { INITIAL, type GraphUi, type QuizUi } from '../src/app/screens/graph/graphStore';
import type { LayoutPoint } from '../src/app/screens/graph/layout/persist';
import {
  layoutSkeleton,
  skeletonInput,
  skeletonPoints,
} from '../src/app/screens/graph/layout/skeleton';
import { previewGradeFor, sessionTally } from '../src/app/screens/graph/learn/grades';
import {
  QuizCard,
  quizCardActions,
  quizCardModel,
  type QuizCardModel,
} from '../src/app/screens/graph/learn/QuizCard';
import {
  QuizSummary,
  QuizSummaryBody,
  drillLabel,
  quizSummaryActions,
  quizSummaryModel,
} from '../src/app/screens/graph/learn/QuizSummary';
import {
  RecallCard,
  RecallCardBody,
  RecallGradeButton,
  recallCardActions,
  recallCardModel,
  type RecallCardBodyProps,
  type RecallCardModel,
} from '../src/app/screens/graph/learn/RecallCard';
import {
  RecallHud,
  RecallHudBody,
  recallHudActions,
  recallHudModel,
} from '../src/app/screens/graph/learn/RecallHud';
import {
  TourCard,
  TourCardBody,
  TourCardHeader,
  TourPacingButton,
  tourCardActions,
  tourCardModel,
  TOUR_SNAPS,
  type TourCardActions,
  type TourCardModel,
} from '../src/app/screens/graph/learn/TourCard';
import {
  TourSummary,
  TourSummaryBody,
  formatDuration,
  tourSummaryActions,
  tourSummaryModel,
} from '../src/app/screens/graph/learn/TourSummary';
import { planQuiz } from '../src/app/screens/graph/learn/quiz';
import { TOUR } from '../src/app/screens/graph/learn/tourClock';
import { nameOf } from '../src/app/screens/graph/store/helpers';
import { ruleBody } from './helpers/cssCascade';
import { createHarness, reviewed, seedView, T0, T0_MS, withSrs } from './helpers/graphHarness';
import { call, count, elements, esc, renderMap, type AnyElement } from './helpers/mapRender';
import { code } from './helpers/staticImports';
import { entryKind, listDir } from './helpers/walk';

// ─── Fixtures ────────────────────────────────────────────────────────────────

/** `dogfight` reviewed 3 days ago on a 10-day interval: a real preview. */
const view = withSrs(seedView(), 'dogfight', reviewed(10, 3));

function layoutOf(v: GraphView): ReadonlyMap<string, LayoutPoint> {
  return new Map<string, LayoutPoint>(
    [...skeletonPoints(layoutSkeleton(skeletonInput(v)))].map(([id, p]) => [
      id,
      { ...p, source: 'auto' },
    ]),
  );
}

const layout = layoutOf(view);

/** A laid-out, ready map with `patch` on top. */
function ui(patch: Partial<GraphUi> = {}): GraphUi {
  return { ...INITIAL, ready: true, layoutStatus: 'ready', layout, ...patch };
}

function harness(init: Partial<GraphUi> = {}, v: GraphView = view) {
  return createHarness(v, ui(init), { ms: T0_MS });
}

const render = (node: ReactNode, state: GraphUi, v: GraphView = view): string =>
  renderMap(node, state, v);

const GRAPH_DIR = fileURLToPath(new URL('../src/app/screens/graph/', import.meta.url));
const LEARN_CSS = readFileSync(join(GRAPH_DIR, 'graph-learn.css'), 'utf8');
const src = (rel: string): string => readFileSync(join(GRAPH_DIR, rel), 'utf8');

/** The words of the filled buttons of some markup (SPEC §8: one per screen body). */
const filled = (html: string): string[] =>
  [
    ...html.matchAll(/<button[^>]*class="[^"]*\bk-btn--primary\b[^"]*"[^>]*>([\s\S]*?)<\/button>/g),
  ].map((m) => (m[1] ?? '').replace(/<[^>]*>/g, ''));
/** A kit Button's markup, its words alone. */
const button = (variant: string, words: string): string =>
  `class="k-btn k-btn--${variant}">${words}</button>`;
/** The kit IconButton of that name. */
const iconButton = (name: string): RegExp =>
  new RegExp(`<button[^>]*class="k-iconbtn[^"]*" aria-label="${name}"`);

/** A seed node (throws when absent). */
function nodeOf(id: string): GraphNodeInfo {
  const node = view.nodes.get(id);
  if (node === undefined) throw new Error(`seed: no ${id}`);
  return node;
}

const DOGFIGHT = nodeOf('dogfight');

/** The kit parts as drawn: one way to show a trigger, one way to show a cue (SPEC §8). */
const situation = (trigger: string | null): string =>
  `<p class="k-when"><span class="k-when__tag">When</span> <span class="k-when__text">${esc(trigger ?? '')}</span></p>`;
const cue = (text: string | null): string =>
  `<p class="k-cue"><span class="k-cue__tag">Cue</span> <span class="k-cue__text">${esc(text ?? '')}</span></p>`;
const DOGFIGHT_SRS = DOGFIGHT.srs;

// ─── Recall card (REQ-recall-3..8) ───────────────────────────────────────────

/** Recall on, `dogfight` prompted (the real reducer). */
function prompted() {
  const h = harness();
  h.dispatch({ type: 'recall/toggle', on: true });
  h.dispatch({ type: 'recall/prompt', id: 'dogfight' });
  return h;
}

function cardAt(phase: 'ask' | 'shown' | 'grading', patch: Partial<RecallCardModel> = {}) {
  const h = prompted();
  if (phase !== 'ask') h.dispatch({ type: 'recall/reveal' });
  if (phase === 'grading') h.dispatch({ type: 'recall/grade', hit: true });
  const card = recallCardModel(h.state().recall.pending, view, T0);
  if (card === null) throw new Error('no card');
  return { ...card, ...patch };
}

function cardProps(
  card: RecallCardModel,
  patch: Partial<RecallCardBodyProps> = {},
): RecallCardBodyProps {
  return {
    card,
    nowIso: T0,
    rowOpen: false,
    reduced: false,
    onReveal: () => {},
    onSkip: () => {},
    onConfidence: () => {},
    onHit: () => {},
    onQuality: () => {},
    onRow: () => {},
    ...patch,
  };
}

const cardHtml = (card: RecallCardModel, patch: Partial<RecallCardBodyProps> = {}): string =>
  renderToStaticMarkup(<RecallCardBody {...cardProps(card, patch)} />);

describe('RecallCard: model', () => {
  it('only for a pending technique; the name stays out until the reveal', () => {
    expect(recallCardModel(null, view, T0)).toBeNull();
    expect(
      recallCardModel({ id: 'half_guard_bottom', phase: 'ask', confidence: null }, view, T0),
    ).toBeNull();
    const ask = cardAt('ask');
    expect(ask).toMatchObject({ id: 'dogfight', phase: 'ask', name: null, previews: null });
    expect(ask.trigger).toBe(DOGFIGHT.trigger);
    expect(ask.cue).toBe(DOGFIGHT.cue);
    const shown = cardAt('shown');
    expect(shown.name).toBe(DOGFIGHT.name);
    expect(shown.previews).toEqual({
      hit: previewGradeFor(DOGFIGHT_SRS, 4, T0),
      miss: previewGradeFor(DOGFIGHT_SRS, 1, T0),
    });
    expect(cardAt('grading')).toMatchObject({ phase: 'grading', pressed: 4 });
  });

  it('no trigger → the situation line "<position> · <type>"', () => {
    const nodes = new Map(view.nodes);
    nodes.set('dogfight', { ...DOGFIGHT, trigger: null });
    const card = recallCardModel(
      { id: 'dogfight', phase: 'ask', confidence: null },
      { ...view, nodes },
      T0,
    );
    expect(card?.trigger).toBeNull();
    expect(card?.situation).toBe(`${nameOf(view, DOGFIGHT.parent ?? '')} · ${DOGFIGHT.type}`);
    const html = cardHtml(card ?? cardAt('ask'));
    expect(html).toContain(
      `<div class="g-recall-when" aria-live="polite" aria-atomic="true">${esc(card?.situation ?? '')}</div>`,
    );
    expect(html).not.toContain('k-when');
  });
});

describe('RecallCard: markup', () => {
  it('ask: When + cue + Sure / Unsure + Reveal (the one primary) + skip — no name, no preview, no row', () => {
    const html = cardHtml(cardAt('ask'));
    expect(html).toContain('class="g-recall-card"');
    expect(html).toContain('aria-label="Recall: hidden technique"');
    expect(html).toContain(situation(DOGFIGHT.trigger));
    expect(html).toContain(cue(DOGFIGHT.cue));
    expect(html).toContain('aria-label="How sure are you?"');
    expect(html).toMatch(/class="g-conf-btn" aria-pressed="false">Sure</);
    expect(html).toMatch(/class="g-conf-btn" aria-pressed="false">Unsure</);
    expect(filled(html)).toEqual(['Reveal']);
    expect(html).toMatch(iconButton('Skip and show the name'));
    expect(html).not.toContain(esc(DOGFIGHT.name));
    expect(html).not.toContain('g-recall-preview');
    expect(html).not.toContain('k-graderow');
    expect(cardHtml(cardAt('ask', { confidence: 'sure' }))).toMatch(/aria-pressed="true">Sure</);
  });

  it('shown: the name, Got it / Missed and a labelled preview line under each (only after the reveal)', () => {
    const card = cardAt('shown');
    const html = cardHtml(card);
    // The same live line as the ask phase's: the name is spoken on reveal.
    expect(html).toContain(
      `<div class="g-recall-name" aria-live="polite" aria-atomic="true">${esc(DOGFIGHT.name)}</div>`,
    );
    expect(html).toMatch(/class="g-recall-btn g-recall-hit"[^>]*><span>Got it<\/span>/);
    expect(html).toMatch(/class="g-recall-btn g-recall-miss"[^>]*><span>Missed<\/span>/);
    const hit = previewGradeFor(DOGFIGHT_SRS, 4, T0);
    const miss = previewGradeFor(DOGFIGHT_SRS, 1, T0);
    expect(hit.label).toMatch(/^→ \d+ d$/);
    expect(count(html, 'class="g-recall-preview"')).toBe(2);
    expect(html).toContain(
      `<span class="g-recall-preview"><span class="g-recall-preview-tag">Preview</span> ${esc(hit.label)}</span>`,
    );
    expect(html).toContain(
      `<span class="g-recall-preview"><span class="g-recall-preview-tag">Preview</span> ${esc(miss.label)}</span>`,
    );
    // Got it and Missed are tints, not a fill; the row is closed.
    expect(filled(html)).toEqual([]);
    expect(html).not.toContain('k-graderow');
    expect(html).toContain('aria-expanded="false">Grade 0–5</button>');
  });

  it('a card already reviewed today previews "logged only" — never a fake interval', () => {
    const today = withSrs(view, 'dogfight', reviewed(10, 0));
    const h = createHarness(today, ui(), { ms: T0_MS });
    h.dispatch({ type: 'recall/toggle', on: true });
    h.dispatch({ type: 'recall/prompt', id: 'dogfight' });
    h.dispatch({ type: 'recall/reveal' });
    const card = recallCardModel(h.state().recall.pending, today, T0);
    if (card === null) throw new Error('no card');
    expect(cardHtml(card)).toContain('logged only, reviewed today');
  });

  it('the grade buttons rise 8 px 60 ms after the reveal; opacity only under reduced motion', () => {
    const html = cardHtml(cardAt('shown'));
    expect(html).toMatch(/class="g-recall-grades" style="[^"]*opacity:0[^"]*translateY\(8px\)/);
    const reduced = cardHtml(cardAt('shown'), { reduced: true });
    expect(reduced).toMatch(/class="g-recall-grades" style="opacity:0"/);
    expect(src('learn/RecallCard.tsx')).toMatch(/delay: 0\.06/);
  });

  it('the 0–5 row: present once opened, keyboard={false}, disabled while grading, hints = previews', () => {
    const card = cardAt('shown');
    const html = cardHtml(card, { rowOpen: true });
    expect(html).toContain('<div class="g-recall-row"><');
    expect(html).toContain('class="k-graderow"');
    expect(html).toContain('aria-expanded="true"');
    const grades: number[] = [];
    const tree = RecallCardBody(
      cardProps(card, { rowOpen: true, onQuality: (q) => grades.push(q) }),
    );
    const row = elements(tree).find((el) => el.type === GradeRow);
    expect(row?.props.keyboard).toBe(false);
    expect(row?.props.disabled).toBe(false);
    // The whole preview (follow-up B6): `short` shows, `label` titles, `intervalDays` is said.
    const hint = row?.props.hint as (q: number) => unknown;
    for (const q of [0, 1, 2, 3, 4, 5] as const) {
      expect(hint(q)).toEqual(previewGradeFor(DOGFIGHT_SRS, q, T0));
    }
    expect(html).toContain('<p class="k-graderow__note">');
    call(row, 'onGrade', 5);
    expect(grades).toEqual([5]);
    const grading = elements(RecallCardBody(cardProps(cardAt('grading'), { rowOpen: true })));
    expect(grading.find((el) => el.type === GradeRow)?.props.disabled).toBe(true);
  });

  it('grading: every button disabled, a spinner on the pressed one', () => {
    const html = cardHtml(cardAt('grading'));
    expect(html).toContain('aria-busy="true"');
    expect(html).toMatch(
      /class="g-recall-btn g-recall-hit" disabled="" aria-busy="true"[^>]*><span class="k-spinner__disc"/,
    );
    expect(html).toMatch(/class="g-recall-btn g-recall-miss" disabled=""(?! aria-busy)/);
    const missed = cardHtml(cardAt('grading', { pressed: 1 }));
    expect(missed).toMatch(/class="g-recall-btn g-recall-miss" disabled="" aria-busy="true"/);
    // A GradeRow grade marks its own button, not Got it / Missed.
    const viaRow = cardHtml(cardAt('grading', { pressed: 5 }), { rowOpen: true });
    expect(viaRow).not.toMatch(/g-recall-(hit|miss)" disabled="" aria-busy/);
  });

  it('handlers: a tap grades, a long press or "Grade 0–5" opens the row, Sure toggles', () => {
    const hits: boolean[] = [];
    const rows: boolean[] = [];
    const confs: unknown[] = [];
    const all = elements(
      RecallCardBody(
        cardProps(cardAt('shown'), {
          onHit: (hit) => hits.push(hit),
          onRow: (open) => rows.push(open),
        }),
      ),
    );
    const buttons = all.filter((el) => el.type === RecallGradeButton);
    expect(buttons.map((b) => b.props.hit)).toEqual([true, false]);
    call(buttons[0], 'onGrade');
    call(buttons[1], 'onGrade');
    call(buttons[0], 'onLong');
    call(
      all.find((el) => el.props.className === 'g-recall-more'),
      'onClick',
    );
    expect(hits).toEqual([true, false]);
    expect(rows).toEqual([true, true]);
    const ask = elements(
      RecallCardBody(
        cardProps(cardAt('ask', { confidence: 'sure' }), { onConfidence: (v) => confs.push(v) }),
      ),
    ).filter((el) => el.props.className === 'g-conf-btn');
    call(ask[0], 'onClick');
    call(ask[1], 'onClick');
    expect(confs).toEqual([null, 'unsure']);
  });
});

describe('RecallCard: one card element across the reveal', () => {
  it('the root and its live top line stay; the root is focusable (-1) for a keyboard Reveal', () => {
    const slots = (card: RecallCardModel): AnyElement[] => {
      const root = RecallCardBody(cardProps(card)) as AnyElement;
      expect(root.props.tabIndex).toBe(-1);
      return (root.props.children as ReactNode[]).filter(isValidElement) as AnyElement[];
    };
    const ask = slots(cardAt('ask'));
    const shown = slots(cardAt('shown'));
    expect(ask[0]?.props.className).toBe('g-recall-top');
    expect(shown[0]?.props.className).toBe('g-recall-top');
    const line = (top: AnyElement | undefined): AnyElement =>
      (top?.props.children as AnyElement[])[0] as AnyElement;
    for (const top of [ask[0], shown[0]]) {
      // A div: while asking it holds the kit Situation, a paragraph of its own.
      expect(line(top).type).toBe('div');
      expect(line(top).props['aria-live']).toBe('polite');
    }
    expect([ask[1]?.key, shown[1]?.key]).toEqual(['ask', 'shown']);
    expect(cardHtml(cardAt('shown'))).toContain('tabindex="-1"');
    expect(src('learn/RecallCard.tsx')).toMatch(
      /rootRef\.current\?\.focus\(\{ preventScroll: true \}\)/,
    );
  });
});

describe('RecallCard: store actions (one haptic owner per grade, 4 / 1 map)', () => {
  it('Got it → recordReview 4 + the reducer’s tick; Missed → 1, no haptic', () => {
    const h = prompted();
    const a = recallCardActions(h.dispatch);
    a.onConfidence('sure');
    expect(h.state().recall.pending?.confidence).toBe('sure');
    a.onReveal();
    expect(h.state().recall.pending?.phase).toBe('shown');
    h.clear();
    a.onHit(true);
    expect(h.of('recordReview').map((e) => e.quality)).toEqual([4]);
    expect(h.of('haptic').map((e) => e.pattern)).toEqual(['tick']);
    h.resolveReview(true);
    h.dispatch({ type: 'recall/prompt', id: 'entry_to_slx' });
    a.onReveal();
    h.clear();
    a.onHit(false);
    expect(h.of('recordReview').map((e) => e.quality)).toEqual([1]);
    expect(h.of('haptic')).toEqual([]);
  });

  it('a GradeRow grade carries its quality: written as is, and the reducer adds no haptic', () => {
    for (const q of [0, 2, 3, 5] as const) {
      const h = prompted();
      const a = recallCardActions(h.dispatch);
      a.onReveal();
      h.clear();
      a.onQuality(q);
      expect(h.of('recordReview')).toEqual([
        expect.objectContaining({ techniqueId: 'dogfight', quality: q }),
      ]);
      expect(h.of('haptic'), `q ${q}`).toEqual([]);
    }
  });

  it('skip shows the name without writing anything', () => {
    const h = prompted();
    h.clear();
    recallCardActions(h.dispatch).onSkip();
    expect(h.state().recall.pending).toBeNull();
    expect(h.state().recall.revealed.has('dogfight')).toBe(true);
    expect(h.of('recordReview')).toEqual([]);
  });

  it('the connected card renders nothing without a prompt', () => {
    expect(render(<RecallCard view={view} nowIso={T0} />, ui())).toBe('');
  });
});

// ─── Recall HUD (REQ-recall-12) ──────────────────────────────────────────────

describe('RecallHud', () => {
  it('the session line (+ the last write’s own outcome) in a polite live region; Quiz and Done', () => {
    expect(recallHudModel(ui())).toBeNull();
    const h = prompted();
    h.dispatch({ type: 'recall/reveal' });
    h.dispatch({ type: 'recall/grade', hit: true });
    h.resolveReview(true, { advanced: true, nextReview: '2026-07-20T12:00:00.000Z' });
    const s = h.state();
    const hud = recallHudModel(s);
    expect(hud).toEqual({ line: sessionTally(s.recall.outcomes), sub: s.recall.lastOutcome });
    expect(hud?.sub).not.toBeNull();
    // A phone has room for a few words beside the two buttons: they wrap, never cut.
    expect(ruleBody(LEARN_CSS, '.g-hud-line')).not.toMatch(/nowrap|ellipsis/);
    const html = renderToStaticMarkup(
      <RecallHudBody hud={hud ?? { line: '', sub: null }} onQuiz={() => {}} onDone={() => {}} />,
    );
    expect(html).toContain('class="g-hud g-recall-hud" role="group" aria-label="Recall mode"');
    expect(html).toContain('<div class="g-hud-text" aria-live="polite" aria-atomic="true">');
    expect(html).toContain(`<p class="g-hud-line">${esc(hud?.line ?? '')}</p>`);
    expect(html).toContain(`<p class="g-hud-sub">${esc(hud?.sub ?? '')}</p>`);
    expect(html).toContain(button('ghost', 'Quiz'));
    expect(html).toContain(button('ghost', 'Done'));
    expect(filled(html)).toEqual([]);
  });

  it('says what to do until something is graded', () => {
    const h = harness();
    h.dispatch({ type: 'recall/toggle', on: true });
    expect(recallHudModel(h.state())?.sub).toBe('Names hidden. Tap a technique');
    h.dispatch({ type: 'recall/prompt', id: 'dogfight' });
    h.dispatch({ type: 'recall/reveal' });
    h.dispatch({ type: 'recall/grade', hit: true });
    h.resolveReview(true);
    expect(recallHudModel(h.state())?.sub).toBe(h.state().recall.lastOutcome);
  });

  it('Quiz starts the quiz (recall ends); Done turns recall off', () => {
    const h = prompted();
    recallHudActions(h.dispatch).onQuiz();
    expect(h.state().quiz).not.toBeNull();
    expect(h.state().recall.on).toBe(false);
    // One of them at a time: the quiz has the map to itself.
    expect(recallHudModel(h.state())).toBeNull();
    const g = prompted();
    recallHudActions(g.dispatch).onDone();
    expect(g.state().recall.on).toBe(false);
  });

  it('the connected HUD is a top-centre panel just under the toolbar band', () => {
    const html = render(
      <RecallHud onHeight={() => {}} />,
      ui({ recall: { ...INITIAL.recall, on: true } }),
    );
    expect(html).toContain('react-flow__panel g-hud-panel top center');
    expect(LEARN_CSS).toMatch(
      /\.react-flow__panel\.g-hud-panel\.top\.center \{\s*top: var\(--g-top\);/,
    );
    expect(render(<RecallHud onHeight={() => {}} />, ui())).toBe('');
  });
});

// ─── The quiz's question + its results (REQ-quiz-2..9) ───────────────────────

function quizStarted() {
  const h = harness();
  h.dispatch({ type: 'quiz/start' });
  const quiz = h.state().quiz;
  if (quiz === null) throw new Error('no quiz');
  return h;
}

/** A finished quiz: the first answer wrong, every other right. */
function quizDone() {
  const h = quizStarted();
  let first = true;
  for (;;) {
    const quiz = h.state().quiz;
    const q = quiz?.questions[quiz.index];
    if (quiz === null || q === undefined || quiz.done) break;
    const wrong = view.positionIds.find((p) => p !== q.answer) ?? q.answer;
    h.dispatch({ type: 'quiz/pick', positionId: first ? wrong : q.answer });
    first = false;
    h.dispatch({ type: 'quiz/next' });
  }
  return h;
}

/** The question on the map, as drawn. */
function question(s: GraphUi): { card: QuizCardModel; html: string } {
  const card = quizCardModel(s.quiz, view);
  if (card === null) throw new Error('no question');
  return {
    card,
    html: renderToStaticMarkup(<QuizCard card={card} onNext={() => {}} onExit={() => {}} />),
  };
}

describe('QuizCard', () => {
  it('“Where does <technique> lead?”, how far it is, what to do, × — no Next before a pick', () => {
    const h = quizStarted();
    const quiz = h.state().quiz;
    const q = quiz?.questions[0];
    const { card, html } = question(h.state());
    expect(card).toEqual({
      tech: nameOf(view, q?.tech ?? ''),
      number: 1,
      total: quiz?.questions.length,
      verdict: null,
    });
    expect(html).toContain('class="g-quiz" role="group" aria-label="Quiz"');
    expect(html).toContain(
      `<h2 class="g-card__name g-quiz__q" aria-live="polite" aria-atomic="true">Where does ${esc(card.tech)} lead?</h2>`,
    );
    expect(html).toContain('<p class="g-quiz__line" aria-live="polite" aria-atomic="true">');
    expect(html).toContain(
      `<span class="g-quiz__count">1 / ${card.total}</span>Tap a position</p>`,
    );
    expect(html).toContain('aria-label="Questions answered"');
    expect(html).toContain(`aria-valuetext="0 of ${card.total}"`);
    expect(html).toMatch(iconButton('End the quiz'));
    expect(filled(html)).toEqual([]);
    expect(quizCardModel(null, view)).toBeNull();
  });

  it('a wrong pick is told where it leads, a right one that it is right; Next, the one fill', () => {
    const wrong = quizStarted();
    const q = wrong.state().quiz?.questions[0];
    const answer = nameOf(view, q?.answer ?? '');
    wrong.dispatch({
      type: 'quiz/pick',
      positionId: view.positionIds.find((p) => p !== q?.answer) ?? '',
    });
    const missed = question(wrong.state());
    expect(missed.card.verdict).toEqual({ correct: false, answer });
    expect(missed.html).toMatch(
      new RegExp(
        `class="g-quiz__answer"><svg[^>]*aria-label="It leads to"[\\s\\S]*?</svg>${esc(answer)}</span>`,
      ),
    );
    expect(filled(missed.html)).toEqual(['Next']);
    const right = quizStarted();
    right.dispatch({ type: 'quiz/pick', positionId: q?.answer ?? '' });
    const hit = question(right.state());
    expect(hit.card.verdict).toEqual({ correct: true, answer });
    expect(hit.html).toMatch(
      new RegExp(
        `class="g-quiz__answer is-ok"><svg[^>]*aria-label="Right:"[\\s\\S]*?</svg>${esc(answer)}</span>`,
      ),
    );
    expect(filled(hit.html)).toEqual(['Next']);
    // The line of stops counts the one just answered.
    for (const { card, html } of [missed, hit]) {
      expect(html).toContain(`aria-valuetext="1 of ${card.total}"`);
    }
  });

  it('nothing moves from a question to its answer, and a long name is said in full', () => {
    const body = (selector: string): string =>
      rules(LEARN_CSS)
        .filter((r) => r.selectors.includes(selector))
        .map((r) => r.body)
        .join(';');
    // The last row is as high without Next as with it, the question two lines high.
    expect(body('.g-quiz__foot')).toMatch(/min-height:\s*var\(--touch\)/);
    expect(body('.g-dock .g-quiz__q')).toMatch(/min-height:\s*3rem/);
    expect(body('.g-quiz__count')).toMatch(/flex:\s*none/);
    for (const r of rules(LEARN_CSS)) {
      if (!r.selectors.some((sel) => sel.includes('.g-quiz'))) continue;
      expect(r.body, r.selectors.join()).not.toMatch(/text-overflow|white-space:\s*nowrap/);
    }
  });

  it('Next moves on; the last one leaves the map to the results; × ends the quiz', () => {
    const h = quizStarted();
    const q = h.state().quiz?.questions[0];
    h.dispatch({ type: 'quiz/pick', positionId: q?.answer ?? '' });
    quizCardActions(h.dispatch).onNext();
    expect(h.state().quiz?.index).toBe(1);
    expect(question(h.state()).card.number).toBe(2);
    quizCardActions(h.dispatch).onExit();
    expect(h.state().quiz).toBeNull();
    expect(quizCardModel(quizDone().state().quiz, view)).toBeNull();
  });
});

describe('QuizSummary', () => {
  it('N / total, each miss → its right position, Drill this (the filled one) + Done', () => {
    expect(quizSummaryModel(quizStarted().state().quiz, view)).toBeNull();
    const quiz = quizDone().state().quiz;
    const summary = quizSummaryModel(quiz, view);
    const first = quiz?.questions[0];
    expect(summary).toMatchObject({
      score: (quiz?.results.length ?? 0) - 1,
      total: quiz?.results.length,
      misses: [
        {
          tech: first?.tech,
          name: nameOf(view, first?.tech ?? ''),
          answer: nameOf(view, first?.answer ?? ''),
        },
      ],
      drill: {
        type: 'tour/start',
        startId: first?.pos,
        targetId: first?.answer,
        origin: 'drill',
        steps: [{ pos: first?.pos, tech: first?.tech, next: first?.answer }],
      },
    });
    const html = renderToStaticMarkup(
      <QuizSummaryBody summary={summary ?? ({} as never)} onDrill={() => {}} onDone={() => {}} />,
    );
    expect(html).toContain('class="g-summary g-quiz-summary"');
    expect(html).toContain(`${summary?.score} / ${summary?.total}`);
    expect(html).toMatch(
      new RegExp(
        `aria-label="leads to"[\\s\\S]*?</svg>${esc(nameOf(view, first?.answer ?? ''))}</span>`,
      ),
    );
    // ONE miss, and the button drills exactly that one (A13: never "these").
    expect(filled(html)).toEqual(['Drill this']);
    expect(html).toContain('class="k-btn k-btn--secondary k-btn--full">Done</button>');
  });

  it('several misses: the button says it drills the first one, and it does (A13)', () => {
    const qs = planQuiz(view, T0, 3);
    const results = qs.map((q, i) => ({ tech: q.tech, picked: q.pos, correct: false, seq: i + 1 }));
    const quiz: QuizUi = {
      questions: qs,
      index: qs.length - 1,
      opened: null,
      picked: qs.at(-1)?.pos ?? null,
      results,
      startedAtMs: T0_MS,
      done: true,
    };
    const summary = quizSummaryModel(quiz, view);
    expect(summary?.misses.map((m) => m.tech)).toEqual(qs.map((q) => q.tech));
    expect(summary?.drill?.steps?.[0]?.tech).toBe(qs[0]?.tech);
    expect(drillLabel(summary ?? ({} as never))).toBe('Drill the first miss');
    const html = renderToStaticMarkup(
      <QuizSummaryBody summary={summary ?? ({} as never)} onDrill={() => {}} onDone={() => {}} />,
    );
    expect(filled(html)).toEqual(['Drill the first miss']);
    expect(html).not.toContain('Drill these');
    // The first miss cannot be routed (its answer left the map): the one drilled is named.
    const unroutable = {
      ...quiz,
      questions: qs.map((q, i) => (i === 0 ? { ...q, answer: 'gone' } : q)),
    };
    const named = quizSummaryModel(unroutable, view);
    expect(named?.drill?.steps?.[0]?.tech).toBe(qs[1]?.tech);
    expect(drillLabel(named ?? ({} as never))).toBe(`Drill ${nameOf(view, qs[1]?.tech ?? '')}`);
  });

  it('a perfect quiz: no Drill, no filled button', () => {
    const html = renderToStaticMarkup(
      <QuizSummaryBody
        summary={{ score: 3, total: 3, misses: [], drill: null }}
        onDrill={() => {}}
        onDone={() => {}}
      />,
    );
    expect(html).toContain('Every link placed.');
    expect(html).not.toContain('Drill');
    expect(filled(html)).toEqual([]);
  });

  it('Drill rehearses the first miss as a drill tour (the quiz ends); Done ends the quiz', () => {
    const h = quizDone();
    const summary = quizSummaryModel(h.state().quiz, view);
    quizSummaryActions(h.dispatch, summary).onDrill();
    const s = h.state();
    expect(s.quiz).toBeNull();
    expect(s.tour?.origin).toBe('drill');
    expect(s.chain.startId).toBe(summary?.drill?.startId);
    const g = quizDone();
    quizSummaryActions(g.dispatch, quizSummaryModel(g.state().quiz, view)).onDone();
    expect(g.state().quiz).toBeNull();
  });

  it('Drill pins the MISSED technique as the tour’s step (and its log), whatever route is cheaper', () => {
    // Every quiz question, missed: the drill asks and logs that technique — on
    // the seed a cheaper sibling (single_leg for ankle_pick, knee_slide for
    // tripod_pass …) would otherwise play first.
    let cheaperSibling = 0;
    for (const q of planQuiz(view, T0, 100)) {
      const quiz: QuizUi = {
        questions: [q],
        index: 0,
        opened: null,
        picked: q.pos,
        results: [{ tech: q.tech, picked: q.pos, correct: false, seq: 1 }],
        startedAtMs: T0_MS,
        done: true,
      };
      const drill = quizSummaryModel(quiz, view)?.drill ?? null;
      expect(drill, q.tech).not.toBeNull();
      if (drill === null) continue;
      const h = harness({ quiz });
      quizSummaryActions(h.dispatch, quizSummaryModel(quiz, view)).onDrill();
      const s = h.state();
      expect(s.chain.steps, q.tech).toEqual([{ pos: q.pos, tech: q.tech, next: q.answer }]);
      h.dispatch({ type: 'tour/reveal' });
      h.dispatch({ type: 'tour/finish' });
      expect(h.of('recordRehearsal')[0]?.techniqueId, q.tech).toBe(q.tech);
      const loose = harness();
      loose.dispatch({ ...drill, steps: undefined });
      if (loose.state().chain.steps[0]?.tech !== q.tech) cheaperSibling += 1;
    }
    expect(cheaperSibling).toBeGreaterThan(0); // the gap the pinned step closes
  });

  it('the connected results sheet opens (non-modal) once the quiz is done', () => {
    const html = render(<QuizSummary view={view} />, quizDone().state());
    expect(html).toContain('role="region" aria-label="Quiz results"');
    expect(html).toContain('g-quiz-summary');
    expect(render(<QuizSummary view={view} />, quizStarted().state())).toBe('');
  });
});

// ─── Tour step card (REQ-tour-3..10/-21) ─────────────────────────────────────

/** The seed's two-step route half_guard_bottom → mount (underhook_reversal, mount_transition). */
function toured() {
  const h = harness();
  h.dispatch({
    type: 'tour/start',
    startId: 'half_guard_bottom',
    targetId: 'mount',
    origin: 'pick',
  });
  expect(h.state().chain.steps.map((s) => s.tech)).toEqual([
    'underhook_reversal',
    'mount_transition',
  ]);
  return h;
}

function tourCard(s: GraphUi, v: GraphView = view): TourCardModel {
  const card = tourCardModel(s, v);
  if (card === null) throw new Error('no card');
  return card;
}

function spyActions(): TourCardActions & { calls: string[] } {
  const calls: string[] = [];
  const log =
    (name: string) =>
    (...args: unknown[]) => {
      calls.push(args.length > 0 ? `${name}:${args.map(String).join(',')}` : name);
    };
  return {
    calls,
    onReveal: log('reveal'),
    onNext: log('next'),
    onPrev: log('prev'),
    onExit: log('exit'),
    onMark: log('mark'),
    onAuto: log('auto'),
    onSeconds: log('seconds'),
    onLoop: log('loop'),
    onFinish: log('finish'),
    onVideo: log('video'),
    onStepper: log('stepper'),
  };
}

const UNDERHOOK = nodeOf('underhook_reversal');

/** Presses the step's action: the component renders the kit Button it is. */
function renderPress(primary: AnyElement | undefined, actions: TourCardActions): void {
  if (primary === undefined) throw new Error('no action');
  expect(primary.props.actions).toBe(actions);
  const drawn = (primary.type as (props: unknown) => AnyElement)(primary.props);
  expect(drawn.type).toBe(Button);
  call(drawn, 'onClick');
}

describe('TourCard: model', () => {
  it('step i / n at you-are-here, the step’s situation, what the main action does', () => {
    const h = toured();
    expect(tourCard(h.state())).toMatchObject({
      number: 1,
      total: 2,
      here: nameOf(view, 'half_guard_bottom'),
      phase: 'ask',
      techId: 'underhook_reversal',
      name: UNDERHOOK.name,
      trigger: UNDERHOOK.trigger,
      next: nameOf(view, 'side_control_top'),
      primary: 'reveal',
      canPrev: false,
      auto: false,
      seconds: TOUR.pacingDefault,
      loop: false,
      paused: false,
    });
    h.dispatch({ type: 'tour/reveal' });
    expect(tourCard(h.state()).primary).toBe('next');
    h.dispatch({ type: 'tour/next' });
    h.dispatch({ type: 'tour/reveal' });
    const last = tourCard(h.state());
    expect(last).toMatchObject({ number: 2, primary: 'finish', canPrev: true });
    h.dispatch({ type: 'tour/loop', on: true });
    expect(tourCard(h.state()).primary).toBe('next');
    expect(tourCardModel(ui(), view)).toBeNull();
  });

  it('gone once the summary is up; "Paused" only for the video / hidden holds', () => {
    const h = toured();
    h.dispatch({ type: 'tour/pause', by: 'hidden' });
    expect(tourCard(h.state()).paused).toBe(true);
    h.dispatch({ type: 'tour/resume', by: 'hidden' });
    h.dispatch({ type: 'tour/reveal' });
    h.dispatch({ type: 'tour/finish' });
    expect(h.state().tour?.summary).toBe(true);
    expect(tourCardModel(h.state(), view)).toBeNull();
  });
});

describe('TourCard: markup', () => {
  it('at peek: the header only — Step i / n · here, the compact primary (the only one) and ×', () => {
    const h = toured();
    expect(TOUR_SNAPS).toEqual(['peek', 'half']);
    const html = render(<TourCard view={view} detent="peek" />, h.state());
    expect(html).toContain('role="region" aria-label="Chain rehearsal"');
    expect(html).toContain('class="g-tour-head"');
    expect(html).toContain('<span class="g-tour-count">Step 1 / 2</span>');
    expect(html).toContain(esc(nameOf(view, 'half_guard_bottom')));
    expect(filled(html)).toEqual(['Reveal']);
    expect(html).toMatch(iconButton('Exit rehearsal'));
    expect(html).not.toContain('g-tour-body');
    expect(html).not.toContain(esc(UNDERHOOK.name));
  });

  it('at half: no compact primary in the header; the body asks, with its hint and Reveal', () => {
    const h = toured();
    const html = render(<TourCard view={view} />, h.state());
    const head = /<div class="g-tour-head">[\s\S]*?<\/div>/.exec(html)?.[0] ?? '';
    expect(head).toMatch(iconButton('Exit rehearsal'));
    expect(filled(head)).toEqual([]);
    expect(html).toContain('class="g-tour-body" data-phase="ask"');
    expect(html).toContain(
      `<strong>What comes next from ${esc(nameOf(view, 'half_guard_bottom'))}?</strong>`,
    );
    expect(html).toContain(situation(UNDERHOOK.trigger));
    expect(filled(html)).toEqual(['Reveal']);
    expect(html).not.toContain(esc(UNDERHOOK.name));
    // The step counter is a polite live region.
    expect(html).toContain('class="g-tour-step" aria-live="polite" aria-atomic="true"');
    expect(render(<TourCard view={view} />, ui())).toBe('');
  });

  it('shown: name, When, cue, → next, the marks, Next; Finish on the last step', () => {
    const h = toured();
    h.dispatch({ type: 'tour/reveal' });
    h.dispatch({ type: 'tour/mark', hit: true });
    const html = renderToStaticMarkup(
      <TourCardBody card={tourCard(h.state())} stepper={false} actions={spyActions()} />,
    );
    expect(html).toContain('class="g-tour-body" data-phase="shown"');
    expect(html).toContain(`<p class="g-tour-name">${esc(UNDERHOOK.name)}</p>`);
    expect(html).toContain(situation(UNDERHOOK.trigger));
    expect(html).toContain(cue(UNDERHOOK.cue));
    expect(html).toMatch(
      new RegExp(
        `<p class="g-tour-line g-tour-next"><svg[^>]*aria-label="Leads to"[\\s\\S]*?</svg>${esc(nameOf(view, 'side_control_top'))}</p>`,
      ),
    );
    expect(html).toContain('aria-label="Did you recall it?"');
    expect(html).toMatch(/data-mark="hit" aria-pressed="true">Got it</);
    expect(html).toMatch(/data-mark="miss" aria-pressed="false">Missed</);
    expect(filled(html)).toEqual(['Next']);
    // No video on the seed: no video button.
    expect(html).not.toContain('g-tour-video');
    h.dispatch({ type: 'tour/next' });
    h.dispatch({ type: 'tour/reveal' });
    const last = renderToStaticMarkup(
      <TourCardBody card={tourCard(h.state())} stepper={false} actions={spyActions()} />,
    );
    expect(filled(last)).toEqual(['Finish']);
  });

  it('ask → shown keeps the primary and the control row the SAME elements (focus survives a reveal)', () => {
    const h = toured();
    const askCard = tourCard(h.state());
    h.dispatch({ type: 'tour/reveal' });
    const shownCard = tourCard(h.state());
    const slots = (card: TourCardModel, stepper = false): AnyElement[] => {
      const root = TourCardBody({ card, stepper, actions: spyActions() }) as AnyElement;
      return (root.props.children as ReactNode[]).filter(isValidElement) as AnyElement[];
    };
    const ask = slots(askCard);
    const shown = slots(shownCard);
    // [what the step says, action row, control row]: the same three in both
    // phases, only what is said changes inside the first.
    const keys = (row: AnyElement[]): unknown[] => row.map((el) => el.key);
    expect(keys(ask)).toEqual(['says', 'acts', 'controls']);
    expect(keys(shown)).toEqual(['says', 'acts', 'controls']);
    const said = (row: AnyElement[]): AnyElement => row[0]?.props.children as AnyElement;
    expect([said(ask).key, said(shown).key]).toEqual(['ask', 'shown']);
    // Inside the action row the action keeps its slot (the marks' is empty while asking).
    const acts = (row: AnyElement[]): unknown[] => row[1]?.props.children as unknown[];
    const action = (row: AnyElement[]): AnyElement => acts(row)[1] as AnyElement;
    expect(action(shown).type).toBe(action(ask).type);
    expect([action(ask).key, action(shown).key]).toEqual([null, null]);
    expect(acts(ask)[0]).toBe(false);
    // The stepper swaps the control row by key, never the action row.
    expect(keys(slots(askCard, true))).toEqual(['says', 'acts', 'stepper']);
  });

  it('the step’s action stands at the bottom of the card, whatever the step says above it', () => {
    const says = /\.g-tour-says \{([^}]*)\}/.exec(LEARN_CSS)?.[1] ?? '';
    expect(says).toMatch(/flex:\s*1 1 auto/);
    expect(says).toMatch(/min-height:\s*0/);
    expect(says).toMatch(/overflow-y:\s*auto/);
    // As high as the half detent shows of it (kit/Sheet.tsx), less the sheet's head.
    expect(LEARN_CSS).toMatch(
      /\.k-sheet \.g-tour-body \{\s*height: calc\(\(100dvh [^;]*\* 0\.55 - 88px/,
    );
  });

  it('a phone held sideways: what the step says stands beside the buttons, as high as the card (review 2026-12-17, A4)', () => {
    // At 844 × 390 the card is ~110 px high: two rows of buttons above each
    // other left 8 px for what the step says.
    const sideways = (query: string): string => {
      const at = LEARN_CSS.indexOf(`@media ${query} {`);
      expect(at, query).toBeGreaterThan(-1);
      return LEARN_CSS.slice(at, LEARN_CSS.indexOf('\n}\n', at));
    };
    const oneRow = sideways('(orientation: landscape) and (max-height: 500px)');
    expect(oneRow).toMatch(
      /\.k-sheet \.g-tour-body \{[^}]*display: grid;[^}]*grid-template-columns: minmax\(0, 1fr\) auto auto;/,
    );
    expect(oneRow).toMatch(/\.k-sheet \.g-tour-says \{\s*align-self: stretch;/);
    // With the rail there is no bottom bar: the two rows fit, at the right.
    const stacked = sideways(
      '(orientation: landscape) and (max-height: 500px) and (min-width: 840px)',
    );
    expect(stacked).toMatch(/grid-template-columns: minmax\(0, 1fr\) auto;/);
    expect(stacked).toMatch(/\.k-sheet \.g-tour-says \{\s*grid-row: 1 \/ span 3;/);
    expect(stacked).toMatch(/\.k-sheet \.g-tour-acts \{\s*grid-column: 2;\s*grid-row: 2;/);
    // Under the bottom bar the one row is shared: the controls give way to
    // their icons, their names kept (visually hidden, never display: none,
    // which would take the name away too). Finish has no icon: it stays a word.
    const narrow = sideways(
      '(orientation: landscape) and (max-height: 500px) and (max-width: 839.98px)',
    );
    expect(narrow).toMatch(
      /\.k-sheet \.g-tour-controls \.g-tour-ctl:has\(> svg\),\s*\.k-sheet \.g-tour-stepper \.g-tour-ctl:has\(> svg\) \{\s*padding: 0;/,
    );
    // The seconds stepper, in the controls' place while open, gives way the
    // same: Done its icon, the seconds without "per step" (review 2026-12-17).
    expect(narrow).toMatch(
      /\.k-sheet \.g-tour-controls \.g-tour-ctl > span,\s*\.k-sheet \.g-tour-stepper \.g-tour-ctl > span,\s*\.k-sheet \.g-tour-per \{/,
    );
    const hidden = narrow.slice(narrow.indexOf('.k-sheet .g-tour-per {'));
    expect(hidden).toContain('clip-path: inset(50%);');
    expect(hidden).not.toContain('display: none');
    expect(narrow).toMatch(/\.k-sheet \.g-tour-seconds \{\s*min-width: 0;/);
  });

  it('the controls keep a name with their words hidden: Auto and Loop name themselves in a span, Previous by its label', () => {
    const h = toured();
    const html = renderToStaticMarkup(
      <TourCardBody card={tourCard(h.state())} stepper={false} actions={spyActions()} />,
    );
    const controls = html.slice(html.indexOf('g-tour-controls'));
    expect(controls).toContain('aria-label="Previous step"');
    expect(controls).toMatch(/<span>Auto · \d+ s<\/span>/);
    expect(controls).toContain('<span>Loop</span>');
  });

  it('the header’s live line speaks the step’s name once shown — visually hidden, never while asking', () => {
    const h = toured();
    const ask = renderToStaticMarkup(
      <TourCardHeader card={tourCard(h.state())} detent="half" actions={spyActions()} />,
    );
    expect(ask).not.toContain('g-tour-said');
    expect(ask).not.toContain(esc(UNDERHOOK.name));
    h.dispatch({ type: 'tour/reveal' });
    const shown = renderToStaticMarkup(
      <TourCardHeader card={tourCard(h.state())} detent="half" actions={spyActions()} />,
    );
    expect(shown).toMatch(
      new RegExp(
        `<p class="g-tour-step" aria-live="polite" aria-atomic="true">.*<span class="g-tour-said"> · ${esc(UNDERHOOK.name)}</span>`,
      ),
    );
    const said = LEARN_CSS.slice(LEARN_CSS.indexOf('.g-tour-said {'));
    expect(said.slice(0, said.indexOf('}'))).toContain('clip-path: inset(50%)');
  });

  it('a dead end says so; a technique with a video offers it', () => {
    const h = toured();
    h.dispatch({ type: 'tour/reveal' });
    const s = h.state();
    const deadEnd: GraphUi = {
      ...s,
      chain: {
        ...s.chain,
        steps: [{ pos: 'half_guard_bottom', tech: 'underhook_reversal', next: null }],
      },
    };
    const nodes = new Map(view.nodes);
    nodes.set('underhook_reversal', { ...UNDERHOOK, hasVideo: true });
    const card = tourCard(deadEnd, { ...view, nodes });
    const actions = spyActions();
    const tree = TourCardBody({ card, stepper: false, actions });
    const html = renderToStaticMarkup(tree);
    expect(html).toContain('<p class="g-tour-line g-tour-next">Dead end</p>');
    expect(html).toMatch(/class="g-tour-video"><svg[\s\S]*?<\/svg><span>Video<\/span>/);
    call(
      elements(tree).find((el) => el.props.className === 'g-tour-video'),
      'onClick',
    );
    expect(actions.calls).toEqual(['video:underhook_reversal']);
  });

  it('control row: ‹ (off at step 1), Auto · N s, Loop; Finish only while looping; the stepper replaces it', () => {
    const h = toured();
    const html = renderToStaticMarkup(
      <TourCardBody card={tourCard(h.state())} stepper={false} actions={spyActions()} />,
    );
    expect(html).toContain('role="group" aria-label="Rehearsal controls"');
    expect(html).toContain(
      'class="g-tour-ctl g-tour-prev" aria-label="Previous step" disabled=""><svg',
    );
    expect(html).toMatch(
      new RegExp(
        `class="g-tour-ctl g-tour-auto" aria-pressed="false"><svg[\\s\\S]*?</svg><span>Auto · ${TOUR.pacingDefault} s</span>`,
      ),
    );
    expect(html).toMatch(/aria-pressed="false"><svg[\s\S]*?<\/svg><span>Loop<\/span>/);
    expect(html).not.toContain('>Finish</button>');
    expect(html).not.toContain('g-tour-stepper');
    h.dispatch({ type: 'tour/loop', on: true });
    h.dispatch({ type: 'tour/pacing', seconds: TOUR.pacingMin });
    const looping = renderToStaticMarkup(
      <TourCardBody card={tourCard(h.state())} stepper={false} actions={spyActions()} />,
    );
    expect(looping).toContain('<button type="button" class="g-tour-ctl">Finish</button>');
    // The stepper takes the control row's place (the card never grows past half).
    const stepper = renderToStaticMarkup(
      <TourCardBody card={tourCard(h.state())} stepper actions={spyActions()} />,
    );
    expect(stepper).toContain('role="group" aria-label="Seconds per step"');
    expect(stepper).not.toContain('Rehearsal controls');
    expect(stepper).toMatch(/aria-label="Faster: one second less per step" disabled=""/);
    expect(stepper).not.toMatch(/aria-label="Slower: one second more per step" disabled=""/);
    // "per step" in its own span: a phone held sideways shows "2 s", the
    // live line still says the whole.
    expect(stepper).toContain(
      `aria-live="polite">${TOUR.pacingMin} s<span class="g-tour-per"> per step</span></span>`,
    );
    expect(stepper).toMatch(/<span>Done<\/span><\/button><\/div>/);
    h.dispatch({ type: 'tour/pacing', seconds: TOUR.pacingMax });
    expect(
      renderToStaticMarkup(
        <TourCardBody card={tourCard(h.state())} stepper actions={spyActions()} />,
      ),
    ).toMatch(/aria-label="Slower: one second more per step" disabled=""/);
  });

  it('handlers: every control reaches its action; a long press on Auto opens the stepper', () => {
    const h = toured();
    h.dispatch({ type: 'tour/reveal' });
    h.dispatch({ type: 'tour/loop', on: true });
    const actions = spyActions();
    const card = tourCard(h.state());
    const all = elements(TourCardBody({ card, stepper: false, actions }));
    const byText = (text: string) =>
      all.find(
        (el) =>
          el.type === 'button' &&
          elements(el.props.children as ReactNode).some((c) => c.props.children === text),
      ) ?? all.find((el) => el.type === 'button' && el.props.children === text);
    const primary = all.find((el) => typeof el.type === 'function' && el.type.name === 'Primary');
    expect(primary?.props.card).toMatchObject({ primary: 'next' });
    renderPress(primary, actions);
    call(
      all.find((el) => el.props['aria-label'] === 'Previous step'),
      'onClick',
    );
    call(byText('Loop'), 'onClick');
    call(byText('Finish'), 'onClick');
    call(byText('Got it'), 'onClick');
    call(byText('Missed'), 'onClick');
    const pacing = all.find((el) => el.type === TourPacingButton);
    call(pacing, 'onToggle');
    call(pacing, 'onLong');
    const stepper = elements(TourCardBody({ card, stepper: true, actions }));
    call(
      stepper.find((el) => el.props['aria-label'] === 'Slower: one second more per step'),
      'onClick',
    );
    call(
      stepper.find((el) => el.props['aria-label'] === 'Faster: one second less per step'),
      'onClick',
    );
    call(
      stepper.find(
        (el) =>
          el.type === 'button' &&
          elements(el.props.children as ReactNode).some((c) => c.props.children === 'Done'),
      ),
      'onClick',
    );
    expect(actions.calls).toEqual([
      'next',
      'prev',
      'loop',
      'finish',
      'mark:true',
      'mark:false',
      'auto',
      'stepper:true',
      `seconds:${TOUR.pacingDefault + 1}`,
      `seconds:${TOUR.pacingDefault - 1}`,
      'stepper:false',
    ]);
    const head = spyActions();
    const header = elements(
      TourCardHeader({ card: tourCard(toured().state()), detent: 'peek', actions: head }),
    );
    renderPress(
      header.find((el) => typeof el.type === 'function' && el.type.name === 'Primary'),
      head,
    );
    call(
      header.find((el) => el.type === IconButton && el.props.label === 'Exit rehearsal'),
      'onClick',
    );
    expect(head.calls).toEqual(['reveal', 'exit']);
  });
});

describe('TourCard: store actions', () => {
  it('reveal / mark / pacing / seconds / loop / next / prev / finish drive the tour', () => {
    const h = toured();
    const stepper = vi.fn();
    const act = () => tourCardActions(h.dispatch, h.state().tour, stepper);
    act().onReveal();
    expect(h.state().tour?.phase).toBe('shown');
    act().onMark(true);
    expect(h.state().tour?.marks.get('underhook_reversal')).toBe('hit');
    act().onAuto();
    expect(h.state().tour?.pacing.auto).toBe(true);
    act().onAuto();
    expect(h.state().tour?.pacing.auto).toBe(false);
    act().onSeconds(6);
    expect(h.state().tour?.pacing.seconds).toBe(6);
    act().onLoop();
    expect(h.state().tour?.loop).toBe(true);
    act().onLoop();
    expect(h.state().tour?.loop).toBe(false);
    act().onNext();
    expect(h.state().chain.index).toBe(1);
    act().onPrev();
    expect(h.state().chain.index).toBe(0);
    act().onStepper(true);
    expect(stepper).toHaveBeenCalledWith(true);
    h.clear();
    act().onFinish();
    expect(h.state().tour?.summary).toBe(true);
    expect(h.of('recordRehearsal')).toHaveLength(1);
  });

  it('× exits; ▶ video opens the technique sheet by default, which pauses the pacing', () => {
    const h = toured();
    h.dispatch({ type: 'tour/reveal' });
    tourCardActions(h.dispatch, h.state().tour, () => {}).onVideo('underhook_reversal');
    expect(h.state().sheet).toMatchObject({ kind: 'technique', id: 'underhook_reversal' });
    expect(h.state().tour?.paused.has('video')).toBe(true);
    const onVideo = vi.fn();
    tourCardActions(h.dispatch, h.state().tour, () => {}, onVideo).onVideo('underhook_reversal');
    expect(onVideo).toHaveBeenCalledWith('underhook_reversal');
    tourCardActions(h.dispatch, h.state().tour, () => {}).onExit();
    expect(h.state().tour).toBeNull();
  });
});

// ─── Tour summary (REQ-tour-12..14) ──────────────────────────────────────────

/** Both steps revealed (1:05 of unpaused time), the first marked hit, the second miss. */
function summarised() {
  const h = toured();
  h.advance(30_000);
  h.dispatch({ type: 'tour/reveal' });
  h.dispatch({ type: 'tour/mark', hit: true });
  h.dispatch({ type: 'tour/next' });
  h.dispatch({ type: 'tour/pause', by: 'video' });
  h.advance(120_000); // paused: never counts
  h.dispatch({ type: 'tour/resume', by: 'video' });
  h.advance(35_000);
  h.dispatch({ type: 'tour/reveal' });
  h.dispatch({ type: 'tour/mark', hit: false });
  h.dispatch({ type: 'tour/next' });
  expect(h.state().tour?.summary).toBe(true);
  return h;
}

describe('TourSummary', () => {
  it('formatDuration is m:ss', () => {
    expect(formatDuration(0)).toBe('0:00');
    expect(formatDuration(65)).toBe('1:05');
    expect(formatDuration(600)).toBe('10:00');
  });

  it('Chain complete · n steps · the honest m:ss (paused time excluded) = the logged duration', () => {
    const h = summarised();
    const summary = tourSummaryModel(h.state(), view);
    expect(summary).toMatchObject({
      total: 2,
      duration: '1:05',
      truncated: false,
      marked: 2,
      grading: null,
    });
    expect(h.of('recordRehearsal')).toEqual([expect.objectContaining({ durationS: 65 })]);
    expect(summary?.steps.map((s) => [s.name, s.mark])).toEqual([
      [UNDERHOOK.name, 'hit'],
      [nameOf(view, 'mount_transition'), 'miss'],
    ]);
    expect(tourSummaryModel(toured().state(), view)).toBeNull();
  });

  it('markup: per-step chips (pressed = the mark), Grade what you recalled (N) filled, Done', () => {
    const summary = tourSummaryModel(summarised().state(), view);
    const html = renderToStaticMarkup(
      <TourSummaryBody
        summary={summary ?? ({} as never)}
        onMark={() => {}}
        onGrade={() => {}}
        onDone={() => {}}
      />,
    );
    expect(html).toContain('class="g-summary g-tour-summary"');
    expect(html).toContain('<strong>Chain complete</strong> · 2 steps · 1:05');
    expect(count(html, 'class="g-summary-chip"')).toBe(4);
    expect(html).toMatch(/data-mark="hit" aria-pressed="true">Got it</);
    expect(html).toMatch(/data-mark="miss" aria-pressed="true">Missed</);
    expect(filled(html)).toEqual(['Grade what you recalled (2)']);
    expect(html).toContain('class="k-btn k-btn--secondary k-btn--full">Done</button>');
    expect(html).toContain('class="g-summary-progress" aria-live="polite" aria-atomic="true"');
    expect(html).not.toContain('dead end');
  });

  it('a step never revealed: no name, no chips; a truncated route says it ended at a dead end', () => {
    const h = toured();
    h.dispatch({ type: 'tour/reveal' });
    h.dispatch({ type: 'tour/finish' });
    const s = h.state();
    const summary = tourSummaryModel(s, view);
    expect(summary?.steps[1]).toMatchObject({ revealed: false, name: null, mark: null });
    const html = renderToStaticMarkup(
      <TourSummaryBody
        summary={{ ...(summary ?? ({} as never)), truncated: true }}
        onMark={() => {}}
        onGrade={() => {}}
        onDone={() => {}}
      />,
    );
    expect(html).toContain('Step 2: not revealed');
    expect(html).not.toContain(esc(nameOf(view, 'mount_transition')));
    expect(count(html, 'class="g-summary-chip"')).toBe(2);
    expect(html).toContain('Ended at a dead end.');
    // Nothing marked: nothing to grade.
    expect(html).toMatch(/class="k-btn k-btn--primary k-btn--full" disabled="">Grade what/);
  });

  it('Grade writes the marks in step order (4 / 1) with progress; chips lock meanwhile; Done closes', () => {
    const h = summarised();
    const act = tourSummaryActions(h.dispatch);
    act.onMark(1, true);
    expect(h.state().tour?.marks.get('mount_transition')).toBe('hit');
    act.onMark(1, false);
    h.clear();
    act.onGrade();
    expect(h.of('recordReviews')).toEqual([
      expect.objectContaining({
        items: [
          { techniqueId: 'underhook_reversal', quality: 4 },
          { techniqueId: 'mount_transition', quality: 1 },
        ],
      }),
    ]);
    const body = (s: GraphUi) =>
      renderToStaticMarkup(
        <TourSummaryBody
          summary={tourSummaryModel(s, view) ?? ({} as never)}
          onMark={() => {}}
          onGrade={() => {}}
          onDone={() => {}}
        />,
      );
    const grading = body(h.state());
    expect(grading).toContain('Grading 0 / 2');
    expect(count(grading, 'class="g-summary-chip" data-mark')).toBe(4);
    expect(count(grading, 'disabled=""')).toBe(5);
    h.resolveReviews([true, true]);
    expect(body(h.state())).toContain('Graded 2 / 2');
    act.onDone();
    expect(h.state().tour).toBeNull();
  });

  it('handlers: chips mark by index, Grade and Done reach their actions', () => {
    const calls: string[] = [];
    const summary = tourSummaryModel(summarised().state(), view);
    const all = elements(
      TourSummaryBody({
        summary: summary ?? ({} as never),
        onMark: (i, hit) => calls.push(`mark:${i}:${hit}`),
        onGrade: () => calls.push('grade'),
        onDone: () => calls.push('done'),
      }),
    ).filter((el) => el.type === 'button' || el.type === Button);
    for (const pressed of all) call(pressed, 'onClick');
    expect(calls).toEqual([
      'mark:0:true',
      'mark:0:false',
      'mark:1:true',
      'mark:1:false',
      'grade',
      'done',
    ]);
  });

  it('the connected sheet opens with the summary', () => {
    const html = render(<TourSummary view={view} />, summarised().state());
    expect(html).toContain('role="region" aria-label="Chain complete"');
    expect(html).toContain('g-tour-summary');
    expect(render(<TourSummary view={view} />, toured().state())).toBe('');
  });
});

// ─── graph-learn.css + module hygiene ────────────────────────────────────────

/** Every `selector { body }` rule of a stylesheet (comments stripped; @media bodies flattened). */
function rules(css: string): { selectors: string[]; body: string }[] {
  const text = code(css, 'style.css');
  const out: { selectors: string[]; body: string }[] = [];
  for (const m of text.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const selectors = (m[1] ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter((s) => s !== '' && !s.startsWith('@'));
    out.push({ selectors, body: m[2] ?? '' });
  }
  return out;
}

/** The largest px value `prop` gets on an element carrying `cls` (subject compound, no pseudo-element). */
function maxPx(css: string, cls: string, props: readonly string[]): number {
  let best = 0;
  const own = new RegExp(`\\.${cls.replace(/[-]/g, '\\-')}(?![\\w-])`);
  for (const rule of rules(css)) {
    const hit = rule.selectors.some((sel) => {
      const subject = sel.split(/[\s>+~]+/).pop() ?? '';
      return own.test(subject) && !subject.includes('::');
    });
    if (!hit) continue;
    for (const prop of props) {
      for (const d of rule.body.matchAll(new RegExp(`(?:^|;|\\s)${prop}:\\s*(\\d+)px`, 'g'))) {
        best = Math.max(best, Number(d[1]));
      }
    }
  }
  return best;
}

/** Every rendered learning surface, in all of its states. */
function everySurface(): string[] {
  const h = toured();
  const ask = tourCard(h.state());
  h.dispatch({ type: 'tour/reveal' });
  h.dispatch({ type: 'tour/loop', on: true });
  const nodes = new Map(view.nodes);
  nodes.set('underhook_reversal', { ...UNDERHOOK, hasVideo: true });
  const shown = tourCard(h.state(), { ...view, nodes });
  const quizPicked = quizStarted();
  const q = quizPicked.state().quiz?.questions[0];
  quizPicked.dispatch({ type: 'quiz/pick', positionId: q?.answer ?? '' });
  const doneQuiz = quizDone().state().quiz;
  const out = [
    cardHtml(cardAt('ask')),
    cardHtml(cardAt('shown'), { rowOpen: true }),
    cardHtml(cardAt('grading')),
    renderToStaticMarkup(
      <RecallHudBody hud={{ line: 'Recall', sub: 'x' }} onQuiz={() => {}} onDone={() => {}} />,
    ),
    question(quizPicked.state()).html,
    renderToStaticMarkup(
      <QuizSummaryBody
        summary={quizSummaryModel(doneQuiz, view) ?? ({} as never)}
        onDrill={() => {}}
        onDone={() => {}}
      />,
    ),
    renderToStaticMarkup(<TourCardHeader card={ask} detent="peek" actions={spyActions()} />),
    renderToStaticMarkup(<TourCardBody card={ask} stepper actions={spyActions()} />),
    renderToStaticMarkup(<TourCardBody card={shown} stepper actions={spyActions()} />),
    renderToStaticMarkup(
      <TourSummaryBody
        summary={tourSummaryModel(summarised().state(), view) ?? ({} as never)}
        onMark={() => {}}
        onGrade={() => {}}
        onDone={() => {}}
      />,
    ),
  ];
  return out;
}

describe('graph-learn.css', () => {
  const LEGACY = [
    '--faint',
    '--muted',
    '--text',
    '--surface-2',
    '--surface-3',
    '--success',
    '--warn',
    '--gold',
    '--srs-',
    '--space-',
    '--radius-',
    '--fs-xs',
    '--fs-sm',
    '--fs-md',
    '--fs-lg',
    '--fs-xl',
    '--dur-med',
    '--spring',
    '--touch-target',
    '--tabbar-height',
  ];

  it('uses no legacy token alias (nor do the learning components)', () => {
    const texts = [
      LEARN_CSS,
      ...['RecallCard', 'RecallHud', 'QuizCard', 'QuizSummary', 'TourCard', 'TourSummary'].map(
        (f) => src(`learn/${f}.tsx`),
      ),
    ];
    for (const text of texts) {
      for (const m of text.matchAll(/var\((--[a-z0-9-]+)\)/g)) {
        const name = m[1] ?? '';
        for (const alias of LEGACY) {
          const hit = alias.endsWith('-') ? name.startsWith(alias) : name === alias;
          expect(hit, `${name} is a legacy alias`).toBe(false);
        }
      }
    }
  });

  it('animates nothing: the moving rows are motion/react’s, with their reduced-motion branch', () => {
    // What a finger holds down gives (SPEC §8 "Press"); nothing else has a transition.
    const moves = [...LEARN_CSS.matchAll(/\btransition\s*:\s*([^;]+);/g)].map((m) => m[1]);
    expect(new Set(moves)).toEqual(new Set(['transform var(--dur-fast) var(--ease-out)']));
    expect(LEARN_CSS).not.toMatch(/\banimation\s*:/);
    expect(LEARN_CSS).not.toMatch(/@keyframes/);
    // The one transform at rest centres the HUD panel (static, like the lens legend's).
    const atRest = LEARN_CSS.replace(/[^{}]*:active[^{}]*\{[^{}]*\}/g, '');
    const transforms = [...atRest.matchAll(/\btransform\s*:\s*([^;]+);/g)].map((m) => m[1]);
    expect(transforms).toEqual(['translateX(-50%)']);
  });

  it('every button is the kit’s, or ≥ 44 px tall here (icon-only ones 44 px wide too)', () => {
    const own = new Set<string>();
    let kit = 0;
    for (const html of everySurface()) {
      for (const m of html.matchAll(/<button[^>]*class="([^"]*)"/g)) {
        const classes = (m[1] ?? '').split(/\s+/);
        // 48 px both ways, and not for a surface to change (tests/kit-primitives.test.tsx).
        if (classes.some((c) => ['k-btn', 'k-iconbtn', 'k-graderow__btn'].includes(c))) {
          kit += 1;
          continue;
        }
        for (const cls of classes) own.add(cls);
      }
    }
    expect(kit).toBeGreaterThan(12);
    const modifiers = ['g-recall-hit', 'g-recall-miss', 'g-tour-auto', 'g-tour-prev'];
    expect([...own].filter((cls) => !modifiers.includes(cls)).sort()).toEqual([
      'g-conf-btn',
      'g-recall-btn',
      'g-recall-more',
      'g-summary-chip',
      'g-tour-ctl',
      'g-tour-mark',
      'g-tour-video',
    ]);
    for (const cls of own) {
      if (modifiers.includes(cls)) continue;
      const height = maxPx(LEARN_CSS, cls, ['min-height', 'height']);
      expect(height, `${cls} height`).toBeGreaterThanOrEqual(44);
    }
    expect(maxPx(LEARN_CSS, 'g-tour-prev', ['min-width', 'width'])).toBeGreaterThanOrEqual(44);
    // The grade buttons and the control row: 48 px, as the kit's.
    for (const cls of ['g-recall-btn', 'g-tour-ctl']) {
      expect(maxPx(LEARN_CSS, cls, ['min-height']), cls).toBeGreaterThanOrEqual(48);
    }
  });

  it('one filled button per surface, the kit’s; here ink fills only a pressed toggle', () => {
    for (const rule of rules(LEARN_CSS)) {
      // The accent says "needs you now": it fills no button here.
      expect(rule.body, rule.selectors.join()).not.toMatch(/background:\s*var\(--accent\)\s*;/);
      if (!/background:\s*var\(--text-1\)\s*;/.test(rule.body)) continue;
      // Sure, Auto, Loop: a state, not an action.
      for (const sel of rule.selectors) expect(sel).toContain("[aria-pressed='true']");
    }
    for (const html of everySurface()) {
      expect(filled(html).length, html.slice(0, 80)).toBeLessThanOrEqual(1);
    }
  });

  it('every class the spec names is styled here', () => {
    for (const cls of ['.g-recall-card', '.g-recall-preview', '.g-conf', '.g-hud', '.g-quiz']) {
      expect(LEARN_CSS.includes(`${cls} `) || LEARN_CSS.includes(`${cls},`), cls).toBe(true);
    }
    for (const prefix of ['.g-quiz__', '.g-tour-', '.g-summary-']) {
      expect(LEARN_CSS).toContain(prefix);
    }
    // The HUD panels take the same top-centre slot as the lens legend.
    expect(LEARN_CSS).toMatch(/\.react-flow__panel\.g-hud-panel\.top\.center \{[^}]*z-index: 11;/);
  });

  it('what is asked, answered or missed is named in full', () => {
    for (const r of rules(LEARN_CSS)) {
      if (!r.selectors.some((sel) => /-name|__q|__answer|-answer/.test(sel))) continue;
      expect(r.body, r.selectors.join()).not.toMatch(/text-overflow|line-clamp|nowrap/);
    }
  });

  it('the kit GradeRow CSS stays in tokens.css (never redefined here)', () => {
    expect(LEARN_CSS).not.toMatch(/\.k-graderow/);
  });
});

describe('learning-surface module hygiene', () => {
  const FILES = ['RecallCard', 'RecallHud', 'QuizCard', 'QuizSummary', 'TourCard', 'TourSummary'];

  it('icons through ui/icons only, no spring literal, graph-learn.css imported by each', () => {
    for (const f of FILES) {
      const text = src(`learn/${f}.tsx`);
      expect(text, f).not.toMatch(/from 'lucide-react'/);
      expect(text, f).not.toMatch(/type:\s*'spring'/);
      expect(text, f).toContain("import '../graph-learn.css';");
      expect(text, f).not.toMatch(/navigator\.vibrate/);
    }
  });

  it('every GradeRow under screens/graph passes keyboard={false} (the graph owns digits 0–5)', () => {
    const files: string[] = [];
    const walk = (dir: string): void => {
      for (const entry of listDir(dir)) {
        const full = join(dir, entry);
        const kind = entryKind(full);
        if (kind === null) continue;
        if (kind === 'dir') walk(full);
        else if (entry.endsWith('.tsx')) files.push(full);
      }
    };
    walk(GRAPH_DIR);
    let mounts = 0;
    for (const file of files) {
      const text = readFileSync(file, 'utf8');
      for (const m of text.matchAll(/<GradeRow\b([^>]*)>/g)) {
        mounts++;
        expect(m[1] ?? '', file).toMatch(/\bkeyboard=\{false\}/);
      }
    }
    expect(mounts).toBeGreaterThanOrEqual(1);
  });

  it('the recall card’s reduced-motion branch comes from MotionConfig', () => {
    const html = renderToStaticMarkup(
      <MotionConfig reducedMotion="always">
        <RecallCardBody {...cardProps(cardAt('shown'), { reduced: true })} />
      </MotionConfig>,
    );
    expect(html).not.toContain('translateY');
    expect(src('learn/RecallCard.tsx')).toContain('useReducedMotionConfig() === true');
  });
});
