/**
 * "Mastered" bloom candidates + marks persistence (Phase 2 spec §3.10,
 * REQ-bloom-*): level 3 and unmarked; unseeded → all silent (first-run
 * backfill); > 6 in one bake → all silent; ≤ 3 at a time, the rest next
 * call; once ever (marks are never deleted); `putMarks` idempotent, marks
 * before the flag, `putMarks([], true)` still seeds; and the reducer half
 * (store/bloom.ts): detected (marks persisted first) / settled / reconcile.
 */
import { describe, expect, it } from 'vitest';
import type { GraphView } from '../src/app/screens/graph/graphData';
import { BLOOM, bloomCandidates } from '../src/app/screens/graph/learn/bloom';
import {
  MARKS_SEEDED_KEY,
  loadMarks,
  putMarks,
  type MarksDb,
} from '../src/app/screens/graph/learn/marksRepo';
import type { MarkRow, SyncMetaRow } from '../src/app/db/dexie';
import { createHarness, reviewed, seedView, withSrs } from './helpers/graphHarness';

const view = seedView();
const NONE: ReadonlySet<string> = new Set();

function master(v: GraphView, ids: readonly string[]): GraphView {
  return ids.reduce((acc, id) => withSrs(acc, id, reviewed(30, 2, { repetitions: 5 })), v);
}

describe('BLOOM constants', () => {
  it('ring 14 → 42 over 700 ms, 200 ms stagger, ≤ 3 at once, > 6 = bulk', () => {
    expect(BLOOM).toEqual({ r0: 14, r1: 42, ms: 700, staggerMs: 200, cap: 3, bulk: 6 });
  });
});

describe('bloomCandidates', () => {
  it('nothing on the seed (every card is new)', () => {
    expect(bloomCandidates(view, { ids: new Set(), seeded: true }, NONE)).toEqual({
      ids: [],
      silent: [],
    });
  });

  it('level 3 and unmarked blooms; marked, in-flight or below level 3 does not', () => {
    let v = master(view, ['dogfight', 'kimura', 'knee_slide']);
    v = withSrs(v, 'mount_transition', reviewed(10, 2, { repetitions: 3 })); // level 2
    expect(
      bloomCandidates(v, { ids: new Set(['kimura']), seeded: true }, new Set(['knee_slide'])),
    ).toEqual({ ids: ['dogfight'], silent: [] });
  });

  it('unseeded (first run): every mastered technique is marked silently', () => {
    const v = master(view, ['dogfight', 'kimura']);
    expect(bloomCandidates(v, { ids: new Set(), seeded: false }, NONE)).toEqual({
      ids: [],
      silent: ['dogfight', 'kimura'],
    });
  });

  it('more than 6 in one bake: all silent (never a burst)', () => {
    const ids = [
      'ankle_pick',
      'foot_sweep',
      'single_leg',
      'guard_pull',
      'dogfight',
      'kimura',
      'knee_slide',
    ];
    expect(ids.length).toBeGreaterThan(BLOOM.bulk);
    const r = bloomCandidates(master(view, ids), { ids: new Set(), seeded: true }, NONE);
    expect(r.ids).toEqual([]);
    expect(r.silent).toEqual([...ids].sort());
  });

  it('≤ 3 bloom now; the remainder comes out on the next call', () => {
    const ids = ['ankle_pick', 'dogfight', 'foot_sweep', 'kimura', 'knee_slide'];
    const v = master(view, ids);
    const first = bloomCandidates(v, { ids: new Set(), seeded: true }, NONE);
    expect(first).toEqual({ ids: ['ankle_pick', 'dogfight', 'foot_sweep'], silent: [] });
    const second = bloomCandidates(v, { ids: new Set(first.ids), seeded: true }, NONE);
    expect(second).toEqual({ ids: ['kimura', 'knee_slide'], silent: [] });
  });

  it('once ever: a mark survives dropping below level 3, so regaining it never re-blooms', () => {
    const marks = { ids: new Set(['dogfight']), seeded: true };
    const dropped = withSrs(view, 'dogfight', reviewed(1, 0, { repetitions: 0 }));
    expect(bloomCandidates(dropped, marks, NONE).ids).toEqual([]);
    const regained = master(view, ['dogfight']);
    expect(bloomCandidates(regained, marks, NONE)).toEqual({ ids: [], silent: [] });
  });
});

/** In-memory stand-in for the two Dexie tables marksRepo touches. */
function fakeDb(): MarksDb & {
  rows: Map<string, MarkRow>;
  meta: Map<string, SyncMetaRow>;
  log: string[];
} {
  const rows = new Map<string, MarkRow>();
  const meta = new Map<string, SyncMetaRow>();
  const log: string[] = [];
  return {
    rows,
    meta,
    log,
    graph_marks: {
      toArray: async () => [...rows.values()],
      bulkPut: async (items) => {
        log.push('marks');
        for (const r of items) rows.set(r.technique_id, r);
      },
    },
    syncMeta: {
      get: async (key) => meta.get(key),
      put: async (row) => {
        log.push('flag');
        meta.set(row.key, row);
      },
    },
  };
}

describe('marksRepo', () => {
  it('a fresh device: no marks, not seeded', async () => {
    expect(await loadMarks(fakeDb())).toEqual({ ids: new Set(), seeded: false });
  });

  it('putMarks writes marks BEFORE the seeded flag, and is idempotent', async () => {
    const db = fakeDb();
    await putMarks(['dogfight', 'kimura'], true, db, '2026-07-09T12:00:00.000Z');
    await putMarks(['dogfight'], true, db, '2026-07-10T12:00:00.000Z');
    expect(db.log.slice(0, 2)).toEqual(['marks', 'flag']);
    expect(db.rows.size).toBe(2);
    expect(db.meta.get(MARKS_SEEDED_KEY)).toEqual({ key: 'graph_marks_seeded', value: 1 });
    expect(await loadMarks(db)).toEqual({ ids: new Set(['dogfight', 'kimura']), seeded: true });
  });

  it('putMarks([], true) still seeds (a fresh install has nothing to backfill); seeded=false never touches the flag', async () => {
    const db = fakeDb();
    await putMarks([], false, db);
    expect(db.log).toEqual([]);
    await putMarks([], true, db);
    expect(db.log).toEqual(['flag']);
    expect((await loadMarks(db)).seeded).toBe(true);
  });
});

// ─── Reducer half: store/bloom.ts (spec §2.6 Bloom, REQ-bloom-*) ─────────────

describe('bloom reducer', () => {
  const READY = { ready: true, layoutStatus: 'ready' } as const;

  it('detected: blooms added, marks persisted FIRST (before any animation), one success haptic', () => {
    const h = createHarness(view, READY);
    h.dispatch({ type: 'bloom/detected', ids: ['kimura', 'americana'], silent: ['dogfight'] });
    expect([...h.state().blooms]).toEqual(['kimura', 'americana']);
    expect(h.effects).toEqual([
      { kind: 'persistMarks', ids: ['kimura', 'americana', 'dogfight'], seeded: true },
      { kind: 'haptic', pattern: 'success' },
    ]);
  });

  it('silent only (backfill, bulk): marks persisted, nothing blooms, no haptic', () => {
    const h = createHarness(view, READY);
    const s = h.state();
    h.dispatch({ type: 'bloom/detected', ids: [], silent: ['kimura'] });
    expect(h.state()).toBe(s);
    expect(h.effects).toEqual([{ kind: 'persistMarks', ids: ['kimura'], seeded: true }]);
  });

  it('an id already blooming is not added (or marked) twice', () => {
    const h = createHarness(view, READY);
    h.dispatch({ type: 'bloom/detected', ids: ['kimura'], silent: [] });
    h.clear();
    const s = h.state();
    expect(h.dispatch({ type: 'bloom/detected', ids: ['kimura'], silent: [] }).state).toBe(s);
    expect(h.effects).toEqual([]);
  });

  it('settled: the bloom leaves the set; unknown → same reference', () => {
    const h = createHarness(view, READY);
    h.dispatch({ type: 'bloom/detected', ids: ['kimura', 'americana'], silent: [] });
    h.dispatch({ type: 'bloom/settled', id: 'kimura' });
    expect([...h.state().blooms]).toEqual(['americana']);
    const s = h.state();
    expect(h.dispatch({ type: 'bloom/settled', id: 'kimura' }).state).toBe(s);
  });

  it('structure/reconcile prunes blooms of deleted techniques (and the history, core)', () => {
    const h = createHarness(view, READY);
    h.dispatch({ type: 'navigate', id: 'kimura' });
    h.dispatch({ type: 'bloom/detected', ids: ['kimura', 'americana'], silent: [] });
    const changed = seedView(undefined, (seed) => ({
      ...seed,
      techniques: seed.techniques.filter((t) => t.id !== 'kimura'),
    }));
    const n = createHarness(changed, h.state());
    n.dispatch({ type: 'structure/reconcile' });
    expect([...n.state().blooms]).toEqual(['americana']);
    expect(n.state().history).not.toContain('kimura');
  });

  it('works with the candidates the detection effect computes (once ever per technique)', () => {
    const v = withSrs(view, 'kimura', reviewed(30, 1));
    const first = bloomCandidates(v, { ids: NONE, seeded: true }, NONE);
    expect(first.ids).toEqual(['kimura']);
    const h = createHarness(v, READY);
    h.dispatch({ type: 'bloom/detected', ...first });
    // While it blooms it is not a candidate again.
    expect(bloomCandidates(v, { ids: NONE, seeded: true }, h.state().blooms).ids).toEqual([]);
  });
});
