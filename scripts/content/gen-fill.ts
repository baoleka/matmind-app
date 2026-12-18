/**
 * The 0006 content fill (docs/SPEC.md §3 "Reference pages", §12 "Content
 * fill 0006"): drafted situations for the migrated deck.
 *
 * Source of truth: scripts/content/triggers-2026-09.json — the owner decision
 * of 2026-09-28 on the 36 trigger-less migration orphans ("reference out + AI
 * drafts"): 16 reference pages (`type = 'reference'`, the §3 sentinel) and
 * 20 cards with a drafted trigger and type. `buildFillSql()` turns it into
 * migrations/0006_content_fill.sql, and tests/content-fill.test.ts pins that
 * file to the output byte for byte, lints the content and runs the SQL on a
 * real D1 engine. `applyFill()` is the same guarded fill over plain rows, for
 * the seed checks (tests, scripts/migrate/verify.ts).
 *
 * Usage: npx tsx scripts/content/gen-fill.ts   (writes the migration only when it is
 *          missing; an applied 0006 that differs is REFUSED — a fix is a new 0007+)
 *        npx tsx scripts/content/gen-fill.ts --recount   (prints the §14 step-5 count)
 * Never regenerate 0006 after a remote apply: a fix-up is a new 0007 (§14).
 */

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { z } from 'zod';
import { TECHNIQUE_TYPE_NAMES } from '../../src/shared/constants';
import { REFERENCE_TYPE } from '../../src/shared/reviewCard';
import type { TechniqueRow } from '../../src/shared/types';
import { sqlLit } from '../migrate/migrate';

// ─── Paths ───────────────────────────────────────────────────────────────────

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
export const FILL_JSON = path.join(SCRIPT_DIR, 'triggers-2026-09.json');
export const FILL_SQL = path.resolve(SCRIPT_DIR, '..', '..', 'migrations', '0006_content_fill.sql');

// ─── The source file's shape ─────────────────────────────────────────────────

const entryBase = {
  /** The technique id, exactly (ids keep `&` and `/`, SPEC §3). */
  id: z.string().min(1),
  name: z.string().min(1),
  position_id: z.string().min(1),
  /** The grounding notes line(s), quoted, and why they call for this entry. */
  why: z.string().min(1),
};

export const fillCardSchema = z.strictObject({
  ...entryBase,
  kind: z.literal('card'),
  trigger: z.string().min(1),
  /** One of the 10 categories (TECHNIQUE_TYPES), never the reference sentinel. */
  type: z.enum(TECHNIQUE_TYPE_NAMES),
  /** Name words the trigger may use (the leak lint's exceptions), each explained in `why`. */
  allowTokens: z.array(z.string().min(1)).min(1).optional(),
});

export const fillReferenceSchema = z.strictObject({
  ...entryBase,
  kind: z.literal('reference'),
});

export const fillEntrySchema = z.discriminatedUnion('kind', [fillCardSchema, fillReferenceSchema]);

export const fillFileSchema = z.strictObject({
  decided: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  decision: z.string().min(1),
  entries: z.array(fillEntrySchema).min(1),
});

export type FillCard = z.infer<typeof fillCardSchema>;
export type FillReference = z.infer<typeof fillReferenceSchema>;
export type FillEntry = z.infer<typeof fillEntrySchema>;
export type FillFile = z.infer<typeof fillFileSchema>;

/** The parsed source file (zod-checked, ids unique). */
export function loadFill(file: string = FILL_JSON): FillFile {
  const fill = fillFileSchema.parse(JSON.parse(readFileSync(file, 'utf8')));
  const seen = new Set<string>();
  for (const entry of fill.entries) {
    if (seen.has(entry.id)) throw new Error(`duplicate fill id: ${entry.id}`);
    seen.add(entry.id);
  }
  return fill;
}

// ─── Blank, in SQL and in JS ─────────────────────────────────────────────────

/**
 * The characters `blank()` trims: space, tab, LF, CR — the ASCII whitespace
 * of the app's `nonBlank` (shared/situation.ts, a JS `trim()`). Every value
 * SQL calls blank the app calls blank too, so the fill never overwrites a
 * trigger or type the app shows.
 */
const BLANK_CHARS_SQL = "' ' || char(9) || char(10) || char(13)";
const BLANK_CHARS_RE = /^[ \t\n\r]*$/;

/** SQL: whether a nullable text column is blank (NULL, empty, or only space/tab/LF/CR). */
export function blankSql(column: 'trigger' | 'type'): string {
  return `TRIM(COALESCE(${column}, ''), ${BLANK_CHARS_SQL}) = ''`;
}

/** JS twin of `blankSql` — the same four characters, nothing else. */
export function isFillBlank(value: string | null | undefined): boolean {
  return BLANK_CHARS_RE.test(value ?? '');
}

/**
 * The next seq, per row: one above both the change counter and every
 * techniques seq. The first row takes change_seq + 1 (every committed seq is
 * <= the counter, SPEC §4.1); each later row is one above the row before, so
 * the fill's seqs are distinct and consecutive.
 */
const NEXT_SEQ_SQL =
  "MAX(COALESCE((SELECT CAST(value AS INTEGER) FROM meta WHERE key = 'change_seq'), 0), " +
  '(SELECT COALESCE(MAX(updated_seq), 0) FROM techniques)) + 1';

// ─── The migration ───────────────────────────────────────────────────────────

const HEADER = `-- 0006 content fill: drafted situations for the migrated deck (docs/SPEC.md §3, §12).
-- GENERATED by scripts/content/gen-fill.ts from scripts/content/triggers-2026-09.json.
-- Do not edit: tests/content-fill.test.ts pins this file to the generator output. Never
-- regenerate it after a remote apply either (SPEC §14): a fix-up is a new 0007.
--
-- Owner decision 2026-09-28 (SPEC §7 Review, trigger-less cards): of the 36 live
-- techniques the migration left without a trigger, 16 reference pages leave the deck
-- (their type becomes the reference sentinel of §3) and 20 cards get a drafted trigger
-- and type.
--
-- Safe blind (production data is not read first): one guarded UPDATE per row that
-- only fills blanks.
-- * Live rows only (deleted_at IS NULL): a tombstone stays a tombstone.
-- * The row must still carry the name and the position it was drafted for. A
--   technique renamed or moved since (its id never changes) is left alone: a card is
--   asked by name until a trigger is set, and a page stays a review card, asked by
--   name, until its Review card switch is turned off. For a page too that is the side
--   that shows: a row left in the deck is seen in Review, a row taken out is not.
-- * A card row fills its trigger only while the trigger is blank, and its type only
--   while the type is blank. It skips a row the owner already made a reference page.
-- * A reference row gets the sentinel type only while its trigger AND its type are
--   blank: a page the owner typed or gave a trigger stays a card.
-- * blank(x) is TRIM over space, tab, LF and CR, the ASCII whitespace of nonBlank in
--   the app: what SQL calls blank the app calls blank too.
--
-- Sync (SPEC §4, §12):
-- * Each written row takes its own updated_seq above the change counter
--   (max(change_seq, max techniques.updated_seq) + 1: consecutive, distinct), and the
--   counter is raised to the highest written seq LAST, so a row is written before the
--   counter covers it. Every device pulls the rows (updated_seq > cursor).
-- * updated_at is left untouched. A client writes every pulled row whatever its
--   updated_at (only a pending local op on the same row skips it, the echo-skip), so
--   the fill reaches every device.
-- * A pending edit of a filled row on a device (made before it pulled the fill) still
--   wins the server LWW (newer updated_at, matching base). It replaces the whole row,
--   with no conflict and no revision. A card then loses its drafted trigger and is
--   asked by name until a trigger is set. A reference page loses the sentinel and is a
--   review card again until its Review card switch is turned off again. Count the fill
--   again once every device has synced (SPEC §14).
-- * No revisions row: nothing the owner wrote is replaced.
-- * Applied as one unit: wrangler sends a migration file with its d1_migrations row as
--   one D1 batch locally (a transaction) and one query remotely (a D1 database runs
--   queries one at a time), so no sync request interleaves with it. 0005 and 0006 in
--   one apply are two such units, in order, on different tables.
-- Idempotent (a re-apply matches no row and leaves the counter where it is) and a no-op
-- on an empty database: after a fresh seed, run this file again
-- (npm run content:fill:local, or wrangler d1 execute --file on a new remote database).
-- No comment here carries a quote character or a semicolon, so even a splitter that
-- does not skip comments cuts the statements at the same places.`;

/**
 * Comment text: quote characters and semicolons dropped (a splitter that does
 * not skip comments must never see one there: a quote could open a string, a
 * semicolon would end a statement), and every line break made a space — a
 * `--` comment ends at the line's end, so a break in a name would turn the
 * rest of it into SQL.
 */
export function commentText(text: string): string {
  return text.replace(/['"`;]/g, '').replace(/[\r\n\u2028\u2029]+/g, ' ');
}

function cardStatement(entry: FillCard): string {
  return [
    `-- ${commentText(entry.name)} (${commentText(entry.position_id)}): card, ${entry.type}`,
    'UPDATE techniques',
    `SET trigger = ${sqlLit(entry.trigger)},`,
    `  updated_seq = ${NEXT_SEQ_SQL},`,
    // CASE … END last, then a line break: wrangler's statement splitter
    // closes a CASE only on "END" followed by whitespace or ";".
    `  type = CASE WHEN ${blankSql('type')} THEN ${sqlLit(entry.type)} ELSE type END`,
    ...rowGuards(entry),
    `  AND ${blankSql('trigger')}`,
    `  AND COALESCE(type, '') <> ${sqlLit(REFERENCE_TYPE)};`,
  ].join('\n');
}

/**
 * The WHERE lines every statement opens with: the row by id, live, and still
 * the technique the entry was drafted for — same name, same position. A rename
 * or a move keeps the id (SPEC §7 Library), and a trigger drafted and leak-linted
 * against the old name, or for another position, must not land on it.
 *
 * Reference rows take the same guard on purpose (SPEC §12 "Guards"): nothing
 * was drafted for them, but they were classified as the row they were, and a
 * renamed or moved row may have been repurposed. The guard errs on the side
 * that shows: a page left in the deck is asked by name and counted short by
 * the §14 step-5 recount (`buildRecountSql`), while a card wrongly taken out
 * of the deck would leave no trace in Review.
 */
function rowGuards(entry: FillEntry): string[] {
  return [
    `WHERE id = ${sqlLit(entry.id)}`,
    '  AND deleted_at IS NULL',
    `  AND name = ${sqlLit(entry.name)}`,
    `  AND position_id = ${sqlLit(entry.position_id)}`,
  ];
}

function referenceStatement(entry: FillReference): string {
  return [
    `-- ${commentText(entry.name)} (${commentText(entry.position_id)}): reference page`,
    'UPDATE techniques',
    `SET type = ${sqlLit(REFERENCE_TYPE)},`,
    `  updated_seq = ${NEXT_SEQ_SQL}`,
    ...rowGuards(entry),
    `  AND ${blankSql('trigger')}`,
    `  AND ${blankSql('type')};`,
  ].join('\n');
}

const COUNTER_STATEMENT = [
  '-- The counter last: every row above is written before it moves past it.',
  'UPDATE meta',
  'SET value = CAST(MAX(CAST(value AS INTEGER), (SELECT COALESCE(MAX(updated_seq), 0) FROM techniques)) AS TEXT)',
  "WHERE key = 'change_seq';",
].join('\n');

/** migrations/0006_content_fill.sql, from the fill entries (pure). */
export function buildFillSql(entries: readonly FillEntry[]): string {
  const statements = entries.map((entry) =>
    entry.kind === 'card' ? cardStatement(entry) : referenceStatement(entry),
  );
  return `${[HEADER, ...statements, COUNTER_STATEMENT].join('\n\n')}\n`;
}

// ─── The post-release recount (SPEC §14 step 5) ──────────────────────────────

/** SQL literals of the entries of one kind, sorted, wrapped at `width` columns under `indent`. */
function idList(entries: readonly FillEntry[], kind: FillEntry['kind'], indent: string): string {
  const width = 96;
  const literals = entries
    .filter((entry) => entry.kind === kind)
    .map((entry) => sqlLit(entry.id))
    .sort();
  const lines: string[] = [];
  let line = '';
  for (const literal of literals) {
    const next = line === '' ? literal : `${line}, ${literal}`;
    if (line !== '' && indent.length + next.length + 1 > width) {
      lines.push(`${line},`);
      line = literal;
    } else {
      line = next;
    }
  }
  if (line !== '') lines.push(line);
  return lines.map((text) => `${indent}${text}`).join('\n');
}

/**
 * The count SPEC §14 step 5 runs once every device has synced after the
 * release: how many of the fill's reference ids are reference pages, and how
 * many of its card ids are still trigger-less cards. A count, no content read.
 * It looks at the fill's own 36 ids only (a trigger-less technique created
 * since, in the Library or through the Inbox, is none of its business) and
 * calls blank what the fill calls blank (`blankSql`). Expected: every
 * reference id a page, no card id trigger-less. A shortfall is a fill row that
 * did not land or did not stay: a device's pending edit or an old bundle's
 * Inbox merge that won the LWW, an owner edit since (a trigger, a type, a
 * delete), or a row renamed or moved before the fill (`rowGuards`).
 */
export function buildRecountSql(entries: readonly FillEntry[]): string {
  const reference = sqlLit(REFERENCE_TYPE);
  return [
    'SELECT',
    `  SUM(type = ${reference} AND id IN (`,
    idList(entries, 'reference', '    '),
    '  )) AS reference_pages,',
    `  SUM(COALESCE(type, '') <> ${reference}`,
    `    AND ${blankSql('trigger')}`,
    '    AND id IN (',
    idList(entries, 'card', '      '),
    '  )) AS triggerless_cards',
    'FROM techniques',
    'WHERE deleted_at IS NULL;',
  ].join('\n');
}

// ─── The same fill over plain rows ───────────────────────────────────────────

export type FillableRow = Pick<
  TechniqueRow,
  'id' | 'name' | 'position_id' | 'trigger' | 'type' | 'deleted_at'
>;

/**
 * The migration's guarded fill applied to plain technique rows (pure): the
 * rows the SQL would leave, minus the seq bookkeeping. Rows the fill does
 * not touch are returned as they are.
 */
export function applyFill<T extends FillableRow>(
  rows: readonly T[],
  entries: readonly FillEntry[],
): T[] {
  const byId = new Map(entries.map((entry) => [entry.id, entry]));
  return rows.map((row) => {
    const entry = byId.get(row.id);
    if (
      entry === undefined ||
      row.deleted_at !== null ||
      row.name !== entry.name ||
      row.position_id !== entry.position_id ||
      !isFillBlank(row.trigger)
    ) {
      return row;
    }
    if (entry.kind === 'reference') {
      return isFillBlank(row.type) ? { ...row, type: REFERENCE_TYPE } : row;
    }
    if ((row.type ?? '') === REFERENCE_TYPE) return row;
    return { ...row, trigger: entry.trigger, type: isFillBlank(row.type) ? entry.type : row.type };
  });
}

// ─── CLI entry ───────────────────────────────────────────────────────────────

/**
 * What the CLI may do with the fill migration. 0006 is APPLIED in production:
 * rewriting it would make a local, a new remote or a Time Travel re-apply
 * diverge from production silently (wrangler never re-runs an applied file),
 * so a changed fill is REFUSED — a data fix is a new forward migration. The
 * same bytes are "up to date"; only a missing file is written.
 */
export function fillWriteAction(
  existing: string | null,
  generated: string,
): 'write' | 'same' | 'refuse' {
  if (existing === null) return 'write';
  return existing === generated ? 'same' : 'refuse';
}

function main(): void {
  const fill = loadFill();
  if (process.argv.includes('--recount')) {
    // Print only (SPEC §14 step 5 quotes it): nothing is written.
    console.log(buildRecountSql(fill.entries));
    return;
  }
  const generated = buildFillSql(fill.entries);
  const action = fillWriteAction(
    existsSync(FILL_SQL) ? readFileSync(FILL_SQL, 'utf8') : null,
    generated,
  );
  if (action === 'same') {
    console.log(`up to date: ${FILL_SQL}`);
    return;
  }
  if (action === 'refuse') {
    console.error(
      `refused: ${FILL_SQL} is applied in production and differs from the fill source. ` +
        'Never rewrite an applied migration: put the data fix in a new forward migration (0007+).',
    );
    process.exit(1);
  }
  writeFileSync(FILL_SQL, generated);
  const cards = fill.entries.filter((entry) => entry.kind === 'card').length;
  console.log(
    `written: ${FILL_SQL} (${fill.entries.length} rows: ${cards} cards + ${fill.entries.length - cards} reference pages)`,
  );
}

const isMain =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) main();
