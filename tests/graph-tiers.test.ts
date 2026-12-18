/**
 * Semantic zoom tiers (Phase 1 spec §4.1): raw boundaries 0.786 / 1.607,
 * hysteresis in both directions (no flap at 44 ± 4 / 90 ± 4 px), the overview's
 * three steps of line width and the per-tier camera zoom.
 */
import { describe, expect, it } from 'vitest';
import { STRIP_LEGIBLE_ZOOM } from '../src/app/screens/graph/motion/camera';
import {
  TIER,
  TIER_TARGET_PX,
  farness,
  positionPxAt,
  tierAt,
  tierFor,
  zoomForTier,
  type Tier,
} from '../src/app/screens/graph/tiers';

const px = (n: number): number => n / TIER.positionPx; // zoom rendering a position at n px

describe('tierAt (no hysteresis)', () => {
  it('map below 44 px, region up to 90 px, detail above', () => {
    expect(tierAt(0.785)).toBe('map');
    expect(tierAt(0.786)).toBe('region');
    expect(tierAt(1.607)).toBe('region');
    expect(tierAt(1.6072)).toBe('detail');
    expect(tierAt(px(43.99))).toBe('map');
    expect(tierAt(px(90.01))).toBe('detail');
  });
});

describe('tierFor (hysteresis ± 4 px)', () => {
  it('leaving map needs 48 px; entering map needs < 40 px', () => {
    expect(tierFor(px(47), 'map')).toBe('map');
    expect(tierFor(px(49), 'map')).toBe('region');
    expect(tierFor(px(41), 'region')).toBe('region');
    expect(tierFor(px(39), 'region')).toBe('map');
  });

  it('a strip is named wherever the camera shows one whole: the names appear at the zoom it stops at', () => {
    // The camera never goes below this to show an open strip (motion/camera.ts).
    expect(tierFor(STRIP_LEGIBLE_ZOOM, 'map')).toBe('region');
    expect(tierFor(STRIP_LEGIBLE_ZOOM, 'region')).toBe('region');
  });

  it('leaving region upward needs 94 px; entering region from detail needs < 86 px', () => {
    expect(tierFor(px(93), 'region')).toBe('region');
    expect(tierFor(px(95), 'region')).toBe('detail');
    expect(tierFor(px(87), 'detail')).toBe('detail');
    expect(tierFor(px(85), 'detail')).toBe('region');
  });

  it('crosses two boundaries in one frame when the zoom jumps', () => {
    expect(tierFor(2, 'map')).toBe('detail');
    expect(tierFor(0.5, 'detail')).toBe('map');
  });

  it('never flaps while the zoom dithers around a boundary', () => {
    const dither = [0.77, 0.8, 0.78, 0.81, 0.79, 0.83, 0.77];
    for (const start of ['map', 'region'] as const) {
      let tier: Tier = start;
      for (const zoom of dither) tier = tierFor(zoom, tier);
      expect(tier).toBe(start);
    }
    const dither90 = [1.58, 1.64, 1.6, 1.65, 1.59];
    for (const start of ['region', 'detail'] as const) {
      let tier: Tier = start;
      for (const zoom of dither90) tier = tierFor(zoom, tier);
      expect(tier).toBe(start);
    }
  });

  it('agrees with tierAt away from the boundaries', () => {
    for (const zoom of [0.3, 0.5, 1, 1.2, 2, 3]) {
      for (const prev of ['map', 'region', 'detail'] as const) {
        expect(tierFor(zoom, prev)).toBe(tierAt(zoom));
      }
    }
  });
});

describe('line width and per-tier zoom', () => {
  it('farness: three steps out, so a line keeps about one width on screen', () => {
    expect([1, 0.6].map(farness)).toEqual([0, 0]);
    expect([0.59, 0.4].map(farness)).toEqual([1, 1]);
    expect([0.39, 0.16].map(farness)).toEqual([2, 2]);
  });

  it('zoomForTier renders positions at 32 / 64 / 100 px and lands inside the tier', () => {
    expect(zoomForTier('map')).toBeCloseTo(32 / 56, 10);
    expect(zoomForTier('region')).toBeCloseTo(64 / 56, 10);
    expect(zoomForTier('detail')).toBeCloseTo(100 / 56, 10);
    for (const tier of ['map', 'region', 'detail'] as const) {
      expect(positionPxAt(zoomForTier(tier))).toBeCloseTo(TIER_TARGET_PX[tier], 10);
      expect(tierAt(zoomForTier(tier))).toBe(tier);
    }
  });
});
