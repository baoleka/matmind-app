/** Types for `verdict.mjs` (plain JS, run by node in graph-perf.mjs). */

/** Every evaluated check passed. */
export declare const EXIT_OK: 0;
/** A runtime budget, the dev-hook / dead-code / lazy-boundary check or the block's sha failed. */
export declare const EXIT_FAIL: 1;
/** Bundle size budgets (the load path, a fallback cap) are the only failed checks. */
export declare const EXIT_BUNDLE_BUDGET_ONLY: 2;

export interface VerdictCheck {
  ok: boolean;
  /** True on a bundle size budget (the load path or a fallback cap), and only on those. */
  bundleBudget?: boolean;
}

export declare function exitCodeFor(checks: ReadonlyArray<VerdictCheck>): 0 | 1 | 2;

/** S4's INP verdict: a number under the budget; a missing number fails. */
export declare function inpPasses(inpMs: number | null, budgetMs: number): boolean;

/** The scenarios gated against the baseline instead of an absolute budget. */
export declare const BASELINE_GATED: readonly string[];

export declare const BASELINE_TOLERANCE: {
  readonly medianVsyncs: number;
  readonly p95Factor: number;
  readonly dropRatioPoints: number;
  readonly dropFrames: number;
  readonly inpFactor: number;
  readonly inpSlackMs: number;
};

export interface ScenarioStats {
  frames: number;
  medianMs: number | null;
  p95Ms: number | null;
  dropRatio: number | null;
  inpMs: number | null;
}

export interface Baseline {
  gitSha: string;
  date: string;
  chromiumRev: number | null;
  throttle: number;
  scenarios: Record<string, ScenarioStats>;
}

export declare function baselineStatus(
  baseline: Pick<Baseline, 'chromiumRev' | 'throttle'> | null,
  run: { chromiumRev: number | null; throttle: number; rebaseline?: boolean },
): { usable: boolean; reason: string };

export declare function regressionChecks(
  id: string,
  current: ScenarioStats,
  base: ScenarioStats,
  vsyncMs: number,
): Array<{ ok: boolean; text: string }>;

export declare function nextBaseline(args: {
  previous: Baseline | null;
  usable: boolean;
  runOk: boolean;
  run: Baseline;
}): Baseline | null;
