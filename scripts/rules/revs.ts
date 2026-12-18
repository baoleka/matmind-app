/**
 * `npm run rules:revs` — re-pins the Rules questions' revisions (SPEC §7
 * "Rules", the rev pin).
 *
 * For every question built from the facts: same fingerprint as pinned → same
 * rev; changed fingerprint → rev + 1 (answers to the old rev stop counting);
 * new question → rev 1. A question that disappears stays in the pin as
 * `retired`, so its id can never come back at a rev that old answers match.
 *
 * Writes tests/fixtures/rules-item-revs.json (every id, with its fingerprint)
 * and src/shared/rules/itemRevs.ts (only the revs above 1 — what the app
 * needs at runtime). Prints what changed.
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildRuleItems, fingerprintOf } from '../../src/shared/rules/questions';

interface PinEntry {
  rev: number;
  hash: string;
  retired?: true;
}

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const PIN = join(ROOT, 'tests/fixtures/rules-item-revs.json');
const REVS = join(ROOT, 'src/shared/rules/itemRevs.ts');

const pinned: Record<string, PinEntry> = existsSync(PIN)
  ? (JSON.parse(readFileSync(PIN, 'utf8')) as Record<string, PinEntry>)
  : {};

const next: Record<string, PinEntry> = {};
const changes: string[] = [];
const live = new Set<string>();

for (const item of buildRuleItems()) {
  const hash = fingerprintOf(item);
  const before = pinned[item.id];
  live.add(item.id);
  if (before === undefined) {
    next[item.id] = { rev: 1, hash };
    changes.push(`new      ${item.id}`);
  } else if (before.hash === hash && before.retired === undefined) {
    next[item.id] = { rev: before.rev, hash };
  } else {
    next[item.id] = { rev: before.rev + 1, hash };
    changes.push(
      `rev ${before.rev + 1}    ${item.id}${before.retired ? ' (back from retired)' : ''}`,
    );
  }
}
for (const [id, entry] of Object.entries(pinned)) {
  if (live.has(id)) continue;
  next[id] = { rev: entry.rev, hash: entry.hash, retired: true };
  if (entry.retired === undefined) changes.push(`retired  ${id}`);
}

const sorted = Object.fromEntries(Object.entries(next).sort(([a], [b]) => (a < b ? -1 : 1)));
writeFileSync(PIN, `${JSON.stringify(sorted, null, 2)}\n`);

const bumped = Object.entries(sorted).filter(([, e]) => e.rev > 1 && e.retired === undefined);
const body = bumped.map(([id, e]) => `  '${id}': ${e.rev},`).join('\n');
const revs = readFileSync(REVS, 'utf8').replace(
  /export const ITEM_REVS: Readonly<Record<string, number>> = \{[\s\S]*?\};/,
  bumped.length === 0
    ? 'export const ITEM_REVS: Readonly<Record<string, number>> = {};'
    : `export const ITEM_REVS: Readonly<Record<string, number>> = {\n${body}\n};`,
);
writeFileSync(REVS, revs);

console.log(`rules:revs — ${live.size} questions, ${bumped.length} above rev 1`);
for (const line of changes.slice(0, 50)) console.log(`  ${line}`);
if (changes.length > 50) console.log(`  … and ${changes.length - 50} more`);
