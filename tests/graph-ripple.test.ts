/**
 * Grade ripple waves (Phase 2 spec §4.6, REQ-ripple-*): forward-only waves
 * (technique → its leads-to position → that position's A-game techniques →
 * …), each node once, ≤ 4 hops; the flat schedule, empty under reduced motion.
 */
import { describe, expect, it } from 'vitest';
import { RIPPLE, rippleHops, rippleSchedule } from '../src/app/screens/graph/learn/ripple';
import { seedView } from './helpers/graphHarness';

const view = seedView();

describe('RIPPLE constants', () => {
  it('60 ms / hop, 260 ms ring, 4 hops (≤ 500 ms), batch 5 × 120 ms, cleanup 600 ms', () => {
    expect(RIPPLE).toEqual({
      hopMs: 60,
      ringMs: 260,
      maxHops: 4,
      batchCap: 5,
      batchStaggerMs: 120,
      cleanupMs: 600,
    });
    expect(RIPPLE.maxHops * RIPPLE.hopMs + RIPPLE.ringMs).toBe(500);
  });
});

describe('rippleHops', () => {
  it('entry_to_slx: forward waves through single_leg_x’s A-game techniques and their targets', () => {
    expect(rippleHops(view, 'entry_to_slx')).toEqual([
      ['entry_to_slx'],
      ['single_leg_x'],
      ['classic_sweep', 'deep_x_sweep', 'deep_x_back_take'], // priority 1 only (not s_sweep…)
      ['half_guard_top', 'side_control_top', 'back_control'],
      [
        'knee_slide',
        'mount_transition',
        'americana_to_gift_wrap',
        'rear_naked_choke',
        'bow_and_arrow',
      ],
    ]);
  });

  it('forward only: never back to the graded technique’s own position', () => {
    const waves = rippleHops(view, 'entry_to_slx').flat();
    expect(waves).not.toContain('half_guard_bottom');
  });

  it('maxHops bounds the waves; visited nodes are never repeated', () => {
    expect(rippleHops(view, 'entry_to_slx', 1)).toEqual([['entry_to_slx'], ['single_leg_x']]);
    const flat = rippleHops(view, 'side_control_top', 8).flat();
    expect(new Set(flat).size).toBe(flat.length);
  });

  it('a position starts with its A-game techniques; a dead end stops early', () => {
    expect(rippleHops(view, 'back_control')).toEqual([
      ['back_control'],
      ['rear_naked_choke', 'bow_and_arrow'],
    ]);
    expect(rippleHops(view, 'kimura')).toEqual([['kimura']]);
  });
});

describe('rippleSchedule', () => {
  it('flattens waves to { id, hop }', () => {
    expect(rippleSchedule([['a'], ['b', 'c']], false)).toEqual([
      { id: 'a', hop: 0 },
      { id: 'b', hop: 1 },
      { id: 'c', hop: 1 },
    ]);
  });

  it('reduced motion schedules nothing', () => {
    expect(rippleSchedule(rippleHops(view, 'entry_to_slx'), true)).toEqual([]);
  });
});
