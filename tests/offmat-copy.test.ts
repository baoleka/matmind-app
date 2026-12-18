/**
 * Off the mat's English (SPEC §7; owner decision 2026-10-26): the research
 * content is a faithful translation of the French planner — every number and
 * every link of each entry survives (tests/fixtures/offmat-fr.json holds the
 * originals, keyed like the English tables) — and the screen copy agrees its
 * counts with their nouns, at 1 and at 2.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { listWords, OFFMAT_WEEK_COPY } from '../src/app/screens/offmat/offmatCopy';
import * as research from '../src/app/screens/offmat/researchCopy';

const FRENCH = JSON.parse(
  readFileSync(new URL('./fixtures/offmat-fr.json', import.meta.url), 'utf8'),
) as Record<string, string>;

/** Every string leaf of a table, keyed by its path. */
function leaves(prefix: string, value: unknown, out: Map<string, string>): Map<string, string> {
  if (typeof value === 'string') out.set(prefix, value);
  else if (Array.isArray(value)) value.forEach((v, i) => leaves(`${prefix}.${i}`, v, out));
  else if (typeof value === 'object' && value !== null) {
    for (const [k, v] of Object.entries(value)) leaves(`${prefix}.${k}`, v, out);
  }
  return out;
}

/** English entries the Rules section added, with no French planner source. */
const NOT_FROM_THE_PLANNER = new Set([
  'COMP_TYPE_LABEL.adcc-open',
  'COMP_TYPE_LABEL.grappling-gi',
  'COMP_TYPE_LABEL.grappling-nogi',
]);

const ENGLISH = new Map<string, string>();
for (const name of [
  'EXERCISE_RESEARCH',
  'HIIT_MOVES',
  'FORCE_EXERCISE',
  'STATUS_REASON',
  'PHASE_COPY',
  'COMP_TYPE_LABEL',
  'COMP_CHECK_ITEM',
  'WEIGH_IN_RULES',
  'WEIGHT_ROW_NAME',
  'WEIGHT_ADVICE',
  'NO_CUT',
] as const) {
  leaves(name, research[name], ENGLISH);
}
ENGLISH.set('GI_LOW_RESIDUE', research.GI_LOW_RESIDUE);
ENGLISH.set('WEIGH_IN_CHECKED', research.WEIGH_IN_CHECKED);
ENGLISH.set('COMP_RHYTHM', research.COMP_RHYTHM);

/** The numbers of a text, in order ("52,7" and "52.7" alike; "once"/"twice" count). */
function numbers(text: string): string[] {
  const words = text.replace(/\bonce\b/gi, '1').replace(/\btwice\b/gi, '2');
  return [...words.replace(/(\d),(\d)/g, '$1.$2').matchAll(/\d+(?:\.\d+)?/g)].map((m) => m[0]);
}

const urls = (text: string): string[] => [...text.matchAll(/https?:\/\/\S+/g)].map((m) => m[0]);

describe('the research content is the French planner’s, translated', () => {
  it('every French entry has its English twin, and every English entry its French source', () => {
    const french = Object.keys(FRENCH).filter((k) => !k.startsWith('_'));
    for (const key of french) expect(ENGLISH.has(key), key).toBe(true);
    for (const key of ENGLISH.keys()) {
      if (/\.evidence$/.test(key)) continue; // a code ('scientific' / 'consensus'), not text
      if (NOT_FROM_THE_PLANNER.has(key)) continue;
      expect(key in FRENCH, key).toBe(true);
    }
  });

  it('keeps every number and every link, entry by entry', () => {
    for (const [key, fr] of Object.entries(FRENCH)) {
      if (key.startsWith('_')) continue;
      const en = ENGLISH.get(key) ?? '';
      expect(numbers(en), `${key}: "${en}" vs "${fr}"`).toEqual(numbers(fr));
      expect(urls(en), key).toEqual(urls(fr));
    }
  });

  it('the report ranks: the 4×4 run 4th, the HIIT and the circuit 10th', () => {
    expect(research.EXERCISE_RESEARCH.L.rank).toBe(4);
    expect(research.EXERCISE_RESEARCH.M.rank).toBe(10);
    expect(research.EXERCISE_RESEARCH.N.rank).toBe(10);
    expect(research.EXERCISE_RESEARCH.N.evidence).toBe('consensus');
  });
});

describe('the screen copy: counts agree with their nouns', () => {
  it('renders 1 and 2 with the right noun', () => {
    expect(OFFMAT_WEEK_COPY.heroLeft(1)).toBe('1 essential left');
    expect(OFFMAT_WEEK_COPY.heroLeft(2)).toBe('2 essentials left');
    expect(OFFMAT_WEEK_COPY.heroToTick(5)).toBe('5 essentials to tick');
    expect(OFFMAT_WEEK_COPY.essentialHiitValue(1)).toBe('1 block');
    expect(OFFMAT_WEEK_COPY.essentialHiitValue(2)).toBe('2 blocks');
    expect(OFFMAT_WEEK_COPY.essentialForceValue(1, 2, 3)).toBe('1/2 · 3 rounds');
    expect(OFFMAT_WEEK_COPY.forceIntro(2)).toMatch(/^2 rounds of the circuit/);
    expect(OFFMAT_WEEK_COPY.hiitBlocks(1)).toBe('1 block of 8 rounds');
    expect(OFFMAT_WEEK_COPY.compBehind('Open', 1)).toBe('Open: 1 day ago');
    expect(OFFMAT_WEEK_COPY.compBehind('Open', 3)).toBe('Open: 3 days ago');
    expect(OFFMAT_WEEK_COPY.noLighterWeek(4)).toMatch(/^4 weeks without a lighter week/);
    expect(OFFMAT_WEEK_COPY.untilComp(9)).toBe('D-9');
    expect(OFFMAT_WEEK_COPY.untilComp(0)).toBe('D-Day');
    expect(OFFMAT_WEEK_COPY.untilComp(-2)).toBe('D+2');
    expect(OFFMAT_WEEK_COPY.loadAlert(36, '600')).toMatch(/^Load 36% above the mean/);
  });

  it('lists words the English way', () => {
    expect(listWords([])).toBe('');
    expect(listWords(['a'])).toBe('a');
    expect(listWords(['a', 'b'])).toBe('a and b');
    expect(listWords(['a', 'b', 'c'])).toBe('a, b and c');
  });
});
