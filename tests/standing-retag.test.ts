/**
 * The Standing retag (owner decision 2026-10-09, SPEC §12, §14): migration
 * 0008 retypes Ankle Pick, Foot Sweep and Single Leg from `sweep` to
 * `takedown`, guarded like the 0006 fill. `applyRetag`
 * (scripts/content/retag-2026-10.ts) is the same change over plain rows, which
 * `scripts/migrate/verify.ts` accepts on top of the seed.
 *
 * - The file: wrangler's own splitter cuts it into one guarded UPDATE per row
 *   and the counter last; no comment carries a quote or a semicolon.
 * - The SQL on a real D1 engine: wrangler's own local D1 (`getPlatformProxy`,
 *   in memory, remote bindings off) with every migration applied in order:
 *   the retag, its seqs and counter, its guards (against `applyRetag`), a
 *   re-apply, the empty database, the pull and a device's pending edit.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getPlatformProxy, unstable_splitSqlQuery, type PlatformProxy } from 'wrangler';
import {
  RETAG_FROM,
  RETAG_POSITION,
  RETAG_TO,
  STANDING_RETAG,
  applyRetag,
} from '../scripts/content/retag-2026-10';
import type { TechniqueRow } from '../src/shared/types';
import { applyMutations, pullChanges } from '../src/worker/db';
import { listDir } from './helpers/walk';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const MIGRATIONS_DIR = path.join(ROOT, 'migrations');
const RETAG_FILE = '0008_standing_takedowns.sql';
const RETAG_SQL = path.join(MIGRATIONS_DIR, RETAG_FILE);
const SEEDED_AT = '2026-07-09T09:45:00.000Z';
const EDITED_AT = '2026-10-09T18:00:00.000Z';
const COUNTER = 100;

const SCENARIOS = ['fresh', 'guards', 'reapply', 'empty', 'sync'] as const;
type Scenario = (typeof SCENARIOS)[number];

let proxy: PlatformProxy<Record<Scenario, D1Database>> | null = null;
let configDir: string | null = null;

function d1(name: Scenario): D1Database {
  if (proxy === null) throw new Error('no D1');
  return proxy.env[name];
}

/** A file applied the way `wrangler d1 migrations apply --local` does: its splitter, one batch. */
async function applySqlFile(db: D1Database, file: string): Promise<void> {
  const statements = unstable_splitSqlQuery(readFileSync(file, 'utf8'));
  await db.batch(statements.map((statement) => db.prepare(statement)));
}

function technique(id: string, over: Partial<TechniqueRow> = {}): TechniqueRow {
  return {
    id,
    position_id: RETAG_POSITION,
    name: id,
    type: RETAG_FROM,
    leads_to: null,
    trigger: null,
    priority: null,
    cue: null,
    gi_only: 0,
    in_gameplan: 1,
    notes_md: `- notes of ${id}`,
    sort_order: 0,
    created_at: SEEDED_AT,
    updated_at: SEEDED_AT,
    deleted_at: null,
    ...over,
  };
}

/** The three targets as the legacy migration seeded them, plus untouched neighbours. */
function seededRows(): TechniqueRow[] {
  return [
    ...STANDING_RETAG.map((entry) => technique(entry.id, { name: entry.name })),
    technique('guard_pull', { name: 'Guard Pull', type: 'transition' }),
    // A sweep under Standing that is not a target stays a sweep.
    technique('stand_up_sweep', { name: 'Stand Up Sweep' }),
    // A target id's twin under another position is not a target.
    technique('hip_bump_sweep', { name: 'Hip Bump Sweep', position_id: 'closed_guard' }),
  ];
}

async function seed(db: D1Database, rows: readonly TechniqueRow[]): Promise<void> {
  const positions = [...new Set(rows.map((row) => row.position_id))];
  let seq = 0;
  const statements = positions.map((id, i) => {
    seq += 1;
    return db
      .prepare(
        `INSERT INTO positions (id, name, kind, type, notes_md, sort_order, created_at, updated_at, updated_seq, deleted_at)
         VALUES (?, ?, 'position', NULL, '', ?, ?, ?, ?, NULL)`,
      )
      .bind(id, id, i, SEEDED_AT, SEEDED_AT, seq);
  });
  for (const t of rows) {
    seq += 1;
    statements.push(
      db
        .prepare(
          `INSERT INTO techniques (id, position_id, name, type, leads_to, trigger, priority, cue, gi_only,
             in_gameplan, notes_md, sort_order, created_at, updated_at, updated_seq, deleted_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          t.id,
          t.position_id,
          t.name,
          t.type,
          t.leads_to,
          t.trigger,
          t.priority,
          t.cue,
          t.gi_only,
          t.in_gameplan,
          t.notes_md,
          t.sort_order,
          t.created_at,
          t.updated_at,
          seq,
          t.deleted_at,
        ),
    );
  }
  expect(seq).toBeLessThan(COUNTER);
  statements.push(
    db.prepare("UPDATE meta SET value = ? WHERE key = 'change_seq'").bind(String(COUNTER)),
  );
  await db.batch(statements);
}

interface Snapshot {
  id: string;
  name: string;
  position_id: string;
  type: string | null;
  updated_at: string;
  updated_seq: number;
  deleted_at: string | null;
}

async function snapshot(db: D1Database): Promise<Map<string, Snapshot>> {
  const { results } = await db
    .prepare(
      'SELECT id, name, position_id, type, updated_at, updated_seq, deleted_at FROM techniques ORDER BY id',
    )
    .all<Snapshot>();
  return new Map(results.map((row) => [row.id, row]));
}

async function changeSeq(db: D1Database): Promise<number> {
  const row = await db
    .prepare("SELECT CAST(value AS INTEGER) AS n FROM meta WHERE key = 'change_seq'")
    .first<{ n: number }>();
  return row?.n ?? -1;
}

async function revisionCount(db: D1Database): Promise<number> {
  const row = await db.prepare('SELECT COUNT(*) AS n FROM revisions').first<{ n: number }>();
  return row?.n ?? -1;
}

function changedIds(before: Map<string, Snapshot>, after: Map<string, Snapshot>): string[] {
  return [...after.values()]
    .filter((row) => JSON.stringify(row) !== JSON.stringify(before.get(row.id)))
    .map((row) => row.id)
    .sort();
}

beforeAll(async () => {
  // A throwaway config (one local D1 per scenario) in a temp dir: nothing is
  // persisted, no .env is read, and no binding can reach a remote database.
  configDir = mkdtempSync(path.join(tmpdir(), 'standing-retag-'));
  const configPath = path.join(configDir, 'wrangler.json');
  writeFileSync(
    configPath,
    JSON.stringify({
      name: 'standing-retag-test',
      compatibility_date: '2026-04-26', // wrangler.jsonc's
      d1_databases: SCENARIOS.map((name) => ({
        binding: name,
        database_name: `standing-retag-${name}`,
        database_id: `standing-retag-${name}`,
      })),
    }),
  );
  proxy = await getPlatformProxy<Record<Scenario, D1Database>>({
    configPath,
    persist: false,
    remoteBindings: false,
    envFiles: [],
  });
  // Every migration in order, as a fresh `migrations apply` runs them: 0008
  // meets an empty table there (its own no-op case, below).
  const files = listDir(MIGRATIONS_DIR)
    .filter((name) => /^\d{4}_.*\.sql$/.test(name))
    .sort();
  // Later migrations are schema only (0009: offmat_entries, 0010:
  // rule_review_log) and never touch
  // the three rows, so the retag runs among every migration as `apply` would.
  expect(files).toContain(RETAG_FILE);
  for (const name of SCENARIOS) {
    for (const file of files) await applySqlFile(d1(name), path.join(MIGRATIONS_DIR, file));
  }
}, 60_000);

afterAll(async () => {
  await proxy?.dispose();
  if (configDir !== null) rmSync(configDir, { recursive: true, force: true });
});

describe('the file: migrations/0008_standing_takedowns.sql', () => {
  const sql = readFileSync(RETAG_SQL, 'utf8');

  it("wrangler's own splitter cuts it into one guarded UPDATE per target, the counter last", () => {
    const statements = unstable_splitSqlQuery(sql);
    expect(statements).toHaveLength(STANDING_RETAG.length + 1);
    STANDING_RETAG.forEach((entry, i) => {
      const statement = statements[i] ?? '';
      expect(statement).toMatch(/^UPDATE techniques\b/);
      expect(statement).toContain(`SET type = '${RETAG_TO}'`);
      expect(statement).toContain(`WHERE id = '${entry.id}'`);
      expect(statement).toContain('AND deleted_at IS NULL');
      expect(statement).toContain(`AND name = '${entry.name}'`);
      expect(statement).toContain(`AND position_id = '${RETAG_POSITION}'`);
      expect(statement).toContain(`AND type = '${RETAG_FROM}'`);
      // updated_at is never written; no revision either.
      expect(statement).not.toContain('updated_at =');
    });
    expect(statements.at(-1)).toMatch(/^UPDATE meta\b[\s\S]*WHERE key = 'change_seq'$/);
    expect(sql).not.toMatch(/INSERT INTO revisions/i);
  });

  it('no comment carries a quote or a semicolon (a naive splitter cuts where wrangler does)', () => {
    const comments = sql.split('\n').filter((line) => line.trimStart().startsWith('--'));
    expect(comments.length).toBeGreaterThan(10);
    for (const line of comments) expect(line, line).not.toMatch(/['";]/);
    const naive = sql
      .split(';')
      .map((part) =>
        part
          .split('\n')
          .filter((line) => !line.trimStart().startsWith('--'))
          .join('\n')
          .trim(),
      )
      .filter((part) => part !== '');
    expect(naive).toEqual(unstable_splitSqlQuery(sql).map((s) => s.replace(/;$/, '').trim()));
  });
});

describe('the SQL on D1 (wrangler getPlatformProxy, the engine of wrangler d1 --local)', () => {
  it('on an empty database (schema only, as a fresh migrations apply runs it) it is a no-op', async () => {
    const db = d1('empty');
    expect((await snapshot(db)).size).toBe(0);
    await applySqlFile(db, RETAG_SQL);
    expect((await snapshot(db)).size).toBe(0);
    expect(await changeSeq(db)).toBe(0);
  });

  it('retypes the three rows: distinct consecutive seqs above the old counter, the counter raised to the last; updated_at untouched; no revision', async () => {
    const db = d1('fresh');
    const rows = seededRows();
    await seed(db, rows);
    const before = await snapshot(db);
    await applySqlFile(db, RETAG_SQL);
    const after = await snapshot(db);

    const targets = STANDING_RETAG.map((entry) => entry.id).sort();
    expect(changedIds(before, after)).toEqual(targets);
    const seqs = STANDING_RETAG.map((entry) => after.get(entry.id)?.updated_seq ?? 0);
    expect(seqs).toEqual([COUNTER + 1, COUNTER + 2, COUNTER + 3]);
    expect(await changeSeq(db)).toBe(COUNTER + 3);
    for (const id of targets) {
      expect(after.get(id)).toMatchObject({ type: RETAG_TO, updated_at: SEEDED_AT });
    }
    expect(await revisionCount(db)).toBe(0);
    // The SQL and its pure mirror agree, row for row.
    const expected = applyRetag(rows);
    for (const row of expected) expect(after.get(row.id)?.type, row.id).toBe(row.type);
  });

  it('guards: a retyped, renamed, moved or deleted target is left as it is — and applyRetag agrees', async () => {
    const db = d1('guards');
    const rows: TechniqueRow[] = [
      // The owner already retyped it in the editor.
      technique('ankle_pick', { name: 'Ankle Pick', type: 'takedown' }),
      // Renamed since (the id never changes): left for the owner.
      technique('foot_sweep', { name: 'De Ashi Barai' }),
      // Moved to another position.
      technique('single_leg', { name: 'Single Leg', position_id: 'wrestling' }),
      // A tombstone stays a tombstone.
      technique('stand_up_sweep', { name: 'Stand Up Sweep', deleted_at: SEEDED_AT }),
    ];
    await seed(db, rows);
    const before = await snapshot(db);
    await applySqlFile(db, RETAG_SQL);
    expect(changedIds(before, await snapshot(db))).toEqual([]);
    expect(await changeSeq(db)).toBe(COUNTER);
    expect(applyRetag(rows)).toEqual(rows);

    // A blank type and other casings are not `sweep` either.
    const odd = [
      technique('ankle_pick', { name: 'Ankle Pick', type: null }),
      technique('foot_sweep', { name: 'Foot Sweep', type: 'Sweep' }),
      technique('single_leg', { name: 'Single Leg', type: ' sweep' }),
    ];
    expect(applyRetag(odd)).toEqual(odd);
  });

  it('re-applied, it changes nothing: no row, no seq, not the counter', async () => {
    const db = d1('reapply');
    await seed(db, seededRows());
    await applySqlFile(db, RETAG_SQL);
    const once = await snapshot(db);
    const counter = await changeSeq(db);
    await applySqlFile(db, RETAG_SQL);
    expect(changedIds(once, await snapshot(db))).toEqual([]);
    expect(await changeSeq(db)).toBe(counter);
  });

  it("sync: a device at the old cursor pulls exactly the three rows; a device's pending edit still wins, with no conflict or revision", async () => {
    const db = d1('sync');
    const rows = seededRows();
    await seed(db, rows);
    await applySqlFile(db, RETAG_SQL);

    // Every device's cursor is <= the old counter: its next pull is the retag.
    const pulled = await pullChanges(db, COUNTER);
    expect(Object.keys(pulled)).toEqual(['techniques']);
    expect((pulled.techniques ?? []).map((r) => r.id).sort()).toEqual(
      STANDING_RETAG.map((entry) => entry.id).sort(),
    );
    expect((pulled.techniques ?? []).every((r) => r.type === RETAG_TO)).toBe(true);

    // A device edited Foot Sweep offline (notes only) before it saw the retag:
    // its op carries a newer updated_at and the base it last saw, so it wins
    // the LWW and the row keeps the type the device holds (sweep).
    const seeded = rows.find((r) => r.id === 'foot_sweep');
    if (seeded === undefined) throw new Error('foot_sweep expected');
    const edited: TechniqueRow = { ...seeded, notes_md: 'edited offline', updated_at: EDITED_AT };
    const response = await applyMutations(
      db,
      COUNTER,
      [
        {
          opId: '01J0000000000000000000RETAG',
          table: 'techniques',
          pk: edited.id,
          row: edited,
          baseUpdatedAt: SEEDED_AT,
        },
      ],
      EDITED_AT,
    );
    expect(response.results).toEqual([{ opId: '01J0000000000000000000RETAG', status: 'applied' }]);
    expect(response.conflicts).toEqual([]);
    expect(await revisionCount(db)).toBe(0);
    const row = (await snapshot(db)).get('foot_sweep');
    expect(row).toMatchObject({ type: RETAG_FROM, updated_at: EDITED_AT });
    expect(row?.updated_seq ?? 0).toBeGreaterThan(COUNTER + 3);
    // The other two keep the retag.
    const after = await snapshot(db);
    expect(after.get('ankle_pick')?.type).toBe(RETAG_TO);
    expect(after.get('single_leg')?.type).toBe(RETAG_TO);
  });
});
