/**
 * Video links against a real D1 (wrangler getPlatformProxy — every migration
 * applied in order to a throwaway, non-persisted database): SPEC §3 media,
 * §4, §14 "Video links release".
 *
 * 1. Through the worker: a Drive, a file, an other-link and a timed YouTube
 *    row are accepted, stored verbatim and pulled back through the lenient
 *    pull schema; a start edit is a whole-row LWW write whose older loser
 *    lands in revisions.
 * 2. An older app version (its strict media pull schema, frozen below) that
 *    pulls a Drive row: the round fails and the device stops ('error'), but
 *    its outbox and cursor are kept and nothing is lost; after a reload
 *    (today's schema) the replay is acked from applied_ops and the Drive row
 *    arrives. This is the release note's "update both devices first".
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { CURSOR_KEY, setDbForTesting, type MatMindDb } from '../src/app/db/dexie';
import { editMedia } from '../src/app/db/media';
import { addMedia } from '../src/app/db/repo';
import { createSyncEngine, setSyncEngineForTesting, type SyncEngine } from '../src/app/sync/engine';
import { SYNC_TABLE_NAMES } from '../src/shared/constants';
import { syncChangesSchema, syncResponseSchema } from '../src/shared/schemas';
import { foldSrs } from '../src/shared/sm2';
import type {
  MediaRow,
  MutationRow,
  OutboxEntry,
  SyncMutation,
  SyncStatus,
} from '../src/shared/types';
import { parseVideoUrl, type ParsedVideo } from '../src/shared/video';
import { applyMutations, pullChanges } from '../src/worker/db';
import { startLocalD1, type LocalD1 } from './helpers/localD1';
import { memorySyncDb, type MemorySyncTable } from './helpers/memorySyncDb';

const T1 = '2026-10-29T08:00:00.000Z';
const T2 = '2026-10-29T09:00:00.000Z';
const T3 = '2026-10-29T10:00:00.000Z';
const T4 = '2026-10-29T11:00:00.000Z';
const YT = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ';
const DRIVE_ID = '3jj_kqd3EaacrUfL6S2GIdZLJpuBs4a57';
const DRIVE = `https://drive.google.com/file/d/${DRIVE_ID}/view?t=750`;

let server: LocalD1 | null = null;

beforeAll(async () => {
  server = await startLocalD1('media-links');
}, 60_000);

afterAll(async () => {
  await server?.dispose();
});

function db(): D1Database {
  if (server === null) throw new Error('no D1');
  return server.db;
}

function video(url: string): ParsedVideo {
  const parsed = parseVideoUrl(url);
  if (parsed === null) throw new Error(`${url} does not parse`);
  return parsed;
}

function mediaRow(id: string, url: string, over: Partial<MutationRow<'media'>> = {}) {
  const parsed = video(url);
  const row: MutationRow<'media'> = {
    id,
    owner_kind: 'technique',
    owner_id: 'kimura',
    provider: parsed.provider,
    provider_id: parsed.providerId,
    url: parsed.canonicalUrl,
    title: '',
    sort_order: 0,
    created_at: T1,
    updated_at: T1,
    deleted_at: null,
    ...over,
  };
  return row;
}

function put(opId: string, row: MutationRow<'media'>, base: string | null = null): SyncMutation {
  return { opId, table: 'media', pk: row.id, row, baseUpdatedAt: base };
}

async function count(sql: string, ...binds: string[]): Promise<number> {
  const row = await db()
    .prepare(sql)
    .bind(...binds)
    .first<{ n: number }>();
  return row?.n ?? -1;
}

beforeEach(async () => {
  await db().prepare('DELETE FROM media').run();
  await db().prepare("DELETE FROM revisions WHERE entity_table = 'media'").run();
});

describe('video links through the worker', () => {
  it.each([
    ['drive', DRIVE],
    ['file', 'https://cdn.example.com/clips/kimura.mp4#t=90'],
    ['link', 'https://www.tiktok.com/@coach/video/7300000000000000000'],
    ['youtube', `${YT}&t=750`],
  ])('a %s row is applied, stored verbatim and pulled back', async (provider, url) => {
    const id = `01JMEDIA${provider.toUpperCase().padEnd(18, '0')}`;
    const row = mediaRow(id, url);
    const response = await applyMutations(db(), 0, [put(`01JOP${id.slice(5)}`, row)], T1);
    expect(response.results).toEqual([{ opId: `01JOP${id.slice(5)}`, status: 'applied' }]);
    const stored = await db()
      .prepare('SELECT provider, url FROM media WHERE id = ?')
      .bind(id)
      .first<{ provider: string; url: string }>();
    expect(stored).toEqual({ provider, url });
    const pulled = await pullChanges(db(), 0);
    expect(syncChangesSchema.parse(pulled).media?.map((m) => m.url)).toContain(url);
  });

  it.each([
    'javascript:alert(1)',
    'not a url',
    'https://192.168.1.10/kimura.mp4',
    'https://user:secret@example.com/kimura.mp4',
    `https://cdn.example.com/${'a'.repeat(4096)}.mp4`,
  ])('the Worker holds the url rule: a row with %s is refused, nothing stored', async (url) => {
    const id = '01JMEDIARULE00000000000001';
    const row = { ...mediaRow(id, YT), url };
    const opId = `01JOPRULE${String(url.length).padStart(17, '0')}`;
    const response = await applyMutations(db(), 0, [put(opId, row)], T1);
    expect(response.results).toEqual([
      { opId, status: 'rejected', reason: 'row.url: not a link this app accepts' },
    ]);
    expect(await count('SELECT COUNT(*) AS n FROM media WHERE id = ?', id)).toBe(0);
    // Refused before the applied_ops marker: a replay is refused again.
    expect(await count('SELECT COUNT(*) AS n FROM applied_ops WHERE op_id = ?', opId)).toBe(0);
  });

  it('a start edit is a whole-row write: an older offline rename loses into revisions', async () => {
    const id = '01JMEDIALWW000000000000001';
    await applyMutations(db(), 0, [put('01JOPLWW00000000000000001', mediaRow(id, YT))], T1);
    // The desktop sets the start (based on T1).
    const timed = mediaRow(id, `${YT}&t=750`, { updated_at: T3 });
    await applyMutations(db(), 0, [put('01JOPLWW00000000000000002', timed, T1)], T3);
    // The phone, offline since T1, renamed it at T2: an older write, it loses.
    const renamed = mediaRow(id, YT, { title: 'Grip', updated_at: T2 });
    const response = await applyMutations(
      db(),
      0,
      [put('01JOPLWW00000000000000003', renamed, T1)],
      T4,
    );
    expect(response.conflicts).toEqual([{ table: 'media', pk: id, replacedAt: T4 }]);
    const stored = await db()
      .prepare('SELECT url, title FROM media WHERE id = ?')
      .bind(id)
      .first<{ url: string; title: string }>();
    expect(stored).toEqual({ url: `${YT}&t=750`, title: '' });
    expect(
      await count(
        "SELECT COUNT(*) AS n FROM revisions WHERE entity_table = 'media' AND entity_id = ?",
        id,
      ),
    ).toBe(1);
  });
});

/** media as an app version before the video links release pulled it (6836f07). */
const PRE_LINKS_MEDIA_ROW = z.object({
  id: z.string().min(1),
  owner_kind: z.enum(['position', 'technique']),
  owner_id: z.string().min(1),
  // The enum alone is what rejects a Drive row (its url refine did too).
  provider: z.enum(['youtube', 'instagram']),
  provider_id: z.string().min(1),
  url: z.string().min(1),
  title: z.string(),
  sort_order: z.number().int(),
  created_at: z.iso.datetime(),
  updated_at: z.iso.datetime(),
  deleted_at: z.iso.datetime().nullable(),
  updated_seq: z.number().int().nonnegative(),
});

const PRE_LINKS_RESPONSE = syncResponseSchema.extend({
  changes: syncChangesSchema.extend({ media: z.array(PRE_LINKS_MEDIA_ROW).optional() }),
});

const QUIET: SyncEngine = {
  triggerSync: () => undefined,
  syncNow: () => Promise.resolve(),
  bootstrap: () => Promise.resolve(),
  signIn: () => Promise.resolve('resumed' as const),
  discardFailed: () => Promise.resolve(),
  noteLocalMutation: () => undefined,
  getStatus: (): SyncStatus => ({ state: 'idle', pending: 0, deadLettered: 0 }),
  subscribe: () => () => undefined,
  start: () => undefined,
  stop: () => undefined,
};

interface Device {
  engine: SyncEngine;
  tables: Record<string, MemorySyncTable>;
  activate: () => void;
  /** The response check the bundle runs (apiJson's schema.parse). */
  reload: (schema: z.ZodType) => void;
  outbox: () => Promise<OutboxEntry[]>;
  mediaIds: () => Promise<string[]>;
}

/** A device bootstrapped from the server as it is now, checking responses like `schema`. */
async function newDevice(schema: z.ZodType): Promise<Device> {
  const { db: mirror, tables } = memorySyncDb();
  const changes = (await pullChanges(db(), 0)) as Record<
    string,
    Record<string, unknown>[] | undefined
  >;
  let cursor = 0;
  for (const name of SYNC_TABLE_NAMES) {
    const rows = changes[name] ?? [];
    if (rows.length > 0) await tables[name]?.bulkPut(rows);
    for (const row of rows) cursor = Math.max(cursor, Number(row.updated_seq ?? 0));
  }
  await tables.syncMeta?.put({ key: CURSOR_KEY, value: cursor });
  let check = schema;
  const engine = createSyncEngine({
    db: mirror as MatMindDb,
    pushSync: async (request) => {
      const response = await applyMutations(db(), request.cursor, request.mutations, T3);
      check.parse(response); // throws like the bundle's apiJson would
      return response;
    },
    fetchBootstrap: () => Promise.reject(new Error('no bootstrap in this test')),
    fold: foldSrs,
    nowIso: () => T3,
    isOnline: () => true,
    backoffBaseMs: 3_600_000, // no retry of its own during the test
  });
  return {
    engine,
    tables,
    activate: () => {
      setDbForTesting(mirror);
      setSyncEngineForTesting(QUIET);
    },
    reload: (next) => {
      check = next;
    },
    outbox: async () => ((await tables.outbox?.toArray()) ?? []) as unknown as OutboxEntry[],
    mediaIds: async () =>
      (((await tables.media?.toArray()) ?? []) as unknown as MediaRow[]).map((m) => m.id),
  };
}

describe('an app version from before the video links release', () => {
  let phone: Device | null = null;

  afterEach(() => {
    phone?.engine.stop();
    phone = null;
    setDbForTesting(null);
    setSyncEngineForTesting(null);
  });

  it('stops at a Drive row, loses nothing, and catches up after a reload', async () => {
    await applyMutations(
      db(),
      0,
      [put('01JOPOLD00000000000000001', mediaRow('01JMEDIAOLDYT0000000000001', YT))],
      T1,
    );
    phone = await newDevice(PRE_LINKS_RESPONSE);
    // The desktop, already on the new version, attaches a Drive link.
    const drive = mediaRow('01JMEDIAOLDDRIVE0000000001', DRIVE, { updated_at: T2 });
    await applyMutations(db(), 0, [put('01JOPOLD00000000000000002', drive)], T2);
    // The phone attached a YouTube link offline: one op in its outbox.
    phone.activate();
    await addMedia({ kind: 'technique', id: 'kimura' }, video(`${YT}&t=90`), 'Grip');
    expect(await phone.outbox()).toHaveLength(1);

    await phone.engine.syncNow();
    expect(phone.engine.getStatus().state).toBe('error');
    // The push reached the server, but the phone kept its op and its cursor.
    expect(await count("SELECT COUNT(*) AS n FROM media WHERE title = 'Grip'")).toBe(1);
    expect(await phone.outbox()).toHaveLength(1);
    expect(await phone.mediaIds()).not.toContain(drive.id);

    phone.reload(syncResponseSchema); // the update accepted
    await phone.engine.syncNow();
    expect(phone.engine.getStatus().state).toBe('idle');
    expect(await phone.outbox()).toEqual([]);
    expect(await phone.mediaIds()).toContain(drive.id);
    // The replay was acked from applied_ops: still one row.
    expect(await count("SELECT COUNT(*) AS n FROM media WHERE title = 'Grip'")).toBe(1);
  });

  it('a timed YouTube link from the new version passes the older check (it plays from 0:00 there)', async () => {
    phone = await newDevice(PRE_LINKS_RESPONSE);
    const timed = mediaRow('01JMEDIAOLDTIMED0000000001', `${YT}&t=750`, { updated_at: T2 });
    await applyMutations(db(), 0, [put('01JOPOLD00000000000000003', timed)], T2);
    await phone.engine.syncNow();
    expect(phone.engine.getStatus().state).toBe('idle');
    expect(await phone.mediaIds()).toContain(timed.id);
  });

  it('the new version edits a start and the other device pulls it', async () => {
    const id = '01JMEDIANEWEDIT00000000001';
    await applyMutations(db(), 0, [put('01JOPNEW00000000000000001', mediaRow(id, DRIVE))], T1);
    const desktop = await newDevice(syncResponseSchema);
    phone = await newDevice(syncResponseSchema);
    desktop.activate();
    expect(await editMedia(id, { startSeconds: 95, title: 'Grip break' }, () => T2)).toBe('saved');
    await desktop.engine.syncNow();
    await phone.engine.syncNow();
    const pulled = (await phone.tables.media?.get(id)) as unknown as MediaRow | undefined;
    expect(pulled).toMatchObject({
      url: `https://drive.google.com/file/d/${DRIVE_ID}/view?t=95`,
      title: 'Grip break',
    });
    desktop.engine.stop();
  });
});
