/**
 * Rules — Grappling Industries (Rulebook 2026/02/09, `grappling-rules-2026`).
 * Facts sheet: `matmind-specs/facts-rules-grappling.md`.
 *
 * Buckets are the chart's adult columns (p. 21): `c2` adult white belt (gi)
 * and no-gi Beginner; `c3` blue and purple belt (gi) and no-gi Intermediate
 * (blue); `c4_gi` brown and black belt (gi); `c4_nogi` no-gi Advanced
 * (purple, brown, black). C4 is split by attire because three rows read
 * "NOGI ONLY" there. A technique the chart marks ILLEGAL is a DQ (§9.6),
 * except the knee reap in C2 (a warning first, chart note 2).
 */
import type { LegalityRow, OrgRules } from '../types';

export const GRAPPLING_BUCKETS = ['c2', 'c3', 'c4_gi', 'c4_nogi'] as const;
export type GrapplingBucket = (typeof GRAPPLING_BUCKETS)[number];

const DOC = 'grappling-rules-2026';
const CHART = 'Legal techniques chart, p. 21';
const official = (loc: string) => ({ src: { doc: DOC, loc }, status: 'official' as const });

const row = (
  tech: LegalityRow<GrapplingBucket>['tech'],
  cells: LegalityRow<GrapplingBucket>['cells'],
  loc = CHART,
  extra: Partial<LegalityRow<GrapplingBucket>> = {},
): LegalityRow<GrapplingBucket> => ({ tech, cells, ...official(loc), ...extra });

const ALL_LEGAL = { c2: 'legal', c3: 'legal', c4_gi: 'legal', c4_nogi: 'legal' } as const;
const FROM_C3 = { c2: 'dq', c3: 'legal', c4_gi: 'legal', c4_nogi: 'legal' } as const;
const NOGI_ONLY = { c2: 'dq', c3: 'dq', c4_gi: 'dq', c4_nogi: 'legal' } as const;
const NONE = { c2: 'dq', c3: 'dq', c4_gi: 'dq', c4_nogi: 'dq' } as const;

export const GRAPPLING: OrgRules<GrapplingBucket> = {
  org: 'grappling',
  buckets: GRAPPLING_BUCKETS,
  legality: [
    // "Straight/Rotational Ankle Lock" — one row covers both.
    row('straight_ankle_lock', ALL_LEGAL),
    row('ankle_lock_turning', ALL_LEGAL),
    // "Toe Hold (outside/inside) incl. Estima Lock, Boltcutter".
    row('toe_hold', FROM_C3),
    row('toe_hold_outward', FROM_C3),
    row('knee_bar', FROM_C3),
    // "Bicep/Calf Slicer".
    row('calf_slicer', FROM_C3),
    row('bicep_slicer', FROM_C3),
    row('heel_hook', NOGI_ONLY),
    // "Z-Lock/Hip-Lock" — the knee-twisting lock the chart names.
    row('knee_twisting_lock', NOGI_ONLY),
    // "Knee Reap": C2 = a warning in the form of a penalty, then DQ (note 2).
    row(
      'knee_reaping',
      { c2: 'warningThenDq', c3: 'legal', c4_gi: 'legal', c4_nogi: 'legal' },
      `${CHART}, note 2; §8.7 p. 19`,
      {
        graded: [
          { case: 'second_reap', consequence: 'dq' },
          { case: 'with_submission', consequence: 'dq' },
        ],
      },
    ),
    row('wrist_lock', ALL_LEGAL),
    // "Kidney Compression (closed guard)".
    row('kidney_squeeze', ALL_LEGAL),
    // "Neck/Spinal Crank": plain LEGAL in C4 — gi brown/black too. A can
    // opener is a neck crank.
    row('neck_crank', { c2: 'dq', c3: 'dq', c4_gi: 'legal', c4_nogi: 'legal' }),
    row('can_opener', { c2: 'dq', c3: 'dq', c4_gi: 'legal', c4_nogi: 'legal' }),
    row('spinal_lock', { c2: 'dq', c3: 'dq', c4_gi: 'legal', c4_nogi: 'legal' }),
    // "One & Two-Hand Attacks to Trachea".
    row('throat_attack', NONE),
    // "Jumping Attacks" include jumping closed guard (chart note).
    row('jumping_closed_guard', FROM_C3, `${CHART} (Jumping Attacks, note)`),
    row('head_outside_single', ALL_LEGAL),
    row('scissor_takedown', NOGI_ONLY),
    row('slam', NONE),
    // Spiking: "not allowed" (the chart's slam note) — a chart ban, so a DQ (§9.6).
    row('spiking', NONE, `${CHART}, slam note; §9.6 p. 20`),
  ],
  scoring: {
    takedown: { value: 2, ...official('§6.2 p. 11; §6.10 p. 13') },
    sweep: { value: 2, ...official('§6.2 p. 11; §6.7 p. 12') },
    knee_on_belly: { value: 2, ...official('§6.2 p. 11; §6.13 p. 13') },
    guard_pass: { value: 3, ...official('§6.2 p. 11; §6.5 p. 12') },
    mount: { value: 4, ...official('§6.2 p. 11; §6.3 p. 12') },
    back: { value: 4, ...official('§6.2 p. 11; §6.4 p. 12') },
    oob_submission: { value: 2, ...official('§6.2 p. 11; §6.12 p. 13') },
  },
  stabilizeSeconds: { value: 3, ...official('§6.14 p. 13') },
  // Never stated whether pass then mount adds up (facts OQ-1): not taught.
  accumulation: { value: 'unstated', src: { doc: DOC, loc: '§6 pp. 11–14' }, status: 'unverified' },
  bodyTriangle: { value: 'nothing', ...official('§6.4 p. 12') },
  advantages: { value: false, ...official('§6.18 p. 13') },
  negativePoints: { value: false, ...official('§6.22 p. 14') },
  overtime: { value: false, ...official('§6.25 p. 14') },
  decision: {
    value: ['submission', 'points', 'fewerPenalties', 'referee'],
    ...official('§6.19 p. 13; §6.25–6.26 p. 14'),
  },
  ladder: { value: ['warning', 'twoToOpponent', 'dq'], ...official('§6.22 p. 14') },
  fouls: [
    { foul: 'guard_pull_no_grip', cost: 'penalty', ...official('§8.1 p. 19') },
    {
      foul: 'stalling',
      cost: 'penalty',
      countSeconds: 20,
      ...official('§6.23 p. 14; §8.10 p. 19'),
    },
    { foul: 'disengage', cost: 'penalty', ...official('§8.3 p. 19') },
    { foul: 'flee_position', cost: 'penalty', ...official('§8.2 p. 19') },
    { foul: 'flee_submission', cost: 'dq', ...official('§9.1 p. 20') },
    { foul: 'grip_inside_gi', cost: 'penalty', ...official('§8.5 p. 19') },
    { foul: 'grip_nogi_clothing', cost: 'penalty', ...official('§8.5 p. 19') },
  ],
  // "Competitors under 30 years old cannot be merged into Masters"; age is
  // the one on event day (p. 2).
  mastersAge: { value: 30, ...official('Merger, p. 5; Registration, p. 2') },
  options: {
    legality: ['legal', 'warningThenDq', 'dq'],
    // A reap again after the warning: legal, another penalty, or out?
    graded: ['legal', 'penalty', 'dq'],
    fouls: ['penalty', 'dq'],
    ladder: ['dq', 'warning', 'twoToOpponent'],
  },
  notions: {
    turtle_blocks_pass: { value: 0, ...official('§6.6 p. 12') },
    sweep_5050_needs: { value: 'standing', ...official('§6.9 p. 12') },
    back_both_arms: { value: 0, ...official('§6.4 p. 12') },
    mount_belly_down: { value: 4, ...official('§6.3 p. 12') },
    tie_first: { value: 'fewer_penalties', ...official('§6.25 p. 14') },
    disengage_steps: { value: 3, ...official('§8.3 p. 19') },
    guard_pull_restart: { value: 'standing', ...official('§8.1 p. 19') },
  },
};

/** Match length: every adult, masters and seniors match (§5.1). */
export const GRAPPLING_CLOCK = { value: { minutes: 5 }, ...official('§5.1 p. 11') };
