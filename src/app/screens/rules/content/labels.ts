/**
 * Rules (SPEC §7 "Rules") — the English for every code of the rules model:
 * federations, divisions, verdicts, techniques, scoring, fouls, graded
 * cases. Data tables (not screen copy): the copy guard reads the UI tables in
 * rulesCopy.ts; this wording follows the federations' own terms.
 */
import type { TopicId } from '../../../../shared/rules/curriculum';
import type { Entanglement } from '../../../../shared/rules/entanglements';
import type {
  Attire,
  Belt,
  BodyTriangle,
  Consequence,
  DecisionStep,
  Foul,
  FoulCost,
  LadderStep,
  OrgId,
  ScoreAction,
  TechClass,
} from '../../../../shared/rules/types';

export const ORG_NAME: Readonly<Record<OrgId, string>> = {
  ibjjf: 'IBJJF',
  adcc: 'ADCC',
  grappling: 'Grappling Industries',
};

/** ADCC's legality, as the app models it: the European Opens' rules. */
export const ADCC_EUROPE = 'ADCC Open (Europe)';

/** Where space is tight (chips, matrix headers). Never "GI": it reads as the gi. */
export const ORG_SHORT: Readonly<Record<OrgId, string>> = {
  ibjjf: 'IBJJF',
  adcc: 'ADCC',
  grappling: 'Grappling Ind.',
};

/** The ruleset each federation page teaches, in one line. */
export const ORG_RULESET: Readonly<Record<OrgId, string>> = {
  ibjjf: 'Rules Book, June 2024',
  adcc: 'European Opens rules (adcombat.com) · Rules and Regulations, October 2026',
  grappling: 'Rulebook, 9 February 2026',
};

export const BELT_NAME: Readonly<Record<Belt, string>> = {
  white: 'White',
  blue: 'Blue',
  purple: 'Purple',
  brown: 'Brown',
  black: 'Black',
};

export const ATTIRE_NAME: Readonly<Record<Attire, string>> = { gi: 'Gi', nogi: 'No-gi' };

/** Each federation's divisions (its chart's columns), as the athlete reads them. */
export const BUCKET_NAME: Readonly<Record<OrgId, Readonly<Record<string, string>>>> = {
  ibjjf: {
    c3: 'White belt (adult and masters)',
    c4: 'Blue and purple belt (adult and masters)',
    c5: 'Brown and black belt — gi, and masters no-gi',
    c6: 'Brown and black belt — adult no-gi',
  },
  adcc: {
    beg: 'Beginners — white belts (adults and masters)',
    ai: 'Advanced / intermediate — blue to black (adults and masters)',
  },
  grappling: {
    c2: 'White belt (gi) / beginner (no-gi)',
    c3: 'Blue and purple belt (gi) / intermediate — blue — (no-gi)',
    c4_gi: 'Brown and black belt (gi)',
    c4_nogi: 'Advanced — purple, brown, black — (no-gi)',
  },
};

/** The same divisions as matrix column headers. */
export const BUCKET_SHORT: Readonly<Record<OrgId, Readonly<Record<string, string>>>> = {
  ibjjf: { c3: 'White', c4: 'Blue–purple', c5: 'Brown–black', c6: 'Brown–black adult no-gi' },
  adcc: { beg: 'Beginners', ai: 'Adv. / int.' },
  grappling: {
    c2: 'White / beginner',
    c3: 'Blue–purple / intermediate',
    c4_gi: 'Brown–black gi',
    c4_nogi: 'Advanced no-gi',
  },
};

/** A verdict in a badge (with its glyph: never colour alone). */
export const CONSEQUENCE_LABEL: Readonly<Record<Consequence, string>> = {
  legal: 'Legal',
  reset: 'Reset, no penalty',
  notPenalised: 'Banned, not penalised',
  penalty: 'Penalty',
  warningThenDq: 'Warning, then DQ',
  illegal: 'Illegal',
  dq: 'DQ',
  unclear: 'Unclear',
};

/** A verdict as an answer option. */
export const CONSEQUENCE_OPTION: Readonly<Record<Consequence, string>> = {
  legal: 'Legal',
  reset: 'The referee resets you — no penalty',
  notPenalised: 'Banned, but never penalised',
  penalty: 'A penalty',
  warningThenDq: 'A warning first, then disqualification',
  illegal: 'Illegal',
  dq: 'Disqualification',
  unclear: 'Unclear',
};

export const TECH_NAME: Readonly<Record<TechClass, string>> = {
  straight_ankle_lock: 'Straight ankle lock',
  ankle_lock_turning: 'Straight ankle lock, turning toward the free foot',
  toe_hold: 'Toe hold',
  toe_hold_outward: 'Toe hold pushing the foot outward',
  knee_bar: 'Knee bar',
  calf_slicer: 'Calf slicer',
  bicep_slicer: 'Bicep slicer',
  heel_hook: 'Heel hook (inside or outside)',
  knee_twisting_lock: 'Knee-twisting lock (Z-lock, hip lock)',
  knee_reaping: 'Knee reaping',
  wrist_lock: 'Wrist lock',
  kidney_squeeze: 'Closed-guard squeeze on the ribs or kidneys',
  neck_crank: 'Neck crank: both shoulders trapped, the neck pushed down (full nelson)',
  can_opener: 'Can opener: pulling the head forward from inside the closed guard',
  crossface: 'Crossface holds and chokes',
  crucifix: 'Crucifix (any)',
  spinal_lock: 'Twister, or any spinal lock without a choke',
  throat_attack: 'Choking with bare hands around the neck, or a thumb on the windpipe',
  small_joint: 'Small-joint lock: bending fingers back (ADCC: toes too)',
  jumping_closed_guard: 'Jumping closed guard',
  head_outside_single: 'Single leg with your head outside',
  scissor_takedown: 'Scissor takedown (kani basami)',
  slam: 'Slam',
  spiking: 'Spiking: landing them on the head or neck',
};

/** Words that find a technique in "Can I…?" (lowercase; the name is searched too). */
export const TECH_KEYWORDS: Readonly<Record<TechClass, readonly string[]>> = {
  straight_ankle_lock: [
    'ankle lock',
    'footlock',
    'foot lock',
    'achilles',
    'straight foot',
    'leg lock',
  ],
  ankle_lock_turning: ['ankle lock', 'footlock', 'foot lock', 'turning', 'leg lock'],
  toe_hold: ['toe hold', 'toehold', 'estima', 'aoki', 'boltcutter', 'leg lock'],
  toe_hold_outward: ['toe hold', 'toehold', 'outward', 'leg lock'],
  knee_bar: ['kneebar', 'knee bar', 'dog bar', 'leg lock'],
  calf_slicer: ['calf', 'slicer', 'crusher', 'leg lock'],
  bicep_slicer: ['bicep', 'biceps', 'slicer'],
  heel_hook: ['heel hook', 'heelhook', 'inside heel', 'outside heel', 'leg lock'],
  // No bare "hip lock": a hip lock may be a throw ("hip lock throw" names nothing).
  knee_twisting_lock: ['z lock', 'z-lock', 'knee twist', 'twisting', 'leg lock'],
  // "knee reap", not a bare "reap": a judo reap ("major outer reap") is no knee reaping.
  knee_reaping: ['knee reap', 'reaping', 'saddle', 'honey hole', '411', '4-11', 'inside sankaku'],
  wrist_lock: ['wrist', 'wristlock'],
  kidney_squeeze: ['kidney', 'kidney squeeze', 'closed guard squeeze', 'rib squeeze', 'ribs'],
  neck_crank: ['neck crank', 'crank', 'full nelson', 'cervical'],
  can_opener: ['can opener', 'neck crank', 'crank'],
  crossface: ['crossface', 'cross face', 'crossface choke'],
  crucifix: ['crucifix'],
  spinal_lock: ['spine', 'spinal'],
  throat_attack: ['throat', 'windpipe', 'trachea'],
  small_joint: ['finger', 'toes', 'small joint'],
  jumping_closed_guard: [
    'jumping guard',
    'jump guard',
    'guard jump',
    'jump to closed guard',
    'jump closed guard',
    'jump into guard',
    'jump into closed guard',
    'jumping into closed guard',
  ],
  head_outside_single: ['head outside', 'single leg head outside'],
  scissor_takedown: ['kani basami', 'flying scissor'],
  slam: ['slam', 'slams'],
  spiking: ['spike', 'spiking', 'head drop', 'pile driver', 'piledriver'],
};

export const SCORE_ACTION_NAME: Readonly<Record<ScoreAction, string>> = {
  takedown: 'Takedown',
  takedown_clean: 'Clean takedown (outside the guard, back pinned)',
  sweep: 'Sweep',
  sweep_clean: 'Clean sweep (outside the guard, back pinned)',
  knee_on_belly: 'Knee on belly',
  guard_pass: 'Guard pass',
  mount: 'Mount',
  back: 'Back control',
  oob_submission: 'Strong submission attempt stopped out of bounds',
};

/** A scoring action whose condition differs by federation, by `<org>.<action>`. */
export const SCORE_ACTION_NAME_IN: Readonly<Partial<Record<`${OrgId}.${ScoreAction}`, string>>> = {
  'ibjjf.oob_submission': 'Submission whose proper defence carries you both out of the area',
  'grappling.oob_submission':
    'Strong submission attempt stopped out of bounds (the defender not forcing it off)',
};

/** A scoring action as a federation states it. */
export const scoreActionName = (org: OrgId | null, action: ScoreAction): string =>
  (org === null ? undefined : SCORE_ACTION_NAME_IN[`${org}.${action}`]) ??
  SCORE_ACTION_NAME[action];

export const BODY_TRIANGLE_NAME: Readonly<Record<BodyTriangle, string>> = {
  advantage: 'An advantage only',
  points: 'Full back-control points',
  nothing: 'Nothing',
};

export const DECISION_STEP_NAME: Readonly<Record<DecisionStep, string>> = {
  submission: 'Submission',
  points: 'Most points',
  advantages: 'Most advantages',
  fewerPenalties: 'Fewest penalties',
  referee: "Referee's decision",
  draw: 'Draw',
};

export const LADDER_STEP_NAME: Readonly<Record<LadderStep, string>> = {
  marked: 'Marked on the scoreboard — nothing else',
  warning: 'A warning',
  advantageToOpponent: 'An advantage to your opponent',
  twoToOpponent: '2 points to your opponent',
  dq: 'Disqualification',
};

export const FOUL_NAME: Readonly<Record<Foul, string>> = {
  guard_pull_no_grip: 'Pulling guard without a grip',
  guard_pull: 'Pulling guard or going down from standing',
  double_guard_pull:
    'Both pulling guard, and after the 20-second count nobody is on top, holding a submission or about to score',
  stalling: 'Stalling',
  disengage: 'Disengaging from the fight',
  flee_position: 'Leaving the area to escape a position',
  flee_submission: 'Leaving the area to escape a submission',
  grip_inside_gi: 'Fingers inside a sleeve or pant leg',
  grip_nogi_clothing: 'Grabbing clothing in no-gi',
};

export const FOUL_COST_NAME: Readonly<Record<FoulCost, string>> = {
  penalty: 'A penalty (the next step on the ladder)',
  penaltyPlusTwo: 'A penalty and 2 points to your opponent',
  twoToOpponent: '2 points to your opponent',
  warnedMinusOne: 'Two warnings, then −1 point',
  minusOne: '−1 point',
  dq: 'Disqualification',
};

/** Graded cases (legality rows): the situation, in the athlete's words. */
export const GRADED_CASE_NAME: Readonly<Record<string, string>> = {
  foot_short_of_midline: 'Your reaping foot stays short of their midline',
  foot_past_midline: 'Your reaping foot crosses their midline',
  foot_past_body_limit: 'Your reaping foot goes past their far side (the body limit)',
  with_submission: 'A reap with a submission on',
  inside_turn_5050: 'Turning inside from 50/50 while they stand on that foot',
  opponent_stands_up: 'They stand up and turn your legal leg tangle into a reap',
  second_reap: 'A second reap',
  belly_down_cross_ashi: 'Belly-down cross ashi',
};

export const ENTANGLEMENT_NAME: Readonly<Record<Entanglement, string>> = {
  ashi_garami: 'Ashi garami (straight ashi)',
  single_leg_x: 'Single leg X',
  outside_ashi: 'Outside ashi',
  inside_sankaku: 'Saddle / inside sankaku / 4-11 / honey hole',
  fifty_fifty: '50/50',
  cross_ashi: 'Cross ashi',
};

export const TOPIC_NAME: Readonly<Record<TopicId, string>> = {
  reaping: 'Knee reaping',
  leg_locks: 'The leg-lock ladder',
  back_control: 'Back control: hooks or body triangle',
  points: 'Points and the 3-second rule',
  advantages: 'Advantages',
  guard_pull: 'Guard pulling',
  stalling: 'Stalling and passivity',
  adcc_flow: 'How an ADCC match runs',
  match: 'Match length and decisions',
  penalties: 'Penalties and disqualification',
  takedowns: 'Takedowns and slams',
  submissions: 'Other submissions',
  grips: 'Grips',
  edges: 'The edge of the mat',
};
