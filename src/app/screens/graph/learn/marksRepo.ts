/**
 * "Mastered" marks persistence (Phase 2 spec §3.10, REQ-bloom-*) — the only
 * Dexie module under `learn/`.
 *
 * `graph_marks` (Dexie v4, client-only) holds one row per technique that has
 * bloomed or was marked silently; rows are never deleted, so a bloom plays
 * once ever per device. `syncMeta['graph_marks_seeded']` records that the
 * first-run backfill happened: until then every already-mastered technique
 * is marked WITHOUT a bloom (`bloomCandidates` returns them as `silent`).
 * No `upgrade()` hook does this — a fresh install has nothing to seed, and an
 * upgrade hook reading srs_state would run before the mirror is even pulled.
 *
 * Writes are idempotent (`bulkPut` by key), so a failed write is simply
 * retried by the next bake. Marks go in before the flag, so the flag is
 * never set without them.
 */
import { getDb, type MarkRow, type SyncMetaRow } from '../../../db/dexie';

export const MARKS_SEEDED_KEY = 'graph_marks_seeded';

/** The two tables this module touches — `MatMindDb` satisfies it; tests pass a fake. */
export interface MarksDb {
  graph_marks: {
    toArray(): Promise<MarkRow[]>;
    bulkPut(rows: readonly MarkRow[]): Promise<unknown>;
  };
  syncMeta: {
    get(key: string): Promise<SyncMetaRow | undefined>;
    put(row: SyncMetaRow): Promise<unknown>;
  };
}

export async function loadMarks(
  db: MarksDb = getDb(),
): Promise<{ ids: Set<string>; seeded: boolean }> {
  const [rows, flag] = await Promise.all([
    db.graph_marks.toArray(),
    db.syncMeta.get(MARKS_SEEDED_KEY),
  ]);
  return { ids: new Set(rows.map((r) => r.technique_id)), seeded: flag !== undefined };
}

/**
 * Mark `ids` (idempotent) and, when `seeded`, record that the first-run
 * backfill is done — also with no ids at all (a fresh install seeds nothing
 * but must still stop treating later masteries as backfill). Never un-seeds.
 */
export async function putMarks(
  ids: readonly string[],
  seeded: boolean,
  db: MarksDb = getDb(),
  nowIso: string = new Date().toISOString(),
): Promise<void> {
  if (ids.length > 0) {
    await db.graph_marks.bulkPut(ids.map((technique_id) => ({ technique_id, bloomed_at: nowIso })));
  }
  if (seeded) await db.syncMeta.put({ key: MARKS_SEEDED_KEY, value: 1 });
}
