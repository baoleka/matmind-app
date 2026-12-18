/**
 * The deck check's "Keep both" route (src/worker/routes/dedup.ts, SPEC §5) on
 * a real D1 (wrangler getPlatformProxy, every migration applied to a
 * throwaway database): pairs stored once, in one order, sorted; removals; the
 * size cap; and the compare-and-swap that keeps a concurrent patch.
 */
import { Hono } from 'hono';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { KEEP_PAIRS_MAX } from '../src/shared/deckCheck';
import { dedupRoutes, KEEP_PAIRS_KEY } from '../src/worker/routes/dedup';
import { startLocalD1, type LocalD1 } from './helpers/localD1';

let local: LocalD1 | null = null;

function db(): D1Database {
  if (local === null) throw new Error('no D1');
  return local.db;
}

const app = new Hono<{ Bindings: Env }>().route('/api/dedup', dedupRoutes);

async function call(
  method: 'GET' | 'PUT',
  body?: unknown,
  database: D1Database = db(),
): Promise<{ status: number; json: unknown }> {
  const response = await app.request(
    '/api/dedup/keep',
    {
      method,
      headers: { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    },
    { DB: database } as unknown as Env,
  );
  return { status: response.status, json: await response.json() };
}

beforeAll(async () => {
  local = await startLocalD1('keep-pairs');
}, 60_000);

afterAll(async () => {
  await local?.dispose();
});

beforeEach(async () => {
  await db().prepare('DELETE FROM meta WHERE key = ?').bind(KEEP_PAIRS_KEY).run();
});

describe('GET / PUT /api/dedup/keep', () => {
  it('starts empty; adds in one order, unique, sorted; removes', async () => {
    expect(await call('GET')).toEqual({ status: 200, json: { pairs: [] } });
    const added = await call('PUT', {
      add: [
        ['knee_slide', 'hq_knee_slide'],
        ['a', 'b'],
        ['b', 'a'],
      ],
    });
    expect(added).toEqual({
      status: 200,
      json: {
        pairs: [
          ['a', 'b'],
          ['hq_knee_slide', 'knee_slide'],
        ],
      },
    });
    expect(await call('GET')).toEqual(added);
    expect(await call('PUT', { remove: [['b', 'a']] })).toEqual({
      status: 200,
      json: { pairs: [['hq_knee_slide', 'knee_slide']] },
    });
  });

  it('refuses a malformed body and a set over the cap', async () => {
    expect((await call('PUT', { add: 'nope' })).status).toBe(400);
    const full = Array.from({ length: KEEP_PAIRS_MAX }, (_, i) => [`a${i}`, `b${i}`]);
    await db()
      .prepare('INSERT INTO meta (key, value) VALUES (?, ?)')
      .bind(KEEP_PAIRS_KEY, JSON.stringify(full))
      .run();
    expect((await call('PUT', { add: [['x', 'y']] })).status).toBe(413);
  });

  it('keeps a pair whose ids pass 200 characters; refuses a list past the row limit (run 3)', async () => {
    // Ids are sanitizeId(name), uncapped: a 200 cap refused this pair with a
    // 400 on every try ("That didn't save — check your connection").
    const long = `${'very_long_name_'.repeat(20)}a`;
    const kept = await call('PUT', { add: [[long, 'knee_slide']] });
    expect(kept).toEqual({ status: 200, json: { pairs: [['knee_slide', long].sort()] } });
    // A list that would pass D1's 2 MB row: refused whole, nothing stored.
    const huge = Array.from({ length: 200 }, (_, i) => [`${'x'.repeat(12_000)}${i}`, `y${i}`]);
    expect((await call('PUT', { add: huge })).status).toBe(413);
    expect(await call('GET')).toEqual(kept);
  });

  it('a patch from another device between the read and the write is kept (compare-and-swap)', async () => {
    await call('PUT', { add: [['a', 'b']] });
    // A database whose first UPDATE finds the row changed by another device.
    let raced = false;
    const racing = new Proxy(db(), {
      get(target, property, receiver) {
        if (property !== 'prepare') return Reflect.get(target, property, receiver);
        return (sql: string) => {
          if (raced || !sql.startsWith('UPDATE meta')) return target.prepare(sql);
          raced = true;
          // The other device's write lands first, then this compare-and-swap runs.
          return {
            bind: (...args: unknown[]) => ({
              run: async () => {
                await target
                  .prepare('UPDATE meta SET value = ? WHERE key = ?')
                  .bind(
                    JSON.stringify([
                      ['a', 'b'],
                      ['c', 'd'],
                    ]),
                    KEEP_PAIRS_KEY,
                  )
                  .run();
                return target
                  .prepare(sql)
                  .bind(...args)
                  .run();
              },
            }),
          };
        };
      },
    });
    const result = await call('PUT', { add: [['e', 'f']] }, racing);
    expect(result.status).toBe(200);
    expect(await call('GET')).toEqual({
      status: 200,
      json: {
        pairs: [
          ['a', 'b'],
          ['c', 'd'],
          ['e', 'f'],
        ],
      },
    });
  });
});
