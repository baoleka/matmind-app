/**
 * shared/rules — the three federations' legality charts, restated here
 * INDEPENDENTLY from the facts sheets (`matmind-specs/facts-rules-*.md`, read
 * off the official documents on 2026-10-27): a typo in an org file can't
 * agree with this double entry by accident. Plus the lookups (verdictFor,
 * graded cases, forYou, options).
 */
import { describe, expect, it } from 'vitest';
import {
  consequenceOptions,
  forYou,
  gradedConsequence,
  ORG_RULES,
  shownCases,
  verdictFor,
} from '../src/shared/rules/legality';
import {
  TECH_CLASSES,
  type Consequence,
  type LegalityRow,
  type OrgId,
  type TechClass,
} from '../src/shared/rules/types';

const CODE: Readonly<Record<string, Consequence>> = {
  L: 'legal',
  D: 'dq',
  P: 'penalty',
  N: 'notPenalised',
  W: 'warningThenDq',
  I: 'illegal',
  U: 'unclear',
};

/** One string per technique: the consequence code in each bucket, in bucket order. */
type Chart = Partial<Record<TechClass, string>>;

// IBJJF Rules Book p. 29 — columns C3 (white), C4 (blue/purple), C5 (brown/black
// except adult no-gi), C6 (adult brown/black no-gi). Rows: 3 / 16 / 15 / 20 /
// 14 / 13 / 12 / 17 / 18 / 19 / 10 / 9 / 22 / 24 / 11 / 23 / 21 / 26; jumping
// guard 6.2.2 W; hands on the throat 6.2.3 I. Row 22 "spinal lock without
// choke" covers neck cranks: its examples (photo 22, p. 31) are a seated crank
// from behind and a can opener in the closed guard.
const IBJJF_CHART: Chart = {
  straight_ankle_lock: 'LLLL',
  ankle_lock_turning: 'DDLL',
  toe_hold: 'DDLL',
  toe_hold_outward: 'DDDL',
  knee_bar: 'DDLL',
  calf_slicer: 'DDLL',
  bicep_slicer: 'DDLL',
  heel_hook: 'DDDL',
  knee_twisting_lock: 'DDDL',
  knee_reaping: 'PPPL',
  wrist_lock: 'DLLL',
  kidney_squeeze: 'DLLL',
  neck_crank: 'DDDD',
  can_opener: 'DDDD',
  spinal_lock: 'DDDD',
  throat_attack: 'DDDD',
  small_joint: 'DDDD',
  jumping_closed_guard: 'PLLL',
  head_outside_single: 'NLLL',
  scissor_takedown: 'DDDD',
  slam: 'DDDD',
  spiking: 'DDDD',
};

// ADCC European Opens (adcombat.com "ADCC Rules for Beginners & Intermediate",
// pasted by the owner 2026-10-27) — beginners, then advanced / intermediate.
// The page lists what is ILLEGAL; anything not listed is allowed (the scissor
// takedown and jumping guard too: only the Americas Opens ban them). Unclear
// (never quizzed): a turning ankle lock and an outward toe hold ("No any foot
// locks that twist the knee"?); above beginners, a toe hold (banned by name for
// beginners only — but a foot lock that twists the knee?) and a twister ("No
// spine twisters" for beginners only — but "No neck cranks" above?).
// "illegal": the page names no sanction.
const ADCC_CHART: Chart = {
  straight_ankle_lock: 'LL',
  ankle_lock_turning: 'UU',
  toe_hold: 'IU',
  toe_hold_outward: 'UU',
  knee_bar: 'IL',
  calf_slicer: 'IL',
  bicep_slicer: 'IL',
  heel_hook: 'II',
  knee_twisting_lock: 'II',
  knee_reaping: 'LL',
  wrist_lock: 'LL',
  kidney_squeeze: 'LL',
  neck_crank: 'II',
  can_opener: 'II',
  crossface: 'II',
  crucifix: 'II',
  spinal_lock: 'IU',
  throat_attack: 'II',
  small_joint: 'II',
  jumping_closed_guard: 'LL',
  scissor_takedown: 'LL',
  slam: 'II',
  spiking: 'II',
};

// Grappling Industries chart p. 21 — C2 (white / no-gi Beginner), C3 (blue,
// purple gi / no-gi Intermediate), C4 gi (brown, black), C4 no-gi (Advanced).
// ILLEGAL = DQ (§9.6); the knee reap in C2 is a warning first (note 2). Spiking:
// "not allowed" (slam note) — a chart ban, so a DQ (§9.6). A can opener is a
// neck crank ("Neck/Spinal Crank").
const GRAPPLING_CHART: Chart = {
  straight_ankle_lock: 'LLLL',
  ankle_lock_turning: 'LLLL',
  toe_hold: 'DLLL',
  toe_hold_outward: 'DLLL',
  knee_bar: 'DLLL',
  calf_slicer: 'DLLL',
  bicep_slicer: 'DLLL',
  heel_hook: 'DDDL',
  knee_twisting_lock: 'DDDL',
  knee_reaping: 'WLLL',
  wrist_lock: 'LLLL',
  kidney_squeeze: 'LLLL',
  neck_crank: 'DDLL',
  can_opener: 'DDLL',
  spinal_lock: 'DDLL',
  throat_attack: 'DDDD',
  jumping_closed_guard: 'DLLL',
  head_outside_single: 'LLLL',
  scissor_takedown: 'DDDL',
  slam: 'DDDD',
  spiking: 'DDDD',
};

const CHARTS: Readonly<Record<OrgId, Chart>> = {
  ibjjf: IBJJF_CHART,
  adcc: ADCC_CHART,
  grappling: GRAPPLING_CHART,
};

describe.each(['ibjjf', 'adcc', 'grappling'] as const)('%s chart', (org) => {
  const rules = ORG_RULES[org];
  const chart = CHARTS[org];

  it('lists exactly the techniques of the restated chart, once each', () => {
    const techs = rules.legality.map((row) => row.tech);
    expect(new Set(techs).size).toBe(techs.length);
    expect([...techs].sort()).toEqual(Object.keys(chart).sort());
  });

  it.each(Object.entries(chart))('%s matches the official chart', (tech, codes) => {
    const expected = [...codes].map((c) => CODE[c]);
    const actual = rules.buckets.map((b) => verdictFor(org, b, tech as TechClass)?.consequence);
    expect(actual).toEqual(expected);
  });

  it('every row has a cell for every bucket and only those', () => {
    for (const row of rules.legality) {
      expect(Object.keys(row.cells).sort(), row.tech).toEqual([...rules.buckets].sort());
    }
  });

  it('unverified rows hold only unclear cells; an official row decides at least one level (the levels its document leaves open are unclear, never asked)', () => {
    for (const row of rules.legality) {
      const cells = Object.values(row.cells as Readonly<Record<string, Consequence>>);
      if (row.status === 'unverified')
        expect(
          cells.every((c) => c === 'unclear'),
          row.tech,
        ).toBe(true);
      else
        expect(
          cells.some((c) => c !== 'unclear'),
          row.tech,
        ).toBe(true);
    }
  });
});

describe('graded cases', () => {
  it('IBJJF knee reaping: midline → penalty; body limit, submission, 50/50 inside turn → DQ', () => {
    const at = (c: string) => gradedConsequence('ibjjf', 'knee_reaping', 'c4', c);
    expect(at('foot_short_of_midline')).toBe('legal');
    expect(at('foot_past_midline')).toBe('penalty');
    expect(at('foot_past_body_limit')).toBe('dq');
    expect(at('with_submission')).toBe('dq');
    expect(at('inside_turn_5050')).toBe('dq');
  });

  it('IBJJF stand-up rule: reset up to purple; brown and black play on; none in adult no-gi', () => {
    expect(gradedConsequence('ibjjf', 'knee_reaping', 'c3', 'opponent_stands_up')).toBe('reset');
    expect(gradedConsequence('ibjjf', 'knee_reaping', 'c4', 'opponent_stands_up')).toBe('reset');
    expect(gradedConsequence('ibjjf', 'knee_reaping', 'c5', 'opponent_stands_up')).toBe('legal');
    // Reaping is legal in c6: no graded case applies there.
    expect(verdictFor('ibjjf', 'c6', 'knee_reaping')?.graded).toEqual([]);
  });

  it('Grappling Industries white belt: a second reap, or one with a submission, is a DQ', () => {
    expect(gradedConsequence('grappling', 'knee_reaping', 'c2', 'second_reap')).toBe('dq');
    expect(gradedConsequence('grappling', 'knee_reaping', 'c2', 'with_submission')).toBe('dq');
    expect(gradedConsequence('grappling', 'knee_reaping', 'c3', 'second_reap')).toBeNull();
  });
});

describe('lookups', () => {
  it("a technique a chart doesn't list has no verdict", () => {
    expect(verdictFor('grappling', 'c3', 'small_joint')).toBeNull();
    expect(verdictFor('adcc', 'ai', 'head_outside_single')).toBeNull();
    expect(verdictFor('ibjjf', 'nope', 'heel_hook')).toBeNull();
  });

  it('forYou: prohibited first (heaviest first), unclear next, legal last', () => {
    const list = forYou('ibjjf', 'c4');
    const ranks = list.map((e) =>
      e.verdict.consequence === 'legal' ? 2 : e.verdict.consequence === 'unclear' ? 1 : 0,
    );
    expect(ranks).toEqual([...ranks].sort((a, b) => a - b));
    expect(list[0]?.verdict.consequence).toBe('dq');
    expect(list.map((e) => e.tech)).toContain('heel_hook');
  });

  it('answer options are declared per federation — never derived from the cells', () => {
    expect(consequenceOptions('ibjjf')).toEqual(['legal', 'notPenalised', 'penalty', 'dq']);
    expect(consequenceOptions('adcc')).toEqual(['legal', 'illegal']);
    expect(consequenceOptions('grappling')).toEqual(['legal', 'warningThenDq', 'dq']);
    for (const org of ['ibjjf', 'adcc', 'grappling'] as const) {
      expect(consequenceOptions(org)).toBe(ORG_RULES[org].options.legality);
    }
  });

  it('the declared options cover every official cell, graded case and foul cost', () => {
    for (const org of ['ibjjf', 'adcc', 'grappling'] as const) {
      const rules = ORG_RULES[org];
      for (const row of rules.legality) {
        if (row.status !== 'official') continue;
        for (const cell of Object.values(row.cells as Readonly<Record<string, Consequence>>)) {
          // A level the document leaves open is never asked.
          if (cell === 'unclear') continue;
          expect(rules.options.legality, `${org} ${row.tech}`).toContain(cell);
        }
        for (const graded of row.graded ?? []) {
          if (graded.consequence === 'unclear') continue;
          expect(rules.options.graded, `${org} ${graded.case}`).toContain(graded.consequence);
        }
      }
      for (const foul of rules.fouls) expect(rules.options.fouls, foul.foul).toContain(foul.cost);
    }
  });

  it('a page shows (and the drill asks) a prohibited cell’s cases, or a case naming the bucket', () => {
    const row: LegalityRow<string> = {
      tech: 'knee_reaping',
      cells: { a: 'penalty', b: 'unclear', c: 'reset', d: 'legal' },
      graded: [
        { case: 'any', consequence: 'dq' },
        { case: 'named', consequence: 'legal', only: ['c', 'd'] },
      ],
      src: { doc: 'ibjjf-rules-2024', loc: 'test' },
      status: 'official',
    };
    expect(shownCases(row, 'a').map((g) => g.case)).toEqual(['any']);
    expect(shownCases(row, 'b')).toEqual([]);
    expect(shownCases(row, 'c').map((g) => g.case)).toEqual(['named']);
    expect(shownCases(row, 'd').map((g) => g.case)).toEqual(['named']);
    expect(shownCases(row, 'nope')).toEqual([]);
  });

  it('every technique class is listed by at least one federation', () => {
    for (const tech of TECH_CLASSES) {
      const listed = (['ibjjf', 'adcc', 'grappling'] as const).some((org) =>
        ORG_RULES[org].legality.some((row) => row.tech === tech),
      );
      expect(listed, tech).toBe(true);
    }
  });
});
