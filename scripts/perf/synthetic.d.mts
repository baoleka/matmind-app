/**
 * Types for `synthetic.mjs` (plain JS, run by node in graph-perf.mjs): the
 * rows are the real shared row shapes, which `tests/perf-synthetic.test.ts`
 * also checks at runtime against the zod row schemas.
 */
import type { PositionRow, SrsStateRow, TechniqueRow } from '../../src/shared/types';

/** The search term scenario S6 types: it matches 80 of the 260 technique names. */
export declare const PERF_SEARCH_TERM: string;

/** Fixed timestamp for created_at / updated_at and the default `now`. */
export declare const PERF_BASE_ISO: string;

export interface SyntheticGraphOptions {
  /** Position count (default 40). */
  positions?: number;
  /** The larger of the alternating per-position technique counts (default 7 → 7 / 6). */
  perPosition?: number;
  /** xorshift seed (default 1). */
  seed?: number;
  /** ISO instant the srs buckets are relative to (default PERF_BASE_ISO). */
  now?: string;
}

export interface SyntheticGraph {
  positions: PositionRow[];
  techniques: TechniqueRow[];
  srs_state: SrsStateRow[];
}

export declare function buildSyntheticGraph(opts?: SyntheticGraphOptions): SyntheticGraph;
