/**
 * The deck check's memory (SPEC §5, §7 Library "Find duplicates"): the pairs
 * of cards the owner kept apart ("Keep both"), so a later check never asks
 * about them again. Server-only state in D1 `meta` (key `dedup_keep_pairs`,
 * the JSON of sorted id pairs): the check needs the connection anyway (its
 * judge is the AI), and a synced table would need a migration (owner: none).
 * Session-authed like every /api route; it works without the AI key. A write
 * is compare-and-swap on the stored text, retried a few times, so two
 * devices' patches never overwrite each other.
 */
import { Hono } from 'hono';
import { recordTooBig } from '../db';
import {
  applyKeepPatch,
  KEEP_PAIRS_MAX,
  keepPairsPatchSchema,
  parseKeepPairs,
  type KeepPair,
} from '../../shared/deckCheck';

export const KEEP_PAIRS_KEY = 'dedup_keep_pairs';
/** Read-modify-write rounds before a 409 (another device kept writing). */
export const KEEP_PAIRS_ATTEMPTS = 3;

async function readKeep(db: D1Database): Promise<{ raw: string | null; pairs: KeepPair[] }> {
  const row = await db
    .prepare('SELECT value FROM meta WHERE key = ?')
    .bind(KEEP_PAIRS_KEY)
    .first<{ value: string }>();
  const raw = row?.value ?? null;
  return { raw, pairs: parseKeepPairs(raw) };
}

export const dedupRoutes = new Hono<{ Bindings: Env }>();

dedupRoutes.get('/keep', async (c) => c.json({ pairs: (await readKeep(c.env.DB)).pairs }));

dedupRoutes.put('/keep', async (c) => {
  const parsed = keepPairsPatchSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json({ error: 'body must be {add?, remove?}: arrays of [id, id]' }, 400);
  }
  for (let attempt = 0; attempt < KEEP_PAIRS_ATTEMPTS; attempt += 1) {
    const { raw, pairs } = await readKeep(c.env.DB);
    const next = applyKeepPatch(pairs, parsed.data);
    if (next.length > KEEP_PAIRS_MAX) {
      return c.json({ error: `at most ${KEEP_PAIRS_MAX} kept pairs` }, 413);
    }
    const text = JSON.stringify(next);
    // Ids are uncapped: the list must still fit its one meta row.
    if (recordTooBig([KEEP_PAIRS_KEY, text])) {
      return c.json({ error: "the kept pairs would pass D1's row limit" }, 413);
    }
    const result =
      raw === null
        ? await c.env.DB.prepare('INSERT OR IGNORE INTO meta (key, value) VALUES (?, ?)')
            .bind(KEEP_PAIRS_KEY, text)
            .run()
        : await c.env.DB.prepare('UPDATE meta SET value = ? WHERE key = ? AND value = ?')
            .bind(text, KEEP_PAIRS_KEY, raw)
            .run();
    if (result.meta.changes === 1) return c.json({ pairs: next });
  }
  return c.json({ error: 'The kept pairs changed meanwhile — try again.' }, 409);
});
