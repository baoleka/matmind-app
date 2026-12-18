/**
 * A device whose clock trails the stored row still writes after it (max
 * review run 1, repo.ts:142 and repo.ts:221): tombstoneLocal, writeTechnique,
 * writePosition, updateInboxItem, reorderMedia and setTechniqueConcept used
 * to stamp plain device time, so a causally later edit or delete of a row the
 * other device (clock fast, inside the 5-minute clamp) had stored lost the
 * server's strict-greater last-write-wins and was reverted — and so did this
 * device's own next edit after a merge it had stamped ahead of its clock.
 * They stamp `stampAfter(now, row as held)` now, like the merge, the tidy,
 * the media and the weekly theme writers.
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { setDbForTesting } from '../src/app/db/dexie';
import {
  reorderMedia,
  setTechniqueConcept,
  tombstoneLocal,
  updateInboxItem,
  writePosition,
  writeTechnique,
} from '../src/app/db/repo';
import { setSyncEngineForTesting, type SyncEngine } from '../src/app/sync/engine';
import { stampAfter } from '../src/shared/instant';
import { memorySyncDb } from './helpers/memorySyncDb';

const NOW = '2026-10-31T10:00:00.000Z';
// Stored by the other device, its clock 2 minutes fast.
const AHEAD = '2026-10-31T10:02:00.000Z';

const QUIET: SyncEngine = {
  triggerSync: () => undefined,
  syncNow: () => Promise.resolve(),
  bootstrap: () => Promise.resolve(),
  signIn: () => Promise.resolve('resumed' as const),
  discardFailed: () => Promise.resolve(),
  noteLocalMutation: () => undefined,
  getStatus: () => ({ state: 'idle', pending: 0, deadLettered: 0 }),
  subscribe: () => () => undefined,
  start: () => undefined,
  stop: () => undefined,
};

function device() {
  const { db, tables } = memorySyncDb();
  tables.positions?.rows.set('mount', {
    id: 'mount',
    name: 'Mount',
    kind: 'position',
    type: null,
    notes_md: '',
    sort_order: 0,
    created_at: AHEAD,
    updated_at: AHEAD,
    deleted_at: null,
    updated_seq: 5,
  });
  tables.techniques?.rows.set('armbar', {
    id: 'armbar',
    position_id: 'mount',
    name: 'Armbar',
    type: 'submission',
    leads_to: null,
    trigger: null,
    priority: null,
    cue: null,
    gi_only: 0,
    in_gameplan: 1,
    notes_md: '- Pinch the knees',
    sort_order: 0,
    created_at: AHEAD,
    updated_at: AHEAD,
    deleted_at: null,
    updated_seq: 6,
  });
  tables.inbox_items?.rows.set('note', {
    id: 'note',
    raw_text: 'armbar from mount',
    source: 'typed',
    status: 'pending',
    proposal_json: null,
    created_at: AHEAD,
    updated_at: AHEAD,
    deleted_at: null,
    updated_seq: 7,
  });
  for (const [id, order] of [
    ['v1', 0],
    ['v2', 1],
  ] as const) {
    tables.media?.rows.set(id, {
      id,
      owner_kind: 'technique',
      owner_id: 'armbar',
      url: `https://www.youtube.com/watch?v=${id}aaaaaaaaa`,
      provider: 'youtube',
      provider_id: `${id}aaaaaaaaa`,
      title: null,
      sort_order: order,
      created_at: AHEAD,
      updated_at: AHEAD,
      deleted_at: null,
      updated_seq: 8,
    });
  }
  tables.technique_concepts?.rows.set(['armbar', 'isolate'].join('\u001f'), {
    technique_id: 'armbar',
    concept_id: 'isolate',
    updated_at: AHEAD,
    deleted_at: null,
    updated_seq: 9,
  });
  setDbForTesting(db);
  setSyncEngineForTesting(QUIET);
  const queued = () =>
    [...(tables.outbox?.rows.values() ?? [])].map(
      (op) => (op as { table: string; row: { updated_at?: string } }).row.updated_at,
    );
  return { tables, queued };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(NOW));
});

afterEach(() => {
  vi.useRealTimers();
  setDbForTesting(null);
  setSyncEngineForTesting(null);
});

it('every plain writer stamps after the row it replaces when the clock trails it', async () => {
  const { queued } = device();
  await writeTechnique({
    id: 'armbar',
    position_id: 'mount',
    name: 'Armbar',
    notes_md: '- Hips up',
  });
  await writePosition({ id: 'mount', name: 'Mount' });
  await updateInboxItem('note', { status: 'merged' });
  await reorderMedia(['v2', 'v1']);
  await setTechniqueConcept('armbar', 'isolate', false);
  await tombstoneLocal('inbox_items', 'note');
  const stamps = queued();
  expect(stamps.length).toBeGreaterThanOrEqual(6);
  for (const stamp of stamps) expect(stamp, String(stamp)).not.toBe(NOW);
  for (const stamp of stamps) expect(stamp !== undefined && stamp > AHEAD).toBe(true);
});

it('a clock past the stored row stamps the clock; a new row the clock', () => {
  // Trailing it: 1–999 ms after it, at random (owner decision 2026-10-31).
  const floored = Date.parse(stampAfter(NOW, { updated_at: AHEAD })) - Date.parse(AHEAD);
  expect(floored >= 1 && floored <= 999, String(floored)).toBe(true);
  expect(stampAfter(AHEAD, { updated_at: NOW })).toBe(AHEAD);
  expect(stampAfter(NOW, undefined)).toBe(NOW);
  expect(stampAfter(NOW, { updated_at: null })).toBe(NOW);
});
