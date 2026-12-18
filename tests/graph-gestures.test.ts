/**
 * Tap classifier (Phase 1 spec G2): node tap emitted immediately; a second
 * click on the same id, or in the same place, within 300 ms → `doubleTap` with
 * the second tap swallowed; a different id elsewhere → two taps; pane tap
 * delayed 250 ms; pane double-tap; injected clock. And the camera hand-over (C1) GraphCanvas binds
 * React Flow's move events to: a real pan cancels the camera once, its end
 * re-bases it and reports `camera/settled` (D4).
 */
import { describe, expect, it } from 'vitest';
import {
  TAP,
  createGestureHandoff,
  createTapClassifier,
  type TapClock,
  type TapOutput,
} from '../src/app/screens/graph/gestures';
import type { GraphAction } from '../src/app/screens/graph/graphStore';

interface Harness {
  clock: TapClock;
  out: TapOutput[];
  advance(ms: number): void;
  pending(): number;
}

function harness(): Harness {
  let now = 0;
  let seq = 0;
  const timers = new Map<number, { at: number; fn: () => void }>();
  return {
    out: [],
    clock: {
      now: () => now,
      setTimeout: (fn, ms) => {
        seq += 1;
        timers.set(seq, { at: now + ms, fn });
        return seq;
      },
      clearTimeout: (id) => {
        timers.delete(id);
      },
    },
    advance(ms) {
      const target = now + ms;
      for (;;) {
        let next: [number, { at: number; fn: () => void }] | null = null;
        for (const entry of timers) {
          if (entry[1].at <= target && (next === null || entry[1].at < next[1].at)) next = entry;
        }
        if (next === null) break;
        timers.delete(next[0]);
        now = next[1].at;
        next[1].fn();
      }
      now = target;
    },
    pending: () => timers.size,
  };
}

function setup(): Harness & { tap: ReturnType<typeof createTapClassifier> } {
  const h = harness();
  const tap = createTapClassifier(TAP, h.clock, (o) => h.out.push(o));
  return { ...h, tap };
}

/** Two places on the screen, further apart than a finger is wide. */
const HERE = { x: 120, y: 300 };
const THERE = { x: 240, y: 420 };

describe('createTapClassifier', () => {
  it('exports the spec timings', () => {
    expect(TAP).toEqual({ doubleTapMs: 300, paneDelayMs: 250, samePlacePx: 24 });
  });

  it('a node tap is emitted immediately', () => {
    const h = setup();
    h.tap.tap({ kind: 'node', id: 'a', ...HERE });
    expect(h.out).toEqual([{ type: 'node/tap', id: 'a' }]);
    expect(h.pending()).toBe(0);
  });

  it('a second tap on the same id within 300 ms → doubleTap, second tap swallowed', () => {
    const h = setup();
    h.tap.tap({ kind: 'node', id: 'a', ...HERE });
    h.advance(299);
    h.tap.tap({ kind: 'node', id: 'a', ...HERE });
    expect(h.out).toEqual([
      { type: 'node/tap', id: 'a' },
      { type: 'node/doubleTap', id: 'a' },
    ]);
    // A third tap right after is a fresh single tap (the memory was consumed).
    h.advance(10);
    h.tap.tap({ kind: 'node', id: 'a', ...HERE });
    expect(h.out[2]).toEqual({ type: 'node/tap', id: 'a' });
  });

  it('at 300 ms or later it is two taps', () => {
    const h = setup();
    h.tap.tap({ kind: 'node', id: 'a', ...HERE });
    h.advance(300);
    h.tap.tap({ kind: 'node', id: 'a', ...HERE });
    expect(h.out.map((o) => o.type)).toEqual(['node/tap', 'node/tap']);
  });

  it('two different ids inside the window are two taps', () => {
    const h = setup();
    h.tap.tap({ kind: 'node', id: 'a', ...HERE });
    h.advance(50);
    h.tap.tap({ kind: 'node', id: 'b', ...THERE });
    expect(h.out).toEqual([
      { type: 'node/tap', id: 'a' },
      { type: 'node/tap', id: 'b' },
    ]);
  });

  it('a pane tap is delayed by 250 ms', () => {
    const h = setup();
    h.tap.tap({ kind: 'pane', ...THERE });
    expect(h.out).toEqual([]);
    h.advance(249);
    expect(h.out).toEqual([]);
    h.advance(1);
    expect(h.out).toEqual([{ type: 'pane/tap' }]);
    expect(h.pending()).toBe(0);
  });

  it('a second pane tap inside the window → pane/doubleTap now, no single tap later', () => {
    const h = setup();
    h.tap.tap({ kind: 'pane', ...THERE });
    h.advance(120);
    h.tap.tap({ kind: 'pane', ...THERE });
    expect(h.out).toEqual([{ type: 'pane/doubleTap' }]);
    h.advance(500);
    expect(h.out).toEqual([{ type: 'pane/doubleTap' }]);
  });

  it('a node tap cancels a pending pane tap', () => {
    const h = setup();
    h.tap.tap({ kind: 'pane', ...THERE });
    h.advance(100);
    h.tap.tap({ kind: 'node', id: 'a', ...HERE });
    h.advance(500);
    expect(h.out).toEqual([{ type: 'node/tap', id: 'a' }]);
  });

  it('the first tap moves the map: a second one in its place is its double, whatever is there now', () => {
    const under = [{ kind: 'pane' }, { kind: 'node', id: 'b' }] as const;
    for (const what of under) {
      const h = setup();
      h.tap.tap({ kind: 'node', id: 'a', ...HERE });
      h.advance(90);
      h.tap.tap({ ...what, x: HERE.x + 14, y: HERE.y - 12 });
      h.advance(500);
      expect(h.out, what.kind).toEqual([
        { type: 'node/tap', id: 'a' },
        { type: 'node/doubleTap', id: 'a' },
      ]);
    }
    // Too late, it is a tap of its own.
    const h = setup();
    h.tap.tap({ kind: 'node', id: 'a', ...HERE });
    h.advance(300);
    h.tap.tap({ kind: 'node', id: 'b', ...HERE });
    expect(h.out.map((o) => o.type)).toEqual(['node/tap', 'node/tap']);
  });

  it('a pane tap resets the node double-tap memory', () => {
    const h = setup();
    h.tap.tap({ kind: 'node', id: 'a', ...HERE });
    h.advance(50);
    h.tap.tap({ kind: 'pane', ...THERE });
    h.advance(50);
    h.tap.tap({ kind: 'node', id: 'a', ...HERE });
    expect(h.out.map((o) => o.type)).toEqual(['node/tap', 'node/tap']);
  });

  it('dispose cancels a pending pane tap', () => {
    const h = setup();
    h.tap.tap({ kind: 'pane', ...THERE });
    h.tap.dispose();
    expect(h.pending()).toBe(0);
    h.advance(1000);
    expect(h.out).toEqual([]);
  });
});

// GraphCanvas binds React Flow's onMoveStart / onMove / onMoveEnd to this (C1, D4).
describe('the camera hand-over: a finger pan, and the camera/settled its end reports', () => {
  const A = { x: 0, y: 0, zoom: 1 };
  const B = { x: 30, y: -12, zoom: 1 };
  /** A d3 source event (a finger); `null` is our own spring or fly. */
  const FINGER = { type: 'touchmove' };

  function rig(intent = 4) {
    const log: string[] = [];
    const actions: GraphAction[] = [];
    let current = intent;
    const handoff = createGestureHandoff({
      camera: () => ({
        cancel: () => log.push('cancel'),
        resync: (v) => log.push(`resync ${v.x},${v.y},${v.zoom}`),
      }),
      intent: () => current,
      dispatch: (a) => actions.push(a),
    });
    return { handoff, log, actions, bump: () => (current += 1) };
  }

  it('a pan: its first real move hands the camera over; its end re-bases it and settles the intent', () => {
    const r = rig();
    r.handoff.start(FINGER, A);
    r.handoff.move(FINGER, A); // not moved yet: a tap so far
    expect(r.log).toEqual([]);
    r.handoff.move(FINGER, B);
    r.handoff.move(FINGER, B);
    expect(r.log).toEqual(['cancel']); // once
    r.handoff.end(FINGER, B);
    expect(r.log).toEqual(['cancel', 'resync 30,-12,1']);
    // The glide the pan interrupted never settles by itself: a tour step's
    // pacing countdown waits on this.
    expect(r.actions).toEqual([{ type: 'camera/settled', intent: 4 }]);
  });

  it('a tap (start / end, never moved) and our own moves (null event) report nothing', () => {
    const tap = rig();
    tap.handoff.start(FINGER, A);
    tap.handoff.end(FINGER, A);
    const own = rig();
    own.handoff.start(null, A);
    own.handoff.move(null, B);
    own.handoff.end(null, B);
    for (const r of [tap, own]) {
      expect(r.log).toEqual([]);
      expect(r.actions).toEqual([]);
    }
  });

  it('a camera move started after the hand-over (a newer intent) is left to finish', () => {
    // A tap landing inside React Flow's setTimeout(0) started its own move:
    // jumping the camera now would stop it before its first frame.
    const r = rig();
    r.handoff.start(FINGER, A);
    r.handoff.move(FINGER, B);
    r.bump();
    r.handoff.end(FINGER, B);
    expect(r.log).toEqual(['cancel']);
    expect(r.actions).toEqual([]);
  });
});
