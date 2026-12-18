/**
 * SM-2 — EXACT port of legacy `schedule_review` in
 * ~/bjj-study-tools/tools/quiz.py (SPEC §9). Parity is a hard
 * requirement, enforced by tests/golden-sm2.json (generated against the
 * legacy Python by scripts/migrate/gen_golden_sm2.py).
 *
 * The one trap: Python 3 `round()` rounds half-to-EVEN (banker's rounding).
 * JS `Math.round` rounds half up and WILL diverge (e.g. 2.5 → Python 2,
 * Math.round 3), so `pythonRound` implements it explicitly.
 *
 * Two deliberate departures of the fold (owner decisions 2026-10-30), the
 * step itself untouched:
 * - at the edge of what the legacy can store: the fold caps next_review at
 *   9999-12-31 00:00 UTC and the interval at SM2_MAX_INTERVAL_DAYS. quiz.py
 *   raises OverflowError past 9999-12-31 23:59:59.999999, so a schedule the
 *   fold puts later on that day moves to its 00:00 UTC (the same date in
 *   Paris); nothing earlier changes;
 * - one advance per card per Paris day (`foldSrs`): quiz.py advanced on every
 *   grade (`--all` re-asks cards not due), so a legacy history graded twice
 *   on one day would fold differently here than it was imported (lower, or
 *   higher: a miss after a hit that day is skipped). None is folded today:
 *   migrated cards carry their legacy state as the seed, no log.
 */
import {
  SM2_DEFAULT_EASE,
  SM2_DEFAULT_INTERVAL_DAYS,
  SM2_DEFAULT_REPETITIONS,
  SM2_MAX_INTERVAL_DAYS,
  SM2_MAX_NEXT_REVIEW,
  SM2_MIN_EASE,
} from './constants';
import { parisDayKey } from './day';
import type { ReviewLogRow, Sm2State, SrsFoldResult, SrsSeed, SrsStateRow } from './types';

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * What a fold reads of a review row — any log with these columns folds the
 * same way (the technique `review_log`, the Rules `rule_review_log`). Type
 * widening only: the runtime is the legacy port, byte for byte.
 */
export type FoldableReview = Pick<ReviewLogRow, 'id' | 'quality' | 'advances' | 'reviewed_at'>;

/** Python 3 `round(x)`: nearest integer, exact halves go to the EVEN neighbor. */
export function pythonRound(value: number): number {
  const floor = Math.floor(value);
  const diff = value - floor;
  if (diff > 0.5) return floor + 1;
  if (diff < 0.5) return floor;
  // Exactly halfway → round to even. (Works for negatives too: floor(-2.5)
  // is -3, which is odd, so -2.5 → -2, matching Python.)
  return floor % 2 === 0 ? floor : floor + 1;
}

/**
 * One SM-2 step. Quality 0–5: 0 = blackout, 3 = correct with difficulty,
 * 5 = perfect. Same operations in the same order as the legacy Python so the
 * IEEE-754 doubles match bit-for-bit. The interval stops at
 * SM2_MAX_INTERVAL_DAYS, which lands past the date cap from any review date.
 */
export function scheduleReview(
  quality: number,
  easeFactor: number,
  intervalDays: number,
  repetitions: number,
): Sm2State {
  if (quality < 3) {
    return {
      easeFactor: Math.max(SM2_MIN_EASE, easeFactor),
      intervalDays: 1,
      repetitions: 0,
    };
  }

  const newEf = Math.max(
    SM2_MIN_EASE,
    easeFactor + (0.1 - (5 - quality) * (0.08 + (5 - quality) * 0.02)),
  );

  const newInterval = Math.min(
    SM2_MAX_INTERVAL_DAYS,
    repetitions === 0 ? 1 : repetitions === 1 ? 3 : pythonRound(intervalDays * newEf),
  );

  return { easeFactor: newEf, intervalDays: newInterval, repetitions: repetitions + 1 };
}

const MAX_NEXT_REVIEW_MS = Date.parse(SM2_MAX_NEXT_REVIEW);

/**
 * reviewed_at + interval days, capped at SM2_MAX_NEXT_REVIEW. The cap is
 * checked on the number, before any Date is built: past ±8.64e15 ms a Date
 * is invalid and toISOString throws.
 */
function nextReviewAfter(reviewedAt: string, intervalDays: number): string {
  const ms = Date.parse(reviewedAt) + intervalDays * DAY_MS;
  return ms > MAX_NEXT_REVIEW_MS ? SM2_MAX_NEXT_REVIEW : new Date(ms).toISOString();
}

/**
 * The fold's order: `(reviewed_at, id)` as text — the same order the Worker's
 * `ORDER BY reviewed_at, id` and the engine's `sortReviewRows` give, so both
 * folds agree. Chronological between instants of one fraction length (every
 * app write has three; a migrated six-digit one sorts within its second), as
 * srs.ts notes — not `compareInstants`, which would part from the SQL order.
 */
function compareReviews(a: FoldableReview, b: FoldableReview): number {
  if (a.reviewed_at < b.reviewed_at) return -1;
  if (a.reviewed_at > b.reviewed_at) return 1;
  if (a.id < b.id) return -1;
  if (a.id > b.id) return 1;
  return 0;
}

/** The fold base for techniques with no imported history (SPEC §9). */
export const DEFAULT_SRS_SEED: SrsSeed = {
  easeFactor: SM2_DEFAULT_EASE,
  intervalDays: SM2_DEFAULT_INTERVAL_DAYS,
  repetitions: SM2_DEFAULT_REPETITIONS,
  nextReview: null,
  lastReview: null,
};

/**
 * A technique's fold base, read off its srs_state row (§9): the seed_*
 * columns are set once at row creation — migration writes the verbatim
 * legacy state there — and never touched by recomputes. No row yet (or a
 * pre-0003 row without seeds) → defaults.
 */
export function seedOf(row: SrsStateRow | undefined): SrsSeed {
  if (row === undefined || typeof row.seed_ease_factor !== 'number') return DEFAULT_SRS_SEED;
  return {
    easeFactor: row.seed_ease_factor,
    intervalDays: row.seed_interval_days,
    repetitions: row.seed_repetitions,
    nextReview: row.seed_next_review,
    lastReview: row.seed_last_review,
  };
}

/**
 * Folds `scheduleReview` over a technique's review log — THE SRS truth on
 * both client and server (SPEC §4.7, §9). Deterministic-twin rules:
 * - rows with `advances = 0` are SKIPPED (logged-only, same-day self-test);
 * - so is an advancing row on a (Paris) day that already advanced — another
 *   device's grade of the same card that day, made before it synced: one
 *   advance per card per Paris day, the rule `canAdvanceSrs` keeps on each
 *   device (owner decision 2026-10-30);
 * - rows are ordered by `(reviewed_at, id)` — id is a ULID, so two devices
 *   folding the same set of rows always agree, whatever order they arrived;
 * - starts from `base` — the technique's seed (§9): imported legacy state
 *   for migrated techniques, the defaults {ef 2.5, interval 0, reps 0}
 *   otherwise. NEVER fold from defaults for a technique whose seed differs:
 *   that erases the imported history (the log alone can't reproduce it);
 * - after each step: next_review = reviewed_at + interval' days (capped at
 *   SM2_MAX_NEXT_REVIEW), last_review = reviewed_at.
 *
 * With zero advancing rows the fold has no reviewed_at to anchor next_review;
 * it falls back to the base's next_review (imported schedule), then to the
 * latest reviewed_at of ANY row (or the epoch when the input is empty). Both
 * sides compute the same value from the same base + rows.
 */
export function foldSrs(
  reviews: readonly FoldableReview[],
  base: SrsSeed = DEFAULT_SRS_SEED,
): SrsFoldResult {
  const ordered = [...reviews].sort(compareReviews);

  let state: Sm2State = {
    easeFactor: base.easeFactor,
    intervalDays: base.intervalDays,
    repetitions: base.repetitions,
  };
  let nextReview: string | null = null;
  let lastReview: string | null = base.lastReview;

  let advancedDay: string | null = null;
  for (const review of ordered) {
    if (review.advances === 0) continue;
    const day = parisDayKey(review.reviewed_at);
    if (day === advancedDay) continue;
    advancedDay = day;
    state = scheduleReview(review.quality, state.easeFactor, state.intervalDays, state.repetitions);
    lastReview = review.reviewed_at;
    nextReview = nextReviewAfter(review.reviewed_at, state.intervalDays);
  }

  if (nextReview === null) {
    const last = ordered[ordered.length - 1];
    const fallback = base.nextReview ?? (last ? last.reviewed_at : new Date(0).toISOString());
    // A seed past the cap reads as the cap. (The app's callers fold only with
    // an advancing row, so a stored imported schedule stays as imported until
    // its first advancing review.)
    nextReview = Date.parse(fallback) > MAX_NEXT_REVIEW_MS ? SM2_MAX_NEXT_REVIEW : fallback;
  }

  return { ...state, nextReview, lastReview };
}
