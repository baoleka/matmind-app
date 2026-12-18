/**
 * A throwaway local D1 for tests that need the real server: wrangler's
 * getPlatformProxy over a temporary config, no persistence, every migration
 * in migrations/ applied in order. `dispose` stops the proxy and removes the
 * temporary directory.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getPlatformProxy, unstable_splitSqlQuery, type PlatformProxy } from 'wrangler';
import { listDir } from './walk';

const MIGRATIONS_DIR = fileURLToPath(new URL('../../migrations', import.meta.url));

export interface LocalD1 {
  db: D1Database;
  dispose: () => Promise<void>;
}

export async function startLocalD1(name: string): Promise<LocalD1> {
  const configDir = mkdtempSync(path.join(tmpdir(), `${name}-`));
  const configPath = path.join(configDir, 'wrangler.json');
  writeFileSync(
    configPath,
    JSON.stringify({
      name,
      compatibility_date: '2026-04-26', // wrangler.jsonc's
      d1_databases: [{ binding: 'DB', database_name: name, database_id: name }],
    }),
  );
  const proxy: PlatformProxy<{ DB: D1Database }> = await getPlatformProxy<{ DB: D1Database }>({
    configPath,
    persist: false,
    remoteBindings: false,
    envFiles: [],
  });
  const db = proxy.env.DB;
  const files = listDir(MIGRATIONS_DIR)
    .filter((file) => /^\d{4}_.*\.sql$/.test(file))
    .sort();
  for (const file of files) {
    const statements = unstable_splitSqlQuery(readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8'));
    await db.batch(statements.map((statement) => db.prepare(statement)));
  }
  return {
    db,
    dispose: async () => {
      await proxy.dispose();
      rmSync(configDir, { recursive: true, force: true });
    },
  };
}
