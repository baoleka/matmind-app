/**
 * Rules (SPEC §7 "Rules") — legality lookups over the three federations'
 * charts: what a technique costs in a bucket, its graded cases there, and
 * the "for you" lists. Pure.
 */
import { ADCC } from './orgs/adcc';
import { GRAPPLING } from './orgs/grappling';
import { IBJJF } from './orgs/ibjjf';
import {
  CONSEQUENCES,
  isProhibited,
  type Consequence,
  type Graded,
  type LegalityRow,
  type OrgId,
  type OrgRules,
  type TechClass,
} from './types';

/** The three federations' rules, by id (bucket keys widened to strings). */
export const ORG_RULES: Readonly<Record<OrgId, OrgRules<string>>> = {
  ibjjf: IBJJF,
  adcc: ADCC,
  grappling: GRAPPLING,
};

/** A federation's chart row for a technique; undefined when its chart doesn't list it. */
export function legalityRow(org: OrgId, tech: TechClass): LegalityRow<string> | undefined {
  return ORG_RULES[org].legality.find((row) => row.tech === tech);
}

export interface Verdict {
  consequence: Consequence;
  /** The row's graded cases that apply in this bucket. */
  graded: readonly Graded[];
  row: LegalityRow<string>;
}

/** The graded cases of `row` that apply in `bucket`. */
export function gradedIn(row: LegalityRow<string>, bucket: string): Graded[] {
  return (row.graded ?? []).filter((g) => g.only === undefined || g.only.includes(bucket));
}

/**
 * The graded cases a page shows — and the drill asks — for `row` in
 * `bucket`: a prohibited cell's cases, plus any case that names the bucket
 * (IBJJF's stand-up rule for brown and black). A legal, reset or unclear
 * cell has no other case to speak of.
 */
export function shownCases(row: LegalityRow<string>, bucket: string): Graded[] {
  const cell = (row.cells as Readonly<Record<string, Consequence>>)[bucket];
  if (cell === undefined) return [];
  return gradedIn(row, bucket).filter((g) => isProhibited(cell) || g.only !== undefined);
}

/**
 * What `tech` costs in `bucket` of `org`; null when the federation's chart
 * doesn't list it, or the bucket is unknown.
 */
export function verdictFor(org: OrgId, bucket: string, tech: TechClass): Verdict | null {
  const row = legalityRow(org, tech);
  if (row === undefined) return null;
  const consequence = (row.cells as Readonly<Record<string, Consequence>>)[bucket];
  if (consequence === undefined) return null;
  return { consequence, graded: shownCases(row, bucket), row };
}

/** The consequence of one graded case in a bucket; null when the case doesn't apply there. */
export function gradedConsequence(
  org: OrgId,
  tech: TechClass,
  bucket: string,
  caseId: string,
): Consequence | null {
  const verdict = verdictFor(org, bucket, tech);
  return verdict?.graded.find((g) => g.case === caseId)?.consequence ?? null;
}

const SEVERITY: Readonly<Record<Consequence, number>> = Object.fromEntries(
  CONSEQUENCES.map((c, i) => [c, i]),
) as Record<Consequence, number>;

/** Heaviest first, then chart order. */
export function bySeverity(a: Consequence, b: Consequence): number {
  return SEVERITY[b] - SEVERITY[a];
}

export interface ForYouEntry {
  tech: TechClass;
  verdict: Verdict;
}

/**
 * Every technique a federation lists, as it applies in `bucket`: the
 * prohibited ones first (heaviest first), then the unclear ones, then the
 * legal ones — the order a briefing reads them.
 */
export function forYou(org: OrgId, bucket: string): ForYouEntry[] {
  const entries: ForYouEntry[] = [];
  for (const row of ORG_RULES[org].legality) {
    const verdict = verdictFor(org, bucket, row.tech);
    if (verdict !== null) entries.push({ tech: row.tech, verdict });
  }
  const rank = (c: Consequence): number => (isProhibited(c) ? 0 : c === 'unclear' ? 1 : 2);
  return entries.sort(
    (a, b) =>
      rank(a.verdict.consequence) - rank(b.verdict.consequence) ||
      bySeverity(a.verdict.consequence, b.verdict.consequence),
  );
}

/**
 * The answer options of a federation's legality questions, lightest first —
 * declared in its rules (`OrgRules.options`), so one changed cell never
 * changes the other questions' options.
 */
export function consequenceOptions(org: OrgId): readonly Consequence[] {
  return ORG_RULES[org].options.legality;
}
