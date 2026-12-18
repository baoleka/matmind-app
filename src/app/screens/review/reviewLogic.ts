/**
 * [F5] Review session pure logic (SPEC §7) — no IO, unit tested in
 * tests/f5-review.test.ts.
 *
 * Session builder semantics:
 * - due session: cards with next_review <= now (or no srs row — new card),
 *   ordered by overdue-ness (most overdue first = ascending next_review,
 *   missing srs row sorts first: a brand-new card is maximally overdue);
 * - review-ahead (?all=1): EVERY card, soonest next_review first.
 *
 * Grade labels follow legacy tools/quiz.py anchors (0=blackout, 3=correct
 * with difficulty, 5=perfect recall — captioned 'Easy', plan §3.2).
 *
 * Phase 3 (spec §2.3–2.4): opt-in interleaving (`?mix`), `?cap` / `?ids`
 * queue options, the situation-first card front (`cardFront`) and the
 * session summary's insights (`sessionInsights`, `agreement`, `SUMMARY_COPY`).
 *
 * Weekly theme (owner decision 2026-10-08, SPEC §7 "Weekly theme"): with the
 * `theme` queue option every pool holds theme cards only — the due pool is
 * the weekly queue (`inThemeQueue`: due OR not yet asked this week), `?all=1`
 * reviews ahead INSIDE the theme, and `?ids` / `?position` narrow it. The
 * screen always passes a theme (an empty one queues nothing); without the
 * option the pre-theme behaviour is kept byte for byte, for the pure tests.
 */
import { GRADE_LABELS } from '../../../shared/constants';
import { countNoun } from '../../../shared/plural';
import { hasTrigger, situationFor } from '../../../shared/situation';
import type { Situation } from '../../../shared/situation';
import { parisDayKey } from '../../../shared/day';
import { localDayKey, masteryLine, masteryProgress } from '../../../shared/srs';
import type { MasteryProgress } from '../../../shared/srs';
import { localMidnightOf } from '../../../shared/day';
import type {
  PositionRow,
  ReviewLogRow,
  SrsStatus,
  TechniqueRow,
  WeeklyThemeRow,
} from '../../../shared/types';
import {
  activeTheme,
  askedSince,
  inTheme,
  themeWeekStartIso,
  type ActiveTheme,
} from '../../../shared/weeklyTheme';

// The theme's one-line name lives with the rule (Today shows it too).
export { themeLabel } from '../../../shared/weeklyTheme';
// "in 3 days": shared with the technique header and the map (shared/when.ts).
export { formatNextDue, localDayDiff } from '../../../shared/when';
import { techniqueEditPath, techniquePath } from '../../nav';
import { drillPlan, type DrillPlan, type DrillTechnique } from '../today/drillPlan';
import { inThemeQueue, livePositionIds } from '../today/dueCount';

// Structural subset of repo.CardEntry so this module stays IO-free and the
// tests need no Dexie.
export interface QueueCard {
  technique: {
    id: string;
    name: string;
    /** Interleaving key (`?mix`); a card without one is never "same position" as one with. */
    position_id?: string;
    /** Confusables pairing key (`?mix`): same type, other position. */
    type?: string | null;
    /** Weekly theme entries (`inTheme`): the position it leads into. */
    leads_to?: string | null;
  };
  /**
   * LEFT JOIN — undefined means no srs row yet: treat as new/most overdue.
   * `last_review` (when the row was last advanced) tells whether the read
   * already holds a session's grade (`gradeReflected`).
   */
  srs: { next_review: string; last_review?: string | null } | undefined;
}

/** Due = no srs row yet OR next_review has passed (legacy queue semantics). */
export function isCardDue(card: QueueCard, nowIso: string): boolean {
  return card.srs === undefined || card.srs.next_review <= nowIso;
}

/** Missing srs row sorts as most overdue ('' < every ISO timestamp). */
export function queueSortKey(card: QueueCard): string {
  return card.srs?.next_review ?? '';
}

/** The weekly theme a queue is planned under (SPEC §7 "Weekly theme"). */
export interface QueueTheme {
  /** The theme's live positions. EMPTY = no theme chosen yet: nothing is queued. */
  positionIds: ReadonlySet<string>;
  /** Theme cards asked since this week's local Monday 00:00 (`themeState().asked`). */
  asked: ReadonlySet<string>;
}

/** The weekly theme's raw inputs, loaded in the SAME tagged emission as the cards. */
export interface ReviewThemeInputs {
  rows: readonly WeeklyThemeRow[];
  positions: readonly PositionRow[];
  /** review_log rows since the local Monday of the QUERY's time: a superset for any later `now`. */
  reviews: readonly Pick<ReviewLogRow, 'technique_id' | 'reviewed_at'>[];
}

/** The weekly theme one Review render plans under. */
export interface ReviewTheme {
  /** The theme in force, or null when none was ever chosen. */
  active: ActiveTheme | null;
  /** The queue rule's input (an empty set without a theme: nothing is queued). */
  theme: QueueTheme;
  /** The theme positions' names, in the theme's (id) order. */
  names: string[];
  /** Where `theme.asked` starts (`themeWeekStartIso`): a session's own grades count from the same cut. */
  askedSinceIso: string;
}

/**
 * The weekly theme for the week starting `weekStart` (a Monday key), from
 * the emission's raw inputs — computed at render time, never at query time,
 * so an emission read on Sunday never carries last week's "asked" set into
 * Monday. Only the week matters: the theme in force and the asked cut are
 * the same at any instant of it.
 */
export function reviewThemeFor(
  inputs: ReviewThemeInputs | undefined,
  weekStart: string,
): ReviewTheme {
  const monday = localMidnightOf(weekStart);
  const askedSinceIso = themeWeekStartIso(monday);
  if (inputs === undefined) {
    return {
      active: null,
      theme: { positionIds: new Set(), asked: new Set() },
      names: [],
      askedSinceIso,
    };
  }
  const active = activeTheme(inputs.rows, livePositionIds(inputs.positions), monday);
  const nameOf = new Map(inputs.positions.map((p) => [p.id, p.name]));
  return {
    active,
    theme: {
      positionIds: new Set(active?.positionIds ?? []),
      asked: askedSince(inputs.reviews, askedSinceIso),
    },
    names: (active?.positionIds ?? []).map((id) => nameOf.get(id) ?? id),
    askedSinceIso,
  };
}

/** The card is in the theme: filed under a theme position or leading into one. */
export function isThemeCard(card: QueueCard, theme: QueueTheme): boolean {
  return inTheme(
    { position_id: card.technique.position_id ?? '', leads_to: card.technique.leads_to ?? null },
    theme.positionIds,
  );
}

/** Queue options from the URL (`?mix`, `?cap`, `?ids`) — all optional (spec §2.3). */
export interface QueueOptions {
  /** Interleave positions (`?mix=1` or the stored preference). */
  interleave?: boolean;
  /** While interleaving, prefer a same-type card from another position next. */
  confusables?: boolean;
  /** Keep only the first `cap` cards (after mixing); ignored unless > 0. */
  cap?: number;
  /**
   * Exactly these techniques ("all" semantics: non-due cards included);
   * unknown ids are ignored. Overrides the due / `all` pool.
   */
  ids?: readonly string[];
  /**
   * The weekly theme: every pool keeps theme cards only, and the due pool is
   * the weekly queue (due OR not asked this week). Undefined = no theme rule
   * (the pre-theme queue); the screen always sets it.
   */
  theme?: QueueTheme;
}

/**
 * Build the session queue (§7). Never mutates the input. Ties break on
 * technique name so the order is stable across devices. Without `options`
 * this is byte-for-byte the pre-Phase-3 behaviour: pool → sort. With them:
 * theme → pool (`ids` wins over `all`) → sort → interleave → cap, in that
 * order. Under a theme, a card not yet asked this week sorts by its own
 * next_review like any other: the overdue ones still come first.
 */
export function buildQueue<T extends QueueCard>(
  cards: readonly T[],
  nowIso: string,
  all: boolean,
  options: QueueOptions = {},
): T[] {
  const { ids, theme } = options;
  const scope = theme === undefined ? cards : cards.filter((card) => isThemeCard(card, theme));
  let pool: T[];
  if (ids !== undefined) {
    const idSet = new Set(ids);
    pool = scope.filter((card) => idSet.has(card.technique.id));
  } else if (all) {
    pool = [...scope];
  } else {
    pool = scope.filter((card) =>
      theme === undefined
        ? isCardDue(card, nowIso)
        : inThemeQueue(card.technique.id, card.srs, theme.asked, nowIso),
    );
  }
  const sorted = pool.sort((a, b) => {
    const ka = queueSortKey(a);
    const kb = queueSortKey(b);
    if (ka !== kb) return ka < kb ? -1 : 1;
    return a.technique.name.localeCompare(b.technique.name);
  });
  const mixed =
    options.interleave === true ? interleave(sorted, options.confusables === true) : sorted;
  return options.cap !== undefined && options.cap > 0 ? mixed.slice(0, options.cap) : mixed;
}

/** Interleaving key: a missing position_id is '' (never "same" as a real one). */
function positionOf(card: QueueCard): string {
  return card.technique.position_id ?? '';
}

/**
 * Greedy interleave of an already-sorted queue (spec §2.3, learning D10):
 * each next card is the FIRST remaining one (so urgency order is kept as far
 * as possible) that is from another position than the previous card — and,
 * with `confusables`, preferably one of the SAME type from another position
 * (discrimination practice: "sweep here or sweep there?"). When no such card
 * remains, the next in sorted order follows. Deterministic; a single-position
 * queue comes back in sorted order unchanged. Never mutates the input.
 */
export function interleave<T extends QueueCard>(sorted: readonly T[], confusables: boolean): T[] {
  const pool = [...sorted];
  const out: T[] = [];
  while (pool.length > 0) {
    const prev = out.at(-1);
    let index = -1;
    if (prev !== undefined && confusables) {
      const prevType = prev.technique.type;
      index = pool.findIndex(
        (card) =>
          positionOf(card) !== positionOf(prev) &&
          card.technique.type != null &&
          card.technique.type === prevType,
      );
    }
    if (index < 0 && prev !== undefined) {
      index = pool.findIndex((card) => positionOf(card) !== positionOf(prev));
    }
    const [next] = pool.splice(Math.max(index, 0), 1);
    if (next !== undefined) out.push(next);
  }
  return out;
}

// ─── Session freezing (§7 frozen queue) ──────────────────────────────────────

/**
 * One liveQuery emission, tagged with the ?position it was loaded for.
 * dexie-react-hooks keeps returning the PREVIOUS result while re-querying
 * after a dep change — the tag is how the screen tells a fresh emission from
 * a stale one.
 */
export interface CardsEmission<T extends QueueCard = QueueCard> {
  positionKey: string;
  cards: readonly T[];
}

export interface SessionPlanArgs<T extends QueueCard> {
  emission: CardsEmission<T> | undefined;
  /** Current ?position ('' when unfiltered) — must match the emission tag. */
  positionKey: string;
  /** Freeze identity: the full URL state, built by `sessionKeyFor`. */
  sessionKey: string;
  /** Key of the currently frozen session, when one matches the URL. */
  activeSessionKey: string | null;
  nowIso: string;
  all: boolean;
  /** `?mix` / `?cap` / `?ids` — passed straight to `buildQueue`. */
  options?: QueueOptions;
  /**
   * The last session's grades (the screen keeps them until the next freeze),
   * laid over the emission where it does not hold them (`withSessionGrades`)
   * and counted as asked from `askedSinceIso` (`withSessionAsked`).
   */
  graded?: readonly SessionGrade[];
  /** Where the theme's asked set starts (`ReviewTheme.askedSinceIso`). */
  askedSinceIso?: string;
}

/**
 * Decide whether to freeze a NEW session queue. Returns null to leave things
 * as they are. Guards, in order:
 * - no emission yet, or one tagged with the PREVIOUS filter → wait (an
 *   in-place ?position change must never freeze the stale set);
 * - a session already frozen for this exact URL state → keep it;
 * - an EMPTY queue (fresh install mid-bootstrap, zero due) → never freeze —
 *   the live zero/empty states stay in charge and un-stick on their own.
 *
 * The emission may not hold the last session's grades: its query has not
 * re-run since the last one (the midnight re-plan of a summary finished at
 * 23:59:59). Those grades are laid over it to decide what is due and in
 * which order (`sessionView` — the view the screen shows its states from
 * too), so a card just graded never joins a due queue again (its second
 * grade would advance SM-2 again the next day), and the plan never waits
 * for the read. Review ahead (`all`) and `ids` still hold every card they
 * name, a card just graded included: its next grade only logs. The frozen
 * cards are the emission's own (review round 5).
 */
export function planSession<T extends QueueCard>(
  args: SessionPlanArgs<T>,
): { key: string; cards: T[] } | null {
  const { emission, positionKey, sessionKey, activeSessionKey, nowIso, all, options } = args;
  if (emission === undefined || emission.positionKey !== positionKey) return null;
  if (activeSessionKey === sessionKey) return null;
  const graded = args.graded ?? [];
  const view = sessionView(emission.cards, options?.theme, graded, args.askedSinceIso);
  const queue = buildQueue(view.cards, nowIso, all, {
    ...options,
    ...(view.theme !== undefined ? { theme: view.theme } : {}),
  });
  if (queue.length === 0) return null;
  const own = new Map(emission.cards.map((card) => [card.technique.id, card]));
  return { key: sessionKey, cards: queue.flatMap((card) => own.get(card.technique.id) ?? []) };
}

/** A grade as the live read is checked against it (a `SessionResult`'s part). */
export type SessionGrade = Pick<
  SessionResult,
  'techniqueId' | 'advanced' | 'nextReview' | 'reviewedAt'
>;

/**
 * Whether the live read already holds a session's grade: the card is gone
 * from it (nothing left to plan or count), the grade only logged
 * (`recordReview` left its srs row alone, so the row is as current as the
 * grade), or its srs row was advanced at or after the grade (`last_review`:
 * this grade folded, or a later one from another device) — or on the grade's
 * own Paris day: an earlier grade of that day, from the other device, counted
 * instead (the fold's one advance per card per Paris day), so the live row is
 * the grade's final outcome. Without that, a mounted Review kept the grade's
 * stale schedule for good (max review round 1 of the mediums, M2). A live
 * read lags a commit until its query re-runs (review round 5; sync never
 * leaves a row behind a grade not pushed yet: it refolds the pending grade
 * in, §4).
 */
export function gradeReflected(card: QueueCard | undefined, grade: SessionGrade): boolean {
  if (card === undefined || !grade.advanced) return true;
  const last = card.srs?.last_review;
  if (last === undefined || last === null) return false;
  return last >= grade.reviewedAt || parisDayKey(last) === parisDayKey(grade.reviewedAt);
}

/**
 * THE view of the queue a Review screen plans and shows from: the live cards
 * with the last session's grades laid over them where the read lags them
 * (`withSessionGrades`), and the theme with those grades counted as asked
 * (`withSessionAsked`). The plan (`planSession`), the summary
 * (`summaryQueueModel`) and every state the screen shows without a session
 * read it, so none of them can see a queue another one does not — a gate on
 * the raw cards would show a spinner for a queue the plan sees empty.
 */
export function sessionView<T extends QueueTheme | undefined>(
  cards: readonly QueueCard[],
  theme: T,
  grades: readonly SessionGrade[],
  askedSinceIso: string | undefined,
): { cards: QueueCard[]; theme: T } {
  return {
    cards: withSessionGrades(cards, grades),
    theme: (theme === undefined || askedSinceIso === undefined
      ? theme
      : withSessionAsked(theme, grades, askedSinceIso)) as T,
  };
}

/**
 * The theme with the session's grades made since `askedSinceIso` counted as
 * asked — the cut and the rule (`askedSince`) the theme's own asked set was
 * built with, so a read that lags the grades never queues them again.
 */
export function withSessionAsked(
  theme: QueueTheme,
  grades: readonly SessionGrade[],
  askedSinceIso: string,
): QueueTheme {
  const graded = askedSince(
    grades.map((grade) => ({ technique_id: grade.techniqueId, reviewed_at: grade.reviewedAt })),
    askedSinceIso,
  );
  return graded.size === 0 ? theme : { ...theme, asked: new Set([...theme.asked, ...graded]) };
}

/**
 * The live cards with the session's grades laid over them where the read
 * does not hold them yet (`gradeReflected`): such a card takes its grade's
 * `nextReview`. A grade the read has moved past is never laid over it — a
 * later grade on another device, synced since, wins. Other cards are
 * returned as they are.
 */
export function withSessionGrades(
  cards: readonly QueueCard[],
  grades: readonly SessionGrade[],
): QueueCard[] {
  const byId = new Map(grades.map((grade) => [grade.techniqueId, grade]));
  return cards.map((card) => {
    const grade = byId.get(card.technique.id);
    if (grade === undefined || grade.nextReview === null || gradeReflected(card, grade)) {
      return card;
    }
    return {
      ...card,
      srs: { ...card.srs, next_review: grade.nextReview, last_review: grade.reviewedAt },
    };
  });
}

/**
 * The frozen queue without the card at `index`, the one on show: a card that
 * stopped being a review card mid-session (made a reference page, deleted,
 * on another device or in another tab, §3) is skipped, never asked or graded.
 * Only that exact card goes (`index` must still hold `id`, else the queue comes
 * back as it is), so the cards already graded, which precede it, keep their
 * places and the session's results stay aligned. Null when nothing was graded
 * and nothing is left to ask: the session is dropped, and the screen plans
 * again from the live cards (or shows its live empty states).
 */
export function skipSessionCard<T extends QueueCard>(
  cards: readonly T[],
  index: number,
  id: string,
): readonly T[] | null {
  if (cards[index]?.technique.id !== id) return cards;
  const rest = [...cards.slice(0, index), ...cards.slice(index + 1)];
  return rest.length === 0 ? null : rest;
}

/** What the Review screen knows about the card on show when it decides a skip (`skipPlan`). */
export interface SkipInputs<T extends QueueCard> {
  /** The frozen session's queue. */
  cards: readonly T[];
  /** The card on show: `results.length`. */
  index: number;
  /** The tagged live read "is it still a review card?" (undefined while none arrived). */
  read: { id: string; isCard: boolean } | undefined;
  /** The card `recordReview` refused (`NotAReviewCardError`) in this session, or null. */
  refusedId: string | null;
  /** The screen's live card list (the key-matched emission) still holds the card on show. */
  listed: boolean;
  /** A grade is in flight: it settles first (a refusal then feeds `refusedId`). */
  grading: boolean;
}

/**
 * The one skip decision for the card on show (§7 Review), for both signs that
 * it stopped being a review card: a tagged live read made FOR it says no, or
 * `recordReview` refused its grade. Either way the skip waits until the
 * screen's live card list no longer holds it (`listed`), so a session emptied
 * by the skip is planned again from a list without the card. A refusal comes
 * back BEFORE that list re-reads (the grade's transaction was queued ahead of
 * the live query), so skipping on the refusal itself would re-freeze the card
 * from the stale list, and ask it again. Only a read made for that card
 * counts: dexie-react-hooks keeps returning the previous card's answer while
 * the new query runs, and the previous card's `false` must never skip the
 * next one. Never while a grade is in flight.
 *
 * Returns the queue to freeze (`cards: null` drops the session, as
 * `skipSessionCard`), or null when nothing is to be skipped or the skip would
 * change nothing, so the screen toasts only a real skip.
 */
export function skipPlan<T extends QueueCard>(
  inputs: SkipInputs<T>,
): { cards: readonly T[] | null } | null {
  const { cards, index, read, refusedId, listed, grading } = inputs;
  const id = cards[index]?.technique.id;
  if (id === undefined || grading || listed) return null;
  const readSaysNo = read !== undefined && read.id === id && !read.isCard;
  if (!readSaysNo && refusedId !== id) return null;
  const next = skipSessionCard(cards, index, id);
  return next === cards ? null : { cards: next };
}

/** Everything that identifies a frozen session: the review URL state (spec §2.3). */
export interface SessionKeyParts {
  /** `?position` ('' when unfiltered). */
  positionKey: string;
  /** `?all=1` review-ahead. */
  all: boolean;
  /** The EFFECTIVE mix (`?mix` param ?? stored preference). */
  mix: boolean;
  /** `parseCap(?cap)`. */
  cap: number | null;
  /** The repeated `?ids` params, in any order. */
  ids: readonly string[];
  /**
   * The weekly theme's live position ids, in any order — NOT its week: Keep
   * on a carried theme and the Monday rollover leave the key (and a running
   * session) alone; a real change of positions, local or pulled, re-plans.
   */
  theme?: readonly string[];
}

/**
 * The frozen-session identity: a change to any part re-plans, the same URL
 * state never does. `ids` (and the theme's ids) are order-insensitive
 * (sorted). Each text part is percent-encoded so the `::` / `,` separators
 * can never occur inside one — `['a,b']` and `['a','b']` stay distinct keys
 * (sanitizeId keeps commas and colons). For plain sanitized ids this is
 * exactly `${positionKey}::${all}::${mix}::${cap ?? ''}::${sorted ids joined
 * by ','}`, plus `::${sorted theme ids joined by ','}` when a theme is set.
 */
export function sessionKeyFor(p: SessionKeyParts): string {
  const ids = [...p.ids].sort().map(encodeURIComponent).join(',');
  const position = encodeURIComponent(p.positionKey);
  const key = `${position}::${p.all ? 1 : 0}::${p.mix ? 1 : 0}::${p.cap ?? ''}::${ids}`;
  if (p.theme === undefined) return key;
  return `${key}::${[...p.theme].sort().map(encodeURIComponent).join(',')}`;
}

/**
 * The local day a FINISHED session belongs to: the day it ended, from the
 * events' own instants — its last grade's (`reviewedAt`, the instant
 * `recordReview` stamped) or, when a skip ended it later, that skip's
 * (`skippedAt`) — never the render clock's, which may not have caught up
 * with a sleep yet when the session ends (review round 5). Undefined while
 * nothing is graded.
 */
export function finishedDay(
  results: readonly Pick<SessionResult, 'reviewedAt'>[],
  skippedAt?: string,
): string | undefined {
  const graded = results.at(-1)?.reviewedAt;
  if (graded === undefined) return undefined;
  const ended = skippedAt !== undefined && skippedAt > graded ? skippedAt : graded;
  return localDayKey(new Date(ended));
}

/**
 * A FINISHED session (its summary on show) is stale once the wall clock's
 * day is past the day it finished (`finishedDay`) — local midnight, a
 * refocus, a wake from sleep: on the plain URL today's queue — a new week's
 * whole theme included — replaces it (`replansStaleSummary`); elsewhere the
 * summary stays and offers it (`summaryQueueModel`). The day it FINISHED
 * counts, not the day it froze: a session frozen at 23:50 and finished at
 * 00:05 keeps its summary. STRICTLY past: a clock still on yesterday while
 * the last grade is today's (a sleep across midnight not noticed yet) never
 * makes the summary stale on the spot. A running session (`finishedOn`
 * undefined) is never dropped.
 */
export function finishedSessionIsStale(finishedOn: string | undefined, todayKey: string): boolean {
  return finishedOn !== undefined && finishedOn < todayKey;
}

/**
 * Whether a summary gives way to today's queue by itself, IN PLACE (no URL
 * write — a sheet's history entry may be current): only on the plain URL,
 * whose re-plan IS today's queue, and only once it is stale
 * (`finishedSessionIsStale`). A `reviewAhead` summary (`?all=1` or `?ids`)
 * stays — its own URL would re-ask the same pool — and offers today's queue
 * instead: the screen's ONE definition of "the plain URL" decides both.
 */
export function replansStaleSummary(p: {
  reviewAhead: boolean;
  finishedOn: string | undefined;
  todayKey: string;
}): boolean {
  return !p.reviewAhead && finishedSessionIsStale(p.finishedOn, p.todayKey);
}

/**
 * The effective mix (D10, OQ-11): the Mix pick of a re-plan IN PLACE when the
 * URL's query holds one — it carries the summary chip's choice the way "Keep
 * going" does, without writing `?mix`, so it wins over `?mix` too — else
 * `?mix` when present, else the stored preference. The screen keeps the pick
 * per query (`useMixChoice`): the first query change drops it for good.
 */
export function effectiveMix(
  mixParam: string | null,
  preference: boolean,
  pick: boolean | null,
): boolean {
  if (pick !== null) return pick;
  return mixParam !== null ? mixParam === '1' : preference;
}

/**
 * The summary's view of today's queue (review #4): the plain session of the
 * same filter (`ids` / `all` dropped, `?cap` kept — what its way on starts)
 * counted at `nowIso`. While it holds cards, "Next due" is today and the
 * summary offers it: a review-ahead or `ids` summary stays on show past
 * midnight, and cards come due during a session. Else "Next due" is the next
 * theme review (`nextThemeReviewIso`) — `nextReviewIso` either way, the
 * instant the screen asks the clock to wake at (`useClockWake`), so a card
 * that comes due while the summary is on show is offered then.
 *
 * The live read may not hold the session's last grades yet: those it does
 * not hold are laid over it (`withSessionGrades` — never one the read has
 * moved past, review round 5), and every grade since the theme's own asked
 * cut counts as asked (`withSessionAsked`) — exactly as `planSession` lays
 * them, so the count is the session its way on freezes. Without that, the
 * summary would flash "Review today's queue (1 card)" after every last
 * grade.
 */
export function summaryQueueModel(p: {
  cards: readonly QueueCard[];
  results: readonly SessionGrade[];
  nowIso: string;
  cap: number | null;
  theme: QueueTheme;
  /** Where the theme's asked set starts (`ReviewTheme.askedSinceIso`). */
  askedSinceIso: string;
  nextWeekIso: string;
}): { todayCount: number; nextDueIso: string | null; nextReviewIso: string | null } {
  const { cards, theme } = sessionView(p.cards, p.theme, p.results, p.askedSinceIso);
  const todayCount = sessionCount(cards, p.nowIso, false, p.cap, theme);
  const nextReviewIso = nextThemeReviewIso(cards, p.nowIso, theme, p.nextWeekIso);
  return { todayCount, nextDueIso: todayCount > 0 ? p.nowIso : nextReviewIso, nextReviewIso };
}

/**
 * The `?ids=` empty state's model: its copy and the counts of its two ways on
 * (`sessionCount`: both keep `?cap`, so both are capped like the queue they
 * start). Under a `?position=` filter the ids may be review cards of another
 * position, so the copy never claims they are not review cards at all.
 */
export function idsEmptyModel(
  cards: readonly QueueCard[],
  nowIso: string,
  cap: number | null,
  filtered: boolean,
  theme?: QueueTheme,
): { body: string; dueCount: number; aheadCount: number } {
  return {
    body: filtered ? SESSION_COPY.noIdsFilteredBody : SESSION_COPY.noIdsBody,
    dueCount: sessionCount(cards, nowIso, false, cap, theme),
    aheadCount: sessionCount(cards, nowIso, true, cap, theme),
  };
}

// ─── Another session of the same filter ──────────────────────────────────────

/** `prev` with `?mix` set to the choice — the one spelling of it: '1' mixed, '0' not. */
export function withMixParam(prev: URLSearchParams, mix: boolean): URLSearchParams {
  const params = new URLSearchParams(prev);
  params.set('mix', mix ? '1' : '0');
  return params;
}

/**
 * The URL query of another session of the same filter — every way on the
 * screen offers ("Keep going", "Review today's queue", the empty states'
 * "Review due" and "Review ahead"): `?ids` dropped, `?all=1` set or dropped,
 * `?position` and `?cap` kept, and `?mix` written when `mix` is given (the
 * summary's pick travels; the empty states' chip writes its own).
 * `sessionCount` counts what it starts.
 */
export function sessionParams(
  prev: URLSearchParams,
  next: { all: boolean; mix?: boolean },
): URLSearchParams {
  const params = new URLSearchParams(prev);
  params.delete('ids');
  if (next.all) params.set('all', '1');
  else params.delete('all');
  return next.mix === undefined ? params : withMixParam(params, next.mix);
}

/**
 * How many cards the session `sessionParams(…, { all })` starts holds: the
 * plain due pool (`all` false) or review ahead (`all` true) of the filter,
 * capped by `?cap`, inside the theme — the one count behind "Review due (N)",
 * "Review ahead (N)" and "Review today's queue (N)".
 */
export function sessionCount(
  cards: readonly QueueCard[],
  nowIso: string,
  all: boolean,
  cap: number | null,
  theme?: QueueTheme,
): number {
  const options: QueueOptions = { cap: cap ?? undefined };
  if (theme !== undefined) options.theme = theme;
  return buildQueue(cards, nowIso, all, options).length;
}

/** `?cap=<n>`: a positive integer, else null (no cap). */
export function parseCap(raw: string | null): number | null {
  if (raw === null) return null;
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : null;
}

/**
 * The card FRONT (situation first, plan §2 P8): "When <trigger>" — the
 * technique name is never part of it, the name is the answer. The one
 * exception is a trigger-less card, asked by name: "Key points of <name>?"
 * with the type as a hint (`situationFor`, owner decision 2026-09-28).
 */
export function cardFront(card: {
  technique: Pick<TechniqueRow, 'trigger' | 'type' | 'name'>;
}): Situation {
  return situationFor(card.technique);
}

/** Soonest strictly-future next_review across all cards (zero-due EmptyState). */
export function nextDueIso(cards: readonly QueueCard[], nowIso: string): string | null {
  let soonest: string | null = null;
  for (const card of cards) {
    const next = card.srs?.next_review;
    if (next !== undefined && next > nowIso && (soonest === null || next < soonest)) {
      soonest = next;
    }
  }
  return soonest;
}

/**
 * When the weekly queue next holds a card ("Theme done for today", the
 * summary's "Next due"): the soonest strictly-future next_review among the
 * theme's cards, or `nextWeekIso` — the next local Monday 00:00, when every
 * theme card is asked once more — whichever comes first. Null without a
 * theme card.
 */
export function nextThemeReviewIso(
  cards: readonly QueueCard[],
  nowIso: string,
  theme: QueueTheme,
  nextWeekIso: string,
): string | null {
  const themeCards = cards.filter((card) => isThemeCard(card, theme));
  if (themeCards.length === 0) return null;
  const soonest = nextDueIso(themeCards, nowIso);
  return soonest !== null && soonest < nextWeekIso ? soonest : nextWeekIso;
}

// ─── Grades ──────────────────────────────────────────────────────────────────

export interface GradeOption {
  quality: 0 | 1 | 2 | 3 | 4 | 5;
  label: string;
}

/**
 * Six labeled 0-5 buttons (§7), derived from the shared GRADE_LABELS so the
 * Review grade buttons and the self-test rating can never drift apart.
 */
export const GRADES: readonly GradeOption[] = GRADE_LABELS.map((label, quality) => ({
  quality: quality as GradeOption['quality'],
  label,
}));

// ─── Session results & summary ───────────────────────────────────────────────

export interface SessionResult {
  techniqueId: string;
  techniqueName: string;
  quality: number;
  /** false → advances=0, "logged — next review unchanged". */
  advanced: boolean;
  /** The card's next_review after grading (null when it had none). */
  nextReview: string | null;
  /**
   * When it was graded (`recordReview`'s `reviewed_at`): the weekly "asked"
   * cut, the day the session finished, whether the live read holds it.
   */
  reviewedAt: string;
  /** The AI check's suggested grade, when the recall was checked. */
  aiSuggestedQuality?: number;
  /** The FROZEN card's state before this grade (the honest before-state). */
  before?: { status: SrsStatus; intervalDays: number };
  /** The card's trigger, type, priority and cue, for the summary's drill card. */
  trigger?: string | null;
  type?: TechniqueRow['type'];
  priority?: TechniqueRow['priority'];
  cue?: string | null;
  /** The card's position name, for the summary's drill card. */
  positionName?: string;
  /** The card's position id, for the summary's "Add a trigger" editor link. */
  positionId?: string;
  /** The card's repetitions after this grade (`recordReview`), for the P12 tag. */
  repetitions?: number;
}

/** A session's results, tagged with the frozen session (`Session.key`) they belong to. */
export interface SessionResults {
  key: string | null;
  list: readonly SessionResult[];
}

/**
 * Append a grade's result to ITS session only. A grade resolves after its
 * transaction, and by then the learner may have started another session (the
 * Review tab, a filter): the grade is recorded, but it never lands in the new
 * session's results, where it would advance past a card never shown.
 */
export function appendResult(
  prev: SessionResults,
  key: string,
  result: SessionResult,
): SessionResults {
  return prev.key === key ? { key, list: [...prev.list, result] } : prev;
}

export interface SessionSummary {
  count: number;
  /** null when count is 0. */
  avgQuality: number | null;
  /** Lowest-quality result (first among ties) — "weakest technique". */
  weakest: SessionResult | null;
  advancedCount: number;
  loggedOnlyCount: number;
}

export function summarizeSession(results: readonly SessionResult[]): SessionSummary {
  let weakest: SessionResult | null = null;
  let sum = 0;
  let advancedCount = 0;
  for (const result of results) {
    sum += result.quality;
    if (result.advanced) advancedCount += 1;
    if (weakest === null || result.quality < weakest.quality) weakest = result;
  }
  return {
    count: results.length,
    avgQuality: results.length > 0 ? sum / results.length : null,
    weakest,
    advancedCount,
    loggedOnlyCount: results.length - advancedCount,
  };
}

// ─── Session insights (spec §2.4) ────────────────────────────────────────────

export interface InsightRow {
  techniqueId: string;
  name: string;
  quality: number;
  nextReview: string | null;
  /** The card was new before this grade (tagged "first review"). */
  firstReview: boolean;
  /**
   * P12 progress after this grade (Phase 5 spec §7, display only); null when
   * the result carries no `repetitions`.
   */
  mastery: MasteryProgress | null;
}

export interface SessionInsights {
  strengthened: InsightRow[];
  /** How many strengthened rows were cut by `max` ("+k more"). */
  strengthenedMore: number;
  faded: InsightRow[];
  /** How many faded rows were cut by `max`. */
  fadedMore: number;
  /** The session's weakest card (< 3), or the Today suggestion as a fallback. */
  drill: DrillPlan | null;
}

function insightRow(result: SessionResult): InsightRow {
  return {
    techniqueId: result.techniqueId,
    name: result.techniqueName,
    quality: result.quality,
    nextReview: result.nextReview,
    firstReview: result.before?.status === 'new',
    mastery:
      result.repetitions === undefined
        ? null
        : masteryProgress({ repetitions: result.repetitions }),
  };
}

/**
 * What the session changed, in session order:
 * - strengthened — ADVANCED grades ≥ 3 (a logged-only grade changed nothing);
 * - faded — every grade ≤ 2, advanced or logged-only (the recall did fail —
 *   the copy says "faded", never "failed");
 * - drill — the weakest card (lowest quality, first among ties, exactly
 *   `summarizeSession(results).weakest`) when it scored < 3, else the
 *   `fallback` suggestion (Today's pick), else null.
 * Lists are cut to `max` rows; the rest is counted in `*More`.
 */
export function sessionInsights(
  results: readonly SessionResult[],
  fallback: {
    technique: DrillTechnique;
    positionName: string | null;
    due: boolean;
  } | null,
  max = 5,
): SessionInsights {
  const limit = Math.max(0, max);
  const strengthened = results.filter((r) => r.advanced && r.quality >= 3).map(insightRow);
  const faded = results.filter((r) => r.quality <= 2).map(insightRow);
  const { weakest } = summarizeSession(results);
  let drill: DrillPlan | null = null;
  if (weakest !== null && weakest.quality < 3) {
    drill = drillPlan(
      {
        id: weakest.techniqueId,
        name: weakest.techniqueName,
        type: weakest.type ?? null,
        priority: weakest.priority ?? null,
        trigger: weakest.trigger ?? null,
        cue: weakest.cue ?? null,
      },
      weakest.positionName ?? null,
      // Just asked: it is not waiting for you now.
      false,
    );
  } else if (fallback !== null) {
    drill = drillPlan(fallback.technique, fallback.positionName, fallback.due);
  }
  return {
    strengthened: strengthened.slice(0, limit),
    strengthenedMore: Math.max(0, strengthened.length - limit),
    faded: faded.slice(0, limit),
    fadedMore: Math.max(0, faded.length - limit),
    drill,
  };
}

export interface SituationGapRow {
  techniqueId: string;
  name: string;
  /** The technique editor (`/library/<position>?edit=<id>`), where the trigger is set. */
  href: string;
}

export interface SituationGaps {
  rows: SituationGapRow[];
  /** How many rows were cut by `max` ("+k more"). */
  more: number;
}

/**
 * The session's cards that had NO situation to ask — a blank trigger, so the
 * front asked them by name ("Key points of <name>?", shared/situation.ts
 * `hasTrigger` / `situationFor`). Listed after the session with a link to
 * the editor, so each added trigger turns a name-first card into a
 * situation-first one. Session order, once
 * per technique; a result that does not carry its trigger (`undefined`) is
 * not claimed as a gap. Without a position id the link falls back to the
 * technique page. Cut to `max` rows; the rest is counted in `more`.
 */
export function situationGaps(results: readonly SessionResult[], max = 5): SituationGaps {
  const seen = new Set<string>();
  const gaps: SituationGapRow[] = [];
  for (const result of results) {
    if (result.trigger === undefined || hasTrigger({ trigger: result.trigger })) continue;
    if (seen.has(result.techniqueId)) continue;
    seen.add(result.techniqueId);
    gaps.push({
      techniqueId: result.techniqueId,
      name: result.techniqueName,
      href:
        result.positionId !== undefined
          ? techniqueEditPath(result.positionId, result.techniqueId)
          : techniquePath(result.techniqueId),
    });
  }
  const limit = Math.max(0, max);
  return { rows: gaps.slice(0, limit), more: Math.max(0, gaps.length - limit) };
}

/**
 * Self vs AI calibration over the AI-checked grades: `within1` of `n` self
 * grades landed within ±1 of the AI's suggestion. null when none was checked.
 */
export function agreement(
  results: readonly SessionResult[],
): { n: number; within1: number } | null {
  let n = 0;
  let within1 = 0;
  for (const result of results) {
    if (result.aiSuggestedQuality === undefined) continue;
    n += 1;
    if (Math.abs(result.quality - result.aiSuggestedQuality) <= 1) within1 += 1;
  }
  return n === 0 ? null : { n, within1 };
}

/**
 * Every summary string (spec §2.4) — one table so the copy lint
 * (tests/copy-lint.test.ts) can prove none of it shames a miss.
 */
export const SUMMARY_COPY = {
  title: 'Nice work.',
  strengthened: 'What strengthened',
  faded: 'What faded',
  drill: 'Drill tonight',
  reviewed: 'reviewed',
  more: (k: number): string => `+${k} more`,
  loggedOnly: (k: number): string =>
    `${k} logged only: already reviewed today, so the schedule is unchanged.`,
  agreement: (a: { n: number; within1: number }): string =>
    `Self vs AI agreement: ${a.within1}/${a.n} within ±1`,
  firstReview: 'first review',
  /** P12 (Phase 5 spec §7): "x/3 days toward mastered" — the one shared string. */
  towardMastered: masteryLine,
  average: 'Average grade',
  weakest: 'Weakest',
  nextDue: 'Next due',
  done: 'Done',
  /** The card of the ways on. */
  whatNext: 'What next',
  keepGoing: 'Keep going: review ahead',
  /** Today's queue, while it holds cards (a review-ahead summary past midnight). */
  reviewToday: (n: number): string => `Review today’s queue (${countNoun(n, 'card')})`,
  mix: 'Mix positions',
  mixHint: 'Cards of different positions in turn, not one position at a time.',
  situationTitle: 'Give these a situation',
  situationHint:
    'No trigger yet, so these cards were asked by name. Add the moment that calls for each one.',
  addTrigger: 'Add a trigger',
  addTriggerLabel: (name: string): string => `Add a trigger: ${name}`,
} as const;

/** The session line's accessible name: "Cards of Half Guard Bottom + Single Leg X, review ahead". */
export function sessionLabel(theme: string, ahead: boolean): string {
  const of = theme === '' ? 'Cards of this review' : `Cards of ${theme}`;
  return ahead ? `${of}, review ahead` : of;
}

/** The bar's note: the theme, and "review ahead" ahead of time ("Single Leg X · review ahead"). */
export function sessionNote(theme: string, ahead: boolean): string {
  return [theme, ahead ? 'review ahead' : ''].filter((part) => part !== '').join(' · ');
}

/**
 * The Review screen's own lines outside the card and the summary: its empty
 * states, their actions and the skip toast — one table under the copy lint. A
 * reference page is not a review card (§3), so none of them claims that every
 * technique is one, and every line that names the pages says the same thing
 * about them: they stay in the Library.
 */
export const SESSION_COPY = {
  /** No review card in the whole deck. */
  noCardsTitle: 'No review cards yet',
  noCardsBody:
    'Capture notes from the mat or import your legacy data. New techniques are review cards; reference pages stay in the Library.',
  /** `?position=` with no review card (its techniques are reference pages, or it has none). */
  noPositionCardsTitle: 'No review cards here',
  noPositionCardsBody:
    'Nothing in this position is a review card yet. Reference pages stay in the Library.',
  /** `?ids=` that name no review card (unknown ids, reference pages). */
  noIdsTitle: 'Nothing to review here',
  noIdsBody: 'None of the linked techniques is a review card. Reference pages stay in the Library.',
  /** `?ids=` under a `?position=` filter: the ids may be review cards of another position. */
  noIdsFilteredBody: 'None of the linked techniques is a review card in this position.',
  /** `?ids=` empty state: the plain due session instead (the ids and `all` dropped). */
  reviewDue: (due: number): string => `Review due (${countNoun(due, 'card')})`,
  /** The chip of a `?position=` filter takes it off. */
  clearFilter: (position: string | undefined): string =>
    position === undefined ? 'Remove the position filter' : `Remove the filter ${position}`,
  anyFilter: 'One position',
  /** The session bar's cross: what was graded is saved. */
  close: 'Close the review',
  /** A frozen card that stopped being a review card mid-session. */
  skipped: 'No longer a review card: skipped',
  /** No weekly theme was ever chosen (SPEC §7 "Weekly theme"). */
  noThemeTitle: 'Pick this week’s theme',
  noThemeBody:
    'Review follows one theme a week: the positions you pick and the cards that lead into them.',
  pickTheme: 'Pick a theme',
  changeTheme: 'Change theme',
  /** The theme holds no review card (its positions hold only reference pages). */
  noThemeCardsTitle: 'No review cards in this theme',
  noThemeCardsBody: 'Pick positions that hold review cards. Reference pages stay in the Library.',
  /** `?position=` outside the theme: its cards wait for a week that picks it. */
  notInThemeTitle: 'Not in this week’s theme',
  notInThemeBody: 'These cards wait for a week whose theme holds them.',
  /** `?ids=` naming review cards, none of them in the theme. */
  noIdsInThemeBody: 'None of the linked techniques is in this week’s theme.',
  /** The weekly queue is empty for today. */
  themeDoneTitle: 'Theme done for today',
  themeDoneBody: (theme: string, next: string): string => `${theme}. Next review ${next}.`,
} as const;
