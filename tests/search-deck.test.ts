/**
 * What the app's search finds and where it leads (src/app/search/searchModel.ts,
 * SPEC §7 "Search"): the deck's rows and the rules' pages as documents, the
 * order of the groups, the rules' own matcher, the one-letter slip, and the
 * recently opened list. The engine itself is tests/search.test.ts.
 */
import { describe, expect, it } from 'vitest';
import type { ConceptRow, TechniqueConceptRow, TechniqueRow } from '../src/shared/types';
import {
  buildDeckIndex,
  countHits,
  entryPath,
  parseRecents,
  RECENTS_MAX,
  SEARCH_KINDS,
  searchDeck,
  techniqueWhere,
  withRecent,
  type SearchEntry,
  type SearchKind,
  type SearchRows,
} from '../src/app/search/searchModel';
import { RULE_PAGES, searchTechniques } from '../src/app/screens/rules/rulesSearch';
import { card, position, T0 } from './helpers/dedupDeck';

const concept = (id: string, name: string, layer: number, description = ''): ConceptRow => ({
  id,
  name,
  layer,
  universal: 0,
  description,
  updated_at: T0,
  deleted_at: null,
});

const link = (technique: string, conceptId: string): TechniqueConceptRow => ({
  technique_id: technique,
  concept_id: conceptId,
  updated_at: T0,
  deleted_at: null,
});

const technique = (
  id: string,
  positionId: string,
  name: string,
  over: Partial<TechniqueRow> = {},
): TechniqueRow => ({ ...card(id, positionId, name, 'pass', null, null), ...over });

const ROWS: SearchRows = {
  positions: [
    { ...position('half_guard_bottom', 'Half Guard Bottom'), sort_order: 2 },
    { ...position('half_guard_top', 'Half Guard Top'), sort_order: 1 },
    { ...position('escapes', 'Escapes', 'thematic'), sort_order: 9 },
    {
      ...position('single_leg_x', 'Single Leg X'),
      sort_order: 3,
      notes_md: '### Pillars of the hold\n\n- **Never** let the knee drift outside',
    },
  ],
  techniques: [
    technique('knee_slide', 'half_guard_top', 'Knee Slide', {
      trigger: 'Their knee shield drops',
      cue: 'Chest first',
    }),
    technique('underhook_pass', 'half_guard_top', 'Underhook Pass', { sort_order: 2 }),
    technique('underhook_reversal', 'half_guard_bottom', 'Underhook Reversal', {
      type: 'sweep',
      priority: 1,
    }),
    technique('classic_sweep', 'single_leg_x', 'Classic Sweep', {
      type: 'sweep',
      notes_md: '- Push the far leg to the floor with a heel hook',
    }),
    technique('elbow_escape', 'escapes', 'Elbow Escape', { type: 'escape' }),
    technique('orphan', 'a_position_not_synced', 'Underhook Orphan'),
  ],
  concepts: [
    concept('torque', 'Torque', 2, 'Rotational force.\n\nThe longer the lever, the more of it.'),
    concept('frames', 'Frames', 1, 'Bone, not muscle, holds the underhook away.'),
    concept('wedge', 'Wedge', 1),
  ],
  links: [
    link('knee_slide', 'torque'),
    link('classic_sweep', 'torque'),
    // A thematic position is not on the map: its card gives the map nothing to light.
    link('elbow_escape', 'torque'),
    link('elbow_escape', 'frames'),
    link('gone', 'wedge'),
  ],
};

const DECK = buildDeckIndex(ROWS);

const nameOf = (entry: SearchEntry): string => {
  switch (entry.kind) {
    case 'technique':
      return entry.technique.name;
    case 'position':
      return entry.position.name;
    case 'concept':
      return entry.concept.name;
    case 'rule':
      return entry.page.name;
  }
};

const ask = (query: string): [SearchKind, string[]][] =>
  searchDeck(DECK, query).groups.map((group) => [
    group.kind,
    group.hits.map((hit) => nameOf(hit.item)),
  ]);

const named = (query: string, kind: SearchKind): string[] =>
  ask(query).find(([found]) => found === kind)?.[1] ?? [];

describe('what the deck gives the search', () => {
  it('a card whose position has not synced is not offered: its page could not say where it is', () => {
    expect(named('underhook', 'technique')).not.toContain('Underhook Orphan');
    expect(DECK.byKey.has('technique:orphan')).toBe(false);
  });

  it('a position counts its techniques, a concept only those the map can light', () => {
    const top = DECK.byKey.get('position:half_guard_top');
    expect(top?.kind === 'position' && top.techniques).toBe(2);
    const torque = DECK.byKey.get('concept:torque');
    expect(torque?.kind === 'concept' && torque.onMap).toBe(2);
    const frames = DECK.byKey.get('concept:frames');
    expect(frames?.kind === 'concept' && frames.onMap).toBe(0);
    const wedge = DECK.byKey.get('concept:wedge');
    expect(wedge?.kind === 'concept' && wedge.onMap).toBe(0);
  });

  it('every entry has its own key, whatever its kind', () => {
    const keys = [...DECK.byKey.keys()];
    expect(keys).toHaveLength(5 + 4 + 3 + RULE_PAGES.length);
    expect(keys.filter((key) => key.startsWith('rule:'))).toHaveLength(RULE_PAGES.length);
  });
});

describe('searching', () => {
  it('nothing typed, or only spaces, is no question', () => {
    expect(searchDeck(DECK, '')).toEqual({ groups: [], near: false });
    expect(searchDeck(DECK, '   ')).toEqual({ groups: [], near: false });
  });

  it('a tie keeps the A-game first, then the Library’s order', () => {
    // "underhook" starts both names: the A-game card is in the later position.
    expect(named('underhook', 'technique')).toEqual(['Underhook Reversal', 'Underhook Pass']);
    expect(named('half guard', 'position')).toEqual(['Half Guard Top', 'Half Guard Bottom']);
  });

  it('the group of the best hit comes first', () => {
    expect(ask('half guard')[0]?.[0]).toBe('position');
    expect(ask('underhook').map(([kind]) => kind)).toEqual(['technique', 'concept']);
    expect(ask('torque')[0]?.[0]).toBe('concept');
  });

  it('a position’s name finds its techniques, after the position', () => {
    const found = ask('half guard top');
    expect(found[0]).toEqual(['position', ['Half Guard Top']]);
    expect(found[1]).toEqual(['technique', ['Knee Slide', 'Underhook Pass']]);
  });

  it('a name as other people say it: "knee cut" is this deck’s Knee Slide', () => {
    expect(named('knee cut', 'technique')).toEqual(['Knee Slide']);
    expect(named('slx', 'position')).toEqual(['Single Leg X']);
  });

  it('a word from the trigger, the cue or the notes brings the line that has it', () => {
    const line = (query: string): string | undefined =>
      searchDeck(DECK, query).groups[0]?.hits[0]?.line?.text;
    expect(line('shield')).toBe('Their knee shield drops');
    expect(line('chest')).toBe('Chest first');
    // Read without the dialect's markers: no hashes, no stars, no bullets.
    expect(line('drift')).toBe('Never let the knee drift outside');
    expect(line('pillars')).toBe('Pillars of the hold');
    expect(line('lever')).toBe('The longer the lever, the more of it.');
  });

  it('counts every hit of every group, folded ones too', () => {
    const results = searchDeck(DECK, 'underhook');
    expect(countHits(results)).toBe(3);
    expect(countHits(searchDeck(DECK, 'zzzz'))).toBe(0);
  });
});

describe('the rules in the search', () => {
  it('come before the cards that only mention the words in their notes', () => {
    expect(ask('heel hook')).toEqual([
      ['rule', ['Heel hook (inside or outside)']],
      ['technique', ['Classic Sweep']],
    ]);
  });

  it('come after a card of that name, once the deck has one', () => {
    const deck = buildDeckIndex({
      ...ROWS,
      techniques: [...ROWS.techniques, technique('heel_hook', 'single_leg_x', 'Heel Hook')],
    });
    const groups = searchDeck(deck, 'heel hook').groups;
    expect(groups.map((group) => group.kind)).toEqual(['technique', 'rule']);
    expect(groups[0]?.hits.map((hit) => nameOf(hit.item))).toEqual(['Heel Hook', 'Classic Sweep']);
  });

  it('answer what "Can I…?" answers, and nothing it refuses', () => {
    const answered = (query: string): string[] =>
      searchDeck(DECK, query).groups.flatMap((group) =>
        group.hits.flatMap(({ item }) =>
          item.kind === 'rule' && item.page.kind === 'technique' ? [item.page.key] : [],
        ),
      );
    for (const query of ['choke', 'kani basami', 'knee', 'toe hold', 'headlock', 'half nelson']) {
      expect(answered(query).sort(), query).toEqual(
        searchTechniques(query)
          .map((tech) => `tech:${tech}`)
          .sort(),
      );
    }
    // "choke" is not the spinal lock "without a choke" (reviews s3, s4, s36).
    expect(named('choke', 'rule')).not.toContain('Twister, or any spinal lock without a choke');
    expect(RULE_PAGES.map((page) => page.name)).toContain(
      'Twister, or any spinal lock without a choke',
    );
    expect(named('are heel hooks legal', 'rule')).toEqual(['Heel hook (inside or outside)']);
    for (const query of ['headlock', 'half nelson', 'scissor sweep']) {
      expect(named(query, 'rule'), query).toEqual([]);
    }
  });

  it('the rulebooks, the hard calls and the comparison are found too', () => {
    expect(named('adcc', 'rule')).toContain('ADCC');
    expect(named('rulebooks', 'rule')).toHaveLength(3);
    expect(named('reaping', 'rule')).toEqual(['Knee reaping', 'Knee reaping']);
    const paths = searchDeck(DECK, 'reaping')
      .groups.flatMap((group) => group.hits)
      .map((hit) => entryPath(hit.item));
    expect(paths).toContain('/rules/topic/reaping');
    expect(paths).toContain('/rules?q=Knee%20reaping');
  });

  it('every rule page leads to its own place', () => {
    const paths = RULE_PAGES.map((page) => page.to);
    expect(new Set(paths).size).toBe(paths.length);
    expect(new Set(RULE_PAGES.map((page) => page.key)).size).toBe(paths.length);
  });

  it('a rule technique’s own name, typed or carried by the link, puts it first', () => {
    for (const page of RULE_PAGES.filter((candidate) => candidate.kind === 'technique')) {
      const [first] = searchTechniques(page.name);
      expect(`tech:${first ?? ''}`, page.name).toBe(page.key);
    }
  });
});

describe('a slip of one letter', () => {
  it('is offered only when nothing says the word, and says so', () => {
    const results = searchDeck(DECK, 'undrehook');
    expect(results.near).toBe(true);
    expect(results.groups[0]?.hits.map((hit) => nameOf(hit.item))).toEqual([
      'Underhook Reversal',
      'Underhook Pass',
    ]);
    expect(searchDeck(DECK, 'underhook').near).toBe(false);
  });

  it('a word close to nothing finds nothing', () => {
    expect(searchDeck(DECK, 'zzzzzz')).toEqual({ groups: [], near: false });
  });

  it('never brings back a rule technique "Can I…?" refuses (review 2026-12-17, E4)', () => {
    const techniquePages = (query: string): string[] =>
      searchDeck(DECK, query).groups.flatMap((group) =>
        group.hits.flatMap(({ item }) =>
          item.kind === 'rule' && item.page.kind === 'technique' ? [item.page.name] : [],
        ),
      );
    // A slip for "choke": the spinal lock "without a choke" no more.
    expect(techniquePages('chokw')).not.toContain('Twister, or any spinal lock without a choke');
    expect(techniquePages('chokw')).toEqual([]);
    // The rule topics still answer a slip.
    const reaping = searchDeck(DECK, 'reapng');
    expect(reaping.near).toBe(true);
    expect(reaping.groups.flatMap((group) => group.hits).map((hit) => entryPath(hit.item))).toEqual(
      ['/rules/topic/reaping'],
    );
  });
});

describe('where a result leads', () => {
  it('a technique to its page, a position to its Library page, a concept nowhere else', () => {
    const at = (key: string): string | null | undefined => {
      const entry = DECK.byKey.get(key);
      return entry === undefined ? undefined : entryPath(entry);
    };
    expect(at('technique:knee_slide')).toBe('/technique/knee_slide');
    expect(at('position:half_guard_top')).toBe('/library/half_guard_top');
    expect(at('concept:torque')).toBeNull();
  });

  it('ids with a slash or an ampersand stay one segment (SPEC §7 "URL safety")', () => {
    const id = 'stance_&_grip/fighting';
    const deck = buildDeckIndex({
      ...ROWS,
      positions: [...ROWS.positions, position(id, 'Stance')],
      techniques: [...ROWS.techniques, technique(`${id}_a`, id, 'Grip Break')],
    });
    const path = (key: string): string | null => {
      const entry = deck.byKey.get(key);
      if (entry === undefined) throw new Error(key);
      return entryPath(entry);
    };
    expect(path(`position:${id}`)).toBe('/library/stance_%26_grip%2Ffighting');
    expect(path(`technique:${id}_a`)).toBe('/technique/stance_%26_grip%2Ffighting_a');
  });

  it('a technique says where it sits and what it is; an untyped one only where', () => {
    const top = position('half_guard_top', 'Half Guard Top');
    expect(techniqueWhere(technique('a', 'half_guard_top', 'A'), top)).toBe(
      'Half Guard Top · Pass',
    );
    for (const type of [null, '', '  ']) {
      expect(techniqueWhere(technique('a', 'half_guard_top', 'A', { type }), top)).toBe(
        'Half Guard Top',
      );
    }
  });

  it('the groups keep one order when they tie', () => {
    expect(SEARCH_KINDS).toEqual(['technique', 'position', 'concept', 'rule']);
  });
});

describe('recently opened', () => {
  it('the last opened comes first, once, and the list stays short', () => {
    let recents: readonly string[] = [];
    for (const key of ['a', 'b', 'c', 'a']) recents = withRecent(recents, key);
    expect(recents).toEqual(['a', 'c', 'b']);
    for (let i = 0; i < 20; i += 1) recents = withRecent(recents, `key-${i}`);
    expect(recents).toHaveLength(RECENTS_MAX);
    expect(recents[0]).toBe('key-19');
  });

  it('reads back what it wrote, and anything else in storage as an empty list', () => {
    const keys = ['technique:a', 'rule:tech:heel_hook'];
    expect(parseRecents(JSON.stringify(keys))).toEqual(keys);
    for (const raw of [null, '', '{', 'null', '{"a":1}', '3', '"technique:a"']) {
      expect(parseRecents(raw), String(raw)).toEqual([]);
    }
    expect(parseRecents('["technique:a",4,null]')).toEqual(['technique:a']);
    expect(
      parseRecents(JSON.stringify(Array.from({ length: 50 }, (_, i) => `k${i}`))),
    ).toHaveLength(RECENTS_MAX);
  });
});
