/**
 * Keyboard traversal (Phase 1 spec §7, plan §4.5): `keyboardTarget` for
 * ↑ ↓ ← → ⇧→ at positions, techniques and the edges of the seed view, plus
 * an implicit position; and Phase 2's `keyAction` (spec §5.6): mode-owned
 * keys first (tour / quiz / recall card — the graph reads the digits 0–5),
 * then the mode keys, then the arrow fall-through to `keyboardTarget`.
 */
import { describe, expect, it } from 'vitest';
import { createHarness } from './helpers/graphHarness';
import { buildGraphView, type GraphView } from '../src/app/screens/graph/graphData';
import type { GraphAction, GraphUi } from '../src/app/screens/graph/graphStore';
import { keyAction, keyboardTarget, type KeyInput } from '../src/app/screens/graph/keyboard';
import { SHORTCUTS } from '../src/app/ui/layout/shortcuts';
import type {
  ConceptRow,
  PositionRow,
  SrsStateRow,
  TechniqueConceptRow,
  TechniqueRow,
} from '../src/shared/types';
import { readTestDeck } from './helpers/testDeck';

const NOW = '2026-07-09T12:00:00.000Z';
const T0 = '2026-01-01T00:00:00.000Z';

interface SeedFile {
  positions: PositionRow[];
  techniques: TechniqueRow[];
  concepts: ConceptRow[];
  technique_concepts: TechniqueConceptRow[];
  srs_state: SrsStateRow[];
}

const seed = readTestDeck<SeedFile>();

const view: GraphView = buildGraphView({
  positions: seed.positions,
  techniques: seed.techniques,
  srsRows: seed.srs_state,
  concepts: seed.concepts,
  links: seed.technique_concepts,
  nowIso: NOW,
});

const UP: KeyInput = { key: 'ArrowUp' };
const DOWN: KeyInput = { key: 'ArrowDown' };
const LEFT: KeyInput = { key: 'ArrowLeft' };
const RIGHT: KeyInput = { key: 'ArrowRight' };
const SHIFT_RIGHT: KeyInput = { key: 'ArrowRight', shiftKey: true };
const SHIFT_LEFT: KeyInput = { key: 'ArrowLeft', shiftKey: true };

const HGB = 'half_guard_bottom';

describe('keyboardTarget', () => {
  it('seed facts the table relies on', () => {
    expect(view.positionIds.slice(0, 6)).toEqual([
      'standing',
      'side_control_top',
      'closed_guard',
      'mount',
      HGB,
      'back_control',
    ]);
    expect(view.nodes.get(HGB)?.children).toEqual([
      'knee_shield_recovery',
      'underhook_reversal',
      'dogfight',
      'entry_to_slx',
    ]);
    expect(view.metaEdges.find((e) => e.data.source === HGB)?.data.target).toBe('closed_guard');
  });

  it.each<[string, string | null, KeyInput, string | null]>([
    // Techniques
    ['technique ↑ → parent', 'underhook_reversal', UP, HGB],
    ['technique ↓ → nothing', 'underhook_reversal', DOWN, null],
    ['technique → → next sibling', 'underhook_reversal', RIGHT, 'dogfight'],
    ['technique ← → previous sibling', 'underhook_reversal', LEFT, 'knee_shield_recovery'],
    ['first technique ← → edge', 'knee_shield_recovery', LEFT, null],
    ['last technique → → edge', 'entry_to_slx', RIGHT, null],
    ['technique ⇧→ → first leads-to', 'entry_to_slx', SHIFT_RIGHT, 'single_leg_x'],
    ['technique without leads-to ⇧→ → nothing', 'kimura', SHIFT_RIGHT, null],
    ['technique ⇧← → nothing', 'entry_to_slx', SHIFT_LEFT, null],
    // Positions
    ['position ↑ → nothing', HGB, UP, null],
    ['position ↓ → first technique', HGB, DOWN, 'knee_shield_recovery'],
    ['position → → next position', HGB, RIGHT, 'back_control'],
    ['position ← → previous position', HGB, LEFT, 'mount'],
    ['first position ← → edge', 'standing', LEFT, null],
    ['last position → → edge', view.positionIds.at(-1) ?? '', RIGHT, null],
    ['position ⇧→ → first meta-edge target', HGB, SHIFT_RIGHT, 'closed_guard'],
    ['position ⇧← → nothing', HGB, SHIFT_LEFT, null],
    // Nothing / unknown focused
    ['no focus: any arrow → first position', null, DOWN, 'standing'],
    ['no focus: ↑ too', null, UP, 'standing'],
    ['unknown id → first position', 'nope', RIGHT, 'standing'],
    // Non-arrow keys
    ['Enter → nothing', HGB, { key: 'Enter' }, null],
    ['/ → nothing', HGB, { key: '/' }, null],
  ])('%s', (_name, focused, key, expected) => {
    expect(keyboardTarget(view, focused, key)).toBe(expected);
  });

  it('an implicit leads_to target is a position without techniques', () => {
    const position = (id: string, sortOrder: number): PositionRow => ({
      id,
      name: id,
      kind: 'position',
      type: 'top',
      notes_md: '',
      sort_order: sortOrder,
      created_at: T0,
      updated_at: T0,
      deleted_at: null,
    });
    const technique = (id: string, positionId: string, leads: string | null): TechniqueRow => ({
      id,
      position_id: positionId,
      name: id,
      type: 'transition',
      leads_to: leads,
      trigger: null,
      priority: null,
      cue: null,
      gi_only: 0,
      in_gameplan: 1,
      notes_md: '',
      sort_order: 1,
      created_at: T0,
      updated_at: T0,
      deleted_at: null,
    });
    const small = buildGraphView({
      positions: [position('a', 1), position('b', 2)],
      techniques: [technique('t', 'a', 'Ghost Pos')],
      srsRows: [],
      concepts: [],
      links: [],
      nowIso: NOW,
    });
    expect(small.positionIds).toContain('ghost_pos');
    expect(small.nodes.has('ghost_pos')).toBe(false);
    const i = small.positionIds.indexOf('ghost_pos');
    expect(keyboardTarget(small, 'ghost_pos', DOWN)).toBeNull();
    expect(keyboardTarget(small, 'ghost_pos', LEFT)).toBe(small.positionIds[i - 1] ?? null);
    expect(keyboardTarget(small, 'ghost_pos', RIGHT)).toBe(small.positionIds[i + 1] ?? null);
    expect(keyboardTarget(small, 't', SHIFT_RIGHT)).toBe('ghost_pos');
    expect(keyboardTarget(small, 'a', SHIFT_RIGHT)).toBe('ghost_pos');
  });
});

// ─── keyAction (Phase 2 spec §5.6) ───────────────────────────────────────────

describe('keyAction', () => {
  const READY = { ready: true, layoutStatus: 'ready' } as const;
  const k = (key: string, shiftKey = false): KeyInput => ({ key, shiftKey });
  const stateAfter = (...actions: GraphAction[]): GraphUi => {
    const h = createHarness(view, READY);
    for (const a of actions) h.dispatch(a);
    return h.state();
  };
  const idle = stateAfter({ type: 'navigate', id: HGB });
  const tourAsk = stateAfter({
    type: 'tour/start',
    startId: HGB,
    targetId: 'mount',
    origin: 'pick',
  });
  const tourShown = stateAfter(
    { type: 'tour/start', startId: HGB, targetId: 'mount', origin: 'pick' },
    { type: 'tour/reveal' },
  );
  const quiz = stateAfter({ type: 'quiz/start' }, { type: 'navigate', id: 'mount' });
  const cardAsk = stateAfter(
    { type: 'recall/toggle' },
    { type: 'recall/prompt', id: 'entry_to_slx' },
  );
  const cardShown = stateAfter(
    { type: 'recall/toggle' },
    { type: 'recall/prompt', id: 'entry_to_slx' },
    { type: 'recall/reveal' },
  );
  const focused = stateAfter({ type: 'navigate', id: HGB }, { type: 'focus/set', id: HGB });

  it.each<[string, GraphUi, KeyInput, GraphAction | null]>([
    // Escape always peels.
    ['Escape anywhere → peel', tourAsk, k('Escape'), { type: 'peel' }],
    // (1) tour
    ['tour ask: → reveals', tourAsk, RIGHT, { type: 'tour/reveal' }],
    ['tour ask: Space reveals', tourAsk, k(' '), { type: 'tour/reveal' }],
    ['tour shown: → next', tourShown, RIGHT, { type: 'tour/next' }],
    ['tour: ← prev', tourShown, LEFT, { type: 'tour/prev' }],
    ['tour: p pacing', tourAsk, k('p'), { type: 'tour/pacing', auto: true }],
    ['tour: l loop', tourAsk, k('l'), { type: 'tour/loop', on: true }],
    ['tour: h marks a hit', tourShown, k('h'), { type: 'tour/mark', hit: true }],
    ['tour: n marks a miss', tourShown, k('n'), { type: 'tour/mark', hit: false }],
    // (1) quiz
    [
      'quiz: Enter picks the focused hex',
      quiz,
      { key: 'Enter', node: 'mount' },
      { type: 'quiz/pick', positionId: 'mount' },
    ],
    // The selection is NOT the answer: Enter with DOM focus elsewhere (a HUD
    // button, nothing) is left to the browser; a focused technique is inert.
    ['quiz: Enter with no node focused', quiz, k('Enter'), null],
    ['quiz: Enter on a focused technique', quiz, { key: 'Enter', node: 'dogfight' }, null],
    ['quiz: q ends the running quiz (never restarts it)', quiz, k('q'), { type: 'quiz/exit' }],
    ['quiz: n next', quiz, k('n'), { type: 'quiz/next' }],
    // (1) recall card — the graph owns the digits (GradeRow keyboard={false})
    ['card ask: Space reveals', cardAsk, k(' '), { type: 'recall/reveal' }],
    ['card ask: Enter reveals', cardAsk, k('Enter'), { type: 'recall/reveal' }],
    ['card ask: s sure', cardAsk, k('s'), { type: 'recall/confidence', value: 'sure' }],
    ['card ask: u unsure', cardAsk, k('u'), { type: 'recall/confidence', value: 'unsure' }],
    ['card ask: a digit is swallowed (not a focus degree)', cardAsk, k('2'), null],
    ['card shown: g got it', cardShown, k('g'), { type: 'recall/grade', hit: true }],
    ['card shown: x missed', cardShown, k('x'), { type: 'recall/grade', hit: false }],
    ['card shown: 0', cardShown, k('0'), { type: 'recall/grade', hit: false, quality: 0 }],
    ['card shown: 2', cardShown, k('2'), { type: 'recall/grade', hit: false, quality: 2 }],
    ['card shown: 3', cardShown, k('3'), { type: 'recall/grade', hit: true, quality: 3 }],
    ['card shown: 5', cardShown, k('5'), { type: 'recall/grade', hit: true, quality: 5 }],
    ['card shown: 6 is not a grade', cardShown, k('6'), null],
    ['card shown: Space is spent (no re-reveal)', cardShown, k(' '), null],
    // (2) mode keys
    ['f focuses the selection', idle, k('f'), { type: 'focus/set', id: HGB }],
    ['f on the focused selection clears', focused, k('f'), { type: 'focus/clear' }],
    ['1 / 2 set the degree while focused', focused, k('2'), { type: 'focus/degree', degree: 2 }],
    ['2 without focus does nothing', idle, k('2'), null],
    ['r toggles recall', idle, k('r'), { type: 'recall/toggle' }],
    ['m toggles the lens', idle, k('m'), { type: 'lens/toggle' }],
    ['q starts the quiz', idle, k('q'), { type: 'quiz/start' }],
    ['an unbound key', idle, k('z'), null],
  ])('%s', (_name, s, key, expected) => {
    expect(keyAction(key, s, view)).toEqual(expected);
  });

  it('the shortcuts sheet lists what each mode’s keys do, and only that (max review run 5, shortcuts.ts:20)', () => {
    // The sheet's graph rows are hand-written beside keyAction: they had
    // drifted — Enter reveals the recall card, its 0–5 grade it, Space
    // reveals and advances the chain tour, and the sheet said none of it.
    const sheetKeys = (label: RegExp): Set<string> =>
      new Set(
        SHORTCUTS.filter((row) => row.scope === 'graph' && label.test(row.label))
          .flatMap((row) => row.keys.split(' / '))
          .map((key) => (key === 'Space' ? ' ' : key)),
      );
    /** The keys whose action, in one of the mode's states, is one of the mode's own. */
    const claimed = (states: readonly GraphUi[], types: RegExp): Set<string> =>
      new Set(
        [' ', 'Enter', 'ArrowLeft', 'ArrowRight', ...'abcdefghijklmnopqrstuvwxyz0123456789'].filter(
          (key) =>
            states.some((s) => types.test(keyAction({ key, node: 'mount' }, s, view)?.type ?? '')),
        ),
      );
    const modes: [string, RegExp, readonly GraphUi[], RegExp][] = [
      ['recall card', /^Recall card:/, [cardAsk, cardShown], /^recall\/(reveal|grade|confidence)$/],
      ['chain tour', /^Chain tour:/, [tourAsk, tourShown], /^tour\//],
      ['quiz', /quiz/i, [quiz], /^quiz\/(pick|next|exit)$/],
    ];
    for (const [mode, label, states, types] of modes) {
      expect([...sheetKeys(label)].sort(), mode).toEqual([...claimed(states, types)].sort());
    }
  });

  it('(3) the named fall-through: arrows outside a tour are keyboardTarget → navigate', () => {
    for (const key of [UP, DOWN, LEFT, RIGHT, SHIFT_RIGHT, SHIFT_LEFT]) {
      const target = keyboardTarget(view, idle.selected, key);
      expect(keyAction(key, idle, view)).toEqual(
        target === null ? null : { type: 'navigate', id: target },
      );
    }
    // Nothing selected: every arrow lands on the first position (Phase 1).
    const bare = stateAfter();
    expect(keyAction(DOWN, bare, view)).toEqual({ type: 'navigate', id: view.positionIds[0] });
    // During a tour → / ← are the tour's; ↑ / ↓ still traverse.
    const down = keyboardTarget(view, tourAsk.selected, DOWN);
    expect(down).not.toBeNull();
    expect(keyAction(DOWN, tourAsk, view)).toEqual({ type: 'navigate', id: down });
    // In recall mode (no card) arrows traverse too.
    const recallNoCard = stateAfter({ type: 'navigate', id: HGB }, { type: 'recall/toggle' });
    expect(keyAction(RIGHT, recallNoCard, view)).toEqual({
      type: 'navigate',
      id: keyboardTarget(view, HGB, RIGHT),
    });
  });

  it('recall mode: an arrow onto a hidden technique ASKS it (never a gradeless reveal)', () => {
    const recallAt = stateAfter({ type: 'navigate', id: HGB }, { type: 'recall/toggle' });
    const first = keyboardTarget(view, HGB, DOWN);
    expect(first).not.toBeNull();
    if (first === null) return;
    expect(keyAction(DOWN, recallAt, view)).toEqual({ type: 'recall/prompt', id: first });
    // Through the reducer: the card asks, nothing is revealed, no lookup toast.
    const h = createHarness(view, recallAt);
    h.clear();
    const a = keyAction(DOWN, h.state(), view);
    if (a !== null) h.dispatch(a);
    expect(h.state().recall.pending).toEqual({ id: first, phase: 'ask', confidence: null });
    expect(h.state().recall.revealed.has(first)).toBe(false);
    expect(h.of('toast')).toEqual([]);
    // From the asked technique the arrows walk its siblings, asking each.
    const sibling = keyboardTarget(view, first, RIGHT);
    expect(sibling).not.toBeNull();
    expect(keyAction(RIGHT, h.state(), view)).toEqual({ type: 'recall/prompt', id: sibling });
    // ↑ back to the position is a plain move.
    expect(keyAction(UP, h.state(), view)).toEqual({ type: 'navigate', id: HGB });
    // A technique already revealed is a lookup like any other.
    h.dispatch({ type: 'recall/reveal' });
    h.dispatch({ type: 'navigate', id: HGB });
    expect(keyAction(DOWN, h.state(), view)).toEqual({ type: 'navigate', id: first });
    // During a tour recall stays on, but arrows never open a recall card.
    const touring = stateAfter(
      { type: 'recall/toggle' },
      { type: 'tour/start', startId: HGB, targetId: 'mount', origin: 'pick' },
      { type: 'navigate', id: HGB },
    );
    expect(keyAction(DOWN, touring, view)).toEqual({
      type: 'navigate',
      id: keyboardTarget(view, HGB, DOWN),
    });
  });

  it('every action a key produces is a valid reducer input (no invariant breach through the harness)', () => {
    const keys = [
      'Escape',
      ' ',
      'Enter',
      'ArrowRight',
      'ArrowLeft',
      'p',
      'l',
      'h',
      'n',
      'g',
      'x',
      's',
      'u',
      '0',
      '3',
      '5',
      'f',
      '1',
      '2',
      'r',
      'm',
      'q',
    ];
    for (const start of [idle, tourAsk, tourShown, quiz, cardAsk, cardShown, focused]) {
      for (const key of keys) {
        const h = createHarness(view, start);
        const a = keyAction(k(key), h.state(), view);
        if (a !== null) h.dispatch(a);
      }
    }
  });
});
