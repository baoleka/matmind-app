/**
 * `npm run notes:audit` — the notes format audit from the terminal (SPEC §7
 * Library "Check formatting", §10 the house format). It reads every live
 * review card and says, per card, PASS (in the house format), TIDY (what a
 * tidy would change) or ADVICE (what only the owner can improve), then exits
 * 1 when any card needs tidying (`--strict`: advice too).
 *
 * Where the cards come from:
 *   npm run notes:audit                          the local D1 (wrangler --local)
 *   npm run notes:audit -- --persist-to <dir>    a scratch local D1
 *   npm run notes:audit -- --backup <file.zip>   a backup from Settings → Backup &
 *                                                storage → "Download backup" — the
 *                                                production cards, read offline
 * Never `--remote`: production is read through a backup the owner downloads.
 * A backup holds every card as stored (techniques.json, read exactly); one
 * made before techniques.json existed is read from its legacy notes files
 * (a card per `##`, trimmed), approximately — the report says so and gives
 * no ✓. A source that cannot be read exits 2, never 1.
 *
 * It never writes: tidying goes through the app, where the change syncs
 * (Library → Check formatting → Tidy all, with Undo).
 */
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { unzipSync, strFromU8 } from 'fflate';
import { z } from 'zod';
import {
  adviceLine,
  auditDeck,
  fixSummary,
  type AuditRow,
  type DeckAudit,
} from '../../src/shared/notesFormat';
import { countNoun } from '../../src/shared/plural';
import { d1Query, persistArgs, type D1Row } from '../lib/d1';
import { parseNotesFile } from '../migrate/migrate';

export class UsageError extends Error {}

export type AuditSource =
  { kind: 'd1'; persist: readonly string[] } | { kind: 'backup'; file: string };

export interface AuditArgs {
  source: AuditSource;
  /** Advice fails the audit too. */
  strict: boolean;
}

export const USAGE =
  'usage: npm run notes:audit [-- --backup <file.zip> | --persist-to <dir>] [--strict]';

/** The command line, or a UsageError (exit 2). */
export function parseAuditArgs(argv: readonly string[]): AuditArgs {
  const known = new Set(['--backup', '--persist-to', '--strict']);
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i] ?? '';
    if (arg === '--remote') {
      throw new UsageError(
        'never --remote: download a backup in Settings → Backup & storage, then --backup <file.zip>',
      );
    }
    const flag = arg.startsWith('--persist-to=') ? '--persist-to' : arg;
    if (!known.has(flag)) throw new UsageError(`unknown argument ${arg}\n${USAGE}`);
    if (arg === '--backup' || arg === '--persist-to') i += 1;
  }
  const at = argv.indexOf('--backup');
  let persist: string[];
  try {
    persist = persistArgs(argv);
  } catch (error) {
    throw new UsageError(error instanceof Error ? error.message : String(error));
  }
  const strict = argv.includes('--strict');
  if (at < 0) return { source: { kind: 'd1', persist }, strict };
  const file = argv[at + 1];
  if (file === undefined || file === '' || file.startsWith('-')) {
    throw new UsageError('--backup needs a .zip file');
  }
  if (persist.length > 0) throw new UsageError('--backup or --persist-to, not both');
  return { source: { kind: 'backup', file }, strict };
}

/** Live cards under live positions, in the positions' order. */
export const AUDIT_SQL = `SELECT t.id, t.name, p.name AS position_name, t.type, t.notes_md, t.updated_at
  FROM techniques t JOIN positions p ON p.id = t.position_id
  WHERE t.deleted_at IS NULL AND p.deleted_at IS NULL
  ORDER BY p.sort_order, p.id, t.name`;

const d1RowSchema = z.object({
  id: z.string(),
  name: z.string(),
  position_name: z.string(),
  type: z.string().nullable(),
  notes_md: z.string(),
  updated_at: z.string(),
});

/** D1 rows as audit rows (the position's name stands for its id: it is only shown). */
export function rowsFromD1(rows: readonly D1Row[]): AuditRow[] {
  return rows.map((raw) => {
    const row = d1RowSchema.parse(raw);
    return {
      id: row.id,
      name: row.name,
      position_id: row.position_name,
      type: row.type,
      notes_md: row.notes_md,
      updated_at: row.updated_at,
      deleted_at: null,
    };
  });
}

/**
 * A card section of an exported notes file: its metadata comment (written
 * first by the export, on its own line, `type` first in it) and its notes. The
 * comment runs to the LAST " -->" of its line: a trigger may hold one.
 */
export function splitMetadataComment(content: string): { type: string | null; notes: string } {
  const comment = /^<!-- matmind (.*) -->[^\S\n]*(?:\n\s*|$)/u.exec(content);
  if (comment === null) return { type: null, notes: content };
  const type = /^type: ([^|]*?)\s*(?:\||$)/u.exec(comment[1] ?? '')?.[1] ?? null;
  return { type: type === '' ? null : type, notes: content.slice(comment[0].length) };
}

const exportRowSchema = z.object({
  id: z.string(),
  name: z.string(),
  position_name: z.string(),
  type: z.string().nullable(),
  notes_md: z.string(),
  updated_at: z.string(),
});

/** A backup's techniques.json (SPEC §5): every card as stored. */
export function rowsFromTechniquesJson(text: string): AuditRow[] {
  return z
    .array(exportRowSchema)
    .parse(JSON.parse(text))
    .map((row) => ({
      id: row.id,
      name: row.name,
      position_id: row.position_name,
      type: row.type,
      notes_md: row.notes_md,
      updated_at: row.updated_at,
      deleted_at: null,
    }));
}

/**
 * A backup's cards: from techniques.json (exact), or — a backup made before
 * it existed — from the notes files, approximately: a card per `##`, so a
 * `## ` line inside a card's notes, or in a position intro, misreads.
 */
export function readBackup(zipped: Readonly<Record<string, Uint8Array>>): {
  rows: AuditRow[];
  exact: boolean;
} {
  const files = withoutSharedFolder(zipped);
  const json = files['techniques.json'];
  if (json !== undefined) return { rows: rowsFromTechniquesJson(strFromU8(json)), exact: true };
  if (!Object.keys(files).some((path) => /^notes\/[^/]+\.md$/u.test(path))) {
    throw new Error('not a MatMind backup: no techniques.json and no notes/*.md in it');
  }
  return { rows: rowsFromNotesFiles(files), exact: false };
}

/** A backup re-zipped under one folder ("matmind-export-…/notes/…"): the folder dropped. */
function withoutSharedFolder(
  files: Readonly<Record<string, Uint8Array>>,
): Readonly<Record<string, Uint8Array>> {
  const paths = Object.keys(files).filter((path) => !path.endsWith('/'));
  const first = paths[0]?.split('/')[0];
  if (first === undefined || !paths.every((path) => path.startsWith(`${first}/`))) return files;
  const out: Record<string, Uint8Array> = {};
  for (const path of paths) {
    const bytes = files[path];
    if (bytes !== undefined) out[path.slice(first.length + 1)] = bytes;
  }
  return out;
}

/** An older backup's cards: every `##` section of every notes/*.md file. */
export function rowsFromNotesFiles(files: Readonly<Record<string, Uint8Array>>): AuditRow[] {
  const rows: AuditRow[] = [];
  for (const [path, bytes] of Object.entries(files)) {
    if (!/^notes\/[^/]+\.md$/u.test(path)) continue;
    const parsed = parseNotesFile(strFromU8(bytes));
    if (parsed === null) continue;
    for (const section of parsed.sections) {
      const { type, notes } = splitMetadataComment(section.content);
      rows.push({
        id: section.id,
        name: section.name,
        position_id: parsed.positionName,
        type,
        notes_md: notes,
        updated_at: '',
        deleted_at: null,
      });
    }
  }
  return rows;
}

export interface AuditReport {
  lines: string[];
  exitCode: 0 | 1;
}

export interface ReportOptions {
  /** Advice fails the audit too. */
  strict: boolean;
  /** Read from an older backup's notes files: no ✓, a line says why. */
  approximate?: boolean;
}

/** The report the terminal prints, and the exit code. */
export function auditReport(audit: DeckAudit, options: ReportOptions): AuditReport {
  const lines = [
    `Notes format — ${countNoun(audit.checked, 'review card')} checked (${countNoun(audit.references, 'reference page')} left out)`,
    '',
  ];
  let tidy = 0;
  let advised = 0;
  for (const card of audit.cards) {
    const where = `${card.name} (${card.position_id})`;
    if (card.tidy !== null) {
      tidy += 1;
      lines.push(`TIDY    ${where} — ${fixSummary(card.fixes)}`);
    }
    if (card.advice.length > 0) advised += 1;
    for (const finding of card.advice) {
      const at = finding.line === null ? '' : ` [line ${finding.line}]`;
      lines.push(`ADVICE  ${where}${at} — ${adviceLine(finding)}`);
    }
  }
  const clean = audit.checked - audit.cards.length;
  lines.push(
    '',
    `PASS    ${clean} of ${countNoun(audit.checked, 'card')} in the house format with nothing to suggest`,
  );
  if (tidy > 0) {
    lines.push(
      `✗ ${countNoun(tidy, 'card')} to tidy — in the app: Library → Check formatting → Tidy all`,
    );
  }
  if (advised > 0) {
    lines.push(
      `${options.strict ? '✗' : '·'} ${countNoun(advised, 'card')} with advice (edited by hand${options.strict ? '; --strict fails on it' : ''})`,
    );
  }
  const approximate = options.approximate === true;
  if (approximate) {
    lines.push(
      '· an older backup, read from its notes files: a "## " line inside a card or a position intro misreads — download a new backup for an exact audit',
    );
  }
  if (tidy === 0 && (advised === 0 || !options.strict) && !approximate) {
    lines.push('✓ every card is correctly formatted');
  }
  const failed = tidy > 0 || (options.strict && advised > 0);
  return { lines, exitCode: failed ? 1 : 0 };
}

/** What the audit reads from: the file system and the local D1 (tests pass their own). */
export interface AuditIo {
  readFile: (path: string) => Uint8Array;
  d1: (sql: string, persist: readonly string[]) => D1Row[];
}

/**
 * The whole run: the report's lines and the exit code — 0 in shape (or only
 * advice), 1 a card to tidy (or advice with --strict), 2 the command line or
 * a source that cannot be read (never mistaken for "cards to tidy").
 */
export function runAudit(
  argv: readonly string[],
  io: AuditIo,
): { lines: string[]; exitCode: 0 | 1 | 2 } {
  let args: AuditArgs;
  try {
    args = parseAuditArgs(argv);
  } catch (error) {
    return { lines: [error instanceof Error ? error.message : String(error)], exitCode: 2 };
  }
  const source = args.source;
  let read: { rows: AuditRow[]; exact: boolean };
  try {
    read =
      source.kind === 'backup'
        ? readBackup(unzipSync(io.readFile(source.file)))
        : { rows: rowsFromD1(io.d1(AUDIT_SQL, source.persist)), exact: true };
  } catch (error) {
    const what = source.kind === 'backup' ? `the backup ${source.file}` : 'the local D1';
    const why = error instanceof Error ? error.message : String(error);
    return { lines: [`notes:audit: could not read ${what}: ${why}`], exitCode: 2 };
  }
  const head = source.kind === 'backup' ? [`(backup ${source.file})`] : [];
  const report = auditReport(auditDeck(read.rows), {
    strict: args.strict,
    approximate: !read.exact,
  });
  return { lines: [...head, ...report.lines], exitCode: report.exitCode };
}

function main(): void {
  const result = runAudit(process.argv.slice(2), {
    readFile: (path) => readFileSync(path),
    d1: (sql, persist) => d1Query(sql, persist),
  });
  for (const line of result.lines) {
    if (result.exitCode === 2) console.error(line);
    else console.log(line);
  }
  process.exit(result.exitCode);
}

// Run only as the CLI: the tests import the pure parts.
const isMain =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) main();
