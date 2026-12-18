/**
 * Tidying card notes on this device (SPEC §7 Library "Check formatting", §10
 * the house format). A module of its own, loaded only with the format check:
 * repo.ts is on the graph's budgeted load path (§13).
 *
 * Each call is ONE Dexie transaction over techniques and the outbox, against
 * the rows as stored at that moment: a card gone, turned into a reference
 * page, or changed since the check read it (its `updated_at` or its notes) is
 * refused, never overwritten. Each write is the card with only its notes
 * replaced, at an instant strictly after the row it replaces as this device
 * holds it, its own outbox op (§4). Against what the server holds, plain
 * last-write-wins: an edit the other device made before this write's
 * instant, not pulled here yet, loses to it (kept in revisions, with a
 * conflict toast here — Check formatting writes only after a full sync for
 * that reason); one stamped after it wins (the tidy goes to revisions,
 * toast); one at the very same instant ties — the same content is nothing
 * to keep, a differing one is kept in revisions with the toast (§4 step 5;
 * when the clock is not past the row, the instant lands 1–999 ms after it,
 * at random, so a tie is rare).
 * SM-2 is never touched.
 *
 * What a tidy replaced is kept by the caller (`TidySnapshot`): `undoTidies`
 * puts it back while the card still reads as the tidy left it.
 */
import { instantAfter } from '../../shared/instant';
import { isReference } from '../../shared/reviewCard';
import type { TechniqueRow } from '../../shared/types';
import { notifyLocalMutation } from '../sync/engine';
import { getDb } from './dexie';
import { queueInTxn } from './repo';

/** One card to tidy, as the check read it. */
export interface TidyTarget {
  id: string;
  /** The card's `updated_at` when the check read it. */
  readAt: string;
  before: string;
  after: string;
}

/** A tidy made: what an undo needs. */
export interface TidySnapshot {
  id: string;
  before: string;
  after: string;
  /** The instant the tidy was written at. */
  at: string;
}

/** Why a card was not tidied (or not untidied). */
export type TidyRefusal = 'gone' | 'reference' | 'changed';

export interface TidyResult {
  done: TidySnapshot[];
  refused: { id: string; why: TidyRefusal }[];
}

export interface UndoTidyResult {
  /** The cards put back, with the instant the undo wrote (the card's new version). */
  done: { id: string; at: string }[];
  refused: { id: string; why: TidyRefusal }[];
}

/** The row to write: the stored card with new notes and a new instant (no seq: the server assigns it). */
function rewrite(row: TechniqueRow, notes: string, at: string): TechniqueRow {
  const copy: TechniqueRow = { ...row, notes_md: notes, updated_at: at };
  delete copy.updated_seq;
  return copy;
}

const nowIso = (): string => new Date().toISOString();

/** Tidy cards: each replaced only while it is exactly as the check read it. */
export async function tidyTechniques(
  targets: readonly TidyTarget[],
  clock: () => string = nowIso,
): Promise<TidyResult> {
  const db = getDb();
  const result: TidyResult = { done: [], refused: [] };
  await db.transaction('rw', [db.techniques, db.outbox], async () => {
    for (const target of targets) {
      const row = await db.techniques.get(target.id);
      if (row === undefined || row.deleted_at !== null) {
        result.refused.push({ id: target.id, why: 'gone' });
      } else if (isReference(row)) {
        result.refused.push({ id: target.id, why: 'reference' });
      } else if (row.updated_at !== target.readAt || row.notes_md !== target.before) {
        result.refused.push({ id: target.id, why: 'changed' });
      } else {
        const at = instantAfter(clock(), row.updated_at);
        await queueInTxn(db, 'techniques', row.id, rewrite(row, target.after, at), at);
        result.done.push({ id: row.id, before: target.before, after: target.after, at });
      }
    }
  });
  if (result.done.length > 0) notifyLocalMutation();
  return result;
}

/** Undo tidies: each card's notes put back while they still read as the tidy left them. */
export async function undoTidies(
  snapshots: readonly TidySnapshot[],
  clock: () => string = nowIso,
): Promise<UndoTidyResult> {
  const db = getDb();
  const result: UndoTidyResult = { done: [], refused: [] };
  await db.transaction('rw', [db.techniques, db.outbox], async () => {
    for (const snapshot of snapshots) {
      const row = await db.techniques.get(snapshot.id);
      if (row === undefined || row.deleted_at !== null) {
        result.refused.push({ id: snapshot.id, why: 'gone' });
      } else if (row.notes_md !== snapshot.after) {
        result.refused.push({ id: snapshot.id, why: 'changed' });
      } else {
        const at = instantAfter(clock(), row.updated_at);
        await queueInTxn(db, 'techniques', row.id, rewrite(row, snapshot.before, at), at);
        result.done.push({ id: row.id, at });
      }
    }
  });
  if (result.done.length > 0) notifyLocalMutation();
  return result;
}
