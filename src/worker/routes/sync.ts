/**
 * POST /api/sync + GET /api/sync/bootstrap (SPEC §4).
 *
 * The request envelope is validated loosely on purpose: only {cursor,
 * mutations: unknown[]} is enforced here, because per-mutation validation
 * happens inside applyMutations (§4.3) — one malformed op must be rejected
 * individually, never abort the whole batch.
 */
import { Hono } from 'hono';
import { z } from 'zod';
import type { BootstrapResponse } from '../../shared/types';
import {
  acquireSyncLease,
  SyncLeaseLostError,
  applyMutations,
  pullChanges,
  readChangeSeq,
  releaseSyncLease,
} from '../db';

const syncEnvelopeSchema = z.object({
  cursor: z.number().int().nonnegative(),
  mutations: z.array(z.unknown()),
});

/**
 * 423 Locked — another request holds the sync lease (SPEC §4 "The sync
 * lease"). The client waits it out: the same call again after 1 s, 2 s and
 * 4 s (engine `waitOutLease`), then a transient failure — a push round
 * retries with the engine's backoff; a failed bootstrap is not retried as
 * one: the engine's backoff runs a normal round from the device's cursor
 * (from 0, that round pulls every row too), the sign-in screen keeps its new
 * session and offers Try again, and Settings' resync says it failed.
 */
const LEASE_BUSY = { error: 'another sync is in progress — retry shortly' } as const;

export const syncRoutes = new Hono<{ Bindings: Env }>();

syncRoutes.post('/', async (c) => {
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: 'invalid JSON body' }, 400);
  }
  const envelope = syncEnvelopeSchema.safeParse(body);
  if (!envelope.success) {
    return c.json({ error: 'body must be {cursor: number, mutations: unknown[]}' }, 400);
  }
  // Serialize write-and-pull requests (see acquireSyncLease): without this,
  // a concurrent request's pull can advance a cursor past another request's
  // reserved-but-uncommitted seq block, hiding those rows from that device
  // forever.
  const lease = await acquireSyncLease(c.env.DB);
  if (lease === null) return c.json(LEASE_BUSY, 423);
  try {
    const response = await applyMutations(
      c.env.DB,
      envelope.data.cursor,
      envelope.data.mutations,
      undefined,
      lease,
    );
    return c.json(response);
  } catch (error) {
    // The lease ran out mid-request: what committed stays; the device
    // retries the rest (its ops replay idempotently).
    if (error instanceof SyncLeaseLostError) return c.json(LEASE_BUSY, 423);
    throw error;
  } finally {
    await releaseSyncLease(c.env.DB, lease);
  }
});

syncRoutes.get('/bootstrap', async (c) => {
  // §4 bootstrap: read change_seq BEFORE dumping tables, so the cursor can
  // never overstate what the dump contains (rows written between the read and
  // the dump are re-pulled by the next incremental sync — safe direction).
  // The lease additionally keeps an in-flight /api/sync from committing rows
  // in already-reserved seqs after change_seq was read — those would be
  // missing from the dump yet forever below the bootstrap cursor.
  const lease = await acquireSyncLease(c.env.DB);
  if (lease === null) return c.json(LEASE_BUSY, 423);
  try {
    const cursor = await readChangeSeq(c.env.DB);
    const changes = await pullChanges(c.env.DB, 0);
    const body: BootstrapResponse = { cursor, changes };
    return c.json(body);
  } finally {
    await releaseSyncLease(c.env.DB, lease);
  }
});
