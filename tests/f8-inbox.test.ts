/**
 * F8 tests: Inbox pure logic — proposal parsing, merge-plan resolution
 * (dangling ids downgrade to new, tombstones excluded), append preview,
 * apply-plan writes (id collision suffixes, chained double-append, accepted
 * filtering, metadata mapping), manual-convert prefill, list formatting.
 * Phase 4 (spec §3.3 I-6 / I-10): the Inbox's type and leads-to controls
 * became selects; the draft shape and the apply mapping did not move.
 */
import { describe, expect, it } from 'vitest';
import {
  appendNotes,
  appendTail,
  buildApplyPlan,
  decideEntry,
  buildMergePlan,
  countAccepted,
  deriveId,
  formatAge,
  manualConvertPrefill,
  parseProposal,
  previewText,
  updateEntryInPlan,
} from '../src/app/screens/inbox/inboxLogic';
import { TECHNIQUE_TYPES } from '../src/app/screens/library/libraryLogic';
import { REFERENCE_TYPE } from '../src/shared/reviewCard';
import type { PositionRow, StructureProposal, TechniqueRow } from '../src/shared/types';

const T0 = '2026-07-01T10:00:00.000Z';

function position(id: string, name: string, over: Partial<PositionRow> = {}): PositionRow {
  return {
    id,
    name,
    kind: 'position',
    type: null,
    notes_md: '',
    sort_order: 0,
    created_at: T0,
    updated_at: T0,
    deleted_at: null,
    ...over,
  };
}

function technique(
  id: string,
  positionId: string,
  name: string,
  over: Partial<TechniqueRow> = {},
): TechniqueRow {
  return {
    id,
    position_id: positionId,
    name,
    type: null,
    leads_to: null,
    trigger: null,
    priority: null,
    cue: null,
    gi_only: 0,
    in_gameplan: 1,
    notes_md: '',
    sort_order: 0,
    created_at: T0,
    updated_at: T0,
    deleted_at: null,
    ...over,
  };
}

const halfGuard = position('half_guard_bottom', 'Half Guard Bottom');
const kneeCut = technique('knee_cut', 'half_guard_bottom', 'Knee Cut', {
  notes_md: 'Line one.\nLine two.',
  trigger: 'Opponent postures',
  type: 'pass',
});

describe('parseProposal', () => {
  it('round-trips a valid proposal', () => {
    const proposal: StructureProposal = {
      targets: [{ positionId: 'half_guard_bottom', entries: [] }],
      summary: 'ok',
    };
    expect(parseProposal(JSON.stringify(proposal))).toEqual(proposal);
  });

  it('returns null for null, corrupt JSON, and schema mismatches', () => {
    expect(parseProposal(null)).toBeNull();
    expect(parseProposal('{not json')).toBeNull();
    expect(parseProposal(JSON.stringify({ targets: 'nope' }))).toBeNull();
  });
});

describe('buildMergePlan', () => {
  it('resolves existing positions and append targets, prefilling metadata from the row', () => {
    const plan = buildMergePlan(
      {
        targets: [
          {
            positionId: 'half_guard_bottom',
            entries: [
              {
                action: 'append',
                techniqueId: 'knee_cut',
                name: 'Knee Cut',
                notesMd: 'New detail.',
              },
            ],
          },
        ],
        summary: 's',
      },
      [halfGuard],
      [kneeCut],
    );
    const target = plan.targets[0];
    const entry = target?.entries[0];
    expect(target?.position?.id).toBe('half_guard_bottom');
    expect(target?.danglingPosition).toBe(false);
    expect(entry?.action).toBe('append');
    expect(entry?.existing?.id).toBe('knee_cut');
    expect(entry?.accepted).toBe(true);
    // Metadata the AI didn't mention is prefilled from the existing row so an
    // apply never nulls it out.
    expect(entry?.trigger).toBe('Opponent postures');
    expect(entry?.type).toBe('pass');
  });

  it('downgrades a dangling techniqueId to new instead of dropping the notes', () => {
    const plan = buildMergePlan(
      {
        targets: [
          {
            positionId: 'half_guard_bottom',
            entries: [
              { action: 'update', techniqueId: 'ghost', name: 'Ghost Sweep', notesMd: 'x' },
            ],
          },
        ],
        summary: 's',
      },
      [halfGuard],
      [kneeCut],
    );
    const entry = plan.targets[0]?.entries[0];
    expect(entry?.action).toBe('new');
    expect(entry?.originalAction).toBe('update');
    expect(entry?.danglingTechnique).toBe(true);
  });

  it('falls back to sanitizeId(name) matching when techniqueId is omitted', () => {
    const plan = buildMergePlan(
      {
        targets: [
          {
            positionId: 'half_guard_bottom',
            entries: [{ action: 'append', name: 'Knee Cut', notesMd: 'x' }],
          },
        ],
        summary: 's',
      },
      [halfGuard],
      [kneeCut],
    );
    expect(plan.targets[0]?.entries[0]?.existing?.id).toBe('knee_cut');
  });

  it('turns a dangling positionId into a to-be-created position (no data loss)', () => {
    const plan = buildMergePlan(
      {
        targets: [
          { positionId: 'nope', entries: [{ action: 'new', name: 'Thing', notesMd: 'x' }] },
        ],
        summary: 's',
      },
      [halfGuard],
      [],
    );
    const target = plan.targets[0];
    expect(target?.position).toBeNull();
    expect(target?.newPosition?.name).toBe('nope');
    expect(target?.danglingPosition).toBe(true);
  });

  it('ignores tombstoned rows when resolving', () => {
    const deadTechnique = technique('knee_cut', 'half_guard_bottom', 'Knee Cut', {
      deleted_at: T0,
    });
    const plan = buildMergePlan(
      {
        targets: [
          {
            positionId: 'half_guard_bottom',
            entries: [
              { action: 'append', techniqueId: 'knee_cut', name: 'Knee Cut', notesMd: 'x' },
            ],
          },
        ],
        summary: 's',
      },
      [halfGuard],
      [deadTechnique],
    );
    expect(plan.targets[0]?.entries[0]?.action).toBe('new');
  });

  it('notes onto a reference page keep the sentinel, whatever type the AI proposed', () => {
    // The AI's index never shows the sentinel, so a proposed type must not
    // silently turn a reference page back into a review card (SPEC §3, §7).
    const principles = technique('general_principles', 'half_guard_bottom', 'General Principles', {
      type: REFERENCE_TYPE,
      in_gameplan: 0,
    });
    const plan = buildMergePlan(
      {
        targets: [
          {
            positionId: 'half_guard_bottom',
            entries: [
              {
                action: 'append',
                techniqueId: 'general_principles',
                name: 'General Principles',
                notesMd: 'Frames before hips.',
                metadata: { type: 'sweep', trigger: 'Opponent flattens me' },
              },
              // An append (an update that would delete lines is a correction,
              // which fills only the card's blank fields — review 17).
              {
                action: 'append',
                techniqueId: 'knee_cut',
                name: 'Knee Cut',
                notesMd: 'x',
                metadata: { type: 'sweep' },
              },
            ],
          },
        ],
        summary: 's',
      },
      [halfGuard],
      [kneeCut, principles],
    );
    const [onReference, onCard] = plan.targets[0]?.entries ?? [];
    expect(onReference?.existing?.id).toBe('general_principles');
    expect(onReference?.type).toBe(REFERENCE_TYPE);
    // Other proposed metadata still applies, and a card still takes the AI's type.
    expect(onReference?.trigger).toBe('Opponent flattens me');
    expect(onCard?.type).toBe('sweep');
    // The apply writes the kept sentinel unchanged.
    const apply = buildApplyPlan(plan, [halfGuard], [kneeCut, principles]);
    const write = apply.techniques.find((t) => t.id === 'general_principles');
    expect(write?.type).toBe(REFERENCE_TYPE);
    expect(write?.notes_md).toBe('Frames before hips.');
  });

  // Review round 1: the switch may move between the preview and the apply
  // (another device, another tab). The sentinel is judged on the LIVE row.
  describe('the Review card switch moved after the preview was built', () => {
    const append = (metadata: { type?: string }): StructureProposal => ({
      targets: [
        {
          positionId: 'half_guard_bottom',
          entries: [
            {
              action: 'append',
              techniqueId: 'knee_cut',
              name: 'Knee Cut',
              notesMd: 'New line.',
              metadata,
            },
          ],
        },
      ],
      summary: 's',
    });
    const asReference = {
      ...kneeCut,
      type: REFERENCE_TYPE,
      updated_at: '2026-07-02T10:00:00.000Z',
    };
    const key = (plan: ReturnType<typeof buildMergePlan>): string =>
      plan.targets[0]?.entries[0]?.key ?? '';
    const written = (plan: ReturnType<typeof buildMergePlan>, live: TechniqueRow) =>
      buildApplyPlan(plan, [halfGuard], [live]).techniques[0];

    it('a card at plan time, a reference page at apply time: the page stays one, the notes chain on the live row', () => {
      const plan = buildMergePlan(append({ type: 'transition' }), [halfGuard], [kneeCut]);
      expect(plan.targets[0]?.entries[0]?.type).toBe('transition');
      const live = { ...asReference, notes_md: 'Live notes.' };
      expect(written(plan, live)).toMatchObject({
        type: REFERENCE_TYPE,
        notes_md: 'Live notes.\n\nNew line.',
      });
      // Even a type the learner picked in that preview: they never saw the page.
      const picked = updateEntryInPlan(plan, key(plan), { type: 'sweep' });
      expect(written(picked, live)?.type).toBe(REFERENCE_TYPE);
      // Control: still a card at apply time, the proposed or picked type applies.
      expect(written(plan, kneeCut)?.type).toBe('transition');
      expect(written(picked, kneeCut)?.type).toBe('sweep');
    });

    it('a reference page at plan time, a card at apply time: the untouched sentinel is not written back', () => {
      const plan = buildMergePlan(append({ type: 'transition' }), [halfGuard], [asReference]);
      expect(plan.targets[0]?.entries[0]?.type).toBe(REFERENCE_TYPE);
      const switchedBack = { ...kneeCut, type: 'pass', updated_at: '2026-07-03T10:00:00.000Z' };
      expect(written(plan, switchedBack)?.type).toBe('pass');
      // A listed type the learner picked on the page is their own switch back.
      const picked = updateEntryInPlan(plan, key(plan), { type: 'sweep' });
      expect(written(picked, switchedBack)?.type).toBe('sweep');
      expect(written(picked, asReference)?.type).toBe('sweep');
      // Control: still a page at apply time, the untouched sentinel is kept.
      expect(written(plan, asReference)?.type).toBe(REFERENCE_TYPE);
    });
  });
});

describe('buildMergePlan — id-less name resolution across positions', () => {
  // Real seed-data shape: the SAME technique name exists under two positions.
  const slx = position('single_leg_x', 'Single Leg X');
  const deepX = position('deep_x_guard', 'Deep X Guard');
  const kGuard = position('k_guard', 'K Guard');
  const entrySlx = technique('entry_to_slx', 'single_leg_x', 'Entry to SLX', {
    notes_md: 'From butterfly.',
  });
  const entryDeepX = technique('entry_to_slx_2', 'deep_x_guard', 'Entry to SLX', {
    notes_md: 'From deep half.',
  });

  function planFor(positionId: string, techniques: TechniqueRow[]) {
    return buildMergePlan(
      {
        targets: [
          { positionId, entries: [{ action: 'append', name: 'Entry to SLX', notesMd: 'x' }] },
        ],
        summary: 's',
      },
      [slx, deepX, kGuard],
      techniques,
    );
  }

  it('resolves WITHIN the target position first, even against a same-name row elsewhere', () => {
    const inDeepX = planFor('deep_x_guard', [entrySlx, entryDeepX]);
    expect(inDeepX.targets[0]?.entries[0]?.existing?.id).toBe('entry_to_slx_2');
    const inSlx = planFor('single_leg_x', [entrySlx, entryDeepX]);
    expect(inSlx.targets[0]?.entries[0]?.existing?.id).toBe('entry_to_slx');
  });

  it('downgrades to new when the target position misses and the global match is ambiguous', () => {
    const entry = planFor('k_guard', [entrySlx, entryDeepX]).targets[0]?.entries[0];
    expect(entry?.existing).toBeNull();
    expect(entry?.action).toBe('new');
    expect(entry?.danglingTechnique).toBe(true);
  });

  it('never lands on another position’s card, even a unique one: a new card in its own position', () => {
    // The same technique from another starting position is another card
    // (owner decision 2026-10-20) — no global name fallback.
    const plan = planFor('k_guard', [entrySlx]);
    const entry = plan.targets[0]?.entries[0];
    expect(entry?.existing).toBeNull();
    expect(entry?.action).toBe('new');
    expect(entry?.danglingTechnique).toBe(true);
    const apply = buildApplyPlan(plan, [slx, deepX, kGuard], [entrySlx]);
    expect(apply.techniques[0]).toMatchObject({ isNew: true, position_id: 'k_guard' });
  });
});

describe('updateEntryInPlan / countAccepted', () => {
  const basePlan = buildMergePlan(
    {
      targets: [
        {
          positionId: 'half_guard_bottom',
          entries: [
            { action: 'new', name: 'A', notesMd: 'a' },
            { action: 'new', name: 'B', notesMd: 'b' },
          ],
        },
      ],
      summary: 's',
    },
    [halfGuard],
    [],
  );

  it('patches one entry immutably and updates the accepted count', () => {
    expect(countAccepted(basePlan)).toBe(2);
    const next = updateEntryInPlan(basePlan, '0.1', { accepted: false, name: 'B2' });
    expect(countAccepted(next)).toBe(1);
    expect(next.targets[0]?.entries[1]?.name).toBe('B2');
    // Original untouched:
    expect(basePlan.targets[0]?.entries[1]?.accepted).toBe(true);
  });
});

describe('appendTail / appendNotes', () => {
  it('returns short notes whole', () => {
    expect(appendTail('one\ntwo')).toEqual({ tail: 'one\ntwo', truncated: false });
  });

  it('truncates long notes at a line boundary', () => {
    const lines = Array.from({ length: 50 }, (_, i) => `line number ${i}`).join('\n');
    const preview = appendTail(lines, 100);
    expect(preview.truncated).toBe(true);
    expect(preview.tail.length).toBeLessThanOrEqual(100);
    expect(preview.tail.startsWith('line number')).toBe(true);
    expect(lines.endsWith(preview.tail)).toBe(true);
  });

  it('appendNotes separates with a blank line and handles empty bases', () => {
    expect(appendNotes('base.\n', 'added')).toBe('base.\n\nadded');
    expect(appendNotes('', 'added')).toBe('added');
    expect(appendNotes('base.', '   ')).toBe('base.');
  });
});

describe('deriveId', () => {
  it('sanitizes and suffixes on collision (_2, _3, …)', () => {
    expect(deriveId('Knee Cut', new Set())).toBe('knee_cut');
    expect(deriveId('Knee Cut', new Set(['knee_cut']))).toBe('knee_cut_2');
    expect(deriveId('Knee Cut', new Set(['knee_cut', 'knee_cut_2']))).toBe('knee_cut_3');
  });
});

describe('buildApplyPlan', () => {
  it('creates new positions before their techniques and maps metadata', () => {
    const plan = buildMergePlan(
      {
        targets: [
          {
            newPosition: { name: 'K Guard', kind: 'position' },
            entries: [
              {
                action: 'new',
                name: 'Backside Entry',
                notesMd: 'Notes.',
                metadata: { type: 'sweep', priority: 1, giOnly: true, trigger: 'They stand' },
              },
            ],
          },
        ],
        summary: 's',
      },
      [halfGuard],
      [kneeCut],
    );
    const apply = buildApplyPlan(plan, [halfGuard], [kneeCut]);
    expect(apply.positions).toEqual([
      { id: 'k_guard', name: 'K Guard', kind: 'position', type: null },
    ]);
    expect(apply.techniques).toHaveLength(1);
    const write = apply.techniques[0];
    expect(write).toMatchObject({
      isNew: true,
      id: 'backside_entry',
      position_id: 'k_guard',
      type: 'sweep',
      priority: 1,
      gi_only: 1,
      trigger: 'They stand',
      notes_md: 'Notes.',
    });
    expect(apply.acceptedCount).toBe(1);
  });

  it('skips rejected entries and whole targets with none accepted', () => {
    let plan = buildMergePlan(
      {
        targets: [
          {
            newPosition: { name: 'K Guard', kind: 'position' },
            entries: [{ action: 'new', name: 'Only One', notesMd: 'x' }],
          },
        ],
        summary: 's',
      },
      [],
      [],
    );
    plan = updateEntryInPlan(plan, '0.0', { accepted: false });
    const apply = buildApplyPlan(plan, [], []);
    expect(apply.positions).toHaveLength(0); // no accepted entries → no ghost position
    expect(apply.techniques).toHaveLength(0);
    expect(apply.acceptedCount).toBe(0);
  });

  it('a position deleted while its preview was open is made again: no card under a grave (review 2026-12-30)', () => {
    const entries = [{ action: 'new' as const, name: 'Leg Drag', notesMd: '- Pull it across' }];
    const plan = buildMergePlan(
      { targets: [{ positionId: 'half_guard_bottom', entries }], summary: '' },
      [halfGuard],
      [],
    );
    const apply = buildApplyPlan(plan, [{ ...halfGuard, deleted_at: T0 }], []);
    const [made] = apply.positions;
    expect(made).toMatchObject({ name: halfGuard.name, kind: halfGuard.kind });
    expect(made?.id).not.toBe(halfGuard.id);
    expect(apply.techniques.map((row) => row.position_id)).toEqual([made?.id]);
  });

  it('suffixes new technique ids against ALL known ids, including tombstones', () => {
    const dead = technique('knee_cut_2', 'half_guard_bottom', 'Knee Cut 2', { deleted_at: T0 });
    const halfGuardTop = position('half_guard_top', 'Half Guard Top');
    // Another starting position: a card of its own (in Half Guard Bottom it
    // would repeat the live Knee Cut and go into it, see the dedup tests).
    const plan = buildMergePlan(
      {
        targets: [
          {
            positionId: 'half_guard_top',
            entries: [{ action: 'new', name: 'Knee Cut', notesMd: 'fresh take' }],
          },
        ],
        summary: 's',
      },
      [halfGuard, halfGuardTop],
      [kneeCut, dead],
    );
    const apply = buildApplyPlan(plan, [halfGuard, halfGuardTop], [kneeCut, dead]);
    // knee_cut taken by the live row, knee_cut_2 by the tombstone → _3.
    expect(apply.techniques[0]?.id).toBe('knee_cut_3');
    expect(apply.techniques[0]?.position_id).toBe('half_guard_top');
  });

  it('chains two accepted appends onto the same technique (no lost first append)', () => {
    const plan = buildMergePlan(
      {
        targets: [
          {
            positionId: 'half_guard_bottom',
            entries: [
              {
                action: 'append',
                techniqueId: 'knee_cut',
                name: 'Knee Cut',
                notesMd: 'First add.',
              },
              {
                action: 'append',
                techniqueId: 'knee_cut',
                name: 'Knee Cut',
                notesMd: 'Second add.',
              },
            ],
          },
        ],
        summary: 's',
      },
      [halfGuard],
      [kneeCut],
    );
    const apply = buildApplyPlan(plan, [halfGuard], [kneeCut]);
    expect(apply.techniques).toHaveLength(1);
    expect(apply.techniques[0]?.notes_md).toBe('Line one.\nLine two.\n\nFirst add.\n\nSecond add.');
    expect(apply.acceptedCount).toBe(2);
  });

  // Fix 1b: buildApplyPlan re-resolves append/update entries against the rows
  // passed AT APPLY TIME, so notes chain on the live notes_md.
  it('bases an append on the LIVE notes, not the plan-time snapshot (remote edit kept)', () => {
    const plan = buildMergePlan(
      {
        targets: [
          {
            positionId: 'half_guard_bottom',
            entries: [
              {
                action: 'append',
                techniqueId: 'knee_cut',
                name: 'Knee Cut',
                notesMd: 'First add.',
              },
            ],
          },
        ],
        summary: 's',
      },
      [halfGuard],
      [kneeCut], // plan-time snapshot: 'Line one.\nLine two.'
    );
    const remoteEdited = { ...kneeCut, notes_md: 'Line one.\nLine two.\n\nRemote addition.' };
    const apply = buildApplyPlan(plan, [halfGuard], [remoteEdited]);
    expect(apply.techniques[0]?.notes_md).toBe(
      'Line one.\nLine two.\n\nRemote addition.\n\nFirst add.',
    );
  });

  it('a technique tombstoned since planning becomes a CREATE (dead row never revived)', () => {
    const plan = buildMergePlan(
      {
        targets: [
          {
            positionId: 'half_guard_bottom',
            entries: [
              {
                action: 'append',
                techniqueId: 'knee_cut',
                name: 'Knee Cut',
                notesMd: 'First add.',
              },
            ],
          },
        ],
        summary: 's',
      },
      [halfGuard],
      [kneeCut],
    );
    const dead = { ...kneeCut, deleted_at: T0 };
    const apply = buildApplyPlan(plan, [halfGuard], [dead]);
    const write = apply.techniques[0];
    expect(write?.isNew).toBe(true);
    expect(write?.id).toBe('knee_cut_2'); // the tombstone keeps its id (§7 collision rule)
    expect(write?.position_id).toBe('half_guard_bottom');
    expect(write?.notes_md).toBe('First add.');
  });

  // Fix 1a: apply runs in ONE transaction that rolls back completely, so a
  // retry always re-derives against pristine content → identical ids. This
  // pins the determinism the transaction relies on, and documents the drift
  // a half-applied plan would cause.
  it('re-derives identical ids on a clean retry; half-applied content would drift them', () => {
    const plan = buildMergePlan(
      {
        targets: [
          {
            newPosition: { name: 'K Guard', kind: 'position' },
            entries: [{ action: 'new', name: 'Backside Entry', notesMd: 'n' }],
          },
        ],
        summary: 's',
      },
      [halfGuard],
      [kneeCut],
    );
    const first = buildApplyPlan(plan, [halfGuard], [kneeCut]);
    const retry = buildApplyPlan(plan, [halfGuard], [kneeCut]);
    expect(retry).toEqual(first);
    expect(first.positions[0]?.id).toBe('k_guard');
    expect(first.techniques[0]?.id).toBe('backside_entry');
    // Content a hypothetical partial apply left behind is reused, never
    // duplicated: the new position is the live one of that name, and the
    // card that repeats takes the note (the dedup guard).
    const drift = buildApplyPlan(
      plan,
      [halfGuard, position('k_guard', 'K Guard')],
      [kneeCut, technique('backside_entry', 'k_guard', 'Backside Entry')],
    );
    expect(drift.positions).toEqual([]);
    expect(drift.techniques).toEqual([
      expect.objectContaining({ id: 'backside_entry', isNew: false, notes_md: 'n' }),
    ]);
    expect(drift.guarded).toEqual(['Backside Entry']);
  });

  it('onto a card from a new target position: asked first, and the card never moves', () => {
    const plan = buildMergePlan(
      {
        targets: [
          {
            // AI put the entry under another (new) target position: the
            // card is in another position, so the user decides (SPEC §7,
            // review 2026-10-20) — and the existing technique must NOT be moved.
            newPosition: { name: 'Elsewhere', kind: 'position' },
            entries: [
              {
                action: 'update',
                techniqueId: 'knee_cut',
                name: 'Knee Cut',
                notesMd: 'Rewritten.',
              },
            ],
          },
        ],
        summary: 's',
      },
      [halfGuard],
      [kneeCut],
    );
    expect(plan.targets[0]?.entries[0]?.resolution).toMatchObject({
      kind: 'ask',
      why: 'other-position',
    });
    expect(buildApplyPlan(plan, [halfGuard], [kneeCut]).techniques).toEqual([]);
    // "Same — add to it": its new lines go in, the card stays where it is.
    const same = decideEntry(plan, '0.0', { goTo: 'knee_cut' }, [kneeCut]);
    const apply = buildApplyPlan(same, [halfGuard], [kneeCut]);
    const write = apply.techniques[0];
    expect(write?.notes_md).toBe('Line one.\nLine two.\n\nRewritten.');
    expect(write?.position_id).toBe('half_guard_bottom');
    expect(write?.isNew).toBe(false);
    // A new position is only created when a card is created in it.
    expect(apply.positions).toEqual([]);
  });
});

describe('manualConvertPrefill', () => {
  it('cuts a long first line never inside an emoji (B3 round 1)', () => {
    // A name saved with half an emoji failed every Find duplicates batch it rode in.
    const { name } = manualConvertPrefill(`${'x'.repeat(79)}🥋 grip fight`);
    expect(name).toBe('x'.repeat(79));
    expect(manualConvertPrefill(`${'x'.repeat(78)}🥋 grip`).name).toBe(`${'x'.repeat(78)}🥋`);
  });

  it('uses the first non-empty line (sans #) as name, rest as notes', () => {
    expect(manualConvertPrefill('\n# Knee Cut Counter\nUnderhook early.\nKick through.')).toEqual({
      name: 'Knee Cut Counter',
      notesMd: 'Underhook early.\nKick through.',
    });
  });

  it('handles single-line and empty input', () => {
    expect(manualConvertPrefill('just a thought')).toEqual({ name: 'just a thought', notesMd: '' });
    expect(manualConvertPrefill('   \n ')).toEqual({ name: 'New technique', notesMd: '' });
  });

  it('caps the derived name at 80 chars', () => {
    const long = 'x'.repeat(200);
    expect(manualConvertPrefill(long).name).toHaveLength(80);
  });
});

describe('formatAge / previewText', () => {
  const now = Date.parse('2026-07-08T12:00:00.000Z');

  it('formats relative ages', () => {
    expect(formatAge('2026-07-08T11:59:40.000Z', now)).toBe('just now');
    expect(formatAge('2026-07-08T11:15:00.000Z', now)).toBe('45m ago');
    expect(formatAge('2026-07-08T05:00:00.000Z', now)).toBe('7h ago');
    expect(formatAge('2026-07-05T12:00:00.000Z', now)).toBe('3d ago');
  });

  it('collapses whitespace and ellipsizes previews', () => {
    expect(previewText('  knee   cut\n\ndetails ')).toBe('knee cut details');
    expect(previewText('')).toBe('(empty note)');
    const long = 'word '.repeat(60);
    const preview = previewText(long, 40);
    expect(preview.endsWith('…')).toBe(true);
    expect(preview.length).toBeLessThanOrEqual(40);
    // Cut across an emoji: never half of it (B3 review round 3).
    const belt = String.fromCodePoint(0x1f94b);
    expect(previewText(`${'x'.repeat(138)}${belt} grip`)).toBe(`${'x'.repeat(138)}…`);
  });
});

// ─── Phase 4: the selects write what the free-text inputs wrote (I-6/I-10) ───

describe('merge draft + apply mapping under the Phase 4 selects (I-10)', () => {
  const proposal: StructureProposal = {
    targets: [
      {
        positionId: 'half_guard_bottom',
        entries: [
          {
            action: 'new',
            name: 'Old School',
            notesMd: '- Underhook first',
            metadata: { type: 'guard pass', leadsTo: 'Side Control Top' },
          },
        ],
      },
    ],
    summary: 's',
  };
  const plan = buildMergePlan(proposal, [halfGuard], []);
  const key = plan.targets[0]?.entries[0]?.key ?? '';
  const written = (patch: Parameters<typeof updateEntryInPlan>[2]) =>
    buildApplyPlan(updateEntryInPlan(plan, key, patch), [halfGuard], []).techniques[0];

  it('MergeEntryDraft keeps its shape (the view binds these fields)', () => {
    expect(Object.keys(plan.targets[0]?.entries[0] ?? {}).sort()).toEqual(
      [
        'key',
        'action',
        'originalAction',
        'existing',
        'danglingTechnique',
        'accepted',
        'name',
        'notesMd',
        'type',
        'leadsTo',
        'trigger',
        'priority',
        'cue',
        'giOnly',
        // The dedup check (SPEC §3): how it settled the entry, the AI's own
        // entry, where it is checked, its "Goes to" cards, the lines left
        // out, the kept lines the card also says elsewhere, the mentions
        // folded into it.
        'resolution',
        'proposed',
        'positionId',
        'choices',
        'covered',
        'elsewhere',
        'repeated',
        'folded',
      ].sort(),
    );
  });

  it('an untouched entry writes the AI values verbatim — an unlisted type, a raw leads-to name', () => {
    const write = written({});
    expect(write?.type).toBe('guard pass');
    expect(write?.leads_to).toBe('Side Control Top');
  });

  it('every type option reaches the technique write as the same string the free-text input wrote', () => {
    for (const type of TECHNIQUE_TYPES) expect(written({ type })?.type).toBe(type);
    // The '' (placeholder) option clears the column exactly like an emptied input.
    expect(written({ type: null })?.type).toBeNull();
  });

  it('a picked leads-to position writes its id; clearing it writes null', () => {
    expect(written({ leadsTo: 'side_control_top' })?.leads_to).toBe('side_control_top');
    expect(written({ leadsTo: null })?.leads_to).toBeNull();
  });
});
