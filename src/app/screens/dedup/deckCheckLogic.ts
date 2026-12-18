/**
 * The "Find duplicates" sheet's state (SPEC §7 Library): one item per pair
 * the check showed and what became of it, the summary line, why each pair
 * is there, and the dates of the "Recently merged" rows. Pure: the sheet
 * (DeckCheckSheet.tsx) renders it and does the writes.
 *
 * An item never moves: a merge, a "Keep both" or an Undo changes it in
 * place, so focus and reading order stay put. An Undo turns a merge back
 * into the question (the user may want the other card kept, or both).
 */
import type { MergeSnapshot, UndoPartial } from '../../../shared/cardMerge';
import type { DeckSignal } from '../../../shared/deckCheck';
import { isReviewCard } from '../../../shared/reviewCard';
import type { TechniqueRow } from '../../../shared/types';
import { localDayDiff, shortDate } from '../../../shared/when';
import { DECK_COPY } from './deckCopy';
import type { AppliedMerge, DeckQuestion } from './deckRun';

/** What a pair's last action could not do (said on the item); 'keep-full': the kept list is full. */
export type DeckItemError = 'merge' | 'keep' | 'keep-full' | 'undo';

export type DeckItemState =
  /** The user's call. `back`: both cards just came back from an Undo (and what stayed). */
  | { kind: 'ask'; back: null | 'full' | Exclude<UndoPartial, null> }
  /** Merged: by the check (`auto`) or by the user; the snapshot undoes it. */
  | { kind: 'merged'; auto: boolean; snapshot: MergeSnapshot }
  /** "Keep both": stored server-side, never asked again. */
  | { kind: 'kept' }
  /**
   * Undone after the card it went into was deleted or merged away since:
   * the card is back on its own, nothing is left to decide.
   */
  | { kind: 'gone'; snapshot: MergeSnapshot };

export interface DeckItem {
  /** The pair's key as the check found it: the item's stable identity. */
  key: string;
  /** The card that stays (the suggestion while asked; the merged one once merged). */
  survivorId: string;
  absorbedId: string;
  /** The AI judge's reason, when it judged the pair. */
  reason: string | null;
  signal: DeckSignal;
  state: DeckItemState;
  error: DeckItemError | null;
}

/** The sheet's items: the check's merges first, then its questions. */
export function deckItems(
  merged: readonly AppliedMerge[],
  questions: readonly DeckQuestion[],
): DeckItem[] {
  return [
    ...merged.map((merge): DeckItem => ({
      key: merge.key,
      survivorId: merge.snapshot.survivorBefore.id,
      absorbedId: merge.snapshot.absorbedBefore.id,
      reason: merge.reason,
      signal: merge.pair.signal,
      state: { kind: 'merged', auto: true, snapshot: merge.snapshot },
      error: null,
    })),
    ...questions.map((question): DeckItem => ({
      key: question.key,
      survivorId: question.survivorId,
      absorbedId: question.absorbedId,
      reason: question.reason,
      signal: question.pair.signal,
      state: { kind: 'ask', back: null },
      error: null,
    })),
  ];
}

export type DeckItemAction =
  /** A new run's items (or none while it runs). */
  | { type: 'reset'; items: readonly DeckItem[] }
  | { type: 'merged'; key: string; snapshot: MergeSnapshot }
  | { type: 'undone'; key: string; partial: UndoPartial }
  | { type: 'kept'; key: string }
  | { type: 'unkept'; key: string }
  | { type: 'failed'; key: string; error: DeckItemError };

/** One item's next state; an action that does not fit its state changes nothing. */
function nextItem(item: DeckItem, action: Exclude<DeckItemAction, { type: 'reset' }>): DeckItem {
  const kind = item.state.kind;
  switch (action.type) {
    case 'merged':
      if (kind !== 'ask') return item;
      return {
        ...item,
        survivorId: action.snapshot.survivorBefore.id,
        absorbedId: action.snapshot.absorbedBefore.id,
        state: { kind: 'merged', auto: false, snapshot: action.snapshot },
        error: null,
      };
    case 'undone':
      if (item.state.kind !== 'merged') return item;
      return {
        ...item,
        state:
          action.partial === 'gone'
            ? { kind: 'gone', snapshot: item.state.snapshot }
            : { kind: 'ask', back: action.partial ?? 'full' },
        error: null,
      };
    case 'kept':
      if (kind !== 'ask') return item;
      return { ...item, state: { kind: 'kept' }, error: null };
    case 'unkept':
      if (kind !== 'kept') return item;
      return { ...item, state: { kind: 'ask', back: null }, error: null };
    case 'failed':
      return { ...item, error: action.error };
  }
}

export function deckItemsReducer(items: readonly DeckItem[], action: DeckItemAction): DeckItem[] {
  if (action.type === 'reset') return [...action.items];
  return items.map((item) => (item.key === action.key ? nextItem(item, action) : item));
}

/** A card the sheet can ask about: on this device, not deleted, still a review card. */
function askable(cards: ReadonlyMap<string, TechniqueRow>, id: string): boolean {
  const card = cards.get(id);
  return card !== undefined && card.deleted_at === null && isReviewCard(card);
}

/**
 * Whether an item is shown. A merge always is (its Undo stands), and so is
 * an undo that brought a card back alone (it says so); a question or a kept
 * pair only while both are live review cards — one deleted, merged
 * elsewhere or made a reference page since leaves nothing to decide.
 */
export function itemShown(item: DeckItem, cards: ReadonlyMap<string, TechniqueRow>): boolean {
  if (item.state.kind === 'merged' || item.state.kind === 'gone') return true;
  return askable(cards, item.survivorId) && askable(cards, item.absorbedId);
}

export interface DeckTally {
  mergedForYou: number;
  mergedByYou: number;
  kept: number;
  toDecide: number;
}

export function deckTally(items: readonly DeckItem[]): DeckTally {
  const tally: DeckTally = { mergedForYou: 0, mergedByYou: 0, kept: 0, toDecide: 0 };
  for (const item of items) {
    const state = item.state;
    if (state.kind === 'merged') {
      if (state.auto) tally.mergedForYou += 1;
      else tally.mergedByYou += 1;
    } else if (state.kind === 'kept') tally.kept += 1;
    else if (state.kind === 'ask') tally.toDecide += 1;
  }
  return tally;
}

/** "Checked your 63 cards · 1 merged for you · 1 for you to decide". */
export function deckSummaryText(cards: number, tally: DeckTally): string {
  const parts = [DECK_COPY.checked(cards)];
  if (tally.mergedForYou > 0) parts.push(DECK_COPY.mergedForYou(tally.mergedForYou));
  if (tally.mergedByYou > 0) parts.push(DECK_COPY.mergedByYou(tally.mergedByYou));
  if (tally.kept > 0) parts.push(DECK_COPY.keptApart(tally.kept));
  if (tally.toDecide > 0) parts.push(DECK_COPY.toDecide(tally.toDecide));
  return parts.join(' · ');
}

/** Why a pair is on the sheet: the judge's words, else what the check saw. */
export function itemWhy(item: Pick<DeckItem, 'reason' | 'signal'>): string {
  if (item.reason !== null) return item.reason;
  switch (item.signal) {
    case 'exact':
      return DECK_COPY.whyExact;
    case 'probable':
      return DECK_COPY.whyProbable;
    case 'both-ends':
      return DECK_COPY.whyBothEnds;
    case 'similar-name':
    case 'shared-notes':
    case 'similar-trigger':
      return DECK_COPY.whySimilar;
  }
}

/** When a merge was made, in local days: "today", "yesterday", "3 days ago", then a date. */
export function mergedWhen(mergedAt: string, nowIso: string): string {
  const days = localDayDiff(mergedAt, nowIso);
  return days > 30 ? shortDate(mergedAt, nowIso) : DECK_COPY.when(days);
}
