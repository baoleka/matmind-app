/**
 * Merging two cards on this device (SPEC §7 Library "Find duplicates"; the
 * plan in shared/cardMerge.ts). A module of its own, loaded only with the
 * deck check and the editor's "Merge into": repo.ts is on the graph's
 * budgeted load path (§13), and the matcher would ride along.
 *
 * Each call is ONE Dexie transaction over techniques, technique_concepts,
 * media and the outbox, against the rows as stored at that moment, every
 * write at one instant strictly after each row it replaces AS THIS DEVICE
 * HOLDS IT — never a tie with, or older than, those rows — each row its own
 * outbox op (§4). Against what the server holds, plain last-write-wins: an
 * edit the other device made BEFORE this write's instant, not pulled here
 * yet, loses to it (kept in revisions, with a conflict toast here — Find
 * duplicates' automatic merges wait for a full sync for that reason); one
 * stamped after it wins (this write goes to revisions, toast); one at the
 * very same instant ties — nothing to keep when the content is the same,
 * else this write is kept in revisions with the toast (§4 step 5). When the
 * clock is not past the rows, the instant lands 1–999 ms after them, at
 * random, so a tie is rare (`instantAfter`, owner decision 2026-10-31).
 */
import {
  instantAfter,
  latestInstant,
  planCardMerge,
  planMergeUndo,
  snapshotOf,
  type CardMergeInput,
  type MergeSnapshot,
  type UndoPartial,
} from '../../shared/cardMerge';
import { compareNames, novelNotes, resolveLeadsTo, type PositionLike } from '../../shared/dedup';
import { isReference } from '../../shared/reviewCard';
import type { MediaRow, TechniqueConceptRow, TechniqueRow } from '../../shared/types';
import { notifyLocalMutation } from '../sync/engine';
import { getDb } from './dexie';
import { queueInTxn } from './repo';

/** A merge the rows as stored refuse: a card gone or changed since it was read, a reference page, one card twice. */
export class MergeRefusedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MergeRefusedError';
  }
}

function isAlive(row: { deleted_at: string | null }): boolean {
  return row.deleted_at === null;
}

/** The versions a caller read the two cards at: a card changed since is refused. */
export interface MergeExpect {
  survivor?: string;
  absorbed?: string;
}

export interface MergeOptions {
  expect?: MergeExpect;
}

/**
 * Merge `absorbedId` into `survivorId` (`planCardMerge`): the survivor takes
 * the new blocks, the blank fields, the missing tags and the videos; the
 * absorbed card is tombstoned; SM-2 is untouched (both histories stay on
 * their own ids). Returns what an undo needs.
 */
export async function mergeTechniques(
  survivorId: string,
  absorbedId: string,
  { expect = {} }: MergeOptions = {},
): Promise<MergeSnapshot> {
  if (survivorId === absorbedId) throw new MergeRefusedError('one card twice');
  const db = getDb();
  let snapshot: MergeSnapshot | null = null;
  await db.transaction(
    'rw',
    [db.techniques, db.technique_concepts, db.media, db.positions, db.outbox],
    async () => {
      const [survivor, absorbed] = await Promise.all([
        db.techniques.get(survivorId),
        db.techniques.get(absorbedId),
      ]);
      if (survivor === undefined || absorbed === undefined) {
        throw new MergeRefusedError('a card is missing');
      }
      if (!isAlive(survivor) || !isAlive(absorbed)) throw new MergeRefusedError('a card is gone');
      if (isReference(survivor) || isReference(absorbed)) {
        throw new MergeRefusedError('a reference page is not a card');
      }
      if (
        (expect.survivor !== undefined && survivor.updated_at !== expect.survivor) ||
        (expect.absorbed !== undefined && absorbed.updated_at !== expect.absorbed)
      ) {
        throw new MergeRefusedError('a card changed since it was read');
      }
      const tagRows = async (id: string) =>
        db.technique_concepts.where('technique_id').equals(id).toArray();
      const videosOf = async (id: string): Promise<MediaRow[]> =>
        (await db.media.where('owner_id').equals(id).toArray()).filter(
          (row) => isAlive(row) && row.owner_kind === 'technique',
        );
      const survivorTagRows = await tagRows(survivorId);
      const absorbedTagRows = await tagRows(absorbedId);
      const absorbedMedia = await videosOf(absorbedId);
      const draft: Omit<CardMergeInput, 'now'> = {
        survivor,
        absorbed,
        survivorTags: survivorTagRows.filter(isAlive).map((row) => row.concept_id),
        absorbedTags: absorbedTagRows.filter(isAlive).map((row) => row.concept_id),
        absorbedMedia,
        survivorMedia: await videosOf(survivorId),
        positions: await db.positions.toArray(),
      };
      // Strictly after every row the merge replaces: the two cards, a tag
      // link it revives (a tombstone with that key), the videos it moves.
      const absorbedTagIds = new Set(draft.absorbedTags);
      const now = instantAfter(
        new Date().toISOString(),
        latestInstant([
          survivor.updated_at,
          absorbed.updated_at,
          ...survivorTagRows
            .filter((row) => absorbedTagIds.has(row.concept_id))
            .map((row) => row.updated_at),
          ...absorbedMedia.map((row) => row.updated_at),
        ]),
      );
      const input: CardMergeInput = { ...draft, now };
      const plan = planCardMerge(input);
      await queueInTxn(db, 'techniques', survivorId, plan.survivor, now);
      await queueInTxn(db, 'techniques', absorbedId, plan.absorbed, now);
      for (const row of plan.addTags) {
        await queueInTxn(db, 'technique_concepts', [row.technique_id, row.concept_id], row, now);
      }
      for (const row of plan.moveMedia) await queueInTxn(db, 'media', row.id, row, now);
      snapshot = snapshotOf(input, plan);
    },
  );
  notifyLocalMutation();
  if (snapshot === null) throw new MergeRefusedError('nothing merged');
  return snapshot;
}

interface MergedSinceInput {
  snapshot: MergeSnapshot;
  survivor: TechniqueRow | undefined;
  /** This device's later merges into the survivor, still in effect. */
  knownLater: readonly MergeSnapshot[];
  /** The cards deleted since the merge whose tombstone no merge this device knows wrote. */
  deleted: readonly TechniqueRow[];
  /** Those cards' live concept links. */
  liveTags: readonly TechniqueConceptRow[];
  positions: readonly PositionLike[];
}

/**
 * Whether another card may have been merged into the survivor since this
 * merge, on this device or the other (a merge leaves no other trace in the
 * rows): a later merge this device knows, or a card deleted since that
 * could have gone into this one — it sits in the survivor's position, or at
 * the other end of its move (a pair filed from both ends, either way
 * round), its name repeats the survivor's (the editor merges a card moved
 * onto it as stored, from its old position), it carries a tag this merge
 * added, or the survivor's notes hold all of its own.
 */
function mergedIntoSince(input: MergedSinceInput): boolean {
  if (input.knownLater.length > 0) return true;
  const { snapshot, survivor, positions } = input;
  const sides =
    survivor === undefined ? [snapshot.survivorBefore] : [snapshot.survivorBefore, survivor];
  const places = new Set(sides.map((side) => side.position_id));
  const ends = new Set(
    sides.flatMap((side) => {
      const to = resolveLeadsTo(side.leads_to, positions);
      return to === null ? [] : [to];
    }),
  );
  const added = new Set(snapshot.addedTags);
  const tagged = new Set(
    input.liveTags.filter((row) => added.has(row.concept_id)).map((row) => row.technique_id),
  );
  const heldBySurvivor = (row: TechniqueRow): boolean =>
    survivor !== undefined &&
    row.notes_md.trim() !== '' &&
    novelNotes(row.notes_md, survivor.notes_md, [survivor.name, row.name]).novel === '';
  const named = sides.map((side) => ({
    name: side.name,
    position: positions.find((position) => position.id === side.position_id) ?? null,
  }));
  const repeatsName = (row: TechniqueRow): boolean =>
    named.some(({ name, position }) => compareNames(row.name, name, position) === 'exact');
  return input.deleted.some((row) => {
    const to = resolveLeadsTo(row.leads_to, positions);
    return (
      places.has(row.position_id) ||
      ends.has(row.position_id) ||
      (to !== null && places.has(to)) ||
      repeatsName(row) ||
      tagged.has(row.id) ||
      heldBySurvivor(row)
    );
  });
}

/**
 * Undo one merge (`planMergeUndo`): the absorbed card comes back; the
 * survivor is put back as it was while it reads as the merge left it —
 * unless another card was merged into it since (`mergedIntoSince`), which
 * may need what this merge brought: then nothing comes out ('shared').
 * "Since" is the merge's instant or, when earlier, its instant as the
 * server stored it (clamped from a clock ahead, §4.4): a merge on the other
 * device came after that. `others`: the merges this device knows still in
 * effect (required, so no caller forgets them); a tombstone one of them
 * wrote (deleted at its instant) is that merge's, never a merge since.
 * `partial`: why the merge's changes stay. Callers undo through
 * `undoMergeChain`.
 */
export async function undoMerge(
  snapshot: MergeSnapshot,
  others: readonly MergeSnapshot[],
): Promise<{ partial: UndoPartial }> {
  const db = getDb();
  let partial: UndoPartial = null;
  await db.transaction(
    'rw',
    [db.techniques, db.technique_concepts, db.media, db.positions, db.outbox],
    async () => {
      const survivorId = snapshot.survivorBefore.id;
      const absorbedId = snapshot.absorbedBefore.id;
      const media: MediaRow[] = [];
      for (const moved of snapshot.movedMedia) {
        const row = await db.media.get(moved.id);
        if (row !== undefined) media.push(row);
      }
      const survivor = await db.techniques.get(survivorId);
      const absorbed = await db.techniques.get(absorbedId);
      const known = others.filter(
        (other) => other.survivorBefore.id === survivorId && other.id !== snapshot.id,
      );
      let shared = false;
      if (survivor !== undefined && survivor.deleted_at === null) {
        const stored = absorbed?.deleted_at !== null ? absorbed?.updated_at : undefined;
        const since =
          stored !== undefined && stored < snapshot.mergedAt ? stored : snapshot.mergedAt;
        // The tombstones known merges wrote: each at its merge's instant.
        const wroteBy = new Map(
          others
            .filter((other) => other.id !== snapshot.id)
            .map((other) => [other.absorbedBefore.id, other.mergedAt] as const),
        );
        const deleted = (await db.techniques.toArray()).filter(
          (row) =>
            row.deleted_at !== null &&
            row.deleted_at > since &&
            row.id !== absorbedId &&
            row.id !== survivorId &&
            wroteBy.get(row.id) !== row.deleted_at,
        );
        const deletedIds = new Set(deleted.map((row) => row.id));
        // Only a later merge can need what this one added (an earlier one's
        // content was there before it).
        shared = mergedIntoSince({
          snapshot,
          survivor,
          knownLater: known.filter((other) => other.mergedAt > snapshot.mergedAt),
          deleted,
          liveTags:
            deletedIds.size === 0
              ? []
              : (await db.technique_concepts.toArray()).filter(
                  (row) => deletedIds.has(row.technique_id) && row.deleted_at === null,
                ),
          positions: await db.positions.toArray(),
        });
      }
      const plan = planMergeUndo(
        snapshot,
        {
          survivor,
          absorbed,
          tags: await db.technique_concepts.where('technique_id').equals(survivorId).toArray(),
          media,
          others: known,
          shared,
        },
        new Date().toISOString(),
      );
      for (const row of plan.techniques) {
        await queueInTxn(db, 'techniques', row.id, row, row.updated_at);
      }
      for (const row of plan.tags) {
        await queueInTxn(
          db,
          'technique_concepts',
          [row.technique_id, row.concept_id],
          row,
          row.updated_at,
        );
      }
      for (const row of plan.media) await queueInTxn(db, 'media', row.id, row, row.updated_at);
      partial = plan.partial;
    },
  );
  notifyLocalMutation();
  return { partial };
}

/** A merge an undo took back, and why part of it stayed (`UndoPartial`). */
export interface UndoneMerge {
  snapshot: MergeSnapshot;
  partial: UndoPartial;
}

/**
 * Undo a merge and, first, the later merges that took its survivor away (a
 * chain: b went into a, then a into c — undoing "b into a" undoes "a into c"
 * first, newest first). `known`: the merges this device knows, still in
 * effect. Each merge is reported as soon as it is undone (`onUndone`), so a
 * failure part-way still leaves the ones before it said; returns them all.
 */
export async function undoMergeChain(
  snapshot: MergeSnapshot,
  known: readonly MergeSnapshot[],
  onUndone: (merge: UndoneMerge) => void = () => undefined,
): Promise<UndoneMerge[]> {
  const undone: UndoneMerge[] = [];
  const done = new Set<string>();
  const undo = async (target: MergeSnapshot): Promise<void> => {
    done.add(target.id);
    const later = known
      .filter(
        (other) =>
          !done.has(other.id) &&
          other.absorbedBefore.id === target.survivorBefore.id &&
          other.mergedAt > target.mergedAt,
      )
      .sort((a, b) => b.mergedAt.localeCompare(a.mergedAt));
    for (const other of later) await undo(other);
    const stillOn = known.filter((other) => !done.has(other.id));
    const { partial } = await undoMerge(target, stillOn);
    const merge: UndoneMerge = { snapshot: target, partial };
    undone.push(merge);
    onUndone(merge);
  };
  await undo(snapshot);
  return undone;
}
