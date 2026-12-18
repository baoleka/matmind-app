/**
 * The card-dedup matcher (src/shared/dedup.ts, SPEC §3 "One card per move per
 * position"), pinned on a deck shaped like the real one
 * (tests/helpers/dedupDeck.ts): every repeat it must catch, every look-alike
 * it must leave alone, the owner's position rule (the same technique from
 * another starting position is another card), the one transition the deck
 * files from both ends, and what a note adds to a card.
 */
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  appendNotes,
  bothEndsPartners,
  candidateCards,
  compareNames,
  DEDUP_CANDIDATES_MAX,
  fillBlankFields,
  mentionsPosition,
  nameKey,
  noteReadings,
  novelNotes,
  placeTokens,
  positionPhrases,
  probableNameCard,
  resolveLeadsTo,
  sameNameCard,
  type MoveRef,
  namesAnotherMove,
} from '../src/shared/dedup';
import { deriveContentId } from '../src/shared/ids';
import type { PositionRow, TechniqueRow } from '../src/shared/types';
import { card, DECK_CARDS, DECK_POSITIONS, deckCard, deckPosition } from './helpers/dedupDeck';

/** An entry not saved yet, as the Inbox plan hands it to the matcher. */
function move(name: string, positionId: string, over: Partial<MoveRef> = {}): MoveRef {
  return { name, position_id: positionId, leads_to: null, trigger: null, notes_md: '', ...over };
}

describe('nameKey: one key per name', () => {
  it.each([
    ['SLX', 'single leg x'],
    ['Single-Leg X', 'single leg x'],
    ['DLR Passing', 'de la riva pass'],
    ['HQ Sprawl Pass', 'headquarter sprawl pass'],
    ['NS Choke', 'north south choke'],
    ['North-South Choke', 'north south choke'],
    ['RNC', 'rear naked choke'],
    ['Mata Leão', 'rear naked choke'],
    ['Knee Cut', 'knee slide'],
    ['knee slice', 'knee slide'],
    ['Double Wristlock', 'kimura'],
    ['double wrist lock', 'kimura'],
    ['Keylock', 'americana'],
    ['Key Lock', 'americana'],
    ['Sit-up Sweep', 'hip bump sweep'],
    ['Situp Sweeps', 'hip bump sweep'],
    ['Technical Standup', 'technical stand up'],
    ['Take Down', 'takedown'],
    ['Stance & Grip Fighting', 'stance and grip fighting'],
    ['Waiter / Back Take', 'waiter back take'],
    ["Opponent's Escapes", 'opponent escape'],
    ['Cross Collar Choke', 'cross collar choke'],
    ['', ''],
  ])('%j → %j', (name, key) => {
    expect(nameKey(name)).toBe(key);
  });

  it('keeps word order: Mount to Back is not Back to Mount', () => {
    expect(nameKey('Mount to Back')).not.toBe(nameKey('Back to Mount'));
  });
});

describe('placeTokens: a name inside its position', () => {
  it.each([
    ['Kimura from NS', 'north_south', 'kimura'],
    ['HQ Knee Slide', 'headquarters', 'knee slide'],
    ['Armbar from Guard', 'closed_guard', 'armbar'],
    ['Sweep from Octopus', 'octopus_guard', 'sweep'],
    ['Octopus Sweep', 'octopus_guard', 'sweep'],
    // The source position, not this one: nothing to fold.
    ['Entry from Half Guard', 'octopus_guard', 'entry from half guard'],
    // Nothing would be left: the name stays whole.
    ['Mount', 'mount', 'mount'],
  ])('%j in %s → %j', (name, positionId, tokens) => {
    expect(placeTokens(name, deckPosition(positionId)).join(' ')).toBe(tokens);
  });

  it('a position’s phrases: full name, the side word dropped, a specific guard shortened', () => {
    expect(positionPhrases(deckPosition('half_guard_bottom'))).toEqual([
      ['half', 'guard', 'bottom'],
      ['half', 'guard'],
    ]);
    expect(positionPhrases(deckPosition('butterfly_guard'))).toEqual([
      ['butterfly', 'guard'],
      ['butterfly'],
    ]);
    expect(positionPhrases(deckPosition('closed_guard'))).toEqual([['closed', 'guard']]);
  });
});

describe('compareNames: the repeats it catches', () => {
  it.each([
    ['Knee Cut', 'Knee Slide', 'half_guard_top'],
    ['Kimura', 'Kimura from NS', 'north_south'],
    ['Sit-up Sweep', 'Hip Bump Sweep', 'closed_guard'],
    ['Mata Leão', 'Rear Naked Choke', 'back_control'],
    ['RNC', 'Rear Naked Choke', 'back_control'],
    ['Technical Standup', 'Technical Stand Up', 'single_leg_x'],
    ['NS Choke', 'North-South Choke', 'north_south'],
    ['DLR Pass', 'DLR Passing', 'de_la_riva'],
    ['kimura', 'Kimura', 'side_control_top'],
  ])('%j = %j in %s (exact)', (a, b, positionId) => {
    expect(compareNames(a, b, deckPosition(positionId))).toBe('exact');
  });

  it.each([
    ['Hip Bump', 'Hip Bump Sweep', 'closed_guard'],
    ['Knee Cut Pass', 'Knee Slide', 'half_guard_top'],
    // Only a category word is left: a question, never an automatic merge.
    ['Octopus Sweep', 'Sweep from Octopus', 'octopus_guard'],
  ])('%j ~ %j in %s (probable)', (a, b, positionId) => {
    expect(compareNames(a, b, deckPosition(positionId))).toBe('probable');
  });

  it('the same words in another order are asked, never merged', () => {
    expect(compareNames('Mount to Back', 'Back to Mount', null)).toBe('probable');
    // Inside Mount the position folds away: "to back" and "back to mount" differ.
    expect(compareNames('Mount to Back', 'Back to Mount', deckPosition('mount'))).toBeNull();
  });
});

describe('compareNames: the look-alikes it leaves alone', () => {
  const pairs: [string, string][] = [
    ['Classic Sweep', 'S-Sweep'],
    ['Classic Sweep', 'Tap Sweep'],
    ['Tap Sweep', 'Sleeve Sweep'],
    ['Deep X Sweep', 'Deep X Back Take'],
    ['Deep X Sweep', 'S-Sweep'],
    ['Underhook Sweep', 'Underhook Reversal'],
    ['Underhook Reversal', 'The Underhook System'],
    ['Back Take from Butterfly', 'Belt Grip Back Take'],
    ['Deep X Back Take', 'Waiter / Back Take'],
    ['Prisoner Choke', 'Cross Collar Choke'],
    ['Rear Naked Choke', 'North-South Choke'],
    ['Cross Collar Choke', 'Bow and Arrow'],
    ['North-South Transition', 'North-South Choke'],
    ['Technical Stand Up', 'When Opponent Stands Up'],
    ['Single Leg', 'Single Leg X'],
    ['Fundamental Concepts', 'Fundamental Movements'],
    ['Triangle from Guard', 'Triangle Escape'],
    ['Triangle Escape', 'Staircase Triangle Escape'],
    ['Ankle Pick', 'Ankle Lock'],
    ['Kimura', 'Americana'],
    ['Gift Wrap to Back', 'Americana to Gift Wrap'],
    ['Knee Shield Recovery', 'Knee Slide'],
    ['Armbar from Guard', 'Armbar from Mount'],
    ['Armbar from Guard', 'Armlock from Butterfly'],
    ['Entry from Half Guard', 'Entry from Half Guard / Failed Butterfly'],
    ['General Principles', 'Fundamental Concepts'],
  ];
  it.each(pairs)('%j vs %j → null', (a, b) => {
    expect(compareNames(a, b, null)).toBeNull();
    expect(compareNames(b, a, null)).toBeNull();
  });

  it('no two cards of one real position share a name; one card and page pair is probable', () => {
    const byPosition = new Map<string, TechniqueRow[]>();
    for (const row of DECK_CARDS) {
      byPosition.set(row.position_id, [...(byPosition.get(row.position_id) ?? []), row]);
    }
    const exact: string[] = [];
    const probable: string[] = [];
    for (const [positionId, rows] of byPosition) {
      const where = deckPosition(positionId);
      rows.forEach((a, i) =>
        rows.slice(i + 1).forEach((b) => {
          const match = compareNames(a.name, b.name, where);
          if (match === 'exact') exact.push(`${a.id} = ${b.id}`);
          if (match === 'probable') probable.push(`${a.id} ~ ${b.id}`);
        }),
      );
    }
    expect(exact).toEqual([]);
    // A card and the reference page about passing from it: a question, never a merge.
    expect(probable).toEqual(['flanked_position ~ passing_from_flanked_position']);
  });
});

describe('the position rule: another starting position is another card', () => {
  it('a name in one position never matches a card of another position', () => {
    expect(sameNameCard('Kimura', 'mount', DECK_CARDS, DECK_POSITIONS)).toBeNull();
    // Knee Slide (Half Guard Top) and HQ Knee Slide (Headquarters) are two cards…
    expect(compareNames('Knee Slide', 'HQ Knee Slide', deckPosition('half_guard_top'))).toBeNull();
    // …and a knee slide filed under Headquarters is the HQ one.
    expect(sameNameCard('Knee Slide', 'headquarters', DECK_CARDS, DECK_POSITIONS)?.id).toBe(
      'hq_knee_slide',
    );
    expect(sameNameCard('Armbar', 'side_control_top', DECK_CARDS, DECK_POSITIONS)).toBeNull();
    expect(sameNameCard('Entry to SLX', 'de_la_riva', DECK_CARDS, DECK_POSITIONS)?.id).toBe(
      'entry_to_slx__de_la_riva',
    );
  });

  it('candidates are the position’s own cards and its both-ends partners only', () => {
    const found = candidateCards(move('Knee Cut', 'half_guard_top'), DECK_CARDS, DECK_POSITIONS);
    expect(found[0]?.card.id).toBe('knee_slide');
    expect(found[0]?.signal).toBe('exact');
    expect(found.map((c) => c.card.position_id).every((id) => id === 'half_guard_top')).toBe(true);
    expect(found.map((c) => c.card.id)).not.toContain('hq_knee_slide');
  });
});

describe('sameNameCard / probableNameCard', () => {
  it('finds the card a new name repeats in its position', () => {
    expect(sameNameCard('Knee Cut', 'half_guard_top', DECK_CARDS, DECK_POSITIONS)?.id).toBe(
      'knee_slide',
    );
    expect(sameNameCard('Kimura', 'north_south', DECK_CARDS, DECK_POSITIONS)?.id).toBe(
      'kimura_from_ns',
    );
    expect(sameNameCard('Mata Leão', 'back_control', DECK_CARDS, DECK_POSITIONS)?.id).toBe(
      'rear_naked_choke',
    );
  });

  it('reference pages count: a page and a card with one name could not be told apart', () => {
    expect(
      sameNameCard('General Principles', 'guard_passing', DECK_CARDS, DECK_POSITIONS)?.id,
    ).toBe('general_principles__guard_passing');
  });

  it('skips the card being edited, tombstones, cards of dead positions, blank names', () => {
    expect(
      sameNameCard('Knee Slide', 'half_guard_top', DECK_CARDS, DECK_POSITIONS, {
        excludeId: 'knee_slide',
      }),
    ).toBeNull();
    const dead = DECK_CARDS.map((row) =>
      row.id === 'knee_slide' ? { ...row, deleted_at: '2026-10-01T00:00:00.000Z' } : row,
    );
    expect(sameNameCard('Knee Cut', 'half_guard_top', dead, DECK_POSITIONS)).toBeNull();
    const deadPositions = DECK_POSITIONS.map((row) =>
      row.id === 'half_guard_top' ? { ...row, deleted_at: '2026-10-01T00:00:00.000Z' } : row,
    );
    expect(sameNameCard('Knee Cut', 'half_guard_top', DECK_CARDS, deadPositions)).toBeNull();
    expect(sameNameCard('  ', 'half_guard_top', DECK_CARDS, DECK_POSITIONS)).toBeNull();
  });

  it('a probable name is reported apart from an exact one', () => {
    expect(probableNameCard('Hip Bump', 'closed_guard', DECK_CARDS, DECK_POSITIONS)?.id).toBe(
      'hip_bump_sweep',
    );
    expect(probableNameCard('Hip Bump', 'closed_guard', DECK_CARDS, DECK_POSITIONS, {})).not.toBe(
      sameNameCard('Hip Bump', 'closed_guard', DECK_CARDS, DECK_POSITIONS),
    );
  });
});

describe('leads-to and positions named in text', () => {
  it.each([
    ['Single Leg X', 'single_leg_x'],
    ['single_leg_x', 'single_leg_x'],
    ['SLX', 'single_leg_x'],
    ['Side Control', 'side_control_top'],
    ['North South', 'north_south'],
    ['Nowhere', null],
    ['', null],
    [null, null],
  ])('resolveLeadsTo(%j) → %j', (raw, id) => {
    expect(resolveLeadsTo(raw, DECK_POSITIONS)).toBe(id);
  });

  it('a tombstoned position is never a destination', () => {
    const positions = DECK_POSITIONS.map((row) =>
      row.id === 'mount' ? { ...row, deleted_at: '2026-10-01T00:00:00.000Z' } : row,
    );
    expect(resolveLeadsTo('Mount', positions)).toBeNull();
  });

  it('"Single Leg" does not name Single Leg X; a half guard entry names Half Guard Bottom', () => {
    expect(mentionsPosition('Single Leg', deckPosition('single_leg_x'))).toBe(false);
    expect(
      mentionsPosition(
        'Entry from Half Guard / Failed Butterfly',
        deckPosition('half_guard_bottom'),
      ),
    ).toBe(true);
  });
});

/** Every both-ends pair of the deck, sorted, as `start ↔ end` ids. */
function bothEndsPairs(
  cards: readonly TechniqueRow[],
  positions: readonly PositionRow[],
  scope: 'name' | 'with-notes',
): string[] {
  const pairs = new Set<string>();
  for (const row of cards) {
    for (const partner of bothEndsPartners(row, cards, positions, scope)) {
      pairs.add([row.id, partner.id].sort().join(' ↔ '));
    }
  }
  return [...pairs].sort();
}

describe('one transition filed from both ends', () => {
  it('the deck files exactly one: Entry to SLX ↔ Entry from Half Guard / Failed Butterfly', () => {
    expect(bothEndsPairs(DECK_CARDS, DECK_POSITIONS, 'name')).toEqual([
      'entry_from_half_guard_/_failed_butterfly ↔ entry_to_slx',
    ]);
  });

  it('the notes widen it (the "Goes to" choices), never the question scope', () => {
    const withNotes = bothEndsPairs(DECK_CARDS, DECK_POSITIONS, 'with-notes');
    expect(withNotes).toContain('entry_from_half_guard_/_failed_butterfly ↔ entry_to_slx');
    expect(withNotes).toContain('gift_wrap_to_back ↔ mount_transition');
  });

  it('look-alike transitions are not partners', () => {
    const start = deckCard('americana_to_gift_wrap');
    const partners = bothEndsPartners(start, DECK_CARDS, DECK_POSITIONS, 'name');
    expect(partners.map((row) => row.id)).not.toContain('gift_wrap_to_back');
    const dlr = bothEndsPartners(
      deckCard('entry_to_slx__de_la_riva'),
      DECK_CARDS,
      DECK_POSITIONS,
      'name',
    );
    expect(dlr.map((row) => row.id)).not.toContain('entry_to_slx');
  });

  it('a new entry is offered its partner at the other end', () => {
    const entry = move('Half Guard to SLX', 'half_guard_bottom', { leads_to: 'Single Leg X' });
    const found = candidateCards(entry, DECK_CARDS, DECK_POSITIONS);
    expect(found.find((c) => c.signal === 'both-ends')?.card.id).toBe(
      'entry_from_half_guard_/_failed_butterfly',
    );
    // An octopus entry filed under Half Guard Bottom finds the octopus card, not the SLX one.
    const octopus = move('Octopus Entry', 'half_guard_bottom', { leads_to: 'Octopus Guard' });
    const octopusIds = candidateCards(octopus, DECK_CARDS, DECK_POSITIONS)
      .filter((c) => c.signal === 'both-ends')
      .map((c) => c.card.id);
    expect(octopusIds).toEqual(['entry_from_half_guard']);
  });

  it('candidates are capped and ranked exact, probable, both ends, then the rest', () => {
    const many = Array.from({ length: 30 }, (_, i) =>
      card(`c${i}`, 'mount', `Card ${i}`, 'submission', null, null),
    );
    const found = candidateCards(move('Card 3', 'mount'), many, DECK_POSITIONS);
    expect(found).toHaveLength(DEDUP_CANDIDATES_MAX);
    expect(found[0]?.card.id).toBe('c3');
  });
});

describe('both ends: the question reads the name, in the move’s direction (review 2026-10-20)', () => {
  const asked = (name: string, positionId: string, over: Partial<MoveRef> = {}): string[] =>
    bothEndsPartners(move(name, positionId, over), DECK_CARDS, DECK_POSITIONS, 'name').map(
      (row) => row.id,
    );

  it('a trigger that names another position is no transition from it', () => {
    expect(
      asked('Seatbelt Retention', 'back_control', {
        trigger: 'They try to turn into me and get back to half guard',
      }),
    ).toEqual([]);
    expect(
      asked('Hook Recovery', 'back_control', {
        trigger: 'They kick a hook off and slide toward mount',
      }),
    ).toEqual([]);
    expect(
      asked('Body Triangle', 'back_control', { trigger: 'They turtle forward to strip my hooks' }),
    ).toEqual([]);
    expect(asked('Butterfly Hooks In', 'back_control')).toEqual([]);
  });

  it('a move the other way is no partner', () => {
    expect(asked('Back to Mount', 'back_control', { leads_to: 'Mount' })).toEqual([]);
    expect(asked('Half Guard Recovery', 'single_leg_x', { leads_to: 'Half Guard Bottom' })).toEqual(
      [],
    );
    const choices = bothEndsPartners(
      move('Back to Mount', 'back_control', { leads_to: 'Mount' }),
      DECK_CARDS,
      DECK_POSITIONS,
      'with-notes',
    ).map((row) => row.id);
    expect(choices).not.toContain('gift_wrap_to_back');
  });

  it('"<that position> to <here>" names the arrival too; "<that position> Entry" does not (round 2)', () => {
    expect(asked('Half Guard to SLX', 'single_leg_x')).toEqual(['entry_to_slx']);
    const arrival = card(
      'hg_to_slx',
      'single_leg_x',
      'Half Guard to SLX',
      'transition',
      null,
      null,
    );
    expect(
      bothEndsPartners(
        move('Entry to SLX', 'half_guard_bottom', { leads_to: 'Single Leg X' }),
        [...DECK_CARDS, arrival],
        DECK_POSITIONS,
        'name',
      ).map((row) => row.id),
    ).toContain('hg_to_slx');
    // Filed where it starts (the convention), "Half Guard Entry" in SLX goes the other way.
    expect(asked('Half Guard Entry', 'single_leg_x')).toEqual([]);
  });

  it('the real pair is found from both ends', () => {
    expect(asked('Entry from Half Guard', 'single_leg_x')).toEqual(['entry_to_slx']);
    expect(asked('Entry to SLX', 'half_guard_bottom', { leads_to: 'Single Leg X' })).toEqual([
      'entry_from_half_guard_/_failed_butterfly',
    ]);
  });
});

describe('Escapes: a leading "Escape" before "from" is the move, not the place', () => {
  it('"Escape from Mount" and "Mount Escape" are asked about', () => {
    const escapes = deckPosition('escapes');
    expect(placeTokens('Escape from Mount', escapes)).toEqual(['escape', 'from', 'mount']);
    expect(compareNames('Escape from Mount', 'Mount Escape', escapes)).toBe('probable');
    expect(compareNames('Escape from Triangle', 'Triangle Escape', escapes)).toBe('probable');
    expect(placeTokens('HQ Knee Slide', deckPosition('headquarters'))).toEqual(['knee', 'slide']);
  });
});

describe('novelNotes: only what is new', () => {
  const underhookReversal = [
    '- Climb to your side with the underhook and a far-side grip (pants)',
    '- Take underhook',
    '- Drive into them',
    '- **If no grip on the far leg:** drop the knee and run to the back',
    '- **Otherwise:** lift the near leg and come up on the open side',
  ].join('\n');
  const dogfight = [
    '- Rise onto the knee from the underhook side',
    '- If no grip on the far leg: drop the knee and run to the back',
    '- Otherwise: lift the near leg and come up on the open side',
  ].join('\n');

  it('Dogfight against Underhook Reversal: only its first line is new (bold folded away)', () => {
    const result = novelNotes(dogfight, underhookReversal);
    expect(result.novel).toBe('- Rise onto the knee from the underhook side');
    expect(result.coveredLines).toHaveLength(2);
  });

  it('nothing new → empty', () => {
    expect(novelNotes(underhookReversal, underhookReversal)).toMatchObject({
      novel: '',
      coveredLines: underhookReversal.split('\n'),
    });
    expect(novelNotes('', underhookReversal).novel).toBe('');
  });

  it('a line is there only whole: a part of a longer line is kept (round 9)', () => {
    const existing = "- Win the crossface, then walk around to your opponent's far side";
    // The words around a part may turn it around ("I'd rather X than Y"): kept, the safe side.
    expect(novelNotes('- Win the crossface', existing).novel).toBe('- Win the crossface');
    expect(novelNotes('- Walk around', existing).novel).toBe('- Walk around');
    expect(
      novelNotes("- win the CROSSFACE, then walk around to your OPPONENT'S far side", existing)
        .novel,
    ).toBe('');
  });

  it('a block with one new child keeps its parent line', () => {
    const existing = '- **If they post:**\n  - take the underhook';
    const added = '- **If they post:**\n  - take the underhook\n  - or go to the back';
    expect(novelNotes(added, existing).novel).toBe(added);
  });

  it('a heading stays with a kept block and leaves with covered ones; blanks collapse', () => {
    const existing = '### Standing Approach\n\n- Square up holding the collar';
    const added = [
      '### Standing Approach',
      '',
      '- Square up holding the collar',
      '',
      '### Kneeling Approach',
      '',
      '- Hold knee and lapel',
    ].join('\n');
    expect(novelNotes(added, existing).novel).toBe(
      '### Kneeling Approach\n\n- Hold knee and lapel',
    );
    const withNewBlock = '### Standing Approach\n\n- Square up holding the collar\n- Sprawl';
    expect(novelNotes(withNewBlock, existing).novel).toBe('### Standing Approach\n\n- Sprawl');
  });

  it('rules and provenance lines are never new content', () => {
    expect(novelNotes('---\n*Added from Inbox*', '').novel).toBe('');
  });

  it('kept text is verbatim, abbreviations and accents folded only for the comparison', () => {
    const existing = '- Enter single leg X with the scoop grip';
    expect(novelNotes('- Enter SLX with the scoop grip', existing).novel).toBe('');
    expect(novelNotes('- Entrée: grip the *far* sleeve', '').novel).toBe(
      '- Entrée: grip the *far* sleeve',
    );
  });
});

describe('novelNotes: a line is there only in its own place (review 2026-10-20)', () => {
  it('a new branch made of lines the card says under other parents is new', () => {
    const tree = [
      '- **If they frame on my neck:**',
      '  - switch my base',
      '- **If they underhook:**',
      '  - crossface',
    ].join('\n');
    const branch = '- **If they underhook:**\n  - switch my base';
    expect(novelNotes(branch, tree)).toMatchObject({ novel: branch, coveredLines: [] });
    // The branch the card already has, under the same parent: nothing new.
    expect(novelNotes('- **If they underhook:**\n  - crossface', tree).novel).toBe('');
  });

  it('a heading over a label, or alone, stays when the card lacks it', () => {
    const existing = '### Standing Approach\n- grip the knee and the hip';
    const variation =
      '### Kneeling Approach\n**If they frame on the neck:**\n- switch to the far side';
    expect(novelNotes(variation, existing).novel).toBe(variation);
    const spaced =
      '### Kneeling Approach\n\n**If they frame on the neck:**\n\n- switch to the far side';
    expect(novelNotes(spaced, existing).novel).toBe(spaced);
    expect(novelNotes('### Kneeling Approach', existing).novel).toBe('### Kneeling Approach');
    expect(novelNotes('### Standing Approach', existing)).toMatchObject({
      novel: '',
      coveredLines: ['### Standing Approach'],
    });
  });

  it('a reworded heading is another place: its known lines are kept and said to be elsewhere (round 4)', () => {
    const existing = [
      '### Standing Entry (Collar and Knee)',
      '- keep the knee on the mat',
      '- center yourself holding the pants',
    ].join('\n');
    const reworded = [
      '### Standing Approach',
      '- keep the knee on the mat',
      '- center yourself holding the pants',
      '- head on their chest',
    ].join('\n');
    // Only exact places match: one more word is often another place in this sport.
    expect(novelNotes(reworded, existing)).toMatchObject({
      novel: reworded,
      coveredLines: [],
      elsewhereLines: ['- keep the knee on the mat', '- center yourself holding the pants'],
    });
    // The same heading again: only the new line.
    const same = reworded.replace('### Standing Approach', '### Standing Entry (Collar and Knee)');
    expect(novelNotes(same, existing).novel).toBe(
      '### Standing Entry (Collar and Knee)\n- head on their chest',
    );
  });

  it('one more word is another place: Reverse DLR is not DLR (round 4)', () => {
    const card = '### Entry from DLR\n- Lift the foot\n- Unbalance on the return';
    const reverse =
      '### Entry from Reverse DLR\n- Lift the foot\n- Unbalance on the return\n- Grip the far sleeve';
    expect(novelNotes(reverse, card).novel).toBe(reverse);
    for (const [had, added] of [
      ['If his elbow is in', 'If his elbow is out'],
      ['If his foot is on my hip', 'If his foot is off my hip'],
      ['If they turn to me', 'If they turn away from me'],
      ['Deep Half Guard', 'Half Guard'],
    ] as const) {
      expect(
        novelNotes(`**${added}:**\n- Pass the leg`, `**${had}:**\n- Pass the leg`).novel,
        `${had} / ${added}`,
      ).not.toBe('');
    }
  });

  it('known lines under a NEW heading or label are kept: it may be a new condition (round 3)', () => {
    // The deck writes conditions as headings ("Against Knee Shield").
    const card = '- Tripod up\n- Drive the knee across';
    const branch = '### Against Knee Shield\n- Tripod up\n- Drive the knee across';
    expect(novelNotes(branch, card).novel).toBe(branch);
    const label = '**If he sprawls and whizzers:**\n- Tripod up';
    expect(novelNotes(label, card).novel).toBe(label);
    // A reworded label is the same condition.
    const labelled = '**If they frame on the neck:**\n- switch to the far side';
    expect(
      novelNotes('**Then if they frame on the neck:**\n- switch to the far side', labelled).novel,
    ).toBe('');
    // An answer the card gives under ANOTHER condition is a new branch.
    const tree = '- **If they frame:**\n  - switch my base';
    expect(novelNotes('- **If they underhook:**\n  - switch my base', tree).novel).toBe(
      '- **If they underhook:**\n  - switch my base',
    );
  });

  it('a negation, who acts or a side is another condition (round 3)', () => {
    const answer = 'Pass the guarded leg by back stepping';
    for (const [had, added] of [
      ['If no knee shield', 'If knee shield'],
      ["If they don't post the hand", 'If they post the hand'],
      ['When the underhook is not deep', 'When the underhook is deep'],
      ['If I sprawl', 'If they sprawl'],
      ['If they grip my left sleeve', 'If they grip my right sleeve'],
      ['If their knee is inside and foot outside', 'If their knee is outside and foot inside'],
    ] as const) {
      const nested = novelNotes(`- **${added}:**\n  - ${answer}`, `- **${had}:**\n  - ${answer}`);
      expect(nested.novel, `${had} / ${added}`).not.toBe('');
      const standalone = novelNotes(`**${added}:**\n- ${answer}`, `**${had}:**\n- ${answer}`);
      expect(standalone.novel, `${had} / ${added} (label)`).not.toBe('');
    }
  });

  it('an "Otherwise" is the otherwise of the condition before it (round 3)', () => {
    const card =
      '- **If they frame on my neck:**\n  - Switch my base\n- **Otherwise:**\n  - Knee slide through';
    const other =
      '- **If they underhook:**\n  - Whizzer and flatten\n- **Otherwise:**\n  - Knee slide through';
    expect(novelNotes(other, card).novel).toBe(other);
    const same =
      '- **If they frame on my neck:**\n  - Switch my base\n- **Otherwise:**\n  - Knee slide through';
    expect(novelNotes(same, card).novel).toBe('');
  });

  it('an Otherwise kept keeps the condition it follows: the tree reads whole (round 4)', () => {
    const card = [
      '### Hip bump sweep',
      '- **If they post the near hand:** kimura grip',
      '- **If they sit back:** guillotine',
      '- **Otherwise:** finish the sweep to mount',
      '',
      '### Against the whizzer',
      '- **If they whizzer hard:** switch sides',
    ].join('\n');
    // Two of the three branches again: the Otherwise follows another condition now.
    const note =
      '- **If they post the near hand:** kimura grip\n- **Otherwise:** finish the sweep to mount';
    expect(novelNotes(note, card).novel).toBe(note);
  });

  it('every Otherwise shape follows its condition: mixed kinds, "If not", "Else" (round 4)', () => {
    for (const [label, card, note] of [
      [
        'item condition, label Otherwise',
        '- **If they sit up:** guillotine\n**Otherwise:**\n- Kimura grip\n- Step over the head',
        '- **If they post:** hip bump sweep\n**Otherwise:**\n- Kimura grip\n- Step over the head',
      ],
      [
        'label condition, item Otherwise',
        '**If they sit up:**\n- Guillotine\n\n- Otherwise: kimura grip',
        '**If they post:**\n- Hip bump sweep\n\n- Otherwise: kimura grip',
      ],
      [
        'heading condition, heading Otherwise',
        '### If they sit up\n- Guillotine\n### Otherwise\n- Kimura grip',
        '### If they post\n- Hip bump sweep\n### Otherwise\n- Kimura grip',
      ],
      [
        'heading condition, label Otherwise',
        '### If they sit up\n- Guillotine\n**Otherwise:**\n- Kimura grip',
        '### If they post\n- Hip bump sweep\n**Otherwise:**\n- Kimura grip',
      ],
      [
        '"If not:"',
        '- **If they sit up:** guillotine\n- **If not:** kimura grip',
        '- **If they post:** hip bump sweep\n- **If not:** kimura grip',
      ],
      [
        '"Else:"',
        '- **If they sit up:** kimura grip\n- **Else:** guillotine',
        '- **If they post:** hip bump sweep\n- **Else:** guillotine',
      ],
    ] as const) {
      expect(novelNotes(note, card).novel, label).toBe(note);
    }
  });

  it('a condition written plain, or with its colon outside the bold, is a place too (round 4)', () => {
    const card = '- Circle until square up\n- Shoot again';
    for (const label of ['If he sprawls:', '**If he sprawls**:']) {
      const note = `${label}\n- Circle until square up`;
      expect(novelNotes(note, card).novel, label).toBe(note);
    }
    // A bullet label with its answers flat after it (not indented).
    const flat = '- **If he sprawls:**\n- Circle until square up';
    expect(novelNotes(flat, card).novel).toBe(flat);
    expect(novelNotes(flat, flat).novel).toBe('');
  });

  it('a label and its answer on one line is the same as the answer under the label (round 4)', () => {
    const inline =
      '- **If they post:** take the back\n- **If they sprawl:** go to the front headlock';
    const nested =
      '- **If they post:**\n  - take the back\n- **If they sprawl:**\n  - go to the front headlock';
    expect(novelNotes(nested, inline).novel).toBe('');
    expect(novelNotes(inline, nested).novel).toBe('');
    // Another answer under the same label is new.
    expect(novelNotes('- **If they post:**\n  - arm drag', inline).novel).toBe(
      '- **If they post:**\n  - arm drag',
    );
  });

  it('no line new in its place is dropped: list, label and Otherwise shapes (round 5)', () => {
    const cases: [string, string, string, string][] = [
      // [label, card, note, a line of the note that must be kept]
      [
        '"* " bullet condition under a new parent',
        '- Underhook the far leg\n  - If he posts:\n    - Hip bump sweep',
        '* Collar grip and break posture\n  * If he posts:\n    * Hip bump sweep',
        '    * Hip bump sweep',
      ],
      [
        'indented plain condition under a new parent',
        '- Underhook the far leg\n  If he posts:\n  - Hip bump sweep',
        '- Collar grip and break posture\n  If he posts:\n  - Hip bump sweep',
        '  - Hip bump sweep',
      ],
      [
        'bold "Otherwise, if …:" after a new condition',
        '- **If he sits back:** guillotine\n- **Otherwise, if he posts:** kimura grip',
        '- **If he stands up:** double leg\n- **Otherwise, if he posts:** kimura grip',
        '- **Otherwise, if he posts:** kimura grip',
      ],
      [
        'plain label "Finish:" over a step the card gives under "Setup:"',
        '**Setup:**\n- Grip the collar and the sleeve',
        'Finish:\n- Grip the collar and the sleeve',
        '- Grip the collar and the sleeve',
      ],
      [
        'a bold title with no colon',
        '**Setup:**\n- Grip the collar and the sleeve',
        '**If he turtles**\n- Grip the collar and the sleeve',
        '- Grip the collar and the sleeve',
      ],
      [
        '"**Otherwise:**" label after an item condition inside another label',
        '**Grips:**\n- Collar and sleeve\n- **If they sit back:** guillotine\n**Otherwise:**\n- Kimura grip',
        '**Grips:**\n- Collar and sleeve\n- **If they post:** hip bump sweep\n**Otherwise:**\n- Kimura grip',
        '- Kimura grip',
      ],
      [
        'an Otherwise heading after a label condition',
        '**If he sits back:**\n- Guillotine\n### Otherwise\n- Kimura grip',
        '**If he stands up:**\n- Double leg\n### Otherwise\n- Kimura grip',
        '- Kimura grip',
      ],
      [
        'a heading that reads like an Otherwise key',
        '### After the sweep fails\n- Kimura grip',
        '- The sweep fails\n- Otherwise: kimura grip',
        '- Otherwise: kimura grip',
      ],
      [
        'a negation before the run',
        '**If he posts:**\n- Never pull guard when he has the underhook',
        '**If he posts:**\n- Pull guard when he has the underhook',
        '- Pull guard when he has the underhook',
      ],
      ['another script', '- Grip the collar', '- Grip the collar\n- 押さえ込み', '- 押さえ込み'],
      [
        'an arrow, not a rule',
        '- Grip the collar',
        '- Grip the collar\n---> then go to mount',
        '---> then go to mount',
      ],
    ];
    for (const [label, card, note, line] of cases) {
      expect(novelNotes(note, card).novel.split('\n'), label).toContain(line);
    }
  });

  it('every Otherwise spelling follows its condition (round 5)', () => {
    for (const line of [
      '- **Otherwise (he stays square):** kimura grip',
      '- **Else if he posts:** kimura grip',
      '- **If not, then:** kimura grip',
      '- Otherwise, if he posts: kimura grip',
      '- If not, kimura grip',
      '- Or else: kimura grip',
      '- **Otherwise**: kimura grip',
      '- *Otherwise:* kimura grip',
    ]) {
      const note = `- **If he stands up:** double leg\n${line}`;
      expect(novelNotes(note, `- **If he sits back:** guillotine\n${line}`).novel, line).toBe(note);
    }
    // A negated condition is a condition, not an Otherwise: the same line twice is there.
    const negated = '- **If he does not post:** kimura grip';
    expect(
      novelNotes(
        `- **If he stands up:** double leg\n${negated}`,
        `- **If he sits back:** guillotine\n${negated}`,
      ).novel,
    ).toBe('- **If he stands up:** double leg');
  });

  it('an else-if chain of any length keeps its head (round 5)', () => {
    const conditions = [
      'he posts',
      'he sits back',
      'he stands',
      'he turtles',
      'he rolls',
      'he grabs',
    ];
    const card = [
      '- **If he lies flat:** mount',
      ...conditions.map((c, i) => `- Else if ${c}: move ${i}`),
    ];
    const note = [...card, '- Else if he grabs the sleeve: move new'].join('\n');
    expect(novelNotes(note, card.join('\n')).novel.split('\n')[0]).toBe(
      '- **If he lies flat:** mount',
    );
  });

  it('"also in another place" is said only of lines that are (round 5)', () => {
    const card = '- Tripod up\n- Drive the knee across';
    // A new detail under a known step: the step is in its place, not elsewhere.
    expect(novelNotes('- Tripod up\n  - Head low', card).elsewhereLines).toEqual([]);
    expect(novelNotes('### Kneeling\n- Tripod up', card).elsewhereLines).toEqual(['- Tripod up']);
  });

  it('a line with no heading or parent is there only when the card says it so (round 9)', () => {
    // Under a heading the card says it in that place only: the note's is kept.
    const existing = '### Standing Approach\n- keep the knee on the mat';
    expect(novelNotes('- keep the knee on the mat', existing).novel).toBe(
      '- keep the knee on the mat',
    );
    expect(novelNotes('- keep the knee on the mat', '- Keep the knee on the mat.').novel).toBe('');
  });

  it('a child after a blank line stays under its parent (a loose list)', () => {
    const existing = '- Put weight forward, pass the arm above to beat the knee shield';
    const added =
      '- Put weight forward, pass the arm above to beat the knee shield\n\n  - keep the elbow tight';
    expect(novelNotes(added, existing).novel).toBe(added);
  });

  it('a grandchild is compared under all of its parents', () => {
    const existing = [
      '- **If they post:**',
      '  - take the underhook',
      '    - drive the head',
      '- **If they sprawl:**',
      '  - go to the back',
    ].join('\n');
    const same = '- **If they post:**\n  - take the underhook\n    - drive the head';
    expect(novelNotes(same, existing).novel).toBe('');
    const moved = '- **If they sprawl:**\n  - take the underhook\n    - drive the head';
    expect(novelNotes(moved, existing).novel).toBe(moved);
  });
});

describe('novelNotes, review 2026-10-20 round 6: every condition stays in a line’s place', () => {
  const keeps = (cases: readonly (readonly [string, string, string, string])[]): void => {
    for (const [label, card, note, line] of cases) {
      expect(novelNotes(note, card).novel.split('\n'), label).toContain(line);
    }
  };

  it('an Otherwise header follows its condition and the line before it, never one alone', () => {
    keeps([
      [
        '### condition + ### Otherwise',
        '### If he posts his hand\n- Kimura grip\n### Otherwise\n- Hip bump sweep',
        '### If he reaches across\n- Kimura grip\n### Otherwise\n- Hip bump sweep',
        '- Hip bump sweep',
      ],
      [
        'bold condition + bold Otherwise',
        '**If he posts his hand:**\n- Kimura grip\n\n**Otherwise:**\n- Hip bump sweep',
        '**If he reaches across:**\n- Kimura grip\n\n**Otherwise:**\n- Hip bump sweep',
        '- Hip bump sweep',
      ],
      [
        'plain condition + plain Otherwise',
        'If he posts his hand:\n- Kimura grip\n\nOtherwise:\n- Hip bump sweep',
        'If he reaches across:\n- Kimura grip\n\nOtherwise:\n- Hip bump sweep',
        '- Hip bump sweep',
      ],
      [
        'two answers under the condition',
        '**If he posts his hand:**\n- Underhook\n- Kimura grip\n**Otherwise:**\n- Hip bump sweep',
        '**If he reaches across:**\n- Underhook\n- Kimura grip\n**Otherwise:**\n- Hip bump sweep',
        '- Hip bump sweep',
      ],
      [
        '#### condition + #### Otherwise under one ###',
        '### Top half\n#### If he frames on the neck\n- Crossface\n#### Otherwise\n- Knee slide',
        '### Top half\n#### If he frames on the hip\n- Crossface\n#### Otherwise\n- Knee slide',
        '- Knee slide',
      ],
    ]);
    // A label Otherwise is never already there (round 10): the same tree
    // again is added again, its condition with it — written as a list, it is not.
    const tree = '**If he posts his hand:**\n- Kimura grip\n\n**Otherwise:**\n- Hip bump sweep';
    expect(novelNotes(tree, tree).novel).toBe(tree);
    const list = '- If he posts his hand: kimura grip\n- Otherwise: hip bump sweep';
    expect(novelNotes(list, list).novel).toBe('');
  });

  it('an indented label holds the answers at its indent; a note indented as a whole reads the same', () => {
    keeps([
      [
        'indented bold condition',
        '- Underhook the far leg\n  **If he posts:**\n  - Hip bump sweep\n  **If he sits back:**\n  - Kimura grip',
        '- Underhook the far leg\n  **If he posts:**\n  - Kimura grip',
        '  - Kimura grip',
      ],
      [
        'indented plain condition',
        '- Underhook the far leg\n  If he posts:\n  - Hip bump sweep\n  If he sits back:\n  - Kimura grip',
        '- Underhook the far leg\n  If he posts:\n  - Kimura grip',
        '  - Kimura grip',
      ],
      [
        'the card’s condition says more',
        '- Underhook the far leg\n  **If he posts his hand hard:**\n  - Kimura grip',
        '- Underhook the far leg\n  **If he posts his hand:**\n  - Kimura grip',
        '  - Kimura grip',
      ],
    ]);
    const card = '**If he posts:**\n- Kimura grip';
    for (const indent of ['  ', '\t']) {
      const note = `${indent}**If he sits back:**\n${indent}- Kimura grip`;
      expect(novelNotes(note, card).novel, JSON.stringify(indent)).toContain('- Kimura grip');
      const heading = `${indent}### If he sits back\n${indent}- Kimura grip`;
      expect(novelNotes(heading, '### If he posts\n- Kimura grip').novel).toContain(
        '- Kimura grip',
      );
    }
    expect(novelNotes(`  ${card.replace('\n', '\n  ')}`, card).novel).toBe('');
  });

  it('a label after a condition label stays under it: steps, titles, notes', () => {
    keeps([
      [
        '"Finish:" right under the condition',
        '**If he posts:**\nFinish:\n- Hip bump sweep',
        '**If he sits back:**\nFinish:\n- Hip bump sweep',
        '- Hip bump sweep',
      ],
      [
        '"Two options:"',
        '**If he posts:**\nTwo options:\n- Hip bump sweep\n- Kimura grip',
        '**If he sits back:**\nTwo options:\n- Hip bump sweep\n- Kimura grip',
        '- Kimura grip',
      ],
      [
        'a bold title',
        '**If he posts:**\n**Key detail**\n- Keep the elbow tight',
        '**If he sits back:**\n**Key detail**\n- Keep the elbow tight',
        '- Keep the elbow tight',
      ],
      [
        '"Then:" under a plain condition',
        'If he posts:\nThen:\n- Hip bump sweep',
        'If he sits back:\nThen:\n- Hip bump sweep',
        '- Hip bump sweep',
      ],
      [
        '"Finish:" after a step',
        '**If he sits back:**\n- Underhook\nFinish:\n- Hip bump sweep',
        '**If he posts:**\n- Underhook\nFinish:\n- Hip bump sweep',
        '- Hip bump sweep',
      ],
      [
        'bold "**Finish:**" after a step',
        '**If he sits back:**\n- Underhook\n**Finish:**\n- Hip bump sweep',
        '**If he posts:**\n- Underhook\n**Finish:**\n- Hip bump sweep',
        '- Hip bump sweep',
      ],
      [
        'a "Note:" between a parent item and its child',
        'Note:\n- Keep the elbow tight',
        '- Against the whizzer\nNote:\n  - Keep the elbow tight',
        '  - Keep the elbow tight',
      ],
    ]);
    // A label with nothing under it yet titles the next one, whatever its kind.
    keeps([
      [
        'a condition right under a condition',
        '**If he turtles:**\n**If he keeps his elbows tight:**\n- Clock choke',
        '**If he sits back:**\n**If he keeps his elbows tight:**\n- Clock choke',
        '- Clock choke',
      ],
      [
        'a step label right under a step label',
        '**Setup:**\n**Grips:**\n- Collar and sleeve',
        '**Finish:**\n**Grips:**\n- Collar and sleeve',
        '- Collar and sleeve',
      ],
    ]);
    // Sections of one kind still follow each other: one condition then the next.
    const sections = '**Setup:**\n- Grip the collar\n**Finish:**\n- Hip bump sweep';
    expect(novelNotes(sections, sections).novel).toBe('');
    // "Finish:" goes on inside the section above it: alone it is another place (kept).
    expect(novelNotes('**Finish:**\n- Hip bump sweep', sections).novel).toBe(
      '**Finish:**\n- Hip bump sweep',
    );
    // A condition after a title inside a condition may be its second option:
    // it stays inside (the safe side), so alone it is another place (kept).
    const conditions =
      '**If he posts:**\nTwo options:\n- Kimura grip\n**If he sits back:**\n- Guillotine';
    expect(novelNotes('**If he sits back:**\n- Guillotine', conditions).novel).toBe(
      '**If he sits back:**\n- Guillotine',
    );
    expect(novelNotes(conditions, conditions).novel).toBe('');
  });

  it('a negation before the run, or above it, is never the same line; one after it changes nothing', () => {
    const place = '**If he posts:**';
    const line = '- Pull guard when he has the underhook';
    for (const cardLine of [
      '- Never pull guard when he has the underhook',
      "- Don't pull guard when he has the underhook",
      "- Shouldn't pull guard when he has the underhook",
      '- Should not pull guard when he has the underhook',
      "- Mustn't pull guard when he has the underhook",
      '- Stop trying to pull guard when he has the underhook',
      "- It's a mistake to pull guard when he has the underhook",
      '- Bad idea: pull guard when he has the underhook',
      '- Ne jamais: pull guard when he has the underhook',
      '- Avoid: pull guard when he has the underhook',
    ]) {
      expect(novelNotes(`${place}\n${line}`, `${place}\n${cardLine}`).novel, cardLine).toContain(
        line,
      );
    }
    for (const [cardLine, noteLine] of [
      [
        "- Don't pull guard when he has the underhook if he is not posting",
        '- Pull guard when he has the underhook if he is not posting',
      ],
      [
        '- Never stand up when he has both sleeves, never sit back',
        '- Stand up when he has both sleeves, never sit back',
      ],
      [
        '- No grips: do not hip escape toward the side he faces with no frame',
        '- Hip escape toward the side he faces with no frame',
      ],
    ] as const) {
      expect(novelNotes(`${place}\n${noteLine}`, `${place}\n${cardLine}`).novel).toContain(
        noteLine,
      );
    }
    // A negation in the card's label above the line, with nothing above the note's.
    for (const card of [
      '- Never: pull guard when he has the underhook',
      '- **Never:** pull guard when he has the underhook',
      "- Don't: pull guard when he has the underhook",
      '**Common mistakes:**\n- Pull guard when he has the underhook',
    ]) {
      expect(novelNotes(line, card).novel, card).toBe(line);
    }
    // After the run too (round 7): "— not recommended" rejects it; a detail
    // that happens to negate ("(no gaps)") costs one repeated line.
    for (const card of [
      '- Grip the wrist and the elbow tight (no gaps)',
      '- Grip the wrist and the elbow tight — not recommended',
      '- Grip the wrist and the elbow tight: no!',
    ]) {
      expect(novelNotes('- Grip the wrist and the elbow tight', card).novel, card).toBe(
        '- Grip the wrist and the elbow tight',
      );
    }
    // A part of a longer line is never the line (round 9), whatever it says.
    expect(
      novelNotes(
        '- Stand up when he sits back, never before',
        '- Stand up when he sits back, never before the grips',
      ).novel,
    ).toBe('- Stand up when he sits back, never before');
  });

  it('only a label or heading negates what it holds: never a parent item, never what an Otherwise follows', () => {
    // A note that starts with an Otherwise follows nothing the reader sees:
    // it is never already there (round 9), even written after itself.
    const card = '- **Pulls the arm out** (to stop the choke): kimura';
    const note = '- Otherwise: hooks in';
    const once = appendNotes(card, novelNotes(note, card).novel);
    expect(once).toBe(`${card}\n\n---\n\n${note}`);
    expect(novelNotes(note, once).novel).toBe(note);
    // After what it follows, it is the same Otherwise.
    const tree = `${card}\n${note}`;
    expect(
      novelNotes(tree, appendNotes('- Grip the wrist', novelNotes(tree, '- Grip the wrist').novel))
        .novel,
    ).toBe('');
    // A step under a parent item is there only under that parent (round 9).
    expect(
      novelNotes(
        '- Frame on the shoulder',
        "- Don't let him take the underhook\n  - Frame on the shoulder",
      ).novel,
    ).toBe('- Frame on the shoulder');
    expect(
      novelNotes(
        "- Don't let him take the underhook\n  - Frame on the shoulder",
        "- Don't let him take the underhook\n  - Frame on the shoulder",
      ).novel,
    ).toBe('');
  });

  it('every Otherwise spelling follows the condition before it', () => {
    for (const line of [
      '- If not → kimura grip',
      '- **If not** → kimura grip',
      '- Otherwise → kimura grip',
      '- **If that doesn’t work:** kimura grip',
      "- **If that doesn't work:** kimura grip",
      "- If it doesn't work: kimura grip",
      '- **When that fails:** kimura grip',
      '- **If unsuccessful:** kimura grip',
      '- **If he defends:** kimura grip',
      '- **If he blocks it:** kimura grip',
      '- **No?** kimura grip',
      '- **Plan B:** kimura grip',
      '- **If not (he squares up):** kimura grip',
      '- **Sinon :** kimura grip',
    ]) {
      const card = `- **If he sits back:** guillotine\n${line}`;
      const note = `- **If he stands up:** double leg\n${line}`;
      expect(novelNotes(note, card).novel.split('\n'), line).toContain(line);
      expect(novelNotes(card, card).novel, line).toBe('');
    }
  });
});

describe('novelNotes, review 2026-10-20 round 7: a line keeps everything above it', () => {
  const keeps = (
    cases: readonly (readonly [string, string, string, readonly string[]])[],
  ): void => {
    for (const [label, card, note, lines] of cases) {
      const kept = novelNotes(note, card).novel.split('\n');
      for (const line of lines) expect(kept, `${label}: ${line}`).toContain(line);
    }
  };

  it('an item and a label above a line read in their order; a closed label closes its items', () => {
    keeps([
      [
        'a condition between a step and its answer',
        '- Underhook the far leg\n**If he posts:**\n  - Kimura grip',
        '- Underhook the far leg\n  - Kimura grip',
        ['  - Kimura grip'],
      ],
      [
        'an Otherwise between a step and its answer',
        '- Underhook the far leg\n**If he posts:**\n  - Kimura grip\n**Otherwise:**\n  - Hip bump sweep',
        '- Underhook the far leg\n  - Hip bump sweep',
        ['  - Hip bump sweep'],
      ],
      [
        'the answer of a closed branch is no parent',
        '**If he posts:**\n- Kimura grip\n**If he sits back:**\n  - Guillotine',
        '- Kimura grip\n  - Guillotine',
        ['  - Guillotine'],
      ],
      [
        'a plain condition between a step and its answer',
        '- Get the underhook\nIf he whizzers:\n  - Dogfight knee tap',
        '- Get the underhook\n  - Dogfight knee tap',
        ['  - Dogfight knee tap'],
      ],
      [
        '"Never:" between a step and its answer',
        '- Get the underhook\n**Never:**\n  - Reach for the far ankle',
        '- Get the underhook\n  - Reach for the far ankle',
        ['  - Reach for the far ankle'],
      ],
    ]);
  });

  it('"#" and "##" are places; one naming the card is its title, left out', () => {
    keeps([
      [
        '## conditions',
        '## If he sits back\n- Kimura grip',
        '## If he posts\n- Kimura grip',
        ['- Kimura grip'],
      ],
      [
        '## vs ###',
        '### If he sits back\n- Kimura grip',
        '## If he posts\n- Kimura grip',
        ['- Kimura grip'],
      ],
      [
        '# conditions',
        '# If he sits back\n- Kimura grip',
        '# If he posts\n- Kimura grip',
        ['- Kimura grip'],
      ],
      [
        '## steps',
        '## Setup\n- Grip the far wrist\n## Finish\n- Hip bump sweep',
        '## Setup\n- Hip bump sweep',
        ['- Hip bump sweep'],
      ],
      [
        '## Otherwise',
        '## If he sits back\n- Kimura grip\n## Otherwise\n- Hip bump sweep',
        '## If he posts\n- Kimura grip\n## Otherwise\n- Hip bump sweep',
        ['- Kimura grip', '- Hip bump sweep'],
      ],
      [
        '"## If he posts:"',
        '## If he sits back:\n- Kimura grip',
        '## If he posts:\n- Kimura grip',
        ['- Kimura grip'],
      ],
    ]);
    const notes = '**If he posts:**\n- Kimura grip\n- Hip bump sweep';
    expect(novelNotes(`## Kimura\n${notes}`, notes, ['Kimura']).novel).toBe('');
    expect(
      novelNotes(`# Side Control Top\n## Kimura\n${notes}`, notes, ['Kimura', 'Side Control Top'])
        .novel,
    ).toBe('');
    // Without its name, a title is a place: the lines under it are kept (never lost).
    expect(novelNotes(`## Kimura\n${notes}`, notes).novel).toContain('- Kimura grip');
  });

  it('"Then:", "Finish:", "Once …:", "When you …:" continue the section above them', () => {
    keeps([
      [
        'a condition without a keyword, then "Finish:"',
        '**He sits back:**\n- Underhook\n**Finish:**\n- Hip bump sweep',
        '**He posts:**\n- Underhook\n**Finish:**\n- Hip bump sweep',
        ['- Hip bump sweep'],
      ],
      [
        'plain labels',
        'Flat:\n- Seatbelt\nFinish:\n- Rear naked choke',
        'Turtle:\n- Seatbelt\nFinish:\n- Rear naked choke',
        ['- Rear naked choke'],
      ],
      [
        '"**Option 1: if he posts**"',
        '**Option 1: if he sits back**\n- Underhook\n**Finish:**\n- Hip bump sweep',
        '**Option 1: if he posts**\n- Underhook\n**Finish:**\n- Hip bump sweep',
        ['- Hip bump sweep'],
      ],
      [
        '"**Then:**"',
        '**Opponent sits back:**\n- Underhook\n**Then:**\n- Hip bump sweep',
        '**Opponent posts:**\n- Underhook\n**Then:**\n- Hip bump sweep',
        ['- Hip bump sweep'],
      ],
      [
        '"**Once the underhook is in:**"',
        '**If he sits back:**\n- Underhook\n**Once the underhook is in:**\n- Hip bump sweep',
        '**If he posts:**\n- Underhook\n**Once the underhook is in:**\n- Hip bump sweep',
        ['- Hip bump sweep'],
      ],
      [
        '"**When you land:**"',
        '**If he sits back:**\n- Hip bump sweep\n**When you land:**\n- Knee on belly',
        '**If he posts:**\n- Hip bump sweep\n**When you land:**\n- Knee on belly',
        ['- Knee on belly'],
      ],
      [
        'flat label items',
        '- **If he sits back:**\n- Underhook\n- **Finish:**\n- Hip bump sweep',
        '- **If he posts:**\n- Underhook\n- **Finish:**\n- Hip bump sweep',
        ['- Hip bump sweep'],
      ],
      [
        'indented labels under a parent',
        '- Underhook the far leg\n  **If he sits back:**\n  - Underhook\n  **Finish:**\n  - Hip bump sweep',
        '- Underhook the far leg\n  **If he posts:**\n  - Underhook\n  **Finish:**\n  - Hip bump sweep',
        ['  - Hip bump sweep'],
      ],
      [
        'a label item condition, then an edge "**Finish:**"',
        '- **If he sits back:**\n- Underhook\n**Finish:**\n- Hip bump sweep',
        '- **If he posts:**\n- Underhook\n**Finish:**\n- Hip bump sweep',
        ['- Hip bump sweep'],
      ],
      [
        'a condition label item titling the next',
        '- **If he sits back hard:**\n- **If he keeps his elbows tight:**\n- Hip bump sweep',
        '- **If he sits back:**\n- **If he keeps his elbows tight:**\n- Hip bump sweep',
        ['- Hip bump sweep'],
      ],
    ]);
    // Siblings of one kind still follow each other.
    const branches = '- **If he posts:**\n- Kimura grip\n- **If he sits back:**\n- Guillotine';
    expect(novelNotes('- **If he sits back:**\n- Guillotine', branches).novel).toBe('');
    const titles = '**Stance:**\n- Staggered\n**Inside control:**\n- Elbows in';
    expect(novelNotes('**Inside control:**\n- Elbows in', titles).novel).toBe('');
  });

  it('a label item that negates holds what it negates; a condition never covers a shorter one', () => {
    const line = '- Pull guard when he has the underhook';
    for (const card of [
      '- **Never:**\n  - Pull guard when he has the underhook',
      '- **Never:**\n- Pull guard when he has the underhook',
      '- **Common mistakes:**\n  - Pull guard when he has the underhook',
      "- Don't:\n  - Pull guard when he has the underhook",
    ]) {
      expect(novelNotes(line, card).novel, card).toBe(line);
    }
    keeps([
      [
        'an indented ### under a parent',
        '- Collar grip first\n  ### Against the whizzer\n  - Guillotine',
        '- Collar grip first\n  - Guillotine',
        ['  - Guillotine'],
      ],
      [
        'an indented ### condition that says more',
        '- Collar grip first\n  ### If he sits back hard\n  - Guillotine',
        '- Collar grip first\n  ### If he sits back\n  - Guillotine',
        ['  ### If he sits back', '  - Guillotine'],
      ],
    ]);
  });

  it('kept text starts at the left edge: a note indented as a whole is appended as the card writes', () => {
    const card = '**If he sits back:**\n- Guillotine';
    for (const indent of ['  ', '\t']) {
      const note = `${indent}**If he sits back:**\n${indent}- Guillotine\n\n${indent}**If he posts:**\n${indent}- Kimura grip`;
      const { novel } = novelNotes(note, card);
      expect(novel, JSON.stringify(indent)).toBe('**If he posts:**\n- Kimura grip');
      // Captured again: nothing new.
      expect(novelNotes(note, appendNotes(card, novel)).novel).toBe('');
    }
    expect(novelNotes('  - a\n    - b\n\t- c', '').novel).toBe('- a\n  - b\n  - c');
  });

  it('what the fuzz found: a label closes only the one right above it; an Otherwise follows the closest', () => {
    keeps([
      [
        'a title never closes past a condition inside the title before it',
        'Two options:\n- Hip bump sweep\nIf he squares up:\n- Kimura grip\nKey detail:\n- Take the back',
        'Two options:\n- Hip bump sweep\nUnless he frames:\n- Kimura grip\nKey detail:\n- Take the back',
        ['- Take the back'],
      ],
      [
        'an Otherwise heading after a heading that goes on inside another',
        '### Against the whizzer\n- Knee slide pass\n### Once he stands hard\n- Underhook\n### Plan B\n- Take the back',
        '### Against the whizzer\n- Knee slide pass\n### Once he stands\n- Underhook\n### Plan B\n- Take the back',
        ['- Take the back'],
      ],
      [
        'an empty heading titles the next, a "### Finish" goes on inside',
        '### If he sits back hard\n### If he keeps his elbows tight\n- Hip bump sweep\n### Finish\n- Mount',
        '### If he sits back\n### If he keeps his elbows tight\n- Hip bump sweep\n### Finish\n- Mount',
        ['- Hip bump sweep', '- Mount'],
      ],
    ]);
  });

  it('what the fuzz found: a note applied twice adds nothing, whatever the card ends with', () => {
    const twice = (card: string, note: string): string =>
      novelNotes(note, appendNotes(card, novelNotes(note, card).novel)).novel;
    // The card ends under "If not" (a heading Otherwise, never already there:
    // applied twice, it comes again with its condition — round 10).
    expect(
      twice(
        '**Setup:**\n## If he squares up\n- Knee slide pass\n## If not\n- Knee slide pass',
        '**Setup:**\n## If he sits back\n- Knee slide pass\n## If not\n- Knee slide pass',
      ),
    ).toContain('## If he sits back\n- Knee slide pass\n## If not\n- Knee slide pass');
    // A parent item with labels after it, appended under the card's last label.
    expect(
      twice(
        '- Collar grip first\n**Knee shield up:**\n  - Kimura grip\n**Squares up:**\n  - Take the back',
        '- Collar grip first\n**Knee shield up:**\n  - Kimura grip\n**He posts:**\n  - Take the back',
      ),
    ).toBe('');
    // A card written in flat label items, a note in edge labels.
    expect(
      twice(
        '- **If he squares up:**\n- Guillotine\n- **If he posts:**\n- Knee slide pass\n- **If he defends:**\n- Take the back',
        '**Against the whizzer**\n- Guillotine\n**If he posts**\n- Knee slide pass\n**If he defends**\n- Take the back',
      ),
      // "If he defends" is a label Otherwise: never already there (round 10).
    ).toContain('**If he defends**\n- Take the back');
  });

  it('a branch on one line is the same branch only whole; never the bare answer', () => {
    const card =
      '- **Run the corner with his arm:** pull, turn, drop the heel, step back, drive forward';
    expect(
      novelNotes('- **Run the corner with his arm:** pull, turn, drop the heel', card).novel,
    ).toBe('- **Run the corner with his arm:** pull, turn, drop the heel');
    expect(
      novelNotes(
        '- **Run the corner with his arm:**\n  - pull, turn, drop the heel, step back, drive forward',
        card,
      ).novel,
    ).toBe('');
    // Under the same section, the bare answer is not the branch (nested or on one line).
    for (const branch of [
      '- **If he posts:** underhook the far leg, then hip bump',
      '- **If he posts:**\n  - underhook the far leg, then hip bump',
    ]) {
      const note = '### Top half\n- Underhook the far leg, then hip bump';
      expect(novelNotes(note, `### Top half\n${branch}`).novel, branch).toBe(note);
    }
  });

  it('a long nested note and a huge one are read quickly, without a crash', () => {
    const chain = Array.from({ length: 4000 }, (_, i) => `${'  '.repeat(i % 40)}- Step ${i}`).join(
      '\n',
    );
    const started = Date.now();
    expect(novelNotes(`${chain}\n- New`, chain).novel).toContain('- New');
    expect(Date.now() - started).toBeLessThan(2000);
    const huge = Array.from({ length: 200_000 }, (_, i) => `- Line ${i}`).join('\n');
    expect(() => novelNotes(huge, '')).not.toThrow();
  });
});

describe('novelNotes, review 2026-10-20 round 8', () => {
  const kept = (note: string, card: string, line: string, titles: string[] = []): void => {
    expect(novelNotes(note, card, titles).novel.split('\n'), `${card} | ${note}`).toContain(line);
  };

  it('a condition-led label that negates what it holds still negates it', () => {
    const line = '- Pull guard when he has the underhook';
    for (const label of [
      'When not to use it',
      'When NOT to pull guard',
      "If he has the underhook, don't",
      'If he has the underhook, never',
      'Against wrestlers, avoid',
      'Vs a good wrestler — never',
      "When he's posting, don't",
      'Unless you have grips, never',
    ]) {
      kept(line, `**${label}:**\n${line}`, line);
      kept(line, `### ${label}\n${line}`, line);
      kept(line, `- **${label}:** pull guard when he has the underhook`, line);
      kept(line, `- **${label}:**\n  ${line}`, line);
    }
    // Under any label the card says it in that place only (round 9): kept.
    expect(novelNotes(line, "**If he doesn't post:**\n" + line).novel).toBe(line);
    expect(
      novelNotes(
        '- Grip the sleeve and the collar',
        '### Gi vs No-Gi\n- Grip the sleeve and the collar',
      ).novel,
    ).toBe('- Grip the sleeve and the collar');
    // The same label over the same line is the same place.
    expect(
      novelNotes(`**If he doesn't post:**\n${line}`, "**If he doesn't post:**\n" + line).novel,
    ).toBe('');
  });

  it('an Otherwise heading follows every header it closes', () => {
    const tree = (condition: string, step: string, hashes = '###'): string =>
      `${hashes} ${condition}\n- Kimura grip\n${hashes} ${step}\n- Hip bump sweep\n${hashes} Otherwise\n- Guillotine`;
    for (const step of ['Then', 'Finish', 'Once he stands', 'When you land']) {
      kept(tree('If he posts', step), tree('If he sits back', step), '- Guillotine');
    }
    kept(tree('If he posts', 'Then', '##'), tree('If he sits back', 'Then', '##'), '- Guillotine');
    kept(
      '### Against the whizzer\n- Knee slide pass\n### Once he stands\n- Underhook\n### Plan B\n- Take the back',
      '### Vs the knee shield\n- Knee slide pass\n### Once he stands\n- Underhook\n### Plan B\n- Take the back',
      '- Take the back',
    );
    kept(
      '### If he posts\n### If he keeps his elbows tight\n- Hip bump sweep\n### Otherwise\n- Guillotine',
      '### If he sits back\n### If he keeps his elbows tight\n- Hip bump sweep\n### Otherwise\n- Guillotine',
      '- Guillotine',
    );
  });

  it('"unless", "except", "instead" turn a run around; so does any negation after it', () => {
    kept(
      '- He posts both hands, go for the kimura grip',
      '- Unless he posts both hands, go for the kimura grip',
      '- He posts both hands, go for the kimura grip',
    );
    kept(
      '- When he has the underhook, pull guard',
      '- Except when he has the underhook, pull guard',
      '- When he has the underhook, pull guard',
    );
    kept(
      '- Pull guard when he is not gripping',
      '- Pull guard when he is not gripping — not recommended',
      '- Pull guard when he is not gripping',
    );
    kept(
      '- Sit up when he has no grips',
      '- Sit up when he has no grips — no, he passes',
      '- Sit up when he has no grips',
    );
    kept(
      "- Don't wait, shoot when he stands up",
      "- Don't wait, shoot when he stands up — don't",
      "- Don't wait, shoot when he stands up",
    );
    kept(
      '- He posts both hands, go for the kimura grip',
      '- Rather than waiting until he posts both hands, go for the kimura grip',
      '- He posts both hands, go for the kimura grip',
    );
    // A part of a longer line is never the line (round 9): kept, whatever the rest says.
    kept(
      '- Center yourself holding the pants',
      '- Center yourself holding the pants (rather high)',
      '- Center yourself holding the pants',
    );
  });

  it('a title closes the sections above it, as a heading of its rank would', () => {
    const titles = ['Knee Slide'];
    kept(
      '**If he posts:**\n- Hip bump sweep',
      '**If he posts:**\n- Kimura grip\n\n## Knee Slide\n- Hip bump sweep',
      '- Hip bump sweep',
      titles,
    );
    kept(
      '### Standing\n- Drive the knee across',
      '### Standing\n- Step to the side\n\n## Knee Slide\n- Drive the knee across',
      '- Drive the knee across',
      titles,
    );
    kept(
      '- **If he posts:** kimura grip\n  - Two on one grip first',
      '- **If he posts:** kimura grip\n## Knee Slide\n  - Two on one grip first',
      '  - Two on one grip first',
      titles,
    );
    // A title never sets the note's left edge: the body is kept from its own.
    expect(
      novelNotes(
        '## Knee Slide\n  **If he posts:**\n  - Kimura grip',
        '**If he sits back:**\n- Guillotine',
        titles,
      ).novel,
    ).toBe('**If he posts:**\n- Kimura grip');
  });

  it('an Otherwise label item follows its condition and the answer under it, like a header', () => {
    for (const indent of ['  ', '']) {
      kept(
        `- **If he posts:**\n${indent}- Guillotine\n- **Otherwise:**\n${indent}- Hip bump sweep`,
        `- **If he posts:**\n${indent}- Kimura grip\n- **Otherwise:**\n${indent}- Hip bump sweep`,
        `${indent}- Hip bump sweep`,
      );
    }
  });

  it('a numbered or lettered condition is a condition', () => {
    const lab = (text: string): string => `**${text}:**`;
    for (const [first, second] of [
      ['1. ', '2. '],
      ['a) ', 'b) '],
      ['• ', '• '],
      ['Option 1 – ', 'Option 2 – '],
    ] as const) {
      kept(
        `${lab(`${first}If he posts`)}\n- Underhook\n${lab('Key detail')}\n- Hip bump sweep`,
        `${lab(`${first}If he sits back`)}\n- Underhook\n${lab('Key detail')}\n- Hip bump sweep`,
        '- Hip bump sweep',
      );
      kept(
        `${lab(`${first}If he posts`)}\n- Kimura grip\n${lab(`${second}Otherwise`)}\n- Hip bump sweep`,
        `${lab(`${first}If he sits back`)}\n- Guillotine\n${lab(`${second}Otherwise`)}\n- Hip bump sweep`,
        '- Hip bump sweep',
      );
    }
  });
});

describe('novelNotes, review 2026-10-20 round 9: a line is there only in the same place', () => {
  const keeps = (cases: readonly (readonly [string, string, string, string?])[]): void => {
    for (const [card, note, line, title] of cases) {
      const novel = novelNotes(note, card, title === undefined ? [] : [title]).novel;
      expect(novel.split('\n'), `${card} | ${note}`).toContain(line);
    }
  };
  const line = '- Pull guard when he has the underhook';

  it('an Otherwise is the same only after the same tree (never a part of a longer chain)', () => {
    const card =
      '### If he posts\n- Kimura grip\n#### If he keeps his elbows tight\n- Hip bump sweep\n### Otherwise\n- Guillotine';
    const labels =
      '**If he posts:**\n- Kimura grip\n- **If he keeps his elbows tight:**\n  - Hip bump sweep\n**Otherwise:**\n- Guillotine';
    keeps([
      [
        card,
        '### If he keeps his elbows tight\n- Hip bump sweep\n### Otherwise\n- Guillotine',
        '- Guillotine',
      ],
      [
        card,
        '**If he keeps his elbows tight:**\n- Hip bump sweep\n**Otherwise:**\n- Guillotine',
        '- Guillotine',
      ],
      [
        '## If he posts\n- Kimura grip\n### If he keeps his elbows tight\n- Hip bump sweep\n## Otherwise\n- Guillotine',
        '### If he keeps his elbows tight\n- Hip bump sweep\n### Otherwise\n- Guillotine',
        '- Guillotine',
      ],
      [
        '### If he stands\n- Collar drag\n#### If he squares up and frames\n- Knee slide pass\n### If not\n- Take the back',
        '**If he squares up and frames:**\n- Knee slide pass\n**If not:**\n- Take the back',
        '- Take the back',
      ],
      [
        labels,
        '- **If he keeps his elbows tight:**\n  - Hip bump sweep\n**Otherwise:**\n- Guillotine',
        '- Guillotine',
      ],
      [
        labels,
        '**If he keeps his elbows tight:**\n- Hip bump sweep\n**Otherwise:**\n- Guillotine',
        '- Guillotine',
      ],
      [
        '### If he squares up and frames\n- Pull guard when he has the underhook\n### Otherwise\n- Guillotine',
        '## Knee Slide\n- Pull guard when he has the underhook\n### Otherwise\n- Guillotine',
        '- Guillotine',
        'Knee Slide',
      ],
      [
        '### If he posts\n- Kimura grip\n### Otherwise\n- Guillotine',
        '### Otherwise\n- Guillotine',
        '- Guillotine',
      ],
    ]);
    // A heading Otherwise is never already there (round 10).
    expect(novelNotes(card, card).novel).toContain('### Otherwise\n- Guillotine');
  });

  it('a line inside a longer one is never it: "No-Gi" over "Gi", comparatives, a verdict after it', () => {
    keeps([
      [
        '- **No-Gi:** pull guard when he has the underhook',
        '- **Gi:** pull guard when he has the underhook',
        '- **Gi:** pull guard when he has the underhook',
      ],
      [
        '- No-Gi: grab the wrist and the elbow to pass',
        '- Gi: grab the wrist and the elbow to pass',
        '- Gi: grab the wrist and the elbow to pass',
      ],
      [
        '- No gi grips work better when he sits up',
        '- Gi grips work better when he sits up',
        '- Gi grips work better when he sits up',
      ],
      [
        '- Collar tie works in no gi when he stands up',
        '- Collar tie works in gi when he stands up',
        '- Collar tie works in gi when he stands up',
      ],
      [
        "- I'd rather pull guard than stand up with a wrestler",
        '- Stand up with a wrestler',
        '- Stand up with a wrestler',
      ],
      [
        '- Better to pull guard than stand up with a wrestler',
        '- Stand up with a wrestler',
        '- Stand up with a wrestler',
      ],
      [
        '- Prefer the kimura grip over the hip bump sweep here',
        '- The hip bump sweep here',
        '- The hip bump sweep here',
      ],
      ['- Too late to pull guard when he has the underhook', line, line],
      ['- Pull guard when he has the underhook — terrible idea', line, line],
      ['- Pull guard when he has the underhook = you get passed', line, line],
    ]);
    // Lines shaped like a "Back Escape System" card: its "No-Gi:" branch never covers a "Gi:" note.
    const card = [
      '### Gi vs No-Gi',
      '- **Gi:** turn toward the underhook side (the collar grip pins the head, so slide away from it)',
      '- **No-Gi:** turn toward the choking side (no collar to hold you, so clear the elbow first)',
    ].join('\n');
    for (const note of [
      '- **Gi:** turn toward the choking side',
      '### Gi vs No-Gi\n- **Gi:** turn toward the choking side',
      '- Gi: turn toward the choking side (no collar to hold you, so clear the elbow first)',
    ]) {
      expect(novelNotes(note, card, ['Back Escape System']).novel, note).toContain(
        'turn toward the choking side',
      );
    }
  });

  it('under a label that says what not to do, the card says it there only', () => {
    const labels = [
      "When you shouldn't pull guard",
      "If he has the underhook, you don't",
      'Against wrestlers, I never',
      'Against a good wrestler, we never',
      "Vs a wrestler, you don't want to",
      'Otherwise, never',
      "If not, don't",
      'Else avoid',
      "If that fails, don't",
    ];
    for (const label of labels) {
      keeps([
        [`**${label}:**\n${line}`, line, line],
        [`### ${label}\n${line}`, line, line],
        [`- **${label}:** pull guard when he has the underhook`, line, line],
        [`- **${label}:**\n  ${line}`, line, line],
        [`**If he posts:**\n- Kimura grip\n**${label}:**\n${line}`, line, line],
      ]);
    }
    keeps([
      [
        '### Against wrestlers, I never\n**Standing:**\n- Pull guard when he has the underhook',
        '**Standing:**\n- Pull guard when he has the underhook',
        line,
      ],
      [
        `**If he posts:**\n- Kimura grip\n**Otherwise, never:**\n${line}`,
        `**If he posts:**\n${line}`,
        line,
      ],
    ]);
  });

  it('an Otherwise that follows nothing the reader sees is never already there', () => {
    // "He posts:" has no keyword: a title, closed by "Setup:". The Otherwise
    // after them closes nothing and follows no step of its own.
    const card =
      '- Collar grip first\nSquares up and frames:\n  - Take the back\nSetup:\n  - Take the back\n\nOtherwise:\n  - Hip bump sweep';
    const note =
      '- Collar grip first\n**He posts:**\n  - Take the back\n**Setup:**\n  - Take the back\n**Otherwise:**\n  - Hip bump sweep';
    expect(novelNotes(note, card).novel).toContain('**Otherwise:**\n  - Hip bump sweep');
    expect(novelNotes('### Otherwise\n- Guillotine', '### Otherwise\n- Guillotine').novel).toBe(
      '### Otherwise\n- Guillotine',
    );
  });

  it('a symbol, an emoji or a word of another script is part of the line', () => {
    for (const [card, note] of [
      ['- Hips > shoulders', '- Hips < shoulders'],
      ['- Underhook = win', '- Underhook ≠ win'],
      ['- Grip +1 finger', '- Grip -1 finger'],
      ['- Pull guard', '- Pull guard?'],
      ['- ~~Pull guard when he has the underhook~~', '- Pull guard when he has the underhook'],
      ['- Pull guard 👎', '- Pull guard 👍'],
      ["- Don't pull guard", "- Don't! Pull guard"],
      ['- Kimura 腕緘', '- Kimura'],
      ['- 50% weight on the hip', '- 50 weight on the hip'],
      // Marks of other scripts are part of their words (a Thai tone mark, a Devanagari vowel).
      ['- ไม่ดึงการ์ด', '- ไม้ดึงการ์ด'],
      ['- पकड़ो', '- पकड़'],
      // A line struck through with combining overlays is not the line.
      ['- Pull guard', '- P\u0336u\u0336l\u0336l\u0336 g\u0336u\u0336a\u0336r\u0336d\u0336'],
    ] as const) {
      expect(novelNotes(note, card).novel, `${card} | ${note}`).toBe(note);
    }
    // Punctuation that separates words, case and accents still fold; so does
    // the invisible selector a keyboard adds after an emoji.
    expect(novelNotes('- Pull guard, then sweep.', '- pull guard then sweep').novel).toBe('');
    expect(novelNotes('- \u26a0\ufe0f Never pull guard', '- \u26a0 Never pull guard').novel).toBe(
      '',
    );
    expect(novelNotes('- \u845b\u{e0100} grip', '- \u845b grip').novel).toBe('');
    expect(novelNotes('- Côté gauche: frame', '- cote gauche frame').novel).toBe('');
    expect(novelNotes('- Face → down', '- Face -> down').novel).toBe('');
  });

  it('the deck’s synonyms are names, not line words: swapped, a line says another thing', () => {
    expect(novelNotes('- Knee cut, not knee slide', '- Knee slide, not knee cut').novel).toBe(
      '- Knee cut, not knee slide',
    );
    expect(novelNotes('- Knee cut to the far side', '- Knee slide to the far side').novel).toBe(
      '- Knee cut to the far side',
    );
  });

  it('a plural is another line: "the hand" is not "the hands"', () => {
    keeps([
      ['- Post the hand on the hip', '- Post the hands on the hip', '- Post the hands on the hip'],
    ]);
    expect(novelNotes('- Post the hand on the hip', '- post the HAND on the hip.').novel).toBe('');
    // Abbreviations and one-word spellings still read as one.
    expect(
      novelNotes('- SLX entry from half guard', '- Single leg X entry from half guard').novel,
    ).toBe('');
    expect(novelNotes('- Technical standup', '- technical stand-up').novel).toBe('');
  });

  it('what a merge adds keeps its own place: written twice, it is added once', () => {
    const cards = [
      '**If he posts:**\n- Kimura grip',
      '### Finish\n- Squeeze the elbows',
      '- **If he sits back:**\n- Guillotine',
      '- Pull guard',
      '',
    ];
    const notes = [
      '- Grip the pants',
      '- Pull guard\n- Otherwise: hooks in',
      '- If he stands: collar drag\n- Otherwise: single leg',
      '**If he stands:**\n- Collar drag\n**When he sits:**\n- Single leg',
      '- Underhook first\n  - then the far hip',
    ];
    for (const card of cards) {
      for (const note of notes) {
        const once = appendNotes(card, novelNotes(note, card).novel);
        expect(novelNotes(note, once).novel, `${card} | ${note}`).toBe('');
        // The added lines read in the card where they read in the note.
        const twice = appendNotes(once, novelNotes(note, once).novel);
        expect(twice).toBe(once);
      }
    }
    // A card that ends inside a section gets a rule first; the notes render it as nothing.
    expect(appendNotes('### Finish\n- Squeeze the elbows', '- Grip the pants')).toBe(
      '### Finish\n- Squeeze the elbows\n\n---\n\n- Grip the pants',
    );
    expect(appendNotes('- Squeeze the elbows', '- Grip the pants')).toBe(
      '- Squeeze the elbows\n\n- Grip the pants',
    );
  });
});

describe('novelNotes, review 2026-10-21 round 10', () => {
  const keeps = (cases: readonly (readonly [string, string, string, string?])[]): void => {
    for (const [card, note, line, title] of cases) {
      const novel = novelNotes(note, card, title === undefined ? [] : [title]).novel;
      expect(novel.split('\n'), `${card} | ${note}`).toContain(line);
    }
  };

  it('an Otherwise written as a label or heading is never already there', () => {
    keeps([
      // He does not post / he posts and the grip fails.
      [
        '### If he posts\n- Kimura grip\n### Otherwise\n- Guillotine',
        '### If he posts\n- Kimura grip\n#### Otherwise\n- Guillotine',
        '- Guillotine',
      ],
      [
        '### If he posts\n- Kimura grip\n#### Otherwise\n- Guillotine',
        '### If he posts\n- Kimura grip\n### Otherwise\n- Guillotine',
        '- Guillotine',
      ],
      [
        '### If he posts\n- Kimura grip\n**Otherwise:**\n- Guillotine',
        '**If he posts:**\n- Kimura grip\n**Otherwise:**\n- Guillotine',
        '- Guillotine',
      ],
      // Neither posts nor sits back / does not sit back.
      [
        '**If he posts:**\n- Kimura grip\n**If he sits back:**\n- Armbar\n**Otherwise:**\n- Hip bump sweep',
        '**If he sits back:**\n- Armbar\n**Otherwise:**\n- Hip bump sweep',
        '- Hip bump sweep',
      ],
      [
        '### If he posts\n- Kimura grip\n### Otherwise\n- Guillotine',
        '### If he posts\n- Kimura grip\n### Otherwise\n- Guillotine',
        '- Guillotine',
      ],
    ]);
  });

  it('a short condition that answers the one before it is an Otherwise', () => {
    for (const label of [
      "If he doesn't",
      'If he does not',
      "When he doesn't",
      "If he can't",
      'If it does not work',
      'If not successful',
      'If he defends it',
      'If no',
      'If yes',
      'If he blocks it with his elbow',
      'When that happens',
    ]) {
      keeps([
        [
          `**If he posts:**\n- Kimura grip\n**${label}:**\n- Guillotine`,
          `**If he sits back:**\n- Armbar\n**${label}:**\n- Guillotine`,
          '- Guillotine',
        ],
        [
          `- **If he posts:** kimura grip\n- **${label}:** guillotine`,
          `- **If he sits back:** armbar\n- **${label}:** guillotine`,
          `- **${label}:** guillotine`,
        ],
      ]);
    }
  });

  it('a list Otherwise follows every step before it in its list, or the step it answers', () => {
    keeps([
      [
        '- If he posts: kimura grip\n- If he sits back: armbar\n- Otherwise: hip bump sweep',
        '- If he sits back: armbar\n- Otherwise: hip bump sweep',
        '- Otherwise: hip bump sweep',
      ],
    ]);
    // After the same steps, it is the same Otherwise; as a first child it answers its parent.
    const tree = '- If he posts: kimura grip\n- Otherwise: hip bump sweep';
    expect(novelNotes(tree, tree).novel).toBe('');
    const nested = '- Kimura grip\n  - If that fails: guillotine';
    expect(novelNotes(nested, nested).novel).toBe('');
    const once = appendNotes('- Grip the wrist', novelNotes(nested, '- Grip the wrist').novel);
    expect(novelNotes(nested, once).novel).toBe('');
    // A step that reads ">" or "?" is a step like any other.
    keeps([
      [
        '- Hips\n  - Shoulders\n- Otherwise: base',
        '- Hips > shoulders\n- Otherwise: base',
        '- Otherwise: base',
      ],
    ]);
    expect(novelNotes('- ?\n- Otherwise: base', '- ?\n- Otherwise: base').novel).toBe('');
  });

  it('a card’s label or heading never covers a note’s plain step', () => {
    const step = '- Pull guard when he has the underhook';
    for (const card of [
      '**Pull guard when he has the underhook:**\n- No!',
      'Pull guard when he has the underhook:\n- No!',
      '### Pull guard when he has the underhook\n- No!',
      '- **Pull guard when he has the underhook:**\n  - No!',
      '- Pull guard when he has the underhook:\n- No!',
    ]) {
      expect(novelNotes(step, card).novel, card).toBe(step);
    }
    // A label still covers the same label.
    expect(
      novelNotes(
        '**Pull guard when he has the underhook:**\n- No!',
        '**Pull guard when he has the underhook:**\n- No!',
      ).novel,
    ).toBe('');
  });

  it('a line is a label only when it is one whole; any other line is a step (decided, round 11)', () => {
    // "If he sits back:" / "**If he sits back**" / "### If he sits back" hold the list.
    for (const head of ['If he sits back:', '**If he sits back**', '### If he sits back']) {
      expect(novelNotes('- Guillotine', `${head}\n- Guillotine`).novel, head).toBe('- Guillotine');
    }
    // A plain line, a question or a label with words after it is a step: the
    // list after it reads where it is (the decided reading; the same text
    // again adds nothing).
    for (const head of ['If he sits back', 'Does he sit back?', '**If he sits back:** usually']) {
      expect(novelNotes(`${head}\n- Guillotine`, `${head}\n- Guillotine`).novel, head).toBe('');
    }
  });

  it('a title in the middle of a note stays in what is added: its lines keep their place', () => {
    const note =
      '### Setup\n- Underhook first\n\n### Knee Slide\n- Knee across the thigh\n- Crossface\n\n### Finish\n- Pass to side control';
    const novel = novelNotes(note, '', ['Knee Slide']).novel;
    expect(novel).toContain('### Knee Slide\n- Knee across the thigh');
    const card = appendNotes('', novel);
    expect(novelNotes(note, card, ['Knee Slide']).novel).toBe('');
    // A title the note starts with is still left out.
    expect(novelNotes('## Knee Slide\n- Crossface', '', ['Knee Slide']).novel).toBe('- Crossface');
  });

  it('what is added keeps its own indents: siblings stay siblings', () => {
    const card = '- Grip the collar';
    const note = '## Knee Slide\n  - Kimura grip\n  - Elbow tight\n- Grip the collar';
    const novel = novelNotes(note, card, ['Knee Slide']).novel;
    expect(novel).toBe('- Kimura grip\n- Elbow tight');
    const once = appendNotes(card, novel);
    expect(novelNotes(note, once, ['Knee Slide']).novel).toBe('');
    // Added text indented as a whole is added from its own edge.
    expect(appendNotes('- a', '  - b\n  - c')).toBe('- a\n\n- b\n- c');
    // A card indented as a whole keeps its own reading: what is added takes its indent.
    expect(appendNotes('  **If he posts:**\n  - Kimura', '- Sprawl')).toBe(
      '  **If he posts:**\n  - Kimura\n\n  ---\n\n  - Sprawl',
    );
  });

  it('the card’s own title line is not a step', () => {
    expect(novelNotes('- Kimura', '## Kimura\n- Figure four', ['Kimura']).novel).toBe('- Kimura');
  });
});

describe('novelNotes, review 2026-10-21 round 11', () => {
  const keeps = (cases: readonly (readonly [string, string, string])[]): void => {
    for (const [card, note, line] of cases) {
      expect(novelNotes(note, card).novel.split('\n'), `${card} | ${note}`).toContain(line);
    }
  };

  it('a list Otherwise after a nested condition is not one after two sibling conditions', () => {
    keeps([
      [
        '- If he posts: kimura grip\n- If he sits back: armbar\n- Otherwise: guillotine',
        '- If he posts: kimura grip\n  - If he sits back: armbar\n- Otherwise: guillotine',
        '- Otherwise: guillotine',
      ],
      [
        '- If he posts: kimura grip\n  - If he sits back: armbar\n- Otherwise: guillotine',
        '- If he posts: kimura grip\n- If he sits back: armbar\n- Otherwise: guillotine',
        '- Otherwise: guillotine',
      ],
      // A first child is not the answer of a sibling that repeats its parent's words.
      [
        '- Kimura grip\n- Kimura grip\n- Otherwise: guillotine',
        '- Kimura grip\n  - Otherwise: guillotine',
        '  - Otherwise: guillotine',
      ],
    ]);
  });

  it('a chain of Otherwises is read quickly and never throws', () => {
    const ladder = [
      '**If he posts:**',
      ...Array.from({ length: 60 }, (_, i) => `- Otherwise: answer ${i}`),
    ].join('\n');
    const started = Date.now();
    expect(() => novelNotes(ladder, ladder)).not.toThrow();
    const yesNo = Array.from({ length: 40 }, (_, i) =>
      i % 2 === 0 ? `- If yes: step ${i}` : `- If no: step ${i}`,
    ).join('\n');
    expect(() => novelNotes(yesNo, appendNotes(yesNo, '- Another step'))).not.toThrow();
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it('a bulleted label holds the plain line and the list after it', () => {
    const card = '- **If he posts:**\nKimura grip\n- Elbow tight\n- Figure four';
    expect(novelNotes('Kimura grip\n- Elbow tight\n- Figure four', card).novel).toBe(
      'Kimura grip\n- Elbow tight\n- Figure four',
    );
    expect(novelNotes(card, card).novel).toBe('');
    // A bulleted label with nothing under it titles the label line after it.
    for (const label of ['**Kimura grip**', 'Kimura grip:']) {
      const titled = `- **If he posts:**\n${label}\n- Elbow tight`;
      expect(novelNotes(`${label}\n- Elbow tight`, titled).novel, label).toBe(
        `${label}\n- Elbow tight`,
      );
      expect(novelNotes(titled, titled).novel, label).toBe('');
    }
  });

  it('a label item kept keeps its first answer, so it reads as written (two captures)', () => {
    const card0 = '- **If he posts:**\n- Kimura grip';
    const note1 = '- **If he posts:**\n- Kimura grip\n**Finish:**\n- Hips low';
    const card1 = appendNotes(card0, novelNotes(note1, card0).novel);
    expect(novelNotes(note1, card1).novel).toBe('');
    // "Hips low" is under "If he posts" in the card too: a general capture keeps it.
    expect(novelNotes('**Finish:**\n- Hips low', card1).novel).toBe('**Finish:**\n- Hips low');
  });

  it('more ways of saying Otherwise', () => {
    for (const label of [
      'If all else fails',
      'If nothing works',
      'If none of those work',
      'If both fail',
      'If no luck',
      'If he still doesn’t',
      'If not possible',
      'If unable',
      'Unless he does',
      'If he does the opposite',
      'If the above fails',
      'If those fail',
      'If the first fails',
      'Failing which',
      'In that case',
      'Plan C',
      'Last resort',
      'If he escapes',
      'If you miss',
    ]) {
      keeps([
        [
          `**If he posts:**\n- Kimura grip\n**${label}:**\n- Guillotine`,
          `**If he sits back:**\n- Armbar\n**${label}:**\n- Guillotine`,
          '- Guillotine',
        ],
        [
          `- If he posts: kimura grip\n- ${label}: guillotine`,
          `- If he sits back: armbar\n- ${label}: guillotine`,
          `- ${label}: guillotine`,
        ],
      ]);
    }
  });

  it('a line of punctuation alone is a line; a minus before a number is a sign', () => {
    expect(novelNotes('- (-)', '').novel).toBe('- (-)');
    expect(novelNotes('- …', '- Grip').novel).toBe('- …');
    expect(novelNotes('- Lean -10%', '- Lean 10%').novel).toBe('- Lean -10%');
  });
});

describe('novelNotes, review 2026-10-21 round 12', () => {
  /** Every one of `lines` (trimmed) is in what the note adds to the card. */
  const keepsAll = (card: string, note: string, lines: readonly string[]): void => {
    const added = novelNotes(note, card)
      .novel.split('\n')
      .map((line) => line.trim());
    for (const line of lines) expect(added, `${card} | ${note}`).toContain(line);
  };

  it('what sits under an Otherwise after another is never already there, across a label too', () => {
    const lines = (...rows: string[]): string => rows.join('\n');
    // A yes/no ladder with a "Finish:" label at the edge: the card's copy is another ladder's.
    keepsAll(
      lines(
        '- If he posts: kimura',
        '- If not: guillotine',
        '- If not: armbar',
        'Finish:',
        '  - Squeeze the knees',
      ),
      lines(
        '- If he sits back: triangle',
        '- If not: omoplata',
        '- If not: armbar',
        'Finish:',
        '  - Squeeze the knees',
      ),
      ['- If not: armbar', 'Finish:', '- Squeeze the knees'],
    );
    keepsAll(
      lines(
        '- If he posts: kimura',
        '- Otherwise: guillotine',
        '- Otherwise: take the back',
        '**Then:**',
        '  - Seatbelt first',
      ),
      lines(
        '- If he turtles: clock choke',
        '- Otherwise: crucifix',
        '- Otherwise: take the back',
        '**Then:**',
        '  - Seatbelt first',
      ),
      ['- Otherwise: take the back', '**Then:**', '- Seatbelt first'],
    );
    // Bulleted rungs: a label item under the chained one, and its two answers.
    keepsAll(
      lines(
        '- **If he posts:**',
        '- Kimura',
        '- **If not:**',
        '- Guillotine',
        '- **If not:**',
        '- **Take the back:**',
        '- Seatbelt',
        '- Hooks in',
      ),
      lines(
        '- **If he turtles:**',
        '- Clock choke',
        '- **If not:**',
        '- Crucifix',
        '- **If not:**',
        '- **Take the back:**',
        '- Seatbelt',
        '- Hooks in',
      ),
      ['- **Take the back:**', '- Seatbelt', '- Hooks in'],
    );
    keepsAll(
      lines('- If A: x', '- Otherwise: y', '- **Otherwise:**', '- **If he posts:**', '- Kimura'),
      lines(
        '- If he sits back: triangle',
        '- Otherwise: omoplata',
        '- **Otherwise:**',
        '- **If he posts:**',
        '- Kimura',
      ),
      ['- **Otherwise:**', '- **If he posts:**', '- Kimura'],
    );
    // An Otherwise as the first answer of another, its line across a label.
    keepsAll(
      lines(
        '- If he posts: kimura',
        '- Otherwise: guillotine',
        '  - Otherwise: arm in',
        '**Then:**',
        '    - Squeeze',
      ),
      lines(
        '- If he turtles: clock choke',
        '- Otherwise: guillotine',
        '  - Otherwise: arm in',
        '**Then:**',
        '    - Squeeze',
      ),
      ['- Otherwise: arm in', '**Then:**', '- Squeeze'],
    );
    // After a condition whose last answer is an Otherwise; after nothing the reader can see.
    keepsAll(
      lines('- If not: take the back', '**Then:**', '  - Seatbelt first'),
      lines(
        '- If he sits back: armbar',
        '  - Otherwise: guillotine',
        '- If not: take the back',
        '**Then:**',
        '  - Seatbelt first',
      ),
      ['- If not: take the back', '**Then:**', '- Seatbelt first'],
    );
    keepsAll(
      lines('- If he posts: kimura', '---', '- If not: armbar', '**Then:**', '  - Squeeze'),
      lines('- If he sits back: triangle', '---', '- If not: armbar', '**Then:**', '  - Squeeze'),
      ['- If not: armbar', '**Then:**', '- Squeeze'],
    );
  });

  it('what a note adds reads as the note does, so the same note adds nothing again', () => {
    for (const [card, note] of [
      // A label item whose answer is left out would title the label after it.
      [
        '- **Grips:**\n  - Sleeve and collar',
        '- **Grips:**\n  - Sleeve and collar\n**When he turtles:**\n  - Seatbelt\n- Clock choke',
      ],
      [
        '- **If he posts:**\n  - Kimura grip',
        '- **If he posts:**\n  - Kimura grip\n**Finish:**\n  - Elbow tight\n- Hip bump sweep',
      ],
      // A label it titles, kept with nothing under it, would title the next one.
      [
        '- **Grips:**\n**When he turtles:**\n- Seatbelt',
        '- **Grips:**\n**When he turtles:**\n- Seatbelt\n**When he sits back:**\n- Kimura',
      ],
      // A list's conditions would run on past the step left out between them.
      [
        '- Grip the collar',
        '- When he turtles: seatbelt\n- Grip the collar\n- If he sits back: guillotine\n- If that fails: armbar',
      ],
      [
        '- Hips low',
        '- If he posts: kimura\n- Hips low\n- If he sits back: guillotine\n- Otherwise: armbar',
      ],
    ] as const) {
      const added = novelNotes(note, card).novel;
      expect(added, note).not.toBe('');
      expect(novelNotes(note, appendNotes(card, added)).novel, note).toBe('');
    }
  });

  it('what a note adds never moves the card’s own lines', () => {
    for (const [card, note] of [
      // The card's last bulleted label: a rule ends what it may hold.
      [
        '- **If he posts:**\n- Kimura grip\n- **If he sits back:**',
        '- **When he turtles:**\n**Setup:**\n- Seatbelt',
      ],
      [
        '- Elbow tight\n- **When he turtles:**\n- If he posts: take the back\n- Take the back\n- Hip bump sweep\n- **If that fails:**',
        '- Elbow tight\n- **When he turtles:**\n- If he posts: take the back\n- Take the back\n- **If he posts:**\n**When he turtles**\n- Elbow tight\n- Hip bump sweep\n- **If that fails:**',
      ],
    ] as const) {
      const after = appendNotes(card, novelNotes(note, card).novel);
      expect(after, card).not.toBe(card);
      expect(novelNotes(card, after).novel, card).toBe('');
    }
    // A bulleted label never holds what follows a rule.
    expect(novelNotes('- Kimura grip', '- **If he posts:**\n\n---\n\n- Kimura grip').novel).toBe(
      '',
    );
  });

  it('a minus marker, a caret, a currency sign or a prohibition mark is part of the line', () => {
    for (const [card, note] of [
      ['- Pull guard when he has the underhook', '- (-) Pull guard when he has the underhook'],
      ['- (-) Pull guard when he has the underhook', '- Pull guard when he has the underhook'],
      ['- Pull guard', '- -Pull guard'],
      ['- Hips when he posts', '- Hips ^ when he posts'],
      ['- Bet 5 on the guillotine', '- Bet $5 on the guillotine'],
      ['- Pull guard', '- P⃠u⃠l⃠l⃠ g⃠u⃠a⃠r⃠d⃠'],
    ] as const) {
      expect(novelNotes(note, card).novel, `${card} | ${note}`).toBe(note);
    }
    // A dash between words still only separates them; a skin tone is not a word.
    expect(novelNotes('- Pull guard - then sweep', '- Pull guard, then sweep').novel).toBe('');
    expect(novelNotes('- \u{1f44d}\u{1f3fd} Good grip', '- \u{1f44d} Good grip').novel).toBe('');
  });

  it('"Plan A" is the first plan, not an Otherwise', () => {
    expect(novelNotes('### Plan A\n- Kimura grip', '### Plan A\n- Kimura grip').novel).toBe('');
    expect(novelNotes('**Plan A:**\n- Kimura grip', '**Plan A:**\n- Kimura grip').novel).toBe('');
    // Captured again, a card adds only its Plan B (never already there) and the step it follows.
    const card = '**Plan A:**\n- Kimura grip\n- Elbow tight\n**Plan B:**\n- Armbar';
    expect(novelNotes(card, card).novel).toBe('**Plan A:**\n- Elbow tight\n**Plan B:**\n- Armbar');
    // Plan B still reads after what it is the alternative of.
    expect(
      novelNotes(
        '**If he sits back:**\n- Kimura grip\n**Plan B:**\n- Armbar',
        '**If he posts:**\n- Kimura grip\n**Plan B:**\n- Armbar',
      ).novel,
    ).toContain('- Armbar');
  });
});

describe('novelNotes, review 2026-10-21 round 13', () => {
  const lines = (...rows: string[]): string => rows.join('\n');
  /** One unit of the shape: a bulleted label whose answer is already there, then new lines. */
  const unit = (k: number, withNew: boolean): string[] => [
    `- **Grips ${k}:**`,
    `  - Sleeve and collar ${k}`,
    `**When he turtles ${k}:**`,
    ...(withNew ? [`  - Seatbelt ${k}`] : []),
    `  - Hooks in ${k}`,
    ...(withNew ? [`- Clock choke ${k}`] : []),
  ];

  it('a kept label keeps its own first answer, not the whole section above it', () => {
    const steps = Array.from({ length: 12 }, (_, i) => `- Step ${i + 1}`);
    const card = lines('### Kneeling approach', ...steps, ...unit(1, false));
    const note = lines('### Kneeling approach', ...steps, ...unit(1, true));
    const added = novelNotes(note, card).novel;
    expect(added).toBe(
      lines(
        '### Kneeling approach',
        '- **Grips 1:**',
        '  - Sleeve and collar 1',
        '**When he turtles 1:**',
        '  - Seatbelt 1',
        '- Clock choke 1',
      ),
    );
    expect(novelNotes(note, appendNotes(card, added)).novel).toBe('');
  });

  it('many labels that each need their first answer: each keeps only that, quickly', () => {
    const card = Array.from({ length: 30 }, (_, k) => unit(k, false))
      .flat()
      .join('\n');
    const note = Array.from({ length: 30 }, (_, k) => unit(k, true))
      .flat()
      .join('\n');
    const started = Date.now();
    const out = novelNotes(note, card);
    expect(Date.now() - started).toBeLessThan(1500);
    // Per unit: the label, its first answer, the edge label and the two new lines.
    expect(out.keptIndices).toHaveLength(30 * 5);
    expect(out.novel).not.toContain('Hooks in');
  });

  it('an indented label line kept alone is added alone', () => {
    const card = lines('- Kimura grip', '- Elbow tight', '- Hips low');
    expect(novelNotes(lines('  Grips:', card), card).novel).toBe('Grips:');
  });

  it('lines the card already has, kept so what is new reads in place, are told apart', () => {
    const out = novelNotes(
      lines('**If he posts:**', '- Kimura grip', '- Armbar'),
      lines('**If he posts:**', '- Kimura grip'),
    );
    expect(out.novel).toBe(lines('**If he posts:**', '- Armbar'));
    expect(out.repeatedLines).toEqual(['**If he posts:**']);
    expect(out.coveredLines).toEqual(['- Kimura grip']);
    // Under a chained Otherwise, what the card says in the same place is kept (never
    // already there) but not "in another place".
    const ladder = lines(
      '- If he posts: kimura',
      '- If not: guillotine',
      '- If not: armbar',
      'Finish:',
      '  - Squeeze the knees',
    );
    const again = novelNotes(ladder, ladder);
    expect(again.novel).toContain('- Squeeze the knees');
    expect(again.elsewhereLines).toEqual([]);
  });

  it('a provenance line never changes what a bulleted label holds', () => {
    const note = lines(
      '- **Grips:**',
      '*Added from inbox: notes.md (2026-10-01)*',
      '**When he turtles:**',
      '- Seatbelt',
    );
    const card = '- Kimura grip';
    const after = appendNotes(card, novelNotes(note, card).novel);
    expect(novelNotes(note, after).novel).toBe('');
  });

  it('a card whose own title heads an indented body keeps its places after an append', () => {
    const titles = ['Knee Slide'];
    const card = lines('## Knee Slide', '  ## Grips', '  - Collar', '  ### Detail', '  - Thumb in');
    const after = appendNotes(card, novelNotes('- Hips low', card, titles).novel, titles);
    expect(novelNotes(card, after, titles).novel).toBe('');
    expect(novelNotes('- Hips low', after, titles).novel).toBe('');
  });

  it('a label line padded with thousands of spaces is read quickly', () => {
    const started = Date.now();
    for (const line of [
      `**Setup**${' '.repeat(20000)}x`,
      `Setup:${' '.repeat(20000)}x`,
      `- If he posts:${' '.repeat(20000)}x`,
    ]) {
      expect(novelNotes(line, '').novel).not.toBe('');
    }
    expect(Date.now() - started).toBeLessThan(300);
  });

  it('any dash before a word or alone is the one minus marker', () => {
    for (const marker of ['(–) ', '(—) ', '[-] ', '–', '‐', '(−) ']) {
      const note = `- ${marker}Pull guard`;
      expect(novelNotes(note, '- Pull guard').novel, marker).toBe(note);
    }
    expect(novelNotes('- (–) Pull guard', '- (-) Pull guard').novel).toBe('');
    expect(novelNotes('- [-] Pull guard', '- (-) Pull guard').novel).toBe('');
    // Between words a dash still only separates or joins them.
    expect(novelNotes('- Pull guard – then sweep', '- Pull guard, then sweep').novel).toBe('');
    expect(novelNotes('- Knee–cut', '- knee-cut').novel).toBe('');
  });
});

describe('novelNotes, review 2026-10-21 round 14', () => {
  const lines = (...rows: string[]): string => rows.join('\n');
  /** A ladder whose last Otherwise follows the condition a plain step bounds. */
  const ladder = (k: number, withNew: boolean): string[] => [
    ...(withNew ? [`- If he reaches across ${k}: kimura grip`] : []),
    `- If he posts on the hand ${k}: kimura`,
    `- If he sits back ${k}: guillotine`,
    `- If he turtles ${k}: take the back`,
    `- Keep the elbow tight ${k}`,
    `- If he frames on the neck ${k}: hip bump`,
    `- Otherwise ${k}: armbar`,
    ...(withNew ? [`- Otherwise ${k}: triangle`] : []),
  ];

  it('a list Otherwise whose conditions would run on keeps the step that bounds them', () => {
    const card = ladder(1, false).join('\n');
    const note = ladder(1, true).join('\n');
    expect(novelNotes(note, card).novel).toBe(
      lines(
        '- If he reaches across 1: kimura grip',
        '- Keep the elbow tight 1',
        '- If he frames on the neck 1: hip bump',
        '- Otherwise 1: armbar',
        '- Otherwise 1: triangle',
      ),
    );
  });

  it('that shape repeated is set right in one pass, each keeping only its bound', () => {
    const card = Array.from({ length: 13 }, (_, k) => ladder(k, false))
      .flat()
      .join('\n');
    const note = Array.from({ length: 13 }, (_, k) => ladder(k, true))
      .flat()
      .join('\n');
    const started = Date.now();
    const out = novelNotes(note, card);
    expect(Date.now() - started).toBeLessThan(1000);
    expect(out.keptIndices).toHaveLength(13 * 5);
  });

  it('a body indented under the card’s own title, after a kept line, is added from its edge', () => {
    const titles = ['Knee Slide'];
    const note = lines(
      '  - Grip the pants',
      '## Knee Slide',
      '  ### Detail',
      '  - Thumb in',
      '  #### Sub detail',
      '  - Elbow tight',
    );
    const card = '- Hips low';
    const after = appendNotes(card, novelNotes(note, card, titles).novel, titles);
    expect(novelNotes(note, after, titles).novel).toBe('');
  });

  it('the wavy dash emoji is part of the line', () => {
    expect(novelNotes('- Pull guard 〰️', '- Pull guard').novel).toBe('- Pull guard 〰️');
  });

  it('a line whose words fold to nothing is in no list', () => {
    const out = novelNotes(lines('- Kimura grip', '***', '- Armbar'), '- Kimura grip');
    expect(out.coveredLines).toEqual(['- Kimura grip']);
    expect(out.newLines).toEqual(['- Armbar']);
    const kept = novelNotes(lines('- Armbar', '  - ***', '  - Hips low'), '- Kimura grip');
    expect(kept.repeatedLines).toEqual([]);
    expect(kept.newLines).toEqual(['- Armbar', '- Hips low']);
  });
});

describe('novelNotes, review 2026-10-21 round 15', () => {
  /** A bulleted label with a flat answer, then an edge label of its kind that ends it. */
  const unit = (k: number, withNew: boolean): string[] => [
    ...(withNew ? [`- Break the grip on the collar first ${k}`] : []),
    ...Array.from({ length: 6 }, (_, i) => `- Step ${i + 1} of the pass ${k}`),
    `- **If he posts ${k}:**`,
    `- Kimura grip on the posted arm ${k}`,
    `**If he turtles ${k}:**`,
    `  - Seatbelt from the high side ${k}`,
    ...(withNew ? [`  - Hooks in before he sits up ${k}`] : []),
  ];

  it('a parent only the kept text gives a line: what ended it in the note is kept, not the steps', () => {
    const card = unit(1, false).join('\n');
    const note = unit(1, true).join('\n');
    const out = novelNotes(note, card);
    expect(out.novel).not.toContain('Step');
    expect(out.keptIndices.length).toBeLessThanOrEqual(6);
    expect(novelNotes(note, appendNotes(card, out.novel)).novel).toBe('');
  });

  it('that shape repeated: each unit keeps only that, in one pass', () => {
    const card = Array.from({ length: 12 }, (_, k) => unit(k, false))
      .flat()
      .join('\n');
    const note = Array.from({ length: 12 }, (_, k) => unit(k, true))
      .flat()
      .join('\n');
    const started = Date.now();
    const out = novelNotes(note, card);
    expect(Date.now() - started).toBeLessThan(1000);
    expect(out.novel).not.toContain('Step');
    expect(out.keptIndices.length).toBeLessThanOrEqual(12 * 6);
  });
});

describe('novelNotes, review 2026-10-21 round 16', () => {
  it('a name names another move only when the families clash or no core holds the other', () => {
    const mount = { name: 'Mount' };
    for (const [a, b, another] of [
      ['Kimura from Mount', 'Armbar from Mount', true],
      ['Americana', 'Armbar from Mount', true],
      ['Cross Choke', 'Cross Collar Choke', false],
      ['Cross Choke from Mount', 'Cross Collar Choke', false],
      ['Collar Drag to the Back', 'Collar Drag', false],
      ['Straight Ankle Lock', 'Ankle Lock', false],
      ['Knee Slide vs Knee Shield', 'Knee Slide', false],
      ['Armbar from Mount', 'Armbar from Mount', false],
      ['Triangle Escape', 'Triangle from Guard', true],
    ] as const) {
      expect(namesAnotherMove(a, b, mount), `${a} / ${b}`).toBe(another);
    }
  });
});

describe('appendNotes / fillBlankFields / deriveContentId', () => {
  it('appends under a blank line', () => {
    expect(appendNotes('- a\n\n', ' - b ')).toBe('- a\n\n- b');
    expect(appendNotes('', '- b')).toBe('- b');
    expect(appendNotes('- a', '  ')).toBe('- a');
  });

  it('a merge keeps every value the card has and fills only its blanks', () => {
    const result = fillBlankFields(
      {
        type: 'pass',
        leads_to: null,
        trigger: 'Got past the legs',
        priority: null,
        cue: ' ',
      },
      { type: 'sweep', leads_to: 'side_control_top', trigger: 'Other', priority: 1, cue: 'Hips' },
    );
    expect(result.fields).toEqual({
      type: 'pass',
      leads_to: 'side_control_top',
      trigger: 'Got past the legs',
      priority: 1,
      cue: 'Hips',
    });
    expect(result.filled).toEqual(['leads_to', 'priority', 'cue']);
  });

  it('one id rule: trimmed, suffixed against positions and techniques, tombstones included', () => {
    const taken = new Set(['mount', 'knee_slide', 'knee_slide_2']);
    expect(deriveContentId('  Mount ', taken)).toBe('mount_2');
    expect(deriveContentId('Knee Slide', taken)).toBe('knee_slide_3');
    expect(deriveContentId('Knee Cut', taken)).toBe('knee_cut');
    expect(deriveContentId('   ', taken)).toBe('');
  });

  it('a name with nothing left for an id gets "untitled", never an empty id', () => {
    expect(deriveContentId("''", new Set())).toBe('untitled');
    expect(deriveContentId("''", new Set(['untitled']))).toBe('untitled_2');
  });
});

// ─── The full seed (local only: seed.json is gitignored) ─────────────────────

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const SEED_JSON = path.join(ROOT, 'scripts', 'migrate', 'seed.json');
const FILL_JSON = path.join(ROOT, 'scripts', 'content', 'triggers-2026-09.json');

interface FillEntry {
  id: string;
  kind: 'card' | 'reference';
  trigger?: string;
  type?: string;
}

describe('the full seed with the 0006 fill and the 0008 retag', () => {
  it.skipIf(!existsSync(SEED_JSON))(
    'no same-position repeat by name; exactly one both-ends pair',
    () => {
      const seed = JSON.parse(readFileSync(SEED_JSON, 'utf8')) as {
        positions: PositionRow[];
        techniques: TechniqueRow[];
      };
      const fill = JSON.parse(readFileSync(FILL_JSON, 'utf8')) as { entries: FillEntry[] };
      const byId = new Map(fill.entries.map((entry) => [entry.id, entry]));
      const retag = new Set(['ankle_pick', 'foot_sweep', 'single_leg']);
      const cards = seed.techniques.map((row) => {
        const entry = byId.get(row.id);
        let next: TechniqueRow = row;
        if (entry?.kind === 'reference') next = { ...row, type: 'reference' };
        if (entry?.kind === 'card') {
          next = { ...row, type: entry.type ?? null, trigger: entry.trigger ?? null };
        }
        return retag.has(row.id) ? { ...next, type: 'takedown' } : next;
      });
      for (const row of cards) {
        const others = cards.filter((other) => other.id !== row.id);
        expect(
          sameNameCard(row.name, row.position_id, others, seed.positions)?.id ?? null,
          row.id,
        ).toBeNull();
      }
      expect(bothEndsPairs(cards, seed.positions, 'name')).toEqual([
        'entry_from_half_guard_/_failed_butterfly ↔ entry_to_slx',
      ]);
    },
  );
});

describe("noteReadings: the matcher's reading, read-only (the notes formatter's safety net)", () => {
  it('one entry per non-blank line, links as positions among them (blank lines do not count)', () => {
    const spaced = noteReadings('### Setup\n\n\n- Knee in\n  - Elbow tight');
    const tight = noteReadings('### Setup\n- Knee in\n  - Elbow tight');
    expect(spaced).toHaveLength(3);
    expect(spaced.map((line) => line.kind)).toEqual(['header', 'item', 'item']);
    expect(spaced[2]?.parent).toBe(1);
    expect(JSON.stringify(spaced)).toBe(JSON.stringify(tight));
  });

  it('indent widths and heading levels count only by their order', () => {
    const narrow = noteReadings('## A\n- a\n  - b');
    const wide = noteReadings('### A\n- a\n     - b');
    expect(narrow.map((line) => [line.levelRank, line.indentRank])).toEqual([
      [0, -1],
      [-1, 0],
      [-1, 1],
    ]);
    expect(JSON.stringify(wide)).toBe(JSON.stringify(narrow));
  });

  it('markers and bold read alike; a condition and its answer on one line are read as such', () => {
    const plain = noteReadings('* If he posts: frame');
    const bold = noteReadings('- **If he posts:** frame');
    expect(plain[0]?.inline).toEqual({ label: 'if he posts', answer: 'frame' });
    expect(JSON.stringify(bold)).toBe(JSON.stringify(plain));
  });

  it('a different place reads differently (an item moved under another)', () => {
    expect(JSON.stringify(noteReadings('- a\n- b'))).not.toBe(
      JSON.stringify(noteReadings('- a\n  - b')),
    );
  });

  it('titles: a heading naming the card is its title, not a place', () => {
    const [title] = noteReadings('## Knee Slide\n- a', ['Knee Slide']);
    expect(title?.kind).toBe('title');
    expect(noteReadings('## Knee Slide\n- a')[0]?.kind).toBe('header');
  });
});
