/**
 * Rules (SPEC §7 "Rules") — the drill's questions, COMPUTED from the facts:
 * a question can never say one thing while the rulebook page says another,
 * because both read the same row. Only `official` facts become questions;
 * `unclear` cells never do.
 *
 * An item is codes, not words: its options and answer are codes the screen
 * words (consequences, points, federations…), its prompt is a kind plus
 * parameters. Its id carries what decides the answer — the federation and
 * its own bucket (`ibjjf.legal.heel_hook.c4`), never the raw belt — so a
 * promotion keeps every question whose answer doesn't change.
 *
 * `fingerprintOf` hashes what decides the answer (kind, options, answer,
 * basis), never prose: the rev pin (`tests/fixtures/rules-item-revs.json`)
 * fails `npm test` when that changes without a rev bump. Pure.
 */
import {
  EXPLAINER_TOPICS,
  FOUL_TOPIC,
  SCORE_TOPIC,
  TECH_TOPIC,
  topicOrder,
  type TopicId,
} from './curriculum';
import { ADCC_OPEN_CLOCK } from './orgs/adcc';
import { GRAPPLING_CLOCK } from './orgs/grappling';
import { IBJJF_DURATIONS } from './orgs/ibjjf';
import { fingerprint } from './hash';
import { ORG_RULES, shownCases } from './legality';
import { SCENARIOS } from './scenarios';
import {
  BELTS,
  ORG_IDS,
  SCORE_ACTIONS,
  type Fact,
  type OrgId,
  type OrgRules,
  type TechClass,
} from './types';

export const ITEM_KINDS = [
  'legal',
  'graded',
  'points',
  'clock',
  'ladder',
  'foul',
  'contrast',
  'scenario',
  'explain',
] as const;
export type ItemKind = (typeof ITEM_KINDS)[number];

export interface RuleItem {
  id: string;
  kind: ItemKind;
  topic: TopicId;
  /** The federation it asks about; null for a cross-federation question. */
  org: OrgId | null;
  /**
   * `<org>:<bucket>` (or `ibjjf-clock:<row>`, `adcc-clock:<beg|ai>`):
   * the item applies only to athletes in that bucket. Null: to everyone.
   */
  bucket: string | null;
  /** Option codes in display order; empty for an "explain it" card. */
  options: readonly string[];
  /** The right option's code; '' for an "explain it" card. */
  answer: string;
  /** What the prompt is about (codes): tech, action, case, rung, foul… */
  params: Readonly<Record<string, string | number>>;
  /** Extra inputs that decide the answer beyond options and answer. */
  basis?: unknown;
}

const POINT_OPTIONS = ['2', '3', '4'] as const;
const MINUTE_OPTIONS = ['5', '6', '7', '8', '10'] as const;
const ORG_OPTIONS: readonly string[] = ORG_IDS;

// ─── Generators ──────────────────────────────────────────────────────────────

function legalItems(org: OrgId, rules: OrgRules<string>): RuleItem[] {
  const options = rules.options.legality;
  const items: RuleItem[] = [];
  for (const row of rules.legality) {
    if (row.status !== 'official') continue;
    for (const bucket of rules.buckets) {
      const answer = (row.cells as Readonly<Record<string, string>>)[bucket];
      if (answer === undefined || answer === 'unclear') continue;
      items.push({
        id: `${org}.legal.${row.tech}.${bucket}`,
        kind: 'legal',
        topic: TECH_TOPIC[row.tech],
        org,
        bucket: `${org}:${bucket}`,
        options,
        answer,
        params: { tech: row.tech },
      });
    }
  }
  return items;
}

function gradedItems(org: OrgId, rules: OrgRules<string>): RuleItem[] {
  const items: RuleItem[] = [];
  const options = rules.options.graded;
  for (const row of rules.legality) {
    if (row.status !== 'official' || row.graded === undefined) continue;
    for (const bucket of rules.buckets) {
      // Exactly the cases the federation page shows for this division.
      for (const graded of shownCases(row, bucket)) {
        if (graded.consequence === 'unclear') continue;
        items.push({
          id: `${org}.graded.${row.tech}.${graded.case}.${bucket}`,
          kind: 'graded',
          topic: TECH_TOPIC[row.tech],
          org,
          bucket: `${org}:${bucket}`,
          options,
          answer: graded.consequence,
          params: { tech: row.tech, case: graded.case },
        });
      }
    }
  }
  return items;
}

function pointItems(org: OrgId, rules: OrgRules<string>): RuleItem[] {
  const items: RuleItem[] = [];
  for (const action of SCORE_ACTIONS) {
    const fact = rules.scoring[action];
    if (fact === undefined || fact.status !== 'official') continue;
    items.push({
      id: `${org}.points.${action}`,
      kind: 'points',
      topic: SCORE_TOPIC[action],
      org,
      bucket: null,
      options: POINT_OPTIONS,
      answer: String(fact.value),
      params: { action },
    });
  }
  return items;
}

function clockItems(): RuleItem[] {
  const items: RuleItem[] = [];
  const ibjjf = (row: string, minutes: number): void => {
    items.push({
      id: `ibjjf.clock.${row}`,
      kind: 'clock',
      topic: 'match',
      org: 'ibjjf',
      bucket: `ibjjf-clock:${row}`,
      options: MINUTE_OPTIONS,
      answer: String(minutes),
      params: { row },
    });
  };
  for (const belt of BELTS) ibjjf(`adult_${belt}`, IBJJF_DURATIONS.adult[belt].value);
  for (const belt of BELTS) ibjjf(`master1_${belt}`, IBJJF_DURATIONS.master1[belt].value);
  ibjjf('masters2plus', IBJJF_DURATIONS.masters2plus.value);
  // The European Opens: adult beginners 5 min; advanced, intermediate and masters 6.
  for (const level of ['beg', 'ai'] as const) {
    const clock = ADCC_OPEN_CLOCK[level].value;
    items.push({
      id: `adcc.clock.${level}`,
      kind: 'clock',
      topic: 'adcc_flow',
      org: 'adcc',
      bucket: `adcc-clock:${level}`,
      options: ['4', '5', '6', '8'],
      answer: String(clock.minutes),
      params: { row: level },
    });
  }
  items.push({
    id: 'grappling.clock.adult',
    kind: 'clock',
    topic: 'match',
    org: 'grappling',
    bucket: null,
    options: ['4', '5', '6', '8'],
    answer: String(GRAPPLING_CLOCK.value.minutes),
    params: { row: 'adult' },
  });
  return items;
}

function ladderItems(org: OrgId, rules: OrgRules<string>): RuleItem[] {
  if (rules.ladder === null || rules.ladder.status !== 'official') return [];
  const rungs = rules.ladder.value;
  // Declared, never the rungs in order: that list would give every answer away.
  const options = rules.options.ladder;
  return rungs.map((answer, i) => ({
    id: `${org}.ladder.${i + 1}`,
    kind: 'ladder' as const,
    topic: 'penalties' as const,
    org,
    bucket: null,
    options,
    answer,
    params: { rung: i + 1 },
  }));
}

function foulItems(org: OrgId, rules: OrgRules<string>): RuleItem[] {
  const options = rules.options.fouls;
  const items: RuleItem[] = [];
  for (const foul of rules.fouls) {
    if (foul.status !== 'official') continue;
    items.push({
      id: `${org}.foul.${foul.foul}`,
      kind: 'foul',
      topic: FOUL_TOPIC[foul.foul],
      org,
      bucket: null,
      options,
      answer: foul.cost,
      params: { foul: foul.foul },
    });
  }
  return items;
}

/**
 * A cross-federation question: "which federation …?". Asked only when every
 * federation's fact is official (an unverified one could be the answer too)
 * and exactly one federation matches — so it fails loudly (a test) the day
 * a rule change makes the answer ambiguous, instead of asking a wrong one.
 */
interface ContrastSpec {
  id: string;
  topic: TopicId;
  /** Each federation's fact (undefined: not in its rules — e.g. no such score). */
  value: (rules: OrgRules<string>) => Fact<string | number | boolean> | undefined;
  /** The value the question asks for. */
  target: string | number | boolean;
}

const CONTRASTS: readonly ContrastSpec[] = [
  {
    id: 'body_triangle_points',
    topic: 'back_control',
    value: (r) => r.bodyTriangle,
    target: 'points',
  },
  {
    id: 'body_triangle_nothing',
    topic: 'back_control',
    value: (r) => r.bodyTriangle,
    target: 'nothing',
  },
  {
    id: 'body_triangle_advantage',
    topic: 'back_control',
    value: (r) => r.bodyTriangle,
    target: 'advantage',
  },
  { id: 'advantages', topic: 'advantages', value: (r) => r.advantages, target: true },
  { id: 'minus_points', topic: 'adcc_flow', value: (r) => r.negativePoints, target: true },
  // Grappling Industries never states it (unverified): not asked while so.
  { id: 'no_chaining', topic: 'points', value: (r) => r.accumulation, target: 'no' },
  { id: 'mount_two', topic: 'points', value: (r) => r.scoring.mount, target: 2 },
  { id: 'back_three', topic: 'back_control', value: (r) => r.scoring.back, target: 3 },
  { id: 'overtime', topic: 'adcc_flow', value: (r) => r.overtime, target: true },
  { id: 'clean_takedown', topic: 'adcc_flow', value: (r) => r.scoring.takedown_clean, target: 4 },
];

function contrastItems(): RuleItem[] {
  return CONTRASTS.flatMap((spec) => {
    const facts = ORG_IDS.map((org) => ({ org, fact: spec.value(ORG_RULES[org]) }));
    if (facts.some(({ fact }) => fact !== undefined && fact.status !== 'official')) return [];
    const matches = facts.filter(({ fact }) => fact?.value === spec.target).map(({ org }) => org);
    const [answer] = matches;
    if (matches.length !== 1 || answer === undefined) {
      throw new Error(`rules: contrast ${spec.id} matches ${matches.length} federations`);
    }
    return [
      {
        id: `contrast.${spec.id}`,
        kind: 'contrast' as const,
        topic: spec.topic,
        org: null,
        bucket: null,
        options: ORG_OPTIONS,
        answer,
        params: { contrast: spec.id },
      },
    ];
  });
}

function scenarioItems(): RuleItem[] {
  return SCENARIOS.map((s) => ({
    id: s.id,
    kind: 'scenario' as const,
    topic: s.topic,
    org: s.org,
    bucket: s.bucket,
    options: s.options,
    answer: s.answer(),
    params: { scenario: s.id },
  }));
}

/** "Explain it" cards: free recall of each explainer, self-graded. */
const EXPLAIN_VERSION = 1;

function explainItems(): RuleItem[] {
  return EXPLAINER_TOPICS.map((topic) => ({
    id: `explain.${topic}`,
    kind: 'explain' as const,
    topic,
    org: null,
    bucket: null,
    options: [],
    answer: '',
    params: { topic },
    basis: { version: EXPLAIN_VERSION },
  }));
}

// ─── The bank ────────────────────────────────────────────────────────────────

let built: readonly RuleItem[] | null = null;

/**
 * Every question, in curriculum order (topic first, then generation order) —
 * built once (the facts are static) and shared, read-only. Throws if two
 * items share an id — a broken generator, caught by tests.
 */
export function buildRuleItems(): readonly RuleItem[] {
  built ??= Object.freeze(generateRuleItems());
  return built;
}

function generateRuleItems(): RuleItem[] {
  const items: RuleItem[] = [];
  for (const org of ORG_IDS) {
    const rules = ORG_RULES[org];
    items.push(
      ...legalItems(org, rules),
      ...gradedItems(org, rules),
      ...pointItems(org, rules),
      ...ladderItems(org, rules),
      ...foulItems(org, rules),
    );
  }
  items.push(...clockItems(), ...contrastItems(), ...scenarioItems(), ...explainItems());
  const seen = new Set<string>();
  for (const item of items) {
    if (seen.has(item.id)) throw new Error(`rules: duplicate item id ${item.id}`);
    seen.add(item.id);
  }
  return items
    .map((item, i) => ({ item, i }))
    .sort((a, b) => topicOrder(a.item.topic) - topicOrder(b.item.topic) || a.i - b.i)
    .map(({ item }) => item);
}

/** What decides an item's answer — the rev pin's hash input (never prose). */
export function fingerprintOf(item: RuleItem): string {
  return fingerprint({
    kind: item.kind,
    options: item.options,
    answer: item.answer,
    basis: item.basis ?? null,
  });
}

/** The techniques questions ask about (for "Can I…?" and the leg-lock ladder). */
export function techOf(item: RuleItem): TechClass | null {
  const tech = item.params['tech'];
  return typeof tech === 'string' ? (tech as TechClass) : null;
}
