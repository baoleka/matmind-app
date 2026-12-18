/**
 * Path preview route (Phase 2 spec §4.4, REQ-preview-*): forward over the
 * shared `buildChainRoute`, reverse when only the other direction exists,
 * `adjacent` for two nodes of one position, `none` otherwise; and the
 * reducer half (store/focus.ts): preview/set / replace / clear / play, and
 * "Path to…", which asks for the end of one on the map.
 */
import { describe, expect, it } from 'vitest';
import { buildChainRoute, chainHighlight } from '../src/app/screens/graph/graphLogic';
import { focusSet } from '../src/app/screens/graph/learn/focus';
import { positionOf, previewRoute } from '../src/app/screens/graph/learn/pathPreview';
import type { TechniqueRow } from '../src/shared/types';
import { createHarness, seedTechnique, seedView } from './helpers/graphHarness';

const view = seedView();
const HGB = 'half_guard_bottom';
const BACK = 'back_control';

function route(a: string, b: string) {
  const r = buildChainRoute(a, b, view.elements, view.nodes);
  if (r.kind !== 'ok') throw new Error(`no route ${a} → ${b}`);
  return r.steps;
}

describe('positionOf', () => {
  it('a position is itself, a technique its parent, unknown ids null', () => {
    expect(positionOf(view, HGB)).toBe(HGB);
    expect(positionOf(view, 'dogfight')).toBe(HGB);
    expect(positionOf(view, 'nope')).toBeNull();
  });
});

describe('previewRoute', () => {
  it('forward: the chain route between the two nodes’ positions', () => {
    expect(previewRoute(view, HGB, BACK)).toEqual({
      kind: 'ok',
      steps: route(HGB, BACK),
      reverse: false,
    });
    // Technique ends are read as their positions.
    expect(previewRoute(view, 'entry_to_slx', 'rear_naked_choke')).toEqual({
      kind: 'ok',
      steps: route(HGB, BACK),
      reverse: false,
    });
    expect(route(HGB, BACK).map((s) => s.tech)).toEqual(['dogfight']);
  });

  it('reverse: from a sink back up the DAG plays the forward route, flagged reverse', () => {
    expect(previewRoute(view, BACK, HGB)).toEqual({
      kind: 'ok',
      steps: route(HGB, BACK),
      reverse: true,
    });
  });

  it('adjacent: two nodes of the same position — no technique between them', () => {
    expect(previewRoute(view, 'entry_to_slx', 'dogfight')).toEqual({
      kind: 'adjacent',
      edgeId: null,
    });
    expect(previewRoute(view, HGB, 'dogfight')).toEqual({ kind: 'adjacent', edgeId: null });
  });

  it('adjacent names the skeleton self-edge when the position leads back into itself', () => {
    const loop: TechniqueRow = {
      ...seedTechnique('dogfight'),
      id: 'reset_loop',
      leads_to: 'Half Guard Bottom',
      sort_order: 99,
    };
    const v = seedView(undefined, (s) => ({ ...s, techniques: [...s.techniques, loop] }));
    expect(previewRoute(v, 'dogfight', 'entry_to_slx')).toEqual({
      kind: 'adjacent',
      edgeId: `me_${HGB}__${HGB}`,
    });
  });

  it('none: no route either way, or an unknown end', () => {
    // North-South and Turtle Attack only lead into back_control (a sink).
    expect(previewRoute(view, 'north_south', 'turtle_attack')).toEqual({ kind: 'none' });
    expect(previewRoute(view, 'nope', BACK)).toEqual({ kind: 'none' });
  });
});

// ─── Reducer half: preview/* in store/focus.ts (spec §2.6, REQ-preview-*) ────

describe('path preview reducer', () => {
  const READY = { ready: true, layoutStatus: 'ready' } as const;
  const MOUNT = 'mount';
  const SCT = 'side_control_top';
  const focused = (id: string) => {
    const h = createHarness(view, READY);
    h.dispatch({ type: 'focus/set', id });
    h.clear();
    return h;
  };

  it('set: the route from the focus to the node, its positions opened, one fit, a tick', () => {
    const h = focused(HGB);
    const before = h.state();
    h.dispatch({ type: 'preview/set', id: MOUNT });
    const steps = route(HGB, MOUNT);
    expect(h.state().pathPreview).toEqual({
      from: HGB,
      to: MOUNT,
      steps,
      reverse: false,
      adjacentEdge: null,
    });
    expect(h.state().expanded.has(SCT)).toBe(true);
    expect(h.state().expanded.has(MOUNT)).toBe(true);
    expect(h.state().intent).toBe(before.intent + 1);
    expect(h.effects[0]).toEqual({ kind: 'fade' });
    const cameras = h.of('camera');
    expect(cameras).toHaveLength(1); // fit once
    expect(new Set(cameras[0]?.goal.kind === 'fit' ? cameras[0].goal.ids : [])).toEqual(
      new Set([...chainHighlight(HGB, steps).nodeIds, HGB, MOUNT]),
    );
    expect(h.of('haptic')).toEqual([{ kind: 'haptic', pattern: 'tick' }]);
    // The focus stays; the preview is a transient layer on top of it.
    expect(h.state().focus).toEqual({ id: HGB, degree: 1 });
  });

  it('replace: a second target resets the first route’s drawn edges', () => {
    const h = focused(HGB);
    h.dispatch({ type: 'preview/set', id: MOUNT });
    h.clear();
    h.dispatch({ type: 'preview/set', id: BACK });
    expect(h.state().pathPreview?.to).toBe(BACK);
    expect(h.of('drawPath')).toEqual([
      {
        kind: 'drawPath',
        edgeIds: chainHighlight(HGB, route(HGB, MOUNT)).edgeIds,
        mode: 'reset',
      },
    ]);
  });

  it('clear: preview gone, focus kept, fade + reset of the route edges', () => {
    const h = focused(HGB);
    h.dispatch({ type: 'preview/set', id: MOUNT });
    h.clear();
    h.dispatch({ type: 'preview/clear' });
    expect(h.state().pathPreview).toBeNull();
    expect(h.state().focus).not.toBeNull();
    expect(h.effects).toEqual([
      { kind: 'fade' },
      {
        kind: 'drawPath',
        edgeIds: chainHighlight(HGB, route(HGB, MOUNT)).edgeIds,
        mode: 'reset',
      },
    ]);
  });

  it('play: hands the route to a tour (origin preview), forward endpoints', () => {
    const h = focused(HGB);
    h.dispatch({ type: 'preview/set', id: 'mount_transition' });
    h.dispatch({ type: 'preview/play' });
    const s = h.state();
    expect(s.pathPreview).toBeNull();
    expect(s.focus).toBeNull();
    expect(s.chain.startId).toBe(HGB);
    expect(s.tour?.origin).toBe('preview');
    expect(s.tour?.target).toBe(SCT);
    // The step card asks: no message repeats it.
    expect(s.tour?.phase).toBe('ask');
    expect(h.of('toast')).toEqual([]);
  });

  it('play: a reversed preview plays the forward route (endpoints swapped)', () => {
    const h = focused(BACK);
    h.dispatch({ type: 'preview/set', id: HGB });
    expect(h.state().pathPreview?.reverse).toBe(true);
    h.dispatch({ type: 'preview/play' });
    expect(h.state().chain.startId).toBe(HGB);
    expect(h.state().tour?.target).toBe(BACK);
    expect(h.state().chain.steps).toEqual(route(HGB, BACK));
  });

  it('adjacent: two nodes of one position — the chip, nothing opened, Play does nothing', () => {
    const h = focused('entry_to_slx');
    h.dispatch({ type: 'preview/set', id: 'dogfight' });
    expect(h.state().pathPreview).toEqual({
      from: 'entry_to_slx',
      to: 'dogfight',
      steps: [],
      reverse: false,
      adjacentEdge: null,
    });
    expect(h.of('cluster')).toEqual([]);
    const s = h.state();
    expect(h.dispatch({ type: 'preview/play' }).state).toBe(s);
  });

  it('none: a toast naming both ends, a warn haptic, no state change', () => {
    const h = focused('north_south');
    const s = h.state();
    const step = h.dispatch({ type: 'preview/set', id: 'turtle_attack' });
    expect(step.state).toBe(s);
    const a = view.nodes.get('north_south')?.name;
    const b = view.nodes.get('turtle_attack')?.name;
    expect(step.effects).toEqual([
      { kind: 'toast', message: `No path between ${a} and ${b} yet` },
      { kind: 'haptic', pattern: 'warn' },
    ]);
  });

  it('no focus, the focus node itself or an unknown id → same reference', () => {
    const idle = createHarness(view, READY);
    const s0 = idle.state();
    expect(idle.dispatch({ type: 'preview/set', id: MOUNT }).state).toBe(s0);
    const h = focused(HGB);
    const s = h.state();
    expect(h.dispatch({ type: 'preview/set', id: HGB }).state).toBe(s);
    expect(h.dispatch({ type: 'preview/set', id: 'nope' }).state).toBe(s);
  });
});

// "Path to…": the same preview without a long press (SPEC §7).
describe('focus/pathTo', () => {
  const READY = { ready: true, layoutStatus: 'ready' } as const;
  const focused = () => {
    const h = createHarness(view, READY);
    h.dispatch({ type: 'focus/set', id: HGB });
    return h;
  };

  it('asks for an end on the whole map; the sheet and the lists make room', () => {
    const h = focused();
    h.dispatch({ type: 'node/tap', id: 'entry_to_slx' });
    expect(h.state().sheet).not.toBeNull();
    h.clear();
    h.dispatch({ type: 'focus/pathTo', on: true });
    expect(h.state().focus).toEqual({ id: HGB, degree: 1, pathTo: true });
    expect(h.state().sheet).toBeNull();
    expect(h.state().quickNav).toBe(false);
    expect(h.effects).toEqual([
      { kind: 'fade' },
      { kind: 'url', push: false },
      { kind: 'camera', intent: h.state().intent, goal: { kind: 'overview' } },
    ]);
    // Asked twice: nothing.
    const s = h.state();
    expect(h.dispatch({ type: 'focus/pathTo', on: true }).state).toBe(s);
  });

  it('the next tap is the end, a station or a technique, wherever it is', () => {
    for (const [id, to] of [
      ['mount', 'mount'],
      ['mount_transition', 'mount_transition'],
    ] as const) {
      const h = focused();
      h.dispatch({ type: 'focus/pathTo', on: true });
      h.dispatch({ type: 'node/tap', id });
      expect(h.state().pathPreview).toMatchObject({ from: HGB, to });
      // The focus stays, and no longer asks.
      expect(h.state().focus).toEqual({ id: HGB, degree: 1 });
    }
  });

  it('an end no path leads to: said, and the map goes on asking', () => {
    const h = createHarness(view, READY);
    h.dispatch({ type: 'focus/set', id: 'north_south' });
    h.dispatch({ type: 'focus/pathTo', on: true });
    h.dispatch({ type: 'node/tap', id: 'turtle_attack' });
    expect(h.of('toast')).toHaveLength(1);
    expect(h.state().pathPreview).toBeNull();
    expect(h.state().focus?.pathTo).toBe(true);
  });

  it('Cancel, Escape and the focused node itself come back to the focus', () => {
    const ways = [
      { type: 'focus/pathTo', on: false },
      { type: 'peel' },
      { type: 'node/tap', id: HGB },
    ] as const;
    for (const way of ways) {
      const h = focused();
      h.dispatch({ type: 'focus/pathTo', on: true });
      h.clear();
      h.dispatch(way);
      expect(h.state().focus, way.type).toEqual({ id: HGB, degree: 1 });
      expect(h.state().pathPreview).toBeNull();
      const stations = [...focusSet(view, HGB, 1).nodes].filter((id) =>
        view.positionIds.includes(id),
      );
      expect(h.of('camera').at(-1)?.goal).toEqual({ kind: 'overview', ids: stations });
    }
  });

  it('a path already shown leaves the map before another end is asked for', () => {
    const h = focused();
    h.dispatch({ type: 'preview/set', id: 'mount' });
    h.clear();
    h.dispatch({ type: 'focus/pathTo', on: true });
    expect(h.state().pathPreview).toBeNull();
    expect(h.of('drawPath')).toEqual([
      {
        kind: 'drawPath',
        edgeIds: chainHighlight(HGB, route(HGB, 'mount')).edgeIds,
        mode: 'reset',
      },
    ]);
    expect(h.of('fade')).toHaveLength(1);
  });

  it('without a focus there is nothing to start from', () => {
    const h = createHarness(view, READY);
    const s = h.state();
    expect(h.dispatch({ type: 'focus/pathTo', on: true }).state).toBe(s);
  });
});
