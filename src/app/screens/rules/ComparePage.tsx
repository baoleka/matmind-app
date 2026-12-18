/**
 * Rules (SPEC §7 "Rules") — the three federations side by side
 * `/rules/compare`: scoring, the body triangle, chaining, advantages, minus
 * points, overtime, match length and the techniques that differ most, for
 * your division in the attire picked. "Only the differences" hides the rows
 * where all three agree; a differing row says so in words.
 */
import { useState, type ReactNode } from 'react';
import { matchClockFor, orgAttires } from '../../../shared/rules/division';
import { ORG_RULES } from '../../../shared/rules/legality';
import {
  ORG_IDS,
  type Attire,
  type OrgId,
  type RulesProfile,
  type ScoreAction,
  type TechClass,
} from '../../../shared/rules/types';
import { Badge } from '../../ui/kit/Badge';
import { SwitchRow } from '../../ui/kit/SwitchRow';
import {
  BODY_TRIANGLE_NAME,
  CONSEQUENCE_LABEL,
  DECISION_STEP_NAME,
  ORG_SHORT,
  SCORE_ACTION_NAME,
  TECH_NAME,
} from './content/labels';
import { clockText } from './FederationPage';
import { AttireSwitch } from './RulesHub';
import { VerdictBadge } from './RulesBits';
import { RULES_COPY as COPY } from './rulesCopy';
import { canI } from './rulesModel';
import type { RulesData } from './useRulesData';

export interface CompareRow {
  key: string;
  label: string;
  /**
   * Per federation: the text compared, and what to show. `applies: false`
   * (ADCC in a gi view: no such division) is shown but never compared.
   */
  cells: Readonly<Record<OrgId, { text: string; node?: ReactNode; applies?: false }>>;
}

const POINT_ROWS: readonly ScoreAction[] = [
  'takedown',
  'takedown_clean',
  'sweep',
  'knee_on_belly',
  'guard_pass',
  'mount',
  'back',
];

const TECH_ROWS: readonly TechClass[] = [
  'heel_hook',
  'knee_reaping',
  'toe_hold',
  'knee_bar',
  'wrist_lock',
  'scissor_takedown',
  'slam',
];

const yesNo = (value: boolean): string => (value ? COPY.yes : COPY.no);

/** The comparison rows for this athlete and attire (profile null: no division rows). */
export function compareRows(
  profile: RulesProfile | null,
  attire: Attire,
  year: number,
): CompareRow[] {
  const byOrg = (f: (org: OrgId) => { text: string; node?: ReactNode; applies?: false }) =>
    Object.fromEntries(ORG_IDS.map((org) => [org, f(org)])) as Record<
      OrgId,
      { text: string; node?: ReactNode; applies?: false }
    >;
  /** No such division for this attire (ADCC in gi). */
  const none = (org: OrgId): boolean => !orgAttires(org).includes(attire);
  const rows: CompareRow[] = POINT_ROWS.map((action) => ({
    key: `points.${action}`,
    label: SCORE_ACTION_NAME[action],
    cells: byOrg((org) => {
      const fact = ORG_RULES[org].scoring[action];
      return { text: fact === undefined ? '—' : String(fact.value) };
    }),
  }));
  rows.push(
    {
      key: 'bodyTriangle',
      label: COPY.bodyTriangle,
      cells: byOrg((org) => ({ text: BODY_TRIANGLE_NAME[ORG_RULES[org].bodyTriangle.value] })),
    },
    {
      key: 'chaining',
      label: COPY.chaining,
      cells: byOrg((org) => {
        const value = ORG_RULES[org].accumulation.value;
        return {
          text: value === 'yes' ? COPY.adds : value === 'no' ? COPY.firstOnly : COPY.unstated,
        };
      }),
    },
    {
      key: 'advantages',
      label: COPY.advantagesRow,
      cells: byOrg((org) => ({ text: yesNo(ORG_RULES[org].advantages.value) })),
    },
    {
      key: 'minus',
      label: COPY.minusRow,
      cells: byOrg((org) => ({ text: yesNo(ORG_RULES[org].negativePoints.value) })),
    },
    {
      key: 'overtime',
      label: COPY.overtimeRow,
      cells: byOrg((org) => ({ text: yesNo(ORG_RULES[org].overtime.value) })),
    },
    {
      key: 'decision',
      label: COPY.howATieIsDecided,
      cells: byOrg((org) => ({
        text: ORG_RULES[org].decision.value.map((s) => DECISION_STEP_NAME[s]).join(' › '),
      })),
    },
  );
  if (profile !== null) {
    rows.push({
      key: 'clock',
      label: COPY.matchLength,
      cells: byOrg((org) =>
        none(org)
          ? { text: COPY.nogiOnly, applies: false }
          : { text: clockText(matchClockFor(org, profile, year)) },
      ),
    });
    for (const tech of TECH_ROWS) {
      const verdicts = canI(tech, profile, attire, year);
      rows.push({
        key: `tech.${tech}`,
        label: TECH_NAME[tech],
        cells: byOrg((org) => {
          const consequence = verdicts.find((v) => v.org === org)?.consequence ?? null;
          const text =
            consequence === null
              ? COPY.notListed
              : consequence === 'na'
                ? COPY.nogiOnly
                : CONSEQUENCE_LABEL[consequence];
          return {
            text,
            node: <VerdictBadge consequence={consequence} naLabel={COPY.nogiOnly} />,
            ...(consequence === 'na' ? { applies: false as const } : {}),
          };
        }),
      });
    }
  }
  return rows;
}

/** True when the federations that have this division don't all say the same thing. */
export function differs(row: CompareRow): boolean {
  const compared = ORG_IDS.filter((org) => row.cells[org].applies !== false);
  return new Set(compared.map((org) => row.cells[org].text)).size > 1;
}

export interface ComparePageProps {
  data: RulesData;
  year: number;
  attire: Attire;
  onAttire: (attire: Attire) => void;
}

export function ComparePage({ data, year, attire, onAttire }: ComparePageProps) {
  const [onlyDiff, setOnlyDiff] = useState(false);
  const rows = compareRows(data.profile, attire, year).filter((row) => !onlyDiff || differs(row));
  return (
    <>
      <p className="ru-hint">{COPY.compareHint}</p>
      <AttireSwitch value={attire} onChange={onAttire} />
      <div className="k-card ru-switch">
        <SwitchRow label={COPY.onlyDifferences} on={onlyDiff} onChange={setOnlyDiff} />
      </div>
      <ul className="ru-compare">
        {rows.map((row) => {
          const diff = differs(row);
          return (
            <li key={row.key} className="ru-compare__row">
              <p className="ru-compare__label">
                {row.label}
                {diff && (
                  <Badge variant="neutral" className="ru-compare__diff">
                    {COPY.differs}
                  </Badge>
                )}
              </p>
              <dl className="ru-compare__cells">
                {ORG_IDS.map((org) => (
                  <div key={org} className="ru-compare__cell">
                    <dt>{ORG_SHORT[org]}</dt>
                    <dd>{row.cells[org].node ?? row.cells[org].text}</dd>
                  </div>
                ))}
              </dl>
            </li>
          );
        })}
      </ul>
    </>
  );
}
