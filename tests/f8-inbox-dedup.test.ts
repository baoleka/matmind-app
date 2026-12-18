/**
 * The Inbox's dedup check (SPEC §3 "One card per move per position", §7 Inbox):
 * how the plan settles each entry against the dedup test deck — an exact
 * repeat goes into its card (only its new blocks) or is skipped, the AI's own
 * append keeps its reason, anything uncertain is a question Apply waits for —
 * and how the apply re-checks names against the LIVE rows so a repeat that
 * appeared since the preview never becomes a `_2` twin.
 */
import { describe, expect, it } from 'vitest';
import {
  buildApplyPlan,
  buildMergePlan,
  decideEntry,
  editableNotes,
  nextQuestionKey,
  planTotals,
  updateEntryInPlan,
  UNTITLED_TECHNIQUE,
  type MergeEntryDraft,
  type MergePlan,
} from '../src/app/screens/inbox/inboxLogic';
import { novelNotes } from '../src/shared/dedup';
import type { StructureEntry, StructureProposal, TechniqueRow } from '../src/shared/types';
import { card, DECK_CARDS, DECK_POSITIONS, T0 } from './helpers/dedupDeck';

const KNEE_SLIDE = card(
  'knee_slide',
  'half_guard_top',
  'Knee Slide',
  'pass',
  'Side Control Top',
  'They hold the knee shield, hips stuck on the mat',
  "- Drop your knee over the opponent's thigh (low knee cut across the thigh while gripping the collar)\n- Win the crossface, then walk around to your opponent's far side",
);
const CARDS: TechniqueRow[] = DECK_CARDS.map((row) => (row.id === 'knee_slide' ? KNEE_SLIDE : row));

function proposal(positionId: string, ...entries: StructureEntry[]): StructureProposal {
  return { targets: [{ positionId, entries }], summary: 's' };
}

function only(plan: MergePlan): MergeEntryDraft {
  const entry = plan.targets[0]?.entries[0];
  if (entry === undefined) throw new Error('no entry');
  return entry;
}

function plan(p: StructureProposal, cards: readonly TechniqueRow[] = CARDS): MergePlan {
  return buildMergePlan(p, DECK_POSITIONS, cards);
}

function apply(p: MergePlan, cards: readonly TechniqueRow[] = CARDS) {
  return buildApplyPlan(p, DECK_POSITIONS, cards);
}

const kneeCut: StructureEntry = {
  action: 'new',
  name: 'Knee Cut',
  notesMd:
    '- Grip the collar and knee\n- win the crossface, then walk around to your opponent’s far side.',
  metadata: { trigger: 'Opponent turns in', cue: 'Hips low', type: 'pass' },
};

describe('an exact repeat goes into its card', () => {
  const settled = only(plan(proposal('half_guard_top', kneeCut)));

  it('settles on the card: its name, its fields, only the new blocks', () => {
    expect(settled.resolution).toEqual({
      kind: 'merge',
      by: 'exact',
      reason: null,
      verbatim: false,
    });
    expect(settled.action).toBe('append');
    expect(settled.existing?.id).toBe('knee_slide');
    expect(settled.name).toBe('Knee Slide');
    expect(settled.notesMd).toBe('- Grip the collar and knee');
    expect(settled.covered).toEqual([
      '- win the crossface, then walk around to your opponent’s far side.',
    ]);
    // The card's trigger is its Review question: kept. Its blank cue is filled.
    expect(settled.trigger).toBe(KNEE_SLIDE.trigger);
    expect(settled.cue).toBe('Hips low');
    expect(settled.proposed.name).toBe('Knee Cut');
    expect(settled.choices[0]).toEqual({
      id: 'knee_slide',
      name: 'Knee Slide',
      label: 'Knee Slide',
    });
  });

  it('applies as an append onto the live card — no second card', () => {
    const writes = apply(plan(proposal('half_guard_top', kneeCut)));
    expect(writes.techniques).toHaveLength(1);
    expect(writes.techniques[0]).toMatchObject({
      id: 'knee_slide',
      isNew: false,
      name: 'Knee Slide',
      trigger: KNEE_SLIDE.trigger,
      cue: 'Hips low',
      notes_md: `${KNEE_SLIDE.notes_md}\n\n- Grip the collar and knee`,
    });
    expect(writes.merged).toEqual(['Knee Slide']);
  });

  it('nothing new: skipped, off, counted; turned on it adds the whole note anyway', () => {
    const repeat: StructureEntry = {
      action: 'new',
      name: 'Knee Slice',
      notesMd: "- Win the crossface, then walk around to your opponent's far side",
    };
    const p = plan(proposal('half_guard_top', repeat));
    const entry = only(p);
    expect(entry.resolution).toEqual({ kind: 'skip', by: 'exact', reason: null });
    expect(entry.accepted).toBe(false);
    expect(planTotals(p, DECK_POSITIONS, CARDS)).toMatchObject({ changes: 0, skips: 1 });
    expect(apply(p).techniques).toEqual([]);
    const anyway = updateEntryInPlan(p, entry.key, { accepted: true });
    expect(only(anyway).resolution).toEqual({
      kind: 'merge',
      by: 'you',
      reason: null,
      verbatim: true,
    });
    expect(apply(anyway).techniques[0]?.notes_md).toBe(
      `${KNEE_SLIDE.notes_md}\n\n- Win the crossface, then walk around to your opponent's far side`,
    );
  });

  it('a name in another position is another card (the owner’s position rule)', () => {
    const p = plan(proposal('headquarters', { action: 'new', name: 'Kimura', notesMd: '- x' }));
    expect(only(p).resolution.kind).toBe('create');
    const kimuraNs = plan(
      proposal('north_south', { action: 'new', name: 'Kimura', notesMd: '- x' }),
    );
    expect(only(kimuraNs).existing?.id).toBe('kimura_from_ns');
  });
});

describe('the AI’s own append', () => {
  it('goes into its card with its reason, minus the lines the card already says', () => {
    const p = plan(
      proposal('half_guard_top', {
        action: 'append',
        techniqueId: 'knee_slide',
        name: 'Knee Slide',
        notesMd:
          "- Win the crossface, then walk around to your opponent's far side\n- Sprawl if they reach",
        reason: 'Knee cut is another name for the knee slide.',
      }),
    );
    const entry = only(p);
    expect(entry.resolution).toEqual({
      kind: 'merge',
      by: 'ai',
      reason: 'Knee cut is another name for the knee slide.',
      verbatim: false,
    });
    expect(entry.notesMd).toBe('- Sprawl if they reach');
  });

  it('an append whose lines are all there starts off (skipped)', () => {
    const p = plan(
      proposal('half_guard_top', {
        action: 'append',
        techniqueId: 'knee_slide',
        name: 'Knee Slide',
        notesMd: "- Win the crossface, then walk around to your opponent's far side",
      }),
    );
    expect(only(p).resolution).toEqual({ kind: 'skip', by: 'ai', reason: null });
    expect(only(p).accepted).toBe(false);
  });

  it('onto a card of another starting position: a question, not a merge', () => {
    const p = plan(
      proposal('side_control_top', {
        action: 'append',
        techniqueId: 'kimura_from_ns',
        name: 'Kimura from NS',
        notesMd: '- Figure four',
      }),
    );
    const entry = only(p);
    expect(entry.resolution).toMatchObject({ kind: 'ask', why: 'other-position' });
    expect(entry.action).toBe('new');
    expect(entry.choices[0]?.label).toBe('Kimura from NS · North-South');
    // Named for a card of its own position, it goes into that card (review 16).
    const named = only(
      plan(
        proposal('side_control_top', {
          action: 'append',
          techniqueId: 'kimura_from_ns',
          name: 'Kimura',
          notesMd: '- Figure four',
        }),
      ),
    );
    expect(named.resolution).toMatchObject({ kind: 'merge', by: 'exact' });
    expect(named.existing?.id).toBe('kimura');
  });

  it('onto the same transition filed at its other end: a merge', () => {
    const p = plan(
      proposal('half_guard_bottom', {
        action: 'append',
        techniqueId: 'entry_from_half_guard_/_failed_butterfly',
        name: 'Entry from Half Guard / Failed Butterfly',
        notesMd: '- Scoop the far leg',
        metadata: { leadsTo: 'Single Leg X' },
      }),
    );
    expect(only(p).resolution).toMatchObject({ kind: 'merge', by: 'ai' });
  });
});

describe('questions: the uncertain cases wait for the user', () => {
  it('the AI unsure (maybeSameAs) → a question with its reason; Apply waits', () => {
    const p = plan(
      proposal('half_guard_top', {
        action: 'new',
        name: 'Knee Slide vs Knee Shield',
        notesMd: '- They keep the shield up',
        maybeSameAs: 'knee_slide',
        reason: '  It may be the   knee slide against a shield. ',
      }),
    );
    const entry = only(p);
    expect(entry.resolution).toMatchObject({
      kind: 'ask',
      why: 'ai-unsure',
      reason: 'It may be the knee slide against a shield.',
    });
    expect(entry.resolution.kind === 'ask' && entry.resolution.match.id).toBe('knee_slide');
    expect(planTotals(p, DECK_POSITIONS, CARDS).questions).toBe(1);
    expect(apply(p).techniques).toEqual([]);
  });

  it('a maybeSameAs outside the position’s candidates is ignored (never another position)', () => {
    const p = plan(
      proposal('half_guard_top', {
        action: 'new',
        name: 'Knee Slide vs Knee Shield',
        notesMd: '- x',
        maybeSameAs: 'hq_knee_slide',
      }),
    );
    expect(only(p).resolution.kind).toBe('create');
  });

  it('a probable name (Hip Bump vs Hip Bump Sweep) → a question', () => {
    const p = plan(proposal('closed_guard', { action: 'new', name: 'Hip Bump', notesMd: '- x' }));
    expect(only(p).resolution).toMatchObject({ kind: 'ask', why: 'probable-name' });
  });

  it('a transition the deck files at its other end → a question', () => {
    const p = plan(
      proposal('half_guard_bottom', {
        action: 'new',
        name: 'Half Guard to SLX',
        notesMd: '- Scoop the far leg',
        metadata: { leadsTo: 'Single Leg X' },
      }),
    );
    const entry = only(p);
    expect(entry.resolution).toMatchObject({ kind: 'ask', why: 'both-ends' });
    expect(entry.resolution.kind === 'ask' && entry.resolution.match.id).toBe(
      'entry_from_half_guard_/_failed_butterfly',
    );
  });

  it('the same name as a reference page → a question (never silently into a page)', () => {
    const p = plan(
      proposal('guard_passing', { action: 'new', name: 'General Principles', notesMd: '- x' }),
    );
    expect(only(p).resolution).toMatchObject({ kind: 'ask', why: 'reference-page' });
  });

  it('"Same" puts it into the card; "Different" keeps it apart; the next question is next', () => {
    const p = buildMergePlan(
      {
        targets: [
          {
            positionId: 'closed_guard',
            entries: [
              { action: 'new', name: 'Hip Bump', notesMd: '- Sit up and post' },
              { action: 'new', name: 'Sit Up Guard Entry', notesMd: '- x' },
              {
                action: 'new',
                name: 'Prisoner Grip',
                notesMd: '- x',
                maybeSameAs: 'prisoner_choke',
              },
            ],
          },
        ],
        summary: 's',
      },
      DECK_POSITIONS,
      CARDS,
    );
    expect(nextQuestionKey(p, '0.0')).toBe('0.2');
    expect(nextQuestionKey(p, '0.2')).toBe('0.0');
    const same = decideEntry(p, '0.0', { goTo: 'hip_bump_sweep' }, CARDS);
    const merged = same.targets[0]?.entries[0];
    expect(merged?.resolution).toEqual({ kind: 'merge', by: 'you', reason: null, verbatim: false });
    expect(merged?.existing?.id).toBe('hip_bump_sweep');
    const different = decideEntry(same, '0.2', 'new', CARDS);
    const kept = different.targets[0]?.entries[2];
    expect(kept?.resolution.kind).toBe('kept');
    expect(kept?.name).toBe('Prisoner Grip');
    expect(planTotals(different, DECK_POSITIONS, CARDS)).toMatchObject({
      questions: 0,
      renameNeeded: [],
    });
    expect(nextQuestionKey(different, '0.0')).toBeNull();
  });

  it('"A new card" for an exact repeat asks for a rename before Apply', () => {
    const p = plan(proposal('half_guard_top', kneeCut));
    const kept = decideEntry(p, '0.0', 'new', CARDS);
    expect(only(kept).name).toBe('Knee Cut');
    expect(planTotals(kept, DECK_POSITIONS, CARDS).renameNeeded).toEqual(['0.0']);
    const renamed = updateEntryInPlan(kept, '0.0', { name: 'Knee Cut to Mount' });
    expect(planTotals(renamed, DECK_POSITIONS, CARDS).renameNeeded).toEqual([]);
    expect(apply(renamed).techniques[0]).toMatchObject({
      isNew: true,
      id: 'knee_cut_to_mount',
      name: 'Knee Cut to Mount',
    });
  });
});

describe('one note, one move', () => {
  it('the same move twice in a note is folded into one entry', () => {
    const p = buildMergePlan(
      {
        targets: [
          {
            positionId: 'turtle_attack',
            entries: [
              { action: 'new', name: 'Clock Choke', notesMd: '- Grip the collar' },
              {
                action: 'new',
                name: 'clock choke',
                notesMd: '- Walk around',
                metadata: { trigger: 'Opponent turtles tight' },
              },
            ],
          },
        ],
        summary: 's',
      },
      DECK_POSITIONS,
      CARDS,
    );
    const entries = p.targets[0]?.entries ?? [];
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      folded: 1,
      notesMd: '- Grip the collar\n\n- Walk around',
      trigger: 'Opponent turtles tight',
    });
    expect(apply(p).techniques).toHaveLength(1);
  });

  it('a "new" position named like a live one is that position (no twin)', () => {
    const p = buildMergePlan(
      {
        targets: [{ newPosition: { name: 'SLX', kind: 'position' }, entries: [kneeCut] }],
        summary: 's',
      },
      DECK_POSITIONS,
      CARDS,
    );
    expect(p.targets[0]?.position?.id).toBe('single_leg_x');
    expect(p.targets[0]?.danglingPosition).toBe(false);
  });
});

describe('the apply guard: names re-checked against the LIVE rows', () => {
  const clockChoke: StructureEntry = {
    action: 'new',
    name: 'Clock Choke',
    notesMd: '- Grip the collar\n- Walk around',
  };

  it('two inbox items creating one card in sequence: the second goes into the first', () => {
    const first = apply(plan(proposal('turtle_attack', clockChoke)));
    const created = first.techniques[0];
    expect(created).toMatchObject({ id: 'clock_choke', isNew: true });
    const second = plan(
      proposal('turtle_attack', { ...clockChoke, notesMd: '- Walk around\n- Sprawl back' }),
    );
    const live = [
      ...CARDS,
      card('clock_choke', 'turtle_attack', 'Clock Choke', null, null, null, created?.notes_md),
    ];
    const writes = apply(second, live);
    expect(writes.techniques).toEqual([
      expect.objectContaining({
        id: 'clock_choke',
        isNew: false,
        notes_md: '- Grip the collar\n- Walk around\n\n- Sprawl back',
      }),
    ]);
    expect(writes.guarded).toEqual(['Clock Choke']);
  });

  it('a card the other device created since the preview: no `_2` twin', () => {
    const p = plan(proposal('turtle_attack', clockChoke));
    const pulled = card('clock_choke', 'turtle_attack', 'Clock Choke', 'submission', null, 'X');
    const writes = apply(p, [...CARDS, pulled]);
    expect(writes.techniques.map((write) => write.id)).toEqual(['clock_choke']);
    expect(writes.techniques[0]?.isNew).toBe(false);
  });

  it('an id the AI referenced that this mirror lacks is never minted (no overwrite)', () => {
    const p = plan(
      proposal('turtle_attack', {
        action: 'append',
        techniqueId: 'clock_choke',
        name: 'Clock Choke',
        notesMd: '- x',
      }),
    );
    expect(only(p).danglingTechnique).toBe(true);
    expect(apply(p).techniques[0]?.id).toBe('clock_choke_2');
  });

  it('a card named like a position gets its own id (the graph keys both by id)', () => {
    // (Under Side Control Top, "Mount" is a probable Mount Transition: a question.)
    expect(
      only(plan(proposal('side_control_top', { action: 'new', name: 'Mount', notesMd: '- x' })))
        .resolution,
    ).toMatchObject({ kind: 'ask', why: 'probable-name' });
    const p = plan(proposal('turtle_attack', { action: 'new', name: 'Mount', notesMd: '- x' }));
    expect(apply(p).techniques[0]?.id).toBe('mount_2');
  });

  it('a blank name becomes "Untitled technique", never an empty id', () => {
    const p = plan(
      proposal('turtle_attack', { action: 'new', name: 'Placeholder', notesMd: '- x' }),
    );
    const blank = updateEntryInPlan(p, '0.0', { name: '   ' });
    expect(apply(blank).techniques[0]).toMatchObject({
      name: UNTITLED_TECHNIQUE,
      id: 'untitled_technique',
    });
  });

  it('an unanswered question writes nothing', () => {
    const p = plan(proposal('closed_guard', { action: 'new', name: 'Hip Bump', notesMd: '- x' }));
    expect(apply(p)).toMatchObject({ techniques: [], acceptedCount: 0 });
  });

  it('a merge keeps a field the other device filled since the preview', () => {
    const p = plan(proposal('half_guard_top', kneeCut)); // fills the blank cue: 'Hips low'
    const edited = { ...KNEE_SLIDE, cue: 'Head on the hip' };
    const live = CARDS.map((row) => (row.id === 'knee_slide' ? edited : row));
    expect(apply(p, live).techniques[0]?.cue).toBe('Head on the hip');
  });

  it('the user’s own notes on a merge are written as they are', () => {
    const p = plan(proposal('half_guard_top', kneeCut));
    const edited = updateEntryInPlan(p, '0.0', {
      notesMd: '- Low knee cut across the thigh while gripping the collar\n- Mine',
    });
    expect(apply(edited).techniques[0]?.notes_md).toBe(
      `${KNEE_SLIDE.notes_md}\n\n- Low knee cut across the thigh while gripping the collar\n- Mine`,
    );
  });
});

describe('review 2026-10-20: where an entry goes', () => {
  it('onto a card from a position this apply creates (or an unknown one): a question', () => {
    for (const action of ['append', 'update'] as const) {
      const p = buildMergePlan(
        {
          targets: [
            {
              newPosition: { name: 'Knee on Belly', kind: 'position' },
              entries: [
                { action, techniqueId: 'kimura', name: 'Kimura', notesMd: '- From knee on belly' },
              ],
            },
          ],
          summary: 's',
        },
        DECK_POSITIONS,
        CARDS,
      );
      expect(only(p).resolution, action).toMatchObject({ kind: 'ask', why: 'other-position' });
      expect(apply(p).techniques, action).toEqual([]);
    }
    const unknown = plan(
      proposal('knee_on_belly', {
        action: 'append',
        techniqueId: 'kimura',
        name: 'Kimura',
        notesMd: '- x',
      }),
    );
    expect(only(unknown).resolution).toMatchObject({ kind: 'ask', why: 'other-position' });
  });

  it('a card the AI flags is asked about even past the capped choices', () => {
    const crowd = Array.from({ length: 16 }, (_, i) =>
      card(`ankle_move_${i}`, 'single_leg_x', `Ankle Move ${i}`, 'sweep', null, null),
    );
    const p = plan(
      proposal('single_leg_x', {
        action: 'new',
        name: 'Ankle Roll',
        notesMd: '- Roll under the leg',
        maybeSameAs: 'entry_from_half_guard_/_failed_butterfly',
        reason: 'It may be the same entry.',
      }),
      [...CARDS, ...crowd],
    );
    expect(only(p).resolution).toMatchObject({ kind: 'ask', why: 'ai-unsure' });
    expect(only(p).choices[0]?.id).toBe('entry_from_half_guard_/_failed_butterfly');
  });

  it('"Same" on a card deleted since: a new card', () => {
    const p = plan(proposal('closed_guard', { action: 'new', name: 'Hip Bump', notesMd: '- x' }));
    const gone = CARDS.map((row) =>
      row.id === 'hip_bump_sweep' ? { ...row, deleted_at: T0 } : row,
    );
    expect(only(decideEntry(p, '0.0', { goTo: 'hip_bump_sweep' }, gone)).resolution).toEqual({
      kind: 'create',
      reason: null,
    });
  });
});

describe('review 2026-10-20: the user’s words', () => {
  it('an answer keeps what the user typed under the question', () => {
    const p = plan(proposal('closed_guard', { action: 'new', name: 'Hip Bump', notesMd: '- x' }));
    const typed = updateEntryInPlan(
      updateEntryInPlan(p, '0.0', { name: 'Hip Bump Feint' }),
      '0.0',
      { notesMd: '- Fake the bump, then armbar', trigger: 'They post both hands' },
    );
    expect(only(decideEntry(typed, '0.0', 'new', CARDS))).toMatchObject({
      name: 'Hip Bump Feint',
      notesMd: '- Fake the bump, then armbar',
      trigger: 'They post both hands',
    });
    const same = only(decideEntry(typed, '0.0', { goTo: 'hip_bump_sweep' }, CARDS));
    expect(same.resolution.kind).toBe('merge');
    expect(same.notesMd).toBe('- Fake the bump, then armbar');
  });

  it('a merge’s whole note, as the user edited it, follows it to another card', () => {
    const p = plan(proposal('half_guard_top', kneeCut));
    const mine = updateEntryInPlan(p, '0.0', { notesMd: '- MY OWN WORDS' });
    const moved = only(decideEntry(mine, '0.0', { goTo: 'tripod_pass' }, CARDS));
    expect(moved).toMatchObject({
      notesMd: '- MY OWN WORDS',
      existing: expect.objectContaining({ id: 'tripod_pass' }),
      resolution: { kind: 'merge', by: 'you', reason: null, verbatim: false },
    });
    expect(editableNotes(moved)).toBe('- MY OWN WORDS');
  });

  it('the apply reads the whole note against the card as it is then', () => {
    const p = plan(proposal('half_guard_top', kneeCut));
    const reworded = { ...KNEE_SLIDE, notes_md: '- Cut the knee across the thigh' };
    const live = CARDS.map((row) => (row.id === 'knee_slide' ? reworded : row));
    expect(apply(p, live).techniques[0]?.notes_md).toBe(
      `- Cut the knee across the thigh\n\n${kneeCut.notesMd}`,
    );
  });

  it('folding a repeat never writes a line twice, and keeps its fields', () => {
    const p = buildMergePlan(
      proposal(
        'turtle_attack',
        { action: 'new', name: 'Clock Choke', notesMd: '- Grip the collar\n- Walk around' },
        {
          action: 'new',
          name: 'clock choke',
          notesMd: '- Grip the collar\n- Sprawl back',
          metadata: { trigger: 'Opponent turtles tight', cue: 'Chest heavy' },
        },
      ),
      DECK_POSITIONS,
      CARDS,
    );
    expect(only(p).notesMd).toBe('- Grip the collar\n- Walk around\n\n- Sprawl back');
    const there = decideEntry(p, '0.0', { goTo: 'crucifix' }, CARDS);
    expect(only(decideEntry(there, '0.0', 'new', CARDS))).toMatchObject({
      name: 'Clock Choke',
      notesMd: '- Grip the collar\n- Walk around\n\n- Sprawl back',
      trigger: 'Opponent turtles tight',
      cue: 'Chest heavy',
    });
  });
});

describe('review 2026-10-20: names and the Apply gate', () => {
  const clock: StructureEntry = { action: 'new', name: 'Clock Choke', notesMd: '- Walk around' };

  it('a new card whose name arrives by sync before Apply is not held: the guard takes it', () => {
    const p = plan(proposal('turtle_attack', clock));
    const pulled = card('clock_choke', 'turtle_attack', 'Clock Choke', 'submission', null, 'X');
    const live = [...CARDS, pulled];
    expect(planTotals(p, DECK_POSITIONS, live).renameNeeded).toEqual([]);
    const writes = apply(p, live);
    expect(writes.guarded).toEqual(['Clock Choke']);
    expect(writes.techniques).toEqual([
      expect.objectContaining({ id: 'clock_choke', isNew: false }),
    ]);
  });

  it('a merge renamed to another card’s name waits for a new name', () => {
    const p = plan(proposal('half_guard_top', kneeCut));
    const renamed = updateEntryInPlan(p, '0.0', { name: 'Long Step' });
    expect(planTotals(renamed, DECK_POSITIONS, CARDS)).toMatchObject({
      renameNeeded: ['0.0'],
      clashes: { '0.0': { name: 'Long Step', pending: false } },
    });
    const own = updateEntryInPlan(p, '0.0', { name: 'Knee Slide (Low)' });
    expect(planTotals(own, DECK_POSITIONS, CARDS).renameNeeded).toEqual([]);
  });

  it('the rename names the card the name repeats', () => {
    const kept = decideEntry(plan(proposal('half_guard_top', kneeCut)), '0.0', 'new', CARDS);
    expect(planTotals(kept, DECK_POSITIONS, CARDS).clashes).toEqual({
      '0.0': { name: 'Knee Slide', pending: false },
    });
  });

  it('two targets naming one new position create it once', () => {
    const p = buildMergePlan(
      {
        targets: [
          {
            newPosition: { name: 'Knee on Belly', kind: 'position' },
            entries: [{ action: 'new', name: 'Knee on Belly Choke', notesMd: '- x' }],
          },
          {
            newPosition: { name: 'knee on belly', kind: 'position' },
            entries: [{ action: 'new', name: 'Spin to Armbar', notesMd: '- y' }],
          },
        ],
        summary: 's',
      },
      DECK_POSITIONS,
      CARDS,
    );
    const writes = apply(p);
    expect(writes.positions.map((row) => row.id)).toEqual(['knee_on_belly']);
    expect(writes.techniques.map((row) => row.position_id)).toEqual([
      'knee_on_belly',
      'knee_on_belly',
    ]);
  });

  it('two blank names are two cards, never one; a name of apostrophes gets an id', () => {
    const p = plan(
      proposal(
        'turtle_attack',
        { action: 'new', name: 'Placeholder One', notesMd: '- one' },
        { action: 'new', name: 'Placeholder Two', notesMd: '- two' },
      ),
    );
    const blank = updateEntryInPlan(updateEntryInPlan(p, '0.0', { name: '' }), '0.1', {
      name: '  ',
    });
    expect(apply(blank).techniques.map((write) => [write.id, write.notes_md])).toEqual([
      ['untitled_technique', '- one'],
      ['untitled_technique_2', '- two'],
    ]);
    expect(apply(updateEntryInPlan(p, '0.0', { name: "''" })).techniques[0]?.id).toBe('untitled');
  });
});

describe('review 2026-10-20, round 2: names an apply would repeat', () => {
  const renamed = (p: MergePlan, ...names: [string, string][]): MergePlan =>
    names.reduce((plan, [key, name]) => updateEntryInPlan(plan, key, { name }), p);

  it('a new card named like a reference page waits for a rename, never written beside it', () => {
    const p = plan(
      proposal('guard_passing', { action: 'new', name: 'Passing Basics', notesMd: '- x' }),
    );
    const onPage = renamed(p, ['0.0', 'General Principles']);
    expect(planTotals(onPage, DECK_POSITIONS, CARDS)).toMatchObject({
      renameNeeded: ['0.0'],
      clashes: { '0.0': { name: 'General Principles', pending: false } },
    });
  });

  it('a new card renamed like a review card is not held: said, and the toast names the card', () => {
    const p = plan(
      proposal('half_guard_top', {
        action: 'new',
        name: 'Leg Weave Pass',
        notesMd: '- Weave my leg through',
      }),
    );
    const onCard = renamed(p, ['0.0', 'Knee Cut']);
    const totals = planTotals(onCard, DECK_POSITIONS, CARDS);
    expect(totals.renameNeeded).toEqual([]);
    expect(totals.joins).toEqual({ '0.0': 'Knee Slide' });
    const writes = apply(onCard);
    expect(writes.guarded).toEqual(['Knee Slide']);
    expect(writes.techniques).toEqual([
      expect.objectContaining({ id: 'knee_slide', isNew: false }),
    ]);
  });

  it('two merges renamed to one new name both wait; a merge renamed onto a new card’s name waits', () => {
    const two = plan(
      proposal(
        'half_guard_top',
        { action: 'new', name: 'Knee Slide', notesMd: '- New knee slide detail' },
        { action: 'new', name: 'Tripod Pass', notesMd: '- New tripod detail' },
      ),
    );
    expect(
      planTotals(
        renamed(two, ['0.0', 'Pressure Pass'], ['0.1', 'Pressure Pass']),
        DECK_POSITIONS,
        CARDS,
      ),
    ).toMatchObject({
      renameNeeded: ['0.0', '0.1'],
      clashes: {
        '0.0': { name: 'Pressure Pass', pending: true },
        '0.1': { name: 'Pressure Pass', pending: true },
      },
    });
    const withNew = plan(
      proposal(
        'half_guard_top',
        { action: 'new', name: 'Pressure Pass', notesMd: '- Hips low' },
        { action: 'new', name: 'Long Step', notesMd: '- New long step detail' },
      ),
    );
    expect(
      planTotals(renamed(withNew, ['0.1', 'Pressure Pass']), DECK_POSITIONS, CARDS),
    ).toMatchObject({
      renameNeeded: ['0.1'],
    });
  });

  it('a kept card and a merge renamed to its name both wait', () => {
    const p = plan(
      proposal(
        'closed_guard',
        { action: 'new', name: 'Hip Bump', notesMd: '- Sit up and post' },
        { action: 'new', name: 'Prisoner Choke', notesMd: '- New prisoner detail' },
      ),
    );
    const kept = decideEntry(p, '0.0', 'new', CARDS);
    expect(
      planTotals(
        renamed(kept, ['0.0', 'Sit Up Post'], ['0.1', 'Sit Up Post']),
        DECK_POSITIONS,
        CARDS,
      ).renameNeeded,
    ).toEqual(['0.0', '0.1']);
  });

  it('a rename onto a name the same apply frees is not held', () => {
    const p = plan(
      proposal(
        'half_guard_top',
        { action: 'new', name: 'Long Step', notesMd: '- New long step detail' },
        { action: 'new', name: 'Tripod Pass', notesMd: '- New tripod detail' },
      ),
    );
    expect(
      planTotals(renamed(p, ['0.0', 'Long Step Pass'], ['0.1', 'Long Step']), DECK_POSITIONS, CARDS)
        .renameNeeded,
    ).toEqual([]);
  });
});

describe('review 2026-10-20, round 2: the user’s words', () => {
  it('notes edited on a merge are its whole note: a new card, or past a card deleted since, takes it', () => {
    const p = plan(proposal('half_guard_top', kneeCut));
    // The editor holds the whole note, the lines the card already says too.
    expect(editableNotes(only(p))).toBe(kneeCut.notesMd);
    const whole = `- My line\n${kneeCut.notesMd}`;
    const typed = updateEntryInPlan(p, '0.0', { notesMd: whole });
    // The merge shows (and Apply adds) what the card lacks of it.
    expect(only(typed).notesMd).toBe('- My line\n- Grip the collar and knee');
    expect(only(typed).resolution).toMatchObject({ kind: 'merge', verbatim: false });
    expect(only(decideEntry(typed, '0.0', 'new', CARDS)).notesMd).toBe(whole);
    const gone = CARDS.map((row) => (row.id === 'tripod_pass' ? { ...row, deleted_at: T0 } : row));
    expect(only(decideEntry(typed, '0.0', { goTo: 'tripod_pass' }, gone)).notesMd).toBe(whole);
  });

  it('"add it anyway" is for its own card: re-pointed, the note is checked against the new card', () => {
    const known = "- Win the crossface, then walk around to your opponent's far side";
    const cards = CARDS.map((row) =>
      row.id === 'tripod_pass' ? { ...row, notes_md: known } : row,
    );
    const p = buildMergePlan(
      proposal('half_guard_top', { action: 'new', name: 'Knee Cut', notesMd: known }),
      DECK_POSITIONS,
      cards,
    );
    expect(only(p).resolution.kind).toBe('skip');
    const anyway = updateEntryInPlan(p, '0.0', { accepted: true });
    const moved = only(decideEntry(anyway, '0.0', { goTo: 'tripod_pass' }, cards));
    expect(moved.resolution.kind).toBe('skip');
    expect(moved.accepted).toBe(false);
  });
});

describe('review 2026-10-20, round 3', () => {
  const keptNote: StructureEntry = {
    action: 'new',
    name: 'Knee Cut',
    notesMd: '- Knee cut from the outside, not the knee slide',
  };
  const appendNote: StructureEntry = {
    action: 'append',
    techniqueId: 'knee_slide',
    name: 'Knee Slide',
    notesMd: '- A new standing knee slide detail',
  };

  it('a new card named like a card the same apply renames away is created, in either order', () => {
    for (const order of ['kept first', 'rename first'] as const) {
      const p = plan(
        order === 'kept first'
          ? proposal('half_guard_top', keptNote, appendNote)
          : proposal('half_guard_top', appendNote, keptNote),
      );
      const keptKey = order === 'kept first' ? '0.0' : '0.1';
      const renameKey = order === 'kept first' ? '0.1' : '0.0';
      const kept = decideEntry(p, keptKey, 'new', CARDS);
      const renamed = updateEntryInPlan(kept, renameKey, { name: 'Knee Slide (Standing)' });
      expect(planTotals(renamed, DECK_POSITIONS, CARDS).renameNeeded, order).toEqual([]);
      const writes = apply(renamed);
      expect(writes.guarded, order).toEqual([]);
      expect(
        writes.techniques.map((write) => [write.id, write.name, write.isNew]),
        order,
      ).toEqual(
        expect.arrayContaining([
          ['knee_cut', 'Knee Cut', true],
          ['knee_slide', 'Knee Slide (Standing)', false],
        ]),
      );
    }
  });

  it('a typo fixed in a merge’s note goes to a new card in its place', () => {
    const first = KNEE_SLIDE.notes_md.split('\n')[0] ?? '';
    const note = `${first}\n- Outside cut: step the far foot out first`;
    const p = plan(proposal('half_guard_top', { action: 'new', name: 'Knee Cut', notesMd: note }));
    expect(only(p).notesMd).toBe('- Outside cut: step the far foot out first');
    const fixed = `${first}\n- Outside cut: step the far foot out first (typo fixed)`;
    const typo = updateEntryInPlan(p, '0.0', { notesMd: fixed });
    expect(only(typo).notesMd).toBe('- Outside cut: step the far foot out first (typo fixed)');
    expect(only(decideEntry(typo, '0.0', 'new', CARDS)).notesMd).toBe(fixed);
  });

  it('a position that arrives by sync is the scope of its new cards: a page there holds a repeat', () => {
    const p = buildMergePlan(
      {
        targets: [
          {
            newPosition: { name: 'Far Side', kind: 'position' },
            entries: [{ action: 'new', name: 'Far Side Armbar', notesMd: '- x' }],
          },
        ],
        summary: 's',
      },
      DECK_POSITIONS,
      CARDS,
    );
    const arrived = { ...DECK_POSITIONS[0], id: 'far_side', name: 'Far Side', deleted_at: null };
    const page = card('far_side_armbar', 'far_side', 'Far Side Armbar', 'reference', null, null);
    expect(
      planTotals(
        p,
        [...DECK_POSITIONS, arrived as (typeof DECK_POSITIONS)[number]],
        [...CARDS, page],
      ).renameNeeded,
    ).toEqual(['0.0']);
  });
});

describe('review 2026-10-20, round 5', () => {
  it('the apply guard reads the name a card ends with, however many entries rename it', () => {
    const p = plan(
      proposal(
        'half_guard_top',
        { action: 'append', techniqueId: 'knee_slide', name: 'Knee Slide', notesMd: '- One' },
        { action: 'new', name: 'Leg Weave Pass', notesMd: '- Two' },
        { action: 'append', techniqueId: 'knee_slide', name: 'Knee Slide', notesMd: '- Three' },
      ),
    );
    const named = updateEntryInPlan(
      updateEntryInPlan(updateEntryInPlan(p, '0.0', { name: 'Knee Slide Standing' }), '0.1', {
        name: 'Knee Slide Standing',
      }),
      '0.2',
      { name: 'Knee Slide Kneeling' },
    );
    // The card ends "Kneeling": "Knee Slide Standing" is free, a new card.
    expect(planTotals(named, DECK_POSITIONS, CARDS)).toMatchObject({ renameNeeded: [], joins: {} });
    const writes = apply(named);
    expect(writes.techniques.filter((write) => write.isNew).map((write) => write.name)).toEqual([
      'Knee Slide Standing',
    ]);
    expect(writes.techniques.find((write) => write.id === 'knee_slide')?.name).toBe(
      'Knee Slide Kneeling',
    );
  });

  it('a card only re-cased keeps its "Apply adds the new lines to it" line', () => {
    const p = plan(
      proposal(
        'half_guard_top',
        { action: 'append', techniqueId: 'knee_slide', name: 'Knee Slide', notesMd: '- One' },
        { action: 'new', name: 'Leg Weave Pass', notesMd: '- Two' },
      ),
    );
    const named = updateEntryInPlan(updateEntryInPlan(p, '0.0', { name: 'knee slide' }), '0.1', {
      name: 'Knee Cut',
    });
    expect(planTotals(named, DECK_POSITIONS, CARDS).joins).toEqual({ '0.1': 'knee slide' });
  });
});

describe('round 10: a note keeps its own indents', () => {
  it('a new card from a note indented as a whole: written from its own edge, siblings stay siblings', () => {
    const p = plan(
      proposal('turtle_attack', {
        action: 'new',
        name: 'Clock Choke',
        notesMd: '  - Grip the collar\n  - Walk around\n    - Hips low',
      }),
    );
    expect(apply(p).techniques[0]?.notes_md).toBe('- Grip the collar\n- Walk around\n  - Hips low');
  });
});

describe('round 9: editing a merge edits its whole note', () => {
  it('Apply adds what the live card lacks of the edited note, after a rule when it ends in a section', () => {
    const p = plan(proposal('half_guard_top', kneeCut));
    const edited = updateEntryInPlan(p, '0.0', { notesMd: `${kneeCut.notesMd}\n- Sprawl back` });
    const sectioned = { ...KNEE_SLIDE, notes_md: '### Finish\n- Squeeze the elbows' };
    const live = CARDS.map((row) => (row.id === 'knee_slide' ? sectioned : row));
    expect(apply(edited, live).techniques[0]?.notes_md).toBe(
      `### Finish\n- Squeeze the elbows\n\n---\n\n${kneeCut.notesMd}\n- Sprawl back`,
    );
  });

  it('an edit that leaves nothing new keeps the merge on: nothing added, blanks still filled', () => {
    const p = plan(proposal('half_guard_top', kneeCut));
    const known = "- Win the crossface, then walk around to your opponent's far side";
    const edited = updateEntryInPlan(p, '0.0', { notesMd: known });
    expect(only(edited)).toMatchObject({ notesMd: '', accepted: true });
    expect(only(edited).resolution.kind).toBe('merge');
    const write = apply(edited).techniques[0];
    expect(write?.notes_md).toBe(KNEE_SLIDE.notes_md);
    expect(write?.cue).toBe('Hips low');
  });

  it('a skipped entry edited, then turned on, adds the edited note as it is', () => {
    const repeat: StructureEntry = {
      action: 'new',
      name: 'Knee Slice',
      notesMd: "- Win the crossface, then walk around to your opponent's far side",
    };
    const p = plan(proposal('half_guard_top', repeat));
    expect(only(p).resolution.kind).toBe('skip');
    const edited = updateEntryInPlan(p, '0.0', { notesMd: '- My own version' });
    const anyway = updateEntryInPlan(edited, '0.0', { accepted: true });
    expect(only(anyway)).toMatchObject({
      notesMd: '- My own version',
      resolution: { kind: 'merge', verbatim: true },
    });
    expect(apply(anyway).techniques[0]?.notes_md).toBe(
      `${KNEE_SLIDE.notes_md}\n\n- My own version`,
    );
  });
});

describe('"Keep both" answers become kept pairs (Phase 2)', () => {
  it('a new card the user kept apart is paired with the card it was asked about', () => {
    const p = plan(proposal('closed_guard', { action: 'new', name: 'Hip Bump', notesMd: '- x' }));
    const kept = updateEntryInPlan(decideEntry(p, '0.0', 'new', CARDS), '0.0', {
      name: 'Hip Bump Feint',
    });
    expect(apply(kept).keptApart).toEqual([['hip_bump_feint', 'hip_bump_sweep']]);
    // A plain new card keeps nothing apart.
    expect(
      apply(plan(proposal('turtle_attack', { action: 'new', name: 'Clock Choke', notesMd: '- x' })))
        .keptApart,
    ).toEqual([]);
  });
});

describe('the deck itself: nothing to settle against an untouched real card', () => {
  it('every real card captured again under its own position is never a new card', () => {
    for (const row of DECK_CARDS) {
      const p = buildMergePlan(
        proposal(row.position_id, { action: 'new', name: row.name, notesMd: '- something new' }),
        DECK_POSITIONS,
        DECK_CARDS,
      );
      const resolution = only(p).resolution;
      expect(['merge', 'ask'], row.id).toContain(resolution.kind);
    }
  });
});

describe('review 13: lines the card already has, and a card titled over an indented body', () => {
  const labelled = { ...KNEE_SLIDE, notes_md: '**If he posts:**\n- Kimura grip' };
  const cards = CARDS.map((row) => (row.id === 'knee_slide' ? labelled : row));
  const repeat: StructureEntry = {
    action: 'new',
    name: 'Knee Cut',
    notesMd: '**If he posts:**\n- Kimura grip\n- Armbar',
  };

  it('a merge tells the lines it repeats, so what is new reads in place, from the new ones', () => {
    const entry = only(plan(proposal('half_guard_top', repeat), cards));
    expect(entry.notesMd).toBe('**If he posts:**\n- Armbar');
    expect(entry.covered).toEqual(['- Kimura grip']);
    expect(entry.repeated).toEqual(['**If he posts:**']);
    expect(entry.elsewhere).toEqual([]);
  });

  it('Apply writes after a card whose own title heads an indented body: its lines stay put', () => {
    const titled = {
      ...KNEE_SLIDE,
      notes_md: '## Knee Slide\n  ## Grips\n  - Collar\n  ### Detail\n  - Thumb in',
    };
    const deck = CARDS.map((row) => (row.id === 'knee_slide' ? titled : row));
    const p = plan(
      proposal('half_guard_top', { action: 'new', name: 'Knee Cut', notesMd: '- Hips low' }),
      deck,
    );
    const write = apply(p, deck).techniques.find((row) => row.id === 'knee_slide');
    expect(write?.notes_md).toContain('Hips low');
    expect(novelNotes(titled.notes_md, write?.notes_md ?? '', ['Knee Slide']).novel).toBe('');
  });
});

describe('the AI’s own add and update (dedup eval, 2026-10-21)', () => {
  const kimuraIntoArmbar: StructureEntry = {
    action: 'append',
    name: 'Kimura from Mount',
    techniqueId: 'armbar_from_mount',
    notesMd: '- When they push your chest, catch the wrist\n- Figure four and turn to the side',
    reason: 'This is a kimura setup from mount, distinct from the armbar.',
  };

  it('the AI’s add onto a card of its position goes in, with its reason (review 17: no name guard)', () => {
    // A name check cannot see the AI's mistake once it names the note after the
    // card, and asked about legitimate adds otherwise: the preview shows where
    // each note goes and why.
    const entry = only(plan(proposal('mount', kimuraIntoArmbar)));
    expect(entry.resolution).toMatchObject({
      kind: 'merge',
      by: 'ai',
      reason: 'This is a kimura setup from mount, distinct from the armbar.',
    });
    expect(
      planTotals(plan(proposal('mount', kimuraIntoArmbar)), DECK_POSITIONS, CARDS),
    ).toMatchObject({ questions: 0 });
  });

  it('the same name, or the card filed at the move’s other end, still goes in on its own', () => {
    const same = only(
      plan(
        proposal('mount', {
          ...kimuraIntoArmbar,
          name: 'Armbar from Mount',
          notesMd: '- Pinch the knees',
        }),
      ),
    );
    expect(same.resolution).toMatchObject({ kind: 'merge', by: 'ai' });
  });

  it('an update that would delete the card’s lines adds its lines instead', () => {
    const update: StructureEntry = {
      action: 'update',
      name: 'Triangle Escape',
      techniqueId: 'triangle_escape',
      notesMd:
        '- **Early:** ear on the shoulder and posture up\n- **When it is locked:** stack them and step around',
      reason: 'Adds specific mechanics for early and locked triangle defenses.',
    };
    const p = plan(proposal('escapes', update));
    const entry = only(p);
    expect(entry.action).toBe('append');
    expect(entry.resolution).toMatchObject({ kind: 'merge', by: 'ai' });
    const live = CARDS.find((row) => row.id === 'triangle_escape');
    const write = apply(p).techniques.find((row) => row.id === 'triangle_escape');
    // Every line the card had is still there, and the new ones are added.
    for (const line of (live?.notes_md ?? '').split('\n')) expect(write?.notes_md).toContain(line);
    expect(write?.notes_md).toContain('stack them and step around');
  });

  it('Apply never replaces lines the card gained since the preview', () => {
    const atPreview = CARDS.map((row) =>
      row.id === 'triangle_escape' ? { ...row, notes_md: '' } : row,
    );
    const p = plan(
      proposal('escapes', {
        action: 'update',
        name: 'Triangle Escape',
        techniqueId: 'triangle_escape',
        notesMd: '- Hips low before the pass\n- Head on the near side',
      }),
      atPreview,
    );
    expect(only(p).resolution.kind).toBe('update');
    // Another device writes a line before Apply.
    const atApply = CARDS.map((row) =>
      row.id === 'triangle_escape' ? { ...row, notes_md: '- Grip the far sleeve first' } : row,
    );
    const write = apply(p, atApply).techniques.find((row) => row.id === 'triangle_escape');
    expect(write?.notes_md).toContain('- Grip the far sleeve first');
    expect(write?.notes_md).toContain('- Head on the near side');
  });

  it('an update after an append of the same note keeps what the append wrote', () => {
    const live = CARDS.find((row) => row.id === 'triangle_escape');
    const p = plan(
      proposal(
        'escapes',
        {
          action: 'append',
          name: 'Triangle Escape',
          techniqueId: 'triangle_escape',
          notesMd: '- Catch the near wrist when they frame',
        },
        {
          action: 'update',
          name: 'Triangle Escape',
          techniqueId: 'triangle_escape',
          notesMd: `${live?.notes_md ?? ''}\n- Figure four and step over the head`,
        },
      ),
    );
    const write = apply(p).techniques.find((row) => row.id === 'triangle_escape');
    expect(write?.notes_md).toContain('- Catch the near wrist when they frame');
    expect(write?.notes_md).toContain('- Figure four and step over the head');
  });

  it('an AI add named in the user’s own words goes in; a page is never asked about', () => {
    const cross = only(
      plan(
        proposal('mount', {
          action: 'append',
          name: 'Cross Choke',
          techniqueId: 'cross_collar_choke',
          notesMd: '- Thumbs in, wrists turned',
          reason: 'Cross Choke is the same move as Cross Collar Choke.',
        }),
      ),
    );
    expect(cross.resolution).toMatchObject({ kind: 'merge', by: 'ai' });
    const page = only(
      plan(
        proposal('guard_passing', {
          action: 'append',
          name: 'Pants Grip',
          techniqueId: 'specific_grips',
          notesMd: '- Grip the pants at the knee',
        }),
      ),
    );
    expect(page.resolution.kind).toBe('merge');
  });

  it('a shortened name, or a page the AI chose, keeps the AI’s card', () => {
    const shortened = only(
      plan(
        proposal('escapes', {
          action: 'append',
          name: 'Triangle Escape',
          techniqueId: 'staircase_triangle_escape',
          notesMd: '- Step the far leg up the stairs',
          reason: 'Adds a step to the staircase escape.',
        }),
      ),
    );
    expect(shortened.resolution).toMatchObject({ kind: 'merge', by: 'ai' });
    expect(shortened.existing?.id).toBe('staircase_triangle_escape');
    const page = only(
      plan(
        proposal('headquarters', {
          action: 'append',
          name: 'Knee Slide',
          techniqueId: 'additional_hq_tips',
          notesMd: '- Keep the knee heavy on the thigh',
        }),
      ),
    );
    expect(page.existing?.id).toBe('additional_hq_tips');
  });

  it('a correction the app can only add never overwrites the card’s trigger or cue', () => {
    const live = CARDS.find((row) => row.id === 'triangle_escape');
    const p = plan(
      proposal('escapes', {
        action: 'update',
        name: 'Triangle Escape',
        techniqueId: 'triangle_escape',
        notesMd: '- **Early:** ear on the shoulder and posture up',
        metadata: { trigger: 'When they lock the triangle', cue: 'Posture' },
      }),
    );
    const entry = only(p);
    expect(entry.action).toBe('append');
    expect(entry.trigger).toBe(live?.trigger ?? null);
    const write = apply(p).techniques.find((row) => row.id === 'triangle_escape');
    expect(write?.trigger).toBe(live?.trigger ?? null);
  });

  it('"A new card" on an add named for its card takes the name of its ### line', () => {
    const p = plan(
      proposal('half_guard_top', {
        action: 'append',
        name: 'Knee Slide',
        techniqueId: 'knee_slide',
        notesMd: '### Against a Knee Shield\n- Walk the knee over the shin first',
      }),
    );
    const decided = only(decideEntry(p, only(p).key, 'new', CARDS));
    expect(decided.name).toBe('Against a Knee Shield');
    expect(
      planTotals(decideEntry(p, only(p).key, 'new', CARDS), DECK_POSITIONS, CARDS),
    ).toMatchObject({ renameNeeded: [] });
  });

  it('named as its own card, filed under another position: a question, never the look-alike there', () => {
    const entry = only(
      plan(
        proposal('north_south', {
          action: 'append',
          name: 'Kimura',
          techniqueId: 'kimura',
          notesMd: '- They reach across to frame: catch the near wrist',
          reason: 'Same move from Side Control Top.',
        }),
      ),
    );
    expect(entry.resolution).toMatchObject({ kind: 'ask', why: 'other-position' });
    expect(entry.resolution.kind === 'ask' ? entry.resolution.match.id : null).toBe('kimura');
  });

  it('a name that is another card of the position goes into that card', () => {
    const entry = only(
      plan(
        proposal('mount', {
          ...kimuraIntoArmbar,
          name: 'Americana',
          notesMd: '- Paintbrush the wrist to the mat',
        }),
      ),
    );
    expect(entry.resolution).toMatchObject({ kind: 'merge', by: 'exact' });
    expect(entry.existing?.id).toBe('americana');
  });

  it('an update that drops a repeated step is added, not a replace', () => {
    const steps = CARDS.map((row) =>
      row.id === 'triangle_escape'
        ? { ...row, notes_md: '- Hips up\n- Come up on the elbow\n- Hips up' }
        : row,
    );
    const p = plan(
      proposal('escapes', {
        action: 'update',
        name: 'Triangle Escape',
        techniqueId: 'triangle_escape',
        notesMd: '- Hips up\n- Come up on the elbow\n- Switch the hips',
      }),
      steps,
    );
    expect(only(p).action).toBe('append');
  });

  it('"A new card" takes a ### line only when it names a variation of the card here', () => {
    const named = (notesMd: string): string => {
      const p = plan(
        proposal('half_guard_top', {
          action: 'append',
          name: 'Knee Slide',
          techniqueId: 'knee_slide',
          notesMd,
        }),
      );
      return only(decideEntry(p, only(p).key, 'new', CARDS)).name;
    };
    expect(named('### Underhook Variation ###\n- Underhook first')).toBe('Underhook Variation');
    expect(named('### **Underhook Variation**\n- Underhook first')).toBe('Underhook Variation');
    expect(named('### Setup\n- Grip the pants')).toBe('Knee Slide');
    expect(named('### If they flatten out\n- Walk up')).toBe('Knee Slide');
    // Another position's card: its ### line names nothing here.
    const cross = plan(
      proposal('north_south', {
        action: 'append',
        name: 'Kimura',
        techniqueId: 'kimura',
        notesMd: '### Far-Side Grip\n- Reach over the far arm',
      }),
    );
    expect(only(decideEntry(cross, only(cross).key, 'new', CARDS)).name).toBe('Kimura');
  });

  it('an update the user trims replaces the notes, while the card is as at the preview', () => {
    const live = CARDS.find((row) => row.id === 'triangle_escape');
    const lines = (live?.notes_md ?? '').split('\n');
    const restated = `${lines.join('\n')}\n- Keep the elbow in`;
    const p = plan(
      proposal('escapes', {
        action: 'update',
        name: 'Triangle Escape',
        techniqueId: 'triangle_escape',
        notesMd: restated,
      }),
    );
    expect(only(p).resolution.kind).toBe('update');
    // The user takes the last of the card's lines out of the update.
    const trimmed = [...lines.slice(0, -1), '- Keep the elbow in'].join('\n');
    const edited = updateEntryInPlan(p, only(p).key, { notesMd: trimmed });
    const write = apply(edited).techniques.find((row) => row.id === 'triangle_escape');
    expect(write?.notes_md).toBe(trimmed);
    // A line written since the preview is still never taken out.
    const since = CARDS.map((row) =>
      row.id === 'triangle_escape'
        ? { ...row, notes_md: `${row.notes_md}\n- Another device` }
        : row,
    );
    expect(
      apply(edited, since).techniques.find((row) => row.id === 'triangle_escape')?.notes_md,
    ).toContain('- Another device');
  });

  // The house format (SPEC §6, §10): the Worker hands back every capture
  // tidied (formatProposalNotes), while a card written before may not be yet.
  const untidy = (notes: string): TechniqueRow[] =>
    CARDS.map((row) => (row.id === 'triangle_escape' ? { ...row, notes_md: notes } : row));
  const UNTIDY = '- If he posts: frame\n- Hips up';
  const relaid = '- **If he posts:** frame\n- Hips up\n- Keep the elbow in';

  it("an update that only re-lays an untidy card's lines (the house format) still replaces it", () => {
    const p = plan(
      proposal('escapes', {
        action: 'update',
        name: 'Triangle Escape',
        techniqueId: 'triangle_escape',
        notesMd: relaid,
      }),
      untidy(UNTIDY),
    );
    expect(only(p).resolution.kind).toBe('update');
    expect(
      apply(p, untidy(UNTIDY)).techniques.find((row) => row.id === 'triangle_escape')?.notes_md,
    ).toBe(relaid);
  });

  it('a card tidied between the preview and Apply still takes the update', () => {
    const p = plan(
      proposal('escapes', {
        action: 'update',
        name: 'Triangle Escape',
        techniqueId: 'triangle_escape',
        notesMd: relaid,
      }),
      untidy(UNTIDY),
    );
    // Library → Check formatting tidied the card on another device since.
    const tidied = untidy('- **If he posts:** frame\n- Hips up');
    expect(apply(p, tidied).techniques.find((row) => row.id === 'triangle_escape')?.notes_md).toBe(
      relaid,
    );
  });

  it('a layout difference never hides a lost line: dropping a repeated step stays an add', () => {
    const p = plan(
      proposal('escapes', {
        action: 'update',
        name: 'Triangle Escape',
        techniqueId: 'triangle_escape',
        notesMd: '- **If he posts:** frame',
      }),
      untidy('- If he posts: frame\n- If he posts: frame'),
    );
    expect(only(p).action).toBe('append');
  });

  it('an update that keeps every line of the card still replaces its notes', () => {
    const live = CARDS.find((row) => row.id === 'triangle_escape');
    const notesMd = `${live?.notes_md ?? ''}\n- Keep the elbow in`;
    const p = plan(
      proposal('escapes', {
        action: 'update',
        name: 'Triangle Escape',
        techniqueId: 'triangle_escape',
        notesMd,
      }),
    );
    expect(only(p).resolution.kind).toBe('update');
    expect(apply(p).techniques.find((row) => row.id === 'triangle_escape')?.notes_md).toBe(notesMd);
  });
});
