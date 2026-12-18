/**
 * Focus set (Phase 2 spec §4.4, REQ-focus-*): what is within one or two STEPS
 * (a technique with the position it starts from and the one it leads to),
 * forwards and backwards, never there and back, over the element graph's
 * `pe_` / `le_` edges (never the `me_` skeleton); the edge rule (an edge is in
 * iff both ends are), implicit positions, and determinism under a shuffled
 * element order.
 * The reducer half (store/focus.ts: focus/set, degree, re-centre, long-press,
 * peel, reconcile, the DEC-2 clears) runs through the shared harness (spec
 * §7.1), which is smoke-tested here too.
 */
import { describe, expect, it } from 'vitest';
import { focusSet } from '../src/app/screens/graph/learn/focus';
import type { TechniqueRow } from '../src/shared/types';
import type { GraphEffect } from '../src/app/screens/graph/graphStore';
import { T0_MS, createHarness, seedTechnique, seedView } from './helpers/graphHarness';

const view = seedView();
const HGB = 'half_guard_bottom';
const ENTRY = 'entry_to_slx';
const SLX = 'single_leg_x';

const sorted = (s: ReadonlySet<string>): string[] => [...s].sort();

describe('focusSet', () => {
  it('a position at degree 1: its techniques and where they lead, and what brings you there', () => {
    // Half Guard Bottom: four techniques, the positions they lead to; nothing leads into it.
    const f = focusSet(view, HGB, 1);
    const from = ['dogfight', ENTRY, 'knee_shield_recovery', 'underhook_reversal'];
    const to = from.flatMap((id) => view.nodes.get(id)?.children ?? []);
    expect(to.length).toBeGreaterThan(0);
    expect(sorted(f.nodes)).toEqual([...new Set([HGB, ...from, ...to])].sort());
    for (const id of from) expect(f.edges.has(`pe_${HGB}__${id}`)).toBe(true);
    expect(f.edges.has(`le_${ENTRY}__${SLX}`)).toBe(true);

    // Single Leg X is reached from two positions: both ways in, with where they start.
    const slx = focusSet(view, SLX, 1);
    for (const id of [ENTRY, HGB, 'entry_to_slx__de_la_riva', 'de_la_riva']) {
      expect(slx.nodes.has(id), id).toBe(true);
    }
    // …but not what else those two positions offer: that is not on the way.
    expect(slx.nodes.has('dogfight')).toBe(false);
    expect(slx.nodes.has('underhook_reversal')).toBe(false);
  });

  it('a technique at degree 1 = its position + its leads-to position', () => {
    const f = focusSet(view, ENTRY, 1);
    expect(sorted(f.nodes)).toEqual([ENTRY, HGB, SLX].sort());
    expect(sorted(f.edges)).toEqual([`le_${ENTRY}__${SLX}`, `pe_${HGB}__${ENTRY}`].sort());
  });

  it('degree 2 adds one step each way, never there and back', () => {
    const f = focusSet(view, ENTRY, 2);
    // Forwards: what Single Leg X offers, and where it leads.
    for (const id of ['classic_sweep', 'deep_x_back_take', 'ankle_lock', 'back_control']) {
      expect(f.nodes.has(id), id).toBe(true);
    }
    expect(f.edges.has(`pe_${SLX}__classic_sweep`)).toBe(true);
    // The other techniques of the position it starts from, and the other ways
    // into the one it leads to, would be a step there and a step back.
    for (const id of ['dogfight', 'underhook_reversal', 'knee_shield_recovery']) {
      expect(f.nodes.has(id), id).toBe(false);
    }
    expect(f.nodes.has('entry_to_slx__de_la_riva')).toBe(false);
    expect(f.nodes.has('de_la_riva')).toBe(false);
  });

  it('degree 2 holds degree 1, and every step of it starts or ends in it', () => {
    for (const id of [...view.positionIds, ENTRY, 'classic_sweep']) {
      const one = focusSet(view, id, 1);
      const two = focusSet(view, id, 2);
      for (const n of one.nodes) expect(two.nodes.has(n), `${id}: ${n}`).toBe(true);
      for (const n of two.nodes) {
        const info = view.nodes.get(n);
        if (info?.kind !== 'option' || n === id) continue;
        // A technique is never there without one of its two ends.
        const ends = [info.parent, ...info.children].filter((end) => end !== null);
        expect(
          ends.some((end) => two.nodes.has(end)),
          `${id}: ${n}`,
        ).toBe(true);
      }
    }
  });

  it('side_control_top at degree 2 reaches mount and back_control, never through me_ edges', () => {
    const f = focusSet(view, 'side_control_top', 2);
    expect(f.nodes.has('mount')).toBe(true);
    expect(f.nodes.has('back_control')).toBe(true);
    expect([...f.edges].some((id) => id.startsWith('me_'))).toBe(false);
  });

  it('edge rule: an element edge is in the set iff both of its ends are', () => {
    for (const id of [HGB, ENTRY, SLX, 'mount', 'back_control']) {
      for (const degree of [1, 2] as const) {
        const f = focusSet(view, id, degree);
        for (const element of view.elements) {
          const d = element.data;
          if (!('source' in d) || d.kind === 'meta') continue;
          expect(f.edges.has(d.id)).toBe(f.nodes.has(d.source) && f.nodes.has(d.target));
        }
      }
    }
  });

  it('an implicit position (leads-to target without a row) is a node like any other', () => {
    const t: TechniqueRow = {
      ...seedTechnique('dogfight'),
      id: 'into_the_void',
      name: 'Into the void',
      leads_to: 'The Void',
      sort_order: 99,
    };
    const v = seedView(undefined, (s) => ({ ...s, techniques: [...s.techniques, t] }));
    expect(v.nodes.has('the_void')).toBe(false);
    expect(v.positionIds).toContain('the_void');
    const f = focusSet(v, 'the_void', 1);
    expect(sorted(f.nodes)).toEqual([HGB, 'into_the_void', 'the_void']);
    expect(sorted(f.edges)).toEqual(['le_into_the_void__the_void', `pe_${HGB}__into_the_void`]);
    expect(focusSet(v, 'into_the_void', 1).nodes.has('the_void')).toBe(true);
  });

  it('is deterministic: a shuffled element order yields the same sets in the same (id) order', () => {
    const shuffled = { ...view, elements: [...view.elements].reverse() };
    for (const id of [HGB, ENTRY]) {
      const a = focusSet(view, id, 2);
      const b = focusSet(shuffled, id, 2);
      expect([...b.nodes]).toEqual([...a.nodes]);
      expect([...b.edges]).toEqual([...a.edges]);
      expect([...a.nodes]).toEqual(sorted(a.nodes));
    }
  });

  it('an unknown id is just itself', () => {
    const f = focusSet(view, 'nope', 2);
    expect([...f.nodes]).toEqual(['nope']);
    expect(f.edges.size).toBe(0);
  });
});

describe('graph harness (spec §7.1)', () => {
  it('reduces, records effects, echoes the camera intent, moves the clock', () => {
    const h = createHarness(view, { ready: true, layoutStatus: 'ready' });
    h.dispatch({ type: 'node/tap', id: 'standing' });
    expect(h.state().selected).toBe('standing');
    expect(h.of('camera')).toHaveLength(1);
    expect(h.of('camera')[0]?.intent).toBe(h.state().intent);
    const before = h.state();
    h.settleCamera(); // a matching camera/settled changes nothing (Phase 1)
    expect(h.state()).toBe(before);
    h.fire(); // no schedule effect yet: nothing fires
    expect(h.state()).toBe(before);
    expect(h.now()).toBe(T0_MS);
    h.advance(1500);
    expect(h.now()).toBe(T0_MS + 1500);
    h.clear();
    expect(h.effects).toHaveLength(0);
  });
});

// ─── Reducer half: store/focus.ts (spec §2.6 Focus, REQ-focus-*) ─────────────

describe('focus reducer', () => {
  const MOUNT = 'mount';
  const READY = { ready: true, layoutStatus: 'ready' } as const;
  const kinds = (fx: readonly GraphEffect[]): string[] => fx.map((e) => e.kind);
  const positionsIn = (ids: ReadonlySet<string>): string[] =>
    [...ids].filter((id) => view.nodes.get(id)?.kind === 'position');

  it('menu → Focus: the long-press menu closes and the position is focused at degree 1', () => {
    const h = createHarness(view, READY);
    h.dispatch({ type: 'node/longPress', id: HGB });
    expect(h.state().menu).toEqual({ id: HGB });
    h.clear();
    h.dispatch({ type: 'menu/pick', item: 'focus' });
    expect(h.state().menu).toBeNull();
    expect(h.state().focus).toEqual({ id: HGB, degree: 1 });
    expect(h.of('camera')).toHaveLength(1);
  });

  /** The frame of a focus: every station of its set, with its name. */
  const frameOf = (id: string, degree: 1 | 2) => ({
    kind: 'overview',
    ids: positionsIn(focusSet(view, id, degree).nodes),
  });

  it('focus/set: opens its own position only, frames the set once, pushes history, ticks, fades', () => {
    const h = createHarness(view, READY);
    const before = h.state();
    const step = h.dispatch({ type: 'focus/set', id: HGB });
    const s = h.state();
    expect(s.focus).toEqual({ id: HGB, degree: 1 });
    expect(s.history[0]).toBe(HGB);
    expect(s.intent).toBe(before.intent + 1);
    // Its neighbours' strips would push the map apart: their stations are enough.
    expect(positionsIn(focusSet(view, HGB, 1).nodes).length).toBeGreaterThan(1);
    expect([...s.expanded]).toEqual([HGB]);
    expect(h.of('cluster').map((c) => c.id)).toEqual([HGB]);
    expect(kinds(step.effects)[0]).toBe('fade');
    expect(h.of('camera')).toEqual([{ kind: 'camera', intent: s.intent, goal: frameOf(HGB, 1) }]);
    expect(h.of('haptic')).toEqual([{ kind: 'haptic', pattern: 'tick' }]);
  });

  it('what is in hand comes along: the card of another position would stay up', () => {
    // Nothing in hand: the focused position is now.
    const h = createHarness(view, READY);
    h.dispatch({ type: 'focus/set', id: HGB });
    expect(h.state().selected).toBe(HGB);
    // A technique of it: it stays, with its sheet.
    h.dispatch({ type: 'node/tap', id: ENTRY });
    h.dispatch({ type: 'focus/set', id: HGB });
    expect(h.state().selected).toBe(ENTRY);
    expect(h.state().sheet?.id).toBe(ENTRY);
    // A focus elsewhere: its position is in hand, the other one's sheet goes.
    h.clear();
    h.dispatch({ type: 'focus/set', id: 'classic_sweep' });
    expect(h.state().focus?.id).toBe('classic_sweep');
    expect(h.state().selected).toBe(SLX);
    expect(h.state().sheet).toBeNull();
    expect(h.of('url')).toEqual([{ kind: 'url', push: false }]);
  });

  it('focusing from the canvas closes the quick-nav drawer, as a list row’s long-press does (B1)', () => {
    // A technique long-press on the map while the drawer is open beside it …
    const h = createHarness(view, { ...READY, quickNav: true, quickNavTab: 'due' });
    h.dispatch({ type: 'node/longPress', id: ENTRY });
    expect(h.state().focus).toEqual({ id: ENTRY, degree: 1 });
    expect(h.state().quickNav).toBe(false);
    // … and `f` / any focus/set: Tonight's `?nav=tonight` leaves the URL with it.
    const k = createHarness(view, { ...READY, quickNav: true, quickNavTab: 'tonight' });
    k.dispatch({ type: 'focus/set', id: HGB });
    expect(k.state().quickNav).toBe(false);
    expect(k.of('url')).toEqual([{ kind: 'url', push: false, rewrite: true }]);
    // A technique's focus frames its two stations.
    expect(h.of('camera').at(-1)?.goal).toEqual(frameOf(ENTRY, 1));
    expect(positionsIn(focusSet(view, ENTRY, 1).nodes).sort()).toEqual([HGB, SLX]);
  });

  it('focus/set keeps the current degree when none is given; an explicit one wins', () => {
    const h = createHarness(view, READY);
    h.dispatch({ type: 'focus/set', id: HGB, degree: 2 });
    h.dispatch({ type: 'focus/set', id: MOUNT });
    expect(h.state().focus).toEqual({ id: MOUNT, degree: 2 });
    h.dispatch({ type: 'focus/set', id: MOUNT, degree: 1 });
    expect(h.state().focus).toEqual({ id: MOUNT, degree: 1 });
  });

  it('focus/degree: 2 frames one step more, opens nothing; unchanged → same reference', () => {
    const h = createHarness(view, READY);
    h.dispatch({ type: 'focus/set', id: SLX });
    const { expanded } = h.state();
    h.clear();
    const step = h.dispatch({ type: 'focus/degree', degree: 2 });
    expect(h.state().focus).toEqual({ id: SLX, degree: 2 });
    expect(h.state().expanded).toBe(expanded);
    expect(kinds(step.effects)).toEqual(['fade', 'camera']);
    expect(h.of('camera')[0]?.goal).toEqual(frameOf(SLX, 2));
    const s = h.state();
    expect(h.dispatch({ type: 'focus/degree', degree: 2 }).state).toBe(s);
  });

  it('sheet interactions keep the focus (REQ-focus-7): open, detent, close, navigate inside', () => {
    const h = createHarness(view, READY);
    h.dispatch({ type: 'focus/set', id: HGB });
    h.dispatch({ type: 'node/tap', id: ENTRY }); // inside the set: plain Phase 1 tap
    expect(h.state().sheet?.id).toBe(ENTRY);
    h.dispatch({ type: 'sheet/detent', detent: 'full' });
    h.dispatch({ type: 'navigate', id: 'dogfight' }); // inside too
    h.dispatch({ type: 'sheet/close' });
    expect(h.state().focus).toEqual({ id: HGB, degree: 1 });
  });

  it('navigate OUTSIDE the set re-centres (same degree), then runs the Phase 1 transition', () => {
    const h = createHarness(view, READY);
    h.dispatch({ type: 'focus/set', id: MOUNT, degree: 2 });
    expect(focusSet(view, MOUNT, 2).nodes.has(ENTRY)).toBe(false);
    h.clear();
    const step = h.dispatch({ type: 'navigate', id: ENTRY });
    expect(h.state().focus).toEqual({ id: ENTRY, degree: 2 });
    expect(h.state().selected).toBe(ENTRY);
    expect(h.state().sheet?.id).toBe(ENTRY);
    // Effects concatenated: the focus/set beat first, the navigate after; one camera, the last.
    expect(kinds(step.effects)[0]).toBe('fade');
    expect(kinds(step.effects)).toContain('url');
    expect(h.of('camera').map((c) => c.goal)).toEqual([
      { kind: 'reveal', id: ENTRY, rect: 'node' },
    ]);
    // A sheet already up keeps its height, as without a focus.
    h.dispatch({ type: 'sheet/detent', detent: 'full' });
    h.dispatch({ type: 'navigate', id: 'mount_transition' });
    expect(h.state().focus?.id).toBe('mount_transition');
    expect(h.state().sheet).toMatchObject({ id: 'mount_transition', detent: 'full' });
  });

  it('a tap on a station OUTSIDE the set moves the focus there: open, in hand, framed', () => {
    for (const before of [[], [{ type: 'node/tap', id: 'mount_transition' }]] as const) {
      const h = createHarness(view, READY);
      h.dispatch({ type: 'focus/set', id: 'side_control_top' });
      for (const a of before) h.dispatch(a);
      const outside = 'closed_guard';
      const { focus } = h.state();
      if (focus === null) throw new Error('no focus');
      expect(focusSet(view, focus.id, focus.degree).nodes.has(outside)).toBe(false);
      h.clear();
      h.dispatch({ type: 'node/tap', id: outside });
      const s = h.state();
      expect(s.focus?.id).toBe(outside);
      // It was opened, then put away at once by the same tap.
      expect(s.selected).toBe(outside);
      expect(s.expanded.has(outside)).toBe(true);
      expect(s.sheet).toBeNull();
      expect(h.of('camera').map((c) => c.goal)).toEqual([frameOf(outside, 1)]);
      expect(h.of('haptic')).toHaveLength(1);
      expect(h.of('rememberHome')).toEqual([{ kind: 'rememberHome', id: outside }]);
      // The next tap on it is a tap inside the focus: it puts it away.
      h.dispatch({ type: 'node/tap', id: outside });
      expect(h.state().expanded.has(outside)).toBe(false);
    }
  });

  it('trail/pick outside the set re-centres then navigates; not in history → same reference', () => {
    const h = createHarness(view, READY);
    h.dispatch({ type: 'node/tap', id: ENTRY });
    h.dispatch({ type: 'focus/set', id: MOUNT });
    h.dispatch({ type: 'trail/pick', id: ENTRY });
    expect(h.state().focus?.id).toBe(ENTRY);
    expect(h.state().selected).toBe(ENTRY);
    expect(h.state().history[0]).toBe(ENTRY);
    const s = h.state();
    expect(h.dispatch({ type: 'trail/pick', id: 'back_control' }).state).toBe(s);
  });

  it('technique long-press: focus when idle, preview while focused, nothing on the focus node', () => {
    const h = createHarness(view, READY);
    h.dispatch({ type: 'node/longPress', id: ENTRY });
    expect(h.state().focus).toEqual({ id: ENTRY, degree: 1 });
    expect(h.state().menu).toBeNull();
    h.dispatch({ type: 'node/longPress', id: 'mount_transition' });
    expect(h.state().pathPreview?.to).toBe('mount_transition');
    const s = h.state();
    expect(h.dispatch({ type: 'node/longPress', id: ENTRY }).state).toBe(s);
  });

  it('position long-press while focused: another position previews, the focus node opens the menu', () => {
    const h = createHarness(view, READY);
    h.dispatch({ type: 'focus/set', id: HGB });
    h.dispatch({ type: 'node/longPress', id: MOUNT });
    expect(h.state().pathPreview?.to).toBe(MOUNT);
    expect(h.state().menu).toBeNull();
    h.dispatch({ type: 'node/longPress', id: HGB });
    expect(h.state().menu).toEqual({ id: HGB });
  });

  it('peel: the sheet goes before the focus; focus/clear keeps positions open, fades, no camera', () => {
    const h = createHarness(view, READY);
    h.dispatch({ type: 'focus/set', id: HGB });
    h.dispatch({ type: 'preview/set', id: MOUNT });
    h.dispatch({ type: 'node/tap', id: ENTRY });
    h.dispatch({ type: 'peel' }); // the preview first (PEEL_ORDER)
    expect(h.state().pathPreview).toBeNull();
    h.dispatch({ type: 'peel' });
    expect(h.state().sheet).toBeNull();
    expect(h.state().focus).not.toBeNull();
    const expanded = h.state().expanded;
    h.clear();
    h.dispatch({ type: 'peel' });
    expect(h.state().focus).toBeNull();
    expect(h.state().expanded).toBe(expanded);
    expect(h.effects).toEqual([{ kind: 'fade' }]);
  });

  it('focus/clear also drops a preview', () => {
    const h = createHarness(view, READY);
    h.dispatch({ type: 'focus/set', id: HGB });
    h.dispatch({ type: 'preview/set', id: MOUNT });
    h.dispatch({ type: 'focus/clear' });
    expect(h.state().focus).toBeNull();
    expect(h.state().pathPreview).toBeNull();
  });

  it('pane/doubleTap while focused frames the focus again', () => {
    const h = createHarness(view, READY);
    h.dispatch({ type: 'focus/set', id: HGB });
    h.clear();
    h.dispatch({ type: 'pane/doubleTap' });
    expect(h.of('camera')[0]?.goal).toEqual(frameOf(HGB, 1));
  });

  it('structure/reconcile: a vanished focus id clears the focus (and its preview)', () => {
    const changed = seedView(undefined, (s) => ({
      ...s,
      techniques: s.techniques.filter((t) => t.id !== ENTRY),
    }));
    const h = createHarness(view, READY);
    h.dispatch({ type: 'focus/set', id: ENTRY });
    h.dispatch({ type: 'preview/set', id: 'mount' });
    const n = createHarness(changed, h.state());
    n.dispatch({ type: 'structure/reconcile' });
    expect(n.state().focus).toBeNull();
    expect(n.state().pathPreview).toBeNull();
  });

  it.each<
    [
      string,
      (
        | { type: 'arrange/auto' }
        | { type: 'quiz/start' }
        | { type: 'tour/start'; startId: string; targetId: string; origin: 'pick' }
      ),
    ]
  >([
    ['arrange/auto', { type: 'arrange/auto' }],
    ['quiz/start', { type: 'quiz/start' }],
    ['tour/start', { type: 'tour/start', startId: HGB, targetId: MOUNT, origin: 'pick' }],
  ])('%s clears focus and preview (DEC-2)', (_name, a) => {
    const h = createHarness(view, {
      ...READY,
      layout: new Map([[HGB, { x: 0, y: 0, source: 'auto' }]]),
    });
    h.dispatch({ type: 'focus/set', id: HGB });
    h.dispatch({ type: 'preview/set', id: MOUNT });
    h.dispatch(a);
    expect(h.state().focus).toBeNull();
    expect(h.state().pathPreview).toBeNull();
  });

  it('blocked during a tour or a quiz, with a toast and no state change', () => {
    const tour = createHarness(view, READY);
    tour.dispatch({ type: 'tour/start', startId: HGB, targetId: MOUNT, origin: 'pick' });
    const s = tour.state();
    const step = tour.dispatch({ type: 'focus/set', id: HGB });
    expect(step.state).toBe(s);
    expect(step.effects).toEqual([{ kind: 'toast', message: 'Finish the rehearsal first' }]);
    const quiz = createHarness(view, READY);
    quiz.dispatch({ type: 'quiz/start' });
    expect(quiz.dispatch({ type: 'focus/set', id: HGB }).effects).toEqual([
      { kind: 'toast', message: 'Finish the quiz first' },
    ]);
    // A technique long-press is inert there (no focus, no menu).
    const q = quiz.state();
    expect(quiz.dispatch({ type: 'node/longPress', id: ENTRY }).state).toBe(q);
  });
});
