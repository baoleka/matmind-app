/**
 * Sync-table parity (SPEC §4): the table names spelled out in the zod
 * boundaries match SYNC_TABLE_NAMES exactly. zod strips unknown keys, so a
 * table missing from `syncChangesSchema` would silently drop every pulled row
 * of it (the client parses responses, app/api/client.ts) — with no compile
 * error. Guarded once here for every table, present and future.
 */
import { describe, expect, it } from 'vitest';
import { MUTATION_TABLE_NAMES, SYNC_TABLE_NAMES } from '../src/shared/constants';
import { syncChangesSchema, syncMutationSchema, syncTableNameSchema } from '../src/shared/schemas';

const sorted = (names: Iterable<string>): string[] => [...names].sort();

describe('sync-table parity', () => {
  it('syncChangesSchema has one key per synced table', () => {
    expect(sorted(Object.keys(syncChangesSchema.shape))).toEqual(sorted(SYNC_TABLE_NAMES));
  });

  it('syncTableNameSchema lists every synced table', () => {
    expect(sorted(syncTableNameSchema.options)).toEqual(sorted(SYNC_TABLE_NAMES));
  });

  it('syncMutationSchema accepts a mutation for every client-writable table', () => {
    // zod v4 keeps a refined object's shape: every option names its table.
    const tables = syncMutationSchema.options.map((option) => option.shape.table.value);
    expect(sorted(tables)).toEqual(sorted(MUTATION_TABLE_NAMES));
  });
});
