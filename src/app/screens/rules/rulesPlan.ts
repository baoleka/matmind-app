/**
 * Rules (SPEC §7 "Rules") — the light half of the view model, imported by
 * Today's Rules card as well as the screen: the next competition a rulebook
 * applies to, and the drill's questions, counts and session plan. Imports
 * the pure rules layer only — never the rules' wording (content/*), so
 * Today's chunk stays light.
 */
import { daysBetween } from '../../../shared/day';
import { datedCompetitions, type OffmatData } from '../../../shared/offmatWeek';
import { COMP_TYPE_RULES } from '../../../shared/rules/compTypes';
import { appliesTo, itemBuckets } from '../../../shared/rules/division';
import { itemRev } from '../../../shared/rules/itemRevs';
import {
  DEFAULT_PLAN,
  nextDueAt,
  planSession,
  rulesSummary,
  type PlanItem,
  type RuleAnswer,
} from '../../../shared/rules/progress';
import { buildRuleItems, type RuleItem } from '../../../shared/rules/questions';
import type { Attire, OrgId, RulesProfile } from '../../../shared/rules/types';

export { COMP_TYPE_RULES };

/** A competition is "next" (Today's card, the hub) at most this many days ahead. */
export const NEXT_COMP_DAYS = 21;

export interface NextComp {
  scope: string;
  name: string | null;
  date: string;
  /** Days from today (0 = today). */
  days: number;
  org: OrgId;
  attire: Attire;
}

/**
 * The nearest active competition whose rules the app teaches, today to
 * NEXT_COMP_DAYS ahead; null when there is none.
 */
export function nextCompetition(data: OffmatData, todayKey: string): NextComp | null {
  let best: NextComp | null = null;
  for (const comp of datedCompetitions(data)) {
    if (comp.state !== 'active' || comp.date === null) continue;
    const rules = COMP_TYPE_RULES[comp.type];
    if (rules === undefined) continue;
    const days = daysBetween(todayKey, comp.date);
    if (days < 0 || days > NEXT_COMP_DAYS) continue;
    if (best === null || days < best.days) {
      best = { scope: comp.scope, name: comp.name, date: comp.date, days, ...rules };
    }
  }
  return best;
}

/**
 * The year divisions count in: the next competition's (IBJJF counts age by
 * birth year; a January event after a December birthday year changes it),
 * else this one. ONE rule for the hub, the drill, Today and the technique
 * line (review s3).
 */
export function divisionYear(next: NextComp | null, todayKey: string): number {
  return Number((next?.date ?? todayKey).slice(0, 4));
}

/** The most questions one drill asks. */
export const DRILL_MAX = DEFAULT_PLAN.cap;

// ─── The drill ───────────────────────────────────────────────────────────────

/** The questions that apply to this athlete, optionally one federation's only. */
export function drillItems(
  profile: RulesProfile | null,
  year: number,
  focus: OrgId | null,
): RuleItem[] {
  const buckets = itemBuckets(profile, year);
  return buildRuleItems().filter(
    (item) => appliesTo(item, buckets) && (focus === null || item.org === focus),
  );
}

/** As the planner sees them: current rev, interleaved by federation, curriculum order. */
export function planItems(items: readonly RuleItem[]): PlanItem[] {
  return items.map((item, order) => ({
    id: item.id,
    rev: itemRev(item.id),
    group: item.org ?? 'all',
    order,
  }));
}

export interface DrillCounts {
  /** Asked whatever the new-question setting: due now, plus `updated`. */
  due: number;
  /** New questions the next session will introduce (at most the per-session setting). */
  fresh: number;
  /** Among `due`: questions whose rule changed since they were answered. */
  updated: number;
}

/** What the next drill session holds, for the hub and Today. */
export function drillCounts(
  items: readonly RuleItem[],
  answers: ReadonlyMap<string, readonly RuleAnswer[]>,
  nowIso: string,
  newLimit: number,
): DrillCounts {
  const summary = rulesSummary(planItems(items), answers, nowIso);
  return {
    due: summary.due + summary.updated,
    fresh: Math.min(newLimit, summary.fresh),
    updated: summary.updated,
  };
}

/** When the next of these questions comes due (null: none scheduled). */
export function drillNextDue(
  items: readonly RuleItem[],
  answers: ReadonlyMap<string, readonly RuleAnswer[]>,
  nowIso: string,
): string | null {
  return nextDueAt(planItems(items), answers, nowIso);
}

/** A drill session's questions, in order (frozen by the caller when it starts). */
export function planDrill(
  items: readonly RuleItem[],
  answers: ReadonlyMap<string, readonly RuleAnswer[]>,
  nowIso: string,
  newLimit: number,
): RuleItem[] {
  const byId = new Map(items.map((item) => [item.id, item]));
  return planSession(planItems(items), answers, nowIso, { ...DEFAULT_PLAN, newLimit })
    .map((id) => byId.get(id))
    .filter((item): item is RuleItem => item !== undefined);
}
