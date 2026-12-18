/**
 * A fresh copy sets up with the README's commands ("Get your own copy"): what
 * they need may not live only on the owner's machine. Both traps were found on
 * a clone with the owner's folders hidden (2026-12-17).
 *
 * 1. `npm run deploy` stopped at its type check: `wrangler types` types the
 *    Worker's secrets only from a local `.dev.vars`, which a fresh copy does
 *    not have. They are declared in src/worker/secrets.d.ts.
 * 2. `wrangler d1 create` offers to write the new database into
 *    wrangler.jsonc, yes by default, and adds it beside the owner's instead of
 *    in its place, so the app kept the owner's. With `--update-config=false`
 *    it only prints the id, which the README says where to put.
 * 3. `npm test` failed in 39 files: the graph tests read the owner's deck,
 *    scripts/migrate/seed.json, which `npm run migrate` makes from the legacy
 *    notes and git ignores. They read the test deck now
 *    (tests/fixtures/test-deck.json, tests/helpers/testDeck.ts); a test of the
 *    owner's own deck skips without it.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { walkFiles } from './helpers/walk';

const ROOT = join(__dirname, '..');
const read = (path: string): string => readFileSync(join(ROOT, path), 'utf8');
const names = (text: string, pattern: RegExp): string[] =>
  [...text.matchAll(pattern)].map((match) => match[1] ?? '').sort();

describe('a fresh copy', () => {
  it('types every secret the Worker reads, with no .dev.vars', () => {
    const declared = names(read('src/worker/secrets.d.ts'), /^ {4}([A-Z][A-Z0-9_]*): string;$/gm);
    const bindings = names(read('wrangler.jsonc'), /"binding": "([A-Z][A-Z0-9_]*)"/g);
    const reads = new Set(
      walkFiles(join(ROOT, 'src/worker'))
        .filter((file) => file.endsWith('.ts'))
        .flatMap((file) => names(read(`src/worker/${file}`), /\benv\.([A-Z][A-Z0-9_]*)\b/g)),
    );
    for (const name of reads) expect([...bindings, ...declared], name).toContain(name);
    // And no secret is declared that nothing reads.
    for (const name of declared) expect(reads.has(name), name).toBe(true);
    // The example file a developer copies names the same secrets.
    expect(names(read('.dev.vars.example'), /^([A-Z][A-Z0-9_]*)=/gm)).toEqual(declared);
  });

  it("runs its tests without the owner's deck: a test that reads it skips without it", () => {
    // seed.json and seed.sql, both made by `npm run migrate` and gitignored.
    const readers = walkFiles(join(ROOT, 'tests'))
      .filter((file) => /\.tsx?$/.test(file))
      .filter((file) => /seed\.(?:json|sql)['"]/.test(read(`tests/${file}`)));
    expect(readers.length).toBeGreaterThan(0);
    for (const file of readers) {
      expect(read(`tests/${file}`), file).toMatch(/\.skipIf\(\s*!existsSync\(/);
    }
  });

  it("creates its own database without writing it beside the owner's", () => {
    for (const doc of ['README.md', 'docs/GUIDE.md']) {
      expect(read(doc), doc).toContain('npx wrangler d1 create matmind --update-config=false');
    }
  });
});
