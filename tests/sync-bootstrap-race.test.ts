/**
 * Bootstrap replaces the mirror with the dump (SPEC §4), so the cursor it
 * writes must be the dump's. Another window that synced while this one was
 * fetching the dump has moved the shared cursor past it, and its rows were
 * just cleared with the mirror: keeping that cursor (`max(local, dump)`) hid
 * them for good — a grade made in the other window vanished and its card read
 * due again (max review run 1, app/sync/engine.ts:625).
 */
import { expect, it } from 'vitest';
import { CATCH_UP_TABLES, CURSOR_KEY } from '../src/app/db/dexie';
import { createSyncEngine } from '../src/app/sync/engine';
import { foldSrs } from '../src/shared/sm2';
import type {
  BootstrapResponse,
  PositionRow,
  SyncRequest,
  SyncResponse,
} from '../src/shared/types';
import { memorySyncDb } from './helpers/memorySyncDb';

const T1 = '2026-10-30T08:00:00.000Z';

const position = (id: string, seq: number): PositionRow => ({
  id,
  name: id,
  kind: 'position',
  type: null,
  notes_md: '',
  sort_order: 0,
  created_at: T1,
  updated_at: T1,
  deleted_at: null,
  updated_seq: seq,
});

it('rows another window synced during the dump fetch come back on the next pull', async () => {
  const device = memorySyncDb();
  const table = (name: string) => {
    const found = device.tables[name];
    if (found === undefined) throw new Error(`no ${name} table`);
    return found;
  };
  const meta = table('syncMeta');
  const positions = table('positions');
  await meta.put({ key: CURSOR_KEY, value: 400 });
  for (const { key } of CATCH_UP_TABLES) await meta.put({ key, value: T1 });

  const dumped = position('mount', 450); // in the dump, read at change_seq 500
  const later = position('back_control', 501); // window B's sync, after that read
  const engine = createSyncEngine({
    db: device.db,
    // The server: every row past the request's cursor.
    pushSync: (request: SyncRequest): Promise<SyncResponse> =>
      Promise.resolve({
        results: [],
        changes: request.cursor < 501 ? { positions: [later] } : {},
        conflicts: [],
        cursor: Math.max(request.cursor, 501),
      }),
    fetchBootstrap: async (): Promise<BootstrapResponse> => {
      // While this window downloads the dump, window B (same IndexedDB, its
      // own engine) syncs: it stores the row and moves the shared cursor.
      await positions.put(later as unknown as Record<string, unknown>);
      await meta.put({ key: CURSOR_KEY, value: 501 });
      return { cursor: 500, changes: { positions: [dumped] } };
    },
    fold: foldSrs,
    nowIso: () => T1,
    isOnline: () => true,
  });

  await engine.bootstrap();
  // The mirror is the dump, and so is the cursor.
  expect((await meta.get(CURSOR_KEY))?.value).toBe(500);

  await engine.syncNow();
  expect(await positions.get('back_control')).toMatchObject({ updated_seq: 501 });
  expect(await positions.get('mount')).toMatchObject({ updated_seq: 450 });
});
