/**
 * Rules (SPEC §7 "Rules") — the shared vocabulary of the rules model: the
 * federations, belts and attire, the athlete profile, technique classes,
 * consequences, sources and their verification status.
 *
 * Pure and copy-free: ids, codes and numbers. Every English word the screen
 * shows lives in src/app/screens/rules/content/ — official quotes included.
 */

// ─── Federations, belts, attire ──────────────────────────────────────────────

/** The federations the app teaches, in the order the screens list them. */
export const ORG_IDS = ['ibjjf', 'adcc', 'grappling'] as const;
export type OrgId = (typeof ORG_IDS)[number];

export function isOrgId(value: unknown): value is OrgId {
  return typeof value === 'string' && (ORG_IDS as readonly string[]).includes(value);
}

export const BELTS = ['white', 'blue', 'purple', 'brown', 'black'] as const;
export type Belt = (typeof BELTS)[number];

export function isBelt(value: unknown): value is Belt {
  return typeof value === 'string' && (BELTS as readonly string[]).includes(value);
}

export const ATTIRES = ['gi', 'nogi'] as const;
export type Attire = (typeof ATTIRES)[number];

/**
 * The athlete as the rules see them (Off the mat's synced `profile` scope:
 * `belt`, `born`, `masters`). `masters` is a choice: an eligible athlete may
 * still enter adult divisions, and the legal techniques can differ.
 */
export interface RulesProfile {
  belt: Belt;
  /** Year of birth; null when not given (masters then can't apply). */
  born: number | null;
  /** Enters masters divisions when old enough. */
  masters: boolean;
}

// ─── Consequences ────────────────────────────────────────────────────────────

/**
 * What a technique costs in a division, from lightest to heaviest:
 * - `legal`;
 * - `notPenalised` — not allowed, yet the rulebook says it is not penalised;
 * - `penalty` — a foul that counts on the federation's penalty ladder;
 * - `warningThenDq` — a first instance is a warning, a repeat (or worse) a DQ;
 * - `illegal` — prohibited, the rulebook names no precise sanction;
 * - `dq` — disqualification;
 * - `reset` — the referee stops and resets the position, no penalty (IBJJF:
 *   a legal leg entanglement turned into a reap by the opponent standing up);
 * - `unclear` — the official text doesn't settle it (never quizzed).
 */
export const CONSEQUENCES = [
  'legal',
  'reset',
  'notPenalised',
  'penalty',
  'warningThenDq',
  'illegal',
  'dq',
  'unclear',
] as const;
export type Consequence = (typeof CONSEQUENCES)[number];

/** True for every consequence that means "you may not do it". */
export function isProhibited(consequence: Consequence): boolean {
  return consequence !== 'legal' && consequence !== 'reset' && consequence !== 'unclear';
}

// ─── Sources ─────────────────────────────────────────────────────────────────

/**
 * How a fact is known: `official` (a federation document), `secondary` (a
 * reputable explainer, shown as "commonly read as"), `unverified` (shown as
 * "unclear — ask the referee"). Only official facts become questions.
 */
export const STATUSES = ['official', 'secondary', 'unverified'] as const;
export type Status = (typeof STATUSES)[number];

/** Where a fact comes from: a document of `RULE_DOCS` and the place in it. */
export interface SourceRef {
  doc: string;
  /** Article, section or page, as the document numbers it ("Art. 6.2.3M, p. 29"). */
  loc: string;
}

/** A sourced, checkable statement: every number and verdict carries one. */
export interface Sourced {
  src: SourceRef;
  status: Status;
}

/** A sourced value. */
export interface Fact<T> extends Sourced {
  value: T;
}

// ─── Techniques ──────────────────────────────────────────────────────────────

/**
 * The techniques some adult division restricts somewhere, as one vocabulary
 * across the three federations (each chart words them its own way; the org
 * files map their rows onto these). Curriculum order: leg locks first (the
 * owner's single leg X game), then the rest.
 */
export const TECH_CLASSES = [
  'straight_ankle_lock',
  'ankle_lock_turning',
  'toe_hold',
  'toe_hold_outward',
  'knee_bar',
  'calf_slicer',
  'bicep_slicer',
  'heel_hook',
  'knee_twisting_lock',
  'knee_reaping',
  'wrist_lock',
  'kidney_squeeze',
  'neck_crank',
  'can_opener',
  // European ADCC Opens ban both (2026-10-27): a crossface hold or choke, any crucifix.
  'crossface',
  'crucifix',
  'spinal_lock',
  'throat_attack',
  'small_joint',
  'jumping_closed_guard',
  'head_outside_single',
  'scissor_takedown',
  'slam',
  'spiking',
] as const;
export type TechClass = (typeof TECH_CLASSES)[number];

export function isTechClass(value: unknown): value is TechClass {
  return typeof value === 'string' && (TECH_CLASSES as readonly string[]).includes(value);
}

/**
 * A graded case: a named situation with its own consequence, overriding the
 * row's cell (IBJJF reaping: the foot past the midline is a penalty, past the
 * body limit a DQ; ADCC's undefined "belly-down cross ashi" is unclear).
 * `case` is a code; the screen words it.
 */
export interface Graded {
  case: string;
  consequence: Consequence;
  /** The buckets it applies to (IBJJF's stand-up rule differs by belt); absent = every bucket. */
  only?: readonly string[];
}

/**
 * One technique in one federation: its consequence in every bucket (each
 * federation's own division key, see division.ts), from one chart row.
 */
export interface LegalityRow<B extends string> extends Sourced {
  tech: TechClass;
  cells: Readonly<Record<B, Consequence>>;
  /** Named situations with their own consequence (see `Graded`). */
  graded?: readonly Graded[];
}

// ─── Scoring ─────────────────────────────────────────────────────────────────

/** Every scoring action any of the three federations awards. */
export const SCORE_ACTIONS = [
  'takedown',
  'takedown_clean',
  'sweep',
  'sweep_clean',
  'knee_on_belly',
  'guard_pass',
  'mount',
  'back',
  'oob_submission',
] as const;
export type ScoreAction = (typeof SCORE_ACTIONS)[number];

/** How a body triangle from the back is scored. */
export type BodyTriangle = 'advantage' | 'points' | 'nothing';

/** Whether successive positions add up (pass then mount): yes, no, or not stated. */
export type Accumulation = 'yes' | 'no' | 'unstated';

/** The steps that decide a match, in each federation's order. */
export const DECISION_STEPS = [
  'submission',
  'points',
  'advantages',
  'fewerPenalties',
  'referee',
  'draw',
] as const;
export type DecisionStep = (typeof DECISION_STEPS)[number];

/** What one more penalty does, rung by rung, on a federation's ladder. */
export const LADDER_STEPS = [
  'marked',
  'warning',
  'advantageToOpponent',
  'twoToOpponent',
  'dq',
] as const;
export type LadderStep = (typeof LADDER_STEPS)[number];

// ─── Fouls ───────────────────────────────────────────────────────────────────

/** Fouls the explainers and the drill teach (not every foul of every rulebook). */
export const FOULS = [
  'guard_pull_no_grip',
  'guard_pull',
  'double_guard_pull',
  'stalling',
  'disengage',
  'flee_position',
  'flee_submission',
  'grip_inside_gi',
  'grip_nogi_clothing',
] as const;
export type Foul = (typeof FOULS)[number];

/**
 * What a foul costs: a rung on the ladder (`penalty`), a rung plus points
 * for the opponent (`penaltyPlusTwo`), ADCC's `minusOne` (or `warnedMinusOne`:
 * warnings first), the attacker's `twoToOpponent`, or `dq`.
 */
export const FOUL_COSTS = [
  'penalty',
  'penaltyPlusTwo',
  'twoToOpponent',
  'warnedMinusOne',
  'minusOne',
  'dq',
] as const;
export type FoulCost = (typeof FOUL_COSTS)[number];

export interface FoulRow extends Sourced {
  foul: Foul;
  cost: FoulCost;
  /** Seconds a count runs before the foul is called (stalling), if the rulebook sets one. */
  countSeconds?: number;
}

// ─── Match clock ─────────────────────────────────────────────────────────────

/** A match's clock, in minutes. */
export interface MatchClock {
  minutes: number;
  /** ADCC: the first part of regulation where no positive points score. */
  noPointsMinutes?: number;
  /** Overtime length, when the federation has overtime. */
  overtimeMinutes?: number;
  /** A final's length, when it differs from the regular rounds' (ADCC). */
  finalsMinutes?: number;
}

// ─── One federation ──────────────────────────────────────────────────────────

/**
 * Everything the screens and the questions read about one federation. `B` is
 * its bucket key (division.ts maps the athlete onto it).
 */
export interface OrgRules<B extends string> {
  org: OrgId;
  /** The buckets, in the order a matrix shows them. */
  buckets: readonly B[];
  legality: readonly LegalityRow<B>[];
  scoring: Readonly<Partial<Record<ScoreAction, Fact<number>>>>;
  /** Seconds a position must be held before it scores. */
  stabilizeSeconds: Fact<number>;
  accumulation: Fact<Accumulation>;
  bodyTriangle: Fact<BodyTriangle>;
  advantages: Fact<boolean>;
  negativePoints: Fact<boolean>;
  overtime: Fact<boolean>;
  decision: Fact<readonly DecisionStep[]>;
  /** The penalty ladder; null when the federation uses minus points instead. */
  ladder: Fact<readonly LadderStep[]> | null;
  fouls: readonly FoulRow[];
  /** Masters from this age (the age rule differs: calendar year or the day). */
  mastersAge: Fact<number>;
  /**
   * The answer options of this federation's legality, graded and foul
   * questions — declared, never derived from the cells, so a changed cell
   * changes only its own question (answer and rev), not every question's
   * options. A test checks they cover every official value.
   */
  options: {
    legality: readonly Consequence[];
    graded: readonly Consequence[];
    fouls: readonly FoulCost[];
    /** The ladder's steps in an order that never reads as the ladder (no rung at its own place). */
    ladder: readonly LadderStep[];
  };
  /**
   * The finer rules the scenario questions and explainers rely on, by key
   * (`takedown_after_pull`: 0 …): a number of points or seconds, or a code
   * the screen words ('advantage', 'nothing' …).
   */
  notions: Readonly<Record<string, Fact<number | string>>>;
}
