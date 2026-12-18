/**
 * The LOCAL D1 reader the scripts share (`wrangler d1 execute --local --json`):
 * `scripts/migrate/verify.ts` (the migration gate) and `scripts/notes/audit.ts`
 * (the notes format audit). Never `--remote`: a script reads the local
 * database only (SPEC §14; production is read by hand, by the owner).
 */
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

const d1ResponseSchema = z.array(z.object({ results: z.array(z.record(z.string(), z.unknown())) }));

export type D1Row = Record<string, unknown>;

/**
 * `--persist-to <dir>` or `--persist-to=<dir>` → wrangler's flag, the dir
 * resolved from the caller's cwd; else none. The `=` form must never fall
 * through to "no flag": that would silently read the default local D1.
 */
export function persistArgs(argv: readonly string[]): string[] {
  const inline = argv.find((arg) => arg.startsWith('--persist-to='));
  const at = argv.indexOf('--persist-to');
  if (inline === undefined && at < 0) return [];
  const dir = inline !== undefined ? inline.slice('--persist-to='.length) : argv[at + 1];
  if (dir === undefined || dir === '' || dir.startsWith('-')) {
    throw new Error('--persist-to needs a directory');
  }
  return ['--persist-to', path.resolve(dir)];
}

/** One query against the local D1 (`persist`: `persistArgs`' flag, or none). */
export function d1Query(sql: string, persist: readonly string[] = []): D1Row[] {
  const wrangler = path.join(REPO_ROOT, 'node_modules', '.bin', 'wrangler');
  const stdout = execFileSync(
    wrangler,
    ['d1', 'execute', 'matmind', '--local', ...persist, '--json', '--command', sql],
    { cwd: REPO_ROOT, encoding: 'utf8', maxBuffer: 128 * 1024 * 1024 },
  );
  // --json output is a JSON array; tolerate stray log lines before it.
  const jsonStart = stdout.indexOf('[');
  if (jsonStart < 0) throw new Error(`no JSON in wrangler output for: ${sql}`);
  return d1ResponseSchema.parse(JSON.parse(stdout.slice(jsonStart))).flatMap((r) => r.results);
}
