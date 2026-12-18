/**
 * F2 unit tests — pure sync helpers (SPEC §4): seq-block math, clock clamp,
 * the LWW decision table (incl. tombstone-vs-edit in both orders), the
 * revision-archiving predicate (Phase 5 D7), pk plumbing, cursor math, and
 * the auth compare. No database, no network.
 */
import { describe, expect, it } from 'vitest';
import { constantTimeEqual, parseBearer } from '../src/worker/auth';
import { SYNC_TABLE_NAMES } from '../src/shared/constants';
import {
  blockRange,
  clampUpdatedAt,
  createRequestClamp,
  decideLww,
  maxSeqIn,
  pkToEntityId,
  serverRuleProblem,
  shouldArchiveRevision,
  withWinners,
} from '../src/worker/db';
import { seedRequestSchema } from '../src/worker/routes/content';
import { syncMutationSchema } from '../src/shared/schemas';
import type { SyncChanges } from '../src/shared/types';

describe('blockRange (§4.1 seq math)', () => {
  it('derives the reserved block from the post-increment RETURNING value', () => {
    // change_seq was 0, reserving 5 → UPDATE returns 5 → block 1..5
    expect(blockRange(5, 5)).toEqual({ first: 1, last: 5 });
    // change_seq was 42, reserving 1 → returns 43 → block 43..43
    expect(blockRange(43, 1)).toEqual({ first: 43, last: 43 });
    expect(blockRange(100, 3)).toEqual({ first: 98, last: 100 });
  });
});

describe('clampUpdatedAt (§4.4 clock-skew guard)', () => {
  const now = '2026-07-09T12:00:00.000Z';

  it('passes through past and present timestamps', () => {
    expect(clampUpdatedAt('2026-07-09T11:59:00.000Z', now)).toBe('2026-07-09T11:59:00.000Z');
    expect(clampUpdatedAt(now, now)).toBe(now);
  });

  it('passes through future timestamps within the 5 min skew window', () => {
    expect(clampUpdatedAt('2026-07-09T12:04:59.000Z', now)).toBe('2026-07-09T12:04:59.000Z');
    // exactly now + 5 min is NOT beyond the window
    expect(clampUpdatedAt('2026-07-09T12:05:00.000Z', now)).toBe('2026-07-09T12:05:00.000Z');
  });

  it('clamps timestamps beyond now + 5 min to server now', () => {
    expect(clampUpdatedAt('2026-07-09T12:05:00.001Z', now)).toBe(now);
    expect(clampUpdatedAt('2027-01-01T00:00:00.000Z', now)).toBe(now);
  });

  it('leaves unparseable input untouched (zod already rejected it upstream)', () => {
    expect(clampUpdatedAt('not-a-date', now)).toBe('not-a-date');
  });
});

describe('createRequestClamp (§4.4: one request keeps the writes to a row in order)', () => {
  const now = '2026-07-09T12:00:00.000Z';
  const fast = (minutes: number): string =>
    new Date(Date.parse(now) + minutes * 60_000).toISOString();

  it('two clamped writes to one row: the second 1 ms after the first, never a tie', () => {
    const clamp = createRequestClamp(now);
    expect(clamp('techniques|a', fast(10))).toBe(now);
    expect(clamp('techniques|a', fast(10.01))).toBe('2026-07-09T12:00:00.001Z');
    expect(clamp('techniques|a', fast(10.02))).toBe('2026-07-09T12:00:00.002Z');
    // Another row starts at server now again.
    expect(clamp('techniques|b', fast(10))).toBe(now);
  });

  it('a clamped write after an unclamped one to the same row still comes after it', () => {
    const clamp = createRequestClamp(now);
    expect(clamp('techniques|a', fast(4))).toBe(fast(4));
    expect(clamp('techniques|a', fast(6))).toBe(new Date(Date.parse(fast(4)) + 1).toISOString());
  });

  it('writes inside the window pass through untouched', () => {
    const clamp = createRequestClamp(now);
    expect(clamp('techniques|a', fast(1))).toBe(fast(1));
    expect(clamp('techniques|a', fast(0.5))).toBe(fast(0.5));
  });
});

describe('decideLww (§4.5 strict-greater LWW)', () => {
  const t1 = '2026-07-09T10:00:00.000Z';
  const t2 = '2026-07-09T11:00:00.000Z';
  const t3 = '2026-07-09T12:00:00.000Z';

  it('inserts when there is no existing row', () => {
    expect(decideLww(t1, null, null)).toEqual({ action: 'insert' });
    expect(decideLww(t1, null, t1)).toEqual({ action: 'insert' });
  });

  it('incoming wins strictly-greater; clean fast-forward when base matches', () => {
    expect(decideLww(t2, t1, t1)).toEqual({ action: 'overwrite', conflict: false });
  });

  it('incoming wins but existing moved since base → conflict (revision of the overwritten row)', () => {
    expect(decideLww(t3, t2, t1)).toEqual({ action: 'overwrite', conflict: true });
    expect(decideLww(t3, t2, null)).toEqual({ action: 'overwrite', conflict: true });
  });

  it('exact tie is a no-op acked as applied', () => {
    expect(decideLww(t2, t2, t1)).toEqual({ action: 'noop' });
    expect(decideLww(t2, t2, t2)).toEqual({ action: 'noop' });
  });

  it('incoming loses → op consumed, incoming goes to revisions', () => {
    expect(decideLww(t1, t2, t1)).toEqual({ action: 'lose' });
    expect(decideLww(t1, t2, null)).toEqual({ action: 'lose' });
  });

  it('tombstone vs edit competes as normal LWW in BOTH orders', () => {
    // Device A deletes at t2 (tombstone row, updated_at=t2). Device B edited
    // at t1. Tombstone arrives after the edit: tombstone wins.
    expect(decideLww(t2, t1, t1)).toEqual({ action: 'overwrite', conflict: false });
    // Reverse order: a LATER edit (t3) arrives after a tombstone landed at t2
    // (base was t1 — the editor never saw the delete) → edit resurrects the
    // row, tombstone is preserved in revisions via conflict.
    expect(decideLww(t3, t2, t1)).toEqual({ action: 'overwrite', conflict: true });
    // And an EARLIER edit arriving after the tombstone loses to it.
    expect(decideLww(t1, t2, t1)).toEqual({ action: 'lose' });
  });
});

describe('shouldArchiveRevision (§4 step 5 — NO_REVISION_TABLES, Phase 5 D7)', () => {
  it('graph_layout losers are dropped, not archived (no revisions row, no conflict toast)', () => {
    expect(shouldArchiveRevision('graph_layout')).toBe(false);
  });

  it('weekly_themes losers are dropped too: the later pick simply replaces the week', () => {
    expect(shouldArchiveRevision('weekly_themes')).toBe(false);
  });

  it('offmat_entries losers are dropped too: the later edit of one input replaces it', () => {
    expect(shouldArchiveRevision('offmat_entries')).toBe(false);
  });

  it('every other LWW table keeps archiving its losers', () => {
    expect(shouldArchiveRevision('media')).toBe(true);
    expect(shouldArchiveRevision('positions')).toBe(true);
    // graph_layout, weekly_themes and offmat_entries are the ONLY exceptions —
    // a new table archives by default.
    expect(SYNC_TABLE_NAMES.filter((table) => !shouldArchiveRevision(table))).toEqual([
      'graph_layout',
      'weekly_themes',
      'offmat_entries',
    ]);
  });
});

describe('withWinners (§4 step 8 — a losing op gets the winner back)', () => {
  const winnerPick = {
    week_start: '2026-10-05',
    position_ids: '["back_control"]',
    updated_at: '2026-10-05T10:00:00.000Z',
    updated_seq: 40,
  };

  it('adds the winner even when the pull (above the cursor) did not hold it', () => {
    const merged = withWinners({}, [{ table: 'weekly_themes', row: winnerPick }]);
    expect(merged.weekly_themes).toEqual([winnerPick]);
  });

  it('never doubles a pk the pull already holds (the pulled row is at least as new)', () => {
    const pulledNewer = { ...winnerPick, position_ids: '["mount"]', updated_seq: 52 };
    const merged = withWinners({ weekly_themes: [pulledNewer] }, [
      { table: 'weekly_themes', row: winnerPick },
    ]);
    expect(merged.weekly_themes).toEqual([pulledNewer]);
  });

  it('keys tuple pks on every column (technique_concepts)', () => {
    const link = (concept: string) => ({
      technique_id: 'knee_cut',
      concept_id: concept,
      updated_at: '2026-10-05T10:00:00.000Z',
      updated_seq: 7,
      deleted_at: null,
    });
    const merged = withWinners({ technique_concepts: [link('kuzushi')] }, [
      { table: 'technique_concepts', row: link('frames') },
      { table: 'technique_concepts', row: link('kuzushi') },
    ]);
    expect(merged.technique_concepts?.map((r) => r.concept_id)).toEqual(['kuzushi', 'frames']);
  });

  it('no winner: the very same changes object', () => {
    const changes = { weekly_themes: [winnerPick] };
    expect(withWinners(changes, [])).toBe(changes);
  });
});

describe('pkToEntityId', () => {
  it('keeps string pks verbatim (ids may contain / & .)', () => {
    expect(pkToEntityId('entry_from_half_guard_/_failed_butterfly')).toBe(
      'entry_from_half_guard_/_failed_butterfly',
    );
  });
  it('joins technique_concepts tuple pks deterministically', () => {
    expect(pkToEntityId(['knee_slide', 'kuzushi'])).toBe('knee_slide::kuzushi');
  });
});

describe('maxSeqIn (§4.8 monotonic cursor input)', () => {
  it('finds the max updated_seq across all pulled tables', () => {
    const changes = {
      positions: [{ updated_seq: 3 }, { updated_seq: 7 }],
      review_log: [{ updated_seq: 12 }],
    } as unknown as SyncChanges;
    expect(maxSeqIn(changes)).toBe(12);
  });
  it('returns 0 for an empty change set (cursor stays put)', () => {
    expect(maxSeqIn({} as SyncChanges)).toBe(0);
  });
});

describe('auth (§5)', () => {
  it('constantTimeEqual matches only identical strings', () => {
    expect(constantTimeEqual('secret-token', 'secret-token')).toBe(true);
    expect(constantTimeEqual('secret-token', 'secret-tokeN')).toBe(false);
    expect(constantTimeEqual('secret-token', 'secret-token-longer')).toBe(false);
    expect(constantTimeEqual('', '')).toBe(true);
    expect(constantTimeEqual('', 'x')).toBe(false);
  });

  it('parseBearer extracts the token and rejects other schemes', () => {
    expect(parseBearer('Bearer abc123')).toBe('abc123');
    expect(parseBearer('bearer abc123')).toBe('abc123'); // scheme is case-insensitive
    expect(parseBearer('Basic abc123')).toBeNull();
    expect(parseBearer(undefined)).toBeNull();
    expect(parseBearer('Bearer')).toBeNull();
  });
});

describe('the stored-link rule is the Worker’s (SPEC §3 media; review round 1, F5)', () => {
  const media = (url: string) => ({
    id: '01J0000000000000000000010',
    owner_kind: 'technique' as const,
    owner_id: 'kimura',
    provider: 'link',
    provider_id: url,
    url,
    title: '',
    sort_order: 0,
    created_at: '2026-10-29T10:00:00.000Z',
    updated_at: '2026-10-29T10:00:00.000Z',
    deleted_at: null,
  });
  const op = (url: string) => ({
    opId: '01J0000000000000000000011',
    table: 'media' as const,
    pk: '01J0000000000000000000010',
    row: media(url),
    baseUpdatedAt: null,
  });

  it('a sync op whose url breaks the rule is refused by the Worker, not by the shared shape', () => {
    for (const url of ['javascript:alert(1)', 'https://192.168.1.10/a.mp4', 'not a url']) {
      expect(syncMutationSchema.safeParse(op(url)).success, url).toBe(true);
      expect(serverRuleProblem(op(url)), url).toBe('row.url: not a link this app accepts');
    }
    expect(serverRuleProblem(op('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=750'))).toBeNull();
  });

  it('the seed import (a backup round-trip) holds the same rule', () => {
    expect(seedRequestSchema.safeParse({ media: [media('javascript:alert(1)')] }).success).toBe(
      false,
    );
    expect(
      seedRequestSchema.safeParse({
        media: [media('https://cdn.example.com/clips/kimura.mp4#t=90')],
      }).success,
    ).toBe(true);
  });
});
