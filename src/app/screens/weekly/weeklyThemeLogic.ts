/**
 * The weekly theme picker's pure logic (SPEC §7 "Weekly theme"; owner
 * decision 2026-10-08) — no IO, unit tested in tests/weekly-picker.test.tsx.
 *
 * The picker lists every live position and thematic page that holds at least
 * one card in scope: its own review cards plus the cards elsewhere that lead
 * into it (`inTheme`, the queue's own rule). Each row carries the SCORE the
 * owner keeps seeing while other cards are paused — how many of its reviewed
 * cards are due (what "should really be reviewed"), how many are new, the
 * mean retrievability of the reviewed ones, and how long ago it was last the
 * theme — and rows sort by need: due desc → retrievability asc → name.
 */
import { isMondayKey, keyUtcMs, utcMsKey, weekKeyOf } from '../../../shared/day';
import { countNoun } from '../../../shared/plural';
import { retrievability, srsStatus } from '../../../shared/srs';
import type {
  PositionKind,
  PositionRow,
  SrsStateRow,
  TechniqueRow,
  WeeklyThemeRow,
} from '../../../shared/types';
import {
  MAX_THEME_POSITIONS,
  activeTheme,
  inTheme,
  parseThemePositionIds,
} from '../../../shared/weeklyTheme';
import { livePositionIds, reviewCards } from '../today/dueCount';

const WEEK_MS = 7 * 86_400_000;

/** What the picker reads. */
export interface PickerInputs {
  positions: readonly PositionRow[];
  techniques: readonly TechniqueRow[];
  srsStates: readonly SrsStateRow[];
  weeklyThemes: readonly WeeklyThemeRow[];
}

/** One pickable position (or thematic page) and its score. */
export interface ThemeCandidate {
  positionId: string;
  name: string;
  kind: PositionKind;
  /** Review cards filed under it. */
  ownCount: number;
  /** Review cards elsewhere that lead into it. */
  entryCount: number;
  /** Reviewed cards whose next review has passed: what "should really be reviewed". */
  dueCount: number;
  /** Cards never reviewed yet. */
  newCount: number;
  /** Mean retrievability (0..1) over the reviewed cards; null when none is reviewed. */
  meanR: number | null;
  /** Whole weeks since it was last the theme in force: 0 = this week, null = never. */
  weeksSince: number | null;
}

/**
 * How many weeks ago each position was last the theme IN FORCE, by spans: a
 * row is in force from its week until the week before the next usable row
 * (a carried theme stays active until the next pick), the last one through
 * the current week (0). Rows are filtered as `activeTheme` filters them —
 * later weeks, non-Monday keys and rows left with no live position never
 * start or end a span.
 */
export function weeksSinceThemed(
  rows: readonly WeeklyThemeRow[],
  live: ReadonlySet<string>,
  now: Date,
): Map<string, number> {
  const current = weekKeyOf(now);
  const spans = rows
    .filter((row) => isMondayKey(row.week_start) && row.week_start <= current)
    .map((row) => ({
      week: row.week_start,
      ids: parseThemePositionIds(row.position_ids).filter((id) => live.has(id)),
    }))
    .filter((row) => row.ids.length > 0)
    .sort((a, b) => (a.week < b.week ? -1 : a.week > b.week ? 1 : 0));
  const since = new Map<string, number>();
  spans.forEach((span, i) => {
    const next = spans[i + 1];
    const lastWeek = next === undefined ? current : utcMsKey(keyUtcMs(next.week) - WEEK_MS);
    const ago = Math.round((keyUtcMs(current) - keyUtcMs(lastWeek)) / WEEK_MS);
    for (const id of span.ids) since.set(id, ago); // a later span overwrites an earlier one
  });
  return since;
}

/**
 * Every live position with at least one card in scope, scored, sorted by
 * need (due desc → mean retrievability asc, a position with nothing reviewed
 * last → name) — plus every position of the theme in force even without a
 * card left (all of them made reference pages since), so the picker opens
 * on the whole theme and an untouched "Set theme" is a Keep, never a quiet
 * change of positions (review #6). Reference pages, tombstoned cards and
 * cards of dead positions never count (`reviewCards`, §3).
 */
export function themeCandidates(inputs: PickerInputs, now: Date): ThemeCandidate[] {
  const nowIso = now.toISOString();
  const live = livePositionIds(inputs.positions);
  const cards = reviewCards(inputs);
  const srsByTech = new Map(inputs.srsStates.map((s) => [s.technique_id, s]));
  const since = weeksSinceThemed(inputs.weeklyThemes, live, now);
  const inForce = new Set(activeTheme(inputs.weeklyThemes, live, now)?.positionIds ?? []);
  const candidates: ThemeCandidate[] = [];
  for (const position of inputs.positions) {
    if (!live.has(position.id)) continue;
    const scope = new Set([position.id]);
    const inScope = cards.filter((t) => inTheme(t, scope));
    if (inScope.length === 0 && !inForce.has(position.id)) continue;
    const ownCount = inScope.filter((t) => t.position_id === position.id).length;
    let dueCount = 0;
    let newCount = 0;
    const reviewedR: number[] = [];
    for (const t of inScope) {
      const srs = srsByTech.get(t.id);
      const status = srsStatus(srs, nowIso);
      if (status === 'new') {
        newCount += 1;
        continue;
      }
      if (status === 'due') dueCount += 1;
      reviewedR.push(retrievability(srs, nowIso));
    }
    candidates.push({
      positionId: position.id,
      name: position.name,
      kind: position.kind,
      ownCount,
      entryCount: inScope.length - ownCount,
      dueCount,
      newCount,
      meanR:
        reviewedR.length === 0 ? null : reviewedR.reduce((a, b) => a + b, 0) / reviewedR.length,
      weeksSince: since.get(position.id) ?? null,
    });
  }
  return candidates.sort(
    (a, b) =>
      b.dueCount - a.dueCount || (a.meanR ?? 2) - (b.meanR ?? 2) || a.name.localeCompare(b.name),
  );
}

export interface CandidateGroup {
  key: PositionKind;
  title: string;
  items: ThemeCandidate[];
}

/** Graph positions first, then the thematic pages; empty groups dropped. Order kept. */
export function candidateGroups(candidates: readonly ThemeCandidate[]): CandidateGroup[] {
  const groups: CandidateGroup[] = [
    {
      key: 'position',
      title: WEEKLY_THEME_COPY.groupPositions,
      items: candidates.filter((c) => c.kind === 'position'),
    },
    {
      key: 'thematic',
      title: WEEKLY_THEME_COPY.groupThematic,
      items: candidates.filter((c) => c.kind === 'thematic'),
    },
  ];
  return groups.filter((group) => group.items.length > 0);
}

/** The selection the picker opens with: the theme in force, restricted to pickable rows. */
export function initialSelection(
  inputs: PickerInputs,
  candidates: readonly ThemeCandidate[],
  now: Date,
): string[] {
  const theme = activeTheme(inputs.weeklyThemes, livePositionIds(inputs.positions), now);
  const pickable = new Set(candidates.map((c) => c.positionId));
  return (theme?.positionIds ?? []).filter((id) => pickable.has(id));
}

/** The picker's draft: its opening, the selection (null = untouched: the theme in force) and the last save error. */
export interface PickerDraft {
  open: boolean;
  ids: readonly string[] | null;
  error: string | null;
  /** Counts the openings: a save answers only the opening that started it. */
  opening: number;
}

/**
 * The draft for this render. An OPENING starts over — no selection, no save
 * error from the last one (review #3) — and counts itself (`opening`); a
 * closing keeps the draft, so the exit never flashes the old selection
 * (round-2 F8); the same state keeps its draft, the very object, so the
 * reset never loops.
 */
export function draftFor(prev: PickerDraft, open: boolean): PickerDraft {
  if (prev.open === open) return prev;
  return open ? { open, ids: null, error: null, opening: prev.opening + 1 } : { ...prev, open };
}

/** `id` added, or removed when present; never more than MAX_THEME_POSITIONS. */
export function toggleThemePosition(selected: readonly string[], id: string): string[] {
  if (selected.includes(id)) return selected.filter((x) => x !== id);
  if (selected.length >= MAX_THEME_POSITIONS) return [...selected];
  return [...selected, id];
}

/** How many cards the selection holds: the deduped union (an entry between two picks counts once). */
export function selectionCardCount(
  inputs: Pick<PickerInputs, 'positions' | 'techniques'>,
  selected: readonly string[],
): number {
  if (selected.length === 0) return 0;
  const scope = new Set(selected);
  return reviewCards(inputs).filter((t) => inTheme(t, scope)).length;
}

/** The row's score line: "14 cards (2 entries) · 3 due · 9 new · last theme 3 wk ago". */
export function candidateDetail(c: ThemeCandidate): string {
  const parts = [WEEKLY_THEME_COPY.cards(c.ownCount, c.entryCount)];
  if (c.dueCount > 0) parts.push(WEEKLY_THEME_COPY.due(c.dueCount));
  if (c.newCount > 0) parts.push(WEEKLY_THEME_COPY.fresh(c.newCount));
  parts.push(WEEKLY_THEME_COPY.lastTheme(c.weeksSince));
  return parts.join(' · ');
}

/**
 * The picker's copy, one table so tests/copy-lint.test.ts lints every entry
 * (no loss framing; counts through `countNoun`).
 */
export const WEEKLY_THEME_COPY = {
  title: "This week's theme",
  intro:
    'Review asks only these positions this week: their cards and the cards that lead into them. Every one comes up once, then again when it is due.',
  groupPositions: 'Positions',
  groupThematic: 'Thematic pages',
  cards: (own: number, entries: number): string =>
    entries > 0
      ? `${countNoun(own + entries, 'card')} (${countNoun(entries, 'entry', 'entries')})`
      : countNoun(own, 'card'),
  due: (n: number): string => `${n} due`,
  fresh: (n: number): string => `${n} new`,
  lastTheme: (weeks: number | null): string =>
    weeks === null ? 'never a theme' : weeks === 0 ? 'current theme' : `last theme ${weeks} wk ago`,
  set: (cards: number): string => `Set theme (${countNoun(cards, 'card')})`,
  setShort: 'Set theme',
  pickOne: 'Pick at least one position.',
  max: `Up to ${MAX_THEME_POSITIONS} positions in one theme.`,
  empty: 'No review cards yet. Capture a technique first.',
  saveFailed: 'Could not save the theme. Try again.',
} as const;
