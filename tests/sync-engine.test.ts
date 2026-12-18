/**
 * F3 tests — pure sync logic (SPEC §4): LWW decide table (both
 * tombstone-vs-edit orders), echo-skip rule, atomic-apply planning,
 * two-device review interleave → identical foldSrs result, the
 * technique_concepts tuple-pk round trip, and the (message, kind) toast
 * severity plumbing. The engine's pulled-row rule the 0006 content fill
 * relies on (a pulled row lands whatever its updated_at; only a pending
 * local op skips it) is pinned at the end (SPEC §12; the server half is in
 * tests/content-fill.test.ts).
 *
 * No IndexedDB: everything under test is a pure function; network and Dexie
 * are injectable in the engine itself.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CATCH_UP_TABLES,
  CURSOR_KEY,
  LAYOUT_CATCHUP_KEY,
  THEMES_CATCHUP_KEY,
  layoutRowsToBackfill,
  pendingKey,
  pkToKey,
  rowPk,
  setDbForTesting,
  type AnySyncRow,
  type LayoutRow,
  type MatMindDb,
  type OutboxRecord,
} from '../src/app/db/dexie';
import {
  BACKOFF_MAX_MS,
  computeBackoffMs,
  createSyncEngine,
  decideLww,
  emitToast,
  nextCursor,
  planSyncResponse,
  registerSyncToast,
  setSyncEngineForTesting,
  shouldApplyPulledRow,
  sortReviewRows,
  toSyncMutation,
  type SyncEngine,
  type SyncToastKind,
} from '../src/app/sync/engine';
import { recordReview } from '../src/app/db/repo';
import { foldSrs as sharedFoldSrs } from '../src/shared/sm2';
import { canAdvanceSrs } from '../src/shared/srs';
import type {
  BootstrapResponse,
  MediaRow,
  OutboxEntry,
  ReviewLogRow,
  SrsStateRow,
  SrsFoldResult,
  SyncPk,
  SyncRequest,
  SyncResponse,
  SyncTableName,
  TechniqueRow,
} from '../src/shared/types';
import { memorySyncDb } from './helpers/memorySyncDb';

// ─── SM-2 reference twin (§9) ────────────────────────────────────────────────
// Used until shared/sm2.foldSrs (F1) lands; the probe below automatically
// switches these tests onto the shared implementation once it stops being a
// stub. The interleave assertions only require determinism (A === B).

function pythonRoundRef(value: number): number {
  const floor = Math.floor(value);
  const diff = value - floor;
  if (diff > 0.5) return floor + 1;
  if (diff < 0.5) return floor;
  return floor % 2 === 0 ? floor : floor + 1;
}

function scheduleReviewRef(
  quality: number,
  ef: number,
  interval: number,
  reps: number,
): { ef: number; interval: number; reps: number } {
  if (quality < 3) return { ef: Math.max(1.3, ef), interval: 1, reps: 0 };
  const nextEf = Math.max(1.3, ef + (0.1 - (5 - quality) * (0.08 + (5 - quality) * 0.02)));
  const nextInterval = reps === 0 ? 1 : reps === 1 ? 3 : pythonRoundRef(interval * nextEf);
  return { ef: nextEf, interval: nextInterval, reps: reps + 1 };
}

function foldSrsRef(reviews: readonly ReviewLogRow[]): SrsFoldResult {
  let ef = 2.5;
  let interval = 0;
  let reps = 0;
  let nextReview = new Date(0).toISOString();
  let lastReview: string | null = null;
  for (const review of sortReviewRows(reviews)) {
    if (review.advances !== 1) continue;
    const next = scheduleReviewRef(review.quality, ef, interval, reps);
    ef = next.ef;
    interval = next.interval;
    reps = next.reps;
    nextReview = new Date(Date.parse(review.reviewed_at) + interval * 86_400_000).toISOString();
    lastReview = review.reviewed_at;
  }
  return {
    easeFactor: ef,
    intervalDays: interval,
    repetitions: reps,
    nextReview,
    lastReview,
  };
}

const fold: (reviews: readonly ReviewLogRow[]) => SrsFoldResult = (() => {
  try {
    sharedFoldSrs([]);
    return sharedFoldSrs;
  } catch {
    return foldSrsRef;
  }
})();

function review(
  id: string,
  quality: number,
  reviewedAt: string,
  advances: 0 | 1 = 1,
): ReviewLogRow {
  return {
    id,
    technique_id: 'knee_cut_pass',
    quality,
    advances,
    recalled_text: null,
    ai_suggested_quality: null,
    reviewed_at: reviewedAt,
  };
}

// ─── LWW decide table (§4.5) ─────────────────────────────────────────────────

describe('decideLww', () => {
  const t1 = '2026-07-01T10:00:00.000Z';
  const t2 = '2026-07-01T11:00:00.000Z';

  it('applies when there is no existing row', () => {
    expect(decideLww(t1, null, null)).toEqual({ apply: true, conflict: false, revision: null });
  });

  it('incoming strictly newer with matching base: clean apply', () => {
    expect(decideLww(t2, t1, t1)).toEqual({ apply: true, conflict: false, revision: null });
  });

  it('incoming newer but base mismatch: apply + conflict, existing → revisions', () => {
    expect(decideLww(t2, t1, null)).toEqual({
      apply: true,
      conflict: true,
      revision: 'existing',
    });
  });

  it('tie: acked no-op, no conflict', () => {
    expect(decideLww(t1, t1, t1)).toEqual({ apply: false, conflict: false, revision: null });
  });

  it('incoming older: op consumed, incoming → revisions, conflict recorded', () => {
    expect(decideLww(t1, t2, t1)).toEqual({
      apply: false,
      conflict: true,
      revision: 'incoming',
    });
  });

  it('tombstone-vs-edit: later tombstone beats earlier edit', () => {
    // Device A edits at t1, device B deletes at t2 → tombstone (incoming) wins.
    const tombstoneWins = decideLww(t2, t1, t1);
    expect(tombstoneWins.apply).toBe(true);
  });

  it('tombstone-vs-edit: later edit beats earlier tombstone (revive)', () => {
    // Device B deleted at t1 (already applied), device A edits at t2 → edit wins,
    // and A edited blind (base = pre-tombstone) so the tombstone is preserved
    // in revisions as a conflict.
    const editWins = decideLww(t2, t1, '2026-07-01T09:00:00.000Z');
    expect(editWins).toEqual({ apply: true, conflict: true, revision: 'existing' });
  });
});

// ─── Echo-skip (§4 client apply) ─────────────────────────────────────────────

describe('shouldApplyPulledRow (echo-skip)', () => {
  const pending = new Set<string>([
    pendingKey('techniques', 'knee_cut_pass'),
    pendingKey('technique_concepts', ['knee_cut_pass', 'last_mile_problem']),
    pendingKey('srs_state', 'knee_cut_pass'),
    pendingKey('review_log', 'log_1'),
  ]);

  it('skips a pulled row whose (table, pk) has a pending outbox entry', () => {
    expect(shouldApplyPulledRow('techniques', 'knee_cut_pass', pending)).toBe(false);
  });

  it('applies rows without pending entries', () => {
    expect(shouldApplyPulledRow('techniques', 'entry_to_slx', pending)).toBe(true);
    expect(shouldApplyPulledRow('positions', 'knee_cut_pass', pending)).toBe(true); // other table
  });

  it('skips pending tuple pks (technique_concepts)', () => {
    expect(
      shouldApplyPulledRow('technique_concepts', ['knee_cut_pass', 'last_mile_problem'], pending),
    ).toBe(false);
    expect(
      shouldApplyPulledRow('technique_concepts', ['knee_cut_pass', 'base_posture'], pending),
    ).toBe(true);
  });

  it('graph_layout takes the DEFAULT branch: skipped while its op is pending (not always-apply)', () => {
    const layoutPending = new Set([pendingKey('graph_layout', 'half_guard_top')]);
    expect(shouldApplyPulledRow('graph_layout', 'half_guard_top', layoutPending)).toBe(false);
    expect(shouldApplyPulledRow('graph_layout', 'half_guard_bottom', layoutPending)).toBe(true);
    // A pending POSITION edit with the same key does not hold the layout row back.
    expect(shouldApplyPulledRow('graph_layout', 'knee_cut_pass', pending)).toBe(true);
  });

  it('ALWAYS applies srs_state and review_log, even with pending entries', () => {
    expect(shouldApplyPulledRow('srs_state', 'knee_cut_pass', pending)).toBe(true);
    expect(shouldApplyPulledRow('review_log', 'log_1', pending)).toBe(true);
  });

  it('tuple keys cannot collide with lookalike string keys', () => {
    expect(pkToKey(['a', 'bc'])).not.toBe(pkToKey(['ab', 'c']));
    expect(pkToKey(['a', 'b'])).not.toBe(pkToKey('ab'));
  });
});

// ─── Atomic-apply planning (§4 response apply) ───────────────────────────────

describe('planSyncResponse', () => {
  const response: SyncResponse = {
    results: [
      { opId: 'op_a', status: 'applied' },
      { opId: 'op_b', status: 'rejected', reason: 'validation failed' },
      { opId: 'op_ghost', status: 'applied' }, // never sent — must be ignored
    ],
    changes: {
      review_log: [
        review('r1', 4, '2026-07-01T10:00:00.000Z'),
        review('r2', 5, '2026-07-02T10:00:00.000Z'),
        { ...review('r3', 3, '2026-07-02T11:00:00.000Z'), technique_id: 'other_tech' },
      ],
    },
    conflicts: [
      { table: 'techniques', pk: 'knee_cut_pass', replacedAt: '2026-07-02T10:00:00.000Z' },
    ],
    cursor: 42,
  };

  it('acks applied ops, dead-letters rejected ops with the reason', () => {
    const plan = planSyncResponse(response, ['op_a', 'op_b'], 10);
    expect(plan.ackOpIds).toEqual(['op_a']);
    expect(plan.deadLetters).toEqual([{ opId: 'op_b', reason: 'validation failed' }]);
  });

  it('ignores acks for ops this client never sent', () => {
    const plan = planSyncResponse(response, ['op_b'], 10);
    expect(plan.ackOpIds).toEqual([]);
    expect(plan.deadLetters).toHaveLength(1);
  });

  it('advances the cursor monotonically (never backwards)', () => {
    expect(planSyncResponse(response, [], 10).cursor).toBe(42);
    expect(planSyncResponse(response, [], 99).cursor).toBe(99); // stale server echo
    expect(nextCursor(7, 7)).toBe(7);
  });

  it('collects deduped technique ids from pulled review_log rows', () => {
    const plan = planSyncResponse(response, [], 0);
    expect([...plan.pulledReviewTechniqueIds].sort()).toEqual(['knee_cut_pass', 'other_tech']);
  });

  it('passes conflicts through for toasting', () => {
    expect(planSyncResponse(response, [], 0).conflicts).toHaveLength(1);
  });
});

describe('computeBackoffMs', () => {
  it('doubles per consecutive failure and caps', () => {
    expect(computeBackoffMs(1)).toBe(2_000);
    expect(computeBackoffMs(2)).toBe(4_000);
    expect(computeBackoffMs(3)).toBe(8_000);
    expect(computeBackoffMs(30)).toBe(BACKOFF_MAX_MS);
  });
});

// ─── Toast severity plumbing (§4 notices) ────────────────────────────────────

describe('registerSyncToast / emitToast', () => {
  it('delivers message AND kind — the UI never string-sniffs severity', () => {
    const calls: { message: string; kind: SyncToastKind }[] = [];
    const unregister = registerSyncToast((message, kind) => {
      calls.push({ message, kind });
    });
    emitToast('3 change(s) could not sync', 'error');
    emitToast('an edit to knee_cut_pass was overwritten (kept on server history)', 'error');
    emitToast('synced', 'info');
    expect(calls.map((c) => c.kind)).toEqual(['error', 'error', 'info']);
    expect(calls[0]?.message).toBe('3 change(s) could not sync');
    unregister();
    emitToast('after unregister', 'info');
    expect(calls).toHaveLength(3);
  });

  it('a stale unregister must not detach a newer registration', () => {
    const first: string[] = [];
    const second: string[] = [];
    const unregisterFirst = registerSyncToast((message) => {
      first.push(message);
    });
    const unregisterSecond = registerSyncToast((message) => {
      second.push(message);
    });
    unregisterFirst(); // stale: last registration wins and must survive
    emitToast('still delivered', 'info');
    expect(first).toHaveLength(0);
    expect(second).toEqual(['still delivered']);
    unregisterSecond();
  });
});

// ─── Two-device review interleave (§4.7 deterministic twins) ─────────────────

describe('two-device review interleave', () => {
  // Device A reviews offline; device B reviews too; each later pulls the
  // other's rows. Arrival order differs — the fold must not.
  const a1 = review('01A0000000000000000000001', 4, '2026-07-01T10:00:00.000Z');
  const b1 = review('01B0000000000000000000001', 2, '2026-07-01T18:30:00.000Z');
  const a2 = review('01A0000000000000000000002', 5, '2026-07-02T09:15:00.000Z');
  const b2 = review('01B0000000000000000000002', 3, '2026-07-03T21:00:00.000Z');
  const loggedOnly = review('01B0000000000000000000003', 1, '2026-07-03T22:00:00.000Z', 0);

  const deviceAOrder = [a1, a2, b1, b2, loggedOnly]; // own rows first, pulled later
  const deviceBOrder = [b1, b2, loggedOnly, a1, a2];

  it('sortReviewRows yields the same (reviewed_at, id) order on both devices', () => {
    expect(sortReviewRows(deviceAOrder)).toEqual(sortReviewRows(deviceBOrder));
    expect(sortReviewRows(deviceAOrder).map((r) => r.id)).toEqual([
      a1.id,
      b1.id,
      a2.id,
      b2.id,
      loggedOnly.id,
    ]);
  });

  it('ties on reviewed_at are broken by id', () => {
    const t = '2026-07-04T10:00:00.000Z';
    const x = review('01AAA', 4, t);
    const y = review('01AAB', 5, t);
    expect(sortReviewRows([y, x]).map((r) => r.id)).toEqual(['01AAA', '01AAB']);
  });

  it('folding produces an IDENTICAL srs result on both devices', () => {
    const resultA = fold(sortReviewRows(deviceAOrder));
    const resultB = fold(sortReviewRows(deviceBOrder));
    expect(resultA).toEqual(resultB);
  });

  it('advances=0 rows are excluded from the fold', () => {
    const withLoggedOnly = fold(sortReviewRows(deviceAOrder));
    const withoutLoggedOnly = fold(sortReviewRows([a1, a2, b1, b2]));
    expect(withLoggedOnly).toEqual(withoutLoggedOnly);
  });

  it('the reference fold follows §9 SM-2 exactly (spot check)', () => {
    // q=4: ef 2.5 stays 2.5, reps 0→1, interval 1
    // q=2 (<3): reps reset to 0, interval 1, ef unchanged (max(1.3, 2.5))
    // q=5: reps 0→1, interval 1, ef 2.6
    // q=3: reps 1→2, interval 3, ef 2.6 - 0.14 = 2.46
    const result = foldSrsRef([a1, b1, a2, b2]);
    expect(result.repetitions).toBe(2);
    expect(result.intervalDays).toBe(3);
    expect(result.easeFactor).toBeCloseTo(2.46, 10);
    expect(result.lastReview).toBe(b2.reviewed_at);
    expect(result.nextReview).toBe(
      new Date(Date.parse(b2.reviewed_at) + 3 * 86_400_000).toISOString(),
    );
  });

  it('pythonRound reference rounds half to even', () => {
    expect(pythonRoundRef(2.5)).toBe(2);
    expect(pythonRoundRef(3.5)).toBe(4);
    expect(pythonRoundRef(2.51)).toBe(3);
    expect(pythonRoundRef(2.49)).toBe(2);
  });
});

// ─── technique_concepts tuple-pk round trip (§4) ─────────────────────────────

describe('technique_concepts tuple pk', () => {
  const entry: OutboxEntry = {
    opId: '01J0000000000000000000TUPLE',
    table: 'technique_concepts',
    pk: ['knee_cut_pass', 'last_mile_problem'],
    row: {
      technique_id: 'knee_cut_pass',
      concept_id: 'last_mile_problem',
      updated_at: '2026-07-01T10:00:00.000Z',
      deleted_at: null,
    },
    baseUpdatedAt: null,
    queuedAt: '2026-07-01T10:00:00.000Z',
  };

  it('outbox entry → wire mutation keeps the tuple pk and validates', () => {
    const mutation = toSyncMutation(entry);
    expect(mutation.table).toBe('technique_concepts');
    expect(mutation.pk).toEqual(['knee_cut_pass', 'last_mile_problem']);
    // Survives the JSON wire format byte-for-byte.
    const wired: unknown = JSON.parse(JSON.stringify(mutation));
    expect(wired).toEqual(mutation);
  });

  it('a pulled row derives the SAME pk via SYNC_TABLES column order', () => {
    const pulled = {
      technique_id: 'knee_cut_pass',
      concept_id: 'last_mile_problem',
      updated_at: '2026-07-01T12:00:00.000Z',
      updated_seq: 7,
      deleted_at: null,
    };
    const pk = rowPk('technique_concepts', pulled);
    expect(pk).toEqual(entry.pk);
    // ... so echo-skip recognizes the pending local edit:
    const pending = new Set([pendingKey(entry.table, entry.pk)]);
    expect(shouldApplyPulledRow('technique_concepts', pk, pending)).toBe(false);
  });

  it('string-pk tables round trip too', () => {
    expect(rowPk('techniques', { id: 'entry_to_slx' } as never)).toBe('entry_to_slx');
    // Phase 5: a pulled graph_layout row derives its pk from position_id.
    expect(
      rowPk('graph_layout', {
        position_id: 'half_guard_top',
        x: 104,
        y: -48,
        source: 'user',
        updated_at: '2026-07-01T10:00:00.000Z',
        updated_seq: 12,
      }),
    ).toBe('half_guard_top');
    expect(
      rowPk('srs_state', {
        technique_id: 'entry_to_slx',
        ease_factor: 2.5,
        interval_days: 0,
        repetitions: 0,
        next_review: '2026-07-01T10:00:00.000Z',
        last_review: null,
        seed_ease_factor: 2.5,
        seed_interval_days: 0,
        seed_repetitions: 0,
        seed_next_review: null,
        seed_last_review: null,
        updated_at: '2026-07-01T10:00:00.000Z',
      }),
    ).toBe('entry_to_slx');
  });

  it('rejects mutations targeting the derived srs_state table (§4.7)', () => {
    const poisoned = {
      ...entry,
      table: 'srs_state',
      pk: 'knee_cut_pass',
    } as unknown as OutboxEntry;
    expect(() => toSyncMutation(poisoned)).toThrow();
  });
});

// ─── Phase 5: graph_layout sync (D13 backfill, E10) ──────────────────────────

const LAYOUT_AT = '2026-07-01T10:00:00.000Z';

function layoutRow(id: string, extra: Partial<LayoutRow> = {}): LayoutRow {
  return { position_id: id, x: 104, y: 200, source: 'user', updated_at: LAYOUT_AT, ...extra };
}

describe('layoutRowsToBackfill (D13 one-time push of pre-Phase-5 hand drags)', () => {
  it('keeps a source:user row without updated_seq', () => {
    const drag = layoutRow('half_guard_top');
    expect(layoutRowsToBackfill([drag], new Set())).toEqual([drag]);
  });

  it('drops an auto row, a server-echoed row and an already-queued row', () => {
    const keep = layoutRow('mount');
    const rows = [
      layoutRow('half_guard_top', { source: 'auto' }), // derived: never pushed (D4, OQ11)
      layoutRow('half_guard_bottom', { updated_seq: 3 }), // the server already has it
      layoutRow('single_leg_x'), // a pending op already carries it
      keep,
    ];
    const pending = new Set([pkToKey('single_leg_x')]);
    expect(layoutRowsToBackfill(rows, pending)).toEqual([keep]);
  });
});

describe('weekly_themes: pk, echo-skip and the strict push schema (weekly theme)', () => {
  const themeRow = {
    week_start: '2026-10-05',
    position_ids: '["single_leg_x"]',
    updated_at: '2026-10-05T07:30:00.000Z',
  };

  it('a pulled row derives its pk from week_start', () => {
    expect(rowPk('weekly_themes', { ...themeRow, updated_seq: 41 })).toBe('2026-10-05');
  });

  it('takes the DEFAULT echo-skip branch: a pending pick is never reverted by a pull', () => {
    const pending = new Set([pendingKey('weekly_themes', '2026-10-05')]);
    expect(shouldApplyPulledRow('weekly_themes', '2026-10-05', pending)).toBe(false);
    expect(shouldApplyPulledRow('weekly_themes', '2026-09-28', pending)).toBe(true);
  });

  it('toSyncMutation keeps the string pk and refuses a non-canonical id list (it would dead-letter)', () => {
    const entry = {
      opId: '01J0000000000000000000THEME',
      table: 'weekly_themes' as const,
      pk: '2026-10-05',
      row: themeRow,
      baseUpdatedAt: null,
      queuedAt: themeRow.updated_at,
    };
    expect(toSyncMutation(entry)).toMatchObject({ table: 'weekly_themes', pk: '2026-10-05' });
    expect(() =>
      toSyncMutation({ ...entry, row: { ...themeRow, position_ids: '["b","a"]' } }),
    ).toThrow();
    expect(() =>
      toSyncMutation({ ...entry, row: { ...themeRow, week_start: '2026-10-06' } }),
    ).toThrow();
  });
});

describe('toSyncMutation: a graph_layout outbox entry (string pk)', () => {
  it('validates and keeps the string pk', () => {
    const row = layoutRow('half_guard_top');
    const mutation = toSyncMutation({
      opId: '01J0000000000000000000LAYOUT',
      table: 'graph_layout',
      pk: 'half_guard_top',
      row,
      baseUpdatedAt: null,
      queuedAt: LAYOUT_AT,
    });
    expect(mutation).toMatchObject({ table: 'graph_layout', pk: 'half_guard_top', row });
  });
});

/**
 * Just enough of Dexie for one runOnce()/bootstrap() round: an in-memory
 * outbox and syncMeta, and mirror tables that hold rows by pk — get, put,
 * bulkPut and clear read and write them, as Dexie would — while clears and
 * bulkPuts are also logged. The positions mirror starts with one named row.
 */
function fakeDb(log: string[]): {
  db: MatMindDb;
  outbox: Map<string, OutboxRecord>;
  meta: Map<string, { key: string; value: string | number }>;
  bulkPuts: Map<string, unknown[]>;
  /** The mirrors' stored rows: table → pkToKey(pk) → row. */
  mirrors: Map<SyncTableName, Map<string, unknown>>;
} {
  const outbox = new Map<string, OutboxRecord>();
  const meta = new Map<string, { key: string; value: string | number }>();
  const bulkPuts = new Map<string, unknown[]>();
  const mirrors = new Map<SyncTableName, Map<string, unknown>>([
    ['positions', new Map([['half_guard_top', { id: 'half_guard_top', name: 'Half Guard Top' }]])],
  ]);
  const mirror = (name: SyncTableName): Map<string, unknown> => {
    const existing = mirrors.get(name);
    if (existing !== undefined) return existing;
    const created = new Map<string, unknown>();
    mirrors.set(name, created);
    return created;
  };
  const store = (name: SyncTableName, row: AnySyncRow): void => {
    mirror(name).set(pkToKey(rowPk(name, row)), row);
  };
  const sorted = (): OutboxRecord[] =>
    [...outbox.values()].sort((a, b) => (a.opId < b.opId ? -1 : 1));
  const db = {
    outbox: {
      orderBy: () => ({ toArray: () => Promise.resolve(sorted()) }),
      toArray: () => Promise.resolve(sorted()),
      count: () => Promise.resolve(outbox.size),
      get: (opId: string) => Promise.resolve(outbox.get(opId)),
      delete: (opId: string) => Promise.resolve(void outbox.delete(opId)),
      bulkDelete: (opIds: string[]) => {
        for (const opId of opIds) outbox.delete(opId);
        return Promise.resolve();
      },
    },
    deadLetter: { count: () => Promise.resolve(0), put: () => Promise.resolve() },
    syncMeta: {
      get: (key: string) => Promise.resolve(meta.get(key)),
      put: (row: { key: string; value: string | number }) => {
        meta.set(row.key, row);
        return Promise.resolve();
      },
    },
    table: (name: SyncTableName) => ({
      get: (pk: SyncPk) => Promise.resolve(mirror(name).get(pkToKey(pk))),
      bulkGet: (pks: SyncPk[]) => Promise.resolve(pks.map((pk) => mirror(name).get(pkToKey(pk)))),
      clear: () => {
        log.push(`clear:${name}`);
        mirror(name).clear();
        return Promise.resolve();
      },
      put: (row: AnySyncRow) => {
        store(name, row);
        return Promise.resolve();
      },
      bulkPut: (rows: AnySyncRow[]) => {
        bulkPuts.set(name, [...(bulkPuts.get(name) ?? []), ...rows]);
        for (const row of rows) store(name, row);
        return Promise.resolve();
      },
    }),
    transaction: (_mode: string, _tables: unknown, fn: () => Promise<void>) => fn(),
  };
  return { db: db as unknown as MatMindDb, outbox, meta, bulkPuts, mirrors };
}

describe('createSyncEngine: the D13 preflight and the graph_layout conflict skip (Phase 5 E10)', () => {
  const EMPTY: SyncResponse = { results: [], changes: {}, conflicts: [], cursor: 0 };
  let unregister: (() => void) | null = null;
  afterEach(() => {
    unregister?.();
    unregister = null;
    vi.restoreAllMocks();
  });

  function engine(
    log: string[],
    db: MatMindDb,
    over: {
      preflight?: () => Promise<void>;
      push?: (request: SyncRequest) => SyncResponse;
    } = {},
  ) {
    return createSyncEngine({
      db,
      pushSync: (request) => {
        log.push(`push:${request.mutations.map((m) => `${m.table}/${String(m.pk)}`).join(',')}`);
        return Promise.resolve(over.push?.(request) ?? EMPTY);
      },
      fetchBootstrap: (): Promise<BootstrapResponse> => {
        log.push('dump');
        return Promise.resolve({ cursor: 0, changes: {} });
      },
      fold: sharedFoldSrs,
      nowIso: () => LAYOUT_AT,
      isOnline: () => true,
      ...(over.preflight !== undefined ? { preflight: over.preflight } : {}),
    });
  }

  /** A preflight that queues one never-pushed hand drag, once (like backfillGraphLayout). */
  function backfillInto(log: string[], outbox: Map<string, OutboxRecord>): () => Promise<void> {
    let done = false;
    return () => {
      log.push('preflight');
      if (!done) {
        done = true;
        outbox.set('01J0000000000000000000BACKF', {
          opId: '01J0000000000000000000BACKF',
          table: 'graph_layout',
          pk: 'half_guard_top',
          row: layoutRow('half_guard_top'),
          baseUpdatedAt: null,
          queuedAt: LAYOUT_AT,
          pkKey: pkToKey('half_guard_top'),
        });
      }
      return Promise.resolve();
    };
  }

  it('a sync round awaits the preflight before it reads the outbox, so the backfill travels in it', async () => {
    const log: string[] = [];
    const { db, outbox } = fakeDb(log);
    await engine(log, db, { preflight: backfillInto(log, outbox) }).syncNow();
    expect(log).toEqual(['preflight', 'push:graph_layout/half_guard_top']);
  });

  it('bootstrap runs the preflight BEFORE the drain: the backfilled drag is pushed before any mirror clear', async () => {
    const log: string[] = [];
    const { db, outbox } = fakeDb(log);
    await engine(log, db, {
      preflight: backfillInto(log, outbox),
      push: (request) => ({
        ...EMPTY,
        results: request.mutations.map((m) => ({ opId: m.opId, status: 'applied' as const })),
      }),
    }).bootstrap();
    const firstClear = log.findIndex((line) => line.startsWith('clear:'));
    expect(log.slice(0, firstClear)).toEqual([
      'preflight',
      'preflight', // the drain's own round: a no-op the second time
      'push:graph_layout/half_guard_top',
      'dump',
    ]);
    expect(log).toContain('clear:graph_layout');
    expect(outbox.size).toBe(0);
  });

  it('a failing preflight is warned, never fatal: the round still syncs', async () => {
    const log: string[] = [];
    const { db } = fakeDb(log);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const sync = engine(log, db, { preflight: () => Promise.reject(new Error('idb closed')) });
    await sync.syncNow();
    expect(log).toEqual(['push:']);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(sync.getStatus().state).toBe('idle');
  });

  it('a graph_layout or weekly_themes conflict raises no toast; a content conflict still does (D7)', async () => {
    const log: string[] = [];
    const { db } = fakeDb(log);
    const toasts: [string, SyncToastKind][] = [];
    unregister = registerSyncToast((message, kind) => toasts.push([message, kind]));
    await engine(log, db, {
      push: () => ({
        ...EMPTY,
        conflicts: [
          { table: 'graph_layout', pk: 'half_guard_top', replacedAt: LAYOUT_AT },
          // A raw date pk would read "an edit to 2026-10-05 was overwritten".
          { table: 'weekly_themes', pk: '2026-10-05', replacedAt: LAYOUT_AT },
          { table: 'positions', pk: 'half_guard_top', replacedAt: LAYOUT_AT },
        ],
      }),
    }).syncNow();
    expect(toasts).toEqual([
      ['an edit to Half Guard Top was overwritten (kept on server history)', 'error'],
    ]);
  });

  it('a media conflict names the video by its label, never by its ULID', async () => {
    const log: string[] = [];
    const { db } = fakeDb(log);
    const video = (id: string, title: string): MediaRow => ({
      id,
      owner_kind: 'technique',
      owner_id: 'kimura',
      provider: 'drive',
      provider_id: '3jj_kqd3EaacrUfL6S2GIdZLJpuBs4a57',
      url: 'https://drive.google.com/file/d/3jj_kqd3EaacrUfL6S2GIdZLJpuBs4a57/view?t=750',
      title,
      sort_order: 0,
      created_at: LAYOUT_AT,
      updated_at: LAYOUT_AT,
      deleted_at: null,
    });
    await db.table('media').put(video('01JTITLED00000000000000000', '  Kimura grip '));
    await db.table('media').put(video('01JUNTITLED000000000000000', ''));
    const toasts: [string, SyncToastKind][] = [];
    unregister = registerSyncToast((message, kind) => toasts.push([message, kind]));
    await engine(log, db, {
      push: () => ({
        ...EMPTY,
        conflicts: [
          { table: 'media', pk: '01JTITLED00000000000000000', replacedAt: LAYOUT_AT },
          { table: 'media', pk: '01JUNTITLED000000000000000', replacedAt: LAYOUT_AT },
          { table: 'media', pk: '01JGONE0000000000000000000', replacedAt: LAYOUT_AT },
        ],
      }),
    }).syncNow();
    expect(toasts).toEqual([
      ['an edit to the video “Kimura grip” was overwritten (kept on server history)', 'error'],
      ['an edit to a video was overwritten (kept on server history)', 'error'],
      ['an edit to a video was overwritten (kept on server history)', 'error'],
    ]);
  });
});

describe('createSyncEngine: the one-time graph_layout catch-up (an old bundle skipped rows, SPEC §14)', () => {
  const EMPTY: SyncResponse = { results: [], changes: {}, conflicts: [], cursor: 0 };
  /** The phone's drag, already below this device's cursor: the old bundle dropped it. */
  const PHONE = layoutRow('half_guard_top', {
    x: 504,
    updated_at: '2026-10-02T09:00:00.000Z',
    updated_seq: 1990,
  });
  afterEach(() => vi.restoreAllMocks());

  function engine(
    log: string[],
    db: MatMindDb,
    over: {
      preflight?: () => Promise<void>;
      push?: (request: SyncRequest) => SyncResponse;
      dump?: () => Promise<BootstrapResponse>;
    } = {},
  ) {
    return createSyncEngine({
      db,
      pushSync: (request) => {
        log.push(`push:${request.mutations.map((m) => `${m.table}/${String(m.pk)}`).join(',')}`);
        return Promise.resolve(over.push?.(request) ?? { ...EMPTY, cursor: request.cursor });
      },
      fetchBootstrap: () => {
        log.push('dump');
        return (
          over.dump?.() ?? Promise.resolve({ cursor: 2500, changes: { graph_layout: [PHONE] } })
        );
      },
      fold: sharedFoldSrs,
      nowIso: () => LAYOUT_AT,
      isOnline: () => true,
      ...(over.preflight !== undefined ? { preflight: over.preflight } : {}),
    });
  }

  function pendingOp(id: string, opId: string): OutboxRecord {
    return {
      opId,
      table: 'graph_layout',
      pk: id,
      row: layoutRow(id),
      baseUpdatedAt: null,
      queuedAt: LAYOUT_AT,
      pkKey: pkToKey(id),
    };
  }

  it("a cursor already past the rows: the dump's layout rows land once, echo-skip kept, cursor untouched", async () => {
    const log: string[] = [];
    const { db, outbox, meta, bulkPuts } = fakeDb(log);
    meta.set(CURSOR_KEY, { key: CURSOR_KEY, value: 2000 });
    // Still pending after the round (the server did not ack it): local wins locally.
    outbox.set('01J0000000000000000000MOUNT', pendingOp('mount', '01J0000000000000000000MOUNT'));
    const mountOnServer = layoutRow('mount', { x: 900, updated_seq: 1995 });
    const sync = engine(log, db, {
      dump: () =>
        Promise.resolve({ cursor: 2500, changes: { graph_layout: [PHONE, mountOnServer] } }),
    });
    await sync.syncNow();
    expect(log).toEqual(['push:graph_layout/mount', 'dump']);
    expect(bulkPuts.get('graph_layout')).toEqual([PHONE]);
    expect(meta.get(LAYOUT_CATCHUP_KEY)?.value).toBe(LAYOUT_AT);
    expect(meta.get(CURSOR_KEY)?.value).toBe(2000); // the dump's 2500 never moves it
    await sync.syncNow();
    expect(log).toEqual(['push:graph_layout/mount', 'dump', 'push:graph_layout/mount']);
    expect(sync.getStatus().state).toBe('idle');
  });

  it("runs after the push: the round's backfilled drag is acked, so the server's winner for it lands", async () => {
    const log: string[] = [];
    const { db, outbox, meta, bulkPuts } = fakeDb(log);
    meta.set(CURSOR_KEY, { key: CURSOR_KEY, value: 2000 });
    let queued = false;
    await engine(log, db, {
      preflight: () => {
        log.push('preflight');
        if (!queued) {
          queued = true;
          const op = pendingOp('half_guard_top', '01J0000000000000000000BACKF');
          outbox.set(op.opId, op);
        }
        return Promise.resolve();
      },
      // The older local drag loses at the server: acked, nothing written, no echo.
      push: (request) => ({
        ...EMPTY,
        cursor: request.cursor,
        results: request.mutations.map((m) => ({ opId: m.opId, status: 'applied' as const })),
      }),
    }).syncNow();
    expect(log).toEqual(['preflight', 'push:graph_layout/half_guard_top', 'dump']);
    expect(outbox.size).toBe(0);
    expect(bulkPuts.get('graph_layout')).toEqual([PHONE]);
  });

  it('a round from cursor 0, or a bootstrap, pulled every row itself: the flag is set, no dump', async () => {
    const fresh: string[] = [];
    const a = fakeDb(fresh);
    await engine(fresh, a.db).syncNow();
    expect(fresh).toEqual(['push:']);
    expect(a.meta.has(LAYOUT_CATCHUP_KEY)).toBe(true);
    expect(a.meta.has(THEMES_CATCHUP_KEY)).toBe(true);
    expect(a.bulkPuts.has('graph_layout')).toBe(false);

    const restored: string[] = [];
    const b = fakeDb(restored);
    b.meta.set(CURSOR_KEY, { key: CURSOR_KEY, value: 2000 });
    const sync = engine(restored, b.db);
    await sync.bootstrap();
    expect(b.meta.has(LAYOUT_CATCHUP_KEY)).toBe(true);
    expect(b.meta.has(THEMES_CATCHUP_KEY)).toBe(true);
    await sync.syncNow();
    expect(restored.filter((line) => line === 'dump')).toHaveLength(1); // bootstrap's own
  });

  it('a failed dump is warned, never fatal, and the next round retries it', async () => {
    const log: string[] = [];
    const { db, meta, bulkPuts } = fakeDb(log);
    meta.set(CURSOR_KEY, { key: CURSOR_KEY, value: 2000 });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    let calls = 0;
    const sync = engine(log, db, {
      dump: () => {
        calls += 1;
        return calls === 1
          ? Promise.reject(new Error('offline'))
          : Promise.resolve({ cursor: 2500, changes: { graph_layout: [PHONE] } });
      },
    });
    await sync.syncNow();
    expect(sync.getStatus().state).toBe('idle');
    expect(warn).toHaveBeenCalledTimes(1);
    expect(meta.has(LAYOUT_CATCHUP_KEY)).toBe(false);
    await sync.syncNow();
    expect(log).toEqual(['push:', 'dump', 'push:', 'dump']);
    expect(bulkPuts.get('graph_layout')).toEqual([PHONE]);
    expect(meta.has(LAYOUT_CATCHUP_KEY)).toBe(true);
  });
});

describe('createSyncEngine: the weekly_themes catch-up shares the late-table pass (SPEC §4, §14)', () => {
  const EMPTY: SyncResponse = { results: [], changes: {}, conflicts: [], cursor: 0 };
  const AT = '2026-10-08T07:00:00.000Z';
  const PHONE_DRAG = layoutRow('half_guard_top', { x: 504, updated_seq: 1990 });
  /** The phone's pick, already below this device's cursor: the old bundle dropped it. */
  const PHONE_PICK = {
    week_start: '2026-10-05',
    position_ids: '["single_leg_x"]',
    updated_at: '2026-10-05T07:30:00.000Z',
    updated_seq: 1991,
  };
  const LAST_WEEK = { ...PHONE_PICK, week_start: '2026-09-28', updated_seq: 1500 };

  function engine(log: string[], db: MatMindDb, dump: BootstrapResponse) {
    return createSyncEngine({
      db,
      pushSync: (request) => {
        log.push(`push:${request.mutations.map((m) => `${m.table}/${String(m.pk)}`).join(',')}`);
        return Promise.resolve({ ...EMPTY, cursor: request.cursor });
      },
      fetchBootstrap: () => {
        log.push('dump');
        return Promise.resolve(dump);
      },
      fold: sharedFoldSrs,
      nowIso: () => AT,
      isOnline: () => true,
    });
  }

  it('lists the late tables, each with its own flag (media since max review run 1)', () => {
    expect(CATCH_UP_TABLES).toEqual([
      { table: 'graph_layout', key: 'graph_layout_caught_up' },
      { table: 'weekly_themes', key: 'weekly_themes_caught_up' },
      { table: 'offmat_entries', key: 'offmat_entries_caught_up' },
      { table: 'rule_review_log', key: 'rule_review_log_caught_up' },
      { table: 'media', key: 'media_caught_up' },
    ]);
  });

  it('both owed: ONE dump serves both tables, both flags set, the cursor untouched', async () => {
    const log: string[] = [];
    const { db, meta, bulkPuts } = fakeDb(log);
    meta.set(CURSOR_KEY, { key: CURSOR_KEY, value: 2000 });
    const sync = engine(log, db, {
      cursor: 2500,
      changes: { graph_layout: [PHONE_DRAG], weekly_themes: [PHONE_PICK, LAST_WEEK] },
    });
    await sync.syncNow();
    expect(log).toEqual(['push:', 'dump']);
    expect(bulkPuts.get('graph_layout')).toEqual([PHONE_DRAG]);
    expect(bulkPuts.get('weekly_themes')).toEqual([PHONE_PICK, LAST_WEEK]);
    expect(meta.get(LAYOUT_CATCHUP_KEY)?.value).toBe(AT);
    expect(meta.get(THEMES_CATCHUP_KEY)?.value).toBe(AT);
    expect(meta.get(CURSOR_KEY)?.value).toBe(2000);
    await sync.syncNow();
    expect(log).toEqual(['push:', 'dump', 'push:']);
  });

  it('a device that already caught up its layout fetches the dump once more, for the themes only', async () => {
    const log: string[] = [];
    const { db, meta, bulkPuts } = fakeDb(log);
    meta.set(CURSOR_KEY, { key: CURSOR_KEY, value: 2000 });
    meta.set(LAYOUT_CATCHUP_KEY, { key: LAYOUT_CATCHUP_KEY, value: '2026-09-29T20:00:00.000Z' });
    const sync = engine(log, db, {
      cursor: 2500,
      changes: { graph_layout: [PHONE_DRAG], weekly_themes: [PHONE_PICK] },
    });
    await sync.syncNow();
    expect(log).toEqual(['push:', 'dump']);
    expect(bulkPuts.has('graph_layout')).toBe(false); // its catch-up already ran
    expect(bulkPuts.get('weekly_themes')).toEqual([PHONE_PICK]);
    expect(meta.get(LAYOUT_CATCHUP_KEY)?.value).toBe('2026-09-29T20:00:00.000Z');
    expect(meta.get(THEMES_CATCHUP_KEY)?.value).toBe(AT);
  });

  it('echo-skip: a pick still pending on this device is never replaced by the dump', async () => {
    const log: string[] = [];
    const { db, meta, outbox, bulkPuts } = fakeDb(log);
    meta.set(CURSOR_KEY, { key: CURSOR_KEY, value: 2000 });
    meta.set(LAYOUT_CATCHUP_KEY, { key: LAYOUT_CATCHUP_KEY, value: AT });
    const localPick = {
      week_start: '2026-10-05',
      position_ids: '["back_control"]',
      updated_at: '2026-10-08T06:59:00.000Z',
    };
    outbox.set('01J00000000000000000THEME1', {
      opId: '01J00000000000000000THEME1',
      table: 'weekly_themes',
      pk: '2026-10-05',
      row: localPick,
      baseUpdatedAt: null,
      queuedAt: localPick.updated_at,
      pkKey: pkToKey('2026-10-05'),
    });
    await engine(log, db, {
      cursor: 2500,
      changes: { weekly_themes: [PHONE_PICK, LAST_WEEK] },
    }).syncNow();
    // The push left the op unacked (EMPTY results): it is still pending.
    expect(log).toEqual(['push:weekly_themes/2026-10-05', 'dump']);
    expect(bulkPuts.get('weekly_themes')).toEqual([LAST_WEEK]);
    expect(meta.has(THEMES_CATCHUP_KEY)).toBe(true);
  });
});

describe('createSyncEngine: a pulled row lands whatever its updated_at (the 0006 content fill, SPEC §12)', () => {
  const SEEDED_AT = '2026-07-09T09:45:00.000Z';
  const EDITED_AT = '2026-09-29T08:00:00.000Z';
  const technique = (id: string, over: Partial<TechniqueRow> = {}): TechniqueRow => ({
    id,
    position_id: 'single_leg_x',
    name: id,
    type: null,
    leads_to: null,
    trigger: null,
    priority: null,
    cue: null,
    gi_only: 0,
    in_gameplan: 0,
    notes_md: '',
    sort_order: 0,
    created_at: SEEDED_AT,
    updated_at: SEEDED_AT,
    deleted_at: null,
    ...over,
  });
  // The device's local copies, as the migration seeded them: no trigger, no type.
  const LOCAL_TAP = technique('tap_sweep', { updated_seq: 40 });
  const LOCAL_SLEEVE = technique('sleeve_sweep', { updated_seq: 41 });
  // What 0006 leaves on the server: trigger + type filled, a fresh seq above
  // the old counter (100), updated_at exactly the device's local copy's.
  const FILLED_TAP: TechniqueRow = {
    ...LOCAL_TAP,
    trigger: 'Opponent grabs your foot, then lifts your hook away',
    type: 'sweep',
    updated_seq: 101,
  };
  const FILLED_SLEEVE: TechniqueRow = {
    ...LOCAL_SLEEVE,
    trigger: 'Opponent rises to base after a stall — sleeve grip still in hand',
    type: 'sweep',
    updated_seq: 102,
  };

  /** A device at the old cursor whose techniques mirror holds the two seeded copies. */
  function device(log: string[]): ReturnType<typeof fakeDb> {
    const fake = fakeDb(log);
    fake.meta.set(CURSOR_KEY, { key: CURSOR_KEY, value: 100 });
    // Both one-time catch-ups already ran on this device (these rounds fetch no dump).
    for (const { key } of CATCH_UP_TABLES) fake.meta.set(key, { key, value: SEEDED_AT });
    fake.mirrors.set(
      'techniques',
      new Map<string, unknown>([
        [LOCAL_TAP.id, LOCAL_TAP],
        [LOCAL_SLEEVE.id, LOCAL_SLEEVE],
      ]),
    );
    return fake;
  }

  function stored(fake: ReturnType<typeof fakeDb>, id: string): unknown {
    return fake.mirrors.get('techniques')?.get(id);
  }

  function engine(db: MatMindDb, push: (request: SyncRequest) => SyncResponse) {
    return createSyncEngine({
      db,
      pushSync: (request) => Promise.resolve(push(request)),
      fetchBootstrap: () => Promise.reject(new Error('no dump in these rounds')),
      fold: sharedFoldSrs,
      nowIso: () => EDITED_AT,
      isOnline: () => true,
    });
  }

  it('the filled rows replace the local copies although their updated_at is not newer, and the cursor moves past them', async () => {
    const log: string[] = [];
    const fake = device(log);
    // The premise: the pulled rows carry exactly the local copies' updated_at.
    for (const filled of [FILLED_TAP, FILLED_SLEEVE]) {
      expect(stored(fake, filled.id), filled.id).toMatchObject({
        trigger: null,
        type: null,
        updated_at: filled.updated_at,
      });
    }
    await engine(fake.db, () => ({
      results: [],
      changes: { techniques: [FILLED_TAP, FILLED_SLEEVE] },
      conflicts: [],
      cursor: 136,
    })).syncNow();
    expect(stored(fake, 'tap_sweep')).toEqual(FILLED_TAP);
    expect(stored(fake, 'tap_sweep')).toMatchObject({
      trigger: 'Opponent grabs your foot, then lifts your hook away',
      type: 'sweep',
    });
    expect(stored(fake, 'sleeve_sweep')).toEqual(FILLED_SLEEVE);
    expect(fake.meta.get(CURSOR_KEY)?.value).toBe(136);
  });

  it('a row with a pending local edit is echo-skipped: the local copy stays, the edit stays queued, to win at the server', async () => {
    const log: string[] = [];
    const fake = device(log);
    const { db, outbox } = fake;
    const opId = '01J0000000000000000000EDIT1';
    const edited = { ...LOCAL_SLEEVE, notes_md: 'edited offline', updated_at: EDITED_AT };
    await engine(db, () => {
      // The owner edits Sleeve Sweep while the round is in flight: the repo
      // writes the mirror and queues the op.
      fake.mirrors.get('techniques')?.set(edited.id, edited);
      outbox.set(opId, {
        opId,
        table: 'techniques',
        pk: edited.id,
        row: edited,
        baseUpdatedAt: SEEDED_AT,
        queuedAt: EDITED_AT,
        pkKey: pkToKey(edited.id),
      });
      return {
        results: [],
        changes: { techniques: [FILLED_TAP, FILLED_SLEEVE] },
        conflicts: [],
        cursor: 136,
      };
    }).syncNow();
    expect(stored(fake, 'tap_sweep')).toEqual(FILLED_TAP);
    expect(stored(fake, 'sleeve_sweep')).toBe(edited); // not FILLED_SLEEVE
    expect([...outbox.keys()]).toEqual([opId]);
  });
});

describe('createSyncEngine: a pulled srs_state row never erases a local review not pushed yet (round 5)', () => {
  // The laptop graded Knee Cut Pass on Tuesday (a lapse: due again Wednesday
  // 18:58). The phone grades it Wednesday 19:00 while a sync round is in
  // flight; that round pulls the laptop's grade and the server's srs_state
  // row folded WITHOUT the phone's (still pending) one — a row that is DUE.
  const SEEDED = '2026-10-05T10:00:00.000Z';
  const LAPTOP = '2026-10-06T16:58:00.000Z';
  const PHONE = '2026-10-07T17:00:00.000Z';
  const monday = review('01J00000000000000000MONDAY', 4, SEEDED);
  const laptop = review('01J00000000000000000LAPTOP', 2, LAPTOP);
  const phone = review('01J00000000000000000PHONE0', 4, PHONE);
  const srsRow = (reviews: readonly ReviewLogRow[]): SrsStateRow => {
    const folded = sharedFoldSrs(reviews);
    return {
      technique_id: 'knee_cut_pass',
      ease_factor: folded.easeFactor,
      interval_days: folded.intervalDays,
      repetitions: folded.repetitions,
      next_review: folded.nextReview ?? SEEDED,
      last_review: folded.lastReview,
      seed_ease_factor: 2.5,
      seed_interval_days: 0,
      seed_repetitions: 0,
      seed_next_review: null,
      seed_last_review: null,
      updated_at: SEEDED,
    };
  };

  function phoneDevice() {
    const fake = fakeDb([]);
    fake.meta.set(CURSOR_KEY, { key: CURSOR_KEY, value: 100 });
    for (const { key } of CATCH_UP_TABLES) fake.meta.set(key, { key, value: SEEDED });
    const reviews = new Map<string, unknown>([
      [monday.id, monday],
      [phone.id, phone],
    ]);
    const states = new Map<string, unknown>([['knee_cut_pass', srsRow([monday, phone])]]);
    fake.mirrors.set('review_log', reviews);
    fake.mirrors.set('srs_state', states);
    Object.assign(fake.db, {
      review_log: {
        where: (field: keyof ReviewLogRow) => ({
          equals: (value: unknown) => ({
            toArray: () =>
              Promise.resolve(
                [...reviews.values()].filter((row) => (row as ReviewLogRow)[field] === value),
              ),
          }),
        }),
      },
      srs_state: {
        get: (id: string) => Promise.resolve(states.get(id)),
        put: (row: SrsStateRow) => {
          states.set(row.technique_id, row);
          return Promise.resolve();
        },
      },
    });
    return { fake, states };
  }

  it('the pulled row is refolded with every local review, the pending one included', async () => {
    const { fake, states } = phoneDevice();
    const engine = createSyncEngine({
      db: fake.db,
      pushSync: () => {
        // The phone's grade lands in the outbox while the request is in flight.
        fake.outbox.set('01J000000000000000000PHONEOP', {
          opId: '01J000000000000000000PHONEOP',
          table: 'review_log',
          pk: phone.id,
          row: phone,
          baseUpdatedAt: null,
          queuedAt: PHONE,
          pkKey: pkToKey(phone.id),
        });
        return Promise.resolve({
          results: [],
          changes: { review_log: [laptop], srs_state: [srsRow([monday, laptop])] },
          conflicts: [],
          cursor: 140,
        });
      },
      fetchBootstrap: () => Promise.reject(new Error('no dump in this round')),
      fold: sharedFoldSrs,
      nowIso: () => PHONE,
      isOnline: () => true,
    });
    await engine.syncNow();
    const row = states.get('knee_cut_pass') as SrsStateRow;
    // Not the server's row (folded without the phone's grade, and due again):
    // the twin of what the server folds once that grade lands.
    expect(row.last_review).toBe(PHONE);
    expect(row).toMatchObject(srsRow([monday, laptop, phone]));
    expect(row.next_review > PHONE).toBe(true);
    // So "Keep going" asking it again the same evening only logs that grade:
    // SM-2 never advances twice in a day from a row that forgot the first.
    const later = '2026-10-07T17:05:00.000Z';
    expect(canAdvanceSrs(row, [phone], later)).toBe(false);
    // The pulled row alone (it forgot the phone's grade) would let it advance
    // again; the gate also reads the log, the fold's Paris day, and refuses.
    expect(canAdvanceSrs(srsRow([monday, laptop]), [], later)).toBe(true);
    expect(canAdvanceSrs(srsRow([monday, laptop]), [phone], later)).toBe(false);
  });
});

describe('createSyncEngine + recordReview: a grade not pushed yet survives every pull (round 5)', () => {
  // Knee Cut Pass, graded Monday and Tuesday (4, 4): due Friday 10:00.
  const T = 'knee_cut_pass';
  const P = 'half_guard_top';
  const r0: ReviewLogRow = {
    ...review('01J0000000000000000000R000', 4, '2026-10-05T10:00:00.000Z'),
  };
  const r1: ReviewLogRow = {
    ...review('01J0000000000000000000R001', 4, '2026-10-06T10:00:00.000Z'),
  };
  const FRIDAY = '2026-10-09T18:00:00.000Z';
  const position = {
    id: P,
    name: 'Half Guard Top',
    kind: 'position',
    type: null,
    notes_md: '',
    sort_order: 0,
    created_at: FRIDAY,
    updated_at: FRIDAY,
    deleted_at: null,
    updated_seq: 1,
  };
  const technique = {
    id: T,
    position_id: P,
    name: 'Knee Cut Pass',
    type: 'pass',
    leads_to: null,
    trigger: null,
    priority: null,
    cue: null,
    gi_only: 0,
    in_gameplan: 1,
    notes_md: '',
    sort_order: 0,
    created_at: FRIDAY,
    updated_at: FRIDAY,
    deleted_at: null,
    updated_seq: 2,
  };
  const serverRow = (seq: number): SrsStateRow => {
    const folded = sharedFoldSrs([r0, r1]);
    return {
      technique_id: T,
      ease_factor: folded.easeFactor,
      interval_days: folded.intervalDays,
      repetitions: folded.repetitions,
      next_review: folded.nextReview ?? FRIDAY,
      last_review: folded.lastReview,
      seed_ease_factor: 2.5,
      seed_interval_days: 0,
      seed_repetitions: 0,
      seed_next_review: null,
      seed_last_review: null,
      updated_at: '2026-10-06T10:00:00.000Z',
      updated_seq: seq,
    };
  };

  function device() {
    const { db, tables } = memorySyncDb();
    tables.positions?.rows.set(P, position);
    tables.techniques?.rows.set(T, technique);
    tables.review_log?.rows.set(r0.id, { ...r0, updated_seq: 3 });
    tables.review_log?.rows.set(r1.id, { ...r1, updated_seq: 4 });
    tables.srs_state?.rows.set(T, { ...serverRow(5) });
    tables.syncMeta?.rows.set(CURSOR_KEY, { key: CURSOR_KEY, value: 5 });
    for (const { key } of CATCH_UP_TABLES) tables.syncMeta?.rows.set(key, { key, value: FRIDAY });
    setDbForTesting(db);
    setSyncEngineForTesting(QUIET);
    return { db, tables };
  }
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
  const graded = (tables: Record<string, { rows: Map<string, unknown> }>) =>
    tables.srs_state?.rows.get(T) as SrsStateRow;

  afterEach(() => {
    setDbForTesting(null);
    setSyncEngineForTesting(null);
    vi.useRealTimers();
  });

  it('an srs_state row pulled ALONE is refolded with the pending grade', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(FRIDAY)); // due since 10:00
    const { db, tables } = device();
    const engine = createSyncEngine({
      db,
      pushSync: async () => {
        await recordReview(T, 4); // graded while the request is in flight
        // The server re-folded the card (another device's replayed op): its
        // srs_state row comes back with no review_log row beside it.
        return { results: [], changes: { srs_state: [serverRow(9)] }, conflicts: [], cursor: 9 };
      },
      fetchBootstrap: () => Promise.reject(new Error('no dump in this round')),
      fold: sharedFoldSrs,
      nowIso: () => new Date().toISOString(),
      isOnline: () => true,
    });
    await engine.syncNow();
    expect(tables.outbox?.rows.size).toBe(1); // still pending
    expect(graded(tables).last_review).toBe(FRIDAY);
    expect(graded(tables).next_review > FRIDAY).toBe(true);
  });

  it('a bootstrap a grade raced keeps that grade in srs_state', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(FRIDAY));
    const { db, tables } = device();
    const engine = createSyncEngine({
      db,
      pushSync: () => Promise.reject(new Error('nothing to push')),
      fetchBootstrap: async (): Promise<BootstrapResponse> => {
        await recordReview(T, 4); // another tab grades while the dump is fetched
        return {
          cursor: 5,
          changes: {
            positions: [position],
            techniques: [technique],
            review_log: [
              { ...r0, updated_seq: 3 },
              { ...r1, updated_seq: 4 },
            ],
            srs_state: [serverRow(5)],
          } as BootstrapResponse['changes'],
        };
      },
      fold: sharedFoldSrs,
      nowIso: () => new Date().toISOString(),
      isOnline: () => true,
    });
    await engine.bootstrap();
    expect(tables.outbox?.rows.size).toBe(1);
    expect(graded(tables).last_review).toBe(FRIDAY);
    // A second grade the same evening only logs.
    const reviews = [...(tables.review_log?.rows.values() ?? [])] as unknown as ReviewLogRow[];
    expect(canAdvanceSrs(graded(tables), reviews, '2026-10-09T18:05:00.000Z')).toBe(false);
  });
});

describe('createSyncEngine.discardFailed: the escape hatch for rejected changes (owner decision 2026-10-09)', () => {
  it('drops every dead-lettered change, and the failed count follows', async () => {
    const { db, tables } = memorySyncDb();
    for (const opId of ['01J0000000000000000000DEAD1', '01J0000000000000000000DEAD2']) {
      tables.deadLetter?.rows.set(opId, {
        opId,
        table: 'techniques',
        pk: 'knee_cut_pass',
        row: {},
        baseUpdatedAt: null,
        queuedAt: '2026-10-09T10:00:00.000Z',
        pkKey: 'knee_cut_pass',
        reason: 'rejected',
        deadLetteredAt: '2026-10-09T10:00:01.000Z',
      });
    }
    tables.outbox?.rows.set('01J0000000000000000000LIVE1', {
      opId: '01J0000000000000000000LIVE1',
      table: 'techniques',
      pk: 'other',
      row: {},
      baseUpdatedAt: null,
      queuedAt: '2026-10-09T10:00:00.000Z',
      pkKey: 'other',
    });
    const engine = createSyncEngine({
      db,
      pushSync: () => Promise.reject(new Error('offline')),
      fetchBootstrap: () => Promise.reject(new Error('offline')),
      fold: sharedFoldSrs,
      nowIso: () => '2026-10-09T10:00:00.000Z',
      isOnline: () => false,
    });
    await engine.discardFailed();
    expect(tables.deadLetter?.rows.size).toBe(0);
    // Only the rejected ones go: a change still waiting to sync stays queued.
    expect(tables.outbox?.rows.size).toBe(1);
    expect(engine.getStatus()).toMatchObject({ deadLettered: 0, pending: 1 });
  });
});
