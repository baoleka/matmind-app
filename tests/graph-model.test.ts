/**
 * The map's model (Phase 1 spec §5.1 / §4.2 / §9) built from the REAL seed
 * view: what is mounted, what a technique's row carries, which lines there are
 * and how strong each one is — plus the two properties the rest of the graph
 * leans on, identity and `structureKey` stability.
 *
 * `buildModel` is pure, so this covers the whole bakery without a DOM: the
 * components are already proven to render whatever lands in `data`
 * (tests/graph-nodes.test.tsx), and where a line runs is the plan's
 * (tests/map-lines.test.ts).
 *
 * Phase 2 (P2-T4, spec §3.0): the mode flag table — recall masks, the tour's
 * ghost / alternatives / you-are-here / held-back and drawn route, the quiz's
 * question / hidden lines / pick / answer, focus, the path preview, the
 * Detail-tier trigger and the one dim ladder — is driven by REAL reducer
 * states (the Phase 2 harness), plus the root classes and the canvas's
 * `--g-free-bottom`.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { categoryTone } from '../src/app/ui/category';
import { DIM_ALPHA, MIN_REVIEWED_ALPHA } from '../src/app/screens/graph/encoding';
import {
  POSITION_FLAGS_IDLE,
  SIZES,
  TECHNIQUE_FLAGS_IDLE,
  Z,
} from '../src/app/screens/graph/flowTypes';
import type {
  AppNode,
  PositionNodeData,
  TechniqueNodeData,
} from '../src/app/screens/graph/flowTypes';
import {
  applyModeClasses,
  keepModeClasses,
  sheetLiftPx,
  type ClassObserverCtor,
} from '../src/app/screens/graph/GraphCanvas';
import { buildGraphView, type GraphView } from '../src/app/screens/graph/graphData';
import {
  CHAIN_IDLE,
  INITIAL,
  type ChainUi,
  type GraphUi,
  type LayoutRow,
} from '../src/app/screens/graph/graphStore';
import { DIM } from '../src/app/screens/graph/learn/dim';
import { focusSet } from '../src/app/screens/graph/learn/focus';
import { drawnOf } from '../src/app/screens/graph/layout/drawn';
import { stripOf } from '../src/app/screens/graph/layout/strip';
import { nameMasked } from '../src/app/screens/graph/masking';
import {
  CHROME_BOTTOM_PX,
  SHEET_INSET,
  freeRect,
  sheetInsetPx,
} from '../src/app/screens/graph/motion/camera';
import { freeBottomPx } from '../src/app/screens/graph/overlays/Wedges';
import {
  FAINT,
  MODE_CLASSES,
  buildGeometry,
  buildModel,
  conceptsKey,
  createModelCache,
  modeClasses,
  structureKey,
  MAP_MOUNT_MAX,
  mountedTechniqueCount,
  type GraphModel,
  type LineState,
  type ModelUi,
} from '../src/app/screens/graph/useGraphModel';
import { graphViewAt, type GraphRows } from '../src/app/screens/graph/useGraphData';
import { createHarness, type Harness } from './helpers/graphHarness';
import { firstLayout } from './helpers/mapFixture';
import type { ColorMode } from '@xyflow/react';
import { THEME_OPTIONS } from '../src/app/ui/theme';
import type {
  ConceptRow,
  PositionRow,
  SrsStateRow,
  TechniqueConceptRow,
  TechniqueRow,
} from '../src/shared/types';
import { readTestDeck } from './helpers/testDeck';

const NOW = '2026-07-09T12:00:00.000Z';

interface SeedFile {
  positions: PositionRow[];
  techniques: TechniqueRow[];
  concepts: ConceptRow[];
  technique_concepts: TechniqueConceptRow[];
  srs_state: SrsStateRow[];
}

const seed = readTestDeck<SeedFile>();

function seedView(srsRows: readonly SrsStateRow[] = seed.srs_state, nowIso = NOW): GraphView {
  return buildGraphView({
    positions: seed.positions,
    techniques: seed.techniques,
    srsRows,
    concepts: seed.concepts,
    links: seed.technique_concepts,
    nowIso,
  });
}

const view = seedView();

/** The frozen skeleton the reducer would have stored after the first layout. */
const LAYOUT = firstLayout(view);

function ui(patch: Partial<ModelUi> = {}): ModelUi {
  return {
    layout: LAYOUT,
    stretch: 1,
    drag: null,
    expanded: new Set(),
    mounted: new Set(),
    selected: null,
    filters: INITIAL.filters,
    found: null,
    chain: CHAIN_IDLE,
    arrange: false,
    isDesktop: false,
    tier: 'region',
    focus: null,
    pathPreview: null,
    recall: { on: false, revealed: new Set() },
    quiz: null,
    tour: null,
    ...patch,
  };
}

/** Positions open, as they are once their strips stand: expanded and mounted. */
const opened = (ids: readonly string[], patch: Partial<ModelUi> = {}): ModelUi =>
  ui({ expanded: new Set(ids), mounted: new Set(ids), ...patch });

const byId = (nodes: readonly AppNode[]): Map<string, AppNode> =>
  new Map(nodes.map((node) => [node.id, node]));

const TECHNIQUES = [...view.nodes.values()].filter((node) => node.kind === 'option');

/** Where a technique leads: another station of the map, or null. */
function leadsTo(id: string): string | null {
  const info = view.nodes.get(id);
  const to = info?.children[0];
  return to === undefined || to === info?.parent || !view.positionIds.includes(to) ? null : to;
}

/** The line a technique takes, closed: its position, where it leads, its category. */
function lineIdOf(id: string): string {
  const info = view.nodes.get(id);
  return `${info?.parent}|${leadsTo(id)}|${categoryTone(info?.type ?? '')}`;
}

function techniqueOf(model: GraphModel, id: string): TechniqueNodeData {
  const node = model.nodes.find((n) => n.id === id);
  if (node?.type !== 'technique') throw new Error(`${id}: technique node expected`);
  return node.data;
}

function positionOf(model: GraphModel, id: string): PositionNodeData {
  const node = model.nodes.find((n) => n.id === id);
  if (node?.type !== 'position') throw new Error(`${id}: position node expected`);
  return node.data;
}

/** The line a technique takes on this map: its closed one, or its strip's. */
function lineOf(model: GraphModel, technique: string): LineState {
  const closed = lineIdOf(technique);
  const line = model.lines.find((l) => l.id === closed || l.id.startsWith(`${closed}|`));
  if (line === undefined) throw new Error(`${technique}: a line expected (${closed})`);
  return line;
}

/** How strong the track of a technique's stop is in its open strip. */
function trackOf(model: GraphModel, technique: string): number {
  const position = view.nodes.get(technique)?.parent ?? '';
  const stop = stripOf(view, position).stops.get(technique);
  const level = model.strips.find((s) => s.id === position)?.levels[stop?.track ?? -1];
  if (level === undefined) throw new Error(`${technique}: an open strip expected`);
  return level;
}

describe('node set follows `mounted`', () => {
  it('collapsed: one node per position on the map, no techniques', () => {
    const { nodes } = buildModel(view, ui(), NOW);
    expect(nodes).toHaveLength(view.positionIds.length);
    expect(nodes.every((node) => node.type === 'position')).toBe(true);
    // Centres, not corners: nodeOrigin is [0.5, 0.5] (G9). Where the drawn map has it.
    const centre = drawnOf(view, ui()).at.get('standing');
    expect(centre).toBeDefined();
    expect(byId(nodes).get('standing')?.position).toEqual(centre);
    expect(byId(nodes).get('standing')?.width).toBe(SIZES.position.w);
    expect(byId(nodes).get('standing')?.zIndex).toBe(Z.position);
  });

  it('mounts exactly the children of the mounted clusters', () => {
    const count = (ids: readonly string[]): number =>
      buildModel(view, ui({ mounted: new Set(ids) }), NOW).nodes.length;
    expect(count(['standing'])).toBe(view.positionIds.length + 4);
    expect(count(['standing', 'single_leg_x'])).toBe(view.positionIds.length + 4 + 6);
    expect(count(view.positionIds)).toBe(view.positionIds.length + TECHNIQUES.length);
  });

  it("orders each mounted cluster's techniques after their position, as they are read (DOM = Tab order)", () => {
    const mounted = new Set(['standing', 'single_leg_x']);
    const { nodes } = buildModel(view, ui({ mounted }), NOW);
    const ids = nodes.map((node) => node.id);
    for (const positionId of mounted) {
      const at = ids.indexOf(positionId);
      const { order, stops } = stripOf(view, positionId);
      expect(ids.slice(at + 1, at + 1 + order.length)).toEqual(order);
      expect([...order].sort()).toEqual([...(view.nodes.get(positionId)?.children ?? [])].sort());
      // Down the left column, then down the right one.
      const read = order.map((id) => stops.get(id) ?? { x: 0, y: 0 });
      for (const [i, stop] of read.entries()) {
        const prev = read[i - 1];
        if (prev !== undefined) expect(stop.x > prev.x || stop.y > prev.y, order[i]).toBe(true);
      }
    }
    // Every parent still precedes its children (React Flow's only requirement).
    nodes.forEach((node, i) => {
      if (node.parentId === undefined) return;
      expect(ids.indexOf(node.parentId)).toBeLessThan(i);
    });
  });

  it('positions are draggable only on desktop or in Arrange mode (spec §3.7)', () => {
    expect(buildModel(view, ui(), NOW).nodes[0]?.draggable).toBe(false);
    expect(buildModel(view, ui({ isDesktop: true }), NOW).nodes[0]?.draggable).toBe(true);
    expect(buildModel(view, ui({ arrange: true }), NOW).nodes[0]?.draggable).toBe(true);
  });

  it('a station being dragged is where the finger has it; the others stay', () => {
    const drag = { id: 'standing', x: 333, y: -77 };
    const still = byId(buildModel(view, ui(), NOW).nodes);
    const moved = byId(buildModel(view, ui({ drag }), NOW).nodes);
    expect(moved.get('standing')?.position).toEqual({ x: 333, y: -77 });
    for (const id of view.positionIds) {
      if (id !== 'standing') expect(moved.get(id)?.position, id).toEqual(still.get(id)?.position);
    }
  });

  it('bakes the position aggregate and the expansion / selection flags', () => {
    const { nodes } = buildModel(view, opened(['standing'], { selected: 'standing' }), NOW);
    const standing = byId(nodes).get('standing');
    expect(standing?.data).toMatchObject({
      label: 'Standing',
      childCount: 4,
      expanded: true,
      selected: true,
      implicit: false,
      dimmed: false,
    });
    const data = standing?.data;
    if (data === undefined || !('meanLevel' in data)) throw new Error('position data expected');
    expect(data.meanLevel).toBeGreaterThanOrEqual(0);
    expect(data.meanLevel).toBeLessThanOrEqual(3);
    expect(data.dueCount).toBe(
      view.nodes.get('standing')?.children.filter((id) => view.nodes.get(id)?.srs?.dueToday).length,
    );
  });

  it('says which side each name is on as the plan has it, below until there is one', () => {
    const sides = new Map([['standing', 'l' as const]]);
    const model = buildModel(view, ui(), NOW, null, sides);
    expect(positionOf(model, 'standing').side).toBe('l');
    expect(positionOf(model, 'mount').side).toBe('b');
  });
});

describe('technique nodes are React Flow children of their position (spec §3.4)', () => {
  const model = buildModel(view, opened(['single_leg_x']), NOW);
  const strip = stripOf(view, 'single_leg_x');

  it('is its whole row, names included: what is tapped is what is read', () => {
    const map = byId(model.nodes);
    expect(strip.order).toHaveLength(6);
    for (const id of strip.order) {
      const node = map.get(id);
      const stop = strip.stops.get(id);
      if (node === undefined || stop === undefined) throw new Error(`${id}: a stop expected`);
      expect(node.parentId, id).toBe('single_leg_x');
      expect(node.zIndex).toBe(Z.technique);
      expect(node.draggable).toBe(false);
      expect({ w: node.width, h: node.height }).toEqual({ w: stop.row.w, h: stop.row.h });
      expect(stop.row.h).toBeGreaterThanOrEqual(48);
      // Parent space starts at the station's corner; a strip is measured from its centre.
      expect(node.position).toEqual({
        x: SIZES.position.w / 2 + stop.row.x + stop.row.w / 2,
        y: SIZES.position.h / 2 + stop.row.y + stop.row.h / 2,
      });
    }
  });

  it('carries its place in the strip, the side of its name, and how far it slides in', () => {
    for (const id of strip.order) {
      const stop = strip.stops.get(id);
      const data = techniqueOf(model, id);
      expect(data.clusterId).toBe('single_leg_x');
      expect(data.index).toBe(stop?.index);
      expect(data.side).toBe(stop?.side);
      // Down its own track, never from above the station.
      expect(data.drop).toBeGreaterThan(0);
      expect(data.drop).toBeLessThanOrEqual(stop?.y ?? 0);
    }
  });

  it('says where it leads, by name, or nothing when it ends there', () => {
    const all = buildModel(view, opened(view.positionIds), NOW);
    let ends = 0;
    for (const { id } of TECHNIQUES) {
      const to = leadsTo(id);
      expect(techniqueOf(all, id).to, id).toBe(
        to === null ? null : (view.nodes.get(to)?.name ?? to),
      );
      if (to === null) ends += 1;
    }
    expect(ends).toBeGreaterThan(0);
    expect(techniqueOf(all, 'single_leg').to).toBe('Side Control Top');
  });

  it('bakes hue, glyph, mastery, alpha, ring and badges (spec §4.2)', () => {
    const data = techniqueOf(model, 'ankle_lock');
    const info = view.nodes.get('ankle_lock');
    expect(data.label).toBe(info?.name); // whole: the strip wraps it, nothing is cut
    expect(data.type).toBe(info?.type);
    expect(data.gi).toBe(info?.giOnly);
    expect(data.aGame).toBe(info?.priority === 1);
    expect(data.due).toBe(info?.srs?.dueToday);
    expect(data.alpha).toBeGreaterThan(0);
    expect(data.alpha).toBeLessThanOrEqual(1);
    expect(data.ring).toBeGreaterThanOrEqual(1);
    expect(data.ring).toBeLessThanOrEqual(3);
  });
});

/**
 * Retrievability → opacity (spec §4.2, T5 "Accept (additional)"): the one
 * channel the seed cannot exercise. All 79 `srs_state` rows of the test deck
 * (tests/fixtures/test-deck.json) have `repetitions === 0`, so every technique on
 * seed data is an empty disc with nothing in it to fade — a broken
 * `retrievabilityOf` would still pass every seed-driven case above. These
 * fixtures drive the four points of the channel. `data.alpha` is exactly what
 * `TechniqueNode` writes to `--alpha` (tests/graph-nodes.test.tsx), so
 * asserting it here is asserting the custom property.
 */
describe('retrievability → --alpha (spec §4.2)', () => {
  const srsRow = (techniqueId: string, patch: Partial<SrsStateRow>): SrsStateRow => ({
    technique_id: techniqueId,
    ease_factor: 2.5,
    interval_days: 0,
    repetitions: 0,
    next_review: NOW,
    last_review: null,
    seed_ease_factor: 2.5,
    seed_interval_days: 0,
    seed_repetitions: 0,
    seed_next_review: null,
    seed_last_review: null,
    updated_at: NOW,
    ...patch,
  });

  // Four children of `standing`, one per point of the channel. `buildGraphView`
  // maps rows by `technique_id`, so an appended row overrides the seed's.
  const fixtureView = seedView([
    ...seed.srs_state,
    // Reviewed 15 d ago on a 10 d interval, due since the 4th → 0.9 ** 1.5.
    srsRow('single_leg', {
      repetitions: 4,
      interval_days: 10,
      last_review: '2026-06-24T12:00:00.000Z',
      next_review: '2026-07-04T12:00:00.000Z',
    }),
    // 61 d on a 5 d interval → 0.9 ** 12.2: long overdue, far more faded.
    srsRow('ankle_pick', {
      repetitions: 6,
      interval_days: 5,
      last_review: '2026-05-09T12:00:00.000Z',
      next_review: '2026-05-14T12:00:00.000Z',
    }),
    // Reviewed at `NOW` — nothing has decayed yet.
    srsRow('guard_pull', {
      repetitions: 3,
      interval_days: 10,
      last_review: NOW,
      next_review: '2026-07-19T12:00:00.000Z',
    }),
    // repetitions 0 WITH a stale timestamp and an interval: both the
    // `retrievability` reps guard and `nodeAlpha`'s level-0 branch must hold.
    srsRow('foot_sweep', {
      repetitions: 0,
      interval_days: 10,
      last_review: '2026-01-01T00:00:00.000Z',
    }),
  ]);

  const tech = (
    nodes: ReadonlyMap<string, AppNode>,
    id: string,
  ): Extract<AppNode['data'], { alpha: number }> => {
    const data = nodes.get(id)?.data;
    if (data === undefined || !('alpha' in data)) throw new Error(`technique data expected: ${id}`);
    return data;
  };

  const mounted = ui({ mounted: new Set(['standing']) });
  const nodes = byId(buildModel(fixtureView, mounted, NOW).nodes);

  it('a reviewed-but-overdue card is translucent: alpha < 1', () => {
    const data = tech(nodes, 'single_leg');
    expect(data.due).toBe(true);
    // Due is a MOTION channel: the card keeps its interval's fill level.
    expect(data.level).toBe(2);
    expect(data.alpha).toBeLessThan(1);
    // 0.45 + 0.55 · 0.9 ** (15 / 10).
    expect(data.alpha).toBeCloseTo(0.9195982325350044, 12);
  });

  it('the further past its interval, the fainter — floored at 0.45', () => {
    const decayed = tech(nodes, 'ankle_pick');
    // 0.45 + 0.55 · 0.9 ** (61 / 5).
    expect(decayed.alpha).toBeCloseTo(0.6020972299702576, 12);
    expect(decayed.alpha).toBeLessThan(tech(nodes, 'single_leg').alpha);
    expect(decayed.alpha).toBeGreaterThanOrEqual(MIN_REVIEWED_ALPHA);
  });

  it('a card reviewed today is fully solid', () => {
    expect(tech(nodes, 'guard_pull').alpha).toBe(1);
  });

  it('a `repetitions: 0` card is empty, not faded, stale timestamp or not', () => {
    const fresh = tech(nodes, 'foot_sweep');
    expect(fresh.level).toBe(0);
    expect(fresh.alpha).toBe(1);
    // The seed's own row for the same technique (reps 0, no last_review).
    expect(tech(byId(buildModel(view, mounted, NOW).nodes), 'foot_sweep').alpha).toBe(1);
  });

  it('the dim floor wins over retrievability (one channel at a time)', () => {
    const filtered = byId(
      buildModel(
        fixtureView,
        ui({ mounted: new Set(['standing']), filters: { ...INITIAL.filters, type: 'submission' } }),
        NOW,
      ).nodes,
    );
    // guard_pull is a `transition`, so the type chip dims it even though it
    // was reviewed at NOW and would otherwise paint at alpha 1.
    expect(tech(filtered, 'guard_pull').dimmed).toBe(true);
    expect(tech(filtered, 'guard_pull').alpha).toBe(DIM_ALPHA);
  });
});

describe('the lines', () => {
  const ids = (model: GraphModel): string[] => model.lines.map((line) => line.id);

  it('closed: one per (position, destination, category), and every technique that leads on has one', () => {
    const model = buildModel(view, ui(), NOW);
    const wanted = TECHNIQUES.filter(({ id }) => leadsTo(id) !== null).map(({ id }) =>
      lineIdOf(id),
    );
    expect(new Set(ids(model)).size).toBe(model.lines.length);
    expect(new Set(ids(model))).toEqual(new Set(wanted));
    // Several techniques of one kind share theirs: that is what makes it a map.
    expect(model.lines.length).toBeLessThan(wanted.length);
    for (const line of model.lines) {
      expect(line, line.id).toMatchObject({ level: 1, hidden: false, open: false });
    }
    expect(model.strips).toEqual([]);
    expect(model.routes).toEqual([]);
  });

  it('open: its own lines give way to the ones that leave its strip, the others stay', () => {
    const closed = buildModel(view, ui(), NOW);
    const model = buildModel(view, opened(['standing']), NOW);
    const own = model.lines.filter((line) => line.a === 'standing');
    expect(own.length).toBeGreaterThan(0);
    for (const line of own) expect(line.open, line.id).toBe(true);
    // The same places, in the same colours.
    const ends = (lines: readonly LineState[]): Set<string> =>
      new Set(lines.filter((l) => l.a === 'standing').map((l) => `${l.b}|${l.tone}`));
    expect(ends(model.lines)).toEqual(ends(closed.lines));
    const others = (m: GraphModel): LineState[] => m.lines.filter((l) => l.a !== 'standing');
    expect(others(model)).toEqual(others(closed));
  });

  it('closing: the station has its lines back at once, its stops are still on their way in', () => {
    const closing = buildModel(view, ui({ mounted: new Set(['standing']) }), NOW);
    expect(closing.strips.map((strip) => strip.id)).toEqual(['standing']);
    expect(closing.lines.some((line) => line.open)).toBe(false);
  });

  it('a selected position brings its own lines forward: the others recede', () => {
    const model = buildModel(view, opened(['standing'], { selected: 'standing' }), NOW);
    for (const line of model.lines) {
      expect(line.level, line.id).toBe(line.a === 'standing' ? 1 : FAINT);
    }
    expect(model.strips[0]?.levels.every((level) => level === 1)).toBe(true);
    // Nothing is dimmed by it: the stations stay as they are.
    expect(model.nodes.every((node) => node.data.dim === null)).toBe(true);
  });

  it('a selected technique brings forward the line it is on, and points at where it leads', () => {
    const model = buildModel(view, opened(['standing'], { selected: 'single_leg' }), NOW);
    expect(lineOf(model, 'single_leg').level).toBe(1);
    expect(trackOf(model, 'single_leg')).toBe(1);
    const taken = lineOf(model, 'single_leg').id;
    for (const line of model.lines) {
      if (line.id !== taken) expect(line.level, line.id).toBe(FAINT);
    }
    expect(model.strips[0]?.mark).toBe('single_leg');
    const goals = model.nodes.filter((n) => n.type === 'position' && n.data.goal).map((n) => n.id);
    expect(goals).toEqual([leadsTo('single_leg')]);
  });

  it('a chain being picked points at its start; what it will draw is not known yet', () => {
    const chain: ChainUi = { ...CHAIN_IDLE, mode: 'pickEnd', startId: 'standing' };
    const model = buildModel(view, ui({ chain }), NOW);
    expect(positionOf(model, 'standing').goal).toBe(true);
    expect(model.routes).toEqual([]);
  });

  it('a chain played shows its route: into the technique, and out to where it leads (correction C7)', () => {
    const chain: ChainUi = {
      mode: 'playing',
      startId: 'standing',
      steps: [{ pos: 'standing', tech: 'guard_pull', next: 'closed_guard' }],
      index: 0,
      startedAtMs: 0,
    };
    const model = buildModel(view, opened(['standing'], { chain }), NOW);
    const step = { position: 'standing', technique: 'guard_pull', preview: false, answer: false };
    expect(model.routes).toEqual([
      { id: 'pe_standing__guard_pull', part: 'in', ...step },
      { id: 'le_guard_pull__closed_guard', part: 'out', ...step },
    ]);
    const picking = buildModel(
      view,
      opened(['standing'], { chain: { ...chain, mode: 'pickStart' } }),
      NOW,
    );
    expect(picking.routes).toEqual([]);
  });
});

describe('the one dim channel (spec §7)', () => {
  const filters = { search: '', conceptIds: ['solid_frames'], type: null };
  const shown = ['half_guard_bottom', 'single_leg_x', 'standing'];
  const model = buildModel(view, opened(shown, { filters }), NOW);
  const nodes = byId(model.nodes);

  it('keeps a position lit while it holds a match, dims the rest', () => {
    expect(nodes.get('half_guard_bottom')?.data.dimmed).toBe(false);
    expect(nodes.get('single_leg_x')?.data.dimmed).toBe(false);
    expect(nodes.get('mount')?.data.dimmed).toBe(true);
  });

  it('dims every non-matching technique and floors its alpha', () => {
    expect(nodes.get('knee_shield_recovery')?.data.dimmed).toBe(false);
    expect(nodes.get('technical_stand_up')?.data.dimmed).toBe(false);
    expect(techniqueOf(model, 'dogfight')).toMatchObject({ dimmed: true, alpha: DIM_ALPHA });
  });

  it('a line is as strong as the least dimmed of its techniques, closed or in a strip', () => {
    expect(lineOf(model, 'knee_shield_recovery').level).toBe(1);
    expect(trackOf(model, 'knee_shield_recovery')).toBe(1);
    expect(lineOf(model, 'dogfight').level).toBe(DIM.edge);
    // A closed position holds its matches: the line they take stays.
    const closed = buildModel(view, ui({ filters }), NOW);
    expect(lineOf(closed, 'knee_shield_recovery').level).toBe(1);
    expect(lineOf(closed, 'technical_stand_up').level).toBe(1);
    const lit = new Set(['knee_shield_recovery', 'technical_stand_up'].map(lineIdOf));
    for (const line of closed.lines) {
      expect(line.level, line.id).toBe(lit.has(line.id) ? 1 : DIM.edge);
    }
  });

  it('what the search found dims the rest the same way; words without an answer yet dim nothing', () => {
    const typing = { ...INITIAL.filters, search: 'dogfight' };
    const asked = buildModel(view, opened(shown, { filters: typing }), NOW);
    expect(asked.nodes.some((node) => node.data.dimmed)).toBe(false);
    const found = buildModel(view, opened(shown, { found: new Set(['dogfight']) }), NOW);
    expect(techniqueOf(found, 'dogfight').dim).toBeNull();
    expect(positionOf(found, 'half_guard_bottom').dim).toBeNull();
    expect(techniqueOf(found, 'knee_shield_recovery').dim).toBe(DIM.node);
    expect(positionOf(found, 'mount').dim).toBe(DIM.node);
  });

  it('no filter → no dim anywhere', () => {
    const plain = buildModel(view, opened(shown), NOW);
    expect(plain.nodes.some((node) => node.data.dimmed)).toBe(false);
    expect(plain.lines.every((line) => line.level === 1)).toBe(true);
    expect(plain.strips.every((strip) => strip.levels.every((level) => level === 1))).toBe(true);
  });
});

describe('identity cache (React Flow skips a referentially equal node)', () => {
  it('reuses every node, and the lines as a whole, when nothing relevant changed', () => {
    const cache = createModelCache();
    const state = opened(['standing'], { selected: 'single_leg' });
    const first = buildModel(view, state, NOW, cache);
    // A fresh ui object with the same values, plus a change the model does
    // not read (the chain entering its pick phase highlights nothing).
    const second = buildModel(
      view,
      { ...state, chain: { ...CHAIN_IDLE, mode: 'pickStart' } },
      NOW,
      cache,
    );
    expect(second.nodes).toHaveLength(first.nodes.length);
    second.nodes.forEach((node, i) => expect(node, node.id).toBe(first.nodes[i]));
    // LinesLayer is memoised on these: a pan or a keystroke must not redraw the map.
    expect(second.lines).toBe(first.lines);
    expect(second.strips).toBe(first.strips);
    expect(second.routes).toBe(first.routes);
  });

  it('replaces only what a selection actually touches', () => {
    const cache = createModelCache();
    const state = opened(['standing'], { selected: 'standing' });
    const before = buildModel(view, state, NOW, cache);
    const after = buildModel(view, { ...state, selected: 'foot_sweep' }, NOW, cache);
    const was = byId(before.nodes);
    const is = byId(after.nodes);
    expect(is.get('foot_sweep')).not.toBe(was.get('foot_sweep'));
    expect(is.get('mount')).toBe(was.get('mount'));
    expect(is.get('single_leg')).toBe(was.get('single_leg'));
    // The lines of other positions were receding already: the same objects.
    const other = after.lines.findIndex((line) => line.a !== 'standing');
    expect(other).toBeGreaterThanOrEqual(0);
    expect(after.lines[other]).toBe(before.lines[other]);
  });

  it('forgets nodes that left the model', () => {
    const cache = createModelCache();
    buildModel(view, opened(['standing']), NOW, cache);
    expect(cache.nodes.has('single_leg')).toBe(true);
    buildModel(view, ui(), NOW, cache);
    expect(cache.nodes.has('single_leg')).toBe(false);
    expect(cache.nodes.has('standing')).toBe(true);
  });
});

describe('structureKey (G11)', () => {
  it('is stable across an SRS-only emission but changes with the shape', () => {
    const other = seedView([], '2026-08-01T00:00:00.000Z');
    expect(structureKey(other)).toBe(structureKey(view));
    const fewer = buildGraphView({
      positions: seed.positions.filter((p) => p.id !== 'turtle_attack'),
      techniques: seed.techniques,
      srsRows: seed.srs_state,
      concepts: seed.concepts,
      links: seed.technique_concepts,
      nowIso: NOW,
    });
    expect(structureKey(fewer)).not.toBe(structureKey(view));
  });

  it('memoises per view identity', () => {
    // Mutating a view in place (never done by the app) proves the second call
    // is a cache hit: a recomputed key would include the extra id.
    const fresh = seedView();
    const key = structureKey(fresh);
    (fresh.positionIds as string[]).push('mutated_after_first_call');
    expect(structureKey(fresh)).toBe(key);
    // A NEW view object with that shape is keyed afresh.
    const other = seedView();
    (other.positionIds as string[]).push('mutated_before_first_call');
    expect(structureKey(other)).not.toBe(key);
  });

  it('conceptsKey covers what it leaves out: the concepts, in any order (round 14)', () => {
    const shuffled = { ...view, concepts: [...view.concepts].reverse() };
    expect(conceptsKey(shuffled)).toBe(conceptsKey(view));
    const fewer = { ...view, concepts: view.concepts.slice(1) };
    expect(conceptsKey(fewer)).not.toBe(conceptsKey(view));
    expect(structureKey(fewer)).toBe(structureKey(view));
  });
});

describe('camera geometry over reducer state (spec §6)', () => {
  type GeoUi = Parameters<typeof buildGeometry>[1];
  const geo = (patch: Partial<GeoUi> = {}) =>
    buildGeometry(
      view,
      {
        layout: LAYOUT,
        stretch: 1,
        expanded: new Set(),
        mounted: new Set(),
        tier: 'region',
        ...patch,
      },
      () => null,
    );
  const open = (ids: readonly string[]) => geo({ expanded: new Set(ids), mounted: new Set(ids) });
  const centreOf = (ids: readonly string[], id: string) => {
    const at = drawnOf(view, ui({ expanded: new Set(ids) })).at.get(id);
    if (at === undefined) throw new Error(`${id}: a place expected`);
    return at;
  };

  it('classifies ids and returns null for anything off the graph', () => {
    const g = geo();
    expect(g.kindOf('standing')).toBe('position');
    expect(g.kindOf('single_leg')).toBe('technique');
    expect(g.kindOf('nope')).toBeNull();
    expect(g.nodeRect('nope')).toBeNull();
    expect(g.positionIds).toEqual(view.positionIds);
  });

  it('a position rect is its station where the map is drawn, folds included', () => {
    for (const ids of [[], ['half_guard_bottom', 'mount']]) {
      for (const id of view.positionIds) {
        const centre = centreOf(ids, id);
        expect(open(ids).nodeRect(id), id).toEqual({
          x: centre.x - SIZES.position.w / 2,
          y: centre.y - SIZES.position.h / 2,
          w: SIZES.position.w,
          h: SIZES.position.h,
        });
      }
    }
  });

  it('a technique rect is its row under its station, open or not', () => {
    const row = stripOf(view, 'standing').stops.get('single_leg')?.row;
    if (row === undefined) throw new Error('a stop expected');
    for (const ids of [[], ['standing']]) {
      const centre = centreOf(ids, 'standing');
      expect(open(ids).nodeRect('single_leg')).toEqual({
        x: centre.x + row.x,
        y: centre.y + row.y,
        w: row.w,
        h: row.h,
      });
    }
  });

  it('the cluster rect grows to the whole strip once the position is open: its words, its height', () => {
    expect(geo().clusterRect('single_leg_x')).toEqual(geo().nodeRect('single_leg_x'));
    const station = open(['single_leg_x']).nodeRect('single_leg_x');
    const rect = open(['single_leg_x']).clusterRect('single_leg_x');
    if (station === null || rect === null) throw new Error('rects expected');
    const strip = stripOf(view, 'single_leg_x');
    const centre = { x: station.x + station.w / 2, y: station.y + station.h / 2 };
    expect(rect.y).toBe(station.y);
    expect(rect.y + rect.h).toBe(centre.y + strip.bottom);
    expect(centre.x - rect.x).toBe(Math.max(strip.reach.l, station.w / 2));
    expect(rect.x + rect.w - centre.x).toBe(Math.max(strip.reach.r, station.w / 2));
    // Every stop is in it, top to bottom.
    for (const { y, row } of strip.stops.values()) {
      expect(centre.y + y).toBeLessThan(rect.y + rect.h);
      expect(centre.y + row.y + row.h).toBeLessThanOrEqual(rect.y + rect.h);
    }
  });

  it('a position without techniques has no strip to grow to', () => {
    const bare = seedView();
    const rect = buildGeometry(
      { ...bare, nodes: new Map() },
      {
        layout: LAYOUT,
        stretch: 1,
        expanded: new Set(['mount']),
        mounted: new Set(['mount']),
        tier: 'region',
      },
      () => null,
    ).clusterRect('mount');
    expect(rect).toMatchObject({ w: SIZES.position.w, h: SIZES.position.h });
  });

  it('allRect spans every position, plus the open strips', () => {
    const all = geo().allRect();
    const whole = open(view.positionIds).allRect();
    if (all === null || whole === null) throw new Error('rects expected');
    for (const id of view.positionIds) {
      const rect = geo().nodeRect(id);
      if (rect === null) throw new Error(`${id}: a rect expected`);
      expect(rect.x).toBeGreaterThanOrEqual(all.x);
      expect(rect.y).toBeGreaterThanOrEqual(all.y);
      expect(rect.x + rect.w).toBeLessThanOrEqual(all.x + all.w);
      expect(rect.y + rect.h).toBeLessThanOrEqual(all.y + all.h);
    }
    expect(whole.w).toBeGreaterThanOrEqual(all.w);
    expect(whole.h).toBeGreaterThan(all.h);
    expect(geo({ layout: new Map() }).allRect()).toBeNull();
  });
});

// ─── Phase 2 mode flags (P2-T4, spec §3.0) ───────────────────────────────────

describe('Phase 2 mode flags (spec §3.0)', () => {
  const ROWS: LayoutRow[] = [...LAYOUT].map(([position_id, p]) => ({
    position_id,
    x: p.x,
    y: p.y,
    source: 'auto',
    updated_at: NOW,
  }));

  /** A real reducer run on the seed, past `ready` — its states are what the model bakes. */
  function started(): Harness {
    const h = createHarness(view);
    h.dispatch({ type: 'ready', rows: ROWS, link: null, isDesktop: false });
    return h;
  }

  const bake = (s: ModelUi): GraphModel => buildModel(view, s, NOW);
  const ROUTE = ['pe_half_guard_bottom__dogfight', 'le_dogfight__back_control'] as const;
  /** The one-step rehearsal half_guard_bottom → dogfight → back_control, asking. */
  function rehearsing(): Harness {
    const h = started();
    h.dispatch({
      type: 'tour/start',
      startId: 'half_guard_bottom',
      targetId: 'back_control',
      origin: 'pick',
    });
    return h;
  }

  it('idle: every node carries the idle flags — nothing masked, dimmed or pointed at', () => {
    const model = bake(opened(view.positionIds, { selected: 'half_guard_bottom' }));
    for (const node of model.nodes) {
      if (node.type === 'technique') {
        // Region tier: no trigger even on a selected technique.
        expect(node.data, node.id).toMatchObject({
          ...TECHNIQUE_FLAGS_IDLE,
          toHidden: false,
          when: null,
        });
      } else {
        expect(node.data, node.id).toMatchObject({ ...POSITION_FLAGS_IDLE, goal: false });
      }
    }
    expect(model.routes).toEqual([]);
    expect(model.lines.some((line) => line.hidden)).toBe(false);
  });

  it('recall masks every technique name not revealed yet, and nothing else', () => {
    const h = started();
    h.dispatch({ type: 'recall/toggle' });
    h.dispatch({ type: 'node/tap', id: 'half_guard_bottom' });
    let model = bake(h.state());
    for (const id of ['dogfight', 'entry_to_slx', 'knee_shield_recovery', 'underhook_reversal']) {
      expect(techniqueOf(model, id), id).toMatchObject({ masked: true, ghost: false, dim: null });
      // The cue is part of the question: not read out either.
      expect(techniqueOf(model, id).description, id).toBeNull();
    }
    expect(positionOf(model, 'half_guard_bottom').dim).toBeNull();

    h.dispatch({ type: 'recall/prompt', id: 'dogfight' });
    // Asked, not answered: the map does not point at where it leads.
    expect(positionOf(bake(h.state()), 'back_control').goal).toBe(false);
    h.dispatch({ type: 'recall/reveal' });
    model = bake(h.state());
    expect(techniqueOf(model, 'dogfight').masked).toBe(false);
    expect(techniqueOf(model, 'entry_to_slx').masked).toBe(true);

    h.dispatch({ type: 'recall/toggle', on: false });
    expect(techniqueOf(bake(h.state()), 'entry_to_slx').masked).toBe(false);
  });

  it('a deep link that opens a hidden technique’s sheet unmasks its name on the map with it', () => {
    const h = started();
    h.dispatch({ type: 'recall/toggle' });
    h.dispatch({ type: 'node/tap', id: 'half_guard_bottom' });
    expect(techniqueOf(bake(h.state()), 'entry_to_slx').masked).toBe(true);
    h.dispatch({
      type: 'deeplink',
      link: {
        hashId: null,
        conceptIds: [],
        sheet: { kind: 'technique', id: 'entry_to_slx' },
        nav: null,
      },
    });
    expect(h.state().sheet?.id).toBe('entry_to_slx');
    const model = bake(h.state());
    // The sheet shows the name, so the strip and the live region do too …
    expect(techniqueOf(model, 'entry_to_slx').masked).toBe(false);
    expect(nameMasked(h.state(), 'entry_to_slx', view)).toBe(false);
    // … and nothing else is unmasked by it.
    expect(techniqueOf(model, 'dogfight').masked).toBe(true);
  });

  it('tour ask: the step is ghosted + masked, its siblings are .5 alternatives, and no line tells', () => {
    const h = rehearsing();
    const s = h.state();
    expect(s.chain.steps).toEqual([
      { pos: 'half_guard_bottom', tech: 'dogfight', next: 'back_control' },
    ]);
    const model = bake(s);

    expect(techniqueOf(model, 'dogfight')).toMatchObject({
      ghost: true,
      masked: true,
      alt: false,
      dim: null,
    });
    for (const id of ['entry_to_slx', 'knee_shield_recovery', 'underhook_reversal']) {
      expect(techniqueOf(model, id), id).toMatchObject({
        alt: true,
        masked: false,
        dim: DIM.alt,
      });
    }
    expect(positionOf(model, 'half_guard_bottom')).toMatchObject({ here: true, dim: null });
    expect(positionOf(model, 'back_control')).toMatchObject({ here: false, dim: null });
    expect(positionOf(model, 'standing').dim).toBe(DIM.node);

    // The step's own line looks like any other off the route: lit, it would be the answer.
    expect(new Set(model.lines.map((line) => line.level))).toEqual(new Set([DIM.edge]));
    expect(model.strips[0]?.levels.every((level) => level === DIM.edge)).toBe(true);
    // The route is there to be drawn (motion/pathDraw.ts has none of it yet).
    expect(model.routes.map((r) => r.id)).toEqual([...ROUTE]);
    for (const route of model.routes) {
      expect(route).toMatchObject({ preview: false, answer: false, technique: 'dogfight' });
    }
  });

  it('tour shown: the step is revealed, and its line has its colour again', () => {
    const h = rehearsing();
    h.dispatch({ type: 'tour/reveal' });
    const model = bake(h.state());
    expect(techniqueOf(model, 'dogfight')).toMatchObject({ ghost: false, masked: false });
    expect(lineOf(model, 'dogfight').level).toBe(1);
    expect(trackOf(model, 'dogfight')).toBe(1);
    expect(lineOf(model, 'entry_to_slx').level).toBe(DIM.edge);
  });

  it('recall stays on through a tour: a revealed step is unmasked by the tour, a sibling by nobody', () => {
    const r = started();
    r.dispatch({ type: 'recall/toggle' });
    r.dispatch({
      type: 'tour/start',
      startId: 'half_guard_bottom',
      targetId: 'back_control',
      origin: 'pick',
    });
    const asking = bake(r.state());
    expect(techniqueOf(asking, 'dogfight')).toMatchObject({ ghost: true, masked: true });
    expect(techniqueOf(asking, 'entry_to_slx').masked).toBe(true);
    r.dispatch({ type: 'tour/reveal' });
    const s = r.state();
    expect(s.tour?.phase).toBe('shown');
    expect(s.recall.on).toBe(true);
    // The tour does not write recall's own `revealed` set: the unmask is the tour's.
    expect(s.recall.revealed.size).toBe(0);
    const shown = bake(s);
    expect(techniqueOf(shown, 'dogfight')).toMatchObject({ ghost: false, masked: false });
    expect(techniqueOf(shown, 'entry_to_slx').masked).toBe(true);
    expect(lineOf(shown, 'dogfight').level).toBe(1);
  });

  it('recall × tour: a step name shows exactly while its line does', () => {
    const h = started();
    h.dispatch({ type: 'recall/toggle' });
    h.dispatch({
      type: 'tour/start',
      startId: 'half_guard_bottom',
      targetId: 'mount',
      origin: 'pick',
    });
    expect(h.state().chain.steps).toEqual([
      { pos: 'half_guard_bottom', tech: 'underhook_reversal', next: 'side_control_top' },
      { pos: 'side_control_top', tech: 'mount_transition', next: 'mount' },
    ]);
    const IDS = ['underhook_reversal', 'mount_transition', 'dogfight', 'americana_to_gift_wrap'];
    /** The masked techniques of the current bake, among IDS. */
    const masked = (): string[] => {
      const model = bake(h.state());
      // The live region's and the wedges' rule (masking.ts `nameMasked`) IS the model's flag.
      for (const id of IDS) {
        expect(nameMasked(h.state(), id, view), id).toBe(techniqueOf(model, id).masked);
      }
      return IDS.filter((id) => techniqueOf(model, id).masked);
    };
    const step2Shown = (): boolean => lineOf(bake(h.state()), 'mount_transition').level === 1;

    // Step 1 asked: the tour masks its own step, recall everything else.
    expect(masked()).toEqual(IDS);
    h.dispatch({ type: 'tour/reveal' });
    expect(masked()).toEqual(['mount_transition', 'dogfight', 'americana_to_gift_wrap']);

    // Step 2 asked: step 1 stays shown (its line stays drawn), step 2 is the ghost.
    h.dispatch({ type: 'tour/next' });
    expect(masked()).toEqual(['mount_transition', 'dogfight', 'americana_to_gift_wrap']);
    expect(techniqueOf(bake(h.state()), 'mount_transition').ghost).toBe(true);
    expect(step2Shown()).toBe(false);
    h.dispatch({ type: 'tour/reveal' });
    expect(masked()).toEqual(['dogfight', 'americana_to_gift_wrap']);
    expect(step2Shown()).toBe(true);

    // Prev keeps what was revealed (A10): step 2's route stays drawn, its name shown.
    h.dispatch({ type: 'tour/prev' });
    expect(h.state().tour?.phase).toBe('shown');
    expect(step2Shown()).toBe(true);
    expect(masked()).toEqual(['dogfight', 'americana_to_gift_wrap']);
    // On again: step 2 shows at once — no ghost, nothing hidden to pop back undrawn.
    h.dispatch({ type: 'tour/next' });
    expect(h.state().tour?.phase).toBe('shown');
    expect(techniqueOf(bake(h.state()), 'mount_transition').ghost).toBe(false);
    expect(step2Shown()).toBe(true);
    expect(masked()).toEqual(['dogfight', 'americana_to_gift_wrap']);

    // A loop wrap resets the drawn route: every name is asked again.
    h.dispatch({ type: 'tour/loop', on: true });
    h.dispatch({ type: 'tour/next' });
    expect(h.state().chain.index).toBe(0);
    expect(h.state().tour?.phase).toBe('ask');
    expect(masked()).toEqual(IDS);

    // Without recall the tour masks only the step it asks.
    h.dispatch({ type: 'recall/toggle', on: false });
    expect(h.state().recall.on).toBe(false);
    expect(masked()).toEqual(['underhook_reversal']);
  });

  const ASKED = 'americana_to_gift_wrap';
  const ANSWER_EDGE = `le_${ASKED}__back_control`;

  it('quiz: a question ring, nothing that shows where its position leads, the rest dimmed', () => {
    const h = started();
    h.dispatch({ type: 'quiz/start' });
    const q = h.state().quiz?.questions[0];
    expect(q).toEqual({ tech: ASKED, pos: 'side_control_top', answer: 'back_control' });
    const model = bake(h.state());

    expect(techniqueOf(model, ASKED)).toMatchObject({ question: true, dim: null });
    expect(positionOf(model, 'side_control_top').here).toBe(true);
    for (const node of model.nodes) {
      if (node.type === 'position') {
        // Positions are the answers: never dimmed, never flagged before a pick.
        expect(node.data, node.id).toMatchObject({
          dim: null,
          pick: null,
          answer: false,
          goal: false,
        });
      } else {
        // Every "→ where it leads" of the strip waits too: one would be the answer.
        expect(node.data.toHidden, node.id).toBe(true);
        if (node.id !== ASKED) expect(node.data.dim, node.id).toBe(DIM.node);
      }
    }
    for (const line of model.lines) {
      expect(line.hidden, line.id).toBe(line.a === 'side_control_top');
      if (!line.hidden) expect(line.level, line.id).toBe(DIM.edge);
    }
    expect(model.routes).toEqual([]);
  });

  it('quiz pick: wrong → "bad" + the right station flagged; right → "ok"; the answer draws', () => {
    const answered = (positionId: string): GraphModel => {
      const h = started();
      h.dispatch({ type: 'quiz/start' });
      h.dispatch({ type: 'quiz/pick', positionId });
      return bake(h.state());
    };
    const wrong = answered('standing');
    expect(positionOf(wrong, 'standing')).toMatchObject({ pick: 'bad', answer: false });
    expect(positionOf(wrong, 'back_control')).toMatchObject({ pick: null, answer: true });
    const right = answered('back_control');
    expect(positionOf(right, 'back_control')).toMatchObject({ pick: 'ok', answer: false });
    for (const model of [wrong, right]) {
      // Nothing runs along it: it is an answer, not a route.
      expect(model.routes).toEqual([
        {
          id: ANSWER_EDGE,
          part: 'out',
          position: 'side_control_top',
          technique: ASKED,
          preview: false,
          answer: true,
        },
      ]);
      expect(model.lines.some((line) => line.hidden)).toBe(false);
      expect(lineOf(model, ASKED).level).toBe(1);
      expect(techniqueOf(model, ASKED).toHidden).toBe(false);
    }
  });

  it('quiz: the same on the overview, where the lines are all there is to see', () => {
    // A position whose techniques all lead one way would name the answer on the
    // map (plan §2 P1 "ask before you show", §4.6).
    const h = started();
    h.dispatch({ type: 'quiz/start' });
    const q = h.state().quiz?.questions[0];
    if (q === undefined) throw new Error('quiz question expected');
    const before = bake({ ...h.state(), tier: 'map' });
    expect(before.lines.some((line) => line.a === q.pos)).toBe(true);
    for (const line of before.lines) expect(line.hidden, line.id).toBe(line.a === q.pos);
    // The pick shows them again, with the answer drawn.
    h.dispatch({ type: 'quiz/pick', positionId: q.answer });
    const after = bake({ ...h.state(), tier: 'map' });
    expect(after.lines.some((line) => line.hidden)).toBe(false);
  });

  it('focus: a ring on the focus node; outside the set nodes .15, lines .10', () => {
    for (const id of ['half_guard_bottom', 'dogfight']) {
      const h = started();
      h.dispatch({ type: 'focus/set', id });
      const model = bake(h.state());
      const set = focusSet(view, id, 1);
      for (const node of model.nodes) {
        expect(node.data.focus, node.id).toBe(node.id === id);
        expect(node.data.dim, node.id).toBe(set.nodes.has(node.id) ? null : DIM.node);
      }
      // A line is in it when one of its techniques is, with both its ends.
      for (const line of model.lines) {
        const taken = TECHNIQUES.some(
          (t) => t.parent === line.a && set.edges.has(`le_${t.id}__${line.b}`),
        );
        if (!taken) expect(line.level, line.id).toBe(DIM.edge);
      }
      expect(lineOf(model, 'dogfight').level).toBe(1);
      expect(positionOf(model, 'back_control').dim).toBeNull();
      expect(positionOf(model, 'standing').dim).toBe(DIM.node);
    }
  });

  it('focus: the technique in hand is the marked stop of its strip, selected or not', () => {
    const h = started();
    h.dispatch({ type: 'focus/set', id: 'dogfight' });
    const strip = (): string | null | undefined =>
      bake(h.state()).strips.find((s) => s.id === 'half_guard_bottom')?.mark;
    expect(h.state().selected).toBe('half_guard_bottom');
    expect(strip()).toBe('dogfight');
  });

  it('"Path to…": any station may be the end, so nothing is dimmed', () => {
    const h = started();
    h.dispatch({ type: 'focus/set', id: 'half_guard_bottom' });
    h.dispatch({ type: 'focus/pathTo', on: true });
    const model = bake(h.state());
    expect(model.nodes.every((node) => node.data.dim === null)).toBe(true);
    expect(positionOf(model, 'half_guard_bottom').focus).toBe(true);
  });

  it('path preview: the route is shown whole, flagged, and alone', () => {
    const h = started();
    h.dispatch({ type: 'focus/set', id: 'half_guard_bottom' });
    h.dispatch({ type: 'node/longPress', id: 'mount' });
    expect(h.state().pathPreview).toMatchObject({ from: 'half_guard_bottom', to: 'mount' });
    const model = bake(h.state());
    expect(model.routes.map((r) => r.id).sort()).toEqual(
      [
        'pe_half_guard_bottom__underhook_reversal',
        'le_underhook_reversal__side_control_top',
        'pe_side_control_top__mount_transition',
        'le_mount_transition__mount',
      ].sort(),
    );
    for (const route of model.routes) expect(route.preview, route.id).toBe(true);
    for (const id of ['underhook_reversal', 'mount_transition']) {
      expect(lineOf(model, id).level, id).toBe(1);
      expect(trackOf(model, id), id).toBe(1);
    }
    // Mount is two steps away, outside the focus set, but on the route: lit.
    expect(focusSet(view, 'half_guard_bottom', 1).nodes.has('mount')).toBe(false);
    expect(positionOf(model, 'mount').dim).toBeNull();
    expect(positionOf(model, 'standing').dim).toBe(DIM.node);
    // What else is around the focus waits until the path is put away.
    const route = new Set(['half_guard_bottom', 'underhook_reversal', 'side_control_top']);
    const beside = [...focusSet(view, 'half_guard_bottom', 1).nodes].filter((id) => !route.has(id));
    expect(beside.length).toBeGreaterThan(5);
    for (const node of model.nodes) {
      if (beside.includes(node.id)) expect(node.data.dim, node.id).toBe(DIM.node);
    }
    expect(trackOf(model, 'dogfight')).toBe(DIM.edge);
    h.dispatch({ type: 'preview/clear' });
    const focused = bake(h.state());
    expect(positionOf(focused, 'mount').dim).toBe(DIM.node);
    expect(techniqueOf(focused, 'dogfight').dim).toBeNull();
    expect(trackOf(focused, 'dogfight')).toBe(1);
  });

  it('filters bake the ladder levels; the Phase 1 `dimmed` flag is unchanged', () => {
    const filters = { search: '', conceptIds: ['solid_frames'], type: null };
    const model = bake(opened(['half_guard_bottom', 'single_leg_x', 'standing'], { filters }));
    expect(techniqueOf(model, 'dogfight')).toMatchObject({ dimmed: true, dim: DIM.node });
    expect(techniqueOf(model, 'knee_shield_recovery')).toMatchObject({ dimmed: false, dim: null });
    expect(positionOf(model, 'mount')).toMatchObject({ dimmed: true, dim: DIM.node });
    expect(positionOf(model, 'half_guard_bottom')).toMatchObject({ dimmed: false, dim: null });
  });

  it('modes compose on one ladder: the lowest level wins, never a product', () => {
    const h = started();
    h.dispatch({ type: 'focus/set', id: 'half_guard_bottom' });
    const s = { ...h.state(), filters: { search: '', conceptIds: ['solid_frames'], type: null } };
    const model = bake(s);
    // In focus but filtered out → the filter's .15; filtered in and focused → full.
    expect(techniqueOf(model, 'dogfight').dim).toBe(DIM.node);
    expect(techniqueOf(model, 'knee_shield_recovery').dim).toBeNull();
    // Out of focus AND filtered out → still .15, not .0225.
    expect(positionOf(model, 'mount').dim).toBe(DIM.node);
    // A selection recedes nothing more: the mode says what counts.
    for (const line of model.lines) expect([1, DIM.edge], line.id).toContain(line.level);
  });

  it('the trigger: the selected technique says when, under its name, at Detail only', () => {
    const when = (tier: ModelUi['tier'], selected: string | null, id = 'dogfight') =>
      techniqueOf(bake(opened(['half_guard_bottom'], { tier, selected })), id).when;
    expect(view.nodes.get('dogfight')?.trigger).toBeTruthy();
    expect(when('detail', 'dogfight')).toBe(view.nodes.get('dogfight')?.trigger);
    expect(when('detail', 'dogfight', 'entry_to_slx')).toBeNull();
    expect(when('region', 'dogfight')).toBeNull();
    expect(when('detail', null)).toBeNull();
  });

  it('says nothing more of a step being asked: not when, not its cue', () => {
    const s = { ...rehearsing().state(), selected: 'dogfight', tier: 'detail' as const };
    expect(techniqueOf(bake(s), 'dogfight')).toMatchObject({ when: null, description: null });
  });

  it('identity: chrome and mode bookkeeping the model does not read keep every object', () => {
    const h = started();
    h.dispatch({ type: 'recall/toggle' });
    h.dispatch({
      type: 'tour/start',
      startId: 'half_guard_bottom',
      targetId: 'back_control',
      origin: 'pick',
    });
    const cache = createModelCache();
    const s = h.state();
    const first = buildModel(view, s, NOW, cache);
    const tour = s.tour;
    if (tour === null) throw new Error('tour expected');
    const unrelated: GraphUi = {
      ...s,
      lens: true,
      quickNav: true,
      quickNavTab: 'tonight',
      menu: { id: 'standing' },
      history: ['standing', 'mount'],
      gradeSeq: s.gradeSeq + 3,
      intent: s.intent + 5,
      blooms: new Set(['dogfight']),
      recall: { ...s.recall, lastOutcome: 'Logged', lookupToasted: true },
      tour: {
        ...tour,
        pacing: { auto: true, seconds: 7 },
        paused: new Set(['video']),
        marks: new Map([['dogfight', 'hit']]),
        nudged: true,
      },
    };
    const second = buildModel(view, unrelated, NOW, cache);
    expect(second.nodes).toHaveLength(first.nodes.length);
    second.nodes.forEach((node, i) => expect(node, node.id).toBe(first.nodes[i]));
    expect(second.lines).toBe(first.lines);
    expect(second.strips).toBe(first.strips);
    expect(second.routes).toBe(first.routes);
  });

  it('identity: a mode change replaces only the nodes and lines it flags', () => {
    const h = rehearsing();
    const cache = createModelCache();
    const before = buildModel(view, h.state(), NOW, cache);
    h.dispatch({ type: 'tour/reveal' });
    const after = buildModel(view, h.state(), NOW, cache);
    const node = (m: GraphModel, id: string) => m.nodes.find((n) => n.id === id);
    expect(node(after, 'dogfight')).not.toBe(node(before, 'dogfight'));
    expect(node(after, 'entry_to_slx')).toBe(node(before, 'entry_to_slx'));
    expect(node(after, 'standing')).toBe(node(before, 'standing'));
    expect(lineOf(after, 'dogfight')).not.toBe(lineOf(before, 'dogfight'));
    expect(lineOf(after, 'entry_to_slx')).toBe(lineOf(before, 'entry_to_slx'));
    expect(after.routes).toBe(before.routes);
  });
});

describe('root mode classes (spec §3.0, GraphCanvas)', () => {
  it('none while idle, one per mode, in MODE_CLASSES order', () => {
    expect(modeClasses(INITIAL)).toEqual([]);
    expect(modeClasses({ ...INITIAL, recall: { ...INITIAL.recall, on: true } })).toEqual([
      'is-recall',
    ]);
    expect(modeClasses({ ...INITIAL, lens: true })).toEqual(['is-lens']);
    expect(modeClasses({ ...INITIAL, focus: { id: 'mount', degree: 1 } })).toEqual([
      'is-focus-mode',
    ]);
    expect(modeClasses({ ...INITIAL, tour: {} })).toEqual(['is-tour']);
    expect(modeClasses({ ...INITIAL, quiz: {} })).toEqual(['is-quiz']);
    const preview = { from: 'a', to: 'b', steps: [], reverse: false, adjacentEdge: null };
    expect(
      modeClasses({ ...INITIAL, focus: { id: 'a', degree: 1 }, pathPreview: preview, lens: true }),
    ).toEqual(['is-lens', 'is-focus-mode', 'is-preview']);
    expect(MODE_CLASSES).toEqual([
      'is-recall',
      'is-lens',
      'is-focus-mode',
      'is-tour',
      'is-quiz',
      'is-preview',
    ]);
  });
});

/**
 * A `.react-flow` root with MutationObserver semantics: every class write
 * queues ONE delivery per observer, as a microtask, and `setClassName` is what
 * React does to the wrapper when React Flow re-renders it by itself.
 */
function fakeFlowRoot(initial: string) {
  let tokens = initial.split(' ').filter((t) => t !== '');
  let writes = 0;
  const observers = new Set<{ callback: () => void; pending: boolean }>();
  const written = () => {
    writes += 1;
    for (const o of observers) {
      if (o.pending) continue;
      o.pending = true;
      queueMicrotask(() => {
        o.pending = false;
        if (observers.has(o)) o.callback();
      });
    }
  };
  const element = {
    classList: {
      contains: (name: string) => tokens.includes(name),
      add: (...names: string[]) => {
        tokens = [...tokens, ...names.filter((n) => !tokens.includes(n))];
        written();
      },
      remove: (...names: string[]) => {
        tokens = tokens.filter((t) => !names.includes(t));
        written();
      },
    },
    setClassName(value: string) {
      tokens = value.split(' ').filter((t) => t !== '');
      written();
    },
    get className() {
      return tokens.join(' ');
    },
  };
  type Root = typeof element;
  const options: MutationObserverInit[] = [];
  const Observer: ClassObserverCtor<Root> = class {
    private readonly entry: { callback: () => void; pending: boolean };
    constructor(callback: () => void) {
      this.entry = { callback, pending: false };
    }
    observe(_target: Root, init: MutationObserverInit) {
      options.push(init);
      observers.add(this.entry);
    }
    disconnect() {
      observers.delete(this.entry);
    }
  };
  return { element, Observer, options, writes: () => writes };
}

/** Lets every queued observer delivery (and the deliveries they queue) run. */
const flushMicrotasks = async () => {
  for (let i = 0; i < 10; i += 1) await Promise.resolve();
};

describe('root mode classes survive React Flow rewriting its className (GraphCanvas)', () => {
  it('applyModeClasses writes only the wrong mode classes and keeps every foreign class', () => {
    const root = fakeFlowRoot('react-flow dark g-crossfade is-lens');
    applyModeClasses(root.element, ['is-tour']);
    expect(root.element.className).toBe('react-flow dark g-crossfade is-tour');
    expect(root.writes()).toBe(2);
    applyModeClasses(root.element, ['is-tour']);
    expect(root.writes(), 'nothing to fix → no write').toBe(2);
    applyModeClasses(root.element, []);
    expect(root.element.className).toBe('react-flow dark g-crossfade');
  });

  it('an OS light/dark flip (colorMode="system") no longer strips the mode classes', async () => {
    const root = fakeFlowRoot('react-flow light');
    const wanted: readonly string[] = ['is-lens', 'is-tour'];
    applyModeClasses(root.element, wanted);
    keepModeClasses(root.element, () => wanted, root.Observer);
    expect(root.options).toEqual([{ attributes: true, attributeFilter: ['class'] }]);
    // React Flow's own matchMedia listener re-renders the wrapper: the whole
    // attribute is replaced and GraphCanvas does not render.
    root.element.setClassName('react-flow dark');
    expect(root.element.className).toBe('react-flow dark');
    await flushMicrotasks();
    expect(root.element.className).toBe('react-flow dark is-lens is-tour');
    // The keeper's own writes settle: one more delivery finds nothing to fix.
    const settled = root.writes();
    await flushMicrotasks();
    expect(root.writes()).toBe(settled);
    // And back to light.
    root.element.setClassName('react-flow light');
    await flushMicrotasks();
    expect(root.element.className).toBe('react-flow light is-lens is-tour');
  });

  it('restores what the store wants at delivery time, and stops once disconnected', async () => {
    const root = fakeFlowRoot('react-flow light');
    let wanted: readonly string[] = ['is-recall'];
    const release = keepModeClasses(root.element, () => wanted, root.Observer);
    wanted = ['is-quiz'];
    root.element.setClassName('react-flow dark');
    await flushMicrotasks();
    expect(root.element.className).toBe('react-flow dark is-quiz');
    release();
    root.element.setClassName('react-flow light');
    await flushMicrotasks();
    expect(root.element.className).toBe('react-flow light');
  });

  it('the camera’s reduced-motion crossfade survives an OS theme flip mid-fade (B8)', async () => {
    const root = fakeFlowRoot('react-flow light is-tour g-crossfade');
    let fading = true;
    const modes: readonly string[] = ['is-tour'];
    keepModeClasses(
      root.element,
      () => (fading ? [...modes, 'g-crossfade'] : modes),
      root.Observer,
    );
    // React Flow's own re-render on the flip replaces the whole attribute.
    root.element.setClassName('react-flow dark');
    await flushMicrotasks();
    expect(root.element.className).toBe('react-flow dark is-tour g-crossfade');
    // The driver's timer ends the fade: it drops the class, the keeper leaves it out.
    fading = false;
    root.element.classList.remove('g-crossfade');
    await flushMicrotasks();
    expect(root.element.className).toBe('react-flow dark is-tour');
    root.element.setClassName('react-flow light');
    await flushMicrotasks();
    expect(root.element.className).toBe('react-flow light is-tour');
    // The wiring: the driver raises `fading` around its class, GraphCanvas's keeper reads it.
    const graph = (rel: string): string =>
      readFileSync(
        fileURLToPath(new URL(`../src/app/screens/graph/${rel}`, import.meta.url)),
        'utf8',
      );
    const canvas = graph('GraphCanvas.tsx');
    expect(canvas).toContain(
      'fading.current ? [...modeOn.current, CROSSFADE_CLASS] : modeOn.current',
    );
    expect(canvas).toContain('fading={fading}');
    const driver = graph('motion/CameraDriver.tsx');
    expect(driver).toMatch(/fading\.current = true;[^}]*classList\.add\(CROSSFADE_CLASS\)/);
    expect(driver).toMatch(/fading\.current = false;\s*dom\.classList\.remove\(CROSSFADE_CLASS\)/);
  });

  it('GraphCanvas binds the keeper to the root and never hands the classes to React', () => {
    const source = readFileSync(
      fileURLToPath(new URL('../src/app/screens/graph/GraphCanvas.tsx', import.meta.url)),
      'utf8',
    );
    expect(source).toMatch(/keepModeClasses\(\s*element,[^;]*MutationObserver,?\s*\)/);
    const jsx = source.slice(source.indexOf('<ReactFlow<'), source.indexOf('</ReactFlow>'));
    // React Flow follows the APP's theme (E6, 2026-10-09): a forced Light or
    // Dark wins over the OS; only "System" lets its own matchMedia follow the
    // OS, like the app. The preference values are React Flow's own modes.
    expect(jsx).toContain('colorMode={colorMode}');
    expect(source).toContain('const colorMode = useTheme();');
    const modes: ColorMode[] = THEME_OPTIONS.map((option) => option.value);
    expect(modes.sort()).toEqual(['dark', 'light', 'system']);
    // A `className` prop would be rewritten on every mode change and strip the
    // camera's imperative `.g-crossfade`.
    expect(jsx).not.toMatch(/^\s*className=/m);
  });
});

describe('--g-free-bottom (Wedges): the camera free rect’s bottom inset', () => {
  const H = 780; // the 390×844 phone's stage under the toolbar band

  it('equals where freeRect stops, for every detent, on the phone and on desktop', () => {
    for (const isDesktop of [false, true]) {
      // Nothing, a sheet, a card of so many px (dock.ts).
      for (const cover of [null, 'peek', 'half', 'full', 40, 268] as const) {
        const free = freeRect({ w: 390, h: H }, { cover, isDesktop, topPx: 56 });
        expect(freeBottomPx(H, cover, isDesktop), `${cover} ${isDesktop}`).toBe(
          H - (free.y + free.h),
        );
      }
    }
  });

  it('is what covers the phone’s bottom, never under the band of the pills', () => {
    expect(freeBottomPx(H, 'half', false)).toBe(sheetInsetPx('half', H));
    expect(freeBottomPx(H, 'full', false)).toBe(sheetInsetPx('full', H));
    expect(freeBottomPx(H, 'peek', false)).toBe(
      Math.max(sheetInsetPx('peek', H), CHROME_BOTTOM_PX),
    );
    expect(freeBottomPx(H, null, false)).toBe(CHROME_BOTTOM_PX);
    expect(freeBottomPx(H, 214, false)).toBe(214);
    expect(freeBottomPx(H, 20, false)).toBe(CHROME_BOTTOM_PX);
    // Desktop: the side panel holds them all; only the pills' band is reserved.
    expect(freeBottomPx(H, null, true)).toBe(CHROME_BOTTOM_PX);
    // An unmeasured stage writes 0 (the tokens.css default).
    expect(freeBottomPx(0, 'half', false)).toBe(0);
  });

  it('--g-sheet-lift: the pills rise over a sheet at peek, and only there', () => {
    expect(sheetLiftPx('peek', false)).toBe(SHEET_INSET.peek);
    for (const cover of [null, 'half', 'full', 214] as const)
      expect(sheetLiftPx(cover, false)).toBe(0);
    expect(sheetLiftPx('peek', true)).toBe(0);
  });
});

// ─── Map-tier mount cap (plan §5.3 as amended by §9 #3 / Phase 1 C8) ─────────

describe('Map tier mounts technique nodes only up to MAP_MOUNT_MAX (80)', () => {
  // The seed's 43 techniques plus 38 in `standing`: 81 with every cluster mounted.
  const base = seed.techniques.find((t) => t.position_id === 'standing');
  if (base === undefined) throw new Error('a standing technique expected');
  const withExtra = (n: number): GraphView =>
    buildGraphView({
      positions: seed.positions,
      techniques: [
        ...seed.techniques,
        ...Array.from({ length: n }, (_, i) => ({
          ...base,
          id: `cap_extra_${i}`,
          name: `Cap Extra ${i}`,
          leads_to: null,
          sort_order: 1000 + i,
        })),
      ],
      srsRows: seed.srs_state,
      concepts: seed.concepts,
      links: seed.technique_concepts,
      nowIso: NOW,
    });
  const big = withExtra(38);
  const all = new Set(big.positionIds);
  const techniques = (m: GraphModel) => m.nodes.filter((n) => n.type === 'technique');

  it('counts what the mounted clusters would emit', () => {
    expect(MAP_MOUNT_MAX).toBe(80);
    expect(mountedTechniqueCount(big, all)).toBe(81);
    expect(mountedTechniqueCount(big, new Set())).toBe(0);
    expect(mountedTechniqueCount(big, new Set(['standing']))).toBe(
      big.nodes.get('standing')?.children.length,
    );
  });

  it('81 mounted at Map: no technique node; the lines and the strips are all still drawn', () => {
    const model = buildModel(big, ui({ mounted: all, expanded: all, tier: 'map' }), NOW);
    const near = buildModel(big, ui({ mounted: all, expanded: all, tier: 'region' }), NOW);
    expect(techniques(model)).toEqual([]);
    expect(model.nodes).toHaveLength(big.positionIds.length);
    expect(model.lines).toEqual(near.lines);
    expect(model.strips).toEqual(near.strips);
    expect(model.strips).toHaveLength(big.positionIds.length);
  });

  it('80 mounted at Map: every one stays mounted (CSS-hidden, inert — C8)', () => {
    const eighty = withExtra(37);
    const mounted = new Set(eighty.positionIds);
    expect(mountedTechniqueCount(eighty, mounted)).toBe(80);
    const model = buildModel(eighty, ui({ mounted, expanded: mounted, tier: 'map' }), NOW);
    expect(techniques(model)).toHaveLength(80);
  });

  it('the cap is Map-only: 81 mounted at Region / Detail emit every one', () => {
    for (const tier of ['region', 'detail'] as const) {
      const model = buildModel(big, ui({ mounted: all, expanded: all, tier }), NOW);
      expect(techniques(model), tier).toHaveLength(81);
    }
  });
});

// ─── The graph's clock is the shared wall clock (plan §5.3 / §4.4) ──────────

describe('a clock-only rebuild (useWallClock tick, no Dexie write)', () => {
  const rows: GraphRows = {
    positions: seed.positions,
    techniques: seed.techniques,
    srsRows: seed.srs_state,
    concepts: seed.concepts,
    links: seed.technique_concepts,
  };
  const TECH = 'dogfight';
  const POS = 'half_guard_bottom';
  const seedRow = seed.srs_state.find((r) => r.technique_id === TECH);
  if (seedRow === undefined) throw new Error(`${TECH}: seed srs row expected`);
  // Reviewed a week before NOW with a 10-day interval: not due at NOW, due at +4 days.
  const srs: SrsStateRow[] = [
    ...seed.srs_state.filter((r) => r.technique_id !== TECH),
    {
      ...seedRow,
      ease_factor: 2.5,
      interval_days: 10,
      repetitions: 3,
      last_review: '2026-07-02T12:00:00.000Z',
      next_review: '2026-07-12T12:00:00.000Z',
    },
  ];
  const reviewed: GraphRows = { ...rows, srsRows: srs };
  const LATER = '2026-07-13T00:05:00.000Z'; // past local midnight, past next_review

  it('flips dueToday, the position due count and the fade — structure unchanged', () => {
    const today = graphViewAt(reviewed, NOW);
    const tomorrow = graphViewAt(reviewed, LATER);
    expect(today.nodes.get(TECH)?.srs?.dueToday).toBe(false);
    expect(tomorrow.nodes.get(TECH)?.srs?.dueToday).toBe(true);
    // No reconcile: the rebuild is an encoding change only.
    expect(structureKey(tomorrow)).toBe(structureKey(today));

    const mounted = new Set([POS]);
    const at = (v: GraphView, nowIso: string) =>
      buildModel(v, ui({ mounted, expanded: mounted }), nowIso);
    const node = (m: GraphModel, id: string) => m.nodes.find((n) => n.id === id);
    const before = at(today, NOW);
    const after = at(tomorrow, LATER);
    const disc = (m: GraphModel) => node(m, TECH)?.data as TechniqueNodeData;
    const station = (m: GraphModel) => node(m, POS)?.data as PositionNodeData;
    expect(disc(before).due).toBe(false);
    expect(disc(after).due).toBe(true);
    expect(station(after).dueCount).toBe(station(before).dueCount + 1);
    // Retrievability decays with the clock (opacity channel).
    expect(disc(after).alpha).toBeLessThan(disc(before).alpha);
  });

  it('the same rows at the same instant rebuild to an equal view', () => {
    expect(structureKey(graphViewAt(rows, NOW))).toBe(structureKey(view));
    expect(graphViewAt(rows, NOW).nodes.get(TECH)?.srs).toEqual(view.nodes.get(TECH)?.srs);
  });
});
