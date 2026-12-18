/**
 * F1 tests — graph element derivation, meta-edges (legacy derive_meta_edges
 * port) and chain-player routing weights (SPEC §7, §10).
 */
import { describe, expect, it } from 'vitest';
import { buildElements, deriveMetaEdges, findChain } from '../src/shared/graph';
import type { GraphEdge, GraphElement, GraphNode } from '../src/shared/graph';
import type { PositionRow, TechniqueRow } from '../src/shared/types';

const NOW = '2026-07-09T10:00:00.000Z';

function position(overrides: Partial<PositionRow> & { id: string; name: string }): PositionRow {
  return {
    kind: 'position',
    type: null,
    notes_md: '',
    sort_order: 0,
    created_at: NOW,
    updated_at: NOW,
    deleted_at: null,
    ...overrides,
  };
}

function technique(
  overrides: Partial<TechniqueRow> & { id: string; name: string; position_id: string },
): TechniqueRow {
  return {
    type: null,
    leads_to: null,
    trigger: null,
    priority: null,
    cue: null,
    gi_only: 0,
    in_gameplan: 1,
    notes_md: '',
    sort_order: 0,
    created_at: NOW,
    updated_at: NOW,
    deleted_at: null,
    ...overrides,
  };
}

function nodes(elements: readonly GraphElement[]): GraphNode[] {
  return elements.filter((element): element is GraphNode => !('source' in element.data));
}

function edges(elements: readonly GraphElement[]): GraphEdge[] {
  return elements.filter((element): element is GraphEdge => 'source' in element.data);
}

const positions = [
  position({ id: 'half_guard_bottom', name: 'Half Guard Bottom', type: 'bottom', sort_order: 0 }),
  position({ id: 'single_leg_x', name: 'Single Leg X', type: 'guard', sort_order: 1 }),
  position({ id: 'de_la_riva', name: 'De La Riva', type: 'guard', sort_order: 2 }),
];

const techniques = [
  technique({
    id: 'entry_to_slx',
    name: 'Entry to SLX',
    position_id: 'half_guard_bottom',
    type: 'transition',
    leads_to: 'Single Leg X',
    priority: 1,
    sort_order: 0,
  }),
  technique({
    id: 'old_school_sweep',
    name: 'Old School Sweep',
    position_id: 'half_guard_bottom',
    type: 'sweep',
    leads_to: 'Single Leg X',
    priority: 2,
    sort_order: 1,
  }),
  technique({
    id: 'classic_sweep',
    name: 'Classic Sweep',
    position_id: 'single_leg_x',
    type: 'sweep',
    leads_to: 'Top Position', // undeclared → implicit position node
    sort_order: 0,
  }),
  technique({
    id: 'sleeve_sweep',
    name: 'Sleeve Sweep',
    position_id: 'single_leg_x',
    type: 'sweep',
    gi_only: 1,
    sort_order: 1,
  }),
  technique({
    id: 'entry_to_slx__de_la_riva',
    name: 'Entry to SLX',
    position_id: 'de_la_riva',
    leads_to: 'single_leg_x', // already-sanitized id — must also resolve
    priority: 2,
    sort_order: 0,
  }),
];

describe('buildElements', () => {
  const elements = buildElements(positions, techniques);

  it('emits position and option nodes with legacy data fields', () => {
    const byId = new Map(nodes(elements).map((node) => [node.data.id, node.data]));
    expect(byId.get('half_guard_bottom')).toMatchObject({
      kind: 'position',
      label: 'Half Guard Bottom',
      type: 'bottom',
    });
    expect(byId.get('entry_to_slx')).toMatchObject({
      kind: 'option',
      parent: 'half_guard_bottom',
      type: 'transition',
      priority: 1,
      giOnly: false,
    });
  });

  it('suffixes gi-only labels with " · gi" (legacy)', () => {
    const sleeve = nodes(elements).find((node) => node.data.id === 'sleeve_sweep');
    expect(sleeve?.data.label).toBe('Sleeve Sweep · gi');
  });

  it('creates an implicit position node for undeclared leads_to targets', () => {
    const implicit = nodes(elements).find((node) => node.data.id === 'top_position');
    expect(implicit?.data).toMatchObject({ kind: 'position', label: 'Top Position', type: 'top' });
  });

  it('emits parent and leads edges with legacy ids and priorities', () => {
    const byId = new Map(edges(elements).map((edge) => [edge.data.id, edge.data]));
    expect(byId.get('pe_half_guard_bottom__entry_to_slx')).toMatchObject({
      kind: 'parent',
      source: 'half_guard_bottom',
      target: 'entry_to_slx',
      priority: 1,
    });
    expect(byId.get('le_entry_to_slx__single_leg_x')).toMatchObject({
      kind: 'leads',
      source: 'entry_to_slx',
      target: 'single_leg_x',
      priority: 1,
    });
    // Missing priority defaults to 2 on edges (legacy `priority or 2`).
    expect(byId.get('pe_single_leg_x__classic_sweep')?.priority).toBe(2);
  });

  it('excludes thematic positions, tombstones and in_gameplan=0 techniques', () => {
    const extraPositions = [
      ...positions,
      position({ id: 'competition', name: 'Competition', kind: 'thematic' }),
      position({ id: 'mount', name: 'Mount', deleted_at: NOW }),
    ];
    const extraTechniques = [
      ...techniques,
      technique({ id: 'comp_notes', name: 'Comp Notes', position_id: 'competition' }),
      technique({ id: 'gone', name: 'Gone', position_id: 'half_guard_bottom', deleted_at: NOW }),
      technique({
        id: 'orphan_notes',
        name: 'Orphan Notes',
        position_id: 'half_guard_bottom',
        in_gameplan: 0,
      }),
    ];
    const ids = new Set(
      buildElements(extraPositions, extraTechniques).map((element) => element.data.id),
    );
    expect(ids.has('competition')).toBe(false);
    expect(ids.has('comp_notes')).toBe(false);
    expect(ids.has('mount')).toBe(false);
    expect(ids.has('gone')).toBe(false);
    expect(ids.has('orphan_notes')).toBe(false);
    expect(ids.has('entry_to_slx')).toBe(true);
  });
});

describe('deriveMetaEdges (legacy port)', () => {
  it('dedupes position→position, counting leads and keeping min priority', () => {
    const meta = deriveMetaEdges(positions, techniques);
    const hgToSlx = meta.find((edge) => edge.data.id === 'me_half_guard_bottom__single_leg_x');
    expect(hgToSlx?.data).toMatchObject({
      source: 'half_guard_bottom',
      target: 'single_leg_x',
      kind: 'meta',
      count: 2,
      minPriority: 1,
      priority: 1,
      via: ['entry_to_slx', 'old_school_sweep'],
    });
    // One per (source, target) pair.
    expect(meta).toHaveLength(3);
    expect(meta.map((edge) => edge.data.id).sort()).toEqual([
      'me_de_la_riva__single_leg_x',
      'me_half_guard_bottom__single_leg_x',
      'me_single_leg_x__top_position',
    ]);
  });
});

describe('findChain (§7 chain player)', () => {
  const elements = buildElements(positions, techniques);

  it('routes between positions and returns the technique steps', () => {
    expect(findChain('half_guard_bottom', 'single_leg_x', elements)).toEqual(['entry_to_slx']);
    expect(findChain('half_guard_bottom', 'top_position', elements)).toEqual([
      'entry_to_slx',
      'classic_sweep',
    ]);
  });

  it('prefers priority-1 techniques (weight 1 vs 2)', () => {
    // Both entry_to_slx (p1) and old_school_sweep (p2) reach single_leg_x;
    // the A-game route must win: 1+1 = 2 vs 2+2 = 4.
    expect(findChain('half_guard_bottom', 'single_leg_x', elements)).toEqual(['entry_to_slx']);
  });

  it('never routes over meta edges', () => {
    const isolated = [
      position({ id: 'a', name: 'A' }),
      position({ id: 'b', name: 'B', sort_order: 1 }),
    ];
    const metaOnly: GraphElement[] = [
      ...buildElements(isolated, []),
      { data: { id: 'me_a__b', source: 'a', target: 'b', kind: 'meta', count: 1 } },
    ];
    expect(findChain('a', 'b', metaOnly)).toBeNull();
  });

  it('returns null for unreachable or unknown endpoints', () => {
    // leads edges are directed: nothing points back to half_guard_bottom.
    expect(findChain('single_leg_x', 'half_guard_bottom', elements)).toBeNull();
    expect(findChain('half_guard_bottom', 'nope', elements)).toBeNull();
  });

  it('returns [] for a degenerate same-position request', () => {
    expect(findChain('single_leg_x', 'single_leg_x', elements)).toEqual([]);
  });
});
