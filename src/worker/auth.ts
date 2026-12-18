/**
 * Session auth (SPEC §5, in-app password): the bearer on every /api data route
 * is a session token issued by /api/auth/login|setup. The server stores only
 * SHA-256(token) in the `sessions` table; expiry slides from last_seen_at.
 * The AUTH_TOKEN secret is no longer accepted on data routes — it is the
 * break-glass credential of /api/auth/setup, and GET /api/auth/ai-check
 * accepts it too (session OR recovery bearer: an ops check that returns no
 * data, SPEC §5; see routes/auth.ts).
 */
import type { MiddlewareHandler } from 'hono';
import {
  AUTH_LOCKOUT_MAX_FAILURES,
  AUTH_LOCKOUT_WINDOW_MS,
  SESSION_TOUCH_INTERVAL_MS,
  SESSION_TTL_DAYS,
} from '../shared/constants';

// ─── Pure helpers (unit-tested in tests/auth.test.ts) ────────────────────────

/**
 * Constant-time string comparison. Always walks the full candidate string and
 * folds the length difference into the result so timing does not reveal how
 * many prefix characters matched.
 */
export function constantTimeEqual(a: string, b: string): boolean {
  const len = Math.max(a.length, b.length, 1);
  let diff = a.length ^ b.length;
  for (let i = 0; i < len; i += 1) {
    // Out-of-range indexes get a sentinel that can never equal a real char
    // code, so mismatched lengths stay unequal without shortcutting the loop.
    const ca = i < a.length ? a.charCodeAt(i) : -1;
    const cb = i < b.length ? b.charCodeAt(i) : -1;
    diff |= ca ^ cb;
  }
  return diff === 0;
}

/** Extracts the token from an `Authorization: Bearer <token>` header. */
export function parseBearer(header: string | undefined): string | null {
  if (!header) return null;
  const match = /^Bearer\s+(.+)$/i.exec(header);
  return match?.[1] ?? null;
}

export async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Server-side wrap of the client-derived key: sha256(derived + ':' + salt). */
export function computeVerifier(derivedKeyHex: string, saltHex: string): Promise<string> {
  return sha256Hex(`${derivedKeyHex}:${saltHex}`);
}

export function randomHex(bytes: number): string {
  const buf = crypto.getRandomValues(new Uint8Array(bytes));
  return [...buf].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** URL-safe base64 session token (returned to the client exactly once). */
export function randomSessionToken(): string {
  const buf = crypto.getRandomValues(new Uint8Array(32));
  let bin = '';
  for (const b of buf) bin += String.fromCharCode(b);
  return btoa(bin).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
}

/** Sliding TTL: a session is live while last_seen_at is within SESSION_TTL_DAYS. */
export function sessionIsLive(lastSeenAtIso: string, nowMs: number): boolean {
  const lastSeen = Date.parse(lastSeenAtIso);
  if (Number.isNaN(lastSeen)) return false;
  return nowMs - lastSeen <= SESSION_TTL_DAYS * 24 * 60 * 60 * 1000;
}

/** Write guard: only rewrite last_seen_at when it is older than the interval. */
export function shouldTouchSession(lastSeenAtIso: string, nowMs: number): boolean {
  const lastSeen = Date.parse(lastSeenAtIso);
  if (Number.isNaN(lastSeen)) return true;
  return nowMs - lastSeen > SESSION_TOUCH_INTERVAL_MS;
}

export interface FailureState {
  count: number;
  firstFailedAt: number;
}

export function parseFailureState(raw: string | null | undefined): FailureState | null {
  if (raw === null || raw === undefined || raw === '') return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (
      typeof parsed === 'object' &&
      parsed !== null &&
      typeof (parsed as FailureState).count === 'number' &&
      typeof (parsed as FailureState).firstFailedAt === 'number'
    ) {
      return parsed as FailureState;
    }
  } catch {
    // corrupted state — treat as no failures
  }
  return null;
}

/** Lockout decision (§5): ≥ MAX failures within the window → locked. */
export function lockoutStatus(
  state: FailureState | null,
  nowMs: number,
): { locked: boolean; retryAfterS: number } {
  if (state === null) return { locked: false, retryAfterS: 0 };
  const windowEnd = state.firstFailedAt + AUTH_LOCKOUT_WINDOW_MS;
  if (nowMs >= windowEnd) return { locked: false, retryAfterS: 0 };
  if (state.count < AUTH_LOCKOUT_MAX_FAILURES) return { locked: false, retryAfterS: 0 };
  return { locked: true, retryAfterS: Math.max(1, Math.ceil((windowEnd - nowMs) / 1000)) };
}

/** Next failure counter after a wrong password (window restarts when expired). */
export function nextFailureState(state: FailureState | null, nowMs: number): FailureState {
  if (state === null || nowMs >= state.firstFailedAt + AUTH_LOCKOUT_WINDOW_MS) {
    return { count: 1, firstFailedAt: nowMs };
  }
  return { count: state.count + 1, firstFailedAt: state.firstFailedAt };
}

// ─── Session row helpers (shared by middleware + auth routes) ────────────────

export interface SessionRow {
  id: string;
  token_hash: string;
  last_seen_at: string;
}

/**
 * Resolves a bearer to a live session row (or null). Touches last_seen_at at
 * most once per SESSION_TOUCH_INTERVAL_MS — awaited, but a failed touch is
 * ignored: a lost touch only delays the sliding window, never fails the
 * request it rides on.
 */
export async function resolveSession(db: D1Database, bearer: string): Promise<SessionRow | null> {
  const tokenHash = await sha256Hex(bearer);
  const row = await db
    .prepare('SELECT id, token_hash, last_seen_at FROM sessions WHERE token_hash = ?1')
    .bind(tokenHash)
    .first<SessionRow>();
  if (!row) return null;
  const now = Date.now();
  if (!sessionIsLive(row.last_seen_at, now)) return null;
  if (shouldTouchSession(row.last_seen_at, now)) {
    try {
      await db
        .prepare('UPDATE sessions SET last_seen_at = ?1 WHERE token_hash = ?2')
        .bind(new Date(now).toISOString(), tokenHash)
        .run();
    } catch {
      // A lost touch only delays the sliding window: it must not fail the
      // request it rides on (the sync carrying the gym's grades, a backup).
    }
  }
  return row;
}

export const authMiddleware: MiddlewareHandler<{ Bindings: Env }> = async (c, next) => {
  const bearer = parseBearer(c.req.header('Authorization'));
  if (bearer === null) return c.json({ error: 'unauthorized' }, 401);
  const session = await resolveSession(c.env.DB, bearer);
  if (session === null) return c.json({ error: 'unauthorized' }, 401);
  await next();
};
