/**
 * D1 access helpers (SPEC §4): atomic seq-block reservation (§4.1), the
 * 8-step server apply (idempotent replay, per-op validation, clock clamp,
 * strict-greater LWW with revisions, append-only logs, srs_state recompute
 * via shared foldSrs), the pull query, and the sync lease that serializes
 * write-and-pull requests.
 *
 * Two hardening rules on top of the spec's step order:
 * - Per op, the applied_ops marker and the row write commit in ONE
 *   transactional db.batch (both-or-neither), and zod validation runs BEFORE
 *   the marker — so a retry after a mid-request failure can never ack an
 *   unapplied op as 'applied', and a replayed rejected op re-rejects instead
 *   of being silently swallowed.
 * - Requests that reserve seqs or pull hold the sync lease, so a concurrent
 *   request can never advance a cursor past a reserved-but-uncommitted block.
 *
 * Pure decision helpers (blockRange, clampUpdatedAt, decideLww,
 * shouldArchiveRevision) are exported separately so they can be unit-tested
 * without a database.
 */
import {
  APPEND_ONLY_TABLES,
  D1_MAX_ROW_BYTES,
  D1_QUERIES_PER_INVOCATION,
  NO_REVISION_TABLES,
  SYNC_CLOCK_SKEW_MAX_MS,
  SYNC_TABLES,
  SYNC_TABLE_NAMES,
} from '../shared/constants';
import { compareInstants } from '../shared/instant';
import { syncMutationSchema } from '../shared/schemas';
import { isStorableVideoUrl } from '../shared/videoUrl';
import { foldSrs, seedOf } from '../shared/sm2';
import type {
  ReviewLogRow,
  SrsStateRow,
  SyncChanges,
  SyncConflict,
  SyncMutation,
  SyncPk,
  SyncResponse,
  SyncResult,
  SyncTableName,
} from '../shared/types';

// ─── Column maps (full rows, updated_seq included) ───────────────────────────

const TABLE_COLUMNS: Record<SyncTableName, readonly string[]> = {
  positions: [
    'id',
    'name',
    'kind',
    'type',
    'notes_md',
    'sort_order',
    'created_at',
    'updated_at',
    'updated_seq',
    'deleted_at',
  ],
  techniques: [
    'id',
    'position_id',
    'name',
    'type',
    'leads_to',
    'trigger',
    'priority',
    'cue',
    'gi_only',
    'in_gameplan',
    'notes_md',
    'sort_order',
    'created_at',
    'updated_at',
    'updated_seq',
    'deleted_at',
  ],
  concepts: [
    'id',
    'name',
    'layer',
    'universal',
    'description',
    'updated_at',
    'updated_seq',
    'deleted_at',
  ],
  technique_concepts: ['technique_id', 'concept_id', 'updated_at', 'updated_seq', 'deleted_at'],
  srs_state: [
    'technique_id',
    'ease_factor',
    'interval_days',
    'repetitions',
    'next_review',
    'last_review',
    'seed_ease_factor',
    'seed_interval_days',
    'seed_repetitions',
    'seed_next_review',
    'seed_last_review',
    'updated_at',
    'updated_seq',
  ],
  review_log: [
    'id',
    'technique_id',
    'quality',
    'advances',
    'recalled_text',
    'ai_suggested_quality',
    'reviewed_at',
    'updated_seq',
  ],
  rehearsal_log: ['id', 'technique_id', 'mode', 'duration_s', 'completed_at', 'updated_seq'],
  inbox_items: [
    'id',
    'raw_text',
    'source',
    'status',
    'proposal_json',
    'created_at',
    'updated_at',
    'updated_seq',
    'deleted_at',
  ],
  media: [
    'id',
    'owner_kind',
    'owner_id',
    'provider',
    'provider_id',
    'url',
    'title',
    'sort_order',
    'created_at',
    'updated_at',
    'updated_seq',
    'deleted_at',
  ],
  graph_layout: ['position_id', 'x', 'y', 'source', 'updated_at', 'updated_seq'],
  weekly_themes: ['week_start', 'position_ids', 'updated_at', 'updated_seq'],
  offmat_entries: ['scope', 'key', 'value', 'updated_at', 'updated_seq'],
  rule_review_log: [
    'id',
    'item_id',
    'item_rev',
    'quality',
    'advances',
    'answer',
    'reviewed_at',
    'updated_seq',
  ],
};

// ─── Pure helpers (unit-tested) ──────────────────────────────────────────────

/**
 * Seq math for the atomic block reservation (§4.1): the UPDATE...RETURNING
 * yields the post-increment value; the reserved block is value-n+1 … value.
 */
export function blockRange(returnedValue: number, n: number): { first: number; last: number } {
  return { first: returnedValue - n + 1, last: returnedValue };
}

/** §4.4 — clamp incoming updated_at to server now when beyond now + 5 min. */
export function clampUpdatedAt(updatedAt: string, nowIso: string): string {
  const incoming = Date.parse(updatedAt);
  const now = Date.parse(nowIso);
  if (
    Number.isFinite(incoming) &&
    Number.isFinite(now) &&
    incoming > now + SYNC_CLOCK_SKEW_MAX_MS
  ) {
    return nowIso;
  }
  return updatedAt;
}

/**
 * §4.4 within one push request: the clamp sends every write beyond the window
 * to server now, so two writes to one row in one request would tie, and a tie
 * keeps only one of them (the later write lost). A clamped write to a
 * row this request already wrote goes 1 ms after that write instead: one
 * request keeps the writes to a row in their order. Writes inside the window
 * pass through untouched.
 *
 * `storedAt`, the row the write replaces: a clamped write lands at the later
 * of server now and 1 ms after it — never past the window — so a later edit
 * from a clock more than 5 min fast no longer loses to a row stored a little
 * ahead by a clock fast by less (owner decision 2026-10-31 "keep it after",
 * max review finding #36).
 */
export function createRequestClamp(
  nowIso: string,
): (rowKey: string, updatedAt: string, storedAt?: string | null) => string {
  const last = new Map<string, number>();
  const now = Date.parse(nowIso);
  return (rowKey, updatedAt, storedAt = null) => {
    const clamped = clampUpdatedAt(updatedAt, nowIso);
    const previous = last.get(rowKey);
    let at = Date.parse(clamped);
    if (!Number.isFinite(at)) return clamped;
    if (clamped !== updatedAt) {
      const stored = storedAt === null ? Number.NaN : Date.parse(storedAt);
      if (Number.isFinite(stored)) {
        at = Math.max(at, Math.min(stored + 1, now + SYNC_CLOCK_SKEW_MAX_MS));
      }
      if (previous !== undefined && at <= previous) at = previous + 1;
    }
    last.set(rowKey, Math.max(at, previous ?? at));
    return clamped === updatedAt ? updatedAt : new Date(at).toISOString();
  };
}

export type LwwDecision =
  | { action: 'insert' }
  /** Incoming wins; conflict=true when existing.updated_at !== baseUpdatedAt (§4.5). */
  | { action: 'overwrite'; conflict: boolean }
  /**
   * Tie — acked as applied, nothing written. applyMutations makes a tie whose
   * content differs a 'lose' (`sameContent`).
   */
  | { action: 'noop' }
  /** Incoming loses — acked as applied, incoming row goes to revisions. */
  | { action: 'lose' };

/**
 * §4.5 — strict-greater LWW, the instants compared by value
 * (`compareInstants`): text order is exact only between instants of one
 * fraction length, and the schema accepts any.
 */
export function decideLww(
  incomingUpdatedAt: string,
  existingUpdatedAt: string | null,
  baseUpdatedAt: string | null,
): LwwDecision {
  if (existingUpdatedAt === null) return { action: 'insert' };
  const order = compareInstants(incomingUpdatedAt, existingUpdatedAt);
  if (order > 0) {
    return { action: 'overwrite', conflict: existingUpdatedAt !== baseUpdatedAt };
  }
  if (order === 0) return { action: 'noop' };
  return { action: 'lose' };
}

/**
 * Whether two rows of `table` hold the same content: every column but the
 * seq and the instant (equal by value in a tie). A tie whose content differs
 * is a lost write, kept in revisions and reported like an older one — it
 * reverted with no trace (owner decision 2026-10-31 "sync ties — rare +
 * visible", max review findings #35, #43–#45). Sync rows hold numbers,
 * strings and nulls only, so `===` per column is exact.
 */
export function sameContent(table: SyncTableName, a: Row, b: Row): boolean {
  return TABLE_COLUMNS[table].every(
    (column) =>
      column === 'updated_seq' ||
      column === 'updated_at' ||
      (a[column] ?? null) === (b[column] ?? null),
  );
}

/**
 * Whether an LWW loser is archived to `revisions` (and reported as a
 * SyncConflict). NO_REVISION_TABLES (shared/constants.ts, SPEC §4 step 5 —
 * graph_layout, weekly_themes, offmat_entries) drop their losers instead.
 */
export function shouldArchiveRevision(table: SyncTableName): boolean {
  return !NO_REVISION_TABLES.has(table);
}

/** Stable string form of a pk for the revisions.entity_id column. */
export function pkToEntityId(pk: SyncPk): string {
  return Array.isArray(pk) ? pk.join('::') : pk;
}

// ─── Seq reservation (§4.1) ──────────────────────────────────────────────────

/**
 * Atomically reserve n seqs as THE FIRST statement of a request:
 * `UPDATE meta SET value = CAST(value AS INTEGER) + n ... RETURNING` —
 * never read-increment in JS.
 */
export async function reserveSeqBlock(
  db: D1Database,
  n: number,
): Promise<{ first: number; last: number }> {
  if (n <= 0) throw new Error('reserveSeqBlock: n must be positive');
  const row = await db
    .prepare(
      "UPDATE meta SET value = CAST(value AS INTEGER) + ?1 WHERE key = 'change_seq' RETURNING CAST(value AS INTEGER) AS value",
    )
    .bind(n)
    .first<{ value: number }>();
  if (!row) throw new Error("meta row 'change_seq' missing — run migrations");
  return blockRange(Number(row.value), n);
}

/** Current change_seq (read-only; used by bootstrap BEFORE dumping tables). */
export async function readChangeSeq(db: D1Database): Promise<number> {
  const row = await db
    .prepare("SELECT CAST(value AS INTEGER) AS value FROM meta WHERE key = 'change_seq'")
    .first<{ value: number }>();
  if (!row) throw new Error("meta row 'change_seq' missing — run migrations");
  return Number(row.value);
}

// ─── Sync lease (write/pull serialization) ───────────────────────────────────

export const SYNC_LEASE_KEY = 'sync_lease';

/**
 * Serialize write-and-pull work across concurrent requests. Seqs are assigned
 * at reservation time (§4.1) but their rows commit later, statement by
 * statement — so without serialization a concurrent request's pull can see a
 * HIGHER committed seq while a lower reserved block is still uncommitted, and
 * `max(cursor, maxSeqIn(changes))` would advance a device's cursor past rows
 * it has never received, hiding them forever (`updated_seq > cursor`). Two
 * phones syncing on visibilitychange make this a routine race, not a corner
 * case.
 *
 * The lease is a meta row (`value = "<expiryMs>:<token>"`, `'0'` when free)
 * claimed with a single conditional UPDATE — atomic in SQLite, and
 * `CAST(value AS INTEGER)` reads the numeric expiry prefix so an expired
 * lease left behind by a dead Worker is claimable after the TTL. A few short
 * in-Worker retries absorb most contention before the caller returns 423 and
 * the client's existing backoff retries.
 */
export async function acquireSyncLease(
  db: D1Database,
  ttlMs = 30_000,
  attempts = 4,
  retryDelayMs = 400,
): Promise<SyncLease | null> {
  await db
    .prepare("INSERT OR IGNORE INTO meta (key, value) VALUES (?, '0')")
    .bind(SYNC_LEASE_KEY)
    .run();
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    if (attempt > 0) await new Promise((resolve) => setTimeout(resolve, retryDelayMs));
    const now = Date.now();
    const token = `${now + ttlMs}:${crypto.randomUUID()}`;
    const claimed = await db
      .prepare('UPDATE meta SET value = ?1 WHERE key = ?2 AND CAST(value AS INTEGER) <= ?3')
      .bind(token, SYNC_LEASE_KEY, now)
      .run();
    if (claimed.meta.changes > 0) return { token, at: now, ttlMs };
  }
  return null;
}

/** A held sync lease: the meta value it holds now (renewal replaces it). */
export interface SyncLease {
  token: string;
  /** When it was claimed or last renewed (ms). */
  at: number;
  ttlMs: number;
}

/**
 * A request that has lost its lease: its TTL ran out mid-request and another
 * request may have claimed it. It must stop committing (SPEC §4 "The sync
 * lease"); the route answers 423 and the device retries (its ops replay
 * idempotently).
 */
export class SyncLeaseLostError extends Error {
  constructor() {
    super('the sync lease ran out mid-request');
    this.name = 'SyncLeaseLostError';
  }
}

/**
 * Extends a lease this request still holds, by a compare-and-swap on its
 * value; false when it was lost. A slow request (a degraded D1) used to
 * outlive its 30 s and lose mutual exclusion without knowing: another
 * device's request could reserve above its block, commit and pull, moving
 * that device's cursor past this request's still-uncommitted rows (max
 * review run 1, db.ts:292).
 */
export async function renewSyncLease(
  db: D1Database,
  lease: SyncLease,
  now = Date.now(),
): Promise<boolean> {
  const token = `${now + lease.ttlMs}:${crypto.randomUUID()}`;
  const renewed = await db
    .prepare('UPDATE meta SET value = ?1 WHERE key = ?2 AND value = ?3')
    .bind(token, SYNC_LEASE_KEY, lease.token)
    .run();
  if (renewed.meta.changes === 0) return false;
  lease.token = token;
  lease.at = now;
  return true;
}

/** Release only OUR lease — a TTL-expired one may have been re-claimed. */
export async function releaseSyncLease(db: D1Database, lease: SyncLease): Promise<void> {
  await db
    .prepare("UPDATE meta SET value = '0' WHERE key = ?1 AND value = ?2")
    .bind(SYNC_LEASE_KEY, lease.token)
    .run();
}

// ─── Row plumbing ────────────────────────────────────────────────────────────

type Row = Record<string, unknown>;

function upsertStatement(
  db: D1Database,
  table: SyncTableName,
  row: Row,
  updatedSeq: number,
): D1PreparedStatement {
  const columns = TABLE_COLUMNS[table];
  const full: Row = { ...row, updated_seq: updatedSeq };
  const placeholders = columns.map(() => '?').join(', ');
  const values = columns.map((c) => (full[c] === undefined ? null : full[c]));
  // Table/column names come from a closed constant map — safe to interpolate.
  return db
    .prepare(`INSERT OR REPLACE INTO ${table} (${columns.join(', ')}) VALUES (${placeholders})`)
    .bind(...values);
}

function insertOrIgnoreStatement(
  db: D1Database,
  table: SyncTableName,
  row: Row,
  updatedSeq: number,
): D1PreparedStatement {
  const columns = TABLE_COLUMNS[table];
  const full: Row = { ...row, updated_seq: updatedSeq };
  const placeholders = columns.map(() => '?').join(', ');
  const values = columns.map((c) => (full[c] === undefined ? null : full[c]));
  return db
    .prepare(`INSERT OR IGNORE INTO ${table} (${columns.join(', ')}) VALUES (${placeholders})`)
    .bind(...values);
}

async function selectByPk(db: D1Database, table: SyncTableName, pk: SyncPk): Promise<Row | null> {
  const pkColumns = SYNC_TABLES[table];
  const where = pkColumns.map((c) => `${c} = ?`).join(' AND ');
  const values = Array.isArray(pk) ? pk : [pk];
  const row = await db
    .prepare(`SELECT * FROM ${table} WHERE ${where}`)
    .bind(...values)
    .first<Row>();
  return row ?? null;
}

/** The stored row 1 ms on, at `seq` (a differing tie's winner); null when its instant is unreadable. */
function restampedRow(existing: Row, seq: number): Row | null {
  const at = Date.parse(String(existing.updated_at));
  if (!Number.isFinite(at)) return null;
  return { ...existing, updated_at: new Date(at + 1).toISOString(), updated_seq: seq };
}

/** Writes a re-stamped row's instant and seq, nothing else. */
function restampStatement(
  db: D1Database,
  table: SyncTableName,
  pk: SyncPk,
  row: Row,
): D1PreparedStatement {
  const pkColumns = SYNC_TABLES[table];
  const where = pkColumns.map((c) => `${c} = ?`).join(' AND ');
  const values = Array.isArray(pk) ? pk : [pk];
  return db
    .prepare(`UPDATE ${table} SET updated_at = ?, updated_seq = ? WHERE ${where}`)
    .bind(row.updated_at, row.updated_seq, ...values);
}

function revisionStatement(
  db: D1Database,
  table: SyncTableName,
  pk: SyncPk,
  content: Row,
  replacedAt: string,
): D1PreparedStatement {
  return db
    .prepare(
      'INSERT INTO revisions (entity_table, entity_id, content_json, replaced_at) VALUES (?, ?, ?, ?)',
    )
    .bind(table, pkToEntityId(pk), JSON.stringify(content), replacedAt);
}

/**
 * §3 — every non-deleted technique carries an srs_state row. The client
 * creates the default row locally but never pushes srs_state (§4.7), so the
 * server upholds the invariant itself when a technique arrives via sync.
 * INSERT OR IGNORE keeps existing folded state untouched on edits/revives.
 */
function defaultSrsStatement(
  db: D1Database,
  techniqueId: string,
  seq: number,
  nowIso: string,
): D1PreparedStatement {
  return db
    .prepare(
      `INSERT OR IGNORE INTO srs_state
         (technique_id, ease_factor, interval_days, repetitions, next_review, last_review,
          seed_ease_factor, seed_interval_days, seed_repetitions, seed_next_review, seed_last_review,
          updated_at, updated_seq)
       VALUES (?, 2.5, 0, 0, ?, NULL, 2.5, 0, 0, ?, NULL, ?, ?)`,
    )
    .bind(techniqueId, nowIso, nowIso, nowIso, seq);
}

// ─── Pull (§4.8 changes / bootstrap dump) ────────────────────────────────────

/**
 * All rows with updated_seq > cursor, keyed by table (empty tables omitted).
 * One batch: ONE query against D1's per-invocation cap (a batch counts once,
 * where a SELECT per table cost 13), and one consistent read of every table.
 */
export async function pullChanges(db: D1Database, cursor: number): Promise<SyncChanges> {
  const results = await db.batch<Row>(
    SYNC_TABLE_NAMES.map((table) =>
      db.prepare(`SELECT * FROM ${table} WHERE updated_seq > ? ORDER BY updated_seq`).bind(cursor),
    ),
  );
  const changes: Record<string, unknown[]> = {};
  SYNC_TABLE_NAMES.forEach((table, index) => {
    const rows = results[index]?.results ?? [];
    if (rows.length > 0) changes[table] = rows;
  });
  return changes as SyncChanges;
}

/** The row stored for the pk of an op that did not write its own row (lost, tied or replayed). */
export interface LwwWinner {
  table: SyncTableName;
  row: Record<string, unknown>;
}

/**
 * The pulled changes plus the stored row of every op of this request that
 * did not write its own row — it LOST the LWW, TIED it (the same updated_at,
 * maybe other content), or was a REPLAY whose first response was lost (§4
 * step 8). The device that pushed it may never have stored that row: it
 * skipped it on an earlier pull while its own op was pending (echo-skip),
 * and its cursor has moved past it — so without it in this response the
 * device would keep its own row forever. A row whose pk is already among the
 * pulled rows is not added again (the pulled one is at least as new). Seqs
 * at or below the cursor never raise it.
 */
export function withWinners(changes: SyncChanges, winners: readonly LwwWinner[]): SyncChanges {
  if (winners.length === 0) return changes;
  const merged: Record<string, Record<string, unknown>[]> = {};
  for (const [table, rows] of Object.entries(changes)) {
    merged[table] = [...(rows as unknown as Record<string, unknown>[])];
  }
  const keyOf = (table: SyncTableName, row: Record<string, unknown>): string =>
    SYNC_TABLES[table].map((column) => String(row[column])).join('\u001f');
  for (const { table, row } of winners) {
    const rows = (merged[table] ??= []);
    const key = keyOf(table, row);
    if (rows.some((existing) => keyOf(table, existing) === key)) continue;
    rows.push(row);
  }
  return merged as SyncChanges;
}

/** Max updated_seq across a pulled change set (monotonic cursor input). */
export function maxSeqIn(changes: SyncChanges): number {
  let max = 0;
  for (const rows of Object.values(changes)) {
    for (const row of rows as ReadonlyArray<{ updated_seq?: number }>) {
      if (typeof row.updated_seq === 'number' && row.updated_seq > max) max = row.updated_seq;
    }
  }
  return max;
}

// ─── srs_state recompute (§4.7) ──────────────────────────────────────────────

async function recomputeSrsState(
  db: D1Database,
  techniqueId: string,
  seq: number,
  nowIso: string,
): Promise<boolean> {
  const result = await db
    .prepare('SELECT * FROM review_log WHERE technique_id = ? ORDER BY reviewed_at, id')
    .bind(techniqueId)
    .all<Row>();
  const reviews = result.results as unknown as ReviewLogRow[];
  // foldSrs skips advances=0 rows itself; with zero advancing reviews there is
  // nothing to fold and the existing srs_state row (default or imported) is
  // already correct — leave it untouched.
  if (!reviews.some((r) => r.advances === 1)) return false;
  // Fold from the row's immutable seed (§9) — imported legacy state for
  // migrated techniques — and carry the seed columns through unchanged.
  const existing = await db
    .prepare('SELECT * FROM srs_state WHERE technique_id = ?')
    .bind(techniqueId)
    .first<Row>();
  const seed = seedOf((existing ?? undefined) as SrsStateRow | undefined);
  const fold = foldSrs(reviews, seed);
  await db
    .prepare(
      `INSERT OR REPLACE INTO srs_state
         (technique_id, ease_factor, interval_days, repetitions, next_review, last_review,
          seed_ease_factor, seed_interval_days, seed_repetitions, seed_next_review, seed_last_review,
          updated_at, updated_seq)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      techniqueId,
      fold.easeFactor,
      fold.intervalDays,
      fold.repetitions,
      fold.nextReview,
      fold.lastReview,
      seed.easeFactor,
      seed.intervalDays,
      seed.repetitions,
      seed.nextReview,
      seed.lastReview,
      nowIso,
      seq,
    )
    .run();
  return true;
}

// ─── Server apply (§4, the 8 numbered steps) ─────────────────────────────────

function extractOpId(raw: unknown): string | null {
  if (typeof raw === 'object' && raw !== null && 'opId' in raw) {
    const opId = (raw as { opId: unknown }).opId;
    if (typeof opId === 'string' && opId.length > 0) return opId;
  }
  return null;
}

function countsForReservation(rawMutations: readonly unknown[]): number {
  // §4.1: n = MAX rows this request can write — one row per mutation, plus one
  // srs_state recompute per review_log mutation (upper bound on distinct
  // touched techniques), plus one default srs_state row per technique
  // mutation (§3). Unused seqs leave harmless gaps.
  let extra = 0;
  for (const raw of rawMutations) {
    if (typeof raw !== 'object' || raw === null) continue;
    const table = (raw as { table?: unknown }).table;
    if (table === 'review_log' || table === 'techniques') extra += 1;
  }
  return rawMutations.length + extra;
}

/**
 * The queries the per-invocation cap keeps over a push's own and its ops':
 * step 7's lease renewals may spend them (B4 review round 2, db.ts:934).
 */
const SYNC_SPARE_QUERIES = 2;

/**
 * How much of its TTL a lease must have left for step 7 to go on without
 * renewing it, when no query is left to renew it with.
 */
const LEASE_MARGIN_MS = 5_000;

/**
 * The D1 queries the ops of one POST /api/sync may spend (§4 step 2): the
 * per-invocation cap minus the request's own — the session lookup and its
 * hourly touch (2), the lease claim with its retries (up to 5), the seq
 * reservation, the pull (one batch) and the lease release (1 each) — and
 * SYNC_SPARE_QUERIES spare. A slow request's lease renewals (§4 step 0) are
 * charged to it too; step 7's may spend the spare.
 */
export const SYNC_OP_QUERY_BUDGET = D1_QUERIES_PER_INVOCATION - 10 - SYNC_SPARE_QUERIES;

/**
 * The most D1 queries one valid op costs: its applied_ops check, then its
 * write batch alone (the append-only logs) or the stored-row read and the
 * write batch (LWW) — a replay costs no more — plus, for a review, its
 * technique's srs_state recompute (3: the log, the row, the write) the first
 * time this request touches that technique (step 7).
 */
function opQueryCost(mutation: SyncMutation, recomputing: ReadonlySet<string>): number {
  const own = APPEND_ONLY_TABLES.has(mutation.table) ? 2 : 3;
  const recompute =
    mutation.table === 'review_log' && !recomputing.has(mutation.row.technique_id) ? 3 : 0;
  return own + recompute;
}

/**
 * Deterministic SQL failures become per-op rejections (§4.3 — never abort
 * the batch): FK / UNIQUE / NOT NULL / CHECK, and a value past D1's size
 * limit ("string or blob too big", SQLITE_TOOBIG — e.g. the revision copy of
 * a row stored before the Worker measured pushed rows). Anything else is treated as
 * transient and rethrown so the whole request 500s and the client retries;
 * the per-op atomic batch guarantees nothing was half-applied.
 */
function isDeterministicWriteError(error: unknown): boolean {
  return error instanceof Error && /constraint|too big|toobig/i.test(error.message);
}

/**
 * Whether SQLite would store a record of these values past D1's row limit,
 * measured from above: a text column as its UTF-8 bytes, any other value as
 * 8, and the header — at most 9 bytes for its size and 9 a column. UTF-8
 * needs at most 3 bytes per UTF-16 unit, so an ordinary record is never
 * encoded.
 */
export function recordTooBig(values: readonly unknown[]): boolean {
  let fixed = 9;
  let units = 0;
  for (const value of values) {
    fixed += 9;
    if (typeof value === 'string') units += value.length;
    else if (value !== null) fixed += 8;
  }
  if (fixed + units * 3 <= D1_MAX_ROW_BYTES) return false;
  const encoder = new TextEncoder();
  let bytes = fixed;
  for (const value of values) {
    if (typeof value === 'string') bytes += encoder.encode(value).length;
  }
  return bytes > D1_MAX_ROW_BYTES;
}

/**
 * Why a pushed row is too big for D1, or null: as stored (with the
 * updated_seq this Worker adds), or — in a table that keeps revisions — as
 * the revision copy a conflict archives (§4 step 5: the stored row's JSON,
 * updated_seq included, beside its table, id and instant), which JSON escapes
 * can make twice its size or more. A row that fit as stored but not as its
 * copy would fail at its first conflict: the other device's later edit of it
 * would be dead-lettered on every retry. The append-only logs and
 * NO_REVISION_TABLES archive nothing, so only the stored size counts there.
 */
function rowSizeProblem(mutation: SyncMutation): string | null {
  const limit = D1_MAX_ROW_BYTES.toLocaleString('en-US');
  const row = mutation.row as Row;
  if (recordTooBig([...Object.values(row), Number.MAX_SAFE_INTEGER])) {
    return `row: over D1's ${limit}-byte row limit as stored`;
  }
  if (APPEND_ONLY_TABLES.has(mutation.table) || !shouldArchiveRevision(mutation.table)) {
    return null;
  }
  const archived = JSON.stringify({ ...row, updated_seq: Number.MAX_SAFE_INTEGER });
  const copy = [
    Number.MAX_SAFE_INTEGER,
    mutation.table,
    pkToEntityId(mutation.pk),
    archived,
    '2026-01-01T00:00:00.000Z',
  ];
  return recordTooBig(copy)
    ? `row: its revision copy (its JSON) would pass D1's ${limit}-byte row limit`
    : null;
}

/**
 * What only the Worker checks, beyond the shared shape: the row fits D1 as
 * stored and, where revisions are kept, as its revision copy
 * (D1_MAX_ROW_BYTES, `rowSizeProblem` — past it the write fails on every
 * retry, or at its first conflict), and a media
 * row's url meets the stored-link rule (SPEC §3 media). The Worker is always
 * the newest version, so the rule can widen without an older client ever
 * refusing its own write of a newer row (its delete, reorder or label edit).
 */
export function serverRuleProblem(mutation: SyncMutation): string | null {
  const sizeProblem = rowSizeProblem(mutation);
  if (sizeProblem !== null) return sizeProblem;
  if (mutation.table === 'media' && !isStorableVideoUrl(mutation.row.url)) {
    return 'row.url: not a link this app accepts';
  }
  return null;
}

/**
 * POST /api/sync server apply. `rawMutations` is deliberately unknown[]:
 * per-op zod validation happens inside (§4.3) so a malformed op is rejected
 * individually and NEVER aborts the batch.
 */
export async function applyMutations(
  db: D1Database,
  cursor: number,
  rawMutations: readonly unknown[],
  nowIso: string = new Date().toISOString(),
  lease: SyncLease | null = null,
  clock: () => number = Date.now,
): Promise<SyncResponse> {
  const results: SyncResult[] = [];
  const conflicts: SyncConflict[] = [];
  const touchedTechniques = new Set<string>();
  // The stored rows of ops that did not write their own (lost, tied,
  // replayed): they ride back in this response (step 8).
  const winners: LwwWinner[] = [];
  const clamp = createRequestClamp(nowIso);
  // The rows this request wrote: the instant the client sent and the one
  // stored (clamped, §4.4). A later write to the row, based on that one, is
  // compared with what was stored: the owner's own two writes in one push
  // are no conflict.
  const writtenHere = new Map<string, { sent: string; stored: string }>();
  // Step 2's budget: the D1 queries charged so far, and the techniques whose
  // step-7 recompute is already charged.
  let spent = 0;
  const recomputing = new Set<string>();

  // Step 1 — atomic seq block reservation, FIRST statement of the request.
  let nextSeq = 0;
  let lastSeq = -1;
  if (rawMutations.length > 0) {
    const block = await reserveSeqBlock(db, countsForReservation(rawMutations));
    nextSeq = block.first;
    lastSeq = block.last;
  }
  const allocSeq = (): number => {
    if (nextSeq > lastSeq) throw new Error('seq block exhausted — reservation undercounted');
    const seq = nextSeq;
    nextSeq += 1;
    return seq;
  };

  for (const raw of rawMutations) {
    const opId = extractOpId(raw);
    if (opId === null) {
      results.push({ opId: '', status: 'rejected', reason: 'mutation is missing a string opId' });
      continue;
    }

    // Step 3 (deliberately BEFORE step 2) — zod-validate; on failure reject
    // THIS op and continue (§4.3). Validation runs before the applied_ops
    // marker so a rejected op is never recorded as applied: rejection is
    // deterministic, and a replay after a lost response must re-reject — not
    // ack 'applied' and silently swallow the dead-letter signal. srs_state is
    // absent from the discriminated union, so client mutations targeting it
    // land here and are rejected (§4.7).
    const parsed = syncMutationSchema.safeParse(raw);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      const reason = issue ? `${issue.path.join('.')}: ${issue.message}` : 'invalid mutation';
      results.push({ opId, status: 'rejected', reason });
      continue;
    }
    const mutation: SyncMutation = parsed.data;
    // The rules the shared shape leaves to the newest version (SPEC §3 media):
    // like a schema failure, refused before the applied_ops marker.
    const ruleBroken = serverRuleProblem(mutation);
    if (ruleBroken !== null) {
      results.push({ opId, status: 'rejected', reason: ruleBroken });
      continue;
    }

    // Step 2's budget — D1 runs at most D1_QUERIES_PER_INVOCATION queries per
    // invocation. Stop before the op that would pass this request's share:
    // it and the ops after it get no result, so the device keeps them queued
    // and pushes them next round (the first op always fits).
    const cost = opQueryCost(mutation, recomputing);
    // The lease, renewed once a third of its time has run (a slow request
    // must not outlive it); lost, nothing more is committed (SyncLeaseLostError).
    const renew = lease !== null && clock() - lease.at > lease.ttlMs / 3 ? 1 : 0;
    if (spent + cost + renew > SYNC_OP_QUERY_BUDGET) break;
    if (lease !== null && renew === 1) {
      if (!(await renewSyncLease(db, lease, clock()))) throw new SyncLeaseLostError();
    }
    spent += cost + renew;
    if (mutation.table === 'review_log') recomputing.add(mutation.row.technique_id);

    const row: Row = { ...(mutation.row as Row) };

    // Step 2 — idempotent replay: an op already in applied_ops was fully
    // applied (the marker commits atomically WITH the row write below), so
    // skip application but still ack applied. Replayed review_log ops still
    // queue an srs_state recompute — that covers a crash between the op's
    // batch and step 7 of the original request.
    const replayed = await db
      .prepare('SELECT 1 FROM applied_ops WHERE op_id = ?')
      .bind(opId)
      .first();
    if (replayed !== null) {
      if (mutation.table === 'review_log') touchedTechniques.add(mutation.row.technique_id);
      // The first response may have carried the winner and been lost: send
      // the stored row again (LWW tables; the logs never lose) — step 8.
      if (!APPEND_ONLY_TABLES.has(mutation.table)) {
        const stored = await selectByPk(db, mutation.table, mutation.pk);
        if (stored) winners.push({ table: mutation.table, row: stored });
      }
      results.push({ opId, status: 'applied' });
      continue;
    }

    // Step 4 — clock-skew guard on the LWW input (a row's writes in this
    // request keep their order; an LWW row's lands after the row it replaces,
    // below, once that row is read).
    const rowKey = `${mutation.table}|${JSON.stringify(mutation.pk)}`;
    const sent = typeof row.updated_at === 'string' ? row.updated_at : null;
    const appendOnly = APPEND_ONLY_TABLES.has(mutation.table);
    if (sent !== null && appendOnly) row.updated_at = clamp(rowKey, sent);
    // The SRS fold's order key gets the same guard: a grade stamped by a clock
    // far fast sorted after later grades and anchored next_review in the
    // future, for good — the logs are immutable (max review run 1,
    // db.ts:658). The device gets the stored row back on this response's
    // pull (review rows are never echo-skipped) and refolds from it.
    if (
      (mutation.table === 'review_log' || mutation.table === 'rule_review_log') &&
      typeof row.reviewed_at === 'string'
    ) {
      row.reviewed_at = clampUpdatedAt(row.reviewed_at, nowIso);
    }

    // Collect this op's writes; they commit in ONE transactional db.batch
    // together with the applied_ops marker (both-or-neither). A mid-request
    // failure therefore can NOT leave the marker without the row — the exact
    // gap that used to make a retry ack 'applied' while the write was lost.
    const statements: D1PreparedStatement[] = [
      db
        .prepare('INSERT OR IGNORE INTO applied_ops (op_id, applied_at) VALUES (?, ?)')
        .bind(opId, nowIso),
    ];
    let conflict: SyncConflict | null = null;
    let reviewTechniqueId: string | null = null;
    let wrote = false;
    /** A differing tie's winner, re-stamped by this op's batch: sent back once it commits. */
    let restampedWinner: Row | null = null;

    if (appendOnly) {
      // Step 6 — append-only logs: INSERT OR IGNORE by id, no conflicts.
      statements.push(insertOrIgnoreStatement(db, mutation.table, row, allocSeq()));
      if (mutation.table === 'review_log') reviewTechniqueId = mutation.row.technique_id;
    } else {
      // Step 5 — strict-greater LWW with revisions on both conflict
      // directions (every remaining table in the union is LWW-merged;
      // tombstones compete like edits, §4). NO_REVISION_TABLES (graph_layout,
      // weekly_themes) drop their losers instead: no revisions row and no
      // SyncConflict — the op is still acked applied.
      const existing = await selectByPk(db, mutation.table, mutation.pk);
      if (sent !== null) {
        row.updated_at = clamp(rowKey, sent, existing ? String(existing.updated_at) : null);
      }
      const incomingUpdatedAt = String(row.updated_at);
      const earlier = writtenHere.get(rowKey);
      const lww = decideLww(
        incomingUpdatedAt,
        existing ? String(existing.updated_at) : null,
        earlier !== undefined && mutation.baseUpdatedAt === earlier.sent
          ? earlier.stored
          : mutation.baseUpdatedAt,
      );
      // A tie whose content differs is a lost write (owner decision 2026-10-31).
      const differingTie =
        lww.action === 'noop' && existing !== null && !sameContent(mutation.table, row, existing);
      const decision: LwwDecision = differingTie ? { action: 'lose' } : lww;
      switch (decision.action) {
        case 'insert':
          statements.push(upsertStatement(db, mutation.table, row, allocSeq()));
          wrote = true;
          break;
        case 'overwrite':
          if (decision.conflict && existing && shouldArchiveRevision(mutation.table)) {
            statements.push(revisionStatement(db, mutation.table, mutation.pk, existing, nowIso));
            conflict = { table: mutation.table, pk: mutation.pk, replacedAt: nowIso };
          }
          statements.push(upsertStatement(db, mutation.table, row, allocSeq()));
          wrote = true;
          break;
        case 'noop':
          // A tie writes nothing: the pusher gets the stored row (step 8).
          if (existing) winners.push({ table: mutation.table, row: existing });
          break;
        case 'lose': {
          // A differing tie also re-stamps the winner 1 ms on, with a fresh
          // seq: a write built on the losing version holds a base equal to
          // the stored instant only through the tie, and in a LATER request
          // (the next round, a retry, another window) it overwrote the winner
          // as the owner's own next write — no revision (ded0207 review, #44).
          // Re-stamped, that base no longer matches: the overwrite archives
          // the winner (step 5), and both devices pull it again. The cost: the
          // WINNING device's own next write built on it (before it pulls the
          // re-stamp) is a conflict too — its own version goes to revisions with
          // a toast — as the op carries only its base's instant, not which
          // content it was built on (17e4adb review; SPEC §4 step 5).
          const restamped =
            differingTie && existing !== null && shouldArchiveRevision(mutation.table)
              ? restampedRow(existing, allocSeq())
              : null;
          if (restamped !== null) {
            statements.push(restampStatement(db, mutation.table, mutation.pk, restamped));
          }
          // The pusher gets the winner back whatever its cursor (step 8) — a
          // re-stamped one only once its batch has committed (below).
          if (restamped !== null) restampedWinner = restamped;
          else if (existing) winners.push({ table: mutation.table, row: existing });
          if (!shouldArchiveRevision(mutation.table)) break;
          statements.push(revisionStatement(db, mutation.table, mutation.pk, row, nowIso));
          conflict = { table: mutation.table, pk: mutation.pk, replacedAt: nowIso };
          break;
        }
      }
      if (
        mutation.table === 'techniques' &&
        row.deleted_at === null &&
        (decision.action === 'insert' || decision.action === 'overwrite')
      ) {
        // §3 invariant server-side (see defaultSrsStatement).
        statements.push(defaultSrsStatement(db, mutation.row.id, allocSeq(), nowIso));
      }
    }

    try {
      await db.batch(statements);
    } catch (error) {
      // §4.3 — never abort the batch: deterministic SQL failures (e.g. a
      // technique whose parent position is missing server-side) reject THIS
      // op only. The atomic batch rolled back, so the op stays unmarked and
      // a retry either re-rejects (deterministic) or re-applies (transient).
      if (isDeterministicWriteError(error)) {
        results.push({
          opId,
          status: 'rejected',
          reason: error instanceof Error ? error.message : 'write failed',
        });
        continue;
      }
      throw error;
    }
    if (restampedWinner !== null) winners.push({ table: mutation.table, row: restampedWinner });
    if (reviewTechniqueId !== null) touchedTechniques.add(reviewTechniqueId);
    if (wrote && sent !== null) writtenHere.set(rowKey, { sent, stored: String(row.updated_at) });
    if (conflict !== null) conflicts.push(conflict);
    results.push({ opId, status: 'applied' });
  }

  // Step 7 — recompute srs_state for every technique that received review_log
  // inserts this request. Clients never write srs_state; it propagates back
  // down as ordinary pulled changes. Each recompute commits this request's
  // reserved seqs, so the lease is kept: renewed once a third of its time has
  // run, charged to the budget and its spare queries; with no query left, the
  // recompute goes on while the lease has more than LEASE_MARGIN_MS left
  // (unlike the op loop, which breaks: these reviews are applied already);
  // else — or with the lease lost — nothing more commits: the request ends
  // (423) and the retry's replayed reviews re-queue the recompute (B4 review
  // rounds 1–2, db.ts:912: step 7, and the budget's `break` path, never
  // checked).
  for (const techniqueId of touchedTechniques) {
    if (lease !== null && clock() - lease.at > lease.ttlMs / 3) {
      if (spent + 1 <= SYNC_OP_QUERY_BUDGET + SYNC_SPARE_QUERIES) {
        if (!(await renewSyncLease(db, lease, clock()))) throw new SyncLeaseLostError();
        spent += 1;
      } else if (clock() - lease.at > lease.ttlMs - LEASE_MARGIN_MS) {
        // No query left to renew it, and too little of it left to trust.
        throw new SyncLeaseLostError();
      }
      // Else: still held for a while — a push that filled the budget used to
      // stop here with most of its lease left, and every retry did the same
      // under a slow D1 (B4 review round 2, db.ts:934).
    }
    await recomputeSrsState(db, techniqueId, allocSeq(), nowIso);
  }

  // Step 8 — response. The cursor advances only to the max seq the client has
  // actually SEEN (request cursor vs pulled rows). Requests holding the sync
  // lease are serialized, so every committed row with seq <= maxSeqIn(changes)
  // is visible to this pull; seqs reserved by a request that died before
  // committing are permanent gaps (their ops retry with fresh seqs), so the
  // cursor can never skip past rows that will still appear. The stored rows
  // of ops that did not write are added whatever their seq (`withWinners`).
  const changes = withWinners(await pullChanges(db, cursor), winners);
  const responseCursor = Math.max(cursor, maxSeqIn(changes));
  return { results, changes, conflicts, cursor: responseCursor };
}
