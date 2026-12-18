/**
 * Rules (SPEC §7 "Rules") — the curriculum: topics in teaching order, and
 * which topic each technique, scoring action and foul belongs to. The first
 * eight topics have an explainer page (the "hard calls"); the rest live on
 * the federation pages and in the drill. Pure.
 */
import type { Foul, ScoreAction, TechClass } from './types';

export const TOPIC_IDS = [
  'reaping',
  'leg_locks',
  'back_control',
  'points',
  'advantages',
  'guard_pull',
  'stalling',
  'adcc_flow',
  'match',
  'penalties',
  'takedowns',
  'submissions',
  'grips',
  'edges',
] as const;
export type TopicId = (typeof TOPIC_IDS)[number];

/** Topics with an explainer page in v1 (the hard calls), in curriculum order. */
export const EXPLAINER_TOPICS = [
  'reaping',
  'leg_locks',
  'back_control',
  'points',
  'advantages',
  'guard_pull',
  'stalling',
  'adcc_flow',
] as const satisfies readonly TopicId[];
export type ExplainerTopic = (typeof EXPLAINER_TOPICS)[number];

export function isTopicId(value: unknown): value is TopicId {
  return typeof value === 'string' && (TOPIC_IDS as readonly string[]).includes(value);
}

export function hasExplainer(topic: TopicId): topic is ExplainerTopic {
  return (EXPLAINER_TOPICS as readonly string[]).includes(topic);
}

/** A topic's place in the curriculum (0 = first). */
export function topicOrder(topic: TopicId): number {
  return TOPIC_IDS.indexOf(topic);
}

export const TECH_TOPIC: Readonly<Record<TechClass, TopicId>> = {
  straight_ankle_lock: 'leg_locks',
  ankle_lock_turning: 'leg_locks',
  toe_hold: 'leg_locks',
  toe_hold_outward: 'leg_locks',
  knee_bar: 'leg_locks',
  calf_slicer: 'leg_locks',
  bicep_slicer: 'submissions',
  heel_hook: 'leg_locks',
  knee_twisting_lock: 'leg_locks',
  knee_reaping: 'reaping',
  wrist_lock: 'submissions',
  kidney_squeeze: 'submissions',
  neck_crank: 'submissions',
  can_opener: 'submissions',
  crossface: 'submissions',
  crucifix: 'submissions',
  spinal_lock: 'submissions',
  throat_attack: 'submissions',
  small_joint: 'submissions',
  jumping_closed_guard: 'takedowns',
  head_outside_single: 'takedowns',
  scissor_takedown: 'takedowns',
  slam: 'takedowns',
  spiking: 'takedowns',
};

export const SCORE_TOPIC: Readonly<Record<ScoreAction, TopicId>> = {
  takedown: 'points',
  takedown_clean: 'adcc_flow',
  sweep: 'points',
  sweep_clean: 'adcc_flow',
  knee_on_belly: 'points',
  guard_pass: 'points',
  mount: 'points',
  back: 'back_control',
  oob_submission: 'edges',
};

export const FOUL_TOPIC: Readonly<Record<Foul, TopicId>> = {
  guard_pull_no_grip: 'guard_pull',
  guard_pull: 'guard_pull',
  double_guard_pull: 'guard_pull',
  stalling: 'stalling',
  disengage: 'stalling',
  flee_position: 'edges',
  flee_submission: 'edges',
  grip_inside_gi: 'grips',
  grip_nogi_clothing: 'grips',
};
