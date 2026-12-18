/**
 * The graph bundle budget rule (scripts/perf/budgets.mjs, the owner decision of
 * 2026-09-28): the load path's budget is its measured size plus 3 %, rounded
 * up to a whole 5 KiB. tests/docs-contract.test.tsx pins the recorded decision
 * against SPEC §13 and the checklist; this file pins the rule itself.
 */
import { describe, expect, it } from 'vitest';
import {
  BUDGET_MARGIN_PERCENT,
  BUDGET_STEP_BYTES,
  FALLBACK_CAPS,
  FALLBACK_DECISION,
  KIB,
  budgetFor,
} from '../scripts/perf/budgets.mjs';

describe('budgetFor: measured + 3 %, rounded up to 5 KiB (scripts/perf/budgets.mjs)', () => {
  it('rounds the margin up to the next whole 5 KiB step', () => {
    expect(BUDGET_STEP_BYTES).toBe(5 * KIB);
    // 276 044 × 1.03 = 284 325.32 → 56 steps of 5120.
    expect(budgetFor(276_044)).toBe(56 * 5120);
    // One byte of load path can cross a step: 4970 × 1.03 = 5119.1, 4971 × 1.03 = 5120.13.
    expect(budgetFor(4970)).toBe(5120);
    expect(budgetFor(4971)).toBe(10_240);
    expect(budgetFor(1)).toBe(5120);
  });

  it('keeps a margin that lands exactly on a step on it (integer arithmetic)', () => {
    // 512 000 × 1.03 = 527 360 = 103 × 5120 exactly: no extra step from float error.
    expect(budgetFor(512_000)).toBe(527_360);
    expect(budgetFor(512_001)).toBe(527_360 + 5120);
  });

  it('rejects anything but a positive whole number of bytes', () => {
    for (const bad of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, 2 ** 53]) {
      expect(() => budgetFor(bad), String(bad)).toThrow(RangeError);
    }
  });
});

describe('the fallback caps follow the same rule (owner decision 2026-09-29, PR #7 review)', () => {
  it('each cap is budgetFor(its recorded measurement): 50 KiB for dagre and the layout worker', () => {
    const names = ['dagre', 'skeleton.worker'] as const;
    expect(Object.keys(FALLBACK_CAPS).sort()).toEqual([...names].sort());
    for (const name of names) {
      const measured = FALLBACK_DECISION.chunks[name];
      const cap = FALLBACK_CAPS[name];
      expect(cap, name).toBe(budgetFor(measured));
      expect(cap, name).toBe(50 * KIB);
      // Under the cap, with no more room than the margin plus one rounding step:
      // the old hand-picked 60 / 64 KiB caps left 29–35 %.
      expect(measured, name).toBeLessThan(cap);
      expect((cap - BUDGET_STEP_BYTES) * 100, name).toBeLessThan(
        measured * (100 + BUDGET_MARGIN_PERCENT),
      );
    }
  });
});
