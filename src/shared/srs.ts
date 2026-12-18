/**
 * SRS status + grade-advancement semantics (SPEC §7, §8) — port of legacy
 * `load_srs_status` in ~/bjj-study-tools/tools/build.py.
 *
 * Precedence (order matters, `new` BEATS `due`):
 *   reps === 0              → 'new'
 *   next_review <= now      → 'due'
 *   interval > 21           → 'mastered'
 *   interval >= 7           → 'reviewing'
 *   otherwise               → 'learning'
 *
 * Also home of `retrievability` (graph v2 encoding, design plan §4.4): a
 * continuous 0..1 "how likely is recall right now" derived from the SM-2
 * row — read-only, never fed back into scheduling (sm2.ts stays untouched) —
 * and of the grade-preview layer (`Quality`, `isQuality`, `previewGrade`,
 * Phase 2 spec §4.7 = Phase 3 spec §2.1): a LABELLED preview of what a grade
 * would do, never a gate — `recordReview` → `canAdvanceSrs` decides what this
 * device files, and the fold (`foldSrs`, one advance per card per Paris day)
 * what every device makes of it; the gate keeps to the fold's day.
 * Phase 5 (spec §7, D14) adds the P12 progress read (`masteryProgress`,
 * `masteryLine`): display only, it never feeds back into scheduling.
 */
import {
  SM2_DEFAULT_EASE,
  SRS_MASTERED_MIN_INTERVAL_DAYS,
  SRS_REVIEWING_MIN_INTERVAL_DAYS,
} from './constants';
import { localDayKey, parisDayKey } from './day';
import { scheduleReview } from './sm2';
import type { RecallQuality, ReviewLogRow, SrsStateRow, SrsStatus } from './types';

// THE local day boundary lives in ./day (import-free, so the tab bar's badge
// can read the week start without pulling SM-2 into the entry chunk).
// Re-exported: every existing caller keeps importing it from here.
export { localDayKey } from './day';

/**
 * Status of one card. `state === undefined` (no srs_state row yet) is 'new' —
 * UI queries LEFT JOIN and treat a missing row as new anyway (SPEC §3).
 * Timestamps are UTC ISO-8601 Z strings compared as text: chronological
 * between instants of one fraction length (every fold writes three); a
 * migrated seed's other precision can misorder by under a second only.
 */
export function srsStatus(
  state: Pick<SrsStateRow, 'repetitions' | 'next_review' | 'interval_days'> | undefined,
  nowIso: string,
): SrsStatus {
  if (state === undefined || state.repetitions === 0) return 'new';
  if (state.next_review <= nowIso) return 'due';
  if (state.interval_days >= SRS_MASTERED_MIN_INTERVAL_DAYS) return 'mastered';
  if (state.interval_days >= SRS_REVIEWING_MIN_INTERVAL_DAYS) return 'reviewing';
  return 'learning';
}

/**
 * How well a card is known, whatever its due date: 0 new · 1 learning ·
 * 2 reviewing · 3 mastered. `srsStatus` answers "what does it need", where
 * `due` hides the level; every mark of the app draws the level as a fill and
 * due as a colour (SPEC §8), so it needs both.
 */
export type MasteryLevel = 0 | 1 | 2 | 3;

export function masteryLevel(
  state: Pick<SrsStateRow, 'repetitions' | 'interval_days'> | undefined,
): MasteryLevel {
  if (state === undefined || state.repetitions === 0) return 0;
  if (state.interval_days >= SRS_MASTERED_MIN_INTERVAL_DAYS) return 3;
  return state.interval_days >= SRS_REVIEWING_MIN_INTERVAL_DAYS ? 2 : 1;
}

/** One card's mark: its level, and whether it is due now. */
export interface MasteryMark {
  level: MasteryLevel;
  due: boolean;
}

export function masteryMark(
  state: Pick<SrsStateRow, 'repetitions' | 'next_review' | 'interval_days'> | undefined,
  nowIso: string,
): MasteryMark {
  return { level: masteryLevel(state), due: srsStatus(state, nowIso) === 'due' };
}

/** The order of a position's marks on its line: best known first, the due ones last. */
export function sortMarks(marks: readonly MasteryMark[]): MasteryMark[] {
  return [...marks].sort((a, b) => Number(a.due) - Number(b.due) || b.level - a.level);
}

/** Same LOCAL calendar day (device timezone), per §7 grade semantics. */
export function isSameLocalDay(aIso: string, bIso: string): boolean {
  return localDayKey(new Date(aIso)) === localDayKey(new Date(bIso));
}

/** Legacy worst-child severity (build.py RANK): due > new > learning > reviewing > mastered. */
export const SRS_SEVERITY: Readonly<Record<SrsStatus, number>> = {
  due: 4,
  new: 3,
  learning: 2,
  reviewing: 1,
  mastered: 0,
};

/** The most-severe status among children (legacy worst-child aggregation). */
export function worstSrsStatus(statuses: readonly SrsStatus[]): SrsStatus | null {
  let worst: SrsStatus | null = null;
  for (const status of statuses) {
    if (worst === null || SRS_SEVERITY[status] > SRS_SEVERITY[worst]) worst = status;
  }
  return worst;
}

/**
 * §7 grade semantics: a grade ADVANCES srs_state only when the card is due
 * (next_review <= now; a missing state row counts as due — the card is new)
 * OR it is the technique's first grade of the (local) day — and never on a
 * Paris day that already advanced it. Otherwise the review is written with
 * advances=0 ("logged — next review unchanged").
 *
 * The Paris day is the fold's (`foldSrs`: one advance per card per Paris
 * day, owner decision 2026-10-30), so what this device files and says is
 * what every fold makes of it: a grade the fold would skip — the next local
 * day on a device west of Paris, a card due again on the same Paris day (the
 * 25-hour autumn Sunday) — is filed as logged only, never shown as advanced
 * (max review round 1 of the mediums, M1/L1). Another device's grade of the
 * same day, not synced yet, can still make this one logged only later: the
 * earlier of the two counts.
 *
 * `reviews` is the technique's review_log rows (all of them, or every row
 * since yesterday); each rule picks its own: advancing rows on this Paris
 * day, any row on this local day ("already graded today").
 */
export function canAdvanceSrs(
  state: Pick<SrsStateRow, 'next_review'> | undefined,
  reviews: readonly Pick<ReviewLogRow, 'reviewed_at' | 'advances'>[],
  nowIso: string,
): boolean {
  const parisDay = parisDayKey(nowIso);
  if (reviews.some((row) => row.advances === 1 && parisDayKey(row.reviewed_at) === parisDay)) {
    return false;
  }
  if (state === undefined) return true;
  if (state.next_review <= nowIso) return true;
  return !reviews.some((review) => isSameLocalDay(review.reviewed_at, nowIso));
}

const MS_PER_DAY = 86_400_000;

/**
 * Retrievability (Phase 1 spec §4.2): the graph's opacity channel. SM-2
 * schedules the next review at the point recall is expected to have decayed
 * to ~90 %, so an exponential through that anchor —
 * `0.9 ** (daysSince(last_review) / interval_days)` — reads 1 on review day,
 * 0.9 when the review comes due and keeps fading past it. Clamped to 0..1
 * (a `last_review` in the future from clock skew reads as fully fresh).
 *
 * 1 (fully fresh) for a missing row, `repetitions === 0` (new card),
 * `last_review === null` or `interval_days === 0`: nothing has decayed yet
 * and there is no interval to decay against.
 */
export function retrievability(
  state: Pick<SrsStateRow, 'last_review' | 'interval_days' | 'repetitions'> | undefined,
  nowIso: string,
): number {
  if (state === undefined || state.repetitions === 0) return 1;
  if (state.last_review === null || state.interval_days === 0) return 1;
  const days = (Date.parse(nowIso) - Date.parse(state.last_review)) / MS_PER_DAY;
  if (!Number.isFinite(days)) return 1; // unparsable timestamp — treat as fresh
  const r = 0.9 ** (days / state.interval_days);
  return Math.min(1, Math.max(0, r));
}

// ─── Grade preview (Phase 2 spec §4.7, Phase 3 spec §2.1) ───────────────────

/** A self-grade: the integer 0–5 SM-2 scale (`RecallQuality`), under its grading name. */
export type Quality = RecallQuality;

/**
 * The boundary check every grading surface runs before `recordReview`: the
 * wire schema is `z.number().int().min(0).max(5)`, and anything else would be
 * folded locally and then dead-lettered at push time.
 */
export function isQuality(q: unknown): q is Quality {
  return typeof q === 'number' && Number.isInteger(q) && q >= 0 && q <= 5;
}

/**
 * One-tap grades (graph DEC-8, also the Rules drill): both sides of SM-2's
 * `q < 3` restart rule — Got it → 4 (Good), Missed → 1 (Wrong); never 3 for
 * a miss (Anki "Hard misused as fail"), never 5 from a tap (ease inflation).
 */
export const BINARY_QUALITY = { hit: 4, miss: 1 } as const;

/** The grade a surface writes: a valid 0–5 `override` (GradeRow) wins, else the binary map. */
export function qualityFor(hit: boolean, override?: number): Quality {
  if (isQuality(override)) return override;
  return hit ? BINARY_QUALITY.hit : BINARY_QUALITY.miss;
}

/** The SM-2 columns a preview reads — a row, or any projection of one. */
export type PreviewSrs = Pick<
  SrsStateRow,
  'ease_factor' | 'interval_days' | 'repetitions' | 'next_review' | 'last_review'
>;

export interface GradePreview {
  /**
   * `canAdvanceSrs` as far as the srs row tells: `last_review` (the last
   * counted advance) stands in for "graded today" and for "advanced on this
   * Paris day" — a logged-only row it cannot see (SPEC §7 known limits).
   */
  advances: boolean;
  /** Interval the grade would schedule; null when it would be logged only. */
  intervalDays: number | null;
  /** Long form, for `title` / `aria-label`: `→ 3 d` or `logged only, reviewed today`. */
  label: string;
  /** Fits a grade-row column: `→ 3 d` or `logged only`. */
  short: string;
}

/**
 * What grading `q` now would do to this card — a PREVIEW, always replaced by
 * the `recordReview` result. `srs === undefined` (no row yet) is a new card
 * and always advances. Otherwise it advances when due or when the card has
 * not been graded on this local day — `last_review` stands in for "a review
 * row today", so a same-day `last_review` pulled from another device reads
 * "logged only" while the local `canAdvanceSrs` (no local row today) would
 * advance: a known, documented limit (SPEC §7) — and never when `last_review`
 * (the last counted advance) is on this Paris day, `canAdvanceSrs`'s and the
 * fold's rule. The interval comes from the one SM-2 step (`scheduleReview`),
 * never a copy of it.
 */
export function previewGrade(
  srs: PreviewSrs | undefined,
  q: Quality,
  nowIso: string,
): GradePreview {
  const advances =
    srs === undefined ||
    ((srs.last_review === null || parisDayKey(srs.last_review) !== parisDayKey(nowIso)) &&
      (srs.next_review <= nowIso ||
        srs.last_review === null ||
        !isSameLocalDay(srs.last_review, nowIso)));
  if (!advances) {
    return {
      advances,
      intervalDays: null,
      label: 'logged only, reviewed today',
      short: 'logged only',
    };
  }
  const { intervalDays } = scheduleReview(
    q,
    srs?.ease_factor ?? SM2_DEFAULT_EASE,
    srs?.interval_days ?? 0,
    srs?.repetitions ?? 0,
  );
  const text = `→ ${intervalDays} d`;
  return { advances, intervalDays, label: text, short: text };
}

// ─── P12 mastery progress (Phase 5 spec §7, D14 — display only) ─────────────

/** P12 (successive relearning): mastered = 3 correct retrievals on separate days. */
export const MASTERY_RETRIEVAL_DAYS = 3;

export interface MasteryProgress {
  /** Correct-retrieval days since the last lapse, capped at MASTERY_RETRIEVAL_DAYS. */
  days: number;
  target: typeof MASTERY_RETRIEVAL_DAYS;
  met: boolean;
}

/**
 * P12 progress, read-only — never fed back into scheduling. `repetitions` IS the
 * count P12 asks for: scheduleReview() adds 1 only on an advancing grade >= 3 and
 * resets it to 0 on a grade < 3 (a lapse); canAdvanceSrs() lets at most one grade
 * per local day advance (after an advance, next_review is >= 1 day out and the day
 * already has a grade) and foldSrs counts at most one per Paris day; logged-only
 * rows (advances = 0) never move it. So each increment is a correct retrieval on a
 * separate day.
 */
export function masteryProgress(
  srs: Pick<SrsStateRow, 'repetitions'> | undefined,
): MasteryProgress {
  const days = Math.min(srs?.repetitions ?? 0, MASTERY_RETRIEVAL_DAYS);
  return { days, target: MASTERY_RETRIEVAL_DAYS, met: days === MASTERY_RETRIEVAL_DAYS };
}

/** The one copy string, shared by the Review summary and technique detail. */
export function masteryLine(p: MasteryProgress): string {
  return `${p.days}/${p.target} days toward mastered`;
}
