/**
 * Merging two cards into one (SPEC §7 Library "Find duplicates"; the rule in
 * shared/dedup.ts). The survivor keeps its id, its name, its trigger and its
 * review history; it takes the absorbed card's new blocks (under a
 * "### <absorbed name>" heading when the two names differ), its values for
 * the survivor's blank fields (never a destination in its own position),
 * its missing concept tags and its videos. The absorbed card is tombstoned,
 * its history kept on its own id: `review_log` is append-only and
 * `srs_state` is derived, so SM-2 is untouched.
 *
 * Pure: the repo writes what `planCardMerge` returns in ONE transaction, all
 * at one instant strictly after every row it replaces (`mergedAt`: a tie or
 * an older instant would lose the server's last-write-wins). The snapshot
 * says what the merge did — the text it appended, the fields it filled, the
 * tags and videos it moved — and `planMergeUndo` puts the card that stayed
 * back exactly while it is as the merge left it (compared by content, not by
 * instant: it works in any order and after a server that clamped a clock);
 * once anything changed it since, what changed it may rely on what the
 * merge brought, so only the other card and its videos come back.
 */
import { instantAfter, latestInstant } from './instant';
import {
  appendNotes,
  CARD_FIELD_KEYS,
  fillBlankFields,
  novelNotes,
  placeTokens,
  resolveLeadsTo,
  type CardFields,
  type PositionLike,
} from './dedup';
import type {
  MediaRow,
  MutationRow,
  PositionRow,
  SrsStateRow,
  TechniqueConceptRow,
  TechniqueRow,
} from './types';

/** A card with its review state (null: never reviewed, or no row yet). */
export interface MergeSide {
  technique: TechniqueRow;
  srs: SrsStateRow | null;
}

function lastReviewMs(srs: SrsStateRow | null): number {
  const at = srs?.last_review ?? null;
  return at === null ? -1 : Date.parse(at);
}

/**
 * Which card survives a merge. In a pair filed from both ends, the card at
 * the move's start: it carries the `leads_to` edge the map draws. Otherwise
 * the stronger history — more repetitions, a longer interval, the latest
 * review — then a card with a trigger, more notes, the older card, the id.
 */
export function chooseSurvivor(
  a: MergeSide,
  b: MergeSide,
  positions: readonly PositionLike[],
): { survivor: TechniqueRow; absorbed: TechniqueRow } {
  const ta = a.technique;
  const tb = b.technique;
  if (ta.position_id !== tb.position_id) {
    if (resolveLeadsTo(ta.leads_to, positions) === tb.position_id) {
      return { survivor: ta, absorbed: tb };
    }
    if (resolveLeadsTo(tb.leads_to, positions) === ta.position_id) {
      return { survivor: tb, absorbed: ta };
    }
  }
  const hasTrigger = (t: TechniqueRow): number => ((t.trigger ?? '').trim() === '' ? 0 : 1);
  const order =
    (b.srs?.repetitions ?? 0) - (a.srs?.repetitions ?? 0) ||
    (b.srs?.interval_days ?? 0) - (a.srs?.interval_days ?? 0) ||
    lastReviewMs(b.srs) - lastReviewMs(a.srs) ||
    hasTrigger(tb) - hasTrigger(ta) ||
    tb.notes_md.length - ta.notes_md.length ||
    ta.created_at.localeCompare(tb.created_at) ||
    ta.id.localeCompare(tb.id);
  return order <= 0 ? { survivor: ta, absorbed: tb } : { survivor: tb, absorbed: ta };
}

function stripSeq<T extends { updated_seq?: number }>(row: T): Omit<T, 'updated_seq'> {
  const copy: T = { ...row };
  delete copy.updated_seq;
  return copy;
}

// The write-instant helpers live in ./instant (import-free, for the repo on
// the graph's budgeted path); re-exported for this module's importers.
export { instantAfter, latestInstant } from './instant';

export interface CardMergeInput {
  survivor: TechniqueRow;
  absorbed: TechniqueRow;
  /** Live concept ids tagged on each card. */
  survivorTags: readonly string[];
  absorbedTags: readonly string[];
  /** The absorbed card's live videos, and the survivor's own (their order follows). */
  absorbedMedia: readonly MediaRow[];
  survivorMedia: readonly MediaRow[];
  positions: readonly Pick<PositionRow, 'id' | 'name' | 'deleted_at'>[];
  /** The merge's one instant: every row it writes carries it (strictly after each of them). */
  now: string;
}

export interface CardMergePlan {
  /** The survivor's row after the merge. */
  survivor: MutationRow<'techniques'>;
  /** The absorbed card, tombstoned. */
  absorbed: MutationRow<'techniques'>;
  /** New concept links on the survivor. */
  addTags: MutationRow<'technique_concepts'>[];
  /** The absorbed card's videos, now the survivor's (after its own). */
  moveMedia: MutationRow<'media'>[];
  /** The text appended to the survivor's notes ('' when none). */
  appended: string;
  /** What changed on the survivor, for the words that say so. */
  addedLines: number;
  filled: (keyof CardFields)[];
}

/** The survivor's notes with the absorbed card's new blocks under its name. */
export function mergedNotes(
  survivor: TechniqueRow,
  absorbed: TechniqueRow,
  positions: readonly Pick<PositionRow, 'id' | 'name'>[],
): { notes: string; appended: string; addedLines: number } {
  const { novel } = novelNotes(absorbed.notes_md, survivor.notes_md, [
    survivor.name,
    absorbed.name,
  ]);
  if (novel === '') return { notes: survivor.notes_md, appended: '', addedLines: 0 };
  const placeOf = (t: TechniqueRow): string =>
    placeTokens(t.name, positions.find((p) => p.id === t.position_id) ?? null).join(' ');
  const heading = placeOf(survivor) === placeOf(absorbed) ? '' : `### ${absorbed.name}\n\n`;
  // appendNotes writes it from its own left edge: its indents stay relative.
  // Read as every later reader reads the card — its own name its only title:
  // the heading over the absorbed card's block is a heading there.
  const notes = appendNotes(survivor.notes_md, `${heading}${novel}`, [survivor.name]);
  return {
    notes,
    // What the merge wrote after the card's own notes — the rule before the
    // block too, when one was needed — so an undo takes all of it out.
    appended: notes.slice(survivor.notes_md.trimEnd().length).replace(/^\n+/u, '').trimEnd(),
    addedLines: novel.split('\n').filter((line) => line.trim() !== '').length,
  };
}

/** Plan a merge of `absorbed` into `survivor` (see the module comment). */
export function planCardMerge(input: CardMergeInput): CardMergePlan {
  const { survivor, absorbed, now } = input;
  const { notes, appended, addedLines } = mergedNotes(survivor, absorbed, input.positions);
  // A destination in the survivor's own position is no destination (a both-ends
  // pair merged into its end card): never filled.
  const ownDestination =
    resolveLeadsTo(absorbed.leads_to, input.positions) === survivor.position_id;
  const { fields, filled } = fillBlankFields(
    {
      type: survivor.type,
      leads_to: survivor.leads_to,
      trigger: survivor.trigger,
      priority: survivor.priority,
      cue: survivor.cue,
    },
    {
      // The sentinel never travels: a page's "type" is not a card's category.
      type: absorbed.type === 'reference' ? null : absorbed.type,
      leads_to: ownDestination ? null : absorbed.leads_to,
      trigger: absorbed.trigger,
      priority: absorbed.priority,
      cue: absorbed.cue,
    },
  );
  const tagged = new Set(input.survivorTags);
  const addTags = [...new Set(input.absorbedTags)]
    .filter((conceptId) => !tagged.has(conceptId))
    .sort()
    .map((conceptId) => ({
      technique_id: survivor.id,
      concept_id: conceptId,
      updated_at: now,
      deleted_at: null,
    }));
  const lastSort = input.survivorMedia.reduce((max, row) => Math.max(max, row.sort_order), -1);
  const moveMedia = [...input.absorbedMedia]
    .sort((a, b) => a.sort_order - b.sort_order || a.created_at.localeCompare(b.created_at))
    .map((row, index) => ({
      ...stripSeq(row),
      owner_kind: 'technique' as const,
      owner_id: survivor.id,
      sort_order: lastSort + 1 + index,
      updated_at: now,
    }));
  return {
    survivor: {
      ...stripSeq(survivor),
      notes_md: notes,
      type: fields.type,
      leads_to: fields.leads_to,
      trigger: fields.trigger,
      priority: fields.priority,
      cue: fields.cue,
      in_gameplan: survivor.in_gameplan === 1 || absorbed.in_gameplan === 1 ? 1 : 0,
      updated_at: now,
    },
    absorbed: { ...stripSeq(absorbed), updated_at: now, deleted_at: now },
    addTags,
    moveMedia,
    appended,
    addedLines,
    filled,
  };
}

/** What a merge did, kept so it can be undone (the device keeps the last few). */
export interface MergeSnapshot {
  /**
   * The merge's identity, `<mergedAt>|<survivor id>|<absorbed id>`: two
   * merges never share one (a survivor's instants only grow). Stored, so the
   * device's list of merges compares them without loading this module.
   */
  id: string;
  /** The merge's one instant (every row it wrote carries it). */
  mergedAt: string;
  survivorBefore: MutationRow<'techniques'>;
  absorbedBefore: MutationRow<'techniques'>;
  /** The text the merge appended to the survivor's notes ('' when none). */
  appended: string;
  /** The survivor fields the merge filled, with the values it wrote. */
  filled: Partial<Record<keyof CardFields, string | number>>;
  /** The survivor's game-plan flag before the merge, and after it. */
  inGameplan: { before: 0 | 1; after: 0 | 1 };
  /** Concept ids the merge tagged on the survivor (it did not carry them). */
  addedTags: string[];
  /** Every live concept id the absorbed card carried: another merge's undo keeps one it needs. */
  absorbedTags: string[];
  /** The videos it moved: where each came from. */
  movedMedia: { id: string; ownerId: string; sortOrder: number }[];
}

export function snapshotOf(input: CardMergeInput, plan: CardMergePlan): MergeSnapshot {
  const filled: Partial<Record<keyof CardFields, string | number>> = {};
  for (const key of plan.filled) {
    const value = plan.survivor[key];
    if (value !== null && value !== undefined) filled[key] = value;
  }
  return {
    id: `${input.now}|${input.survivor.id}|${input.absorbed.id}`,
    mergedAt: input.now,
    survivorBefore: stripSeq(input.survivor),
    absorbedBefore: stripSeq(input.absorbed),
    appended: plan.appended,
    filled,
    inGameplan: {
      before: input.survivor.in_gameplan === 1 ? 1 : 0,
      after: plan.survivor.in_gameplan === 1 ? 1 : 0,
    },
    addedTags: plan.addTags.map((row) => row.concept_id),
    absorbedTags: [...new Set(input.absorbedTags)].sort(),
    movedMedia: input.absorbedMedia.map((row) => ({
      id: row.id,
      ownerId: row.owner_id,
      sortOrder: row.sort_order,
    })),
  };
}

/** The survivor's notes right after the merge: its own, then what the merge wrote. */
export function notesAfterMerge(snapshot: MergeSnapshot): string {
  const before = snapshot.survivorBefore.notes_md;
  if (snapshot.appended === '') return before;
  const base = before.trimEnd();
  return base === '' ? snapshot.appended : `${base}\n\n${snapshot.appended}`;
}

/**
 * Whether the survivor reads as the merge left it (`after`) or as it was
 * before (`!after`): its notes, the fields a merge fills and its game-plan
 * flag — what a merge changes, and what an edit since may rely on.
 */
function survivorReads(survivor: TechniqueRow, snapshot: MergeSnapshot, after: boolean): boolean {
  const before = snapshot.survivorBefore;
  const notes = after ? notesAfterMerge(snapshot) : before.notes_md;
  const flag = after ? snapshot.inGameplan.after : snapshot.inGameplan.before;
  return (
    survivor.notes_md === notes &&
    survivor.in_gameplan === flag &&
    CARD_FIELD_KEYS.every((key) => {
      const value = after && key in snapshot.filled ? snapshot.filled[key] : before[key];
      return (survivor[key] ?? null) === (value ?? null);
    })
  );
}

/**
 * Whether a merge's survivor still reads as the merge left it — its notes,
 * the fields the merge filled, its game-plan flag: the merge's Undo is exact
 * only then (Check formatting holds such a card out of Tidy all).
 */
export function readsAsMerged(survivor: TechniqueRow, snapshot: MergeSnapshot): boolean {
  return survivorReads(survivor, snapshot, true);
}

export interface MergeUndoLive {
  survivor: TechniqueRow | undefined;
  absorbed: TechniqueRow | undefined;
  /** The survivor's concept links (any state). */
  tags: readonly TechniqueConceptRow[];
  /** The moved videos as they are now. */
  media: readonly MediaRow[];
  /** Other merges into the same survivor still in effect (they keep the tags and the flag they need). */
  others: readonly MergeSnapshot[];
  /**
   * Another card was (or may have been, on the other device) merged into the
   * survivor since: what this merge added may be what that card needs too,
   * so nothing is taken out of the survivor.
   */
  shared: boolean;
}

/**
 * Why an undo left what the merge did in the survivor: it was changed since
 * ('edited'); another card was merged into it since ('shared'); it was
 * deleted or merged away since ('gone'); the merge was undone already, here
 * or elsewhere ('already': nothing left to do).
 */
export type UndoPartial = 'edited' | 'shared' | 'gone' | 'already' | null;

export interface MergeUndoPlan {
  techniques: MutationRow<'techniques'>[];
  tags: MutationRow<'technique_concepts'>[];
  media: MutationRow<'media'>[];
  partial: UndoPartial;
}

/**
 * Undo a merge with new writes, strictly after every row they replace: the
 * absorbed card comes back and the videos still on the survivor go back.
 * While the survivor reads exactly as the merge left it (`survivorReads`:
 * its notes, the fields a merge fills, its game-plan flag), it is put back
 * as it was — its notes and the fields the merge filled, its flag unless
 * another merge still in effect brought it too — and the tags the merge
 * added go, unless another merge still in effect brought them too. Once
 * anything changed it since — an edit, an Inbox capture, "Add to it" — what
 * changed it may rely on what the merge brought, so nothing is taken out
 * ('edited'); the same when another card was merged into it since
 * (`live.shared`), or it is gone. Undone already (the absorbed card back,
 * the survivor as it was): nothing to do ('already'). Run twice, the second
 * plan writes nothing.
 */
export function planMergeUndo(
  snapshot: MergeSnapshot,
  live: MergeUndoLive,
  clock: string,
): MergeUndoPlan {
  const survivor = live.survivor;
  const survivorGone = survivor === undefined || survivor.deleted_at !== null;
  const reviveAbsorbed = live.absorbed === undefined || live.absorbed.deleted_at !== null;
  const asLeft = !survivorGone && survivorReads(survivor, snapshot, true);
  const undoneAlready =
    !reviveAbsorbed && (survivorGone || survivorReads(survivor, snapshot, false));
  const takeOut = asLeft && !live.shared && !undoneAlready;

  const from = new Map(snapshot.movedMedia.map((row) => [row.id, row] as const));
  const survivorId = snapshot.survivorBefore.id;
  const moveBack = live.media.filter(
    (row) => from.has(row.id) && row.deleted_at === null && row.owner_id === survivorId,
  );
  const added = new Set(snapshot.addedTags);
  const needed = new Set(live.others.flatMap((other) => other.absorbedTags));
  const tagsOut = takeOut
    ? live.tags.filter(
        (row) =>
          added.has(row.concept_id) && row.deleted_at === null && !needed.has(row.concept_id),
      )
    : [];

  // The survivor as it was before the merge, where the merge changed it.
  let survivorWrite: MutationRow<'techniques'> | null = null;
  if (takeOut && !survivorGone) {
    const next: MutationRow<'techniques'> = {
      ...stripSeq(survivor),
      notes_md: snapshot.survivorBefore.notes_md,
    };
    for (const key of Object.keys(snapshot.filled) as (keyof CardFields)[]) {
      Object.assign(next, { [key]: snapshot.survivorBefore[key] });
    }
    const stillOn = live.others.some((other) => other.absorbedBefore.in_gameplan === 1);
    if (snapshot.inGameplan.before !== snapshot.inGameplan.after && !stillOn) {
      next.in_gameplan = snapshot.inGameplan.before;
    }
    const changed =
      next.notes_md !== survivor.notes_md ||
      next.in_gameplan !== survivor.in_gameplan ||
      CARD_FIELD_KEYS.some((key) => next[key] !== survivor[key]);
    if (changed) survivorWrite = next;
  }

  const now = instantAfter(
    clock,
    latestInstant([
      snapshot.mergedAt,
      survivor?.updated_at,
      live.absorbed?.updated_at,
      ...tagsOut.map((row) => row.updated_at),
      ...moveBack.map((row) => row.updated_at),
    ]),
  );
  const techniques: MutationRow<'techniques'>[] = [];
  if (reviveAbsorbed) {
    techniques.push({
      ...stripSeq(live.absorbed ?? (snapshot.absorbedBefore as TechniqueRow)),
      deleted_at: null,
      updated_at: now,
    });
  }
  if (survivorWrite !== null) techniques.push({ ...survivorWrite, updated_at: now });
  return {
    techniques,
    tags: tagsOut.map((row) => ({ ...stripSeq(row), updated_at: now, deleted_at: now })),
    media: moveBack.map((row) => {
      const origin = from.get(row.id);
      return {
        ...stripSeq(row),
        owner_id: origin?.ownerId ?? row.owner_id,
        sort_order: origin?.sortOrder ?? row.sort_order,
        updated_at: now,
      };
    }),
    partial: undoneAlready
      ? 'already'
      : survivorGone
        ? 'gone'
        : live.shared
          ? 'shared'
          : !asLeft
            ? 'edited'
            : null,
  };
}
