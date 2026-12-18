/**
 * `rule_review_log` against a real D1 (wrangler getPlatformProxy, every
 * migration applied in order to a throwaway database): SPEC §3, §4.
 *
 * 1. Through the worker: migration 0010, the column map, the strict push
 *    schema, and the append-only branch — INSERT OR IGNORE, and a replayed
 *    op or a duplicate id echoes no stored row back (the LWW path would).
 * 2. On two devices: in-memory mirrors driven by the REAL sync engine and the
 *    REAL writer — the same question answered offline on the phone and on
 *    the desktop: both answers survive everywhere, and both devices fold the
 *    same schedule from them.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { CATCH_UP_TABLES, CURSOR_KEY, setDbForTesting, type MatMindDb } from '../src/app/db/dexie';
import { recordRuleAnswer } from '../src/app/db/rules';
import { createSyncEngine, setSyncEngineForTesting, type SyncEngine } from '../src/app/sync/engine';
import { SYNC_TABLE_NAMES } from '../src/shared/constants';
import { answersByItem, itemProgress, type RuleAnswer } from '../src/shared/rules/progress';
import { foldSrs } from '../src/shared/sm2';
import type { MutationRow, SyncMutation } from '../src/shared/types';
import { applyMutations, pullChanges } from '../src/worker/db';
import { startLocalD1, type LocalD1 } from './helpers/localD1';
import { memorySyncDb, type MemorySyncTable } from './helpers/memorySyncDb';

const Q = 'ibjjf.legal.heel_hook.c4';
const T9 = '2026-10-27T09:00:00.000Z';

let server: LocalD1 | null = null;
let serverNow = '2026-10-27T21:00:00.000Z';

beforeAll(async () => {
  server = await startLocalD1('rule-review-log');
}, 60_000);

afterAll(async () => {
  await server?.dispose();
});

function db(): D1Database {
  if (server === null) throw new Error('no D1');
  return server.db;
}

function answer(
  opId: string,
  id: string,
  patch: Partial<MutationRow<'rule_review_log'>> = {},
  pk: string = id,
): SyncMutation {
  return {
    opId,
    table: 'rule_review_log',
    pk,
    row: {
      id,
      item_id: Q,
      item_rev: 1,
      quality: 4,
      advances: 1,
      answer: 'dq',
      reviewed_at: T9,
      ...patch,
    },
    baseUpdatedAt: null,
  };
}

async function count(): Promise<number> {
  const row = await db()
    .prepare('SELECT COUNT(*) AS n FROM rule_review_log')
    .first<{ n: number }>();
  return row?.n ?? -1;
}

describe('rule_review_log through the worker (migration 0010)', () => {
  beforeEach(async () => {
    await db().prepare('DELETE FROM rule_review_log').run();
  });

  it('migration 0010 creates the table and its updated_seq index', async () => {
    const names = await db()
      .prepare(
        "SELECT name FROM sqlite_master WHERE name IN ('rule_review_log', 'idx_rule_review_log_updated_seq') ORDER BY name",
      )
      .all<{ name: string }>();
    expect(names.results.map((r) => r.name)).toEqual([
      'idx_rule_review_log_updated_seq',
      'rule_review_log',
    ]);
  });

  it('an answer is applied, stored verbatim and pulled back with its seq', async () => {
    const response = await applyMutations(
      db(),
      0,
      [answer('01JRULESOP0000000000000001', '01JRULESID0000000000000001')],
      T9,
    );
    expect(response.results).toEqual([{ opId: '01JRULESOP0000000000000001', status: 'applied' }]);
    expect(response.conflicts).toEqual([]);
    const pulled = await pullChanges(db(), 0);
    expect(pulled.rule_review_log).toHaveLength(1);
    expect(pulled.rule_review_log?.[0]).toMatchObject({
      id: '01JRULESID0000000000000001',
      item_id: Q,
      item_rev: 1,
      quality: 4,
      advances: 1,
      answer: 'dq',
      reviewed_at: T9,
    });
    expect(typeof pulled.rule_review_log?.[0]?.updated_seq).toBe('number');
  });

  it('a replayed op is acked and echoes nothing back; a duplicate id is ignored', async () => {
    const op = answer('01JRULESOP0000000000000002', '01JRULESID0000000000000002');
    const first = await applyMutations(db(), 0, [op], T9);
    const cursor = Math.max(
      0,
      ...((await pullChanges(db(), 0)).rule_review_log ?? []).map((r) => r.updated_seq ?? 0),
    );
    const replay = await applyMutations(db(), cursor, [op], T9);
    expect(replay.results).toEqual([{ opId: op.opId, status: 'applied' }]);
    expect(replay.changes.rule_review_log ?? []).toEqual([]);
    // Same row id under a new op (a re-queued answer): INSERT OR IGNORE keeps the first.
    const dup = answer('01JRULESOP0000000000000003', '01JRULESID0000000000000002', { quality: 1 });
    const again = await applyMutations(db(), cursor, [dup], T9);
    expect(again.results).toEqual([{ opId: dup.opId, status: 'applied' }]);
    expect(again.changes.rule_review_log ?? []).toEqual([]);
    expect(first.results[0]?.status).toBe('applied');
    expect(await count()).toBe(1);
    const stored = await db()
      .prepare('SELECT quality FROM rule_review_log WHERE id = ?')
      .bind('01JRULESID0000000000000002')
      .first<{ quality: number }>();
    expect(stored?.quality).toBe(4);
  });

  it('junk is rejected and nothing is written', async () => {
    const response = await applyMutations(
      db(),
      0,
      [
        answer('01JRULESOP0000000000000004', '01JRULESID0000000000000004', {
          item_id: 'Heel Hook',
        }),
        answer('01JRULESOP0000000000000005', '01JRULESID0000000000000005', { item_rev: 0 }),
        answer('01JRULESOP0000000000000006', '01JRULESID0000000000000006', { quality: 9 }),
        answer('01JRULESOP0000000000000007', '01JRULESID0000000000000007', {}, 'NOT-THE-ROW'),
      ],
      T9,
    );
    expect(response.results.map((r) => r.status)).toEqual([
      'rejected',
      'rejected',
      'rejected',
      'rejected',
    ]);
    expect(await count()).toBe(0);
  });
});

const QUIET: SyncEngine = {
  triggerSync: () => undefined,
  syncNow: () => Promise.resolve(),
  bootstrap: () => Promise.resolve(),
  signIn: () => Promise.resolve('resumed' as const),
  discardFailed: () => Promise.resolve(),
  noteLocalMutation: () => undefined,
  getStatus: () => ({ state: 'idle', pending: 0, deadLettered: 0 }),
  subscribe: () => () => undefined,
  start: () => undefined,
  stop: () => undefined,
};

interface Device {
  sync: () => Promise<void>;
  activate: () => void;
  answers: () => Promise<RuleAnswer[]>;
}

async function newDevice(): Promise<Device> {
  const { db: mirror, tables } = memorySyncDb();
  const changes = (await pullChanges(db(), 0)) as Record<
    string,
    Record<string, unknown>[] | undefined
  >;
  let cursor = 0;
  for (const name of SYNC_TABLE_NAMES) {
    const rows = changes[name] ?? [];
    if (rows.length > 0) await tables[name]?.bulkPut(rows);
    for (const row of rows) cursor = Math.max(cursor, Number(row.updated_seq ?? 0));
  }
  await tables.syncMeta?.put({ key: CURSOR_KEY, value: cursor });
  for (const { key } of CATCH_UP_TABLES) await tables.syncMeta?.put({ key, value: serverNow });
  const engine = createSyncEngine({
    db: mirror as MatMindDb,
    pushSync: (request) => applyMutations(db(), request.cursor, request.mutations, serverNow),
    fetchBootstrap: () => Promise.reject(new Error('no bootstrap in this test')),
    fold: foldSrs,
    nowIso: () => serverNow,
    isOnline: () => true,
  });
  const table = tables.rule_review_log as MemorySyncTable;
  return {
    sync: () => engine.syncNow(),
    activate: () => {
      setDbForTesting(mirror);
      setSyncEngineForTesting(QUIET);
    },
    answers: async () => (await table.toArray()) as unknown as RuleAnswer[],
  };
}

describe('Rules answers on two devices', () => {
  beforeEach(async () => {
    await db().prepare('DELETE FROM rule_review_log').run();
  });

  afterEach(() => {
    setDbForTesting(null);
    setSyncEngineForTesting(null);
  });

  it('the same question answered offline on both: both answers survive, one schedule', async () => {
    const phone = await newDevice();
    const desktop = await newDevice();

    phone.activate(); // offline at the gym
    const a = await recordRuleAnswer(
      { itemId: Q, rev: 1, quality: 4, answer: 'dq' },
      new Date('2026-10-27T18:00:00.000Z'),
    );
    desktop.activate(); // the next morning, not synced yet
    const b = await recordRuleAnswer(
      { itemId: Q, rev: 1, quality: 1, answer: 'legal' },
      new Date('2026-10-28T08:00:00.000Z'),
    );
    expect(a.advanced).toBe(true);
    expect(b.advanced).toBe(true);

    serverNow = '2026-10-28T08:00:05.000Z';
    await desktop.sync();
    serverNow = '2026-10-28T09:00:00.000Z';
    await phone.sync();
    await desktop.sync();

    const now = '2026-10-28T10:00:00.000Z';
    for (const device of [phone, desktop]) {
      const rows = await device.answers();
      expect(rows.map((r) => r.id).sort()).toEqual([a.id, b.id].sort());
      // The later wrong answer resets the streak on both: due again a day later.
      const progress = itemProgress(answersByItem(rows).get(Q), 1, now);
      expect(progress).toMatchObject({ isNew: false, repetitions: 0 });
      expect(progress.nextReview).toBe('2026-10-29T08:00:00.000Z');
    }
    expect(await count()).toBe(2);
  });
});
