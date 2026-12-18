/**
 * The sync engine with several windows and versions at once (max review run 1,
 * batch B4 of the mediums), on the memory mirror (tests/helpers/memorySyncDb).
 */
import { describe, expect, it, vi } from 'vitest';
import {
  createSyncEngine,
  LEASE_RETRIES,
  pushOrder,
  registerSyncToast,
} from '../src/app/sync/engine';
import { foldSrs } from '../src/shared/sm2';
import { readFileSync } from 'node:fs';
import {
  CATCH_UP_TABLES,
  CURSOR_KEY,
  DB_SCHEMA_VERSION,
  isNewerDatabase,
} from '../src/app/db/dexie';
import type { MediaRow, SyncResponse } from '../src/shared/types';
import { memorySyncDb } from './helpers/memorySyncDb';

const T1 = '2026-10-30T08:00:00.000Z';

describe('queued changes made inside a wider transaction are counted (engine.ts:276)', () => {
  it('the Inbox apply: five ops queued in one transaction show as five pending', async () => {
    const { db, tables } = memorySyncDb();
    // Like Dexie: inside a transaction, a table outside its scope throws
    // (NotFoundError) — the apply's scope leaves out deadLetter.
    let inApply = false;
    const deadLetter = tables.deadLetter;
    if (deadLetter === undefined) throw new Error('no deadLetter');
    const count = deadLetter.count.bind(deadLetter);
    deadLetter.count = () => {
      if (inApply) return Promise.reject(new Error('NotFoundError: deadLetter not in transaction'));
      return count();
    };
    const engine = createSyncEngine({
      db,
      pushSync: (): Promise<SyncResponse> => Promise.reject(new TypeError('offline')),
      fetchBootstrap: () => Promise.reject(new TypeError('offline')),
      fold: foldSrs,
      nowIso: () => T1,
      isOnline: () => false,
    });
    const outbox = tables.outbox;
    if (outbox === undefined) throw new Error('no outbox');
    inApply = true;
    try {
      for (let i = 0; i < 5; i += 1) {
        await outbox.put({
          opId: `01OPAPPLY000000000000000${i}`,
          table: 'positions',
          pk: `p${i}`,
          row: {},
          baseUpdatedAt: null,
          queuedAt: T1,
          pkKey: `p${i}`,
        });
        // What each repo writer calls inside the apply's transaction.
        engine.noteLocalMutation();
      }
    } finally {
      inApply = false;
    }
    await vi.waitFor(() => expect(engine.getStatus().pending).toBe(5));
    engine.stop();
  });
});

describe('a conflict on an Inbox note or a concept tag names it, never by its id (engine.ts:447)', () => {
  it('the toast says the note’s first words, and the concept on its card', async () => {
    const { db, tables } = memorySyncDb();
    tables.inbox_items?.rows.set('01JBZ3K9Q4X8M2N7P6R5T4V3W2', {
      id: '01JBZ3K9Q4X8M2N7P6R5T4V3W2',
      raw_text: 'Knee cut when he   turns in — keep the crossface tight and the hips low',
      source: 'typed',
      status: 'pending',
      proposal_json: null,
      created_at: T1,
      updated_at: T1,
      deleted_at: null,
    });
    tables.techniques?.rows.set('knee_cut_pass', { id: 'knee_cut_pass', name: 'Knee Cut Pass' });
    tables.concepts?.rows.set('base_control', { id: 'base_control', name: 'Base control' });
    const toasts: string[] = [];
    const unregister = registerSyncToast((message) => toasts.push(message));
    try {
      const engine = createSyncEngine({
        db,
        pushSync: (request): Promise<SyncResponse> =>
          Promise.resolve({
            results: [],
            changes: {},
            conflicts: [
              { table: 'inbox_items', pk: '01JBZ3K9Q4X8M2N7P6R5T4V3W2', replacedAt: T1 },
              {
                table: 'technique_concepts',
                pk: ['knee_cut_pass', 'base_control'],
                replacedAt: T1,
              },
              { table: 'technique_concepts', pk: ['gone', 'base_control'], replacedAt: T1 },
            ],
            cursor: request.cursor,
          }),
        fetchBootstrap: () => Promise.reject(new Error('no dump expected')),
        fold: foldSrs,
        nowIso: () => T1,
        isOnline: () => true,
      });
      await engine.syncNow();
      expect(toasts).toEqual([
        'an edit to the Inbox note “Knee cut when he turns in — keep the cr…” was overwritten (kept on server history)',
        'an edit to the concept “Base control” on “Knee Cut Pass” was overwritten (kept on server history)',
        'an edit to a concept tag was overwritten (kept on server history)',
      ]);
      for (const message of toasts)
        expect(message).not.toMatch(/01JBZ|knee_cut_pass|base_control/u);
      engine.stop();
    } finally {
      unregister();
    }
  });
});

describe('two windows, one mirror: a late response never puts an older row back (engine.ts:392)', () => {
  it('window B applies X v1 after window A applied X v2: v2 stays', async () => {
    const { db, tables } = memorySyncDb();
    const position = (notes: string, seq: number) => ({
      id: 'x',
      name: 'X',
      kind: 'position' as const,
      type: null,
      notes_md: notes,
      sort_order: 0,
      created_at: T1,
      updated_at: T1,
      deleted_at: null,
      updated_seq: seq,
    });
    // Window A pushed and applied v2 (seq 110); the shared cursor moved on.
    tables.positions?.rows.set('x', position('v2', 110));
    tables.syncMeta?.rows.set(CURSOR_KEY, { key: CURSOR_KEY, value: 110 });
    // Window B's round, sent before, answers with v1 (seq 100) only now.
    const engine = createSyncEngine({
      db,
      pushSync: (): Promise<SyncResponse> =>
        Promise.resolve({
          results: [],
          changes: { positions: [position('v1', 100)] },
          conflicts: [],
          cursor: 100,
        }),
      fetchBootstrap: () => Promise.reject(new Error('no dump expected')),
      fold: foldSrs,
      nowIso: () => T1,
      isOnline: () => true,
    });
    await engine.syncNow();
    expect(tables.positions?.rows.get('x')).toMatchObject({ notes_md: 'v2', updated_seq: 110 });
    // A newer one still lands.
    const newer = createSyncEngine({
      db,
      pushSync: (): Promise<SyncResponse> =>
        Promise.resolve({
          results: [],
          changes: { positions: [position('v3', 120)] },
          conflicts: [],
          cursor: 120,
        }),
      fetchBootstrap: () => Promise.reject(new Error('no dump expected')),
      fold: foldSrs,
      nowIso: () => T1,
      isOnline: () => true,
    });
    await newer.syncNow();
    expect(tables.positions?.rows.get('x')).toMatchObject({ notes_md: 'v3', updated_seq: 120 });
    engine.stop();
    newer.stop();
  });
});

describe('push order: a position goes before the cards that name it (repo.ts:57)', () => {
  it('a card queued by a later page load whose clock stepped back still goes after its position', async () => {
    const { db, tables } = memorySyncDb();
    // The card's opId sorts first: its page's clock was 10 min behind the
    // page that queued the position.
    tables.outbox?.rows.set('01HZZ00000000000000000CARD', {
      opId: '01HZZ00000000000000000CARD',
      table: 'techniques',
      pk: 't',
      row: {
        id: 't',
        position_id: 'p',
        name: 'T',
        type: null,
        leads_to: null,
        trigger: null,
        priority: null,
        cue: null,
        gi_only: 0,
        in_gameplan: 1,
        notes_md: '',
        sort_order: 0,
        created_at: T1,
        updated_at: T1,
        deleted_at: null,
      },
      baseUpdatedAt: null,
      queuedAt: T1,
      pkKey: 't',
    });
    tables.outbox?.rows.set('01HZZ00000000000000001POSN', {
      opId: '01HZZ00000000000000001POSN',
      table: 'positions',
      pk: 'p',
      row: {
        id: 'p',
        name: 'P',
        kind: 'position',
        type: null,
        notes_md: '',
        sort_order: 0,
        created_at: T1,
        updated_at: T1,
        deleted_at: null,
      },
      baseUpdatedAt: null,
      queuedAt: T1,
      pkKey: 'p',
    });
    const sent: string[][] = [];
    const engine = createSyncEngine({
      db,
      pushSync: (request): Promise<SyncResponse> => {
        sent.push(request.mutations.map((m) => m.table));
        return Promise.resolve({ results: [], changes: {}, conflicts: [], cursor: request.cursor });
      },
      fetchBootstrap: () => Promise.reject(new Error('no dump expected')),
      fold: foldSrs,
      nowIso: () => T1,
      isOnline: () => true,
    });
    await engine.syncNow();
    expect(sent[0]).toEqual(['positions', 'techniques']);
    engine.stop();
  });

  it('pushOrder keeps opId order within a table and puts positions first', () => {
    const op = (opId: string, table: 'positions' | 'techniques' | 'media') => ({ opId, table });
    expect(
      pushOrder([
        op('3', 'techniques'),
        op('4', 'positions'),
        op('1', 'media'),
        op('2', 'positions'),
      ]),
    ).toEqual([
      op('2', 'positions'),
      op('4', 'positions'),
      op('1', 'media'),
      op('3', 'techniques'),
    ]);
  });
});

describe('an older bundle stops syncing (dexie.ts:214, engine.ts:306)', () => {
  /**
   * What an older bundle's Dexie shows after opening a database another
   * bundle upgraded (Dexie 4.4.4, dexie.js tryOpenDB): a VersionError, a
   * retry at the installed version — the NATIVE version says it
   * (`backendDB().version`, ×10), while `verno` keeps the highest declared
   * version. The first check read `verno` and never fired (B4 review round 1).
   */
  function queuedDevice(nativeVersion: number | undefined) {
    const { db, tables } = memorySyncDb();
    if (nativeVersion !== undefined) {
      Object.assign(db, {
        open: () => Promise.resolve(db),
        verno: DB_SCHEMA_VERSION,
        backendDB: () => ({ version: nativeVersion }),
      });
    }
    tables.outbox?.rows.set('01HZZ00000000000000001RULE', {
      opId: '01HZZ00000000000000001RULE',
      table: 'rule_review_log',
      pk: 'r1',
      row: { id: 'r1', newer: 'a row this bundle cannot read' },
      baseUpdatedAt: null,
      queuedAt: T1,
      pkKey: 'r1',
    });
    return { db, tables };
  }

  it('a database newer than this bundle: no round, nothing dead-lettered, one toast asks to reload', async () => {
    const { db, tables } = queuedDevice((DB_SCHEMA_VERSION + 1) * 10);
    const pushes: unknown[] = [];
    const toasts: string[] = [];
    const unregister = registerSyncToast((message) => toasts.push(message));
    try {
      const engine = createSyncEngine({
        db,
        pushSync: (request): Promise<SyncResponse> => {
          pushes.push(request);
          return Promise.resolve({ results: [], changes: {}, conflicts: [], cursor: 0 });
        },
        fetchBootstrap: () => Promise.reject(new Error('no dump expected')),
        fold: foldSrs,
        nowIso: () => T1,
        isOnline: () => true,
      });
      await engine.syncNow();
      await engine.syncNow();
      expect(pushes).toEqual([]);
      expect(tables.outbox?.rows.size).toBe(1);
      expect(tables.deadLetter?.rows.size).toBe(0);
      expect(engine.getStatus().state).toBe('error');
      expect(toasts).toEqual(['This window runs an older version of MatMind: reload it to sync.']);
      await expect(engine.bootstrap()).rejects.toThrow(/older version/u);
      engine.stop();
    } finally {
      unregister();
    }
  });

  it('a window the new worker took over (isOutdated): no round either', async () => {
    const { db } = queuedDevice(DB_SCHEMA_VERSION * 10);
    const pushes: unknown[] = [];
    const engine = createSyncEngine({
      db,
      pushSync: (request): Promise<SyncResponse> => {
        pushes.push(request);
        return Promise.resolve({ results: [], changes: {}, conflicts: [], cursor: 0 });
      },
      fetchBootstrap: () => Promise.reject(new Error('no dump expected')),
      fold: foldSrs,
      nowIso: () => T1,
      isOnline: () => true,
      isOutdated: () => true,
    });
    await engine.syncNow();
    expect(pushes).toEqual([]);
    engine.stop();
  });

  it('the database at this bundle’s own version syncs as before — schema-patched too', async () => {
    // 71: Dexie's schema-patch mode bumps this bundle's own database.
    for (const native of [DB_SCHEMA_VERSION * 10, DB_SCHEMA_VERSION * 10 + 1]) {
      const { db } = queuedDevice(native);
      const pushes: unknown[] = [];
      const engine = createSyncEngine({
        db,
        pushSync: (request): Promise<SyncResponse> => {
          pushes.push(request);
          return Promise.resolve({ results: [], changes: {}, conflicts: [], cursor: 0 });
        },
        fetchBootstrap: () => Promise.reject(new Error('no dump expected')),
        fold: foldSrs,
        nowIso: () => T1,
        isOnline: () => true,
      });
      await engine.syncNow();
      expect(pushes, String(native)).toHaveLength(1);
      engine.stop();
    }
  });

  it('isNewerDatabase: the native version floored to a Dexie version', () => {
    expect(isNewerDatabase(DB_SCHEMA_VERSION * 10)).toBe(false);
    expect(isNewerDatabase(DB_SCHEMA_VERSION * 10 + 9)).toBe(false);
    expect(isNewerDatabase((DB_SCHEMA_VERSION + 1) * 10)).toBe(true);
  });

  it('DB_SCHEMA_VERSION is the last version dexie.ts declares', () => {
    const source = readFileSync(new URL('../src/app/db/dexie.ts', import.meta.url), 'utf8');
    const versions = [...source.matchAll(/db\.version\((\d+)\)/gu)].map((m) => Number(m[1]));
    expect(Math.max(...versions)).toBe(DB_SCHEMA_VERSION);
  });
});

describe('the media catch-up (dexie.ts:114)', () => {
  it('media is a late table re-read once from the dump, like the others', async () => {
    expect(CATCH_UP_TABLES.map((entry) => entry.table)).toContain('media');
    const { db, tables } = memorySyncDb();
    tables.syncMeta?.rows.set(CURSOR_KEY, { key: CURSOR_KEY, value: 50 });
    for (const { key, table } of CATCH_UP_TABLES) {
      if (table !== 'media') tables.syncMeta?.rows.set(key, { key, value: T1 });
    }
    const video: MediaRow = {
      id: '01HZZ00000000000000000VID0',
      owner_kind: 'technique',
      owner_id: 'kimura',
      url: 'https://www.youtube.com/watch?v=abcdefghijk',
      provider: 'youtube',
      provider_id: 'abcdefghijk',
      title: 'Kimura grip',
      sort_order: 0,
      created_at: T1,
      updated_at: T1,
      deleted_at: null,
      updated_seq: 12,
    };
    const fetchBootstrap = vi.fn(() =>
      Promise.resolve({ cursor: 60, changes: { media: [video] } }),
    );
    const engine = createSyncEngine({
      db,
      pushSync: (request): Promise<SyncResponse> =>
        Promise.resolve({ results: [], changes: {}, conflicts: [], cursor: request.cursor }),
      fetchBootstrap,
      fold: foldSrs,
      nowIso: () => T1,
      isOnline: () => true,
    });
    await engine.syncNow();
    expect(fetchBootstrap).toHaveBeenCalledTimes(1);
    expect(tables.media?.rows.get(video.id)).toMatchObject({ title: 'Kimura grip' });
    // Once: the flag is set, the next round fetches no dump.
    await engine.syncNow();
    expect(fetchBootstrap).toHaveBeenCalledTimes(1);
    engine.stop();
  });
});

describe('a busy sync lease (423) is waited out, not a sync error (routes/sync.ts:47)', () => {
  const busy = (): Error =>
    Object.assign(new Error('another sync is in progress'), { name: 'ApiError', status: 423 });

  it('two 423s, then the round goes through: the status ends idle', async () => {
    const { db } = memorySyncDb();
    let calls = 0;
    const engine = createSyncEngine({
      db,
      pushSync: (request): Promise<SyncResponse> => {
        calls += 1;
        if (calls <= 2) return Promise.reject(busy());
        return Promise.resolve({ results: [], changes: {}, conflicts: [], cursor: request.cursor });
      },
      fetchBootstrap: () => Promise.reject(new Error('no dump expected')),
      fold: foldSrs,
      nowIso: () => T1,
      isOnline: () => true,
      leaseRetryMs: 1,
    });
    await engine.syncNow();
    expect(calls).toBe(3);
    expect(engine.getStatus().state).toBe('idle');
    engine.stop();
  });

  it('a lease busy past the retries is a failure, as before', async () => {
    const { db } = memorySyncDb();
    let calls = 0;
    const engine = createSyncEngine({
      db,
      pushSync: (): Promise<SyncResponse> => {
        calls += 1;
        return Promise.reject(busy());
      },
      fetchBootstrap: () => Promise.reject(new Error('no dump expected')),
      fold: foldSrs,
      nowIso: () => T1,
      isOnline: () => true,
      leaseRetryMs: 1,
      backoffBaseMs: 600_000,
    });
    await engine.syncNow();
    expect(calls).toBe(1 + LEASE_RETRIES);
    expect(engine.getStatus().state).toBe('error');
    engine.stop();
  });
});
