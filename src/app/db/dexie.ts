/**
 * [F3] Dexie database (SPEC §4): mirrors of all synced D1 tables (the
 * `graph_layout` store, v3, is one of them since Phase 5; `weekly_themes`,
 * v5, since the weekly theme; `offmat_entries`, v6, since Off the mat;
 * `rule_review_log`, v7, since the Rules section) plus
 * `outbox`, `deadLetter`, `syncMeta`, and the client-only `graph_marks` (v4).
 * technique_concepts uses the compound key [technique_id+concept_id] and
 * offmat_entries [scope+key] (same column order as SYNC_TABLES).
 *
 * Also home of the pure pk helpers shared by repo.ts / sync/engine.ts /
 * tests: pkToKey / rowPk / pendingKey. They are pure (no IndexedDB needed),
 * so tests can import this module under node safely — the database itself
 * is only instantiated lazily via getDb().
 */
import Dexie, { type Table } from 'dexie';
import { SYNC_TABLES } from '../../shared/constants';
import type {
  ConceptRow,
  DeadLetterEntry,
  GraphLayoutRow,
  InboxItemRow,
  IsoDateTime,
  MediaRow,
  MutationRow,
  MutationTableName,
  OffmatEntryRow,
  OutboxEntry,
  PositionRow,
  RehearsalLogRow,
  ReviewLogRow,
  RuleReviewLogRow,
  SrsStateRow,
  SyncPk,
  SyncTableName,
  SyncTableRowMap,
  TechniqueRow,
  WeeklyThemeRow,
} from '../../shared/types';

// ─── Client-only table shapes ────────────────────────────────────────────────

/** Properly distributed union of mutation rows (MutationRow<union> collapses). */
export type AnyMutationRow = { [T in MutationTableName]: MutationRow<T> }[MutationTableName];

/** Any synced mirror row. */
export type AnySyncRow = SyncTableRowMap[SyncTableName];

/** Outbox record as stored: OutboxEntry + a flat pkKey for lookups. */
export interface OutboxRecord extends OutboxEntry {
  row: AnyMutationRow;
  pkKey: string;
}

export interface DeadLetterRecord extends DeadLetterEntry {
  row: AnyMutationRow;
  pkKey: string;
}

export interface SyncMetaRow {
  key: string;
  value: string | number;
}

/** Graph skeleton layout — now a synced LWW row (SPEC §4); shape lives in shared/types.ts. */
export type LayoutRow = GraphLayoutRow;

/**
 * Graph v2 "mastered" marks (Phase 2 spec §3.10, REQ-bloom-*): one row per
 * technique that has reached mastery level 3 and bloomed (or was seeded
 * silently on first run). Client-only — never synced (unlike `graph_layout`,
 * promoted to a synced table in Phase 5), never deleted, so a bloom plays
 * once ever per technique on this device.
 */
export interface MarkRow {
  technique_id: string;
  bloomed_at: IsoDateTime;
}

/** syncMeta key holding the monotonic pull cursor (number). */
export const CURSOR_KEY = 'cursor';
/** syncMeta key holding the last successful sync timestamp (ISO string). */
export const LAST_SYNC_KEY = 'lastSyncAt';
/**
 * syncMeta key: this device's one-time `graph_layout` catch-up has run (SPEC
 * §4, §14). A client older than Phase 5 drops pulled `graph_layout` rows but
 * still saves the response cursor, which counts them; the first new-build
 * sync re-reads them once from the full dump. Set by bootstrap too.
 */
export const LAYOUT_CATCHUP_KEY = 'graph_layout_caught_up';
/**
 * syncMeta key: this device's one-time `weekly_themes` catch-up has run — the
 * same hazard as the layout one, for a client older than the weekly theme.
 */
export const THEMES_CATCHUP_KEY = 'weekly_themes_caught_up';

/**
 * syncMeta key: this device's one-time `offmat_entries` catch-up has run — the
 * same hazard, for a client older than Off the mat.
 */
export const OFFMAT_CATCHUP_KEY = 'offmat_entries_caught_up';

/**
 * syncMeta key: this device's one-time `rule_review_log` catch-up has run —
 * the same hazard, for a client older than the Rules section (the other
 * device's answers it dropped while moving its cursor).
 */
export const RULES_CATCHUP_KEY = 'rule_review_log_caught_up';

/**
 * syncMeta key: this device's one-time `media` catch-up has run — the same
 * hazard, for a client older than videos (2026-08-24): it dropped the other
 * device's media rows while moving its cursor past them (max review run 1,
 * dexie.ts:114).
 */
export const MEDIA_CATCHUP_KEY = 'media_caught_up';

/**
 * The synced tables an older bundle dropped from its pulls while saving the
 * cursor, each with its syncMeta flag: the engine re-reads each once from
 * the full dump (SPEC §4, §14), and bootstrap sets every flag.
 */
export const CATCH_UP_TABLES: readonly { table: SyncTableName; key: string }[] = [
  { table: 'graph_layout', key: LAYOUT_CATCHUP_KEY },
  { table: 'weekly_themes', key: THEMES_CATCHUP_KEY },
  { table: 'offmat_entries', key: OFFMAT_CATCHUP_KEY },
  { table: 'rule_review_log', key: RULES_CATCHUP_KEY },
  { table: 'media', key: MEDIA_CATCHUP_KEY },
];

// ─── Pure pk helpers ─────────────────────────────────────────────────────────

/** Unit-separator join for tuple pks — collision-safe flat key. */
export function pkToKey(pk: SyncPk): string {
  return typeof pk === 'string' ? pk : pk.join('\u001f');
}

/** Namespaced key used by the echo-skip pending set: table + pk. */
export function pendingKey(table: SyncTableName, pk: SyncPk): string {
  return `${table}\u0000${pkToKey(pk)}`;
}

/**
 * Derive a row's SyncPk from the SYNC_TABLES column map (§4 — the SAME map
 * the server uses for WHERE clauses; column order defines tuple order).
 */
export function rowPk(table: SyncTableName, row: AnySyncRow | AnyMutationRow): SyncPk {
  const columns = SYNC_TABLES[table];
  const record = row as Record<string, unknown>;
  const parts: string[] = [];
  for (const column of columns) {
    const value = record[column];
    if (typeof value !== 'string') {
      throw new Error(`rowPk: ${table}.${column} is not a string`);
    }
    parts.push(value);
  }
  const [first, second] = parts;
  if (first === undefined) throw new Error(`rowPk: no pk columns for ${table}`);
  return second === undefined ? first : [first, second];
}

/** D13: pre-Phase-5 hand drags — user-placed, never echoed by the server, not already queued. */
export function layoutRowsToBackfill(
  rows: readonly LayoutRow[],
  pendingPkKeys: ReadonlySet<string>,
): LayoutRow[] {
  return rows.filter(
    (r) =>
      r.source === 'user' &&
      r.updated_seq === undefined &&
      !pendingPkKeys.has(pkToKey(r.position_id)),
  );
}

// ─── Database ────────────────────────────────────────────────────────────────

export interface MatMindDb extends Dexie {
  positions: Table<PositionRow, string>;
  techniques: Table<TechniqueRow, string>;
  concepts: Table<ConceptRow, string>;
  technique_concepts: Table<TechniqueConceptRowKeyed, [string, string]>;
  srs_state: Table<SrsStateRow, string>;
  review_log: Table<ReviewLogRow, string>;
  rehearsal_log: Table<RehearsalLogRow, string>;
  inbox_items: Table<InboxItemRow, string>;
  media: Table<MediaRow, string>;
  outbox: Table<OutboxRecord, string>;
  deadLetter: Table<DeadLetterRecord, string>;
  syncMeta: Table<SyncMetaRow, string>;
  graph_layout: Table<GraphLayoutRow, string>;
  graph_marks: Table<MarkRow, string>;
  weekly_themes: Table<WeeklyThemeRow, string>;
  offmat_entries: Table<OffmatEntryRow, [string, string]>;
  rule_review_log: Table<RuleReviewLogRow, string>;
}

// Alias so the interface above reads cleanly.
type TechniqueConceptRowKeyed = SyncTableRowMap['technique_concepts'];

export const DB_NAME = 'matmind';

export function createDb(name: string = DB_NAME): MatMindDb {
  const db = new Dexie(name) as MatMindDb;
  db.version(1).stores({
    positions: 'id, sort_order',
    techniques: 'id, position_id',
    concepts: 'id, layer',
    technique_concepts: '[technique_id+concept_id], technique_id, concept_id',
    srs_state: 'technique_id, next_review',
    review_log: 'id, technique_id, reviewed_at, [technique_id+reviewed_at]',
    rehearsal_log: 'id, completed_at',
    inbox_items: 'id, status, created_at',
    outbox: 'opId, queuedAt, pkKey',
    deadLetter: 'opId, deadLetteredAt',
    syncMeta: 'key',
  });
  // v2 (media feature): additive only — NEVER edit the version(1) block.
  db.version(2).stores({
    media: 'id, [owner_kind+owner_id], owner_id',
  });
  // v3 (graph v2 layout): additive only — NEVER edit the version(1)/(2)
  // blocks. Opens an existing v2 database in place (Dexie adds the store).
  // Downgrade caveat (SPEC §4): an OLDER build opens this upgraded database
  // without an error — Dexie retries the open at the installed version — so
  // the sync engine checks the installed version (`isNewerDatabase`) and an
  // older bundle stops syncing, asking for a reload (it used to keep
  // syncing: run 1, dexie.ts:214).
  // Phase 5 promoted `graph_layout` to a synced table WITHOUT a new version
  // (plan §6, D6): the store and its key are unchanged; only the row shape
  // gained the optional, unindexed, server-assigned `updated_seq`.
  db.version(3).stores({
    graph_layout: 'position_id',
  });
  // v4 (graph v2 bloom marks): additive only — NEVER edit the version(1)–(3)
  // blocks. Client-only, no upgrade() hook: the first-run backfill is an app
  // effect keyed on syncMeta 'graph_marks_seeded' (Phase 2 spec §3.10). Same
  // downgrade caveat as v3. The last version block of the redesign (Phase 5
  // took no Dexie version bump).
  db.version(4).stores({
    graph_marks: 'technique_id',
  });
  // v5 (weekly theme, migration 0007): additive only — NEVER edit the
  // version(1)–(4) blocks. The synced `weekly_themes` mirror, keyed by the
  // week's Monday. It ships in the SAME commit as SYNC_TABLES.weekly_themes:
  // the engine opens every mirror by name each round, so a missing store
  // would fail every sync. Same downgrade caveat as v3.
  db.version(5).stores({
    weekly_themes: 'week_start',
  });
  // v6 (Off the mat, migration 0009): additive only — NEVER edit the
  // version(1)–(5) blocks. The synced `offmat_entries` mirror, one row per
  // input, keyed [scope+key] and indexed by scope (a week's rows, the
  // profile, one competition). It ships in the SAME commit as
  // SYNC_TABLES.offmat_entries (the engine opens every mirror by name). Same
  // downgrade caveat as v3.
  db.version(6).stores({
    offmat_entries: '[scope+key], scope',
  });
  // v7 (Rules, migration 0010): additive only — NEVER edit the version(1)–(6)
  // blocks. The synced `rule_review_log` mirror, append-only, keyed by its
  // ULID and indexed by question (a question's answers) and by instant. It
  // ships in the SAME commit as SYNC_TABLES.rule_review_log (the engine opens
  // every mirror by name). Same downgrade caveat as v3.
  db.version(7).stores({
    rule_review_log: 'id, item_id, reviewed_at',
  });
  return db;
}

/**
 * The highest Dexie version this bundle declares (the last `db.version(N)`
 * above; tests/sync-windows.test.ts pins them together). A database
 * installed above it was upgraded by a newer bundle: this one is older
 * (SPEC §4 downgrade caveat, `isNewerDatabase`).
 */
export const DB_SCHEMA_VERSION = 7;

/**
 * Whether the database IndexedDB opened is newer than this bundle: its
 * native version (`db.backendDB().version`, Dexie's version × 10) floored
 * to a Dexie version, above DB_SCHEMA_VERSION. Not `db.verno`: with
 * declared versions Dexie keeps the highest DECLARED one there, whatever
 * version it opened, so a check on it never fired (B4 review round 1,
 * engine.ts:373). Floored: Dexie's schema-patch mode bumps this bundle's own
 * database to 71, 72… — still version 7.
 */
export function isNewerDatabase(nativeVersion: number): boolean {
  return Math.floor(nativeVersion / 10) > DB_SCHEMA_VERSION;
}

let singleton: MatMindDb | null = null;

export function getDb(): MatMindDb {
  singleton ??= createDb();
  return singleton;
}

/** Test seam: swap the singleton (e.g. for an in-memory Dexie). */
export function setDbForTesting(db: MatMindDb | null): void {
  singleton = db;
}

/** The mirror Table for a synced table name, loosely typed for generic code. */
export function mirrorTable(db: MatMindDb, table: SyncTableName): Table<AnySyncRow, unknown> {
  return db.table<AnySyncRow, unknown>(table);
}
