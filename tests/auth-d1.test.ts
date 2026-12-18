/**
 * The auth routes against a real D1 (wrangler getPlatformProxy — every
 * migration applied to a throwaway database), SPEC §5.
 *
 * 1. Wrong passwords tried in parallel each count toward the lockout: the
 *    counter was a read-modify-write, so N parallel guesses all read the same
 *    count and together added one (max review run 4, routes/auth.ts:194).
 * 2. A login that verified against a password changed before its session is
 *    written gets no session: "Change password" logs other devices out, and a
 *    login racing it kept its session (run 4, routes/auth.ts:200).
 * 3. The hourly last_seen_at touch is awaited, but a failed one is ignored:
 *    the request still goes through (run 4, worker/auth.ts:133).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AUTH_LOCKOUT_MAX_FAILURES } from '../src/shared/constants';
import { resolveSession } from '../src/worker/auth';
import { authPublicRoutes } from '../src/worker/routes/auth';
import { startLocalD1, type LocalD1 } from './helpers/localD1';

const AUTH_TOKEN = 'test-recovery-token';
const RIGHT = 'a'.repeat(64);
const WRONG = 'b'.repeat(64);

let server: LocalD1 | null = null;

beforeAll(async () => {
  server = await startLocalD1('auth-d1');
}, 60_000);

afterAll(async () => {
  await server?.dispose();
});

function db(): D1Database {
  if (server === null) throw new Error('no D1');
  return server.db;
}

function call(
  path: string,
  body: unknown,
  { database = db(), bearer }: { database?: D1Database; bearer?: string } = {},
): Promise<Response> {
  return Promise.resolve(
    authPublicRoutes.request(
      path,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...(bearer !== undefined ? { Authorization: `Bearer ${bearer}` } : {}),
        },
        body: JSON.stringify(body),
      },
      { DB: database, AUTH_TOKEN } as unknown as Env,
    ),
  );
}

async function resetPassword(key: string): Promise<void> {
  const response = await call('/setup', { derivedKey: key }, { bearer: AUTH_TOKEN });
  expect(response.status).toBe(200);
}

async function sessionCount(): Promise<number> {
  const row = await db().prepare('SELECT COUNT(*) AS n FROM sessions').first<{ n: number }>();
  return row?.n ?? 0;
}

describe('the login lockout under parallel guesses', () => {
  it('counts every wrong guess: never more than the limit get a verdict per window', async () => {
    await resetPassword(RIGHT);
    const guesses = 8;
    const responses = await Promise.all(
      Array.from({ length: guesses }, () => call('/login', { derivedKey: WRONG })),
    );
    const statuses = responses.map((r) => r.status);
    const verdicts = statuses.filter((s) => s === 401).length;
    expect(verdicts).toBeLessThanOrEqual(AUTH_LOCKOUT_MAX_FAILURES);
    expect(statuses.every((s) => s === 401 || s === 429)).toBe(true);
    const stored = await db()
      .prepare("SELECT value FROM meta WHERE key = 'auth_failures'")
      .first<{ value: string }>();
    expect(JSON.parse(stored?.value ?? '{}')).toMatchObject({ count: verdicts });
    // The right password is locked out too until the window passes.
    expect((await call('/login', { derivedKey: RIGHT })).status).toBe(429);
  }, 60_000);
});

describe('a login racing a password change', () => {
  it('gets no session when the password changed after it was checked', async () => {
    await resetPassword(RIGHT);
    const before = await sessionCount();
    // The password changes (another device's "Change password") between the
    // login's check and its session insert: here, while it purges sessions.
    const racing = {
      prepare: (query: string) => {
        if (query.startsWith('SELECT token_hash, last_seen_at FROM sessions')) {
          return {
            all: async () => {
              await db()
                .prepare("UPDATE meta SET value = ?1 WHERE key = 'auth_password'")
                .bind(JSON.stringify({ version: 1, salt: 'changed', verifier: 'changed' }))
                .run();
              return db().prepare(query).all();
            },
          };
        }
        return db().prepare(query);
      },
      batch: (statements: D1PreparedStatement[]) => db().batch(statements),
    } as unknown as D1Database;
    const response = await call('/login', { derivedKey: RIGHT }, { database: racing });
    expect(response.status).toBe(401);
    expect(await sessionCount()).toBe(before);
  }, 60_000);
});

describe('the hourly session touch', () => {
  it('a failed touch does not fail the request', async () => {
    await resetPassword(RIGHT);
    const login = await call('/login', { derivedKey: RIGHT });
    const { sessionToken } = (await login.json()) as { sessionToken: string };
    // A session last seen two hours ago is due a touch; D1 refuses the write.
    await db()
      .prepare('UPDATE sessions SET last_seen_at = ?1')
      .bind(new Date(Date.now() - 2 * 3_600_000).toISOString())
      .run();
    const failingTouch = {
      prepare: (query: string) => {
        if (query.startsWith('UPDATE sessions SET last_seen_at')) {
          return {
            bind: () => ({
              run: () => Promise.reject(new Error('D1_ERROR: database is overloaded')),
            }),
          };
        }
        return db().prepare(query);
      },
    } as unknown as D1Database;
    const session = await resolveSession(failingTouch, sessionToken);
    expect(session).not.toBeNull();
  }, 60_000);
});
