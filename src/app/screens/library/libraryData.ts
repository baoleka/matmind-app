/**
 * [F7] Library-local read hooks (useLiveQuery over Dexie, SPEC §4: all UI
 * reads are local-first — never fetch-on-render). Reads exclude tombstoned
 * rows; srs_state is LEFT-JOINed (missing row = new card, §3).
 */
import { useLiveQuery } from 'dexie-react-hooks';
import { masteryLevel, srsStatus, type MasteryLevel } from '../../../shared/srs';
import type { PositionRow, SrsStatus, TechniqueRow } from '../../../shared/types';
import { getDb } from '../../db/dexie';
import { compareTechniqueRows } from './libraryLogic';

export interface TechniqueListEntry {
  technique: TechniqueRow;
  status: SrsStatus;
  /** How well it is known, due or not (`masteryLevel`): the row's mark keeps it. */
  level: MasteryLevel;
}

export interface PositionDetail {
  position: PositionRow;
  /** Live techniques of the position, sorted priority → sort_order → name. */
  entries: TechniqueListEntry[];
}

/**
 * Position + its technique rows. undefined = loading, null = not found/deleted.
 * `now`: the screen's wall clock, a query dependency (repo.ts
 * `useDueTechniques`: a clock read inside froze the statuses).
 */
export function usePositionDetail(
  positionId: string,
  now: string,
): PositionDetail | null | undefined {
  return useLiveQuery(async () => {
    const db = getDb();
    const position = await db.positions.get(positionId);
    if (!position || position.deleted_at !== null) return null;
    const techniques = (
      await db.techniques.where('position_id').equals(positionId).toArray()
    ).filter((t) => t.deleted_at === null);
    // One bulkGet instead of N serial round trips — this callback re-runs on
    // every srs_state change (i.e. after every grade).
    const srsRows = await db.srs_state.bulkGet(techniques.map((t) => t.id));
    const entries: TechniqueListEntry[] = techniques.map((technique, i) => ({
      technique,
      status: srsStatus(srsRows[i], now),
      level: masteryLevel(srsRows[i]),
    }));
    entries.sort((a, b) => compareTechniqueRows(a.technique, b.technique));
    return { position, entries };
  }, [positionId, now]);
}

/** All live positions for the pickers, sorted by sort_order then name. */
export function usePositionOptions(): PositionRow[] | undefined {
  return useLiveQuery(async () => {
    const rows = (await getDb().positions.toArray()).filter((r) => r.deleted_at === null);
    return rows.sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name));
  }, []);
}

/**
 * Creation collision set for BOTH editors: the UNION of every position AND
 * technique id, INCLUDING tombstones (a tombstone still owns its id;
 * re-using it would revive deleted history). Cross-table union because the
 * graph keys nodes by bare content id — a technique created with a position's
 * id (e.g. a technique named 'Mount' vs the `mount` position) would silently
 * shadow one of the two nodes.
 */
export function useAllContentIds(): ReadonlySet<string> | undefined {
  return useLiveQuery(async () => {
    const db = getDb();
    const [techniqueIds, positionIds] = await Promise.all([
      db.techniques.toCollection().primaryKeys(),
      db.positions.toCollection().primaryKeys(),
    ]);
    return new Set<string>([...techniqueIds, ...positionIds]);
  }, []);
}

/**
 * Every live technique row — what the editor's same-name check reads (SPEC §3
 * "One card per move per position"; shared/dedup.ts filters by position).
 */
export function useLiveTechniqueRows(): TechniqueRow[] | undefined {
  return useLiveQuery(async () => {
    const rows = await getDb().techniques.toArray();
    return rows.filter((row) => row.deleted_at === null);
  }, []);
}
