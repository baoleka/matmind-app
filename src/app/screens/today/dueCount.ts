/**
 * THE due count and THE weekly theme queue, pure and dependency-light (SPEC
 * §7): what "due" means, which techniques are alive review cards, and which
 * of them today's weekly theme queue holds. todayLogic re-exports them
 * (Today's ring, buildTodayModel) and the tab bar's Review badge reads the
 * queue count through `useDueCount` — one implementation, so the two always
 * agree.
 *
 * It lives apart from todayLogic on purpose (follow-up A6): the tab bar is
 * always mounted, so whatever it imports lands in the ENTRY chunk. This
 * module imports types plus two import-light leaves: `shared/reviewCard.ts`
 * (which techniques are cards at all) and `shared/weeklyTheme.ts` (the
 * weekly theme rule, which imports only the import-free `day.ts` / `ids.ts`);
 * todayLogic (weeks on track, fading, drill plans, copy) and the situation
 * layer stay in the lazy screen chunks.
 */
import { isReviewCard } from '../../../shared/reviewCard';
import {
  activeTheme,
  askedSince,
  inTheme,
  themeWeekStartIso,
  type ActiveTheme,
} from '../../../shared/weeklyTheme';
import type {
  PositionRow,
  ReviewLogRow,
  SrsStateRow,
  TechniqueRow,
  WeeklyThemeRow,
} from '../../../shared/types';

/** What the due count reads (a subset of todayLogic's TodayInputs). */
export interface DueInputs {
  positions: readonly PositionRow[];
  techniques: readonly TechniqueRow[];
  srsStates: readonly SrsStateRow[];
}

/** Due = no srs row yet (new card) OR next_review has passed (legacy queue semantics). */
export function isDue(
  state: Pick<SrsStateRow, 'next_review'> | undefined,
  nowIso: string,
): boolean {
  return state === undefined || state.next_review <= nowIso;
}

/** Techniques that are not tombstoned and whose position is not tombstoned. */
export function aliveTechniques(
  inputs: Pick<DueInputs, 'positions' | 'techniques'>,
): TechniqueRow[] {
  const deadPositions = new Set(
    inputs.positions.filter((p) => p.deleted_at !== null).map((p) => p.id),
  );
  return inputs.techniques.filter(
    (t) => t.deleted_at === null && !deadPositions.has(t.position_id),
  );
}

/**
 * The review cards: the alive techniques minus the reference pages
 * (`isReviewCard`, shared/reviewCard.ts). Every card count — the due count,
 * Today's ring and totals, the suggestion, fading and focus areas — runs
 * over this population, never over `aliveTechniques`.
 */
export function reviewCards(inputs: Pick<DueInputs, 'positions' | 'techniques'>): TechniqueRow[] {
  return aliveTechniques(inputs).filter(isReviewCard);
}

/**
 * Due cards among the review cards (tombstoned techniques, techniques of
 * deleted positions and reference pages excluded): the deck-wide SM-2 due
 * count. Since 388067e (the weekly theme, owner decision 2026-10-08) neither
 * Today's ring nor the tab bar's Review badge shows it — both count the
 * theme's queue (`countThemeQueue`); it stays the due rule's one count,
 * pinned by the tests (max review run 5, TabBar.tsx:20).
 */
export function countDue(inputs: DueInputs, nowIso: string): number {
  const srsByTech = new Map(inputs.srsStates.map((s) => [s.technique_id, s]));
  return reviewCards(inputs).filter((t) => isDue(srsByTech.get(t.id), nowIso)).length;
}

// ─── The weekly theme queue (§7 "Weekly theme") ──────────────────────────────

/** What the weekly theme queue reads on top of the due inputs. */
export interface ThemeQueueInputs extends DueInputs {
  weeklyThemes: readonly WeeklyThemeRow[];
  /** review_log rows from AT LEAST this week's local Monday 00:00 (a superset is fine). */
  reviews: readonly Pick<ReviewLogRow, 'technique_id' | 'reviewed_at'>[];
}

/** The ids of the live (not tombstoned) positions — the only ones a theme can hold. */
export function livePositionIds(positions: readonly PositionRow[]): Set<string> {
  return new Set(positions.filter((p) => p.deleted_at === null).map((p) => p.id));
}

/** The weekly theme resolved for one `now`. */
export interface ThemeState {
  /** The theme in force (`activeTheme`), or null when none was ever chosen. */
  theme: ActiveTheme | null;
  /** The theme's review cards — own and entries, deduped; [] without a theme. */
  cards: TechniqueRow[];
  /** Ids of the theme cards asked since this week's local Monday 00:00. */
  asked: ReadonlySet<string>;
}

/**
 * The theme in force at `now`, its review cards (the §3 card rule:
 * `reviewCards`, then `inTheme`) and which of them were asked this week.
 */
export function themeState(
  inputs: Pick<ThemeQueueInputs, 'positions' | 'techniques' | 'weeklyThemes' | 'reviews'>,
  now: Date,
): ThemeState {
  const theme = activeTheme(inputs.weeklyThemes, livePositionIds(inputs.positions), now);
  if (theme === null) return { theme, cards: [], asked: new Set() };
  const positions = new Set(theme.positionIds);
  const cards = reviewCards(inputs).filter((t) => inTheme(t, positions));
  const askedAny = askedSince(inputs.reviews, themeWeekStartIso(now));
  return { theme, cards, asked: new Set(cards.filter((t) => askedAny.has(t.id)).map((t) => t.id)) };
}

/**
 * THE queue rule (§7): a theme card is in today's queue when it is due
 * (`isDue`) OR has not been asked yet this week — every theme card once a
 * week, then SM-2 decides the repeats. The caller has already kept theme
 * cards only.
 */
export function inThemeQueue(
  techniqueId: string,
  srs: Pick<SrsStateRow, 'next_review'> | undefined,
  asked: ReadonlySet<string>,
  nowIso: string,
): boolean {
  return isDue(srs, nowIso) || !asked.has(techniqueId);
}

/** Today's theme queue: the theme cards `inThemeQueue` keeps. */
export function themeQueueCards(
  state: ThemeState,
  srsStates: readonly SrsStateRow[],
  nowIso: string,
): TechniqueRow[] {
  const srsByTech = new Map(srsStates.map((s) => [s.technique_id, s]));
  return state.cards.filter((t) => inThemeQueue(t.id, srsByTech.get(t.id), state.asked, nowIso));
}

/**
 * THE weekly theme queue count — Today's ring and the tab bar's Review badge
 * both call it, so they agree. 0 without a theme.
 */
export function countThemeQueue(inputs: ThemeQueueInputs, now: Date): number {
  return themeQueueCards(themeState(inputs, now), inputs.srsStates, now.toISOString()).length;
}

/**
 * When the weekly theme queue next grows on its own: the soonest next_review
 * after `now` among the theme's cards — one of them comes due then, unless it
 * is queued already (not asked this week), which only wakes the clock once
 * more. Null without such a card. A new week asks every card again at local
 * midnight, which the wall clock refreshes at anyway.
 */
export function nextThemeQueueIso(inputs: ThemeQueueInputs, now: Date): string | null {
  const state = themeState(inputs, now);
  const nowIso = now.toISOString();
  const srsByTech = new Map(inputs.srsStates.map((s) => [s.technique_id, s]));
  let soonest: string | null = null;
  for (const t of state.cards) {
    const next = srsByTech.get(t.id)?.next_review;
    if (next !== undefined && next > nowIso && (soonest === null || next < soonest)) soonest = next;
  }
  return soonest;
}

/** Where a queue's review_log read starts (`reviewed_at >=`): this week's local Monday 00:00. */
export function queueLogSince(nowIso: string): string {
  return themeWeekStartIso(new Date(nowIso));
}
