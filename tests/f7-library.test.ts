/**
 * F7 tests: Library pure logic (SPEC §7) — URL encode/decode safety, creation
 * id derivation with `_2` collision suffixing, technique row ordering, gi
 * suffix, the type chip's tone, concept layer grouping + search, and
 * concept tag diffing.
 */
import { describe, expect, it } from 'vitest';
import type { PositionListEntry } from '../src/app/db/repo';
import { REFERENCE_TYPE } from '../src/shared/reviewCard';
import type { ConceptRow, PositionRow, TechniqueRow } from '../src/shared/types';
import {
  choiceToPriority,
  compareTechniqueRows,
  deriveNewId,
  diffConceptTags,
  editorTypeState,
  editorTypeValue,
  entryState,
  groupConceptsByLayer,
  groupPositions,
  hasEntryFlag,
  initialLeadsToValue,
  LIBRARY_SORTS,
  libraryPositionPath,
  listSearch,
  paneScrollTarget,
  parseLibrarySort,
  positionRowLine,
  priorityToChoice,
  safeDecode,
  sortPositions,
  sortTechniqueRows,
  techniqueDisplayName,
  techniqueEditPath,
  techniquePath,
  withoutEditorParams,
  withParam,
} from '../src/app/screens/library/libraryLogic';

const T0 = '2026-07-01T10:00:00.000Z';

function technique(over: Partial<TechniqueRow>): TechniqueRow {
  return {
    id: 'x',
    position_id: 'p',
    name: 'x',
    type: null,
    leads_to: null,
    trigger: null,
    priority: null,
    cue: null,
    gi_only: 0,
    in_gameplan: 1,
    notes_md: '',
    sort_order: 0,
    created_at: T0,
    updated_at: T0,
    deleted_at: null,
    ...over,
  };
}

function concept(id: string, layer: number, over: Partial<ConceptRow> = {}): ConceptRow {
  return {
    id,
    name: id,
    layer,
    universal: 0,
    description: '',
    updated_at: T0,
    deleted_at: null,
    ...over,
  };
}

function position(id: string, over: Partial<PositionRow> = {}): PositionRow {
  return {
    id,
    name: id,
    kind: 'position',
    type: null,
    notes_md: '',
    sort_order: 0,
    created_at: T0,
    updated_at: T0,
    deleted_at: null,
    ...over,
  };
}

function entry(row: PositionRow, over: Partial<Omit<PositionListEntry, 'position'>> = {}) {
  return { position: row, techniqueCount: 0, dueCount: 0, marks: [], ...over };
}

// ─── URL safety (§7) ─────────────────────────────────────────────────────────

// The graph fragment's decoder (`idFromHash`). Route params are NOT decoded
// with it: the router hands them decoded (tests/route-param-ids.test.tsx).
describe('safeDecode', () => {
  it('decodes percent-encoded ids', () => {
    expect(safeDecode('entry_from_half_guard_%2F_failed_butterfly')).toBe(
      'entry_from_half_guard_/_failed_butterfly',
    );
    expect(safeDecode('stance_%26_grip_fighting')).toBe('stance_&_grip_fighting');
  });

  it('is a no-op on ids holding no escape', () => {
    expect(safeDecode('entry_from_half_guard_/_failed_butterfly')).toBe(
      'entry_from_half_guard_/_failed_butterfly',
    );
    expect(safeDecode('3_joint_rule')).toBe('3_joint_rule');
  });

  it('falls back to the raw value on invalid percent sequences', () => {
    expect(safeDecode('100%_pass')).toBe('100%_pass');
  });
});

describe('link builders', () => {
  it('encode ids containing /, &, .', () => {
    expect(libraryPositionPath('de_la_riva')).toBe('/library/de_la_riva');
    expect(techniquePath('entry_from_half_guard_/_failed_butterfly')).toBe(
      '/technique/entry_from_half_guard_%2F_failed_butterfly',
    );
    expect(techniquePath('stance_&_grip_fighting')).toBe('/technique/stance_%26_grip_fighting');
  });

  it('editor deep link encodes both ids', () => {
    expect(techniqueEditPath('half guard/top', 'a&b')).toBe(
      '/library/half%20guard%2Ftop?edit=a%26b',
    );
  });

  it('round-trips through decode', () => {
    const id = 'entry_from_half_guard_/_failed_butterfly';
    const encoded = techniquePath(id).slice('/technique/'.length);
    expect(safeDecode(encoded)).toBe(id);
  });
});

// ─── Creation id derivation (§7: only creation derives ids) ─────────────────

describe('deriveNewId', () => {
  it('sanitizes like the legacy sanitize_id', () => {
    expect(deriveNewId('Knee Cut Pass', new Set())).toBe('knee_cut_pass');
    expect(deriveNewId("Snake D'Own-There", new Set())).toBe('snake_down_there');
    expect(deriveNewId('Stance & Grip Fighting', new Set())).toBe('stance_&_grip_fighting');
    expect(deriveNewId('3 Joint Rule', new Set())).toBe('3_joint_rule');
  });

  it('appends _2 on collision', () => {
    expect(deriveNewId('Knee Cut', new Set(['knee_cut']))).toBe('knee_cut_2');
  });

  it('keeps counting past _2', () => {
    expect(deriveNewId('Knee Cut', new Set(['knee_cut', 'knee_cut_2']))).toBe('knee_cut_3');
  });

  it('collides against tombstoned ids too (the caller passes ALL ids)', () => {
    // takenIds includes tombstones by contract — same call shape.
    expect(deriveNewId('Entry to SLX', new Set(['entry_to_slx']))).toBe('entry_to_slx_2');
  });

  it('trims and rejects blank names with an empty id', () => {
    expect(deriveNewId('  Arm Bar  ', new Set())).toBe('arm_bar');
    expect(deriveNewId('   ', new Set())).toBe('');
  });
});

// ─── Row presentation ────────────────────────────────────────────────────────

describe('technique row ordering', () => {
  it('orders priority (null last) → sort_order → name', () => {
    const rows = [
      technique({ id: 'c', name: 'C no priority', priority: null, sort_order: 0 }),
      technique({ id: 'b', name: 'B backup', priority: 2, sort_order: 5 }),
      technique({ id: 'a', name: 'A game', priority: 1, sort_order: 9 }),
      technique({ id: 'd', name: 'D backup earlier', priority: 2, sort_order: 1 }),
    ];
    expect(sortTechniqueRows(rows).map((r) => r.id)).toEqual(['a', 'd', 'b', 'c']);
  });

  it('ties on priority+sort_order break by name', () => {
    const a = technique({ id: '1', name: 'Arm drag' });
    const z = technique({ id: '2', name: 'Zercher' });
    expect(compareTechniqueRows(z, a)).toBeGreaterThan(0);
    expect(compareTechniqueRows(a, z)).toBeLessThan(0);
  });

  it('does not mutate the input', () => {
    const rows = [technique({ id: 'b', name: 'b' }), technique({ id: 'a', name: 'a' })];
    sortTechniqueRows(rows);
    expect(rows.map((r) => r.id)).toEqual(['b', 'a']);
  });
});

describe('gi suffix', () => {
  it('appends "· gi" for gi-only techniques (legacy gi handling)', () => {
    expect(techniqueDisplayName(technique({ name: 'Loop Choke', gi_only: 1 }))).toBe(
      'Loop Choke · gi',
    );
    expect(techniqueDisplayName(technique({ name: 'Heel Hook', gi_only: 0 }))).toBe('Heel Hook');
  });
});

// ─── Leads-to select init (fix 1: migrated rows store raw NAMES) ─────────────

describe('initialLeadsToValue', () => {
  const positionIds = new Set(['side_control_top', 'single_leg_x']);

  it('resolves migrated raw NAMES to the matching position id', () => {
    // Regression: 'Side Control Top' used to fall back to "Nowhere/terminal"
    // in the select because the options hold ids, not names.
    expect(initialLeadsToValue('Side Control Top', positionIds)).toEqual({
      value: 'side_control_top',
      implicit: false,
    });
  });

  it('passes position ids through unchanged (sanitizeId is idempotent)', () => {
    expect(initialLeadsToValue('single_leg_x', positionIds)).toEqual({
      value: 'single_leg_x',
      implicit: false,
    });
  });

  it('keeps the raw value, flagged implicit, when no position row matches', () => {
    // The editor shows it as a disabled-but-selected "Turtle (implicit)"
    // option; an untouched save round-trips the raw value unchanged.
    expect(initialLeadsToValue('Turtle', positionIds)).toEqual({
      value: 'Turtle',
      implicit: true,
    });
  });

  it('maps null/blank to the none option', () => {
    expect(initialLeadsToValue(null, positionIds)).toEqual({ value: '', implicit: false });
    expect(initialLeadsToValue('', positionIds)).toEqual({ value: '', implicit: false });
  });
});

describe('the "Review card" switch (item 3: reference pages, SPEC §3 / §7)', () => {
  it('a reference page starts with the switch off and a blank Type select', () => {
    expect(editorTypeState(REFERENCE_TYPE)).toEqual({ reviewCard: false, type: '' });
  });

  it('anything else starts on, with its type (null → blank; a custom type kept)', () => {
    expect(editorTypeState('sweep')).toEqual({ reviewCard: true, type: 'sweep' });
    expect(editorTypeState(null)).toEqual({ reviewCard: true, type: '' });
    expect(editorTypeState('Reference')).toEqual({ reviewCard: true, type: 'Reference' });
  });

  it('off writes exactly the sentinel, whatever the hidden select holds', () => {
    expect(editorTypeValue({ reviewCard: false, type: 'sweep' })).toBe(REFERENCE_TYPE);
    expect(editorTypeValue({ reviewCard: false, type: '' })).toBe('reference');
  });

  it("on writes the select's value, blank → null", () => {
    expect(editorTypeValue({ reviewCard: true, type: 'pass' })).toBe('pass');
    expect(editorTypeValue({ reviewCard: true, type: '' })).toBeNull();
  });

  it('round trips: a card switched off then on keeps its type; a page switched on starts untyped', () => {
    const card = editorTypeState('escape');
    expect(editorTypeValue({ ...card, reviewCard: false })).toBe(REFERENCE_TYPE);
    expect(editorTypeValue({ ...card, reviewCard: true })).toBe('escape');
    const page = editorTypeState(REFERENCE_TYPE);
    expect(editorTypeValue(page)).toBe(REFERENCE_TYPE);
    expect(editorTypeValue({ ...page, reviewCard: true })).toBeNull();
  });
});

describe('priority choice mapping', () => {
  it('round-trips 1 / 2 / null', () => {
    expect(choiceToPriority(priorityToChoice(1))).toBe(1);
    expect(choiceToPriority(priorityToChoice(2))).toBe(2);
    expect(choiceToPriority(priorityToChoice(null))).toBeNull();
  });

  it('treats out-of-range priorities as none', () => {
    expect(priorityToChoice(3)).toBe('none');
    expect(priorityToChoice(0)).toBe('none');
  });
});

// ─── Concept picker helpers ──────────────────────────────────────────────────

describe('groupConceptsByLayer', () => {
  const concepts = [
    concept('frames', 2, { name: 'Frames' }),
    concept('base', 1, { name: 'Base' }),
    concept('angles', 1, { name: 'Angles' }),
    concept('last_mile_problem', 8, {
      name: 'Last Mile Problem',
      description: 'Finishing mechanics after control',
    }),
  ];

  it('groups by ascending layer with names sorted within a layer', () => {
    const groups = groupConceptsByLayer(concepts);
    expect(groups.map((g) => g.layer)).toEqual([1, 2, 8]);
    expect(groups[0]?.concepts.map((c) => c.id)).toEqual(['angles', 'base']);
  });

  it('filters case-insensitively on name and description, dropping empty layers', () => {
    const byName = groupConceptsByLayer(concepts, 'FRAME');
    expect(byName).toHaveLength(1);
    expect(byName[0]?.concepts.map((c) => c.id)).toEqual(['frames']);

    const byDescription = groupConceptsByLayer(concepts, 'finishing');
    expect(byDescription).toHaveLength(1);
    expect(byDescription[0]?.concepts.map((c) => c.id)).toEqual(['last_mile_problem']);
  });

  it('returns nothing when the query matches nothing', () => {
    expect(groupConceptsByLayer(concepts, 'zzz')).toEqual([]);
  });
});

describe('diffConceptTags', () => {
  it('computes adds and removes between the initial and draft sets', () => {
    const diff = diffConceptTags(['a', 'b'], ['b', 'c']);
    expect(diff.add).toEqual(['c']);
    expect(diff.remove).toEqual(['a']);
  });

  it('is empty when nothing changed', () => {
    expect(diffConceptTags(['a'], ['a'])).toEqual({ add: [], remove: [] });
    expect(diffConceptTags([], [])).toEqual({ add: [], remove: [] });
  });

  it('diffs the draft against the MOUNT-TIME baseline so concurrent remote adds survive (fix 2)', () => {
    // Editor mounts with links {a}; baseline snapshots {a}. While it is open,
    // another device links 'b' (live prop becomes {a, b}) and the user tags
    // 'c' locally. Diffing draft {a, c} vs the baseline touches only 'c' —
    // 'b' is never seen, so it cannot be tombstoned. (The old code diffed
    // against the LIVE prop, producing remove: [] add: ['c'] only by luck of
    // ordering — with the prop updated it produced remove: ['b'].)
    const baseline = ['a'];
    const draft = ['a', 'c'];
    expect(diffConceptTags(baseline, draft)).toEqual({ add: ['c'], remove: [] });
    // What the bug did: the live prop as "initial" marks 'b' for removal.
    expect(diffConceptTags(['a', 'b'], draft)).toEqual({ add: ['c'], remove: ['b'] });
  });
});

// ─── The list's order and its sections ───────────────────────────────────────

describe('parseLibrarySort', () => {
  it('parses the four orders, each in words; anything else is yours', () => {
    expect(LIBRARY_SORTS).toEqual([
      { value: 'default', label: 'Your order' },
      { value: 'name', label: 'A–Z' },
      { value: 'due', label: 'Most due' },
      { value: 'recent', label: 'Recently edited' },
    ]);
    for (const mode of ['default', 'name', 'due', 'recent'] as const) {
      expect(parseLibrarySort(mode)).toBe(mode);
    }
    expect(parseLibrarySort(null)).toBe('default');
    expect(parseLibrarySort('')).toBe('default');
    expect(parseLibrarySort('DUE')).toBe('default');
    expect(parseLibrarySort('toString')).toBe('default');
  });
});

describe('sortPositions', () => {
  const a = entry(
    position('a', { name: 'Zeta', sort_order: 0, updated_at: '2026-07-01T00:00:00Z' }),
    {
      dueCount: 1,
    },
  );
  const b = entry(
    position('b', { name: 'Alpha', sort_order: 1, updated_at: '2026-09-01T00:00:00Z' }),
    {
      dueCount: 5,
    },
  );
  const c = entry(
    position('c', { name: 'Mid', sort_order: 1, updated_at: '2026-08-01T00:00:00Z' }),
    {
      dueCount: 5,
    },
  );
  const d = entry(position('d', { name: 'Beta', sort_order: 2, updated_at: '' }), { dueCount: 0 });
  const ids = (list: readonly PositionListEntry[]) => list.map((e) => e.position.id);

  it('default = sort_order, then name — a stable no-op on the repo order', () => {
    const sorted = [a, b, c, d];
    expect(ids(sortPositions(sorted, 'default'))).toEqual(['a', 'b', 'c', 'd']);
    expect(ids(sortPositions([d, c, b, a], 'default'))).toEqual(['a', 'b', 'c', 'd']);
  });

  it('name = A–Z only', () => {
    expect(ids(sortPositions([a, b, c, d], 'name'))).toEqual(['b', 'd', 'c', 'a']);
  });

  it('due = most due first, ties in the default order', () => {
    expect(ids(sortPositions([d, c, b, a], 'due'))).toEqual(['b', 'c', 'a', 'd']);
  });

  it('recent = latest updated_at first, a missing one last', () => {
    const missing = entry(
      Object.assign(position('n', { name: 'Null', sort_order: 3 }), { updated_at: null }),
    );
    expect(ids(sortPositions([d, missing, a, c, b], 'recent'))).toEqual(['b', 'c', 'a', 'd', 'n']);
  });

  it('returns a new array and never mutates its input', () => {
    const input = [d, c, b, a];
    const before = ids(input);
    for (const mode of ['default', 'name', 'due', 'recent'] as const) {
      const out = sortPositions(input, mode);
      expect(out).not.toBe(input);
      expect(ids(input)).toEqual(before);
    }
  });

  it('is deterministic (same input, same output)', () => {
    for (const mode of ['default', 'name', 'due', 'recent'] as const) {
      expect(ids(sortPositions([c, a, d, b], mode))).toEqual(
        ids(sortPositions([c, a, d, b], mode)),
      );
    }
  });
});

describe('groupPositions', () => {
  const rows = [
    entry(position('t1', { name: 'Thematic One', kind: 'thematic', sort_order: 1 })),
    entry(position('p2', { name: 'Guard Two', type: 'guard', sort_order: 2 }), { dueCount: 3 }),
    entry(position('t3', { name: 'Guard Notes', kind: 'thematic', sort_order: 3 }), {
      dueCount: 9,
    }),
    entry(position('p4', { name: 'Guard Four', type: 'guard', sort_order: 4 }), { dueCount: 7 }),
    entry(position('p5', { name: 'Mount', type: 'top', sort_order: 5 })),
  ];
  const shape = (
    entries: readonly PositionListEntry[],
    mode: Parameters<typeof sortPositions>[1],
  ) =>
    groupPositions(entries, mode).map(({ label, entries: list }) => [
      label,
      ...list.map((e) => e.position.id),
    ]);

  it('positions, then thematic notes, every entry once', () => {
    expect(shape(rows, 'default')).toEqual([
      ['Positions', 'p2', 'p4', 'p5'],
      ['Thematic notes', 't1', 't3'],
    ]);
  });

  it('each section in the chosen order: an order never mixes the two', () => {
    expect(shape(rows, 'due')).toEqual([
      ['Positions', 'p4', 'p2', 'p5'],
      ['Thematic notes', 't3', 't1'],
    ]);
    expect(shape(rows, 'name')).toEqual([
      ['Positions', 'p4', 'p2', 'p5'],
      ['Thematic notes', 't3', 't1'],
    ]);
  });

  it('a section with nothing in it is left out', () => {
    expect(shape(rows.slice(0, 1), 'default')).toEqual([['Thematic notes', 't1']]);
    expect(shape([], 'default')).toEqual([]);
  });

  it('never mutates its input', () => {
    const before = rows.map((e) => e.position.id);
    groupPositions(rows, 'due');
    expect(rows.map((e) => e.position.id)).toEqual(before);
  });
});

describe('positionRowLine', () => {
  it('counts techniques, agreed', () => {
    expect(positionRowLine(0)).toBe('No techniques yet');
    expect(positionRowLine(1)).toBe('1 technique');
    expect(positionRowLine(12)).toBe('12 techniques');
  });
});

describe('paneScrollTarget (D-4: the two-pane detail keeps its place per entry)', () => {
  it('a POP returns to the offset the entry was left at', () => {
    expect(paneScrollTarget('POP', 348, null, 'single_leg_x')).toBe(348);
    expect(paneScrollTarget('POP', 348, 'half_guard', 'single_leg_x')).toBe(348);
    expect(paneScrollTarget('POP', 0, 'single_leg_x', 'single_leg_x')).toBe(0);
  });

  it('a POP with nothing saved: the top for another position, else left alone', () => {
    expect(paneScrollTarget('POP', undefined, 'half_guard', 'single_leg_x')).toBe(0);
    expect(paneScrollTarget('POP', undefined, null, 'single_leg_x')).toBe(0);
    expect(paneScrollTarget('POP', undefined, 'single_leg_x', 'single_leg_x')).toBeNull();
  });

  it('a PUSH / REPLACE never restores: a new position (or a new pane) starts at the top', () => {
    expect(paneScrollTarget('PUSH', 348, 'half_guard', 'single_leg_x')).toBe(0);
    expect(paneScrollTarget('PUSH', undefined, null, 'single_leg_x')).toBe(0);
    expect(paneScrollTarget('REPLACE', undefined, '', 'single_leg_x')).toBe(0);
  });

  it('the same position (an editor, the sort, a new query) keeps the pane where it is', () => {
    expect(paneScrollTarget('PUSH', undefined, 'single_leg_x', 'single_leg_x')).toBeNull();
    expect(paneScrollTarget('REPLACE', 348, 'single_leg_x', 'single_leg_x')).toBeNull();
    expect(paneScrollTarget('PUSH', undefined, '', '')).toBeNull();
  });
});

describe('Library URL + router state', () => {
  it('withParam sets, replaces and removes a key on a copy', () => {
    const base = new URLSearchParams('q=half&sort=due');
    expect(withParam(base, 'sort', 'name').toString()).toBe('q=half&sort=name');
    expect(withParam(base, 'sort', null).toString()).toBe('q=half');
    expect(withParam(base, 'q', '').toString()).toBe('sort=due');
    expect(withParam(base, 'q', 'a&b/c %').get('q')).toBe('a&b/c %');
    expect(base.toString()).toBe('q=half&sort=due');
  });

  it('withoutEditorParams strips new / edit / editpos and keeps the list state', () => {
    const base = new URLSearchParams('q=half&new=1&edit=a%26b&editpos=1&sort=name');
    expect(withoutEditorParams(base).toString()).toBe('q=half&sort=name');
  });

  it('listSearch keeps only ?q= and ?sort= (encoded), or nothing', () => {
    expect(listSearch(new URLSearchParams('edit=x&q=de la riva&sort=due'))).toBe(
      '?q=de+la+riva&sort=due',
    );
    expect(listSearch(new URLSearchParams('q=&edit=x'))).toBe('');
    expect(listSearch(new URLSearchParams(''))).toBe('');
  });

  it('entry flags round-trip through router state, and nothing else carries them', () => {
    expect(hasEntryFlag(entryState('libraryList'), 'libraryList')).toBe(true);
    expect(hasEntryFlag(entryState('libraryList'), 'libraryEditor')).toBe(false);
    expect(hasEntryFlag(entryState('libraryEditor'), 'libraryEditor')).toBe(true);
    expect(hasEntryFlag(null, 'libraryList')).toBe(false);
    expect(hasEntryFlag({ libraryList: 'yes' }, 'libraryList')).toBe(false);
    expect(hasEntryFlag({ techniqueEditorPrefill: {} }, 'libraryEditor')).toBe(false);
  });
});
