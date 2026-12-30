/**
 * Today screen pure logic (SPEC §7): the weekly theme and its queue (the
 * week's sign and its one button, owner decision 2026-10-08 — the theme is
 * the only review), weeks on track, training-day awareness, rehearse
 * suggestion and its drill plan (./drillPlan), fading areas, yesterday's
 * captures.
 * No IO — unit tested in tests/f4-today.test.ts.
 */
import { headUnits } from '../../../shared/clip';
import { DEFAULT_WEEKLY_TARGET, TRAINING_DAY_INDICES } from '../../../shared/constants';
import { countNoun } from '../../../shared/plural';
import { isReviewCard } from '../../../shared/reviewCard';
import {
  aliveTechniques,
  isDue,
  livePositionIds,
  reviewCards,
  themeQueueCards,
  themeState,
} from './dueCount';
import { activeTheme, inTheme } from '../../../shared/weeklyTheme';
import { drillPlan, type DrillPlan } from './drillPlan';
import { pickSuggestion, type RehearseSuggestion, type SuggestionInputs } from './suggestion';
import {
  keyUtcMs,
  localMidnightOf,
  utcMsKey,
  weekDayKeys,
  weekKey,
  weekKeyOf,
} from '../../../shared/day';
import { isSameLocalDay, localDayKey, retrievability } from '../../../shared/srs';
import type {
  InboxItemRow,
  PositionRow,
  RehearsalLogRow,
  ReviewLogRow,
  SrsStateRow,
  TechniqueRow,
  WeeklyThemeRow,
} from '../../../shared/types';

export interface TodayInputs {
  positions: PositionRow[];
  techniques: TechniqueRow[];
  srsStates: SrsStateRow[];
  reviews: ReviewLogRow[];
  rehearsals: RehearsalLogRow[];
  /**
   * Recent inbox captures (the screen loads `created_at >= now - 2 d`), read
   * only by yesterdaysCaptures. Optional: absent means "no captures".
   */
  inbox?: InboxItemRow[];
  /** Every weekly_themes row (§7 "Weekly theme"). Optional: absent means "no theme yet". */
  weeklyThemes?: WeeklyThemeRow[];
}

/** The weekly theme as Today shows it (§7 "Weekly theme"). */
export interface TodayTheme {
  /** The theme positions' names, in the theme's order. */
  names: string[];
  /** Its live position ids — what Keep writes for this week. */
  positionIds: readonly string[];
  /** No pick this week yet: last week's theme carries on until one is made. */
  carried: boolean;
  /** Theme cards asked at least once this week. */
  asked: number;
  /** Theme cards in all (own + entries). */
  total: number;
}

/**
 * One position of this week's theme (§7 "Weekly theme") — the names on
 * Today's sign and the graph's Tonight list. The fixed FOCUS_AREAS list they
 * once showed was replaced by the weekly theme (owner decision 2026-10-08).
 */
export interface FocusAreaModel {
  /** The theme position's name. */
  name: string;
  /** The theme position's raw (unencoded) id. */
  positionId: string;
  /** SM-2 due review cards among its theme cards (own + entries): the score. */
  dueCount: number;
  /** Its theme cards: its own review cards plus the ones leading into it. */
  totalCount: number;
}

export interface TodayModel {
  /** Live review cards (reference pages excluded); 0 = the empty-gameplan state. */
  totalTechniques: number;
  /** Today's weekly theme queue (`countThemeQueue`): the button and the tab badge. 0 without a theme. */
  queueCount: number;
  /** THEME cards graded today (distinct techniques). */
  reviewedTodayCount: number;
  /** The weekly theme in force; null when none was ever chosen (the sign asks for one). */
  theme: TodayTheme | null;
  suggestion: RehearseSuggestion | null;
  focusAreas: FocusAreaModel[];
  /** Weeks on track against the weekly target (§2.5). */
  week: WeeksOnTrack;
  /** The sign's quiet one-liner for `week` — weekLine(week). */
  weekLine: string;
  /** The suggestion as a drill; null when nothing to suggest. */
  drill: DrillPlan | null;
  /** Positions whose reviewed techniques are fading (§2.6). */
  fading: { areas: FadingArea[]; evaluated: number };
  /** Morning-only list of yesterday's captures; null when none or after noon. */
  yesterday: YesterdaysCaptures | null;
}

// ─── Time helpers ────────────────────────────────────────────────────────────

// THE local day boundary lives in shared/day.ts (re-exported by shared/srs.ts)
// — the grade gate, the weeks on track, the weekly theme and badges must share
// one definition. Re-exported for todayLogic's consumers.
export { localDayKey } from '../../../shared/srs';

export function isTrainingDay(d: Date): boolean {
  return TRAINING_DAY_INDICES.includes(d.getDay());
}

// ─── Core predicates ─────────────────────────────────────────────────────────

// `isDue` and `countDue` (the deck-wide SM-2 due count, a score) and
// `countThemeQueue` (THE weekly theme queue count, shared with the tab bar's
// badge) live in the dependency-light dueCount.ts (kept out of the entry
// chunk's way, follow-up A6); re-exported here for todayLogic's consumers.
export { countDue, countThemeQueue, isDue } from './dueCount';

// ─── Activity days ───────────────────────────────────────────────────────────

/** Local day keys with >= 1 review or rehearsal — the day set weeksOnTrack counts. */
export function activityDays(
  reviews: readonly ReviewLogRow[],
  rehearsals: readonly RehearsalLogRow[],
): Set<string> {
  const days = new Set<string>();
  for (const r of reviews) days.add(localDayKey(new Date(r.reviewed_at)));
  for (const r of rehearsals) days.add(localDayKey(new Date(r.completed_at)));
  return days;
}

// ─── Weeks on track (Phase 3 spec §2.5) ─────────────────────────────────────
//
// The streak model that replaces the daily streak: a week is ON TRACK when it
// holds >= `target` activity days (a local day with >= 1 review_log row —
// logged-only included — or >= 1 rehearsal_log row, exactly activityDays).
// All week arithmetic runs on `YYYY-MM-DD` day keys (shared/day.ts: Date.UTC
// on the key parts), so a DST-shortened or -lengthened week still has seven
// keys and the right Monday (REQ-week-11). Nothing is persisted: W is
// re-derived from the logs on every read, so a target change re-evaluates
// history (REQ-week-8) and there is nothing to migrate.

const WEEK_MS = 7 * 86_400_000;

/** How many COMPLETED weeks weeksOnTrack walks back (REQ-week-10: W caps at 52 + the current week). */
export const WEEKS_ON_TRACK_MAX = 52;

// The week helpers live with the day boundary in shared/day.ts (the weekly
// theme and repo need them, and repo.ts never imports screens). Re-exported
// for todayLogic's consumers.
export { weekDayKeys, weekKey } from '../../../shared/day';

export interface WeekProgress {
  /** Monday day key of the current week. */
  weekKey: string;
  /** Activity days this week up to and including today. */
  active: number;
  target: number;
  /** Days left in the week INCLUDING today: Monday 7 … Sunday 1. */
  remainingDays: number;
  todayActive: boolean;
  /** The target can still be met this week. */
  reachable: boolean;
  onTrack: boolean;
}

/**
 * The current week so far. Today is either already counted in `active` (it
 * has activity) or still available in `remainingDays` — never both, so
 * `reachable = active + remainingDays − (todayActive ? 1 : 0) >= target`
 * (fixes the double-count of an active today on a Sunday).
 */
export function weekProgress(days: ReadonlySet<string>, today: Date, target: number): WeekProgress {
  const todayKey = localDayKey(today);
  const wk = weekKey(todayKey);
  const keys = weekDayKeys(wk);
  const idx = keys.indexOf(todayKey); // 0 = Monday … 6 = Sunday
  const active = keys.slice(0, idx + 1).filter((k) => days.has(k)).length;
  const remainingDays = 7 - idx;
  const todayActive = days.has(todayKey);
  return {
    weekKey: wk,
    active,
    target,
    remainingDays,
    todayActive,
    reachable: active + remainingDays - (todayActive ? 1 : 0) >= target,
    onTrack: active >= target,
  };
}

/**
 * The most activity days the current week can still end with: `active` plus
 * every day left, today counted once (already in `active` or still free).
 */
export function weekMaxActive(p: WeekProgress): number {
  return p.active + p.remainingDays - (p.todayActive ? 1 : 0);
}

export interface WeeksOnTrack {
  /** W: consecutive on-track completed weeks, + 1 when this week is already on track. */
  weeks: number;
  progress: WeekProgress;
  /** Completed weeks the automatic repair counted as on track. */
  repairedWeeks: number;
  /**
   * The automatic repair is free for the CURRENT week: were it to complete
   * one day short (`target − 1`, with activity), the walk would repair it —
   * no repair in the 3 completed weeks before it (§2.5's `k − lastRepair ≥ 4`
   * with k = this week's index).
   */
  repairAvailable: boolean;
}

/**
 * W = consecutive on-track weeks ending at the most recent COMPLETED week,
 * plus the current week once it is on track. The current week never counts
 * against W — a miss is only counted once the week completes (graceful until
 * Sunday). A completed week one day short (`target − 1`, with activity) is
 * repaired automatically, at most once per 4 weeks; a second short week in
 * that window, a week short by two or more, or a week with no activity at all
 * ends the run. Weeks with no activity between the first activity and now
 * count as zero-activity weeks. The walk covers at most `maxWeeks` completed
 * weeks (W ≤ maxWeeks + 1).
 */
export function weeksOnTrack(
  days: ReadonlySet<string>,
  today: Date,
  target: number,
  maxWeeks: number = WEEKS_ON_TRACK_MAX,
): WeeksOnTrack {
  const progress = weekProgress(days, today, target);
  let first: string | null = null;
  for (const d of days) if (first === null || d < first) first = d;
  if (first === null) return { weeks: 0, progress, repairedWeeks: 0, repairAvailable: true };

  const thisMondayMs = keyUtcMs(progress.weekKey);
  const startMs = Math.max(keyUtcMs(weekKey(first)), thisMondayMs - maxWeeks * WEEK_MS);
  let run = 0;
  let lastRepair: number | null = null;
  let repairedWeeks = 0;
  // One automatic repair per 4 weeks: week k may be repaired when none was in the 3 before it.
  const repairFree = (k: number): boolean => lastRepair === null || k - lastRepair >= 4;
  let k = 0;
  for (let ms = startMs; ms < thisMondayMs; k += 1, ms += WEEK_MS) {
    const a = weekDayKeys(utcMsKey(ms)).filter((key) => days.has(key)).length;
    if (a >= target) {
      run += 1;
    } else if (a === target - 1 && a > 0 && repairFree(k)) {
      run += 1; // the repaired week counts
      lastRepair = k;
      repairedWeeks += 1;
    } else {
      run = 0;
    }
  }
  return {
    weeks: Math.min(run + (progress.onTrack ? 1 : 0), maxWeeks + 1),
    progress,
    repairedWeeks,
    // `k` is now the current week's index in the walk.
    repairAvailable: repairFree(k),
  };
}

/**
 * The current week can no longer reach the target, yet it would still keep
 * the run: the repair is free for it (`repairAvailable`) and `target − 1`
 * active days (≥ 1) are still in reach. At `target − 1` it completes as a
 * repaired week, so telling the learner the week is out of reach would be
 * wrong (follow-up A3).
 */
export function weekRepairInReach(w: WeeksOnTrack): boolean {
  const p = w.progress;
  if (p.onTrack || p.reachable || !w.repairAvailable) return false;
  return p.target - 1 >= 1 && weekMaxActive(p) >= p.target - 1;
}

/**
 * The earliest instant weeksOnTrack reads: LOCAL midnight of the Monday
 * `maxWeeks` weeks before this week's Monday. A log query bounded here loads
 * every evaluated week in full — the logs grow without bound, so live queries
 * must not read them whole.
 */
export function activityWindowStart(now: Date, maxWeeks: number = WEEKS_ON_TRACK_MAX): Date {
  return localMidnightOf(utcMsKey(keyUtcMs(weekKeyOf(now)) - maxWeeks * WEEK_MS));
}

/** The days of the week so far, against its target. */
const daysLine = (active: number, target: number): string =>
  `${active} of ${countNoun(target, 'day')} this week`;

/**
 * The week one-liners (plan §2 P11): neutral, repairable, never loss framing.
 * tests/copy-lint.test.ts lints every entry.
 */
export const WEEK_COPY = {
  /** The target can no longer be met this week — W itself is unchanged. */
  unreachable: (active: number, target: number): string =>
    `${daysLine(active, target)} · new week Monday`,
  firstWeek: (active: number, target: number): string =>
    `First week · ${active} of ${countNoun(target, 'day')} so far`,
  onTrack: (weeks: number, active: number, target: number): string =>
    `${countNoun(weeks, 'week')} on track · ${daysLine(active, target)}`,
  /**
   * The target is out of reach but `target − 1` active days (the automatic
   * repair) still keep the run. Written as the week's total in the line's own
   * "a of T" notation (owner decision 2026-10-09): "· 4 keeps the run" was a
   * bare number, and "· 4 days keep the run" could read as four MORE days.
   */
  repairable: (weeks: number, active: number, target: number): string =>
    `${countNoun(weeks, 'week')} on track · ${daysLine(active, target)} · ${target - 1} of ${target} keeps the run`,
} as const;

/**
 * The sign's / summary's line for a WeeksOnTrack (REQ-week-6/7). "Out of reach"
 * means out of reach of the repair too (weekRepairInReach): while
 * `target − 1` days would still keep a run of W ≥ 1, the line says so.
 */
export function weekLine(w: WeeksOnTrack): string {
  const p = w.progress;
  if (!p.onTrack && !p.reachable) {
    if (!weekRepairInReach(w)) return WEEK_COPY.unreachable(p.active, p.target);
    if (w.weeks > 0) return WEEK_COPY.repairable(w.weeks, p.active, p.target);
  }
  if (w.weeks === 0) return WEEK_COPY.firstWeek(p.active, p.target);
  return WEEK_COPY.onTrack(w.weeks, p.active, p.target);
}

// ─── Rehearse suggestion ─────────────────────────────────────────────────────

// THE suggestion lives in ./suggestion (dependency-light, so the graph's home
// camera can name the same position without loading this module); re-exported
// for every screen caller.
export { pickSuggestion, type RehearseSuggestion, type SuggestionInputs } from './suggestion';

// ─── Focus areas ─────────────────────────────────────────────────────────────

/**
 * The positions of the weekly theme in force at `nowIso` (§7 "Weekly
 * theme"), in the theme's order, each with its cards — own and entries
 * (`inTheme`) — and how many of them SM-2 has due. Review cards only
 * (`reviewCards`: no reference page). [] with no theme ever chosen.
 */
export function buildFocusAreas(
  inputs: Pick<TodayInputs, 'positions' | 'techniques' | 'srsStates' | 'weeklyThemes'>,
  nowIso: string,
): FocusAreaModel[] {
  const theme = activeTheme(
    inputs.weeklyThemes ?? [],
    livePositionIds(inputs.positions),
    new Date(nowIso),
  );
  if (theme === null) return [];
  const cards = reviewCards(inputs);
  const srsByTech = new Map(inputs.srsStates.map((s) => [s.technique_id, s]));
  const nameOf = new Map(inputs.positions.map((p) => [p.id, p.name]));
  return theme.positionIds.map((positionId) => {
    const scope = new Set([positionId]);
    const matched = cards.filter((t) => inTheme(t, scope));
    return {
      name: nameOf.get(positionId) ?? positionId,
      positionId,
      dueCount: matched.filter((t) => isDue(srsByTech.get(t.id), nowIso)).length,
      totalCount: matched.length,
    };
  });
}

// ─── Fading areas (Phase 3 spec §2.6) ────────────────────────────────────────

export interface FadingArea {
  /** Raw position id. */
  positionId: string;
  name: string;
  /** Mean retrievability over the position's REVIEWED techniques, 0..1. */
  meanR: number;
  reviewedCount: number;
  dueCount: number;
  totalCount: number;
  /**
   * A ~5-minute Review session scoped to the position (never `mix=1`: one
   * position) — only for a position IN the weekly theme: the theme is the only
   * review, so outside it the row is the score alone (null).
   */
  rescueHref: string | null;
}

/**
 * The `n` positions whose reviewed techniques have faded most. The mean runs
 * over REVIEWED techniques only (`repetitions > 0`): a never-reviewed card
 * reads r = 1 and would mask decay, and "not started" is not "fading" — a
 * position with nothing reviewed is skipped. `evaluated` counts the positions
 * that had something reviewed, so the screen can tell "no data" (0 → panel
 * absent) from "nothing fading" (areas [] with evaluated > 0). Review cards
 * only: a reference page's old SRS history never reads as fading.
 * `nowIso` must be the screen's wall clock, never Date.now() inside a query.
 */
export function fadingAreas(
  inputs: SuggestionInputs,
  nowIso: string,
  n = 3,
  threshold = 0.9,
  themePositions?: ReadonlySet<string>,
): { areas: FadingArea[]; evaluated: number } {
  const srsByTech = new Map(inputs.srsStates.map((s) => [s.technique_id, s]));
  const byPosition = new Map<string, TechniqueRow[]>();
  for (const t of reviewCards(inputs)) {
    const list = byPosition.get(t.position_id);
    if (list === undefined) byPosition.set(t.position_id, [t]);
    else list.push(t);
  }

  const measured: FadingArea[] = [];
  for (const p of inputs.positions) {
    if (p.deleted_at !== null) continue;
    const techniques = byPosition.get(p.id);
    if (techniques === undefined) continue;
    const reviewed = techniques.filter((t) => (srsByTech.get(t.id)?.repetitions ?? 0) > 0);
    if (reviewed.length === 0) continue;
    const meanR =
      reviewed.reduce((sum, t) => sum + retrievability(srsByTech.get(t.id), nowIso), 0) /
      reviewed.length;
    const dueCount = techniques.filter((t) => isDue(srsByTech.get(t.id), nowIso)).length;
    const position = encodeURIComponent(p.id);
    measured.push({
      positionId: p.id,
      name: p.name,
      meanR,
      reviewedCount: reviewed.length,
      dueCount,
      totalCount: techniques.length,
      rescueHref:
        themePositions !== undefined && !themePositions.has(p.id)
          ? null
          : dueCount > 0
            ? `/review?position=${position}`
            : `/review?position=${position}&all=1&cap=6`,
    });
  }

  const areas = measured
    .filter((a) => a.meanR < threshold)
    .sort(
      (a, b) => a.meanR - b.meanR || b.totalCount - a.totalCount || a.name.localeCompare(b.name),
    )
    .slice(0, n);
  return { areas, evaluated: measured.length };
}

// ─── Yesterday's captures (Phase 3 spec §2.7) ────────────────────────────────

/** Morning = before 12:00 local — the window the "Yesterday's captures" card shows in. */
export function isMorning(now: Date): boolean {
  return now.getHours() < 12;
}

export interface YesterdayCapture {
  kind: 'inbox' | 'technique';
  /** Raw id (inbox ULID or technique id). */
  id: string;
  title: string;
}

export interface YesterdaysCaptures {
  count: number;
  /** Every capture, inbox items first (newest first), then techniques by name. */
  items: YesterdayCapture[];
  /**
   * `/review?ids=…&ids=…` (repeated param) over yesterday's review cards — in
   * the weekly theme only, when a theme is given (the others wait for theirs)
   * — or null.
   */
  reviewHref: string | null;
  /** `/inbox` when any inbox item is listed, else null. */
  inboxHref: string | null;
}

/** Descending code-point order (ISO timestamps, ULIDs): newest first. */
function newestFirst(a: string, b: string): number {
  return a < b ? 1 : a > b ? -1 : 0;
}

/** First non-blank line of a capture, whitespace-collapsed, cut to `max` characters. */
function firstLine(text: string, max: number): string {
  const line =
    text
      .split('\n')
      .map((l) => l.trim().replace(/\s+/gu, ' '))
      .find((l) => l !== '') ?? '';
  if (line === '') return '(empty note)';
  // Never half a surrogate pair (shared/clip.ts): a cut pair shows as "�"
  // (a skin-tone or ZWJ emoji can still lose its tail).
  return line.length <= max ? line : `${headUnits(line, max - 1).trimEnd()}…`;
}

/**
 * Last night's captures, offered the next MORNING only (null after noon or
 * when there are none). Inbox items (any status but discarded, not deleted)
 * come first — they carry the same-night notes; then alive techniques whose
 * `created_at` falls on yesterday's local day (their merge time, not the
 * capture time — accepted). Yesterday is a local-calendar step back from
 * `now`, then the shared day key. A reference page created yesterday is
 * listed (it was captured) but never in `reviewHref`: it is not a card.
 */
export function yesterdaysCaptures(
  inbox: readonly InboxItemRow[],
  techniques: readonly TechniqueRow[],
  positions: readonly PositionRow[],
  now: Date,
  themeCardIds?: ReadonlySet<string>,
): YesterdaysCaptures | null {
  if (!isMorning(now)) return null;
  const yKey = localDayKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1));
  const onYesterday = (iso: string): boolean => localDayKey(new Date(iso)) === yKey;

  const inboxRows = inbox
    .filter((i) => i.deleted_at === null && i.status !== 'discarded' && onYesterday(i.created_at))
    .sort((a, b) => newestFirst(a.created_at, b.created_at) || newestFirst(a.id, b.id));
  const techRows = aliveTechniques({ positions, techniques })
    .filter((t) => onYesterday(t.created_at))
    .sort((a, b) => a.name.localeCompare(b.name));
  const reviewRows = techRows.filter(
    (t) => isReviewCard(t) && (themeCardIds === undefined || themeCardIds.has(t.id)),
  );

  const items: YesterdayCapture[] = [
    ...inboxRows.map((i) => ({
      kind: 'inbox' as const,
      id: i.id,
      title: firstLine(i.raw_text, 80),
    })),
    ...techRows.map((t) => ({ kind: 'technique' as const, id: t.id, title: t.name })),
  ];
  if (items.length === 0) return null;
  return {
    count: items.length,
    items,
    reviewHref:
      reviewRows.length > 0
        ? `/review?${reviewRows.map((t) => `ids=${encodeURIComponent(t.id)}`).join('&')}`
        : null,
    inboxHref: inboxRows.length > 0 ? '/inbox' : null,
  };
}

// ─── Copy ────────────────────────────────────────────────────────────────────

/**
 * Today's words, in one table so tests/copy-lint.test.ts can lint every
 * string (no loss framing, no fire). The drill card has its own (DRILL_COPY).
 */
export const TODAY_COPY = {
  /** What the tab bar and the browser call the page. */
  page: 'Today',
  /** The page's title: what kind of day it is, the date over it. */
  trainingDay: 'Training day',
  restDay: 'Rest day',

  /** The name of the week's sign, whatever it shows (the browser scripts wait on it). */
  hero: 'Today’s reviews',
  week: 'This week',
  /** A week with no pick yet: last week's theme carries on until one is made. */
  newWeek: 'New week',
  keepAsk: 'Keep this theme?',
  keepTheme: 'Keep',
  changeTheme: 'Change',
  dueCount: (n: number): string => `${n} due`,
  /** The line's name, before its "9 of 17". */
  trackLabel: 'Cards asked this week',
  allDone: (total: number): string => (total === 1 ? 'Its one card is done' : `All ${total} done`),
  doneToday: (k: number): string => `${k} today`,
  noCards: 'No card in it yet. Add a technique, or change the theme.',
  reviewQueue: (n: number): string => `Review ${countNoun(n, 'card')}`,
  reviewAhead: 'Review ahead',
  pickTitle: 'Pick this week’s theme',
  pickBody:
    'Review follows one theme a week: the positions you pick and the cards that lead into them.',
  pickAction: 'Pick a theme',
  keepFailed: 'The theme was not kept. Try again.',

  drillTraining: 'Tonight’s drill',
  drillRest: 'Rehearse today',

  /** The ways to what waits elsewhere: the Rules, the Inbox. */
  waiting: 'Also waiting',

  fadingTitle: 'What’s fading',
  fadingOk: 'Nothing: every area holds at 90% or more.',
  fadingScore: (share: number): string => `${Math.round(share * 100)}%`,
  fadingCounts: (a: Pick<FadingArea, 'dueCount' | 'totalCount'>): string =>
    `${a.dueCount} due · ${a.totalCount} total`,
  rescue: '5-min rescue',

  yesterdayTitle: (k: number): string => `Yesterday’s captures (${k})`,
  reviewThem: 'Review them',
  openInbox: 'Open inbox',

  emptyTitle: 'Your gameplan is empty',
  emptyBody: 'Write down what you learned on the mat. Your notes become the cards you review here.',
  emptyAction: 'Capture a note',
} as const;

// ─── Assembly ────────────────────────────────────────────────────────────────

/**
 * Everything Today renders, derived from the loaded rows and ONE wall-clock
 * `now` (T-9). `target` is the weekly target (settingsStore.weeklyTarget);
 * omitted, it is the default (4 training days + 1).
 */
export function buildTodayModel(
  inputs: TodayInputs,
  now: Date,
  target: number = DEFAULT_WEEKLY_TARGET,
): TodayModel {
  const nowIso = now.toISOString();
  const cards = reviewCards(inputs);

  // The weekly theme (§7): the sign's button is today's theme queue — the
  // same count as the tab bar's badge (`countThemeQueue`).
  const state = themeState({ ...inputs, weeklyThemes: inputs.weeklyThemes ?? [] }, now);
  const queueCount = themeQueueCards(state, inputs.srsStates, nowIso).length;
  const themeIds = new Set(state.cards.map((t) => t.id));
  // Same population as the queue: only reviews of live THEME cards count as
  // done today — a review of a since-deleted technique, of a page since made
  // a reference, or of a card outside the theme (a graph quiz) must not
  // inflate today's progress.
  const reviewedTodayCount = new Set(
    inputs.reviews
      .filter((r) => themeIds.has(r.technique_id) && isSameLocalDay(r.reviewed_at, nowIso))
      .map((r) => r.technique_id),
  ).size;
  const positionNames = new Map(inputs.positions.map((p) => [p.id, p.name]));
  const theme: TodayTheme | null =
    state.theme === null
      ? null
      : {
          names: state.theme.positionIds.map((id) => positionNames.get(id) ?? id),
          positionIds: state.theme.positionIds,
          carried: state.theme.carried,
          asked: state.asked.size,
          total: state.cards.length,
        };
  const themePositions = new Set(state.theme?.positionIds ?? []);
  const days = activityDays(inputs.reviews, inputs.rehearsals);
  const week = weeksOnTrack(days, now, target);
  const suggestion = pickSuggestion(inputs, nowIso);

  return {
    totalTechniques: cards.length,
    queueCount,
    reviewedTodayCount,
    theme,
    suggestion,
    focusAreas: buildFocusAreas(inputs, nowIso),
    week,
    weekLine: weekLine(week),
    // The same suggestion feeds the Rehearse default picker and the Review
    // summary's fallback, so all three name the same technique.
    drill:
      suggestion === null
        ? null
        : drillPlan(suggestion.technique, suggestion.positionName, suggestion.due),
    fading: fadingAreas(inputs, nowIso, 3, 0.9, themePositions),
    yesterday: yesterdaysCaptures(
      inputs.inbox ?? [],
      inputs.techniques,
      inputs.positions,
      now,
      themeIds,
    ),
  };
}
