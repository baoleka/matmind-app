/**
 * The head of an entry of the merge preview (SPEC §7 Inbox): where it goes,
 * in a few words with their icon, and why. Every entry has one, so what a tap
 * on Apply does is read down the page: "New card", "Add to “Knee Slide”",
 * "Already in “Half Guard Sweep”", "Your call", "Left out". Pure: no React.
 */
import {
  CircleQuestionMark,
  CopyCheck,
  Merge,
  Pencil,
  Plus,
  X,
  type LucideIcon,
} from '../../ui/icons';
import { DEDUP_COPY, FIELD_LABELS, listWords } from '../dedup/dedupCopy';
import { INBOX_COPY } from './inboxCopy';
import type { MergeEntryDraft } from './inboxLogic';

export interface EntryHead {
  icon: LucideIcon;
  title: string;
  /** Why, one fact a line; none for a plain new card. */
  lines: string[];
}

/** The fields a card leaves blank that the entry fills, as their labels read. */
function filledFields(entry: MergeEntryDraft): string {
  const card = entry.existing;
  if (card === null) return '';
  const fields = [
    ['type', card.type, entry.type],
    ['leads_to', card.leads_to, entry.leadsTo],
    ['trigger', card.trigger, entry.trigger],
    ['priority', card.priority, entry.priority],
    ['cue', card.cue, entry.cue],
  ] as const;
  return listWords(
    fields
      .filter(([, was, now]) => (was === null || was === '') && now !== null && now !== '')
      .map(([key]) => FIELD_LABELS[key]),
  );
}

/**
 * An AI update the app turned into an add: it would have taken lines out. The
 * user takes the old lines out on the card; "add it anyway" (`verbatim`) adds
 * the whole note as it is, so there is nothing to say there.
 */
function isCorrection(entry: MergeEntryDraft): boolean {
  const { resolution } = entry;
  return (
    entry.originalAction === 'update' &&
    entry.action === 'append' &&
    ((resolution.kind === 'merge' && !resolution.verbatim) || resolution.kind === 'skip')
  );
}

const said = (...parts: (string | null)[]): string[] =>
  parts.filter((part): part is string => part !== null && part !== '');

export function entryHead(entry: MergeEntryDraft, positionName: (id: string) => string): EntryHead {
  const { resolution } = entry;
  // A question or a merge is read against a card; the entry's own name stands
  // in for one that is not there.
  const card = entry.existing?.name ?? entry.name;
  // The card's position, said only when it is not the section's own.
  const where = (id: string | null): string | null =>
    id === null || id === entry.positionId ? null : positionName(id);
  const there = where(entry.existing?.position_id ?? null);
  const folded = entry.folded > 0 ? DEDUP_COPY.folded(entry.folded) : null;

  // What you turned off says only that; a card that already had it all starts
  // off by itself, and keeps saying why.
  if (!entry.accepted && resolution.kind !== 'skip') {
    return { icon: X, title: INBOX_COPY.leftOut, lines: [] };
  }
  switch (resolution.kind) {
    case 'ask':
      return { icon: CircleQuestionMark, title: DEDUP_COPY.yourCall, lines: said(folded) };
    case 'create':
      return {
        icon: Plus,
        title: DEDUP_COPY.newCard,
        lines: said(
          entry.danglingTechnique ? INBOX_COPY.cardUnknown : null,
          resolution.reason,
          folded,
        ),
      };
    case 'kept':
      return {
        icon: Plus,
        title: DEDUP_COPY.newCard,
        lines: said(DEDUP_COPY.keptApart(resolution.from.name), folded),
      };
    case 'update':
      return {
        icon: Pencil,
        title: DEDUP_COPY.updates(card, there),
        lines: said(resolution.reason, folded),
      };
    case 'skip':
      return {
        icon: CopyCheck,
        title: DEDUP_COPY.alreadyIn(card, there),
        lines: isCorrection(entry)
          ? said(resolution.reason, DEDUP_COPY.correctionNothingNew)
          : said(DEDUP_COPY.nothingNew),
      };
    case 'merge': {
      const pick = resolution.picked;
      const fills = entry.notesMd.trim() === '' ? filledFields(entry) : '';
      return {
        icon: Merge,
        title: DEDUP_COPY.goesInto(card, there),
        lines: said(
          resolution.by === 'exact' ? DEDUP_COPY.whyExact : null,
          resolution.by === 'you' ? DEDUP_COPY.whyYou : null,
          pick === undefined ? null : DEDUP_COPY.aiPicked(pick.name, where(pick.positionId)),
          // By name alone the AI gave no reason; with a pick of its own it did.
          resolution.by === 'ai' || pick !== undefined ? resolution.reason : null,
          !isCorrection(entry)
            ? null
            : fills === ''
              ? DEDUP_COPY.correctionAdds
              : DEDUP_COPY.correctionFills(fills),
          folded,
          entry.repeated.length > 0 ? DEDUP_COPY.comeAlong(entry.repeated.length) : null,
          entry.elsewhere.length > 0
            ? DEDUP_COPY.alsoElsewhere(entry.elsewhere.length, card)
            : null,
        ),
      };
    }
  }
}
