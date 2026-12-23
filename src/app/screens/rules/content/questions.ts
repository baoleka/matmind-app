/**
 * Rules (SPEC §7 "Rules") — how a question reads: its context line, prompt,
 * option labels, the "why" shown after the answer, its source, and where
 * "Learn more" goes. The ANSWER is never written here: it comes from the
 * item (shared/rules/questions.ts), computed from the facts.
 */
import { hasExplainer } from '../../../../shared/rules/curriculum';
import { ORG_RULES, legalityRow } from '../../../../shared/rules/legality';
import { ADCC_OPEN_CLOCK } from '../../../../shared/rules/orgs/adcc';
import type { RuleItem } from '../../../../shared/rules/questions';
import {
  isProhibited,
  isTechClass,
  type Consequence,
  type Foul,
  type FoulCost,
  type LadderStep,
  type OrgId,
  type ScoreAction,
  type SourceRef,
  type TechClass,
} from '../../../../shared/rules/types';
import { countNoun } from '../../../../shared/plural';
import { BELT_NAME } from '../../../ui/belts';
import { EXPLAINERS } from './explainers';
import {
  ADCC_EUROPE,
  BUCKET_NAME,
  CONSEQUENCE_LABEL,
  CONSEQUENCE_OPTION,
  FOUL_COST_NAME,
  FOUL_NAME,
  GRADED_CASE_NAME,
  LADDER_STEP_NAME,
  ORG_NAME,
  scoreActionName,
  TECH_NAME,
  TOPIC_NAME,
} from './labels';

export interface QuestionOption {
  code: string;
  label: string;
}

export interface QuestionView {
  /** "IBJJF · Blue and purple belt (adult and masters)" — null for a cross-federation question. */
  context: string | null;
  prompt: string;
  options: readonly QuestionOption[];
  /** Why the right answer is right (after answering; for "explain it", the model answer). */
  why: string;
  /** For "explain it": the key points to check yourself against. */
  points: readonly string[];
  src: SourceRef | null;
  /** The route of the page that teaches it. */
  learnMore: string;
}

// ─── Scenarios ───────────────────────────────────────────────────────────────

const POINTS_LABEL = (code: string): string =>
  code === '0' ? 'Nothing' : /^\d+$/.test(code) ? countNoun(Number(code), 'point') : code;

const SCENARIO_CODE: Readonly<Record<string, string>> = {
  advantage: 'An advantage',
  nothing: 'Nothing',
  now: 'Right away',
  after_escape: 'Once you escape it and hold the mount 3 seconds',
  never: 'Never',
  standing: 'Coming up standing, rear knee off the mat',
  top: 'Ending on top for 3 seconds',
  same: 'In the same position',
  not_stalling: 'No — defending there is never stalling',
  stalling: 'Yes, after 20 seconds',
  minusOne: '−1 point',
  dq: 'Disqualification',
  aggressor: 'Who attacked and initiated',
  control: 'Positional control',
  submissions: 'Submission attempts',
  fewer_penalties: 'Fewer penalties',
  referee: 'The referee’s decision',
  overtime: 'Overtime',
};

const SECONDS = (code: string): string => countNoun(Number(code), 'second');

/** How a restart reads (not the 50/50 sweep's "standing"). */
const RESTART_CODE: Readonly<Record<string, string>> = {
  standing: 'Standing',
  same: 'On the ground, as you were',
  top: 'In your guard, them on top',
};

interface ScenarioText {
  prompt: string;
  why: string;
  /** How its option codes read (default: points / SCENARIO_CODE). */
  label?: (code: string) => string;
  /** The notion fact that decides it (its source shows). */
  fact?: { org: OrgId; key: string };
  /** Or the foul whose count decides it. */
  foul?: Foul;
}

export const SCENARIO_TEXT: Readonly<Record<string, ScenarioText>> = {
  'ibjjf.scn.pass_then_mount': {
    prompt:
      'You pass their guard and go straight to mount, then hold it 3 seconds. How many points?',
    why: 'A sequence adds up, with one 3-second count at its end: the pass 3 + the mount 4.',
  },
  'adcc.scn.pass_then_mount': {
    prompt: 'Points time: you pass and go straight to mount, then hold it. How many points?',
    why: 'No chaining: the pass scores 3; the mount would need its own 3 seconds after a gap.',
  },
  'ibjjf.scn.position_in_submission': {
    prompt: 'You reach mount while they have an armbar locked on you. When does the mount score?',
    why: 'A position reached while caught in a submission scores only once you free yourself and hold it 3 seconds.',
    fact: { org: 'ibjjf', key: 'position_in_submission' },
  },
  'adcc.scn.points_before_called': {
    prompt:
      'You start passing a couple of seconds before points are called and finish just after. Points?',
    why: 'The 3-second count of a scoring position must begin after points are called.',
    fact: { org: 'adcc', key: 'points_before_called' },
  },
  'adcc.scn.clean_takedown_unpinned': {
    prompt:
      'Your takedown lands outside their guard, but you can’t pin their back to the mat. Points?',
    why: 'A clean takedown needs about 75 % of their back on the mat; a clean attempt without it scores nothing.',
    fact: { org: 'adcc', key: 'clean_takedown_unpinned' },
  },
  'grappling.scn.turtle_blocks_pass': {
    prompt: 'As you clear their legs, they turn to turtle and hold it 3 seconds. Your pass scores…',
    why: 'Turtling for 3 seconds in response to the pass attempt cancels the pass points.',
    fact: { org: 'grappling', key: 'turtle_blocks_pass' },
  },
  'grappling.scn.sweep_5050': {
    prompt: 'You sweep from 50/50. What does it take to score the sweep?',
    why: 'A 50/50 sweep scores only when the sweeper comes up standing, rear knee completely off the mat.',
    fact: { org: 'grappling', key: 'sweep_5050_needs' },
  },
  'grappling.scn.mount_belly_down': {
    prompt:
      'You sit on their torso while they lie belly down, your knees on the mat, for 3 seconds. Points?',
    why: 'Mount counts whether they lie belly up or belly down.',
    fact: { org: 'grappling', key: 'mount_belly_down' },
  },
  'ibjjf.scn.back_one_heel': {
    prompt: 'You have their back with only one heel inside their thighs, for 3 seconds. You score…',
    why: 'One heel in, crossed feet or a body triangle earn an advantage only.',
    fact: { org: 'ibjjf', key: 'back_one_heel' },
  },
  'ibjjf.scn.back_crossed_feet': {
    prompt: 'Both hooks in, but your feet are crossed, for 3 seconds. You score…',
    why: 'Back control needs your legs uncrossed; crossed feet earn an advantage only.',
    fact: { org: 'ibjjf', key: 'back_crossed_feet' },
  },
  'adcc.scn.back_switch': {
    prompt:
      'You scored the back with hooks, then switch to a body triangle and hold it. More points?',
    why: 'Switching between hooks and a triangle doesn’t score again: release the back for 3 seconds first.',
    fact: { org: 'adcc', key: 'back_switch' },
  },
  'grappling.scn.back_both_arms': {
    prompt: 'Hooks in, feet uncrossed — but you have trapped both their arms. Points?',
    why: 'Back control with both arms trapped scores nothing; one arm is fine.',
    fact: { org: 'grappling', key: 'back_both_arms' },
  },
  'ibjjf.scn.mount_both_arms': {
    prompt: 'You mount with both their arms trapped under your legs, for 3 seconds. You score…',
    why: 'Mount over both arms earns an advantage only; one arm trapped still scores 4.',
    fact: { org: 'ibjjf', key: 'mount_both_arms' },
  },
  'ibjjf.scn.kob_knee_down': {
    prompt: 'Knee on belly — but your other knee rests on the mat. You score…',
    why: 'Knee on belly needs your other knee off the mat; with it down, an advantage only.',
    fact: { org: 'ibjjf', key: 'kob_knee_down' },
  },
  'ibjjf.scn.half_guard_not_from_pass': {
    prompt:
      'After a scramble you end up on top in their half guard — not from a pass attempt. You score…',
    why: 'Half guard on top earns nothing unless it came from a guard-pass attempt.',
    fact: { org: 'ibjjf', key: 'half_guard_not_from_pass' },
  },
  'ibjjf.scn.sweep_5050': {
    prompt:
      'From 50/50 you reverse them, but it ends in 50/50 again — you never hold the top 3 seconds. You score…',
    why: 'No advantage for a sweep that starts and ends in 50/50 — and no points without 3 seconds on top.',
    fact: { org: 'ibjjf', key: 'sweep_5050' },
  },
  'ibjjf.scn.takedown_before_pull': {
    prompt:
      'You shoot a single leg; they start pulling guard only after your shot began. You finish on top and hold it 3 seconds. Points?',
    why: 'A takedown started before they began pulling guard counts: 2 points once you hold the top 3 seconds (an advantage if you don’t).',
    fact: { org: 'ibjjf', key: 'takedown_before_pull' },
  },
  'ibjjf.scn.takedown_after_pull': {
    prompt:
      'They pull guard first; then you drive them down and land on top. Points for the takedown?',
    why: 'A takedown started after the guard pull began earns neither points nor an advantage.',
    fact: { org: 'ibjjf', key: 'takedown_after_pull' },
  },
  'ibjjf.scn.pants_grip_pull': {
    prompt: 'You hold their pants when they pull guard, and you hold the top 3 seconds. You score…',
    why: 'With a grip on the pants when they pull, stabilising the top 3 seconds scores the takedown.',
    fact: { org: 'ibjjf', key: 'pants_grip_pull' },
  },
  'ibjjf.scn.double_pull_first_top': {
    prompt: 'You both pull guard at the same time, and you come up on top first. You score…',
    why: 'In a double guard pull, the first athlete to reach the top earns an advantage.',
    fact: { org: 'ibjjf', key: 'double_pull_first_top' },
  },
  'ibjjf.scn.double_pull_count': {
    prompt: 'You both pulled guard and nobody gets on top. How long before both get a penalty?',
    why: 'The referee counts 20 seconds; then a penalty for both and a restart standing.',
    label: SECONDS,
    foul: 'double_guard_pull',
  },
  'ibjjf.scn.jump_guard_defending': {
    prompt:
      'White belt: you jump closed guard to stop their takedown. Besides your penalty, they get…',
    why: 'Jumping guard to defend a takedown or sweep also gives the opponent 2 points.',
    fact: { org: 'ibjjf', key: 'jump_guard_defending' },
  },
  'adcc.scn.pull_first_half': {
    prompt:
      'A regular match, first half (no points yet): you sit down to guard from standing. It costs…',
    why: 'The pulling minus applies in the second half, all of overtime, and the whole of a final.',
    fact: { org: 'adcc', key: 'guard_pull_minus_when' },
  },
  'adcc.scn.pull_final_first_half': {
    prompt: 'A final, first half: you sit down to guard from standing. It costs…',
    why: 'In a final, minus points count from the first second.',
    fact: { org: 'adcc', key: 'guard_pull_minus_when' },
  },
  'grappling.scn.pull_no_grip_restart': {
    label: (code) => RESTART_CODE[code] ?? code,
    prompt: 'You pull guard without a grip. After the penalty, you restart…',
    why: 'Pulling guard without a grip: a penalty, and the action restarts standing.',
    fact: { org: 'grappling', key: 'guard_pull_restart' },
  },
  'ibjjf.scn.stalling_count': {
    prompt: 'How long does the referee count before calling stalling ("Lute")?',
    why: 'Twenty consecutive seconds, then the next penalty on the ladder.',
    label: SECONDS,
    foul: 'stalling',
  },
  'ibjjf.scn.stalling_5050_lapel': {
    prompt: 'In 50/50 you hold their lapel. How long to progress before a stalling penalty?',
    why: 'Since 2024: 20 seconds in 50/50 with a lapel or belt grip, then a penalty whatever your intent.',
    label: SECONDS,
    fact: { org: 'ibjjf', key: 'stalling_5050_lapel' },
  },
  'ibjjf.scn.defending_bottom': {
    prompt: 'You are under mount, defending their attacks for a long time. Is it stalling?',
    why: 'Defending against attacks from mount, back control, side control or north-south is never stalling.',
    fact: { org: 'ibjjf', key: 'stalling_defending_bottom' },
  },
  'adcc.scn.passivity_warnings': {
    prompt: 'How many passivity warnings before the first minus point?',
    why: 'Two "WARNING PASSIVITY" calls, then −1; after the first minus, no more warnings.',
    label: (code) => code,
    fact: { org: 'adcc', key: 'passivity_warnings' },
  },
  'grappling.scn.stalling_count': {
    prompt: 'How many seconds of inactivity before a stalling call?',
    why: 'Twenty seconds of inactivity or no intent to progress, then a penalty.',
    label: SECONDS,
    foul: 'stalling',
  },
  'grappling.scn.disengage_steps': {
    prompt: 'Standing over their guard, how many steps back count as disengaging (a penalty)?',
    why: 'Taking 3 steps back from the guard you stand over is a penalty.',
    label: (code) => countNoun(Number(code), 'step'),
    fact: { org: 'grappling', key: 'disengage_steps' },
  },
  'adcc.scn.judging_first': {
    prompt: 'No submission, equal points. The judges’ first criterion is…',
    why: 'Who is the aggressor and initiates the action, over the whole match — even if countered.',
    fact: { org: 'adcc', key: 'judging_first' },
  },
  'grappling.scn.tie_first': {
    prompt: 'Equal points at the end. What decides first?',
    why: 'On equal points, the fewer penalties win — a single warning counts — then the referee decides.',
    fact: { org: 'grappling', key: 'tie_first' },
  },
  'ibjjf.scn.exit_sub_defence': {
    prompt:
      'They defend your armbar properly, and their escape takes you both out of the area. You get…',
    why: 'When the defender’s proper counter takes the match out of the area, the attacker gets 2 points. Fleeing the area on purpose to escape a submission is a disqualification.',
    fact: { org: 'ibjjf', key: 'exit_sub_defence' },
  },
};

// ─── Contrasts ───────────────────────────────────────────────────────────────

export const CONTRAST_PROMPT: Readonly<Record<string, string>> = {
  body_triangle_points: 'Where does a body triangle on the back score full back points?',
  body_triangle_nothing: 'Where does a body triangle on the back score nothing at all?',
  body_triangle_advantage: 'Where does a body triangle on the back earn an advantage only?',
  advantages: 'Which federation breaks ties with advantages?',
  minus_points: 'Which federation takes points away (minus points)?',
  no_chaining: 'Where does a pass straight to mount score the pass only?',
  mount_two: 'Where is a mount worth 2 points?',
  back_three: 'Where is back control worth 3 points?',
  overtime: 'Which federation has overtime?',
  clean_takedown: 'Where is a clean takedown (outside the guard) worth 4 points?',
};

// ─── Assembly ────────────────────────────────────────────────────────────────

const ORDINAL = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth'] as const;

function orgOf(item: RuleItem): OrgId | null {
  return item.org;
}

function bucketOf(item: RuleItem): string | null {
  if (item.bucket === null) return null;
  const [, key] = item.bucket.split(':');
  return key ?? null;
}

function techOf(item: RuleItem): TechClass | null {
  const tech = item.params['tech'];
  return isTechClass(tech) ? tech : null;
}

function learnMoreFor(item: RuleItem): string {
  if (hasExplainer(item.topic)) return `/rules/topic/${item.topic}`;
  return item.org === null ? '/rules/compare' : `/rules/${item.org}`;
}

const contextFor = (item: RuleItem): string | null => {
  const org = orgOf(item);
  if (org === null) return null;
  const bucket = bucketOf(item);
  if (item.kind === 'clock') {
    const row = String(item.params['row'] ?? '');
    const [age, belt] = row.split('_');
    const beltName =
      belt !== undefined && belt in BELT_NAME ? BELT_NAME[belt as keyof typeof BELT_NAME] : '';
    const who =
      row === 'masters2plus'
        ? 'Masters 2–7'
        : age === 'master1'
          ? `Master 1 · ${beltName}`
          : age === 'adult' && beltName !== ''
            ? `Adult · ${beltName}`
            : row === 'beg'
              ? 'Beginners'
              : row === 'ai'
                ? 'Advanced / intermediate and masters'
                : 'Adult';
    return `${ORG_NAME[org]} · ${who}`;
  }
  if (bucket === null) return ORG_NAME[org];
  // ADCC's legality is the European Opens': a legality question says so.
  const name =
    org === 'adcc' && (item.kind === 'legal' || item.kind === 'graded')
      ? ADCC_EUROPE
      : ORG_NAME[org];
  return `${name} · ${BUCKET_NAME[org][bucket] ?? bucket}`;
};

/** A legality question whose bare name would be ambiguous, by `<org>.<tech>`. */
const LEGAL_PROMPT: Readonly<Partial<Record<`${OrgId}.${TechClass}`, string>>> = {
  'ibjjf.knee_reaping': 'Knee reaping, your reaping foot just past their midline',
};

/** What the answer to such a question leaves out, by `<org>.<tech>`. */
const LEGAL_WHY_MORE: Readonly<Partial<Record<`${OrgId}.${TechClass}`, string>>> = {
  'ibjjf.knee_reaping':
    'Past their far hip (the body limit), with a submission on, or turning inside from 50/50 while they stand on that foot: a disqualification.',
};

/** ADCC's minus points run only while points count. */
const ADCC_MINUS_WHEN = 'in the points half, overtime or a final';

const option = (code: string, label: string): QuestionOption => ({ code, label });

/** How a question reads (its answer stays the item's). */
export function questionView(item: RuleItem): QuestionView {
  const org = orgOf(item);
  const base = { context: contextFor(item), learnMore: learnMoreFor(item), points: [] as string[] };
  switch (item.kind) {
    case 'legal': {
      const tech = techOf(item);
      const row = org !== null && tech !== null ? legalityRow(org, tech) : undefined;
      const answer = item.answer as Consequence;
      const key = org !== null && tech !== null ? (`${org}.${tech}` as const) : null;
      const name = tech === null ? '' : TECH_NAME[tech];
      // The graded cases only where the technique is banned (never on a legal card).
      const more = key === null || !isProhibited(answer) ? undefined : LEGAL_WHY_MORE[key];
      return {
        ...base,
        prompt: `${(key === null ? undefined : LEGAL_PROMPT[key]) ?? name} — in your division?`,
        options: item.options.map((c) => option(c, CONSEQUENCE_OPTION[c as Consequence])),
        why: `${org === null ? '' : ORG_NAME[org]}: ${name} — ${CONSEQUENCE_LABEL[answer]}.${
          more === undefined ? '' : ` ${more}`
        }`,
        src: row?.src ?? null,
      };
    }
    case 'graded': {
      const tech = techOf(item);
      const caseId = String(item.params['case'] ?? '');
      const row = org !== null && tech !== null ? legalityRow(org, tech) : undefined;
      return {
        ...base,
        prompt: `${GRADED_PROMPT[`${org ?? ''}.${caseId}`] ?? GRADED_CASE_NAME[caseId] ?? caseId} What happens?`,
        options: item.options.map((c) => option(c, CONSEQUENCE_OPTION[c as Consequence])),
        why: `${GRADED_CASE_NAME[caseId] ?? caseId} → ${CONSEQUENCE_LABEL[item.answer as Consequence]}.`,
        src: row?.src ?? null,
      };
    }
    case 'points': {
      const action = String(item.params['action']) as ScoreAction;
      const fact = org === null ? undefined : ORG_RULES[org].scoring[action];
      return {
        ...base,
        prompt: `How many points for: ${scoreActionName(org, action).toLowerCase()}?`,
        options: item.options.map((c) => option(c, POINTS_LABEL(c))),
        why: `${scoreActionName(org, action)}: ${POINTS_LABEL(item.answer)}.`,
        src: fact?.src ?? null,
      };
    }
    case 'clock': {
      return {
        ...base,
        prompt: 'How long is a regular match?',
        options: item.options.map((c) => option(c, countNoun(Number(c), 'minute'))),
        why: `${countNoun(Number(item.answer), 'minute')}.`,
        src:
          org === 'ibjjf'
            ? { doc: 'ibjjf-rules-2024', loc: 'General Competition Guidelines 1.3 p. 41' }
            : org === 'adcc'
              ? ADCC_OPEN_CLOCK[item.params['row'] === 'beg' ? 'beg' : 'ai'].src
              : { doc: 'grappling-rules-2026', loc: '§5.1 p. 11' },
      };
    }
    case 'ladder': {
      const rung = Number(item.params['rung']);
      const ladder = org === null ? null : ORG_RULES[org].ladder;
      return {
        ...base,
        prompt: `Your ${ORDINAL[rung - 1] ?? `#${rung}`} penalty in a match: what happens?`,
        options: item.options.map((c) => option(c, LADDER_STEP_NAME[c as LadderStep])),
        why: `${LADDER_STEP_NAME[item.answer as LadderStep]}.`,
        src: ladder?.src ?? null,
      };
    }
    case 'foul': {
      const foulId = String(item.params['foul']);
      const foul = org === null ? undefined : ORG_RULES[org].fouls.find((f) => f.foul === foulId);
      const name = FOUL_NAME[foulId as keyof typeof FOUL_NAME] ?? foulId;
      return {
        ...base,
        prompt:
          org === 'adcc'
            ? `${name}, ${ADCC_MINUS_WHEN}: what does it cost?`
            : `${name}: what does it cost?`,
        options: item.options.map((c) => option(c, FOUL_COST_NAME[c as FoulCost])),
        why:
          org === 'adcc'
            ? `${FOUL_COST_NAME[item.answer as FoulCost]} — minus points count only ${ADCC_MINUS_WHEN}.`
            : `${FOUL_COST_NAME[item.answer as FoulCost]}.`,
        src: foul?.src ?? null,
      };
    }
    case 'contrast': {
      const id = String(item.params['contrast']);
      return {
        ...base,
        prompt: CONTRAST_PROMPT[id] ?? id,
        options: item.options.map((c) => option(c, ORG_NAME[c as OrgId])),
        why: `${ORG_NAME[item.answer as OrgId]}.`,
        src: null,
      };
    }
    case 'scenario': {
      const text = SCENARIO_TEXT[item.id];
      const label = text?.label ?? ((c: string) => SCENARIO_CODE[c] ?? POINTS_LABEL(c));
      const fact =
        text?.fact === undefined ? undefined : ORG_RULES[text.fact.org].notions[text.fact.key];
      const foul =
        org === null || text?.foul === undefined
          ? undefined
          : ORG_RULES[org].fouls.find((f) => f.foul === text.foul);
      return {
        ...base,
        prompt: text?.prompt ?? item.id,
        options: item.options.map((c) => option(c, label(c))),
        why: text?.why ?? '',
        src: fact?.src ?? foul?.src ?? null,
      };
    }
    case 'explain': {
      const topic = String(item.params['topic']) as keyof typeof EXPLAINERS;
      const explainer = EXPLAINERS[topic];
      return {
        ...base,
        prompt: `Explain in your own words: ${TOPIC_NAME[topic].toLowerCase()}.`,
        options: [],
        why: explainer.oneLine,
        points: explainer.rules[0]?.steps ?? [],
        src: explainer.rules[0]?.src ?? null,
      };
    }
  }
}

/** The graded cases asked as situations, by `<org>.<case>`. */
export const GRADED_PROMPT: Readonly<Record<string, string>> = {
  'ibjjf.foot_short_of_midline':
    'In a leg tangle, your outside foot stays on their near hip, short of the line down the middle of their body.',
  'ibjjf.foot_past_midline':
    'From single leg X on a standing opponent, your hip foot slides across their belly, past the line down the middle of their body.',
  'ibjjf.foot_past_body_limit':
    'You cross your leg over their hips into the saddle, your foot past their far hip.',
  'ibjjf.with_submission': 'Your leg is reaping their knee while you have a foot lock on.',
  'ibjjf.inside_turn_5050':
    'In 50/50 they stand on the foot that is in your guard, and you turn inside.',
  'ibjjf.opponent_stands_up':
    'You are both seated in a legal leg tangle; they stand up, and now your leg reaps their knee.',
  'grappling.second_reap': 'You were already warned for a reap, and you reap again.',
  'grappling.with_submission': 'You reap with a submission on that leg.',
};
