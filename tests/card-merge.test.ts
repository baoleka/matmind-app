/**
 * Merging two cards (src/shared/cardMerge.ts, SPEC §7 Library "Find
 * duplicates"): which card survives, what it takes from the absorbed one
 * (only new blocks, under the absorbed name; only its blank fields; missing
 * tags; videos after its own), the absorbed card tombstoned with its history
 * kept, and an undo that puts back only what no one changed since.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setDbForTesting, type OutboxRecord } from '../src/app/db/dexie';
import {
  mergeTechniques,
  MergeRefusedError,
  undoMerge,
  undoMergeChain,
  type UndoneMerge,
} from '../src/app/db/merge';
import { setSyncEngineForTesting, type SyncEngine } from '../src/app/sync/engine';
import {
  chooseSurvivor,
  instantAfter,
  mergedNotes,
  planCardMerge,
  planMergeUndo,
  snapshotOf,
  type CardMergeInput,
  type MergeSnapshot,
} from '../src/shared/cardMerge';
import { novelNotes, resolveLeadsTo } from '../src/shared/dedup';
import type { MediaRow, SrsStateRow, TechniqueConceptRow, TechniqueRow } from '../src/shared/types';
import { card, DECK_POSITIONS, deckCard } from './helpers/dedupDeck';
import { memorySyncDb } from './helpers/memorySyncDb';

// A write floored after a stored row lands 1–999 ms after it, at random
// (owner decision 2026-10-31): these tests pin the low end, +1 ms, to keep
// exact instants (tests/instant.test.ts covers the spread).
beforeEach(() => {
  vi.spyOn(Math, 'random').mockReturnValue(0);
});

afterEach(() => {
  vi.restoreAllMocks();
});

const NOW = '2026-10-21T09:00:00.000Z';
const LATER = '2026-10-21T09:05:00.000Z';

function srs(
  id: string,
  repetitions: number,
  interval = 1,
  last: string | null = null,
): SrsStateRow {
  return {
    technique_id: id,
    ease_factor: 2.5,
    interval_days: interval,
    repetitions,
    next_review: NOW,
    last_review: last,
    seed_ease_factor: 2.5,
    seed_interval_days: 0,
    seed_repetitions: 0,
    seed_next_review: null,
    seed_last_review: null,
    updated_at: NOW,
  };
}

function media(id: string, ownerId: string, sortOrder: number): MediaRow {
  return {
    id,
    owner_kind: 'technique',
    owner_id: ownerId,
    provider: 'youtube',
    provider_id: id,
    url: `https://www.youtube.com/watch?v=${id}`,
    title: '',
    sort_order: sortOrder,
    created_at: NOW,
    updated_at: '2026-10-01T00:00:00.000Z',
    deleted_at: null,
  };
}

describe('chooseSurvivor', () => {
  it('both ends: the card filed where the move starts survives (it carries the leads_to edge)', () => {
    const start = deckCard('entry_to_slx');
    const end = deckCard('entry_from_half_guard_/_failed_butterfly');
    const strongEnd = { technique: end, srs: srs(end.id, 9, 30) };
    expect(
      chooseSurvivor({ technique: start, srs: null }, strongEnd, DECK_POSITIONS).survivor.id,
    ).toBe('entry_to_slx');
    expect(
      chooseSurvivor(strongEnd, { technique: start, srs: null }, DECK_POSITIONS).survivor.id,
    ).toBe('entry_to_slx');
  });

  it('otherwise the stronger history: repetitions, interval, latest review, then a trigger', () => {
    const a = card('a', 'mount', 'A', 'submission', null, null);
    const b = card('b', 'mount', 'B', 'submission', null, 'When they push');
    expect(
      chooseSurvivor(
        { technique: a, srs: srs('a', 3) },
        { technique: b, srs: srs('b', 1) },
        DECK_POSITIONS,
      ).survivor.id,
    ).toBe('a');
    expect(
      chooseSurvivor(
        { technique: a, srs: srs('a', 2, 3) },
        { technique: b, srs: srs('b', 2, 9) },
        DECK_POSITIONS,
      ).survivor.id,
    ).toBe('b');
    expect(
      chooseSurvivor(
        { technique: a, srs: srs('a', 2, 3, '2026-10-01T00:00:00.000Z') },
        { technique: b, srs: srs('b', 2, 3, '2026-10-02T00:00:00.000Z') },
        DECK_POSITIONS,
      ).survivor.id,
    ).toBe('b');
    expect(
      chooseSurvivor({ technique: a, srs: null }, { technique: b, srs: null }, DECK_POSITIONS)
        .survivor.id,
    ).toBe('b');
  });
});

describe('planCardMerge', () => {
  const survivor = card(
    'knee_slide',
    'half_guard_top',
    'Knee Slide',
    'pass',
    null,
    'Got past the legs',
    '- Grip the pants\n- Pin the near knee',
  );
  const absorbed = card(
    'knee_cut',
    'half_guard_top',
    'Low Knee Slide',
    'reference',
    'Side Control Top',
    'Other trigger',
    '- Pin the near knee\n- Sprawl to pass the pummel',
  );
  const input: CardMergeInput = {
    survivor: { ...absorbed, ...survivor, in_gameplan: 0 },
    absorbed: { ...absorbed, in_gameplan: 1 },
    survivorTags: ['frames'],
    absorbedTags: ['frames', 'wedges', 'base'],
    absorbedMedia: [media('m2', 'knee_cut', 1), media('m1', 'knee_cut', 0)],
    survivorMedia: [media('s1', 'knee_slide', 0), media('s2', 'knee_slide', 4)],
    positions: DECK_POSITIONS,
    now: NOW,
  };
  const plan = planCardMerge(input);

  it('the survivor takes only the new blocks, under the absorbed name', () => {
    expect(plan.survivor.notes_md).toBe(
      '- Grip the pants\n- Pin the near knee\n\n### Low Knee Slide\n\n- Sprawl to pass the pummel',
    );
    expect(plan.addedLines).toBe(1);
  });

  it('only its blank fields are filled — never with the reference sentinel', () => {
    expect(plan.survivor).toMatchObject({
      id: 'knee_slide',
      name: 'Knee Slide',
      trigger: 'Got past the legs',
      type: 'pass',
      leads_to: 'Side Control Top',
      in_gameplan: 1,
      updated_at: NOW,
      deleted_at: null,
    });
    expect(plan.filled).toEqual(['leads_to']);
  });

  it('the absorbed card is tombstoned at the same instant; tags and videos follow', () => {
    expect(plan.absorbed).toMatchObject({ id: 'knee_cut', deleted_at: NOW, updated_at: NOW });
    expect(plan.addTags.map((row) => row.concept_id)).toEqual(['base', 'wedges']);
    expect(
      plan.addTags.every((row) => row.technique_id === 'knee_slide' && row.updated_at === NOW),
    ).toBe(true);
    expect(plan.moveMedia.map((row) => [row.id, row.owner_id, row.sort_order])).toEqual([
      ['m1', 'knee_slide', 5],
      ['m2', 'knee_slide', 6],
    ]);
    expect(plan.moveMedia.every((row) => row.updated_at === NOW)).toBe(true);
  });

  it('the same name in its position (a synonym too): no heading; nothing new: notes unchanged', () => {
    const synonym = { ...absorbed, name: 'Knee Cut', notes_md: '- Sprawl' };
    expect(mergedNotes(survivor, synonym, DECK_POSITIONS).notes).toBe(
      '- Grip the pants\n- Pin the near knee\n\n- Sprawl',
    );
    const twin = { ...absorbed, name: 'Knee Slide', notes_md: '- Sprawl' };
    expect(mergedNotes(survivor, twin, DECK_POSITIONS).notes).toBe(
      '- Grip the pants\n- Pin the near knee\n\n- Sprawl',
    );
    const same = { ...absorbed, notes_md: '- Pin the near knee' };
    expect(mergedNotes(survivor, same, DECK_POSITIONS)).toEqual({
      notes: survivor.notes_md,
      appended: '',
      addedLines: 0,
    });
  });
});

describe('a merge keeps the absorbed card’s indents (review 11)', () => {
  it('lines indented as a whole stay siblings; merged again, nothing more', () => {
    const survivor = card(
      's',
      'half_guard_top',
      'Knee Slide',
      'pass',
      null,
      null,
      '- Grip the collar',
    );
    const absorbed = card(
      'x',
      'half_guard_top',
      'Knee Cut',
      'pass',
      null,
      null,
      '  - Kimura grip\n  - Elbow tight\n- Grip the far hip',
    );
    const { notes } = mergedNotes(survivor, absorbed, DECK_POSITIONS);
    // After a rule: right under "- Grip the collar", the indented lines would be its children.
    expect(notes).toBe(
      '- Grip the collar\n\n---\n\n  - Kimura grip\n  - Elbow tight\n- Grip the far hip',
    );
    const again = mergedNotes({ ...survivor, notes_md: notes }, absorbed, DECK_POSITIONS);
    expect(again.appended).toBe('');
  });
  it('a survivor whose own title heads an indented body keeps its places', () => {
    const survivor = card(
      's',
      'half_guard_top',
      'Knee Slide',
      'pass',
      null,
      null,
      '## Knee Slide\n  ## Grips\n  - Collar\n  ### Detail\n  - Thumb in',
    );
    const absorbed = card('a', 'half_guard_top', 'Knee Cut', 'pass', null, null, '- Hips low');
    const { notes } = mergedNotes(survivor, absorbed, DECK_POSITIONS);
    expect(notes).toContain('Hips low');
    expect(novelNotes(survivor.notes_md, notes, ['Knee Slide', 'Knee Cut']).novel).toBe('');
  });
  it('a block under the merge’s own heading never lands in the survivor’s last section', () => {
    for (const [notesMd, name] of [
      ['**Submissions from prisoner:**\n- Classic choke\n- Kanto choke', 'Finishing the Choke'],
      ['- Classic choke\n**If he sprawls:**', 'Old School Sweep'],
    ] as const) {
      const survivor = card('s', 'mount', 'Prisoner Choke', 'submission', null, null, notesMd);
      const absorbed = card(
        'a',
        'mount',
        name,
        'submission',
        null,
        null,
        '- Squeeze elbows together\n- Walk the hips out',
      );
      const { notes } = mergedNotes(survivor, absorbed, DECK_POSITIONS);
      // Read as the Inbox and the editor read the card: its own name only.
      const section = `### ${name}\n- Squeeze elbows together\n- Walk the hips out`;
      expect(novelNotes(section, notes, ['Prisoner Choke']).novel, name).toBe('');
      expect(novelNotes(notesMd, notes, ['Prisoner Choke']).novel, name).toBe('');
      // Merging the same card again adds nothing.
      expect(mergedNotes({ ...survivor, notes_md: notes }, absorbed, DECK_POSITIONS).appended).toBe(
        '',
      );
    }
  });
});

describe('a pair filed from both ends, merged into the card where it ends', () => {
  it('never takes a destination in its own position (no self-loop on the map)', () => {
    const start = deckCard('entry_to_slx');
    const end = deckCard('entry_from_half_guard_/_failed_butterfly');
    const plan = planCardMerge({
      survivor: end,
      absorbed: start,
      survivorTags: [],
      absorbedTags: [],
      absorbedMedia: [],
      survivorMedia: [],
      positions: DECK_POSITIONS,
      now: NOW,
    });
    expect(resolveLeadsTo(start.leads_to, DECK_POSITIONS)).toBe(end.position_id);
    expect(resolveLeadsTo(plan.survivor.leads_to, DECK_POSITIONS)).not.toBe(end.position_id);
    expect(plan.filled).not.toContain('leads_to');
  });
});

describe('planMergeUndo', () => {
  const survivor = card('s', 'mount', 'S', 'submission', null, 'T', '- one');
  const absorbed = card('x', 'mount', 'X', 'submission', null, null, '- two');
  const input: CardMergeInput = {
    survivor,
    absorbed,
    survivorTags: [],
    absorbedTags: ['c1'],
    absorbedMedia: [media('m1', 'x', 0)],
    survivorMedia: [],
    positions: DECK_POSITIONS,
    now: NOW,
  };
  const plan = planCardMerge(input);
  const snapshot = snapshotOf(input, plan);
  const mergedSurvivor = { ...survivor, ...plan.survivor } as TechniqueRow;
  const deadAbsorbed = { ...absorbed, ...plan.absorbed } as TechniqueRow;
  const added = plan.addTags[0];
  if (added === undefined) throw new Error('no tag added');
  const tag: TechniqueConceptRow = { ...added, deleted_at: null };
  const moved = { ...media('m1', 'x', 0), ...plan.moveMedia[0] } as MediaRow;

  it('right after the merge: everything goes back', () => {
    const undo = planMergeUndo(
      snapshot,
      {
        survivor: mergedSurvivor,
        absorbed: deadAbsorbed,
        tags: [tag],
        media: [moved],
        others: [],
        shared: false,
      },
      LATER,
    );
    expect(undo.partial).toBeNull();
    expect(undo.techniques).toEqual([
      { ...snapshot.absorbedBefore, deleted_at: null, updated_at: LATER },
      { ...snapshot.survivorBefore, updated_at: LATER },
    ]);
    expect(undo.tags).toEqual([{ ...tag, deleted_at: LATER, updated_at: LATER }]);
    expect(undo.media.map((row) => [row.owner_id, row.sort_order, row.updated_at])).toEqual([
      ['x', 0, LATER],
    ]);
  });

  it('the survivor changed since (a line added): the card comes back, nothing taken out', () => {
    // What changed it may rely on what the merge brought (fourth review).
    const edited = {
      ...mergedSurvivor,
      notes_md: `${mergedSurvivor.notes_md}\n- mine`,
      updated_at: LATER,
    };
    const undo = planMergeUndo(
      snapshot,
      {
        survivor: edited,
        absorbed: deadAbsorbed,
        tags: [tag],
        media: [moved],
        others: [],
        shared: false,
      },
      LATER,
    );
    expect(undo.partial).toBe('edited');
    expect(undo.techniques.map((row) => [row.id, row.notes_md])).toEqual([['x', '- two']]);
    expect(undo.tags).toEqual([]);
    expect(undo.media).toHaveLength(1);
  });

  it('the merged text itself edited since: the same', () => {
    const edited = {
      ...mergedSurvivor,
      notes_md: mergedSurvivor.notes_md.replace('- two', '- two, done better'),
      trigger: 'T',
      updated_at: LATER,
    };
    const undo = planMergeUndo(
      snapshot,
      {
        survivor: edited,
        absorbed: deadAbsorbed,
        tags: [tag],
        media: [moved],
        others: [],
        shared: false,
      },
      LATER,
    );
    expect(undo.partial).toBe('edited');
    expect(undo.techniques.map((row) => row.id)).toEqual(['x']);
    expect(undo.tags).toEqual([]);
    expect(undo.media).toHaveLength(1);
  });

  it('a field the merge filled, changed since: every field stays (edited)', () => {
    const blank = { ...survivor, trigger: null, cue: null };
    const giver = { ...absorbed, trigger: 'When they post', cue: 'Hips low' };
    const fillInput: CardMergeInput = { ...input, survivor: blank, absorbed: giver };
    const fillPlan = planCardMerge(fillInput);
    const fillSnapshot = snapshotOf(fillInput, fillPlan);
    expect(fillSnapshot.filled).toEqual({ trigger: 'When they post', cue: 'Hips low' });
    const after = {
      ...blank,
      ...fillPlan.survivor,
      cue: 'Hips low, chest up',
      updated_at: LATER,
    } as TechniqueRow;
    const undo = planMergeUndo(
      fillSnapshot,
      {
        survivor: after,
        absorbed: { ...giver, ...fillPlan.absorbed } as TechniqueRow,
        tags: [],
        media: [],
        others: [],
        shared: false,
      },
      LATER,
    );
    expect(undo.partial).toBe('edited');
    expect(undo.techniques.map((row) => row.id)).toEqual(['x']);
    // Unchanged since, the survivor reads exactly as the merge left it: put back.
    const untouched = planMergeUndo(
      fillSnapshot,
      {
        survivor: { ...blank, ...fillPlan.survivor } as TechniqueRow,
        absorbed: { ...giver, ...fillPlan.absorbed } as TechniqueRow,
        tags: [],
        media: [],
        others: [],
        shared: false,
      },
      LATER,
    );
    expect(untouched.partial).toBeNull();
    expect(untouched.techniques.find((row) => row.id === 's')).toMatchObject({
      trigger: null,
      cue: null,
      notes_md: '- one',
    });
  });

  it('another merge into the same card still in effect keeps the tag and the game-plan flag it brought', () => {
    const outOfPlan: TechniqueRow = { ...survivor, in_gameplan: 0 };
    const first: CardMergeInput = {
      ...input,
      survivor: outOfPlan,
      absorbed: { ...absorbed, in_gameplan: 1 },
    };
    const firstPlan = planCardMerge(first);
    const firstSnapshot = snapshotOf(first, firstPlan);
    expect(firstSnapshot.inGameplan).toEqual({ before: 0, after: 1 });
    const other: MergeSnapshot = {
      ...firstSnapshot,
      id: 'later|s|y',
      mergedAt: LATER,
      absorbedBefore: { ...absorbed, id: 'y', in_gameplan: 1 },
      addedTags: [],
      absorbedTags: ['c1'],
    };
    const live = {
      survivor: { ...outOfPlan, ...firstPlan.survivor } as TechniqueRow,
      absorbed: { ...absorbed, ...firstPlan.absorbed } as TechniqueRow,
      tags: [tag],
      media: [],
    };
    const kept = planMergeUndo(firstSnapshot, { ...live, others: [other], shared: false }, LATER);
    expect(kept.tags).toEqual([]);
    expect(kept.techniques.find((row) => row.id === 's')?.in_gameplan).toBe(1);
    const alone = planMergeUndo(firstSnapshot, { ...live, others: [], shared: false }, LATER);
    expect(alone.tags.map((row) => row.concept_id)).toEqual(['c1']);
    expect(alone.techniques.find((row) => row.id === 's')?.in_gameplan).toBe(0);
  });

  it('an undo always writes after the merge, even on a clock that stepped back', () => {
    const undo = planMergeUndo(
      snapshot,
      {
        survivor: mergedSurvivor,
        absorbed: deadAbsorbed,
        tags: [tag],
        media: [moved],
        others: [],
        shared: false,
      },
      '2026-10-20T00:00:00.000Z',
    );
    const after = '2026-10-21T09:00:00.001Z';
    expect(undo.techniques.map((row) => row.updated_at)).toEqual([after, after]);
    expect(instantAfter(NOW, NOW, () => 0)).toBe(after);
    expect(instantAfter(LATER, NOW)).toBe(LATER);
  });

  it('the card back already (an undo kept what the merge added): only videos still here go back', () => {
    // A first undo found another card merged in since ('shared'): the card came
    // back and the survivor kept the merged text, the filled field and the tag.
    // The second finds the same card merged in since.
    const revived = { ...deadAbsorbed, deleted_at: null, updated_at: LATER } as TechniqueRow;
    const again = planMergeUndo(
      snapshot,
      {
        survivor: mergedSurvivor,
        absorbed: revived,
        tags: [tag],
        media: [moved],
        others: [],
        shared: true,
      },
      LATER,
    );
    expect(again.techniques).toEqual([]);
    expect(again.tags).toEqual([]);
    expect(again.partial).toBe('shared');
    // A video the merge moved that is still on the survivor goes back to its card.
    expect(again.media.map((row) => [row.id, row.owner_id])).toEqual([['m1', 'x']]);
  });

  it('undone twice: the second writes nothing and says so', () => {
    const after = { ...snapshot.survivorBefore, updated_at: LATER } as TechniqueRow;
    const revived = {
      ...snapshot.absorbedBefore,
      deleted_at: null,
      updated_at: LATER,
    } as TechniqueRow;
    const untagged = { ...tag, deleted_at: LATER, updated_at: LATER };
    const back = { ...moved, owner_id: 'x', sort_order: 0, updated_at: LATER };
    expect(
      planMergeUndo(
        snapshot,
        {
          survivor: after,
          absorbed: revived,
          tags: [untagged],
          media: [back],
          others: [],
          shared: false,
        },
        LATER,
      ),
    ).toEqual({ techniques: [], tags: [], media: [], partial: 'already' });
  });
});

// ─── The repo: one transaction on the mirror, ops in the outbox ──────────────

describe('mergeTechniques / undoMerge on the mirror', () => {
  const QUIET: SyncEngine = {
    triggerSync: () => undefined,
    syncNow: () => Promise.resolve(),
    bootstrap: () => Promise.resolve(),
    signIn: () => Promise.resolve('resumed' as const),
    discardFailed: () => Promise.resolve(),
    noteLocalMutation: () => undefined,
    getStatus: () => {
      throw new Error('not used');
    },
    subscribe: () => () => undefined,
    start: () => undefined,
    stop: () => undefined,
  };

  afterEach(() => {
    setDbForTesting(null);
    setSyncEngineForTesting(null);
  });

  async function seeded() {
    const { db, tables } = memorySyncDb();
    setDbForTesting(db);
    setSyncEngineForTesting(QUIET);
    const start = deckCard('entry_to_slx');
    const end = deckCard('entry_from_half_guard_/_failed_butterfly');
    await tables.positions?.bulkPut(DECK_POSITIONS as unknown as Record<string, unknown>[]);
    await tables.techniques?.bulkPut([start, end] as unknown as Record<string, unknown>[]);
    await tables.srs_state?.bulkPut([srs(start.id, 2), srs(end.id, 5, 12)] as unknown as Record<
      string,
      unknown
    >[]);
    await tables.review_log?.put({
      id: '01REVIEW',
      technique_id: end.id,
      quality: 4,
      advances: 1,
      recalled_text: null,
      ai_suggested_quality: null,
      reviewed_at: NOW,
    });
    await tables.technique_concepts?.bulkPut([
      { technique_id: end.id, concept_id: 'hips', updated_at: NOW, deleted_at: null },
    ]);
    await tables.media?.put(media('v1', end.id, 0) as unknown as Record<string, unknown>);
    return { tables, start, end };
  }

  it('one survivor write, one tombstone, the tag and the video moved — SM-2 untouched', async () => {
    const { tables, start, end } = await seeded();
    const srsBefore = await tables.srs_state?.toArray();
    const logBefore = await tables.review_log?.toArray();
    const snapshot = await mergeTechniques(start.id, end.id);
    const ops = ((await tables.outbox?.toArray()) ?? []) as unknown as OutboxRecord[];
    expect(ops.map((op) => op.table).sort()).toEqual([
      'media',
      'technique_concepts',
      'techniques',
      'techniques',
    ]);
    const survivor = (await tables.techniques?.get(start.id)) as unknown as TechniqueRow;
    expect(survivor.notes_md).toContain('### Entry from Half Guard / Failed Butterfly');
    expect(survivor.deleted_at).toBeNull();
    const absorbed = (await tables.techniques?.get(end.id)) as unknown as TechniqueRow;
    expect(absorbed.deleted_at).toBe(snapshot.mergedAt);
    expect(await tables.media?.get('v1')).toMatchObject({ owner_id: start.id });
    expect(await tables.technique_concepts?.get([start.id, 'hips'])).toMatchObject({
      deleted_at: null,
    });
    expect(await tables.srs_state?.toArray()).toEqual(srsBefore);
    expect(await tables.review_log?.toArray()).toEqual(logBefore);
  });

  it('refuses one card twice, a dead card and a reference page, writing nothing', async () => {
    const { tables, start, end } = await seeded();
    await expect(mergeTechniques(start.id, start.id)).rejects.toBeInstanceOf(MergeRefusedError);
    await tables.techniques?.put({ ...end, deleted_at: NOW } as unknown as Record<string, unknown>);
    await expect(mergeTechniques(start.id, end.id)).rejects.toBeInstanceOf(MergeRefusedError);
    await tables.techniques?.put({ ...end, type: 'reference' } as unknown as Record<
      string,
      unknown
    >);
    await expect(mergeTechniques(start.id, end.id)).rejects.toBeInstanceOf(MergeRefusedError);
    expect(await tables.outbox?.count()).toBe(0);
  });

  it('undo brings both cards back as they were; a second undo writes nothing', async () => {
    const { tables, start, end } = await seeded();
    const snapshot = await mergeTechniques(start.id, end.id);
    expect(await undoMerge(snapshot, [])).toEqual({ partial: null });
    const survivor = (await tables.techniques?.get(start.id)) as unknown as TechniqueRow;
    const absorbed = (await tables.techniques?.get(end.id)) as unknown as TechniqueRow;
    expect(survivor.notes_md).toBe(start.notes_md);
    expect(absorbed.deleted_at).toBeNull();
    expect(await tables.media?.get('v1')).toMatchObject({ owner_id: end.id, sort_order: 0 });
    expect(await tables.technique_concepts?.get([start.id, 'hips'])).toMatchObject({
      deleted_at: expect.any(String),
    });
    const opsAfterUndo = await tables.outbox?.count();
    expect(await undoMerge(snapshot, [])).toEqual({ partial: 'already' });
    expect(await tables.outbox?.count()).toBe(opsAfterUndo);
  });

  it('refuses a card changed since the caller read it, writing nothing', async () => {
    const { tables, start, end } = await seeded();
    await expect(
      mergeTechniques(start.id, end.id, {
        expect: { survivor: start.updated_at, absorbed: 'not-this' },
      }),
    ).rejects.toBeInstanceOf(MergeRefusedError);
    expect(await tables.outbox?.count()).toBe(0);
    await expect(
      mergeTechniques(start.id, end.id, {
        expect: { survivor: start.updated_at, absorbed: end.updated_at },
      }),
    ).resolves.toMatchObject({ survivorBefore: { id: start.id } });
  });

  it('writes strictly after every row it replaces, though they are stored ahead of this clock', async () => {
    const { tables, start, end } = await seeded();
    const ahead = '2030-01-01T00:00:00.000Z';
    await tables.techniques?.put({ ...start, updated_at: ahead } as unknown as Record<
      string,
      unknown
    >);
    // A tag the survivor once had, removed on a device whose clock ran ahead.
    await tables.technique_concepts?.put({
      technique_id: start.id,
      concept_id: 'hips',
      updated_at: '2030-01-01T00:00:00.005Z',
      deleted_at: '2030-01-01T00:00:00.005Z',
    });
    const snapshot = await mergeTechniques(start.id, end.id);
    expect(snapshot.mergedAt).toBe('2030-01-01T00:00:00.006Z');
    expect(await tables.technique_concepts?.get([start.id, 'hips'])).toMatchObject({
      deleted_at: null,
      updated_at: snapshot.mergedAt,
    });
  });

  async function triple() {
    const { db, tables } = memorySyncDb();
    setDbForTesting(db);
    setSyncEngineForTesting(QUIET);
    await tables.positions?.bulkPut(DECK_POSITIONS as unknown as Record<string, unknown>[]);
    const a = card('a', 'mount', 'Clock Choke', 'submission', null, 'When they turtle', '- a one');
    const b = card('b', 'mount', 'clock choke', 'submission', null, null, '- b only');
    const c = card('c', 'mount', 'CLOCK CHOKE', 'submission', null, null, '- c only');
    await tables.techniques?.bulkPut([a, b, c] as unknown as Record<string, unknown>[]);
    await tables.technique_concepts?.bulkPut([
      { technique_id: 'b', concept_id: 'frames', updated_at: NOW, deleted_at: null },
      { technique_id: 'c', concept_id: 'frames', updated_at: NOW, deleted_at: null },
    ]);
    return { tables, a, b, c };
  }

  it('a card ending inside a section: the merge writes a rule before its block, the undo takes both out', async () => {
    const { db, tables } = memorySyncDb();
    setDbForTesting(db);
    setSyncEngineForTesting(QUIET);
    await tables.positions?.bulkPut(DECK_POSITIONS as unknown as Record<string, unknown>[]);
    const survivor = card(
      'a',
      'mount',
      'Clock Choke',
      'submission',
      null,
      null,
      '**If he turtles:**\n- Collar deep',
    );
    const absorbed = card('b', 'mount', 'clock choke', 'submission', null, null, '- Walk around');
    await tables.techniques?.bulkPut([survivor, absorbed] as unknown as Record<string, unknown>[]);
    const merge = await mergeTechniques('a', 'b');
    const merged = (await tables.techniques?.get('a')) as unknown as TechniqueRow;
    // The block keeps its own place (top level), behind a rule the notes render as nothing.
    expect(merged.notes_md).toBe('**If he turtles:**\n- Collar deep\n\n---\n\n- Walk around');
    expect(merge.appended).toBe('---\n\n- Walk around');
    const [undone] = await undoMergeChain(merge, [merge]);
    expect(undone?.partial).toBeNull();
    expect(((await tables.techniques?.get('a')) as unknown as TechniqueRow).notes_md).toBe(
      survivor.notes_md,
    );
  });

  it('two merges into one card, undone newest first (one clock tick for both): every card as it was', async () => {
    const { tables, a, b, c } = await triple();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(NOW));
    const bIntoA = await mergeTechniques('a', 'b');
    const cIntoA = await mergeTechniques('a', 'c');
    vi.setSystemTime(new Date(LATER));
    expect((await undoMergeChain(cIntoA, [bIntoA, cIntoA]))[0]?.partial).toBeNull();
    expect((await undoMergeChain(bIntoA, [bIntoA]))[0]?.partial).toBeNull();
    vi.useRealTimers();
    for (const row of [a, b, c]) {
      const now = (await tables.techniques?.get(row.id)) as unknown as TechniqueRow;
      expect(now.notes_md, row.id).toBe(row.notes_md);
      expect(now.deleted_at, row.id).toBeNull();
    }
  });

  it('the older of two merges undone first: both cards back, the card keeps what it added (shared)', async () => {
    const { tables, a, b, c } = await triple();
    const bIntoA = await mergeTechniques('a', 'b');
    const cIntoA = await mergeTechniques('a', 'c');
    expect((await undoMergeChain(bIntoA, [bIntoA, cIntoA]))[0]?.partial).toBe('shared');
    expect((await undoMergeChain(cIntoA, [cIntoA]))[0]?.partial).toBeNull();
    const row = async (id: string) => (await tables.techniques?.get(id)) as unknown as TechniqueRow;
    expect((await row('b')).deleted_at).toBeNull();
    expect((await row('c')).deleted_at).toBeNull();
    // Nothing lost: a keeps b's lines (b has them too); c's came back out.
    expect((await row('a')).notes_md).toBe(`${a.notes_md}\n\n${b.notes_md}`);
    expect((await row('c')).notes_md).toBe(c.notes_md);
  });

  it('a tag both absorbed cards carried, undone newest first: it goes with the last undo', async () => {
    const { tables } = await triple();
    const bIntoA = await mergeTechniques('a', 'b');
    const cIntoA = await mergeTechniques('a', 'c');
    // c's merge found the tag on the card already: it added nothing.
    expect(bIntoA.addedTags).toEqual(['frames']);
    expect(cIntoA.addedTags).toEqual([]);
    await undoMergeChain(cIntoA, [bIntoA, cIntoA]);
    expect(await tables.technique_concepts?.get(['a', 'frames'])).toMatchObject({
      deleted_at: null,
    });
    await undoMergeChain(bIntoA, [bIntoA]);
    expect(await tables.technique_concepts?.get(['a', 'frames'])).toMatchObject({
      deleted_at: expect.any(String),
    });
  });

  it('undone oldest first: the first undo keeps all its merge added (shared), the tag too', async () => {
    const { tables } = await triple();
    const bIntoA = await mergeTechniques('a', 'b');
    const cIntoA = await mergeTechniques('a', 'c');
    expect((await undoMergeChain(bIntoA, [bIntoA, cIntoA]))[0]?.partial).toBe('shared');
    await undoMergeChain(cIntoA, [cIntoA]);
    // A documented over-keep: nothing another merged card may need is lost.
    expect(await tables.technique_concepts?.get(['a', 'frames'])).toMatchObject({
      deleted_at: null,
    });
  });

  it('the game-plan flag two merges brought, undone newest first: it goes with the last undo', async () => {
    const { tables } = await triple();
    await tables.techniques?.put({
      ...card('a', 'mount', 'Clock Choke', 'submission', null, 'When they turtle', '- a one'),
      in_gameplan: 0,
    } as unknown as Record<string, unknown>);
    const bIntoA = await mergeTechniques('a', 'b');
    const cIntoA = await mergeTechniques('a', 'c');
    expect(bIntoA.inGameplan).toEqual({ before: 0, after: 1 });
    expect(cIntoA.inGameplan).toEqual({ before: 1, after: 1 });
    await undoMergeChain(cIntoA, [bIntoA, cIntoA]);
    expect(await tables.techniques?.get('a')).toMatchObject({ in_gameplan: 1 });
    await undoMergeChain(bIntoA, [bIntoA]);
    expect(await tables.techniques?.get('a')).toMatchObject({ in_gameplan: 0 });
  });

  async function sharedTriple() {
    const { db, tables } = memorySyncDb();
    setDbForTesting(db);
    setSyncEngineForTesting(QUIET);
    await tables.positions?.bulkPut(DECK_POSITIONS as unknown as Record<string, unknown>[]);
    const a = card('a', 'mount', 'Clock Choke', 'submission', null, null, '- A own line');
    const b = card(
      'b',
      'mount',
      'clock choke',
      'submission',
      null,
      'When they turtle',
      '- Collar grip deep in the neck\n- B only line',
    );
    const c = card(
      'c',
      'mount',
      'CLOCK CHOKE',
      'submission',
      null,
      'When they turtle and post',
      '- Collar grip deep in the neck\n- C only line',
    );
    await tables.techniques?.bulkPut([a, b, c] as unknown as Record<string, unknown>[]);
    await tables.technique_concepts?.bulkPut([
      { technique_id: 'b', concept_id: 'frames', updated_at: NOW, deleted_at: null },
      { technique_id: 'c', concept_id: 'frames', updated_at: NOW, deleted_at: null },
    ]);
    const bIntoA = await mergeTechniques('a', 'b');
    const cIntoA = await mergeTechniques('a', 'c');
    const row = async (id: string) => (await tables.techniques?.get(id)) as unknown as TechniqueRow;
    return { tables, bIntoA, cIntoA, row };
  }

  for (const known of ['known here', 'made on the other device'] as const) {
    it(`two merges into one card (the other ${known}): undoing the first takes nothing out`, async () => {
      const { tables, bIntoA, cIntoA, row } = await sharedTriple();
      const [undone] = await undoMergeChain(
        bIntoA,
        known === 'known here' ? [bIntoA, cIntoA] : [bIntoA],
      );
      expect(undone?.partial).toBe('shared');
      const a = await row('a');
      expect(a.notes_md).toContain('Collar grip deep in the neck');
      expect(a.notes_md).toContain('C only line');
      expect(a.trigger).toBe('When they turtle');
      expect(await tables.technique_concepts?.get(['a', 'frames'])).toMatchObject({
        deleted_at: null,
      });
      expect((await row('b')).deleted_at).toBeNull();
      expect((await row('c')).deleted_at).not.toBeNull();
      // The second merge, alone now, undoes in full.
      const [second] = await undoMergeChain(cIntoA, [cIntoA]);
      expect(second?.partial).toBeNull();
      expect((await row('c')).deleted_at).toBeNull();
      expect((await row('a')).notes_md).not.toContain('C only line');
    });
  }

  it('a merge undone after its card was deleted brings the other back and says so', async () => {
    const { tables, bIntoA, row } = await sharedTriple();
    const a = await row('a');
    await tables.techniques?.put({
      ...a,
      deleted_at: '2030-01-01T00:00:00.000Z',
      updated_at: '2030-01-01T00:00:00.000Z',
    } as unknown as Record<string, unknown>);
    const [undone] = await undoMergeChain(bIntoA, [bIntoA]);
    expect(undone?.partial).toBe('gone');
    expect((await row('b')).deleted_at).toBeNull();
  });

  it('a chain (b into a, then a into c): the later merge is undone first, each reported', async () => {
    const { tables, a, b, c } = await triple();
    const bIntoA = await mergeTechniques('a', 'b');
    const aIntoC = await mergeTechniques('c', 'a');
    const reported: UndoneMerge[] = [];
    const undone = await undoMergeChain(bIntoA, [bIntoA, aIntoC], (merge) => reported.push(merge));
    expect(undone.map((merge) => merge.snapshot.id)).toEqual([aIntoC.id, bIntoA.id]);
    expect(reported).toEqual(undone);
    for (const row of [a, b, c]) {
      const now = (await tables.techniques?.get(row.id)) as unknown as TechniqueRow;
      expect(now.notes_md, row.id).toBe(row.notes_md);
      expect(now.deleted_at, row.id).toBeNull();
    }
  });

  it('a chain that fails part-way: the merges undone before the failure are reported', async () => {
    const { tables } = await triple();
    const bIntoA = await mergeTechniques('a', 'b');
    const aIntoC = await mergeTechniques('c', 'a');
    const db = (await import('../src/app/db/dexie')).getDb();
    const transaction = db.transaction.bind(db);
    let calls = 0;
    vi.spyOn(db, 'transaction').mockImplementation(((...args: Parameters<typeof transaction>) => {
      calls += 1;
      if (calls === 2) return Promise.reject(new Error('quota'));
      return transaction(...args);
    }) as typeof db.transaction);
    const reported: string[] = [];
    await expect(
      undoMergeChain(bIntoA, [bIntoA, aIntoC], (merge) => reported.push(merge.snapshot.id)),
    ).rejects.toThrow('quota');
    expect(reported).toEqual([aIntoC.id]);
    expect(((await tables.techniques?.get('a')) as unknown as TechniqueRow).deleted_at).toBeNull();
    expect(
      ((await tables.techniques?.get('b')) as unknown as TechniqueRow).deleted_at,
    ).not.toBeNull();
  });

  describe('an undo sees every merge into its card since (third review)', () => {
    /**
     * "Entry to SLX" (s, Half Guard Bottom, leads to SLX), a repeat of it in
     * its own position (a1), and the same move filed where it ends (x, Single
     * Leg X): this device merges a1 into s, the other device then x into s.
     */
    async function bothEnds(a1Notes: string, xNotes: string) {
      const { db, tables } = memorySyncDb();
      setDbForTesting(db);
      setSyncEngineForTesting(QUIET);
      await tables.positions?.bulkPut(DECK_POSITIONS as unknown as Record<string, unknown>[]);
      const s: TechniqueRow = {
        ...card(
          's',
          'half_guard_bottom',
          'Entry to SLX',
          'transition',
          'Single Leg X',
          'Opponent posts a leg out wide',
          '- Off half guard bottom, a posted leg lets you rise into single leg X',
        ),
        in_gameplan: 0,
      };
      const a1 = card('a1', 'half_guard_bottom', 'entry to slx', 'transition', null, null, a1Notes);
      const x = card(
        'x',
        'single_leg_x',
        'Entry from Half Guard',
        'transition',
        null,
        null,
        xNotes,
      );
      await tables.techniques?.bulkPut([s, a1, x] as unknown as Record<string, unknown>[]);
      const row = async (id: string) =>
        (await tables.techniques?.get(id)) as unknown as TechniqueRow;
      return { db, tables, row };
    }

    const cases = [
      {
        name: 'its line a part of a longer line the first merge added',
        a1: '- Put your hips under and dive for the scoop while keeping the collar grip',
        x: '- Dive for the scoop while keeping the collar grip',
        addsNothing: false,
      },
      {
        name: 'its label and item, said inline by the first merge',
        a1: '- **If he posts:** kimura grip and roll',
        x: '- **If he posts:**\n  - kimura grip and roll',
        addsNothing: true,
      },
      {
        name: 'no notes at all (it brought its game-plan flag only)',
        a1: '- Put your hips under and dive for the scoop while keeping the collar grip',
        x: '',
        addsNothing: true,
      },
    ];
    for (const shape of cases) {
      it(`the other device merged the end card in (${shape.name}): nothing comes out (shared)`, async () => {
        const { row } = await bothEnds(shape.a1, shape.x);
        const a1IntoS = await mergeTechniques('s', 'a1');
        // The other device, which does not know that merge.
        const xIntoS = await mergeTechniques('s', 'x');
        expect(xIntoS.appended === '').toBe(shape.addsNothing);
        const before = await row('s');
        // This device's "Recently merged" knows only its own merge.
        const [undone] = await undoMergeChain(a1IntoS, [a1IntoS]);
        expect(undone?.partial).toBe('shared');
        const after = await row('s');
        expect(after.notes_md).toBe(before.notes_md);
        expect(after.in_gameplan).toBe(1);
        expect((await row('a1')).deleted_at).toBeNull();
        expect((await row('x')).deleted_at).not.toBeNull();
      });
    }

    it('the other device’s own check merged the end card in: the undo sees it', async () => {
      const { applyAutoMerges, runDeckCheck } = await import('../src/app/screens/dedup/deckRun');
      const { db, row } = await bothEnds(cases[0]?.a1 ?? '', cases[0]?.x ?? '');
      const a1IntoS = await mergeTechniques('s', 'a1');
      const result = await runDeckCheck({
        load: async () => ({
          positions: await db.positions.toArray(),
          techniques: await db.techniques.toArray(),
          srs: await db.srs_state.toArray(),
        }),
        keepPairs: async () => [],
        judge: async (request) => ({
          verdicts: request.pairs.map((pair) => ({
            key: pair.key,
            reason: 'One transition filed from both ends.',
            relation: 'same' as const,
            confidence: 'high' as const,
          })),
        }),
      });
      const { merged } = await applyAutoMerges(result.findings, {
        merge: (survivorId, absorbedId, expect) =>
          mergeTechniques(survivorId, absorbedId, { expect }),
        choose: result.choose,
        versions: result.versions,
        kept: result.kept,
        mergeable: result.mergeable,
      });
      expect(merged.map((merge) => merge.snapshot.absorbedBefore.id)).toEqual(['x']);
      const before = await row('s');
      const [undone] = await undoMergeChain(a1IntoS, [a1IntoS]);
      expect(undone?.partial).toBe('shared');
      expect((await row('s')).notes_md).toBe(before.notes_md);
    });

    it('two unrelated merges in one position (one check): undoing one takes it all back', async () => {
      const { db, tables } = memorySyncDb();
      setDbForTesting(db);
      setSyncEngineForTesting(QUIET);
      await tables.positions?.bulkPut(DECK_POSITIONS as unknown as Record<string, unknown>[]);
      const rows = [
        card('clock', 'mount', 'Clock Choke', 'submission', null, 'When they turtle', '- Collar'),
        card('clock_2', 'mount', 'clock choke', 'submission', null, null, '- Walk the legs'),
        card('americana', 'mount', 'Americana', 'submission', null, 'Arm flat', '- Paint'),
        card('americana_2', 'mount', 'americana', 'submission', null, null, '- Elbow tight'),
      ];
      await tables.techniques?.bulkPut(rows as unknown as Record<string, unknown>[]);
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date(NOW));
      const clockIn = await mergeTechniques('clock', 'clock_2');
      vi.setSystemTime(new Date('2026-10-21T09:00:01.000Z'));
      const americanaIn = await mergeTechniques('americana', 'americana_2');
      vi.setSystemTime(new Date(LATER));
      // The sheet knows both: this run's merges.
      const [undone] = await undoMergeChain(clockIn, [clockIn, americanaIn]);
      vi.useRealTimers();
      expect(undone?.partial).toBeNull();
      const clock = (await tables.techniques?.get('clock')) as unknown as TechniqueRow;
      expect(clock.notes_md).toBe('- Collar');
    });

    it('the same merge undone twice (its card back already): the second takes nothing out', async () => {
      const { tables, bIntoA, cIntoA, row } = await sharedTriple();
      const [first] = await undoMergeChain(bIntoA, [bIntoA, cIntoA]);
      expect(first?.partial).toBe('shared');
      const a = await row('a');
      const ops = (await tables.outbox?.count()) ?? 0;
      // A second tab, or a second press before the first was marked: the
      // card merged in since is still there.
      const [second] = await undoMergeChain(bIntoA, [cIntoA]);
      expect(second?.partial).toBe('shared');
      expect(await row('a')).toEqual(a);
      expect(await tables.technique_concepts?.get(['a', 'frames'])).toMatchObject({
        deleted_at: null,
      });
      expect((await tables.outbox?.count()) ?? 0).toBe(ops);
    });

    it('an earlier merge into the card, gone from the list: undoing a later one keeps its tag and flag', async () => {
      const { db, tables } = memorySyncDb();
      setDbForTesting(db);
      setSyncEngineForTesting(QUIET);
      await tables.positions?.bulkPut(DECK_POSITIONS as unknown as Record<string, unknown>[]);
      const s: TechniqueRow = {
        ...card('s', 'mount', 'Clock Choke', 'submission', null, null, '- s own'),
        in_gameplan: 0,
      };
      const x0 = card('x0', 'mount', 'clock choke', 'submission', null, null, '- x0 only');
      const x1: TechniqueRow = {
        ...card('x1', 'mount', 'CLOCK CHOKE', 'submission', null, null, '- x1 only'),
        in_gameplan: 0,
      };
      await tables.techniques?.bulkPut([s, x0, x1] as unknown as Record<string, unknown>[]);
      await tables.technique_concepts?.bulkPut([
        { technique_id: 'x0', concept_id: 'frames', updated_at: NOW, deleted_at: null },
      ]);
      // x0 brings the tag and the game-plan flag.
      const x0IntoS = await mergeTechniques('s', 'x0');
      expect(x0IntoS.addedTags).toEqual(['frames']);
      const x1IntoS = await mergeTechniques('s', 'x1');
      // Twenty merges later, "Recently merged" no longer holds x0's merge.
      const [undone] = await undoMergeChain(x1IntoS, [x1IntoS]);
      expect(undone?.partial).toBeNull();
      expect(await tables.technique_concepts?.get(['s', 'frames'])).toMatchObject({
        deleted_at: null,
      });
      const now = (await tables.techniques?.get('s')) as unknown as TechniqueRow;
      expect(now.in_gameplan).toBe(1);
      expect(now.notes_md).toBe('- s own\n\n- x0 only');
    });
  });

  describe('an undo knows what each tombstone is (fourth review)', () => {
    async function mirror(rows: TechniqueRow[]) {
      const { db, tables } = memorySyncDb();
      setDbForTesting(db);
      setSyncEngineForTesting(QUIET);
      await tables.positions?.bulkPut(DECK_POSITIONS as unknown as Record<string, unknown>[]);
      await tables.techniques?.bulkPut(rows as unknown as Record<string, unknown>[]);
      const row = async (id: string) =>
        (await tables.techniques?.get(id)) as unknown as TechniqueRow;
      return { tables, row };
    }
    const outOfPlan = (row: TechniqueRow): TechniqueRow => ({ ...row, in_gameplan: 0 });

    it('a card moved onto the card in the editor and merged on the other device: shared', async () => {
      const { row } = await mirror([
        outOfPlan(card('s', 'north_south', 'Kimura', 'submission', null, null, '- Figure four')),
        card('b', 'north_south', 'kimura', 'submission', null, 'Far arm out', '- Step over'),
        // Filed in Side Control, no notes: the other device moves it onto
        // North-South in the editor and merges it as stored (its old position).
        card('y', 'side_control_top', 'Kimura', 'submission', null, 'Arm across', ''),
      ]);
      const bIntoS = await mergeTechniques('s', 'b');
      await mergeTechniques('s', 'y');
      const before = await row('s');
      const [undone] = await undoMergeChain(bIntoS, [bIntoS]);
      expect(undone?.partial).toBe('shared');
      expect((await row('s')).trigger).toBe(before.trigger);
      expect((await row('s')).in_gameplan).toBe(1);
    });

    it('a merge known in another tab, undone there, then the card merged here elsewhere: shared', async () => {
      const { row } = await mirror([
        outOfPlan(card('s', 'mount', 'Clock Choke', 'submission', null, null, '- s own')),
        card('b', 'mount', 'clock choke', 'submission', null, 'When they turtle', '- b only'),
        card('t', 'mount', 'Americana', 'submission', null, null, '- t own'),
        card('x', 'mount', 'americana', 'submission', null, null, ''),
      ]);
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date(NOW));
      const bIntoS = await mergeTechniques('s', 'b');
      const xIntoT = await mergeTechniques('t', 'x');
      vi.setSystemTime(new Date('2026-10-21T09:01:00.000Z'));
      await undoMergeChain(xIntoT, [bIntoS, xIntoT]);
      vi.setSystemTime(new Date('2026-10-21T09:02:00.000Z'));
      await mergeTechniques('s', 'x');
      vi.setSystemTime(new Date(LATER));
      // This tab still holds "x into t" as merged.
      const [undone] = await undoMergeChain(bIntoS, [bIntoS, xIntoT]);
      vi.useRealTimers();
      expect(undone?.partial).toBe('shared');
      expect((await row('s')).trigger).toBe('When they turtle');
    });

    it('the card came back by itself (its tombstone lost to an edit): the card that stayed is put back', async () => {
      const { tables, row } = await mirror([
        outOfPlan(card('s', 'mount', 'Clock Choke', 'submission', null, null, '- s own')),
        card('b', 'mount', 'clock choke', 'submission', null, 'When they turtle', '- b only'),
      ]);
      await tables.media?.put(media('v1', 'b', 0) as unknown as Record<string, unknown>);
      const merge = await mergeTechniques('s', 'b');
      const b = await row('b');
      await tables.techniques?.put({
        ...b,
        notes_md: '- b only\n- b edit on the phone',
        deleted_at: null,
        updated_at: '2030-01-01T00:00:00.000Z',
      } as unknown as Record<string, unknown>);
      const [undone] = await undoMergeChain(merge, [merge]);
      expect(undone?.partial).toBeNull();
      expect(await row('s')).toMatchObject({ notes_md: '- s own', trigger: null, in_gameplan: 0 });
      expect((await row('b')).notes_md).toBe('- b only\n- b edit on the phone');
      expect(((await tables.media?.get('v1')) as unknown as MediaRow).owner_id).toBe('b');
    });

    it('undone already (another tab): the second undo says so and writes nothing', async () => {
      const { tables } = await mirror([
        card('s', 'mount', 'Clock Choke', 'submission', null, null, '- s own'),
        card('b', 'mount', 'clock choke', 'submission', null, 'When they turtle', '- b only'),
      ]);
      const merge = await mergeTechniques('s', 'b');
      expect((await undoMergeChain(merge, [merge]))[0]?.partial).toBeNull();
      const ops = (await tables.outbox?.count()) ?? 0;
      expect((await undoMergeChain(merge, [merge]))[0]?.partial).toBe('already');
      expect((await tables.outbox?.count()) ?? 0).toBe(ops);
    });
  });
});
