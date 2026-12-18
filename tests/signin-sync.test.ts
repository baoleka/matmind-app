/**
 * Signing in again, and what a sign-in event means (SPEC §5 "401"; owner
 * decision 2026-10-30: "resume, keep data").
 *
 * 1. A sign-in on a device that has synced before resumes: its mirror, outbox
 *    and failed changes stay, and a sync round goes out. Every login used to
 *    run a full bootstrap — wiping the mirror and the failed changes' effects,
 *    and, when the drain failed, throwing the new session away (max review
 *    runs 1 and 5: engine.ts:609, App.tsx:326). Only an empty device takes the
 *    full dump.
 * 2. The sign-in event carries the token its request was sent with, so a 401
 *    for a token another tab has since replaced changes nothing, and a
 *    logout on this device signs out quietly (run 4: api/client.ts:146,
 *    SettingsScreen.tsx:146).
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  apiAuthLogout,
  apiExportBlob,
  AUTH_REQUIRED_EVENT,
  authRequiredOutcome,
  type AuthRequiredDetail,
} from '../src/app/api/client';
import { CATCH_UP_TABLES, CURSOR_KEY, pkToKey, type OutboxRecord } from '../src/app/db/dexie';
import { createSyncEngine } from '../src/app/sync/engine';
import { foldSrs } from '../src/shared/sm2';
import type { SyncRequest, SyncResponse } from '../src/shared/types';
import { memorySyncDb } from './helpers/memorySyncDb';

const T1 = '2026-10-30T08:00:00.000Z';

const position = (id: string) => ({
  id,
  name: id,
  kind: 'position' as const,
  type: null,
  notes_md: '',
  sort_order: 0,
  created_at: T1,
  updated_at: T1,
  deleted_at: null,
});

function deviceWithData() {
  const device = memorySyncDb();
  const table = (name: string) => {
    const found = device.tables[name];
    if (found === undefined) throw new Error(`no ${name} table`);
    return found;
  };
  return { device, table };
}

describe('a sign-in resumes a device that has synced before', () => {
  it('keeps the mirror, the outbox and the failed changes, and syncs', async () => {
    const { device, table } = deviceWithData();
    await table('syncMeta').put({ key: CURSOR_KEY, value: 500 });
    for (const { key } of CATCH_UP_TABLES) await table('syncMeta').put({ key, value: T1 });
    await table('positions').put({ ...position('mount'), updated_seq: 400 });
    const pending: OutboxRecord = {
      opId: '01OPSIGNIN0000000000000001',
      table: 'positions',
      pk: 'guard',
      row: position('guard'),
      baseUpdatedAt: null,
      queuedAt: T1,
      pkKey: pkToKey('guard'),
    };
    await table('outbox').put(pending as unknown as Record<string, unknown>);
    await table('deadLetter').put({
      ...(pending as unknown as Record<string, unknown>),
      opId: '01OPSIGNIN0000000000000000',
      reason: 'rejected by the server',
      deadLetteredAt: T1,
    });
    const fetchBootstrap = vi.fn(() => Promise.resolve({ cursor: 0, changes: {} }));
    const pushes: SyncRequest[] = [];
    const engine = createSyncEngine({
      db: device.db,
      pushSync: (request): Promise<SyncResponse> => {
        pushes.push(request);
        return Promise.resolve({
          results: request.mutations.map((m) => ({ opId: m.opId, status: 'applied' as const })),
          changes: {},
          conflicts: [],
          cursor: request.cursor,
        });
      },
      fetchBootstrap,
      fold: foldSrs,
      nowIso: () => T1,
      isOnline: () => true,
    });

    expect(await engine.signIn()).toBe('resumed');
    // The sign-in's own round (no syncNow from here).
    await vi.waitFor(() => expect(pushes).toHaveLength(1));
    expect(fetchBootstrap).not.toHaveBeenCalled();
    expect(await table('positions').get('mount')).toMatchObject({ updated_seq: 400 });
    expect(table('deadLetter').rows.size).toBe(1);
    expect(pushes[0]?.mutations.map((m) => m.opId)).toEqual([pending.opId]);
    expect(pushes[0]?.cursor).toBe(500);
  });

  /** An engine over `device` whose pushes are recorded and answered at once. */
  function resumingEngine(device: ReturnType<typeof memorySyncDb>) {
    const pushes: SyncRequest[] = [];
    const fetchBootstrap = vi.fn(() => Promise.resolve({ cursor: 0, changes: {} }));
    const engine = createSyncEngine({
      db: device.db,
      pushSync: (request): Promise<SyncResponse> => {
        pushes.push(request);
        return Promise.resolve({
          results: request.mutations.map((m) => ({ opId: m.opId, status: 'applied' as const })),
          changes: {},
          conflicts: [],
          cursor: request.cursor,
        });
      },
      fetchBootstrap,
      fold: foldSrs,
      nowIso: () => T1,
      isOnline: () => true,
    });
    return { engine, pushes, fetchBootstrap };
  }

  it('each of a cursor alone, or a queued change alone, is a device that resumes', async () => {
    const synced = deviceWithData();
    await synced.table('syncMeta').put({ key: CURSOR_KEY, value: 12 });
    // A device that synced has its one-time catch-ups done (else a round
    // fetches the dump for them: a catch-up, never a wipe).
    for (const { key } of CATCH_UP_TABLES) await synced.table('syncMeta').put({ key, value: T1 });
    const a = resumingEngine(synced.device);
    expect(await a.engine.signIn()).toBe('resumed');
    await vi.waitFor(() => expect(a.pushes).toHaveLength(1));
    expect(a.pushes[0]?.cursor).toBe(12);
    expect(a.fetchBootstrap).not.toHaveBeenCalled();

    const queued = deviceWithData();
    await queued.table('outbox').put({
      opId: '01OPSIGNIN0000000000000003',
      table: 'positions',
      pk: 'guard',
      row: position('guard'),
      baseUpdatedAt: null,
      queuedAt: T1,
      pkKey: pkToKey('guard'),
    });
    const b = resumingEngine(queued.device);
    expect(await b.engine.signIn()).toBe('resumed');
    await vi.waitFor(() => expect(b.pushes).toHaveLength(1));
    expect(b.pushes[0]?.mutations.map((m) => m.opId)).toEqual(['01OPSIGNIN0000000000000003']);
    expect(b.fetchBootstrap).not.toHaveBeenCalled();
  });

  it('a round in flight while signed out fails; the sign-in’s round follows at once, not after the backoff', async () => {
    const { device, table } = deviceWithData();
    await table('syncMeta').put({ key: CURSOR_KEY, value: 12 });
    const pushes: SyncRequest[] = [];
    let refuse: (error: Error) => void = () => undefined;
    const engine = createSyncEngine({
      db: device.db,
      pushSync: (request): Promise<SyncResponse> => {
        pushes.push(request);
        if (pushes.length === 1) {
          // Sent with no token while the unlock screen showed: it will 401.
          return new Promise<SyncResponse>((_resolve, reject) => {
            refuse = reject;
          });
        }
        return Promise.resolve({ results: [], changes: {}, conflicts: [], cursor: request.cursor });
      },
      fetchBootstrap: () => Promise.reject(new Error('no dump expected')),
      fold: foldSrs,
      nowIso: () => T1,
      isOnline: () => true,
      backoffBaseMs: 600_000,
    });
    void engine.syncNow();
    await vi.waitFor(() => expect(pushes).toHaveLength(1));
    expect(await engine.signIn()).toBe('resumed');
    refuse(Object.assign(new Error('Authentication required'), { name: 'ApiError', status: 401 }));
    await vi.waitFor(() => expect(pushes).toHaveLength(2));
    await vi.waitFor(() => expect(engine.getStatus().state).toBe('idle'));
  });

  it('a device that never synced but holds a failed change resumes too', async () => {
    const { device, table } = deviceWithData();
    await table('positions').put({ ...position('guard'), updated_seq: 0 });
    await table('deadLetter').put({
      opId: '01OPSIGNIN0000000000000002',
      table: 'positions',
      pk: 'guard',
      row: position('guard'),
      baseUpdatedAt: null,
      queuedAt: T1,
      pkKey: pkToKey('guard'),
      reason: 'rejected by the server',
      deadLetteredAt: T1,
    });
    const fetchBootstrap = vi.fn(() => Promise.resolve({ cursor: 9, changes: {} }));
    const engine = createSyncEngine({
      db: device.db,
      pushSync: (request): Promise<SyncResponse> =>
        Promise.resolve({ results: [], changes: {}, conflicts: [], cursor: request.cursor }),
      fetchBootstrap,
      fold: foldSrs,
      nowIso: () => T1,
      isOnline: () => true,
    });
    expect(await engine.signIn()).toBe('resumed');
    await vi.waitFor(() => expect(engine.getStatus().state).toBe('idle'));
    expect(fetchBootstrap).not.toHaveBeenCalled();
    // The failed change's local effect stays (a bootstrap cleared the mirror).
    expect(await table('positions').get('guard')).toBeDefined();
    expect(table('deadLetter').rows.size).toBe(1);
  });

  it('an empty device (first run, or its site data cleared) takes the full dump', async () => {
    const { device } = deviceWithData();
    const fetchBootstrap = vi.fn(() =>
      Promise.resolve({
        cursor: 7,
        changes: { positions: [{ ...position('mount'), updated_seq: 7 }] },
      }),
    );
    const engine = createSyncEngine({
      db: device.db,
      pushSync: () => Promise.reject(new Error('no push expected')),
      fetchBootstrap,
      fold: foldSrs,
      nowIso: () => T1,
      isOnline: () => true,
    });
    expect(await engine.signIn()).toBe('bootstrapped');
    expect(fetchBootstrap).toHaveBeenCalledTimes(1);
  });
});

describe('what a sign-in event means', () => {
  const realFetch = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = realFetch;
    Reflect.deleteProperty(globalThis, 'window');
    Reflect.deleteProperty(globalThis, 'localStorage');
  });

  /** A page holding `token-sent`, every request answered 401; the events it sees. */
  function refusingPage(): { seen: unknown[]; fetch: ReturnType<typeof vi.fn> } {
    const store = new Map<string, string>([['matmind.session', 'token-sent']]);
    Object.assign(globalThis, {
      window: new EventTarget(),
      localStorage: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => store.set(k, v),
        removeItem: (k: string) => store.delete(k),
      },
    });
    const fetch = vi.fn<(path: string, init?: RequestInit) => Promise<Response>>(() =>
      Promise.resolve(new Response(null, { status: 401 })),
    );
    globalThis.fetch = fetch as unknown as typeof globalThis.fetch;
    const seen: unknown[] = [];
    (globalThis as unknown as { window: EventTarget }).window.addEventListener(
      AUTH_REQUIRED_EVENT,
      (event) => seen.push((event as CustomEvent<AuthRequiredDetail>).detail),
    );
    return { seen, fetch };
  }

  it('a 401 dispatches the event with the token its request was sent with', async () => {
    const { seen } = refusingPage();
    await expect(apiExportBlob()).rejects.toMatchObject({ status: 401 });
    expect(seen).toEqual([{ token: 'token-sent' }]);
  });

  it('a logout whose session was gone already raises no sign-in event', async () => {
    const { seen, fetch } = refusingPage();
    await expect(apiAuthLogout('token-sent')).resolves.toBeUndefined();
    expect(seen).toEqual([]);
    // It still carries the token, so a live session is ended on the server.
    const init = fetch.mock.calls[0]?.[1];
    expect(fetch.mock.calls[0]?.[0]).toBe('/api/auth/logout');
    expect(init?.headers).toMatchObject({ authorization: 'Bearer token-sent' });
  });

  it('logout is quiet, a token since replaced is stale, any other 401 is a rejection', () => {
    expect(authRequiredOutcome({ reason: 'logout' }, null)).toBe('quiet');
    // Another tab signed in after this request went out: nothing to do here.
    expect(authRequiredOutcome({ token: 'old' }, 'new')).toBe('stale');
    expect(authRequiredOutcome({ token: null }, 'new')).toBe('stale');
    // A request sent with no token: signed out elsewhere, nothing was rejected.
    expect(authRequiredOutcome({ token: null }, null)).toBe('quiet');
    // Nothing stored any more (round 1 of the mediums): a request in flight
    // across a logout (here or in another tab), or a second 401 after the
    // first cleared the store — quiet, never "token rejected".
    expect(authRequiredOutcome({ token: 'T1' }, null)).toBe('quiet');
    expect(authRequiredOutcome(undefined, null)).toBe('quiet');
    // The stored token itself was refused (revoked on the other device).
    expect(authRequiredOutcome({ token: 'same' }, 'same')).toBe('rejected');
    expect(authRequiredOutcome(undefined, 'same')).toBe('rejected');
  });
});
