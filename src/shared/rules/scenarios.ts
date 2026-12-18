/**
 * Rules (SPEC §7 "Rules") — scenario questions: a match situation, and what
 * the rules make of it. The wording lives in the screen's copy (keyed by
 * id); the ANSWER is computed here from a sourced fact, never typed — so a
 * rule change changes the answer (and the rev pin flags it).
 *
 * Reaping situations are the `graded` questions (questions.ts), one per
 * graded case and bucket; these cover points, guard pulls, stalling, the
 * back and the edge of the mat. Pure.
 */
import type { TopicId } from './curriculum';
import { ORG_RULES } from './legality';
import type { Foul, OrgId, ScoreAction } from './types';

export interface Scenario {
  id: string;
  topic: TopicId;
  org: OrgId;
  /** `<org>:<bucket>` when only some divisions face it; null: everyone. */
  bucket: string | null;
  options: readonly string[];
  /** The right option, from the facts. */
  answer: () => string;
}

/** A federation's notion fact, as an answer code; throws when the fact is missing. */
function notion(org: OrgId, key: string): string {
  const fact = ORG_RULES[org].notions[key];
  if (fact === undefined || fact.status !== 'official') {
    throw new Error(`rules: no official notion ${org}.${key}`);
  }
  return String(fact.value);
}

function points(org: OrgId, action: ScoreAction): number {
  const fact = ORG_RULES[org].scoring[action];
  if (fact === undefined) throw new Error(`rules: no score ${org}.${action}`);
  return fact.value;
}

function countSeconds(org: OrgId, foul: Foul): string {
  const row = ORG_RULES[org].fouls.find((f) => f.foul === foul);
  if (row?.countSeconds === undefined) throw new Error(`rules: no count for ${org}.${foul}`);
  return String(row.countSeconds);
}

/** Pass straight to mount, held 3 s: chained points or the pass alone. */
function passThenMount(org: OrgId): string {
  const accumulation = ORG_RULES[org].accumulation.value;
  if (accumulation === 'unstated') throw new Error(`rules: ${org} doesn't state accumulation`);
  const pass = points(org, 'guard_pass');
  return String(accumulation === 'yes' ? pass + points(org, 'mount') : pass);
}

/** ADCC: a guard pull in a non-final's no-points half costs nothing yet. */
function adccPullFirstHalf(final: boolean): string {
  const when = notion('adcc', 'guard_pull_minus_when');
  if (when !== 'second_half_overtime_finals') throw new Error('rules: ADCC pull timing changed');
  return final ? 'minusOne' : 'nothing';
}

const s = (
  id: string,
  topic: TopicId,
  org: OrgId,
  options: readonly string[],
  answer: () => string,
  bucket: string | null = null,
): Scenario => ({ id, topic, org, bucket, options, answer });

export const SCENARIOS: readonly Scenario[] = [
  // ── Points ────────────────────────────────────────────────────────────────
  s('ibjjf.scn.pass_then_mount', 'points', 'ibjjf', ['3', '4', '7'], () => passThenMount('ibjjf')),
  s('adcc.scn.pass_then_mount', 'points', 'adcc', ['2', '3', '5'], () => passThenMount('adcc')),
  s('ibjjf.scn.position_in_submission', 'points', 'ibjjf', ['now', 'after_escape', 'never'], () =>
    notion('ibjjf', 'position_in_submission'),
  ),
  s('adcc.scn.points_before_called', 'adcc_flow', 'adcc', ['0', '3'], () =>
    notion('adcc', 'points_before_called'),
  ),
  s('adcc.scn.clean_takedown_unpinned', 'adcc_flow', 'adcc', ['0', '2', '4'], () =>
    notion('adcc', 'clean_takedown_unpinned'),
  ),
  s('grappling.scn.turtle_blocks_pass', 'points', 'grappling', ['0', '2', '3'], () =>
    notion('grappling', 'turtle_blocks_pass'),
  ),
  s('grappling.scn.sweep_5050', 'points', 'grappling', ['standing', 'top', 'never'], () =>
    notion('grappling', 'sweep_5050_needs'),
  ),
  s('grappling.scn.mount_belly_down', 'points', 'grappling', ['0', '2', '4'], () =>
    notion('grappling', 'mount_belly_down'),
  ),
  // ── Back control ──────────────────────────────────────────────────────────
  s('ibjjf.scn.back_one_heel', 'back_control', 'ibjjf', ['4', 'advantage', 'nothing'], () =>
    notion('ibjjf', 'back_one_heel'),
  ),
  s('ibjjf.scn.back_crossed_feet', 'back_control', 'ibjjf', ['4', 'advantage', 'nothing'], () =>
    notion('ibjjf', 'back_crossed_feet'),
  ),
  s('adcc.scn.back_switch', 'back_control', 'adcc', ['0', '3'], () =>
    notion('adcc', 'back_switch'),
  ),
  s('grappling.scn.back_both_arms', 'back_control', 'grappling', ['0', '2', '4'], () =>
    notion('grappling', 'back_both_arms'),
  ),
  // ── Advantages ────────────────────────────────────────────────────────────
  s('ibjjf.scn.mount_both_arms', 'advantages', 'ibjjf', ['4', 'advantage', 'nothing'], () =>
    notion('ibjjf', 'mount_both_arms'),
  ),
  s('ibjjf.scn.kob_knee_down', 'advantages', 'ibjjf', ['2', 'advantage', 'nothing'], () =>
    notion('ibjjf', 'kob_knee_down'),
  ),
  s(
    'ibjjf.scn.half_guard_not_from_pass',
    'advantages',
    'ibjjf',
    ['3', 'advantage', 'nothing'],
    () => notion('ibjjf', 'half_guard_not_from_pass'),
  ),
  s('ibjjf.scn.sweep_5050', 'advantages', 'ibjjf', ['2', 'advantage', 'nothing'], () =>
    notion('ibjjf', 'sweep_5050'),
  ),
  // ── Guard pulling ─────────────────────────────────────────────────────────
  s('ibjjf.scn.takedown_before_pull', 'guard_pull', 'ibjjf', ['0', 'advantage', '2'], () =>
    notion('ibjjf', 'takedown_before_pull'),
  ),
  s('ibjjf.scn.takedown_after_pull', 'guard_pull', 'ibjjf', ['0', 'advantage', '2'], () =>
    notion('ibjjf', 'takedown_after_pull'),
  ),
  s('ibjjf.scn.pants_grip_pull', 'guard_pull', 'ibjjf', ['0', 'advantage', '2'], () =>
    notion('ibjjf', 'pants_grip_pull'),
  ),
  s('ibjjf.scn.double_pull_first_top', 'guard_pull', 'ibjjf', ['nothing', 'advantage', '2'], () =>
    notion('ibjjf', 'double_pull_first_top'),
  ),
  s('ibjjf.scn.double_pull_count', 'guard_pull', 'ibjjf', ['10', '20', '30'], () =>
    countSeconds('ibjjf', 'double_guard_pull'),
  ),
  s(
    'ibjjf.scn.jump_guard_defending',
    'guard_pull',
    'ibjjf',
    ['0', 'advantage', '2'],
    () => notion('ibjjf', 'jump_guard_defending'),
    'ibjjf:c3',
  ),
  s('adcc.scn.pull_first_half', 'guard_pull', 'adcc', ['nothing', 'minusOne', 'dq'], () =>
    adccPullFirstHalf(false),
  ),
  s('adcc.scn.pull_final_first_half', 'guard_pull', 'adcc', ['nothing', 'minusOne', 'dq'], () =>
    adccPullFirstHalf(true),
  ),
  s(
    'grappling.scn.pull_no_grip_restart',
    'guard_pull',
    'grappling',
    ['standing', 'same', 'top'],
    () => notion('grappling', 'guard_pull_restart'),
  ),
  // ── Stalling ──────────────────────────────────────────────────────────────
  s('ibjjf.scn.stalling_count', 'stalling', 'ibjjf', ['10', '20', '30'], () =>
    countSeconds('ibjjf', 'stalling'),
  ),
  s('ibjjf.scn.stalling_5050_lapel', 'stalling', 'ibjjf', ['10', '20', '30'], () =>
    notion('ibjjf', 'stalling_5050_lapel'),
  ),
  s('ibjjf.scn.defending_bottom', 'stalling', 'ibjjf', ['not_stalling', 'stalling'], () =>
    notion('ibjjf', 'stalling_defending_bottom'),
  ),
  s('adcc.scn.passivity_warnings', 'stalling', 'adcc', ['1', '2', '3'], () =>
    notion('adcc', 'passivity_warnings'),
  ),
  s('grappling.scn.stalling_count', 'stalling', 'grappling', ['10', '20', '30'], () =>
    countSeconds('grappling', 'stalling'),
  ),
  s('grappling.scn.disengage_steps', 'stalling', 'grappling', ['2', '3', '5'], () =>
    notion('grappling', 'disengage_steps'),
  ),
  // ── Match flow, decisions ─────────────────────────────────────────────────
  s('adcc.scn.judging_first', 'adcc_flow', 'adcc', ['aggressor', 'control', 'submissions'], () =>
    notion('adcc', 'judging_first'),
  ),
  s(
    'grappling.scn.tie_first',
    'match',
    'grappling',
    ['fewer_penalties', 'referee', 'overtime'],
    () => notion('grappling', 'tie_first'),
  ),
  // ── The edge of the mat ───────────────────────────────────────────────────
  s('ibjjf.scn.exit_sub_defence', 'edges', 'ibjjf', ['0', 'advantage', '2'], () =>
    notion('ibjjf', 'exit_sub_defence'),
  ),
];
