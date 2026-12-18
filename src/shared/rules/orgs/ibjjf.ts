/**
 * Rules — IBJJF (Rules Book June 2024 `ibjjf-rules-2024`, with the 2024
 * update guide and illegal-moves poster). Facts sheet:
 * `matmind-specs/facts-rules-ibjjf.md`.
 *
 * Buckets are the illegal-moves table's adult columns (RB p. 29): `c3` white
 * belts (adult to master 7), `c4` blue and purple, `c5` brown and black
 * "except Adult No Gi" — so master brown/black in no-gi is c5 — and `c6`
 * adult brown and black in no-gi. A banned hold is a severe foul: DQ
 * (6.2.3 M, 7.1). Exceptions: the head-outside single leg (never penalised)
 * and knee reaping, graded by where the reaping foot ends up (p. 32–33).
 */
import type { Belt, Fact, LegalityRow, OrgRules } from '../types';

export const IBJJF_BUCKETS = ['c3', 'c4', 'c5', 'c6'] as const;
export type IbjjfBucket = (typeof IBJJF_BUCKETS)[number];

const DOC = 'ibjjf-rules-2024';
const official = (loc: string) => ({ src: { doc: DOC, loc }, status: 'official' as const });

const TABLE = (rowNo: number) => `Illegal moves table, row ${rowNo}, p. 29`;

const row = (
  tech: LegalityRow<IbjjfBucket>['tech'],
  cells: LegalityRow<IbjjfBucket>['cells'],
  loc: string,
  extra: Partial<LegalityRow<IbjjfBucket>> = {},
): LegalityRow<IbjjfBucket> => ({ tech, cells, ...official(loc), ...extra });

const ALL_LEGAL = { c3: 'legal', c4: 'legal', c5: 'legal', c6: 'legal' } as const;
/** Banned through c3 (juveniles and white belts). */
const UP_TO_WHITE = { c3: 'dq', c4: 'legal', c5: 'legal', c6: 'legal' } as const;
/** Banned through c4 (blue and purple): legal for brown and black. */
const UP_TO_PURPLE = { c3: 'dq', c4: 'dq', c5: 'legal', c6: 'legal' } as const;
/** Banned through c5: legal only for adult brown and black in no-gi. */
const ADULT_NOGI_BROWN_BLACK = { c3: 'dq', c4: 'dq', c5: 'dq', c6: 'legal' } as const;
const NONE = { c3: 'dq', c4: 'dq', c5: 'dq', c6: 'dq' } as const;

export const IBJJF: OrgRules<IbjjfBucket> = {
  org: 'ibjjf',
  buckets: IBJJF_BUCKETS,
  legality: [
    row('straight_ankle_lock', ALL_LEGAL, TABLE(3)),
    // "In straight foot lock, turning in the direction of foot not under attack."
    row('ankle_lock_turning', UP_TO_PURPLE, TABLE(16)),
    row('toe_hold', UP_TO_PURPLE, TABLE(15)),
    // "In toe hold, applying outward pressure on the foot."
    row('toe_hold_outward', ADULT_NOGI_BROWN_BLACK, TABLE(20)),
    row('knee_bar', UP_TO_PURPLE, TABLE(14)),
    row('calf_slicer', UP_TO_PURPLE, TABLE(13)),
    row('bicep_slicer', UP_TO_PURPLE, TABLE(12)),
    row('heel_hook', ADULT_NOGI_BROWN_BLACK, TABLE(17)),
    // "Locks twisting the knees."
    row('knee_twisting_lock', ADULT_NOGI_BROWN_BLACK, TABLE(18)),
    // A reap puts the foot past the vertical midline: a serious foul (a
    // penalty); past the body limit, with a submission on, or the 50/50
    // inside turn on a planted foot: a severe foul (DQ). Foot short of the
    // midline, a free foot, crossing under the knee: no foul. The opponent
    // standing up turns a legal seated entanglement into a reap: reset, no
    // penalty, up to purple; brown and black play on.
    row(
      'knee_reaping',
      { c3: 'penalty', c4: 'penalty', c5: 'penalty', c6: 'legal' },
      `${TABLE(19)}; Knee reaping, pp. 32–33`,
      {
        graded: [
          { case: 'foot_short_of_midline', consequence: 'legal' },
          { case: 'foot_past_midline', consequence: 'penalty' },
          { case: 'foot_past_body_limit', consequence: 'dq' },
          { case: 'with_submission', consequence: 'dq' },
          { case: 'inside_turn_5050', consequence: 'dq' },
          { case: 'opponent_stands_up', consequence: 'reset', only: ['c3', 'c4'] },
          { case: 'opponent_stands_up', consequence: 'legal', only: ['c5'] },
        ],
      },
    ),
    row('wrist_lock', UP_TO_WHITE, TABLE(10)),
    // "Lock inside the closed guard with legs compressing kidneys or ribs."
    row('kidney_squeeze', UP_TO_WHITE, TABLE(9)),
    // "Spinal lock without choke" (row 22) is banned for everyone, and its
    // examples (photo 22, p. 31) are a seated neck crank from behind and a can
    // opener inside the closed guard. (Row 2, a choke with a spinal lock, is
    // banned for juveniles only: a crank that also chokes is a choke.)
    row('neck_crank', NONE, `${TABLE(22)}; photo 22, p. 31`),
    row('can_opener', NONE, `${TABLE(22)}; photo 22 (the can opener), p. 31`),
    row('spinal_lock', NONE, TABLE(22)),
    // Hands around the neck without the gi, or a thumb on the windpipe.
    row('throat_attack', NONE, '6.2.3 I, p. 28'),
    // "Bending fingers backwards."
    row('small_joint', NONE, TABLE(24)),
    // White belts (any age): jumping closed guard is a serious foul, both
    // stood back up (+2 to the opponent when it defends a takedown or sweep).
    row(
      'jumping_closed_guard',
      { c3: 'penalty', c4: 'legal', c5: 'legal', c6: 'legal' },
      '6.2.2 W, p. 28',
    ),
    // Banned up to white belt, yet "the athlete will not be penalized".
    row(
      'head_outside_single',
      { c3: 'notPenalised', c4: 'legal', c5: 'legal', c6: 'legal' },
      `${TABLE(11)}; 1.3.10 p. 7`,
    ),
    row('scissor_takedown', NONE, TABLE(23)),
    row('slam', NONE, TABLE(21)),
    // "Suplex takedown technique, landing with the opponent's head or neck on
    // the ground" (row 26) — and defending a head-outside single by driving
    // the attacker's head into the floor (row 25).
    row('spiking', NONE, 'Illegal moves table, rows 25–26, p. 29; 6.2.3 K–L p. 29'),
  ],
  scoring: {
    takedown: { value: 2, ...official('2.5.2 p. 16; 4.1 p. 18') },
    sweep: { value: 2, ...official('2.5.2 p. 16; 4.6 p. 23') },
    knee_on_belly: { value: 2, ...official('2.5.2 p. 16; 4.3 p. 20') },
    guard_pass: { value: 3, ...official('2.5.2 p. 16; 4.2 p. 19') },
    mount: { value: 4, ...official('2.5.2 p. 16; 4.4 p. 21') },
    back: { value: 4, ...official('2.5.2 p. 16; 4.5 p. 22') },
    // The defender's proper counter to a submission takes the match out of
    // the area: 2 to the attacker (fleeing on purpose is a DQ, 6.2.3 B).
    oob_submission: { value: 2, ...official('1.3.7 p. 7; 3.1.1 p. 17') },
  },
  stabilizeSeconds: { value: 3, ...official('3.1 p. 17') },
  accumulation: { value: 'yes', ...official('3.4 p. 17') },
  bodyTriangle: { value: 'advantage', ...official('5.6.5 p. 25') },
  advantages: { value: true, ...official('Art. 5 p. 24; 2.5.3 p. 16') },
  // A penalty gives the opponent an advantage or points (7.2.1) and breaks a
  // tie (2.5.4): nothing is ever taken away.
  negativePoints: { value: false, ...official('2.5.4 p. 16; 7.2.1 p. 34') },
  // The decision forms (Art. 2, a closed list) have no overtime: a full tie
  // is a referee decision.
  overtime: { value: false, ...official('Art. 2 pp. 15–16 (the decision forms)') },
  decision: {
    value: ['submission', 'points', 'advantages', 'fewerPenalties', 'referee'],
    ...official('Art. 2 pp. 15–16'),
  },
  ladder: {
    value: ['marked', 'advantageToOpponent', 'twoToOpponent', 'dq'],
    ...official('7.2.1 p. 34'),
  },
  fouls: [
    { foul: 'guard_pull_no_grip', cost: 'penalty', ...official('6.2.2 A p. 27') },
    // Both pull guard: a 20-s count, then a penalty to both, restart standing.
    { foul: 'double_guard_pull', cost: 'penalty', countSeconds: 20, ...official('6.2.1 C p. 26') },
    {
      foul: 'stalling',
      cost: 'penalty',
      countSeconds: 20,
      ...official('6.2.1 p. 26; 7.3.1 p. 34'),
    },
    // Standing up from the ground to escape and not going back down.
    { foul: 'disengage', cost: 'penalty', ...official('6.2.2 E p. 27') },
    { foul: 'flee_position', cost: 'penaltyPlusTwo', ...official('6.2.2 M p. 27') },
    { foul: 'flee_submission', cost: 'dq', ...official('6.2.3 B p. 28') },
    { foul: 'grip_inside_gi', cost: 'penalty', ...official('6.2.2 H–I p. 27') },
    { foul: 'grip_nogi_clothing', cost: 'penalty', ...official('6.2.2 N p. 27') },
  ],
  // Age by birth year: (current year) − (birth year) ≥ 30.
  mastersAge: { value: 30, ...official('General Competition Guidelines 1.1, 1.3 p. 41') },
  options: {
    legality: ['legal', 'notPenalised', 'penalty', 'dq'],
    graded: ['legal', 'reset', 'penalty', 'dq'],
    fouls: ['penalty', 'penaltyPlusTwo', 'dq'],
    ladder: ['twoToOpponent', 'dq', 'advantageToOpponent', 'marked'],
  },
  notions: {
    takedown_before_pull: { value: 2, ...official('4.1.10 p. 19') },
    takedown_after_pull: { value: 0, ...official('4.1.11 p. 19') },
    pants_grip_pull: { value: 2, ...official('4.1.12 p. 19') },
    takedown_from_knees: { value: 0, ...official('4.1.6 Note p. 18') },
    double_pull_first_top: { value: 'advantage', ...official('3.5 p. 17') },
    position_in_submission: { value: 'after_escape', ...official('3.3 p. 17') },
    half_guard_not_from_pass: { value: 'nothing', ...official('5.7.2 p. 25') },
    sweep_5050: { value: 'nothing', ...official('5.7.5 p. 25') },
    stalling_5050_lapel: { value: 20, ...official('6.2.1 F p. 26') },
    stalling_defending_bottom: { value: 'not_stalling', ...official('6.2.1 D p. 26') },
    exit_sub_defence: { value: 2, ...official('1.3.7 p. 7; 3.1.1 p. 17') },
    jump_guard_defending: { value: 2, ...official('6.2.2 W Note p. 28') },
    mount_both_arms: { value: 'advantage', ...official('5.6.4 p. 25') },
    back_one_heel: { value: 'advantage', ...official('5.6.5 p. 25') },
    back_crossed_feet: { value: 'advantage', ...official('5.6.5 p. 25') },
    kob_knee_down: { value: 'advantage', ...official('5.6.3 p. 25') },
  },
};

const minutes = (value: number, loc: string): Fact<number> => ({ value, ...official(loc) });
const DURATIONS = 'General Competition Guidelines 1.3 p. 41';

/** Match length by division (no gi / no-gi split in the table). */
export const IBJJF_DURATIONS = {
  adult: {
    white: minutes(5, DURATIONS),
    blue: minutes(6, DURATIONS),
    purple: minutes(7, DURATIONS),
    brown: minutes(8, DURATIONS),
    black: minutes(10, DURATIONS),
  } satisfies Record<Belt, Fact<number>>,
  /** Master 1 (30–35): white and blue 5, purple and up 6. */
  master1: {
    white: minutes(5, DURATIONS),
    blue: minutes(5, DURATIONS),
    purple: minutes(6, DURATIONS),
    brown: minutes(6, DURATIONS),
    black: minutes(6, DURATIONS),
  } satisfies Record<Belt, Fact<number>>,
  /** Masters 2–7 (36+): 5 min for every belt. */
  masters2plus: minutes(5, DURATIONS),
};

/** Master 2 starts at 36 (GCG 1.3). */
export const IBJJF_MASTER2_AGE = 36;
