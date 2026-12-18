/**
 * The sync push against a real D1 (wrangler getPlatformProxy — every
 * migration applied to a throwaway database) at D1's limits (SPEC §4).
 *
 * 1. A value past D1's 2,000,000-byte string/row limit is a deterministic
 *    failure: THAT op is rejected (dead-lettered on the device) and the
 *    request still answers, so the ops behind it apply and the queue drains.
 *    It used to be rethrown as a 500 on every retry (max review run 1,
 *    worker/db.ts:547).
 * 2. D1 allows 50 queries per Worker invocation on Workers Free (a batch
 *    counts once). One push answers the prefix of its ops that fits under
 *    that cap; the rest get no result and stay queued for the next round.
 *    The whole outbox used to go up in one request, past the cap from about
 *    six graded cards (max review run 1, app/sync/engine.ts:529).
 * 3. The engine pushes a long outbox in rounds of SYNC_PUSH_MAX_OPS: one sync
 *    drains it while each round moves it on, and so does bootstrap's drain
 *    (which used to give up after 20 rounds).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CATCH_UP_TABLES, pkToKey, type OutboxRecord } from '../src/app/db/dexie';
import { createSyncEngine } from '../src/app/sync/engine';
import { foldSrs } from '../src/shared/sm2';
import type { SyncMutation, SyncRequest, SyncResponse } from '../src/shared/types';
import {
  acquireSyncLease,
  applyMutations,
  releaseSyncLease,
  SYNC_LEASE_KEY,
  SyncLeaseLostError,
} from '../src/worker/db';
import { countingD1 } from './helpers/countingD1';
import { startLocalD1, type LocalD1 } from './helpers/localD1';
import { memorySyncDb } from './helpers/memorySyncDb';

const T1 = '2026-10-30T08:00:00.000Z';

let server: LocalD1 | null = null;

beforeAll(async () => {
  server = await startLocalD1('sync-limits');
}, 60_000);

afterAll(async () => {
  await server?.dispose();
});

function db(): D1Database {
  if (server === null) throw new Error('no D1');
  return server.db;
}

function inboxOp(opId: string, id: string, rawText: string): SyncMutation {
  return {
    opId,
    table: 'inbox_items',
    pk: id,
    baseUpdatedAt: null,
    row: {
      id,
      raw_text: rawText,
      source: 'import',
      status: 'pending',
      proposal_json: null,
      created_at: T1,
      updated_at: T1,
      deleted_at: null,
    },
  };
}

describe("a value past D1's 2 MB limit", () => {
  it('rejects that op only: the request answers and the ops behind it apply', async () => {
    const oversized = inboxOp('01OP0000000000000000000001', 'inbox_big', 'x'.repeat(2_000_001));
    const next = inboxOp('01OP0000000000000000000002', 'inbox_next', 'Knee cut from half guard');
    const response = await applyMutations(db(), 0, [oversized, next], T1);
    expect(response.results).toHaveLength(2);
    expect(response.results[0]).toMatchObject({ opId: oversized.opId, status: 'rejected' });
    expect(response.results[0]?.reason).toBe("row: over D1's 2,000,000-byte row limit as stored");
    expect(response.results[1]).toEqual({ opId: next.opId, status: 'applied' });
    const stored = await db()
      .prepare('SELECT id FROM inbox_items ORDER BY id')
      .all<{ id: string }>();
    expect(stored.results.map((row) => row.id)).toEqual(['inbox_next']);
    // Rejected before its marker: a replay re-rejects instead of acking it.
    const replay = await applyMutations(db(), response.cursor, [oversized], T1);
    expect(replay.results[0]).toMatchObject({ opId: oversized.opId, status: 'rejected' });
  }, 30_000);

  it('a row must stay archivable: its revision copy (its JSON) fits too, or it is refused', async () => {
    // 1,100,000 newlines are 1.1 MB as stored but 2.2 MB of JSON ("\\n"): a
    // conflict would archive that JSON to revisions and fail there on every
    // retry, dead-lettering the other device's later edit of the row.
    const lines = inboxOp('01OP0000000000000000000009', 'inbox_lines', '\n'.repeat(1_100_000));
    const refused = await applyMutations(db(), 0, [lines], T1);
    expect(refused.results[0]).toMatchObject({ opId: lines.opId, status: 'rejected' });
    expect(refused.results[0]?.reason).toBe(
      "row: its revision copy (its JSON) would pass D1's 2,000,000-byte row limit",
    );
    // A plain 1.9 MB note fits as stored and as its revision copy.
    const plain = inboxOp('01OP0000000000000000000010', 'inbox_plain', 'x'.repeat(1_900_000));
    const applied = await applyMutations(db(), 0, [plain], T1);
    expect(applied.results).toEqual([{ opId: plain.opId, status: 'applied' }]);
  }, 30_000);

  it('a table that keeps no revisions is not held to the copy: a long recall answer applies', async () => {
    // review_log is append-only (no conflict, no revision copy): 1.1 MB of
    // newlines fits as stored, whatever its JSON.
    const id = '01RV0000000000000000000099';
    const answer: SyncMutation = {
      opId: '01OP0000000000000000000011',
      table: 'review_log',
      pk: id,
      baseUpdatedAt: null,
      row: {
        id,
        technique_id: 'knee_cut',
        quality: 4,
        advances: 1,
        recalled_text: '\n'.repeat(1_100_000),
        ai_suggested_quality: null,
        reviewed_at: T1,
      },
    };
    const response = await applyMutations(db(), 0, [answer], T1);
    expect(response.results).toEqual([{ opId: answer.opId, status: 'applied' }]);
  }, 30_000);

  it('a NO_REVISION table is not held to the copy either: a layout row of escapes applies', async () => {
    // graph_layout drops its LWW losers, archives nothing: 1.1 MB of quotes
    // in its id fits as stored, whatever its 2.2 MB of JSON.
    const id = '"'.repeat(1_100_000);
    const layout: SyncMutation = {
      opId: '01OP0000000000000000000012',
      table: 'graph_layout',
      pk: id,
      baseUpdatedAt: null,
      row: { position_id: id, x: 0, y: 0, source: 'user', updated_at: T1 },
    };
    const response = await applyMutations(db(), 0, [layout], T1);
    expect(response.results).toEqual([{ opId: layout.opId, status: 'applied' }]);
  }, 30_000);

  it("D1's own 'string or blob too big' is deterministic too: a rejection, not a 500", async () => {
    // What D1 answers past its limit for a write the size check let through
    // (e.g. the revision copy of a row stored before rows were measured). The
    // local D1 enforces no limit, so the op's write batch fails as D1 would.
    let batches = 0;
    const tooBig = {
      prepare: (query: string) => db().prepare(query),
      batch: (statements: D1PreparedStatement[]) => {
        batches += 1;
        if (batches === 1) throw new Error('D1_ERROR: string or blob too big: SQLITE_TOOBIG');
        return db().batch(statements);
      },
    } as unknown as D1Database;
    const op = inboxOp('01OP0000000000000000000003', 'inbox_near', 'Underhook first');
    const response = await applyMutations(tooBig, 0, [op], T1);
    expect(response.results).toEqual([
      {
        opId: op.opId,
        status: 'rejected',
        reason: 'D1_ERROR: string or blob too big: SQLITE_TOOBIG',
      },
    ]);
  }, 30_000);
});

// ─── 2. The per-invocation query cap ─────────────────────────────────────────

/** applyMutations' share of the 50: the route spends up to 8 (the session
 * lookup and its hourly touch, the lease claim with its retries, the lease
 * release). */
const APPLY_QUERY_LIMIT = 42;

let opSeq = 100;
const nextOpId = (): string => `01OP${String((opSeq += 1)).padStart(22, '0')}`;

function positionOp(id: string): SyncMutation {
  return {
    opId: nextOpId(),
    table: 'positions',
    pk: id,
    baseUpdatedAt: null,
    row: {
      id,
      name: id,
      kind: 'position',
      type: null,
      notes_md: '',
      sort_order: 0,
      created_at: T1,
      updated_at: T1,
      deleted_at: null,
    },
  };
}

function techniqueOp(id: string, positionId: string): SyncMutation {
  return {
    opId: nextOpId(),
    table: 'techniques',
    pk: id,
    baseUpdatedAt: null,
    row: {
      id,
      position_id: positionId,
      name: id,
      type: null,
      leads_to: null,
      trigger: null,
      priority: null,
      cue: null,
      gi_only: 0,
      in_gameplan: 0,
      notes_md: '- Step one',
      sort_order: 0,
      created_at: T1,
      updated_at: T1,
      deleted_at: null,
    },
  };
}

function reviewOp(techniqueId: string): SyncMutation {
  const id = nextOpId().replace('01OP', '01RV');
  return {
    opId: nextOpId(),
    table: 'review_log',
    pk: id,
    baseUpdatedAt: null,
    row: {
      id,
      technique_id: techniqueId,
      quality: 4,
      advances: 1,
      recalled_text: null,
      ai_suggested_quality: null,
      reviewed_at: T1,
    },
  };
}

/**
 * Pushes `ops` the way a device does — the next round sends what got no
 * result — and returns each request's query count and answered count.
 */
async function drain(
  ops: SyncMutation[],
): Promise<{ queries: number[]; answered: number[]; responses: SyncResponse[] }> {
  const counter = countingD1(db());
  let pending = ops;
  let cursor = 0;
  const queries: number[] = [];
  const answered: number[] = [];
  const responses: SyncResponse[] = [];
  while (pending.length > 0) {
    const response = await applyMutations(counter.db, cursor, pending, T1);
    queries.push(counter.take());
    answered.push(response.results.length);
    responses.push(response);
    // A prefix of the push is answered, in order; nothing is answered twice.
    expect(response.results.map((r) => r.opId)).toEqual(
      pending.slice(0, response.results.length).map((op) => op.opId),
    );
    expect(response.results.length, 'every round answers at least one op').toBeGreaterThan(0);
    pending = pending.slice(response.results.length);
    cursor = response.cursor;
    if (responses.length > ops.length) throw new Error('the push never drains');
  }
  return { queries, answered, responses };
}

describe("one push stays under D1's 50 queries per invocation (Workers Free)", () => {
  it('30 edits go up in several requests, each under the cap, and all apply', async () => {
    const ops = Array.from({ length: 30 }, (_, i) => positionOp(`budget_pos_${i}`));
    const { queries, answered, responses } = await drain(ops);
    expect(Math.max(...queries)).toBeLessThanOrEqual(APPLY_QUERY_LIMIT);
    expect(answered.length).toBeGreaterThan(1);
    expect(responses.flatMap((r) => r.results).every((r) => r.status === 'applied')).toBe(true);
    const stored = await db()
      .prepare("SELECT COUNT(*) AS n FROM positions WHERE id LIKE 'budget_pos_%'")
      .first<{ n: number }>();
    expect(stored?.n).toBe(30);
  }, 60_000);

  it('the worst case — a grade of a different card each, with its srs recompute — stays under too', async () => {
    const cards = Array.from({ length: 12 }, (_, i) => `budget_card_${i}`);
    await drain([positionOp('budget_home'), ...cards.map((id) => techniqueOp(id, 'budget_home'))]);
    const { queries, answered, responses } = await drain(cards.map((id) => reviewOp(id)));
    expect(Math.max(...queries)).toBeLessThanOrEqual(APPLY_QUERY_LIMIT);
    expect(answered.reduce((sum, n) => sum + n, 0)).toBe(12);
    // Every graded card's srs_state came back recomputed, in some round.
    const recomputed = new Set(
      responses.flatMap((r) => (r.changes.srs_state ?? []).map((row) => row.technique_id)),
    );
    for (const id of cards) expect(recomputed.has(id), id).toBe(true);
  }, 60_000);

  it('a push that fits is answered whole, in one request', async () => {
    const { answered } = await drain([positionOp('budget_small_1'), positionOp('budget_small_2')]);
    expect(answered).toEqual([2]);
  }, 30_000);
});

// ─── 3. The engine pushes a long outbox in rounds ────────────────────────────

type Device = ReturnType<typeof memorySyncDb>;

/** One of the device's tables (a mirror, `outbox`, `syncMeta`). */
function tableOf(device: Device, name: string) {
  const table = device.tables[name];
  if (table === undefined) throw new Error(`no ${name} table`);
  return table;
}

/** A device with `ops` queued (its mirrors empty, no catch-up owed). */
async function deviceWith(ops: SyncMutation[]): Promise<Device> {
  const device = memorySyncDb();
  for (const { key } of CATCH_UP_TABLES) await tableOf(device, 'syncMeta').put({ key, value: T1 });
  for (const op of ops) {
    const record: OutboxRecord = {
      opId: op.opId,
      table: op.table,
      pk: op.pk,
      row: op.row,
      baseUpdatedAt: op.baseUpdatedAt,
      queuedAt: T1,
      pkKey: pkToKey(op.pk),
    };
    await tableOf(device, 'outbox').put(record as unknown as Record<string, unknown>);
  }
  return device;
}

function engineOver(device: Device, push: (request: SyncRequest) => Promise<SyncResponse>) {
  return createSyncEngine({
    db: device.db,
    pushSync: push,
    fetchBootstrap: () => Promise.resolve({ cursor: 0, changes: {} }),
    fold: foldSrs,
    nowIso: () => T1,
    isOnline: () => true,
  });
}

/** A server that answers one op per push, whatever it is sent. */
const oneAtATime = (request: SyncRequest): Promise<SyncResponse> =>
  Promise.resolve({
    results: request.mutations.slice(0, 1).map((m) => ({ opId: m.opId, status: 'applied' })),
    changes: {},
    conflicts: [],
    cursor: request.cursor,
  });

describe('the engine pushes a long outbox in rounds', () => {
  it('one sync drains 30 queued edits through the real Worker, every request under the cap', async () => {
    const device = await deviceWith(
      Array.from({ length: 30 }, (_, i) => positionOp(`engine_pos_${i}`)),
    );
    const counter = countingD1(db());
    const queries: number[] = [];
    const sizes: number[] = [];
    const engine = engineOver(device, async (request) => {
      sizes.push(request.mutations.length);
      const response = await applyMutations(counter.db, request.cursor, request.mutations, T1);
      queries.push(counter.take());
      return response;
    });
    await engine.syncNow();
    expect(tableOf(device, 'outbox').rows.size).toBe(0);
    expect(engine.getStatus().state).toBe('idle');
    expect(Math.max(...queries)).toBeLessThanOrEqual(APPLY_QUERY_LIMIT);
    expect(Math.max(...sizes)).toBeLessThanOrEqual(20);
    const pulled = [...tableOf(device, 'positions').rows.values()].filter((row) =>
      String(row.id).startsWith('engine_pos_'),
    );
    expect(pulled).toHaveLength(30);
  }, 60_000);

  it('one sync keeps going while each round moves the outbox on', async () => {
    const device = await deviceWith(
      Array.from({ length: 25 }, (_, i) => positionOp(`round_pos_${i}`)),
    );
    let pushes = 0;
    const engine = engineOver(device, (request) => {
      pushes += 1;
      return oneAtATime(request);
    });
    await engine.syncNow();
    expect(tableOf(device, 'outbox').rows.size).toBe(0);
    expect(pushes).toBe(25);
  });

  it("bootstrap's drain takes as many rounds as it needs, not 20 at most", async () => {
    const device = await deviceWith(
      Array.from({ length: 25 }, (_, i) => positionOp(`drain_pos_${i}`)),
    );
    const engine = engineOver(device, oneAtATime);
    await engine.bootstrap();
    expect(tableOf(device, 'outbox').rows.size).toBe(0);
  });

  it('a round that answers nothing ends the sync (no hot loop) and fails the drain', async () => {
    const device = await deviceWith([positionOp('stuck_pos_1'), positionOp('stuck_pos_2')]);
    let pushes = 0;
    const silent = (request: SyncRequest): Promise<SyncResponse> => {
      pushes += 1;
      return Promise.resolve({ results: [], changes: {}, conflicts: [], cursor: request.cursor });
    };
    const engine = engineOver(device, silent);
    await engine.syncNow();
    expect(pushes).toBe(1);
    expect(tableOf(device, 'outbox').rows.size).toBe(2);
    await expect(engine.bootstrap()).rejects.toThrow('bootstrap: outbox failed to drain');
  });
});

describe('a slow request keeps its sync lease, or stops (db.ts:292)', () => {
  async function leaseValue(): Promise<string | undefined> {
    const row = await db()
      .prepare('SELECT value FROM meta WHERE key = ?')
      .bind(SYNC_LEASE_KEY)
      .first<{ value: string }>();
    return row?.value;
  }

  it('past a third of its time, the request renews the lease it holds and goes on', async () => {
    const lease = await acquireSyncLease(db(), 30_000);
    if (lease === null) throw new Error('no lease');
    const claimed = lease.token;
    // 15 s later (a degraded D1): over a third of the 30 s.
    const response = await applyMutations(
      db(),
      0,
      [inboxOp('01HZZ0000000000000000LEASE1', 'lease-note-1', 'a note')],
      T1,
      lease,
      () => lease.at + 15_000,
    );
    expect(response.results.map((r) => r.status)).toEqual(['applied']);
    expect(lease.token).not.toBe(claimed);
    expect(await leaseValue()).toBe(lease.token);
    await releaseSyncLease(db(), lease);
    expect(await leaseValue()).toBe('0');
  });

  it('a lease that ran out and was claimed by another request: nothing more is committed', async () => {
    const lease = await acquireSyncLease(db(), 30_000);
    if (lease === null) throw new Error('no lease');
    // Another device's request claimed the expired lease meanwhile.
    await db()
      .prepare('UPDATE meta SET value = ? WHERE key = ?')
      .bind(`${Date.now() + 30_000}:another-request`, SYNC_LEASE_KEY)
      .run();
    await expect(
      applyMutations(
        db(),
        0,
        [inboxOp('01HZZ0000000000000000LEASE2', 'lease-note-2', 'a note')],
        T1,
        lease,
        () => lease.at + 31_000,
      ),
    ).rejects.toBeInstanceOf(SyncLeaseLostError);
    const written = await db()
      .prepare('SELECT COUNT(*) AS n FROM inbox_items WHERE id = ?')
      .bind('lease-note-2')
      .first<{ n: number }>();
    expect(written?.n).toBe(0);
    // Releasing it frees nothing: the lease is the other request's.
    await releaseSyncLease(db(), lease);
    expect((await leaseValue())?.endsWith(':another-request')).toBe(true);
    await db().prepare("UPDATE meta SET value = '0' WHERE key = ?").bind(SYNC_LEASE_KEY).run();
  });
});

describe('the SRS recompute keeps the lease too (B4 review round 1, db.ts:912)', () => {
  it('a lease lost before step 7: the grade’s srs_state is not committed with its seqs', async () => {
    await applyMutations(
      db(),
      0,
      [positionOp('lease_srs_pos'), techniqueOp('lease_srs_card', 'lease_srs_pos')],
      T1,
    );
    const before = await db()
      .prepare('SELECT repetitions, updated_seq FROM srs_state WHERE technique_id = ?')
      .bind('lease_srs_card')
      .first<{ repetitions: number; updated_seq: number }>();
    const lease = await acquireSyncLease(db(), 30_000);
    if (lease === null) throw new Error('no lease');
    // Another device's request holds it by the time step 7 runs.
    await db()
      .prepare('UPDATE meta SET value = ? WHERE key = ?')
      .bind(`${Date.now() + 30_000}:another-request`, SYNC_LEASE_KEY)
      .run();
    // The op loop's check sees a fresh lease; step 7 runs 31 s later.
    let reads = 0;
    const clock = (): number => (reads++ === 0 ? lease.at : lease.at + 31_000);
    await expect(
      applyMutations(db(), 0, [reviewOp('lease_srs_card')], T1, lease, clock),
    ).rejects.toBeInstanceOf(SyncLeaseLostError);
    const after = await db()
      .prepare('SELECT repetitions, updated_seq FROM srs_state WHERE technique_id = ?')
      .bind('lease_srs_card')
      .first<{ repetitions: number; updated_seq: number }>();
    expect(after).toEqual(before);
    await db().prepare("UPDATE meta SET value = '0' WHERE key = ?").bind(SYNC_LEASE_KEY).run();
  });

  it('a lease still held is renewed before the recompute, which commits', async () => {
    await applyMutations(
      db(),
      0,
      [positionOp('lease_srs_pos2'), techniqueOp('lease_srs_card2', 'lease_srs_pos2')],
      T1,
    );
    const lease = await acquireSyncLease(db(), 30_000);
    if (lease === null) throw new Error('no lease');
    const claimed = lease.token;
    let reads = 0;
    const clock = (): number => (reads++ === 0 ? lease.at : lease.at + 15_000);
    const response = await applyMutations(db(), 0, [reviewOp('lease_srs_card2')], T1, lease, clock);
    expect(response.results.map((r) => r.status)).toEqual(['applied']);
    expect(lease.token).not.toBe(claimed);
    const after = await db()
      .prepare('SELECT repetitions FROM srs_state WHERE technique_id = ?')
      .bind('lease_srs_card2')
      .first<{ repetitions: number }>();
    expect(after?.repetitions).toBe(1);
    await releaseSyncLease(db(), lease);
  });
});

describe('a push that fills the budget still keeps its lease for step 7 (B4 review round 2, db.ts:934)', () => {
  it('7 graded cards and an edit (38 queries): the due renewal uses a spare query; every grade folds', async () => {
    const cards = Array.from({ length: 7 }, (_, i) => `budget_card_${i}`);
    await applyMutations(
      db(),
      0,
      [positionOp('budget_pos'), ...cards.map((id) => techniqueOp(id, 'budget_pos'))],
      T1,
    );
    const lease = await acquireSyncLease(db(), 30_000);
    if (lease === null) throw new Error('no lease');
    const claimed = lease.token;
    const ops = [
      ...cards.map((id) => reviewOp(id)),
      inboxOp('01HZZ0000000000000BUDGET01', 'budget-note', 'a note'),
    ];
    // A slow D1: the op loop reads a fresh lease, step 7 runs 15 s in.
    let reads = 0;
    const clock = (): number => (reads++ < ops.length ? lease.at : lease.at + 15_000);
    const counter = countingD1(db());
    const response = await applyMutations(counter.db, 0, ops, T1, lease, clock);
    // Within the per-invocation cap with the route's own queries (the spares are its 2).
    expect(counter.take()).toBeLessThanOrEqual(APPLY_QUERY_LIMIT);
    expect(response.results.map((r) => r.status)).toEqual(ops.map(() => 'applied'));
    expect(lease.token).not.toBe(claimed);
    const folded = await db()
      .prepare(
        `SELECT COUNT(*) AS n FROM srs_state WHERE technique_id IN (${cards.map(() => '?').join(', ')}) AND repetitions = 1`,
      )
      .bind(...cards)
      .first<{ n: number }>();
    expect(folded?.n).toBe(7);
    await releaseSyncLease(db(), lease);
  });
});

describe('step 7 with no query left and the lease nearly out: it stops (B4 review round 3)', () => {
  it('spares spent, under 5 s of lease left: SyncLeaseLostError, the recomputes so far committed', async () => {
    const cards = Array.from({ length: 7 }, (_, i) => `margin_card_${i}`);
    await applyMutations(
      db(),
      0,
      [positionOp('margin_pos'), ...cards.map((id) => techniqueOp(id, 'margin_pos'))],
      T1,
    );
    const lease = await acquireSyncLease(db(), 30_000);
    if (lease === null) throw new Error('no lease');
    const ops = [
      ...cards.map((id) => reviewOp(id)),
      inboxOp('01HZZ0000000000000MARGIN01', 'margin-note', 'a note'),
    ];
    // A very slow D1: past the op loop, every clock read is 11 s later.
    const start = lease.at;
    let reads = 0;
    const clock = (): number => {
      reads += 1;
      return reads <= ops.length ? start : start + 11_000 * (reads - ops.length);
    };
    await expect(applyMutations(db(), 0, ops, T1, lease, clock)).rejects.toBeInstanceOf(
      SyncLeaseLostError,
    );
    // Two renewals on the spares, one recompute on the margin, then the stop.
    const folded = await db()
      .prepare(
        `SELECT COUNT(*) AS n FROM srs_state WHERE technique_id IN (${cards.map(() => '?').join(', ')}) AND repetitions = 1`,
      )
      .bind(...cards)
      .first<{ n: number }>();
    expect(folded?.n).toBe(3);
    await releaseSyncLease(db(), lease);
  });
});

describe('a grade stamped by a clock far fast is clamped like updated_at (db.ts:658)', () => {
  it('reviewed_at past now + 5 min is stored at the server now; a near one as sent', async () => {
    const now = '2026-10-31T10:00:00.000Z';
    const review = (id: string, reviewedAt: string): SyncMutation => ({
      opId: `01HZZ000000000000000REV${id}`,
      table: 'review_log',
      pk: `clamp-review-${id}`,
      baseUpdatedAt: null,
      row: {
        id: `clamp-review-${id}`,
        technique_id: 'clamp-card',
        quality: 4,
        advances: 1,
        recalled_text: null,
        ai_suggested_quality: null,
        reviewed_at: reviewedAt,
      },
    });
    const response = await applyMutations(
      db(),
      0,
      [review('A', '2026-11-01T10:00:00.000Z'), review('B', '2026-10-31T10:04:00.000Z')],
      now,
    );
    expect(response.results.map((r) => r.status)).toEqual(['applied', 'applied']);
    const stored = await db()
      .prepare("SELECT id, reviewed_at FROM review_log WHERE id LIKE 'clamp-review-%' ORDER BY id")
      .all<{ id: string; reviewed_at: string }>();
    expect(stored.results).toEqual([
      { id: 'clamp-review-A', reviewed_at: now },
      { id: 'clamp-review-B', reviewed_at: '2026-10-31T10:04:00.000Z' },
    ]);
    // The device gets its row back as stored, to refold from.
    const pulled = (response.changes.review_log ?? []).find((row) => row.id === 'clamp-review-A');
    expect(pulled?.reviewed_at).toBe(now);
  });
});
