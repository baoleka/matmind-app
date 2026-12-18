/**
 * Writes the test deck, tests/fixtures/test-deck.json: the owner's deck without the owner's words.
 * The graph tests read it (tests/helpers/graphHarness.ts), and so does the golden layout
 * (scripts/gen-golden-skeleton.ts), so they run on a fresh copy, which has no seed.json: that one
 * is made from the legacy notes, on the owner's machine (`npm run migrate`, gitignored).
 *
 * Kept: the positions and techniques with their ids and names (all in the tests already), every
 * link, type, flag, order, date and review number, so the tests keep the cases they were written
 * against. One page is renamed: a gameplan page named for its event (`<event>_gameplan`) becomes
 * the Tournament Gameplan (`GAMEPLAN`), and every row that points at it follows. Replaced: every text the owner wrote (technique notes, triggers and cues, position
 * notes, concept descriptions), word by word with filler, in the same markup: bullets, headings,
 * bold labels, numbers, and the four words that open a decision-tree branch (`If`, `When`,
 * `Against`, `Otherwise`). The concepts' names, which come with their texts, are filler too, but
 * for the few the tests name (`KEPT_CONCEPTS`). The same seed gives the same deck.
 *
 * Run where scripts/migrate/seed.json exists: `npx tsx scripts/content/gen-test-deck.ts`.
 */
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { sanitizeId } from '../../src/shared/ids';

const SEED = fileURLToPath(new URL('../migrate/seed.json', import.meta.url));
const OUT = fileURLToPath(new URL('../../tests/fixtures/test-deck.json', import.meta.url));

/** Filler, plainly so: nobody takes it for a note. */
const FILLER = (
  'lorem ipsum dolor sit amet consectetur adipiscing elit sed do eiusmod tempor incididunt ut ' +
  'labore et dolore magna aliqua enim ad minim veniam quis nostrud exercitation ullamco laboris ' +
  'nisi aliquip ex ea commodo consequat'
).split(' ');
/** The words a decision-tree branch opens with (SPEC §10, notes dialect). */
const BRANCH_WORDS = new Set(['If', 'When', 'Against', 'Otherwise']);
const WORD = /\p{L}[\p{L}'’]*/gu;

/** `text` with every word but a branch word replaced, the rest of it as it was. */
export function fill(text: string, salt: string): string {
  let at = 0;
  return text.replace(WORD, (word) => {
    at += 1;
    if (BRANCH_WORDS.has(word)) return word;
    const pick = createHash('sha256').update(`${salt}:${at}`).digest().readUInt32BE(0);
    const filler = FILLER[pick % FILLER.length] ?? 'lorem';
    const upper = word[0] !== undefined && word[0] !== word[0].toLowerCase();
    return upper ? filler[0]?.toUpperCase() + filler.slice(1) : filler;
  });
}

type Row = Record<string, unknown> & { id?: string };

/** The name a gameplan page gets in the deck: an event's name says where the owner competes. */
const GAMEPLAN = { id: 'tournament_gameplan', name: 'Tournament Gameplan' };

/** A gameplan page named for its event (`<event>_gameplan`), not yet `GAMEPLAN`. */
const isEventGameplan = (id: unknown): boolean =>
  typeof id === 'string' && id.endsWith('_gameplan') && id !== GAMEPLAN.id;

/**
 * The concepts the tests name by id, kept as they are: the ids, and so the names, were in the
 * tests before the deck. Add one here (and make the deck again) when a test needs it.
 */
const KEPT_CONCEPTS = new Set([
  'center_of_gravity',
  'economy_of_motion',
  'kuzushi',
  'solid_frames',
  'theory_of_alignment',
]);

/**
 * Every other concept by a new name: filler, its punctuation and digits kept ("80/20 Lorem"),
 * ` 2` (` 3`, …) after it while its id is taken. The id is `sanitizeId` of the name, as the
 * app derives it. Keyed by the old id.
 */
function conceptNames(concepts: Row[]): Map<string, { id: string; name: string }> {
  const out = new Map<string, { id: string; name: string }>();
  const taken = new Set(KEPT_CONCEPTS);
  for (const concept of concepts) {
    const old = concept.id ?? '';
    if (KEPT_CONCEPTS.has(old)) {
      out.set(old, { id: old, name: String(concept.name ?? '') });
      continue;
    }
    const base = fill(String(concept.name ?? ''), `concepts:${old}:name`);
    let name = base;
    for (let n = 2; taken.has(sanitizeId(name)); n += 1) name = `${base} ${n}`;
    taken.add(sanitizeId(name));
    out.set(old, { id: sanitizeId(name), name });
  }
  const missing = [...KEPT_CONCEPTS].filter((id) => !out.has(id));
  if (missing.length > 0) throw new Error(`gen-test-deck: no concept ${missing.join(', ')}`);
  return out;
}

/** The deck with the owner's words replaced; every other field as it was. */
export function testDeck(seed: Record<string, Row[]>): Record<string, Row[]> {
  const words =
    (table: string, fields: string[]) =>
    (row: Row): Row => {
      const out: Row = { ...row };
      for (const field of fields) {
        const value = row[field];
        if (typeof value === 'string' && value !== '') {
          out[field] = fill(value, `${table}:${row.id ?? ''}:${field}`);
        }
      }
      return out;
    };
  const known = ['positions', 'techniques', 'concepts', 'technique_concepts', 'srs_state'];
  const other = Object.keys(seed).filter((table) => !known.includes(table) && seed[table]?.length);
  if (other.length > 0) throw new Error(`gen-test-deck: what is in ${other.join(', ')}?`);
  const concepts = conceptNames(seed.concepts ?? []);
  const gameplans = (seed.techniques ?? []).filter((row) => isEventGameplan(row.id));
  if (gameplans.length > 1) throw new Error('gen-test-deck: more than one event gameplan page');
  const techniqueId = (id: unknown): unknown => (isEventGameplan(id) ? GAMEPLAN.id : id);
  const renamed = (old: unknown): { id: string; name: string } => {
    const to = concepts.get(String(old));
    if (to === undefined) throw new Error(`gen-test-deck: no concept ${String(old)}`);
    return to;
  };
  return {
    ...seed,
    positions: (seed.positions ?? []).map(words('positions', ['notes_md'])),
    techniques: (seed.techniques ?? [])
      .map(words('techniques', ['notes_md', 'trigger', 'cue']))
      .map((row) => (isEventGameplan(row.id) ? { ...row, ...GAMEPLAN } : row)),
    concepts: (seed.concepts ?? [])
      .map(words('concepts', ['description']))
      .map((row) => ({ ...row, ...renamed(row.id) })),
    technique_concepts: (seed.technique_concepts ?? []).map((row) => ({
      ...row,
      technique_id: techniqueId(row.technique_id),
      concept_id: renamed(row.concept_id).id,
    })),
    srs_state: (seed.srs_state ?? []).map((row) => ({
      ...row,
      technique_id: techniqueId(row.technique_id),
    })),
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const seed = JSON.parse(readFileSync(SEED, 'utf8')) as Record<string, Row[]>;
  writeFileSync(OUT, `${JSON.stringify(testDeck(seed), null, 2)}\n`);
  console.log(`wrote ${OUT}`);
}
