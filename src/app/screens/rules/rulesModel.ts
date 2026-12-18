/**
 * Rules (SPEC §7 "Rules") — the screens' view model: "Can I…?" verdicts, the
 * athlete's buckets per attire. Pure (no React, no Dexie). The next
 * competition and the drill's plan live in rulesPlan.ts (light: Today's card
 * imports it without the rules' wording), and what a query names in
 * rulesSearch.ts (the app's search imports it without the verdicts); both are
 * re-exported here.
 */
import { bucketFor, orgAttires } from '../../../shared/rules/division';
import { verdictFor } from '../../../shared/rules/legality';
import {
  ORG_IDS,
  type Attire,
  type Consequence,
  type Graded,
  type OrgId,
  type RulesProfile,
  type TechClass,
} from '../../../shared/rules/types';

export interface OrgVerdict {
  org: OrgId;
  /** null: this federation's chart doesn't list it; 'na': no such division (ADCC in gi). */
  consequence: Consequence | null | 'na';
  /**
   * The graded cases that apply there (IBJJF knee reaping: the midline is a
   * penalty, the body limit a DQ…) — the federation page's own (`shownCases`).
   */
  graded: readonly Graded[];
}

/** What a technique costs in each federation, for this athlete in this attire. */
export function canI(
  tech: TechClass,
  profile: RulesProfile,
  attire: Attire,
  year: number,
): OrgVerdict[] {
  return ORG_IDS.map((org) => {
    if (!orgAttires(org).includes(attire)) return { org, consequence: 'na', graded: [] };
    const verdict = verdictFor(org, bucketFor(org, profile, attire, year), tech);
    return { org, consequence: verdict?.consequence ?? null, graded: verdict?.graded ?? [] };
  });
}

/** The athlete's bucket in a federation for each attire it has, merged when equal. */
export function bucketsFor(
  org: OrgId,
  profile: RulesProfile,
  year: number,
): { bucket: string; attires: Attire[] }[] {
  const out: { bucket: string; attires: Attire[] }[] = [];
  for (const attire of orgAttires(org)) {
    const bucket = bucketFor(org, profile, attire, year);
    const same = out.find((b) => b.bucket === bucket);
    if (same !== undefined) same.attires.push(attire);
    else out.push({ bucket, attires: [attire] });
  }
  return out;
}

export { searchTechniques } from './rulesSearch';
export {
  COMP_TYPE_RULES,
  NEXT_COMP_DAYS,
  divisionYear,
  DRILL_MAX,
  drillCounts,
  drillItems,
  drillNextDue,
  nextCompetition,
  planDrill,
  planItems,
  type DrillCounts,
  type NextComp,
} from './rulesPlan';
