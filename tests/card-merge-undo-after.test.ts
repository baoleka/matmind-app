/**
 * An Undo after the card that stayed was changed (SPEC §7 Library "Find
 * duplicates", fourth review): a capture applied in the Inbox, or the
 * editor's "Add to it instead", may leave a line out — or keep the card's
 * trigger — because the merge brought it. Undo is exact only while the card
 * is as the merge left it; once changed, the other card comes back and
 * nothing is taken out ('edited').
 */
import { afterEach, describe, expect, it } from 'vitest';
import { setDbForTesting } from '../src/app/db/dexie';
import { mergeTechniques, undoMergeChain } from '../src/app/db/merge';
import { writeTechnique } from '../src/app/db/repo';
import { buildApplyPlan, buildMergePlan } from '../src/app/screens/inbox/inboxLogic';
import { addToOverlay } from '../src/app/screens/library/TechniqueEditor';
import { setSyncEngineForTesting, type SyncEngine } from '../src/app/sync/engine';
import type { PositionRow, StructureProposal, TechniqueRow } from '../src/shared/types';
import { card, DECK_POSITIONS } from './helpers/dedupDeck';
import { memorySyncDb } from './helpers/memorySyncDb';

const QUIET: SyncEngine = {
  triggerSync: () => undefined,
  syncNow: () => Promise.resolve(),
  bootstrap: () => Promise.resolve(),
  signIn: () => Promise.resolve('resumed' as const),
  discardFailed: () => Promise.resolve(),
  noteLocalMutation: () => undefined,
  getStatus: () => ({ state: 'idle', pending: 0, deadLettered: 0 }),
  subscribe: () => () => undefined,
  start: () => undefined,
  stop: () => undefined,
};

afterEach(() => {
  setDbForTesting(null);
  setSyncEngineForTesting(null);
});

async function deck(survivor: TechniqueRow, absorbed: TechniqueRow) {
  const { db, tables } = memorySyncDb();
  setDbForTesting(db);
  setSyncEngineForTesting(QUIET);
  await tables.positions?.bulkPut(DECK_POSITIONS as unknown as Record<string, unknown>[]);
  await tables.techniques?.bulkPut([survivor, absorbed] as unknown as Record<string, unknown>[]);
  const row = async (id: string) => (await tables.techniques?.get(id)) as unknown as TechniqueRow;
  /** The real Inbox plan and apply, as Apply writes them. */
  const capture = async (entry: StructureProposal['targets'][number]['entries'][number]) => {
    const proposal: StructureProposal = {
      targets: [{ positionId: survivor.position_id, entries: [entry] }],
      summary: 'a capture',
    };
    const positions = (await db.positions.toArray()) as PositionRow[];
    const plan = buildMergePlan(proposal, positions, await db.techniques.toArray());
    const writes = buildApplyPlan(plan, positions, await db.techniques.toArray());
    for (const write of writes.techniques) {
      const { isNew, ...input } = write;
      void isNew;
      await writeTechnique(input);
    }
    return plan.targets[0]?.entries[0];
  };
  return { row, capture };
}

const clockChoke = card('s', 'mount', 'Clock Choke', 'submission', null, null, '- A own line');
const repeat = card(
  'b',
  'mount',
  'clock choke',
  'submission',
  null,
  'When they turtle',
  '- Collar grip deep in the neck\n- B only line',
);

describe('an Undo after the card that stayed was changed', () => {
  it('an Inbox capture that relied on the merged lines: nothing comes out of the card', async () => {
    const { row, capture } = await deck(clockChoke, repeat);
    const merge = await mergeTechniques('s', 'b');
    const entry = await capture({
      action: 'new',
      name: 'Clock Choke',
      notesMd: '- Collar grip deep in the neck\n- Walk the legs around to finish',
      metadata: { trigger: 'Opponent turtles with the collar open' },
    });
    // The capture left its first line out: the merge had brought it.
    expect(entry?.covered).toEqual(['- Collar grip deep in the neck']);
    const captured = await row('s');
    const [undone] = await undoMergeChain(merge, [merge]);
    expect(undone?.partial).toBe('edited');
    const after = await row('s');
    expect(after.notes_md).toBe(captured.notes_md);
    expect(after.trigger).toBe('When they turtle');
    expect((await row('b')).deleted_at).toBeNull();
  });

  it('the editor’s "Add to it instead" after the merge: the same', async () => {
    const { row } = await deck(clockChoke, repeat);
    const merge = await mergeTechniques('s', 'b');
    const target = await row('s');
    const overlay = addToOverlay(target, {
      targetId: 's',
      notes: '- Collar grip deep in the neck\n- Walk the legs around to finish',
      fields: { type: 'submission', leads_to: null, trigger: 'X', priority: null, cue: null },
      tags: [],
    });
    await writeTechnique({
      id: 's',
      position_id: 'mount',
      name: target.name,
      notes_md: overlay.notes,
      trigger: overlay.fields.trigger,
    });
    const saved = await row('s');
    const [undone] = await undoMergeChain(merge, [merge]);
    expect(undone?.partial).toBe('edited');
    expect((await row('s')).notes_md).toBe(saved.notes_md);
    expect((await row('s')).notes_md).toContain('Collar grip deep in the neck');
  });

  it('a capture that repeats a merged line in another place: its tree stays whole', async () => {
    const kimura = card('s', 'north_south', 'Kimura', 'submission', null, null, '- Figure four');
    const twin = card('b', 'north_south', 'kimura', 'submission', null, null, '- Grip and roll');
    const { row, capture } = await deck(kimura, twin);
    const merge = await mergeTechniques('s', 'b');
    await capture({
      action: 'new',
      name: 'Kimura',
      notesMd:
        '**If he posts:**\n- Grip and roll\n\n**If he hides the arm:**\n- Step over to mount',
    });
    const captured = await row('s');
    expect(captured.notes_md).toContain('**If he posts:**\n- Grip and roll');
    const [undone] = await undoMergeChain(merge, [merge]);
    expect(undone?.partial).toBe('edited');
    expect((await row('s')).notes_md).toBe(captured.notes_md);
  });

  it('the owner tidies their own line away in favour of the merged one: nothing comes out', async () => {
    const { row } = await deck(
      { ...clockChoke, notes_md: '- Collar deep\n- Walk the legs around' },
      { ...repeat, notes_md: '- Feed the collar deep, four fingers in' },
    );
    const merge = await mergeTechniques('s', 'b');
    const merged = await row('s');
    // The merged line says it better: the owner deletes their own and saves.
    await writeTechnique({
      id: 's',
      position_id: 'mount',
      name: merged.name,
      notes_md: merged.notes_md.replace('- Collar deep\n', ''),
    });
    const tidied = await row('s');
    const [undone] = await undoMergeChain(merge, [merge]);
    expect(undone?.partial).toBe('edited');
    expect((await row('s')).notes_md).toBe(tidied.notes_md);
    expect((await row('s')).notes_md).toContain('Feed the collar deep, four fingers in');
  });

  it('a card left as the merge left it comes back exactly as it was', async () => {
    const { row } = await deck(
      { ...clockChoke, notes_md: '**If he turtles:**\n- Collar deep' },
      repeat,
    );
    const merge = await mergeTechniques('s', 'b');
    const [undone] = await undoMergeChain(merge, [merge]);
    expect(undone?.partial).toBeNull();
    const after = await row('s');
    expect(after.notes_md).toBe('**If he turtles:**\n- Collar deep');
    expect(after.trigger).toBeNull();
  });
});
