/**
 * "Find duplicates" (SPEC §7 Library, §6 `POST /api/ai/dedup`): which pairs of
 * real cards the deck check looks at, what a verdict leads to, the judge's
 * prompt, schema and filter (the owner's position rule enforced whatever the
 * model says), and the "Keep both" pairs' stored form.
 */
import { describe, expect, it, vi } from 'vitest';
import { setDbForTesting } from '../src/app/db/dexie';
import { mergeTechniques } from '../src/app/db/merge';
import { KEEP_PAIRS_WAIT_MS, keptPairsForCheck } from '../src/app/screens/dedup/deckApi';
import { KEEP_PAIRS_CACHE_KEY } from '../src/app/screens/dedup/deckMemory';
import { setSyncEngineForTesting, type SyncEngine } from '../src/app/sync/engine';
import {
  applyAutoMerges,
  deckRequestFor,
  runDeckCheck,
  type DeckData,
  type DeckFinding,
} from '../src/app/screens/dedup/deckRun';
import type { MergeSnapshot } from '../src/shared/cardMerge';
import {
  applyKeepPatch,
  DECK_NOTES_MAX,
  DECK_PAIRS_MAX,
  deckCandidatePairs,
  deckCardBrief,
  deckCardBriefSchema,
  deckRequestSchema,
  keepPairKeys,
  keepPairsPatchSchema,
  normalizeKeepPair,
  pairKey,
  parseKeepPairs,
  resolveDeckPair,
  type DeckPair,
  type DeckRequest,
} from '../src/shared/deckCheck';
import {
  buildDedupDeckSystem,
  checkDeckRequest,
  DEDUP_DECK_SCHEMA,
  filterDeckVerdicts,
  formatDeckRequest,
} from '../src/worker/ai/dedupJudge';
import { createAiRoutes, type AiDeps } from '../src/worker/routes/ai';
import type { SrsStateRow, TechniqueRow } from '../src/shared/types';
import { card, DECK_CARDS, DECK_POSITIONS, deckCard } from './helpers/dedupDeck';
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

describe('deckCandidatePairs on the dedup test deck', () => {
  it('the one transition filed from both ends, and one variant-looking pair for the judge', () => {
    expect(deckCandidatePairs(DECK_CARDS, DECK_POSITIONS).map((p) => [p.signal, p.key])).toEqual([
      ['both-ends', 'entry_from_half_guard_/_failed_butterfly entry_to_slx'],
      ['similar-name', 'staircase_triangle_escape triangle_escape'],
    ]);
  });

  it('never pairs a reference page, a dead card, another position (unless both ends), or a kept pair', () => {
    const kept = keepPairKeys([['entry_to_slx', 'entry_from_half_guard_/_failed_butterfly']]);
    expect(deckCandidatePairs(DECK_CARDS, DECK_POSITIONS, kept).map((p) => p.key)).toEqual([
      'staircase_triangle_escape triangle_escape',
    ]);
    const pages = DECK_CARDS.map((row) =>
      row.id === 'triangle_escape' ? { ...row, type: 'reference' } : row,
    );
    expect(deckCandidatePairs(pages, DECK_POSITIONS, kept)).toEqual([]);
    const dead = DECK_CARDS.map((row) =>
      row.id === 'entry_to_slx' ? { ...row, deleted_at: '2026-10-01T00:00:00.000Z' } : row,
    );
    expect(deckCandidatePairs(dead, DECK_POSITIONS).map((p) => p.signal)).toEqual(['similar-name']);
  });

  it('a same-name repeat in one position is an exact pair; different types never pair', () => {
    const twin = card('kimura_2', 'side_control_top', 'kimura', 'submission', null, null);
    const pairs = deckCandidatePairs([...DECK_CARDS, twin], DECK_POSITIONS);
    expect(pairs.find((p) => p.key === pairKey('kimura', 'kimura_2'))?.signal).toBe('exact');
    const otherType = { ...twin, type: 'transition' };
    expect(
      deckCandidatePairs([...DECK_CARDS, otherType], DECK_POSITIONS).some((p) =>
        p.key.includes('kimura_2'),
      ),
    ).toBe(false);
  });
});

describe('resolveDeckPair', () => {
  const pair = (signal: DeckPair['signal']): DeckPair => ({
    key: 'a b',
    aId: 'a',
    bId: 'b',
    signal,
  });
  const verdict = (
    relation: 'same' | 'variant' | 'distinct',
    confidence: 'high' | 'medium' | 'low',
  ) => ({
    key: 'a b',
    reason: 'r',
    relation,
    confidence,
  });

  it('exact or a sure "same" → merged for the user; unsure or a variant → asked; distinct → hidden', () => {
    expect(resolveDeckPair(pair('exact'), undefined)).toBe('auto-merge');
    expect(resolveDeckPair(pair('both-ends'), verdict('same', 'high'))).toBe('auto-merge');
    expect(resolveDeckPair(pair('both-ends'), verdict('same', 'medium'))).toBe('ask');
    expect(resolveDeckPair(pair('similar-name'), verdict('variant', 'high'))).toBe('ask');
    expect(resolveDeckPair(pair('probable'), verdict('distinct', 'high'))).toBe('hide');
  });

  it('no verdict: only the strong signals are asked', () => {
    expect(resolveDeckPair(pair('probable'), undefined)).toBe('ask');
    expect(resolveDeckPair(pair('both-ends'), undefined)).toBe('ask');
    expect(resolveDeckPair(pair('similar-name'), undefined)).toBe('hide');
    expect(resolveDeckPair(pair('shared-notes'), undefined)).toBe('hide');
  });
});

describe('the judge', () => {
  const start = deckCard('entry_to_slx');
  const end = deckCard('entry_from_half_guard_/_failed_butterfly');
  const kimura = deckCard('kimura');
  const kimuraNs = deckCard('kimura_from_ns');
  const request: DeckRequest = deckRequestFor(
    [
      { key: pairKey(start.id, end.id), aId: start.id, bId: end.id, signal: 'both-ends' },
      {
        key: pairKey(kimura.id, kimuraNs.id),
        aId: kimura.id,
        bId: kimuraNs.id,
        signal: 'probable',
      },
    ],
    new Map([start, end, kimura, kimuraNs].map((row) => [row.id, row] as const)),
    DECK_POSITIONS,
  );

  it('the request: each destination resolved, only the positions its cards use, fields clipped', () => {
    expect(request.positions.map((p) => p.id).sort()).toEqual(
      ['half_guard_bottom', 'north_south', 'side_control_top', 'single_leg_x'].sort(),
    );
    expect(request.cards.find((c) => c.id === 'entry_to_slx')?.leadsTo).toBe('single_leg_x');
    const long = deckCardBrief(
      { ...kimura, name: 'K'.repeat(300), trigger: 'T'.repeat(500), notes_md: 'n'.repeat(5000) },
      null,
    );
    expect(deckCardBriefSchema.safeParse(long).success).toBe(true);
    expect(long.trigger?.endsWith('…')).toBe(true);
  });

  it('a cut never splits an emoji: no lone surrogate reaches the judge (run 3, deckCheck.ts:187)', () => {
    // The Messages API refuses a request holding half an emoji (400), so the
    // whole batch went unjudged on every run until the note changed.
    const wellFormed = (s: string): boolean =>
      !/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(s);
    const brief = deckCardBrief(
      {
        ...kimura,
        name: `${'K'.repeat(198)}🥋 grip`,
        trigger: `${'T'.repeat(398)}🥋 then`,
        notes_md: `${'n'.repeat(DECK_NOTES_MAX - 1)}🥋 more notes`,
      },
      null,
    );
    for (const text of [brief.name, brief.trigger ?? '', brief.notesMd]) {
      expect(wellFormed(text), JSON.stringify(text.slice(-4))).toBe(true);
      expect(text.endsWith('…')).toBe(true);
    }
    expect(deckCardBriefSchema.safeParse(brief).success).toBe(true);
    // A whole emoji within the limit stays.
    expect(deckCardBrief({ ...kimura, name: 'Kimura 🥋' }, null).name).toBe('Kimura 🥋');
  });

  it('the schema: additionalProperties false and required on every object, no min/max', () => {
    const text = JSON.stringify(DEDUP_DECK_SCHEMA);
    expect(text).not.toMatch(/minimum|maximum|minLength|maxLength|minItems|maxItems/);
    expect(text.match(/"additionalProperties":false/g)).toHaveLength(2);
  });

  it('the prompt is long enough to be cached (Opus 4.8: 1,024 tokens at least)', () => {
    // About 4.2 characters a token in this prompt: 4,900 characters ≈ 1,170 tokens.
    expect(buildDedupDeckSystem().length).toBeGreaterThan(4900);
  });

  it('the prompt states the owner’s rules and the worked examples', () => {
    const system = buildDedupDeckSystem().replace(/\s+/g, ' ');
    expect(system).toContain(
      'The same technique from a different starting position is a different card',
    );
    expect(system).toContain('one transition filed from both ends');
    expect(system).toContain('choose "distinct"');
    expect(system).toContain('Entry to SLX (Half Guard Bottom, leads to Single Leg X');
  });

  it('the request message lists cards (destination by name) then pairs; a bad pair is refused', () => {
    const text = formatDeckRequest(request);
    expect(text).toContain(
      '<card id="entry_to_slx" position="Half Guard Bottom" type="transition" leads_to="Single Leg X">',
    );
    expect(text).toContain(`<pair key="${pairKey(start.id, end.id)}" a="entry_to_slx"`);
    expect(checkDeckRequest(request)).toBeNull();
    expect(
      checkDeckRequest({ ...request, pairs: [{ key: 'x', aId: 'kimura', bId: 'ghost' }] }),
    ).toMatch(/not sent/);
  });

  it('the filter: the position rule wins, a type gap caps confidence, junk is dropped', () => {
    const raw = {
      verdicts: [
        {
          key: pairKey(kimura.id, kimuraNs.id),
          reason: '  Same lock.  ',
          relation: 'same',
          confidence: 'high',
        },
        {
          key: pairKey(start.id, end.id),
          reason: 'One transition, two ends.',
          relation: 'same',
          confidence: 'high',
        },
        { key: 'ghost pair', reason: 'x', relation: 'same', confidence: 'high' },
        { key: pairKey(start.id, end.id), reason: 'dup', relation: 'distinct', confidence: 'low' },
        { nonsense: true },
      ],
    };
    expect(filterDeckVerdicts(raw, request)).toEqual([
      {
        key: pairKey(start.id, end.id),
        reason: 'One transition, two ends.',
        relation: 'same',
        confidence: 'high',
      },
      {
        key: pairKey(kimura.id, kimuraNs.id),
        reason: 'Same lock.',
        relation: 'distinct',
        confidence: 'high',
      },
    ]);
    const typed = {
      ...request,
      cards: request.cards.map((c) => (c.id === end.id ? { ...c, type: 'sweep' } : c)),
    };
    expect(filterDeckVerdicts({ verdicts: [raw.verdicts[1]] }, typed)[0]?.confidence).toBe(
      'medium',
    );
    expect(filterDeckVerdicts('not json', request)).toEqual([]);
  });

  it('a card id past 200 characters is sent as stored: the batch is not refused (run 3)', () => {
    const long = { ...kimura, id: `${'kimura_'.repeat(40)}x` };
    const body = deckRequestFor(
      [{ key: pairKey(long.id, kimuraNs.id), aId: long.id, bId: kimuraNs.id, signal: 'probable' }],
      new Map([long, kimuraNs].map((row) => [row.id, row] as const)),
      DECK_POSITIONS,
    );
    expect(body.cards.map((c) => c.id)).toContain(long.id);
    expect(deckRequestSchema.safeParse(body).success).toBe(true);
    expect(keepPairsPatchSchema.safeParse({ add: [[long.id, kimuraNs.id]] }).success).toBe(true);
  });

  it('a destination id past 200 characters goes as stored, so the judge can resolve it (B3 round 1)', () => {
    const far = `${'single_leg_x_'.repeat(20)}end`;
    const brief = deckCardBrief({ ...kimura, leads_to: far }, far);
    expect(brief.leadsTo).toBe(far);
    expect(deckCardBriefSchema.safeParse(brief).success).toBe(true);
  });

  it('a verdict echoing the escaped key the prompt showed still names its pair (run 3)', () => {
    // sanitizeId keeps "&" (stance_&_grip_fighting): the prompt shows the key
    // as "&amp;", and the verdict used to be dropped — "answered part of the
    // check" on every run.
    const grip = { ...kimura, id: 'grip_&_break', name: 'Grip & Break' };
    const grip2 = { ...kimuraNs, id: 'grip_"break"', name: 'Grip "Break"' };
    const key = pairKey(grip.id, grip2.id);
    const amp = deckRequestFor(
      [{ key, aId: grip.id, bId: grip2.id, signal: 'probable' }],
      new Map([grip, grip2].map((row) => [row.id, row] as const)),
      DECK_POSITIONS,
    );
    expect(formatDeckRequest(amp)).toContain('&amp;');
    const escaped = key.replaceAll('&', '&amp;').replaceAll('"', '&quot;');
    for (const echoed of [escaped, key]) {
      const verdicts = filterDeckVerdicts(
        {
          verdicts: [
            { key: echoed, reason: 'Two moves.', relation: 'distinct', confidence: 'high' },
          ],
        },
        amp,
      );
      expect(
        verdicts.map((v) => v.key),
        echoed,
      ).toEqual([key]);
    }
  });
});

describe('the "Keep both" pairs', () => {
  it('one stored order, unique, sorted; one card twice is no pair', () => {
    expect(normalizeKeepPair('b', 'a')).toEqual(['a', 'b']);
    expect(normalizeKeepPair('a', 'a')).toBeNull();
    expect(
      applyKeepPatch([['a', 'b']], {
        add: [
          ['d', 'c'],
          ['b', 'a'],
          ['x', 'x'],
        ],
      }),
    ).toEqual([
      ['a', 'b'],
      ['c', 'd'],
    ]);
    expect(
      applyKeepPatch(
        [
          ['a', 'b'],
          ['c', 'd'],
        ],
        { remove: [['b', 'a']] },
      ),
    ).toEqual([['c', 'd']]);
  });

  it('stored text is read leniently', () => {
    expect(parseKeepPairs(null)).toEqual([]);
    expect(parseKeepPairs('{oops')).toEqual([]);
    expect(parseKeepPairs(JSON.stringify([['b', 'a'], ['a', 'b'], ['x'], 7]))).toEqual([
      ['a', 'b'],
    ]);
  });
});

describe('runDeckCheck', () => {
  const data = (): DeckData => ({
    positions: [...DECK_POSITIONS],
    techniques: [...DECK_CARDS],
    srs: [],
  });
  const bothEnds = pairKey('entry_to_slx', 'entry_from_half_guard_/_failed_butterfly');
  const staircase = pairKey('staircase_triangle_escape', 'triangle_escape');

  it('a sure judge merges the both-ends pair (the start survives); a variant is asked', async () => {
    const asked: DeckRequest[] = [];
    const result = await runDeckCheck({
      load: async () => data(),
      keepPairs: async () => [],
      judge: async (request) => {
        asked.push(request);
        return {
          verdicts: [
            {
              key: bothEnds,
              reason: 'One transition, two ends.',
              relation: 'same',
              confidence: 'high',
            },
            {
              key: staircase,
              reason: 'The standing escape.',
              relation: 'variant',
              confidence: 'medium',
            },
          ],
        };
      },
    });
    expect(result.cards).toBe(63);
    expect(result.judge).toBe('done');
    expect(asked).toHaveLength(1);
    expect(asked[0]?.cards.map((c) => c.id).sort()).toEqual(
      [
        'entry_from_half_guard_/_failed_butterfly',
        'entry_to_slx',
        'staircase_triangle_escape',
        'triangle_escape',
      ].sort(),
    );
    expect(result.findings.map((f) => [f.outcome, f.survivor.id, f.absorbed.id, f.reason])).toEqual(
      [
        [
          'auto-merge',
          'entry_to_slx',
          'entry_from_half_guard_/_failed_butterfly',
          'One transition, two ends.',
        ],
        ['ask', 'triangle_escape', 'staircase_triangle_escape', 'The standing escape.'],
      ],
    );
  });

  it('no judge: only the strong signal is asked, never merged; a failing judge says so', async () => {
    const offline = await runDeckCheck({
      load: async () => data(),
      keepPairs: async () => [],
      judge: null,
    });
    expect(offline.judge).toBe('unavailable');
    expect(offline.findings.map((f) => [f.outcome, f.pair.key])).toEqual([['ask', bothEnds]]);
    const failing = await runDeckCheck({
      load: async () => data(),
      keepPairs: async () => {
        throw new Error('offline');
      },
      judge: async () => {
        throw new Error('502');
      },
    });
    expect(failing.judge).toBe('failed');
    expect(failing.findings.map((f) => f.outcome)).toEqual(['ask']);
  });

  it('a third card never merges two the check refuses: two destinations, two types (run 3)', async () => {
    // SYNONYMS fold knee cut / slice / slide: Cut–Slide and Slice–Slide are
    // exact (one destination unset), Cut–Slice is one name with two
    // destinations (only probable). An untyped "Arm Flow" pairs with a sweep
    // and a pass of its name, which never pair. Each group went into one card.
    const cut = card('knee_cut', 'half_guard_top', 'Knee Cut', 'pass', 'side_control_top', null);
    const slice = card('knee_slice', 'half_guard_top', 'Knee Slice', 'pass', 'mount', null);
    const slide = card('knee_slide', 'half_guard_top', 'Knee Slide', 'pass', null, null);
    const flow = card('arm_flow', 'mount', 'Arm Flow', null, null, null);
    const sweep = card('arm_flow_sweep', 'mount', 'arm flow', 'sweep', null, null);
    const pass = card('arm_flow_pass', 'mount', 'ARM FLOW', 'pass', null, null);
    const result = await runDeckCheck({
      load: async () => ({
        positions: [...DECK_POSITIONS],
        techniques: [cut, slice, slide, flow, sweep, pass],
        srs: [],
      }),
      keepPairs: async () => [],
      judge: null,
    });
    const outcome = (x: string, y: string): string | undefined =>
      result.findings.find((f) => f.pair.key === pairKey(x, y))?.outcome;
    expect(outcome('knee_cut', 'knee_slide')).toBe('auto-merge');
    expect(outcome('knee_slice', 'knee_slide')).toBe('auto-merge');
    expect(outcome('knee_cut', 'knee_slice')).toBe('ask');
    expect(outcome('arm_flow', 'arm_flow_sweep')).toBe('auto-merge');
    expect(outcome('arm_flow', 'arm_flow_pass')).toBe('auto-merge');
    expect(outcome('arm_flow_sweep', 'arm_flow_pass')).toBeUndefined();
    const calls: string[] = [];
    const applied = await applyAutoMerges(result.findings, {
      merge: async (survivorId, absorbedId) => {
        calls.push(`${absorbedId}→${survivorId}`);
        throw new Error('no merge expected');
      },
      choose: result.choose,
      versions: result.versions,
      kept: result.kept,
      mergeable: result.mergeable,
    });
    expect(calls).toEqual([]);
    expect(applied.merged).toEqual([]);
    expect(applied.questions.map((q) => q.key).sort()).toEqual(
      [
        pairKey('knee_cut', 'knee_slide'),
        pairKey('knee_slice', 'knee_slide'),
        pairKey('knee_cut', 'knee_slice'),
        pairKey('arm_flow', 'arm_flow_sweep'),
        pairKey('arm_flow', 'arm_flow_pass'),
      ].sort(),
    );
    // Two by two, the rule itself.
    expect(result.mergeable('knee_cut', 'knee_slide')).toBe(true);
    expect(result.mergeable('knee_cut', 'knee_slice')).toBe(false);
    expect(result.mergeable('arm_flow_sweep', 'arm_flow_pass')).toBe(false);
    expect(result.mergeable('arm_flow', 'arm_flow_pass')).toBe(true);
    // An id the check did not read is never mergeable.
    expect(result.mergeable('knee_slide', 'gone')).toBe(false);
  });

  it('a pair the judge called two moves is never merged through a third card (round 1)', async () => {
    // Clock Choke = clock choke (exact); the judge: "Clock Choke Grip" (a
    // close name, judged) is the same as the second (sure) but two moves
    // with the first.
    const one = card('clock_one', 'mount', 'Clock Choke', 'submission', null, null);
    const two = card('clock_two', 'mount', 'clock choke', 'submission', null, null);
    const three = card('clock_three', 'mount', 'Clock Choke Grip', 'submission', null, null);
    const result = await runDeckCheck({
      load: async () => ({
        positions: [...DECK_POSITIONS],
        techniques: [one, two, three],
        srs: [],
      }),
      keepPairs: async () => [],
      judge: async (request) => ({
        verdicts: request.pairs.map((pair) => ({
          key: pair.key,
          reason: 'r',
          relation:
            pair.key === pairKey('clock_one', 'clock_three')
              ? ('distinct' as const)
              : ('same' as const),
          confidence: 'high' as const,
        })),
      }),
    });
    expect(result.mergeable('clock_one', 'clock_three')).toBe(false);
    expect(result.mergeable('clock_two', 'clock_three')).toBe(true);
    const calls: string[] = [];
    const applied = await applyAutoMerges(result.findings, {
      merge: async (survivorId, absorbedId) => {
        calls.push(`${absorbedId}→${survivorId}`);
        throw new Error('no merge expected');
      },
      choose: result.choose,
      versions: result.versions,
      kept: result.kept,
      mergeable: result.mergeable,
    });
    expect(calls).toEqual([]);
    expect(applied.merged).toEqual([]);
  });

  it('a pair whose merge the owner undid is asked, not merged again', async () => {
    const twin = card('kimura_2', 'side_control_top', 'kimura', 'submission', null, null);
    const load = async (): Promise<DeckData> => ({ ...data(), techniques: [...DECK_CARDS, twin] });
    const undone = new Set([pairKey('kimura', 'kimura_2')]);
    const again = await runDeckCheck({ load, keepPairs: async () => [], judge: null, undone });
    expect(again.findings.find((f) => f.pair.key === pairKey('kimura', 'kimura_2'))?.outcome).toBe(
      'ask',
    );
  });

  it('a judge that leaves pairs out of its answer answered only part of the check', async () => {
    const partly = await runDeckCheck({
      load: async () => data(),
      keepPairs: async () => [],
      judge: async () => ({ verdicts: [] }),
    });
    expect(partly.judge).toBe('partial');
  });

  it('kept pairs are never shown; a big check asks in batches of DECK_PAIRS_MAX', async () => {
    const kept = await runDeckCheck({
      load: async () => data(),
      keepPairs: async () => [['entry_to_slx', 'entry_from_half_guard_/_failed_butterfly']],
      judge: null,
    });
    expect(kept.findings).toEqual([]);
    const twins = Array.from({ length: 30 }, (_, i) =>
      card(`twin_${i}`, 'mount', `Twin Move ${i} Choke`, 'submission', null, null),
    );
    const many = Array.from({ length: 30 }, (_, i) =>
      card(`twin_${i}_b`, 'mount', `Twin Move ${i} Chokes`, 'submission', null, null),
    );
    const batches: number[] = [];
    await runDeckCheck({
      load: async () => ({ ...data(), techniques: [...DECK_CARDS, ...twins, ...many] }),
      keepPairs: async () => [],
      judge: async (request) => {
        batches.push(request.pairs.length);
        return { verdicts: [] };
      },
    });
    expect(batches.every((n) => n <= DECK_PAIRS_MAX)).toBe(true);
    expect(batches.length).toBeGreaterThan(1);
  });
});

describe('applyAutoMerges: the certain merges, one group at a time', () => {
  const finding = (
    a: TechniqueRow,
    b: TechniqueRow,
    outcome: DeckFinding['outcome'],
    reason: string | null = null,
  ): DeckFinding => ({
    pair: { key: pairKey(a.id, b.id), aId: a.id, bId: b.id, signal: 'exact' },
    outcome,
    survivor: a,
    absorbed: b,
    reason,
  });
  const at = '2026-10-20T10:00:00.000Z';
  const snapshotFor = (survivorId: string, absorbedId: string): MergeSnapshot => ({
    id: `${at}|${survivorId}|${absorbedId}`,
    mergedAt: at,
    survivorBefore: { ...card(survivorId, 'mount', survivorId, null, null, null) },
    absorbedBefore: { ...card(absorbedId, 'mount', absorbedId, null, null, null) },
    appended: '',
    filled: {},
    inGameplan: { before: 1, after: 1 },
    addedTags: [],
    absorbedTags: [],
    movedMedia: [],
  });
  const a = card('a', 'mount', 'Clock Choke', null, null, null);
  const b = card('b', 'mount', 'clock choke', null, null, null);
  const c = card('c', 'mount', 'Clock Chokes', null, null, null);
  const d = card('d', 'mount', 'Collar Drag', null, null, null);
  /** `choose` by a ranking: the earliest id of the group stays. */
  const ranked =
    (...order: string[]) =>
    (ids: readonly string[]): string =>
      [...ids].sort((x, y) => order.indexOf(x) - order.indexOf(y))[0] ?? '';
  const recorder = () => {
    const calls: string[] = [];
    const merge = async (survivorId: string, absorbedId: string): Promise<MergeSnapshot> => {
      calls.push(`${absorbedId}→${survivorId}`);
      return snapshotFor(survivorId, absorbedId);
    };
    return { calls, merge };
  };
  const NO_VERSIONS: ReadonlyMap<string, string> = new Map();
  const NO_KEPT: ReadonlySet<string> = new Set();
  /** Every two cards could be one (the check's own rules are tested on their own). */
  const ANY_PAIR = (): boolean => true;

  it('a group of repeats goes into its best card, once each; a question is re-pointed or dropped', async () => {
    const { calls, merge } = recorder();
    const result = await applyAutoMerges(
      [
        finding(a, b, 'auto-merge'),
        finding(b, c, 'auto-merge'),
        finding(a, c, 'auto-merge'),
        finding(b, d, 'ask', 'Maybe.'),
      ],
      {
        merge,
        choose: ranked('a', 'b', 'c', 'd'),
        versions: NO_VERSIONS,
        kept: NO_KEPT,
        mergeable: ANY_PAIR,
      },
    );
    expect(calls).toEqual(['b→a', 'c→a']);
    expect(result.merged.map((m) => m.snapshot.id)).toEqual([
      snapshotFor('a', 'b').id,
      snapshotFor('a', 'c').id,
    ]);
    expect(result.questions).toEqual([
      {
        key: pairKey('a', 'd'),
        pair: finding(b, d, 'ask').pair,
        survivorId: 'a',
        absorbedId: 'd',
        reason: 'Maybe.',
      },
    ]);
  });

  it('the best card of the whole group stays, whatever the pairs say (no chain takes it away)', async () => {
    // Each pair alone would keep its first card; c has the strongest history.
    const { calls, merge } = recorder();
    await applyAutoMerges([finding(a, b, 'auto-merge'), finding(b, c, 'auto-merge')], {
      merge,
      choose: ranked('c', 'a', 'b'),
      versions: NO_VERSIONS,
      kept: NO_KEPT,
      mergeable: ANY_PAIR,
    });
    expect(calls).toEqual(['a→c', 'b→c']);
  });

  it('a group holding a pair the owner kept apart is asked, never merged', async () => {
    const { calls, merge } = recorder();
    const result = await applyAutoMerges(
      [finding(a, b, 'auto-merge'), finding(b, c, 'auto-merge')],
      {
        merge,
        choose: ranked('a', 'b', 'c'),
        versions: NO_VERSIONS,
        kept: new Set([pairKey('a', 'c')]),
        mergeable: ANY_PAIR,
      },
    );
    expect(calls).toEqual([]);
    expect(result.questions.map((q) => q.pair.key)).toEqual([pairKey('a', 'b'), pairKey('b', 'c')]);
  });

  it('a group holding a pair the owner undid is asked, never merged (a third copy since)', async () => {
    // a and b were merged, then undone; c is a new copy of both.
    const { calls, merge } = recorder();
    const result = await applyAutoMerges(
      [finding(a, c, 'auto-merge'), finding(b, c, 'auto-merge'), finding(a, b, 'ask')],
      {
        merge,
        choose: ranked('a', 'b', 'c'),
        versions: NO_VERSIONS,
        kept: NO_KEPT,
        mergeable: ANY_PAIR,
        undone: new Set([pairKey('a', 'b')]),
      },
    );
    expect(calls).toEqual([]);
    expect(result.questions.map((q) => q.pair.key).sort()).toEqual(
      [pairKey('a', 'b'), pairKey('a', 'c'), pairKey('b', 'c')].sort(),
    );
  });

  it('the check hands on the pairs the owner undid, for the merges it makes', async () => {
    const undone = new Set([pairKey('a', 'b')]);
    const result = await runDeckCheck({
      load: async () => ({ positions: [...DECK_POSITIONS], techniques: [a, b, c], srs: [] }),
      keepPairs: async () => [],
      judge: null,
      undone,
    });
    expect(result.undone).toEqual(undone);
  });

  it('a question re-pointed onto a kept pair, or onto one asked already, is dropped', async () => {
    const { merge } = recorder();
    const result = await applyAutoMerges(
      [finding(a, b, 'auto-merge'), finding(b, d, 'ask'), finding(a, d, 'ask')],
      {
        merge,
        choose: ranked('a', 'b', 'd'),
        versions: NO_VERSIONS,
        kept: new Set([pairKey('a', 'd')]),
        mergeable: ANY_PAIR,
      },
    );
    expect(result.questions).toEqual([]);
    const twice = await applyAutoMerges(
      [finding(a, b, 'auto-merge'), finding(b, d, 'ask'), finding(a, d, 'ask')],
      {
        merge,
        choose: ranked('a', 'b', 'd'),
        versions: NO_VERSIONS,
        kept: NO_KEPT,
        mergeable: ANY_PAIR,
      },
    );
    expect(twice.questions.map((q) => [q.survivorId, q.absorbedId])).toEqual([['a', 'd']]);
  });

  it('each item has a key of its own: its two cards (merged, or asked after a refusal)', async () => {
    const x = card('x', 'mount', 'Clock Choke', null, null, null);
    const y = card('y', 'mount', 'clock choke', null, null, null);
    const t = card('t', 'mount', 'CLOCK CHOKE', null, null, null);
    const z = card('s', 'mount', 'Clock Chokes', null, null, null);
    const chain = [
      finding(x, y, 'auto-merge'),
      finding(y, t, 'auto-merge'),
      finding(t, z, 'auto-merge'),
    ];
    const { merge } = recorder();
    const all = await applyAutoMerges(chain, {
      merge,
      choose: ranked('s', 't', 'x', 'y'),
      versions: NO_VERSIONS,
      kept: NO_KEPT,
      mergeable: ANY_PAIR,
    });
    const keys = all.merged.map((m) => m.key);
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys.sort()).toEqual([pairKey('s', 't'), pairKey('s', 'x'), pairKey('s', 'y')].sort());
    // x's merge refused: its question and the other merges never share a key.
    const refused = await applyAutoMerges(chain, {
      merge: async (survivorId, absorbedId) => {
        if (absorbedId === 'x') throw new Error('changed since');
        return snapshotFor(survivorId, absorbedId);
      },
      choose: ranked('s', 't', 'x', 'y'),
      versions: NO_VERSIONS,
      kept: NO_KEPT,
      mergeable: ANY_PAIR,
    });
    const every = [...refused.merged.map((m) => m.key), ...refused.questions.map((q) => q.key)];
    expect(new Set(every).size).toBe(every.length);
    expect(refused.questions.map((q) => q.key)).toEqual([pairKey('s', 'x')]);
  });

  it('each merge is made against the versions the check read; the survivor’s moves on', async () => {
    const seen: { survivor?: string; absorbed?: string }[] = [];
    await applyAutoMerges([finding(a, b, 'auto-merge'), finding(a, c, 'auto-merge')], {
      merge: async (survivorId, absorbedId, expect) => {
        seen.push(expect);
        return snapshotFor(survivorId, absorbedId);
      },
      choose: ranked('a', 'b', 'c'),
      versions: new Map([
        ['a', 'va'],
        ['b', 'vb'],
        ['c', 'vc'],
      ]),
      kept: NO_KEPT,
      mergeable: ANY_PAIR,
    });
    expect(seen).toEqual([
      { survivor: 'va', absorbed: 'vb' },
      { survivor: at, absorbed: 'vc' },
    ]);
  });

  it('a refused merge (a card changed since) becomes the user’s call; nothing merges after an abort', async () => {
    const refused = await applyAutoMerges([finding(a, b, 'auto-merge')], {
      merge: async () => {
        throw new Error('a card changed since it was read');
      },
      choose: ranked('a', 'b'),
      versions: NO_VERSIONS,
      kept: NO_KEPT,
      mergeable: ANY_PAIR,
    });
    expect(refused.merged).toEqual([]);
    expect(refused.questions.map((q) => [q.survivorId, q.absorbedId])).toEqual([['a', 'b']]);
    const controller = new AbortController();
    controller.abort();
    await expect(
      applyAutoMerges([finding(a, b, 'auto-merge')], {
        merge: async () => snapshotFor('a', 'b'),
        choose: ranked('a', 'b'),
        versions: NO_VERSIONS,
        kept: NO_KEPT,
        mergeable: ANY_PAIR,
        signal: controller.signal,
      }),
    ).rejects.toBeDefined();
  });

  it('on the mirror: a card renamed and moved by a sync since the read is not merged', async () => {
    const { db, tables } = memorySyncDb();
    setDbForTesting(db);
    setSyncEngineForTesting(QUIET);
    try {
      const first = card('a', 'mount', 'Arm Triangle', 'submission', null, null, '- a1');
      const twin = card('b', 'mount', 'arm triangle', 'submission', null, null, '- b1');
      await tables.positions?.bulkPut(DECK_POSITIONS as unknown as Record<string, unknown>[]);
      await tables.techniques?.bulkPut([first, twin] as unknown as Record<string, unknown>[]);
      const result = await runDeckCheck({
        load: async () => ({
          positions: [...DECK_POSITIONS],
          techniques: (await tables.techniques?.toArray()) as unknown as TechniqueRow[],
          srs: [],
        }),
        keepPairs: async () => [],
        judge: null,
      });
      await tables.techniques?.put({
        ...twin,
        name: 'Arm Triangle from Side Control',
        position_id: 'side_control_top',
        updated_at: '2026-10-20T10:00:30.000Z',
      } as unknown as Record<string, unknown>);
      const { merged, questions } = await applyAutoMerges(result.findings, {
        merge: (survivorId, absorbedId, expect) =>
          mergeTechniques(survivorId, absorbedId, { expect }),
        choose: result.choose,
        versions: result.versions,
        kept: result.kept,
        mergeable: ANY_PAIR,
      });
      expect(merged).toEqual([]);
      expect(questions).toHaveLength(1);
      expect(await tables.techniques?.get('b')).toMatchObject({ deleted_at: null });
    } finally {
      setDbForTesting(null);
      setSyncEngineForTesting(null);
    }
  });
});

describe('the check end to end: chains, both ends, two destinations', () => {
  const srs = (id: string, repetitions: number): SrsStateRow => ({
    technique_id: id,
    ease_factor: 2.5,
    interval_days: repetitions * 3,
    repetitions,
    next_review: '2026-10-20T10:00:00.000Z',
    last_review: '2026-10-19T10:00:00.000Z',
    seed_ease_factor: 2.5,
    seed_interval_days: 0,
    seed_repetitions: 0,
    seed_next_review: null,
    seed_last_review: null,
    updated_at: '2026-10-19T10:00:00.000Z',
  });
  const sure = async (request: DeckRequest) => ({
    verdicts: request.pairs.map((p) => ({
      key: p.key,
      reason: 'Same move.',
      relation: 'same' as const,
      confidence: 'high' as const,
    })),
  });
  const calls: string[] = [];
  const record = async (survivorId: string, absorbedId: string): Promise<MergeSnapshot> => {
    calls.push(`${absorbedId}→${survivorId}`);
    const row = (id: string) => card(id, 'mount', id, null, null, null);
    return {
      id: `x|${survivorId}|${absorbedId}`,
      mergedAt: '2026-10-20T10:00:00.000Z',
      survivorBefore: row(survivorId),
      absorbedBefore: row(absorbedId),
      appended: '',
      filled: {},
      inGameplan: { before: 1, after: 1 },
      addedTags: [],
      absorbedTags: [],
      movedMedia: [],
    };
  };

  it('three exact repeats: the best-reviewed card stays', async () => {
    calls.length = 0;
    const a = card('a', 'mount', 'Clock Choke', 'submission', null, null, '- a1');
    const b = card('b', 'mount', 'clock choke', 'submission', null, 'When they turtle', '- b1');
    const c = card('c', 'mount', 'CLOCK CHOKE', 'submission', null, null, '- c1');
    const result = await runDeckCheck({
      load: async () => ({
        positions: [...DECK_POSITIONS],
        techniques: [a, b, c],
        srs: [srs('a', 0), srs('b', 10), srs('c', 3)],
      }),
      keepPairs: async () => [],
      judge: null,
    });
    await applyAutoMerges(result.findings, { ...result, merge: record });
    expect(calls.sort()).toEqual(['a→b', 'c→b']);
  });

  it('a chain the judge is sure of keeps the strongest history, never through a kept pair', async () => {
    calls.length = 0;
    const shared = '- Grip the collar deep with the far hand\n- Turn to the hips side and drive';
    const a = card('a', 'mount', 'Clock Choke', 'submission', null, 'When they turtle up', '- Sit');
    const b = card('b', 'mount', 'clock choke', 'submission', null, null, shared);
    const c = card('c', 'mount', 'Collar Turn Finish', 'submission', null, null, shared);
    const load = async (): Promise<DeckData> => ({
      positions: [...DECK_POSITIONS],
      techniques: [a, b, c],
      srs: [srs('a', 10), srs('b', 0), srs('c', 3)],
    });
    const result = await runDeckCheck({ load, keepPairs: async () => [], judge: sure });
    await applyAutoMerges(result.findings, { ...result, merge: record });
    expect(calls.sort()).toEqual(['b→a', 'c→a']);
    calls.length = 0;
    const kept = await runDeckCheck({ load, keepPairs: async () => [['a', 'c']], judge: sure });
    const { questions } = await applyAutoMerges(kept.findings, { ...kept, merge: record });
    expect(calls).toEqual([]);
    expect(questions.map((q) => pairKey(q.survivorId, q.absorbedId))).not.toContain(
      pairKey('a', 'c'),
    );
  });

  it('both ends and a twin of the end card: the start card (it carries the edge) stays', async () => {
    calls.length = 0;
    const start = deckCard('entry_to_slx');
    const end = deckCard('entry_from_half_guard_/_failed_butterfly');
    const twin: TechniqueRow = {
      ...end,
      id: 'zz_entry_from_half_guard',
      notes_md: '- Collar drag',
    };
    const result = await runDeckCheck({
      load: async () => ({
        positions: [...DECK_POSITIONS],
        techniques: [...DECK_CARDS, twin],
        srs: [srs(start.id, 2), srs(end.id, 0), srs(twin.id, 6)],
      }),
      keepPairs: async () => [],
      judge: sure,
    });
    await applyAutoMerges(result.findings, { ...result, merge: record });
    expect(calls.filter((call) => call.startsWith(`${start.id}→`))).toEqual([]);
    expect(calls).toContain(`${end.id}→${start.id}`);
  });

  it('both ends and a repeat of the start card: the start card (it carries the edge) stays', async () => {
    calls.length = 0;
    const start = deckCard('entry_to_slx');
    const end = deckCard('entry_from_half_guard_/_failed_butterfly');
    const repeat: TechniqueRow = {
      ...start,
      id: 'a_entry_to_single_leg_x',
      name: 'Entry to Single Leg X',
      leads_to: null,
      notes_md: '- Hook the far leg first',
    };
    const result = await runDeckCheck({
      load: async () => ({
        positions: [...DECK_POSITIONS],
        techniques: [start, end, repeat],
        srs: [srs(start.id, 0), srs(repeat.id, 2), srs(end.id, 5)],
      }),
      keepPairs: async () => [],
      judge: sure,
    });
    await applyAutoMerges(result.findings, { ...result, merge: record });
    expect(calls.length).toBeGreaterThan(0);
    expect(calls.every((call) => call.endsWith(`→${start.id}`))).toBe(true);
  });

  it('one name, two destinations: never certain — asked, whatever the judge', async () => {
    const toSide = card(
      'knee_cut',
      'half_guard_top',
      'Knee Cut',
      'pass',
      'side_control_top',
      'Knee shield cleared',
      '- Cut to side control',
    );
    const toMount = card(
      'knee_cut_2',
      'half_guard_top',
      'Knee Cut',
      'pass',
      'mount',
      'They flatten out',
      '- Cut straight to mount',
    );
    expect(deckCandidatePairs([toSide, toMount], DECK_POSITIONS).map((p) => p.signal)).toEqual([
      'probable',
    ]);
    const result = await runDeckCheck({
      load: async () => ({
        positions: [...DECK_POSITIONS],
        techniques: [toSide, toMount],
        srs: [],
      }),
      keepPairs: async () => [],
      judge: async () => ({ verdicts: [] }),
    });
    expect(result.findings.map((f) => f.outcome)).toEqual(['ask']);
  });
});

describe('the kept pairs for a check', () => {
  it('a server that does not answer in time: the pairs last kept on the device', async () => {
    vi.useFakeTimers();
    const store = new Map([[KEEP_PAIRS_CACHE_KEY, JSON.stringify([['a', 'b']])]]);
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => void store.set(key, value),
      removeItem: (key: string) => void store.delete(key),
    });
    vi.stubGlobal(
      'fetch',
      (_url: string, init?: RequestInit) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () =>
            reject(new DOMException('aborted', 'AbortError')),
          );
        }),
    );
    try {
      const pending = keptPairsForCheck();
      await vi.advanceTimersByTimeAsync(KEEP_PAIRS_WAIT_MS);
      await expect(pending).resolves.toEqual([['a', 'b']]);
      // The sheet closing still aborts the check.
      const controller = new AbortController();
      const closing = keptPairsForCheck(controller.signal);
      controller.abort();
      await expect(closing).rejects.toBeDefined();
    } finally {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  });
});

describe('POST /api/ai/dedup through createAiRoutes (fake model)', () => {
  const start = deckCard('entry_to_slx');
  const end = deckCard('entry_from_half_guard_/_failed_butterfly');
  const body = deckRequestFor(
    [{ key: pairKey(start.id, end.id), aId: start.id, bId: end.id, signal: 'both-ends' }],
    new Map([start, end].map((row) => [row.id, row] as const)),
    DECK_POSITIONS,
  );
  const env = { ANTHROPIC_API_KEY: 'test-key' } as unknown as Env;

  function routesAnswering(message: unknown, seen: Array<Record<string, unknown>> = []) {
    return createAiRoutes({
      async createMessage(_env, params) {
        seen.push(params as unknown as Record<string, unknown>);
        if (message instanceof Error) throw message;
        return message as Awaited<ReturnType<AiDeps['createMessage']>>;
      },
      async streamMessage() {
        throw new Error('not used');
      },
    });
  }
  const post = (routes: ReturnType<typeof createAiRoutes>, payload: unknown) =>
    routes.request(
      '/dedup',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      },
      env,
    );
  const answer = (verdicts: unknown) => ({
    stop_reason: 'end_turn',
    content: [{ type: 'text', text: JSON.stringify({ verdicts }) }],
  });

  it('asks opus at high effort with the schema, and returns the verdicts made safe', async () => {
    const seen: Array<Record<string, unknown>> = [];
    const routes = routesAnswering(
      answer([
        {
          key: body.pairs[0]?.key,
          reason: 'One transition, two ends.',
          relation: 'same',
          confidence: 'high',
        },
        { key: 'ghost pair', reason: 'x', relation: 'same', confidence: 'high' },
      ]),
      seen,
    );
    const response = await post(routes, body);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      verdicts: [
        {
          key: body.pairs[0]?.key,
          reason: 'One transition, two ends.',
          relation: 'same',
          confidence: 'high',
        },
      ],
    });
    const params = seen[0] ?? {};
    expect(params).toMatchObject({
      model: 'claude-opus-4-8',
      max_tokens: 16_000,
      thinking: { type: 'adaptive' },
      output_config: { effort: 'high', format: { type: 'json_schema' } },
    });
    expect(params.temperature).toBeUndefined();
    expect(JSON.stringify(params.messages)).toContain('leads_to=\\"Single Leg X\\"');
  });

  it('refuses a bad body, a pair naming a card not sent; maps the model’s failures', async () => {
    const routes = routesAnswering(answer([]));
    expect((await post(routes, { pairs: [] })).status).toBe(400);
    expect(
      (await post(routes, { ...body, pairs: [{ key: 'k', aId: start.id, bId: 'ghost' }] })).status,
    ).toBe(400);
    expect(
      (await post(routesAnswering({ stop_reason: 'refusal', content: [] }), body)).status,
    ).toBe(422);
    expect(
      (await post(routesAnswering({ stop_reason: 'max_tokens', content: [] }), body)).status,
    ).toBe(502);
    expect((await post(routesAnswering(new Error('down')), body)).status).toBe(502);
    const noKey = await routesAnswering(answer([])).request(
      '/dedup',
      { method: 'POST', body: JSON.stringify(body) },
      { ANTHROPIC_API_KEY: '' } as unknown as Env,
    );
    expect(noKey.status).toBe(503);
  });
});
