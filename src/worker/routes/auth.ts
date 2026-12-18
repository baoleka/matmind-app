/**
 * Auth routes (SPEC §5, in-app password).
 *
 * Public (mounted BEFORE authMiddleware in index.ts):
 *   GET  /api/auth/status  → { passwordSet } — drives the onboarding branch.
 *   POST /api/auth/login   → verify derived key (lockout-guarded) → session.
 *   POST /api/auth/setup   → bearer must equal the AUTH_TOKEN secret; creates
 *                            OR resets the password (break-glass recovery),
 *                            wipes all sessions, returns a fresh one.
 *   GET  /api/auth/ai-check → a session OR the AUTH_TOKEN bearer; one minimal
 *                            AI call (ops diagnostic, no data returned).
 *
 * Session-authed (mounted AFTER authMiddleware):
 *   POST /api/auth/change-password → verify current, store new verifier,
 *                                    log out every OTHER session.
 *   POST /api/auth/logout          → delete the calling session.
 *   POST /api/auth/logout-all      → delete all sessions except the caller's.
 *
 * The password record lives in meta key 'auth_password' as JSON
 * {version, salt, verifier}; failure counters in meta key 'auth_failures'.
 * The server only ever sees the CLIENT-DERIVED key (PBKDF2 in the browser),
 * so password length rules are client-side by construction.
 */
import { Hono } from 'hono';
import { ulid } from 'ulid';
import { createAiClient, MODEL_CAPTURE } from '../ai/client';
import { AUTH_KDF_VERSION } from '../../shared/constants';
import {
  authChangePasswordRequestSchema,
  authLoginRequestSchema,
  authSetupRequestSchema,
} from '../../shared/schemas';
import type {
  AuthLockedResponse,
  AuthSessionResponse,
  AuthStatusResponse,
} from '../../shared/types';
import {
  computeVerifier,
  constantTimeEqual,
  lockoutStatus,
  nextFailureState,
  parseBearer,
  parseFailureState,
  randomHex,
  randomSessionToken,
  resolveSession,
  sessionIsLive,
  sha256Hex,
} from '../auth';

interface PasswordRecord {
  version: number;
  salt: string;
  verifier: string;
}

// ─── meta helpers ─────────────────────────────────────────────────────────────

async function getMeta(db: D1Database, key: string): Promise<string | null> {
  const row = await db
    .prepare('SELECT value FROM meta WHERE key = ?1')
    .bind(key)
    .first<{ value: string }>();
  return row?.value ?? null;
}

function setMetaStmt(db: D1Database, key: string, value: string): D1PreparedStatement {
  return db
    .prepare(
      'INSERT INTO meta (key, value) VALUES (?1, ?2) ON CONFLICT(key) DO UPDATE SET value = ?2',
    )
    .bind(key, value);
}

/** The stored password record, with its raw meta value (createSession's check). */
interface StoredPassword {
  record: PasswordRecord;
  raw: string;
}

async function readPasswordRecord(db: D1Database): Promise<StoredPassword | null> {
  const raw = await getMeta(db, 'auth_password');
  if (raw === null) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (
      typeof parsed === 'object' &&
      parsed !== null &&
      typeof (parsed as PasswordRecord).salt === 'string' &&
      typeof (parsed as PasswordRecord).verifier === 'string'
    ) {
      return { record: parsed as PasswordRecord, raw };
    }
  } catch {
    // corrupted record — treat as unset; /setup can rewrite it
  }
  return null;
}

// ─── session issuance ────────────────────────────────────────────────────────

/**
 * A new session — only while the password is still `passwordRaw`, the record
 * the caller checked or wrote, in ONE statement (atomic): a password changed
 * meanwhile ("Change password" logs every other device out, a reset logs out
 * all) leaves this caller no session (null) instead of one that outlives it.
 */
async function createSession(
  db: D1Database,
  label: string | undefined,
  passwordRaw: string,
): Promise<string | null> {
  const token = randomSessionToken();
  const tokenHash = await sha256Hex(token);
  const now = new Date().toISOString();
  const result = await db
    .prepare(
      `INSERT INTO sessions (id, token_hash, label, created_at, last_seen_at)
       SELECT ?1, ?2, ?3, ?4, ?4
       WHERE (SELECT value FROM meta WHERE key = 'auth_password') = ?5`,
    )
    .bind(ulid(), tokenHash, label ?? null, now, passwordRaw)
    .run();
  return result.meta.changes > 0 ? token : null;
}

/**
 * Counts this login attempt in the failure counter BEFORE the password is
 * checked, by compare-and-swap on the stored value: parallel guesses each
 * count — a read-modify-write let N of them read one state and together add
 * one — so the lockout (§5: AUTH_LOCKOUT_MAX_FAILURES a window) bounds them.
 * A right password then starts the count over. Under heavy contention the
 * attempt is refused rather than left uncounted.
 */
async function reserveLoginAttempt(
  db: D1Database,
  now: number,
): Promise<{ locked: boolean; retryAfterS: number }> {
  await db.prepare("INSERT OR IGNORE INTO meta (key, value) VALUES ('auth_failures', '')").run();
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const raw = (await getMeta(db, 'auth_failures')) ?? '';
    const failures = parseFailureState(raw);
    const lock = lockoutStatus(failures, now);
    if (lock.locked) return lock;
    const swapped = await db
      .prepare("UPDATE meta SET value = ?1 WHERE key = 'auth_failures' AND value = ?2")
      .bind(JSON.stringify(nextFailureState(failures, now)), raw)
      .run();
    if (swapped.meta.changes > 0) return { locked: false, retryAfterS: 0 };
  }
  return { locked: true, retryAfterS: 1 };
}

/** Lazy cleanup: drop sessions whose sliding TTL has already expired. */
async function purgeExpiredSessions(db: D1Database): Promise<void> {
  const rows = await db
    .prepare('SELECT token_hash, last_seen_at FROM sessions')
    .all<{ token_hash: string; last_seen_at: string }>();
  const now = Date.now();
  const dead = rows.results.filter((r) => !sessionIsLive(r.last_seen_at, now));
  if (dead.length === 0) return;
  await db.batch(
    dead.map((r) => db.prepare('DELETE FROM sessions WHERE token_hash = ?1').bind(r.token_hash)),
  );
}

// ─── Public routes ───────────────────────────────────────────────────────────

export const authPublicRoutes = new Hono<{ Bindings: Env }>();

authPublicRoutes.get('/status', async (c) => {
  const stored = await readPasswordRecord(c.env.DB);
  const body: AuthStatusResponse = { passwordSet: stored !== null };
  return c.json(body);
});

/**
 * AI diagnostics: one minimal Haiku call to prove the ANTHROPIC_API_KEY secret
 * is set AND valid, without exposing any data. Gated by a live session OR the
 * break-glass AUTH_TOKEN (strictly less power than /setup, which that bearer
 * already unlocks) so it works for ops checks without a password.
 */
authPublicRoutes.get('/ai-check', async (c) => {
  const bearer = parseBearer(c.req.header('Authorization'));
  if (bearer === null) return c.json({ error: 'unauthorized' }, 401);
  const secret = c.env.AUTH_TOKEN;
  const viaRecovery = Boolean(secret) && constantTimeEqual(bearer, secret);
  const viaSession = viaRecovery ? null : await resolveSession(c.env.DB, bearer);
  if (!viaRecovery && viaSession === null) return c.json({ error: 'unauthorized' }, 401);

  if (!c.env.ANTHROPIC_API_KEY) {
    return c.json({ ok: false, reason: 'missing-key' });
  }
  try {
    const client = createAiClient(c.env);
    const res = await client.messages.create({
      model: MODEL_CAPTURE,
      max_tokens: 1,
      messages: [{ role: 'user', content: 'ping' }],
    });
    return c.json({ ok: true, model: res.model });
  } catch (err) {
    const status =
      typeof err === 'object' && err !== null && 'status' in err
        ? Number((err as { status: unknown }).status)
        : null;
    if (status === 401) return c.json({ ok: false, reason: 'invalid-key' });
    const message =
      typeof err === 'object' && err !== null && 'message' in err
        ? String((err as { message: unknown }).message).slice(0, 300)
        : undefined;
    return c.json({
      ok: false,
      reason: status !== null ? `api-error-${status}` : 'unreachable',
      message,
    });
  }
});

authPublicRoutes.post('/login', async (c) => {
  const parsed = authLoginRequestSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: 'invalid request' }, 400);

  const db = c.env.DB;

  const lock = await reserveLoginAttempt(db, Date.now());
  if (lock.locked) {
    const body: AuthLockedResponse = { error: 'locked', retryAfterS: lock.retryAfterS };
    c.header('Retry-After', String(lock.retryAfterS));
    return c.json(body, 429);
  }

  const stored = await readPasswordRecord(db);
  if (stored === null) return c.json({ error: 'password not set' }, 409);

  const verifier = await computeVerifier(parsed.data.derivedKey, stored.record.salt);
  // A wrong guess stays counted (reserveLoginAttempt).
  if (!constantTimeEqual(verifier, stored.record.verifier)) {
    return c.json({ error: 'wrong password' }, 401);
  }

  await setMetaStmt(db, 'auth_failures', '').run();
  await purgeExpiredSessions(db);
  const token = await createSession(db, parsed.data.label, stored.raw);
  // The password changed since it was checked: no session outlives it.
  if (token === null) return c.json({ error: 'wrong password' }, 401);
  const body: AuthSessionResponse = { sessionToken: token };
  return c.json(body);
});

authPublicRoutes.post('/setup', async (c) => {
  // Break-glass gate: the bearer must be the AUTH_TOKEN secret itself.
  const bearer = parseBearer(c.req.header('Authorization'));
  const secret = c.env.AUTH_TOKEN;
  if (!secret || bearer === null || !constantTimeEqual(bearer, secret)) {
    return c.json({ error: 'unauthorized' }, 401);
  }
  const parsed = authSetupRequestSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: 'invalid request' }, 400);

  const db = c.env.DB;
  const salt = randomHex(16);
  const record: PasswordRecord = {
    version: AUTH_KDF_VERSION,
    salt,
    verifier: await computeVerifier(parsed.data.derivedKey, salt),
  };
  // Setting/resetting the password revokes every existing session.
  const raw = JSON.stringify(record);
  await db.batch([
    setMetaStmt(db, 'auth_password', raw),
    setMetaStmt(db, 'auth_failures', ''),
    db.prepare('DELETE FROM sessions'),
  ]);
  const token = await createSession(db, parsed.data.label, raw);
  // The password changed in between (another reset, or a "Change password"):
  // no session outlives it — sign in with the password now set.
  if (token === null) return c.json({ error: 'the password changed meanwhile' }, 409);
  const body: AuthSessionResponse = { sessionToken: token };
  return c.json(body);
});

// ─── Session-authed routes (behind authMiddleware) ───────────────────────────

export const authSessionRoutes = new Hono<{ Bindings: Env }>();

/** The middleware already validated the bearer; re-hash it to identify the caller. */
async function callerTokenHash(authorization: string | undefined): Promise<string | null> {
  const bearer = parseBearer(authorization);
  if (bearer === null) return null;
  return sha256Hex(bearer);
}

authSessionRoutes.post('/change-password', async (c) => {
  const parsed = authChangePasswordRequestSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: 'invalid request' }, 400);

  const db = c.env.DB;
  const stored = await readPasswordRecord(db);
  if (stored === null) return c.json({ error: 'password not set' }, 409);

  const currentVerifier = await computeVerifier(parsed.data.currentDerivedKey, stored.record.salt);
  // 403 (not 401) so the client's global 401 → re-onboard handler stays quiet.
  if (!constantTimeEqual(currentVerifier, stored.record.verifier)) {
    return c.json({ error: 'wrong password' }, 403);
  }

  const salt = randomHex(16);
  const next: PasswordRecord = {
    version: AUTH_KDF_VERSION,
    salt,
    verifier: await computeVerifier(parsed.data.newDerivedKey, salt),
  };
  const caller = await callerTokenHash(c.req.header('Authorization'));
  await db.batch([
    setMetaStmt(db, 'auth_password', JSON.stringify(next)),
    setMetaStmt(db, 'auth_failures', ''),
    db.prepare('DELETE FROM sessions WHERE token_hash != ?1').bind(caller ?? ''),
  ]);
  return c.json({ ok: true });
});

authSessionRoutes.post('/logout', async (c) => {
  const caller = await callerTokenHash(c.req.header('Authorization'));
  if (caller !== null) {
    await c.env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?1').bind(caller).run();
  }
  return c.json({ ok: true });
});

authSessionRoutes.post('/logout-all', async (c) => {
  const caller = await callerTokenHash(c.req.header('Authorization'));
  await c.env.DB.prepare('DELETE FROM sessions WHERE token_hash != ?1')
    .bind(caller ?? '')
    .run();
  await purgeExpiredSessions(c.env.DB);
  return c.json({ ok: true });
});
