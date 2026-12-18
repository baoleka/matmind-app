/**
 * `weekly_themes` on a real D1 (wrangler getPlatformProxy — the engine of
 * `wrangler d1 --local`): migration 0007, the worker's column map, the strict
 * push schema and the NO_REVISION_TABLES LWW (SPEC §3, §4 step 5). Every
 * migration is applied in order to a throwaway, non-persisted database.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getPlatformProxy, unstable_splitSqlQuery, type PlatformProxy } from 'wrangler';
import type { SyncMutation } from '../src/shared/types';
import { applyMutations, pullChanges } from '../src/worker/db';
import { listDir } from './helpers/walk';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const MIGRATIONS_DIR = path.join(ROOT, 'migrations');
const NOW = '2026-10-05T09:00:00.000Z';
const WEEK = '2026-10-05';

let proxy: PlatformProxy<{ DB: D1Database }> | null = null;
let configDir: string | null = null;

function db(): D1Database {
  if (proxy === null) throw new Error('no D1');
  return proxy.env.DB;
}

function pick(opId: string, positionIds: string, updatedAt: string, base: string | null = null) {
  const mutation: SyncMutation = {
    opId,
    table: 'weekly_themes',
    pk: WEEK,
    row: { week_start: WEEK, position_ids: positionIds, updated_at: updatedAt },
    baseUpdatedAt: base,
  };
  return mutation;
}

async function stored(): Promise<{ position_ids: string; updated_at: string } | null> {
  return db()
    .prepare('SELECT position_ids, updated_at FROM weekly_themes WHERE week_start = ?')
    .bind(WEEK)
    .first<{ position_ids: string; updated_at: string }>();
}

async function revisionCount(): Promise<number> {
  const row = await db().prepare('SELECT COUNT(*) AS n FROM revisions').first<{ n: number }>();
  return row?.n ?? -1;
}

beforeAll(async () => {
  configDir = mkdtempSync(path.join(tmpdir(), 'weekly-themes-'));
  const configPath = path.join(configDir, 'wrangler.json');
  writeFileSync(
    configPath,
    JSON.stringify({
      name: 'weekly-themes-test',
      compatibility_date: '2026-04-26', // wrangler.jsonc's
      d1_databases: [{ binding: 'DB', database_name: 'weekly-themes', database_id: 'weekly' }],
    }),
  );
  proxy = await getPlatformProxy<{ DB: D1Database }>({
    configPath,
    persist: false,
    remoteBindings: false,
    envFiles: [],
  });
  const files = listDir(MIGRATIONS_DIR)
    .filter((name) => /^\d{4}_.*\.sql$/.test(name))
    .sort();
  expect(files).toContain('0007_weekly_themes.sql');
  for (const name of files) {
    const statements = unstable_splitSqlQuery(
      readFileSync(path.join(MIGRATIONS_DIR, name), 'utf8'),
    );
    await db().batch(statements.map((statement) => db().prepare(statement)));
  }
}, 60_000);

afterAll(async () => {
  await proxy?.dispose();
  if (configDir !== null) rmSync(configDir, { recursive: true, force: true });
});

describe('weekly_themes through the worker (migration 0007)', () => {
  it('a pick is applied, stored verbatim and pulled back with its seq', async () => {
    const response = await applyMutations(
      db(),
      0,
      [pick('01JTHEME0000000000000000A1', '["single_leg_x"]', NOW)],
      NOW,
    );
    expect(response.results).toEqual([{ opId: '01JTHEME0000000000000000A1', status: 'applied' }]);
    expect(response.conflicts).toEqual([]);
    expect(await stored()).toEqual({ position_ids: '["single_leg_x"]', updated_at: NOW });
    const pulled = await pullChanges(db(), 0);
    expect(pulled.weekly_themes).toHaveLength(1);
    expect(pulled.weekly_themes?.[0]).toMatchObject({
      week_start: WEEK,
      position_ids: '["single_leg_x"]',
    });
    expect(typeof pulled.weekly_themes?.[0]?.updated_seq).toBe('number');
  });

  it('a later re-pick replaces the week: no revision, no conflict, even from a stale base', async () => {
    const later = '2026-10-05T10:00:00.000Z';
    const response = await applyMutations(
      db(),
      0,
      [pick('01JTHEME0000000000000000A2', '["back_control","half_guard_top"]', later, null)],
      later,
    );
    expect(response.results[0]?.status).toBe('applied');
    expect(response.conflicts).toEqual([]);
    expect(await stored()).toEqual({
      position_ids: '["back_control","half_guard_top"]',
      updated_at: later,
    });
    expect(await revisionCount()).toBe(0);
  });

  it('an older pick loses silently: acked applied, row unchanged, nothing archived', async () => {
    const before = await stored();
    const response = await applyMutations(
      db(),
      0,
      [pick('01JTHEME0000000000000000A3', '["mount"]', '2026-10-05T08:00:00.000Z')],
      '2026-10-05T10:30:00.000Z',
    );
    expect(response.results[0]?.status).toBe('applied');
    expect(response.conflicts).toEqual([]);
    expect(await stored()).toEqual(before);
    expect(await revisionCount()).toBe(0);
  });

  it('a losing pick gets the WINNING row back, even from a cursor already past it (convergence)', async () => {
    // Device A skipped the winner on an earlier pull (echo-skip: its own pick
    // was pending), so its cursor is past the winner's seq. Its pick then
    // loses the LWW: the response must carry the winner, or A keeps its own
    // pick forever while every other device shows the winner.
    const winner = await stored();
    const response = await applyMutations(
      db(),
      1_000_000,
      [pick('01JTHEME0000000000000000A6', '["mount"]', '2026-10-05T08:30:00.000Z')],
      '2026-10-05T10:45:00.000Z',
    );
    expect(response.results[0]?.status).toBe('applied');
    expect(response.conflicts).toEqual([]);
    expect(response.changes.weekly_themes).toHaveLength(1);
    expect(response.changes.weekly_themes?.[0]).toMatchObject({
      week_start: WEEK,
      position_ids: winner?.position_ids,
      updated_at: winner?.updated_at,
    });
    // The cursor never moves backwards for it.
    expect(response.cursor).toBe(1_000_000);
  });

  it('a TIE (the same updated_at, another list) gets the stored row back too (round-2 F7)', async () => {
    const stored0 = await stored();
    const response = await applyMutations(
      db(),
      1_000_000,
      [pick('01JTHEME0000000000000000A7', '["mount"]', stored0?.updated_at ?? NOW)],
      '2026-10-05T10:50:00.000Z',
    );
    expect(response.results[0]?.status).toBe('applied');
    expect(await stored()).toEqual(stored0); // nothing written
    expect(response.changes.weekly_themes?.[0]).toMatchObject({
      position_ids: stored0?.position_ids,
      updated_at: stored0?.updated_at,
    });
  });

  it('a REPLAYED op whose first response was lost gets the stored row back (round-2 F5)', async () => {
    // A6 lost above, and its response is "lost": the device retries the same op.
    // The marker proves this call takes the REPLAY branch, not a fresh lose.
    const marker = await db()
      .prepare('SELECT 1 AS n FROM applied_ops WHERE op_id = ?')
      .bind('01JTHEME0000000000000000A6')
      .first<{ n: number }>();
    expect(marker?.n).toBe(1);
    const stored0 = await stored();
    const response = await applyMutations(
      db(),
      1_000_000,
      [pick('01JTHEME0000000000000000A6', '["mount"]', '2026-10-05T08:30:00.000Z')],
      '2026-10-05T10:55:00.000Z',
    );
    expect(response.results).toEqual([{ opId: '01JTHEME0000000000000000A6', status: 'applied' }]);
    expect(response.changes.weekly_themes).toHaveLength(1);
    expect(response.changes.weekly_themes?.[0]).toMatchObject({
      position_ids: stored0?.position_ids,
      updated_at: stored0?.updated_at,
    });
    expect(response.cursor).toBe(1_000_000);
  });

  it('a non-canonical list or a non-Monday week is rejected and writes nothing', async () => {
    const before = await stored();
    const bad = pick('01JTHEME0000000000000000A4', '["single_leg_x","back_control"]', NOW);
    const notMonday: SyncMutation = {
      ...pick('01JTHEME0000000000000000A5', '["mount"]', '2026-10-06T09:00:00.000Z'),
      pk: '2026-10-06',
      row: {
        week_start: '2026-10-06',
        position_ids: '["mount"]',
        updated_at: '2026-10-06T09:00:00.000Z',
      },
    };
    const response = await applyMutations(db(), 0, [bad, notMonday], '2026-10-06T09:00:00.000Z');
    expect(response.results.map((r) => r.status)).toEqual(['rejected', 'rejected']);
    expect(await stored()).toEqual(before);
    const other = await db()
      .prepare("SELECT COUNT(*) AS n FROM weekly_themes WHERE week_start <> '2026-10-05'")
      .first<{ n: number }>();
    expect(other?.n).toBe(0);
  });
});
