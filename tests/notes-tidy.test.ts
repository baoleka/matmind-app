/**
 * Tidying card notes on this device (SPEC §7 Library "Check formatting";
 * src/app/db/tidy.ts) and the sync it waits for (`syncCompleted`): one
 * transaction on the mirror and the outbox, a card refused when it is gone, a
 * reference page or changed since the check read it, every write strictly
 * after the row it replaces, SM-2 untouched; Undo only while the card reads
 * as the tidy left it.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setDbForTesting, type OutboxRecord } from '../src/app/db/dexie';
import { tidyTechniques, undoTidies } from '../src/app/db/tidy';
import { setSyncEngineForTesting, type SyncEngine } from '../src/app/sync/engine';
import { syncCompleted } from '../src/app/sync/syncBeforeAi';
import type { SrsStateRow, SyncStatus, TechniqueRow } from '../src/shared/types';
import { card } from './helpers/dedupDeck';
import { memorySyncDb } from './helpers/memorySyncDb';

const READ_AT = '2026-10-28T10:00:00.000Z';
const CLOCK = '2026-10-29T09:00:00.000Z';
const UNTIDY = '- If no space: catch knee';
const TIDY = '- **If no space:** catch knee';

function engine(over: Partial<SyncEngine> = {}): SyncEngine & { mutations: number } {
  const state = { mutations: 0 };
  return Object.assign(state, {
    triggerSync: () => undefined,
    syncNow: () => Promise.resolve(),
    bootstrap: () => Promise.resolve(),
    signIn: () => Promise.resolve('resumed' as const),
    discardFailed: () => Promise.resolve(),
    noteLocalMutation: () => {
      state.mutations += 1;
    },
    getStatus: (): SyncStatus => ({ state: 'idle', pending: 0, deadLettered: 0 }),
    subscribe: () => () => undefined,
    start: () => undefined,
    stop: () => undefined,
    ...over,
  });
}

const row = (id: string, over: Partial<TechniqueRow> = {}): TechniqueRow => ({
  ...card(id, 'half_guard_bottom', id, 'sweep', null, 'He drives in', UNTIDY),
  updated_at: READ_AT,
  updated_seq: 41,
  ...over,
});

async function seeded(rows: readonly TechniqueRow[]) {
  const { db, tables } = memorySyncDb();
  setDbForTesting(db);
  const quiet = engine();
  setSyncEngineForTesting(quiet);
  await tables.techniques?.bulkPut(rows as unknown as Record<string, unknown>[]);
  const srs: SrsStateRow = {
    technique_id: 'dogfight',
    ease_factor: 2.5,
    interval_days: 3,
    repetitions: 2,
    next_review: READ_AT,
    last_review: READ_AT,
    seed_ease_factor: 2.5,
    seed_interval_days: 0,
    seed_repetitions: 0,
    seed_next_review: null,
    seed_last_review: null,
    updated_at: READ_AT,
  };
  await tables.srs_state?.put(srs as unknown as Record<string, unknown>);
  const outbox = async () => ((await tables.outbox?.toArray()) ?? []) as unknown as OutboxRecord[];
  const stored = async (id: string) =>
    (await tables.techniques?.get(id)) as unknown as TechniqueRow | undefined;
  return { tables, quiet, outbox, stored };
}

// A write floored after a stored row lands 1–999 ms after it, at random
// (owner decision 2026-10-31): these tests pin the low end, +1 ms, to keep
// exact instants (tests/instant.test.ts covers the spread).
beforeEach(() => {
  vi.spyOn(Math, 'random').mockReturnValue(0);
});

afterEach(() => {
  setDbForTesting(null);
  setSyncEngineForTesting(null);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('tidyTechniques', () => {
  it('replaces only the notes, after the row it replaces, one outbox op per card; SM-2 untouched', async () => {
    const { tables, quiet, outbox, stored } = await seeded([row('dogfight')]);
    const srsBefore = await tables.srs_state?.toArray();
    const result = await tidyTechniques(
      [{ id: 'dogfight', readAt: READ_AT, before: UNTIDY, after: TIDY }],
      () => CLOCK,
    );
    expect(result).toEqual({
      done: [{ id: 'dogfight', before: UNTIDY, after: TIDY, at: CLOCK }],
      refused: [],
    });
    const after = await stored('dogfight');
    expect(after).toEqual({
      ...row('dogfight'),
      notes_md: TIDY,
      updated_at: CLOCK,
      updated_seq: undefined,
    });
    const ops = await outbox();
    expect(ops).toHaveLength(1);
    expect(ops[0]).toMatchObject({ table: 'techniques', pk: 'dogfight', baseUpdatedAt: READ_AT });
    expect(ops[0]?.row).not.toHaveProperty('updated_seq');
    expect(await tables.srs_state?.toArray()).toEqual(srsBefore);
    expect(quiet.mutations).toBe(1);
  });

  it('a row stored ahead of the clock: the write still comes strictly after it', async () => {
    const ahead = '2026-10-30T00:00:00.000Z';
    const { stored } = await seeded([row('dogfight', { updated_at: ahead })]);
    const result = await tidyTechniques(
      [{ id: 'dogfight', readAt: ahead, before: UNTIDY, after: TIDY }],
      () => CLOCK,
    );
    expect(result.done[0]?.at).toBe('2026-10-30T00:00:00.001Z');
    expect((await stored('dogfight'))?.updated_at).toBe('2026-10-30T00:00:00.001Z');
  });

  it('refuses a card gone, a reference page, or one changed since the check read it', async () => {
    const { quiet, outbox, stored } = await seeded([
      row('deleted', { deleted_at: READ_AT }),
      row('page', { type: 'reference' }),
      row('synced', { updated_at: '2026-10-28T11:00:00.000Z' }),
      row('reworded', { notes_md: '- If no space: catch the knee' }),
      row('ok'),
    ]);
    const target = (id: string) => ({ id, readAt: READ_AT, before: UNTIDY, after: TIDY });
    const result = await tidyTechniques(
      ['missing', 'deleted', 'page', 'synced', 'reworded', 'ok'].map(target),
      () => CLOCK,
    );
    expect(result.refused).toEqual([
      { id: 'missing', why: 'gone' },
      { id: 'deleted', why: 'gone' },
      { id: 'page', why: 'reference' },
      { id: 'synced', why: 'changed' },
      { id: 'reworded', why: 'changed' },
    ]);
    expect(result.done.map((s) => s.id)).toEqual(['ok']);
    expect(await outbox()).toHaveLength(1);
    expect((await stored('reworded'))?.notes_md).toBe('- If no space: catch the knee');
    expect(quiet.mutations).toBe(1);
  });

  it('nothing to write: no outbox op, no sync nudge', async () => {
    const { quiet, outbox } = await seeded([row('dogfight', { deleted_at: READ_AT })]);
    await tidyTechniques([{ id: 'dogfight', readAt: READ_AT, before: UNTIDY, after: TIDY }]);
    expect(await outbox()).toEqual([]);
    expect(quiet.mutations).toBe(0);
  });
});

describe('undoTidies', () => {
  it('puts the notes back while the card reads as the tidy left it', async () => {
    const { outbox, stored } = await seeded([row('dogfight')]);
    const { done } = await tidyTechniques(
      [{ id: 'dogfight', readAt: READ_AT, before: UNTIDY, after: TIDY }],
      () => CLOCK,
    );
    const undone = await undoTidies(done, () => '2026-10-29T09:00:05.000Z');
    expect(undone).toEqual({
      done: [{ id: 'dogfight', at: '2026-10-29T09:00:05.000Z' }],
      refused: [],
    });
    const after = await stored('dogfight');
    expect(after?.notes_md).toBe(UNTIDY);
    expect(after?.updated_at).toBe('2026-10-29T09:00:05.000Z');
    const ops = await outbox();
    expect(ops).toHaveLength(2);
    expect(ops[1]).toMatchObject({ baseUpdatedAt: CLOCK });
  });

  it('refuses a card edited since the tidy (its words stand) or gone', async () => {
    const { tables, stored } = await seeded([row('dogfight'), row('other')]);
    const { done } = await tidyTechniques(
      ['dogfight', 'other'].map((id) => ({ id, readAt: READ_AT, before: UNTIDY, after: TIDY })),
      () => CLOCK,
    );
    const edited = { ...(await stored('dogfight')), notes_md: `${TIDY}\n- Come up` };
    await tables.techniques?.put(edited as unknown as Record<string, unknown>);
    await tables.techniques?.delete('other');
    const undone = await undoTidies(done, () => '2026-10-29T09:01:00.000Z');
    expect(undone).toEqual({
      done: [],
      refused: [
        { id: 'dogfight', why: 'changed' },
        { id: 'other', why: 'gone' },
      ],
    });
    expect((await stored('dogfight'))?.notes_md).toBe(`${TIDY}\n- Come up`);
  });
});

describe('syncCompleted: a bulk rewrite waits for a finished sync', () => {
  it('online, synced and idle: yes', async () => {
    setSyncEngineForTesting(engine());
    expect(await syncCompleted()).toBe(true);
  });

  it('offline: no, without trying', async () => {
    vi.stubGlobal('navigator', { onLine: false });
    const syncNow = vi.fn(() => Promise.resolve());
    setSyncEngineForTesting(engine({ syncNow }));
    expect(await syncCompleted()).toBe(false);
    expect(syncNow).not.toHaveBeenCalled();
  });

  it('a sync that ends in error, or never ends: no', async () => {
    setSyncEngineForTesting(
      engine({ getStatus: () => ({ state: 'error', pending: 3, deadLettered: 0 }) }),
    );
    expect(await syncCompleted()).toBe(false);
    setSyncEngineForTesting(engine({ syncNow: () => new Promise<void>(() => undefined) }));
    expect(await syncCompleted(20)).toBe(false);
    setSyncEngineForTesting(engine({ syncNow: () => Promise.reject(new Error('boom')) }));
    expect(await syncCompleted()).toBe(false);
  });
});
