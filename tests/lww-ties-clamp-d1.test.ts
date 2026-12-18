/**
 * Ties and the clamp (owner decisions 2026-10-31, against local D1).
 *
 * 1. "Sync ties — rare + visible" (max review findings #35, #43–#45): two
 *    devices whose clocks trail the stored row both stamp "just after" it,
 *    and the second push tied the first: strict-greater last-write-wins
 *    wrote nothing — the edit reverted with no revision and no toast. A tie
 *    whose content differs now loses like an older write (its version kept in
 *    revisions, a conflict reported, the winner sent back); a tie with the
 *    same content is still nothing to keep.
 * 2. The same push's next write to that row, built on the tied version
 *    (#44): its base equals the stored instant, so it overwrote the other
 *    device's row as the owner's own second write — no revision. It is a
 *    conflict now: the row it replaces goes to revisions.
 * 3. "Clock clamp — keep it after" (#36): a write stamped beyond now + 5 min
 *    was clamped to server now, below a row stored a little later by a
 *    device fast by under 5 min, and the newer edit lost. A clamped write
 *    lands at the later of now and just after the stored row (never more
 *    than the window ahead).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SYNC_CLOCK_SKEW_MAX_MS } from '../src/shared/constants';
import type { SyncMutation } from '../src/shared/types';
import { applyMutations } from '../src/worker/db';
import { startLocalD1, type LocalD1 } from './helpers/localD1';

let server: LocalD1 | null = null;

beforeAll(async () => {
  server = await startLocalD1('lww-ties-clamp');
}, 60_000);

afterAll(async () => {
  await server?.dispose();
});

function db(): D1Database {
  if (server === null) throw new Error('no D1');
  return server.db;
}

const NOW = '2026-10-31T10:00:00.000Z';
const at = (ms: number): string => new Date(Date.parse(NOW) + ms).toISOString();

let opSeq = 0;
const opId = (): string => `01TIE${String((opSeq += 1)).padStart(21, '0')}`;

function positionOp(
  id: string,
  name: string,
  updatedAt: string,
  base: string | null,
): SyncMutation {
  return {
    opId: opId(),
    table: 'positions',
    pk: id,
    baseUpdatedAt: base,
    row: {
      id,
      name,
      kind: 'position',
      type: null,
      notes_md: '',
      sort_order: 0,
      created_at: at(-60_000),
      updated_at: updatedAt,
      deleted_at: null,
    },
  };
}

async function stored(id: string): Promise<{ name: string; updated_at: string } | null> {
  return db()
    .prepare('SELECT name, updated_at FROM positions WHERE id = ?')
    .bind(id)
    .first<{ name: string; updated_at: string }>();
}

async function revisionsOf(id: string): Promise<string[]> {
  const rows = await db()
    .prepare(
      "SELECT content_json FROM revisions WHERE entity_table = 'positions' AND entity_id = ? ORDER BY id",
    )
    .bind(id)
    .all<{ content_json: string }>();
  return rows.results.map((r) => (JSON.parse(r.content_json) as { name: string }).name);
}

describe('a tie whose content differs is a lost write, kept and reported', () => {
  it('the second device’s edit at the same instant goes to revisions with a conflict', async () => {
    const S = at(-1000);
    await applyMutations(db(), 0, [positionOp('tie_a', 'Mount', S, null)], NOW);
    // Both devices trail S: each stamps S + 1 ms.
    await applyMutations(db(), 0, [positionOp('tie_a', 'Mount (phone)', at(-999), S)], NOW);
    const response = await applyMutations(
      db(),
      0,
      [positionOp('tie_a', 'Mount (desktop)', at(-999), S)],
      NOW,
    );
    expect((await stored('tie_a'))?.name).toBe('Mount (phone)');
    expect(await revisionsOf('tie_a')).toEqual(['Mount (desktop)']);
    expect(response.conflicts.map((c) => c.pk)).toEqual(['tie_a']);
    // The winner rides back, so the desktop shows what the server keeps.
    const sentBack = (response.changes.positions ?? []) as { id: string; name: string }[];
    expect(sentBack.find((row) => row.id === 'tie_a')?.name).toBe('Mount (phone)');
  });

  it('the same content at the same instant is still nothing to keep', async () => {
    const S = at(-2000);
    await applyMutations(db(), 0, [positionOp('tie_b', 'Guard', S, null)], NOW);
    await applyMutations(db(), 0, [positionOp('tie_b', 'Closed guard', at(-1999), S)], NOW);
    const response = await applyMutations(
      db(),
      0,
      [positionOp('tie_b', 'Closed guard', at(-1999), S)],
      NOW,
    );
    expect(await revisionsOf('tie_b')).toEqual([]);
    expect(response.conflicts).toEqual([]);
  });

  it('the same push’s next write, built on the tied version, keeps the other device’s row', async () => {
    const S = at(-3000);
    await applyMutations(db(), 0, [positionOp('tie_c', 'Back', S, null)], NOW);
    await applyMutations(db(), 0, [positionOp('tie_c', 'Back (phone tidy)', at(-2999), S)], NOW);
    // The desktop: a merge at S + 1 (ties), then a second merge built on it.
    const response = await applyMutations(
      db(),
      0,
      [
        positionOp('tie_c', 'Back (desktop merge 1)', at(-2999), S),
        positionOp('tie_c', 'Back (desktop merge 2)', at(-2990), at(-2999)),
      ],
      NOW,
    );
    expect((await stored('tie_c'))?.name).toBe('Back (desktop merge 2)');
    // Neither the phone's tidy nor the first merge is lost without a trace.
    expect(await revisionsOf('tie_c')).toEqual(['Back (desktop merge 1)', 'Back (phone tidy)']);
    expect(response.conflicts).toHaveLength(2);
  });
});

// The second edit lands a few ms past the first (a floored write lands 1–999 ms past
// the row it replaces); exactly 1 ms past, it would tie the re-stamped winner and be
// kept in revisions in its turn.
describe('the edit built on a lost tie, in a LATER push, keeps the other device’s row (#44; ded0207 review)', () => {
  it('the next round: the winner goes to revisions, not overwritten without a trace', async () => {
    const S = at(-4000);
    await applyMutations(db(), 0, [positionOp('tie_d', 'Guard', S, null)], NOW);
    await applyMutations(db(), 0, [positionOp('tie_d', 'Guard (phone tidy)', at(-3999), S)], NOW);
    // The desktop's first edit ties and loses; its second, built on the
    // first, goes up in the next round.
    await applyMutations(db(), 0, [positionOp('tie_d', 'Guard (desktop 1)', at(-3999), S)], NOW);
    const response = await applyMutations(
      db(),
      0,
      [positionOp('tie_d', 'Guard (desktop 2)', at(-3990), at(-3999))],
      NOW,
    );
    expect((await stored('tie_d'))?.name).toBe('Guard (desktop 2)');
    expect(await revisionsOf('tie_d')).toEqual(['Guard (desktop 1)', 'Guard (phone tidy)']);
    expect(response.conflicts).toHaveLength(1);
  });

  it('a retry that replays the lost op with the next one: the same', async () => {
    const S = at(-5000);
    await applyMutations(db(), 0, [positionOp('tie_e', 'Back', S, null)], NOW);
    await applyMutations(db(), 0, [positionOp('tie_e', 'Back (phone)', at(-4999), S)], NOW);
    const lost = positionOp('tie_e', 'Back (desktop 1)', at(-4999), S);
    await applyMutations(db(), 0, [lost], NOW); // its response was lost: the push is sent again
    await applyMutations(
      db(),
      0,
      [lost, positionOp('tie_e', 'Back (desktop 2)', at(-4990), at(-4999))],
      NOW,
    );
    expect(await revisionsOf('tie_e')).toEqual(['Back (desktop 1)', 'Back (phone)']);
  });

  it('the winner is re-stamped 1 ms on, with a fresh seq: both devices pull it again', async () => {
    const S = at(-6000);
    await applyMutations(db(), 0, [positionOp('tie_f', 'Mount', S, null)], NOW);
    await applyMutations(db(), 0, [positionOp('tie_f', 'Mount (phone)', at(-5999), S)], NOW);
    const before = await db()
      .prepare('SELECT updated_seq FROM positions WHERE id = ?')
      .bind('tie_f')
      .first<{ updated_seq: number }>();
    await applyMutations(db(), 0, [positionOp('tie_f', 'Mount (desktop)', at(-5999), S)], NOW);
    const row = await db()
      .prepare('SELECT name, updated_at, updated_seq FROM positions WHERE id = ?')
      .bind('tie_f')
      .first<{ name: string; updated_at: string; updated_seq: number }>();
    expect(row?.name).toBe('Mount (phone)');
    expect(row?.updated_at).toBe(at(-5998));
    expect(row?.updated_seq).toBeGreaterThan(before?.updated_seq ?? Infinity);
  });
});

describe('the accepted cost of the re-stamp (17e4adb review; SPEC §4 step 5)', () => {
  it('the WINNING device’s own next write, before it pulls the re-stamp, reads as a conflict — kept, not lost', async () => {
    const S = at(-7000);
    await applyMutations(db(), 0, [positionOp('tie_g', 'Mount', S, null)], NOW);
    await applyMutations(db(), 0, [positionOp('tie_g', 'Mount (phone)', at(-6999), S)], NOW);
    await applyMutations(db(), 0, [positionOp('tie_g', 'Mount (desktop)', at(-6999), S)], NOW);
    // The phone edits again, built on its own winning version (base at -6999).
    const response = await applyMutations(
      db(),
      0,
      [positionOp('tie_g', 'Mount (phone 2)', at(-6990), at(-6999))],
      NOW,
    );
    expect((await stored('tie_g'))?.name).toBe('Mount (phone 2)');
    // Its own earlier version is archived with a conflict: visible, nothing lost.
    expect(await revisionsOf('tie_g')).toEqual(['Mount (desktop)', 'Mount (phone)']);
    expect(response.conflicts).toHaveLength(1);
  });
});

describe('a clamped write lands just after the row it replaces', () => {
  it('a later edit from a clock more than 5 min fast wins over a row stored 4 min ahead', async () => {
    // The desktop (clock +4 min) stored the row: inside the window, kept.
    const stored4 = at(4 * 60_000);
    await applyMutations(db(), 0, [positionOp('clamp_a', 'Half guard', stored4, null)], NOW);
    // The phone (clock +7 min) pulled it, then edits: beyond the window.
    const response = await applyMutations(
      db(),
      0,
      [positionOp('clamp_a', 'Half guard (edited)', at(7 * 60_000), stored4)],
      NOW,
    );
    const row = await stored('clamp_a');
    expect(row?.name).toBe('Half guard (edited)');
    expect(row?.updated_at).toBe(at(4 * 60_000 + 1));
    expect(response.conflicts).toEqual([]);
    expect(await revisionsOf('clamp_a')).toEqual([]);
  });

  it('never more than the window ahead: past a row stored beyond it, the write still loses', async () => {
    // A legacy row stamped 10 min ahead (before the clamp existed).
    const far = at(10 * 60_000);
    await db()
      .prepare(
        `INSERT INTO positions (id, name, kind, type, notes_md, sort_order, created_at, updated_at, updated_seq, deleted_at)
         VALUES ('clamp_b', 'Legacy', 'position', NULL, '', 0, ?, ?, 1, NULL)`,
      )
      .bind(far, far)
      .run();
    await applyMutations(
      db(),
      0,
      [positionOp('clamp_b', 'Legacy (edited)', at(20 * 60_000), far)],
      NOW,
    );
    expect((await stored('clamp_b'))?.name).toBe('Legacy');
    expect(await revisionsOf('clamp_b')).toEqual(['Legacy (edited)']);
    expect(Date.parse(at(SYNC_CLOCK_SKEW_MAX_MS))).toBeLessThan(Date.parse(far));
  });
});
