/**
 * app/db/offmat.ts — the off-mat writer, drafts and loaders (SPEC §3
 * offmat_entries, §4): one transaction per call, canonical values only, a
 * pending op per input coalesced, +1 ms past the stored edit, and typed inputs
 * debounced into one write.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setDbForTesting, type MatMindDb } from '../src/app/db/dexie';
import {
  clearSessionDone,
  createCompetition,
  DRAFT_DELAY_MS,
  draftOffmatEntry,
  flushOffmatDraft,
  flushOffmatDrafts,
  loadOffmatRows,
  loadOffmatRowsFrom,
  loadProfileBelt,
  logTimerToWeek,
  markSessionDone,
  pendingDraft,
  registerOffmatFlushReporter,
  resetOffmatDraftsForTesting,
  setCompetitionState,
  setOffmatEntries,
  type OffmatFlushFailure,
} from '../src/app/db/offmat';
import { setSyncEngineForTesting, type SyncEngine } from '../src/app/sync/engine';
import { offmatScopeKind, PLAN_TEXT_MAX } from '../src/shared/offmatEntry';
import type { OffmatEntryRow, OutboxEntry } from '../src/shared/types';
import { memorySyncDb, type MemorySyncTable } from './helpers/memorySyncDb';

const WEEK = '2026-10-26';
const T = new Date('2026-10-27T18:00:00.000Z');

let tables: Record<string, MemorySyncTable>;
let db: MatMindDb;
let notified = 0;
let transactions = 0;

const engine: SyncEngine = {
  triggerSync: () => undefined,
  syncNow: () => Promise.resolve(),
  bootstrap: () => Promise.resolve(),
  signIn: () => Promise.resolve('resumed' as const),
  discardFailed: () => Promise.resolve(),
  noteLocalMutation: () => {
    notified += 1;
  },
  getStatus: () => ({ state: 'idle', pending: 0, deadLettered: 0 }),
  subscribe: () => () => undefined,
  start: () => undefined,
  stop: () => undefined,
};

beforeEach(() => {
  const memory = memorySyncDb();
  tables = memory.tables;
  const inner = memory.db.transaction.bind(memory.db) as (...args: unknown[]) => Promise<void>;
  db = Object.assign(memory.db, {
    transaction: (...args: unknown[]) => {
      transactions += 1;
      return inner(...args);
    },
  }) as MatMindDb;
  setDbForTesting(db);
  setSyncEngineForTesting(engine);
  notified = 0;
  transactions = 0;
});

afterEach(() => {
  resetOffmatDraftsForTesting();
  setDbForTesting(null);
  setSyncEngineForTesting(null);
  vi.useRealTimers();
});

async function rows(): Promise<OffmatEntryRow[]> {
  return (await tables.offmat_entries?.toArray()) as unknown as OffmatEntryRow[];
}
async function outbox(): Promise<OutboxEntry[]> {
  return (await tables.outbox?.toArray()) as unknown as OutboxEntry[];
}
async function stored(key: string, scope = WEEK): Promise<OffmatEntryRow | undefined> {
  return (await tables.offmat_entries?.get([scope, key])) as unknown as OffmatEntryRow | undefined;
}

describe('setOffmatEntries', () => {
  it('writes one row and one outbox op with the tuple pk, then notifies once', async () => {
    expect(await setOffmatEntries([{ scope: WEEK, key: 'rpe.run1', value: 8 }], T)).toBe(1);
    expect(await stored('rpe.run1')).toEqual({
      scope: WEEK,
      key: 'rpe.run1',
      value: '8',
      updated_at: T.toISOString(),
    });
    const ops = await outbox();
    expect(ops).toHaveLength(1);
    expect(ops[0]).toMatchObject({
      table: 'offmat_entries',
      pk: [WEEK, 'rpe.run1'],
      row: { scope: WEEK, key: 'rpe.run1', value: '8', updated_at: T.toISOString() },
      baseUpdatedAt: null,
    });
    expect(notified).toBe(1);
  });

  it('several inputs: ONE transaction, one notification', async () => {
    const n = await setOffmatEntries(
      [
        { scope: WEEK, key: 'weight.fasted', value: 80.7 },
        { scope: WEEK, key: 'weight.afternoon', value: 81.5 },
        { scope: 'profile', key: 'fcmax', value: 186 },
      ],
      T,
    );
    expect(n).toBe(3);
    expect(transactions).toBe(1);
    expect(notified).toBe(1);
    expect((await stored('weight.afternoon'))?.value).toBe('81.5');
  });

  it('an unchanged value, or clearing what was never set, writes nothing', async () => {
    await setOffmatEntries([{ scope: WEEK, key: 'rpe.s1', value: 6 }], T);
    notified = 0;
    expect(await setOffmatEntries([{ scope: WEEK, key: 'rpe.s1', value: 6 }], T)).toBe(0);
    expect(await setOffmatEntries([{ scope: WEEK, key: 'notes', value: null }], T)).toBe(0);
    expect(await setOffmatEntries([{ scope: WEEK, key: 'notes', value: '   ' }], T)).toBe(0);
    expect(await outbox()).toHaveLength(1);
    expect(notified).toBe(0);
  });

  it('clearing a set input writes the JSON null (no tombstone)', async () => {
    await setOffmatEntries([{ scope: WEEK, key: 'deload', value: true }], T);
    const later = new Date(T.getTime() + 60_000);
    expect(await setOffmatEntries([{ scope: WEEK, key: 'deload', value: null }], later)).toBe(1);
    expect((await stored('deload'))?.value).toBe('null');
  });

  it('ifAbsent keeps a logged value, and fills a cleared one', async () => {
    await setOffmatEntries([{ scope: WEEK, key: 'rpe.hiit', value: 10 }], T);
    expect(
      await setOffmatEntries([{ scope: WEEK, key: 'rpe.hiit', value: 9, ifAbsent: true }], T),
    ).toBe(0);
    expect((await stored('rpe.hiit'))?.value).toBe('10');
    const later = new Date(T.getTime() + 1000);
    await setOffmatEntries([{ scope: WEEK, key: 'rpe.hiit', value: null }], later);
    expect(
      await setOffmatEntries([{ scope: WEEK, key: 'rpe.hiit', value: 9, ifAbsent: true }], later),
    ).toBe(1);
    expect((await stored('rpe.hiit'))?.value).toBe('9');
  });

  it('a pending op for the same input is coalesced; another table sharing the outbox key is not', async () => {
    const pkKey = `${WEEK}\u001frpe.run2`;
    await tables.outbox?.put({
      opId: '01JOTHERTABLE0000000000000',
      table: 'weekly_themes',
      pk: 'x',
      row: {},
      baseUpdatedAt: null,
      queuedAt: T.toISOString(),
      pkKey,
    });
    for (const value of [6, 7, 8, 9]) {
      await setOffmatEntries([{ scope: WEEK, key: 'rpe.run2', value }], T);
    }
    const ops = await outbox();
    expect(ops.map((op) => op.table).sort()).toEqual(['offmat_entries', 'weekly_themes']);
    expect(ops.find((op) => op.table === 'offmat_entries')?.row).toMatchObject({ value: '9' });
  });

  it('stamps at least 2 ms past the stored edit (a trailing clock still wins)', async () => {
    const ahead = '2026-10-27T18:10:00.000Z';
    await tables.offmat_entries?.put({
      scope: WEEK,
      key: 'notes',
      value: '"from the desktop"',
      updated_at: ahead,
      updated_seq: 4,
    });
    await setOffmatEntries([{ scope: WEEK, key: 'notes', value: 'from the phone' }], T);
    expect((await stored('notes'))?.updated_at).toBe('2026-10-27T18:10:00.002Z');
    expect((await outbox())[0]?.baseUpdatedAt).toBe(ahead);
  });

  it('a refused value throws a RangeError and writes NOTHING of the call', async () => {
    await expect(
      setOffmatEntries(
        [
          { scope: WEEK, key: 'rpe.s1', value: 5 },
          { scope: WEEK, key: 'rpe.s2', value: 11 },
        ],
        T,
      ),
    ).rejects.toThrow(RangeError);
    expect(await rows()).toEqual([]);
    expect(await outbox()).toEqual([]);
    expect(transactions).toBe(0);
  });
});

describe('defaults never beat a real value (review 1, finding 1)', () => {
  it('an ifAbsent fill with no local row is stamped at the epoch: any real edit anywhere wins', async () => {
    await setOffmatEntries([{ scope: WEEK, key: 'rpe.run1', value: 8, ifAbsent: true }], T);
    expect((await stored('rpe.run1'))?.updated_at).toBe('1970-01-01T00:00:00.000Z');
    expect((await outbox())[0]?.row).toMatchObject({ updated_at: '1970-01-01T00:00:00.000Z' });
  });

  it('over a cleared input it lands 1 ms after the clear, never at now', async () => {
    const cleared = '2026-10-27T17:00:00.000Z';
    await tables.offmat_entries?.put({
      scope: WEEK,
      key: 'rpe.run1',
      value: 'null',
      updated_at: cleared,
      updated_seq: 3,
    });
    await setOffmatEntries([{ scope: WEEK, key: 'rpe.run1', value: 8, ifAbsent: true }], T);
    expect((await stored('rpe.run1'))?.updated_at).toBe('2026-10-27T17:00:00.001Z');
  });

  it('two writes to one input in one call queue one op and count once', async () => {
    const n = await setOffmatEntries(
      [
        { scope: WEEK, key: 'rpe.s1', value: 4 },
        { scope: WEEK, key: 'rpe.s1', value: 5 },
      ],
      T,
    );
    expect(n).toBe(1);
    expect(await outbox()).toHaveLength(1);
    expect((await stored('rpe.s1'))?.value).toBe('5');
  });
});

describe('shortcuts', () => {
  it('markSessionDone ticks the day and a default RPE only when none is logged', async () => {
    await setOffmatEntries([{ scope: WEEK, key: 'rpe.run1', value: 9 }], T);
    await markSessionDone(WEEK, 'run1', 1, 8, T);
    expect((await stored('done.run1'))?.value).toBe('1');
    expect((await stored('rpe.run1'))?.value).toBe('9');
    await markSessionDone(WEEK, 'force2', 6, 7, T);
    expect((await stored('rpe.force2'))?.value).toBe('7');
  });

  it('clearSessionDone unticks and keeps the log', async () => {
    await markSessionDone(WEEK, 'hiit', 3, 9, T);
    await clearSessionDone(WEEK, 'hiit', new Date(T.getTime() + 1000));
    expect((await stored('done.hiit'))?.value).toBe('null');
    expect((await stored('rpe.hiit'))?.value).toBe('9');
  });

  it('logTimerToWeek also files the HIIT rounds and blocks set', async () => {
    await logTimerToWeek(WEEK, 'hiit', 3, 9, { rounds: 10, blocks: 2 }, T);
    expect((await stored('done.hiit'))?.value).toBe('3');
    expect((await stored('hiit.rounds'))?.value).toBe('10');
    expect((await stored('hiit.blocks'))?.value).toBe('2');
    expect(transactions).toBe(1);
  });

  it('logTimerToWeek ticks the session even when the counts fall outside their rules', async () => {
    await logTimerToWeek(WEEK, 'hiit', 3, 9, { rounds: 3, blocks: 5 }, T);
    expect((await stored('done.hiit'))?.value).toBe('3');
    expect(await stored('hiit.rounds')).toBeUndefined();
    expect(await stored('hiit.blocks')).toBeUndefined();
  });

  it('createCompetition writes four rows under a new comp:<ULID> scope; state changes are one row', async () => {
    const scope = await createCompetition(
      { name: 'Autumn Open', date: '2026-11-21', type: 'ibjjf-gi' },
      T,
    );
    expect(offmatScopeKind(scope)).toBe('comp');
    expect((await rows()).filter((r) => r.scope === scope).map((r) => [r.key, r.value])).toEqual([
      ['name', '"Autumn Open"'],
      ['date', '"2026-11-21"'],
      ['type', '"ibjjf-gi"'],
      ['state', '"active"'],
    ]);
    const other = await createCompetition({ name: 'B', date: '2026-12-05', type: 'jjif' }, T);
    expect(other).not.toBe(scope);
    expect(await setCompetitionState(scope, 'archived', new Date(T.getTime() + 1))).toBe(1);
    expect((await stored('state', scope))?.value).toBe('"archived"');
  });
});

describe('drafts', () => {
  it('waits for typing to rest, writes the last value once, under the scope it was typed in', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(T);
    draftOffmatEntry({ scope: WEEK, key: 'notes', value: 'Fel' });
    draftOffmatEntry({ scope: WEEK, key: 'notes', value: 'Felt sharp' });
    expect(pendingDraft(WEEK, 'notes')?.value).toBe('Felt sharp');
    await vi.advanceTimersByTimeAsync(DRAFT_DELAY_MS - 10);
    expect(await rows()).toEqual([]);
    await vi.advanceTimersByTimeAsync(20);
    expect((await stored('notes'))?.value).toBe('"Felt sharp"');
    expect(await outbox()).toHaveLength(1);
    expect(pendingDraft(WEEK, 'notes')).toBeNull();
  });

  it('flushOffmatDrafts writes every waiting draft at once', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(T);
    draftOffmatEntry({ scope: WEEK, key: 'notes', value: 'Week note' });
    draftOffmatEntry({ scope: '2026-11-02', key: 'notes', value: 'Next week' });
    await flushOffmatDrafts();
    expect((await stored('notes'))?.value).toBe('"Week note"');
    expect((await stored('notes', '2026-11-02'))?.value).toBe('"Next week"');
    expect(transactions).toBe(1);
    await vi.advanceTimersByTimeAsync(DRAFT_DELAY_MS * 2);
    expect(transactions).toBe(1);
  });
});

describe('drafts survive what goes wrong (review 1, findings 2–4)', () => {
  const COMP = 'comp:01JBQ8Z9K3M4N5P6Q7R8S9T0VW';

  it('a refused draft is dropped alone: the valid draft beside it is written', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    draftOffmatEntry({ scope: WEEK, key: 'notes', value: 'Left knee sore, skip hills' });
    draftOffmatEntry({ scope: COMP, key: 'plan.entry', value: 'x'.repeat(PLAN_TEXT_MAX + 1) });
    await flushOffmatDrafts();
    expect((await stored('notes'))?.value).toBe('"Left knee sore, skip hills"');
    expect(pendingDraft(COMP, 'plan.entry')).toBeNull();
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it('a failed write keeps every draft for the next flush', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const inner = db.transaction.bind(db);
    let fail = true;
    Object.assign(db, {
      transaction: (...args: unknown[]) =>
        fail
          ? Promise.reject(new Error('QuotaExceededError (simulated)'))
          : (inner as (...a: unknown[]) => Promise<void>)(...args),
    });
    draftOffmatEntry({ scope: WEEK, key: 'notes', value: 'Week note' });
    draftOffmatEntry({ scope: COMP, key: 'result', value: 'Bronze' });
    await flushOffmatDrafts();
    expect(pendingDraft(WEEK, 'notes')?.value).toBe('Week note');
    expect(pendingDraft(COMP, 'result')?.value).toBe('Bronze');
    fail = false;
    await flushOffmatDrafts();
    expect((await stored('notes'))?.value).toBe('"Week note"');
    expect((await stored('result', COMP))?.value).toBe('"Bronze"');
    expect(pendingDraft(WEEK, 'notes')).toBeNull();
    warn.mockRestore();
  });

  it('while a flush is in flight, the draft still answers for its input', async () => {
    await setOffmatEntries([{ scope: WEEK, key: 'notes', value: 'old' }], T);
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const inner = db.transaction.bind(db) as (...a: unknown[]) => Promise<void>;
    Object.assign(db, {
      transaction: async (...args: unknown[]) => {
        await gate;
        return inner(...args);
      },
    });
    draftOffmatEntry({ scope: WEEK, key: 'notes', value: 'new text' });
    const flushing = flushOffmatDrafts();
    expect(pendingDraft(WEEK, 'notes')?.value).toBe('new text');
    release();
    await flushing;
    expect(pendingDraft(WEEK, 'notes')).toBeNull();
    expect((await stored('notes'))?.value).toBe('"new text"');
  });

  it('a draft typed during an in-flight flush is kept for the next one', async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const inner = db.transaction.bind(db) as (...a: unknown[]) => Promise<void>;
    Object.assign(db, {
      transaction: async (...args: unknown[]) => {
        await gate;
        return inner(...args);
      },
    });
    draftOffmatEntry({ scope: WEEK, key: 'notes', value: 'first' });
    const flushing = flushOffmatDrafts();
    draftOffmatEntry({ scope: WEEK, key: 'notes', value: 'first, then more' });
    release();
    await flushing;
    expect(pendingDraft(WEEK, 'notes')?.value).toBe('first, then more');
    await flushOffmatDrafts();
    expect((await stored('notes'))?.value).toBe('"first, then more"');
  });

  it('a direct write to a drafted input drops the older draft', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(T);
    await setOffmatEntries([{ scope: WEEK, key: 'notes', value: 'old note' }]);
    draftOffmatEntry({ scope: WEEK, key: 'notes', value: 'old note, edited' });
    vi.setSystemTime(new Date(T.getTime() + 200));
    await setOffmatEntries([{ scope: WEEK, key: 'notes', value: null }]); // "Clear"
    await vi.advanceTimersByTimeAsync(DRAFT_DELAY_MS * 2);
    expect((await stored('notes'))?.value).toBe('null');
    expect(pendingDraft(WEEK, 'notes')).toBeNull();
  });

  it('each draft keeps the scope it was typed under (the view moved on in between)', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(T);
    draftOffmatEntry({ scope: WEEK, key: 'notes', value: 'This week' });
    draftOffmatEntry({ scope: '2026-11-02', key: 'notes', value: 'Next week' });
    await vi.advanceTimersByTimeAsync(DRAFT_DELAY_MS + 10);
    expect((await stored('notes'))?.value).toBe('"This week"');
    expect((await stored('notes', '2026-11-02'))?.value).toBe('"Next week"');
  });
});

describe('review 3: a default never ties, drafts never vanish', () => {
  const failing = () => {
    const inner = db.transaction.bind(db) as (...a: unknown[]) => Promise<void>;
    const state = { fail: true };
    Object.assign(db, {
      transaction: (...args: unknown[]) =>
        state.fail ? Promise.reject(new Error('QuotaExceededError (simulated)')) : inner(...args),
    });
    return state;
  };

  it('over a clear, a real edit lands 2 ms after it and a default 1 ms after: never a tie', async () => {
    // A clear from a device whose clock runs ahead of this one.
    const cleared = '2026-10-27T18:03:00.000Z';
    for (const key of ['rpe.run1', 'rpe.run2']) {
      await tables.offmat_entries?.put({
        scope: WEEK,
        key,
        value: 'null',
        updated_at: cleared,
        updated_seq: 3,
      });
    }
    await setOffmatEntries([{ scope: WEEK, key: 'rpe.run1', value: 7 }], T);
    await setOffmatEntries([{ scope: WEEK, key: 'rpe.run2', value: 8, ifAbsent: true }], T);
    expect((await stored('rpe.run1'))?.updated_at).toBe('2026-10-27T18:03:00.002Z');
    expect((await stored('rpe.run2'))?.updated_at).toBe('2026-10-27T18:03:00.001Z');
  });

  it('a default yields to a typed value still waiting for its write: the draft is kept and lands', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(T);
    draftOffmatEntry({ scope: WEEK, key: 'rpe.run1', value: 6 });
    await markSessionDone(WEEK, 'run1', 1, 8);
    expect(pendingDraft(WEEK, 'rpe.run1')?.value).toBe(6);
    await vi.advanceTimersByTimeAsync(DRAFT_DELAY_MS * 2);
    expect((await stored('rpe.run1'))?.value).toBe('6');
    expect((await stored('done.run1'))?.value).toBe('1');
  });

  it('logTimerToWeek with counts that are no numbers (NaN, ±Infinity) still ticks the session', async () => {
    const weeks = ['2026-10-26', '2026-11-02', '2026-11-09'];
    const counts = [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY];
    for (const [i, rounds] of counts.entries()) {
      const monday = weeks[i] ?? WEEK;
      await logTimerToWeek(monday, 'hiit', 3, 9, { rounds, blocks: 2 }, T);
      expect((await stored('done.hiit', monday))?.value).toBe('3');
      expect(await stored('hiit.rounds', monday)).toBeUndefined();
      expect((await stored('hiit.blocks', monday))?.value).toBe('2');
    }
  });

  it('a draft whose write failed is tried again by itself, without waiting for a blur', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    vi.useFakeTimers();
    vi.setSystemTime(T);
    const state = failing();
    draftOffmatEntry({ scope: WEEK, key: 'notes', value: 'Left knee sore' });
    await vi.advanceTimersByTimeAsync(DRAFT_DELAY_MS + 10); // its write fails
    expect(await stored('notes')).toBeUndefined();
    state.fail = false;
    await vi.advanceTimersByTimeAsync(60_000);
    expect((await stored('notes'))?.value).toBe('"Left knee sore"');
    expect(pendingDraft(WEEK, 'notes')).toBeNull();
    warn.mockRestore();
  });

  it('a direct write that fails gives back the draft it replaced, which is then written', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    vi.useFakeTimers();
    vi.setSystemTime(T);
    await setOffmatEntries([{ scope: WEEK, key: 'notes', value: 'old' }]);
    draftOffmatEntry({ scope: WEEK, key: 'notes', value: 'typed, not saved yet' });
    const state = failing();
    await expect(
      setOffmatEntries([{ scope: WEEK, key: 'notes', value: 'from a button' }]),
    ).rejects.toThrow();
    expect(pendingDraft(WEEK, 'notes')?.value).toBe('typed, not saved yet');
    state.fail = false;
    await vi.advanceTimersByTimeAsync(60_000);
    expect((await stored('notes'))?.value).toBe('"typed, not saved yet"');
    warn.mockRestore();
  });

  it('flushes of one draft at once share ONE write: a week change still leaves six retries (review 4)', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    vi.useFakeTimers();
    vi.setSystemTime(T);
    const tries: number[] = [];
    Object.assign(db, {
      transaction: () => {
        tries.push(Date.now());
        return Promise.reject(new Error('QuotaExceededError (simulated)'));
      },
    });
    draftOffmatEntry({ scope: WEEK, key: 'weight.fasted', value: 80.7 }, { hold: true });
    // The screen's week-change flush and the field's unmount flush, together.
    const results = await Promise.all([
      flushOffmatDrafts(),
      flushOffmatDraft(WEEK, 'weight.fasted'),
    ]);
    expect(results).toEqual([false, false]);
    expect(tries).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(tries.slice(1).map((t) => (t - T.getTime()) / 1000)).toEqual([
      1.4, 4.2, 9.8, 21, 43.4, 73.4,
    ]);
    warn.mockRestore();
  });

  it('…unless a newer draft was typed meanwhile: that one wins', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    await setOffmatEntries([{ scope: WEEK, key: 'notes', value: 'old' }], T);
    draftOffmatEntry({ scope: WEEK, key: 'notes', value: 'typed first' });
    let reject: (error: Error) => void = () => undefined;
    Object.assign(db, {
      transaction: () =>
        new Promise<void>((_, fail) => {
          reject = fail;
        }),
    });
    const direct = setOffmatEntries([{ scope: WEEK, key: 'notes', value: 'from a button' }]);
    draftOffmatEntry({ scope: WEEK, key: 'notes', value: 'typed after the button' });
    reject(new Error('AbortError (simulated)'));
    await expect(direct).rejects.toThrow();
    expect(pendingDraft(WEEK, 'notes')?.value).toBe('typed after the button');
    warn.mockRestore();
  });
});

describe('a failed or refused flush is told, whoever asked for it (max review run 2, offmat.ts:298 and :355)', () => {
  const failing = () => {
    const inner = db.transaction.bind(db) as (...a: unknown[]) => Promise<void>;
    const state = { fail: true };
    Object.assign(db, {
      transaction: (...args: unknown[]) =>
        state.fail ? Promise.reject(new Error('QuotaExceededError (simulated)')) : inner(...args),
    });
    return state;
  };
  /** The reporter, as the screen registers it: every failure it is told, in order. */
  const told = (): { failures: OffmatFlushFailure[]; off: () => void } => {
    const failures: OffmatFlushFailure[] = [];
    const off = registerOffmatFlushReporter((failure) => failures.push(failure));
    return { failures, off };
  };

  it('the rest write of typed notes fails — no blur, the field gone: told once; its own retries stay quiet', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    vi.useFakeTimers();
    vi.setSystemTime(T);
    const { failures, off } = told();
    try {
      failing();
      draftOffmatEntry({ scope: WEEK, key: 'notes', value: 'Knee sore' });
      await vi.advanceTimersByTimeAsync(DRAFT_DELAY_MS + 10);
      expect(failures).toEqual(['failed']);
      await vi.advanceTimersByTimeAsync(10 * 60_000); // six retries, all failing
      expect(failures).toEqual(['failed']);
      // A week change, the page hiding: asked again, told again.
      expect(await flushOffmatDrafts()).toBe(false);
      expect(failures).toEqual(['failed', 'failed']);
    } finally {
      off();
      warn.mockRestore();
    }
  });

  it('a draft its rule refuses: dropped (decided), and the flush says it was not saved', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { failures, off } = told();
    try {
      draftOffmatEntry({ scope: WEEK, key: 'notes', value: 'x'.repeat(10_000) }, { hold: true });
      expect(await flushOffmatDraft(WEEK, 'notes')).toBe(false);
      expect(pendingDraft(WEEK, 'notes')).toBeNull();
      expect(failures).toEqual(['refused']);
      expect(await stored('notes')).toBeUndefined();
    } finally {
      off();
      warn.mockRestore();
    }
  });

  it('a write that lands tells nothing', async () => {
    const { failures, off } = told();
    try {
      draftOffmatEntry({ scope: WEEK, key: 'notes', value: 'Fine' }, { hold: true });
      expect(await flushOffmatDrafts()).toBe(true);
      expect(failures).toEqual([]);
    } finally {
      off();
    }
  });
});

describe('loaders', () => {
  it('loadOffmatRowsFrom(monday): that week, later weeks, competitions and the profile', async () => {
    await setOffmatEntries(
      [
        { scope: '2026-10-19', key: 'rpe.s1', value: 5 },
        { scope: WEEK, key: 'rpe.s1', value: 6 },
        { scope: '2026-11-02', key: 'rpe.s1', value: 7 },
        { scope: 'profile', key: 'spar', value: 's4' },
      ],
      T,
    );
    const comp = await createCompetition({ name: 'C', date: '2026-11-21', type: 'fj-open' }, T);
    const from = (await loadOffmatRowsFrom(WEEK)).map((r) => r.scope);
    expect(new Set(from)).toEqual(new Set([WEEK, '2026-11-02', comp, 'profile']));
    expect(await loadOffmatRows()).toHaveLength(8);
  });

  it('loadProfileBelt: the belt picked; null when never picked, cleared, or not one it knows', async () => {
    expect(await loadProfileBelt()).toBeNull();
    const pick = (value: string | null, minute: number) =>
      setOffmatEntries(
        [{ scope: 'profile', key: 'belt', value }],
        new Date(T.getTime() + minute * 60_000),
      );
    await pick('purple', 0);
    expect(await loadProfileBelt()).toBe('purple');
    await pick('black', 1);
    expect(await loadProfileBelt()).toBe('black');
    await pick(null, 2);
    expect(await loadProfileBelt()).toBeNull();
    // A newer version's belt, pulled by this one: no belt, never a wrong one.
    await db.offmat_entries.put({
      scope: 'profile',
      key: 'belt',
      value: '"coral"',
      updated_at: T.toISOString(),
      updated_seq: 1,
    });
    expect(await loadProfileBelt()).toBeNull();
  });
});
