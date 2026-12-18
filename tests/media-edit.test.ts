/**
 * Editing a video's label and start (src/app/db/media.ts, SPEC §7 Video): the
 * start is re-derived inside the stored url by the parser, a label edit keeps
 * the url verbatim, one transaction and one outbox op per edit (never
 * coalesced), at an instant strictly after the stored row.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setDbForTesting, type OutboxRecord } from '../src/app/db/dexie';
import { editMedia, planMediaEdit } from '../src/app/db/media';
import { setSyncEngineForTesting, type SyncEngine } from '../src/app/sync/engine';
import { syncMutationSchema } from '../src/shared/schemas';
import type { MediaRow, SyncStatus } from '../src/shared/types';
import { VIDEO_URL_MAX } from '../src/shared/video';
import { memorySyncDb } from './helpers/memorySyncDb';

const STORED_AT = '2026-10-28T10:00:00.000Z';
const CLOCK = '2026-10-29T09:00:00.000Z';
const YT = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ';
const DRIVE = 'https://drive.google.com/file/d/3jj_kqd3EaacrUfL6S2GIdZLJpuBs4a57/view';
const FILE = 'https://cdn.example.com/clips/kimura.mp4';

function quietEngine(): SyncEngine & { mutations: number } {
  const state = { mutations: 0 };
  return Object.assign(state, {
    triggerSync: () => undefined,
    syncNow: () => Promise.resolve(),
    bootstrap: () => Promise.resolve(),
    signIn: () => Promise.resolve('resumed' as const),
    discardFailed: () => Promise.resolve(),
    noteLocalMutation: () => {
      state.mutations += 1;
    },
    getStatus: (): SyncStatus => ({ state: 'idle', pending: 0, deadLettered: 0 }),
    subscribe: () => () => undefined,
    start: () => undefined,
    stop: () => undefined,
  });
}

const media = (id: string, over: Partial<MediaRow> = {}): MediaRow => ({
  id,
  owner_kind: 'technique',
  owner_id: 'kimura',
  provider: 'youtube',
  provider_id: 'dQw4w9WgXcQ',
  url: YT,
  title: '',
  sort_order: 0,
  created_at: STORED_AT,
  updated_at: STORED_AT,
  updated_seq: 41,
  deleted_at: null,
  ...over,
});

async function seeded(rows: readonly MediaRow[]) {
  const { db, tables } = memorySyncDb();
  setDbForTesting(db);
  const engine = quietEngine();
  setSyncEngineForTesting(engine);
  await tables.media?.bulkPut(rows as unknown as Record<string, unknown>[]);
  const outbox = async () => ((await tables.outbox?.toArray()) ?? []) as unknown as OutboxRecord[];
  const stored = async (id: string) =>
    (await tables.media?.get(id)) as unknown as MediaRow | undefined;
  return { engine, outbox, stored };
}

// A write floored after a stored row lands 1–999 ms after it, at random
// (owner decision 2026-10-31): these tests pin the low end, +1 ms, to keep
// exact instants (tests/instant.test.ts covers the spread).
beforeEach(() => {
  vi.spyOn(Math, 'random').mockReturnValue(0);
});

afterEach(() => {
  setDbForTesting(null);
  setSyncEngineForTesting(null);
  vi.restoreAllMocks();
});

describe('editMedia', () => {
  it('a label edit keeps the url verbatim: one op, after the stored row, no seq', async () => {
    const { engine, outbox, stored } = await seeded([media('v1')]);
    expect(await editMedia('v1', { title: '  Kimura grip ' }, () => CLOCK)).toBe('saved');
    expect(await stored('v1')).toEqual({
      ...media('v1'),
      title: 'Kimura grip',
      updated_at: CLOCK,
      updated_seq: undefined,
    });
    const ops = await outbox();
    expect(ops).toHaveLength(1);
    expect(ops[0]).toMatchObject({ table: 'media', pk: 'v1', baseUpdatedAt: STORED_AT });
    expect(ops[0]?.row).not.toHaveProperty('updated_seq');
    expect(engine.mutations).toBe(1);
  });

  it.each([
    ['youtube', media('v1'), `${YT}&t=750`],
    [
      'drive',
      media('v1', {
        provider: 'drive',
        provider_id: '3jj_kqd3EaacrUfL6S2GIdZLJpuBs4a57',
        url: `${DRIVE}?resourcekey=0-AbC`,
      }),
      `${DRIVE}?resourcekey=0-AbC&t=750`,
    ],
    ['file', media('v1', { provider: 'file', provider_id: FILE, url: FILE }), `${FILE}#t=750`],
  ])('a start edit on a %s link rewrites the url through the parser', async (_kind, row, url) => {
    const { outbox, stored } = await seeded([row]);
    expect(await editMedia('v1', { startSeconds: 750 }, () => CLOCK)).toBe('saved');
    expect((await stored('v1'))?.url).toBe(url);
    expect((await stored('v1'))?.provider).toBe(row.provider);
    expect((await stored('v1'))?.provider_id).toBe(row.provider_id);
    // Every op this writer queues is one the sync accepts.
    for (const op of await outbox()) {
      const { opId, table, pk, row: opRow, baseUpdatedAt } = op;
      expect(
        syncMutationSchema.safeParse({ opId, table, pk, row: opRow, baseUpdatedAt }).success,
      ).toBe(true);
    }
  });

  it.each([null, 0])('a start of %s clears it', async (startSeconds) => {
    const { stored } = await seeded([media('v1', { url: `${YT}&t=750` })]);
    expect(await editMedia('v1', { startSeconds }, () => CLOCK)).toBe('saved');
    expect((await stored('v1'))?.url).toBe(YT);
  });

  it('an edit that changes nothing writes nothing', async () => {
    const { engine, outbox, stored } = await seeded([
      media('v1', { url: `${YT}&t=750`, title: 'Kimura grip' }),
    ]);
    expect(
      await editMedia('v1', { startSeconds: 750.4, title: ' Kimura grip ' }, () => CLOCK),
    ).toBe('unchanged');
    expect(await editMedia('v1', {}, () => CLOCK)).toBe('unchanged');
    expect(await outbox()).toEqual([]);
    expect((await stored('v1'))?.updated_at).toBe(STORED_AT);
    expect(engine.mutations).toBe(0);
  });

  it.each([
    [
      'an Instagram link',
      media('v1', { provider: 'instagram', url: 'https://www.instagram.com/reel/Cxyz123AbCd/' }),
    ],
    ['another link', media('v1', { provider: 'link', url: 'https://vimeo.com/12345' })],
    ['a url this version cannot read', media('v1', { provider: 'vimeo', url: 'vimeo:12345' })],
  ])('a start on %s is refused before anything is written', async (_kind, row) => {
    const { engine, outbox, stored } = await seeded([row]);
    await expect(editMedia('v1', { startSeconds: 90 }, () => CLOCK)).rejects.toThrow(RangeError);
    expect(await outbox()).toEqual([]);
    expect(await stored('v1')).toEqual(row);
    expect(engine.mutations).toBe(0);
    // Clearing a start such a link never had is no edit at all.
    expect(await editMedia('v1', { startSeconds: null }, () => CLOCK)).toBe('unchanged');
  });

  it('a newer version’s row keeps its url on a label edit', async () => {
    const { stored } = await seeded([media('v1', { provider: 'vimeo', url: 'vimeo:12345' })]);
    expect(await editMedia('v1', { title: 'Seminar' }, () => CLOCK)).toBe('saved');
    expect(await stored('v1')).toMatchObject({
      provider: 'vimeo',
      url: 'vimeo:12345',
      title: 'Seminar',
    });
  });

  it('a start that would make the url too long is refused', async () => {
    const base = 'https://cdn.example.com/';
    const long = `${base}${'a'.repeat(VIDEO_URL_MAX - base.length - 4)}.mp4`;
    const { outbox } = await seeded([
      media('v1', { provider: 'file', provider_id: long, url: long }),
    ]);
    await expect(editMedia('v1', { startSeconds: 90 }, () => CLOCK)).rejects.toThrow(RangeError);
    expect(await outbox()).toEqual([]);
  });

  it('a missing or deleted video is gone', async () => {
    const { outbox } = await seeded([media('dead', { deleted_at: STORED_AT })]);
    expect(await editMedia('nope', { title: 'x' }, () => CLOCK)).toBe('gone');
    expect(await editMedia('dead', { title: 'x' }, () => CLOCK)).toBe('gone');
    expect(await outbox()).toEqual([]);
  });

  it('a row stored ahead of the clock: the write still comes strictly after it', async () => {
    const ahead = '2026-10-30T00:00:00.000Z';
    const { stored } = await seeded([media('v1', { updated_at: ahead })]);
    await editMedia('v1', { startSeconds: 90 }, () => CLOCK);
    expect((await stored('v1'))?.updated_at).toBe('2026-10-30T00:00:00.001Z');
  });

  it('two quick edits are two ops, the second based on the first (never coalesced)', async () => {
    const { outbox, stored } = await seeded([media('v1')]);
    await editMedia('v1', { startSeconds: 767 }, () => CLOCK);
    await editMedia('v1', { startSeconds: 750 }, () => CLOCK); // Start here, then a fix
    const ops = await outbox();
    expect(ops).toHaveLength(2);
    expect(ops.map((op) => op.baseUpdatedAt)).toEqual([STORED_AT, CLOCK]);
    expect(ops.map((op) => (op.row as MediaRow).url)).toEqual([`${YT}&t=767`, `${YT}&t=750`]);
    expect((await stored('v1'))?.updated_at).toBe('2026-10-29T09:00:00.001Z');
  });
});

describe('planMediaEdit', () => {
  it('is pure: the stored row is never mutated', () => {
    const row = media('v1');
    const copy = structuredClone(row);
    expect(planMediaEdit(row, { startSeconds: 90, title: 'x' }, CLOCK)).toMatchObject({
      url: `${YT}&t=90`,
      title: 'x',
      updated_at: CLOCK,
    });
    expect(row).toEqual(copy);
  });
});
