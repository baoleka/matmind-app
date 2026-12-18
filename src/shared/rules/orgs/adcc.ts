/**
 * Rules — ADCC as the app teaches it: the EUROPEAN Opens (owner decision
 * 2026-10-27 — he competes in France). Two documents:
 * - `adcc-europe-rules`: "ADCC Rules for Beginners & Intermediate"
 *   (adcombat.com, the page European Opens link to; pasted by the owner,
 *   kept in `matmind-specs/rules-sources/adcc-europe/`) — the ILLEGAL
 *   techniques by level (professionals · advanced / intermediate ·
 *   beginners) and the time limits. Anything it doesn't list is allowed.
 * - `adcc-rules-2026`: the ADCC Rules and Regulations (World Championship ·
 *   Trials · Opens) — scoring, penalties and judging, which the European page
 *   doesn't cover (its clocks mirror the Trials' and the Worlds').
 * The Americas Opens' grid (`adcc-grid-2026`) is a note on the ADCC page,
 * not modelled. Facts sheet: `matmind-specs/facts-rules-adcc.md`.
 *
 * Buckets are the European levels an amateur meets: `beg` beginners (white
 * belts) and `ai` advanced / intermediate (blue to black). Masters keep
 * their level's rules ("Masters Beginner categories will use (BEGINNERS
 * rules)", the others the advanced / intermediate ones); only their clock
 * changes. Professionals register as such: their rules are prose. The page
 * attaches no sanction to an illegal technique: `illegal`, never a guessed
 * DQ. What it doesn't list is allowed — the scissor takedown and jumping to
 * closed guard too: only the Americas Opens' modification bans them (the
 * scissor takedown below advanced and for masters, jumping guard for
 * masters), not the general Rules and Regulations. Where a line may or may
 * not reach a technique, the level is `unclear` — never quizzed: "foot locks
 * that twist the knee" (a turning ankle lock, an outward toe hold — and,
 * above beginners, a plain toe hold, banned by name for beginners only), "No
 * neck cranks" (a twister, banned by name for beginners only).
 */
import type { LegalityRow, OrgRules } from '../types';

export const ADCC_BUCKETS = ['beg', 'ai'] as const;
export type AdccBucket = (typeof ADCC_BUCKETS)[number];

const RULES = 'adcc-rules-2026';
const EUROPE = 'adcc-europe-rules';
const official = (doc: string, loc: string) => ({ src: { doc, loc }, status: 'official' as const });

/** A row read off the European page's illegal-techniques table. */
const row = (
  tech: LegalityRow<AdccBucket>['tech'],
  cells: LegalityRow<AdccBucket>['cells'],
  loc: string,
): LegalityRow<AdccBucket> => ({
  tech,
  cells,
  ...official(EUROPE, `Illegal techniques: ${loc}`),
});

/** A row the page leaves open: unclear in both levels, never quizzed. */
const open = (tech: LegalityRow<AdccBucket>['tech'], loc: string): LegalityRow<AdccBucket> => ({
  tech,
  cells: { beg: 'unclear', ai: 'unclear' },
  src: { doc: EUROPE, loc: `Illegal techniques: ${loc}` },
  status: 'unverified',
});

const ALLOWED = { beg: 'legal', ai: 'legal' } as const;
/** Banned by name for beginners; a broader line may or may not reach it above. */
const OPEN_ABOVE_BEGINNERS = { beg: 'illegal', ai: 'unclear' } as const;
/** Banned for advanced / intermediate and beginners (allowed for professionals, or for no one). */
const NONE = { beg: 'illegal', ai: 'illegal' } as const;
/** Banned for beginners only. */
const NOT_BEGINNERS = { beg: 'illegal', ai: 'legal' } as const;

export const ADCC: OrgRules<AdccBucket> = {
  org: 'adcc',
  buckets: ADCC_BUCKETS,
  legality: [
    row('straight_ankle_lock', ALLOWED, 'not listed (allowed)'),
    open(
      'ankle_lock_turning',
      '"No any foot locks that twist the knee" (advanced / intermediate, beginners) — a turning ankle lock?',
    ),
    row(
      'toe_hold',
      OPEN_ABOVE_BEGINNERS,
      '"No toeholds" (beginners only); advanced / intermediate: unclear — "No any foot locks that twist the knee" may reach it',
    ),
    open(
      'toe_hold_outward',
      '"No any foot locks that twist the knee" (advanced / intermediate, beginners) — a toe hold pushing outward?',
    ),
    row('knee_bar', NOT_BEGINNERS, '"No kneebars" (beginners)'),
    row('calf_slicer', NOT_BEGINNERS, '"No calf pressure locks" (beginners)'),
    row('bicep_slicer', NOT_BEGINNERS, '"No biceps pressure locks" (beginners)'),
    row('heel_hook', NONE, '"No heel hooks" (advanced / intermediate, beginners)'),
    row(
      'knee_twisting_lock',
      NONE,
      '"No any foot locks that twist the knee" (advanced / intermediate, beginners)',
    ),
    row('knee_reaping', ALLOWED, 'not listed (allowed)'),
    row('wrist_lock', ALLOWED, 'not listed (allowed)'),
    row('kidney_squeeze', ALLOWED, 'not listed (allowed)'),
    // "No neck cranks" for all but adult professionals; "No “Full Nelson”" at every level.
    row('neck_crank', NONE, '"No neck cranks", "No “Full Nelson”"'),
    row('can_opener', NONE, '"No can opener" (advanced / intermediate, beginners)'),
    row(
      'crossface',
      NONE,
      '"No any crossface holds or crossface chokes" (advanced / intermediate, beginners); "No crossface guillotine twisting the chin" (every level)',
    ),
    row('crucifix', NONE, '"No any crucifix" (every level)'),
    row(
      'spinal_lock',
      OPEN_ABOVE_BEGINNERS,
      '"No spine twisters" (beginners only); advanced / intermediate: unclear — neck cranks banned ("No neck cranks"), which may reach a twister',
    ),
    row(
      'throat_attack',
      NONE,
      '"No choking with hands wrapped around the throat (Rape Choke)" (advanced / intermediate, beginners); "No thumbing"',
    ),
    row('small_joint', NONE, '"No holding of less than 4 fingers or less than 5 toes."'),
    row('jumping_closed_guard', ALLOWED, 'not listed (allowed)'),
    row('scissor_takedown', ALLOWED, 'not listed (allowed)'),
    row('slam', NONE, '"Slamming is not allowed!" (advanced / intermediate, beginners)'),
    row('spiking', NONE, '"No spiking your opponent on their head while attempting a takedown."'),
  ],
  scoring: {
    takedown: { value: 2, ...official(RULES, 'Takedowns, pp. 4–5') },
    takedown_clean: { value: 4, ...official(RULES, 'Takedowns, pp. 4–5') },
    sweep: { value: 2, ...official(RULES, 'Sweeps, p. 5') },
    sweep_clean: { value: 4, ...official(RULES, 'Sweeps, p. 5') },
    knee_on_belly: { value: 2, ...official(RULES, 'Knee on the belly, p. 3') },
    guard_pass: { value: 3, ...official(RULES, 'Passing the guard, p. 3') },
    mount: { value: 2, ...official(RULES, 'Mount, p. 3') },
    back: { value: 3, ...official(RULES, 'Back mount, p. 4') },
  },
  stabilizeSeconds: { value: 3, ...official(RULES, 'Various topics, p. 9') },
  accumulation: { value: 'no', ...official(RULES, 'Various topics, p. 9') },
  bodyTriangle: { value: 'points', ...official(RULES, 'Back mount, p. 4') },
  // "The ways to win: Submission, Points, Referee decision, opponent
  // disqualification" — no advantages anywhere.
  advantages: { value: false, ...official(RULES, 'How you can win, p. 1') },
  negativePoints: { value: true, ...official(RULES, 'Penalties (negative points), p. 6') },
  // "… overtime if it's a draw. (Max. 1 overtime)" at every amateur level.
  overtime: { value: true, ...official(EUROPE, 'Time limits') },
  decision: {
    value: ['submission', 'points', 'referee'],
    ...official(RULES, 'How you can win, p. 1'),
  },
  ladder: null,
  fouls: [
    // Jumping guard or going down from standing, held 3 s: second half, all of
    // overtime, and the whole of a final.
    { foul: 'guard_pull', cost: 'minusOne', ...official(RULES, 'Penalties, p. 6') },
    { foul: 'stalling', cost: 'warnedMinusOne', ...official(RULES, 'Penalties, p. 6; p. 16') },
    { foul: 'disengage', cost: 'minusOne', ...official(RULES, 'Penalties, p. 6') },
  ],
  mastersAge: {
    value: 30,
    ...official(
      'adcc-divisions-2026',
      'Weight classes, p. 1 ("MASTERS 1 (30+)"); age on the day, p. 2',
    ),
  },
  options: {
    legality: ['legal', 'illegal'],
    graded: ['legal', 'illegal'],
    fouls: ['warnedMinusOne', 'minusOne', 'dq'],
    ladder: [],
  },
  notions: {
    guard_pull_minus_when: {
      value: 'second_half_overtime_finals',
      ...official(RULES, 'Penalties, p. 6'),
    },
    passivity_warnings: { value: 2, ...official(RULES, 'Penalties, p. 6') },
    points_before_called: { value: 0, ...official(RULES, 'Various topics, p. 9') },
    down_opponent_seconds: { value: 3, ...official(RULES, 'Various topics, p. 9') },
    clean_takedown_unpinned: { value: 0, ...official(RULES, 'Takedowns, p. 5') },
    back_switch: { value: 0, ...official(RULES, 'Back mount, p. 4') },
    judging_first: { value: 'aggressor', ...official(RULES, 'Judging criteria, p. 15') },
    // "FINALS … First 4 mins no positive points (only negative points will be counted)".
    finals_minus_from_start: { value: 'yes', ...official(EUROPE, 'Time limits, finals') },
    off_the_mat: { value: 'no_stop', ...official(RULES, 'Referee duties, p. 16') },
  },
};

/**
 * The European Opens' qualifying rounds: beginners 5 min (2:30 without
 * points, 2:30 with, 2:30 of overtime); advanced, intermediate and masters
 * 6 min (3 + 3, 3 of overtime). One overtime at most. Finals: beginners 6,
 * the rest 8 (the beginners' finals overtime reads "4 mins" in the heading,
 * "3 mins" below: not modelled).
 */
export const ADCC_OPEN_CLOCK = {
  beg: {
    value: { minutes: 5, noPointsMinutes: 2.5, overtimeMinutes: 2.5, finalsMinutes: 6 },
    ...official(EUROPE, 'Time limits, BEGINNERS'),
  },
  ai: {
    value: { minutes: 6, noPointsMinutes: 3, overtimeMinutes: 3, finalsMinutes: 8 },
    ...official(EUROPE, 'Time limits, ADVANCED, INTERMEDIATE & MASTERS'),
  },
};
