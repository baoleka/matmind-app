/**
 * What you did on a note's preview before you left it (SPEC §7 Inbox), so that
 * a look at a card or at another note costs nothing. In memory, by note and
 * proposal, until the note is applied.
 *
 * Kept are the preview as it was built and as you left it. Opened again, the
 * note is built from the cards as they are now, and an entry that comes out as
 * it did is yours, as you left it. Where a card it depends on changed, or one
 * came or went, the entry is built with your words in place of the AI's, and
 * what you did on it is done again if it still fits:
 * - an answer, about the same card; a card you sent it to, while it is there;
 * - a field you typed over a card's own, while the card says there what it
 *   said, or nothing: what the card was given since is never written over;
 * - an entry you left out stays out.
 */
import type {
  InboxItemRow,
  PositionRow,
  StructureProposal,
  TechniqueRow,
} from '../../../shared/types';
import {
  addedAnyway,
  buildMergePlan,
  decidedEntry,
  matchOf,
  offersItsCard,
  patchedEntry,
  type EntryChoice,
  type MergeEntryDraft,
  type MergePlan,
} from './inboxLogic';

/** A note's preview: as built from the cards, and as you have it. */
export interface Preview {
  built: MergePlan;
  plan: MergePlan;
}

interface Kept extends Preview {
  of: string;
  /** The cards each entry has been shown beside, by its key: "A new card" was said of those. */
  beside: ReadonlyMap<string, ReadonlySet<string>>;
}

const kept = new Map<string, Kept>();

/** A preview belongs to a note and to one proposal: the FULL text, not its length. */
export const planKey = (item: InboxItemRow): string => `${item.id}:${item.proposal_json ?? ''}`;

/** For a preview as it opens, then at each change: the cards it is shown beside add up. */
export function keepAnswers(item: InboxItemRow, preview: Preview): void {
  const of = planKey(item);
  const before = kept.get(item.id);
  const beside = new Map(before?.of === of ? before.beside : []);
  for (const [key, entry] of entriesOf(preview.plan)) {
    const id = matchOf(entry)?.id;
    if (id !== undefined) beside.set(key, new Set([...(beside.get(key) ?? []), id]));
  }
  kept.set(item.id, { ...preview, of, beside });
}

export function dropAnswers(id: string): void {
  kept.delete(id);
}

/** The note's preview from the cards as they are now, with what you did on it before you left. */
export function openPreview(
  item: InboxItemRow,
  proposal: StructureProposal,
  positions: readonly PositionRow[],
  techniques: readonly TechniqueRow[],
): Preview {
  const before = kept.get(item.id);
  if (before === undefined || before.of !== planKey(item) || before.plan === before.built) {
    const plan = buildMergePlan(proposal, positions, techniques);
    return { built: plan, plan };
  }
  // One reading of the note: the entries it had then, once in the AI's words and once in yours.
  const then = entriesOf(before.built);
  const left = entriesOf(before.plan);
  const read = (entries: ReadonlyMap<string, MergeEntryDraft>): MergePlan =>
    buildMergePlan(proposal, positions, techniques, (key) => entries.get(key) ?? null);
  const built = read(then);
  const now = entriesOf(built);
  const yours = read(left);
  const again = (entry: MergeEntryDraft): MergeEntryDraft => {
    const [was, mine, is] = [then, left, now].map((entries) => entries.get(entry.key));
    if (was === undefined || mine === undefined || is === undefined) return entry;
    const card = matchOf(mine);
    const isAsLeft =
      isSame(was, is) && isSame(card, techniques.find((row) => row.id === card?.id) ?? null);
    const beside = before.beside.get(entry.key);
    const done = isAsLeft ? mine : doneAgain(was, mine, is, entry, techniques, beside);
    return offersItsCard({ ...done, choices: is.choices }, positions);
  };
  const targets = yours.targets.map((target) => ({
    ...target,
    entries: target.entries.map(again),
  }));
  return { built, plan: { ...yours, targets } };
}

function entriesOf(plan: MergePlan): Map<string, MergeEntryDraft> {
  return new Map(plan.targets.flatMap(({ entries }) => entries).map((entry) => [entry.key, entry]));
}

/**
 * What decides nothing here: when a card was saved, its star and its place in
 * the list; and the other cards an entry could go into, which are only offered.
 */
const ASIDE = new Set([
  'choices',
  'created_at',
  'in_gameplan',
  'sort_order',
  'updated_at',
  'updated_seq',
]);
const isSame = (a: unknown, b: unknown): boolean => {
  const [one, other] = [a, b].map((value) =>
    JSON.stringify(value, (key, part: unknown) => (ASIDE.has(key) ? undefined : part)),
  );
  return one === other;
};

/**
 * What you did on an entry, done on it again: `was` as it was built then,
 * `left` as you left it, `is` as it is built from today's cards, and `now` as
 * it is with your words in place of the AI's. `beside`: the cards it has been
 * shown with.
 */
function doneAgain(
  was: MergeEntryDraft,
  left: MergeEntryDraft,
  is: MergeEntryDraft,
  now: MergeEntryDraft,
  techniques: readonly TechniqueRow[],
  beside: ReadonlySet<string> | undefined,
): MergeEntryDraft {
  const choice = choiceOf(was, left);
  let next = now;
  if (isRewrite(left) && isRewrite(is) && hasSameNotes(is.existing, left.existing)) {
    // The notes it takes the place of are those you saw: your cuts stand. Of
    // any others, and of what you left as an addition, `now` takes nothing out.
    next = patchedEntry(is, { notesMd: left.proposed.notesMd });
  } else if (choice === 'new') {
    // Said of the cards you had it beside, it says nothing of another one.
    const about = matchOf(now)?.id;
    if (about === undefined || beside?.has(about) === true) {
      const from = techniques.find((row) => isLive(row, matchOf(left)?.id));
      const own = decidedEntry(now, choice, techniques);
      const { resolution } = own;
      // The name is the one it had.
      next = {
        ...own,
        name: left.name,
        resolution: from === undefined ? resolution : { kind: 'kept', from },
      };
    }
  } else if (choice !== null && techniques.some((row) => isLive(row, choice.goTo))) {
    next = decidedEntry(now, choice, techniques);
  }
  const card = left.existing;
  // Turned on though its card said it all: so it is still, by the same card.
  if (card !== null && isAnyway(left) && next.existing?.id === card.id) {
    if (next.resolution.kind === 'skip' || next.existing.notes_md === card.notes_md) {
      next = addedAnyway(next);
    }
  }
  const before =
    card === null || choice === null
      ? was
      : decidedEntry({ ...was, proposed: left.proposed }, choice, [card]);
  // Typed over the card's own, or for a card of its own.
  const [own, said] = card === null ? [left.proposed, was.proposed] : [left, before];
  const typed = CARD_FIELDS.filter((field) => own[field] !== said[field]);
  next = withFields(next, typed, left);
  // Off by your hand: one whose card said it all was off by itself.
  const isLeftOut = !left.accepted && left.resolution.kind !== 'skip';
  return isLeftOut ? patchedEntry(next, { accepted: false }) : next;
}

const isLive = (row: TechniqueRow, id: string | undefined): boolean =>
  row.id === id && row.deleted_at === null;

/** The AI's "update": it takes the place of its card's notes. */
const isRewrite = ({ resolution }: MergeEntryDraft): boolean => resolution.kind === 'update';

const hasSameNotes = (a: TechniqueRow | null, b: TechniqueRow | null): boolean =>
  a?.id === b?.id && a?.notes_md === b?.notes_md;

/** "Add it anyway". */
const isAnyway = ({ resolution }: MergeEntryDraft): boolean =>
  resolution.kind === 'merge' && resolution.verbatim;

/** What you picked for an entry: a card, a card of its own, or nothing. */
function choiceOf(was: MergeEntryDraft, left: MergeEntryDraft): EntryChoice | null {
  const { resolution, existing } = left;
  if (resolution.kind === 'kept') return 'new';
  if (existing === null || !('by' in resolution) || resolution.by !== 'you') return null;
  return isAnyway(left) && existing.id === was.existing?.id ? null : { goTo: existing.id };
}

const CARD_FIELDS = ['name', 'type', 'leadsTo', 'trigger', 'priority', 'cue', 'giOnly'] as const;
type CardField = (typeof CARD_FIELDS)[number];

const fieldsOf = (card: TechniqueRow): Pick<MergeEntryDraft, CardField> => ({
  name: card.name,
  type: card.type,
  leadsTo: card.leads_to,
  trigger: card.trigger,
  priority: card.priority,
  cue: card.cue,
  giOnly: card.gi_only === 1,
});

/**
 * The fields you typed (`left`), on `next`. A new card takes them all; a card,
 * those it says nothing in, and those you typed over what it says still. One
 * it was given another value in since, or that you never saw it say, keeps
 * that: neither your word nor the AI's goes over it.
 */
function withFields(
  next: MergeEntryDraft,
  typed: readonly CardField[],
  left: MergeEntryDraft,
): MergeEntryDraft {
  const pick = (from: Partial<MergeEntryDraft>, fields: readonly CardField[]) =>
    Object.fromEntries(fields.map((field) => [field, from[field]]));
  if (next.existing === null) return patchedEntry(next, pick(left, typed));
  const says = fieldsOf(next.existing);
  const seen = left.existing?.id === next.existing.id ? fieldsOf(left.existing) : null;
  const isYours = (field: CardField): boolean =>
    says[field] === null || says[field] === '' || says[field] === seen?.[field];
  const yours = typed.filter(isYours);
  const hasMore = yours.some((field) => left[field] !== says[field]);
  return patchedEntry(hasMore ? takesFields(next) : next, {
    ...pick(says, typed),
    ...pick(left, yours),
  });
}

/** An entry whose card says all of the note has a field to fill all the same: on, with nothing to add. */
function takesFields(entry: MergeEntryDraft): MergeEntryDraft {
  const { resolution } = entry;
  if (resolution.kind !== 'skip') return entry;
  const { by, reason } = resolution;
  return {
    ...entry,
    accepted: true,
    notesMd: '',
    resolution: { kind: 'merge', by, reason, verbatim: false },
  };
}
