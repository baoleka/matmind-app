/**
 * shared/rules/questions.ts + scenarios.ts — the drill's question bank
 * (SPEC §7 "Rules"): every answer computed from an official fact, ids unique
 * and stable, answers among the options, the cross-federation questions
 * unambiguous, and the REV PIN: a question whose answer changes without a
 * rev bump fails here ("run npm run rules:revs").
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ITEM_REVS, itemRev } from '../src/shared/rules/itemRevs';
import { ORG_RULES, verdictFor } from '../src/shared/rules/legality';
import { buildRuleItems, fingerprintOf, ITEM_KINDS } from '../src/shared/rules/questions';
import { SCENARIOS } from '../src/shared/rules/scenarios';
import { topicOrder } from '../src/shared/rules/curriculum';
import { isTechClass } from '../src/shared/rules/types';

const items = buildRuleItems();
const byId = new Map(items.map((item) => [item.id, item]));
const answer = (id: string): string | undefined => byId.get(id)?.answer;

interface PinEntry {
  rev: number;
  hash: string;
  retired?: true;
}
const pin = JSON.parse(
  readFileSync(new URL('./fixtures/rules-item-revs.json', import.meta.url), 'utf8'),
) as Record<string, PinEntry>;

describe('the bank', () => {
  it('is built once and shared read-only (the facts are static)', () => {
    expect(buildRuleItems()).toBe(items);
    expect(Object.isFrozen(items)).toBe(true);
  });

  it('ids are unique and every kind is represented', () => {
    expect(byId.size).toBe(items.length);
    const kinds = new Set(items.map((item) => item.kind));
    for (const kind of ITEM_KINDS) expect(kinds.has(kind), kind).toBe(true);
  });

  it('every answer is one of its options (explain-it cards have neither)', () => {
    for (const item of items) {
      if (item.kind === 'explain') {
        expect(item.options, item.id).toEqual([]);
        expect(item.answer, item.id).toBe('');
      } else {
        expect(item.options, item.id).toContain(item.answer);
        expect(new Set(item.options).size, item.id).toBe(item.options.length);
        expect(item.options.length, item.id).toBeGreaterThanOrEqual(2);
      }
    }
  });

  it('nothing unclear is ever asked', () => {
    for (const item of items) expect(item.answer, item.id).not.toBe('unclear');
    // ADCC's "no belly-down cross ashi" is never defined: never a question.
    expect(items.some((item) => item.id.includes('belly_down_cross_ashi'))).toBe(false);
  });

  it('neck cranks and can openers are asked now the documents settle them', () => {
    expect(byId.get('ibjjf.legal.neck_crank.c4')?.answer).toBe('dq');
    expect(byId.get('ibjjf.legal.can_opener.c6')?.answer).toBe('dq');
    expect(byId.get('adcc.legal.neck_crank.ai')?.answer).toBe('illegal');
    // The European Opens ban the can opener below professional.
    expect(byId.get('adcc.legal.can_opener.ai')?.answer).toBe('illegal');
    expect(byId.get('grappling.legal.can_opener.c3')?.answer).toBe('dq');
    expect(byId.get('grappling.legal.spiking.c4_nogi')?.answer).toBe('dq');
  });

  it('a submission stopped out of bounds scores 2 in IBJJF too: no "which federation" question', () => {
    expect(byId.get('ibjjf.points.oob_submission')?.answer).toBe('2');
    expect(byId.get('grappling.points.oob_submission')?.answer).toBe('2');
    expect(byId.has('contrast.oob_submission')).toBe(false);
  });

  it('legality questions come only from official rows', () => {
    for (const item of items) {
      if (item.kind !== 'legal' || item.org === null) continue;
      const tech = item.params['tech'];
      const row = ORG_RULES[item.org].legality.find((r) => r.tech === tech);
      expect(row?.status, item.id).toBe('official');
    }
  });

  it('is in curriculum order (topic by topic)', () => {
    const orders = items.map((item) => topicOrder(item.topic));
    expect(orders).toEqual([...orders].sort((a, b) => a - b));
    expect(items[0]?.topic).toBe('reaping');
  });

  it('every scenario resolves from an official fact', () => {
    for (const scenario of SCENARIOS) {
      expect(() => scenario.answer(), scenario.id).not.toThrow();
      expect(scenario.options, scenario.id).toContain(scenario.answer());
    }
  });
});

describe('answers that must not drift (spot checks against the facts sheets)', () => {
  it('legality for a blue belt', () => {
    expect(answer('ibjjf.legal.heel_hook.c4')).toBe('dq');
    expect(answer('ibjjf.legal.straight_ankle_lock.c4')).toBe('legal');
    expect(answer('ibjjf.legal.knee_bar.c4')).toBe('dq');
    expect(answer('ibjjf.legal.wrist_lock.c4')).toBe('legal');
    expect(answer('adcc.legal.heel_hook.ai')).toBe('illegal');
    // Above beginners the toe hold is left open ("foot locks that twist the knee"?): never asked.
    expect(answer('adcc.legal.toe_hold.ai')).toBeUndefined();
    expect(answer('adcc.legal.toe_hold.beg')).toBe('illegal');
    expect(answer('grappling.legal.heel_hook.c3')).toBe('dq');
    expect(answer('grappling.legal.knee_reaping.c3')).toBe('legal');
    expect(answer('grappling.legal.heel_hook.c4_nogi')).toBe('legal');
  });

  it('reaping, graded', () => {
    expect(answer('ibjjf.graded.knee_reaping.foot_past_midline.c4')).toBe('penalty');
    expect(answer('ibjjf.graded.knee_reaping.foot_past_body_limit.c4')).toBe('dq');
    expect(answer('ibjjf.graded.knee_reaping.opponent_stands_up.c4')).toBe('reset');
    expect(byId.has('ibjjf.graded.knee_reaping.foot_past_midline.c6')).toBe(false);
  });

  it('points, clocks, ladders', () => {
    expect(answer('ibjjf.points.mount')).toBe('4');
    expect(answer('adcc.points.mount')).toBe('2');
    expect(answer('adcc.points.back')).toBe('3');
    expect(answer('grappling.points.back')).toBe('4');
    expect(answer('ibjjf.clock.adult_blue')).toBe('6');
    expect(answer('ibjjf.clock.master1_blue')).toBe('5');
    expect(answer('adcc.clock.ai')).toBe('6');
    expect(answer('adcc.clock.beg')).toBe('5');
    expect(answer('grappling.clock.adult')).toBe('5');
    expect(answer('ibjjf.ladder.2')).toBe('advantageToOpponent');
    expect(answer('ibjjf.ladder.4')).toBe('dq');
    expect(answer('grappling.ladder.2')).toBe('twoToOpponent');
    expect(byId.has('adcc.ladder.1')).toBe(false);
  });

  it('fouls and contrasts', () => {
    expect(answer('ibjjf.foul.flee_position')).toBe('penaltyPlusTwo');
    expect(answer('ibjjf.foul.flee_submission')).toBe('dq');
    expect(answer('adcc.foul.guard_pull')).toBe('minusOne');
    expect(answer('contrast.body_triangle_points')).toBe('adcc');
    expect(answer('contrast.body_triangle_nothing')).toBe('grappling');
    expect(answer('contrast.body_triangle_advantage')).toBe('ibjjf');
    expect(answer('contrast.advantages')).toBe('ibjjf');
  });

  it('scenarios', () => {
    expect(answer('ibjjf.scn.pass_then_mount')).toBe('7');
    expect(answer('adcc.scn.pass_then_mount')).toBe('3');
    expect(answer('ibjjf.scn.takedown_after_pull')).toBe('0');
    expect(answer('ibjjf.scn.double_pull_first_top')).toBe('advantage');
    expect(answer('adcc.scn.pull_first_half')).toBe('nothing');
    expect(answer('adcc.scn.pull_final_first_half')).toBe('minusOne');
    expect(answer('grappling.scn.sweep_5050')).toBe('standing');
  });
});

describe('one changed rule resets only the questions it decides (the rev pin)', () => {
  it('every legality, graded or foul question of a federation offers the same options', () => {
    const seen = new Map<string, string>();
    for (const item of items) {
      if (item.org === null || !['legal', 'graded', 'foul'].includes(item.kind)) continue;
      const key = `${item.org}.${item.kind}`;
      const options = item.options.join(',');
      const first = seen.get(key);
      if (first === undefined) seen.set(key, options);
      else expect(options, item.id).toBe(first);
    }
    expect(seen.get('ibjjf.graded')).toBe('legal,reset,penalty,dq');
  });

  it('a contrast is asked only when all three federations state the fact officially', () => {
    expect(
      items
        .filter((item) => item.kind === 'contrast')
        .map((item) => item.id)
        .sort(),
    ).toEqual(
      [
        'contrast.advantages',
        'contrast.back_three',
        'contrast.body_triangle_advantage',
        'contrast.body_triangle_nothing',
        'contrast.body_triangle_points',
        'contrast.clean_takedown',
        'contrast.minus_points',
        'contrast.mount_two',
        'contrast.overtime',
      ].sort(),
    );
    // Grappling Industries never says whether pass + mount add up.
    expect(byId.has('contrast.no_chaining')).toBe(false);
  });

  it('a graded question is a case its federation page shows for that division', () => {
    for (const item of items) {
      if (item.kind !== 'graded' || item.org === null || item.bucket === null) continue;
      const [, bucket = ''] = item.bucket.split(':');
      const tech = item.params['tech'];
      if (!isTechClass(tech)) throw new Error(item.id);
      const shown = verdictFor(item.org, bucket, tech)?.graded ?? [];
      expect(
        shown.some((g) => g.case === item.params['case'] && g.consequence === item.answer),
        item.id,
      ).toBe(true);
    }
  });
});

describe('the rev pin', () => {
  it('every question is pinned with its current fingerprint (else: npm run rules:revs)', () => {
    const stale: string[] = [];
    for (const item of items) {
      const entry = pin[item.id];
      if (entry === undefined || entry.retired === true || entry.hash !== fingerprintOf(item)) {
        stale.push(item.id);
      }
    }
    expect(stale, 'run `npm run rules:revs`').toEqual([]);
  });

  it('a retired id stays retired until it is rebuilt', () => {
    for (const [id, entry] of Object.entries(pin)) {
      expect(entry.retired === true, id).toBe(!byId.has(id));
    }
  });

  it('itemRevs.ts carries exactly the pinned revs above 1', () => {
    const expected = Object.fromEntries(
      Object.entries(pin)
        .filter(([, e]) => e.rev > 1 && e.retired !== true)
        .map(([id, e]) => [id, e.rev]),
    );
    expect(ITEM_REVS).toEqual(expected);
    for (const item of items) expect(itemRev(item.id), item.id).toBe(pin[item.id]?.rev);
  });

  it('the fingerprint reads the answer, not the wording', () => {
    const item = byId.get('ibjjf.legal.heel_hook.c4');
    expect(item).toBeDefined();
    if (item === undefined) return;
    expect(fingerprintOf({ ...item, params: { tech: 'heel_hook', note: 'reworded' } })).toBe(
      fingerprintOf(item),
    );
    expect(fingerprintOf({ ...item, answer: 'legal' })).not.toBe(fingerprintOf(item));
  });
});
