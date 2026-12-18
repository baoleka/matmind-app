/**
 * Search (SPEC §7 "Search"): the one engine behind every search in the app.
 * Pure and offline: an index is built once per change of the data and asked on
 * every key. Notes are read only by the first query that needs them, so a
 * list that searches names alone never pays for them.
 *
 * What a query means. Its words may come in any order and unfinished ("but
 * gu" is Butterfly Guard), spelt as the deck spells them or not ("slx", "knee
 * cut", "escapes": names.ts), and the little words are optional ("armbar from
 * mount"). EVERY other word must be found. Where the weakest one was found is
 * how good the hit is (`TIER`): the name, then what the thing sits in, then
 * when it is used, then its notes. A hit that its name does not explain brings
 * the line that does, so a result never looks like a mistake.
 *
 * A slip of one letter ("trianlge") is forgiven only on request (`loose`),
 * made when nothing at all was found: forgiven always, it would put "past"
 * beside "pass" in every list.
 */
import { nameTokens, unfinishedSynonyms } from './names';

/** One thing that can be found. Give the docs in the order ties should keep. */
export interface SearchDoc<T> {
  item: T;
  name: string;
  /** What it is and where it sits: its position, its type. */
  context?: readonly string[];
  /** When it is used: the trigger, the cue. */
  cues?: readonly string[];
  /** What is written about it: notes lines, a definition. Read on first need. */
  body?: () => readonly string[];
}

/** Where the weakest word of the query was found, best first. */
export const TIER = {
  /** The query is the name. */
  exact: 0,
  /** The name starts with it. */
  start: 1,
  /** Every word starts a word of the name. */
  words: 2,
  /** …or sits inside one ("plata" in Omoplata). */
  inside: 3,
  /** Its position or its type says it. */
  context: 4,
  /** Its trigger or its cue says it. */
  cue: 5,
  /** Its notes say it. */
  body: 6,
} as const;
export type SearchTier = (typeof TIER)[keyof typeof TIER];

/** Offsets of a stretch of text, end excluded. */
export type Mark = readonly [at: number, end: number];

export interface SearchLine {
  text: string;
  /** The words of the query in it, in order. */
  marks: readonly Mark[];
}

export interface SearchHit<T> {
  item: T;
  tier: SearchTier;
  /** The line that explains a hit its name does not; null when the name does. */
  line: SearchLine | null;
}

// ─── Words ───────────────────────────────────────────────────────────────────

interface Word {
  fold: string;
  at: number;
  end: number;
}

const WORD_RE = /[\p{L}\p{M}\p{N}]+(?:['’][\p{L}\p{M}\p{N}]+)*/gu;

/** The words of a text, folded (case, accents, apostrophes), each with its place. */
function wordsOf(text: string): Word[] {
  return [...text.matchAll(WORD_RE)].map((match) => ({
    fold: match[0].normalize('NFD').replace(/\p{M}/gu, '').replace(/['’]/gu, '').toLowerCase(),
    at: match.index,
    end: match.index + match[0].length,
  }));
}

/** Words a name can do without: "Armbar from Mount" is "armbar mount". */
const LITTLE_WORDS = new Set([
  'the',
  'a',
  'an',
  'to',
  'of',
  'with',
  'and',
  'from',
  'into',
  'on',
  'in',
  'at',
  'vs',
  'for',
]);

/** `tokens` without the little words, or all of them when nothing else is left. */
function bigWords(tokens: readonly string[]): readonly string[] {
  const big = tokens.filter((token) => !LITTLE_WORDS.has(token));
  return big.length > 0 ? big : tokens;
}

const sameWords = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((word, i) => word === b[i]);

// ─── The index ───────────────────────────────────────────────────────────────

interface Field {
  /** As written. */
  words: readonly Word[];
  /** As written and as the deck spells it ("Knee Cut" holds "slide" too). */
  terms: readonly string[];
}

interface LineField extends Field {
  text: string;
}

interface IndexedDoc<T> {
  item: T;
  name: Field;
  /** The name's words in order, little ones left out: as written, then as the deck spells it. */
  sequences: readonly (readonly string[])[];
  context: Field;
  /** Read once, by the first query its name and its place do not answer. */
  lines: () => Lines;
}

interface Lines {
  cues: readonly LineField[];
  body: readonly LineField[];
}

export type SearchIndex<T> = readonly IndexedDoc<T>[];

function fieldOf(text: string): Field {
  const words = wordsOf(text);
  return { words, terms: [...new Set([...words.map((word) => word.fold), ...nameTokens(text)])] };
}

const lineFields = (lines: readonly string[] | undefined): LineField[] =>
  (lines ?? []).map((text) => ({ text, ...fieldOf(text) }));

function once<T>(read: () => T): () => T {
  let held: { value: T } | null = null;
  return () => (held ??= { value: read() }).value;
}

export function buildSearchIndex<T>(docs: readonly SearchDoc<T>[]): SearchIndex<T> {
  return docs.map((doc) => {
    const name = fieldOf(doc.name);
    return {
      item: doc.item,
      name,
      sequences: [bigWords(name.words.map((word) => word.fold)), bigWords(nameTokens(doc.name))],
      context: fieldOf((doc.context ?? []).join(' · ')),
      lines: once(() => ({ cues: lineFields(doc.cues), body: lineFields(doc.body?.()) })),
    };
  });
}

// ─── Finding a word ──────────────────────────────────────────────────────────

/** A part inside a word is a match from here ("bar"); shorter, everything holds it. */
const INSIDE_MIN = 3;
/** An unfinished word finds a line of text from here: "le" would find half the notes. */
const LINE_MIN = 3;
/** A word this long may have a slip in it ("hip" is never "hop"). */
const SLIP_MIN = 4;

const starts = (field: Field, word: string): boolean =>
  field.terms.some((term) => term.startsWith(word));

/** As written only: "gle" is in Triangle, not in an SLX that stands for "single". */
const inside = (field: Field, word: string): boolean =>
  word.length >= INSIDE_MIN && field.words.some((at) => at.fold.includes(word));

const inLine = (term: string, word: string): boolean =>
  word.length >= LINE_MIN ? term.startsWith(word) : term === word;

/** One letter missing, added, changed, or two neighbours swapped. */
function oneSlip(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false;
  let at = 0;
  while (at < a.length && a[at] === b[at]) at += 1;
  const restA = a.slice(at);
  const restB = b.slice(at);
  return (
    restA.slice(1) === restB.slice(1) ||
    restA.slice(1) === restB ||
    restA === restB.slice(1) ||
    (restA[0] === restB[1] && restA[1] === restB[0] && restA.slice(2) === restB.slice(2))
  );
}

/** `word` with one slip in it is `term`, or the start of it (the word may be unfinished). */
const nearly = (term: string, word: string): boolean =>
  word.length >= SLIP_MIN &&
  [word.length - 1, word.length, word.length + 1].some((length) =>
    oneSlip(word, term.slice(0, length)),
  );

// ─── Asking ──────────────────────────────────────────────────────────────────

export interface SearchOptions {
  /** Forgive one slip per word, in names and where things sit (never in text). */
  loose?: boolean;
}

interface Found {
  tier: SearchTier;
  /** Found by the deck's spelling of the query, not by the words typed. */
  spelled: boolean;
  /** Words of the query the name holds. */
  inName: number;
  /** Words of the query the line holds. */
  inLine: number;
  line: SearchLine | null;
}

/** The best line for `words`, and whether the lines hold every one of `missing`. */
function explain(
  lines: readonly LineField[],
  words: readonly string[],
  missing: readonly string[],
): { covers: boolean; count: number; line: SearchLine | null } {
  const covers = missing.every((word) =>
    lines.some((line) => line.terms.some((term) => inLine(term, word))),
  );
  let best: { line: LineField; count: number } | null = null;
  for (const line of lines) {
    // A line earns its place with a word nothing better explained.
    if (!missing.some((word) => line.terms.some((term) => inLine(term, word)))) continue;
    const count = words.filter((word) => line.terms.some((term) => inLine(term, word))).length;
    if (best === null || count > best.count) best = { line, count };
  }
  if (best === null) return { covers, count: 0, line: null };
  const marks = best.line.words.flatMap((word): Mark[] => {
    const hit = words.filter((q) => inLine(word.fold, q)).sort((a, b) => b.length - a.length)[0];
    if (hit === undefined) return [];
    // An accent typed as its own character makes the word longer than its fold.
    const exact = word.end - word.at === word.fold.length;
    return [[word.at, exact ? word.at + hit.length : word.end]];
  });
  return { covers, count: best.count, line: { text: best.line.text, marks } };
}

function nameTier(doc: IndexedDoc<unknown>, words: readonly string[]): SearchTier {
  if (doc.sequences.some((sequence) => sameWords(sequence, words))) return TIER.exact;
  const last = words.length - 1;
  const leads = doc.sequences.some((sequence) =>
    words.every((word, i) =>
      i === last ? (sequence[i] ?? '').startsWith(word) : sequence[i] === word,
    ),
  );
  return leads ? TIER.start : TIER.words;
}

/** How `doc` answers one reading of the query; null when a word is nowhere. */
function answer(
  doc: IndexedDoc<unknown>,
  words: readonly string[],
  loose: boolean,
): Omit<Found, 'spelled'> | null {
  let tier: SearchTier = TIER.words;
  let inName = 0;
  const missing: string[] = [];
  const atLeast = (next: SearchTier): void => {
    if (next > tier) tier = next;
  };
  for (const word of words) {
    if (starts(doc.name, word) || (loose && doc.name.terms.some((term) => nearly(term, word)))) {
      inName += 1;
    } else if (inside(doc.name, word)) {
      inName += 1;
      atLeast(TIER.inside);
    } else if (
      starts(doc.context, word) ||
      (loose && doc.context.terms.some((term) => nearly(term, word)))
    ) {
      atLeast(TIER.context);
    } else {
      missing.push(word);
    }
  }
  if (missing.length === 0) {
    if (tier === TIER.words) tier = nameTier(doc, words);
    return { tier, inName, inLine: 0, line: null };
  }
  const { cues, body } = doc.lines();
  const cue = explain(cues, words, missing);
  if (cue.covers) return { tier: TIER.cue, inName, inLine: cue.count, line: cue.line };
  const text = explain([...cues, ...body], words, missing);
  if (text.covers) return { tier: TIER.body, inName, inLine: text.count, line: text.line };
  return null;
}

/** In a name, the words typed come before another spelling of them ("knee cut": Knee Cut Pass, then Knee Slide). */
const rank = ({ tier, spelled }: Found): number =>
  spelled && tier <= TIER.words ? TIER.words + (tier + 1) / 10 : tier;

const better = (a: Found, b: Found): number =>
  rank(a) - rank(b) || b.inName - a.inName || b.inLine - a.inLine;

/** Every doc that answers `query`, best first; `[]` for a query with no word in it. */
export function search<T>(
  index: SearchIndex<T>,
  query: string,
  { loose = false }: SearchOptions = {},
): SearchHit<T>[] {
  const typed = bigWords(wordsOf(query).map((word) => word.fold));
  if (typed.length === 0) return [];
  // As typed, then as the deck spells it (or will, once the name is finished).
  const readings = [typed];
  for (const words of [nameTokens(query), ...unfinishedSynonyms(query)].map(bigWords)) {
    if (words.length > 0 && !readings.some((known) => sameWords(known, words))) {
      readings.push(words);
    }
  }
  return index
    .flatMap((doc, order) => {
      const [found] = readings
        .flatMap((words, reading): Found[] => {
          const at = answer(doc, words, loose);
          return at === null ? [] : [{ ...at, spelled: reading > 0 }];
        })
        .sort(better);
      return found === undefined ? [] : [{ item: doc.item, found, order }];
    })
    .sort((a, b) => better(a.found, b.found) || a.order - b.order)
    .map(({ item, found }) => ({ item, tier: found.tier, line: found.line }));
}

// ─── Showing a line ──────────────────────────────────────────────────────────

/** Characters kept before the first match when a long line is cut. */
const LEAD = 24;

/** A line cut at its start, at a word, so that its first match shows on one row. */
export function lineAround(line: SearchLine): SearchLine {
  const first = line.marks[0]?.[0] ?? 0;
  if (first <= LEAD) return line;
  const space = line.text.indexOf(' ', first - LEAD);
  const from = space === -1 || space >= first ? first : space + 1;
  const shift = '… '.length - from;
  return {
    text: `… ${line.text.slice(from)}`,
    marks: line.marks.map(([at, end]) => [at + shift, end + shift]),
  };
}
