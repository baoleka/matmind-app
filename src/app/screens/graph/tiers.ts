/**
 * Semantic zoom tiers (Phase 1 spec §4.1, design plan §4.3) — pure math.
 *
 * A tier is keyed to the RENDERED position size (`zoom · 56 px`), not to the
 * zoom itself, so the thresholds read as "a station smaller than 44 px is on
 * the overview". Hysteresis (±4 px around each boundary) stops the tier flapping
 * while a pinch hovers on a threshold: `tierFor` needs the size to cross the
 * widened threshold before it leaves the previous tier; `tierAt` is the raw
 * boundary (no memory) for callers that have no previous tier.
 *
 * `Tier` is declared here (T2) and re-exported from graphStore.ts by T3 —
 * types only, no runtime coupling. `zoomForTier` lives here next to the
 * size table and is re-exported by motion/camera.ts (Phase 1 spec §6).
 */

export type Tier = 'map' | 'region' | 'detail';

export const TIER = {
  /**
   * Positions rendered below this size → map tier: the techniques' names would
   * be under 11 px. The widest strip still fits a 360 px screen just above it.
   */
  mapMaxPx: 44,
  /** Positions rendered up to this size → region tier; above → detail. */
  regionMaxPx: 90,
  /** Widening applied to both sides of a boundary before leaving a tier. */
  hysteresisPx: 4,
  /** Position node height at zoom 1 (the size the thresholds refer to). */
  positionPx: 56,
} as const;

/** Rendered position size the camera aims at per tier (Phase 1 spec §4.1). */
export const TIER_TARGET_PX: Readonly<Record<Tier, number>> = {
  map: 32,
  region: 64,
  detail: 100,
};

/** Upper size boundary of a tier (detail has none). */
function upperPx(tier: Tier): number {
  return tier === 'map' ? TIER.mapMaxPx : tier === 'region' ? TIER.regionMaxPx : Infinity;
}

function above(tier: Tier): Tier {
  return tier === 'map' ? 'region' : 'detail';
}

function below(tier: Tier): Tier {
  return tier === 'detail' ? 'region' : 'map';
}

/** Rendered position size at a zoom. */
export function positionPxAt(zoom: number): number {
  return zoom * TIER.positionPx;
}

/**
 * Tier at a zoom with NO hysteresis: `zoom < 0.786 → map`, `≤ 1.607 → region`,
 * else `detail` (44/56 and 90/56).
 */
export function tierAt(zoom: number): Tier {
  const px = positionPxAt(zoom);
  if (px < TIER.mapMaxPx) return 'map';
  if (px <= TIER.regionMaxPx) return 'region';
  return 'detail';
}

/**
 * Tier at a zoom given the previous tier, with hysteresis: leaving `map`
 * upward needs `56·zoom ≥ 48`, entering `map` needs `< 40`; likewise 94 / 86
 * around the region/detail boundary. A jump across two boundaries in one
 * frame is allowed (each widened threshold is checked in turn).
 */
export function tierFor(zoom: number, prev: Tier): Tier {
  const px = positionPxAt(zoom);
  const h = TIER.hysteresisPx;
  let tier: Tier = prev;
  while (tier !== 'detail' && px >= upperPx(tier) + h) tier = above(tier);
  while (tier !== 'map' && px < upperPx(below(tier)) - h) tier = below(tier);
  return tier;
}

/**
 * How far out the overview is, in three steps: a line keeps about one width on
 * screen without being redrawn on every frame of a pinch (graph.css `--line`).
 */
export function farness(zoom: number): 0 | 1 | 2 {
  return zoom >= 0.6 ? 0 : zoom >= 0.4 ? 1 : 2;
}

/** Zoom that renders a position at the tier's target size: map 32/56, region 64/56, detail 100/56. */
export function zoomForTier(tier: Tier): number {
  return TIER_TARGET_PX[tier] / TIER.positionPx;
}
