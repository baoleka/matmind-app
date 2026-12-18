/**
 * Item 3 step 3 — the 0006 content fill (docs/SPEC.md §3 "Reference pages",
 * §12 "Content fill 0006"): the owner decision of 2026-09-28 on the 36
 * trigger-less migration orphans, 16 reference pages + 20 drafted triggers.
 *
 * - The source (scripts/content/triggers-2026-09.json): its zod shape, 36 =
 *   20 + 16, the house style of a trigger, the answer-leak lint, the types.
 * - The migration: byte-identical to `buildFillSql()`, cut by wrangler's own
 *   statement splitter into one UPDATE per row plus the counter.
 * - The seed (when scripts/migrate/seed.json exists): every id is a real
 *   trigger-less orphan, and seed + fill leaves every live technique a
 *   reference page or a card with a situation — no name-first front left.
 * - The SQL on a real D1 engine: wrangler's own local D1 (`getPlatformProxy`,
 *   the engine `wrangler d1 --local` runs; in memory, remote bindings off —
 *   the machine's Node 20 has no node:sqlite, SPEC §1), fed with the
 *   migrations exactly as wrangler applies them (its splitter, one batch per
 *   file). Only the declared `wrangler` dependency is imported, never its
 *   transitive `miniflare`. Guards, seqs, the counter, idempotence, the empty
 *   database, and the sync consequences through the Worker's own
 *   `pullChanges` / `readChangeSeq` / `applyMutations`. The client half of
 *   the sync argument (a pulled row lands whatever its updated_at) is in
 *   tests/sync-engine.test.ts.
 */
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getPlatformProxy, unstable_splitSqlQuery, type PlatformProxy } from 'wrangler';
import { situationGaps, type SessionResult } from '../src/app/screens/review/reviewLogic';
import { TECHNIQUE_TYPE_NAMES } from '../src/shared/constants';
import { hasTrigger, isReference, isReviewCard, situationFor } from '../src/shared/situation';
import type { PositionRow, TechniqueRow } from '../src/shared/types';
import { applyMutations, pullChanges, readChangeSeq } from '../src/worker/db';
import {
  FILL_SQL,
  applyFill,
  blankSql,
  buildFillSql,
  buildRecountSql,
  fillFileSchema,
  isFillBlank,
  loadFill,
  type FillCard,
} from '../scripts/content/gen-fill';
import { listDir } from './helpers/walk';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const MIGRATIONS_DIR = path.join(ROOT, 'migrations');
const FILL_JSON_PATH = path.join(ROOT, 'scripts', 'content', 'triggers-2026-09.json');
const SEED_JSON = path.join(ROOT, 'scripts', 'migrate', 'seed.json');
const SEED_SQL = path.join(ROOT, 'scripts', 'migrate', 'seed.sql');

const fill = loadFill();
const cards = fill.entries.filter((e): e is FillCard => e.kind === 'card');
const references = fill.entries.filter((e) => e.kind === 'reference');

// ─── Lints (each tested on a bad example first, so none is vacuous) ──────────

/** Name words that say nothing about which technique is meant. */
const GENERIC_WORDS: ReadonlySet<string> = new Set([
  'the',
  'from',
  'when',
  'with',
  'into',
  'onto',
  'then',
  'your',
  'their',
  'this',
  'that',
]);

function words(text: string): string[] {
  return text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
}

/** A word's stem for the leak lint: its first four letters (stands ~ standing, pass ~ passing). */
const stem = (word: string): string => word.slice(0, 4);

/**
 * Name words the trigger gives away, outside the generic words and the
 * entry's allowTokens: a word of 4+ letters repeated or inflected (the
 * trigger has a 4+ letter word with the same first four letters), or a
 * 3-letter word repeated as it is (tap, hip, dlr). Shorter words carry no
 * name on their own.
 */
function leakedNameWords(entry: Pick<FillCard, 'name' | 'trigger' | 'allowTokens'>): string[] {
  const allowed = new Set((entry.allowTokens ?? []).map((token) => token.toLowerCase()));
  const said = words(entry.trigger);
  const saidStems = new Set(said.filter((word) => word.length >= 4).map(stem));
  return words(entry.name).filter((word) => {
    if (word.length < 3 || GENERIC_WORDS.has(word) || allowed.has(word)) return false;
    return word.length === 3 ? said.includes(word) : saidStems.has(stem(word));
  });
}

/**
 * The 16 reference pages of the owner decision, by id: a card ↔ page swap is a
 * deliberate edit here. The event's gameplan page is the 16th, pinned by its
 * suffix (its id names the event).
 */
const REFERENCE_IDS = [
  'additional_hq_tips',
  'belt_progression_reference',
  'example_sequences_to_drill',
  'foot_position',
  'fundamental_concepts',
  'fundamental_movements',
  'general_principles',
  'general_principles__guard_passing',
  'maintaining_advantage',
  'passing_from_flanked_position',
  'removing_opponent_controls',
  'specific_grips',
  'specific_reactions_&_counters',
  'stance_&_grip_fighting',
  'upper_body_connection',
];
const isGameplanPage = (id: string): boolean => id.endsWith('_gameplan');

/** The house style of the 43 owner-written triggers. */
function styleProblems(trigger: string): string[] {
  const problems: string[] = [];
  const count = (trigger.match(/[\p{L}\p{N}][\p{L}\p{N}'’]*/gu) ?? []).length;
  if (count < 4 || count > 12) problems.push(`${count} words (4–12)`);
  if (trigger !== trigger.trim()) problems.push('surrounding whitespace');
  if (!/^\p{Lu}/u.test(trigger)) problems.push('does not start with a capital');
  const titled = trigger
    .split(/\s+/)
    .slice(1)
    .filter((word) => /^\p{Lu}\p{Ll}/u.test(word));
  if (titled.length > 0) problems.push(`not sentence case: ${titled.join(' ')}`);
  if (/^(when|if)\b/i.test(trigger)) problems.push('leading When/If (the card adds its own)');
  // A dash too: the moment is a line of its own, not the start of one.
  if (/[.!?…—–-]$/u.test(trigger)) problems.push('final punctuation');
  if (/\b(he|him|his|himself|she|her|hers|herself)\b/i.test(trigger)) {
    problems.push('gendered pronoun (the house style says opponent / they / their)');
  }
  return problems;
}

/** The "quoted" fragments of a why line. */
function quotes(why: string): string[] {
  return [...why.matchAll(/"([^"]+)"/g)].map((m) => m[1] ?? '');
}

describe('the source: scripts/content/triggers-2026-09.json', () => {
  it('parses against the zod shape, 36 unique ids = 20 cards + 16 reference pages', () => {
    const raw: unknown = JSON.parse(readFileSync(FILL_JSON_PATH, 'utf8'));
    expect(fillFileSchema.safeParse(raw).success).toBe(true);
    expect(fill.decided).toBe('2026-09-28');
    expect(fill.entries).toHaveLength(36);
    expect(new Set(fill.entries.map((e) => e.id)).size).toBe(36);
    expect(cards).toHaveLength(20);
    expect(references).toHaveLength(16);
    // The classification itself, by id (the owner decision's 16 reference pages).
    const ids = references.map((e) => e.id);
    expect(ids.filter((id) => !isGameplanPage(id)).sort()).toEqual(REFERENCE_IDS);
    expect(ids.filter(isGameplanPage)).toHaveLength(1);
    expect(REFERENCE_IDS).toHaveLength(15);
    // The shape is strict: a reference page carries no trigger or type.
    const reference = { id: 'x', name: 'X', position_id: 'p', kind: 'reference', why: 'w' };
    expect(fillFileSchema.safeParse({ ...fill, entries: [reference] }).success).toBe(true);
    for (const extra of [{ trigger: 'Opponent posts' }, { type: 'sweep' }]) {
      const entries = [{ ...reference, ...extra }];
      expect(fillFileSchema.safeParse({ ...fill, entries }).success).toBe(false);
    }
  });

  it('every card is typed with one of the 10 technique types, never the reference sentinel', () => {
    const types = new Set<string>(TECHNIQUE_TYPE_NAMES);
    expect(types.size).toBe(10);
    for (const card of cards) {
      expect(types.has(card.type), card.id).toBe(true);
      expect(isReference({ type: card.type }), card.id).toBe(false);
    }
    const bad = { ...fill, entries: [{ ...cards[0], type: 'reference' }] };
    expect(fillFileSchema.safeParse(bad).success).toBe(false);
  });

  it('style: 4–12 words, sentence case, no leading When/If, no final period, no gendered pronoun', () => {
    expect(styleProblems('When he posts his hand.')).toEqual([
      'leading When/If (the card adds its own)',
      'final punctuation',
      'gendered pronoun (the house style says opponent / they / their)',
    ]);
    expect(styleProblems('opponent Posts')).toHaveLength(3);
    expect(styleProblems('Opponent blocks the first attempt —')).toEqual(['final punctuation']);
    expect(styleProblems('Opponent blocks the first attempt -')).toEqual(['final punctuation']);
    expect(styleProblems('Opponent steps back with both hands on your knees')).toEqual([]);
    for (const card of cards) expect(styleProblems(card.trigger), card.id).toEqual([]);
  });

  it('leak lint: never the name, no name word of 4+ letters unless allowed and explained in why', () => {
    expect(
      leakedNameWords({ name: 'Tap Sweep', trigger: 'Opponent shuts down the sweep' }),
    ).toEqual(['sweep']);
    expect(
      leakedNameWords({ name: 'Sweep from Octopus', trigger: 'Wrap locked from the octopus' }),
    ).toEqual(['octopus']);
    // An inflected name word (same first four letters) leaks too.
    expect(
      leakedNameWords({
        name: 'When Opponent Stands Up',
        trigger: 'Opponent standing up out of your closed guard',
        allowTokens: ['Opponent'],
      }),
    ).toEqual(['stands']);
    expect(
      leakedNameWords({ name: 'DLR Passing', trigger: 'Opponent will not let you pass' }),
    ).toEqual(['passing']);
    // A distinctive 3-letter name word leaks as it is; "the" says nothing.
    expect(
      leakedNameWords({
        name: 'DLR Passing',
        trigger: 'Stuck in their DLR hook with the far knee on your hip',
      }),
    ).toEqual(['dlr']);
    expect(
      leakedNameWords({ name: 'Tap Sweep', trigger: 'Opponent posts, you tap the knee' }),
    ).toEqual(['tap']);
    expect(
      leakedNameWords({
        name: 'Over-the-Shoulder Grip',
        trigger: 'Opponent wins the inside position first',
      }),
    ).toEqual([]);
    for (const card of cards) {
      expect(card.trigger.toLowerCase(), card.id).not.toContain(card.name.toLowerCase());
      expect(leakedNameWords(card), card.id).toEqual([]);
      for (const token of card.allowTokens ?? []) {
        // An allowance is a real name word the trigger uses, and why says why.
        expect(words(card.name), `${card.id}: ${token}`).toContain(token.toLowerCase());
        expect(words(card.trigger), `${card.id}: ${token}`).toContain(token.toLowerCase());
        expect(card.why.toLowerCase(), `${card.id}: ${token}`).toContain(
          `"${token.toLowerCase()}"`,
        );
      }
    }
    expect(cards.filter((c) => c.allowTokens !== undefined).map((c) => c.id)).toEqual([
      'when_opponent_stands_up',
      'tap_sweep',
    ]);
  });

  it('no two cards of one position share a trigger; every why quotes something', () => {
    const seen = new Set<string>();
    for (const card of cards) {
      const key = `${card.position_id}|${card.trigger.toLowerCase()}`;
      expect(seen.has(key), card.id).toBe(false);
      seen.add(key);
    }
    for (const entry of fill.entries) expect(quotes(entry.why).length, entry.id).toBeGreaterThan(0);
  });
});

describe('the migration: migrations/0006_content_fill.sql', () => {
  const sql = readFileSync(FILL_SQL, 'utf8');

  it('is exactly buildFillSql() of the source (0006 is APPLIED: never regenerate it — a data fix is a new 0007+ migration)', () => {
    expect(sql).toBe(buildFillSql(fill.entries));
  });

  it("wrangler's own splitter cuts it into one guarded UPDATE per entry, the counter last", () => {
    const statements = unstable_splitSqlQuery(sql);
    expect(statements).toHaveLength(fill.entries.length + 1);
    for (const [i, entry] of fill.entries.entries()) {
      const statement = statements[i] ?? '';
      expect(statement.startsWith('UPDATE techniques'), entry.id).toBe(true);
      expect(statement, entry.id).toContain(`WHERE id = '${entry.id.replaceAll("'", "''")}'`);
      expect(statement, entry.id).toContain('AND deleted_at IS NULL');
      // Still the technique it was drafted for: same name, same position.
      expect(statement, entry.id).toContain(`AND name = '${entry.name.replaceAll("'", "''")}'`);
      expect(statement, entry.id).toContain(
        `AND position_id = '${entry.position_id.replaceAll("'", "''")}'`,
      );
      expect(statement, entry.id).toContain(`AND ${blankSql('trigger')}`);
      expect(statement, entry.id).not.toContain('updated_at');
      expect(statement, entry.id).not.toContain('revisions');
    }
    expect(statements.at(-1)).toMatch(/^UPDATE meta\s+SET value = /);
    // A quote in a comment could open a string, and a semicolon end a
    // statement, for a splitter that does not skip comments (D1's remote parse
    // is not under test here): no comment has either, as the header says.
    const comments = sql.split('\n').filter((line) => line.startsWith('--'));
    expect(comments.length).toBeGreaterThan(fill.entries.length);
    expect(comments.filter((line) => /['"`;]/.test(line))).toEqual([]);
    expect(comments.join('\n')).toContain(
      'No comment here carries a quote character or a semicolon',
    );
    // So a naive cut at every semicolon (no comment skipping) gives the same statements.
    const naive = sql
      .split(';')
      .map((part) =>
        part
          .split('\n')
          .filter((line) => !line.startsWith('--'))
          .join('\n')
          .trim(),
      )
      .filter((part) => part !== '');
    expect(naive).toEqual(statements.map((s) => s.replace(/;$/, '').trim()));
  });

  it('the header covers both kinds of a renamed or moved row: a card asked by name, a page kept a review card', () => {
    const header = sql
      .split('\n')
      .filter((line) => line.startsWith('--'))
      .map((line) => line.replace(/^--\s?/, ''))
      .join(' ')
      .replace(/\s+/g, ' ');
    expect(header).toContain('a card is asked by name until a trigger is set');
    expect(header).toContain(
      'a page stays a review card, asked by name, until its Review card switch is turned off',
    );
  });

  it('SPEC §14 step 5 prints buildRecountSql(): the fill ids only, the fill’s blank (npx tsx scripts/content/gen-fill.ts --recount)', () => {
    const flat = (text: string): string => text.replace(/\s+/g, ' ').trim();
    const spec = flat(readFileSync(path.join(ROOT, 'docs', 'SPEC.md'), 'utf8'));
    const query = buildRecountSql(fill.entries);
    // SPEC shows it with its two id lists elided (`--recount` prints them in full).
    const elided = [
      `<the ${references.length} reference page ids>`,
      `<the ${cards.length} card ids>`,
    ];
    let list = 0;
    const shown = query.replace(/(?:\n *'[^\n]*)+/g, () => `\n${elided[list++] ?? '?'}`);
    expect(list).toBe(2);
    expect(spec).toContain(flat(shown));
    // Scoped to the fill: every entry id is listed, once.
    for (const entry of fill.entries) {
      expect(query.split(`'${entry.id.replaceAll("'", "''")}'`), entry.id).toHaveLength(2);
    }
    expect(query).toContain(blankSql('trigger'));
    // The unscoped count it replaced is gone.
    expect(spec).not.toContain("SELECT SUM(type = 'reference'), SUM(");
  });
});

// ─── The seed (local only: seed.json / seed.sql are gitignored) ──────────────

interface SeedFile {
  positions: PositionRow[];
  techniques: TechniqueRow[];
}

function readSeed(): SeedFile {
  return JSON.parse(readFileSync(SEED_JSON, 'utf8')) as SeedFile;
}

function liveTechniques(seed: SeedFile): TechniqueRow[] {
  const livePositions = new Set(
    seed.positions.filter((p) => p.deleted_at === null).map((p) => p.id),
  );
  return seed.techniques.filter((t) => t.deleted_at === null && livePositions.has(t.position_id));
}

describe('the seed', () => {
  it.skipIf(!existsSync(SEED_JSON))(
    'every entry is a live trigger-less, type-less migration orphan of the seed, name and position exact; every why quotes its notes',
    () => {
      const seed = readSeed();
      const byId = new Map(seed.techniques.map((t) => [t.id, t]));
      for (const entry of fill.entries) {
        const t = byId.get(entry.id);
        expect(t, entry.id).toBeDefined();
        if (t === undefined) continue;
        expect([t.name, t.position_id], entry.id).toEqual([entry.name, entry.position_id]);
        expect(t.deleted_at, entry.id).toBeNull();
        expect(t.in_gameplan, entry.id).toBe(0);
        expect(isFillBlank(t.trigger) && isFillBlank(t.type), entry.id).toBe(true);
        expect(
          quotes(entry.why).some((q) => t.notes_md.includes(q)),
          `${entry.id}: no quoted line of its notes`,
        ).toBe(true);
      }
      // …and the 36 are exactly the seed's trigger-less live techniques.
      const triggerless = liveTechniques(seed).filter((t) => !hasTrigger(t));
      expect(triggerless.map((t) => t.id).sort()).toEqual(fill.entries.map((e) => e.id).sort());
    },
  );

  it.skipIf(!existsSync(SEED_JSON))(
    'seed + fill: every live technique is a reference page or a card with a situation; fronts unique per position; no gap left',
    () => {
      const seed = readSeed();
      const filled = applyFill(liveTechniques(seed), fill.entries);
      const referencePages = filled.filter(isReference);
      const reviewCards = filled.filter(isReviewCard);
      expect(referencePages.map((t) => t.id).sort()).toEqual(references.map((e) => e.id).sort());
      expect(reviewCards.every(hasTrigger)).toBe(true);
      expect(filled.length).toBe(referencePages.length + reviewCards.length);
      expect(reviewCards.length).toBe(filled.length - 16);

      const fronts = new Map<string, string[]>();
      for (const t of reviewCards) {
        const situation = situationFor(t);
        expect(situation.kind, t.id).toBe('trigger');
        expect(situation.text, t.id).not.toContain(t.name);
        const key = `${t.position_id} | ${situation.text}`;
        fronts.set(key, [...(fronts.get(key) ?? []), t.id]);
      }
      expect([...fronts.values()].filter((ids) => ids.length > 1)).toEqual([]);

      const results: SessionResult[] = reviewCards.map((t) => ({
        techniqueId: t.id,
        techniqueName: t.name,
        quality: 4,
        advanced: true,
        nextReview: null,
        reviewedAt: '2026-09-28T10:00:00.000Z',
        trigger: t.trigger,
        positionId: t.position_id,
      }));
      expect(situationGaps(results, Number.POSITIVE_INFINITY)).toEqual({ rows: [], more: 0 });
    },
  );
});

// ─── The SQL on a real D1 engine ─────────────────────────────────────────────

const SEEDED_AT = '2026-07-09T09:45:00.000Z';
const EDITED_AT = '2026-09-29T08:00:00.000Z';
/** The fixture's change counter: above every fixture seq, like a database with history. */
const COUNTER = 100;
const SCENARIOS = [
  'fresh',
  'guards',
  'again',
  'empty',
  'blank',
  'sync',
  'seed',
  'recount',
  'restored',
  'restoredUnraised',
] as const;
/** The database a Time Travel restore to the step-2a bookmark leaves: 0001–0004 only (SPEC §14). */
const BEFORE_RELEASE: ReadonlySet<Scenario> = new Set<Scenario>(['restored', 'restoredUnraised']);
type Scenario = (typeof SCENARIOS)[number];

let proxy: PlatformProxy<Record<Scenario, D1Database>> | null = null;
let configDir: string | null = null;
const dbs = new Map<Scenario, D1Database>();

function d1(name: Scenario): D1Database {
  const db = dbs.get(name);
  if (db === undefined) throw new Error(`no D1 for ${name}`);
  return db;
}

/** A file applied the way `wrangler d1 migrations apply --local` does: its splitter, one batch. */
async function applySqlFile(db: D1Database, file: string): Promise<void> {
  const statements = unstable_splitSqlQuery(readFileSync(file, 'utf8'));
  await db.batch(statements.map((statement) => db.prepare(statement)));
}

/** The migrations the remote database already has (SPEC §14): the release applies the rest. */
const LIVE_MIGRATIONS = ['0001_init.sql', '0002_auth.sql', '0003_srs_seed.sql', '0004_media.sql'];

/**
 * Migrations released after the fill: the tables of 0007 and 0009 are read by
 * the sync routes (pullChanges walks every synced table), so every database
 * the routes run on here needs them too. 0008 (the Standing retag) is data
 * only, and a no-op on the schema-only databases these run on, before any
 * seeding. Independent of the fill's data.
 */
const LATER_MIGRATIONS = [
  '0007_weekly_themes.sql',
  '0008_standing_takedowns.sql',
  '0009_offmat_entries.sql',
  '0010_rule_review_log.sql',
];

/**
 * Every migration before `before` ('0006': the schema the fill lands on, plus
 * LATER_MIGRATIONS; '0005': the live remote schema, which a restore to the
 * step-2a bookmark brings back).
 */
async function applySchema(db: D1Database, before: '0005' | '0006' = '0006'): Promise<void> {
  const files = listDir(MIGRATIONS_DIR)
    .filter(
      (name) =>
        /^\d{4}_.*\.sql$/.test(name) && (name < before || (before === '0006' && name >= '0007')),
    )
    .sort();
  expect(files).toEqual(
    before === '0006'
      ? [...LIVE_MIGRATIONS, '0005_layout.sql', ...LATER_MIGRATIONS]
      : LIVE_MIGRATIONS,
  );
  for (const name of files) await applySqlFile(db, path.join(MIGRATIONS_DIR, name));
}

function technique(id: string, positionId: string, over: Partial<TechniqueRow> = {}): TechniqueRow {
  return {
    id,
    position_id: positionId,
    name: id,
    type: null,
    leads_to: null,
    trigger: null,
    priority: null,
    cue: null,
    gi_only: 0,
    in_gameplan: 0,
    notes_md: `- notes of ${id}`,
    sort_order: 0,
    created_at: SEEDED_AT,
    updated_at: SEEDED_AT,
    deleted_at: null,
    ...over,
  };
}

/** A card of the owner's game plan that the fill does not target. */
const KNEE_CUT = technique('knee_cut', 'guard_passing', {
  name: 'Knee Cut',
  type: 'pass',
  trigger: 'Opponent turns in, knee shield down',
  in_gameplan: 1,
});

/**
 * The fill's 36 rows as the migration left them (trigger and type blank),
 * plus KNEE_CUT; `edit` stands in for owner edits made before the fill.
 */
async function seedFixture(
  db: D1Database,
  edit: (row: TechniqueRow) => TechniqueRow = (row) => row,
): Promise<TechniqueRow[]> {
  const positionIds = [...new Set([...fill.entries.map((e) => e.position_id), 'guard_passing'])];
  const rows = [
    ...fill.entries.map((e) => technique(e.id, e.position_id, { name: e.name })),
    KNEE_CUT,
  ].map(edit);
  let seq = 0;
  const statements = positionIds.map((id, i) => {
    seq += 1;
    return db
      .prepare(
        `INSERT INTO positions (id, name, kind, type, notes_md, sort_order, created_at, updated_at, updated_seq, deleted_at)
         VALUES (?, ?, 'position', NULL, '', ?, ?, ?, ?, NULL)`,
      )
      .bind(id, id, i, SEEDED_AT, SEEDED_AT, seq);
  });
  for (const t of rows) {
    seq += 1;
    statements.push(
      db
        .prepare(
          `INSERT INTO techniques (id, position_id, name, type, leads_to, trigger, priority, cue, gi_only,
             in_gameplan, notes_md, sort_order, created_at, updated_at, updated_seq, deleted_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          t.id,
          t.position_id,
          t.name,
          t.type,
          t.leads_to,
          t.trigger,
          t.priority,
          t.cue,
          t.gi_only,
          t.in_gameplan,
          t.notes_md,
          t.sort_order,
          t.created_at,
          t.updated_at,
          seq,
          t.deleted_at,
        ),
    );
  }
  expect(seq).toBeLessThan(COUNTER);
  statements.push(
    db.prepare("UPDATE meta SET value = ? WHERE key = 'change_seq'").bind(String(COUNTER)),
  );
  await db.batch(statements);
  return rows;
}

interface Snapshot {
  id: string;
  trigger: string | null;
  type: string | null;
  updated_at: string;
  updated_seq: number;
  deleted_at: string | null;
}

async function snapshot(db: D1Database): Promise<Map<string, Snapshot>> {
  const { results } = await db
    .prepare(
      'SELECT id, trigger, type, updated_at, updated_seq, deleted_at FROM techniques ORDER BY id',
    )
    .all<Snapshot>();
  return new Map(results.map((row) => [row.id, row]));
}

/** SPEC §14 step 5's count, exactly as `buildRecountSql` prints it. */
async function recount(
  db: D1Database,
): Promise<{ reference_pages: number | null; triggerless_cards: number | null } | null> {
  return db
    .prepare(buildRecountSql(fill.entries))
    .first<{ reference_pages: number | null; triggerless_cards: number | null }>();
}

async function revisionCount(db: D1Database): Promise<number> {
  const row = await db.prepare('SELECT COUNT(*) AS n FROM revisions').first<{ n: number }>();
  return row?.n ?? -1;
}

function changedIds(before: Map<string, Snapshot>, after: Map<string, Snapshot>): string[] {
  return [...after.values()]
    .filter((row) => JSON.stringify(row) !== JSON.stringify(before.get(row.id)))
    .map((row) => row.id);
}

describe('the SQL on D1 (wrangler getPlatformProxy, the engine of wrangler d1 --local)', () => {
  beforeAll(async () => {
    // A throwaway config (one local D1 per scenario) in a temp dir: nothing is
    // persisted, no .env is read, and no binding can reach a remote database.
    configDir = mkdtempSync(path.join(tmpdir(), 'content-fill-'));
    const configPath = path.join(configDir, 'wrangler.json');
    writeFileSync(
      configPath,
      JSON.stringify({
        name: 'content-fill-test',
        compatibility_date: '2026-04-26', // wrangler.jsonc's
        d1_databases: SCENARIOS.map((name) => ({
          binding: name,
          database_name: `content-fill-${name}`,
          database_id: `content-fill-${name}`,
        })),
      }),
    );
    proxy = await getPlatformProxy<Record<Scenario, D1Database>>({
      configPath,
      persist: false,
      remoteBindings: false,
      envFiles: [],
    });
    for (const name of SCENARIOS) {
      const db = proxy.env[name];
      await applySchema(db, BEFORE_RELEASE.has(name) ? '0005' : '0006');
      dbs.set(name, db);
    }
  }, 60_000);

  afterAll(async () => {
    await proxy?.dispose();
    if (configDir !== null) rmSync(configDir, { recursive: true, force: true });
  });

  it('fills the 36 rows: triggers + types on 20 cards, 16 reference pages; distinct seqs above the old counter, the counter + 36; updated_at untouched; no revision', async () => {
    const db = d1('fresh');
    const rows = await seedFixture(db);
    const before = await snapshot(db);
    await applySqlFile(db, FILL_SQL);
    const after = await snapshot(db);

    const touched = changedIds(before, after);
    expect(touched.sort()).toEqual(fill.entries.map((e) => e.id).sort());
    for (const card of cards) {
      expect(after.get(card.id), card.id).toMatchObject({ trigger: card.trigger, type: card.type });
    }
    for (const ref of references) {
      expect(after.get(ref.id), ref.id).toMatchObject({ trigger: null, type: 'reference' });
    }
    // Seqs: one per row, consecutive from the old counter + 1, in file order.
    expect(fill.entries.map((e) => after.get(e.id)?.updated_seq)).toEqual(
      fill.entries.map((_, i) => COUNTER + 1 + i),
    );
    expect(await readChangeSeq(db)).toBe(COUNTER + 36);
    for (const row of after.values()) expect(row.updated_at, row.id).toBe(SEEDED_AT);
    expect(after.get('knee_cut')).toEqual(before.get('knee_cut'));
    expect(await revisionCount(db)).toBe(0);
    // The SQL and its JS twin (applyFill: verify.ts, the seed checks) agree.
    const twin = applyFill(rows, fill.entries);
    for (const t of twin) {
      expect([after.get(t.id)?.trigger, after.get(t.id)?.type], t.id).toEqual([t.trigger, t.type]);
    }
  });

  it('guards: an owner trigger, a tombstone, a typed or reference-marked row, a renamed or moved row and a blank-looking trigger are respected', async () => {
    const db = d1('guards');
    const owner: Record<string, Partial<TechniqueRow>> = {
      tap_sweep: { trigger: 'Owner wrote this situation' }, // card with an owner trigger: untouched
      sleeve_sweep: { deleted_at: EDITED_AT }, // tombstone: untouched
      dlr_passing: { type: 'reference' }, // a card the owner made a reference page: untouched
      omoplata_escape: { type: 'submission' }, // owner-typed card: trigger filled, type kept
      specific_grips: { type: 'pass' }, // a reference page the owner typed: stays a card
      fundamental_concepts: { trigger: 'Owner kept this as a card' }, // ditto, with a trigger
      foot_position: { trigger: ' \t\r\n' }, // whitespace only = blank: marked reference
      // Renamed or moved since the draft (the id stays): untouched, asked by name.
      triangle_escape: { name: 'Leg Triangle Defense' }, // a renamed card
      example_sequences_to_drill: { position_id: 'guard_passing' }, // a moved reference page
    };
    const rows = await seedFixture(db, (row) => ({ ...row, ...owner[row.id] }));
    const before = await snapshot(db);
    await applySqlFile(db, FILL_SQL);
    const after = await snapshot(db);

    for (const id of [
      'tap_sweep',
      'sleeve_sweep',
      'dlr_passing',
      'specific_grips',
      'fundamental_concepts',
      'triangle_escape',
      'example_sequences_to_drill',
    ]) {
      expect(after.get(id), id).toEqual(before.get(id));
    }
    expect(after.get('omoplata_escape')).toMatchObject({
      trigger: cards.find((c) => c.id === 'omoplata_escape')?.trigger,
      type: 'submission',
    });
    expect(after.get('foot_position')).toMatchObject({ trigger: ' \t\r\n', type: 'reference' });

    const touched = changedIds(before, after);
    expect(touched).toHaveLength(36 - 7);
    const seqs = touched.map((id) => after.get(id)?.updated_seq ?? 0);
    expect(new Set(seqs).size).toBe(touched.length);
    expect(Math.min(...seqs)).toBe(COUNTER + 1);
    expect(Math.max(...seqs)).toBe(COUNTER + touched.length);
    expect(await readChangeSeq(db)).toBe(COUNTER + touched.length);
    expect(await revisionCount(db)).toBe(0);
    const twin = applyFill(rows, fill.entries);
    for (const t of twin) {
      expect([after.get(t.id)?.trigger, after.get(t.id)?.type], t.id).toEqual([t.trigger, t.type]);
    }
  });

  it('re-applied, it changes nothing: no row, no seq, not the counter', async () => {
    const db = d1('again');
    await seedFixture(db);
    await applySqlFile(db, FILL_SQL);
    const once = await snapshot(db);
    const counter = await readChangeSeq(db);
    await applySqlFile(db, FILL_SQL);
    expect(await snapshot(db)).toEqual(once);
    expect(await readChangeSeq(db)).toBe(counter);
    expect(counter).toBe(COUNTER + 36);
  });

  it('on an empty database (schema only, as a fresh `migrations apply` runs it) it is a no-op', async () => {
    const db = d1('empty');
    await applySqlFile(db, FILL_SQL);
    expect((await snapshot(db)).size).toBe(0);
    expect(await readChangeSeq(db)).toBe(0);
  });

  it("blank(): SQL trims space, tab, LF and CR only — like isFillBlank; what SQL calls blank the app's nonBlank calls blank", async () => {
    const db = d1('blank');
    const values = [null, '', ' ', '\t', '\n', '\r', ' \t\r\n ', 'x', ' x ', ' ', '\v', '\f'];
    for (const value of values) {
      const row = await db
        .prepare(`SELECT ${blankSql('trigger')} AS blank FROM (SELECT ? AS trigger)`)
        .bind(value)
        .first<{ blank: number }>();
      const sqlBlank = row?.blank === 1;
      expect(sqlBlank, JSON.stringify(value)).toBe(isFillBlank(value));
      // SQL-blank ⇒ no trigger in the app. The converse fails only for exotic
      // whitespace (NBSP, VT, FF): the fill then skips a row the app shows as
      // trigger-less — the safe direction (it never overwrites).
      if (sqlBlank) expect(hasTrigger({ trigger: value }), JSON.stringify(value)).toBe(false);
    }
    expect(isFillBlank(' ')).toBe(false);
    expect(hasTrigger({ trigger: ' ' })).toBe(false);
  });

  it("sync: a device at the old cursor pulls exactly the filled rows; bootstrap's cursor covers them; a device's pending edit still wins, with no conflict or revision", async () => {
    const db = d1('sync');
    const rows = await seedFixture(db);
    await applySqlFile(db, FILL_SQL);

    // Every device's cursor is <= the old counter: its next pull is the fill.
    const pulled = await pullChanges(db, COUNTER);
    expect(Object.keys(pulled)).toEqual(['techniques']);
    const pulledRows = pulled.techniques ?? [];
    expect(pulledRows.map((r) => r.id).sort()).toEqual(fill.entries.map((e) => e.id).sort());
    expect(pulledRows.every((r) => r.updated_at === SEEDED_AT)).toBe(true);
    expect(await readChangeSeq(db)).toBe(COUNTER + 36); // a bootstrap's cursor

    // A device edited Close Hip Control offline (notes only) before it saw the
    // fill: its op carries a newer updated_at and the base it last saw.
    const seeded = rows.find((r) => r.id === 'close_hip_control');
    expect(seeded).toBeDefined();
    if (seeded === undefined) return;
    const edited: TechniqueRow = { ...seeded, notes_md: 'edited offline', updated_at: EDITED_AT };
    const response = await applyMutations(
      db,
      COUNTER,
      [
        {
          opId: '01J0000000000000000000EDIT1',
          table: 'techniques',
          pk: edited.id,
          row: edited,
          baseUpdatedAt: SEEDED_AT,
        },
      ],
      EDITED_AT,
    );
    expect(response.results).toEqual([{ opId: '01J0000000000000000000EDIT1', status: 'applied' }]);
    expect(response.conflicts).toEqual([]);
    expect(await revisionCount(db)).toBe(0);
    const row = (await snapshot(db)).get('close_hip_control');
    // The human edit replaced the fill for that row (trigger blank again: the
    // card is asked by name until a trigger is set) with a fresh seq.
    expect(row).toMatchObject({ trigger: null, type: null, updated_at: EDITED_AT });
    expect(row?.updated_seq ?? 0).toBeGreaterThan(COUNTER + 36);
    // The device's response carries the other filled rows and its own echo.
    const echoed = (response.changes.techniques ?? []).map((r) => r.id);
    expect(echoed).toContain('close_hip_control');
    expect(echoed).toHaveLength(36);

    // The same on a REFERENCE row (SPEC §3, §12): a device that had not pulled
    // the fill edits General Principles (guard passing) offline. Its full row
    // carries the pre-fill type (null), so the page is a review card again —
    // asked by name — until its Review card switch is turned off again.
    const page = rows.find((r) => r.id === 'general_principles__guard_passing');
    expect(page).toBeDefined();
    if (page === undefined) return;
    expect((await snapshot(db)).get(page.id)?.type).toBe('reference');
    const pageEdit: TechniqueRow = { ...page, notes_md: 'edited offline', updated_at: EDITED_AT };
    const pageResponse = await applyMutations(
      db,
      COUNTER + 37,
      [
        {
          opId: '01J0000000000000000000EDIT2',
          table: 'techniques',
          pk: pageEdit.id,
          row: pageEdit,
          baseUpdatedAt: SEEDED_AT,
        },
      ],
      EDITED_AT,
    );
    expect(pageResponse.results).toEqual([
      { opId: '01J0000000000000000000EDIT2', status: 'applied' },
    ]);
    expect(pageResponse.conflicts).toEqual([]);
    expect(await revisionCount(db)).toBe(0);
    const reverted = (await snapshot(db)).get(page.id);
    expect(reverted).toMatchObject({ trigger: null, type: null, updated_at: EDITED_AT });
    expect(isReviewCard({ type: reverted?.type ?? null })).toBe(true);
    expect(situationFor({ ...page, type: reverted?.type ?? null }).kind).toBe('fallback');
  });

  it('the §14 step-5 recount counts the fill rows only, with the fill’s blank: an owner’s new trigger-less card is not a shortfall; a rename or a move is', async () => {
    const db = d1('recount');
    const moved: Record<string, Partial<TechniqueRow>> = {
      triangle_escape: { name: 'Leg Triangle Defense' }, // renamed before the fill: not filled
      example_sequences_to_drill: { position_id: 'guard_passing' }, // moved before the fill: not filled
      sleeve_sweep: { deleted_at: EDITED_AT }, // deleted: neither count
    };
    await seedFixture(db, (row) => ({ ...row, ...moved[row.id] }));
    // A trigger-less card the owner created since July (Library or Inbox): not the fill's.
    const ownerCard = technique('owner_new_card', 'guard_passing', { name: 'Owner New Card' });
    await db
      .prepare(
        `INSERT INTO techniques (id, position_id, name, type, leads_to, trigger, priority, cue, gi_only,
           in_gameplan, notes_md, sort_order, created_at, updated_at, updated_seq, deleted_at)
         VALUES (?, ?, ?, NULL, NULL, NULL, NULL, NULL, 0, 0, '', 0, ?, ?, 99, NULL)`,
      )
      .bind(ownerCard.id, ownerCard.position_id, ownerCard.name, SEEDED_AT, SEEDED_AT)
      .run();
    expect(await recount(db)).toEqual({ reference_pages: 0, triggerless_cards: 19 });

    await applySqlFile(db, FILL_SQL);
    expect(await recount(db)).toEqual({ reference_pages: 15, triggerless_cards: 1 });
    // The query SPEC §14 used to print counted the owner's card as a fill shortfall
    // (3 = the owner's card + the renamed card + the moved page, one bucket for all).
    const old = await db
      .prepare(
        "SELECT SUM(COALESCE(type, '') <> 'reference' AND TRIM(COALESCE(trigger, '')) = '') AS n FROM techniques WHERE deleted_at IS NULL",
      )
      .first<{ n: number }>();
    expect(old?.n).toBe(3);
  });

  it('SPEC §14 Data safety: after a restore to the 2a bookmark, the sync routes fail until the migrations are re-applied; with the counter raised first, every device pulls the fill again', async () => {
    // The live database the restore replaces: 0005 + 0006 applied, then the
    // devices synced on (their cursors reached RECORDED, the counter read in step 1).
    const RECORDED = COUNTER + 36 + 20;
    const deviceCursor = RECORDED;

    // (2) The restore brings back the bookmark: pre-release data AND schema (0001–0004).
    const db = d1('restored');
    await seedFixture(db);
    await expect(db.prepare('SELECT COUNT(*) AS n FROM graph_layout').first()).rejects.toThrow(
      /no such table: graph_layout/,
    );
    // What the deployed Worker runs for POST /api/sync and GET /api/sync/bootstrap:
    // a re-bootstrap (the old step 4) cannot run on this database.
    await expect(pullChanges(db, deviceCursor)).rejects.toThrow(/no such table: graph_layout/);
    await expect(pullChanges(db, 0)).rejects.toThrow(/no such table: graph_layout/);

    // (3) Raise the counter above every device cursor, then (4) re-apply 0005 and
    // 0006 — and 0007, whose table the sync routes read as well.
    await db
      .prepare("UPDATE meta SET value = ? WHERE key = 'change_seq'")
      .bind(String(RECORDED + 1000))
      .run();
    await applySqlFile(db, path.join(MIGRATIONS_DIR, '0005_layout.sql'));
    for (const name of LATER_MIGRATIONS) await applySqlFile(db, path.join(MIGRATIONS_DIR, name));
    await applySqlFile(db, FILL_SQL);

    // (5) The sync routes answer again, and a device at its old cursor pulls the
    // whole fill: its seqs sit above the raised counter.
    const pulled = await pullChanges(db, deviceCursor);
    expect((pulled.techniques ?? []).map((r) => r.id).sort()).toEqual(
      fill.entries.map((e) => e.id).sort(),
    );
    expect(Math.min(...(pulled.techniques ?? []).map((r) => r.updated_seq ?? 0))).toBe(
      RECORDED + 1001,
    );
    expect(await readChangeSeq(db)).toBe(RECORDED + 1000 + 36);
    expect(await recount(db)).toEqual({ reference_pages: 16, triggerless_cards: 0 });

    // Without step 3 the fill lands on the rewound counter, below the device
    // cursor: that device never pulls it (a re-bootstrap keeps its higher cursor).
    const unraised = d1('restoredUnraised');
    await seedFixture(unraised);
    await applySqlFile(unraised, path.join(MIGRATIONS_DIR, '0005_layout.sql'));
    for (const name of LATER_MIGRATIONS) {
      await applySqlFile(unraised, path.join(MIGRATIONS_DIR, name));
    }
    await applySqlFile(unraised, FILL_SQL);
    expect((await pullChanges(unraised, deviceCursor)).techniques ?? []).toEqual([]);
    expect(await readChangeSeq(unraised)).toBeLessThan(deviceCursor);
  });

  it.skipIf(!existsSync(SEED_SQL) || !existsSync(SEED_JSON))(
    'the real seed (seed.sql as `npm run migrate` applies it), then 0006: the D1 rows equal applyFill(seed.json); no live trigger-less card left',
    async () => {
      const db = d1('seed');
      await applySqlFile(db, SEED_SQL);
      const counter = await readChangeSeq(db);
      await applySqlFile(db, FILL_SQL);
      const after = await snapshot(db);
      const seed = readSeed();
      for (const t of applyFill(seed.techniques, fill.entries)) {
        expect([after.get(t.id)?.trigger, after.get(t.id)?.type], t.id).toEqual([
          t.trigger,
          t.type,
        ]);
      }
      expect(await readChangeSeq(db)).toBe(counter + 36);
      const live = [...after.values()].filter((row) => row.deleted_at === null);
      expect(live.filter((row) => row.type === 'reference')).toHaveLength(16);
      expect(live.filter((row) => row.type !== 'reference' && !hasTrigger(row))).toEqual([]);
    },
  );
});
