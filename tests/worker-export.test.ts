/**
 * F2 unit tests — export regeneration (SPEC §5): notes markdown, gameplan.yaml
 * and concepts.yaml builders must produce the legacy on-disk format. YAML
 * output is asserted by parsing it back.
 */
import { parse } from 'yaml';
import { describe, expect, it } from 'vitest';
import {
  buildConceptsYaml,
  buildExportFiles,
  buildGameplanYaml,
  buildNotesMarkdown,
  buildOffmatJson,
  buildVideosYaml,
  notesFileName,
  techniqueMetadataComment,
} from '../src/worker/export';
import type {
  ConceptRow,
  MediaRow,
  PositionRow,
  TechniqueConceptRow,
  TechniqueRow,
} from '../src/shared/types';

const NOW = '2026-07-09T12:00:00.000Z';

function position(overrides: Partial<PositionRow> & Pick<PositionRow, 'id' | 'name'>): PositionRow {
  return {
    kind: 'position',
    type: null,
    notes_md: '',
    sort_order: 0,
    created_at: NOW,
    updated_at: NOW,
    updated_seq: 1,
    deleted_at: null,
    ...overrides,
  };
}

function technique(
  overrides: Partial<TechniqueRow> & Pick<TechniqueRow, 'id' | 'name' | 'position_id'>,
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
    updated_seq: 1,
    deleted_at: null,
    ...overrides,
  };
}

function concept(
  overrides: Partial<ConceptRow> & Pick<ConceptRow, 'id' | 'name' | 'layer'>,
): ConceptRow {
  return {
    universal: 0,
    description: '',
    updated_at: NOW,
    updated_seq: 1,
    deleted_at: null,
    ...overrides,
  };
}

function link(techniqueId: string, conceptId: string): TechniqueConceptRow {
  return {
    technique_id: techniqueId,
    concept_id: conceptId,
    updated_at: NOW,
    updated_seq: 1,
    deleted_at: null,
  };
}

function mediaRow(
  overrides: Partial<MediaRow> & Pick<MediaRow, 'id' | 'owner_kind' | 'owner_id'>,
): MediaRow {
  return {
    provider: 'youtube',
    provider_id: 'dQw4w9WgXcQ',
    url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    title: '',
    sort_order: 0,
    created_at: NOW,
    updated_at: NOW,
    updated_seq: 1,
    deleted_at: null,
    ...overrides,
  };
}

describe('buildVideosYaml', () => {
  it('groups by owner kind then id, sort_order preserved, title only when set', () => {
    const yaml = buildVideosYaml([
      mediaRow({ id: '01B', owner_kind: 'technique', owner_id: 'entry_to_slx', sort_order: 1 }),
      mediaRow({
        id: '01A',
        owner_kind: 'technique',
        owner_id: 'entry_to_slx',
        sort_order: 0,
        title: 'First detail',
        url: 'https://www.instagram.com/reel/Cxyz123AbCd/',
        provider: 'instagram',
        provider_id: 'Cxyz123AbCd',
      }),
      mediaRow({ id: '01C', owner_kind: 'position', owner_id: 'half_guard_bottom' }),
    ]);
    const parsed = parse(yaml) as {
      positions: Record<string, { url: string; title?: string }[]>;
      techniques: Record<string, { url: string; title?: string }[]>;
    };
    expect(Object.keys(parsed.positions)).toEqual(['half_guard_bottom']);
    expect(parsed.techniques['entry_to_slx']).toEqual([
      { url: 'https://www.instagram.com/reel/Cxyz123AbCd/', title: 'First detail' },
      { url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' },
    ]);
  });

  it('a link’s start rides in its url: timed YouTube, Drive, file and other links export as stored', () => {
    const urls = [
      'https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=750',
      'https://drive.google.com/file/d/3jj_kqd3EaacrUfL6S2GIdZLJpuBs4a57/view?resourcekey=0-AbC&t=95',
      'https://cdn.example.com/clips/kimura.mp4#t=90',
      'https://www.tiktok.com/@coach/video/7300000000000000000',
    ];
    const yaml = buildVideosYaml(
      urls.map((url, index) =>
        mediaRow({
          id: `01L${index}`,
          owner_kind: 'technique',
          owner_id: 'kimura',
          sort_order: index,
          provider: 'link',
          url,
        }),
      ),
    );
    const parsed = parse(yaml) as { techniques: Record<string, { url: string }[]> };
    expect(parsed.techniques['kimura']?.map((video) => video.url)).toEqual(urls);
  });

  it('buildExportFiles adds videos.yaml only when media exists', () => {
    const positions = [position({ id: 'mount', name: 'Mount' })];
    expect('videos.yaml' in buildExportFiles(positions, [], [], [])).toBe(false);
    const files = buildExportFiles(
      positions,
      [],
      [],
      [],
      [mediaRow({ id: '01A', owner_kind: 'position', owner_id: 'mount' })],
    );
    expect('videos.yaml' in files).toBe(true);
  });
});

describe('notesFileName', () => {
  it('kebab-cases like the legacy files', () => {
    expect(notesFileName('Half Guard Top')).toBe('half-guard-top.md');
    expect(notesFileName('De La Riva')).toBe('de-la-riva.md');
  });
  it('never produces path separators or empty names', () => {
    expect(notesFileName("Entry / Failed Butterfly & Coach's Notes")).toBe(
      'entry-failed-butterfly-coachs-notes.md',
    );
    expect(notesFileName('***')).toBe('position.md');
  });
});

describe('techniqueMetadataComment', () => {
  it('omits defaults and nulls; null when nothing to record', () => {
    expect(
      techniqueMetadataComment(technique({ id: 'x', name: 'X', position_id: 'p' })),
    ).toBeNull();
  });
  it('records set metadata incl. orphan flag', () => {
    const t = technique({
      id: 'x',
      name: 'X',
      position_id: 'p',
      type: 'sweep',
      priority: 1,
      gi_only: 1,
      in_gameplan: 0,
    });
    expect(techniqueMetadataComment(t)).toBe(
      '<!-- matmind type: sweep | priority: 1 | gi_only: true | in_gameplan: false -->',
    );
  });
});

describe('buildNotesMarkdown', () => {
  it('emits H1 + intro + H2 sections in order', () => {
    const p = position({
      id: 'half_guard_bottom',
      name: 'Half Guard Bottom',
      notes_md: 'Intro line.',
    });
    const md = buildNotesMarkdown(p, [
      technique({
        id: 'underhook_reversal',
        name: 'Underhook Reversal',
        position_id: p.id,
        type: 'sweep',
        notes_md: '- Take underhook\n- **If no grip on the far leg:** drop the knee',
      }),
      technique({ id: 'dogfight', name: 'Dogfight', position_id: p.id }),
    ]);
    expect(md).toBe(
      [
        '# Half Guard Bottom',
        '',
        'Intro line.',
        '',
        '## Underhook Reversal',
        '',
        '<!-- matmind type: sweep -->',
        '',
        '- Take underhook\n- **If no grip on the far leg:** drop the knee',
        '',
        '## Dogfight',
        '',
      ].join('\n'),
    );
  });
});

describe('buildGameplanYaml', () => {
  it('regenerates the legacy shape: title + positions + in_gameplan options only', () => {
    const positions = [
      position({ id: 'standing', name: 'Standing', type: 'top', sort_order: 0 }),
      position({ id: 'comp_notes', name: 'Competition', kind: 'thematic', sort_order: 1 }),
    ];
    const techniques = [
      technique({
        id: 'ankle_pick',
        name: 'Ankle Pick',
        position_id: 'standing',
        type: 'sweep',
        leads_to: 'Side Control Top',
        trigger: 'Weight on the front foot',
        priority: 2,
        cue: 'Pull the collar down, grab behind the heel',
      }),
      technique({ id: 'orphan', name: 'Orphan', position_id: 'standing', in_gameplan: 0 }),
      technique({ id: 'lapel_thing', name: 'Lapel Thing', position_id: 'standing', gi_only: 1 }),
    ];
    const doc = parse(buildGameplanYaml(positions, techniques)) as {
      title: string;
      positions: Array<{ name: string; type?: string; options: Array<Record<string, unknown>> }>;
    };
    expect(doc.title).toBe('My BJJ Game Plan');
    // thematic positions are notes-only — never in gameplan.yaml
    expect(doc.positions.map((p) => p.name)).toEqual(['Standing']);
    expect(doc.positions[0]?.type).toBe('top');
    const options = doc.positions[0]?.options ?? [];
    expect(options.map((o) => o.name)).toEqual(['Ankle Pick', 'Lapel Thing']);
    expect(options[0]).toEqual({
      name: 'Ankle Pick',
      type: 'sweep',
      leads_to: 'Side Control Top',
      trigger: 'Weight on the front foot',
      priority: 2,
      cue: 'Pull the collar down, grab behind the heel',
    });
    expect(options[1]).toEqual({ name: 'Lapel Thing', gi_only: true });
  });
});

describe('buildConceptsYaml', () => {
  it('regenerates definitions (layer/universal) and the technique mapping', () => {
    const concepts = [
      concept({ id: 'kuzushi', name: 'Kuzushi', layer: 3 }),
      concept({ id: 'base', name: 'Base', layer: 1, universal: 1 }),
      concept({ id: 'frames', name: 'Frames', layer: 2, description: 'Bones beat muscles.' }),
    ];
    const links = [
      link('ankle_pick', 'kuzushi'),
      link('ankle_pick', 'frames'),
      link('dogfight', 'kuzushi'),
    ];
    const techniques = [
      technique({ id: 'ankle_pick', name: 'Ankle Pick', position_id: 'standing' }),
      technique({ id: 'dogfight', name: 'Dogfight', position_id: 'half_guard_bottom' }),
    ];
    const doc = parse(buildConceptsYaml(concepts, links, techniques)) as {
      definitions: Record<string, { layer: number; universal?: boolean; description?: string }>;
      mapping: Record<string, string[]>;
    };
    expect(doc.definitions.base).toEqual({ layer: 1, universal: true });
    expect(doc.definitions.kuzushi).toEqual({ layer: 3 });
    expect(doc.definitions.frames).toEqual({ layer: 2, description: 'Bones beat muscles.' });
    expect(doc.mapping.ankle_pick).toEqual(['frames', 'kuzushi']);
    expect(doc.mapping.dogfight).toEqual(['kuzushi']);
  });

  it('keys each card as a legacy reader derives it: sanitizeId(its name), not its stored id (max review run 4, export.ts:143)', () => {
    const concepts = [
      concept({ id: 'kuzushi', name: 'Kuzushi', layer: 3 }),
      concept({ id: 'frames', name: 'Frames', layer: 2 }),
    ];
    const techniques = [
      // Renamed: the id stays put, gameplan.yaml and notes/*.md say "Hip Bump".
      technique({ id: 'hip_bump_sweep', name: 'Hip Bump', position_id: 'closed_guard' }),
      // Two cards one name (one per position): the legacy format holds one node.
      technique({ id: 'armbar', name: 'Armbar', position_id: 'mount' }),
      technique({ id: 'armbar_2', name: 'Armbar', position_id: 'closed_guard' }),
    ];
    const links = [
      link('hip_bump_sweep', 'kuzushi'),
      link('armbar', 'frames'),
      link('armbar_2', 'kuzushi'),
      // A card the export leaves out (its position deleted): no dangling key.
      link('orphan_card', 'frames'),
    ];
    const doc = parse(buildConceptsYaml(concepts, links, techniques)) as {
      mapping: Record<string, string[]>;
    };
    expect(doc.mapping).toEqual({ armbar: ['frames', 'kuzushi'], hip_bump: ['kuzushi'] });
  });
});

describe('buildExportFiles', () => {
  it('emits one notes file per position plus the two yaml files', () => {
    const positions = [
      position({ id: 'standing', name: 'Standing' }),
      position({ id: 'half_guard_top', name: 'Half Guard Top' }),
    ];
    const techniques = [
      technique({ id: 'ankle_pick', name: 'Ankle Pick', position_id: 'standing' }),
    ];
    const files = buildExportFiles(positions, techniques, [], []);
    expect(Object.keys(files).sort()).toEqual([
      'concepts.yaml',
      'gameplan.yaml',
      'notes/half-guard-top.md',
      'notes/standing.md',
      'techniques.json',
    ]);
    expect(files['notes/standing.md']).toContain('## Ankle Pick');
  });

  it('techniques.json: every card as stored — its notes byte for byte, even a "## " line (SPEC §5)', () => {
    const positions = [position({ id: 'half_guard_bottom', name: 'Half Guard Bottom' })];
    const notes = '\n## Setup\n- Underhook  \n## Finish\n- Come up\n';
    const techniques = [
      technique({
        id: 'dogfight',
        name: 'Dogfight',
        position_id: 'half_guard_bottom',
        type: 'sweep',
        trigger: 'He stands --> I follow',
        notes_md: notes,
      }),
    ];
    const json = JSON.parse(
      buildExportFiles(positions, techniques, [], [])['techniques.json'] ?? '',
    );
    expect(json).toEqual([
      {
        id: 'dogfight',
        name: 'Dogfight',
        position_id: 'half_guard_bottom',
        position_name: 'Half Guard Bottom',
        type: 'sweep',
        notes_md: notes,
        updated_at: techniques[0]?.updated_at,
      },
    ]);
  });

  it('disambiguates colliding notes filenames', () => {
    const files = buildExportFiles(
      [position({ id: 'a', name: 'Mount!' }), position({ id: 'b', name: 'Mount' })],
      [],
      [],
      [],
    );
    expect(Object.keys(files).filter((f) => f.startsWith('notes/'))).toEqual([
      'notes/mount.md',
      'notes/mount-2.md',
    ]);
  });
});

describe('offmat.json (Off the mat, SPEC §5)', () => {
  const COMP_A = 'comp:01JBQ8Z9K3M4N5P6Q7R8S9T0VW';
  const COMP_B = 'comp:01JBQ8Z9K3M4N5P6Q7R8S9T0VX';
  const row = (scope: string, key: string, value: string) => ({ scope, key, value });

  it('is absent when nothing holds a value (cleared, invalid, or only deleted competitions)', () => {
    expect(buildOffmatJson([])).toBeNull();
    expect(
      buildOffmatJson([
        row('2026-10-26', 'notes', 'null'),
        row('2026-10-26', 'rpe.s9', '5'),
        row('2026-10-27', 'rpe.s1', '5'),
        row(COMP_A, 'name', '"Gone"'),
        row(COMP_A, 'state', '"deleted"'),
      ]),
    ).toBeNull();
    const positions = [position({ id: 'mount', name: 'Mount' })];
    expect('offmat.json' in buildExportFiles(positions, [], [], [], [], [])).toBe(false);
  });

  it('groups the profile, each week by its Monday and each kept competition, keys sorted', () => {
    const json = buildOffmatJson([
      row('2026-11-02', 'rpe.s1', '6'),
      row('2026-10-26', 'notes', '"Left knee sore"'),
      row('2026-10-26', 'done.run1', '1'),
      row('2026-10-26', 'weight.afternoon', '81.5'),
      row('profile', 'spar', '"s4"'),
      row('profile', 'club.s3.start', '"07:30"'),
      row(COMP_B, 'name', '"Autumn Open"'),
      row(COMP_B, 'state', '"archived"'),
      row(COMP_B, 'result', '"Bronze"'),
      row(COMP_A, 'name', '"Deleted one"'),
      row(COMP_A, 'state', '"deleted"'),
      row('2026-10-26', 'rpe.s1', '12'), // out of range: left out
    ]);
    expect(json).not.toBeNull();
    expect(json?.endsWith('\n')).toBe(true);
    const data = JSON.parse(json ?? '{}') as Record<string, unknown>;
    expect(data).toEqual({
      format: 'matmind-offmat',
      version: 1,
      profile: { 'club.s3.start': '07:30', spar: 's4' },
      weeks: {
        '2026-10-26': { 'done.run1': 1, notes: 'Left knee sore', 'weight.afternoon': 81.5 },
        '2026-11-02': { 'rpe.s1': 6 },
      },
      competitions: [
        {
          id: '01JBQ8Z9K3M4N5P6Q7R8S9T0VX',
          name: 'Autumn Open',
          result: 'Bronze',
          state: 'archived',
        },
      ],
    });
    expect(Object.keys(data.weeks as object)).toEqual(['2026-10-26', '2026-11-02']);
  });

  it('buildExportFiles adds offmat.json when any input holds a value', () => {
    const positions = [position({ id: 'mount', name: 'Mount' })];
    const files = buildExportFiles(positions, [], [], [], [], [row('profile', 'fcmax', '186')]);
    expect(JSON.parse(files['offmat.json'] ?? '{}')).toMatchObject({ profile: { fcmax: 186 } });
  });
});
