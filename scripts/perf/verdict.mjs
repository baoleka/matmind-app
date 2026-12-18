/**
 * The graph perf harness's verdicts, kept out of graph-perf.mjs so a unit test
 * can pin them (tests/perf-verdict.test.ts): the exit code (Phase 5 spec §2.6:
 * "non-zero exit on any breached budget"), S4's INP verdict and the baseline
 * regression gate for S3 / S5 / S6 (both below the exit code).
 *
 * Two non-zero codes, so a bundle size budget cannot mask anything else. The
 * split came from Phase 2 to Phase 5, when plan §7's 260 kB graph-chunk budget
 * was breached on every run while the owner decided: with a single code,
 * `npm run graph:perf` exited 1 every time, so its exit status could not show
 * a new runtime regression. The owner decision of 2026-09-28 ("cut code +
 * honest budget", SPEC §13 Bundle) cut the code and re-based the budget on the
 * load path, `GraphScreen` + `xyflow`, with its own caps for the fallback
 * chunks (scripts/perf/budgets.mjs); the runs pass it. The code stays, so a
 * size breach still reads apart from a runtime regression.
 * - EXIT_OK (0): every check passed.
 * - EXIT_BUNDLE_BUDGET_ONLY (2): bundle size budgets (the load path, a
 *   fallback cap) are the ONLY failed checks. The run is still red, but every
 *   other gate passed.
 * - EXIT_FAIL (1): anything else failed, such as a frame or INP budget, the
 *   dev-hook, dead-code or lazy-boundary check or a stale bundle block. A
 *   thrown harness error also exits 1, because node exits 1 on an uncaught
 *   error.
 */

export const EXIT_OK = 0;
export const EXIT_FAIL = 1;
export const EXIT_BUNDLE_BUDGET_ONLY = 2;

/**
 * @param {ReadonlyArray<{ ok: boolean; bundleBudget?: boolean }>} checks
 *   every evaluated check; `bundleBudget: true` marks a bundle size budget
 *   (the load path or a fallback cap), and only those
 * @returns {0 | 1 | 2}
 */
export function exitCodeFor(checks) {
  const failed = checks.filter((check) => !check.ok);
  if (failed.length === 0) return EXIT_OK;
  return failed.every((check) => check.bundleBudget === true) ? EXIT_BUNDLE_BUDGET_ONLY : EXIT_FAIL;
}

// ─── Tap-to-sheet INP (plan §7) ──────────────────────────────────────────────

/**
 * S4's INP verdict. A missing number FAILS: the click that opens the sheet
 * runs for well over the observer's 16 ms threshold at 4× CPU throttle, so no
 * Event Timing entry means the measurement did not run (the observer missed
 * the click, or the click missed the disc), not that the tap was fast.
 *
 * @param {number | null} inpMs
 * @param {number} budgetMs
 * @returns {boolean}
 */
export function inpPasses(inpMs, budgetMs) {
  return inpMs !== null && Number.isFinite(inpMs) && inpMs < budgetMs;
}

// ─── Baseline regression gate (Phase 5 spec §2.6, SPEC §13) ──────────────────

/**
 * The scenarios with no absolute budget: reported on the first run, then
 * gated against the baseline in scripts/perf/last-run.json.
 */
export const BASELINE_GATED = ['S3', 'S5', 'S6'];

/**
 * How far a gated scenario may move past its baseline before the run fails.
 * Frame times are snapped to whole vsyncs, so the frame tolerances count
 * vsyncs, not milliseconds. S5 records about 20 frames and S6 about 50, so
 * one frame moves their drop ratio by 2–5 %: the drop allowance is the larger
 * of 5 points and two frames.
 */
export const BASELINE_TOLERANCE = {
  /** The median may not grow by a whole vsync. */
  medianVsyncs: 0,
  /** p95 may grow to 1.5 × the baseline's vsync count, and always by one vsync. */
  p95Factor: 1.5,
  /** The share of frames over 2 × vsync may grow by 5 points … */
  dropRatioPoints: 0.05,
  /** … or by two frames of this run, whichever is larger. */
  dropFrames: 2,
  /** INP, when both runs recorded one, may grow to 1.5 × the baseline or by 50 ms. */
  inpFactor: 1.5,
  inpSlackMs: 50,
};

/**
 * Whether `baseline` can gate this run. A baseline from another chromium
 * revision or throttle rate measures a different machine, so it only reports;
 * so does every baseline when a re-baseline was asked for.
 *
 * @param {{ chromiumRev: number | null; throttle: number } | null} baseline
 * @param {{ chromiumRev: number | null; throttle: number; rebaseline?: boolean }} run
 * @returns {{ usable: boolean; reason: string }}
 */
export function baselineStatus(baseline, run) {
  if (baseline === null) {
    return { usable: false, reason: 'no baseline yet: reported only' };
  }
  if (run.rebaseline === true) {
    return { usable: false, reason: 're-baseline asked for: reported only' };
  }
  if (baseline.chromiumRev !== run.chromiumRev) {
    return {
      usable: false,
      reason: `baseline from chromium ${baseline.chromiumRev}, this run on ${run.chromiumRev}: reported only`,
    };
  }
  if (baseline.throttle !== run.throttle) {
    return {
      usable: false,
      reason: `baseline at ${baseline.throttle}× CPU throttle, this run at ${run.throttle}×: reported only`,
    };
  }
  return { usable: true, reason: 'gated' };
}

const fmtMs = (ms) => (ms === null || ms === undefined ? '—' : `${ms.toFixed(1)} ms`);
const fmtPct = (r) => (r === null || r === undefined ? '—' : `${(r * 100).toFixed(1)} %`);

/**
 * One scenario against its baseline: median, p95 and drop ratio always, INP
 * when both runs recorded one (a scenario driven through the store has none).
 * A scenario that recorded no frames fails.
 *
 * @param {string} id
 * @param {ScenarioStats} current
 * @param {ScenarioStats} base
 * @param {number} vsyncMs
 * @returns {Array<{ ok: boolean; text: string }>}
 */
export function regressionChecks(id, current, base, vsyncMs) {
  const T = BASELINE_TOLERANCE;
  const vsyncs = (ms) => Math.round(ms / vsyncMs);
  const checks = [];
  if (current.frames === 0 || current.medianMs === null || current.p95Ms === null) {
    return [{ ok: false, text: `${id}: no frames recorded, nothing to compare with the baseline` }];
  }
  if (base.frames === 0 || base.medianMs === null || base.p95Ms === null) {
    return [{ ok: false, text: `${id}: the baseline recorded no frames (re-baseline)` }];
  }
  const medianMax = vsyncs(base.medianMs) + T.medianVsyncs;
  checks.push({
    ok: vsyncs(current.medianMs) <= medianMax,
    text: `${id}: median ${fmtMs(current.medianMs)} ≤ ${fmtMs(medianMax * vsyncMs)} (baseline ${fmtMs(base.medianMs)})`,
  });
  const p95Base = vsyncs(base.p95Ms);
  const p95Max = Math.max(p95Base + 1, Math.ceil(p95Base * T.p95Factor));
  checks.push({
    ok: vsyncs(current.p95Ms) <= p95Max,
    text: `${id}: p95 ${fmtMs(current.p95Ms)} ≤ ${fmtMs(p95Max * vsyncMs)} (baseline ${fmtMs(base.p95Ms)})`,
  });
  const dropMax = base.dropRatio + Math.max(T.dropRatioPoints, T.dropFrames / current.frames);
  checks.push({
    // The epsilon keeps a ratio that sits exactly on the allowance a pass.
    ok: current.dropRatio <= dropMax + 1e-9,
    text: `${id}: ${fmtPct(current.dropRatio)} of frames over 2× vsync ≤ ${fmtPct(dropMax)} (baseline ${fmtPct(base.dropRatio)})`,
  });
  if (current.inpMs !== null && base.inpMs !== null) {
    const inpMax = Math.max(base.inpMs * T.inpFactor, base.inpMs + T.inpSlackMs);
    checks.push({
      ok: current.inpMs <= inpMax,
      text: `${id}: INP ${fmtMs(current.inpMs)} ≤ ${fmtMs(inpMax)} (baseline ${fmtMs(base.inpMs)})`,
    });
  }
  return checks;
}

/**
 * The baseline the run leaves behind. It is sticky: a passing run replaces it
 * only when there was none, when it could not gate (another chromium or
 * throttle) or when a re-baseline was asked for, so a run never moves the bar
 * it was measured against and small regressions cannot creep in run by run.
 * A failing run (`runOk` false: any check but the bundle size budgets) never
 * becomes the baseline.
 *
 * @param {{
 *   previous: Baseline | null;
 *   usable: boolean;
 *   runOk: boolean;
 *   run: Baseline;
 * }} args
 * @returns {Baseline | null}
 */
export function nextBaseline({ previous, usable, runOk, run }) {
  if (!runOk) return previous;
  if (previous === null || !usable) return run;
  return previous;
}

/**
 * @typedef {{
 *   frames: number;
 *   medianMs: number | null;
 *   p95Ms: number | null;
 *   dropRatio: number | null;
 *   inpMs: number | null;
 * }} ScenarioStats
 * @typedef {{
 *   gitSha: string;
 *   date: string;
 *   chromiumRev: number | null;
 *   throttle: number;
 *   scenarios: Record<string, ScenarioStats>;
 * }} Baseline
 */
