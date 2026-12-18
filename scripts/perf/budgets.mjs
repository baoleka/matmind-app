/**
 * The graph bundle budgets: the owner decision of 2026-09-28, "cut code +
 * honest budget" (SPEC §13 Bundle). Kept out of graph-perf.mjs so
 * tests/docs-contract.test.tsx pins SPEC §13 and docs/graph-v2-checklist.md
 * against the same numbers the harness gates.
 *
 * The rule. Plan §7's "graph chunk ≤ 260 kB" (and the Phase 5 spec's OQ4 set,
 * `xyflow` + `dagre` + `GraphScreen`) is superseded:
 * - the LOAD PATH is gated: the chunks the map needs before it can draw,
 *   `GraphScreen` + `xyflow`, summed, minified and uncompressed. Its budget is
 *   `budgetFor(DECISION.measuredBytes)`: the load path measured on a production
 *   build at the decision's sha, plus a 3 % margin, rounded up to a whole 5 KiB;
 * - the chunks off the load path that still ship with the map get their own cap
 *   (`FALLBACK_CAPS`): `dagre`, which the main thread fetches only when the
 *   layout worker cannot run, and `skeleton.worker`, the worker with its own
 *   copy of dagre. Since the owner decision of 2026-09-29 (PR #7 review) each
 *   cap follows the load path's rule, `budgetFor(measured)` over its own
 *   recorded measurement (`FALLBACK_DECISION`);
 * - the lazy graph chunks are REPORTED, never summed into a budget: each is
 *   printed after the gated rows, and the harness fails if one of them is
 *   missing or reachable through a static import from `GraphScreen`, so none
 *   leaves the count quietly. `lines.worker` is one of them: the map draws its
 *   stations without it, and its lines when the worker has planned them.
 * Every number here is in bytes; the harness prints KiB (1024 B) next to them.
 * Chunks shared with other screens (motion/react, the kit `Sheet`, `repo`) are
 * app code, counted by none of these.
 */

/** One KiB: every budget and cap is a whole number of these. */
export const KIB = 1024;

/** The chunks the map needs before it can draw: the gated load path. */
export const LOAD_PATH_CHUNKS = ['GraphScreen', 'xyflow'];

/** The margin over the measured load path, in percent. */
export const BUDGET_MARGIN_PERCENT = 3;

/** A budget is rounded up to a whole number of these. */
export const BUDGET_STEP_BYTES = 5 * KIB;

/**
 * The load-path budget for a measured size: `ceil(bytes × 1.03 / 5120) × 5120`.
 * Integer arithmetic, so a size whose margin lands exactly on a 5 KiB step
 * stays on it.
 *
 * @param {number} bytes the measured load path, minified and uncompressed
 * @returns {number}
 */
export function budgetFor(bytes) {
  if (!Number.isSafeInteger(bytes) || bytes <= 0) {
    throw new RangeError(`budgetFor: expected a positive whole number of bytes, got ${bytes}`);
  }
  const steps = Math.ceil((bytes * (100 + BUDGET_MARGIN_PERCENT)) / (100 * BUDGET_STEP_BYTES));
  return steps * BUDGET_STEP_BYTES;
}

/**
 * The recorded decision: the load path measured on a plain production
 * `vite build` at `sha`, the last commit that changed shipped graph code in
 * the "cut code" round (xyflow tree-shaking, the static store helpers and the
 * lazy mode-slice registry). The budget moves only with a new decision: a new
 * date, sha and measurement here, and SPEC §13 with them.
 */
const DECISION_CHUNKS = Object.freeze({ GraphScreen: 112_752, xyflow: 163_292 });

export const DECISION = Object.freeze({
  date: '2026-09-28',
  sha: 'd57b92d',
  /** `GraphScreen` + `xyflow` at `sha`, in bytes (276 044): the sum of `chunks`, never kept apart. */
  measuredBytes: LOAD_PATH_CHUNKS.reduce((sum, name) => sum + DECISION_CHUNKS[name], 0),
  /** The measurement per load-path chunk, each as `graph:perf:bundle` prints it. */
  chunks: DECISION_CHUNKS,
});

/** The gated load-path budget: 280 KiB (286 720 B) for the 2026-09-28 decision. */
export const LOAD_PATH_BUDGET_BYTES = budgetFor(DECISION.measuredBytes);

/**
 * The fallback caps' decision (owner, 2026-09-29, PR #7 review finding 9): the
 * two chunks measured on a plain production `vite build` at `sha` (the same
 * bytes as at the load path's `DECISION.sha`: no commit between changed them).
 * The hand-picked 60 / 64 KiB caps before it left 29–35 % of headroom, room for
 * an accidental import into the layout worker to pass unseen. The caps move
 * only with a new decision: a new date, sha and measurement here, and SPEC §13
 * with them.
 */
const FALLBACK_CHUNKS = Object.freeze({ dagre: 47_554, 'skeleton.worker': 48_611 });

export const FALLBACK_DECISION = Object.freeze({
  date: '2026-09-29',
  sha: 'ba0e585',
  /** Each chunk at `sha`, in bytes, as `graph:perf:bundle` prints it. */
  chunks: FALLBACK_CHUNKS,
});

/**
 * Off the load path, each capped on its own (gated, never summed with the load
 * path): `dagre` loads on the main thread only when the layout worker cannot
 * run; `skeleton.worker` is that worker, with its own copy of dagre. Each cap
 * is the load path's rule over its own measurement, `budgetFor(measured)`:
 * 50 KiB (51 200 B) for both at the 2026-09-29 decision.
 */
export const FALLBACK_CAPS = Object.freeze({
  dagre: budgetFor(FALLBACK_CHUNKS.dagre),
  'skeleton.worker': budgetFor(FALLBACK_CHUNKS['skeleton.worker']),
});

/**
 * The lazy graph chunks: printed with their sizes after the gated rows, not
 * budgeted. `loads` says when the map fetches each one.
 */
export const REPORTED = Object.freeze([
  { chunk: 'lines.worker', loads: 'with the map: plans its lines, off the main thread' },
  { chunk: 'modeSlices', loads: 'right after the map mounts (the lazy reducer slices)' },
  { chunk: 'GraphModes', loads: 'right after the map (the card in hand, every mode surface)' },
  { chunk: 'GraphKeys', loads: 'right after the map (keyboard + live region)' },
  { chunk: 'QuickNav', loads: 'first open of the lists (with the map on a desktop: its panel)' },
  { chunk: 'MapSearch', loads: 'first focus of the search field' },
  { chunk: 'MapTools', loads: 'first open of the tools' },
  { chunk: 'FilterSheet', loads: 'first open of the filters' },
  { chunk: 'TechniqueSheet', loads: 'first technique sheet' },
  { chunk: 'PositionSheet', loads: 'first position sheet' },
  { chunk: 'LongPressMenu', loads: 'first long press' },
  { chunk: 'skeleton', loads: 'with `dagre`, only when the layout worker cannot run' },
  { chunk: 'plan', loads: 'only when the lines worker cannot run' },
]);
