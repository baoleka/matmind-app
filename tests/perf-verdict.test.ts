/**
 * The graph perf harness's verdicts (scripts/perf/verdict.mjs). The exit
 * code: the bundle size budgets (the load path and the fallback caps of the
 * owner decision of 2026-09-28, scripts/perf/budgets.mjs) get their own code
 * (2) when they are the only failures; anything else that fails still exits
 * 1, which keeps a runtime regression visible in `npm run graph:perf`'s exit
 * status. Then S4's INP, which fails when no number was recorded, and the
 * baseline gate for S3 / S5 / S6 (Phase 5 spec §2.6, SPEC §13).
 */
import { describe, expect, it } from 'vitest';
import {
  BASELINE_GATED,
  EXIT_BUNDLE_BUDGET_ONLY,
  EXIT_FAIL,
  EXIT_OK,
  baselineStatus,
  exitCodeFor,
  inpPasses,
  nextBaseline,
  regressionChecks,
  type Baseline,
  type ScenarioStats,
  type VerdictCheck,
} from '../scripts/perf/verdict.mjs';

const pass: VerdictCheck = { ok: true };
const runtimeFail: VerdictCheck = { ok: false };
const budgetPass: VerdictCheck = { ok: true, bundleBudget: true };
const budgetFail: VerdictCheck = { ok: false, bundleBudget: true };

describe('graph perf exit code (scripts/perf/verdict.mjs)', () => {
  it('uses three distinct codes, all non-zero on failure (spec §2.6)', () => {
    expect([EXIT_OK, EXIT_FAIL, EXIT_BUNDLE_BUDGET_ONLY]).toEqual([0, 1, 2]);
  });

  it('exits 0 only when every check passed', () => {
    expect(exitCodeFor([])).toBe(EXIT_OK);
    expect(exitCodeFor([pass, budgetPass, pass])).toBe(EXIT_OK);
  });

  it('exits 2 when a bundle size budget is the only failed check', () => {
    expect(exitCodeFor([pass, budgetFail, pass])).toBe(EXIT_BUNDLE_BUDGET_ONLY);
    expect(exitCodeFor([budgetFail])).toBe(EXIT_BUNDLE_BUDGET_ONLY);
  });

  it('exits 1 when a runtime check fails, whatever the budget says', () => {
    expect(exitCodeFor([runtimeFail, budgetFail])).toBe(EXIT_FAIL);
    expect(exitCodeFor([budgetFail, runtimeFail])).toBe(EXIT_FAIL);
    expect(exitCodeFor([runtimeFail, budgetPass])).toBe(EXIT_FAIL);
    // bundleBudget: false is the same as leaving it out.
    expect(exitCodeFor([{ ok: false, bundleBudget: false }, budgetFail])).toBe(EXIT_FAIL);
  });

  it('never lets a failure exit 0', () => {
    const checks: VerdictCheck[][] = [[runtimeFail], [budgetFail], [runtimeFail, budgetFail]];
    for (const set of checks) expect(exitCodeFor(set)).not.toBe(EXIT_OK);
  });
});

// ─── S4 INP: a missing measurement is a failure ─────────────────────────────

describe('tap-to-sheet INP verdict (plan §7, SPEC §13)', () => {
  it('passes only a recorded number under the budget', () => {
    expect(inpPasses(176, 200)).toBe(true);
    expect(inpPasses(200, 200)).toBe(false);
    expect(inpPasses(240, 200)).toBe(false);
  });

  it('fails when no Event Timing entry was recorded (never a vacuous pass)', () => {
    expect(inpPasses(null, 200)).toBe(false);
    expect(inpPasses(Number.NaN, 200)).toBe(false);
  });
});

// ─── S3 / S5 / S6: the baseline regression gate ──────────────────────────────

const VSYNC = 1000 / 60;
const stats = (over: Partial<ScenarioStats> = {}): ScenarioStats => ({
  frames: 100,
  medianMs: VSYNC,
  p95Ms: 3 * VSYNC,
  dropRatio: 0.06,
  inpMs: null,
  ...over,
});
const baselineOf = (over: Partial<Baseline> = {}): Baseline => ({
  gitSha: 'abc1234',
  date: '2026-09-28T00:00:00.000Z',
  chromiumRev: 1243,
  throttle: 4,
  scenarios: { S3: stats(), S5: stats(), S6: stats() },
  ...over,
});
const allOk = (checks: Array<{ ok: boolean }>): boolean => checks.every((c) => c.ok);

describe('baseline regression gate (scripts/perf/verdict.mjs)', () => {
  it('gates exactly the three scenarios without an absolute budget', () => {
    expect(BASELINE_GATED).toEqual(['S3', 'S5', 'S6']);
  });

  it('a baseline gates only the chromium and throttle it was measured on, and not on a re-baseline', () => {
    const run = { chromiumRev: 1243, throttle: 4 };
    expect(baselineStatus(null, run).usable).toBe(false);
    expect(baselineStatus(baselineOf(), run)).toEqual({ usable: true, reason: 'gated' });
    expect(baselineStatus(baselineOf(), { ...run, rebaseline: true }).usable).toBe(false);
    expect(baselineStatus(baselineOf({ chromiumRev: 1200 }), run).usable).toBe(false);
    expect(baselineStatus(baselineOf({ throttle: 6 }), run).usable).toBe(false);
  });

  it('an identical run passes every check, INP included when both runs have one', () => {
    const base = stats({ inpMs: 32 });
    const checks = regressionChecks('S6', base, base, VSYNC);
    expect(checks).toHaveLength(4);
    expect(allOk(checks)).toBe(true);
    // A scenario driven through the store has no INP: three checks.
    expect(regressionChecks('S3', stats(), stats(), VSYNC)).toHaveLength(3);
  });

  it('the median may not grow by one vsync', () => {
    const checks = regressionChecks('S3', stats({ medianMs: 2 * VSYNC }), stats(), VSYNC);
    expect(checks.find((c) => c.text.includes('median'))?.ok).toBe(false);
    // Raw jitter below half a vsync is the same vsync count.
    expect(allOk(regressionChecks('S3', stats({ medianMs: VSYNC + 0.2 }), stats(), VSYNC))).toBe(
      true,
    );
  });

  it('p95 may grow to 1.5 × its vsync count (at least one vsync), not further', () => {
    const p95 = (ms: number, base: number): boolean =>
      regressionChecks('S3', stats({ p95Ms: ms }), stats({ p95Ms: base }), VSYNC).find((c) =>
        c.text.includes('p95'),
      )?.ok ?? false;
    expect(p95(5 * VSYNC, 3 * VSYNC)).toBe(true); // ceil(4.5) = 5
    expect(p95(6 * VSYNC, 3 * VSYNC)).toBe(false);
    expect(p95(2 * VSYNC, VSYNC)).toBe(true); // + 1 vsync floor
    expect(p95(3 * VSYNC, VSYNC)).toBe(false);
    expect(p95(9 * VSYNC, 6 * VSYNC)).toBe(true);
    expect(p95(10 * VSYNC, 6 * VSYNC)).toBe(false);
  });

  it('the drop ratio may grow by 5 points, or two frames on a short scenario', () => {
    const drop = (ratio: number, frames: number, base: number): boolean =>
      regressionChecks(
        'S5',
        stats({ dropRatio: ratio, frames }),
        stats({ dropRatio: base }),
        VSYNC,
      ).find((c) => c.text.includes('2× vsync'))?.ok ?? false;
    expect(drop(0.11, 300, 0.06)).toBe(true);
    expect(drop(0.12, 300, 0.06)).toBe(false);
    // 22 frames: two frames = 9.1 points.
    expect(drop(4 / 22, 22, 2 / 22)).toBe(true);
    expect(drop(5 / 22, 22, 2 / 22)).toBe(false);
  });

  it('INP may grow to 1.5 × the baseline or by 50 ms, whichever is larger', () => {
    const inp = (ms: number, base: number): boolean =>
      regressionChecks('S6', stats({ inpMs: ms }), stats({ inpMs: base }), VSYNC).find((c) =>
        c.text.includes('INP'),
      )?.ok ?? false;
    expect(inp(82, 32)).toBe(true);
    expect(inp(83, 32)).toBe(false);
    expect(inp(300, 200)).toBe(true);
    expect(inp(301, 200)).toBe(false);
  });

  it('a scenario with no frames fails, on either side', () => {
    const empty = stats({ frames: 0, medianMs: null, p95Ms: null, dropRatio: null });
    expect(allOk(regressionChecks('S5', empty, stats(), VSYNC))).toBe(false);
    expect(allOk(regressionChecks('S5', stats(), empty, VSYNC))).toBe(false);
  });

  it('the baseline is sticky: set by a passing run when absent or unusable, never by a failing one', () => {
    const previous = baselineOf();
    const run = baselineOf({ gitSha: 'def5678' });
    expect(nextBaseline({ previous: null, usable: false, runOk: true, run })).toBe(run);
    expect(nextBaseline({ previous: null, usable: false, runOk: false, run })).toBeNull();
    expect(nextBaseline({ previous, usable: true, runOk: true, run })).toBe(previous);
    expect(nextBaseline({ previous, usable: true, runOk: false, run })).toBe(previous);
    // Another chromium, or a re-baseline: the passing run takes over.
    expect(nextBaseline({ previous, usable: false, runOk: true, run })).toBe(run);
    expect(nextBaseline({ previous, usable: false, runOk: false, run })).toBe(previous);
  });
});
