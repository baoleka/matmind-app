/**
 * Visual encoding (Phase 1 spec §4.2): fill from the SM-2 interval (due keeps
 * its level), retrievability → opacity, ring width from ease, type → hue /
 * glyph with the `other` fallback, position aggregates and the ≤ 3 due-pulse
 * pick.
 */
import { describe, expect, it } from 'vitest';
import {
  DIM_ALPHA,
  duePulseIds,
  fillFromInterval,
  masteryLevel,
  nodeAlpha,
  positionAggregate,
  ringWidth,
  typeGlyph,
  typeHue,
} from '../src/app/screens/graph/encoding';
import type { GraphNodeInfo, NodeSrsInfo } from '../src/app/screens/graph/graphData';
import { SM2_MIN_EASE } from '../src/shared/constants';
import { retrievability } from '../src/shared/srs';
import type { SrsStatus } from '../src/shared/types';

const NOW = '2026-07-09T12:00:00.000Z';

function srs(status: SrsStatus, overrides: Partial<NodeSrsInfo> = {}): NodeSrsInfo {
  return {
    status,
    easeFactor: 2.5,
    intervalDays: 0,
    nextReview: null,
    dueToday: status === 'due' || status === 'new',
    lastReview: null,
    // srsStatus precedence: 'new' is exactly the reps-0 status.
    repetitions: status === 'new' ? 0 : 1,
    ...overrides,
  };
}

function node(id: string, kind: 'position' | 'option', srsInfo: NodeSrsInfo | null): GraphNodeInfo {
  return {
    id,
    name: id,
    kind,
    type: 'sweep',
    parent: kind === 'option' ? 'p' : null,
    children: [],
    siblings: [],
    trigger: null,
    priority: null,
    cue: null,
    giOnly: false,
    notes: '',
    srs: srsInfo,
    conceptNames: [],
    hasVideo: false,
  };
}

describe('fill = stability', () => {
  it('fillFromInterval: reps 0 → 0; < 7 → 1; < 22 → 2; else 3', () => {
    expect(fillFromInterval(0, 0)).toBe(0);
    expect(fillFromInterval(100, 0)).toBe(0);
    expect(fillFromInterval(0, 1)).toBe(1);
    expect(fillFromInterval(6, 1)).toBe(1);
    expect(fillFromInterval(7, 1)).toBe(2);
    expect(fillFromInterval(21, 3)).toBe(2);
    expect(fillFromInterval(22, 3)).toBe(3);
  });

  it('masteryLevel: null / new → 0; due keeps its interval level', () => {
    expect(masteryLevel(null)).toBe(0);
    expect(masteryLevel(srs('new', { intervalDays: 30 }))).toBe(0);
    expect(masteryLevel(srs('learning', { intervalDays: 3 }))).toBe(1);
    expect(masteryLevel(srs('reviewing', { intervalDays: 10 }))).toBe(2);
    expect(masteryLevel(srs('mastered', { intervalDays: 40 }))).toBe(3);
    expect(masteryLevel(srs('due', { intervalDays: 30 }))).toBe(3);
    expect(masteryLevel(srs('due', { intervalDays: 2 }))).toBe(1);
  });

  it('masteryLevel reads NodeSrsInfo.repetitions, not the status (Phase 2 spec §1.2)', () => {
    // A q < 3 grade resets reps to 0 while the interval stays 1 — the fill empties.
    expect(masteryLevel(srs('learning', { intervalDays: 1, repetitions: 0 }))).toBe(0);
    expect(masteryLevel(srs('mastered', { intervalDays: 40, repetitions: 0 }))).toBe(0);
    expect(masteryLevel(srs('mastered', { intervalDays: 40, repetitions: 6 }))).toBe(3);
  });
});

describe('opacity = retrievability', () => {
  const base = { repetitions: 3, interval_days: 10, last_review: '2026-07-04T12:00:00.000Z' };

  it('retrievability edge cases read fully fresh', () => {
    expect(retrievability(undefined, NOW)).toBe(1);
    expect(retrievability({ ...base, repetitions: 0 }, NOW)).toBe(1);
    expect(retrievability({ ...base, interval_days: 0 }, NOW)).toBe(1);
    expect(retrievability({ ...base, last_review: null }, NOW)).toBe(1);
    expect(retrievability({ ...base, last_review: NOW }, NOW)).toBe(1);
  });

  it('decays to 0.9 at the interval and clamps to 0..1', () => {
    expect(retrievability({ ...base, interval_days: 5 }, NOW)).toBeCloseTo(0.9, 10);
    expect(retrievability({ ...base, last_review: '2030-01-01T00:00:00.000Z' }, NOW)).toBe(1);
    const stale = retrievability({ ...base, interval_days: 1 }, '2036-01-01T00:00:00.000Z');
    expect(stale).toBeGreaterThanOrEqual(0);
    expect(stale).toBeLessThan(0.01);
  });

  it('nodeAlpha: dimmed 0.15, new 1 (it is empty: nothing to fade), else 0.45 + 0.55·r clamped', () => {
    expect(nodeAlpha(1, 3, true)).toBe(DIM_ALPHA);
    expect(nodeAlpha(1, 0, true)).toBe(DIM_ALPHA);
    expect(nodeAlpha(1, 0, false)).toBe(1);
    expect(nodeAlpha(0.2, 0, false)).toBe(1);
    expect(nodeAlpha(0, 1, false)).toBe(0.45);
    expect(nodeAlpha(-1, 1, false)).toBe(0.45);
    expect(nodeAlpha(0.5, 2, false)).toBeCloseTo(0.725, 10);
    expect(nodeAlpha(1, 3, false)).toBe(1);
    expect(nodeAlpha(2, 3, false)).toBe(1);
  });
});

describe('ring = ease, hue = type', () => {
  it('ringWidth clamps to 1..3 px', () => {
    expect(ringWidth(SM2_MIN_EASE)).toBe(1);
    expect(ringWidth(1.0)).toBe(1);
    expect(ringWidth(1.9)).toBeCloseTo(2, 10);
    expect(ringWidth(2.5)).toBe(3);
    expect(ringWidth(3.2)).toBe(3);
  });

  it('typeHue keeps known types and falls back to other', () => {
    expect(typeHue('sweep')).toBe('sweep');
    expect(typeHue('submission')).toBe('submission');
    expect(typeHue('guard')).toBe('guard');
    expect(typeHue('unknown-thing')).toBe('other');
    expect(typeHue('')).toBe('other');
    expect(typeHue('constructor')).toBe('other');
    expect(typeHue('__proto__')).toBe('other');
  });

  it('typeGlyph pairs every hue with a Lucide glyph', () => {
    expect(typeGlyph('sweep')).toBe('rotate-ccw');
    expect(typeGlyph('pass')).toBe('chevrons-right');
    expect(typeGlyph('submission')).toBe('lock');
    expect(typeGlyph('escape')).toBe('log-out');
    expect(typeGlyph('nope')).toBe('circle');
  });
});

describe('positionAggregate', () => {
  it('is zero for a childless position', () => {
    expect(positionAggregate([])).toEqual({ meanLevel: 0, dueCount: 0 });
  });

  it('averages child levels and counts due children', () => {
    const children = [
      srs('new'),
      srs('learning', { intervalDays: 3, dueToday: false }),
      srs('mastered', { intervalDays: 40, dueToday: false }),
      srs('due', { intervalDays: 10 }),
    ];
    expect(positionAggregate(children)).toEqual({ meanLevel: (0 + 1 + 3 + 2) / 4, dueCount: 2 });
  });
});

describe('duePulseIds', () => {
  const nodes = new Map<string, GraphNodeInfo>([
    ['p', node('p', 'position', null)],
    ['late', node('late', 'option', srs('due', { nextReview: '2026-07-01T00:00:00.000Z' }))],
    ['later', node('later', 'option', srs('due', { nextReview: '2026-07-05T00:00:00.000Z' }))],
    ['b_same', node('b_same', 'option', srs('due', { nextReview: '2026-07-05T00:00:00.000Z' }))],
    ['a_same', node('a_same', 'option', srs('due', { nextReview: '2026-07-05T00:00:00.000Z' }))],
    ['norow', node('norow', 'option', srs('new', { nextReview: null }))],
    ['fresh', node('fresh', 'option', srs('reviewing', { dueToday: false }))],
    ['nosrs', node('nosrs', 'option', null)],
  ]);

  it('picks the 3 most overdue techniques, tie-broken by id, missing timestamps last', () => {
    expect([...duePulseIds(nodes)]).toEqual(['late', 'a_same', 'b_same']);
    expect([...duePulseIds(nodes, 5)]).toEqual(['late', 'a_same', 'b_same', 'later', 'norow']);
  });

  it('respects max and ignores positions / not-due / srs-less nodes', () => {
    expect(duePulseIds(nodes, 0).size).toBe(0);
    expect(duePulseIds(nodes, 99).has('p')).toBe(false);
    expect(duePulseIds(nodes, 99).has('fresh')).toBe(false);
    expect(duePulseIds(nodes, 99).has('nosrs')).toBe(false);
    expect(duePulseIds(new Map()).size).toBe(0);
  });
});
