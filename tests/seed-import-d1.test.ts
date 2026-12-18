/**
 * POST /api/import/seed against a real D1 (wrangler getPlatformProxy — every
 * migration applied to a throwaway database), SPEC §5.
 *
 * The seed writes every row with INSERT OR REPLACE at a fresh seq — past LWW,
 * revisions, the clamp and the SRS refold — so it only ever fills an EMPTY
 * database. Re-posted to one in use, it used to roll every card back to the
 * seed (newer notes, a Tidy, merges and deletes undone, the SRS schedules
 * reset) on the server and, through the pull, on both devices (max review
 * run 4, worker/routes/content.ts:323).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { applyMutations } from '../src/worker/db';
import { contentRoutes } from '../src/worker/routes/content';
import { D1_QUERIES_PER_INVOCATION } from '../src/shared/constants';
import { countingD1 } from './helpers/countingD1';
import { startLocalD1, type LocalD1 } from './helpers/localD1';

const T1 = '2026-07-01T08:00:00.000Z';
const T2 = '2026-10-30T09:00:00.000Z';

let server: LocalD1 | null = null;

beforeAll(async () => {
  server = await startLocalD1('seed-import');
}, 60_000);

afterAll(async () => {
  await server?.dispose();
});

function db(): D1Database {
  if (server === null) throw new Error('no D1');
  return server.db;
}

const position = {
  id: 'half_guard_bottom',
  name: 'Half Guard Bottom',
  kind: 'position',
  type: null,
  notes_md: '',
  sort_order: 0,
  created_at: T1,
  updated_at: T1,
  deleted_at: null,
};

const technique = {
  id: 'knee_shield',
  position_id: 'half_guard_bottom',
  name: 'Knee Shield',
  type: null,
  leads_to: null,
  trigger: null,
  priority: null,
  cue: null,
  gi_only: 0,
  in_gameplan: 0,
  notes_md: '- The legacy notes',
  sort_order: 0,
  created_at: T1,
  updated_at: T1,
  deleted_at: null,
};

const SEED = { positions: [position], techniques: [technique] };

function postSeed(body: unknown): Promise<Response> {
  return Promise.resolve(
    contentRoutes.request(
      '/import/seed',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      },
      { DB: db() } as unknown as Env,
    ),
  );
}

describe('POST /api/import/seed fills an empty database only', () => {
  it('seeds a fresh database, then refuses to overwrite it once it is in use', async () => {
    const first = await postSeed(SEED);
    expect(first.status).toBe(200);

    // The owner tidies the card on a device: a newer edit through the sync.
    const edit = await applyMutations(
      db(),
      0,
      [
        {
          opId: '01OPSEED00000000000000001',
          table: 'techniques',
          pk: 'knee_shield',
          baseUpdatedAt: T1,
          row: { ...technique, notes_md: '- The tidied notes', updated_at: T2 },
        },
      ],
      T2,
    );
    expect(edit.results).toEqual([{ opId: '01OPSEED00000000000000001', status: 'applied' }]);

    // The same seed posted again is refused, and the edit stays.
    const again = await postSeed(SEED);
    expect(again.status).toBe(409);
    expect(await again.json()).toMatchObject({
      error: expect.stringContaining('already holds data') as unknown,
    });
    const stored = await db()
      .prepare('SELECT notes_md, updated_at FROM techniques WHERE id = ?')
      .bind('knee_shield')
      .first<{ notes_md: string; updated_at: string }>();
    expect(stored).toEqual({ notes_md: '- The tidied notes', updated_at: T2 });
  }, 60_000);
});

describe('the seed is clamped like a push (content.ts:315)', () => {
  let clamped: LocalD1 | null = null;
  beforeAll(async () => {
    clamped = await startLocalD1('seed-clamp');
  }, 60_000);
  afterAll(async () => {
    await clamped?.dispose();
  });

  it('a row stamped far in the future is stored at the import instant', async () => {
    if (clamped === null) throw new Error('no D1');
    const far = new Date(Date.now() + 90 * 60_000).toISOString();
    const before = Date.now();
    const response = await contentRoutes.request(
      '/import/seed',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          positions: [{ ...position, updated_at: far }],
          techniques: [technique],
        }),
      },
      { DB: clamped.db } as unknown as Env,
    );
    expect(response.status).toBe(200);
    const stored = await clamped.db
      .prepare('SELECT updated_at FROM positions WHERE id = ?')
      .bind(position.id)
      .first<{ updated_at: string }>();
    const at = Date.parse(stored?.updated_at ?? '');
    expect(at).toBeGreaterThanOrEqual(before - 1000);
    expect(at).toBeLessThanOrEqual(Date.now());
    // A past instant is kept as sent.
    const kept = await clamped.db
      .prepare('SELECT updated_at FROM techniques WHERE id = ?')
      .bind(technique.id)
      .first<{ updated_at: string }>();
    expect(kept?.updated_at).toBe(T1);
  });
});

describe('the seed goes in as one batch (max review run 4, content.ts:324)', () => {
  let big: LocalD1 | null = null;
  let atomic: LocalD1 | null = null;
  beforeAll(async () => {
    big = await startLocalD1('seed-batch');
    atomic = await startLocalD1('seed-atomic');
  }, 60_000);
  afterAll(async () => {
    await big?.dispose();
    await atomic?.dispose();
  });

  const cards = (count: number, prefix: string) =>
    Array.from({ length: count }, (_, i) => ({
      ...technique,
      id: `${prefix}_${i}`,
      name: `${prefix} ${i}`,
    }));
  const post = (target: D1Database, body: unknown): Promise<Response> =>
    Promise.resolve(
      contentRoutes.request(
        '/import/seed',
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
        },
        { DB: target } as unknown as Env,
      ),
    );

  it('a seed whose write fails leaves the database empty: the import can be run again', async () => {
    if (atomic === null) throw new Error('no D1');
    // A card under a position the seed lacks: its insert fails on the foreign
    // key. Row by row, the position and the first card stayed, and every
    // retry met "already holds data" (409).
    const broken = {
      positions: [position],
      techniques: [technique, { ...technique, id: 'stray', position_id: 'no_such_position' }],
    };
    expect((await post(atomic.db, broken)).status).toBe(500);
    expect((await post(atomic.db, SEED)).status).toBe(200);
    const left = await atomic.db
      .prepare('SELECT (SELECT COUNT(*) FROM positions) + (SELECT COUNT(*) FROM techniques) AS n')
      .first<{ n: number }>();
    expect(left?.n).toBe(2);
  });

  it('550 rows — the real seed’s size — in a handful of D1 calls, under the Free plan’s 50', async () => {
    if (big === null) throw new Error('no D1');
    const counter = countingD1(big.db);
    // 1 position + 274 cards, no srs_state: 274 defaults → 549 rows.
    const response = await post(counter.db, {
      positions: [position],
      techniques: cards(274, 'card'),
    });
    expect(response.status).toBe(200);
    const calls = counter.take();
    expect(calls).toBeLessThanOrEqual(8);
    expect(calls).toBeLessThan(D1_QUERIES_PER_INVOCATION);
    const counts = await big.db
      .prepare(
        `SELECT (SELECT COUNT(*) FROM techniques) AS cards,
                (SELECT COUNT(*) FROM srs_state) AS srs,
                (SELECT COUNT(DISTINCT updated_seq) FROM techniques) AS seqs`,
      )
      .first<{ cards: number; srs: number; seqs: number }>();
    expect(counts).toEqual({ cards: 274, srs: 274, seqs: 274 });
    // The seqs the response reports cover every row written, defaults included.
    const body = (await response.json()) as { cursor: number };
    const top = await big.db
      .prepare(
        `SELECT MAX(s) AS top FROM (
           SELECT MAX(updated_seq) AS s FROM positions UNION ALL
           SELECT MAX(updated_seq) FROM techniques UNION ALL
           SELECT MAX(updated_seq) FROM srs_state)`,
      )
      .first<{ top: number }>();
    expect(body.cursor).toBe(top?.top);
  }, 60_000);
});
