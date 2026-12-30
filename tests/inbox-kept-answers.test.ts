/**
 * A preview left half-checked (SPEC §7 Inbox): your answers are kept, not the
 * preview they made. Opened again, it is built from the cards as they are now,
 * and each answer is given again where it still fits: a card that came since
 * is asked about, and what you typed is never lost.
 */
import { describe, expect, it } from 'vitest';
import {
  buildApplyPlan,
  buildMergePlan,
  decideEntry,
  planTotals,
  updateEntryInPlan,
  type EntryChoice,
  type MergeEntryDraft,
  type MergePlan,
} from '../src/app/screens/inbox/inboxLogic';
import { dropAnswers, keepAnswers, openPreview } from '../src/app/screens/inbox/keptAnswers';
import type {
  InboxItemRow,
  StructureEntry,
  StructureProposal,
  TechniqueRow,
} from '../src/shared/types';
import { card, DECK_CARDS, DECK_POSITIONS } from './helpers/dedupDeck';

const NOTE = {
  id: 'n1',
  raw_text: 'The note',
  source: 'typed',
  status: 'proposed',
  proposal_json: '{"v":1}',
  created_at: '2026-12-01T10:00:00.000Z',
  updated_at: '2026-12-01T10:00:00.000Z',
  deleted_at: null,
} as const satisfies InboxItemRow;

const HOME = 'half_guard_top';
const KNEE_SLIDE = {
  ...card('knee_slide', HOME, 'Knee Slide', 'pass', null, null),
  notes_md: '- Drop the knee',
};
const LEG_DRAG = {
  ...card('leg_drag', HOME, 'Leg Drag', 'pass', null, null),
  notes_md: '- Pull the leg across',
};

/** What you do on the preview; on its first entry, unless you say which. */
type Act = Partial<MergeEntryDraft> | { choose: EntryChoice };
type ActOn = Act | readonly [key: string, act: Act];

const entriesIn = (plan: MergePlan): MergeEntryDraft[] => plan.targets.flatMap((t) => t.entries);

/** A preview built from `before`, acted on, left, and opened again over `after`. */
function leftAndBack(
  proposal: StructureProposal,
  before: readonly TechniqueRow[],
  acts: readonly ActOn[],
  after: readonly TechniqueRow[],
): { left: MergePlan; again: MergePlan } {
  dropAnswers(NOTE.id);
  const { built } = openPreview(NOTE, proposal, DECK_POSITIONS, before);
  let left = built;
  // As the screen keeps it: as it opens, then at each change.
  keepAnswers(NOTE, { built, plan: left });
  for (const on of acts) {
    const [key, act] = Array.isArray(on) ? (on as [string, Act]) : ['0.0', on as Act];
    left =
      'choose' in act
        ? decideEntry(left, key, act.choose, before)
        : updateEntryInPlan(left, key, act);
    keepAnswers(NOTE, { built, plan: left });
  }
  const opened = openPreview(NOTE, proposal, DECK_POSITIONS, after);
  // Left once more, with nothing done on it: the same again.
  keepAnswers(NOTE, opened);
  expect(openPreview(NOTE, proposal, DECK_POSITIONS, after).plan).toEqual(opened.plan);
  dropAnswers(NOTE.id);
  // With the same cards, leaving changes nothing at all.
  if (after === before) expect(opened.plan).toEqual(left);
  return { left, again: opened.plan };
}

/** Several visits: what you do on each, then the cards as they are when you come back. */
function visits(
  proposal: StructureProposal,
  first: readonly TechniqueRow[],
  ...each: readonly (readonly [acts: readonly Act[], after: readonly TechniqueRow[]])[]
): MergePlan {
  dropAnswers(NOTE.id);
  let cards = first;
  let opened = openPreview(NOTE, proposal, DECK_POSITIONS, cards);
  keepAnswers(NOTE, opened);
  for (const [acts, after] of each) {
    for (const act of acts) {
      const plan: MergePlan =
        'choose' in act
          ? decideEntry(opened.plan, '0.0', act.choose, cards)
          : updateEntryInPlan(opened.plan, '0.0', act);
      opened = { ...opened, plan };
      keepAnswers(NOTE, opened);
    }
    cards = after;
    opened = openPreview(NOTE, proposal, DECK_POSITIONS, cards);
    keepAnswers(NOTE, opened);
  }
  dropAnswers(NOTE.id);
  return opened.plan;
}

const noteOf = (...entries: StructureEntry[]): StructureProposal => ({
  targets: [{ positionId: HOME, entries }],
  summary: '',
});

/** The one entry of a preview, left and opened again. */
function reopened(
  entry: StructureEntry,
  before: readonly TechniqueRow[],
  acts: readonly Act[],
  after: readonly TechniqueRow[],
): MergeEntryDraft {
  const [again] = entriesIn(leftAndBack(noteOf(entry), before, acts, after).again);
  if (again === undefined) throw new Error('no entry');
  return again;
}

const NEW: StructureEntry = { action: 'new', name: 'Leg Drag', notesMd: '- Pull the leg across' };
const ADD: StructureEntry = {
  action: 'append',
  techniqueId: 'knee_slide',
  name: 'Knee Slide',
  notesMd: '- Pin the hip',
};
const OFF = { accepted: false };
const ON = { accepted: true };

describe('the same cards: the preview is as you left it', () => {
  it.each<[string, StructureEntry, readonly TechniqueRow[], readonly Act[]]>([
    ['left out', NEW, [KNEE_SLIDE], [OFF]],
    ['out and in again', NEW, [KNEE_SLIDE], [OFF, ON]],
    [
      'typed in, field after field',
      NEW,
      [KNEE_SLIDE],
      [{ name: 'Leg Drag to Back' }, { notesMd: '- Mine' }, { trigger: 'They turn away' }],
    ],
    ['into a card, its notes edited', ADD, [KNEE_SLIDE], [{ notesMd: '- Pin the far hip' }]],
    ['a skipped one added anyway', { ...ADD, notesMd: '- Drop the knee' }, [KNEE_SLIDE], [ON]],
    [
      'added anyway, then out',
      { ...ADD, notesMd: '- Drop the knee' },
      [KNEE_SLIDE],
      [ON, { notesMd: '- Drop it slowly' }, OFF],
    ],
    [
      'asked, the same card',
      { ...NEW, name: 'Leg Drag Pass' },
      [LEG_DRAG],
      [{ choose: { goTo: 'leg_drag' } }, { notesMd: '- Pin it' }],
    ],
    [
      'asked, a new card, renamed',
      { ...NEW, name: 'Leg Drag Pass' },
      [LEG_DRAG],
      [{ choose: 'new' }, { name: 'Leg Drag to Back' }],
    ],
    [
      'to a card, and back to a new one',
      { ...NEW, name: 'Leg Drag Pass' },
      [LEG_DRAG],
      [{ choose: { goTo: 'leg_drag' } }, { choose: 'new' }],
    ],
  ])('%s', (_, entry, deck, acts) => {
    reopened(entry, deck, acts, deck);
  });
});

describe('a card came since', () => {
  it('one that may be the same move is asked about, whatever you had touched', () => {
    const entry = { ...NEW, name: 'Leg Drag Pass' };
    for (const acts of [[], [OFF, ON], [{ trigger: 'They turn away' }]] as const) {
      const again = reopened(entry, [KNEE_SLIDE], acts, [KNEE_SLIDE, LEG_DRAG]);
      expect(again.resolution).toMatchObject({ kind: 'ask', match: { id: 'leg_drag' } });
      expect(again.accepted).toBe(true);
    }
    // What you typed for it is still there, under the question.
    const typed = reopened(entry, [], [{ trigger: 'They turn away' }], [LEG_DRAG]);
    expect(typed.trigger).toBe('They turn away');
    expect(reopened(entry, [], [OFF], [LEG_DRAG]).accepted).toBe(false);
  });

  it('one of the same name takes your words as it took the AI’s: what it lacks of them', () => {
    const words = { notesMd: '- Pull the leg across\n- Hide the far arm', cue: 'Hip to hip' };
    const again = reopened(NEW, [], [words], [LEG_DRAG]);
    expect(again.resolution).toMatchObject({ kind: 'merge', by: 'exact' });
    expect(again).toMatchObject({ name: 'Leg Drag', notesMd: '- Hide the far arm' });
    expect(again.cue).toBe('Hip to hip');
    // Its own fields are never written over.
    const full = { ...LEG_DRAG, cue: 'Knees together' };
    expect(reopened(NEW, [], [words], [full]).cue).toBe('Knees together');
  });

  it('but an entry you named yourself is checked by that name, and is nobody’s “different” yet', () => {
    const own = reopened(NEW, [], [{ name: 'Leg Drag to Back' }], [LEG_DRAG]);
    expect(own).toMatchObject({ action: 'new', name: 'Leg Drag to Back', existing: null });
    // You never saw that card: you did not say it differs from it.
    expect(own.resolution.kind).toBe('create');
    const near = leftAndBack(noteOf(NEW), [], [{ name: 'Leg Drag Pass' }], [LEG_DRAG]).again;
    expect(entriesIn(near)[0]).toMatchObject({ name: 'Leg Drag Pass', existing: null });
    expect(entriesIn(near)[0]?.resolution).toMatchObject({
      kind: 'ask',
      match: { id: 'leg_drag' },
    });
    // Only its capitals changed: it is that card, and Apply does not wait for another name.
    const same = leftAndBack(
      noteOf({ ...NEW, name: 'leg drag' }),
      [],
      [{ name: 'Leg Drag' }, { notesMd: '- Hide the far arm' }],
      [LEG_DRAG],
    ).again;
    expect(entriesIn(same)[0]?.resolution).toMatchObject({ kind: 'merge', by: 'exact' });
    for (const plan of [near, same]) {
      expect(planTotals(plan, DECK_POSITIONS, [LEG_DRAG]).renameNeeded).toEqual([]);
      expect(buildApplyPlan(plan, DECK_POSITIONS, [LEG_DRAG]).keptApart).toEqual([]);
    }
  });
});

describe('the card it goes into changed', () => {
  it('it says all of it now: skipped, and an old switch does not add it twice', () => {
    const said = { ...KNEE_SLIDE, notes_md: '- Drop the knee\n- Pin the hip' };
    const again = reopened(ADD, [KNEE_SLIDE], [OFF, ON], [said]);
    expect(again).toMatchObject({ accepted: false, resolution: { kind: 'skip' } });
    // More of your own in it: that is still to add.
    const more = [{ notesMd: '- Pin the hip\n- Hide the far arm' }];
    expect(reopened(ADD, [KNEE_SLIDE], more, [said])).toMatchObject({
      accepted: true,
      notesMd: '- Hide the far arm',
      resolution: { kind: 'merge' },
    });
  });

  it('it is shown as it is now, your answer and your words kept', () => {
    const entry = { ...NEW, name: 'Leg Drag Pass', notesMd: '- Pin the hip' };
    const edited = { ...LEG_DRAG, notes_md: '- Pull the leg across\n- Look away' };
    const acts = [{ choose: { goTo: 'leg_drag' } }, { cue: 'Hip to hip' }];
    const again = reopened(entry, [LEG_DRAG], acts, [edited]);
    expect(again.existing?.notes_md).toBe(edited.notes_md);
    expect(again.resolution).toMatchObject({ kind: 'merge', by: 'you' });
    expect(again.cue).toBe('Hip to hip');
  });

  it('it is gone: a new card with your words, all of them', () => {
    const gone = { ...KNEE_SLIDE, deleted_at: '2026-12-02T10:00:00.000Z' };
    const words = {
      name: 'Knee Slide Pass',
      notesMd: '- Pin the far hip',
      trigger: 'They flatten out',
    };
    const again = reopened(ADD, [KNEE_SLIDE], [words], [gone]);
    expect(again).toMatchObject({ action: 'new', existing: null, ...words });
    // Its own words now: "A new card" and a pick of another one keep them.
    expect(again.proposed).toMatchObject(words);
    const asked = { ...NEW, name: 'Leg Drag Pass' };
    const drag = { ...LEG_DRAG, deleted_at: '2026-12-02T10:00:00.000Z' };
    for (const choose of ['new', { goTo: 'leg_drag' }] as const) {
      expect(reopened(asked, [LEG_DRAG], [{ choose }], [drag]).resolution.kind).toBe('create');
    }
  });

  it('what it was given since is never written over by what you had typed there', () => {
    const typed = [{ trigger: 'They flatten out' }];
    const filled = { ...KNEE_SLIDE, trigger: 'The knee shield is weak' };
    const again = leftAndBack(noteOf(ADD), [KNEE_SLIDE], typed, [filled]).again;
    expect(entriesIn(again)[0]?.trigger).toBe('The knee shield is weak');
    const [write] = buildApplyPlan(again, DECK_POSITIONS, [filled]).techniques;
    expect(write?.trigger).toBe('The knee shield is weak');
    // Something else of it changed: your When stands.
    const cued = { ...KNEE_SLIDE, cue: 'Hip to hip' };
    expect(reopened(ADD, [KNEE_SLIDE], typed, [cued])).toMatchObject({
      trigger: 'They flatten out',
      cue: 'Hip to hip',
    });
    // Made a reference page since: a type you picked does not undo it.
    const page = { ...KNEE_SLIDE, type: 'reference' };
    expect(reopened(ADD, [KNEE_SLIDE], [{ type: 'sweep' }], [page]).type).toBe('reference');
  });

  it('nor by words for a new card: the card it was asked about has come to its position', () => {
    // The AI added it to a card of another position: "Same card as …?", and you typed meanwhile.
    const there = { ...KNEE_SLIDE, position_id: 'mount', trigger: 'The knee shield is weak' };
    const words = [{ trigger: 'They flatten out' }, { cue: 'Hip to hip' }];
    expect(leftAndBack(noteOf(ADD), [there], words, [there]).again).toMatchObject({
      targets: [{ entries: [{ resolution: { kind: 'ask', why: 'other-position' } }] }],
    });
    const here = { ...there, position_id: HOME };
    expect(reopened(ADD, [there], words, [here])).toMatchObject({
      existing: here,
      trigger: 'The knee shield is weak',
      cue: 'Hip to hip',
    });
  });

  it('it says all of it now, but not the field you filled: that is still to add', () => {
    const said = { ...KNEE_SLIDE, notes_md: '- Drop the knee\n- Pin the hip' };
    const again = leftAndBack(
      noteOf(ADD),
      [KNEE_SLIDE],
      [{ trigger: 'They flatten out' }],
      [said],
    ).again;
    expect(entriesIn(again)[0]).toMatchObject({ accepted: true, notesMd: '' });
    expect(buildApplyPlan(again, DECK_POSITIONS, [said]).techniques).toMatchObject([
      { trigger: 'They flatten out', notes_md: said.notes_md },
    ]);
  });

  it('an update that would take a line out by now: your words go in all the same', () => {
    const update: StructureEntry = {
      ...ADD,
      action: 'update',
      notesMd: '- Drop the knee\n- Pin the hip',
    };
    const acts = [{ cue: 'Hip to hip' }, { notesMd: '- Drop the knee\n- Pin the far hip' }];
    const more = { ...KNEE_SLIDE, notes_md: '- Drop the knee\n- Look away' };
    expect(reopened(update, [KNEE_SLIDE], acts, [more])).toMatchObject({
      action: 'append',
      notesMd: '- Pin the far hip',
      cue: 'Hip to hip',
    });
    // Nothing of its notes changed: it is an update still, with your own cuts.
    const cued = { ...KNEE_SLIDE, trigger: 'They flatten out' };
    expect(reopened(update, [KNEE_SLIDE], [{ notesMd: '- Pin it' }], [cued])).toMatchObject({
      action: 'update',
      notesMd: '- Pin it',
      trigger: 'They flatten out',
    });
  });

  it('what you left as an addition is one still: it never takes the place of the card’s notes', () => {
    const rewrite: StructureEntry = {
      ...ADD,
      action: 'update',
      notesMd: '- Drop the knee\n- Pin the hip\n- Look away',
    };
    const written = (before: string, acts: readonly Act[], after: string): string | undefined => {
      const now = { ...KNEE_SLIDE, notes_md: after };
      const { again } = leftAndBack(noteOf(rewrite), [{ ...KNEE_SLIDE, notes_md: before }], acts, [
        now,
      ]);
      return buildApplyPlan(again, DECK_POSITIONS, [now]).techniques[0]?.notes_md;
    };
    const short = '- Drop the knee\n- Pin the hip';
    // The rewrite left "Stay low" out, so it came as what it adds. The card has let go of it since.
    expect(written(`${short}\n- Stay low`, [{ notesMd: '- Look at the wall' }], short)).toBe(
      `${short}\n\n- Look at the wall`,
    );
    // The card said it all: added anyway, and cut short.
    const all = `${rewrite.notesMd}\n- Stay low`;
    expect(written(all, [ON, { notesMd: '- Look at the wall' }], short)).toBe(
      `${short}\n\n- Look at the wall`,
    );
    // A rewrite, with a line you cut: the card was given that line since, and keeps it.
    const cut = [{ notesMd: '- Drop the knee\n- Look away' }];
    expect(written('- Drop the knee', cut, short)).toBe(`${short}\n\n- Look away`);
  });

  it('nor by what you took out: the AI’s word for it does not come back either', () => {
    const cued: StructureEntry = { ...ADD, metadata: { cue: 'Hips low' } };
    const since = { ...KNEE_SLIDE, cue: 'Knees together' };
    for (const cue of [null, 'Chest down']) {
      const again = leftAndBack(noteOf(cued), [KNEE_SLIDE], [{ cue }], [since]).again;
      expect(entriesIn(again)[0]?.cue).toBe('Knees together');
      const [write] = buildApplyPlan(again, DECK_POSITIONS, [since]).techniques;
      expect(write?.cue).toBe('Knees together');
    }
    // It says all of the note, and has that field: nothing of yours is left to add.
    const said = { ...since, notes_md: '- Drop the knee\n- Pin the hip' };
    const again = reopened(cued, [KNEE_SLIDE], [{ cue: 'Chest down' }], [said]);
    expect(again).toMatchObject({ accepted: false, resolution: { kind: 'skip' } });
  });

  it('left out when it had only your field to add, it stays out, whatever the card becomes', () => {
    const said = { ...KNEE_SLIDE, notes_md: '- Drop the knee\n- Pin the hip' };
    const gone = { ...said, deleted_at: '2026-12-02T10:00:00.000Z' };
    for (const since of [said, { ...said, name: 'Knee Slide Pass' }, gone]) {
      const again = visits(
        noteOf(ADD),
        [KNEE_SLIDE],
        [[{ trigger: 'They flatten out' }], [said]],
        [[OFF], [since]],
      );
      expect(entriesIn(again)[0]?.accepted).toBe(false);
      expect(buildApplyPlan(again, DECK_POSITIONS, [since]).techniques).toEqual([]);
    }
  });

  it('one you sent it to is among its choices still, renamed or moved', () => {
    const asked = { ...NEW, name: 'Leg Drag Pass' };
    const sent = [{ choose: { goTo: 'leg_drag' } }];
    const renamed = { ...LEG_DRAG, name: 'Toreando', notes_md: '- Both pants' };
    const moved = { ...LEG_DRAG, position_id: 'mount', notes_md: '- Both pants' };
    const labels = [renamed, moved].map((now) => {
      const again = reopened(asked, [LEG_DRAG], sent, [now]);
      expect(again.existing?.id).toBe('leg_drag');
      return again.choices.find(({ id }) => id === 'leg_drag')?.label;
    });
    expect(labels).toEqual(['Toreando', 'Leg Drag · Mount']);
  });

  it('“A new card” holds against every card you had it beside, and against no other', () => {
    const touched = { ...KNEE_SLIDE, cue: 'Hip to hip' };
    const detour = [{ choose: { goTo: 'leg_drag' } }, { choose: 'new' }] as const;
    // It went into Knee Slide, then into Leg Drag, then into none.
    const again = reopened(ADD, [KNEE_SLIDE, LEG_DRAG], detour, [touched, LEG_DRAG]);
    expect(again).toMatchObject({ action: 'new', existing: null, name: 'Knee Slide' });
    expect(again.resolution).toMatchObject({ kind: 'kept', from: { id: 'leg_drag' } });
    // A new one all along, set apart from a card it had gone into: said still.
    const other = { ...NEW, name: 'Toreando', notesMd: '- Both pants' };
    const pants = { ...LEG_DRAG, notes_md: '- Both pants\n- Look away' };
    const apart = reopened(other, [LEG_DRAG], detour, [pants]);
    expect(apart.resolution).toMatchObject({ kind: 'kept', from: pants });
    // The very card came since: you have not seen that one.
    const came = { ...LEG_DRAG, id: 'toreando', name: 'Toreando' };
    expect(reopened(other, [LEG_DRAG], detour, [LEG_DRAG, came]).existing?.id).toBe('toreando');
  });

  it('nor against one that came while it went into another: you have not been asked about it', () => {
    const asked = { ...NEW, name: 'Leg Drag Pass' };
    const came = { ...LEG_DRAG, id: 'came', name: 'Leg Drag Pass' };
    const gone = { ...LEG_DRAG, deleted_at: '2026-12-02T10:00:00.000Z' };
    const again = visits(
      noteOf(asked),
      [LEG_DRAG],
      [[{ choose: { goTo: 'leg_drag' } }], [LEG_DRAG, came]],
      [[{ choose: 'new' }], [gone, came]],
    );
    // It is one of today's own cards by its name: never "you said it differs from it".
    expect(entriesIn(again)[0]).toMatchObject({ existing: { id: 'came' } });
  });

  it('an answer was about one card: when it is gone, another one is asked about', () => {
    const asked = { ...NEW, name: 'Leg Drag Pass' };
    const other = { ...LEG_DRAG, id: 'leg_drag_2', name: 'Leg Drag' };
    const drag = { ...LEG_DRAG, deleted_at: '2026-12-02T10:00:00.000Z' };
    for (const choose of ['new', { goTo: 'leg_drag' }] as const) {
      const again = reopened(asked, [LEG_DRAG], [{ choose }], [drag, other]);
      expect(again.resolution).toMatchObject({ kind: 'ask', match: { id: 'leg_drag_2' } });
    }
  });
});

describe('one move said twice in the note', () => {
  const twice: StructureEntry[] = [
    { ...NEW, notesMd: '- Pin the hip' },
    { ...NEW, notesMd: '- Hide the far arm' },
  ];

  it('left out as one, it stays out whole when a card of that name came', () => {
    const { left, again } = leftAndBack(noteOf(...twice), [], [OFF], [LEG_DRAG]);
    expect(entriesIn(left)).toMatchObject([{ folded: 1 }]);
    expect(entriesIn(again)).toMatchObject([{ folded: 1, accepted: false }]);
    expect(buildApplyPlan(again, DECK_POSITIONS, [LEG_DRAG]).techniques).toEqual([]);
  });

  it('a part you took out by hand does not come back', () => {
    const { again } = leftAndBack(noteOf(...twice), [], [{ notesMd: '- Pin the hip' }], [LEG_DRAG]);
    expect(entriesIn(again)).toMatchObject([{ notesMd: '- Pin the hip', existing: LEG_DRAG }]);
  });

  it('one left out, the other edited: the card gone, they are not made one', () => {
    const adds = twice.map((entry) => ({ ...entry, ...ADD, notesMd: entry.notesMd }));
    const gone = { ...KNEE_SLIDE, deleted_at: '2026-12-02T10:00:00.000Z' };
    const { again } = leftAndBack(
      noteOf(...adds),
      [KNEE_SLIDE],
      [
        ['0.0', OFF],
        ['0.1', { notesMd: '- Hide the far arm under the hip' }],
      ],
      [gone],
    );
    expect(entriesIn(again)).toMatchObject([
      { key: '0.0', accepted: false },
      { key: '0.1', accepted: true, notesMd: '- Hide the far arm under the hip' },
    ]);
  });
});

describe('answers belong to one reading of one note', () => {
  it('another proposal has none, nor has an applied note', () => {
    const proposal = noteOf(NEW);
    const { built } = openPreview(NOTE, proposal, DECK_POSITIONS, []);
    const isOut = (item: InboxItemRow): boolean =>
      entriesIn(openPreview(item, proposal, DECK_POSITIONS, []).plan)[0]?.accepted === false;
    const plan = updateEntryInPlan(built, '0.0', OFF);
    keepAnswers(NOTE, { built, plan });
    const again = { ...NOTE, proposal_json: '{"v":2}' };
    expect([isOut(NOTE), isOut(again)]).toEqual([true, false]);
    keepAnswers(again, { built, plan });
    expect([isOut(NOTE), isOut(again)]).toEqual([false, true]);
    dropAnswers(NOTE.id);
    expect(isOut(again)).toBe(false);
  });

  it('nothing done on it: it is read afresh, two mentions of one move made one again', () => {
    const adds = [ADD, { ...ADD, notesMd: '- Hide the far arm' }];
    const gone = { ...KNEE_SLIDE, deleted_at: '2026-12-02T10:00:00.000Z' };
    const { left, again } = leftAndBack(noteOf(...adds), [KNEE_SLIDE], [], [gone]);
    expect(entriesIn(left)).toHaveLength(2);
    expect(again).toEqual(buildMergePlan(noteOf(...adds), DECK_POSITIONS, [gone]));
    expect(entriesIn(again)).toMatchObject([{ folded: 1 }]);
  });
});

// ─── Any preview, anything done on it ────────────────────────────────────────

/** Numbers that look random and are the same each time (mulberry32). */
function seeded(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe('any preview, anything done on it', () => {
  const AI = { trigger: 'They post', cue: 'Hips low', type: 'sweep' };
  const pickOf =
    (rand: () => number) =>
    <T>(list: readonly T[]): T =>
      list[Math.floor(rand() * list.length)] as T;

  /** A note on cards of the deck, near them, or on none. */
  function anyNote(rand: () => number): StructureProposal {
    const pick = pickOf(rand);
    const anyEntry = (positionId: string): StructureEntry => {
      const near = DECK_CARDS.filter((row) => row.position_id === positionId);
      const on = near.length > 0 && rand() < 0.8 ? pick(near) : pick(DECK_CARDS);
      const said = on.notes_md.split('\n').filter((line) => line.trim() !== '');
      const notesMd = [
        ...(rand() < 0.5 ? said.slice(0, 2) : []),
        ...(rand() < 0.7 ? ['- A line of the note'] : []),
        ...(rand() < 0.3 ? ['### Its setup', '- Under it'] : []),
      ].join('\n');
      const name = pick([on.name, on.name.toLowerCase(), `${on.name} Entry`, 'Zebra Hook']);
      const words = { name, notesMd, metadata: rand() < 0.5 ? {} : AI };
      const kind = rand();
      if (kind < 0.4) return { ...words, action: 'append', techniqueId: on.id };
      return kind < 0.55
        ? {
            ...words,
            action: 'update',
            techniqueId: on.id,
            notesMd: `${on.notes_md}\n${notesMd}`,
          }
        : { ...words, action: 'new', ...(rand() < 0.2 ? { maybeSameAs: on.id } : {}) };
    };
    const some = <T>(most: number, make: () => T): T[] =>
      Array.from({ length: 1 + Math.floor(rand() * most) }, make);
    const targets = some(2, () => {
      const positionId = pick(DECK_POSITIONS).id;
      return { positionId, entries: some(3, () => anyEntry(positionId)) };
    });
    return { targets, summary: '' };
  }

  /** One thing the page lets you do. */
  function anyAct(rand: () => number, plan: MergePlan): MergePlan {
    const pick = pickOf(rand);
    const entry = pick(entriesIn(plan));
    const { key, accepted, resolution, existing, choices } = entry;
    if (rand() < 0.2) return updateEntryInPlan(plan, key, { accepted: !accepted });
    if (!accepted && resolution.kind !== 'skip') return plan;
    if (resolution.kind !== 'update' && rand() < 0.4) {
      const ways: EntryChoice[] = ['new', ...choices.map(({ id }) => ({ goTo: id }))];
      const at = existing?.id ?? (resolution.kind === 'ask' ? null : 'new');
      const other = ways.filter((way) => (way === 'new' ? way : way.goTo) !== at);
      return other.length === 0 ? plan : decideEntry(plan, key, pick(other), DECK_CARDS);
    }
    if (!accepted) return plan;
    const n = Math.floor(rand() * 1000);
    const words: Partial<MergeEntryDraft>[] = [
      { name: `Mine ${n}` },
      { notesMd: `- Mine ${n}` },
      { notesMd: `${entry.proposed.notesMd}\n- Mine ${n}` },
      { trigger: `Mine ${n}` },
      { cue: null },
      { cue: `Mine ${n}` },
      { type: 'pass' },
      { priority: 1 },
      { giOnly: !entry.giOnly },
    ];
    return updateEntryInPlan(plan, key, pick(words));
  }

  /** A preview, left after a few things done on it, and opened again over `deckOf(…)`. */
  function walked(
    seed: number,
    deckOf: (rand: () => number, left: MergePlan) => readonly TechniqueRow[],
    note: (rand: () => number) => StructureProposal = anyNote,
  ) {
    const rand = seeded(seed);
    const proposal = note(rand);
    dropAnswers(NOTE.id);
    const { built } = openPreview(NOTE, proposal, DECK_POSITIONS, DECK_CARDS);
    let left = built;
    for (let acts = 1 + Math.floor(rand() * 5); acts > 0; acts -= 1) left = anyAct(rand, left);
    const deck = deckOf(rand, left);
    keepAnswers(NOTE, { built, plan: left });
    const again = openPreview(NOTE, proposal, DECK_POSITIONS, deck).plan;
    dropAnswers(NOTE.id);
    return { built, left, again, deck };
  }

  it('the same cards, or saved again as they were: the preview is as you left it', () => {
    const STAMP = '2026-12-09T09:09:09.000Z';
    const restamped = DECK_CARDS.map((row) => ({ ...row, updated_at: STAMP }));
    // The cards a move said twice could go into are read from both mentions by then.
    const shown = (plan: MergePlan): string =>
      JSON.stringify(
        entriesIn(plan).map((entry) => (entry.folded > 0 ? { ...entry, choices: [] } : entry)),
        (key, value: unknown) => (key === 'updated_at' ? STAMP : value),
      );
    for (let seed = 1; seed <= 120; seed += 1) {
      for (const deck of [DECK_CARDS, restamped]) {
        const { left, again } = walked(seed, () => deck);
        expect(shown(again), `seed ${seed}`).toBe(shown(left));
      }
    }
  });

  it('cards changed, came or went: nothing you typed is lost, and nothing of theirs is', () => {
    const SINCE = 'Given since';
    const deckOf = (rand: () => number, left: MergePlan): TechniqueRow[] => {
      const pick = pickOf(rand);
      const { existing, resolution, positionId, proposed, name } = pick(entriesIn(left));
      const id = existing?.id ?? (resolution.kind === 'ask' ? resolution.match.id : null);
      const deck = DECK_CARDS.map((row) => ({ ...row }));
      const row = deck.find((each) => each.id === id);
      if (row === undefined || rand() < 0.2) {
        const [at, called] = [positionId ?? HOME, pick([proposed.name, name])];
        return [...deck, card('came_since', at, called, 'pass', null, SINCE, '- Its own line')];
      }
      const change = pick(['gone', 'named', 'moved', 'line', 'fields'] as const);
      if (change === 'gone') row.deleted_at = '2026-12-02T10:00:00.000Z';
      if (change === 'named') row.name = SINCE;
      if (change === 'moved') row.position_id = rand() < 0.7 ? (positionId ?? HOME) : HOME;
      if (change === 'line') row.notes_md += '\n- A line of the note';
      if (change === 'fields') Object.assign(row, { trigger: SINCE, cue: SINCE });
      return deck;
    };
    const byYou = ({ resolution }: MergeEntryDraft): boolean =>
      resolution.kind === 'kept' || ('by' in resolution && resolution.by === 'you');
    for (let seed = 1; seed <= 300; seed += 1) {
      const { built, left, again, deck } = walked(seed, deckOf);
      if (left === built) continue; // nothing done on it: read afresh
      const at = `seed ${seed}`;
      const keys = (plan: MergePlan): string[] => entriesIn(plan).map((entry) => entry.key);
      expect(keys(again), at).toEqual(keys(left));
      entriesIn(left).forEach((mine, index) => {
        const now = entriesIn(again)[index] as MergeEntryDraft;
        // Left out stays out, and no answer is put in your mouth.
        if (!mine.accepted && mine.resolution.kind !== 'skip') expect(now.accepted, at).toBe(false);
        if (byYou(now)) expect(byYou(mine), at).toBe(true);
        expect(now.proposed.notesMd, at).toBe(mine.proposed.notesMd);
        for (const field of ['name', 'trigger'] as const) {
          if (mine[field]?.startsWith('Mine') !== true) continue;
          const its = now.existing?.[field] ?? null;
          expect([mine[field], its].filter(Boolean), at).toContain(
            now[field] ?? now.proposed[field],
          );
        }
      });
      for (const write of buildApplyPlan(again, DECK_POSITIONS, deck).techniques) {
        const live = deck.find((row) => row.id === write.id);
        for (const field of ['trigger', 'cue'] as const) {
          const its = live?.[field] ?? null;
          if (its === null || write[field] === its) continue;
          // Over a card's own word: one you typed over that very word, or the AI's, as it shows it.
          const isTyped = entriesIn(left).some(
            ({ existing }) => existing?.id === write.id && existing[field] === its,
          );
          if (!isTyped) expect(write[field], at).toBe(AI[field]);
        }
      }
    }
  });

  it('a card rewritten: none of its lines goes that would have stayed, applied as you left it', () => {
    const lines = (notes: string): string[] =>
      notes.split('\n').filter((line) => line.trim() !== '');
    const short = (notes: string): string => lines(notes).slice(0, -1).join('\n');
    const long = DECK_CARDS.filter((row) => lines(row.notes_md).length > 2);
    /** With a line of the card left out it comes as what it adds, else in place of its notes. */
    const rewrite = (rand: () => number): StructureProposal => {
      const { id, name, position_id: positionId, notes_md: said } = pickOf(rand)(long);
      const notesMd = `${rand() < 0.5 ? said : short(said)}\n- A line of the note`;
      const entry: StructureEntry = { action: 'update', techniqueId: id, name, notesMd };
      return { targets: [{ positionId, entries: [entry] }], summary: '' };
    };
    const deckOf = (rand: () => number, left: MergePlan): TechniqueRow[] => {
      const [id] = left.referencedIds;
      return DECK_CARDS.map((row) => {
        const said = row.notes_md;
        const since = pickOf(rand)([
          short(said),
          `${said}\n- Since`,
          `${said}\n- A line of the note`,
        ]);
        return row.id === id ? { ...row, notes_md: since } : row;
      });
    };
    for (let seed = 1; seed <= 150; seed += 1) {
      const { left, again, deck } = walked(seed, deckOf, rewrite);
      const [asLeft, now] = [left, again].map((plan) => {
        const { techniques } = buildApplyPlan(plan, DECK_POSITIONS, deck);
        return new Map(techniques.map((write) => [write.id, lines(write.notes_md)]));
      });
      for (const [id, written] of now ?? []) {
        const says = lines(deck.find((row) => row.id === id)?.notes_md ?? '');
        const stays = asLeft?.get(id) ?? says;
        const gone = says.filter((line) => stays.includes(line) && !written.includes(line));
        expect(gone, `seed ${seed}`).toEqual([]);
      }
    }
  });
});
