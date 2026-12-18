/**
 * How the deck spells a name (SPEC §3 "name key"): case, accents and
 * punctuation folded, its abbreviations expanded (SLX, DLR, HQ, NS …), a few
 * one-word compounds split, plurals folded, and the well-known synonyms taken
 * to the name this deck uses ("knee cut" is its "knee slide").
 *
 * Two readers share it, so they never disagree about a name: the duplicate
 * matcher (dedup.ts, which re-exports `nameKey` / `nameTokens`) and the search
 * (search.ts). On its own because the search loads with the graph, which has
 * no use for the matcher.
 */
import type { TechniqueRow } from './types';

/** Expansions, not synonyms: the deck writes both forms ("SLX", "Single Leg X"). */
export const ABBREVIATIONS: ReadonlyMap<string, readonly string[]> = new Map([
  ['slx', ['single', 'leg', 'x']],
  ['dlr', ['de', 'la', 'riva']],
  ['rdlr', ['reverse', 'de', 'la', 'riva']],
  ['hq', ['headquarters']],
  ['ns', ['north', 'south']],
  ['kob', ['knee', 'on', 'belly']],
  ['rnc', ['rear', 'naked', 'choke']],
]);

/** One-word spellings of two words. */
export const COMPOUNDS: ReadonlyMap<string, readonly string[]> = new Map([
  ['standup', ['stand', 'up']],
  ['situp', ['sit', 'up']],
  ['backtake', ['back', 'take']],
  ['halfguard', ['half', 'guard']],
]);

/**
 * The same move under another name, folded to the name this deck uses. Each
 * is one move, never a family: "ude garami" (kimura and americana alike) and
 * armbar / armlock are left to the AI. Longest phrase first.
 */
const SYNONYMS: ReadonlyArray<readonly [readonly string[], readonly string[]]> = [
  [['double', 'wrist', 'lock'], ['kimura']],
  [
    ['sit', 'up', 'sweep'],
    ['hip', 'bump', 'sweep'],
  ],
  [['double', 'wristlock'], ['kimura']],
  [
    ['mata', 'leao'],
    ['rear', 'naked', 'choke'],
  ],
  [
    ['knee', 'cut'],
    ['knee', 'slide'],
  ],
  [
    ['knee', 'slice'],
    ['knee', 'slide'],
  ],
  [['key', 'lock'], ['americana']],
  [['take', 'down'], ['takedown']],
  [['keylock'], ['americana']],
];

/** Whether `phrase` stands in `tokens` from `at`. */
export function startsWithAt(
  tokens: readonly string[],
  phrase: readonly string[],
  at: number,
): boolean {
  if (at + phrase.length > tokens.length) return false;
  return phrase.every((word, offset) => tokens[at + offset] === word);
}

function replacePhrases(
  tokens: readonly string[],
  table: ReadonlyArray<readonly [readonly string[], readonly string[]]>,
): string[] {
  const out: string[] = [];
  let index = 0;
  while (index < tokens.length) {
    const hit = table.find(([from]) => startsWithAt(tokens, from, index));
    if (hit !== undefined) {
      out.push(...hit[1]);
      index += hit[0].length;
    } else {
      out.push(tokens[index] ?? '');
      index += 1;
    }
  }
  return out;
}

/** "passing" → "pass", "escapes" → "escape", "grips" → "grip"; "cross", "plus" stay. */
function foldPlural(token: string): string {
  if (token === 'passing') return 'pass';
  if (/(?:ss|ch|sh|x)es$/u.test(token)) return token.slice(0, -2);
  if (token.length >= 4 && token.endsWith('s') && !/(?:ss|us|is)$/u.test(token)) {
    return token.slice(0, -1);
  }
  return token;
}

/** Lowercase words of a text with accents, punctuation and `&` folded away. */
function foldWords(text: string): string[] {
  const folded = text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replaceAll('&', ' and ')
    .replace(/['’]/gu, '')
    .replace(/[^a-z0-9]+/gu, ' ')
    .trim();
  return folded === '' ? [] : folded.split(' ');
}

/**
 * A name (or any text) as comparable tokens: folded words, abbreviations
 * expanded, compounds split, plurals folded, synonyms canonicalised. Word
 * order is kept ("Mount to Back" is not "Back to Mount").
 */
export function nameTokens(text: string): string[] {
  const expanded = foldWords(text).flatMap(
    (word) => ABBREVIATIONS.get(word) ?? COMPOUNDS.get(word) ?? [word],
  );
  return replacePhrases(expanded.map(foldPlural), SYNONYMS);
}

/** The name key: `nameTokens` joined. Two names with one key are one name. */
export function nameKey(text: string): string {
  return nameTokens(text).join(' ');
}

/**
 * The other readings of a name still being typed: "knee cu" is on its way to
 * "knee cut", which this deck calls "knee slide", so a search does not lose it
 * between two letters. From a synonym's second word on.
 */
export function unfinishedSynonyms(text: string): string[][] {
  const tokens = foldWords(text);
  return SYNONYMS.flatMap(([from, to]) => {
    for (let typed = Math.min(from.length, tokens.length); typed >= 2; typed -= 1) {
      const at = tokens.length - typed;
      const last = from[typed - 1] ?? '';
      const tail = tokens[tokens.length - 1] ?? '';
      if (!startsWithAt(tokens.slice(0, -1), from.slice(0, typed - 1), at)) continue;
      if (!last.startsWith(tail) || (typed === from.length && last === tail)) continue;
      return [[...tokens.slice(0, at), ...to]];
    }
    return [];
  });
}

// ─── Showing a name ──────────────────────────────────────────────────────────

/** Legacy gi handling: gi-only techniques carry a "· gi" suffix (§15). */
export function techniqueDisplayName(t: Pick<TechniqueRow, 'name' | 'gi_only'>): string {
  return t.gi_only === 1 ? `${t.name} · gi` : t.name;
}
