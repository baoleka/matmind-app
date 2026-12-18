/**
 * Auth pure logic (SPEC §5): verifier determinism, session TTL / touch guard,
 * lockout window, constant-time compare behavior, request schema shapes.
 */
import { describe, expect, it } from 'vitest';
import {
  AUTH_LOCKOUT_MAX_FAILURES,
  AUTH_LOCKOUT_WINDOW_MS,
  SESSION_TOUCH_INTERVAL_MS,
  SESSION_TTL_DAYS,
} from '../src/shared/constants';
import {
  authChangePasswordRequestSchema,
  authLoginRequestSchema,
  derivedKeySchema,
} from '../src/shared/schemas';
import {
  computeVerifier,
  constantTimeEqual,
  lockoutStatus,
  nextFailureState,
  parseFailureState,
  randomHex,
  randomSessionToken,
  sessionIsLive,
  sha256Hex,
  shouldTouchSession,
} from '../src/worker/auth';

const DAY_MS = 24 * 60 * 60 * 1000;
const T0 = Date.parse('2026-07-09T12:00:00.000Z');
const iso = (ms: number) => new Date(ms).toISOString();

describe('verifier', () => {
  it('is deterministic and salt-sensitive', async () => {
    const derived = 'a'.repeat(64);
    const v1 = await computeVerifier(derived, 'salt-1');
    const v2 = await computeVerifier(derived, 'salt-1');
    const v3 = await computeVerifier(derived, 'salt-2');
    expect(v1).toBe(v2);
    expect(v1).not.toBe(v3);
    expect(v1).toMatch(/^[0-9a-f]{64}$/);
  });

  it('sha256Hex matches a known vector', async () => {
    // SHA-256("abc")
    expect(await sha256Hex('abc')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
  });
});

describe('session TTL', () => {
  it('is live within the sliding window and dead after it', () => {
    expect(sessionIsLive(iso(T0 - (SESSION_TTL_DAYS - 1) * DAY_MS), T0)).toBe(true);
    expect(sessionIsLive(iso(T0 - (SESSION_TTL_DAYS + 1) * DAY_MS), T0)).toBe(false);
    expect(sessionIsLive('not-a-date', T0)).toBe(false);
  });

  it('touches last_seen only when stale', () => {
    expect(shouldTouchSession(iso(T0 - SESSION_TOUCH_INTERVAL_MS / 2), T0)).toBe(false);
    expect(shouldTouchSession(iso(T0 - SESSION_TOUCH_INTERVAL_MS * 2), T0)).toBe(true);
  });
});

describe('lockout', () => {
  it('stays unlocked below the failure threshold', () => {
    let state = nextFailureState(null, T0);
    for (let i = 1; i < AUTH_LOCKOUT_MAX_FAILURES - 1; i += 1) {
      state = nextFailureState(state, T0 + i);
    }
    expect(state.count).toBe(AUTH_LOCKOUT_MAX_FAILURES - 1);
    expect(lockoutStatus(state, T0 + 1000).locked).toBe(false);
  });

  it('locks at the threshold and reports the remaining wait', () => {
    let state = nextFailureState(null, T0);
    for (let i = 1; i < AUTH_LOCKOUT_MAX_FAILURES; i += 1) {
      state = nextFailureState(state, T0 + i * 1000);
    }
    const status = lockoutStatus(state, T0 + 60_000);
    expect(status.locked).toBe(true);
    expect(status.retryAfterS).toBe(Math.ceil((AUTH_LOCKOUT_WINDOW_MS - 60_000) / 1000));
  });

  it('unlocks when the window ends and restarts the counter on next failure', () => {
    let state = nextFailureState(null, T0);
    for (let i = 1; i < AUTH_LOCKOUT_MAX_FAILURES; i += 1) {
      state = nextFailureState(state, T0 + i);
    }
    const after = T0 + AUTH_LOCKOUT_WINDOW_MS + 1;
    expect(lockoutStatus(state, after).locked).toBe(false);
    const restarted = nextFailureState(state, after);
    expect(restarted).toEqual({ count: 1, firstFailedAt: after });
  });

  it('parses only well-formed failure state', () => {
    expect(parseFailureState(JSON.stringify({ count: 2, firstFailedAt: T0 }))).toEqual({
      count: 2,
      firstFailedAt: T0,
    });
    expect(parseFailureState('')).toBeNull();
    expect(parseFailureState(null)).toBeNull();
    expect(parseFailureState('{"count":"x"}')).toBeNull();
    expect(parseFailureState('not json')).toBeNull();
  });
});

describe('constant-time compare & tokens', () => {
  it('compares correctly across lengths', () => {
    expect(constantTimeEqual('abc', 'abc')).toBe(true);
    expect(constantTimeEqual('abc', 'abd')).toBe(false);
    expect(constantTimeEqual('abc', 'abcd')).toBe(false);
    expect(constantTimeEqual('', '')).toBe(true);
  });

  it('generates url-safe session tokens and hex salts', () => {
    const token = randomSessionToken();
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/); // 32 bytes, unpadded b64url
    expect(randomSessionToken()).not.toBe(token);
    expect(randomHex(16)).toMatch(/^[0-9a-f]{32}$/);
  });
});

describe('auth schemas', () => {
  const validKey = 'f'.repeat(64);

  it('accepts a valid derived key and rejects malformed ones', () => {
    expect(derivedKeySchema.safeParse(validKey).success).toBe(true);
    expect(derivedKeySchema.safeParse('F'.repeat(64)).success).toBe(false); // uppercase
    expect(derivedKeySchema.safeParse('f'.repeat(63)).success).toBe(false); // short
    expect(derivedKeySchema.safeParse('my-raw-password').success).toBe(false);
  });

  it('login/change-password request shapes', () => {
    expect(authLoginRequestSchema.safeParse({ derivedKey: validKey }).success).toBe(true);
    expect(
      authLoginRequestSchema.safeParse({ derivedKey: validKey, label: 'Android · mobile' }).success,
    ).toBe(true);
    expect(authLoginRequestSchema.safeParse({}).success).toBe(false);
    expect(
      authChangePasswordRequestSchema.safeParse({
        currentDerivedKey: validKey,
        newDerivedKey: validKey,
      }).success,
    ).toBe(true);
    expect(authChangePasswordRequestSchema.safeParse({ currentDerivedKey: validKey }).success).toBe(
      false,
    );
  });
});
