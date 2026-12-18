/**
 * Merging two cards against the real server (SPEC §4 sync, §7 Library "Find
 * duplicates"): a device (the memory mirror, the real sync engine) pushes
 * its merges and undos through the worker's own `applyMutations` into a
 * local D1. The server keeps a write only when it is strictly newer and
 * clamps an instant more than 5 minutes ahead to its own clock, so these
 * are the cases a merge must survive: two merges in one clock tick, a card
 * stored ahead of this device's clock, a clock far ahead (every instant
 * clamped), and a chain undone.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { CATCH_UP_TABLES, CURSOR_KEY, setDbForTesting, type MatMindDb } from '../src/app/db/dexie';
import { mergeTechniques, undoMergeChain } from '../src/app/db/merge';
import { createSyncEngine, setSyncEngineForTesting, type SyncEngine } from '../src/app/sync/engine';
import { SYNC_TABLE_NAMES } from '../src/shared/constants';
import { foldSrs } from '../src/shared/sm2';
import type { MediaRow, SyncConflict, SyncMutation, TechniqueRow } from '../src/shared/types';
import { applyMutations, pullChanges } from '../src/worker/db';
import { card, position } from './helpers/dedupDeck';
import { startLocalD1, type LocalD1 } from './helpers/localD1';
import { memorySyncDb, type MemorySyncTable } from './helpers/memorySyncDb';

const T0 = '2026-10-01T00:00:00.000Z';

let server: LocalD1;
/** The server's clock for the next push. */
let serverNow = '2026-10-20T10:00:00.000Z';

beforeAll(async () => {
  server = await startLocalD1('card-merge-sync');
}, 60_000);

afterAll(async () => {
  await server.dispose();
});

afterEach(async () => {
  setDbForTesting(null);
  setSyncEngineForTesting(null);
  vi.useRealTimers();
  for (const table of ['techniques', 'positions', 'media', 'technique_concepts', 'revisions']) {
    await server.db.prepare(`DELETE FROM ${table}`).run();
  }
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

let opCount = 0;
function op(table: SyncMutation['table'], pk: unknown, row: unknown): SyncMutation {
  opCount += 1;
  return {
    opId: `01JMERGESYNC${String(opCount).padStart(14, '0')}`,
    table,
    pk,
    row,
    baseUpdatedAt: null,
  } as unknown as SyncMutation;
}

/** Rows straight onto the server, as another device's earlier pushes. */
async function seedServer(mutations: SyncMutation[], at: string): Promise<void> {
  const response = await applyMutations(server.db, 0, mutations, at);
  expect(response.results.map((result) => result.status)).toEqual(mutations.map(() => 'applied'));
}

interface Device {
  db: MatMindDb;
  tables: Record<string, MemorySyncTable>;
  sync: () => Promise<void>;
  /** Make this device the one getDb() returns. */
  activate: () => void;
  /** Every conflict the server reported to this device's pushes. */
  conflicts: SyncConflict[];
}

/** A device bootstrapped from the server as it is now; getDb() returns it. */
async function newDevice(): Promise<Device> {
  const { db, tables } = memorySyncDb();
  const changes = (await pullChanges(server.db, 0)) as Record<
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
  const conflicts: SyncConflict[] = [];
  const engine = createSyncEngine({
    db,
    pushSync: async (request) => {
      const response = await applyMutations(
        server.db,
        request.cursor,
        request.mutations,
        serverNow,
      );
      conflicts.push(...response.conflicts);
      return response;
    },
    fetchBootstrap: () => Promise.reject(new Error('no bootstrap in this test')),
    fold: foldSrs,
    nowIso: () => new Date().toISOString(),
    isOnline: () => true,
  });
  const activate = (): void => {
    setDbForTesting(db);
    setSyncEngineForTesting(QUIET);
  };
  activate();
  return { db, tables, sync: () => engine.syncNow(), activate, conflicts };
}

async function serverRow(table: string, id: string): Promise<Record<string, unknown> | null> {
  return server.db
    .prepare(`SELECT * FROM ${table} WHERE id = ?`)
    .bind(id)
    .first<Record<string, unknown>>();
}

const mount = { ...position('mount', 'Mount'), created_at: T0, updated_at: T0 };
function clockChoke(id: string, name: string, notes: string, updatedAt = T0): TechniqueRow {
  return {
    ...card(id, 'mount', name, 'submission', null, null, notes),
    created_at: T0,
    updated_at: updatedAt,
  };
}

describe('a merge against the server’s last-write-wins', () => {
  it('two merges into one card in one clock tick both stand on the server', async () => {
    await seedServer(
      [
        op('positions', 'mount', mount),
        op('techniques', 'a', clockChoke('a', 'Clock Choke', '- A line one')),
        op('techniques', 'b', clockChoke('b', 'clock choke', '- B only line')),
        op('techniques', 'c', clockChoke('c', 'CLOCK CHOKE', '- C only line')),
      ],
      T0,
    );
    const device = await newDevice();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-10-20T09:59:00.000Z')); // frozen: one instant for both
    const first = await mergeTechniques('a', 'b');
    const second = await mergeTechniques('a', 'c');
    expect(second.mergedAt > first.mergedAt).toBe(true);
    serverNow = '2026-10-20T09:59:01.000Z';
    await device.sync();
    const remote = await serverRow('techniques', 'a');
    expect(remote?.notes_md).toContain('B only line');
    expect(remote?.notes_md).toContain('C only line');
    expect((await serverRow('techniques', 'b'))?.deleted_at).not.toBeNull();
    expect((await serverRow('techniques', 'c'))?.deleted_at).not.toBeNull();
    const local = (await device.tables.techniques?.get('a')) as unknown as TechniqueRow;
    expect(local.notes_md).toBe(remote?.notes_md);
  });

  it('a card stored ahead of this device’s clock (another clock ran ahead): the merge still wins', async () => {
    // Edited on a phone whose clock read 10:03 at server time 10:00.
    await seedServer(
      [
        op('positions', 'mount', mount),
        op(
          'techniques',
          'a',
          clockChoke('a', 'Clock Choke', '- A line one', '2026-10-20T10:03:00.000Z'),
        ),
        op('techniques', 'b', clockChoke('b', 'clock choke', '- B only line')),
      ],
      '2026-10-20T10:00:00.000Z',
    );
    const device = await newDevice();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-10-20T10:01:00.000Z')); // this laptop, on time
    serverNow = '2026-10-20T10:01:00.500Z';
    const snapshot = await mergeTechniques('a', 'b');
    expect(snapshot.mergedAt > '2026-10-20T10:03:00.000Z').toBe(true);
    await device.sync();
    expect((await serverRow('techniques', 'a'))?.notes_md).toContain('B only line');
    expect((await serverRow('techniques', 'b'))?.deleted_at).not.toBeNull();
  });

  it('a clock 10 minutes ahead (every instant clamped): Undo still takes the whole merge back', async () => {
    const video: MediaRow = {
      id: '01JVIDEO000000000000000001',
      owner_kind: 'technique',
      owner_id: 'b',
      provider: 'youtube',
      provider_id: 'dQw4w9WgXcQ',
      url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      title: 'B video',
      sort_order: 0,
      created_at: T0,
      updated_at: T0,
      deleted_at: null,
    };
    const a = clockChoke('a', 'Clock Choke', '- A line one');
    await seedServer(
      [
        op('positions', 'mount', mount),
        op('techniques', 'a', a),
        op('techniques', 'b', clockChoke('b', 'clock choke', '- B only line')),
        op('media', video.id, video),
        op('technique_concepts', ['b', 'frames'], {
          technique_id: 'b',
          concept_id: 'frames',
          updated_at: T0,
          deleted_at: null,
        }),
      ],
      T0,
    );
    const device = await newDevice();
    vi.useFakeTimers({ toFake: ['Date'] });
    serverNow = '2026-10-20T10:00:00.000Z';
    vi.setSystemTime(new Date('2026-10-20T10:10:00.000Z'));
    const snapshot = await mergeTechniques('a', 'b');
    await device.sync();
    // The echo carries the server's clamped instant, not the merge's.
    const echoed = (await device.tables.techniques?.get('a')) as unknown as TechniqueRow;
    expect(echoed.updated_at).not.toBe(snapshot.mergedAt);

    serverNow = '2026-10-20T10:01:00.000Z';
    vi.setSystemTime(new Date('2026-10-20T10:11:00.000Z'));
    const undone = await undoMergeChain(snapshot, [snapshot]);
    expect(undone.map((merge) => merge.partial)).toEqual([null]);
    await device.sync();
    expect((await serverRow('techniques', 'a'))?.notes_md).toBe(a.notes_md);
    expect((await serverRow('techniques', 'b'))?.deleted_at).toBeNull();
    expect((await serverRow('media', video.id))?.owner_id).toBe('b');
    const tag = await server.db
      .prepare(
        'SELECT deleted_at FROM technique_concepts WHERE technique_id = ? AND concept_id = ?',
      )
      .bind('a', 'frames')
      .first<{ deleted_at: string | null }>();
    expect(tag?.deleted_at).not.toBeNull();
  });

  it('a clock 10 minutes ahead, two merges into one card in ONE push: both stand on the server', async () => {
    await seedServer(
      [
        op('positions', 'mount', mount),
        op('techniques', 'a', clockChoke('a', 'Clock Choke', '- A line one')),
        op('techniques', 'b', clockChoke('b', 'clock choke', '- B only line')),
        op('techniques', 'c', clockChoke('c', 'CLOCK CHOKE', '- C only line')),
      ],
      T0,
    );
    const device = await newDevice();
    vi.useFakeTimers({ toFake: ['Date'] });
    serverNow = '2026-10-20T10:00:00.000Z';
    vi.setSystemTime(new Date('2026-10-20T10:10:00.000Z'));
    await mergeTechniques('a', 'b');
    await mergeTechniques('a', 'c');
    await device.sync();
    const remote = await serverRow('techniques', 'a');
    expect(remote?.notes_md).toContain('B only line');
    expect(remote?.notes_md).toContain('C only line');
    const local = (await device.tables.techniques?.get('a')) as unknown as TechniqueRow;
    expect(local.notes_md).toContain('C only line');
  });

  it('a clock 10 minutes ahead, a merge and its undo in ONE push: the undo stands', async () => {
    const a = clockChoke('a', 'Clock Choke', '- A line one');
    await seedServer(
      [
        op('positions', 'mount', mount),
        op('techniques', 'a', a),
        op('techniques', 'b', clockChoke('b', 'clock choke', '- B only line')),
      ],
      T0,
    );
    const device = await newDevice();
    vi.useFakeTimers({ toFake: ['Date'] });
    serverNow = '2026-10-20T10:00:00.000Z';
    vi.setSystemTime(new Date('2026-10-20T10:10:00.000Z'));
    const snapshot = await mergeTechniques('a', 'b');
    vi.setSystemTime(new Date('2026-10-20T10:10:02.000Z'));
    await undoMergeChain(snapshot, [snapshot]);
    await device.sync();
    expect((await serverRow('techniques', 'a'))?.notes_md).toBe(a.notes_md);
    expect((await serverRow('techniques', 'b'))?.deleted_at).toBeNull();
  });

  it('a clock 10 minutes ahead, two writes to one card in ONE push: no conflict is reported', async () => {
    await seedServer(
      [
        op('positions', 'mount', mount),
        op('techniques', 'a', clockChoke('a', 'Clock Choke', '- A line one')),
        op('techniques', 'b', clockChoke('b', 'clock choke', '- B only line')),
        op('technique_concepts', ['b', 'frames'], {
          technique_id: 'b',
          concept_id: 'frames',
          updated_at: T0,
          deleted_at: null,
        }),
      ],
      T0,
    );
    const device = await newDevice();
    vi.useFakeTimers({ toFake: ['Date'] });
    serverNow = '2026-10-20T10:00:00.000Z';
    vi.setSystemTime(new Date('2026-10-20T10:10:00.000Z'));
    const snapshot = await mergeTechniques('a', 'b');
    vi.setSystemTime(new Date('2026-10-20T10:10:02.000Z'));
    await undoMergeChain(snapshot, [snapshot]);
    await device.sync();
    // The owner's own merge and undo: neither is "an edit overwritten".
    expect(device.conflicts).toEqual([]);
    const revisions = await server.db
      .prepare('SELECT COUNT(*) AS n FROM revisions')
      .first<{ n: number }>();
    expect(revisions?.n).toBe(0);
    expect((await serverRow('techniques', 'b'))?.deleted_at).toBeNull();
  });

  it('one push, a row written twice by a clock ahead: the write based on the first is no conflict', async () => {
    await seedServer(
      [
        op('positions', 'mount', mount),
        op('techniques', 'a', clockChoke('a', 'Clock Choke', '- 1')),
      ],
      T0,
    );
    const at = (time: string, notes: string): TechniqueRow => ({
      ...clockChoke('a', 'Clock Choke', notes),
      updated_at: `2026-10-20T${time}.000Z`,
    });
    const first = at('10:10:00', '- 2');
    const response = await applyMutations(
      server.db,
      0,
      [
        { ...op('techniques', 'a', first), baseUpdatedAt: T0 },
        { ...op('techniques', 'a', at('10:10:01', '- 3')), baseUpdatedAt: first.updated_at },
      ],
      '2026-10-20T10:00:00.000Z',
    );
    expect(response.conflicts).toEqual([]);
    expect((await serverRow('techniques', 'a'))?.notes_md).toBe('- 3');
    // A write based on a version this push did not write is still a conflict.
    const stale = await applyMutations(
      server.db,
      0,
      [
        { ...op('techniques', 'a', at('10:20:00', '- 4')), baseUpdatedAt: first.updated_at },
        { ...op('techniques', 'a', at('10:20:01', '- 5')), baseUpdatedAt: T0 },
      ],
      '2026-10-20T10:10:00.000Z',
    );
    expect(stale.conflicts).toHaveLength(2);
  });

  it('a clock 10 minutes ahead, two merges, the newest undone first after a sync: a full undo', async () => {
    await seedServer(
      [
        op('positions', 'mount', mount),
        op('techniques', 'a', clockChoke('a', 'Clock Choke', '- A own line')),
        op('techniques', 'b', clockChoke('b', 'clock choke', '- B only line')),
        op('techniques', 'c', clockChoke('c', 'CLOCK CHOKE', '- C only line')),
      ],
      T0,
    );
    vi.useFakeTimers({ toFake: ['Date'] });
    const phone = await newDevice();
    serverNow = '2026-10-20T10:00:00.000Z';
    vi.setSystemTime(new Date('2026-10-20T10:10:00.000Z'));
    const bIntoA = await mergeTechniques('a', 'b');
    vi.setSystemTime(new Date('2026-10-20T10:10:30.000Z'));
    const cIntoA = await mergeTechniques('a', 'c');
    await phone.sync();
    serverNow = '2026-10-20T10:01:00.000Z';
    vi.setSystemTime(new Date('2026-10-20T10:11:00.000Z'));
    // b's tombstone is b's merge (its instant), not a merge since c's.
    const [undone] = await undoMergeChain(cIntoA, [bIntoA, cIntoA]);
    await phone.sync();
    expect(undone?.partial).toBeNull();
    expect((await serverRow('techniques', 'a'))?.notes_md).toBe('- A own line\n\n- B only line');
  });

  it('the undoing device’s clock 10 minutes ahead: a merge the other made since is still seen', async () => {
    const tag = (id: string) => ({
      technique_id: id,
      concept_id: 'frames',
      updated_at: T0,
      deleted_at: null,
    });
    await seedServer(
      [
        op('positions', 'mount', mount),
        op('techniques', 'a', clockChoke('a', 'Clock Choke', '- A own line')),
        op(
          'techniques',
          'b',
          clockChoke('b', 'clock choke', '- Shared collar line\n- B only line'),
        ),
        op(
          'techniques',
          'c',
          clockChoke('c', 'CLOCK CHOKE', '- Shared collar line\n- C only line'),
        ),
        op('technique_concepts', ['b', 'frames'], tag('b')),
        op('technique_concepts', ['c', 'frames'], tag('c')),
      ],
      T0,
    );
    vi.useFakeTimers({ toFake: ['Date'] });
    const laptop = await newDevice();
    const phone = await newDevice();
    // 10:00 on the server; the laptop reads 10:10 (its instants are clamped).
    laptop.activate();
    serverNow = '2026-10-20T10:00:00.000Z';
    vi.setSystemTime(new Date('2026-10-20T10:10:00.000Z'));
    const bIntoA = await mergeTechniques('a', 'b');
    await laptop.sync();
    // 10:03: the phone (right clock) merges c into a.
    phone.activate();
    serverNow = '2026-10-20T10:03:00.000Z';
    vi.setSystemTime(new Date('2026-10-20T10:03:00.000Z'));
    await phone.sync();
    await mergeTechniques('a', 'c');
    await phone.sync();
    // 10:05: the laptop (reads 10:15) pulls, then undoes its merge.
    laptop.activate();
    serverNow = '2026-10-20T10:05:00.000Z';
    vi.setSystemTime(new Date('2026-10-20T10:15:00.000Z'));
    await laptop.sync();
    const [undone] = await undoMergeChain(bIntoA, [bIntoA]);
    expect(undone?.partial).toBe('shared');
    await laptop.sync();
    expect((await serverRow('techniques', 'c'))?.deleted_at).not.toBeNull();
    expect((await serverRow('techniques', 'a'))?.notes_md).toContain('Shared collar line');
    const aTag = await server.db
      .prepare(
        'SELECT deleted_at FROM technique_concepts WHERE technique_id = ? AND concept_id = ?',
      )
      .bind('a', 'frames')
      .first<{ deleted_at: string | null }>();
    expect(aTag?.deleted_at).toBeNull();
  });

  it('an undo on one device after the other merged another card into the same card: nothing it needs is lost', async () => {
    const tag = (id: string) => ({
      technique_id: id,
      concept_id: 'frames',
      updated_at: T0,
      deleted_at: null,
    });
    await seedServer(
      [
        op('positions', 'mount', mount),
        op('techniques', 'a', clockChoke('a', 'Clock Choke', '- A own line')),
        op(
          'techniques',
          'b',
          clockChoke('b', 'clock choke', '- Shared collar line\n- B only line'),
        ),
        op(
          'techniques',
          'c',
          clockChoke('c', 'CLOCK CHOKE', '- Shared collar line\n- C only line'),
        ),
        op('technique_concepts', ['b', 'frames'], tag('b')),
        op('technique_concepts', ['c', 'frames'], tag('c')),
      ],
      T0,
    );
    vi.useFakeTimers({ toFake: ['Date'] });
    const laptop = await newDevice();
    const phone = await newDevice();
    laptop.activate();
    vi.setSystemTime(new Date('2026-10-20T10:00:00.000Z'));
    serverNow = '2026-10-20T10:00:00.100Z';
    const bIntoA = await mergeTechniques('a', 'b');
    await laptop.sync();
    phone.activate();
    vi.setSystemTime(new Date('2026-10-20T10:05:00.000Z'));
    serverNow = '2026-10-20T10:05:00.100Z';
    await phone.sync();
    await mergeTechniques('a', 'c');
    await phone.sync();
    laptop.activate();
    vi.setSystemTime(new Date('2026-10-20T10:10:00.000Z'));
    serverNow = '2026-10-20T10:10:00.100Z';
    await laptop.sync();
    // The laptop knows only its own merge.
    const [undone] = await undoMergeChain(bIntoA, [bIntoA]);
    expect(undone?.partial).toBe('shared');
    await laptop.sync();
    expect((await serverRow('techniques', 'b'))?.deleted_at).toBeNull();
    expect((await serverRow('techniques', 'c'))?.deleted_at).not.toBeNull();
    expect((await serverRow('techniques', 'a'))?.notes_md).toContain('Shared collar line');
    const aTag = await server.db
      .prepare(
        'SELECT deleted_at FROM technique_concepts WHERE technique_id = ? AND concept_id = ?',
      )
      .bind('a', 'frames')
      .first<{ deleted_at: string | null }>();
    expect(aTag?.deleted_at).toBeNull();
  });

  it('a chain undone (b into a, then a into c): all three cards come back on the server', async () => {
    const a = clockChoke('a', 'Clock Choke', '- A line one');
    const b = clockChoke('b', 'clock choke', '- B only line');
    const c = clockChoke('c', 'Clock Choke Finish', '- C only line');
    await seedServer(
      [
        op('positions', 'mount', mount),
        op('techniques', 'a', a),
        op('techniques', 'b', b),
        op('techniques', 'c', c),
      ],
      T0,
    );
    const device = await newDevice();
    vi.useFakeTimers({ toFake: ['Date'] });
    serverNow = '2026-10-20T10:00:00.000Z';
    vi.setSystemTime(new Date('2026-10-20T10:00:00.000Z'));
    const bIntoA = await mergeTechniques('a', 'b');
    const aIntoC = await mergeTechniques('c', 'a');
    await device.sync();
    expect((await serverRow('techniques', 'c'))?.notes_md).toContain('B only line');

    serverNow = '2026-10-20T10:02:00.000Z';
    vi.setSystemTime(new Date('2026-10-20T10:02:00.000Z'));
    const undone = await undoMergeChain(bIntoA, [bIntoA, aIntoC]);
    // The later merge first, so "a" is there to take "b" back out.
    expect(undone.map((merge) => merge.snapshot.id)).toEqual([aIntoC.id, bIntoA.id]);
    await device.sync();
    for (const row of [a, b, c]) {
      const remote = await serverRow('techniques', row.id);
      expect(remote?.deleted_at, row.id).toBeNull();
      expect(remote?.notes_md, row.id).toBe(row.notes_md);
    }
  });
});
