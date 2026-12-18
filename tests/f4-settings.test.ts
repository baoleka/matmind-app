/**
 * F4 tests: Settings stats aggregation (injected status classifier — F1 owns
 * the real srsStatus), formatBytes, and the persisted AI toggle store.
 * Phase 4 (P4-T1): the text-size and haptics preference stores (pure parts).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { computeSrsStats, formatBytes } from '../src/app/screens/settings/settingsLogic';
import type { StatusClassifier } from '../src/app/screens/settings/settingsLogic';
import {
  AI_ENABLED_KEY,
  getAiEnabled,
  setAiEnabled,
  subscribeAiEnabled,
} from '../src/app/screens/settings/settingsStore';
import {
  getHapticsEnabled,
  HAPTICS_KEY,
  hapticsSupported,
  setHapticsEnabled,
} from '../src/app/screens/settings/hapticsStore';
import {
  parseTextSize,
  TEXT_SCALE,
  TEXT_SIZE_KEY,
  TEXT_SIZE_OPTIONS,
} from '../src/app/screens/settings/textSizeStore';
import type { PositionRow, ReviewLogRow, SrsStateRow, TechniqueRow } from '../src/shared/types';

const T0 = '2026-07-01T10:00:00.000Z';
const NOW = '2026-07-08T12:00:00.000Z';

function position(id: string, over: Partial<PositionRow> = {}): PositionRow {
  return {
    id,
    name: id,
    kind: 'position',
    type: null,
    notes_md: '',
    sort_order: 0,
    created_at: T0,
    updated_at: T0,
    deleted_at: null,
    ...over,
  };
}

function technique(id: string, positionId: string, over: Partial<TechniqueRow> = {}): TechniqueRow {
  return {
    id,
    position_id: positionId,
    name: id,
    type: null,
    leads_to: null,
    trigger: null,
    priority: null,
    cue: null,
    gi_only: 0,
    in_gameplan: 1,
    notes_md: '',
    sort_order: 0,
    created_at: T0,
    updated_at: T0,
    deleted_at: null,
    ...over,
  };
}

function srs(techniqueId: string, over: Partial<SrsStateRow> = {}): SrsStateRow {
  return {
    technique_id: techniqueId,
    ease_factor: 2.5,
    interval_days: 0,
    repetitions: 0,
    next_review: T0,
    last_review: null,
    seed_ease_factor: 2.5,
    seed_interval_days: 0,
    seed_repetitions: 0,
    seed_next_review: null,
    seed_last_review: null,
    updated_at: T0,
    ...over,
  };
}

function review(id: string, techniqueId: string, quality: number): ReviewLogRow {
  return {
    id,
    technique_id: techniqueId,
    quality,
    advances: 1,
    recalled_text: null,
    ai_suggested_quality: null,
    reviewed_at: T0,
  };
}

/** Deterministic classifier so these tests do not depend on F1's srs.ts. */
const fakeStatus: StatusClassifier = (state) => {
  if (state === undefined || state.repetitions === 0) return 'new';
  if (state.interval_days > 21) return 'mastered';
  return 'learning';
};

describe('computeSrsStats', () => {
  it('aggregates totals, byStatus, avg ease/quality, and hardest 5', () => {
    const positions = [position('p')];
    const techniques = [
      technique('a', 'p'),
      technique('b', 'p'),
      technique('c', 'p'),
      technique('d', 'p'),
      technique('e', 'p'),
      technique('f', 'p'),
    ];
    const srsStates = [
      srs('a', { ease_factor: 1.3, repetitions: 3, interval_days: 30, last_review: T0 }),
      srs('b', { ease_factor: 1.6, repetitions: 2, interval_days: 5, last_review: T0 }),
      srs('c', { ease_factor: 2.9, repetitions: 1, interval_days: 3, last_review: T0 }),
      srs('d', { ease_factor: 2.0, repetitions: 0 }),
      srs('e', { ease_factor: 1.4, repetitions: 4, interval_days: 40, last_review: T0 }),
      // f: no srs row at all -> default ease 2.5, status new
    ];
    const reviews = [review('r1', 'a', 5), review('r2', 'b', 2)];

    const stats = computeSrsStats(positions, techniques, srsStates, reviews, NOW, fakeStatus);

    expect(stats.totalCards).toBe(6);
    expect(stats.reviewedAtLeastOnce).toBe(4);
    expect(stats.totalReviews).toBe(2);
    expect(stats.avgQuality).toBeCloseTo(3.5);
    expect(stats.avgEase).toBeCloseTo((1.3 + 1.6 + 2.9 + 2.0 + 1.4 + 2.5) / 6);
    expect(stats.byStatus).toEqual({ new: 2, due: 0, mastered: 2, reviewing: 0, learning: 2 });
    expect(stats.hardest.map((h) => h.techniqueId)).toEqual(['a', 'e', 'b', 'd', 'f']);
    expect(stats.hardest[4]?.ease).toBe(2.5); // missing row = default ease
  });

  it('excludes tombstoned techniques, deleted positions, and their reviews', () => {
    const positions = [position('p'), position('gone', { deleted_at: NOW })];
    const techniques = [
      technique('a', 'p'),
      technique('dead', 'p', { deleted_at: NOW }),
      technique('orphaned', 'gone'),
    ];
    const reviews = [review('r1', 'a', 4), review('r2', 'dead', 1), review('r3', 'orphaned', 0)];

    const stats = computeSrsStats(positions, techniques, [], reviews, NOW, fakeStatus);
    expect(stats.totalCards).toBe(1);
    expect(stats.totalReviews).toBe(1);
    expect(stats.avgQuality).toBe(4);
    expect(stats.hardest).toHaveLength(1);
  });

  it('handles the empty database', () => {
    const stats = computeSrsStats([], [], [], [], NOW, fakeStatus);
    expect(stats.totalCards).toBe(0);
    expect(stats.avgEase).toBeNull();
    expect(stats.avgQuality).toBeNull();
    expect(stats.hardest).toEqual([]);
  });
});

describe('formatBytes', () => {
  it('scales units', () => {
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(2048)).toBe('2.0 KB');
    expect(formatBytes(5 * 1024 * 1024)).toBe('5.0 MB');
    expect(formatBytes(3 * 1024 * 1024 * 1024)).toBe('3.00 GB');
  });
});

describe('settingsStore (AI toggle)', () => {
  const store = new Map<string, string>();

  beforeEach(() => {
    store.clear();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('defaults ON, persists OFF/ON round trips', () => {
    expect(getAiEnabled()).toBe(true);
    setAiEnabled(false);
    expect(store.get(AI_ENABLED_KEY)).toBe('0');
    expect(getAiEnabled()).toBe(false);
    setAiEnabled(true);
    expect(getAiEnabled()).toBe(true);
  });

  it('notifies subscribers on change and supports unsubscribe', () => {
    let calls = 0;
    const unsub = subscribeAiEnabled(() => {
      calls += 1;
    });
    setAiEnabled(false);
    expect(calls).toBe(1);
    unsub();
    setAiEnabled(true);
    expect(calls).toBe(1);
  });

  it('survives a missing localStorage (private mode)', () => {
    vi.stubGlobal('localStorage', undefined);
    expect(getAiEnabled()).toBe(true);
    expect(() => setAiEnabled(false)).not.toThrow();
  });
});

describe('text size (P4-T1, phase4 spec §2.2)', () => {
  it('parseTextSize: md unless exactly sm / lg / xl', () => {
    expect(parseTextSize(null)).toBe('md');
    expect(parseTextSize('md')).toBe('md');
    expect(parseTextSize('sm')).toBe('sm');
    expect(parseTextSize('lg')).toBe('lg');
    expect(parseTextSize('xl')).toBe('xl');
    for (const garbage of ['', 'XL', ' lg', 'large', '1.25', 'undefined']) {
      expect(parseTextSize(garbage), garbage).toBe('md');
    }
  });

  it('S / M / L / XL, smallest first, with the tokens.css scale for each', () => {
    expect(TEXT_SIZE_KEY).toBe('matmind.text-size');
    expect(TEXT_SIZE_OPTIONS.map((o) => [o.value, o.label])).toEqual([
      ['sm', 'S'],
      ['md', 'M'],
      ['lg', 'L'],
      ['xl', 'XL'],
    ]);
    expect(TEXT_SCALE).toEqual({ sm: 0.9, md: 1, lg: 1.125, xl: 1.25 });
  });
});

describe('haptics preference (P4-T1, phase4 spec S-3 / S-4)', () => {
  const store = new Map<string, string>();

  beforeEach(() => {
    store.clear();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('defaults ON; only an explicit "0" disables', () => {
    expect(HAPTICS_KEY).toBe('matmind.haptics');
    expect(getHapticsEnabled()).toBe(true);
    for (const raw of ['1', 'true', 'false', '', 'off']) {
      store.set(HAPTICS_KEY, raw);
      expect(getHapticsEnabled(), raw).toBe(true);
    }
    store.set(HAPTICS_KEY, '0');
    expect(getHapticsEnabled()).toBe(false);
    setHapticsEnabled(true);
    expect(store.get(HAPTICS_KEY)).toBe('1');
    expect(getHapticsEnabled()).toBe(true);
  });

  it('hapticsSupported is a feature test: false without navigator.vibrate (Firefox ≥ 129, iOS)', () => {
    vi.stubGlobal('navigator', {});
    expect(hapticsSupported()).toBe(false);
    vi.stubGlobal('navigator', { vibrate: 'no' });
    expect(hapticsSupported()).toBe(false);
    vi.stubGlobal('navigator', { vibrate: () => true });
    expect(hapticsSupported()).toBe(true);
    vi.stubGlobal('navigator', undefined);
    expect(hapticsSupported()).toBe(false);
  });
});
