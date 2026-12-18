/**
 * F10 migration tests (SPEC §12) — pure logic plus a full buildSeed run
 * against the REAL legacy sources at ~/bjj-study-tools (read-only).
 */

import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  buildSeed,
  parisNaiveToUtc,
  parisNaiveToUtcOrNull,
  parseConceptsMd,
  parseNotesFile,
  seedToSql,
  LEGACY_DIR,
  type MigrationInputs,
  type MigrationReport,
  type Seed,
} from '../scripts/migrate/migrate';
import { conceptId } from '../src/shared/ids';

// ─── Timezone conversion (§12.6) ─────────────────────────────────────────────

describe('parisNaiveToUtc', () => {
  it('converts CEST (summer, UTC+2) and preserves microseconds verbatim', () => {
    expect(parisNaiveToUtc('2026-04-01T00:42:34.836142')).toBe('2026-03-31T22:42:34.836142Z');
  });

  it('converts CET (winter, UTC+1)', () => {
    expect(parisNaiveToUtc('2026-01-15T10:00:00')).toBe('2026-01-15T09:00:00Z');
  });

  it('handles whole-second timestamps without a fraction', () => {
    expect(parisNaiveToUtc('2025-07-08T23:59:59')).toBe('2025-07-08T21:59:59Z');
  });

  it('crosses a date boundary backwards', () => {
    expect(parisNaiveToUtc('2026-06-01T01:30:00.5')).toBe('2026-05-31T23:30:00.5Z');
  });

  it('is deterministic for DST edge cases (spring-forward gap)', () => {
    // 2026-03-29 02:30 does not exist in Paris (02:00 -> 03:00); the
    // conversion must still return a stable, parseable UTC instant.
    const converted = parisNaiveToUtc('2026-03-29T02:30:00');
    expect(converted).toMatch(/^2026-03-29T0[01]:30:00Z$/);
    expect(parisNaiveToUtc('2026-03-29T02:30:00')).toBe(converted);
  });

  it('passes through null via the nullable helper', () => {
    expect(parisNaiveToUtcOrNull(null)).toBeNull();
    expect(parisNaiveToUtcOrNull('2026-04-01T00:00:00')).toBe('2026-03-31T22:00:00Z');
  });

  it('rejects garbage', () => {
    expect(() => parisNaiveToUtc('yesterday')).toThrow(/unparseable/);
  });
});

// ─── Notes H1/H2 split (legacy parse_notes_file semantics) ───────────────────

describe('parseNotesFile', () => {
  it('splits H1 intro and H2 sections, keeping H3+ inside the section body', () => {
    const parsed = parseNotesFile(
      '# My Position\n\nintro text\n\n## First Move\n\nbody one\n\n### Detail\n\nnested\n\n## Second-Move\n\nbody two\n',
    );
    expect(parsed).not.toBeNull();
    expect(parsed?.positionName).toBe('My Position');
    expect(parsed?.intro).toBe('intro text');
    expect(parsed?.sections.map((s) => s.id)).toEqual(['first_move', 'second_move']);
    expect(parsed?.sections[0]?.content).toBe('body one\n\n### Detail\n\nnested');
    expect(parsed?.sections[1]?.content).toBe('body two');
  });

  it('returns null without an H1 and empty intro when H2 follows H1 directly', () => {
    expect(parseNotesFile('no headings here')).toBeNull();
    const parsed = parseNotesFile('# P\n## S\ncontent');
    expect(parsed?.intro).toBe('');
    expect(parsed?.sections[0]?.content).toBe('content');
  });
});

// ─── Concepts markdown (§12.5) ───────────────────────────────────────────────

describe('parseConceptsMd', () => {
  it('maps H2 "Layer N — Title" to layer and normalizes concept names to ids', () => {
    const concepts = parseConceptsMd(
      '# Concepts\n\n## Layer 4 — Base and Posture\n\n### Frames vs. Hooks\n\ndesc a\n\n## Layer 12 — Long Rounds\n\n### Finishing Details\n\ndesc b\n',
    );
    expect(concepts).toEqual([
      { id: 'frames_vs_hooks', name: 'Frames vs. Hooks', layer: 4, description: 'desc a' },
      { id: 'finishing_details', name: 'Finishing Details', layer: 12, description: 'desc b' },
    ]);
  });

  it('hard-errors on a non-layer H2', () => {
    expect(() => parseConceptsMd('## Not a layer\n### X\nbody')).toThrow(/Layer/);
  });
});

// ─── seed.sql generation ─────────────────────────────────────────────────────

describe('seedToSql', () => {
  it('escapes quotes, assigns monotonic seqs, and bumps change_seq', () => {
    const sql = seedToSql({
      positions: [
        {
          id: 'x',
          name: "O'Neil's Spot",
          kind: 'position',
          type: null,
          notes_md: 'a; b\nc',
          sort_order: 0,
          created_at: '2026-01-01T00:00:00.000Z',
          updated_at: '2026-01-01T00:00:00.000Z',
          deleted_at: null,
        },
      ],
      techniques: [],
      concepts: [],
      technique_concepts: [],
      srs_state: [],
      review_log: [],
    });
    expect(sql).toContain("'O''Neil''s Spot'");
    expect(sql).toContain('NULL');
    expect(sql).toMatch(/VALUES \('x',[\s\S]*?, 1\);/);
    expect(sql).toContain("MAX(CAST(value AS INTEGER), 1) AS TEXT) WHERE key = 'change_seq'");
  });
});

// ─── Full run against the real legacy data (§12 named cases) ─────────────────

const legacyAvailable = existsSync(path.join(LEGACY_DIR, 'gameplan', 'gameplan.yaml'));

/** The real legacy sources, and a minimal legacy dump (read by the suite below, in its hook). */
function legacyInputs(): MigrationInputs {
  return {
    gameplanYaml: readFileSync(path.join(LEGACY_DIR, 'gameplan', 'gameplan.yaml'), 'utf8'),
    conceptsYaml: readFileSync(path.join(LEGACY_DIR, 'gameplan', 'concepts.yaml'), 'utf8'),
    conceptsMd: readFileSync(path.join(LEGACY_DIR, 'notes', 'concepts.md'), 'utf8'),
    noteFiles: [
      'back-control.md',
      'butterfly-guard.md',
      'closed-guard.md',
      'competition.md',
      'de-la-riva.md',
      'escapes.md',
      'guard-passing.md',
      'half-guard.md',
      'headquarters.md',
      'mount.md',
      'north-south.md',
      'octopus-guard.md',
      'side-control.md',
      'single-leg-x.md',
      'standing.md',
      'turtle.md',
    ].map((name) => ({
      name,
      text: readFileSync(path.join(LEGACY_DIR, 'notes', name), 'utf8'),
    })),
    // A minimal but real-shaped legacy dump: the collided-card join cases.
    legacyDb: {
      cards: [
        {
          id: 1,
          source_file: 'half-guard.md',
          section_id: 'entry_to_slx',
          technique_name: 'Entry to SLX',
          position_name: 'Half Guard',
          ease_factor: 2.6,
          interval_days: 3,
          repetitions: 1,
          next_review: '2026-04-04T10:00:00.123456',
          last_review: '2026-04-01T10:00:00',
          created_at: '2026-04-01T00:42:34.836142',
        },
        {
          id: 2,
          source_file: 'de-la-riva.md',
          section_id: 'entry_to_slx',
          technique_name: 'Entry to SLX',
          position_name: 'De La Riva',
          ease_factor: 2.5,
          interval_days: 0,
          repetitions: 0,
          next_review: '2026-04-01T00:42:34.836142',
          last_review: null,
          created_at: '2026-04-01T00:42:34.836142',
        },
      ],
      review_log: [{ id: 1, card_id: 1, quality: 4, reviewed_at: '2026-04-01T10:00:00' }],
    },
    now: '2026-07-09T00:00:00.000Z',
  };
}

describe.runIf(legacyAvailable)('buildSeed on the real legacy sources', () => {
  // Read in a hook: vitest runs this body while collecting, even when it
  // skips the suite, so a read here failed the whole file without the
  // legacy checkout.
  let inputs: MigrationInputs;
  let seed: Seed;
  let report: MigrationReport;
  beforeAll(() => {
    inputs = legacyInputs();
    ({ seed, report } = buildSeed(inputs));
  });
  const technique = (id: string) => seed.techniques.find((t) => t.id === id);

  it('creates 13 gameplan positions + exactly the 4 qualifying thematics', () => {
    expect(report.counts.gameplanPositions).toBe(13);
    expect(report.thematicPositionsCreated.map((t) => t.id).sort()).toEqual([
      'competition_&_progression',
      'escapes',
      'guard_passing',
      'octopus_guard',
    ]);
  });

  it('does NOT create ghost positions for half-guard.md / turtle.md / side-control.md', () => {
    const ids = new Set(seed.positions.map((p) => p.id));
    expect(ids.has('half_guard')).toBe(false);
    expect(ids.has('turtle')).toBe(false);
    expect(ids.has('side_control')).toBe(false);
    expect(report.unmatched.noteFilesWithoutPosition.sort()).toEqual([
      'half-guard.md',
      'side-control.md',
      'turtle.md',
    ]);
  });

  it('produces 43 gameplan + 36 orphan techniques = 79', () => {
    expect(report.counts.gameplanTechniques).toBe(43);
    expect(report.counts.orphanTechniques).toBe(36);
    expect(seed.techniques).toHaveLength(79);
  });

  it('entry_to_slx: Half Guard Bottom keeps the bare id, De La Riva is suffixed', () => {
    expect(technique('entry_to_slx')?.position_id).toBe('half_guard_bottom');
    expect(technique('entry_to_slx__de_la_riva')?.position_id).toBe('de_la_riva');
    expect(report.suffixings).toContainEqual({
      baseId: 'entry_to_slx',
      techniqueId: 'entry_to_slx__de_la_riva',
      positionId: 'de_la_riva',
      source: 'gameplan',
    });
  });

  it('joins collided H2s per-file: half-guard.md → bare, de-la-riva.md → suffixed', () => {
    expect(technique('entry_to_slx')?.notes_md).toContain('half guard bottom');
    expect(technique('entry_to_slx__de_la_riva')?.notes_md).toContain('DLR');
  });

  it('general_principles collision: competition.md bare, guard-passing.md suffixed', () => {
    expect(technique('general_principles')?.position_id).toBe('competition_&_progression');
    expect(technique('general_principles__guard_passing')?.position_id).toBe('guard_passing');
    expect(technique('general_principles')?.in_gameplan).toBe(0);
  });

  it('imports ALL 175 concepts with exactly 5 universal and resolvable mapping ids', () => {
    expect(seed.concepts).toHaveLength(175);
    expect(seed.concepts.filter((c) => c.universal === 1)).toHaveLength(5);
    const conceptIds = new Set(seed.concepts.map((c) => c.id));
    // Every id is its name's (punctuation such as "vs." dropped, one rule for all).
    for (const c of seed.concepts) expect(c.id, c.name).toBe(conceptId(c.name));
    for (const tc of seed.technique_concepts) {
      expect(conceptIds.has(tc.concept_id)).toBe(true);
    }
  });

  it('SRS joins by (source_file, section_id) respecting the suffix mapping', () => {
    const bySrs = new Map(seed.srs_state.map((s) => [s.technique_id, s]));
    const bare = bySrs.get('entry_to_slx');
    expect(bare?.ease_factor).toBe(2.6);
    expect(bare?.interval_days).toBe(3);
    expect(bare?.repetitions).toBe(1);
    expect(bare?.next_review).toBe('2026-04-04T08:00:00.123456Z');
    expect(bare?.last_review).toBe('2026-04-01T08:00:00Z');
    expect(bySrs.get('entry_to_slx__de_la_riva')?.next_review).toBe('2026-03-31T22:42:34.836142Z');
  });

  it('gives fresh default srs_state rows to card-less techniques (ankle_pick, guard_pull)', () => {
    const bySrs = new Map(seed.srs_state.map((s) => [s.technique_id, s]));
    expect(seed.srs_state).toHaveLength(seed.techniques.length);
    for (const id of ['ankle_pick', 'guard_pull']) {
      const row = bySrs.get(id);
      expect(row?.repetitions).toBe(0);
      expect(row?.ease_factor).toBe(2.5);
      expect(row?.next_review).toBe(inputs.now);
      expect(row?.last_review).toBeNull();
    }
    expect(report.techniquesWithoutLegacyCard).toEqual(
      expect.arrayContaining(['ankle_pick', 'guard_pull']),
    );
  });

  it('imports review_log rows with converted timestamps and deterministic ids', () => {
    expect(seed.review_log).toHaveLength(1);
    expect(seed.review_log[0]).toMatchObject({
      id: 'legacy_review_00000001',
      technique_id: 'entry_to_slx',
      quality: 4,
      advances: 1,
      reviewed_at: '2026-04-01T08:00:00Z',
    });
  });

  it('the technique created_at inherits the converted legacy card created timestamp', () => {
    expect(technique('entry_to_slx')?.created_at).toBe('2026-03-31T22:42:34.836142Z');
    expect(technique('ankle_pick')?.created_at).toBe(inputs.now);
  });
});
