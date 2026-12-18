/**
 * Route draw driver (motion/pathDraw.ts, phase2 spec §4.6 / §7.2): the
 * animation schedule recorded through an injected `animate` stub — so the
 * timing contract (i·150 ms stagger, 300 ms draw, 150 ms reset, jump under
 * reduced motion) is asserted without a frame loop. What part of a line a
 * progress draws is the lines' layer's (lines/scene.ts).
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MotionValue } from 'motion/react';
import {
  DRAW,
  clearDraws,
  drawProgress,
  resetDraw,
  runDraw,
  type DrawAnimate,
} from '../src/app/screens/graph/motion/pathDraw';
import { easings } from '../src/app/ui/motion';

interface Call {
  value: MotionValue<number>;
  to: number;
  delay: number;
  duration: number;
  ease: readonly number[];
  stop: ReturnType<typeof vi.fn>;
}

/** An `animate` stub that records every call and hands back a stoppable control. */
function recorder(): { animate: DrawAnimate; calls: Call[] } {
  const calls: Call[] = [];
  const animate: DrawAnimate = (value, to, options) => {
    const stop = vi.fn();
    calls.push({ value, to, ...options, stop });
    return { stop };
  };
  return { animate, calls };
}

afterEach(() => clearDraws());

describe('DRAW timing (spec §4.6, rule sheet "path draw")', () => {
  it('draws in 300 ms, staggers 150 ms, resets in 150 ms (exits faster than entries)', () => {
    expect(DRAW).toEqual({ ms: 300, staggerMs: 150, outMs: 150 });
    expect(DRAW.outMs).toBeLessThan(DRAW.ms);
  });
});

describe('drawProgress registry', () => {
  it('is lazy, starts at 0 and hands back the same MotionValue per edge id', () => {
    const a = drawProgress('pe_x__y');
    expect(a.get()).toBe(0);
    expect(drawProgress('pe_x__y')).toBe(a);
    expect(drawProgress('le_y__z')).not.toBe(a);
  });

  it('clearDraws stops what runs and forgets every value', () => {
    const { animate, calls } = recorder();
    const before = drawProgress('pe_x__y');
    runDraw(['pe_x__y'], { reduced: false, animate });
    clearDraws();
    expect(calls[0]?.stop).toHaveBeenCalledTimes(1);
    const after = drawProgress('pe_x__y');
    expect(after).not.toBe(before);
    expect(after.get()).toBe(0);
  });
});

describe('runDraw', () => {
  it('draws each edge to 1: the i-th after i·150 ms, over 300 ms, ease-out', () => {
    const { animate, calls } = recorder();
    runDraw(['pe_a__t', 'le_t__b', 'pe_b__u'], { reduced: false, animate });
    expect(calls).toHaveLength(3);
    calls.forEach((call, i) => {
      expect(call.to).toBe(1);
      expect(call.delay).toBeCloseTo((i * DRAW.staggerMs) / 1000);
      expect(call.duration).toBeCloseTo(DRAW.ms / 1000);
      expect(call.ease).toEqual(easings.easeOut);
    });
    expect(calls[0]?.value).toBe(drawProgress('pe_a__t'));
    expect(calls[1]?.value).toBe(drawProgress('le_t__b'));
    // `le_` starts 150 ms after `pe_` (spec §3.8 step beat: 0→300, 150→450).
    expect(calls[1]?.delay).toBeCloseTo(0.15);
  });

  it('reduced motion: no animation, the edge is simply drawn', () => {
    const { animate, calls } = recorder();
    runDraw(['pe_a__t', 'le_t__b'], { reduced: true, animate });
    expect(calls).toHaveLength(0);
    expect(drawProgress('pe_a__t').get()).toBe(1);
    expect(drawProgress('le_t__b').get()).toBe(1);
  });

  it('retargets instead of stacking: a second draw stops the first, same MotionValue', () => {
    const { animate, calls } = recorder();
    const value = drawProgress('pe_a__t');
    runDraw(['pe_a__t'], { reduced: false, animate });
    resetDraw(['pe_a__t'], { reduced: false, animate });
    runDraw(['pe_a__t'], { reduced: false, animate });
    expect(calls).toHaveLength(3);
    expect(calls[0]?.stop).toHaveBeenCalledTimes(1);
    expect(calls[1]?.stop).toHaveBeenCalledTimes(1);
    expect(calls[2]?.stop).not.toHaveBeenCalled();
    for (const call of calls) expect(call.value).toBe(value);
    expect(drawProgress('pe_a__t')).toBe(value);
  });

  it('the real motion animate retargets the registry value (no stub)', () => {
    const value = drawProgress('pe_real__t');
    runDraw(['pe_real__t'], { reduced: false });
    expect(value.isAnimating()).toBe(true);
    runDraw(['pe_real__t'], { reduced: true });
    expect(value.isAnimating()).toBe(false);
    expect(value.get()).toBe(1);
  });
});

describe('resetDraw', () => {
  it('un-draws every edge together to 0 in 150 ms, accelerating out', () => {
    const { animate, calls } = recorder();
    resetDraw(['pe_a__t', 'le_t__b'], { reduced: false, animate });
    expect(calls).toHaveLength(2);
    for (const call of calls) {
      expect(call.to).toBe(0);
      expect(call.delay).toBe(0);
      expect(call.duration).toBeCloseTo(DRAW.outMs / 1000);
      expect(call.ease).toEqual(easings.accel);
    }
  });

  it('reduced motion: the edge is gone at once', () => {
    const { animate, calls } = recorder();
    runDraw(['pe_a__t'], { reduced: true, animate });
    expect(drawProgress('pe_a__t').get()).toBe(1);
    resetDraw(['pe_a__t'], { reduced: true, animate });
    expect(calls).toHaveLength(0);
    expect(drawProgress('pe_a__t').get()).toBe(0);
  });
});
