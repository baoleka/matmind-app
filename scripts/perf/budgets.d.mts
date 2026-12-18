/** Types for `budgets.mjs` (plain JS, run by node in graph-perf.mjs). */

/** One KiB (1024 B). */
export declare const KIB: 1024;

/** The gated load path: `GraphScreen` + `xyflow`. */
export declare const LOAD_PATH_CHUNKS: readonly ['GraphScreen', 'xyflow'];

export type LoadPathChunk = (typeof LOAD_PATH_CHUNKS)[number];

/** The margin over the measured load path, in percent (3). */
export declare const BUDGET_MARGIN_PERCENT: number;

/** A budget is rounded up to a whole number of these (5 KiB). */
export declare const BUDGET_STEP_BYTES: number;

/** `ceil(bytes × 1.03 / 5120) × 5120`; throws on anything but a positive whole number. */
export declare function budgetFor(bytes: number): number;

export interface BudgetDecision {
  /** ISO date of the owner decision. */
  readonly date: string;
  /** Short sha of the production build the load path was measured on. */
  readonly sha: string;
  /** `GraphScreen` + `xyflow` at `sha`, in bytes. */
  readonly measuredBytes: number;
  /** The same measurement per chunk. */
  readonly chunks: Readonly<Record<LoadPathChunk, number>>;
}

export declare const DECISION: BudgetDecision;

/** `budgetFor(DECISION.measuredBytes)`. */
export declare const LOAD_PATH_BUDGET_BYTES: number;

/** The chunks off the load path: `dagre` and the layout worker. */
export type FallbackChunks = Readonly<{ dagre: number; 'skeleton.worker': number }>;

export interface FallbackDecision {
  /** ISO date of the owner decision. */
  readonly date: string;
  /** Short sha of the production build the two chunks were measured on. */
  readonly sha: string;
  /** Each chunk at `sha`, in bytes. */
  readonly chunks: FallbackChunks;
}

/** The fallback caps' decision (2026-09-29): the recorded measurement. */
export declare const FALLBACK_DECISION: FallbackDecision;

/** Each off-load-path chunk's cap, in bytes: `budgetFor(FALLBACK_DECISION.chunks[name])`. */
export declare const FALLBACK_CAPS: FallbackChunks;

export interface ReportedChunk {
  /** The chunk's name, as in `<chunk>-<hash>.js`. */
  readonly chunk: string;
  /** When the map fetches it. */
  readonly loads: string;
}

/** The lazy graph chunks: printed, never budgeted. */
export declare const REPORTED: ReadonlyArray<ReportedChunk>;
