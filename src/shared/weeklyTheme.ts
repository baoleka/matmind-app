/**
 * The weekly review theme (SPEC §3 `weekly_themes`, §7 "Weekly theme"; owner
 * decision 2026-10-08): one theme a week — 1..12 positions — is the ONLY
 * review queue. A theme card is a review card filed under a theme position
 * OR leading into one (an entry: `sanitizeId(leads_to)`, the graph's rule);
 * every theme card is asked at least once per local Monday–Sunday week, and
 * SM-2 decides the repeats. A week without a pick carries the latest earlier
 * pick.
 *
 * This module holds the `position_ids` text contract shared by the writer
 * (`repo.setWeeklyTheme`), the strict mutation schema (push, server and
 * client) and every reader, plus the rule itself (`activeTheme`, `inTheme`,
 * `askedSince`). Which techniques are review cards at all, and what "due"
 * means, stay in `today/dueCount.ts` (one card rule, §3), which combines them
 * into THE queue count. It stays import-light on purpose: the tab bar's
 * Review badge (entry chunk) reads it, so it may import only the import-free
 * leaves `./day` and `./ids` (plus types).
 */
import { isMondayKey, localWeekStart, weekKeyOf } from './day';
import { sanitizeId } from './ids';
import type { ReviewLogRow, TechniqueRow, WeeklyThemeRow } from './types';

/** At most this many positions in one weekly theme (the picker's cap, the schema's bound). */
export const MAX_THEME_POSITIONS = 12;

/** A sanity bound on one id inside `position_ids` (real ids are short sanitized names). */
const MAX_THEME_ID_LENGTH = 200;

function isThemeId(id: unknown): id is string {
  return typeof id === 'string' && id !== '' && id.length <= MAX_THEME_ID_LENGTH;
}

/**
 * THE canonical `position_ids` text: the distinct ids, sorted, as a JSON
 * array — so two picks of the same positions store the same text. Throws a
 * RangeError outside 1..MAX_THEME_POSITIONS ids or on an empty / oversized
 * id: callers validate selections before writing, so a bad list never
 * reaches the outbox (it would dead-letter).
 */
export function themePositionIdsText(ids: readonly string[]): string {
  const distinct = [...new Set(ids)].sort();
  if (distinct.length === 0 || distinct.length > MAX_THEME_POSITIONS) {
    throw new RangeError(
      `a weekly theme holds 1 to ${MAX_THEME_POSITIONS} positions, got ${distinct.length}`,
    );
  }
  if (!distinct.every(isThemeId)) throw new RangeError('a weekly theme position id is invalid');
  return JSON.stringify(distinct);
}

/**
 * STRICT check for pushed rows (`weeklyThemeMutationRowSchema`): exactly the
 * canonical text `themePositionIdsText` writes.
 */
export function isThemePositionIdsText(text: string): boolean {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return false;
  }
  if (!Array.isArray(parsed) || !parsed.every(isThemeId)) return false;
  try {
    return themePositionIdsText(parsed) === text;
  } catch {
    return false;
  }
}

/**
 * TOLERANT read of a stored or pulled `position_ids` (pulled rows are
 * validated leniently, §4): bad JSON or a non-array reads as `[]` — the row
 * is then ignored — and junk entries are dropped. Distinct, at most
 * MAX_THEME_POSITIONS, in stored order.
 */
export function parseThemePositionIds(text: string): string[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  return [...new Set(parsed.filter(isThemeId))].slice(0, MAX_THEME_POSITIONS);
}

// ─── The rule ────────────────────────────────────────────────────────────────

/** The theme in force for a given `now`. */
export interface ActiveTheme {
  /** The Monday of the row in force: this week's, or the carried row's. */
  weekStart: string;
  /** The row's LIVE positions, sorted — never empty. */
  positionIds: readonly string[];
  /**
   * No row for this week yet: the latest earlier pick carries on (§7 "ask
   * weekly"). A row for this week left with no live position is a pick made,
   * not a week without one: the earlier theme runs on, `carried` false — a
   * Keep could not write over that row anyway (max review run 2,
   * weeklyTheme.ts:95).
   */
  carried: boolean;
}

/**
 * The theme in force at `now` (§7): this week's row, else the latest earlier
 * row — `carried` when this week has no row. Rows dated after this week are
 * ignored (a device in a later zone, or with a fast clock, may write next
 * week's row first) and so are rows whose `week_start` is not a Monday key
 * or whose ids do not parse. Positions are filtered to the live ones; a row
 * left with none falls back to the next earlier row, so a deleted position
 * never blocks Review — silently when it is this week's row (no "New week"
 * prompt mid-week). Null only when no usable row exists (no theme was ever
 * chosen).
 */
export function activeTheme(
  rows: readonly WeeklyThemeRow[],
  livePositionIds: ReadonlySet<string>,
  now: Date,
): ActiveTheme | null {
  const current = weekKeyOf(now);
  const usable = rows
    .filter((row) => isMondayKey(row.week_start) && row.week_start <= current)
    .sort((a, b) => (a.week_start < b.week_start ? 1 : a.week_start > b.week_start ? -1 : 0));
  const pickedThisWeek = usable.some((row) => row.week_start === current);
  for (const row of usable) {
    const positionIds = parseThemePositionIds(row.position_ids)
      .filter((id) => livePositionIds.has(id))
      .sort();
    if (positionIds.length === 0) continue;
    return { weekStart: row.week_start, positionIds, carried: !pickedThisWeek };
  }
  return null;
}

/**
 * A technique belongs to the theme when it is filed under a theme position
 * or LEADS INTO one — an entry, resolved like the graph resolves `leads_to`
 * (shared/graph.ts: `sanitizeId`, idempotent on ids). Whether it is a review
 * card at all is the caller's rule (`dueCount.reviewCards`).
 */
export function inTheme(
  technique: Pick<TechniqueRow, 'position_id' | 'leads_to'>,
  positionIds: ReadonlySet<string>,
): boolean {
  if (positionIds.has(technique.position_id)) return true;
  const target = technique.leads_to;
  return target !== null && target !== '' && positionIds.has(sanitizeId(target));
}

/** This week's local Monday 00:00 as an ISO instant — where "asked this week" starts. */
export function themeWeekStartIso(now: Date): string {
  return localWeekStart(now).toISOString();
}

/**
 * Techniques asked at or after `sinceIso` — any `review_log` row counts:
 * every grading surface (Review, the graph's Learn tools, the self-test) and
 * logged-only grades alike, since each one was a retrieval this week.
 */
export function askedSince(
  reviews: readonly Pick<ReviewLogRow, 'technique_id' | 'reviewed_at'>[],
  sinceIso: string,
): Set<string> {
  const asked = new Set<string>();
  for (const review of reviews) {
    if (review.reviewed_at >= sinceIso) asked.add(review.technique_id);
  }
  return asked;
}

/** The theme's name in one short line: "Single Leg X", "Half Guard Top + Half Guard Bottom", "Mount +2". */
export function themeLabel(names: readonly string[]): string {
  if (names.length <= 2) return names.join(' + ');
  return `${names[0] ?? ''} +${names.length - 1}`;
}
