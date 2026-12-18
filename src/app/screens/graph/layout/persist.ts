/**
 * `graph_layout` I/O (Phase 1 spec §3.2): the frozen skeleton, one row per
 * position, coordinates = CENTRES in flow space. Since Phase 5 the table is a
 * synced LWW citizen (SPEC §4): `saveLayout` stays the local-only write every
 * `persistLayout` effect makes (it also owns the prune — there is no delete
 * op), and `pushLayout` additionally queues the user-initiated rows (drag
 * stop, the auto-arrange gesture) for sync. Derived rows never travel (D4),
 * and they are written INSERT-ONLY: a derived row never replaces a row the
 * sync already stored (see `saveLayout`). A position that left the view
 * without a tombstone is `prune`d the same way: only a derived row goes, a
 * synced one stays for the position's return. `rowsFromLayout`, `absentRows`
 * and `derivedIds` are the pure helpers; `saveLayout` is tested against a
 * fake `graph_layout` + `outbox` (tests/graph-store-binding.test.ts), no
 * IndexedDB needed.
 */
import { getDb, pkToKey, type LayoutRow, type MatMindDb } from '../../../db/dexie';
import { writeGraphLayout } from '../../../db/repo';
import type { MutationRow } from '../../../../shared/types';
import type { XY } from '../geometry';

export type { LayoutRow };

/**
 * A position's stored centre plus who put it there (`auto` = dagre /
 * placement, `user` = dragged). Declared here (T2); T3's graphStore
 * re-exports it — types only.
 */
export interface LayoutPoint extends XY {
  source: 'auto' | 'user';
}

export function loadLayout(db: MatMindDb = getDb()): Promise<LayoutRow[]> {
  return db.graph_layout.toArray();
}

export interface SaveLayoutOptions {
  /**
   * Derived rows (`persistLayout { push: false }`: the first skeleton, its
   * fill, `placeMissing`): write only the ids that have NO stored row yet.
   * The reducer placed them from the map it loaded at `ready`, but the sync
   * may have stored a row for the same position since (a position created and
   * dragged on the other device, pulled while this map stayed mounted). The
   * cursor has moved past that row, so overwriting it would lose it on this
   * device for good. User-initiated rows (`push: true`) keep the plain put:
   * a drag is newer than anything stored.
   */
  insertOnly?: boolean;
  /**
   * Positions that left the view WITHOUT a tombstone (Phase 5, SPEC §4):
   * delete the stored row only when it is a derived one (`derivedIds`). A
   * synced row (a hand drag, a pulled row, an Auto-arrange gesture, or one
   * with a pending op) stays: the cursor has moved past it, so deleting it
   * would lose it on this device for good. The reducer keeps its point
   * dormant and revives it when the position comes back.
   */
  prune?: readonly string[];
}

/** The rows whose `stored` twin (same index, from `bulkGet`) is missing. */
export function absentRows(
  rows: readonly LayoutRow[],
  stored: readonly (LayoutRow | undefined)[],
): LayoutRow[] {
  return rows.filter((_row, i) => stored[i] === undefined);
}

/**
 * The `ids` whose `stored` twin (same index, from `bulkGet`) is a row this
 * device derived: `auto`, never echoed by the server (no `updated_seq`) and
 * not waiting in the outbox (`pendingPkKeys`, an Auto-arrange gesture still
 * unpushed). A missing row needs no delete.
 */
export function derivedIds(
  ids: readonly string[],
  stored: readonly (LayoutRow | undefined)[],
  pendingPkKeys: ReadonlySet<string>,
): string[] {
  return ids.filter((id, i) => {
    const row = stored[i];
    return (
      row !== undefined &&
      row.source === 'auto' &&
      row.updated_seq === undefined &&
      !pendingPkKeys.has(pkToKey(id))
    );
  });
}

/**
 * bulkPut + bulkDelete in ONE rw transaction, so a reconcile never
 * half-applies. `remove` (tombstoned positions) is deleted outright; `prune`
 * only where `derivedIds` says so, read in the same transaction.
 */
export async function saveLayout(
  db: MatMindDb,
  rows: readonly LayoutRow[],
  remove: readonly string[] = [],
  options: SaveLayoutOptions = {},
): Promise<void> {
  const prune = options.prune ?? [];
  if (rows.length === 0 && remove.length === 0 && prune.length === 0) return;
  const tables = prune.length > 0 ? [db.graph_layout, db.outbox] : [db.graph_layout];
  await db.transaction('rw', tables, async () => {
    const put =
      options.insertOnly === true && rows.length > 0
        ? absentRows(rows, await db.graph_layout.bulkGet(rows.map((row) => row.position_id)))
        : rows;
    const drop = [...remove];
    if (prune.length > 0) {
      const keys = prune.map((id) => pkToKey(id));
      const pending = new Set(
        (await db.outbox.where('pkKey').anyOf(keys).toArray())
          .filter((entry) => entry.table === 'graph_layout')
          .map((entry) => entry.pkKey),
      );
      drop.push(...derivedIds(prune, await db.graph_layout.bulkGet([...prune]), pending));
    }
    if (put.length > 0) await db.graph_layout.bulkPut([...put]);
    if (drop.length > 0) await db.graph_layout.bulkDelete(drop);
  });
}

/**
 * User-initiated rows: local mirror + outbox in one transaction
 * (repo.writeGraphLayout). `updated_seq` is left out: `MutationRow` omits it
 * (the server assigns it) and zod would silently strip it anyway.
 */
export function pushLayout(rows: readonly LayoutRow[]): Promise<void> {
  return writeGraphLayout(
    rows.map((row): MutationRow<'graph_layout'> => ({
      position_id: row.position_id,
      x: row.x,
      y: row.y,
      source: row.source,
      updated_at: row.updated_at,
    })),
  );
}

/** Rows for `ids` that have a layout point, stamped `nowIso`; ids without one are skipped. */
export function rowsFromLayout(
  layout: ReadonlyMap<string, LayoutPoint>,
  ids: readonly string[],
  nowIso: string,
): LayoutRow[] {
  const rows: LayoutRow[] = [];
  for (const id of ids) {
    const p = layout.get(id);
    if (p === undefined) continue;
    rows.push({ position_id: id, x: p.x, y: p.y, source: p.source, updated_at: nowIso });
  }
  return rows;
}
