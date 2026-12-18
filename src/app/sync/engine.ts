/**
 * [F3] Sync engine (SPEC §4 client apply).
 *
 * - Single-flight: one sync in progress; triggers during flight set a dirty
 *   flag → exactly one follow-up run.
 * - Response applied in ONE Dexie rw transaction spanning mirror tables +
 *   outbox + deadLetter + syncMeta.
 * - Echo-skip: pulled rows with a pending outbox entry for the same
 *   (table, pk) are skipped — EXCEPT srs_state / review_log, always applied.
 * - After pulling review_log changes, local srs_state is recomputed with the
 *   shared foldSrs from the local review_log — a review not pushed yet
 *   included — and so is a technique with a review not pushed yet whose
 *   srs_state row alone came in: local unpushed state always wins locally.
 * - Bootstrap drains the outbox FIRST, then clear + full-dump apply; a
 *   review that raced in is re-put and its technique refolded.
 * - An optional preflight (the D13 one-time graph_layout backfill, registered
 *   by App.tsx) runs before every push round and before bootstrap's drain.
 * - A one-time catch-up per late table (graph_layout, weekly_themes,
 *   offmat_entries, rule_review_log, media) runs after the first round with
 *   a non-zero cursor: a
 *   client older than the table moved that cursor past rows it dropped, so
 *   their only way down is the full dump (SPEC §4, §14).
 * - Exponential backoff on failure; monotonic cursor.
 *
 * The pure decision functions (decideLww, shouldApplyPulledRow,
 * planSyncResponse, sortReviewRows, computeBackoffMs, toSyncMutation) are
 * exported for unit tests; network + Dexie + foldSrs are injectable via
 * createSyncEngine(deps).
 */
import Dexie from 'dexie';
import { useSyncExternalStore } from 'react';
import {
  NO_REVISION_TABLES,
  SYNC_DEBOUNCE_MS,
  SYNC_PUSH_MAX_OPS,
  SYNC_TABLE_NAMES,
} from '../../shared/constants';
import { syncMutationSchema } from '../../shared/schemas';
import { clipText } from '../../shared/clip';
import { compareInstants } from '../../shared/instant';
import { foldSrs, seedOf } from '../../shared/sm2';
import type {
  BootstrapResponse,
  OutboxEntry,
  ReviewLogRow,
  SrsFoldResult,
  SrsSeed,
  SrsStateRow,
  SyncConflict,
  SyncMutation,
  SyncPk,
  SyncRequest,
  SyncResponse,
  SyncStatus,
  SyncTableName,
} from '../../shared/types';
import { apiBootstrap, apiSync, isApiError, isNetworkError } from '../api/client';
import {
  CATCH_UP_TABLES,
  CURSOR_KEY,
  LAST_SYNC_KEY,
  getDb,
  isNewerDatabase,
  mirrorTable,
  pendingKey,
  rowPk,
  type AnySyncRow,
  type MatMindDb,
  type OutboxRecord,
} from '../db/dexie';

// ─── Pure decision functions (unit-tested) ───────────────────────────────────

export interface LwwDecision {
  /** Incoming row wins and should be written. */
  apply: boolean;
  /** A conflict must be recorded (and a revision kept). */
  conflict: boolean;
  /** Which side lands in the revisions table, when any. */
  revision: 'existing' | 'incoming' | null;
}

/**
 * §4.5 LWW decide table, by instants alone: incoming wins iff strictly newer;
 * a tie is an acked no-op; the loser (or the blindly-overwritten existing
 * row) is preserved in revisions. Not the server's whole rule: the Worker also
 * makes a tie whose CONTENT differs a loss (`sameContent`, owner decision
 * 2026-10-31), which needs both rows. No pull runs it — pulls take the row
 * whose seq is newer (`newerThanMirror`); the tests pin the instant table.
 */
export function decideLww(
  incomingUpdatedAt: string,
  existingUpdatedAt: string | null,
  baseUpdatedAt: string | null,
): LwwDecision {
  if (existingUpdatedAt === null) {
    return { apply: true, conflict: false, revision: null };
  }
  // By value, like the Worker's (`compareInstants`).
  const order = compareInstants(incomingUpdatedAt, existingUpdatedAt);
  if (order > 0) {
    const conflict = existingUpdatedAt !== baseUpdatedAt;
    return { apply: true, conflict, revision: conflict ? 'existing' : null };
  }
  if (order === 0) {
    return { apply: false, conflict: false, revision: null };
  }
  return { apply: false, conflict: true, revision: 'incoming' };
}

/**
 * §4 echo-skip: skip pulled rows whose (table, pk) has a pending outbox
 * entry — local unpushed state always wins locally. Exception: srs_state and
 * review_log changes are ALWAYS applied.
 */
export function shouldApplyPulledRow(
  table: SyncTableName,
  pk: SyncPk,
  pendingKeys: ReadonlySet<string>,
): boolean {
  if (table === 'srs_state' || table === 'review_log') return true;
  return !pendingKeys.has(pendingKey(table, pk));
}

/** Monotonic cursor advance: max(local, response.cursor). */
export function nextCursor(local: number, remote: number): number {
  return Math.max(local, remote);
}

/** §9 fold order: (reviewed_at, id) ascending — deterministic on every device. */
export function sortReviewRows(rows: readonly ReviewLogRow[]): ReviewLogRow[] {
  return [...rows].sort((a, b) => {
    if (a.reviewed_at !== b.reviewed_at) return a.reviewed_at < b.reviewed_at ? -1 : 1;
    if (a.id !== b.id) return a.id < b.id ? -1 : 1;
    return 0;
  });
}

/** Exponential backoff: base·2^(failures−1), capped. */
export const BACKOFF_BASE_MS = 2_000;
export const BACKOFF_MAX_MS = 5 * 60_000;

export function computeBackoffMs(
  consecutiveFailures: number,
  baseMs: number = BACKOFF_BASE_MS,
  maxMs: number = BACKOFF_MAX_MS,
): number {
  const exponent = Math.max(0, consecutiveFailures - 1);
  return Math.min(maxMs, baseMs * 2 ** exponent);
}

/**
 * The outbox in push order: opId order, except that every op on `positions`
 * goes first — a card's row names its position (the one foreign key,
 * techniques.position_id). opIds are monotonic only within one page load
 * (one ULID factory each): after the clock stepped back, a card queued by a
 * new page sorted before its new position queued by an earlier one, was
 * rejected by the foreign key and dead-lettered for good (max review run 1,
 * repo.ts:57). Same-table order — every row's own ops — stays opId order.
 */
export function pushOrder<T extends Pick<OutboxEntry, 'opId' | 'table'>>(
  entries: readonly T[],
): T[] {
  const rank = (entry: T): number => (entry.table === 'positions' ? 0 : 1);
  return [...entries].sort(
    (a, b) => rank(a) - rank(b) || (a.opId < b.opId ? -1 : a.opId > b.opId ? 1 : 0),
  );
}

/** Outbox entry → wire mutation, validated against the shared zod contract. */
export function toSyncMutation(entry: OutboxEntry): SyncMutation {
  const parsed: unknown = syncMutationSchema.parse({
    opId: entry.opId,
    table: entry.table,
    pk: entry.pk,
    row: entry.row,
    baseUpdatedAt: entry.baseUpdatedAt,
  });
  return parsed as SyncMutation;
}

/** What one sync response means for local state (atomic-apply plan). */
export interface ResponsePlan {
  /** Outbox opIds acked 'applied' → removed. */
  ackOpIds: string[];
  /** Outbox opIds acked 'rejected' → moved to deadLetter with reason. */
  deadLetters: { opId: string; reason: string }[];
  /** Monotonic cursor to persist. */
  cursor: number;
  /** Techniques whose review_log changed in this pull (fold candidates). */
  pulledReviewTechniqueIds: string[];
  /** Techniques whose srs_state row came in this pull (refolded when a local review is pending). */
  pulledSrsTechniqueIds: string[];
  /** Conflicts to surface as toasts. */
  conflicts: SyncConflict[];
}

export function planSyncResponse(
  response: SyncResponse,
  sentOpIds: readonly string[],
  localCursor: number,
): ResponsePlan {
  const sent = new Set(sentOpIds);
  const ackOpIds: string[] = [];
  const deadLetters: { opId: string; reason: string }[] = [];
  for (const result of response.results) {
    if (!sent.has(result.opId)) continue; // defensive: unknown acks are ignored
    if (result.status === 'applied') ackOpIds.push(result.opId);
    else deadLetters.push({ opId: result.opId, reason: result.reason ?? 'rejected' });
  }
  const pulledReviewTechniqueIds = [
    ...new Set((response.changes.review_log ?? []).map((row) => row.technique_id)),
  ];
  const pulledSrsTechniqueIds = [
    ...new Set((response.changes.srs_state ?? []).map((row) => row.technique_id)),
  ];
  return {
    ackOpIds,
    deadLetters,
    cursor: nextCursor(localCursor, response.cursor),
    pulledReviewTechniqueIds,
    pulledSrsTechniqueIds,
    conflicts: response.conflicts,
  };
}

// ─── Toast callback (UI registers, engine emits) ─────────────────────────────

/** Severity travels with the message so the UI never string-sniffs it. */
export type SyncToastKind = 'info' | 'error';
type ToastFn = (message: string, kind: SyncToastKind) => void;
let toastFn: ToastFn | null = null;

/** UI registers its toast here (§4 conflicts / dead-letter notices). */
export function registerSyncToast(fn: ToastFn): () => void {
  toastFn = fn;
  return () => {
    if (toastFn === fn) toastFn = null;
  };
}

/** Exported for unit tests (signature contract); engine code emits via this. */
export function emitToast(message: string, kind: SyncToastKind): void {
  toastFn?.(message, kind);
}

// ─── Engine ──────────────────────────────────────────────────────────────────

export interface SyncEngineDeps {
  db: MatMindDb;
  pushSync: (request: SyncRequest) => Promise<SyncResponse>;
  /** The full dump: `bootstrap()`, and the one-time `graph_layout` catch-up. */
  fetchBootstrap: () => Promise<BootstrapResponse>;
  fold: (rows: readonly ReviewLogRow[], base?: SrsSeed) => SrsFoldResult;
  nowIso: () => string;
  isOnline: () => boolean;
  backoffBaseMs?: number;
  /**
   * Awaited at the top of every `runOnce()` and of the `bootstrap()` task,
   * before its outbox drain (D13: queue never-pushed hand drags before any
   * mirror wipe). Errors are caught and warned — non-fatal; whatever it
   * failed to do is retried on the next round.
   */
  preflight?: () => Promise<void>;
  /**
   * Whether another window has taken over with a newer bundle (the new
   * service worker took this page: `markBundleOutdated`). Default: never.
   */
  isOutdated?: () => boolean;
  /** The first wait before retrying a 423 (doubling); default LEASE_RETRY_MS. */
  leaseRetryMs?: number;
}

/** Retries of a server call answered 423 (the sync lease busy), after the first try. */
export const LEASE_RETRIES = 3;
/** The first wait before such a retry, doubling: 1 s, 2 s, 4 s. */
export const LEASE_RETRY_MS = 1000;

/**
 * A round refused because this page runs an older bundle than the database
 * or the other windows (SPEC §4 downgrade caveat): it must not sync until
 * reloaded. Its push validation would dead-letter the newer window's ops
 * (a table, a key or a type it does not know: max review run 1,
 * engine.ts:306), and its pulls would drop a newer table's rows while moving
 * the shared cursor past them.
 */
export class OutdatedBundleError extends Error {
  constructor() {
    super('this window runs an older version: reload it to sync');
    this.name = 'OutdatedBundleError';
  }
}

export interface SyncEngine {
  triggerSync(): void;
  syncNow(): Promise<void>;
  bootstrap(): Promise<void>;
  /**
   * A sign-in's sync: a device that holds data resumes (a round goes out, its
   * data stays); an empty one takes the full dump (`bootstrap`).
   */
  signIn(): Promise<'resumed' | 'bootstrapped'>;
  /** Drops every dead-lettered change (`discardFailedChanges`). */
  discardFailed(): Promise<void>;
  noteLocalMutation(): void;
  getStatus(): SyncStatus;
  subscribe(listener: () => void): () => void;
  start(): void;
  stop(): void;
}

export function createSyncEngine(deps: SyncEngineDeps): SyncEngine {
  const { db } = deps;

  let running: Promise<void> | null = null;
  let dirty = false;
  let failures = 0;
  let started = false;
  let backoffTimer: ReturnType<typeof setTimeout> | null = null;
  let debounceTimer: ReturnType<typeof setTimeout> | null = null;

  let snapshot: SyncStatus = { state: 'idle', pending: 0, deadLettered: 0 };
  const listeners = new Set<() => void>();

  function publish(next: Partial<SyncStatus>): void {
    const merged: SyncStatus = { ...snapshot, ...next };
    if (
      merged.state === snapshot.state &&
      merged.pending === snapshot.pending &&
      merged.deadLettered === snapshot.deadLettered
    ) {
      return;
    }
    snapshot = merged;
    for (const listener of listeners) listener();
  }

  async function refreshCounts(): Promise<void> {
    try {
      const [pending, deadLettered] = await Promise.all([db.outbox.count(), db.deadLetter.count()]);
      publish({ pending, deadLettered });
    } catch {
      // counting failures are non-fatal (e.g. db closed during tests)
    }
  }

  /**
   * A server call, with its 423s waited out: another device's sync holds the
   * server's lease for a moment (SPEC §4 "The sync lease"; the Worker already
   * retried 4 × 400 ms). It used to fail the round as a sync error ("Sync
   * error — tap to retry", Check formatting read-only, "Resync failed") on a
   * routine two-device race (max review run 1, routes/sync.ts:47). Up to
   * LEASE_RETRIES more tries, 1 s then doubling; then the failure stands.
   */
  async function waitOutLease<T>(call: () => Promise<T>): Promise<T> {
    for (let attempt = 0; ; attempt += 1) {
      try {
        return await call();
      } catch (error) {
        if (!(isApiError(error) && error.status === 423) || attempt >= LEASE_RETRIES) throw error;
        const wait = (deps.leaseRetryMs ?? LEASE_RETRY_MS) * 2 ** attempt;
        await new Promise((resolve) => setTimeout(resolve, wait));
      }
    }
  }

  /** Said once per page: the toast that asks to reload an outdated window. */
  let outdatedSaid = false;

  /**
   * Refuses a round on a page older than the database or the other windows
   * (`OutdatedBundleError`). Opened on a newer database, Dexie gives no
   * VersionError: it opens it at the installed version, and the older bundle
   * used to sync on (run 1, dexie.ts:214). The installed version is the
   * native one (`backendDB().version`, `isNewerDatabase`): `db.verno` stays
   * the highest declared version, so the first check, on it, never fired (B4
   * review round 1).
   */
  async function assertCurrentBundle(): Promise<void> {
    if (deps.isOutdated?.() === true) throw new OutdatedBundleError();
    const dexie = db as unknown as {
      open?: () => Promise<unknown>;
      backendDB?: () => { version?: unknown } | null;
    };
    // The memory mirror (tests) has neither.
    if (typeof dexie.open !== 'function' || typeof dexie.backendDB !== 'function') return;
    await dexie.open();
    const installed = dexie.backendDB()?.version;
    if (typeof installed === 'number' && isNewerDatabase(installed)) {
      throw new OutdatedBundleError();
    }
  }

  async function getCursor(): Promise<number> {
    const record = await db.syncMeta.get(CURSOR_KEY);
    return typeof record?.value === 'number' ? record.value : 0;
  }

  function allTables() {
    return [
      ...SYNC_TABLE_NAMES.map((name) => mirrorTable(db, name)),
      db.outbox,
      db.deadLetter,
      db.syncMeta,
    ];
  }

  /** Poison-pill guard: entries failing the wire contract dead-letter locally. */
  async function collectMutations(
    entries: OutboxRecord[],
  ): Promise<{ mutations: SyncMutation[]; sentOpIds: string[] }> {
    const mutations: SyncMutation[] = [];
    const sentOpIds: string[] = [];
    const invalid: { entry: OutboxRecord; reason: string }[] = [];
    for (const entry of entries) {
      try {
        mutations.push(toSyncMutation(entry));
        sentOpIds.push(entry.opId);
      } catch (error) {
        invalid.push({
          entry,
          reason: error instanceof Error ? error.message : 'invalid mutation',
        });
      }
    }
    if (invalid.length > 0) {
      await db.transaction('rw', [db.outbox, db.deadLetter], async () => {
        for (const { entry, reason } of invalid) {
          await db.deadLetter.put({ ...entry, reason, deadLetteredAt: deps.nowIso() });
          await db.outbox.delete(entry.opId);
        }
      });
      emitToast(`${invalid.length} change(s) could not sync`, 'error');
    }
    return { mutations, sentOpIds };
  }

  /**
   * Recompute one technique's srs_state from the local review_log with the
   * shared fold (client and server are deterministic twins, §4.7), from the
   * seed of the row it holds now. Every local row counts, a review not
   * pushed yet included: local unpushed state always wins locally. Runs
   * inside the caller's transaction.
   */
  async function refoldSrs(techniqueId: string): Promise<void> {
    const rows = await db.review_log.where('technique_id').equals(techniqueId).toArray();
    const advancing = sortReviewRows(rows).filter((row) => row.advances === 1);
    if (advancing.length === 0) return;
    const existing = await db.srs_state.get(techniqueId);
    const seed = seedOf(existing);
    const folded = deps.fold(advancing, seed);
    const next: SrsStateRow = {
      technique_id: techniqueId,
      ease_factor: folded.easeFactor,
      interval_days: folded.intervalDays,
      repetitions: folded.repetitions,
      next_review: folded.nextReview,
      last_review: folded.lastReview,
      seed_ease_factor: seed.easeFactor,
      seed_interval_days: seed.intervalDays,
      seed_repetitions: seed.repetitions,
      seed_next_review: seed.nextReview,
      seed_last_review: seed.lastReview,
      updated_at: existing?.updated_at ?? deps.nowIso(),
      ...(existing?.updated_seq !== undefined ? { updated_seq: existing.updated_seq } : {}),
    };
    await db.srs_state.put(next);
  }

  /**
   * The pulled rows newer than this mirror's copy, by `updated_seq` (a copy
   * without one — written here, not echoed back yet — never blocks; the outbox
   * echo-skip covers it). Two windows run two engines over one mirror while
   * the cursor only moves forward: a response applied after a newer one put
   * the older version back for good, and the next edit built on it
   * overwrote the newer one on the server (max review run 1, engine.ts:392).
   */
  async function newerThanMirror(table: SyncTableName, rows: AnySyncRow[]): Promise<AnySyncRow[]> {
    if (rows.length === 0) return rows;
    const local = await mirrorTable(db, table).bulkGet(rows.map((row) => rowPk(table, row)));
    return rows.filter((row, i) => {
      const mine = (local[i] as { updated_seq?: unknown } | undefined)?.updated_seq;
      const theirs = (row as { updated_seq?: unknown }).updated_seq;
      return typeof mine !== 'number' || typeof theirs !== 'number' || theirs > mine;
    });
  }

  /**
   * Apply one response in ONE Dexie rw transaction (§4): ack removal,
   * rejected → deadLetter, echo-skipped change upsert, srs refold, cursor.
   */
  async function applyResponse(response: SyncResponse, plan: ResponsePlan): Promise<void> {
    await db.transaction('rw', allTables(), async () => {
      // 1. Acked ops leave the outbox.
      await db.outbox.bulkDelete(plan.ackOpIds);

      // 2. Rejected ops move to the dead letter queue.
      for (const rejected of plan.deadLetters) {
        const entry = await db.outbox.get(rejected.opId);
        if (!entry) continue;
        await db.deadLetter.put({
          ...entry,
          reason: rejected.reason,
          deadLetteredAt: deps.nowIso(),
        });
        await db.outbox.delete(rejected.opId);
      }

      // 3. Echo-skip against what is STILL pending after acks (covers
      //    mutations queued while this request was in flight).
      const stillPending = await db.outbox.toArray();
      const pendingKeys = new Set(stillPending.map((e) => pendingKey(e.table, e.pk)));

      // 4. Upsert pulled changes — never over a newer copy (`newerThanMirror`).
      for (const table of SYNC_TABLE_NAMES) {
        const rows = response.changes[table];
        if (!rows || rows.length === 0) continue;
        const applicable = await newerThanMirror(
          table,
          (rows as AnySyncRow[]).filter((row) =>
            shouldApplyPulledRow(table, rowPk(table, row), pendingKeys),
          ),
        );
        if (applicable.length > 0) await mirrorTable(db, table).bulkPut(applicable);
      }

      // 5. Refold srs_state from the local review_log (client and server are
      //    deterministic twins, §4.7) for the pulled-review techniques — and
      //    for a technique with a local review not pushed yet whose srs_state
      //    row came in: the server folded that row without the pending
      //    review, and local unpushed state always wins locally. Left as
      //    pulled, the row would forget the local grade until the next sync —
      //    offline, for hours: the card due again right after its grade, and
      //    its next grade advancing SM-2 twice in a day (review round 5).
      const pendingReviewTechs = new Set<string>();
      for (const entry of stillPending) {
        if (entry.table !== 'review_log') continue;
        const techniqueId = (entry.row as { technique_id?: unknown }).technique_id;
        if (typeof techniqueId === 'string') pendingReviewTechs.add(techniqueId);
      }
      const refold = new Set(plan.pulledReviewTechniqueIds);
      for (const techniqueId of plan.pulledSrsTechniqueIds) {
        if (pendingReviewTechs.has(techniqueId)) refold.add(techniqueId);
      }
      for (const techniqueId of refold) await refoldSrs(techniqueId);

      // 6. Monotonic cursor + last-sync marker.
      const current = await db.syncMeta.get(CURSOR_KEY);
      const local = typeof current?.value === 'number' ? current.value : 0;
      await db.syncMeta.put({ key: CURSOR_KEY, value: nextCursor(local, plan.cursor) });
      await db.syncMeta.put({ key: LAST_SYNC_KEY, value: deps.nowIso() });
    });
  }

  async function conflictLabel(conflict: SyncConflict): Promise<string> {
    if (conflict.table === 'media' && typeof conflict.pk === 'string') {
      // A video has no name: its label when it has one, never its ULID.
      try {
        const row = await db.table<{ title?: unknown }, string>('media').get(conflict.pk);
        const title = typeof row?.title === 'string' ? row.title.trim() : '';
        if (title !== '') return `the video “${title}”`;
      } catch {
        // fall through to the generic label
      }
      return 'a video';
    }
    const nameOf = async (table: string, id: string): Promise<string | null> => {
      try {
        const row = await db.table<{ name?: unknown }, string>(table).get(id);
        return row && typeof row.name === 'string' ? row.name : null;
      } catch {
        return null;
      }
    };
    if (conflict.table === 'inbox_items' && typeof conflict.pk === 'string') {
      // An Inbox note has no name: its first words, never its ULID (SPEC §4).
      try {
        const row = await db.table<{ raw_text?: unknown }, string>('inbox_items').get(conflict.pk);
        const text = typeof row?.raw_text === 'string' ? row.raw_text.replace(/\s+/gu, ' ') : '';
        const words = text.trim();
        if (words !== '') {
          return `the Inbox note “${clipText(words, 40)}”`;
        }
      } catch {
        // fall through to the generic label
      }
      return 'an Inbox note';
    }
    if (conflict.table === 'technique_concepts' && Array.isArray(conflict.pk)) {
      // A concept tag: the concept on the card, by their names.
      const [techniqueId, conceptId] = conflict.pk;
      const card = typeof techniqueId === 'string' ? await nameOf('techniques', techniqueId) : null;
      const concept = typeof conceptId === 'string' ? await nameOf('concepts', conceptId) : null;
      if (card !== null && concept !== null) return `the concept “${concept}” on “${card}”`;
      return 'a concept tag';
    }
    const named =
      conflict.table === 'positions' ||
      conflict.table === 'techniques' ||
      conflict.table === 'concepts';
    if (named && typeof conflict.pk === 'string') {
      const name = await nameOf(conflict.table, conflict.pk);
      if (name !== null) return name;
    }
    return typeof conflict.pk === 'string' ? conflict.pk : conflict.pk.join(' + ');
  }

  async function announce(plan: ResponsePlan): Promise<void> {
    if (plan.deadLetters.length > 0) {
      emitToast(`${plan.deadLetters.length} change(s) could not sync`, 'error');
    }
    for (const conflict of plan.conflicts) {
      // Layout coordinates and weekly theme picks are pure LWW state — the
      // last drag / pick wins is the intended behaviour, not news (SPEC §4
      // step 5; the worker already reports no conflict for these tables).
      if (NO_REVISION_TABLES.has(conflict.table)) continue;
      const label = await conflictLabel(conflict);
      // Data-overwrite news, not a notice — surfaced with error severity.
      emitToast(`an edit to ${label} was overwritten (kept on server history)`, 'error');
    }
  }

  /** The injected preflight, never fatal: a failure is warned and retried next round. */
  async function runPreflight(): Promise<void> {
    if (deps.preflight === undefined) return;
    try {
      await deps.preflight();
    } catch (error) {
      console.warn('sync preflight failed', error);
    }
  }

  /**
   * The one-time catch-up per late table (SPEC §4, §14) — `graph_layout`
   * (Phase 5), `weekly_themes` (the weekly theme), `offmat_entries` (Off the
   * mat), `rule_review_log` (Rules) and `media` (videos, 2026-08-24; max
   * review run 1), `CATCH_UP_TABLES`. A
   * client older than the table drops its pulled rows (not in its
   * SYNC_TABLE_NAMES, and zod strips the key) yet saves the response cursor,
   * which the worker computes over them too. The PWA updates in prompt mode,
   * so an old bundle can keep syncing for days, and nothing below the cursor
   * is pulled again. Once per device and table, after a round: the tables
   * still owed share ONE full-dump fetch, and in one transaction each gets
   * its rows put (echo-skip applied, cursor untouched) and its own flag. It
   * runs AFTER the round's push, so the D13 backfill of this round is acked
   * by then and the dump holds the server's LWW winner for those positions
   * too. A round that started at cursor 0 pulled every row itself: only the
   * flags are set. Never fatal: a failure is warned and retried on the next
   * round.
   */
  async function catchUpLateTables(roundCursor: number): Promise<void> {
    try {
      const owed: (typeof CATCH_UP_TABLES)[number][] = [];
      for (const entry of CATCH_UP_TABLES) {
        if (!(await db.syncMeta.get(entry.key))) owed.push(entry);
      }
      if (owed.length === 0) return;
      const dump = roundCursor === 0 ? null : await waitOutLease(() => deps.fetchBootstrap());
      const mirrors = owed.map((entry) => mirrorTable(db, entry.table));
      await db.transaction('rw', [...mirrors, db.outbox, db.syncMeta], async () => {
        let pendingKeys: Set<string> | null = null;
        for (const { table, key } of owed) {
          if (await db.syncMeta.get(key)) continue;
          const rows = (dump?.changes[table] ?? []) as AnySyncRow[];
          if (rows.length > 0) {
            if (pendingKeys === null) {
              const pending = await db.outbox.toArray();
              pendingKeys = new Set(pending.map((e) => pendingKey(e.table, e.pk)));
            }
            const keys = pendingKeys;
            const applicable = await newerThanMirror(
              table,
              rows.filter((row) => shouldApplyPulledRow(table, rowPk(table, row), keys)),
            );
            if (applicable.length > 0) await mirrorTable(db, table).bulkPut(applicable);
          }
          await db.syncMeta.put({ key, value: deps.nowIso() });
        }
      });
    } catch (error) {
      console.warn('sync catch-up failed', error);
    }
  }

  /**
   * One push+pull round trip over the oldest SYNC_PUSH_MAX_OPS ops. The
   * Worker answers the prefix that fits its D1 query budget and leaves the
   * rest unanswered, still queued (§4 step 2). Returns whether the round moved
   * the outbox on (an op acked, dead-lettered or dropped as invalid) and
   * whether ops it read are still queued. Throws on failure.
   */
  async function runOnce(): Promise<{ progressed: boolean; more: boolean }> {
    await assertCurrentBundle();
    await runPreflight();
    publish({ state: 'syncing' });
    const queued = pushOrder(await db.outbox.orderBy('opId').toArray());
    const entries = queued.slice(0, SYNC_PUSH_MAX_OPS);
    const { mutations, sentOpIds } = await collectMutations(entries);
    const cursor = await getCursor();
    const response = await waitOutLease(() => deps.pushSync({ cursor, mutations }));
    const plan = planSyncResponse(response, sentOpIds, cursor);
    await applyResponse(response, plan);
    await announce(plan);
    await catchUpLateTables(cursor);
    await refreshCounts();
    const handled =
      entries.length - sentOpIds.length + plan.ackOpIds.length + plan.deadLetters.length;
    return { progressed: handled > 0, more: handled > 0 && queued.length > handled };
  }

  function onFailure(error: unknown): void {
    if (error instanceof OutdatedBundleError && !outdatedSaid) {
      outdatedSaid = true;
      emitToast('This window runs an older version of MatMind: reload it to sync.', 'error');
    }
    failures += 1;
    const offline = !deps.isOnline() || isNetworkError(error);
    publish({ state: offline ? 'offline' : 'error' });
    if (backoffTimer !== null) clearTimeout(backoffTimer);
    backoffTimer = setTimeout(
      () => {
        backoffTimer = null;
        triggerSync();
      },
      computeBackoffMs(failures, deps.backoffBaseMs ?? BACKOFF_BASE_MS),
    );
  }

  function onSuccess(): void {
    failures = 0;
    if (backoffTimer !== null) {
      clearTimeout(backoffTimer);
      backoffTimer = null;
    }
    publish({ state: 'idle' });
  }

  async function syncNow(): Promise<void> {
    if (running) {
      dirty = true;
      return running;
    }
    running = (async () => {
      try {
        // A long outbox goes up in rounds (§4 step 2): keep going while each
        // round moves it on and ops are left.
        let more = false;
        do {
          dirty = false;
          ({ more } = await runOnce());
        } while (dirty || more);
        onSuccess();
      } catch (error) {
        onFailure(error);
      } finally {
        running = null;
      }
    })();
    return running;
  }

  function triggerSync(): void {
    void syncNow();
  }

  /** §4 bootstrap: drain outbox FIRST, then clear + apply the full dump. */
  async function bootstrap(): Promise<void> {
    while (running) await running;
    const task = (async () => {
      await assertCurrentBundle();
      // Before the drain: a never-pushed hand drag is queued (and so pushed
      // first) before the mirror clear below can wipe it (D13).
      await runPreflight();
      publish({ state: 'syncing' });
      // The drain goes in rounds too (§4 step 2). Each round must move the
      // outbox on; the queue gets a round per op, and ops queued meanwhile
      // 20 more.
      let rounds = (await db.outbox.count()) + 20;
      while ((await db.outbox.count()) > 0) {
        if (rounds-- <= 0 || !(await runOnce()).progressed) {
          throw new Error('bootstrap: outbox failed to drain');
        }
      }
      const dump = await waitOutLease(() => deps.fetchBootstrap());
      await db.transaction('rw', allTables(), async () => {
        // Preserve anything still pending (mutation raced in): local wins.
        const pending = await db.outbox.toArray();
        for (const table of SYNC_TABLE_NAMES) {
          const mirror = mirrorTable(db, table);
          await mirror.clear();
          const rows = (dump.changes[table] ?? []) as AnySyncRow[];
          if (rows.length > 0) await mirror.bulkPut(rows);
        }
        for (const entry of pending) {
          await mirrorTable(db, entry.table).put(entry.row as AnySyncRow);
        }
        // A review that raced in is not in the dump's srs_state row: refold
        // its technique from the local review_log (unpushed state wins, §4).
        const raced = new Set<string>();
        for (const entry of pending) {
          if (entry.table !== 'review_log') continue;
          const techniqueId = (entry.row as { technique_id?: unknown }).technique_id;
          if (typeof techniqueId === 'string') raced.add(techniqueId);
        }
        for (const techniqueId of raced) await refoldSrs(techniqueId);
        // The mirror IS the dump now, so the cursor is the dump's — never the
        // one stored: another window that synced during the fetch moved it past
        // the dump, and its rows were just cleared above; from the dump's
        // cursor the next pull brings them back. (`max(local, dump)` hid them
        // below the cursor for good.)
        await db.syncMeta.put({ key: CURSOR_KEY, value: dump.cursor });
        await db.syncMeta.put({ key: LAST_SYNC_KEY, value: deps.nowIso() });
        // The mirror now IS the server's state: no catch-up owed for any table.
        for (const { key } of CATCH_UP_TABLES) {
          await db.syncMeta.put({ key, value: deps.nowIso() });
        }
      });
      await refreshCounts();
    })();
    running = task.then(
      () => undefined,
      () => undefined,
    );
    try {
      await task;
      onSuccess();
    } catch (error) {
      onFailure(error);
      throw error;
    } finally {
      running = null;
      if (dirty) {
        dirty = false;
        triggerSync();
      }
    }
  }

  /**
   * The sync a sign-in runs (SPEC §5 "401", owner decision 2026-10-30: "resume,
   * keep data"). A device that holds data — a cursor, a queued change or a
   * failed one — keeps its mirror, its outbox and its failed changes and just
   * resumes: a round goes out with the new token (from cursor 0 that round
   * pulls every row itself). Only an empty device (a first run, its site data
   * cleared) takes the full dump. Every sign-in used to bootstrap: the mirror
   * wiped and re-downloaded, the failed changes' local effects gone, and a
   * drain that failed threw the new session away.
   */
  async function signIn(): Promise<'resumed' | 'bootstrapped'> {
    const holdsData =
      (await getCursor()) > 0 || (await db.outbox.count()) > 0 || (await db.deadLetter.count()) > 0;
    if (holdsData) {
      // Every round while signed out failed and grew the backoff (up to
      // 5 min), and a failing round drops a trigger it got meanwhile: the new
      // session starts afresh — at once, or right after a round in flight.
      failures = 0;
      if (backoffTimer !== null) {
        clearTimeout(backoffTimer);
        backoffTimer = null;
      }
      if (running !== null) void running.then(() => triggerSync());
      else triggerSync();
      return 'resumed';
    }
    await bootstrap();
    return 'bootstrapped';
  }

  function noteLocalMutation(): void {
    // Counted outside the caller's transaction, once its writes are in. A
    // writer called inside a wider one (the Inbox apply) runs in a Dexie zone
    // whose tables leave out deadLetter: the count threw there, its catch hid
    // it, and the queued ops went uncounted ("Offline", no "· 5 queued") until
    // another write (max review run 1, engine.ts:276).
    setTimeout(() => {
      void Dexie.ignoreTransaction(() => refreshCounts());
    }, 0);
    if (debounceTimer !== null) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      debounceTimer = null;
      triggerSync();
    }, SYNC_DEBOUNCE_MS);
  }

  const onOnline = (): void => {
    triggerSync();
  };
  const onVisibility = (): void => {
    if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
      triggerSync();
    }
  };

  function start(): void {
    if (started) return;
    started = true;
    if (typeof window !== 'undefined') {
      window.addEventListener('online', onOnline);
      document.addEventListener('visibilitychange', onVisibility);
    }
    void refreshCounts();
    triggerSync(); // app-start trigger (§4)
  }

  function stop(): void {
    if (!started) return;
    started = false;
    if (typeof window !== 'undefined') {
      window.removeEventListener('online', onOnline);
      document.removeEventListener('visibilitychange', onVisibility);
    }
    if (backoffTimer !== null) clearTimeout(backoffTimer);
    if (debounceTimer !== null) clearTimeout(debounceTimer);
    backoffTimer = null;
    debounceTimer = null;
  }

  /**
   * Drops every dead-lettered change: the server rejected them, so it never
   * held them, and the mirror keeps their local effect until a re-bootstrap
   * restores the server copy — which they no longer block (Settings'
   * "Discard failed changes", owner decision 2026-10-09). Without it one
   * rejection blocked the re-bootstrap for good.
   */
  async function discardFailed(): Promise<void> {
    await db.transaction('rw', [db.deadLetter], async () => {
      await db.deadLetter.clear();
    });
    await refreshCounts();
  }

  return {
    triggerSync,
    syncNow,
    bootstrap,
    signIn,
    discardFailed,
    noteLocalMutation,
    getStatus: () => snapshot,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    start,
    stop,
  };
}

// ─── Default engine wiring ───────────────────────────────────────────────────

let defaultEngine: SyncEngine | null = null;

let preflightFn: (() => Promise<void>) | null = null;

/**
 * Composition-root hook (App.tsx registers repo.backfillGraphLayout, D13).
 * engine.ts cannot import repo.ts (repo.ts → engine.ts is the existing edge),
 * so the default engine reads whatever is registered here, like the toast.
 */
export function registerSyncPreflight(fn: (() => Promise<void>) | null): void {
  preflightFn = fn;
}

export function getSyncEngine(): SyncEngine {
  defaultEngine ??= createSyncEngine({
    db: getDb(),
    pushSync: apiSync,
    fetchBootstrap: apiBootstrap,
    fold: foldSrs,
    nowIso: () => new Date().toISOString(),
    isOnline: () => (typeof navigator === 'undefined' ? true : navigator.onLine),
    preflight: () => preflightFn?.() ?? Promise.resolve(),
    isOutdated: () => bundleOutdated,
  });
  return defaultEngine;
}

/** Set once the new service worker took this page over (a newer bundle runs elsewhere). */
let bundleOutdated = false;

/**
 * This page runs an older bundle than another window, which has taken over
 * (pwa/updateFlow.ts, the new worker's `onNeedReload` in a window that did
 * not ask): the engine stops syncing here until a reload (SPEC §4).
 */
export function markBundleOutdated(): void {
  bundleOutdated = true;
}

/** Test seam. */
export function setSyncEngineForTesting(engine: SyncEngine | null): void {
  defaultEngine = engine;
}

/** Register window triggers + kick the app-start sync. Call once from App. */
export function startSyncEngine(): void {
  getSyncEngine().start();
}

export function triggerSync(): void {
  getSyncEngine().triggerSync();
}

/** Drains the outbox FIRST (push or dead-letter), then applies a full dump. */
export function bootstrap(): Promise<void> {
  return getSyncEngine().bootstrap();
}

/** A sign-in's sync: resume a device that has synced before, else the full dump. */
export function signInSync(): Promise<'resumed' | 'bootstrapped'> {
  return getSyncEngine().signIn();
}

/** Drops the changes the server rejected (Settings' "Discard failed changes"). */
export function discardFailedChanges(): Promise<void> {
  return getSyncEngine().discardFailed();
}

/** repo.ts calls this after every local write (3s debounced trigger, §4). */
export function notifyLocalMutation(): void {
  getSyncEngine().noteLocalMutation();
}

/** {state, pending, deadLettered} — reactive via useSyncExternalStore. */
export function useSyncStatus(): SyncStatus {
  const engine = getSyncEngine();
  return useSyncExternalStore(engine.subscribe, engine.getStatus, engine.getStatus);
}
