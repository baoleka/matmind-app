/**
 * Graph v2 interaction core (Phase 1 spec §2, §9): table-driven over every
 * row of the §2.3 transition table on the real seed view, plus the reducer
 * invariants — no-op branches return the SAME state reference, `intent`
 * bumps only on selection / camera / arrange, stale stamps are dropped,
 * `mounted ⊇ expanded`, and the four pure modules import no React / React
 * Flow / DOM / Dexie.
 *
 * Phase 2 (spec §7.2): every reduction here goes through the COMPOSED
 * reducer and asserts the §2.1 invariants afterwards; the Phase 1 chain rows
 * are migrated to the tour (completion = reveal + next → summary); plus
 * `peelLayers` per mode and the full PEEL_ORDER walk, the composability
 * matrix (`enterMode`), slice order, the glide goals, `?nav=tonight`
 * landing order, and the Phase 2 no-op table.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { buildGraphView, type GraphView } from '../src/app/screens/graph/graphData';
import { chainHighlight } from '../src/app/screens/graph/graphLogic';
import {
  ARRANGE_MS,
  BULK,
  CHAIN_IDLE,
  INITIAL,
  PEEL_ORDER,
  RECALL_IDLE,
  peel,
  peelLayers,
  reduce as composedReduce,
  reduceCore,
  selectAppliedFilters,
  selectDimIds,
  type Ctx,
  type DeepLink,
  type GraphAction,
  type GraphEffect,
  type GraphUi,
  type Layer,
  type LayoutRow,
  type Step,
  type TourUi,
} from '../src/app/screens/graph/graphStore';
import { enterMode, type Mode } from '../src/app/screens/graph/store/enterMode';
import { activeSlices } from '../src/app/screens/graph/store/slices';
import { reduceTour } from '../src/app/screens/graph/store/tour';
import { reduceRecall } from '../src/app/screens/graph/store/recall';
import { reduceFocus } from '../src/app/screens/graph/store/focus';
import { reduceQuiz } from '../src/app/screens/graph/store/quiz';
import { reduceNav } from '../src/app/screens/graph/store/nav';
import { reduceLens } from '../src/app/screens/graph/store/lens';
import { reduceBloom } from '../src/app/screens/graph/store/bloom';
import { snap8 } from '../src/app/screens/graph/layout/arrange';
import { drawnOf, stretchFor } from '../src/app/screens/graph/layout/drawn';
import { onGrid } from '../src/app/screens/graph/layout/grid';
import type { XY } from '../src/app/screens/graph/geometry';
import {
  layoutSkeleton,
  skeletonInput,
  skeletonPoints,
  type SkeletonResult,
} from '../src/app/screens/graph/layout/skeleton';
import type {
  ConceptRow,
  PositionRow,
  SrsStateRow,
  TechniqueConceptRow,
  TechniqueRow,
} from '../src/shared/types';
import { invariantViolations } from './helpers/graphHarness';
import { readTestDeck } from './helpers/testDeck';

const NOW = '2026-07-09T12:00:00.000Z';
const NOW_MS = Date.parse(NOW);
const T0 = '2026-01-01T00:00:00.000Z';

interface SeedFile {
  positions: PositionRow[];
  techniques: TechniqueRow[];
  concepts: ConceptRow[];
  technique_concepts: TechniqueConceptRow[];
  srs_state: SrsStateRow[];
}

function read(rel: string): string {
  return readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');
}

const seed = readTestDeck<SeedFile>();

function seedView(edit: (s: SeedFile) => SeedFile = (s) => s): GraphView {
  const s = edit({
    ...seed,
    positions: [...seed.positions],
    techniques: [...seed.techniques],
  });
  return buildGraphView({
    positions: s.positions,
    techniques: s.techniques,
    srsRows: s.srs_state,
    concepts: s.concepts,
    links: s.technique_concepts,
    nowIso: NOW,
  });
}

function position(id: string, name: string, sortOrder: number): PositionRow {
  return {
    id,
    name,
    kind: 'position',
    type: 'top',
    notes_md: '',
    sort_order: sortOrder,
    created_at: T0,
    updated_at: T0,
    deleted_at: null,
  };
}

function technique(
  id: string,
  positionId: string,
  name: string,
  sortOrder: number,
  overrides: Partial<TechniqueRow> = {},
): TechniqueRow {
  return {
    id,
    position_id: positionId,
    name,
    type: 'transition',
    leads_to: null,
    trigger: null,
    priority: null,
    cue: null,
    gi_only: 0,
    in_gameplan: 1,
    notes_md: '',
    sort_order: sortOrder,
    created_at: T0,
    updated_at: T0,
    deleted_at: null,
    ...overrides,
  };
}

// ─── Fixtures ────────────────────────────────────────────────────────────────

const view = seedView();
const ctx: Ctx = { view, nowMs: NOW_MS };
const RESULT: SkeletonResult = layoutSkeleton(skeletonInput(view));

const HGB = 'half_guard_bottom';
const SLX = 'single_leg_x';
const SCT = 'side_control_top';
const MOUNT = 'mount';
const STANDING = 'standing';
const BACK = 'back_control';
const ENTRY = 'entry_to_slx'; // hgb → slx
const UNDERHOOK = 'underhook_reversal'; // hgb → sct

function rowsOf(result: SkeletonResult, except: readonly string[] = []): LayoutRow[] {
  const rows: LayoutRow[] = [];
  for (const [id, p] of skeletonPoints(result)) {
    if (except.includes(id)) continue;
    rows.push({ position_id: id, x: p.x, y: p.y, source: 'auto', updated_at: T0 });
  }
  return rows;
}
const ROWS = rowsOf(RESULT);

const readyAction = (
  link: DeepLink | null = null,
  rows: LayoutRow[] = ROWS,
  isDesktop = false,
): GraphAction => ({ type: 'ready', rows, link, isDesktop });

/** The composed reducer, with the spec §2.1 invariants asserted after EVERY row. */
function reduce(s: GraphUi, a: GraphAction, c: Ctx): Step {
  const step = composedReduce(s, a, c);
  expect(invariantViolations(step.state), a.type).toEqual([]);
  return step;
}

function ready(link: DeepLink | null = null, rows: LayoutRow[] = ROWS): GraphUi {
  return reduce(INITIAL, readyAction(link, rows), ctx).state;
}

/** Fold actions; the last step is returned so effects can be inspected. */
function run(state: GraphUi, actions: readonly GraphAction[], c: Ctx = ctx): Step {
  let step: Step = { state, effects: [] };
  for (const a of actions) step = reduce(step.state, a, c);
  return step;
}

const after = (state: GraphUi, ...actions: GraphAction[]): GraphUi => run(state, actions).state;

function fx<K extends GraphEffect['kind']>(
  step: Step,
  kind: K,
): Extract<GraphEffect, { kind: K }>[] {
  return step.effects.filter((e): e is Extract<GraphEffect, { kind: K }> => e.kind === kind);
}
const kinds = (step: Step): string[] => step.effects.map((e) => e.kind);
/** The stations make room for a strip, or take it back (layout/drawn.ts): a fold of the map. */
const folds: unknown = expect.objectContaining({ kind: 'moveNodes', ms: ARRANGE_MS.fold });

const tap = (id: string): GraphAction => ({ type: 'node/tap', id });
const link = (partial: Partial<DeepLink>): DeepLink => ({
  hashId: null,
  conceptIds: [],
  sheet: null,
  nav: null,
  ...partial,
});

const expectSame = (step: Step, s: GraphUi): void => {
  expect(Object.is(step.state, s)).toBe(true);
  expect(step.effects).toEqual([]);
};

// ─── Purity ──────────────────────────────────────────────────────────────────

describe('pure modules', () => {
  const files = ['graphStore', 'urlState', 'gestures', 'keyboard'];
  it.each(files)('%s.ts imports no React / React Flow / DOM / Dexie at runtime', (name) => {
    const src = read(`../src/app/screens/graph/${name}.ts`);
    const runtimeImports = [...src.matchAll(/^import (?!type )[^;]*?from '([^']+)'/gm)].map(
      (m) => m[1],
    );
    for (const spec of runtimeImports) {
      expect(spec).not.toMatch(/^(react|react-dom|@xyflow|dexie|motion)/);
      expect(spec).not.toMatch(/persist|skeletonClient|db\/dexie|\/motion\//);
    }
    expect(src).not.toMatch(/\b(window|document|localStorage|navigator)\b\./);
  });
});

// ─── ready (§2.3) ────────────────────────────────────────────────────────────

describe('ready', () => {
  it('with complete rows: layout = rows, status ready, camera home stamped with the new intent', () => {
    const step = reduce(INITIAL, readyAction(), ctx);
    const s = step.state;
    expect(s.ready).toBe(true);
    expect(s.layoutStatus).toBe('ready');
    expect(s.layout.size).toBe(view.positionIds.length);
    expect(s.layout.get(HGB)).toEqual({ ...skeletonPoints(RESULT).get(HGB), source: 'auto' });
    expect(s.intent).toBe(1);
    expect(step.effects).toEqual([
      { kind: 'camera', intent: 1, goal: { kind: 'home' }, cut: true },
    ]);
    expect(s.pendingDeepLink).toBeNull();
  });

  it('a session’s first camera is a CUT (B11): nothing was on screen to travel from', () => {
    // React Flow mounts at its default viewport {0, 0, 1} and the layout lands
    // later: a move from there flew the map in from nowhere on every first show.
    const home = reduce(INITIAL, readyAction(), ctx);
    expect(fx(home, 'camera').map((c) => c.cut)).toEqual([true]);
    // A link's target lands by a cut too …
    const linked = reduce(INITIAL, readyAction(link({ hashId: ENTRY })), ctx);
    expect(fx(linked, 'camera')).toEqual([
      {
        kind: 'camera',
        intent: linked.state.intent,
        goal: { kind: 'reveal', id: ENTRY, rect: 'node' },
        cut: true,
      },
    ]);
    // … and so does the first layout's landing (no rows: the skeleton first).
    const laidOut = reduce(
      ready(null, []),
      { type: 'layout/ready', intent: 1, result: RESULT },
      ctx,
    );
    expect(fx(laidOut, 'camera').map((c) => c.cut)).toEqual([true]);
    // Every camera after the landing moves.
    const tapped = reduce(home.state, tap(HGB), ctx);
    expect(fx(tapped, 'camera')).toHaveLength(1);
    expect(fx(tapped, 'camera')[0]?.cut).toBeUndefined();
  });

  it('missing rows are placed (positionIds order) and persisted; a derived dead row is pruned, a synced one stays dormant', () => {
    const synced: LayoutRow = { position_id: 'ghost', x: 0, y: 0, source: 'user', updated_at: T0 };
    const derived: LayoutRow = { position_id: 'stale', x: 8, y: 8, source: 'auto', updated_at: T0 };
    const rows = [...rowsOf(RESULT, ['turtle_attack', 'north_south']), synced, derived];
    const step = reduce(INITIAL, readyAction(null, rows), ctx);
    const s = step.state;
    expect(s.layoutStatus).toBe('ready');
    expect(s.layout.has('ghost')).toBe(false);
    expect(s.layout.has('stale')).toBe(false);
    expect([...s.dormant]).toEqual([['ghost', { x: 0, y: 0, source: 'user' }]]);
    const placed = s.layout.get('turtle_attack');
    expect(placed).toBeDefined();
    expect(placed?.source).toBe('auto');
    expect(placed).toEqual({ ...snap8(placed ?? { x: 0, y: 0 }), source: 'auto' });
    const [persist] = fx(step, 'persistLayout');
    expect(persist?.rows.map((r) => r.position_id)).toEqual(
      view.positionIds.filter((id) => id === 'north_south' || id === 'turtle_attack'),
    );
    expect(persist?.rows.every((r) => r.updated_at === NOW && r.source === 'auto')).toBe(true);
    expect(persist?.remove).toEqual([]);
    expect(persist?.prune).toEqual(['stale']);
    expect(persist?.push).toBe(false);
    expect(fx(step, 'runSkeleton')).toEqual([]);
  });

  it('without rows: runSkeleton with layoutIntent 1, status loading, link parked', () => {
    const l = link({ hashId: ENTRY });
    const step = reduce(INITIAL, readyAction(l, []), ctx);
    expect(step.state.layoutStatus).toBe('loading');
    expect(step.state.layoutIntent).toBe(1);
    expect(step.state.pendingDeepLink).toBe(l);
    expect(step.effects).toEqual([{ kind: 'runSkeleton', intent: 1, input: skeletonInput(view) }]);
    expect(step.state.intent).toBe(0);
  });

  it('link with a concept AND a hash applies both in one transition; the entry is rewritten to name the sheet', () => {
    const l = link({ hashId: ENTRY, conceptIds: ['center_of_gravity'] });
    const step = reduce(INITIAL, readyAction(l), ctx);
    const s = step.state;
    expect(s.filters.conceptIds).toEqual(['center_of_gravity']);
    expect(s.selected).toBe(ENTRY);
    expect(s.sheet).toEqual({ kind: 'technique', id: ENTRY, detent: 'half' });
    expect(s.expanded.has(HGB)).toBe(true);
    // The technique's sheet it opened joins the entry: a rewrite, no history move (round 21).
    expect(fx(step, 'url')).toEqual([{ kind: 'url', push: false, rewrite: true }]);
    expect(fx(step, 'camera')).toEqual([
      {
        kind: 'camera',
        intent: s.intent,
        goal: { kind: 'reveal', id: ENTRY, rect: 'node' },
        cut: true,
      },
    ]);
    // Concept's parents opened as ONE bulk batch (5 > BULK.clusters).
    const clusters = fx(step, 'cluster');
    expect(clusters.length).toBeGreaterThan(BULK.clusters);
    expect(clusters.every((c) => c.dir === 'in' && c.bulk)).toBe(true);
  });

  it('a concept the view does not know is ignored, and the camera still goes home', () => {
    const step = reduce(INITIAL, readyAction(link({ conceptIds: ['nope'] })), ctx);
    expect(step.state.filters.conceptIds).toEqual([]);
    expect(fx(step, 'camera')).toEqual([
      { kind: 'camera', intent: 1, goal: { kind: 'home' }, cut: true },
    ]);
  });

  it('a concept-only link filters, expands and frames what it lights (no target to reveal)', () => {
    const step = reduce(INITIAL, readyAction(link({ conceptIds: ['center_of_gravity'] })), ctx);
    expect(step.state.filters.conceptIds).toEqual(['center_of_gravity']);
    expect(step.state.expanded.size).toBe(5);
    expect(fx(step, 'camera')).toEqual([
      {
        kind: 'camera',
        intent: 1,
        goal: { kind: 'overview', ids: [...step.state.expanded] },
        cut: true,
      },
    ]);
    expect(kinds(step)).not.toContain('url');
  });

  it('what a search found, shown before ready, opens its positions then; ready keeps them, and keeps a collapse since (round 17)', () => {
    const typed = run(INITIAL, [
      { type: 'filters/search', value: 'kimura' },
      { type: 'filters/found', ids: new Set(['kimura', 'kimura_from_ns']) },
      { type: 'filters/show' },
    ]);
    expect([...typed.state.expanded]).toEqual([SCT, 'north_south']);
    expect(fx(typed, 'cluster').map((c) => [c.id, c.dir, c.bulk])).toEqual([
      [SCT, 'in', false],
      ['north_south', 'in', false],
    ]);
    const kept = reduce(typed.state, readyAction(), ctx);
    expect([...kept.state.expanded]).toEqual([SCT, 'north_south']);
    expect(fx(kept, 'cluster')).toEqual([]);
    // The learner closed one before the data read: `ready` opens none of its own.
    const closed = after(typed.state, { type: 'expansion/close', id: SCT });
    const step = reduce(closed, readyAction(), ctx);
    expect([...step.state.expanded]).toEqual(['north_south']);
    expect(fx(step, 'cluster')).toEqual([]);
  });

  it('is a no-op once ready', () => {
    const s = ready();
    expectSame(reduce(s, readyAction(), ctx), s);
  });
});

// ─── layout/ready ────────────────────────────────────────────────────────────

describe('layout/ready', () => {
  const loading = ready(null, []);

  it('stale intent → same reference', () => {
    expectSame(reduce(loading, { type: 'layout/ready', intent: 0, result: RESULT }, ctx), loading);
  });

  it('first layout: applies the result (source auto), persists every row, goes home', () => {
    const step = reduce(loading, { type: 'layout/ready', intent: 1, result: RESULT }, ctx);
    const s = step.state;
    expect(s.layoutStatus).toBe('ready');
    expect(s.layout.size).toBe(RESULT.ids.length);
    expect([...s.layout.values()].every((p) => p.source === 'auto')).toBe(true);
    const [persist] = fx(step, 'persistLayout');
    expect(persist?.rows.length).toBe(RESULT.ids.length);
    expect(persist?.remove).toEqual([]);
    expect(persist?.push).toBe(false);
    expect(fx(step, 'camera')).toEqual([
      { kind: 'camera', intent: 1, goal: { kind: 'home' }, cut: true },
    ]);
  });

  it('applies the pending deep link instead of going home', () => {
    const parked = ready(link({ sheet: { kind: 'position', id: HGB } }), []);
    const step = reduce(parked, { type: 'layout/ready', intent: 1, result: RESULT }, ctx);
    const s = step.state;
    expect(s.pendingDeepLink).toBeNull();
    expect(s.selected).toBe(HGB);
    expect(s.sheet).toEqual({ kind: 'position', id: HGB, detent: 'half' });
    expect(s.expanded.has(HGB)).toBe(true);
    expect(fx(step, 'camera').map((c) => c.goal)).toEqual([
      { kind: 'reveal', id: HGB, rect: 'cluster' },
    ]);
    // The user may have moved on while the layout ran: what landed is written
    // (adversarial review round 8).
    expect(fx(step, 'url')).toEqual([{ kind: 'url', push: false, rewrite: true }]);
  });
});

// ─── node/tap (§2.3) ─────────────────────────────────────────────────────────

describe('node/tap on a position', () => {
  it('collapsed → expanded + mounted + selected, cluster in, reveal cluster', () => {
    const s = ready();
    const step = reduce(s, tap(HGB), ctx);
    const n = step.state;
    expect(n.expanded.has(HGB)).toBe(true);
    expect(n.mounted.has(HGB)).toBe(true);
    expect(n.selected).toBe(HGB);
    expect(n.sheet).toBeNull();
    expect(n.history).toEqual([HGB]);
    expect(n.intent).toBe(s.intent + 1);
    expect(step.effects).toEqual([
      { kind: 'cluster', id: HGB, dir: 'in', n: 4, bulk: false },
      { kind: 'url', push: false },
      { kind: 'haptic', pattern: 'tick' },
      { kind: 'rememberHome', id: HGB },
      { kind: 'camera', intent: n.intent, goal: { kind: 'reveal', id: HGB, rect: 'cluster' } },
      folds,
    ]);
  });

  it('second tap collapses: cluster out, mounted kept, selection cleared, intent bumped; the last one closed, the whole map comes back', () => {
    const s = after(ready(), tap(HGB));
    const step = reduce(s, tap(HGB), ctx);
    const n = step.state;
    expect(n.expanded.has(HGB)).toBe(false);
    expect(n.mounted.has(HGB)).toBe(true);
    expect(n.selected).toBeNull();
    expect(n.intent).toBe(s.intent + 1);
    expect(step.effects).toEqual([
      { kind: 'cluster', id: HGB, dir: 'out', n: 4, bulk: false },
      { kind: 'url', push: false },
      { kind: 'haptic', pattern: 'tick' },
      { kind: 'camera', intent: n.intent, goal: { kind: 'overview' } },
      folds,
    ]);
    // Another one still open, or a desktop's wide map: the camera stays put.
    const two = after(ready(), tap(SLX), tap(HGB));
    expect(fx(reduce(two, tap(HGB), ctx), 'camera')).toEqual([]);
    const desktop = after(reduce(INITIAL, readyAction(null, ROWS, true), ctx).state, tap(HGB));
    expect(fx(reduce(desktop, tap(HGB), ctx), 'camera')).toEqual([]);
  });

  it('second tap also closes a position sheet open on it, keeps an unrelated one', () => {
    const own = after(ready(), tap(HGB), { type: 'sheet/openPosition', id: HGB });
    expect(after(own, tap(HGB)).sheet).toBeNull();
    // Chevron sheet on SCT, HGB selected + expanded afterwards.
    const other = after(ready(), { type: 'sheet/openPosition', id: SCT }, tap(HGB));
    expect(other.selected).toBe(HGB);
    expect(other.sheet).toBeNull(); // select() replaced the sheet with null
  });

  it('tap another expanded position selects it with reveal node and no cluster effect', () => {
    const s = after(ready(), tap(HGB), tap(SLX), tap(SLX)); // SLX expanded, deselected
    expect(s.expanded.has(SLX)).toBe(false);
    const both = after(ready(), tap(HGB), tap(SLX)); // both expanded, SLX selected
    const step = reduce(both, tap(HGB), ctx);
    expect(step.state.selected).toBe(HGB);
    expect(step.state.expanded.has(SLX)).toBe(true);
    expect(fx(step, 'cluster')).toEqual([]);
    expect(fx(step, 'camera').map((c) => c.goal)).toEqual([
      { kind: 'reveal', id: HGB, rect: 'node' },
    ]);
  });

  it('menu open → only dismisses the menu', () => {
    const s = after(ready(), { type: 'node/longPress', id: HGB });
    const step = reduce(s, tap(SLX), ctx);
    expect(step.state).toEqual({ ...s, menu: null });
    expect(step.effects).toEqual([]);
  });

  it.each([
    ['arrange mode', after(ready(), { type: 'arrange/set', on: true }), HGB],
    ['unknown id', ready(), 'not_a_node'],
  ])('%s → same reference', (_name, s, id) => {
    expectSame(reduce(s, tap(id), ctx), s);
  });
});

describe('node/tap on an IMPLICIT position (a leads_to target with no row)', () => {
  // The seed has none, so the view gets one: `x_t` under standing leads to a
  // position nobody created. It is in `positionIds` (a dashed station) but not
  // in `nodes`, so there is no strip to open and no notes to show.
  const GHOST = 'ghost_pos';
  const ghostView = seedView((s) => ({
    ...s,
    techniques: [...s.techniques, technique('x_t', STANDING, 'X', 9, { leads_to: GHOST })],
  }));
  const gctx: Ctx = { view: ghostView, nowMs: NOW_MS };
  const gready = reduce(INITIAL, readyAction(), gctx).state;

  it('is on the map but has no node row', () => {
    expect(ghostView.positionIds).toContain(GHOST);
    expect(ghostView.nodes.has(GHOST)).toBe(false);
    expect(gready.layout.has(GHOST)).toBe(true);
  });

  it('a tap takes it in hand, like “Leads to” and the lists do: its card says what it is', () => {
    const step = reduce(gready, tap(GHOST), gctx);
    expect(step.state.selected).toBe(GHOST);
    expect(step.state.expanded.size).toBe(0);
    expect(fx(step, 'camera').map((c) => c.goal)).toEqual([
      { kind: 'reveal', id: GHOST, rect: 'node' },
    ]);
    expect(kinds(step)).not.toContain('cluster');
    // A second tap lets go of it, and a phone comes back up to the whole map.
    const again = reduce(step.state, tap(GHOST), gctx);
    expect(again.state.selected).toBeNull();
    expect(fx(again, 'camera').map((c) => c.goal)).toEqual([{ kind: 'overview' }]);
  });

  it('a double tap goes near it and keeps it in hand, whichever way the first tap left it', () => {
    const double: GraphAction = { type: 'node/doubleTap', id: GHOST };
    for (const taps of [[tap(GHOST)], [tap(GHOST), tap(GHOST)]]) {
      const s = run(gready, [...taps, double], gctx).state;
      expect(s.selected).toBe(GHOST);
    }
  });

  it('with a menu open the tap only dismisses the menu', () => {
    const s = reduce(gready, { type: 'node/longPress', id: HGB }, gctx).state;
    const step = reduce(s, tap(GHOST), gctx);
    expect(step.state).toEqual({ ...s, menu: null });
    expect(step.effects).toEqual([]);
  });

  it('is still a valid chain end-point pick', () => {
    const s = reduce(gready, { type: 'chain/toggle' }, gctx).state;
    const step = reduce(s, tap(GHOST), gctx);
    expect(step.state.chain).toMatchObject({ mode: 'pickEnd', startId: GHOST });
  });
});

describe('node/tap on a technique', () => {
  it('parent auto-opens, sheet half, url push, reveal node', () => {
    const s = ready();
    const step = reduce(s, tap(ENTRY), ctx);
    const n = step.state;
    expect(n.expanded.has(HGB)).toBe(true);
    expect(n.selected).toBe(ENTRY);
    expect(n.sheet).toEqual({ kind: 'technique', id: ENTRY, detent: 'half' });
    expect(n.quickNav).toBe(false);
    expect(step.effects).toEqual([
      { kind: 'cluster', id: HGB, dir: 'in', n: 4, bulk: false },
      { kind: 'url', push: true },
      { kind: 'haptic', pattern: 'tick' },
      { kind: 'rememberHome', id: HGB },
      { kind: 'camera', intent: n.intent, goal: { kind: 'reveal', id: ENTRY, rect: 'node' } },
      folds,
    ]);
  });

  it('parent already open → no cluster effect; a sheet already up → replace, no push, detent kept', () => {
    const s = after(ready(), tap(HGB));
    const step = reduce(s, tap(ENTRY), ctx);
    expect(fx(step, 'cluster')).toEqual([]);
    expect(fx(step, 'url')).toEqual([{ kind: 'url', push: true }]);
    const full = after(step.state, { type: 'sheet/detent', detent: 'full' });
    const swap = reduce(full, tap(UNDERHOOK), ctx);
    expect(swap.state.sheet).toEqual({ kind: 'technique', id: UNDERHOOK, detent: 'full' });
    expect(fx(swap, 'url')).toEqual([{ kind: 'url', push: false }]);
  });

  it('tap the open technique closes its sheet, keeps the selection, bumps intent', () => {
    const s = after(ready(), tap(ENTRY));
    const step = reduce(s, tap(ENTRY), ctx);
    expect(step.state.sheet).toBeNull();
    expect(step.state.selected).toBe(ENTRY);
    expect(step.state.expanded.has(HGB)).toBe(true);
    expect(step.state.intent).toBe(s.intent + 1);
    expect(step.effects).toEqual([
      { kind: 'url', push: false },
      { kind: 'haptic', pattern: 'tick' },
    ]);
    // ...and tapping it again re-opens the sheet with a push.
    const again = reduce(step.state, tap(ENTRY), ctx);
    expect(again.state.sheet?.id).toBe(ENTRY);
    expect(fx(again, 'url')).toEqual([{ kind: 'url', push: true }]);
  });

  it('in a chain pick phase → stands for the position it is in', () => {
    const s = after(ready(), { type: 'chain/toggle' });
    const step = reduce(s, tap(ENTRY), ctx);
    expect(step.state.chain).toEqual({ ...CHAIN_IDLE, mode: 'pickEnd', startId: HGB });
    expect(step.state.selected).toBeNull();
    expect(step.effects).toEqual([{ kind: 'haptic', pattern: 'tick' }]);
  });

  it('in arrange mode → same reference', () => {
    const s = after(ready(), { type: 'arrange/set', on: true });
    expectSame(reduce(s, tap(ENTRY), ctx), s);
  });
});

// ─── cluster/settled, mounted invariant ──────────────────────────────────────

describe('cluster/settled', () => {
  const collapsing = after(ready(), tap(HGB), tap(HGB)); // expanded −, mounted +

  it('value 0 for an id no longer expanded removes it from mounted', () => {
    const step = reduce(collapsing, { type: 'cluster/settled', id: HGB, value: 0 }, ctx);
    expect(step.state.mounted.has(HGB)).toBe(false);
    expect(step.effects).toEqual([]);
  });

  it.each<[string, GraphUi, 0 | 1]>([
    ['re-expanded mid-collapse', after(collapsing, tap(HGB)), 0],
    ['value 1', collapsing, 1],
    ['not mounted', ready(), 0],
  ])('%s → same reference, mounted ⊇ expanded', (_name, s, value) => {
    expectSame(reduce(s, { type: 'cluster/settled', id: HGB, value }, ctx), s);
    for (const id of s.expanded) expect(s.mounted.has(id)).toBe(true);
  });
});

// ─── doubleTap / longPress / pane ────────────────────────────────────────────

describe('node/doubleTap', () => {
  it('collapsed position: opens it, selects it and asks for detail (no second haptic)', () => {
    const s = ready();
    const step = reduce(s, { type: 'node/doubleTap', id: HGB }, ctx);
    expect(step.state.expanded.has(HGB)).toBe(true);
    expect(step.state.selected).toBe(HGB);
    expect(step.effects).toEqual([
      { kind: 'cluster', id: HGB, dir: 'in', n: 4, bulk: false },
      { kind: 'url', push: false },
      { kind: 'rememberHome', id: HGB },
      { kind: 'camera', intent: s.intent + 1, goal: { kind: 'detail', id: HGB } },
      folds,
    ]);
  });

  it('expanded position: never collapses, keeps it selected, detail', () => {
    const s = after(ready(), tap(HGB));
    const step = reduce(s, { type: 'node/doubleTap', id: HGB }, ctx);
    expect(step.state.expanded.has(HGB)).toBe(true);
    expect(step.state.selected).toBe(HGB);
    expect(fx(step, 'cluster')).toEqual([]);
    expect(fx(step, 'camera')).toEqual([
      { kind: 'camera', intent: s.intent + 1, goal: { kind: 'detail', id: HGB } },
    ]);
  });

  it('tap + doubleTap on the SELECTED, expanded position ends selected and expanded', () => {
    // The classifier emits the first tap at once, and on a selected expanded
    // position that tap collapses and deselects (G2 / C3): the double tap has
    // to undo both, or the fan folds, the ring and `#id` vanish and the
    // camera flies to Detail on a position that is no longer selected.
    const s = after(ready(), tap(HGB));
    const tapped = reduce(s, tap(HGB), ctx).state;
    expect(tapped.selected).toBeNull();
    expect(tapped.expanded.has(HGB)).toBe(false);
    const step = reduce(tapped, { type: 'node/doubleTap', id: HGB }, ctx);
    expect(step.state.selected).toBe(HGB);
    expect(step.state.expanded.has(HGB)).toBe(true);
    expect(step.state.mounted.has(HGB)).toBe(true);
    expect(fx(step, 'cluster')).toEqual([
      { kind: 'cluster', id: HGB, dir: 'in', n: 4, bulk: false },
    ]);
    expect(fx(step, 'url')).toEqual([{ kind: 'url', push: false }]);
    expect(fx(step, 'haptic')).toEqual([]);
    expect(fx(step, 'camera')).toEqual([
      { kind: 'camera', intent: step.state.intent, goal: { kind: 'detail', id: HGB } },
    ]);
  });

  it('a chain pick keeps the plain zoom: no selection', () => {
    const s = after(ready(), { type: 'chain/toggle' });
    const step = reduce(s, { type: 'node/doubleTap', id: HGB }, ctx);
    expect(step.state.selected).toBeNull();
    expect(kinds(step)).toEqual(['cluster', 'camera', 'moveNodes']);
  });

  it('technique: detail only; unknown id: same reference', () => {
    const s = after(ready(), tap(ENTRY));
    expect(fx(reduce(s, { type: 'node/doubleTap', id: ENTRY }, ctx), 'camera')[0]?.goal).toEqual({
      kind: 'detail',
      id: ENTRY,
    });
    expectSame(reduce(s, { type: 'node/doubleTap', id: 'nope' }, ctx), s);
  });
});

describe('node/longPress', () => {
  it('position → menu, quick-nav closed, haptic', () => {
    const s = after(ready(), { type: 'quickNav/set', open: true });
    const step = reduce(s, { type: 'node/longPress', id: HGB }, ctx);
    expect(step.state.menu).toEqual({ id: HGB });
    expect(step.state.quickNav).toBe(false);
    expect(step.effects).toEqual([{ kind: 'haptic', pattern: 'tick' }]);
  });

  // Phase 2 REQ-focus-2: a technique long-press FOCUSES it outside arrange
  // mode (tests/graph-focus.test.ts); in arrange mode both kinds stay inert.
  it.each([
    ['technique in arrange mode', after(ready(), { type: 'arrange/set', on: true }), ENTRY],
    ['position in arrange mode', after(ready(), { type: 'arrange/set', on: true }), HGB],
  ])('%s → same reference', (_name, s, id) => {
    expectSame(reduce(s, { type: 'node/longPress', id }, ctx), s);
  });

  it('its Arrange during a rehearsal: the menu closes, Arrange waits and says so (review 2026-12-17, A1)', () => {
    const s = after(
      ready(),
      { type: 'tour/start', startId: HGB, targetId: MOUNT, origin: 'drill' },
      { type: 'node/longPress', id: HGB },
    );
    expect(s.menu).toEqual({ id: HGB });
    const step = reduce(s, { type: 'menu/pick', item: 'arrange' }, ctx);
    expect(step.state.arrange).toBe(false);
    expect(step.state.menu).toBeNull();
    expect(step.state.tour).not.toBeNull();
    expect(fx(step, 'toast')).toEqual([
      { kind: 'toast', message: 'Arrange: not during a rehearsal or a quiz' },
    ]);
  });

  it('Arrange over a recall card that asks: the card goes, as for a chain, and Arrange shows (review 2026-12-17)', () => {
    const card = after(ready(), { type: 'recall/toggle' }, { type: 'recall/prompt', id: ENTRY });
    expect(card.recall.pending).not.toBeNull();
    // The asked technique is the selection, masked: no card would hold it back.
    expect(card.selected).toBe(ENTRY);
    for (const action of [
      { type: 'arrange/set', on: true },
      { type: 'menu/pick', item: 'arrange' },
    ] as const) {
      const from =
        action.type === 'menu/pick' ? after(card, { type: 'node/longPress', id: HGB }) : card;
      const step = reduce(from, action, ctx);
      expect(step.state.arrange).toBe(true);
      expect(step.state.recall.pending).toBeNull();
      expect(step.state.selected).toBeNull();
      // Recall mode itself stays on: only the question in hand goes.
      expect(step.state.recall.on).toBe(true);
    }
  });
});

describe('pane/tap', () => {
  it.each<[string, GraphUi, (n: GraphUi) => void]>([
    [
      'menu first',
      after(ready(), tap(ENTRY), { type: 'node/longPress', id: HGB }),
      (n) => {
        expect(n.menu).toBeNull();
        expect(n.sheet).not.toBeNull();
      },
    ],
    [
      'then quick-nav',
      after(ready(), tap(ENTRY), { type: 'quickNav/set', open: true }),
      (n) => {
        expect(n.quickNav).toBe(false);
        expect(n.sheet).not.toBeNull();
      },
    ],
    [
      'then the sheet (selection kept)',
      after(ready(), tap(ENTRY)),
      (n) => {
        expect(n.sheet).toBeNull();
        expect(n.selected).toBe(ENTRY);
      },
    ],
    [
      'then the selection (expansion kept)',
      after(ready(), tap(HGB)),
      (n) => {
        expect(n.selected).toBeNull();
        expect(n.expanded.has(HGB)).toBe(true);
      },
    ],
  ])('peels one layer: %s', (_name, s, check) => {
    check(reduce(s, { type: 'pane/tap' }, ctx).state);
  });

  it('peels a Phase 2 focus right after the sheet, before the selection', () => {
    const s: GraphUi = { ...after(ready(), tap(HGB)), focus: { id: HGB, degree: 1 } };
    const step = reduce(s, { type: 'pane/tap' }, ctx);
    expect(step.state.focus).toBeNull();
    expect(step.state.selected).toBe(HGB);
    // With a sheet up, the sheet goes first and the focus survives that tap.
    const withSheet: GraphUi = { ...after(ready(), tap(ENTRY)), focus: { id: HGB, degree: 1 } };
    const first = reduce(withSheet, { type: 'pane/tap' }, ctx).state;
    expect(first.sheet).toBeNull();
    expect(first.focus).toEqual({ id: HGB, degree: 1 });
    expect(reduce(first, { type: 'pane/tap' }, ctx).state.focus).toBeNull();
  });

  it('never peels expansion, search, chain or arrange', () => {
    const s = after(
      ready(),
      tap(HGB),
      { type: 'pane/tap' },
      { type: 'filters/search', value: 'x' },
    );
    expect(s.expanded.has(HGB)).toBe(true);
    expectSame(reduce(s, { type: 'pane/tap' }, ctx), s);
  });

  it('is inert during any chain mode', () => {
    const s = after(
      ready(),
      tap(ENTRY),
      { type: 'chain/toggle' },
      { type: 'quickNav/set', open: true },
    );
    expectSame(reduce(s, { type: 'pane/tap' }, ctx), s);
  });
});

describe('pane/doubleTap', () => {
  it('fits the selected cluster (technique → its parent cluster)', () => {
    const s = after(ready(), tap(ENTRY));
    const step = reduce(s, { type: 'pane/doubleTap' }, ctx);
    expect(step.state.intent).toBe(s.intent + 1);
    expect(step.effects).toEqual([
      {
        kind: 'camera',
        intent: s.intent + 1,
        goal: { kind: 'fit', ids: [HGB, ...(view.nodes.get(HGB)?.children ?? [])] },
      },
    ]);
  });

  it('with nothing selected fits every position plus the mounted clusters', () => {
    const s = after(ready(), tap(HGB), { type: 'pane/tap' });
    const [camera] = fx(reduce(s, { type: 'pane/doubleTap' }, ctx), 'camera');
    expect(camera?.goal).toEqual({
      kind: 'fit',
      ids: [...view.positionIds, ...(view.nodes.get(HGB)?.children ?? [])],
    });
  });
});

// ─── peel walk ───────────────────────────────────────────────────────────────

describe('peel', () => {
  it('walks PEEL_ORDER one layer per call, expansion last-opened first', () => {
    let s: GraphUi = {
      ...ready(),
      menu: { id: HGB },
      quickNav: true,
      sheet: { kind: 'technique', id: ENTRY, detent: 'half' },
      focus: { id: HGB, degree: 1 },
      filters: { search: 'kimura', conceptIds: [], type: null },
      found: new Set(['kimura']),
      selected: ENTRY,
      expanded: new Set([HGB, SLX]),
      mounted: new Set([HGB, SLX]),
      chain: { ...CHAIN_IDLE, mode: 'pickStart' },
      arrange: true,
    };
    const walk: (GraphAction | null)[] = [];
    for (let i = 0; i < PEEL_ORDER.length + 2; i++) {
      const a = peel(s);
      walk.push(a);
      if (a === null) break;
      s = reduce(s, a, ctx).state;
    }
    expect(walk).toEqual([
      { type: 'menu/dismiss' },
      { type: 'quickNav/set', open: false },
      { type: 'sheet/close' },
      { type: 'focus/clear' },
      { type: 'filters/search', value: '' },
      { type: 'selection/clear' },
      { type: 'expansion/close', id: SLX },
      { type: 'expansion/close', id: HGB },
      { type: 'chain/toggle' },
      { type: 'arrange/set', on: false },
      null,
    ]);
    expect(s.filters.search).toBe('');
    expect(s.found).toBeNull();
    expect(s.chain).toBe(CHAIN_IDLE);
    expect(s.arrange).toBe(false);
  });

  it.each<[string, GraphUi, GraphAction | null]>([
    ['nothing', ready(), null],
    [
      'words typed, not looked up yet',
      { ...ready(), filters: { search: 'k', conceptIds: [], type: null } },
      { type: 'filters/search', value: '' },
    ],
    [
      'a chain pick with nothing above it',
      after(ready(), { type: 'chain/toggle' }),
      { type: 'chain/toggle' },
    ],
    [
      // Phase 2 migration: a picked chain is a tour, whose peel layers stop at its exit.
      'a playing tour peels straight to its exit (peelLayers)',
      after(ready(), { type: 'chain/toggle' }, tap(HGB), tap(MOUNT)),
      { type: 'tour/exit' },
    ],
  ])('peel(%s)', (_name, s, expected) => {
    expect(peel(s)).toEqual(expected);
  });

  it('the peel action reduces the produced action; nothing peelable → same reference', () => {
    const s = after(ready(), tap(ENTRY));
    expect(reduce(s, { type: 'peel' }, ctx).state.sheet).toBeNull();
    const bare = ready();
    expectSame(reduce(bare, { type: 'peel' }, ctx), bare);
  });
});

// ─── stale stamps ────────────────────────────────────────────────────────────

describe('stale stamps are dropped', () => {
  const s = after(ready(), tap(HGB));
  it.each<[string, GraphAction]>([
    ['layout/ready', { type: 'layout/ready', intent: s.layoutIntent + 1, result: RESULT }],
    ['arrange/stage (no run)', { type: 'arrange/stage', intent: s.intent, stage: 'move' }],
    ['camera/settled stale', { type: 'camera/settled', intent: s.intent - 1 }],
    ['camera/settled current (no state change)', { type: 'camera/settled', intent: s.intent }],
  ])('%s → same reference', (_name, a) => {
    expectSame(reduce(s, a, ctx), s);
  });
});

// ─── sheets ──────────────────────────────────────────────────────────────────

describe('sheet actions', () => {
  it('sheet/close keeps the selection, bumps intent, replaces the url', () => {
    const s = after(ready(), tap(ENTRY));
    const step = reduce(s, { type: 'sheet/close' }, ctx);
    expect(step.state.sheet).toBeNull();
    expect(step.state.selected).toBe(ENTRY);
    expect(step.state.intent).toBe(s.intent + 1);
    expect(step.effects).toEqual([{ kind: 'url', push: false }]);
  });

  it('sheet/detent re-reveals the sheet node', () => {
    const s = after(ready(), tap(ENTRY));
    const step = reduce(s, { type: 'sheet/detent', detent: 'full' }, ctx);
    expect(step.state.sheet?.detent).toBe('full');
    expect(step.effects).toEqual([
      { kind: 'camera', intent: s.intent + 1, goal: { kind: 'reveal', id: ENTRY, rect: 'node' } },
    ]);
    expectSame(reduce(step.state, { type: 'sheet/detent', detent: 'full' }, ctx), step.state);
  });

  it('sheet/openPosition (chevron) selects with a position sheet, pushes, reveals the node', () => {
    const s = ready();
    const step = reduce(s, { type: 'sheet/openPosition', id: HGB }, ctx);
    expect(step.state.sheet).toEqual({ kind: 'position', id: HGB, detent: 'half' });
    expect(step.state.selected).toBe(HGB);
    expect(step.state.expanded.has(HGB)).toBe(false);
    expect(kinds(step)).toEqual(['url', 'haptic', 'rememberHome', 'camera']);
    expect(fx(step, 'url')).toEqual([{ kind: 'url', push: true }]);
    expectSame(reduce(s, { type: 'sheet/openPosition', id: ENTRY }, ctx), s);
  });

  it('menu/pick', () => {
    const menu = after(ready(), { type: 'node/longPress', id: HGB });
    const arrange = reduce(menu, { type: 'menu/pick', item: 'arrange' }, ctx);
    expect(arrange.state.arrange).toBe(true);
    expect(arrange.state.menu).toBeNull();
    expect(arrange.effects).toEqual([
      { kind: 'haptic', pattern: 'tick' },
      { kind: 'camera', intent: menu.intent + 1, goal: { kind: 'overview' } },
    ]);
    const notes = reduce(menu, { type: 'menu/pick', item: 'notes' }, ctx);
    expect(notes.state.menu).toBeNull();
    expect(notes.state.sheet).toEqual({ kind: 'position', id: HGB, detent: 'half' });
    expect(fx(notes, 'url')).toEqual([{ kind: 'url', push: true }]);
    expect(fx(notes, 'camera')[0]?.goal).toEqual({ kind: 'reveal', id: HGB, rect: 'node' });
    const none = ready();
    expectSame(reduce(none, { type: 'menu/pick', item: 'notes' }, ctx), none);
  });
});

// ─── navigate / deeplink / popstate ──────────────────────────────────────────

describe('navigate', () => {
  it('technique: opens its parent and its sheet', () => {
    const step = reduce(ready(), { type: 'navigate', id: ENTRY }, ctx);
    expect(step.state.expanded.has(HGB)).toBe(true);
    expect(step.state.sheet).toEqual({ kind: 'technique', id: ENTRY, detent: 'half' });
    expect(fx(step, 'camera')[0]?.goal).toEqual({ kind: 'reveal', id: ENTRY, rect: 'node' });
  });

  it('position: opens it; a position sheet follows, a technique sheet closes', () => {
    const withPosSheet = after(ready(), { type: 'sheet/openPosition', id: HGB });
    const moved = reduce(withPosSheet, { type: 'navigate', id: SLX }, ctx);
    expect(moved.state.sheet).toEqual({ kind: 'position', id: SLX, detent: 'half' });
    expect(moved.state.expanded.has(SLX)).toBe(true);
    expect(fx(moved, 'camera')[0]?.goal).toEqual({ kind: 'reveal', id: SLX, rect: 'cluster' });
    const withTechSheet = after(ready(), tap(ENTRY));
    expect(reduce(withTechSheet, { type: 'navigate', id: SLX }, ctx).state.sheet).toBeNull();
  });

  it('never collapses; unknown id → same reference', () => {
    const s = after(ready(), tap(HGB), tap(SLX));
    const n = reduce(s, { type: 'navigate', id: HGB }, ctx).state;
    expect(n.expanded.has(SLX)).toBe(true);
    expect(n.expanded.has(HGB)).toBe(true);
    expectSame(reduce(s, { type: 'navigate', id: 'nope' }, ctx), s);
  });
});

describe('deeplink', () => {
  it('before ready parks the link (same link again → same reference)', () => {
    const l = link({ hashId: HGB });
    const step = reduce(INITIAL, { type: 'deeplink', link: l }, ctx);
    expect(step.state.pendingDeepLink).toBe(l);
    expect(step.effects).toEqual([]);
    expectSame(reduce(step.state, { type: 'deeplink', link: { ...l } }, ctx), step.state);
  });

  it('#position selects without a sheet; #technique opens the sheet, which its entry is rewritten to name', () => {
    const pos = reduce(ready(), { type: 'deeplink', link: link({ hashId: HGB }) }, ctx);
    expect(pos.state.selected).toBe(HGB);
    expect(pos.state.sheet).toBeNull();
    expect(pos.state.expanded.has(HGB)).toBe(true);
    expect(kinds(pos)).not.toContain('url');
    const tech = reduce(ready(), { type: 'deeplink', link: link({ hashId: ENTRY }) }, ctx);
    expect(tech.state.sheet?.id).toBe(ENTRY);
    // The bar says what the graph shows (round 21): a rewrite, no entry of its own.
    expect(fx(tech, 'url')).toEqual([{ kind: 'url', push: false, rewrite: true }]);
  });

  it('?p= forces a position sheet', () => {
    const step = reduce(
      ready(),
      { type: 'deeplink', link: link({ sheet: { kind: 'position', id: HGB } }) },
      ctx,
    );
    expect(step.state.sheet).toEqual({ kind: 'position', id: HGB, detent: 'half' });
  });

  it('re-reading the current location is a no-op (Activity show)', () => {
    const s = after(ready(), tap(ENTRY));
    const current = link({ hashId: ENTRY, sheet: { kind: 'technique', id: ENTRY } });
    expectSame(reduce(s, { type: 'deeplink', link: current }, ctx), s);
  });

  it('unknown ids select nothing and are parked (same link again → same reference)', () => {
    const s = ready();
    const hash = reduce(s, { type: 'deeplink', link: link({ hashId: 'nope' }) }, ctx);
    expect(hash.state.selected).toBeNull();
    expect(hash.effects).toEqual([]);
    expect(hash.state.pendingDeepLink).toEqual(link({ hashId: 'nope' }));
    expectSame(
      reduce(hash.state, { type: 'deeplink', link: link({ hashId: 'nope' }) }, ctx),
      hash.state,
    );
    const sheetLink = link({ hashId: 'nope', sheet: { kind: 'technique', id: 'nope' } });
    const sheet = reduce(s, { type: 'deeplink', link: sheetLink }, ctx);
    expect(sheet.state.sheet).toBeNull();
    expect(sheet.state.pendingDeepLink).toEqual(sheetLink);
    // An unknown concept is parked the same way, next to a hash that lands.
    const mixed = reduce(
      s,
      { type: 'deeplink', link: link({ hashId: HGB, conceptIds: ['not_a_concept'] }) },
      ctx,
    );
    expect(mixed.state.selected).toBe(HGB);
    expect(mixed.state.pendingDeepLink).toEqual(link({ conceptIds: ['not_a_concept'] }));
  });

  it('a resolvable link replaces a parked one', () => {
    const parked = after(ready(), { type: 'deeplink', link: link({ hashId: 'nope' }) });
    const step = reduce(parked, { type: 'deeplink', link: link({ hashId: HGB }) }, ctx);
    expect(step.state.selected).toBe(HGB);
    expect(step.state.pendingDeepLink).toBeNull();
  });

  it('a parked link lands on the reconcile that brings its target (Activity show, sync)', () => {
    // An Activity show re-reads the location against the view from BEFORE the
    // hide: a position created meanwhile is unknown until the live query
    // re-emits, and the reconcile of that emission must apply the link.
    const withNew = seedView((s) => ({
      ...s,
      positions: [...s.positions, position('new_pos', 'New', 50)],
      techniques: [...s.techniques, technique('new_t', 'new_pos', 'New T', 1)],
    }));
    const next: Ctx = { view: withNew, nowMs: NOW_MS };
    const parked = after(ready(), {
      type: 'deeplink',
      link: link({ hashId: 'new_t', sheet: { kind: 'technique', id: 'new_t' } }),
    });
    expect(parked.selected).toBeNull();
    const step = reduce(parked, { type: 'structure/reconcile' }, next);
    expect(step.state.layout.has('new_pos')).toBe(true);
    expect(step.state.selected).toBe('new_t');
    expect(step.state.sheet).toEqual({ kind: 'technique', id: 'new_t', detent: 'half' });
    expect(step.state.expanded.has('new_pos')).toBe(true);
    expect(step.state.pendingDeepLink).toBeNull();
    // The location may have moved on while the link waited: what landed is
    // written, as a replace (adversarial review round 7).
    expect(fx(step, 'url')).toEqual([{ kind: 'url', push: false, rewrite: true }]);
    // So is it when the learner moved on meanwhile.
    const moved = after(parked, { type: 'navigate', id: HGB });
    expect(fx(reduce(moved, { type: 'structure/reconcile' }, next), 'url')).toEqual([
      { kind: 'url', push: false, rewrite: true },
    ]);
    expect(fx(step, 'camera')).toEqual([
      {
        kind: 'camera',
        intent: step.state.intent,
        goal: { kind: 'reveal', id: 'new_t', rect: 'node' },
      },
    ]);
    // Still unknown after a reconcile: stays parked, nothing else moves.
    const other = seedView((s) => ({
      ...s,
      positions: [...s.positions, position('other_pos', 'Other', 51)],
    }));
    const still = reduce(parked, { type: 'structure/reconcile' }, { view: other, nowMs: NOW_MS });
    expect(still.state.selected).toBeNull();
    expect(still.state.pendingDeepLink).toEqual(parked.pendingDeepLink);
  });
});

describe('popstate', () => {
  it('sheet gone → sheet closed without a url effect', () => {
    const s = after(ready(), tap(ENTRY));
    const step = reduce(s, { type: 'popstate', link: link({ hashId: ENTRY }) }, ctx);
    expect(step.state.sheet).toBeNull();
    expect(step.state.selected).toBe(ENTRY);
    expect(kinds(step)).not.toContain('url');
  });

  it('hash differs → navigate semantics without a url effect', () => {
    const s = after(ready(), tap(HGB));
    const step = reduce(s, { type: 'popstate', link: link({ hashId: SLX }) }, ctx);
    expect(step.state.selected).toBe(SLX);
    expect(kinds(step)).toContain('camera');
    expect(kinds(step)).not.toContain('url');
  });

  it('concept differs → filter; nothing differs → same reference', () => {
    const s = after(ready(), tap(HGB));
    const step = reduce(
      s,
      { type: 'popstate', link: link({ hashId: HGB, conceptIds: ['center_of_gravity'] }) },
      ctx,
    );
    expect(step.state.filters.conceptIds).toEqual(['center_of_gravity']);
    expect(kinds(step)).not.toContain('url');
    expectSame(reduce(s, { type: 'popstate', link: link({ hashId: HGB }) }, ctx), s);
  });

  it('across router entries it writes nothing: the read of its entry as a link after it writes (cloud-lows review round 3)', () => {
    // One layer (the #id) of an entry naming a concept too: on one router
    // entry the rest is rewritten to what the graph shows; across router
    // entries the bar stays the entry for the read that follows.
    const s = after(ready(), tap(HGB));
    const entry = link({ hashId: SLX, conceptIds: ['center_of_gravity'] });
    const once = reduce(s, { type: 'popstate', link: entry }, ctx);
    expect(once.state.selected).toBe(SLX);
    expect(once.state.filters.conceptIds).toEqual([]);
    expect(once.effects.filter((fx) => fx.kind === 'url')).toEqual([
      { kind: 'url', push: false, rewrite: true },
    ]);
    const crossed = reduce(s, { type: 'popstate', link: entry, crosses: true }, ctx);
    expect(crossed.state).toEqual(once.state);
    expect(kinds(crossed)).not.toContain('url');
    const read = reduce(crossed.state, { type: 'deeplink', link: entry }, ctx);
    expect(read.state.selected).toBe(SLX);
    expect(read.state.filters.conceptIds).toEqual(['center_of_gravity']);
    expect(kinds(read)).not.toContain('url');
  });
});

// ─── filters ─────────────────────────────────────────────────────────────────

describe('filters', () => {
  it('filters/search only updates the live input', () => {
    const s = ready();
    const step = reduce(s, { type: 'filters/search', value: 'kim' }, ctx);
    expect(step.state.filters.search).toBe('kim');
    expect(step.state.found).toBeNull();
    expect(step.effects).toEqual([]);
    expectSame(reduce(step.state, { type: 'filters/search', value: 'kim' }, ctx), step.state);
  });

  const KIMURAS = new Set(['kimura', 'kimura_from_ns']);

  it('filters/found dims the rest of the map and opens nothing: the results are a list to tap', () => {
    const s = after(ready(), { type: 'filters/search', value: 'kimura' });
    const step = reduce(s, { type: 'filters/found', ids: KIMURAS }, ctx);
    expect(step.state.found).toBe(KIMURAS);
    expect(step.state.expanded).toBe(s.expanded);
    expect(step.effects).toEqual([]);
    expect([...(selectDimIds(step.state, view) ?? [])].sort()).toEqual([...KIMURAS]);
    // The same answer again, in a set of its own, changes nothing.
    expectSame(
      reduce(step.state, { type: 'filters/found', ids: new Set(KIMURAS) }, ctx),
      step.state,
    );
  });

  it('between two keys the map keeps what the old words found; no words find nothing, an answer late for them neither', () => {
    const found = after(
      ready(),
      { type: 'filters/search', value: 'kimur' },
      { type: 'filters/found', ids: KIMURAS },
    );
    const typing = after(found, { type: 'filters/search', value: 'kimura' });
    expect(typing.found).toBe(KIMURAS);
    const cleared = after(typing, { type: 'filters/search', value: '' });
    expect(cleared.found).toBeNull();
    expect(selectDimIds(cleared, view)).toBeNull();
    expectSame(reduce(cleared, { type: 'filters/found', ids: KIMURAS }, ctx), cleared);
    expect(after(found, { type: 'filters/search', value: '   ' }).found).toBeNull();
  });

  it('filters/show opens every position holding a match, frames them, and lets go of what was in hand', () => {
    const s = after(
      ready(),
      tap(ENTRY),
      { type: 'filters/search', value: 'kimura' },
      { type: 'filters/found', ids: KIMURAS },
    );
    const step = reduce(s, { type: 'filters/show' }, ctx);
    expect(fx(step, 'cluster').map((c) => [c.id, c.bulk])).toEqual([
      [SCT, false],
      ['north_south', false],
    ]);
    expect(step.state.expanded.has(HGB)).toBe(true);
    expect(step.state.selected).toBeNull();
    expect(step.state.sheet).toBeNull();
    expect(fx(step, 'url')).toEqual([{ kind: 'url', push: false }]);
    expect(fx(step, 'camera').map((c) => c.goal)).toEqual([
      { kind: 'overview', ids: [SCT, 'north_south'] },
    ]);
    // Nothing filters: nothing to show.
    const plain = ready();
    expectSame(reduce(plain, { type: 'filters/show' }, ctx), plain);
    // A search that found nothing moves nothing.
    const none = after(
      ready(),
      { type: 'filters/search', value: 'zzz' },
      { type: 'filters/found', ids: new Set() },
    );
    expect(reduce(none, { type: 'filters/show' }, ctx).effects).toEqual([]);
  });

  it('filters/concept: bulk when > 3 parents, url effect, same reference when unchanged', () => {
    const s = ready();
    const step = reduce(s, { type: 'filters/concept', ids: ['center_of_gravity'] }, ctx);
    const clusters = fx(step, 'cluster');
    expect(clusters.length).toBe(5);
    expect(clusters.every((c) => c.bulk)).toBe(true);
    expect(fx(step, 'url')).toEqual([{ kind: 'url', push: false }]);
    expectSame(
      reduce(step.state, { type: 'filters/concept', ids: ['center_of_gravity'] }, ctx),
      step.state,
    );
    expect(selectAppliedFilters(step.state)).toEqual({
      conceptIds: ['center_of_gravity'],
      type: null,
      found: null,
    });
  });

  it('filters/type expands parents and frames them, without a url effect; taken off, the camera stays', () => {
    const step = reduce(ready(), { type: 'filters/type', value: 'submission' }, ctx);
    expect(fx(step, 'cluster').length).toBe(8);
    expect(kinds(step)).not.toContain('url');
    const [camera] = fx(step, 'camera');
    expect(camera?.goal).toEqual({ kind: 'overview', ids: [...step.state.expanded] });
    expect(reduce(step.state, { type: 'filters/type', value: null }, ctx).effects).toEqual([]);
  });

  it('bulk also when > 40 techniques land in one action', () => {
    const big = seedView((s) => ({
      ...s,
      positions: [...s.positions, position('big', 'Big', 99)],
      techniques: [
        ...s.techniques,
        ...Array.from({ length: BULK.techniques + 1 }, (_, i) =>
          technique(`big_t${i}`, 'big', `Big ${i}`, i, { type: 'pass' }),
        ),
      ],
    }));
    const bigCtx: Ctx = { view: big, nowMs: NOW_MS };
    const s = reduce(INITIAL, readyAction(null, []), bigCtx).state;
    const step = reduce(s, tap('big'), bigCtx);
    expect(fx(step, 'cluster')).toEqual([
      { kind: 'cluster', id: 'big', dir: 'in', n: BULK.techniques + 1, bulk: true },
    ]);
  });
});

// ─── chain ───────────────────────────────────────────────────────────────────

describe('chain', () => {
  // What to tap next is the bar's to say (dock.ts `pick`), not a toast's.
  it('toggle: idle → pickStart on the whole, plain map → cancelled', () => {
    const s = after(ready(), tap(ENTRY), { type: 'quickNav/set', open: true });
    const on = reduce(s, { type: 'chain/toggle' }, ctx);
    expect(on.state.chain).toEqual({ ...CHAIN_IDLE, mode: 'pickStart' });
    expect(on.state.sheet).toBeNull();
    expect(on.state.selected).toBeNull();
    expect(on.state.expanded.size).toBe(0);
    expect(on.state.quickNav).toBe(false);
    expect(on.effects).toEqual([
      { kind: 'haptic', pattern: 'tick' },
      { kind: 'url', push: false },
      { kind: 'cluster', id: HGB, dir: 'out', n: 4, bulk: false },
      { kind: 'camera', intent: on.state.intent, goal: { kind: 'overview' } },
      folds,
    ]);
    const off = reduce(on.state, { type: 'chain/toggle' }, ctx);
    expect(off.state.chain).toBe(CHAIN_IDLE);
    expect(off.effects).toEqual([{ kind: 'haptic', pattern: 'tick' }]);
  });

  it('pick start → pickEnd; the start again lets it go; no route is said, and the start stays', () => {
    const picking = after(ready(), { type: 'chain/toggle' });
    const start = reduce(picking, tap(BACK), ctx);
    expect(start.state.chain).toEqual({ ...CHAIN_IDLE, mode: 'pickEnd', startId: BACK });
    expect(start.effects).toEqual([{ kind: 'haptic', pattern: 'tick' }]);
    const again = reduce(start.state, tap(BACK), ctx);
    expect(again.state.chain).toEqual({ ...CHAIN_IDLE, mode: 'pickStart' });
    expect(again.effects).toEqual([{ kind: 'haptic', pattern: 'tick' }]);
    const noRoute = reduce(start.state, tap(STANDING), ctx);
    expect(Object.is(noRoute.state, start.state)).toBe(true);
    expect(noRoute.effects).toEqual([
      { kind: 'toast', message: 'No chain leads from Back Control to Standing yet' },
      { kind: 'haptic', pattern: 'warn' },
    ]);
    // A tap beside a station is a miss, not a cancel.
    expectSame(reduce(start.state, { type: 'pane/tap' }, ctx), start.state);
  });

  it('ok (Phase 2: → tour/start origin pick): opens the route, plays step 0 in ask, fits it', () => {
    const s = after(ready(), { type: 'chain/toggle' }, tap(HGB));
    const step = reduce(s, tap(MOUNT), ctx);
    const chain = step.state.chain;
    expect(chain.mode).toBe('playing');
    expect(chain.startId).toBe(HGB);
    expect(chain.steps.map((st) => st.tech)).toEqual([UNDERHOOK, 'mount_transition']);
    expect(chain.index).toBe(0);
    expect(chain.startedAtMs).toBe(NOW_MS);
    expect(step.state.tour).toMatchObject({
      phase: 'ask',
      origin: 'pick',
      target: MOUNT,
      summary: false,
      pacing: { auto: false, seconds: 4 },
    });
    expect([...step.state.expanded]).toEqual([HGB, SCT, MOUNT]);
    expect(step.state.intent).toBe(s.intent + 1);
    expect(kinds(step)).toEqual([
      'fade',
      'cluster',
      'cluster',
      'cluster',
      'drawPath',
      'camera',
      'moveNodes',
    ]);
    expect(fx(step, 'cluster').map((c) => c.id)).toEqual([HGB, SCT, MOUNT]);
    expect(fx(step, 'drawPath')).toEqual([
      {
        kind: 'drawPath',
        edgeIds: [
          `pe_${HGB}__${UNDERHOOK}`,
          `le_${UNDERHOOK}__${SCT}`,
          `pe_${SCT}__mount_transition`,
          `le_mount_transition__${MOUNT}`,
        ],
        mode: 'reset',
      },
    ]);
    expect(fx(step, 'camera')).toEqual([
      {
        kind: 'camera',
        intent: step.state.intent,
        goal: { kind: 'fit', ids: [HGB, UNDERHOOK, SCT], keep: [HGB, UNDERHOOK] },
      },
    ]);
  });

  it('step (Phase 2 alias): +1 = reveal-or-next, −1 = prev; the last next opens the summary and logs', () => {
    const playing = after(ready(), { type: 'chain/toggle' }, tap(HGB), tap(MOUNT));
    // −1 at step 0 is a no-op (tour/prev guard).
    expectSame(reduce(playing, { type: 'chain/step', delta: -1 }, ctx), playing);
    const shown = reduce(playing, { type: 'chain/step', delta: 1 }, ctx);
    expect(shown.state.tour?.phase).toBe('shown');
    expect(shown.state.chain.index).toBe(0);
    const next = reduce(shown.state, { type: 'chain/step', delta: 1 }, ctx);
    expect(next.state.chain.index).toBe(1);
    expect(next.state.tour?.phase).toBe('ask');
    expect(fx(next, 'camera')[0]?.goal).toEqual({
      kind: 'fit',
      ids: [SCT, 'mount_transition', MOUNT],
      keep: [SCT, 'mount_transition'],
    });
    const back = reduce(next.state, { type: 'chain/step', delta: -1 }, ctx);
    expect(back.state.chain.index).toBe(0);
    expect(back.state.tour?.phase).toBe('shown');
    const last = after(next.state, { type: 'chain/step', delta: 1 });
    const later: Ctx = { view, nowMs: NOW_MS + 12_400 };
    const done = reduce(last, { type: 'chain/step', delta: 1 }, later);
    // Completion now opens the summary; the chain plays until it closes.
    expect(done.state.chain.mode).toBe('playing');
    expect(done.state.tour?.summary).toBe(true);
    expect(done.state.intent).toBe(last.intent + 1);
    expect(done.effects).toEqual([
      { kind: 'recordRehearsal', durationS: 12, techniqueId: null },
      { kind: 'haptic', pattern: 'success' },
    ]);
    // Duration floors at 1 s.
    const quick = reduce(last, { type: 'chain/step', delta: 1 }, { view, nowMs: NOW_MS + 100 });
    expect(fx(quick, 'recordRehearsal')).toEqual([
      { kind: 'recordRehearsal', durationS: 1, techniqueId: null },
    ]);
    // In the summary the alias does nothing; closing it ends the chain.
    expectSame(reduce(done.state, { type: 'chain/step', delta: 1 }, ctx), done.state);
    const closed = reduce(done.state, { type: 'tour/closeSummary' }, ctx);
    expect(closed.state.chain).toBe(CHAIN_IDLE);
    expect(closed.state.tour).toBeNull();
    expectSame(reduce(closed.state, { type: 'chain/step', delta: 1 }, ctx), closed.state);
  });
});

// ─── arrange ─────────────────────────────────────────────────────────────────

describe('arrange', () => {
  it('arrange/set: turning it on ticks and shows the whole map, clears the menu; same reference when unchanged', () => {
    const s = after(ready(), { type: 'node/longPress', id: HGB });
    const on = reduce(s, { type: 'arrange/set', on: true }, ctx);
    expect(on.state.arrange).toBe(true);
    expect(on.state.menu).toBeNull();
    expect(on.effects).toEqual([
      { kind: 'haptic', pattern: 'tick' },
      { kind: 'camera', intent: s.intent + 1, goal: { kind: 'overview' } },
    ]);
    expectSame(reduce(on.state, { type: 'arrange/set', on: true }, ctx), on.state);
    expect(reduce(on.state, { type: 'arrange/set', on: false }, ctx).effects).toEqual([]);
  });

  it('arrange/set: on a phone what covers the map goes; beside a desktop’s map it stays; an end being picked is dropped', () => {
    const open: GraphUi = { ...after(ready(), tap(ENTRY)), quickNav: true };
    const phone = reduce(open, { type: 'arrange/set', on: true }, ctx);
    expect(phone.state.sheet).toBeNull();
    expect(phone.state.quickNav).toBe(false);
    expect(fx(phone, 'url')).toEqual([{ kind: 'url', push: false }]);
    const desktop = reduce({ ...open, isDesktop: true }, { type: 'arrange/set', on: true }, ctx);
    expect(desktop.state.sheet).toEqual(open.sheet);
    expect(desktop.state.quickNav).toBe(true);
    expect(fx(desktop, 'url')).toEqual([]);
    const picking = after(ready(), { type: 'chain/toggle' }, tap(HGB));
    expect(after(picking, { type: 'arrange/set', on: true }).chain).toBe(CHAIN_IDLE);
    const path = after(ready(), { type: 'focus/set', id: HGB }, { type: 'focus/pathTo', on: true });
    expect(after(path, { type: 'arrange/set', on: true }).focus).toEqual({ id: HGB, degree: 1 });
  });

  it('layout/drag needs arrange or desktop: the station follows the finger, the saved map waits for the drop', () => {
    const phone = ready();
    expectSame(reduce(phone, { type: 'layout/drag', id: HGB, x: 1, y: 1 }, ctx), phone);
    const arrange = after(phone, { type: 'arrange/set', on: true });
    const dragged = reduce(arrange, { type: 'layout/drag', id: HGB, x: 101, y: 203 }, ctx);
    expect(dragged.state.drag).toEqual({ id: HGB, x: 101, y: 203 });
    expect(dragged.state.layout).toBe(arrange.layout);
    expect(dragged.state.intent).toBe(arrange.intent);
    expect(dragged.effects).toEqual([]);
    expectSame(
      reduce(dragged.state, { type: 'layout/drag', id: HGB, x: 101, y: 203 }, ctx),
      dragged.state,
    );
    // The drop: on the lattice (4 × 24, 8 × 24), saved, and the station slides the last px there.
    const moved = reduce(dragged.state, { type: 'arrange/moved', id: HGB, x: 101, y: 203 }, ctx);
    expect(moved.state.drag).toBeNull();
    expect(moved.state.layout.get(HGB)).toEqual({ x: 96, y: 192, source: 'user' });
    expect(moved.effects).toEqual([
      {
        kind: 'persistLayout',
        rows: [{ position_id: HGB, x: 96, y: 192, source: 'user', updated_at: NOW }],
        remove: [],
        prune: [],
        push: true,
      },
      { kind: 'haptic', pattern: 'tick' },
      {
        kind: 'moveNodes',
        moves: [{ id: HGB, from: { x: 101, y: 203 }, to: { x: 96, y: 192 } }],
        folds: null,
        ms: ARRANGE_MS.move,
      },
    ]);
    const desktop = reduce(INITIAL, readyAction(null, ROWS, true), ctx).state;
    expect(reduce(desktop, { type: 'layout/drag', id: HGB, x: 1, y: 1 }, ctx).state.drag).toEqual({
      id: HGB,
      x: 1,
      y: 1,
    });
    expectSame(reduce(desktop, { type: 'layout/drag', id: 'nope', x: 1, y: 1 }, ctx), desktop);
  });

  it('a drop on another station’s row or column takes that one’s own number: they line up on every screen', () => {
    const back = ready().layout.get(BACK);
    if (back === undefined) throw new Error('back_control is not placed');
    const s = after(ready(), { type: 'arrange/set', on: true });
    const at = (x: number, y: number): unknown =>
      after(s, { type: 'arrange/moved', id: HGB, x, y }).layout.get(HGB);
    // 788 is off the lattice (792): a drop a few px beside the column is ON it.
    expect(at(back.x + 7, 203)).toEqual({ x: back.x, y: 192, source: 'user' });
    expect(at(101, back.y - 5)).toEqual({ x: 96, y: back.y, source: 'user' });
  });

  /** Two clusters open, HGB dragged off its dagre slot so the arrange has a move. */
  const shifted = (): GraphUi =>
    after(
      ready(),
      { type: 'arrange/set', on: true },
      { type: 'arrange/moved', id: HGB, x: 312, y: 120 },
      { type: 'arrange/set', on: false },
      tap(HGB),
      tap(SLX),
    );
  const DROPPED = { x: 312, y: 120 };

  it('arrange/auto: collapses everything, runs the worker, schedules the move stage', () => {
    const s = shifted();
    const step = reduce(s, { type: 'arrange/auto' }, ctx);
    const n = step.state;
    expect(n.intent).toBe(s.intent + 1);
    expect(n.layoutIntent).toBe(s.layoutIntent + 1);
    expect(n.arranging).toEqual({
      intent: n.intent,
      stage: 'collapse',
      reopen: [HGB, SLX],
      result: null,
    });
    expect(n.expanded.size).toBe(0);
    expect(n.mounted.size).toBe(2);
    expect(n.sheet).toBeNull();
    expect(n.chain).toBe(CHAIN_IDLE);
    expect(step.effects).toEqual([
      { kind: 'cluster', id: HGB, dir: 'out', n: 4, bulk: false },
      { kind: 'cluster', id: SLX, dir: 'out', n: 6, bulk: false },
      { kind: 'runSkeleton', intent: n.layoutIntent, input: skeletonInput(view) },
      {
        kind: 'schedule',
        intent: n.intent,
        action: { type: 'arrange/stage', intent: n.intent, stage: 'move' },
        delayMs: ARRANGE_MS.collapse,
      },
      folds,
    ]);
    expectSame(reduce(n, { type: 'arrange/auto' }, ctx), n);
    const loading = ready(null, []);
    expectSame(reduce(loading, { type: 'arrange/auto' }, ctx), loading);
  });

  it('arrange/auto with a sheet open closes it AND drops ?t= from the URL', () => {
    const s = after(ready(), tap(ENTRY));
    expect(s.sheet).not.toBeNull();
    const step = reduce(s, { type: 'arrange/auto' }, ctx);
    expect(step.state.sheet).toBeNull();
    expect(step.state.selected).toBe(ENTRY);
    expect(fx(step, 'url')).toEqual([{ kind: 'url', push: false }]);
    // No sheet, no url write.
    expect(fx(reduce(shifted(), { type: 'arrange/auto' }, ctx), 'url')).toEqual([]);
  });

  const expectMoveStage = (step: Step, before: GraphUi): void => {
    const run = step.state.arranging;
    expect(run?.stage).toBe('move');
    expect(step.state.layout.get(HGB)).toEqual({
      ...skeletonPoints(RESULT).get(HGB),
      source: 'auto',
    });
    // The closed map itself changes: no fold to follow, and only what moved slides.
    const [moves] = fx(step, 'moveNodes');
    expect(moves?.ms).toBe(ARRANGE_MS.move);
    expect(moves?.folds).toBeNull();
    const to = skeletonPoints(RESULT).get(HGB) ?? { x: NaN, y: NaN };
    expect(moves?.moves).toEqual([
      { id: HGB, from: DROPPED, to: { x: onGrid(to.x), y: onGrid(to.y) } },
    ]);
    const [persist] = fx(step, 'persistLayout');
    expect(persist?.rows.length).toBe(view.positionIds.length);
    expect(persist?.push).toBe(true);
    expect(fx(step, 'schedule')).toEqual([
      {
        kind: 'schedule',
        intent: before.intent,
        action: { type: 'arrange/stage', intent: before.intent, stage: 'reopen' },
        delayMs: ARRANGE_MS.move,
      },
    ]);
  };

  it('worker faster than the collapse: layout/ready parks the result, stage move applies it, reopen restores', () => {
    const collapsing = after(shifted(), { type: 'arrange/auto' });
    const parked = reduce(
      collapsing,
      { type: 'layout/ready', intent: collapsing.layoutIntent, result: RESULT },
      ctx,
    );
    expect(parked.state.arranging?.stage).toBe('collapse');
    expect(parked.state.arranging?.result).toBe(RESULT);
    expect(parked.effects).toEqual([]);
    expect(parked.state.layout.get(HGB)).toMatchObject(DROPPED); // not applied yet
    const move = reduce(
      parked.state,
      { type: 'arrange/stage', intent: collapsing.intent, stage: 'move' },
      ctx,
    );
    expectMoveStage(move, collapsing);
    const reopen = reduce(
      move.state,
      { type: 'arrange/stage', intent: collapsing.intent, stage: 'reopen' },
      ctx,
    );
    expect(reopen.state.arranging).toBeNull();
    expect([...reopen.state.expanded]).toEqual([HGB, SLX]);
    expect(fx(reopen, 'cluster').map((c) => [c.id, c.dir])).toEqual([
      [HGB, 'in'],
      [SLX, 'in'],
    ]);
    expect(reopen.state.intent).toBe(collapsing.intent);
  });

  it('worker slower than the collapse: stage move waits, layout/ready then moves', () => {
    const collapsing = after(shifted(), { type: 'arrange/auto' });
    const waiting = reduce(
      collapsing,
      { type: 'arrange/stage', intent: collapsing.intent, stage: 'move' },
      ctx,
    );
    expect(waiting.state.arranging?.stage).toBe('awaitLayout');
    expect(waiting.effects).toEqual([]);
    const move = reduce(
      waiting.state,
      { type: 'layout/ready', intent: collapsing.layoutIntent, result: RESULT },
      ctx,
    );
    expectMoveStage(move, collapsing);
  });

  it('an arrange stranded by a hidden tab (worker killed) resumes on the show-time reconcile', () => {
    // GraphShell disposes the worker on every hide; the run's stage timer
    // survives and parks it in awaitLayout, and on show the screen dispatches
    // structure/reconcile, which must re-run the skeleton under a FRESH
    // layoutIntent and let the new reply drive the move stage.
    const collapsing = after(shifted(), { type: 'arrange/auto' });
    const waiting = after(collapsing, {
      type: 'arrange/stage',
      intent: collapsing.intent,
      stage: 'move',
    });
    expect(waiting.arranging?.stage).toBe('awaitLayout');
    const resumed = reduce(waiting, { type: 'structure/reconcile' }, ctx);
    expect(resumed.state.layoutIntent).toBe(waiting.layoutIntent + 1);
    expect(resumed.state.arranging).toMatchObject({ stage: 'awaitLayout', result: null });
    expect(fx(resumed, 'runSkeleton')).toEqual([
      { kind: 'runSkeleton', intent: waiting.layoutIntent + 1, input: skeletonInput(view) },
    ]);
    // The killed worker's reply (old intent) can no longer land; the new one moves.
    expectSame(
      reduce(
        resumed.state,
        { type: 'layout/ready', intent: waiting.layoutIntent, result: RESULT },
        ctx,
      ),
      resumed.state,
    );
    const move = reduce(
      resumed.state,
      { type: 'layout/ready', intent: resumed.state.layoutIntent, result: RESULT },
      ctx,
    );
    expectMoveStage(move, collapsing);
  });

  it('a stage action for the wrong stage is dropped', () => {
    const collapsing = after(shifted(), { type: 'arrange/auto' });
    expectSame(
      reduce(
        collapsing,
        { type: 'arrange/stage', intent: collapsing.intent, stage: 'reopen' },
        ctx,
      ),
      collapsing,
    );
  });

  it('mid-run cancel: an intent bump drops the run, its stages and the late worker reply', () => {
    const collapsing = after(shifted(), { type: 'arrange/auto' });
    const cancelled = reduce(collapsing, tap(HGB), ctx).state;
    expect(cancelled.arranging).toBeNull();
    expectSame(
      reduce(cancelled, { type: 'arrange/stage', intent: collapsing.intent, stage: 'move' }, ctx),
      cancelled,
    );
    expectSame(
      reduce(
        cancelled,
        { type: 'layout/ready', intent: collapsing.layoutIntent, result: RESULT },
        ctx,
      ),
      cancelled,
    );
    expect(cancelled.layout.get(HGB)).toMatchObject(DROPPED);
  });
});

// ─── persistLayout push (Phase 5 D4) ─────────────────────────────────────────

describe('persistLayout push: only user-initiated layout writes travel (Phase 5 D4)', () => {
  /** The one `persistLayout` effect of a step (each of the six sites emits exactly one). */
  const persistOf = (step: Step): Extract<GraphEffect, { kind: 'persistLayout' }> => {
    const found = fx(step, 'persistLayout');
    expect(found).toHaveLength(1);
    const [only] = found;
    if (only === undefined) throw new Error('no persistLayout effect');
    return only;
  };

  it('arrange/moved → push:true (a hand drag travels)', () => {
    const s = after(ready(), { type: 'arrange/set', on: true });
    const persist = persistOf(reduce(s, { type: 'arrange/moved', id: HGB, x: 101, y: 203 }, ctx));
    expect(persist.push).toBe(true);
    expect(persist.rows).toEqual([
      { position_id: HGB, x: 96, y: 192, source: 'user', updated_at: NOW },
    ]);
  });

  it('beginMove → push:true (auto rows DO travel — the auto-arrange gesture is user-initiated)', () => {
    const collapsing = after(
      ready(),
      { type: 'arrange/set', on: true },
      { type: 'arrange/moved', id: HGB, x: 800, y: 800 },
      { type: 'arrange/auto' },
    );
    const parked = after(collapsing, {
      type: 'layout/ready',
      intent: collapsing.layoutIntent,
      result: RESULT,
    });
    const move = reduce(
      parked,
      { type: 'arrange/stage', intent: collapsing.intent, stage: 'move' },
      ctx,
    );
    expect(move.state.arranging?.stage).toBe('move');
    const persist = persistOf(move);
    expect(persist.push).toBe(true);
    expect(persist.rows).toHaveLength(view.positionIds.length);
    expect(persist.rows.every((r) => r.source === 'auto' && r.updated_at === NOW)).toBe(true);
  });

  it('layout/ready → push:false (derived skeleton rows stay local)', () => {
    const loading = ready(null, []);
    const persist = persistOf(
      reduce(loading, { type: 'layout/ready', intent: loading.layoutIntent, result: RESULT }, ctx),
    );
    expect(persist.push).toBe(false);
    expect(persist.rows).toHaveLength(RESULT.ids.length);
  });

  it('ready → push:false (placeMissing + dead-row prune stay local)', () => {
    const ghost: LayoutRow = { position_id: 'ghost', x: 0, y: 0, source: 'auto', updated_at: T0 };
    // placeMissing (+ the prune) on complete-enough rows …
    const placed = persistOf(
      reduce(INITIAL, readyAction(null, [...rowsOf(RESULT, [HGB]), ghost]), ctx),
    );
    expect(placed.push).toBe(false);
    expect(placed.rows.map((r) => r.position_id)).toEqual([HGB]);
    expect(placed.prune).toEqual(['ghost']);
    // … and the dead-row prune alone, when no live row survives (the skeleton runs).
    const pruned = persistOf(reduce(INITIAL, readyAction(null, [ghost]), ctx));
    expect(pruned).toEqual({
      kind: 'persistLayout',
      rows: [],
      remove: [],
      prune: ['ghost'],
      push: false,
    });
  });

  it('structure/reconcile → push:false', () => {
    const grown = seedView((s) => ({
      ...s,
      positions: [...s.positions, position('new_pos', 'New', 50)],
    }));
    const persist = persistOf(
      reduce(ready(), { type: 'structure/reconcile' }, { view: grown, nowMs: NOW_MS }),
    );
    expect(persist.push).toBe(false);
    expect(persist.rows.map((r) => r.position_id)).toEqual(['new_pos']);
  });
});

// ─── A bootstrap-restored layout (Phase 5, D4 + E10) ─────────────────────────

describe('a bootstrap-restored layout: the skeleton fills the gaps, the synced drags stay', () => {
  /** A synced hand drag as bootstrap restores it (server-stamped, `source: 'user'`). */
  const synced = (id: string, x: number, y: number): LayoutRow => ({
    position_id: id,
    x,
    y,
    source: 'user',
    updated_at: T0,
    updated_seq: 7,
  });
  const skeleton = skeletonPoints(RESULT);
  const pointOf = (id: string): { x: number; y: number } => {
    const p = skeleton.get(id);
    if (p === undefined) throw new Error(`${id}: not in the skeleton`);
    return p;
  };

  it('ready with hand-drag rows only and gaps → runSkeleton, rows kept while loading, link parked', () => {
    const l = link({ hashId: ENTRY });
    const ghost = synced('ghost', 0, 0);
    const stale: LayoutRow = { position_id: 'stale', x: 8, y: 8, source: 'auto', updated_at: T0 };
    const step = reduce(INITIAL, readyAction(l, [synced(HGB, 104, 200), ghost, stale]), ctx);
    expect(step.state.layoutStatus).toBe('loading');
    expect(step.state.pendingDeepLink).toBe(l);
    expect([...step.state.layout]).toEqual([[HGB, { x: 104, y: 200, source: 'user' }]]);
    expect(fx(step, 'runSkeleton')).toEqual([
      { kind: 'runSkeleton', intent: 1, input: skeletonInput(view) },
    ]);
    // Only the derived dead row is pruned here; the synced rows are not
    // re-stamped, and the one whose position is absent stays, dormant.
    expect([...step.state.dormant]).toEqual([['ghost', { x: 0, y: 0, source: 'user' }]]);
    expect(fx(step, 'persistLayout')).toEqual([
      { kind: 'persistLayout', rows: [], remove: [], prune: ['stale'], push: false },
    ]);
  });

  it('converges with the device that pushed the drag (skeleton + drag), writing only the fill', () => {
    // Device A derived the skeleton, then dragged HGB (the row it pushed).
    const pusher = after(
      ready(),
      { type: 'arrange/set', on: true },
      { type: 'arrange/moved', id: HGB, x: 101, y: 203 },
    );
    // Device B (fresh, or A after "Clear local data & re-bootstrap") has that row only.
    const loading = ready(null, [synced(HGB, 96, 192)]);
    const step = reduce(
      loading,
      { type: 'layout/ready', intent: loading.layoutIntent, result: RESULT },
      ctx,
    );
    expect(step.state.layoutStatus).toBe('ready');
    expect(step.state.layout).toEqual(pusher.layout);
    expect(step.state.layout.get(HGB)).toEqual({ x: 96, y: 192, source: 'user' });
    const persists = fx(step, 'persistLayout');
    expect(persists).toHaveLength(1);
    const [persist] = persists;
    expect(persist?.push).toBe(false);
    expect(persist?.remove).toEqual([]);
    expect(persist?.rows.map((r) => r.position_id).sort()).toEqual(
      view.positionIds.filter((id) => id !== HGB).sort(),
    );
    expect(persist?.rows.every((r) => r.source === 'auto' && r.updated_at === NOW)).toBe(true);
    expect(fx(step, 'camera')).toEqual([
      { kind: 'camera', intent: step.state.intent, goal: { kind: 'home' }, cut: true },
    ]);
  });

  it('a skeleton point under a synced box slides right, past boxes already filled, in id order', () => {
    // HGB was dropped on single_leg_x's skeleton spot: SLX slides one column
    // onto butterfly_guard's spot (filled first, b < s), then one more.
    expect(pointOf(SLX)).toEqual({ x: 590, y: 236 });
    expect(pointOf('butterfly_guard')).toEqual({ x: 766, y: 236 });
    const loading = ready(null, [synced(HGB, 592, 240)]);
    const layout = reduce(
      loading,
      { type: 'layout/ready', intent: loading.layoutIntent, result: RESULT },
      ctx,
    ).state.layout;
    expect(layout.get(SLX)).toEqual({ x: 590 + 2 * 176, y: 236, source: 'auto' });
    for (const id of view.positionIds) {
      if (id === HGB || id === SLX) continue;
      expect(layout.get(id), id).toEqual({ ...pointOf(id), source: 'auto' });
    }
  });

  it('SPEC §4 exception (the nudge stays, owner decision 2026-10-09): a drag over a skeleton spot is kept on the pushing device, nudged on the restored one', () => {
    // Device A drags HGB onto single_leg_x's skeleton spot. The drop is stored
    // as dropped (arrange/moved allows overlap, and takes that station's own
    // numbers, layout/drawn.ts `savedAt`), so A keeps the overlap.
    const pusher = after(
      ready(),
      { type: 'arrange/set', on: true },
      { type: 'arrange/moved', id: HGB, x: 591, y: 239 },
    );
    expect(pusher.layout.get(HGB)).toEqual({ ...pointOf(SLX), source: 'user' });
    expect(pusher.layout.get(SLX)).toEqual({ ...pointOf(SLX), source: 'auto' });
    // Device B (fresh, or A after a re-bootstrap) restores that drag only: the
    // skeleton fill slides SLX clear of it, so the maps differ in SLX alone.
    const loading = ready(null, [synced(HGB, pointOf(SLX).x, pointOf(SLX).y)]);
    const restored = reduce(
      loading,
      { type: 'layout/ready', intent: loading.layoutIntent, result: RESULT },
      ctx,
    ).state.layout;
    expect(restored.get(HGB)).toEqual(pusher.layout.get(HGB));
    const differ = view.positionIds.filter((id) => {
      const [a, b] = [restored.get(id), pusher.layout.get(id)];
      return a?.x !== b?.x || a?.y !== b?.y || a?.source !== b?.source;
    });
    expect(differ).toEqual([SLX]);
    expect(restored.get(SLX)).toEqual({ x: pointOf(SLX).x + 2 * 176, y: 236, source: 'auto' });
  });

  it('a kept row whose position left during the run goes dormant at layout/ready', () => {
    const grown = seedView((s) => ({
      ...s,
      positions: [...s.positions, position('new_pos', 'New', 50)],
    }));
    const grownCtx: Ctx = { view: grown, nowMs: NOW_MS };
    const loading = reduce(
      INITIAL,
      readyAction(null, [synced(HGB, 104, 200), synced('new_pos', 40, 40)]),
      grownCtx,
    ).state;
    expect(loading.layoutStatus).toBe('loading');
    // new_pos is deleted while the skeleton runs: the run is re-issued.
    const rerun = reduce(loading, { type: 'structure/reconcile' }, ctx).state;
    const step = reduce(
      rerun,
      { type: 'layout/ready', intent: rerun.layoutIntent, result: RESULT },
      ctx,
    );
    expect(step.state.layout.has('new_pos')).toBe(false);
    expect(step.state.dormant.get('new_pos')).toEqual({ x: 40, y: 40, source: 'user' });
    expect(step.state.layout.get(HGB)).toEqual({ x: 104, y: 200, source: 'user' });
    const [persist] = fx(step, 'persistLayout');
    // No tombstone: the stored row is only pruned if derived (it is synced: it stays).
    expect(persist?.remove).toEqual([]);
    expect(persist?.prune).toEqual(['new_pos']);
    expect(persist?.rows).toHaveLength(view.positionIds.length - 1);
  });

  it('a kept row whose position was tombstoned during the run is removed at layout/ready', () => {
    const grown = seedView((s) => ({
      ...s,
      positions: [...s.positions, position('new_pos', 'New', 50)],
    }));
    const tombstoned = seedView((s) => ({
      ...s,
      positions: [...s.positions, { ...position('new_pos', 'New', 50), deleted_at: NOW }],
    }));
    const loading = reduce(
      INITIAL,
      readyAction(null, [synced(HGB, 104, 200), synced('new_pos', 40, 40)]),
      { view: grown, nowMs: NOW_MS },
    ).state;
    const tombCtx: Ctx = { view: tombstoned, nowMs: NOW_MS };
    const rerun = reduce(loading, { type: 'structure/reconcile' }, tombCtx).state;
    const step = reduce(
      rerun,
      { type: 'layout/ready', intent: rerun.layoutIntent, result: RESULT },
      tombCtx,
    );
    expect(step.state.layout.has('new_pos')).toBe(false);
    expect(step.state.dormant.size).toBe(0);
    const [persist] = fx(step, 'persistLayout');
    expect(persist?.remove).toEqual(['new_pos']);
    expect(persist?.prune).toEqual([]);
  });

  it('any auto row → the map was derived here (or reset): gaps are newer positions, placed', () => {
    const rows = [synced(HGB, 104, 200), ...rowsOf(RESULT, [HGB, 'turtle_attack'])];
    const step = reduce(INITIAL, readyAction(null, rows), ctx);
    expect(step.state.layoutStatus).toBe('ready');
    expect(fx(step, 'runSkeleton')).toEqual([]);
    const [persist] = fx(step, 'persistLayout');
    expect(persist?.rows.map((r) => r.position_id)).toEqual(['turtle_attack']);
    expect(persist?.push).toBe(false);
  });

  it('complete hand-drag rows → no skeleton run (nothing to fill)', () => {
    const rows = view.positionIds.map((id, i) => synced(id, i * 200, 0));
    const step = reduce(INITIAL, readyAction(null, rows), ctx);
    expect(step.state.layoutStatus).toBe('ready');
    expect(fx(step, 'runSkeleton')).toEqual([]);
    expect(fx(step, 'persistLayout')).toEqual([]);
  });
});

// ─── Synced layout rows are durable (Phase 5, plan §5.2 / §4.2) ─────────────

describe('synced layout rows are never lost for a position missing from the view', () => {
  /** A row the server echoed: shared spatial memory, whatever its source. */
  const synced = (
    id: string,
    x: number,
    y: number,
    source: 'auto' | 'user' = 'user',
  ): LayoutRow => ({
    position_id: id,
    x,
    y,
    source,
    updated_at: T0,
    updated_seq: 42,
  });
  /** `kesa_gatame` created (and dragged) on the other device: its content row may land late. */
  const grown = seedView((s) => ({
    ...s,
    positions: [...s.positions, position('kesa_gatame', 'Kesa gatame', 50)],
  }));
  const grownCtx: Ctx = { view: grown, nowMs: NOW_MS };
  const tombstoned = seedView((s) => ({
    ...s,
    positions: [...s.positions, { ...position('kesa_gatame', 'Kesa gatame', 50), deleted_at: NOW }],
  }));
  const tombCtx: Ctx = { view: tombstoned, nowMs: NOW_MS };
  const EARLY = synced('kesa_gatame', 904, 312);
  const persistOf = (step: Step) => fx(step, 'persistLayout');

  it('ready: tombstoned → remove, derived → prune, every synced row → dormant (never deleted)', () => {
    const rows = [
      ...ROWS,
      EARLY, // a hand drag whose position row has not arrived yet
      synced('arm_drag_spot', 16, 16, 'auto'), // an echoed Auto-arrange gesture row
      { position_id: 'stale', x: 8, y: 8, source: 'auto' as const, updated_at: T0 }, // derived here
    ];
    const withTomb = seedView((s) => ({
      ...s,
      positions: [...s.positions, { ...position('gone', 'Gone', 60), deleted_at: NOW }],
    }));
    const step = reduce(INITIAL, readyAction(null, [...rows, synced('gone', 0, 0)]), {
      view: withTomb,
      nowMs: NOW_MS,
    });
    expect(step.state.layoutStatus).toBe('ready');
    expect(step.state.layout.size).toBe(view.positionIds.length);
    expect([...step.state.dormant.keys()]).toEqual(['kesa_gatame', 'arm_drag_spot']);
    expect(persistOf(step)).toEqual([
      { kind: 'persistLayout', rows: [], remove: ['gone'], prune: ['stale'], push: false },
    ]);
  });

  it('the position arrives: its dormant synced point is revived (not re-placed), re-written insert-only', () => {
    const s = ready(null, [...ROWS, EARLY]);
    expect(s.dormant.get('kesa_gatame')).toEqual({ x: 904, y: 312, source: 'user' });
    const step = reduce(s, { type: 'structure/reconcile' }, grownCtx);
    expect(step.state.layout.get('kesa_gatame')).toEqual({ x: 904, y: 312, source: 'user' });
    expect(step.state.dormant.size).toBe(0);
    expect(persistOf(step)).toEqual([
      {
        kind: 'persistLayout',
        rows: [{ position_id: 'kesa_gatame', x: 904, y: 312, source: 'user', updated_at: NOW }],
        remove: [],
        prune: [],
        push: false, // insert-only: the stored synced row (and its stamp) wins
      },
    ]);
  });

  it('a position that leaves WITHOUT a tombstone goes dormant, and comes back where it was', () => {
    const on = reduce(INITIAL, readyAction(null, [...ROWS, EARLY]), grownCtx).state;
    expect(on.layout.get('kesa_gatame')).toEqual({ x: 904, y: 312, source: 'user' });
    const gone = reduce(on, { type: 'structure/reconcile' }, ctx);
    expect(gone.state.layout.has('kesa_gatame')).toBe(false);
    expect(gone.state.dormant.get('kesa_gatame')).toEqual({ x: 904, y: 312, source: 'user' });
    // Storage keeps a synced row: `prune` deletes a derived row only.
    expect(persistOf(gone)).toEqual([
      { kind: 'persistLayout', rows: [], remove: [], prune: ['kesa_gatame'], push: false },
    ]);
    const back = reduce(gone.state, { type: 'structure/reconcile' }, grownCtx);
    expect(back.state.layout.get('kesa_gatame')).toEqual({ x: 904, y: 312, source: 'user' });
    expect(back.state.dormant.size).toBe(0);
    expect(persistOf(back)[0]?.rows.map((r) => r.position_id)).toEqual(['kesa_gatame']);
  });

  it('a live or dormant point whose position is tombstoned is removed for good', () => {
    const on = reduce(INITIAL, readyAction(null, [...ROWS, EARLY]), grownCtx).state;
    const deleted = reduce(on, { type: 'structure/reconcile' }, tombCtx);
    expect(deleted.state.layout.has('kesa_gatame')).toBe(false);
    expect(deleted.state.dormant.size).toBe(0);
    expect(persistOf(deleted)).toEqual([
      { kind: 'persistLayout', rows: [], remove: ['kesa_gatame'], prune: [], push: false },
    ]);
    const parked = ready(null, [...ROWS, EARLY]);
    const later = reduce(parked, { type: 'structure/reconcile' }, tombCtx);
    expect(later.state.dormant.size).toBe(0);
    expect(persistOf(later)).toEqual([
      { kind: 'persistLayout', rows: [], remove: ['kesa_gatame'], prune: [], push: false },
    ]);
  });

  it('layout/ready revives a dormant point whose position arrived while the skeleton ran', () => {
    // Only the early row is stored: the first skeleton runs, the row waits dormant.
    const loading = ready(null, [EARLY]);
    expect(loading.layoutStatus).toBe('loading');
    expect(loading.dormant.has('kesa_gatame')).toBe(true);
    const rerun = reduce(loading, { type: 'structure/reconcile' }, grownCtx).state;
    expect(rerun.dormant.has('kesa_gatame')).toBe(true); // the reply settles it
    const step = reduce(
      rerun,
      {
        type: 'layout/ready',
        intent: rerun.layoutIntent,
        result: layoutSkeleton(skeletonInput(grown)),
      },
      grownCtx,
    );
    expect(step.state.layoutStatus).toBe('ready');
    expect(step.state.layout.get('kesa_gatame')).toEqual({ x: 904, y: 312, source: 'user' });
    expect(step.state.dormant.size).toBe(0);
    expect(step.state.layout.size).toBe(grown.positionIds.length);
    const [persist] = persistOf(step);
    expect(persist?.push).toBe(false);
    expect(persist?.rows.map((r) => r.position_id)).toContain('kesa_gatame');
    expect(persist?.remove).toEqual([]);
    expect(persist?.prune).toEqual([]);
  });

  it('nothing absent and nothing dormant → reconcile keeps the same state', () => {
    const s = after(ready(), tap(HGB));
    expectSame(reduce(s, { type: 'structure/reconcile' }, ctx), s);
    const parked = ready(null, [...ROWS, EARLY]);
    expectSame(reduce(parked, { type: 'structure/reconcile' }, ctx), parked);
  });
});

// ─── structure/reconcile ─────────────────────────────────────────────────────

describe('structure/reconcile', () => {
  it('nothing changed → same reference', () => {
    const s = after(ready(), tap(ENTRY));
    expectSame(reduce(s, { type: 'structure/reconcile' }, ctx), s);
  });

  // de_la_riva is DELETED (a tombstone), so its layout row goes too (D2).
  const changed = seedView((s) => ({
    ...s,
    positions: [
      ...s.positions.map((p) => (p.id === 'de_la_riva' ? { ...p, deleted_at: NOW } : p)),
      position('new_pos', 'New', 50),
    ],
    techniques: [
      ...s.techniques.filter((t) => t.position_id !== 'de_la_riva'),
      technique('new_t', 'new_pos', 'New T', 1),
    ],
  }));

  it('prunes expansion / selection / sheet / focus / menu, places and drops rows', () => {
    expect(changed.positionIds).not.toContain('de_la_riva');
    expect(changed.positionIds).toContain('new_pos');
    const dlr = after(ready(), tap(HGB), tap('de_la_riva'), {
      type: 'sheet/openPosition',
      id: 'de_la_riva',
    });
    const s: GraphUi = {
      ...dlr,
      focus: { id: 'de_la_riva', degree: 1 },
      menu: { id: 'de_la_riva' },
    };
    expect(s.expanded.has('de_la_riva')).toBe(true);
    const step = reduce(s, { type: 'structure/reconcile' }, { view: changed, nowMs: NOW_MS });
    const n = step.state;
    expect(n.expanded.has('de_la_riva')).toBe(false);
    expect(n.mounted.has('de_la_riva')).toBe(false);
    expect(n.expanded.has(HGB)).toBe(true);
    expect(n.selected).toBeNull();
    expect(n.sheet).toBeNull();
    expect(n.focus).toBeNull();
    expect(n.menu).toBeNull();
    expect(n.history).not.toContain('de_la_riva');
    expect(n.layout.has('de_la_riva')).toBe(false);
    expect(n.layout.get('new_pos')?.source).toBe('auto');
    expect(step.effects).toEqual([
      {
        kind: 'persistLayout',
        rows: [{ position_id: 'new_pos', ...n.layout.get('new_pos'), updated_at: NOW }],
        remove: ['de_la_riva'],
        prune: [],
        push: false,
      },
      { kind: 'url', push: false },
    ]);
  });

  it('ends a playing chain (Phase 2: the tour ends with it by the exit rule, no log) with the Phase 1 toast', () => {
    const s: GraphUi = {
      ...after(ready(), { type: 'chain/toggle' }, tap(HGB), tap(MOUNT)),
      selected: 'de_la_riva', // looked up during the tour, and gone with the sync
    };
    expect(s.chain.mode).toBe('playing');
    expect(s.tour).not.toBeNull();
    const step = reduce(s, { type: 'structure/reconcile' }, { view: changed, nowMs: NOW_MS });
    expect(step.state.chain).toBe(CHAIN_IDLE);
    expect(step.state.tour).toBeNull();
    expect(step.state.selected).toBeNull();
    expect(fx(step, 'recordRehearsal')).toEqual([]);
    // Nothing revealed: the toast is the notice; the route resets and the dim fades (B2).
    expect(kinds(step)).toEqual(['persistLayout', 'url', 'toast', 'fade', 'drawPath']);
    expect(fx(step, 'toast')).toEqual([{ kind: 'toast', message: 'The map changed: chain ended' }]);
    expect(fx(step, 'drawPath')).toEqual([
      { kind: 'drawPath', edgeIds: chainHighlight(HGB, s.chain.steps).edgeIds, mode: 'reset' },
    ]);
  });

  it('while the first skeleton is in flight it re-runs the worker with a fresh layoutIntent', () => {
    const loading = ready(null, []);
    const step = reduce(loading, { type: 'structure/reconcile' }, ctx);
    expect(step.state.layoutIntent).toBe(loading.layoutIntent + 1);
    expect(step.effects).toEqual([
      { kind: 'runSkeleton', intent: loading.layoutIntent + 1, input: skeletonInput(view) },
    ]);
    // The old reply is now stale.
    expectSame(
      reduce(
        step.state,
        { type: 'layout/ready', intent: loading.layoutIntent, result: RESULT },
        ctx,
      ),
      step.state,
    );
  });
});

// ─── bulk expand / collapse, viewport, tier, camera/request ──────────────────

describe('expandAll / collapseAll', () => {
  it('open every position as one bulk batch, then close them all', () => {
    const s = after(ready(), { type: 'node/longPress', id: HGB });
    const all = reduce(s, { type: 'expandAll' }, ctx);
    expect(all.state.menu).toBeNull();
    expect(all.state.expanded.size).toBe(view.positionIds.length);
    expect(fx(all, 'cluster').every((c) => c.dir === 'in' && c.bulk)).toBe(true);
    expectSame(reduce(all.state, { type: 'expandAll' }, ctx), all.state);
    const none = reduce(all.state, { type: 'collapseAll' }, ctx);
    expect(none.state.expanded.size).toBe(0);
    expect(none.state.mounted.size).toBe(view.positionIds.length);
    expect(fx(none, 'cluster').every((c) => c.dir === 'out' && c.bulk)).toBe(true);
    expectSame(reduce(none.state, { type: 'collapseAll' }, ctx), none.state);
  });
});

describe('viewport/set, tier/set, camera/request, quickNav/set, focus/clear', () => {
  it('viewport/set resets the detent and re-reveals the selection', () => {
    const s = after(ready(), tap(ENTRY), { type: 'sheet/detent', detent: 'full' });
    const step = reduce(s, { type: 'viewport/set', isDesktop: true }, ctx);
    expect(step.state.isDesktop).toBe(true);
    expect(step.state.sheet?.detent).toBe('half');
    expect(step.effects).toEqual([
      { kind: 'camera', intent: s.intent + 1, goal: { kind: 'reveal', id: ENTRY, rect: 'node' } },
    ]);
    expectSame(reduce(step.state, { type: 'viewport/set', isDesktop: true }, ctx), step.state);
    const bare = reduce(ready(), { type: 'viewport/set', isDesktop: true }, ctx);
    expect(bare.effects).toEqual([]);
    expect(bare.state.intent).toBe(1);
  });

  it('tier/set', () => {
    const s = ready();
    expect(reduce(s, { type: 'tier/set', tier: 'map' }, ctx).state.tier).toBe('map');
    expectSame(reduce(s, { type: 'tier/set', tier: 'region' }, ctx), s);
  });

  it('camera/request bumps and forwards the goal', () => {
    const s = ready();
    const step = reduce(s, { type: 'camera/request', goal: { kind: 'zoomBy', factor: 1.2 } }, ctx);
    expect(step.effects).toEqual([
      { kind: 'camera', intent: s.intent + 1, goal: { kind: 'zoomBy', factor: 1.2 } },
    ]);
  });

  it('quickNav/set closes the menu; focus/clear', () => {
    const s = after(ready(), { type: 'node/longPress', id: HGB });
    const open = reduce(s, { type: 'quickNav/set', open: true }, ctx);
    expect(open.state).toEqual({ ...s, quickNav: true, menu: null });
    expectSame(reduce(open.state, { type: 'quickNav/set', open: true }, ctx), open.state);
    const focused: GraphUi = { ...s, focus: { id: HGB, degree: 2 } };
    expect(reduce(focused, { type: 'focus/clear' }, ctx).state.focus).toBeNull();
    expectSame(reduce(s, { type: 'focus/clear' }, ctx), s);
  });
});

// ─── intent discipline ───────────────────────────────────────────────────────

describe('intent', () => {
  const base = after(ready(), tap(HGB));
  it.each<[string, GraphAction]>([
    ['filters/search', { type: 'filters/search', value: 'k' }],
    ['filters/found', { type: 'filters/found', ids: new Set(['kimura']) }],
    ['tier/set', { type: 'tier/set', tier: 'map' }],
    ['menu via longPress', { type: 'node/longPress', id: SLX }],
    ['quickNav/set', { type: 'quickNav/set', open: true }],
    ['arrange/set off', { type: 'arrange/set', on: false }],
    ['expandAll', { type: 'expandAll' }],
    ['expansion/close', { type: 'expansion/close', id: HGB }],
  ])('%s does not bump', (_name, a) => {
    expect(reduce(base, a, ctx).state.intent).toBe(base.intent);
  });

  it.each<[string, GraphAction]>([
    ['node/tap (select)', tap(SLX)],
    ['node/tap (collapse)', tap(HGB)],
    ['node/doubleTap', { type: 'node/doubleTap', id: SLX }],
    ['pane/doubleTap', { type: 'pane/doubleTap' }],
    ['selection/clear', { type: 'selection/clear' }],
    ['camera/request', { type: 'camera/request', goal: { kind: 'home' } }],
    ['arrange/auto', { type: 'arrange/auto' }],
    ['arrange/set on (the whole map)', { type: 'arrange/set', on: true }],
    ['filters/type (frames what it lights)', { type: 'filters/type', value: 'sweep' }],
    ['position/close', { type: 'position/close', id: HGB }],
    ['sheet/openPosition', { type: 'sheet/openPosition', id: SLX }],
  ])('%s bumps by exactly one', (_name, a) => {
    expect(reduce(base, a, ctx).state.intent).toBe(base.intent + 1);
  });
});

// ─── the whole map, a position put away, the map sliding (SPEC §7) ───────────

describe('overview', () => {
  it('closes what is open, lets go of what is in hand and frames the whole map; a filter stays', () => {
    const s = after(
      ready(),
      { type: 'filters/type', value: 'sweep' },
      tap(ENTRY),
      { type: 'focus/set', id: HGB },
      { type: 'quickNav/set', open: true },
    );
    const step = reduce(s, { type: 'overview' }, ctx);
    expect(step.state).toMatchObject({ selected: null, sheet: null, focus: null, quickNav: false });
    expect(step.state.expanded.size).toBe(0);
    expect(step.state.filters.type).toBe('sweep');
    expect(fx(step, 'haptic')).toEqual([{ kind: 'haptic', pattern: 'tick' }]);
    expect(fx(step, 'camera')).toEqual([
      { kind: 'camera', intent: step.state.intent, goal: { kind: 'overview' } },
    ]);
  });

  it.each<[string, () => GraphUi]>([
    ['a rehearsal runs', () => after(ready(), { type: 'chain/toggle' }, tap(HGB), tap(MOUNT))],
    ['a quiz runs', () => after(ready(), { type: 'quiz/start' })],
    [
      'positions are being arranged',
      () => after(ready(), tap(HGB), { type: 'arrange/set', on: true }),
    ],
    [
      'a recall card is open',
      () =>
        after(ready(), { type: 'recall/toggle' }, tap(HGB), { type: 'recall/prompt', id: ENTRY }),
    ],
    [
      'the end of a path is being picked',
      () => after(ready(), { type: 'focus/set', id: HGB }, { type: 'focus/pathTo', on: true }),
    ],
  ])('moves the camera alone while %s', (_name, make) => {
    const s = make();
    const step = reduce(s, { type: 'overview' }, ctx);
    expect(step.state).toEqual({ ...s, intent: s.intent + 1 });
    expect(step.effects).toEqual([
      { kind: 'haptic', pattern: 'tick' },
      { kind: 'camera', intent: s.intent + 1, goal: { kind: 'overview' } },
    ]);
  });
});

describe('position/close', () => {
  it('closes the strip with everything of it that was in hand, a focus on it too', () => {
    const s = after(ready(), tap(ENTRY), { type: 'focus/set', id: HGB });
    const step = reduce(s, { type: 'position/close', id: HGB }, ctx);
    expect(step.state).toMatchObject({ selected: null, sheet: null, focus: null });
    expect(step.state.expanded.has(HGB)).toBe(false);
    expect(fx(step, 'url')).toEqual([{ kind: 'url', push: false }]);
  });

  it('leaves alone what belongs to another position; a technique is not one to close', () => {
    const s = after(ready(), tap(SLX), tap(ENTRY));
    const step = reduce(s, { type: 'position/close', id: SLX }, ctx);
    expect(step.state.selected).toBe(ENTRY);
    expect(step.state.sheet?.id).toBe(ENTRY);
    expect([...step.state.expanded]).toEqual([HGB]);
    expectSame(reduce(s, { type: 'position/close', id: ENTRY }, ctx), s);
  });
});

describe('the map slides from what was drawn to what is drawn', () => {
  const drawn = (s: GraphUi): ReadonlyMap<string, XY> => drawnOf(view, s).at;

  it('opening a strip moves the stations under it, each from where it stood', () => {
    const s = ready();
    const step = reduce(s, tap(HGB), ctx);
    const [run] = fx(step, 'moveNodes');
    const moved = run?.moves ?? [];
    expect(moved.length).toBeGreaterThan(0);
    for (const { id, from, to } of moved) {
      expect(from, id).toEqual(drawn(s).get(id));
      expect(to, id).toEqual(drawn(step.state).get(id));
      expect(to.x, id).toBe(from.x);
      expect(to.y, id).toBeGreaterThan(from.y);
    }
    // The lines follow the same run (lines/LinesLayer.tsx).
    expect(run?.folds).toEqual({ from: [], to: drawnOf(view, step.state).folds });
    // The saved map is untouched: a strip is not an arrangement.
    expect(step.state.layout).toBe(s.layout);
  });

  it('a peeled layer slides the map once, not once per reduction it goes through', () => {
    const s = after(ready(), tap(HGB), { type: 'pane/tap' });
    expect(peel(s)).toEqual({ type: 'expansion/close', id: HGB });
    expect(fx(reduce(s, { type: 'peel' }, ctx), 'moveNodes')).toHaveLength(1);
  });

  it('nothing slides before the first layout, nor under a finger that drags', () => {
    expect(fx(reduce(ready(null, []), tap(HGB), ctx), 'moveNodes')).toEqual([]);
    const dragging = after(
      ready(),
      { type: 'arrange/set', on: true },
      { type: 'layout/drag', id: HGB, x: 500, y: 500 },
    );
    expect(fx(reduce(dragging, { type: 'expandAll' }, ctx), 'moveNodes')).toEqual([]);
  });
});

describe('stretch: a phone held upright draws the map taller, the saved map stays', () => {
  const readyAt = (aspect: number, isDesktop = false): GraphUi =>
    reduce(INITIAL, { type: 'ready', rows: ROWS, link: null, isDesktop, aspect }, ctx).state;

  it('follows the shape of the free room: never flatter than saved, a desktop draws it as saved', () => {
    const tall = readyAt(2);
    expect(tall.stretch).toBeGreaterThan(1);
    expect(tall.stretch).toBe(stretchFor(tall.layout, 2));
    expect(tall.layout.get(HGB)).toEqual(ready().layout.get(HGB));
    expect(readyAt(0.4).stretch).toBe(1);
    expect(readyAt(0).stretch).toBe(1);
    expect(readyAt(2, true).stretch).toBe(1);
  });

  it('turning the phone restretches it with no camera of its own; the same shape is a no-op', () => {
    const tall = readyAt(2);
    const turned = reduce(tall, { type: 'viewport/set', isDesktop: false, aspect: 0.4 }, ctx);
    expect(turned.state.stretch).toBe(1);
    expect(fx(turned, 'camera')).toEqual([]);
    expect(fx(turned, 'moveNodes')).toHaveLength(1);
    expectSame(
      reduce(turned.state, { type: 'viewport/set', isDesktop: false, aspect: 0.4 }, ctx),
      turned.state,
    );
  });

  it('a drop never restretches the map: it must not move under the finger', () => {
    const s = after(readyAt(2), { type: 'arrange/set', on: true });
    const moved = after(s, { type: 'arrange/moved', id: HGB, x: 100, y: 4000 });
    expect(moved.stretch).toBe(s.stretch);
    // It is drawn where it was dropped, to the lattice, and saved unstretched.
    expect(drawn(moved).get(HGB)).toEqual({ x: onGrid(100), y: onGrid(4000) });
    expect(moved.layout.get(HGB)?.y).toBeCloseTo(onGrid(4000) / s.stretch, -1);
  });
  const drawn = (s: GraphUi): ReadonlyMap<string, XY> => drawnOf(view, s).at;

  /** A saved map with one station put far below: a much taller map than the skeleton. */
  const farRows = (): LayoutRow[] =>
    ROWS.map((row) =>
      row.position_id === HGB ? { ...row, y: row.y + 1200, source: 'user' } : row,
    );
  /** What a reload of `s`'s saved layout would draw. */
  const reloaded = (s: GraphUi, aspect: number): number =>
    reduce(
      INITIAL,
      {
        type: 'ready',
        rows: [...s.layout].map(([id, p]) => ({
          position_id: id,
          x: p.x,
          y: p.y,
          source: p.source,
          updated_at: T0,
        })),
        link: null,
        isDesktop: false,
        aspect,
      },
      ctx,
    ).state.stretch;

  it('Auto-arrange restretches with the layout it brings: a reload draws it the same (review 2026-12-17, A6)', () => {
    let s = reduce(
      INITIAL,
      { type: 'ready', rows: farRows(), link: null, isDesktop: false, aspect: 1.73 },
      ctx,
    ).state;
    const before = s.stretch;
    s = after(s, { type: 'arrange/auto' });
    s = after(s, { type: 'layout/ready', intent: s.layoutIntent, result: RESULT });
    s = after(s, { type: 'arrange/stage', intent: s.intent, stage: 'move' });
    expect(s.stretch).toBe(stretchFor(s.layout, 1.73));
    expect(s.stretch).not.toBe(before);
    expect(s.stretch).toBe(reloaded(s, 1.73));
  });

  it("Arrange ends: the drops' stretch gives way to the one a reload works out (review 2026-12-17)", () => {
    const s = after(readyAt(2), { type: 'arrange/set', on: true });
    const moved = after(s, { type: 'arrange/moved', id: HGB, x: 100, y: 4000 });
    expect(moved.stretch).toBe(s.stretch);
    const done = reduce(moved, { type: 'arrange/set', on: false }, ctx);
    expect(done.state.arrange).toBe(false);
    expect(done.state.stretch).toBe(reloaded(done.state, 2));
    expect(done.state.stretch).not.toBe(s.stretch);
    // Every station moved: the whole map is shown again.
    expect(fx(done, 'camera')).toHaveLength(1);
    // Nothing dropped that changes the map's shape: nothing moves.
    const still = reduce(s, { type: 'arrange/set', on: false }, ctx);
    expect(still.state.stretch).toBe(s.stretch);
    expect(still.effects).toEqual([]);
    // A chain started from Arrange ends it the same way.
    const chained = after(moved, { type: 'chain/toggle' });
    expect(chained.arrange).toBe(false);
    expect(chained.stretch).toBe(reloaded(chained, 2));
  });

  it('a position placed by a sync restretches the map too (review 2026-12-17, A6)', () => {
    const s = reduce(
      INITIAL,
      { type: 'ready', rows: farRows(), link: null, isDesktop: false, aspect: 2 },
      ctx,
    ).state;
    // A sync brings a new position: it is placed, and the map's shape is new.
    const withNew = seedView((seed) => ({
      ...seed,
      positions: [...seed.positions, position('new_pos', 'New', 50)],
      techniques: [...seed.techniques, technique('new_t', 'new_pos', 'New T', 1)],
    }));
    const next = reduce(s, { type: 'structure/reconcile' }, { view: withNew, nowMs: NOW_MS }).state;
    expect(next.layout.has('new_pos')).toBe(true);
    expect(next.stretch).toBe(stretchFor(next.layout, 2));
  });
});

// ─── every no-op branch returns s ────────────────────────────────────────────

describe('no-op branches return the same state reference', () => {
  const s = after(ready(), tap(HGB));
  const table: [string, GraphUi, GraphAction][] = [
    ['ready twice', s, readyAction()],
    ['layout/drag on the phone', s, { type: 'layout/drag', id: HGB, x: 0, y: 0 }],
    ['arrange/moved on the phone', s, { type: 'arrange/moved', id: HGB, x: 0, y: 0 }],
    ['arrange/set unchanged', s, { type: 'arrange/set', on: false }],
    ['arrange/stage with no run', s, { type: 'arrange/stage', intent: s.intent, stage: 'move' }],
    ['node/tap unknown', s, tap('nope')],
    ['node/doubleTap unknown', s, { type: 'node/doubleTap', id: 'nope' }],
    [
      'node/longPress technique in arrange mode',
      after(s, { type: 'arrange/set', on: true }),
      { type: 'node/longPress', id: ENTRY },
    ],
    ['pane/tap with only expansion', after(s, { type: 'pane/tap' }), { type: 'pane/tap' }],
    ['menu/pick without menu', s, { type: 'menu/pick', item: 'arrange' }],
    ['menu/dismiss without menu', s, { type: 'menu/dismiss' }],
    ['sheet/close without sheet', s, { type: 'sheet/close' }],
    ['sheet/detent without sheet', s, { type: 'sheet/detent', detent: 'full' }],
    ['sheet/openPosition on a technique', s, { type: 'sheet/openPosition', id: ENTRY }],
    ['navigate unknown', s, { type: 'navigate', id: 'nope' }],
    ['deeplink already reflected', s, { type: 'deeplink', link: link({ hashId: HGB }) }],
    ['popstate matching', s, { type: 'popstate', link: link({ hashId: HGB }) }],
    ['filters/search same', s, { type: 'filters/search', value: '' }],
    ['filters/found with no words', s, { type: 'filters/found', ids: new Set(['kimura']) }],
    ['filters/show with no filter', s, { type: 'filters/show' }],
    ['position/close unknown', s, { type: 'position/close', id: 'nope' }],
    ['filters/concept same', s, { type: 'filters/concept', ids: [] }],
    ['filters/type same', s, { type: 'filters/type', value: null }],
    ['quickNav/set same', s, { type: 'quickNav/set', open: false }],
    ['chain/step not playing', s, { type: 'chain/step', delta: 1 }],
    ['collapseAll with nothing open', ready(), { type: 'collapseAll' }],
    ['cluster/settled value 1', s, { type: 'cluster/settled', id: HGB, value: 1 }],
    ['camera/settled', s, { type: 'camera/settled', intent: s.intent }],
    ['tier/set same', s, { type: 'tier/set', tier: 'region' }],
    ['viewport/set same', s, { type: 'viewport/set', isDesktop: false }],
    ['structure/reconcile unchanged', s, { type: 'structure/reconcile' }],
    ['peel with nothing', ready(), { type: 'peel' }],
    ['focus/clear without focus', s, { type: 'focus/clear' }],
    ['selection/clear without selection', ready(), { type: 'selection/clear' }],
    ['expansion/close not expanded', s, { type: 'expansion/close', id: SLX }],
  ];
  it.each(table)('%s', (_name, state, a) => {
    expectSame(reduce(state, a, ctx), state);
  });
});

// ═══ Phase 2 (spec §2, §7.2) ═════════════════════════════════════════════════

const PICKED_TOUR = (): GraphUi => after(ready(), { type: 'chain/toggle' }, tap(HGB), tap(MOUNT));

describe('peelLayers / PEEL_ORDER v2 (spec §2.4, DEC-1)', () => {
  it('PEEL_ORDER: transient cards, the sheet, the tour summary, focus, then the modes', () => {
    expect(PEEL_ORDER).toEqual([
      'menu',
      'quickNav',
      'recallCard',
      'pathPreview',
      'sheet',
      'tourSummary',
      'focus',
      'search',
      'selection',
      'expansion',
      'chain',
      'quiz',
      'recall',
      'lens',
      'arrange',
    ]);
  });

  it.each<[string, () => GraphUi, readonly Layer[]]>([
    ['idle', () => ready(), PEEL_ORDER],
    ['a tour', PICKED_TOUR, ['menu', 'quickNav', 'sheet', 'tourSummary', 'chain']],
    [
      'a quiz (a sheet looked up after a pick closes before the quiz ends)',
      () => after(ready(), { type: 'quiz/start' }),
      ['menu', 'quickNav', 'sheet', 'quiz'],
    ],
    [
      'recall + lens (no layer override)',
      () => after(ready(), { type: 'recall/toggle' }, { type: 'lens/toggle' }),
      PEEL_ORDER,
    ],
  ])('peelLayers(%s)', (_name, make, expected) => {
    expect(peelLayers(make())).toEqual(expected);
  });

  it('walks every non-exclusive layer one per call (recall card and preview before the sheet)', () => {
    const base = after(
      ready(),
      tap(HGB),
      tap(SLX),
      { type: 'focus/set', id: HGB },
      { type: 'preview/set', id: MOUNT },
      { type: 'recall/toggle' },
      { type: 'lens/toggle' },
      { type: 'arrange/set', on: false },
    );
    expect(base.pathPreview).not.toBeNull();
    let s: GraphUi = {
      ...base,
      menu: { id: HGB },
      quickNav: true,
      recall: { ...base.recall, pending: { id: ENTRY, phase: 'ask', confidence: null } },
      sheet: { kind: 'technique', id: UNDERHOOK, detent: 'half' },
      selected: UNDERHOOK,
      expanded: new Set([HGB, SLX]),
      mounted: new Set([HGB, SLX, MOUNT]),
      chain: { ...CHAIN_IDLE, mode: 'pickStart' },
      arrange: true,
    };
    const walk: (GraphAction | null)[] = [];
    for (let i = 0; i < PEEL_ORDER.length + 4; i++) {
      const a = peel(s);
      walk.push(a);
      if (a === null) break;
      s = reduce(s, a, ctx).state;
    }
    expect(walk).toEqual([
      { type: 'menu/dismiss' },
      { type: 'quickNav/set', open: false },
      { type: 'recall/skip' },
      { type: 'preview/clear' },
      { type: 'sheet/close' },
      { type: 'focus/clear' },
      { type: 'selection/clear' },
      { type: 'expansion/close', id: SLX },
      { type: 'expansion/close', id: HGB },
      { type: 'chain/toggle' },
      { type: 'recall/toggle', on: false },
      { type: 'lens/toggle' },
      { type: 'arrange/set', on: false },
      null,
    ]);
    expect(s.recall).toBe(RECALL_IDLE);
    expect(s.lens).toBe(false);
  });

  it('a tour peels menu → quick-nav → sheet → summary → exit; a quiz peels to its exit', () => {
    const shown = after(PICKED_TOUR(), { type: 'tour/reveal' });
    const summary = after(shown, { type: 'tour/finish' });
    const s: GraphUi = { ...summary, menu: { id: HGB }, quickNav: true };
    const walk: (GraphAction | null)[] = [];
    let t = s;
    for (let i = 0; i < 4; i++) {
      const a = peel(t);
      walk.push(a);
      if (a === null) break;
      t = reduce(t, a, ctx).state;
    }
    expect(walk).toEqual([
      { type: 'menu/dismiss' },
      { type: 'quickNav/set', open: false },
      { type: 'tour/closeSummary' },
      // The tour is over: the full order applies again (the route stays open).
      { type: 'expansion/close', id: MOUNT },
    ]);
    expect(peel(shown)).toEqual({ type: 'tour/exit' });
    expect(peel(after(ready(), { type: 'quiz/start' }))).toEqual({ type: 'quiz/exit' });
  });

  it("the 'peel' action reduces through the slices (recall/skip reaches the recall slice)", () => {
    const s = after(ready(), { type: 'recall/toggle' }, { type: 'recall/prompt', id: ENTRY });
    const step = reduce(s, { type: 'peel' }, ctx);
    expect(step.state.recall.pending).toBeNull();
    expect(step.state.recall.revealed.has(ENTRY)).toBe(true);
  });

  it('pane/tap peels the recall card and the preview; it is inert during a tour or a quiz', () => {
    const card = after(ready(), { type: 'recall/toggle' }, { type: 'recall/prompt', id: ENTRY });
    expect(reduce(card, { type: 'pane/tap' }, ctx).state.recall.pending).toBeNull();
    const preview = after(
      ready(),
      { type: 'focus/set', id: HGB },
      { type: 'preview/set', id: MOUNT },
    );
    const cleared = reduce(preview, { type: 'pane/tap' }, ctx).state;
    expect(cleared.pathPreview).toBeNull();
    expect(cleared.focus).not.toBeNull();
    const tour = PICKED_TOUR();
    expectSame(reduce(tour, { type: 'pane/tap' }, ctx), tour);
    const quiz = after(ready(), { type: 'quiz/start' });
    expectSame(reduce(quiz, { type: 'pane/tap' }, ctx), quiz);
  });
});

// ─── composability matrix (spec §2.5, DEC-2) ─────────────────────────────────

describe('composability matrix (enterMode)', () => {
  type Col =
    | 'focus'
    | 'preview'
    | 'recall'
    | 'recallCard'
    | 'quiz'
    | 'tour'
    | 'lens'
    | 'sheet'
    | 'quickNav'
    | 'menu';
  const cols: Col[] = [
    'focus',
    'preview',
    'recall',
    'recallCard',
    'quiz',
    'tour',
    'lens',
    'sheet',
    'quickNav',
    'menu',
  ];
  // ✓ = survives entering the row's mode, ✗ = cleared (the spec's 2-D table).
  const MATRIX: Record<Mode, string> = {
    //        focus preview recall card quiz tour lens sheet qnav menu
    // Focus closes the quick-nav drawer (B1): its HUD and fit sit where the drawer is.
    focus: '✓     ✗       ✓      ✓    ✓    ✓    ✓    ✓     ✗    ✓',
    recall: '✓     ✓       ✓      ✓    ✗    ✓    ✓    ✓     ✓    ✓',
    quiz: '✗     ✗       ✗      ✗    ✓    ✗    ✓    ✗     ✗    ✗',
    tour: '✗     ✗       ✓      ✗    ✗    ✓    ✓    ✗     ✗    ✗',
    arrange: '✗     ✗       ✓      ✓    ✓    ✓    ✓    ✓     ✓    ✓',
  };
  const tour = PICKED_TOUR().tour as TourUi;
  const everything: GraphUi = {
    ...ready(),
    focus: { id: HGB, degree: 1 },
    pathPreview: { from: HGB, to: MOUNT, steps: [], reverse: false, adjacentEdge: null },
    recall: { ...RECALL_IDLE, on: true, pending: { id: ENTRY, phase: 'ask', confidence: null } },
    quiz: {
      questions: [],
      index: 0,
      picked: null,
      opened: null,
      results: [],
      startedAtMs: 0,
      done: false,
    },
    tour,
    chain: PICKED_TOUR().chain,
    lens: true,
    sheet: { kind: 'technique', id: ENTRY, detent: 'half' },
    quickNav: true,
    menu: { id: HGB },
  };
  const alive = (s: GraphUi, c: Col): boolean => {
    switch (c) {
      case 'focus':
        return s.focus !== null;
      case 'preview':
        return s.pathPreview !== null;
      case 'recall':
        return s.recall.on;
      case 'recallCard':
        return s.recall.pending !== null;
      case 'quiz':
        return s.quiz !== null;
      case 'tour':
        return s.tour !== null;
      case 'lens':
        return s.lens;
      case 'sheet':
        return s.sheet !== null;
      case 'quickNav':
        return s.quickNav;
      case 'menu':
        return s.menu !== null;
    }
  };

  it.each(Object.keys(MATRIX) as Mode[])('entering %s', (mode) => {
    const expected = MATRIX[mode].split(/\s+/).map((c) => c === '✓');
    const entered = enterMode(everything, mode);
    expect(cols.map((c) => alive(entered, c))).toEqual(expected);
    // A quiz also drops the tour's chain.
    if (mode === 'quiz') expect(entered.chain).toBe(CHAIN_IDLE);
  });

  it('nothing to clear → the same reference', () => {
    const s = ready();
    for (const mode of Object.keys(MATRIX) as Mode[]) expect(enterMode(s, mode)).toBe(s);
  });

  it('tour drops an ASKING card’s masked selection with the card; any other selection stays', () => {
    const asking: GraphUi = {
      ...ready(),
      selected: ENTRY,
      recall: { ...RECALL_IDLE, on: true, pending: { id: ENTRY, phase: 'ask', confidence: null } },
    };
    expect(enterMode(asking, 'tour').selected).toBeNull();
    const shown: GraphUi = {
      ...asking,
      recall: {
        ...asking.recall,
        revealed: new Set([ENTRY]),
        pending: { id: ENTRY, phase: 'shown', confidence: null },
      },
    };
    expect(enterMode(shown, 'tour').selected).toBe(ENTRY);
    expect(enterMode({ ...asking, selected: HGB }, 'tour').selected).toBe(HGB);
  });

  it.each<[string, () => GraphUi, GraphAction, (n: Step) => void]>([
    [
      'focus/set during a tour is blocked with a toast',
      PICKED_TOUR,
      { type: 'focus/set', id: HGB },
      (n) => expect(n.effects).toEqual([{ kind: 'toast', message: 'Finish the rehearsal first' }]),
    ],
    [
      'focus/set during a quiz is blocked with a toast',
      () => after(ready(), { type: 'quiz/start' }),
      { type: 'focus/set', id: HGB },
      (n) => expect(n.effects).toEqual([{ kind: 'toast', message: 'Finish the quiz first' }]),
    ],
    [
      'recall/toggle during a quiz does nothing',
      () => after(ready(), { type: 'quiz/start' }),
      { type: 'recall/toggle' },
      (n) => expect(n.state.recall.on).toBe(false),
    ],
    [
      'quiz/start ends a tour and recall',
      () =>
        after(ready(), { type: 'recall/toggle' }, { type: 'chain/toggle' }, tap(HGB), tap(MOUNT)),
      { type: 'quiz/start' },
      (n) => {
        expect(n.state.tour).toBeNull();
        expect(n.state.chain).toBe(CHAIN_IDLE);
        expect(n.state.recall).toBe(RECALL_IDLE);
      },
    ],
    [
      'tour/start ends a quiz; recall mode stays on',
      () =>
        after(ready(), { type: 'quiz/start' }, { type: 'quiz/exit' }, { type: 'recall/toggle' }),
      { type: 'tour/start', startId: HGB, targetId: MOUNT, origin: 'drill' },
      (n) => {
        expect(n.state.tour).not.toBeNull();
        expect(n.state.recall.on).toBe(true);
      },
    ],
    [
      'tour/start clears focus and the preview',
      () => after(ready(), { type: 'focus/set', id: HGB }, { type: 'preview/set', id: MOUNT }),
      { type: 'tour/start', startId: HGB, targetId: MOUNT, origin: 'pick' },
      (n) => {
        expect(n.state.focus).toBeNull();
        expect(n.state.pathPreview).toBeNull();
      },
    ],
    [
      'the lens survives every mode entry',
      () => after(ready(), { type: 'lens/toggle' }, { type: 'recall/toggle' }),
      { type: 'quiz/start' },
      (n) => expect(n.state.lens).toBe(true),
    ],
  ])('%s', (_name, make, a, check) => {
    check(reduce(make(), a, ctx));
  });
});

// ─── slice order (spec §2.5) ─────────────────────────────────────────────────

describe('slice order', () => {
  it('activeSlices() = tour, quiz, recall, focus, nav, lens, bloom (the harness registered the lazy five)', () => {
    expect(activeSlices()).toEqual([
      reduceTour,
      reduceQuiz,
      reduceRecall,
      reduceFocus,
      reduceNav,
      reduceLens,
      reduceBloom,
    ]);
  });

  it('a tour owns node/tap before recall: a hidden alternative branches, it is not prompted', () => {
    const s = after(
      ready(),
      { type: 'recall/toggle' },
      { type: 'chain/toggle' },
      tap(HGB),
      tap(MOUNT),
    );
    // entry_to_slx is an alternative of step 0 (HGB) and hidden by recall.
    const step = reduce(s, tap(ENTRY), ctx);
    expect(step.state.recall.pending).toBeNull();
    expect(step.state.chain.steps[0]?.tech).toBe(ENTRY);
    expect(fx(step, 'toast')).toEqual([{ kind: 'toast', message: 'Branched: Entry to SLX' }]);
  });

  it('recall owns node/tap before focus: a hidden technique outside the focus set is prompted, focus stays', () => {
    const s = after(ready(), { type: 'focus/set', id: MOUNT }, { type: 'recall/toggle' });
    const step = reduce(s, tap(ENTRY), ctx);
    expect(step.state.recall.pending).toEqual({ id: ENTRY, phase: 'ask', confidence: null });
    expect(step.state.focus?.id).toBe(MOUNT);
  });

  it('focus owns node/tap before the core: outside the set it re-centres, then the Phase 1 tap runs', () => {
    const s = after(ready(), { type: 'focus/set', id: MOUNT });
    const step = reduce(s, tap(ENTRY), ctx);
    expect(step.state.focus).toEqual({ id: ENTRY, degree: 1 });
    expect(step.state.selected).toBe(ENTRY);
    expect(step.state.sheet?.id).toBe(ENTRY);
  });

  it('reduceCore alone treats every slice action as a no-op', () => {
    const s = ready();
    for (const a of [
      { type: 'focus/set', id: HGB },
      { type: 'recall/toggle' },
      { type: 'quiz/start' },
      { type: 'tour/start', startId: HGB, targetId: MOUNT, origin: 'pick' },
      { type: 'lens/toggle' },
      { type: 'quickNav/tab', tab: 'tonight' },
    ] satisfies GraphAction[]) {
      expectSame(reduceCore(s, a, ctx), s);
    }
  });
});

// ─── portal, wedge (spec §2.6 Nav, §4.1) ─────────────────────────────────────

describe('portal/go (Bring & Go)', () => {
  it('selects the target, opens it, keeps the source expanded, reveals its strip', () => {
    const s = after(ready(), tap(HGB));
    expect(s.expanded.has(HGB)).toBe(true);
    const step = reduce(s, { type: 'portal/go', id: SCT }, ctx);
    expect(step.state.selected).toBe(SCT);
    expect(step.state.expanded.has(HGB)).toBe(true);
    expect(step.state.expanded.has(SCT)).toBe(true);
    expect(step.state.intent).toBe(s.intent + 1);
    expect(kinds(step)).toEqual(['cluster', 'url', 'haptic', 'rememberHome', 'camera']);
    expect(fx(step, 'camera')).toEqual([
      { kind: 'camera', intent: s.intent + 1, goal: { kind: 'reveal', id: SCT, rect: 'cluster' } },
    ]);
  });

  it('asks nothing of the source: the chips are a card’s, whatever is open', () => {
    expect(after(ready(), { type: 'portal/go', id: SCT }).selected).toBe(SCT);
    const closed = after(ready(), { type: 'sheet/openPosition', id: HGB });
    expect(closed.expanded.has(HGB)).toBe(false);
    expect(after(closed, { type: 'portal/go', id: SCT })).toMatchObject({
      selected: SCT,
      sheet: null,
    });
  });

  it.each<[string, () => GraphUi, string]>([
    ['during a tour', PICKED_TOUR, SCT],
    ['during a quiz', () => after(ready(), tap(HGB), { type: 'quiz/start' }), SCT],
    ['in arrange mode', () => after(ready(), tap(HGB), { type: 'arrange/set', on: true }), SCT],
    ['a technique target', () => after(ready(), tap(HGB)), ENTRY],
  ])('same reference: %s', (_name, make, id) => {
    const s = make();
    expectSame(reduce(s, { type: 'portal/go', id }, ctx), s);
  });
});

describe('wedge/go and focus/back glide at the current zoom', () => {
  it('wedge/go bumps and glides to the node; the selection does not change', () => {
    const s = after(ready(), tap(HGB));
    const step = reduce(s, { type: 'wedge/go', id: MOUNT }, ctx);
    expect(step.state.selected).toBe(HGB);
    expect(step.effects).toEqual([
      { kind: 'camera', intent: s.intent + 1, goal: { kind: 'glide', id: MOUNT, rect: 'node' } },
      { kind: 'haptic', pattern: 'tick' },
    ]);
    expectSame(reduce(s, { type: 'wedge/go', id: 'nope' }, ctx), s);
  });

  it('focus/back glides to the focus node', () => {
    const s = after(ready(), { type: 'focus/set', id: HGB });
    expect(reduce(s, { type: 'focus/back' }, ctx).effects).toEqual([
      { kind: 'camera', intent: s.intent + 1, goal: { kind: 'glide', id: HGB, rect: 'node' } },
    ]);
  });
});

// ─── quick-nav tab + ?nav=tonight (spec §2.6 Nav) ────────────────────────────

describe('quickNav/tab and ?nav=tonight', () => {
  const TONIGHT = link({ nav: 'tonight', hashId: ENTRY });

  it('deeplink { nav: tonight, hashId: entry_to_slx } lands on the node AND opens Tonight (core first)', () => {
    const step = reduce(ready(), { type: 'deeplink', link: TONIGHT }, ctx);
    const n = step.state;
    expect(
      n.quickNav === true && n.quickNavTab === 'tonight' && n.selected === 'entry_to_slx',
    ).toBe(true);
    // The technique's sheet it opened joins the entry: a rewrite (round 21).
    expect(fx(step, 'url')).toEqual([{ kind: 'url', push: false, rewrite: true }]);
  });

  it('popstate { nav: tonight, hashId: entry_to_slx } lands on the node AND opens Tonight (core first)', () => {
    const s = after(ready(), tap(HGB));
    const step = reduce(s, { type: 'popstate', link: TONIGHT }, ctx);
    const n = step.state;
    expect(
      n.quickNav === true && n.quickNavTab === 'tonight' && n.selected === 'entry_to_slx',
    ).toBe(true);
    expect(fx(step, 'url')).toEqual([{ kind: 'url', push: false, rewrite: true }]);
  });

  it('why the order matters: the Phase 1 landing (select) closes quick-nav', () => {
    const open: GraphUi = { ...ready(), quickNav: true, quickNavTab: 'tonight' };
    expect(reduceCore(open, { type: 'deeplink', link: TONIGHT }, ctx).state.quickNav).toBe(false);
  });

  it('a link parked before the layout still opens Tonight once it lands (ready / layout/ready)', () => {
    const early = reduce(INITIAL, { type: 'deeplink', link: TONIGHT }, ctx).state;
    expect(early.pendingDeepLink).toEqual(TONIGHT);
    expect(early.quickNav).toBe(true);
    const landed = reduce(early, readyAction(TONIGHT), ctx).state;
    expect(landed.selected).toBe(ENTRY);
    expect(landed.quickNav && landed.quickNavTab === 'tonight').toBe(true);
    // Without stored rows the link lands on layout/ready instead.
    const loading = reduce(early, readyAction(null, []), ctx).state;
    expect(loading.layoutStatus).toBe('loading');
    const laidOut = reduce(
      loading,
      { type: 'layout/ready', intent: loading.layoutIntent, result: RESULT },
      ctx,
    ).state;
    expect(laidOut.selected).toBe(ENTRY);
    expect(laidOut.quickNav && laidOut.quickNavTab === 'tonight').toBe(true);
  });

  it('a ?nav=tonight#<id> parked for its target lands on the reconcile that brings it, Tonight open', () => {
    // Today's drill card links `/graph?nav=tonight#<id>`; a technique created
    // on another device is unknown until the sync's live query re-emits.
    const withNew = seedView((s) => ({
      ...s,
      positions: [...s.positions, position('new_pos', 'New', 50)],
      techniques: [...s.techniques, technique('new_t', 'new_pos', 'New T', 1)],
    }));
    const next: Ctx = { view: withNew, nowMs: NOW_MS };
    const LATE = link({ nav: 'tonight', hashId: 'new_t' });
    const early = reduce(ready(), { type: 'deeplink', link: LATE }, ctx).state;
    expect(early.quickNav && early.quickNavTab === 'tonight').toBe(true);
    expect(early.selected).toBeNull();
    // The nav flag is parked WITH the target it waits for.
    expect(early.pendingDeepLink).toEqual(LATE);
    // Still unknown after a reconcile: nothing lands, nothing moves.
    expectSame(reduce(early, { type: 'structure/reconcile' }, ctx), early);

    // Core first (the landing's select() closes quick-nav), then the nav flags.
    const landed = reduce(early, { type: 'structure/reconcile' }, next);
    const n = landed.state;
    expect(n.quickNav === true && n.quickNavTab === 'tonight' && n.selected === 'new_t').toBe(true);
    expect(n.pendingDeepLink).toBeNull();
    // Why it needs the nav slice: the core alone lands it with the panel shut.
    expect(reduceCore(early, { type: 'structure/reconcile' }, next).state.quickNav).toBe(false);

    // A panel the learner closed meanwhile is theirs: the late landing
    // selects the node but does not re-open it.
    const closed = after(early, { type: 'quickNav/set', open: false });
    const quiet = reduce(closed, { type: 'structure/reconcile' }, next).state;
    expect(quiet.selected).toBe('new_t');
    expect(quiet.quickNav).toBe(false);
  });

  it('an auto-arrange’s layout/ready never re-opens a panel closed over a still-parked Tonight link', () => {
    const early = reduce(
      ready(),
      { type: 'deeplink', link: link({ nav: 'tonight', hashId: 'new_t' }) },
      ctx,
    ).state;
    const closed = after(early, { type: 'quickNav/set', open: false }, { type: 'arrange/auto' });
    expect(closed.arranging?.stage).toBe('collapse');
    const step = reduce(
      closed,
      { type: 'layout/ready', intent: closed.layoutIntent, result: RESULT },
      ctx,
    );
    expect(step.state.arranging?.result).toBe(RESULT);
    expect(step.state.quickNav).toBe(false);
    expect(step.state.pendingDeepLink?.hashId).toBe('new_t');
  });

  it('only a parked TARGET keeps the nav flag: a known target with an unknown concept parks none', () => {
    const step = reduce(
      ready(),
      { type: 'deeplink', link: link({ nav: 'tonight', hashId: ENTRY, conceptIds: ['not_yet'] }) },
      ctx,
    );
    expect(step.state.selected).toBe(ENTRY);
    expect(step.state.pendingDeepLink).toEqual(link({ conceptIds: ['not_yet'] }));
  });

  it('re-reading the same location with Tonight already open is a no-op (Activity show)', () => {
    const s = reduce(ready(), { type: 'deeplink', link: TONIGHT }, ctx).state;
    // The location as the landing rewrote it: the technique's sheet named too.
    const bar = link({ nav: 'tonight', hashId: ENTRY, sheet: { kind: 'technique', id: ENTRY } });
    expectSame(reduce(s, { type: 'deeplink', link: bar }, ctx), s);
  });

  it('a nav-only link opens Tonight and selects nothing', () => {
    const s = reduce(ready(), { type: 'deeplink', link: link({ nav: 'tonight' }) }, ctx).state;
    expect(s.quickNav && s.quickNavTab === 'tonight').toBe(true);
    expect(s.selected).toBeNull();
  });

  it('a link without nav leaves an open panel alone when it selects nothing new', () => {
    const open: GraphUi = { ...ready(), quickNav: true, quickNavTab: 'tonight' };
    expectSame(reduce(open, { type: 'deeplink', link: link({}) }, ctx), open);
  });

  // A quiz question holds a location's `?nav=tonight` (round 27): the drawer is
  // hidden while a quiz runs, so Tonight opened behind the question and the
  // first Escape only closed it.
  const TONIGHT_MOUNT = link({ nav: 'tonight', hashId: MOUNT });
  const WITH_NEW = seedView((s) => ({
    ...s,
    positions: [...s.positions, position('new_pos', 'New', 50)],
    techniques: [...s.techniques, technique('new_t', 'new_pos', 'New T', 1)],
  }));
  /**
   * A question asked after a Tonight link was read on the last pick: the
   * panel stays shut in every phase of the quiz (round 28, F2: held only
   * while a question was asked, it opened behind the quiz and `quiz/next`
   * left it open), and the link's position, not in the view or not laid out
   * yet, still waits.
   */
  const overCarried = (base: GraphUi, target: string): GraphUi => {
    const quiz = after(base, { type: 'quiz/start' });
    const answer = quiz.quiz?.questions[0]?.answer;
    if (answer === undefined) throw new Error('no question');
    const read = after(
      quiz,
      { type: 'quiz/pick', positionId: answer },
      { type: 'deeplink', link: link({ nav: 'tonight', hashId: target }) },
    );
    expect(read.quickNav).toBe(false);
    return after(read, { type: 'quiz/next' });
  };
  it.each<[string, () => [GraphUi, GraphAction, Ctx], string]>([
    [
      'a link',
      () => [
        after(ready(), { type: 'quiz/start' }),
        { type: 'deeplink', link: TONIGHT_MOUNT },
        ctx,
      ],
      MOUNT,
    ],
    [
      'a Back or Forward',
      () => [
        after(ready(), { type: 'quiz/start' }),
        { type: 'popstate', link: TONIGHT_MOUNT },
        ctx,
      ],
      MOUNT,
    ],
    [
      'ready, the quiz started before the data',
      () => [after(INITIAL, { type: 'quiz/start' }), readyAction(TONIGHT_MOUNT), ctx],
      MOUNT,
    ],
    [
      'the first layout, a Tonight link read after the last pick waiting for it',
      () => {
        const s = overCarried(after(INITIAL, readyAction(null, [])), MOUNT);
        return [s, { type: 'layout/ready', intent: s.layoutIntent, result: RESULT }, ctx];
      },
      MOUNT,
    ],
    [
      'a sync, a Tonight link read after the last pick waiting for it',
      () => [
        overCarried(ready(), 'new_pos'),
        { type: 'structure/reconcile' },
        { view: WITH_NEW, nowMs: NOW_MS },
      ],
      'new_pos',
    ],
  ])(
    'during a question, %s lands its position with Tonight shut, and Escape ends the quiz',
    (_name, make, target) => {
      const [s, a, c] = make();
      expect(s.quiz?.picked).toBeNull();
      const step = reduce(s, a, c);
      expect(step.state.quiz?.picked).toBeNull();
      expect(step.state.selected).toBe(target);
      expect(step.state.quickNav).toBe(false);
      expect(peel(step.state)).toEqual({ type: 'quiz/exit' });
    },
  );

  // Round 28, F2: the hold covers the whole quiz, a pick and the results too.
  const answered = (base: GraphUi): GraphUi => {
    const quiz = after(base, { type: 'quiz/start' });
    const answer = quiz.quiz?.questions[0]?.answer;
    if (answer === undefined) throw new Error('no question');
    return after(quiz, { type: 'quiz/pick', positionId: answer });
  };
  const results = (): GraphUi => {
    const quiz = after(ready(), { type: 'quiz/start' });
    return { ...quiz, quiz: quiz.quiz === null ? null : { ...quiz.quiz, done: true } };
  };
  it.each<[string, () => [GraphUi, GraphAction]]>([
    ['after a pick, a link', () => [answered(ready()), { type: 'deeplink', link: TONIGHT_MOUNT }]],
    [
      'after a pick, a Back or Forward',
      () => [answered(ready()), { type: 'popstate', link: TONIGHT_MOUNT }],
    ],
    [
      'after a pick, ready (the quiz began before the data)',
      () => [answered(INITIAL), readyAction(TONIGHT_MOUNT)],
    ],
    ['on the results, a link', () => [results(), { type: 'deeplink', link: TONIGHT_MOUNT }]],
  ])(
    '%s lands its position with Tonight shut, rewrites the bar, and Escape ends the quiz',
    (_name, make) => {
      const [s, a] = make();
      expect(s.quiz).not.toBeNull();
      const step = reduce(s, a, ctx);
      expect(step.state.selected).toBe(MOUNT);
      expect(step.state.quickNav).toBe(false);
      expect(fx(step, 'url')).toEqual([{ kind: 'url', push: false, rewrite: true }]);
      expect(peel(step.state)).toEqual({ type: 'quiz/exit' });
    },
  );

  it('during a question, a sync that lands nothing leaves a parked Tonight link whole, for its landing after the quiz (round 28)', () => {
    const s = overCarried(ready(), 'new_pos');
    const parked = link({ nav: 'tonight', hashId: 'new_pos' });
    expect(s.pendingDeepLink).toEqual(parked);
    // A position created elsewhere: the sync brings nothing the link names.
    const other = seedView((v) => ({
      ...v,
      positions: [...v.positions, position('other_pos', 'Other', 60)],
    }));
    const step = reduce(s, { type: 'structure/reconcile' }, { view: other, nowMs: NOW_MS });
    expect(step.state.pendingDeepLink).toEqual(parked);
    expect(step.state.quickNav).toBe(false);
  });

  it('during a question, ready reading a ?nav=tonight bar whose target is not synced: the bar is rewritten, the link waits with its nav (round 28)', () => {
    const s = after(INITIAL, { type: 'quiz/start' });
    const bar = link({ nav: 'tonight', hashId: 'new_pos' });
    const step = reduce(s, readyAction(bar), ctx);
    expect(step.state.quickNav).toBe(false);
    expect(step.state.pendingDeepLink).toEqual(bar);
    expect(fx(step, 'url')).toEqual([{ kind: 'url', push: false, rewrite: true }]);
  });

  it.each<[string, () => GraphUi, GraphAction]>([
    ['a long-press menu', () => ready(), { type: 'node/longPress', id: HGB }],
    [
      'a tour started from the Tonight tab',
      () => ready(),
      { type: 'tour/start', startId: HGB, targetId: MOUNT, origin: 'drill' },
    ],
    ['a quiz', () => ready(), { type: 'quiz/start' }],
    ['a chain pick', () => ready(), { type: 'chain/toggle' }],
  ])('%s closing Tonight drops ?nav=tonight from the URL (one replace)', (_name, make, a) => {
    const open: GraphUi = { ...make(), quickNav: true, quickNavTab: 'tonight' };
    const step = reduce(open, a, ctx);
    expect(step.state.quickNav).toBe(false);
    expect(fx(step, 'url')).toEqual([{ kind: 'url', push: false, rewrite: true }]);
  });

  it('a transition that leaves the Tonight panel as it was writes no extra url', () => {
    const due: GraphUi = { ...ready(), quickNav: true, quickNavTab: 'due' };
    expect(fx(reduce(due, { type: 'node/longPress', id: HGB }, ctx), 'url')).toEqual([]);
    const open: GraphUi = { ...ready(), quickNav: true, quickNavTab: 'tonight' };
    expect(fx(reduce(open, { type: 'lens/toggle' }, ctx), 'url')).toEqual([]);
    // A selection writes its own url effect: never a second one.
    expect(fx(reduce(open, { type: 'navigate', id: ENTRY }, ctx), 'url')).toHaveLength(1);
  });

  it('quickNav/tab switches the tab; the URL follows whether Tonight shows', () => {
    const s = ready();
    const tab = reduce(s, { type: 'quickNav/tab', tab: 'tonight' }, ctx);
    expect(tab.state.quickNavTab).toBe('tonight');
    expect(tab.effects).toEqual([]); // the panel is closed: nothing to write
    const shown = reduce(tab.state, { type: 'quickNav/set', open: true }, ctx);
    expect(shown.effects).toEqual([{ kind: 'url', push: false, rewrite: true }]);
    const away = reduce(shown.state, { type: 'quickNav/tab', tab: 'due' }, ctx);
    expect(away.effects).toEqual([{ kind: 'url', push: false, rewrite: true }]);
    const closed = reduce(
      after(shown.state, { type: 'quickNav/set', open: false }),
      { type: 'quickNav/set', open: false },
      ctx,
    );
    expectSame(closed, closed.state);
    expectSame(reduce(s, { type: 'quickNav/tab', tab: 'due' }, ctx), s);
  });
});

// ─── Phase 2 no-op table ─────────────────────────────────────────────────────

describe('Phase 2 no-op branches return the same state reference', () => {
  const s = after(ready(), tap(HGB));
  const table: [string, GraphUi, GraphAction][] = [
    ['focus/set unknown id', s, { type: 'focus/set', id: 'nope' }],
    ['focus/degree without focus', s, { type: 'focus/degree', degree: 2 }],
    ['focus/back without focus', s, { type: 'focus/back' }],
    ['focus/clear without focus', s, { type: 'focus/clear' }],
    ['preview/set without focus', s, { type: 'preview/set', id: MOUNT }],
    ['preview/clear without preview', s, { type: 'preview/clear' }],
    ['preview/play without preview', s, { type: 'preview/play' }],
    ['portal/go unknown', s, { type: 'portal/go', id: 'nope' }],
    ['trail/pick not in history', s, { type: 'trail/pick', id: MOUNT }],
    ['wedge/go unknown', s, { type: 'wedge/go', id: 'nope' }],
    ['recall/toggle off while off', s, { type: 'recall/toggle', on: false }],
    ['recall/prompt while off', s, { type: 'recall/prompt', id: ENTRY }],
    ['recall/confidence without card', s, { type: 'recall/confidence', value: 'sure' }],
    ['recall/reveal without card', s, { type: 'recall/reveal' }],
    ['recall/grade without card', s, { type: 'recall/grade', hit: true }],
    ['recall/skip without card', s, { type: 'recall/skip' }],
    [
      'review/recorded nobody waits for',
      s,
      {
        type: 'review/recorded',
        seq: 9,
        id: ENTRY,
        ok: true,
        quality: 4,
        advanced: true,
        nextReview: null,
      },
    ],
    [
      'reviews/recorded without a tour',
      s,
      {
        type: 'reviews/recorded',
        seq: 1,
        done: 1,
        total: 1,
        advanced: 1,
        failed: 0,
        refused: 0,
        lastId: ENTRY,
        lastOk: true,
      },
    ],
    ['quiz/pick without quiz', s, { type: 'quiz/pick', positionId: MOUNT }],
    ['quiz/next without quiz', s, { type: 'quiz/next' }],
    ['quiz/exit without quiz', s, { type: 'quiz/exit' }],
    [
      'quiz/start in arrange mode',
      after(s, { type: 'arrange/set', on: true }),
      { type: 'quiz/start' },
    ],
    [
      'tour/start in arrange mode',
      after(s, { type: 'arrange/set', on: true }),
      { type: 'tour/start', startId: HGB, targetId: MOUNT, origin: 'pick' },
    ],
    ['tour/reveal without tour', s, { type: 'tour/reveal' }],
    ['tour/next without tour', s, { type: 'tour/next' }],
    ['tour/prev without tour', s, { type: 'tour/prev' }],
    ['tour/branch without tour', s, { type: 'tour/branch', techId: ENTRY }],
    ['tour/pacing without tour', s, { type: 'tour/pacing', auto: true }],
    ['tour/loop without tour', s, { type: 'tour/loop', on: true }],
    ['tour/mark without tour', s, { type: 'tour/mark', hit: true }],
    ['tour/tick without tour', s, { type: 'tour/tick', intent: s.intent }],
    ['tour/pause without tour', s, { type: 'tour/pause', by: 'video' }],
    ['tour/resume without tour', s, { type: 'tour/resume', by: 'video' }],
    ['tour/finish without tour', s, { type: 'tour/finish' }],
    ['tour/exit without tour', s, { type: 'tour/exit' }],
    ['tour/gradeMarked without tour', s, { type: 'tour/gradeMarked' }],
    ['tour/closeSummary without summary', s, { type: 'tour/closeSummary' }],
    [
      'rehearsal/logLate under 1 s',
      s,
      { type: 'rehearsal/logLate', durationS: 0, techniqueId: null },
    ],
    [
      'rehearsal/logLate NaN',
      s,
      { type: 'rehearsal/logLate', durationS: Number.NaN, techniqueId: null },
    ],
    ['bloom/detected nothing', s, { type: 'bloom/detected', ids: [], silent: [] }],
    ['bloom/settled not blooming', s, { type: 'bloom/settled', id: ENTRY }],
    ['quickNav/tab same', s, { type: 'quickNav/tab', tab: 'due' }],
    ['chain/step without tour', s, { type: 'chain/step', delta: 1 }],
    ['menu/pick focus without menu', s, { type: 'menu/pick', item: 'focus' }],
  ];
  it.each(table)('%s', (_name, state, a) => {
    expectSame(reduce(state, a, ctx), state);
  });
});

// ─── P2-T8: concept overlay multi-select (spec §3.13, owner decision O2) ────

describe('filters/concept multi-select (P2-T8)', () => {
  // Disjoint on the seed: solid_frames {knee_shield_recovery, technical_stand_up},
  // economy_of_motion {ankle_pick} — their intersection is empty, their union 3.
  const SOLID = 'solid_frames';
  const ECON = 'economy_of_motion';
  const concepts = (s: GraphUi): readonly string[] => s.filters.conceptIds;
  const conceptRow = (id: string): ConceptRow => ({
    id,
    name: id,
    layer: 2,
    universal: 0,
    description: '',
    updated_at: T0,
    deleted_at: null,
  });
  const tag = (techniqueId: string, conceptId: string): TechniqueConceptRow => ({
    technique_id: techniqueId,
    concept_id: conceptId,
    updated_at: T0,
    deleted_at: null,
  });

  it('stores the ids sorted and de-duplicated; any order of the same set is the same reference', () => {
    const step = reduce(ready(), { type: 'filters/concept', ids: [SOLID, ECON, SOLID] }, ctx);
    expect(concepts(step.state)).toEqual([ECON, SOLID]);
    expect(fx(step, 'url')).toEqual([{ kind: 'url', push: false }]);
    expectSame(
      reduce(step.state, { type: 'filters/concept', ids: [ECON, SOLID] }, ctx),
      step.state,
    );
    expectSame(
      reduce(step.state, { type: 'filters/concept', ids: [SOLID, '', ECON] }, ctx),
      step.state,
    );
  });

  it('two concepts light their UNION (the complement dims), never their intersection', () => {
    const s = after(ready(), { type: 'filters/concept', ids: [SOLID, ECON] });
    expect([...(selectDimIds(s, view) ?? [])].sort()).toEqual([
      'ankle_pick',
      'knee_shield_recovery',
      'technical_stand_up',
    ]);
    // …and their parents open so every lit technique is on screen.
    for (const id of ['ankle_pick', 'knee_shield_recovery', 'technical_stand_up']) {
      const parent = view.nodes.get(id)?.parent;
      expect(parent !== null && parent !== undefined && s.expanded.has(parent)).toBe(true);
    }
  });

  it('a chip toggle adds / removes ONE id; [] clears', () => {
    const one = after(ready(), { type: 'filters/concept', ids: [SOLID] });
    const two = after(one, { type: 'filters/concept', ids: [...concepts(one), ECON] });
    expect(concepts(two)).toEqual([ECON, SOLID]);
    const back = after(two, { type: 'filters/concept', ids: [SOLID] });
    expect(concepts(back)).toEqual([SOLID]);
    const none = reduce(back, { type: 'filters/concept', ids: [] }, ctx);
    expect(concepts(none.state)).toEqual([]);
    expect(selectDimIds(none.state, view)).toBeNull();
    expect(fx(none, 'url')).toEqual([{ kind: 'url', push: false }]);
  });

  it('adding a concept never clears search / type, and search / type never clear the concepts', () => {
    const found = new Set(['kimura', 'knee_shield_recovery']);
    const base = after(
      ready(),
      { type: 'filters/search', value: 'k' },
      { type: 'filters/found', ids: found },
      { type: 'filters/type', value: 'sweep' },
    );
    const withConcept = after(base, { type: 'filters/concept', ids: [SOLID, ECON] });
    expect(withConcept.filters).toEqual({ search: 'k', conceptIds: [ECON, SOLID], type: 'sweep' });
    expect(withConcept.found).toBe(found);
    const typed = after(withConcept, { type: 'filters/type', value: null });
    expect(concepts(typed)).toEqual([ECON, SOLID]);
    const searched = after(typed, { type: 'filters/search', value: '' });
    expect(concepts(searched)).toEqual([ECON, SOLID]);
    expect(selectAppliedFilters(searched)).toEqual({
      conceptIds: [ECON, SOLID],
      type: null,
      found: null,
    });
  });

  it('a ?concept=a,b link applies the sorted set in one transition, without a url effect', () => {
    const step = reduce(INITIAL, readyAction(link({ conceptIds: [SOLID, ECON] })), ctx);
    expect(concepts(step.state)).toEqual([ECON, SOLID]);
    expect(step.state.pendingDeepLink).toBeNull();
    expect(kinds(step)).not.toContain('url');
    // The same set re-read on an Activity show (any order) changes nothing.
    expectSame(
      reduce(
        step.state,
        { type: 'deeplink', link: link({ conceptIds: [ECON, SOLID, ECON] }) },
        ctx,
      ),
      step.state,
    );
  });

  it('a link replaces the selection with its known ids and parks only the unknown ones', () => {
    const s = after(ready(), { type: 'filters/concept', ids: [SOLID] });
    const step = reduce(
      s,
      { type: 'deeplink', link: link({ conceptIds: [ECON, 'not_yet', ''] }) },
      ctx,
    );
    expect(concepts(step.state)).toEqual([ECON]);
    expect(step.state.pendingDeepLink).toEqual(link({ conceptIds: ['not_yet'] }));
    expect(kinds(step)).not.toContain('url');
  });

  it('a parked concept JOINS the selection on the reconcile that brings it', () => {
    const withNew = seedView((sf) => ({
      ...sf,
      concepts: [...sf.concepts, conceptRow('not_yet')],
      technique_concepts: [...sf.technique_concepts, tag('crucifix', 'not_yet')],
    }));
    const next: Ctx = { view: withNew, nowMs: NOW_MS };
    const parked = after(ready(), {
      type: 'deeplink',
      link: link({ conceptIds: [ECON, 'not_yet'] }),
    });
    expect(concepts(parked)).toEqual([ECON]);
    // The learner adds a chip meanwhile: the late concept must not drop it.
    const picked = after(parked, { type: 'filters/concept', ids: [ECON, SOLID] });
    const landed = reduce(picked, { type: 'structure/reconcile' }, next);
    expect(concepts(landed.state)).toEqual([ECON, 'not_yet', SOLID]);
    expect(landed.state.pendingDeepLink).toBeNull();
    const crucifixParent = withNew.nodes.get('crucifix')?.parent ?? '';
    expect(picked.expanded.has(crucifixParent)).toBe(false);
    expect(landed.state.expanded.has(crucifixParent)).toBe(true);
    // Still unknown after a reconcile: stays parked, the selection is untouched.
    const other = seedView((sf) => ({
      ...sf,
      positions: [...sf.positions, position('other_pos', 'Other', 51)],
    }));
    const still = reduce(picked, { type: 'structure/reconcile' }, { view: other, nowMs: NOW_MS });
    expect(concepts(still.state)).toEqual([ECON, SOLID]);
    expect(still.state.pendingDeepLink).toEqual(link({ conceptIds: ['not_yet'] }));
  });

  it('survives popstate: back / forward walk the concept sets without url effects', () => {
    const one = after(ready(), { type: 'filters/concept', ids: [SOLID] });
    const forward = reduce(
      one,
      { type: 'popstate', link: link({ conceptIds: [SOLID, ECON] }) },
      ctx,
    );
    expect(concepts(forward.state)).toEqual([ECON, SOLID]);
    expect(kinds(forward)).not.toContain('url');
    // The same set in another order is not a change.
    expectSame(
      reduce(forward.state, { type: 'popstate', link: link({ conceptIds: [SOLID, ECON] }) }, ctx),
      forward.state,
    );
    const back = reduce(
      forward.state,
      { type: 'popstate', link: link({ conceptIds: [SOLID] }) },
      ctx,
    );
    expect(concepts(back.state)).toEqual([SOLID]);
    const gone = reduce(back.state, { type: 'popstate', link: link({}) }, ctx);
    expect(concepts(gone.state)).toEqual([]);
    expect(kinds(gone)).not.toContain('url');
  });

  it('the Why-tab concept tap (one id) replaces the selection, as in Phase 1', () => {
    const two = after(ready(), { type: 'filters/concept', ids: [SOLID, ECON] });
    expect(concepts(after(two, { type: 'filters/concept', ids: ['center_of_gravity'] }))).toEqual([
      'center_of_gravity',
    ]);
  });
});
