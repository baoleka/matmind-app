/**
 * Off the mat — the planner's content in English (SPEC §7 "Off the mat";
 * owner decision 2026-10-26: the app speaks English). A faithful translation
 * of the "Semainier JJB" page's research report of 2026-10-23 (off-mat part):
 * doses, figures, sources and links are unchanged — tests/offmat-copy.test.ts
 * checks every number and URL against the French original
 * (tests/fixtures/offmat-fr.json).
 */
import type { WeightAdvice, WeightRowId } from '../../../shared/offmatComp';
import type {
  CompCheckId,
  ForceExerciseId,
  PullVariant,
} from '../../../shared/offmatEntry';
import type {
  ExerciseCode,
  ForceUnit,
  HiitMoveId,
  Phase,
  StatusReason,
} from '../../../shared/offmatWeek';

export interface ExerciseResearch {
  name: string;
  /** Its place in the report's ranking. */
  rank: number;
  goal: string;
  dose: string;
  progression: string;
  when: string;
  proof: string;
  evidence: 'scientific' | 'consensus';
  sources: readonly { label: string; url: string }[];
}

/** The report's three off-mat exercises (L = 4×4 run, M = HIIT 20/10, N = circuit). */
export const EXERCISE_RESEARCH: Readonly<Record<ExerciseCode, ExerciseResearch>> = {
  L: {
    name: '4×4 run',
    rank: 4,
    goal: 'Raise your VO2max to last 5 to 6 min of fighting and recover better between two matches.',
    dose: 'Twice a week, about 35 min',
    progression: 'A 4-min hill instead of the flat.',
    when: 'A day off the mat, or at least 6 h after sparring. Never the day before your big sparring session.',
    proof:
      'Controlled trial on 12 grapplers: VO2max from 52.7 to 56.8 ml/kg/min (+8%) in 6 weeks, with no change in the control group. BJJ alone barely improves it.',
    evidence: 'scientific',
    sources: [
      {
        label: 'Øvretveit 2019',
        url: 'https://www.researchgate.net/publication/332903310_Aerobic_interval_training_improves_maximal_oxygen_uptake_and_reduces_body_fat_in_grapplers',
      },
    ],
  },
  M: {
    name: 'Grappling HIIT 20/10',
    rank: 10,
    goal: 'Build the repeated power of your escapes: bridge, hips, back to guard.',
    dose: 'Once a week, 15 min',
    progression: 'Go up to 10 rounds per block.',
    when: 'After your shortest club session.',
    proof:
      'The 20/10 format improved power in judo athletes. Applying it to BJJ is an extrapolation.',
    evidence: 'scientific',
    sources: [
      {
        label: 'Franchini et al. 2016',
        url: 'https://www.researchgate.net/publication/316790639_Monitoring_training_during_four_weeks_of_three_different_modes_of_high-intensity_interval_training_in_judo_athletes',
      },
    ],
  },
  N: {
    name: 'Bodyweight strength circuit',
    rank: 10,
    goal: 'Back up your escapes: bridge, hips, pulling, core and neck.',
    dose: 'Twice a week, 20 min, 3 rounds, 2 reps in reserve',
    progression: 'Slow tempo, then single-leg or single-arm work.',
    when: 'With a run, or on a free morning.',
    proof:
      'Maximal strength helps grapplers, but the study used weights. Applying it to bodyweight work is an extrapolation.',
    evidence: 'consensus',
    sources: [
      {
        label: 'Øvretveit 2018',
        url: 'https://www.researchgate.net/publication/327868432_Maximal_Strength_Training_Improves_Strength_Performance_in_Grapplers',
      },
    ],
  },
};

export const EVIDENCE_LABEL = { scientific: 'Scientific', consensus: 'Consensus' } as const;

/** Session names ("4×4 run #1") and their short strip tags. */
/** The sessions' names (their own light module: Today's card reads them too). */
export { SESSION_NAME } from './offmatNames';

export const KIND_TAG = { run: '4×4', hiit: 'HIIT', force: 'Circuit' } as const;

/** The five HIIT moves, one per 20-second round, in order. */
export const HIIT_MOVES: Readonly<Record<HiitMoveId, { name: string; how: string }>> = {
  sprawl: {
    name: 'Sprawl',
    how: 'Throw your hips to the floor, legs straight back, then come back up.',
  },
  bridgeRoll: {
    name: 'Bridge and roll',
    how: 'On your back, bridge onto your shoulders, then roll onto one shoulder. Alternate sides.',
  },
  shrimp: {
    name: 'Shrimp',
    how: 'Shrimp along the floor: push off one foot, get your hips out. Alternate sides.',
  },
  sitOut: {
    name: 'Sit-out',
    how: 'On all fours, thread one leg under your body to pivot. Alternate sides.',
  },
  bearCrawl: {
    name: 'Bear crawl',
    how: 'On all fours, knees off the floor: crawl forward, then back.',
  },
};

/** The strength circuit's six exercises. */
export const FORCE_EXERCISE: Readonly<Record<ForceExerciseId, { name: string; cue: string }>> = {
  neckBridge: {
    name: 'Neck-and-shoulder bridge',
    cue: 'On a mat, build the range gradually, never into pain.',
  },
  oneLegBridge: { name: 'Single-leg bridge', cue: 'Hips high, pelvis level.' },
  pushUp: { name: 'Feet-elevated push-ups', cue: 'Body braced from heel to head.' },
  pull: {
    name: 'Pull-ups or table rows',
    cue: 'Rows: under a sturdy table, body braced.',
  },
  sidePlank: { name: 'Side plank', cue: 'Hips in line, no sagging.' },
  neckHold: {
    name: 'Gentle neck isometric',
    cue: 'Press your head gently into your hand, never into pain.',
  },
};

export const PULL_VARIANT_NAME: Readonly<Record<PullVariant, string>> = {
  pullup: 'Pull-ups',
  row: 'Table rows',
};

/** What one round of an exercise counts. */
export const FORCE_UNIT: Readonly<Record<ForceUnit, string>> = {
  seconds: 's',
  repsPerSide: 'reps/side',
  reps: 'reps',
  secondsPerSide: 's/side',
};

/** Why a session is lighter, optional or off this week. */
export const STATUS_REASON: Readonly<Record<Exclude<StatusReason, null>, string>> = {
  compDay: 'Competition day',
  eve: 'Eve of the competition: rest',
  taperNoRun: 'Taper: the last 4×4 is at D-8',
  taperOptional: 'Taper: optional, short version',
  recovery: 'Recovery after the competition',
  deload: 'Lighter week',
};

/** The competition phases as the planner words them. */
export const PHASE_COPY: Readonly<
  Record<Exclude<Phase, 'normal'>, { title: string; body: string }>
> = {
  prep: {
    title: 'D-21 to D-15',
    body: 'Normal off-mat week. Do a trial weigh-in in real conditions (competition kit, expected time) and write your game plan.',
  },
  build: { title: 'D-14 to D-8', body: 'Normal off-mat week. Your last 4×4 is at D-8.' },
  taper: {
    title: 'Taper',
    body: 'No 4×4. HIIT and circuit optional, in the short version (1 block, 2 rounds). Sleep first.',
  },
  eve: { title: 'Eve', body: 'Rest.' },
  day: { title: 'D-Day', body: 'Competition: follow your routine (see Compete).' },
  recovery: {
    title: 'Recovery',
    body: 'The week after the competition: lighter off-mat work (3 intervals, 1 HIIT block, 2 circuit rounds).',
  },
};

/** The taper line IBJJF gi adds (weigh-in in the gi, no rehydration window). */
export const GI_LOW_RESIDUE = 'Low-residue diet on D-2 and D-1.';

/** The competition types, as the planner names them (in the light module, for Today). */
export { COMP_TYPE_LABEL } from './offmatNames';

/** The competition checklist's items, by id (SPEC §7 Compete; ids in shared/offmatComp.ts). */
export const COMP_CHECK_ITEM: Readonly<Record<CompCheckId, string>> = {
  p1: 'Trial weigh-in in real conditions: competition kit, expected time',
  p2: 'Competition gi weighed',
  p3: 'Game plan written: 1 entry, 2 target positions, 1 priority escape',
  d1: 'Last 4×4 done at D-8',
  a1: 'No 4×4',
  a2: 'HIIT and circuit in the short version, or nothing',
  a3: 'Low-residue diet on D-2 and D-1',
  a4: 'Sleep first',
  a5: 'D-1: rest',
  j1: 'Arrived 90 min before your category',
  j2: 'Weighed in early (Open France Judo) or ready in kit before the call (IBJJF)',
  j3: 'A 12- to 15-min warm-up: mobility, 3 × 30 s of drilling at 60%, 2 × 20 s of explosive entries',
  j4: 'Breathing at the edge of the mat: 4 to 6 cycles of “inhale 4 s, exhale 6 s”',
  j5: 'Between fights: walk, drink, fast carbs, watch your next opponent',
};

/** Each federation's weigh-in, as checked on 2026-10-23. */
export const WEIGH_IN_RULES: Readonly<
  Record<'ibjjf' | 'ofj' | 'jjif', { who: string; rule: string }>
> = {
  ibjjf: {
    who: 'IBJJF',
    rule: 'Just before your first fight, in kit (gi included in gi). One attempt only, zero tolerance.',
  },
  ofj: {
    who: 'Open France Judo',
    rule: '1 h before your category starts, in a gi or in shorts and a t-shirt. No tolerance.',
  },
  jjif: {
    who: 'JJIF ne-waza',
    rule: 'As the event’s circular says. At federal level, adults weigh in in underwear.',
  },
};

/** When the weigh-in rules were checked. */
export const WEIGH_IN_CHECKED =
  'Checked on 23/10/2026. Read the event’s circular before you register.';

/** Each weight class row's name. */
export const WEIGHT_ROW_NAME: Readonly<Record<WeightRowId, string>> = {
  ofjMiddle: 'Open France Judo · middle',
  ibjjfGiMiddle: 'IBJJF gi · middle',
  ibjjfNogiMiddle: 'IBJJF no-gi · middle',
  ibjjfNogiMediumHeavy: 'IBJJF no-gi · medium-heavy',
  jjif77: 'Ne-waza JJIF · −77 kg',
  jjif85: 'Ne-waza JJIF · −85 kg',
};

/** The advice under a weight class row (nogiAbove takes its kilos: NOGI_ABOVE). */
export const WEIGHT_ADVICE: Readonly<Record<Exclude<WeightAdvice, 'nogiAbove'>, string>> = {
  ofjOk:
    'Weigh-in in shorts and a t-shirt, 1 h before your category. Avoid a big meal or a lot of fluid in the 3 h before.',
  ofjOver:
    'A light last meal 3 to 4 h before the weigh-in, a low-residue diet the day before. Weigh yourself at the expected time to check.',
  giUnknown: 'The 82.3 kg limit includes the gi: weigh yours and enter it above.',
  giOk: 'One attempt only, just before your first fight, gi included.',
  giTight:
    'Doable without cutting: a light gi, 48 h of low-residue diet, a light meal before the weigh-in. Try it out away from a competition first.',
  giTooTight: 'Too tight without restriction: aim for medium-heavy (≤ 88.3 kg gi included).',
  nogiOk: 'Weigh-in in no-gi kit, just before the first fight.',
  jjif: 'Weigh-in as the event’s circular says.',
};

/** The no-gi advice when −79.5 kg is out of reach: the kilos it would take. */
export const NOGI_ABOVE = (kilos: string): string =>
  `Making −79.5 kg would mean losing ${kilos} kg with no rehydration window: fight at −85.5 kg.`;

/** The planner's rule on making weight, and its study. */
export const NO_CUT = {
  lead: 'Don’t cut weight:',
  body: 'no sauna, no sweat suit, no water restriction. In IBJJF, there is no rehydration window between the weigh-in and the fight. Levers without restriction: a light white gi (valid on every circuit), a low-residue diet 24 to 48 h before (variable effect: try it out first,',
  study: 'study',
  studyUrl:
    'https://www.researchgate.net/profile/Wee-Foo-2/publication/359392785_A_Short-Term_Low-Fiber_Diet_Reduces_Body_Mass_in_Healthy_Young_Men_Implications_for_Weight-Sensitive_Sports/links/623c7f2f3818892e0a6d7a24/A-Short-Term-Low-Fiber-Diet-Reduces-Body-Mass-in-Healthy-Young-Men-Implications-for-Weight-Sensitive-Sports.pdf',
  tail: '), a light last meal 3 to 4 h before the weigh-in.',
} as const;

/** How often to compete. */
export const COMP_RHYTHM =
  'Aim for a competition every 4 to 8 weeks: each one costs about a lighter week before and a recovery week after.';
