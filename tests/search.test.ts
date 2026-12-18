/**
 * The search engine (shared/search.ts, SPEC §7 "Search"): what a query means,
 * how hits are ranked, the line that explains one, and the one-letter slip
 * that is forgiven only when nothing else is found.
 */
import { describe, expect, it } from 'vitest';
import {
  buildSearchIndex,
  lineAround,
  search,
  TIER,
  type SearchDoc,
  type SearchHit,
} from '../src/shared/search';

const doc = (name: string, over: Omit<Partial<SearchDoc<string>>, 'item' | 'name'> = {}) => ({
  item: name,
  name,
  ...over,
});

/** A slice of the deck, in the order its caller ranks ties (A-game first). */
const DECK = buildSearchIndex<string>([
  doc('Classic Sweep', {
    context: ['Single Leg X', 'Sweep'],
    cues: ['Opponent standing tall, weight over the trapped leg', 'Push far leg'],
    body: () => [
      'Hug the far leg; as he steps back, kick his hip away with the heel',
      'Grip far leg',
    ],
  }),
  doc('Entry to SLX', { context: ['Half Guard Bottom', 'Transition'] }),
  doc('Knee Cut Pass', { context: ['Headquarters', 'Pass'], cues: ['Their knee points out'] }),
  doc('Knee Slide', { context: ['Half Guard Top', 'Pass'] }),
  doc('Armbar', { context: ['Mount', 'Submission'], body: () => ['Pinch the knees, then lean'] }),
  doc('Armbar from Guard', { context: ['Closed Guard', 'Submission'] }),
  doc('Triangle', {
    context: ['Closed Guard', 'Submission'],
    body: () => ['Control the wrist', 'Cut the angle, then squeeze'],
  }),
  doc('Omoplata', { context: ['Closed Guard', 'Submission'] }),
  doc('D’Arce Choke', { context: ['Half Guard Top', 'Submission'] }),
  doc('Élévator Sweep', { context: ['Butterfly Guard', 'Sweep'] }),
  doc('Toe Hold', { context: ['Single Leg X', 'Submission'] }),
]);

const names = (hits: readonly SearchHit<string>[]): string[] => hits.map((hit) => hit.item);
const find = (query: string): string[] => names(search(DECK, query));
const tierOf = (query: string, item: string): number | undefined =>
  search(DECK, query).find((hit) => hit.item === item)?.tier;

describe('what a query means', () => {
  it('nothing typed finds nothing: the caller shows its empty state', () => {
    expect(search(DECK, '')).toEqual([]);
    expect(search(DECK, '  · ')).toEqual([]);
  });

  it('case, accents, apostrophes and punctuation never matter', () => {
    expect(find('ELEVATOR')).toEqual(['Élévator Sweep']);
    expect(find('élévator sweep')).toEqual(['Élévator Sweep']);
    expect(find("d'arce")).toEqual(['D’Arce Choke']);
    expect(find('darce')).toEqual(['D’Arce Choke']);
    expect(find('knee-cut')[0]).toBe('Knee Cut Pass');
  });

  it('words may be unfinished and in any order, and every one must be found', () => {
    expect(find('cla sw')).toEqual(['Classic Sweep']);
    expect(find('sweep classic')).toEqual(['Classic Sweep']);
    expect(find('classic armbar')).toEqual([]);
  });

  it('reads a name as the deck spells it: abbreviations, synonyms, plurals', () => {
    expect(find('single leg x')).toContain('Entry to SLX');
    expect(find('slx')).toEqual(['Entry to SLX', 'Classic Sweep', 'Toe Hold']);
    expect(find('knee slide')).toEqual(['Knee Slide', 'Knee Cut Pass']);
    expect(find('knee cut')).toEqual(['Knee Cut Pass', 'Knee Slide']);
    expect(find('triangles')).toEqual(['Triangle']);
  });

  it('a synonym half typed does not lose its card between two letters', () => {
    for (const typed of ['knee', 'knee c', 'knee cu', 'knee cut']) {
      expect(find(typed)).toContain('Knee Slide');
    }
    expect(find('knee cup')).toEqual([]);
  });

  it('the little words are optional, unless they are all there is', () => {
    expect(find('armbar from mount')[0]).toBe('Armbar');
    expect(find('the triangle')).toEqual(['Triangle']);
    expect(find('to')).toContain('Toe Hold');
  });

  it('a part inside a word counts from three letters, in a name only', () => {
    expect(find('plata')).toEqual(['Omoplata']);
    expect(tierOf('plata', 'Omoplata')).toBe(TIER.inside);
    expect(find('la')).not.toContain('Omoplata');
    expect(find('gle')).toEqual(['Triangle']);
  });
});

describe('ranking: the name, what it sits in, when it is used, its notes', () => {
  it('the exact name comes first, then names that start with the query', () => {
    expect(find('armbar')).toEqual(['Armbar', 'Armbar from Guard']);
    expect(tierOf('armbar', 'Armbar')).toBe(TIER.exact);
    expect(tierOf('armbar', 'Armbar from Guard')).toBe(TIER.start);
    expect(tierOf('sweep', 'Classic Sweep')).toBe(TIER.words);
  });

  it('a position or a type finds its techniques, after the names', () => {
    expect(find('closed guard')).toEqual(['Armbar from Guard', 'Triangle', 'Omoplata']);
    expect(tierOf('closed guard', 'Triangle')).toBe(TIER.context);
    expect(find('submission half')).toEqual(['D’Arce Choke']);
  });

  it('a word from the trigger or the cue finds the card, with the line that says it', () => {
    const [hit] = search(DECK, 'weight');
    expect(hit?.item).toBe('Classic Sweep');
    expect(hit?.tier).toBe(TIER.cue);
    expect(hit?.line?.text).toBe('Opponent standing tall, weight over the trapped leg');
    expect(hit?.line?.marks).toEqual([[24, 30]]);
  });

  it('a word from the notes finds the card last, with its line', () => {
    const [hit] = search(DECK, 'squeeze');
    expect(hit?.item).toBe('Triangle');
    expect(hit?.tier).toBe(TIER.body);
    expect(hit?.line).toEqual({ text: 'Cut the angle, then squeeze', marks: [[20, 27]] });
  });

  it('words may sit in different fields; the line shown holds the most of them', () => {
    const [hit] = search(DECK, 'triangle angle squ');
    expect(hit?.item).toBe('Triangle');
    expect(hit?.line?.text).toBe('Cut the angle, then squeeze');
    // "wrist" is on another line: still the card, shown by the fuller line.
    const [both] = search(DECK, 'angle squeeze wrist');
    expect(both?.line?.text).toBe('Cut the angle, then squeeze');
  });

  it('two letters find no notes line: half the deck would answer', () => {
    expect(find('ki')).toEqual([]);
    expect(find('kic')).toEqual(['Classic Sweep']);
  });

  it('a hit its name explains has no line', () => {
    for (const hit of search(DECK, 'armbar')) expect(hit.line).toBeNull();
    expect(search(DECK, 'closed guard').every((hit) => hit.line === null)).toBe(true);
  });

  it('ties keep the order the caller gave', () => {
    const index = buildSearchIndex([doc('Zeta Pass'), doc('Alpha Pass')]);
    expect(names(search(index, 'pass'))).toEqual(['Zeta Pass', 'Alpha Pass']);
  });
});

describe('a slip of one letter (loose)', () => {
  const loose = (query: string): string[] => names(search(DECK, query, { loose: true }));

  it('is never forgiven by itself', () => {
    for (const slip of ['trianlge', 'triangel', 'omoplatta', 'arbar'])
      expect(find(slip)).toEqual([]);
  });

  it('a letter missing, added, changed or swapped finds the name', () => {
    expect(loose('trianlge')).toEqual(['Triangle']);
    expect(loose('triagle')).toEqual(['Triangle']);
    expect(loose('omoplatta')).toEqual(['Omoplata']);
    expect(loose('omaplata')).toEqual(['Omoplata']);
    expect(loose('arbar')).toEqual(['Armbar', 'Armbar from Guard']);
  });

  it('works on an unfinished word and beside right ones', () => {
    expect(loose('trianl')).toEqual(['Triangle']);
    expect(loose('armbra mount')).toEqual(['Armbar']);
  });

  it('a short word is never a slip: "hip" is not "hop"', () => {
    expect(loose('toa')).toEqual([]);
  });
});

describe('lineAround: the match stays in sight on one line', () => {
  it('a match near the start leaves the line whole', () => {
    const line = { text: 'Cut the angle, then squeeze', marks: [[8, 13]] as const };
    expect(lineAround(line)).toEqual(line);
  });

  it('a far match cuts the start at a word, and the marks move with it', () => {
    const text = 'Hug the far leg; as he steps back, kick his hip away with the heel';
    const at = text.indexOf('heel');
    const cut = lineAround({ text, marks: [[at, at + 4]] });
    expect(cut.text.startsWith('… ')).toBe(true);
    const [mark] = cut.marks;
    expect(cut.text.slice(mark?.[0], mark?.[1])).toBe('heel');
    expect(mark?.[0]).toBeLessThanOrEqual(30);
  });
});
