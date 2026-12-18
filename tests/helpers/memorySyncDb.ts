/**
 * Every table the sync engine and the repo touch, in memory: the mirrors
 * (keyed like Dexie, `pkToKey(rowPk(table, row))`), the outbox, the dead
 * letters and syncMeta, with the queries they run (`get`, `bulkGet`, `put`,
 * `bulkPut`, `clear`, `count`, `toArray`, `orderBy`, `where().equals()` /
 * `.aboveOrEqual()`). Rows are cloned in and out, like IndexedDB. Lets one
 * test drive the REAL `createSyncEngine` and the REAL `recordReview` over the
 * same database (install it with `setDbForTesting`).
 */
import { pkToKey, rowPk, type AnySyncRow, type MatMindDb } from '../../src/app/db/dexie';
import { SYNC_TABLE_NAMES } from '../../src/shared/constants';

type Row = Record<string, unknown>;

export interface MemoryTable {
  rows: Map<string, Row>;
}

function memoryTable(keyOf: (row: Row) => string) {
  const rows = new Map<string, Row>();
  const all = (): Row[] => [...rows.values()].map((row) => structuredClone(row));
  const keyFor = (key: unknown): string =>
    typeof key === 'string' ? key : pkToKey(key as [string, string]);
  return {
    rows,
    get: (key: unknown) => {
      const row = rows.get(keyFor(key));
      return Promise.resolve(row === undefined ? undefined : structuredClone(row));
    },
    bulkGet: (keys: readonly unknown[]) =>
      Promise.resolve(
        keys.map((key) => {
          const row = rows.get(keyFor(key));
          return row === undefined ? undefined : structuredClone(row);
        }),
      ),
    put: (row: Row) => {
      rows.set(keyOf(row), structuredClone(row));
      return Promise.resolve();
    },
    bulkPut: (list: readonly Row[]) => {
      for (const row of list) rows.set(keyOf(row), structuredClone(row));
      return Promise.resolve();
    },
    delete: (key: string) => {
      rows.delete(key);
      return Promise.resolve();
    },
    bulkDelete: (keys: readonly string[]) => {
      for (const key of keys) rows.delete(key);
      return Promise.resolve();
    },
    clear: () => {
      rows.clear();
      return Promise.resolve();
    },
    count: () => Promise.resolve(rows.size),
    toArray: () => Promise.resolve(all()),
    orderBy: (field: string) => ({
      toArray: () =>
        Promise.resolve(all().sort((a, b) => (String(a[field]) < String(b[field]) ? -1 : 1))),
    }),
    where: (field: string) => ({
      equals: (value: unknown) => ({
        toArray: () => Promise.resolve(all().filter((row) => row[field] === value)),
      }),
      aboveOrEqual: (value: string) => ({
        toArray: () => Promise.resolve(all().filter((row) => String(row[field]) >= value)),
      }),
    }),
  };
}

export type MemorySyncTable = ReturnType<typeof memoryTable>;

/** The database, and its tables by name (the mirrors, `outbox`, `deadLetter`, `syncMeta`). */
export function memorySyncDb(): { db: MatMindDb; tables: Record<string, MemorySyncTable> } {
  const tables: Record<string, MemorySyncTable> = {};
  for (const name of SYNC_TABLE_NAMES) {
    tables[name] = memoryTable((row) => pkToKey(rowPk(name, row as unknown as AnySyncRow)));
  }
  tables.outbox = memoryTable((row) => String(row.opId));
  tables.deadLetter = memoryTable((row) => String(row.opId));
  tables.syncMeta = memoryTable((row) => String(row.key));
  const db = {
    ...tables,
    table: (name: string) => tables[name],
    transaction: (_mode: string, _tables: unknown, fn: () => Promise<void>) => fn(),
  };
  return { db: db as unknown as MatMindDb, tables };
}
