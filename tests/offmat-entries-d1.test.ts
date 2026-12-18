/**
 * `offmat_entries` against a real D1 (wrangler getPlatformProxy — the engine
 * of `wrangler d1 --local`, every migration applied in order to a throwaway,
 * non-persisted database; ONE instance for both suites, to keep the full run
 * light): SPEC §3, §4.
 *
 * 1. Through the worker: migration 0009, the column map, the strict push
 *    schema with its tuple pk, and the per-input LWW of a NO_REVISION table.
 * 2. On two devices: in-memory mirrors driven by the REAL sync engine and the
 *    REAL writer, pushing through `applyMutations` — a session ticked offline
 *    at the gym and a note typed on the desktop for the same week both
 *    survive; the same input edited on both keeps the later edit on both
 *    devices; a device whose clock trails still wins with its later edit; a
 *    burst of offline taps pushes one op.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { CATCH_UP_TABLES, CURSOR_KEY, setDbForTesting, type MatMindDb } from '../src/app/db/dexie';
import { markSessionDone, setOffmatEntries } from '../src/app/db/offmat';
import { createSyncEngine, setSyncEngineForTesting, type SyncEngine } from '../src/app/sync/engine';
import { SYNC_TABLE_NAMES } from '../src/shared/constants';
import { foldSrs } from '../src/shared/sm2';
import type { OffmatEntryRow, OutboxEntry, SyncMutation } from '../src/shared/types';
import { applyMutations, pullChanges } from '../src/worker/db';
import { startLocalD1, type LocalD1 } from './helpers/localD1';
import { memorySyncDb, type MemorySyncTable } from './helpers/memorySyncDb';

const WEEK = '2026-10-26';
const T9 = '2026-10-27T09:00:00.000Z';

let server: LocalD1 | null = null;
/** The server's clock for the next push (the two-device suite). */
let serverNow = '2026-10-27T21:00:00.000Z';

beforeAll(async () => {
  server = await startLocalD1('offmat-entries');
}, 60_000);

afterAll(async () => {
  await server?.dispose();
});

function db(): D1Database {
  if (server === null) throw new Error('no D1');
  return server.db;
}

function edit(
  opId: string,
  key: string,
  value: string,
  updatedAt: string,
  options: { scope?: string; base?: string | null; pk?: [string, string] } = {},
): SyncMutation {
  const scope = options.scope ?? WEEK;
  return {
    opId,
    table: 'offmat_entries',
    pk: options.pk ?? [scope, key],
    row: { scope, key, value, updated_at: updatedAt },
    baseUpdatedAt: options.base ?? null,
  };
}

async function stored(
  key: string,
  scope = WEEK,
): Promise<{ value: string; updated_at: string } | null> {
  return db()
    .prepare('SELECT value, updated_at FROM offmat_entries WHERE scope = ? AND key = ?')
    .bind(scope, key)
    .first<{ value: string; updated_at: string }>();
}

async function count(sql: string): Promise<number> {
  const row = await db().prepare(sql).first<{ n: number }>();
  return row?.n ?? -1;
}

describe('offmat_entries through the worker (migration 0009)', () => {
  it('migration 0009 creates the table and its updated_seq index', async () => {
    const names = await db()
      .prepare(
        "SELECT name FROM sqlite_master WHERE name IN ('offmat_entries', 'idx_offmat_entries_updated_seq') ORDER BY name",
      )
      .all<{ name: string }>();
    expect(names.results.map((r) => r.name)).toEqual([
      'idx_offmat_entries_updated_seq',
      'offmat_entries',
    ]);
  });

  it('an edit is applied, stored verbatim and pulled back with its seq', async () => {
    const response = await applyMutations(
      db(),
      0,
      [edit('01JOFFMAT00000000000000001', 'rpe.run1', '8', T9)],
      T9,
    );
    expect(response.results).toEqual([{ opId: '01JOFFMAT00000000000000001', status: 'applied' }]);
    expect(response.conflicts).toEqual([]);
    expect(await stored('rpe.run1')).toEqual({ value: '8', updated_at: T9 });
    const pulled = await pullChanges(db(), 0);
    expect(pulled.offmat_entries).toHaveLength(1);
    expect(pulled.offmat_entries?.[0]).toMatchObject({ scope: WEEK, key: 'rpe.run1', value: '8' });
    expect(typeof pulled.offmat_entries?.[0]?.updated_seq).toBe('number');
  });

  it('two devices editing two inputs of the same week: both survive', async () => {
    // Phone (offline at the gym, earlier) ticks the run; desktop (later) types a
    // note. Under one row per week the later push would erase the tick.
    const phone = edit('01JOFFMAT00000000000000002', 'done.run1', '1', '2026-10-27T18:00:00.000Z');
    const desktop = edit(
      '01JOFFMAT00000000000000003',
      'notes',
      '"Left knee sore"',
      '2026-10-27T20:00:00.000Z',
    );
    await applyMutations(db(), 0, [desktop], '2026-10-27T20:00:01.000Z');
    const response = await applyMutations(db(), 0, [phone], '2026-10-27T21:00:00.000Z');
    expect(response.results[0]?.status).toBe('applied');
    expect(response.conflicts).toEqual([]);
    expect(await stored('done.run1')).toMatchObject({ value: '1' });
    expect(await stored('notes')).toMatchObject({ value: '"Left knee sore"' });
  });

  it('a later edit of the same input replaces it: no revision, no conflict, stale base or not', async () => {
    const later = '2026-10-27T10:00:00.000Z';
    const response = await applyMutations(
      db(),
      0,
      [edit('01JOFFMAT00000000000000004', 'rpe.run1', '9', later, { base: null })],
      later,
    );
    expect(response.results[0]?.status).toBe('applied');
    expect(response.conflicts).toEqual([]);
    expect(await stored('rpe.run1')).toEqual({ value: '9', updated_at: later });
    expect(await count('SELECT COUNT(*) AS n FROM revisions')).toBe(0);
  });

  it('an older edit loses silently, and its response carries the winner past the cursor', async () => {
    const winner = await stored('rpe.run1');
    const response = await applyMutations(
      db(),
      1_000_000,
      [edit('01JOFFMAT00000000000000005', 'rpe.run1', '6', '2026-10-27T08:00:00.000Z')],
      '2026-10-27T10:30:00.000Z',
    );
    expect(response.results[0]?.status).toBe('applied');
    expect(response.conflicts).toEqual([]);
    expect(await stored('rpe.run1')).toEqual(winner);
    expect(await count('SELECT COUNT(*) AS n FROM revisions')).toBe(0);
    expect(response.changes.offmat_entries).toHaveLength(1);
    expect(response.changes.offmat_entries?.[0]).toMatchObject({
      scope: WEEK,
      key: 'rpe.run1',
      value: winner?.value,
      updated_at: winner?.updated_at,
    });
    expect(response.cursor).toBe(1_000_000);
  });

  it('a TIE writes nothing and gets the stored row back', async () => {
    const before = await stored('rpe.run1');
    const response = await applyMutations(
      db(),
      1_000_000,
      [edit('01JOFFMAT00000000000000006', 'rpe.run1', '4', before?.updated_at ?? T9)],
      '2026-10-27T10:40:00.000Z',
    );
    expect(response.results[0]?.status).toBe('applied');
    expect(await stored('rpe.run1')).toEqual(before);
    expect(response.changes.offmat_entries?.[0]).toMatchObject({ value: before?.value });
  });

  it('a cleared input stores the JSON null (no tombstone) and pulls like any row', async () => {
    const at = '2026-10-27T22:00:00.000Z'; // after the 20:00 note above
    const response = await applyMutations(
      db(),
      0,
      [edit('01JOFFMAT00000000000000007', 'notes', 'null', at)],
      at,
    );
    expect(response.results[0]?.status).toBe('applied');
    expect(await stored('notes')).toEqual({ value: 'null', updated_at: at });
    const pulled = await pullChanges(db(), 0);
    expect(pulled.offmat_entries?.find((r) => r.key === 'notes')?.value).toBe('null');
  });

  it('profile and competition scopes ride the same table', async () => {
    const comp = 'comp:01JBQ8Z9K3M4N5P6Q7R8S9T0VW';
    const at = '2026-10-27T12:00:00.000Z';
    const response = await applyMutations(
      db(),
      0,
      [
        edit('01JOFFMAT00000000000000008', 'club.s3.start', '"07:30"', at, { scope: 'profile' }),
        edit('01JOFFMAT00000000000000009', 'date', '"2026-11-21"', at, { scope: comp }),
      ],
      at,
    );
    expect(response.results.map((r) => r.status)).toEqual(['applied', 'applied']);
    expect(await stored('club.s3.start', 'profile')).toMatchObject({ value: '"07:30"' });
    expect(await stored('date', comp)).toMatchObject({ value: '"2026-11-21"' });
  });

  it('a far-future instant is clamped to server now (a bad clock cannot pin an input)', async () => {
    const now = '2026-10-27T13:00:00.000Z';
    await applyMutations(
      db(),
      0,
      [edit('01JOFFMAT0000000000000000A', 'rpe.s1', '7', '2027-01-01T00:00:00.000Z')],
      now,
    );
    expect(await stored('rpe.s1')).toEqual({ value: '7', updated_at: now });
  });

  it('an unknown key, a non-canonical value or a pk that is not the row: rejected, nothing written', async () => {
    const before = await count('SELECT COUNT(*) AS n FROM offmat_entries');
    const at = '2026-10-27T14:00:00.000Z';
    const response = await applyMutations(
      db(),
      0,
      [
        edit('01JOFFMAT0000000000000000B', 'rpe.s9', '5', at),
        edit('01JOFFMAT0000000000000000C', 'rpe.s2', '5.0', at),
        edit('01JOFFMAT0000000000000000D', 'rpe.s2', '5', at, { pk: [WEEK, 'rpe.s3'] }),
        edit('01JOFFMAT0000000000000000E', 'notes', '"x"', at, { scope: '2026-10-27' }),
      ],
      at,
    );
    expect(response.results.map((r) => r.status)).toEqual([
      'rejected',
      'rejected',
      'rejected',
      'rejected',
    ]);
    expect(await count('SELECT COUNT(*) AS n FROM offmat_entries')).toBe(before);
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
  tables: Record<string, MemorySyncTable>;
  sync: () => Promise<void>;
  /** Make this device the one getDb() returns (the writer's database). */
  activate: () => void;
  value: (key: string, scope?: string) => Promise<string | undefined>;
  outbox: () => Promise<OutboxEntry[]>;
  /** Hold the NEXT push's response until `release()` (an app-start sync in flight). */
  holdNextPush: () => { release: () => void };
}

/** A device bootstrapped from the server as it is now. */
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
  let gate: Promise<void> | null = null;
  const engine = createSyncEngine({
    db: mirror as MatMindDb,
    pushSync: async (request) => {
      // The server answers as of the request; the response reaches the device later.
      const response = await applyMutations(db(), request.cursor, request.mutations, serverNow);
      if (gate !== null) {
        const wait = gate;
        gate = null;
        await wait;
      }
      return response;
    },
    fetchBootstrap: () => Promise.reject(new Error('no bootstrap in this test')),
    fold: foldSrs,
    nowIso: () => serverNow,
    isOnline: () => true,
  });
  const activate = (): void => {
    setDbForTesting(mirror);
    setSyncEngineForTesting(QUIET);
  };
  return {
    tables,
    sync: () => engine.syncNow(),
    activate,
    value: async (key, scope = WEEK) => {
      const row = (await tables.offmat_entries?.get([scope, key])) as OffmatEntryRow | undefined;
      return row?.value;
    },
    outbox: async () => (await tables.outbox?.toArray()) as unknown as OutboxEntry[],
    holdNextPush: () => {
      let release: () => void = () => undefined;
      gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      return { release };
    },
  };
}

async function serverValue(key: string, scope = WEEK): Promise<string | null> {
  const row = await db()
    .prepare('SELECT value FROM offmat_entries WHERE scope = ? AND key = ?')
    .bind(scope, key)
    .first<{ value: string }>();
  return row?.value ?? null;
}

describe('Off the mat on two devices', () => {
  beforeEach(async () => {
    await db().prepare('DELETE FROM offmat_entries').run();
  });

  afterEach(() => {
    setDbForTesting(null);
    setSyncEngineForTesting(null);
  });

  it('a run ticked offline at the gym and a note typed on the desktop both survive', async () => {
    const phone = await newDevice();
    const desktop = await newDevice();

    phone.activate(); // offline: the tick only queues
    await markSessionDone(WEEK, 'run1', 1, 8, new Date('2026-10-27T18:00:00.000Z'));

    desktop.activate();
    await setOffmatEntries(
      [{ scope: WEEK, key: 'notes', value: 'Left knee a bit sore' }],
      new Date('2026-10-27T20:00:00.000Z'),
    );
    serverNow = '2026-10-27T20:00:05.000Z';
    await desktop.sync();

    serverNow = '2026-10-27T21:00:00.000Z'; // the phone is back online
    await phone.sync();
    await desktop.sync();

    for (const device of [phone, desktop]) {
      expect(await device.value('done.run1')).toBe('1');
      expect(await device.value('rpe.run1')).toBe('8');
      expect(await device.value('notes')).toBe('"Left knee a bit sore"');
    }
    expect(await serverValue('done.run1')).toBe('1');
    expect(await serverValue('notes')).toBe('"Left knee a bit sore"');
  });

  it('the same input on both: the later edit wins on the server and on both devices', async () => {
    const phone = await newDevice();
    const desktop = await newDevice();

    phone.activate();
    await setOffmatEntries(
      [{ scope: WEEK, key: 'rpe.s1', value: 8 }],
      new Date('2026-10-27T10:00:00.000Z'),
    );
    desktop.activate();
    await setOffmatEntries(
      [{ scope: WEEK, key: 'rpe.s1', value: 6 }],
      new Date('2026-10-27T11:00:00.000Z'),
    );
    serverNow = '2026-10-27T11:00:05.000Z';
    await desktop.sync();
    serverNow = '2026-10-27T11:30:00.000Z';
    await phone.sync(); // its older edit loses; the response carries the winner

    expect(await serverValue('rpe.s1')).toBe('6');
    expect(await phone.value('rpe.s1')).toBe('6');
    expect(await desktop.value('rpe.s1')).toBe('6');
    expect(await phone.outbox()).toEqual([]);
  });

  it('a device whose clock trails the stored edit still wins with its later edit', async () => {
    const desktop = await newDevice();
    const phone = await newDevice();

    desktop.activate();
    await setOffmatEntries(
      [{ scope: WEEK, key: 'notes', value: 'desktop' }],
      new Date('2026-10-27T12:10:00.000Z'),
    );
    serverNow = '2026-10-27T12:10:00.000Z';
    await desktop.sync();
    await phone.sync(); // the phone now holds the desktop's note

    phone.activate(); // ten minutes behind, yet edits AFTER the desktop
    await setOffmatEntries(
      [{ scope: WEEK, key: 'notes', value: 'phone, later' }],
      new Date('2026-10-27T12:00:00.000Z'),
    );
    serverNow = '2026-10-27T12:11:00.000Z';
    await phone.sync();
    await desktop.sync();

    expect(await serverValue('notes')).toBe('"phone, later"');
    expect(await desktop.value('notes')).toBe('"phone, later"');
  });

  it('a burst of offline taps on one input pushes ONE op, the last value', async () => {
    const phone = await newDevice();
    phone.activate();
    for (const [i, rpe] of [5, 6, 7, 8, 9].entries()) {
      await setOffmatEntries(
        [{ scope: WEEK, key: 'rpe.hiit', value: rpe }],
        new Date(Date.parse('2026-10-27T19:00:00.000Z') + i * 1000),
      );
    }
    expect(await phone.outbox()).toHaveLength(1);
    const appliedOps = async (): Promise<number> =>
      (await db().prepare('SELECT COUNT(*) AS n FROM applied_ops').first<{ n: number }>())?.n ?? -1;
    const before = await appliedOps();
    serverNow = '2026-10-27T19:05:00.000Z';
    await phone.sync();
    expect(await serverValue('rpe.hiit')).toBe('9');
    expect(await appliedOps()).toBe(before + 1);
    expect(await phone.outbox()).toEqual([]);
  });

  it('a default RPE never overwrites one logged on the other device, even from a stale device', async () => {
    const desktop = await newDevice();
    const phone = await newDevice(); // last synced before the desktop's log

    desktop.activate();
    await markSessionDone(WEEK, 'run1', 1, 8, new Date('2026-10-27T18:00:00.000Z'));
    await setOffmatEntries(
      [{ scope: WEEK, key: 'rpe.run1', value: 6 }],
      new Date('2026-10-27T18:05:00.000Z'),
    );
    serverNow = '2026-10-27T18:05:05.000Z';
    await desktop.sync();

    phone.activate(); // later, the stale phone still shows run1 to do: a tap
    await markSessionDone(WEEK, 'run1', 1, 8, new Date('2026-10-27T19:00:00.000Z'));
    serverNow = '2026-10-27T19:00:05.000Z';
    await phone.sync();
    await desktop.sync();

    expect(await serverValue('rpe.run1')).toBe('6');
    expect(await phone.value('rpe.run1')).toBe('6');
    expect(await desktop.value('rpe.run1')).toBe('6');
    expect(await serverValue('done.run1')).toBe('1');
  });

  it('… nor when the tap lands while the app-start sync is in flight', async () => {
    const desktop = await newDevice();
    const phone = await newDevice();

    desktop.activate();
    await markSessionDone(WEEK, 'run1', 1, 8, new Date('2026-10-27T18:00:00.000Z'));
    await setOffmatEntries(
      [{ scope: WEEK, key: 'rpe.run1', value: 6 }],
      new Date('2026-10-27T18:05:00.000Z'),
    );
    serverNow = '2026-10-27T18:05:05.000Z';
    await desktop.sync();

    serverNow = '2026-10-27T19:00:00.000Z';
    const hold = phone.holdNextPush();
    const appStart = phone.sync();
    await new Promise((resolve) => setTimeout(resolve, 50));
    phone.activate();
    await markSessionDone(WEEK, 'run1', 3, 8, new Date('2026-10-27T19:00:01.000Z'));
    hold.release();
    await appStart;
    serverNow = '2026-10-27T19:00:10.000Z';
    await phone.sync(); // the debounced follow-up push
    await desktop.sync();

    expect(await serverValue('rpe.run1')).toBe('6');
    expect(await phone.value('rpe.run1')).toBe('6');
    expect(await desktop.value('rpe.run1')).toBe('6');
  });

  it('a real edit over a clear beats the default a stale device files over the same clear, landing second (review 3)', async () => {
    const phone = await newDevice();
    const desktop = await newDevice();
    // The phone's clock runs 3 min ahead (inside the skew window: never clamped).
    phone.activate();
    serverNow = '2026-10-27T17:59:00.000Z';
    await setOffmatEntries(
      [{ scope: WEEK, key: 'rpe.run1', value: 6 }],
      new Date('2026-10-27T18:02:00.000Z'),
    );
    await phone.sync();
    await setOffmatEntries(
      [{ scope: WEEK, key: 'rpe.run1', value: null }],
      new Date('2026-10-27T18:03:00.000Z'),
    );
    serverNow = '2026-10-27T18:00:00.000Z';
    await phone.sync();
    serverNow = '2026-10-27T18:00:30.000Z';
    await desktop.sync(); // the desktop pulls the clear
    desktop.activate(); // right clock, 18:01: the user logs RPE 7 (not pushed yet)
    await setOffmatEntries(
      [{ scope: WEEK, key: 'rpe.run1', value: 7 }],
      new Date('2026-10-27T18:01:00.000Z'),
    );
    phone.activate(); // the phone has not pulled the 7: a tick files its default
    await markSessionDone(WEEK, 'run1', 1, 8, new Date('2026-10-27T18:04:30.000Z'));
    serverNow = '2026-10-27T18:01:30.000Z';
    await phone.sync(); // the default lands first
    serverNow = '2026-10-27T18:02:00.000Z';
    await desktop.sync();
    await phone.sync();
    expect({
      server: await serverValue('rpe.run1'),
      desktop: await desktop.value('rpe.run1'),
      phone: await phone.value('rpe.run1'),
    }).toEqual({ server: '7', desktop: '7', phone: '7' });
  });

  it('a default fills an input no device has set, and a later real edit still replaces it', async () => {
    const phone = await newDevice();
    phone.activate();
    await markSessionDone(WEEK, 'hiit', 3, 9, new Date('2026-10-29T08:30:00.000Z'));
    serverNow = '2026-10-29T08:30:05.000Z';
    await phone.sync();
    expect(await serverValue('rpe.hiit')).toBe('9');
    await setOffmatEntries(
      [{ scope: WEEK, key: 'rpe.hiit', value: 10 }],
      new Date('2026-10-29T08:31:00.000Z'),
    );
    serverNow = '2026-10-29T08:31:05.000Z';
    await phone.sync();
    expect(await serverValue('rpe.hiit')).toBe('10');
  });
});
