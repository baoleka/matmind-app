/**
 * Library → "Check formatting", the pure parts (SPEC §7 Library, §10): the
 * run's phases, one item per card the audit lists (to tidy, held, advice
 * only, tidied, fixed with AI), the reducer that changes an item in place
 * (the list never reorders: a tidied or fixed card stays where it was, with
 * its Undo), the summary, the cards a merge or an Inbox capture holds back,
 * what each card is offered, what "Fix all with AI" does, and the lines a
 * change touches.
 */
import { readsAsMerged, type MergeSnapshot } from '../../../shared/cardMerge';
import { normalizeNoteLine } from '../../../shared/dedup';
import { canFixWithAi, FORMAT_NAME_MAX } from '../../../shared/notesFix';
import type { DeckAudit, Finding } from '../../../shared/notesFormat';
import type { InboxItemRow, PositionRow, TechniqueRow } from '../../../shared/types';
import type { TidySnapshot } from '../../db/tidy';
import { buildMergePlan, matchOf, parseProposal } from '../inbox/inboxLogic';
import { FORMAT_COPY } from './formatCopy';

/** Where the check is. `canWrite`: a finished sync came first, so a tidy may write. */
export type FormatRunState =
  | { phase: 'syncing' }
  | { phase: 'reading' }
  | { phase: 'done'; checked: number; canWrite: boolean }
  | { phase: 'failed' };

/** Why an AI fix was not written. */
export type FixError =
  /** The card changed since the check (the write was refused). */
  | 'stale'
  /** The AI's version broke the word rule (on the Worker, or here). */
  | 'changed-words'
  /** It kept the words, not their shape (a title, a bold, a step). */
  | 'changed-shape'
  /** The AI's version fixed nothing. */
  | 'no-gain'
  | 'refusal'
  | 'cut-off'
  | 'unreachable';

export type ItemError = 'tidy' | 'undo' | FixError;

export type FormatItemState =
  /** Not in the house format: a tidy is offered. */
  | { kind: 'todo' }
  /** Not in the house format, but a merge made here may still be undone: not offered. */
  | { kind: 'held' }
  /** In the house format; advice only. */
  | { kind: 'advice' }
  /** Tidied by this check: Undo is offered. */
  | { kind: 'tidied'; snapshot: TidySnapshot }
  /**
   * Fixed with AI by this check: Undo is offered. The snapshot's `before` is
   * the card as the check read it, so one Undo puts back a card tidied and
   * then fixed (`undoTidies` checks only `after`).
   */
  | {
      kind: 'fixed';
      snapshot: TidySnapshot;
      /** The advice left after the fix. */
      remaining: readonly Finding[];
      /** What it applied ("5 numbered lines as steps"). */
      applied: string;
    };

export interface FormatItem {
  /** The card's id (one item per card). */
  key: string;
  name: string;
  positionId: string;
  /** The card's `updated_at` when the check read it (a tidy refuses a card changed since). */
  readAt: string;
  before: string;
  /** The tidied notes, or null when there is nothing to tidy. */
  tidy: string | null;
  fixes: readonly Finding[];
  advice: readonly Finding[];
  state: FormatItemState;
  /**
   * Held by a merge this device can still undo, when the check read it (a
   * card with advice only too: an AI fix would make that Undo partial). An
   * Undo of a "Tidy anyway" puts it back to held, not to an offer.
   */
  held: boolean;
  /** A structured Inbox capture goes into this card: no AI fix until it is applied. */
  inboxInto: boolean;
  /** A structured Inbox capture may go into this card: Fix all leaves it. */
  inboxMaybe: boolean;
  /** An AI fix of it is in flight. */
  fixing: boolean;
  error: ItemError | null;
}

/** The cards Inbox captures go into, and the ones they may go into (`heldByInbox`). */
export interface InboxHolds {
  into: ReadonlySet<string>;
  maybe: ReadonlySet<string>;
}

const NO_HOLDS: InboxHolds = { into: new Set(), maybe: new Set() };

/** The state a card rests in when nothing of this check is applied to it. */
export function restingState(item: Pick<FormatItem, 'tidy' | 'held'>): FormatItemState {
  if (item.tidy === null) return { kind: 'advice' };
  return item.held ? { kind: 'held' } : { kind: 'todo' };
}

/** The audit's cards as items, in its order. */
export function formatItems(
  audit: DeckAudit,
  held: ReadonlySet<string>,
  inbox: InboxHolds = NO_HOLDS,
): FormatItem[] {
  return audit.cards.map((card) => {
    const isHeld = held.has(card.id);
    return {
      key: card.id,
      name: card.name,
      positionId: card.position_id,
      readAt: card.updated_at,
      before: card.before,
      tidy: card.tidy,
      fixes: card.fixes,
      advice: card.advice,
      state: restingState({ tidy: card.tidy, held: isHeld }),
      held: isHeld,
      inboxInto: inbox.into.has(card.id),
      inboxMaybe: inbox.maybe.has(card.id),
      fixing: false,
      error: null,
    };
  });
}

export type FormatItemsAction =
  | { type: 'reset'; items: FormatItem[] }
  | { type: 'tidied'; snapshots: readonly TidySnapshot[] }
  /** Put back: each card's new version (the undo's instant), so a tidy can follow. */
  | { type: 'undone'; restored: readonly { key: string; readAt: string }[] }
  | { type: 'failed'; keys: readonly string[]; error: ItemError }
  /** An AI fix starts, or ends without a word to say (stopped, signed out). */
  | { type: 'fixing'; keys: readonly string[]; on: boolean }
  | {
      type: 'fixed';
      key: string;
      /** What the write returned (its `before` is the base it replaced). */
      written: TidySnapshot;
      remaining: readonly Finding[];
      applied: string;
    };

/** Items change in place; nothing reorders. */
export function formatItemsReducer(
  items: readonly FormatItem[],
  action: FormatItemsAction,
): FormatItem[] {
  switch (action.type) {
    case 'reset':
      return action.items;
    case 'tidied': {
      const byId = new Map(action.snapshots.map((snapshot) => [snapshot.id, snapshot] as const));
      return items.map((item) => {
        const snapshot = byId.get(item.key);
        return snapshot === undefined
          ? item
          : { ...item, state: { kind: 'tidied', snapshot }, error: null };
      });
    }
    case 'undone': {
      const readAt = new Map(action.restored.map((entry) => [entry.key, entry.readAt] as const));
      return items.map((item) => {
        const at = readAt.get(item.key);
        return at !== undefined && (item.state.kind === 'tidied' || item.state.kind === 'fixed')
          ? { ...item, readAt: at, state: restingState(item), error: null }
          : item;
      });
    }
    case 'failed': {
      const keys = new Set(action.keys);
      return items.map((item) =>
        keys.has(item.key) ? { ...item, fixing: false, error: action.error } : item,
      );
    }
    case 'fixing': {
      const keys = new Set(action.keys);
      return items.map((item) =>
        keys.has(item.key)
          ? { ...item, fixing: action.on, error: action.on ? null : item.error }
          : item,
      );
    }
    case 'fixed':
      return items.map((item) =>
        item.key === action.key
          ? {
              ...item,
              fixing: false,
              error: null,
              state: {
                kind: 'fixed',
                // One Undo puts back the card as the check read it.
                snapshot: { ...action.written, before: item.before },
                remaining: action.remaining,
                applied: action.applied,
              },
            }
          : item,
      );
  }
}

/** The advice a card has now (what a fix left, once fixed). */
export function shownAdvice(item: FormatItem): readonly Finding[] {
  return item.state.kind === 'fixed' ? item.state.remaining : item.advice;
}

export interface FormatTally {
  /** Still to tidy (offered or held). */
  toTidy: number;
  tidied: number;
  fixed: number;
  /** Cards with some advice now. */
  advised: number;
}

export function formatTally(items: readonly FormatItem[]): FormatTally {
  let toTidy = 0;
  let tidied = 0;
  let fixed = 0;
  let advised = 0;
  for (const item of items) {
    if (item.state.kind === 'todo' || item.state.kind === 'held') toTidy += 1;
    if (item.state.kind === 'tidied') tidied += 1;
    if (item.state.kind === 'fixed') fixed += 1;
    if (shownAdvice(item).length > 0) advised += 1;
  }
  return { toTidy, tidied, fixed, advised };
}

/** "Checked 63 cards · 9 cards to tidy · 4 cards with advice" (what is left). */
export function formatSummaryText(checked: number, tally: FormatTally): string {
  return FORMAT_COPY.summary(checked, tally.toTidy, tally.advised);
}

/**
 * The cards a tidy must wait for: the survivor of a merge this device can
 * still undo exactly (`mergesInEffect`) — one that reads as the merge left
 * it: its notes byte for byte, the fields the merge filled and its game-plan
 * flag (`readsAsMerged`, what the Undo checks). A tidy would turn that exact
 * Undo into a partial one. A card edited since (its cue, say) has a partial
 * Undo already, so it is not held: it used to stay "Merged recently" with a
 * reason that no longer held (max review run 3, formatCheckLogic.ts:154).
 */
export function heldByMerge(
  cards: readonly TechniqueRow[],
  merges: readonly MergeSnapshot[],
): Set<string> {
  const held = new Set<string>();
  for (const card of cards) {
    if (merges.some((merge) => merge.survivorBefore.id === card.id && readsAsMerged(card, merge))) {
      held.add(card.id);
    }
  }
  return held;
}

/**
 * The cards structured Inbox captures go into, and may go into — read by the
 * Inbox's own plan (`buildMergePlan`), so the two never disagree. At Apply
 * the Inbox compares a capture's lines with the card's live ones: after an AI
 * fix re-split them, an update would land as an append and lines the card
 * already says would be added again. So a card a capture goes into (its
 * target, its match, a card it names) gets no AI fix until the capture is
 * applied or discarded; a card it may go to (a "Goes to" choice) is left out
 * of Fix all. A tidy keeps the Inbox's reading: it is never held for this.
 */
export function heldByInbox(
  captures: readonly InboxItemRow[],
  positions: readonly PositionRow[],
  techniques: readonly TechniqueRow[],
): InboxHolds {
  const into = new Set<string>();
  const maybe = new Set<string>();
  for (const capture of captures) {
    if (capture.status !== 'proposed' || capture.deleted_at !== null) continue;
    try {
      const proposal = parseProposal(capture.proposal_json);
      if (proposal === null) continue;
      const plan = buildMergePlan(proposal, positions, techniques);
      for (const id of plan.referencedIds) into.add(id);
      for (const target of plan.targets) {
        for (const entry of target.entries) {
          if (entry.existing !== null) into.add(entry.existing.id);
          const match = matchOf(entry);
          if (match !== null) into.add(match.id);
          for (const choice of entry.choices) maybe.add(choice.id);
        }
      }
    } catch {
      // A capture the plan cannot read holds nothing (the Inbox shows it as is).
    }
  }
  for (const id of into) maybe.delete(id);
  return { into, maybe };
}

/** The card as it is now: the AI fix's starting point (a tidied card from its tidy). */
export function aiBase(item: FormatItem): { text: string; readAt: string } {
  return item.state.kind === 'tidied'
    ? { text: item.state.snapshot.after, readAt: item.state.snapshot.at }
    : { text: item.before, readAt: item.readAt };
}

/**
 * What a card is offered of the AI fix: nothing (AI off, no finished sync, no
 * advice it applies, fixed already), the fix, the fix "anyway" (a merge or a
 * possible capture holds it out of Fix all), or a word on the capture it waits for.
 */
export type FixOffer = 'none' | 'fix' | 'anyway' | 'inbox';

export function fixOffer(
  item: FormatItem,
  context: { aiOn: boolean; canWrite: boolean },
): FixOffer {
  if (!context.aiOn || !context.canWrite || item.state.kind === 'fixed') return 'none';
  // A name the route would refuse: no fix offered, rather than "no answer from the AI".
  if (item.name.length > FORMAT_NAME_MAX) return 'none';
  if (!canFixWithAi(aiBase(item).text, shownAdvice(item))) return 'none';
  if (item.inboxInto) return 'inbox';
  return item.held || item.inboxMaybe ? 'anyway' : 'fix';
}

/** A fix that failed this way would fail again: Fix all leaves it to the card's own button. */
const REPEATS: ReadonlySet<ItemError> = new Set<ItemError>([
  'stale',
  'changed-words',
  'changed-shape',
  'no-gain',
  'refusal',
  'tidy',
]);

/**
 * What "Fix all with AI" does: the cards it tidies (to tidy, no fix offered —
 * a fix tidies too) and the cards it sends to the AI (offered the fix, never
 * held, not failed in a way that would repeat).
 */
export function fixAllPlan(
  items: readonly FormatItem[],
  context: { aiOn: boolean; canWrite: boolean },
): { tidy: FormatItem[]; ai: FormatItem[] } {
  const ai = items.filter(
    (item) =>
      fixOffer(item, context) === 'fix' && (item.error === null || !REPEATS.has(item.error)),
  );
  const sent = new Set(ai.map((item) => item.key));
  const tidy = items.filter(
    (item) =>
      item.state.kind === 'todo' &&
      item.tidy !== null &&
      !sent.has(item.key) &&
      (item.error === null || !REPEATS.has(item.error)),
  );
  return { tidy, ai };
}

export interface ChangedLine {
  /** The line before — or a run of lines, one per row; '' when there was none. */
  before: string;
  after: string;
}

const contentLines = (text: string): string[] =>
  text
    .replace(/\r\n?/gu, '\n')
    .split('\n')
    .filter((line) => line.trim() !== '');

/** Beyond this many characters, a change is shown whole (the alignment is quadratic). */
const ALIGN_MAX = 16_000;

/**
 * The lines a change touches, side by side. A tidy keeps every non-blank line
 * in its order (layout only), so its lines pair up one for one; an AI fix
 * re-splits them, so they are aligned by what they say (`normalizeNoteLine`,
 * markers and bold set aside): a line that only changed its marker pairs with
 * itself, and each run of lines that came or went is one change. [] when only
 * spaces and blank lines change.
 */
export function changedLines(before: string, after: string): ChangedLine[] {
  const from = contentLines(before);
  const to = contentLines(after);
  // One for one only when each pair says the same (a tidy): an AI fix may keep
  // the count and still move lines (a title in, two lines joined).
  const relaid =
    from.length === to.length &&
    from.every((line, i) => normalizeNoteLine(line) === normalizeNoteLine(to[i] ?? ''));
  if (relaid) {
    const changed: ChangedLine[] = [];
    from.forEach((line, i) => {
      const next = to[i] ?? '';
      if (line.trimEnd() !== next.trimEnd()) changed.push({ before: line, after: next });
    });
    return changed;
  }
  if (before.length + after.length > ALIGN_MAX) return [{ before, after }];
  const a = from.map(normalizeNoteLine);
  const b = to.map(normalizeNoteLine);
  // The longest common run of lines, by what they say (classic LCS table).
  const common: number[][] = Array.from({ length: a.length + 1 }, () =>
    new Array<number>(b.length + 1).fill(0),
  );
  for (let i = a.length - 1; i >= 0; i -= 1) {
    const row = common[i] ?? [];
    const below = common[i + 1] ?? [];
    for (let j = b.length - 1; j >= 0; j -= 1) {
      row[j] = a[i] === b[j] ? (below[j + 1] ?? 0) + 1 : Math.max(below[j] ?? 0, row[j + 1] ?? 0);
    }
  }
  const changed: ChangedLine[] = [];
  let gone: string[] = [];
  let came: string[] = [];
  const flush = (): void => {
    if (gone.length === 0 && came.length === 0) return;
    changed.push({ before: gone.join('\n'), after: came.join('\n') });
    gone = [];
    came = [];
  };
  let i = 0;
  let j = 0;
  while (i < from.length || j < to.length) {
    if (i < from.length && j < to.length && a[i] === b[j]) {
      flush();
      const was = from[i] ?? '';
      const now = to[j] ?? '';
      if (was.trimEnd() !== now.trimEnd()) changed.push({ before: was, after: now });
      i += 1;
      j += 1;
    } else if (
      j < to.length &&
      (i === from.length || (common[i]?.[j + 1] ?? 0) >= (common[i + 1]?.[j] ?? 0))
    ) {
      came.push(to[j] ?? '');
      j += 1;
    } else {
      gone.push(from[i] ?? '');
      i += 1;
    }
  }
  flush();
  return changed;
}
