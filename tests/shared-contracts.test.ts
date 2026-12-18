/**
 * F0 tests: the shared category vocabulary (names in legend order, one glyph
 * each; no colour lives in shared/constants.ts any more: a hue is a --cat-*
 * token, mastery the fill of a mark, SPEC §8), SYNC_TABLES shape, and zod contract behavior (mutation
 * schemas omit/strip updated_seq, srs_state mutations rejected, AI schemas
 * accept/reject).
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as constants from '../src/shared/constants';
import type { TombstoneTableName } from '../src/app/db/repo';
import {
  LAYER_NAMES,
  MUTATION_TABLE_NAMES,
  SYNC_TABLES,
  TECHNIQUE_TYPE_NAMES,
  TRAINING_DAYS,
  TYPE_GLYPHS,
} from '../src/shared/constants';
import {
  conceptSuggestionsResponseSchema,
  graphLayoutMutationRowSchema,
  graphLayoutRowSchema,
  mediaMutationRowSchema,
  offmatEntryMutationRowSchema,
  offmatEntryRowSchema,
  recallGradeSchema,
  reviewLogMutationRowSchema,
  ruleReviewLogMutationRowSchema,
  ruleReviewLogRowSchema,
  structureProposalSchema,
  syncChangesSchema,
  syncMutationSchema,
  syncRequestSchema,
  syncTableNameSchema,
  techniqueMutationRowSchema,
  techniqueRowSchema,
  weeklyThemeMutationRowSchema,
  weeklyThemeRowSchema,
} from '../src/shared/schemas';
import type {
  GraphLayoutRow,
  MutationRow,
  OffmatEntryRow,
  RuleReviewLogRow,
  SyncMutation,
  WeeklyThemeRow,
} from '../src/shared/types';
import { TECHNIQUE_TYPES } from '../src/app/screens/library/libraryLogic';

const TOKENS_CSS = readFileSync(new URL('../src/app/ui/tokens.css', import.meta.url), 'utf8');

describe('category vocabulary (Lines & Stations, SPEC §8)', () => {
  const TYPE_KEYS = [
    'guard',
    'top',
    'bottom',
    'sweep',
    'pass',
    'submission',
    'transition',
    'escape',
    'takedown',
    'other',
  ];
  const SRS_KEYS = ['mastered', 'reviewing', 'learning', 'due', 'new'];

  it('names the ten types in legend order, position kinds first, each with a --cat-* line', () => {
    expect([...TECHNIQUE_TYPE_NAMES]).toEqual(TYPE_KEYS);
    for (const type of TYPE_KEYS.filter((name) => !['guard', 'top', 'bottom'].includes(name))) {
      expect(TOKENS_CSS, type).toMatch(new RegExp(`^\\s*--cat-${type}\\s*:`, 'm'));
    }
  });

  it('no colour is left in the shared surface: hues, mastery and layers are not hexes', () => {
    const source = readFileSync(new URL('../src/shared/constants.ts', import.meta.url), 'utf8');
    expect(source).not.toMatch(/#[0-9a-f]{6}\b/i);
    expect(Object.keys(constants).filter((name) => /COLOR|GOLD/.test(name))).toEqual([]);
    // A concept's layer is its name, for all twelve.
    expect(Object.keys(LAYER_NAMES)).toHaveLength(12);
  });

  it('mastery is drawn with the --m-* tokens and the --level-* fills; gold is retired', () => {
    const declared = (name: string): boolean =>
      new RegExp(`^\\s*${name}\\s*:`, 'm').test(TOKENS_CSS);
    for (const status of SRS_KEYS) expect(declared(`--m-${status}`), status).toBe(true);
    for (const level of [0, 1, 2, 3]) expect(declared(`--level-${level}`), `${level}`).toBe(true);
    expect(declared('--warning')).toBe(true);
    // P4-T8 deleted the compat block, and with it the last --gold declaration.
    expect(declared('--gold')).toBe(false);
  });

  it('every type has a glyph, and every hued one its own (colour is never the only channel)', () => {
    expect(Object.keys(TYPE_GLYPHS).sort()).toEqual([...TYPE_KEYS].sort());
    const hued = TYPE_KEYS.filter((name) => !['guard', 'top', 'bottom'].includes(name));
    const glyphs = hued.map((name) => TYPE_GLYPHS[name as keyof typeof TYPE_GLYPHS]);
    expect(new Set(glyphs).size).toBe(hued.length);
  });

  it('TECHNIQUE_TYPES (the editor type select) keeps the ten types in legend order', () => {
    expect(TECHNIQUE_TYPES).toEqual(TYPE_KEYS);
  });

  it('training days are Mon/Wed/Thu/Sat', () => {
    expect(TRAINING_DAYS).toEqual(['Mon', 'Wed', 'Thu', 'Sat']);
  });
});

describe('SYNC_TABLES', () => {
  it('maps every synced table to its PK columns', () => {
    expect(SYNC_TABLES).toEqual({
      positions: ['id'],
      techniques: ['id'],
      concepts: ['id'],
      technique_concepts: ['technique_id', 'concept_id'],
      srs_state: ['technique_id'],
      review_log: ['id'],
      rehearsal_log: ['id'],
      inbox_items: ['id'],
      media: ['id'],
      graph_layout: ['position_id'],
      weekly_themes: ['week_start'],
      offmat_entries: ['scope', 'key'],
      rule_review_log: ['id'],
    });
  });

  it('MUTATION_TABLE_NAMES excludes only srs_state', () => {
    expect(MUTATION_TABLE_NAMES).not.toContain('srs_state');
    expect(new Set([...MUTATION_TABLE_NAMES, 'srs_state']).size).toBe(
      Object.keys(SYNC_TABLES).length,
    );
  });
});

const NOW = '2026-07-09T10:00:00.000Z';

function validTechniqueMutationRow(): MutationRow<'techniques'> {
  return {
    id: 'entry_from_half_guard_/_failed_butterfly',
    position_id: 'half_guard_bottom',
    name: 'Entry from Half Guard / Failed Butterfly',
    type: 'transition',
    leads_to: 'single_leg_x',
    trigger: 'Opponent flattens you out',
    priority: 1,
    cue: 'Knee shield first',
    gi_only: 0,
    in_gameplan: 1,
    notes_md: '',
    sort_order: 0,
    created_at: NOW,
    updated_at: NOW,
    deleted_at: null,
  };
}

describe('row / mutation schemas', () => {
  it('accepts a valid technique mutation row (no updated_seq)', () => {
    expect(techniqueMutationRowSchema.safeParse(validTechniqueMutationRow()).success).toBe(true);
  });

  it('full row schema REQUIRES updated_seq; mutation schema STRIPS it', () => {
    const row = validTechniqueMutationRow();
    expect(techniqueRowSchema.safeParse(row).success).toBe(false);
    expect(techniqueRowSchema.safeParse({ ...row, updated_seq: 42 }).success).toBe(true);

    // A client that accidentally includes a stale updated_seq must NOT be
    // rejected (that would dead-letter a valid edit) — it is stripped.
    const parsed = techniqueMutationRowSchema.parse({ ...row, updated_seq: 42 });
    expect('updated_seq' in parsed).toBe(false);
  });

  it('rejects out-of-range quality and non-0/1 boolInts', () => {
    const base = {
      id: '01J0000000000000000000000',
      technique_id: 'knee_cut_pass',
      quality: 6,
      advances: 1,
      recalled_text: null,
      ai_suggested_quality: null,
      reviewed_at: NOW,
    };
    expect(reviewLogMutationRowSchema.safeParse(base).success).toBe(false);
    expect(reviewLogMutationRowSchema.safeParse({ ...base, quality: 4 }).success).toBe(true);
    expect(reviewLogMutationRowSchema.safeParse({ ...base, quality: 4, advances: 2 }).success).toBe(
      false,
    );
  });
});

describe('media rows (§3 media)', () => {
  const validMediaRow = (): MutationRow<'media'> => ({
    id: '01J0000000000000000000010',
    owner_kind: 'technique',
    owner_id: 'entry_to_slx',
    provider: 'youtube',
    provider_id: 'dQw4w9WgXcQ',
    url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    title: 'SLX entry detail',
    sort_order: 0,
    created_at: NOW,
    updated_at: NOW,
    deleted_at: null,
  });

  it('accepts a valid media mutation row and its sync envelope', () => {
    expect(mediaMutationRowSchema.safeParse(validMediaRow()).success).toBe(true);
    const mutation: SyncMutation = {
      opId: '01J0000000000000000000011',
      table: 'media',
      pk: '01J0000000000000000000010',
      row: validMediaRow(),
      baseUpdatedAt: null,
    };
    expect(syncMutationSchema.safeParse(mutation).success).toBe(true);
  });

  it('accepts any http(s) link the parser stores — a page on any site is a link', () => {
    const link = { ...validMediaRow(), provider: 'link', url: 'https://example.com/watch?v=nope' };
    expect(mediaMutationRowSchema.safeParse(link).success).toBe(true);
  });

  it('checks the shape only: the url rule is the Worker’s (tests/media-links-d1.test.ts)', () => {
    // A later version may widen the stored-link rule (a NAS on the LAN, say):
    // this version must still push its delete, reorder or label edit of such a
    // row. The Worker — always the newest version — holds the rule.
    const wider = { ...validMediaRow(), provider: 'file', url: 'https://192.168.1.20/clip.mp4' };
    expect(mediaMutationRowSchema.safeParse(wider).success).toBe(true);
    const at = '2026-11-02T10:00:00.000Z';
    const tombstone: SyncMutation = {
      opId: '01J0000000000000000000099',
      table: 'media',
      pk: wider.id,
      row: { ...wider, updated_at: at, deleted_at: at },
      baseUpdatedAt: wider.updated_at,
    };
    expect(syncMutationSchema.safeParse(tombstone).success).toBe(true);
    expect(mediaMutationRowSchema.safeParse({ ...validMediaRow(), url: '' }).success).toBe(false);
  });

  it('rejects an unknown owner_kind; provider and provider_id are free strings', () => {
    expect(
      mediaMutationRowSchema.safeParse({ ...validMediaRow(), owner_kind: 'concept' }).success,
    ).toBe(false);
    expect(
      mediaMutationRowSchema.safeParse({ ...validMediaRow(), provider: '', provider_id: '' })
        .success,
    ).toBe(true);
  });

  it('a newer version’s provider pushes through: no enum, no provider/url consistency check', () => {
    // An older bundle re-pushes the rows it reorders or deletes, a newer
    // version's among them; an enum would dead-letter that op.
    expect(
      mediaMutationRowSchema.safeParse({ ...validMediaRow(), provider: 'vimeo' }).success,
    ).toBe(true);
    expect(
      mediaMutationRowSchema.safeParse({ ...validMediaRow(), provider: 'drive' }).success,
    ).toBe(true);
  });

  it.each([
    ['drive', 'https://drive.google.com/file/d/3jj_kqd3EaacrUfL6S2GIdZLJpuBs4a57/view?t=750'],
    ['file', 'https://cdn.example.com/clips/kimura.mp4#t=90'],
    ['link', 'https://www.tiktok.com/@coach/video/7300000000000000000'],
    ['youtube', 'https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=750'],
  ])('accepts a %s row in the sync envelope', (provider, url) => {
    const mutation: SyncMutation = {
      opId: '01J0000000000000000000012',
      table: 'media',
      pk: '01J0000000000000000000010',
      row: { ...validMediaRow(), provider, url },
      baseUpdatedAt: null,
    };
    expect(syncMutationSchema.safeParse(mutation).success).toBe(true);
  });

  it('accepts a media tombstone (deletes are tombstones, §4)', () => {
    const tombstone = { ...validMediaRow(), deleted_at: NOW };
    expect(mediaMutationRowSchema.safeParse(tombstone).success).toBe(true);
  });

  it('the PULL schema is lenient: a newer version’s row never rejects the response', () => {
    const newer = {
      ...validMediaRow(),
      provider: 'vimeo',
      provider_id: '',
      url: 'vimeo:12345',
      updated_seq: 7,
    };
    const parsed = syncChangesSchema.safeParse({ media: [newer] });
    expect(parsed.success).toBe(true);
    expect(parsed.data?.media).toHaveLength(1);
    // Still strict where readers rely on it.
    expect(syncChangesSchema.safeParse({ media: [{ ...newer, owner_kind: 'x' }] }).success).toBe(
      false,
    );
    const noSeq = Object.fromEntries(
      Object.entries(newer).filter(([key]) => key !== 'updated_seq'),
    );
    expect(syncChangesSchema.safeParse({ media: [noSeq] }).success).toBe(false);
  });
});

describe('graph_layout rows (§3 graph_layout, Phase 5 D2/D4)', () => {
  const validLayoutRow = (): MutationRow<'graph_layout'> => ({
    position_id: 'half_guard_top',
    x: 416,
    y: -88.5,
    source: 'user',
    updated_at: NOW,
  });

  it('mutation schema OMITS updated_seq (strips it); row schema REQUIRES it', () => {
    const row = validLayoutRow();
    expect(graphLayoutMutationRowSchema.safeParse(row).success).toBe(true);
    // A client that re-sends a server-echoed row must not dead-letter it.
    const stripped = graphLayoutMutationRowSchema.parse({ ...row, updated_seq: 7 });
    expect('updated_seq' in stripped).toBe(false);

    expect(graphLayoutRowSchema.safeParse(row).success).toBe(false);
    expect(graphLayoutRowSchema.safeParse({ ...row, updated_seq: 7 }).success).toBe(true);
  });

  it("rejects a source other than 'auto' | 'user'", () => {
    expect(
      graphLayoutMutationRowSchema.safeParse({ ...validLayoutRow(), source: 'auto' }).success,
    ).toBe(true);
    expect(
      graphLayoutMutationRowSchema.safeParse({ ...validLayoutRow(), source: 'dragged' }).success,
    ).toBe(false);
  });

  it('rejects non-finite coordinates (zod 4 rejects NaN / Infinity by default)', () => {
    expect(graphLayoutMutationRowSchema.safeParse({ ...validLayoutRow(), x: NaN }).success).toBe(
      false,
    );
    expect(
      graphLayoutMutationRowSchema.safeParse({ ...validLayoutRow(), y: Infinity }).success,
    ).toBe(false);
  });

  it('syncMutationSchema accepts a graph_layout mutation with a STRING pk, not a tuple', () => {
    const mutation: SyncMutation = {
      opId: '01J0000000000000000000020',
      table: 'graph_layout',
      pk: 'half_guard_top',
      row: validLayoutRow(),
      baseUpdatedAt: null,
    };
    expect(syncMutationSchema.safeParse(mutation).success).toBe(true);
    // Unlike srs_state (rejected outright), graph_layout is client-writable —
    // but only with the string pk form (the tuple is technique_concepts').
    expect(syncMutationSchema.safeParse({ ...mutation, pk: ['half_guard_top', 'x'] }).success).toBe(
      false,
    );
  });

  it('is a synced table name and a pulled-changes key', () => {
    expect(syncTableNameSchema.safeParse('graph_layout').success).toBe(true);
    const pulled = syncChangesSchema.safeParse({
      graph_layout: [{ ...validLayoutRow(), updated_seq: 3 }],
    });
    expect(pulled.success).toBe(true);
    expect(
      syncChangesSchema.safeParse({ graph_layout: [validLayoutRow()] }).success,
      'a pulled row without updated_seq',
    ).toBe(false);
  });

  it('has NO deleted_at column (no tombstone — liveness follows the position row)', () => {
    // Compile-time: adding deleted_at to GraphLayoutRow breaks this assignment.
    const hasTombstone: 'deleted_at' extends keyof GraphLayoutRow ? true : false = false;
    expect(hasTombstone).toBe(false);
    expect(Object.keys(graphLayoutMutationRowSchema.shape)).not.toContain('deleted_at');
    expect(Object.keys(graphLayoutRowSchema.shape)).not.toContain('deleted_at');
  });
});

describe('weekly_themes rows (§3 weekly_themes, §4 lenient pull)', () => {
  const validThemeRow = (): MutationRow<'weekly_themes'> => ({
    week_start: '2026-10-05',
    position_ids: '["back_control","single_leg_x"]',
    updated_at: NOW,
  });

  it('mutation schema OMITS updated_seq (strips it); row schema REQUIRES it', () => {
    const row = validThemeRow();
    expect(weeklyThemeMutationRowSchema.safeParse(row).success).toBe(true);
    const stripped = weeklyThemeMutationRowSchema.parse({ ...row, updated_seq: 7 });
    expect('updated_seq' in stripped).toBe(false);
    expect(weeklyThemeRowSchema.safeParse(row).success).toBe(false);
    expect(weeklyThemeRowSchema.safeParse({ ...row, updated_seq: 7 }).success).toBe(true);
  });

  it('a pushed row is STRICT: a Monday key and the canonical 1-12 id list only', () => {
    const ok = (patch: Partial<MutationRow<'weekly_themes'>>): boolean =>
      weeklyThemeMutationRowSchema.safeParse({ ...validThemeRow(), ...patch }).success;
    expect(ok({ week_start: '2026-10-06' }), 'a Tuesday').toBe(false);
    expect(ok({ week_start: '2026-02-30' }), 'no such day').toBe(false);
    expect(ok({ week_start: '2026-10-05T00:00:00.000Z' }), 'an instant, not a day key').toBe(false);
    expect(ok({ position_ids: '[]' }), 'empty').toBe(false);
    expect(ok({ position_ids: '["single_leg_x","back_control"]' }), 'unsorted').toBe(false);
    expect(ok({ position_ids: '["a","a"]' }), 'duplicates').toBe(false);
    expect(ok({ position_ids: '["a", "b"]' }), 'not the canonical text').toBe(false);
    expect(ok({ position_ids: '[1]' }), 'not strings').toBe(false);
    expect(ok({ position_ids: 'single_leg_x' }), 'not JSON').toBe(false);
    const twelve = JSON.stringify(
      Array.from({ length: 12 }, (_, i) => `p${String(i).padStart(2, '0')}`),
    );
    const thirteen = JSON.stringify(
      Array.from({ length: 13 }, (_, i) => `p${String(i).padStart(2, '0')}`),
    );
    expect(ok({ position_ids: twelve }), '12 positions').toBe(true);
    expect(ok({ position_ids: thirteen }), '13 positions').toBe(false);
  });

  it('a PULLED row is lenient: one odd row never fails the whole response', () => {
    // A strict pulled schema would reject the response, the cursor would never
    // move and the device would stop syncing; readers skip what they cannot use.
    const odd = {
      week_start: 'someday',
      position_ids: 'not json',
      updated_at: NOW,
      updated_seq: 9,
    };
    expect(weeklyThemeRowSchema.safeParse(odd).success).toBe(true);
    const pulled = syncChangesSchema.safeParse({ weekly_themes: [odd] });
    expect(pulled.success).toBe(true);
    // zod strips unknown keys, so `.success` alone would pass with the key
    // missing from syncChangesSchema: the rows must come THROUGH.
    expect(pulled.data?.weekly_themes).toHaveLength(1);
    expect(
      syncChangesSchema.safeParse({ weekly_themes: [{ ...odd, updated_seq: undefined }] }).success,
      'a pulled row without updated_seq',
    ).toBe(false);
  });

  it('syncMutationSchema accepts a weekly_themes mutation with a STRING pk', () => {
    const mutation: SyncMutation = {
      opId: '01J0000000000000000000030',
      table: 'weekly_themes',
      pk: '2026-10-05',
      row: validThemeRow(),
      baseUpdatedAt: null,
    };
    expect(syncMutationSchema.safeParse(mutation).success).toBe(true);
    expect(syncMutationSchema.safeParse({ ...mutation, pk: ['2026-10-05', 'x'] }).success).toBe(
      false,
    );
    expect(syncTableNameSchema.safeParse('weekly_themes').success).toBe(true);
  });

  it('has NO deleted_at column (a week is replaced, never deleted) and is in NO_REVISION_TABLES', () => {
    const hasTombstone: 'deleted_at' extends keyof WeeklyThemeRow ? true : false = false;
    expect(hasTombstone).toBe(false);
    expect(Object.keys(weeklyThemeMutationRowSchema.shape)).not.toContain('deleted_at');
    expect(Object.keys(weeklyThemeRowSchema.shape)).not.toContain('deleted_at');
    expect([...constants.NO_REVISION_TABLES].sort()).toEqual([
      'graph_layout',
      'offmat_entries',
      'weekly_themes',
    ]);
  });
});

describe('offmat_entries (§3, §7 "Off the mat")', () => {
  const WEEK = '2026-10-26';
  const validEntry = (
    patch: Partial<MutationRow<'offmat_entries'>> = {},
  ): MutationRow<'offmat_entries'> => ({
    scope: WEEK,
    key: 'rpe.run1',
    value: '8',
    updated_at: NOW,
    ...patch,
  });
  const mutation = (
    row: MutationRow<'offmat_entries'>,
    pk: [string, string] = [row.scope, row.key],
  ): SyncMutation => ({
    opId: '01J0000000000000000000040',
    table: 'offmat_entries',
    pk,
    row,
    baseUpdatedAt: null,
  });

  it('mutation schema OMITS updated_seq (strips it); row schema REQUIRES it', () => {
    const row = validEntry();
    expect(offmatEntryMutationRowSchema.safeParse(row).success).toBe(true);
    const stripped = offmatEntryMutationRowSchema.parse({ ...row, updated_seq: 7 });
    expect('updated_seq' in stripped).toBe(false);
    expect(offmatEntryRowSchema.safeParse(row).success).toBe(false);
    expect(offmatEntryRowSchema.safeParse({ ...row, updated_seq: 7 }).success).toBe(true);
  });

  it('a pushed row is STRICT: a registered entry and its canonical value only', () => {
    const ok = (patch: Partial<MutationRow<'offmat_entries'>>): boolean =>
      offmatEntryMutationRowSchema.safeParse(validEntry(patch)).success;
    expect(ok({ value: 'null' }), 'a cleared input').toBe(true);
    expect(ok({ scope: 'profile', key: 'club.s1.start', value: '"19:00"' })).toBe(true);
    expect(ok({ scope: '2026-10-27' }), 'a Tuesday').toBe(false);
    expect(ok({ key: 'rpe.s9' }), 'unknown key').toBe(false);
    expect(ok({ value: '11' }), 'out of range').toBe(false);
    expect(ok({ value: '8.0' }), 'not canonical').toBe(false);
    expect(ok({ value: '"8"' }), 'wrong type').toBe(false);
    expect(ok({ value: 'eight' }), 'not JSON').toBe(false);
    expect(ok({ scope: 'profile', key: 'notes', value: '"x"' }), 'wrong scope').toBe(false);
  });

  it('a PULLED row is lenient, and the rows come THROUGH syncChangesSchema', () => {
    const odd = { scope: 'later', key: 'unknown.key', value: '{', updated_at: NOW, updated_seq: 3 };
    expect(offmatEntryRowSchema.safeParse(odd).success).toBe(true);
    const pulled = syncChangesSchema.safeParse({ offmat_entries: [odd] });
    expect(pulled.success).toBe(true);
    expect(pulled.data?.offmat_entries).toHaveLength(1);
    expect(
      syncChangesSchema.safeParse({ offmat_entries: [{ ...odd, updated_seq: undefined }] }).success,
    ).toBe(false);
  });

  it('syncMutationSchema takes a TUPLE pk that names the row, nothing else', () => {
    expect(syncMutationSchema.safeParse(mutation(validEntry())).success).toBe(true);
    const row = validEntry();
    expect(syncMutationSchema.safeParse(mutation(row, [WEEK, 'rpe.run2'])).success).toBe(false);
    expect(syncMutationSchema.safeParse(mutation(row, ['2026-11-02', 'rpe.run1'])).success).toBe(
      false,
    );
    expect(
      syncMutationSchema.safeParse({ ...mutation(row), pk: `${WEEK}\u001frpe.run1` }).success,
      'a string pk',
    ).toBe(false);
    expect(syncTableNameSchema.safeParse('offmat_entries').success).toBe(true);
  });

  it('has NO deleted_at column (an input is cleared by null, never deleted)', () => {
    const hasTombstone: 'deleted_at' extends keyof OffmatEntryRow ? true : false = false;
    expect(hasTombstone).toBe(false);
    expect(offmatEntryRowSchema.safeParse({ ...validEntry(), updated_seq: 1 }).success).toBe(true);
    const parsed = offmatEntryMutationRowSchema.parse({ ...validEntry(), deleted_at: NOW });
    expect('deleted_at' in parsed).toBe(false);
  });
});

describe('sync mutation envelope', () => {
  it('accepts a technique_concepts mutation with a tuple pk', () => {
    const mutation: SyncMutation = {
      opId: '01J0000000000000000000001',
      table: 'technique_concepts',
      pk: ['knee_cut_pass', 'inside_position'],
      row: {
        technique_id: 'knee_cut_pass',
        concept_id: 'inside_position',
        updated_at: NOW,
        deleted_at: null,
      },
      baseUpdatedAt: null,
    };
    expect(syncMutationSchema.safeParse(mutation).success).toBe(true);
  });

  it('rejects a technique_concepts mutation with a string pk', () => {
    const bad = {
      opId: '01J0000000000000000000001',
      table: 'technique_concepts',
      pk: 'knee_cut_pass',
      row: {
        technique_id: 'knee_cut_pass',
        concept_id: 'inside_position',
        updated_at: NOW,
        deleted_at: null,
      },
      baseUpdatedAt: null,
    };
    expect(syncMutationSchema.safeParse(bad).success).toBe(false);
  });

  it('REJECTS mutations targeting srs_state (derived cache, §4.7)', () => {
    const bad = {
      opId: '01J0000000000000000000002',
      table: 'srs_state',
      pk: 'knee_cut_pass',
      row: {
        technique_id: 'knee_cut_pass',
        ease_factor: 2.5,
        interval_days: 0,
        repetitions: 0,
        next_review: NOW,
        last_review: null,
        updated_at: NOW,
      },
      baseUpdatedAt: null,
    };
    expect(syncMutationSchema.safeParse(bad).success).toBe(false);
  });

  it('accepts a full sync request and a tombstone mutation', () => {
    const request = {
      cursor: 0,
      mutations: [
        {
          opId: '01J0000000000000000000003',
          table: 'positions',
          pk: 'octopus_guard',
          row: {
            id: 'octopus_guard',
            name: 'Octopus Guard',
            kind: 'position',
            type: null,
            notes_md: '',
            sort_order: 5,
            created_at: NOW,
            updated_at: NOW,
            // Deletes are tombstones — there is no delete op (§4).
            deleted_at: NOW,
          },
          baseUpdatedAt: '2026-07-01T10:00:00.000Z',
        },
      ],
    };
    expect(syncRequestSchema.safeParse(request).success).toBe(true);
  });
});

describe('AI response schemas', () => {
  it('accepts a valid StructureProposal', () => {
    const proposal = {
      targets: [
        {
          positionId: 'half_guard_bottom',
          entries: [
            {
              action: 'append',
              techniqueId: 'entry_to_slx',
              name: 'Entry to SLX',
              notesMd: '- Shin across, underhook the leg',
              metadata: { priority: 1, giOnly: false },
            },
          ],
        },
        {
          newPosition: { name: 'K Guard', kind: 'position' },
          entries: [{ action: 'new', name: 'K Guard Entry', notesMd: '...' }],
        },
      ],
      summary: 'Two targets structured.',
    };
    expect(structureProposalSchema.safeParse(proposal).success).toBe(true);
  });

  it('rejects a StructureProposal entry with an unknown action', () => {
    const bad = {
      targets: [{ positionId: 'mount', entries: [{ action: 'delete', name: 'X', notesMd: '' }] }],
      summary: '',
    };
    expect(structureProposalSchema.safeParse(bad).success).toBe(false);
  });

  it('caps concept suggestions at 6 and validates confidence', () => {
    const mk = (n: number) => ({
      suggestions: Array.from({ length: n }, (_, i) => ({
        conceptId: `concept_${i}`,
        confidence: 'high' as const,
        reason: 'r',
      })),
    });
    expect(conceptSuggestionsResponseSchema.safeParse(mk(6)).success).toBe(true);
    expect(conceptSuggestionsResponseSchema.safeParse(mk(7)).success).toBe(false);
  });

  it('recall grade requires integer 0-5 suggestedQuality', () => {
    const base = { missedPoints: [], gotPoints: ['grips'], comment: 'ok' };
    expect(recallGradeSchema.safeParse({ ...base, suggestedQuality: 5 }).success).toBe(true);
    expect(recallGradeSchema.safeParse({ ...base, suggestedQuality: 3.5 }).success).toBe(false);
    expect(recallGradeSchema.safeParse({ ...base, suggestedQuality: -1 }).success).toBe(false);
  });
});

describe('rule_review_log (§3, §7 "Rules")', () => {
  const ID = '01JRULES0000000000000000AA';
  const validAnswer = (
    patch: Partial<MutationRow<'rule_review_log'>> = {},
  ): MutationRow<'rule_review_log'> => ({
    id: ID,
    item_id: 'ibjjf.legal.heel_hook.c4',
    item_rev: 1,
    quality: 4,
    advances: 1,
    answer: 'dq',
    reviewed_at: NOW,
    ...patch,
  });
  const mutation = (row: MutationRow<'rule_review_log'>, pk: string = row.id): SyncMutation => ({
    opId: '01JRULES0000000000000000OP',
    table: 'rule_review_log',
    pk,
    row,
    baseUpdatedAt: null,
  });

  it('is an append-only log, like review_log and rehearsal_log', () => {
    expect([...constants.APPEND_ONLY_TABLES].sort()).toEqual([
      'rehearsal_log',
      'review_log',
      'rule_review_log',
    ]);
    // One list: the Set and the type the client's tombstone type excludes.
    expect([...constants.APPEND_ONLY_TABLES]).toEqual([...constants.APPEND_ONLY_TABLE_NAMES]);
    const tombstonable: Extract<TombstoneTableName, constants.AppendOnlyTableName> extends never
      ? true
      : false = true;
    expect(tombstonable).toBe(true);
    expect(constants.NO_REVISION_TABLES.has('rule_review_log')).toBe(false);
    expect(constants.MUTATION_TABLE_NAMES).toContain('rule_review_log');
    const hasTombstone: 'deleted_at' extends keyof RuleReviewLogRow ? true : false = false;
    expect(hasTombstone).toBe(false);
  });

  it('a pushed answer is STRICT: a question id, a rev ≥ 1, a 0–5 grade, an option code or null', () => {
    const ok = (patch: Partial<MutationRow<'rule_review_log'>>): boolean =>
      ruleReviewLogMutationRowSchema.safeParse(validAnswer(patch)).success;
    expect(ok({})).toBe(true);
    expect(ok({ answer: null, item_id: 'explain.reaping' }), 'an explain-it grade').toBe(true);
    expect(ok({ item_id: 'ibjjf.graded.knee_reaping.foot_past_midline.c4' })).toBe(true);
    expect(ok({ item_id: 'Heel Hook' }), 'not a question id').toBe(false);
    expect(ok({ item_id: 'heel_hook' }), 'one segment').toBe(false);
    expect(ok({ item_rev: 0 }), 'rev 0').toBe(false);
    expect(ok({ item_rev: 1.5 }), 'fractional rev').toBe(false);
    expect(ok({ quality: 6 }), 'grade 6').toBe(false);
    expect(ok({ answer: 'D Q' }), 'not a code').toBe(false);
    expect(ok({ answer: 'x'.repeat(65) }), 'too long').toBe(false);
    const stripped = ruleReviewLogMutationRowSchema.parse({ ...validAnswer(), updated_seq: 3 });
    expect('updated_seq' in stripped).toBe(false);
  });

  it("a PULLED answer is lenient (a newer bundle's question) and needs its seq", () => {
    const newer = { ...validAnswer({ item_id: 'later.kind.Of-Question', answer: 'Some Code' }) };
    expect(ruleReviewLogRowSchema.safeParse({ ...newer, updated_seq: 9 }).success).toBe(true);
    expect(ruleReviewLogRowSchema.safeParse(newer).success).toBe(false);
    const pulled = syncChangesSchema.safeParse({ rule_review_log: [{ ...newer, updated_seq: 9 }] });
    expect(pulled.success).toBe(true);
    expect(pulled.data?.rule_review_log).toHaveLength(1);
  });

  it('syncMutationSchema takes a string pk that names the row', () => {
    expect(syncMutationSchema.safeParse(mutation(validAnswer())).success).toBe(true);
    expect(syncMutationSchema.safeParse(mutation(validAnswer(), 'OTHER')).success).toBe(false);
    expect(syncTableNameSchema.safeParse('rule_review_log').success).toBe(true);
  });
});
