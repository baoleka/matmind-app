/**
 * [F6a] Graph screen logic tests (SPEC §7): view-model derivation, worst-child
 * SRS aggregation, the filters and how they combine, the lists, chain route
 * building over shared findChain, deep-link hash parsing. Pure modules only,
 * no DOM. The React Flow map's own suites are tests/graph-*.test.ts(x) and
 * tests/map-*.test.ts(x), its search tests/map-search.test.tsx.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { LAYER_NAMES } from '../src/shared/constants';
import { worstSrsStatus } from '../src/shared/srs';
import type {
  ConceptRow,
  MediaRow,
  PositionRow,
  SrsStateRow,
  TechniqueConceptRow,
  TechniqueRow,
} from '../src/shared/types';
import { buildGraphView, type GraphView } from '../src/app/screens/graph/graphData';
import {
  buildChainRoute,
  chainHighlight,
  composedMatchIds,
  conceptMatchIds,
  idFromHash,
  normalizeConceptIds,
  parentsToExpand,
  positionAggregates,
  sameConceptIds,
  typeMatchIds,
  visibleTechniqueIds,
  type AppliedFilters,
} from '../src/app/screens/graph/graphLogic';
import { quickNavGroups, quickNavItems } from '../src/app/screens/graph/learn/lists';
import { entryKind, listDir } from './helpers/walk';

const NOW = '2026-07-08T12:00:00.000Z';
const T0 = '2026-01-01T00:00:00.000Z';

function position(id: string, name: string, sortOrder: number, type = 'top'): PositionRow {
  return {
    id,
    name,
    kind: 'position',
    type,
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

function srs(techniqueId: string, overrides: Partial<SrsStateRow> = {}): SrsStateRow {
  return {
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
    updated_at: T0,
    ...overrides,
  };
}

function concept(id: string, name: string, layer: number, universal: 0 | 1): ConceptRow {
  return {
    id,
    name,
    layer,
    universal,
    description: `${name} description`,
    updated_at: T0,
    deleted_at: null,
  };
}

function link(techniqueId: string, conceptId: string, deleted = false): TechniqueConceptRow {
  return {
    technique_id: techniqueId,
    concept_id: conceptId,
    updated_at: T0,
    deleted_at: deleted ? T0 : null,
  };
}

function fixtureView(): GraphView {
  const positions = [
    position('standing', 'Standing', 0),
    position('closed_guard', 'Closed Guard', 1, 'guard'),
    position('side_control', 'Side Control', 2),
    position('mount', 'Mount', 3),
  ];
  const techniques = [
    technique('double_leg', 'standing', 'Double Leg', 0, {
      leads_to: 'Side Control',
      priority: 1,
      trigger: 'Opponent stands square',
      cue: 'Change levels',
    }),
    technique('armbar', 'closed_guard', 'Armbar', 0, {
      type: 'submission',
      notes_md: '- Control the wrist\n- **If opponent stacks:** hips out',
    }),
    technique('scissor_sweep', 'closed_guard', 'Scissor Sweep', 1, {
      type: 'sweep',
      leads_to: 'Mount',
      priority: 1,
    }),
    technique('collar_choke', 'closed_guard', 'Collar Choke', 2, {
      type: 'submission',
      gi_only: 1,
    }),
    technique('mount_transition', 'side_control', 'Mount Transition', 0, {
      leads_to: 'Mount',
      priority: 2,
    }),
    technique('americana', 'side_control', 'Americana', 1, {
      type: 'submission',
      leads_to: 'Turtle', // implicit position — never declared
    }),
    technique('kimura', 'closed_guard', 'Kimura', 3, {
      type: 'submission',
      in_gameplan: 0, // notes-only — must be graph material NOWHERE (shared prepare)
    }),
  ];
  const srsRows = [
    srs('double_leg', {
      repetitions: 5,
      interval_days: 30,
      next_review: '2026-08-01T00:00:00.000Z',
    }),
    srs('armbar', {
      repetitions: 3,
      interval_days: 10,
      ease_factor: 2.3,
      next_review: '2026-07-01T00:00:00.000Z',
    }),
    srs('scissor_sweep', {
      repetitions: 0,
      ease_factor: 1.5,
      next_review: '2026-07-01T00:00:00.000Z',
    }),
    srs('collar_choke', {
      repetitions: 2,
      interval_days: 3,
      ease_factor: 1.7,
      next_review: '2026-07-10T00:00:00.000Z',
    }),
    srs('mount_transition', {
      repetitions: 4,
      interval_days: 8,
      next_review: '2026-07-12T00:00:00.000Z',
    }),
    // americana: NO srs row on purpose (LEFT JOIN → new + due today, §3)
  ];
  const concepts = [concept('frame_theory', 'Frame Theory', 3, 0), concept('base', 'Base', 1, 1)];
  const links = [
    link('armbar', 'frame_theory'),
    link('scissor_sweep', 'frame_theory'),
    link('americana', 'base'),
    link('collar_choke', 'frame_theory', true), // tombstoned — must not count
  ];
  const media = [
    mediaRow('01M1', 'technique', 'armbar'),
    mediaRow('01M2', 'position', 'closed_guard'),
    mediaRow('01M3', 'technique', 'scissor_sweep', true), // tombstoned — no badge
  ];
  return buildGraphView({ positions, techniques, srsRows, concepts, links, media, nowIso: NOW });
}

function mediaRow(
  id: string,
  ownerKind: 'position' | 'technique',
  ownerId: string,
  deleted = false,
): MediaRow {
  return {
    id,
    owner_kind: ownerKind,
    owner_id: ownerId,
    provider: 'youtube',
    provider_id: 'dQw4w9WgXcQ',
    url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    title: '',
    sort_order: 0,
    created_at: NOW,
    updated_at: NOW,
    deleted_at: deleted ? NOW : null,
  };
}

describe('buildGraphView', () => {
  const view = fixtureView();

  it('builds node info with parents, children and siblings', () => {
    const guard = view.nodes.get('closed_guard');
    expect(guard?.kind).toBe('position');
    expect(guard?.children).toEqual(['armbar', 'scissor_sweep', 'collar_choke']);

    const sweep = view.nodes.get('scissor_sweep');
    expect(sweep?.parent).toBe('closed_guard');
    expect(sweep?.children).toEqual(['mount']);
    expect(sweep?.siblings).toEqual(['armbar', 'collar_choke']);
  });

  it('keeps the legacy " · gi" label suffix on gi-only techniques', () => {
    const node = view.elements.find((e) => !('source' in e.data) && e.data.id === 'collar_choke');
    const label = node !== undefined && 'label' in node.data ? node.data.label : undefined;
    expect(label).toBe('Collar Choke · gi');
    expect(view.nodes.get('collar_choke')?.giOnly).toBe(true);
  });

  it('flags hasVideo from live media rows only, per owner kind', () => {
    expect(view.nodes.get('armbar')?.hasVideo).toBe(true);
    expect(view.nodes.get('closed_guard')?.hasVideo).toBe(true);
    expect(view.nodes.get('scissor_sweep')?.hasVideo).toBe(false); // tombstoned
    expect(view.nodes.get('collar_choke')?.hasVideo).toBe(false);
  });

  it('no source file holds a raw NUL byte: git would diff it as binary and grep skip it (B9)', () => {
    // graphData.ts's video-owner keys held three; `\u0000` escapes them (as d55a5c5
    // did for src/shared/graph.ts and scripts/migrate/migrate.ts).
    const root = fileURLToPath(new URL('..', import.meta.url));
    const offenders: string[] = [];
    const walk = (dir: string): void => {
      for (const name of listDir(join(root, dir))) {
        const rel = join(dir, name);
        const kind = entryKind(join(root, rel));
        if (kind === null) continue;
        if (kind === 'dir') walk(rel);
        else if (/\.(ts|tsx|mts|mjs|js|css|html|sql)$/.test(name)) {
          if (readFileSync(join(root, rel)).includes(0)) offenders.push(rel);
        }
      }
    };
    for (const dir of ['src', 'scripts', 'tests', 'migrations']) walk(dir);
    expect(offenders).toEqual([]);
  });

  it('derives SRS info; a missing srs row is new AND due today', () => {
    expect(view.nodes.get('armbar')?.srs?.status).toBe('due');
    expect(view.nodes.get('double_leg')?.srs?.status).toBe('mastered');
    expect(view.nodes.get('collar_choke')?.srs?.status).toBe('learning');
    expect(view.nodes.get('mount_transition')?.srs?.status).toBe('reviewing');
    // new BEATS due (§8) even though next_review is in the past
    expect(view.nodes.get('scissor_sweep')?.srs?.status).toBe('new');
    const americana = view.nodes.get('americana');
    expect(americana?.srs?.status).toBe('new');
    expect(americana?.srs?.dueToday).toBe(true);
    expect(americana?.srs?.nextReview).toBeNull();
  });

  it('collects concepts with live-link node lists (tombstones excluded)', () => {
    const frame = view.concepts.find((c) => c.id === 'frame_theory');
    expect(frame?.nodes).toEqual(['armbar', 'scissor_sweep']);
    expect(frame?.universal).toBe(false);
    const base = view.concepts.find((c) => c.id === 'base');
    expect(base?.universal).toBe(true);
    expect(view.nodes.get('armbar')?.conceptNames).toEqual(['Frame Theory']);
    expect(view.nodes.get('collar_choke')?.conceptNames).toEqual([]);
  });

  it('includes implicit leads_to positions in positionIds only', () => {
    expect(view.positionIds).toContain('turtle');
    expect(view.nodes.has('turtle')).toBe(false);
  });

  it('excludes non-gameplan techniques from elements AND node info (shared prepare)', () => {
    // buildGraphView derives its material from graph.ts prepare(), so the
    // nodes map can never disagree with the cy elements about what exists.
    expect(view.nodes.has('kimura')).toBe(false);
    const touchesKimura = view.elements.some(
      (e) =>
        e.data.id === 'kimura' ||
        ('source' in e.data && (e.data.source === 'kimura' || e.data.target === 'kimura')),
    );
    expect(touchesKimura).toBe(false);
    expect(view.nodes.get('closed_guard')?.children).not.toContain('kimura');
  });
});

describe('SRS aggregation (shared worst-child severity, srs.ts)', () => {
  const view = fixtureView();

  it('ranks due > new > learning > reviewing > mastered', () => {
    expect(worstSrsStatus(['mastered', 'reviewing'])).toBe('reviewing');
    expect(worstSrsStatus(['mastered', 'learning', 'reviewing'])).toBe('learning');
    expect(worstSrsStatus(['new', 'learning'])).toBe('new');
    expect(worstSrsStatus(['due', 'new', 'mastered'])).toBe('due');
    expect(worstSrsStatus([])).toBeNull();
  });

  it('aggregates per position', () => {
    const aggregates = positionAggregates(view.nodes);
    expect(aggregates.get('closed_guard')).toBe('due'); // armbar is due
    expect(aggregates.get('standing')).toBe('mastered');
    expect(aggregates.get('side_control')).toBe('new'); // americana has no row
    expect(aggregates.has('mount')).toBe(false); // no techniques
  });
});

describe('filters (legacy _js_search_filter)', () => {
  const view = fixtureView();

  it('type filter matches node type exactly', () => {
    const subs = typeMatchIds('submission', view.nodes);
    expect([...subs].sort()).toEqual(['americana', 'armbar', 'collar_choke']);
  });

  it('concept filter returns the tagged technique ids', () => {
    expect([...conceptMatchIds(['frame_theory'], view.concepts)].sort()).toEqual([
      'armbar',
      'scissor_sweep',
    ]);
    expect(conceptMatchIds(['missing'], view.concepts).size).toBe(0);
    expect(conceptMatchIds([], view.concepts).size).toBe(0);
  });

  it('several concepts return the UNION of their tagged ids (P2-T8, spec §3.13)', () => {
    // frame_theory {armbar, scissor_sweep} ∪ base {americana}; the intersection is empty.
    expect([...conceptMatchIds(['frame_theory', 'base'], view.concepts)].sort()).toEqual([
      'americana',
      'armbar',
      'scissor_sweep',
    ]);
    // Order-free, and an unknown id contributes nothing (it never empties the rest).
    expect([...conceptMatchIds(['base', 'missing', 'frame_theory'], view.concepts)].sort()).toEqual(
      ['americana', 'armbar', 'scissor_sweep'],
    );
    // A tombstoned tag is not a match under any selection.
    expect(conceptMatchIds(['frame_theory', 'base'], view.concepts).has('collar_choke')).toBe(
      false,
    );
  });

  it('normalizeConceptIds sorts by code unit, de-duplicates and drops blanks', () => {
    expect(normalizeConceptIds([])).toEqual([]);
    expect(normalizeConceptIds(['b', 'a', 'b', '', 'a'])).toEqual(['a', 'b']);
    // Code-unit order, not locale order: '_' (0x5F) sorts after 'Z' and before 'a'.
    expect(normalizeConceptIds(['a', '_x', 'Z', '3_joint_rule'])).toEqual([
      '3_joint_rule',
      'Z',
      '_x',
      'a',
    ]);
    expect(sameConceptIds(['a', 'b'], ['a', 'b'])).toBe(true);
    expect(sameConceptIds(['a', 'b'], ['a'])).toBe(false);
    expect(sameConceptIds([], [])).toBe(true);
  });

  it('parentsToExpand lists collapsed parents of matches', () => {
    const collapsed = new Set(['standing', 'closed_guard', 'side_control', 'mount']);
    expect(parentsToExpand(new Set(['armbar']), view.nodes, collapsed)).toEqual(['closed_guard']);
    expect(parentsToExpand(new Set(['closed_guard']), view.nodes, collapsed)).toEqual([]);
    expect(parentsToExpand(new Set(['armbar']), view.nodes, new Set())).toEqual([]);
  });
});

describe('composed filter arbitration (single dimmed channel)', () => {
  const view = fixtureView();
  const none: AppliedFilters = { found: null, conceptIds: [], type: null };
  const compose = (overrides: Partial<AppliedFilters>) =>
    composedMatchIds({ ...none, ...overrides }, view.nodes, view.concepts);
  /** What the search answered (MapSearch.tsx). */
  const ARM: ReadonlySet<string> = new Set(['armbar']);
  const SCISSOR: ReadonlySet<string> = new Set(['scissor_sweep']);

  it('is null when no filter is active (no words: nothing found, nothing dimmed)', () => {
    expect(compose({})).toBeNull();
    expect(compose({ found: null })).toBeNull();
    // Words that find nothing are a filter: everything dims.
    expect(compose({ found: new Set() })?.size).toBe(0);
  });

  it('passes a single active filter through unchanged', () => {
    expect([...(compose({ found: ARM }) ?? [])]).toEqual(['armbar']);
    expect([...(compose({ conceptIds: ['frame_theory'] }) ?? [])].sort()).toEqual([
      'armbar',
      'scissor_sweep',
    ]);
    expect([...(compose({ type: 'submission' }) ?? [])].sort()).toEqual([
      'americana',
      'armbar',
      'collar_choke',
    ]);
  });

  it('intersects every active filter', () => {
    // concept {armbar, scissor_sweep} ∩ type submission {americana, armbar, collar_choke}
    expect([...(compose({ conceptIds: ['frame_theory'], type: 'submission' }) ?? [])]).toEqual([
      'armbar',
    ]);
    // all three at once
    expect([
      ...(compose({ found: ARM, conceptIds: ['frame_theory'], type: 'submission' }) ?? []),
    ]).toEqual(['armbar']);
  });

  describe('several concepts (P2-T8): concept-UNION ∩ search ∩ type', () => {
    const both = ['base', 'frame_theory'];

    it('two concepts light their union, never their (empty) intersection', () => {
      expect([...(compose({ conceptIds: both }) ?? [])].sort()).toEqual([
        'americana',
        'armbar',
        'scissor_sweep',
      ]);
    });

    it('the union is ONE term, intersected with type', () => {
      // {americana, armbar, scissor_sweep} ∩ submission {americana, armbar, collar_choke}
      expect([...(compose({ conceptIds: both, type: 'submission' }) ?? [])].sort()).toEqual([
        'americana',
        'armbar',
      ]);
    });

    it('the union is ONE term, intersected with search', () => {
      expect([...(compose({ found: ARM, conceptIds: both }) ?? [])]).toEqual(['armbar']);
      expect([...(compose({ found: ARM, conceptIds: both, type: 'submission' }) ?? [])]).toEqual([
        'armbar',
      ]);
      expect(compose({ found: SCISSOR, conceptIds: both, type: 'submission' })?.size).toBe(0);
    });

    it('adding a concept never narrows what stays lit (for every filter mix)', () => {
      const mixes: Partial<AppliedFilters>[] = [
        {},
        { type: 'submission' },
        { found: ARM },
        { found: new Set(['americana', 'armbar', 'double_leg']), type: 'submission' },
      ];
      for (const mix of mixes) {
        const one = compose({ ...mix, conceptIds: ['frame_theory'] }) ?? new Set<string>();
        const two = compose({ ...mix, conceptIds: both }) ?? new Set<string>();
        for (const id of one) expect(two.has(id)).toBe(true);
      }
    });

    it('[] is inactive: search / type pass through exactly as with no concept', () => {
      expect(compose({ conceptIds: [] })).toBeNull();
      expect([...(compose({ conceptIds: [], type: 'submission' }) ?? [])].sort()).toEqual(
        [...(compose({ type: 'submission' }) ?? [])].sort(),
      );
    });
  });

  it('yields an EMPTY set (dim everything), not null, on disjoint filters', () => {
    const disjoint = compose({ found: SCISSOR, type: 'submission' });
    expect(disjoint).not.toBeNull();
    expect(disjoint?.size).toBe(0);
  });
});

describe('sheet sibling-swipe ring (graph-visible techniques)', () => {
  it('collects exactly the option node ids from the view', () => {
    const view = fixtureView();
    expect([...visibleTechniqueIds(view.nodes)].sort()).toEqual([
      'americana',
      'armbar',
      'collar_choke',
      'double_leg',
      'mount_transition',
      'scissor_sweep',
    ]);
  });
});

describe('quick-nav lists (legacy _js_quick_nav)', () => {
  const view = fixtureView();

  it('due: dueToday techniques sorted by next_review, most overdue first', () => {
    const ids = quickNavItems('due', view.nodes).map((n) => n.id);
    // americana has no srs row (sorts first), armbar/scissor share a date
    expect(ids).toEqual(['americana', 'armbar', 'scissor_sweep']);
  });

  it('weak: ease < 2.0 excluding new, ascending ease', () => {
    const ids = quickNavItems('weak', view.nodes).map((n) => n.id);
    // scissor_sweep has ease 1.5 but status new → excluded
    expect(ids).toEqual(['collar_choke']);
  });

  it('new: not yet studied techniques', () => {
    const ids = quickNavItems('new', view.nodes).map((n) => n.id);
    expect(ids).toEqual(['scissor_sweep', 'americana']);
  });

  it('agame: priority-1 techniques', () => {
    const ids = quickNavItems('agame', view.nodes).map((n) => n.id);
    expect(ids).toEqual(['double_leg', 'scissor_sweep']);
  });

  it('nogi: techniques excluding gi-only', () => {
    const ids = quickNavItems('nogi', view.nodes).map((n) => n.id);
    expect(ids).not.toContain('collar_choke');
    expect(ids).toContain('double_leg');
    expect(ids).toContain('americana');
  });

  it('all: grouped by position in graph order', () => {
    const groups = quickNavGroups(view.nodes);
    expect(groups.map((g) => g.positionId)).toEqual([
      'standing',
      'closed_guard',
      'side_control',
      'mount',
    ]);
    expect(groups[1]?.items.map((i) => i.id)).toEqual(['armbar', 'scissor_sweep', 'collar_choke']);
  });
});

describe('chain player route (shared findChain, §7 weights)', () => {
  const view = fixtureView();

  it('builds one step per technique with from-position and leads target', () => {
    const route = buildChainRoute('standing', 'mount', view.elements, view.nodes);
    expect(route.kind).toBe('ok');
    if (route.kind !== 'ok') return;
    expect(route.steps).toEqual([
      { pos: 'standing', tech: 'double_leg', next: 'side_control' },
      { pos: 'side_control', tech: 'mount_transition', next: 'mount' },
    ]);
  });

  it('reports unreachable targets and same-position picks', () => {
    expect(buildChainRoute('mount', 'standing', view.elements, view.nodes).kind).toBe('no-route');
    expect(buildChainRoute('standing', 'standing', view.elements, view.nodes).kind).toBe(
      'adjacent',
    );
  });

  it('highlight covers path nodes plus the deterministic pe_/le_ edge ids', () => {
    const route = buildChainRoute('standing', 'mount', view.elements, view.nodes);
    if (route.kind !== 'ok') throw new Error('expected route');
    const highlight = chainHighlight('standing', route.steps);
    expect([...highlight.nodeIds].sort()).toEqual([
      'double_leg',
      'mount',
      'mount_transition',
      'side_control',
      'standing',
    ]);
    expect([...highlight.edgeIds].sort()).toEqual([
      'le_double_leg__side_control',
      'le_mount_transition__mount',
      'pe_side_control__mount_transition',
      'pe_standing__double_leg',
    ]);
  });
});

describe('deep-link hash parsing (nav.ts safeDecodeId)', () => {
  it('returns the raw id, decoding percent-escapes when present', () => {
    expect(idFromHash('#entry_to_slx')).toBe('entry_to_slx');
    expect(idFromHash('entry_to_slx')).toBe('entry_to_slx');
    expect(idFromHash('#entry_from_half_guard_/_failed_butterfly')).toBe(
      'entry_from_half_guard_/_failed_butterfly',
    );
    expect(idFromHash('#stance_%26_grip_fighting')).toBe('stance_&_grip_fighting');
    expect(idFromHash('')).toBe('');
    // malformed escapes must not throw
    expect(idFromHash('#bad%zz')).toBe('bad%zz');
  });
});

describe('concept layer names (toolbar uses the shared taxonomy)', () => {
  it('covers layers 1-12 so seeded layers 9-12 are never mislabeled "Layer N"', () => {
    for (let layer = 1; layer <= 12; layer += 1) {
      expect(LAYER_NAMES[layer], `layer ${layer}`).toBeTypeOf('string');
    }
    expect(LAYER_NAMES[9]).toBe('Training');
    expect(LAYER_NAMES[12]).toBe('Long Game');
  });
});
