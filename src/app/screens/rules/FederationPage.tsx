/**
 * Rules (SPEC §7 "Rules") — one federation's rulebook `/rules/<org>`: For
 * you (the competition briefing for your division), Scoring, Legal (your
 * division, or the whole chart), Penalties and Match. One scrolling page;
 * the jump row scrolls within it and writes no history. Every block names
 * its source and links the official document.
 */
import { useId, useState, type ReactNode } from 'react';
import { matchClockFor } from '../../../shared/rules/division';
import { forYou, ORG_RULES, type ForYouEntry } from '../../../shared/rules/legality';
import { ADCC_OPEN_CLOCK } from '../../../shared/rules/orgs/adcc';
import { GRAPPLING_CLOCK } from '../../../shared/rules/orgs/grappling';
import { IBJJF_DURATIONS } from '../../../shared/rules/orgs/ibjjf';
import {
  BELTS,
  isProhibited,
  SCORE_ACTIONS,
  type Attire,
  type Consequence,
  type Fact,
  type MatchClock,
  type OrgId,
  type RulesProfile,
  type Sourced,
} from '../../../shared/rules/types';
import { fullDay } from '../../../shared/when';
import { BELT_NAME } from '../../ui/belts';
import { Button } from '../../ui/kit/Button';
import { Callout } from '../../ui/kit/Callout';
import { Card } from '../../ui/kit/Card';
import { SectionLabel } from '../../ui/kit/SectionLabel';
import { SegmentedControl } from '../../ui/kit/SegmentedControl';
import { RULES_CHECKED } from './content/docs';
import {
  ATTIRE_NAME,
  BODY_TRIANGLE_NAME,
  BUCKET_NAME,
  BUCKET_SHORT,
  CONSEQUENCE_LABEL,
  DECISION_STEP_NAME,
  FOUL_COST_NAME,
  FOUL_NAME,
  GRADED_CASE_NAME,
  LADDER_STEP_NAME,
  ORG_RULESET,
  scoreActionName,
  TECH_NAME,
} from './content/labels';
import {
  ADCC_AMERICAS_SRC,
  ADCC_EUROPE_ALSO,
  ADCC_EUROPE_MATCH,
  ADCC_LEVELS,
  ADCC_PRO,
  ADCC_REGION_SRC,
  LEGAL_CHART_SRC,
  POINTS_HOOK,
  SCORING_SRC,
} from './content/orgCopy';
import { SourceLine, VerdictBadge } from './RulesBits';
import { RULES_COPY as COPY } from './rulesCopy';
import { bucketsFor } from './rulesModel';
import type { RulesData } from './useRulesData';

const SECTIONS = ['you', 'scoring', 'legal', 'penalties', 'match'] as const;
type SectionId = (typeof SECTIONS)[number];

const SECTION_NAME: Readonly<Record<SectionId, string>> = {
  you: COPY.forYou,
  scoring: COPY.scoring,
  legal: COPY.legal,
  penalties: COPY.penalties,
  match: COPY.match,
};

export interface FederationPageProps {
  org: OrgId;
  data: RulesData;
  year: number;
  attire: Attire;
  onEditDivision: () => void;
}

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section className="ru-section" id={id} aria-labelledby={`${id}-title`}>
      <SectionLabel as="h2" id={`${id}-title`}>
        {title}
      </SectionLabel>
      {children}
    </section>
  );
}

/** "6 minutes · the first 3 min score no points · overtime 3 min if needed" */
export function clockLine(clock: MatchClock): string {
  const parts = [COPY.minutes(clock.minutes)];
  if (clock.noPointsMinutes !== undefined) parts.push(COPY.noPointsFirst(clock.noPointsMinutes));
  if (clock.overtimeMinutes !== undefined) parts.push(COPY.overtime(clock.overtimeMinutes));
  if (clock.finalsMinutes !== undefined) parts.push(COPY.finals(clock.finalsMinutes));
  return parts.join(' · ');
}

/** The athlete's clock, or the note where the rules read both ways (`matchClockFor`). */
export function clockText(clock: Fact<MatchClock> | null): string {
  return clock === null ? COPY.clockUnclear : clockLine(clock.value);
}

/** One technique's verdict, with its graded cases underneath. */
function VerdictRow({ entry }: { entry: ForYouEntry }) {
  return (
    <li className="ru-verdict-row">
      <div className="ru-verdict-row__head">
        <span className="ru-verdict-row__name">{TECH_NAME[entry.tech]}</span>
        <VerdictBadge consequence={entry.verdict.consequence} />
      </div>
      {entry.verdict.graded.length > 0 && (
        <ul className="ru-graded">
          {entry.verdict.graded.map((g) => (
            <li key={`${g.case}.${g.consequence}`}>
              {GRADED_CASE_NAME[g.case] ?? g.case} → {CONSEQUENCE_LABEL[g.consequence]}
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

function ForYou({ org, profile, year }: { org: OrgId; profile: RulesProfile; year: number }) {
  const rules = ORG_RULES[org];
  const clock = matchClockFor(org, profile, year);
  return (
    <>
      {bucketsFor(org, profile, year).map(({ bucket, attires }) => {
        const entries = forYou(org, bucket);
        const banned = entries.filter((e) => isProhibited(e.verdict.consequence));
        const unclear = entries.filter((e) => e.verdict.consequence === 'unclear');
        return (
          <Card key={bucket} className="ru-card">
            <h3 className="ru-card__title">{BUCKET_NAME[org][bucket]}</h3>
            <p className="ru-hint">{attires.map((a) => ATTIRE_NAME[a]).join(' & ')}</p>
            <p className="ru-fact">
              <strong>{COPY.matchLength}:</strong> {clockText(clock)}
            </p>
            <h4 className="ru-subhead">{COPY.notForYou}</h4>
            {banned.length === 0 ? (
              <p className="ru-hint">{COPY.allLegalForYou}</p>
            ) : (
              <ul className="ru-verdict-list">
                {banned.map((entry) => (
                  <VerdictRow key={entry.tech} entry={entry} />
                ))}
              </ul>
            )}
            {unclear.length > 0 && (
              <>
                <h4 className="ru-subhead">{COPY.unclearForYou}</h4>
                <ul className="ru-verdict-list">
                  {unclear.map((entry) => (
                    <VerdictRow key={entry.tech} entry={entry} />
                  ))}
                </ul>
              </>
            )}
          </Card>
        );
      })}
      <p className="ru-fact">{POINTS_HOOK[org]}</p>
      <h3 className="ru-subhead">{COPY.howATieIsDecided}</h3>
      <ol className="ru-steps">
        {rules.decision.value.map((step) => (
          <li key={step}>{DECISION_STEP_NAME[step]}</li>
        ))}
      </ol>
      <SourceLine src={rules.decision.src} />
    </>
  );
}

function Scoring({ org }: { org: OrgId }) {
  const rules = ORG_RULES[org];
  const lines: { text: string; fact: Sourced }[] = [
    { text: COPY.stabilize(rules.stabilizeSeconds.value), fact: rules.stabilizeSeconds },
    {
      text:
        rules.accumulation.value === 'yes'
          ? COPY.accumulates
          : rules.accumulation.value === 'no'
            ? COPY.noChaining
            : COPY.chainingUnstated,
      fact: rules.accumulation,
    },
    {
      text: `${COPY.bodyTriangle}: ${BODY_TRIANGLE_NAME[rules.bodyTriangle.value]}.`,
      fact: rules.bodyTriangle,
    },
    {
      text: rules.advantages.value ? COPY.advantagesYes : COPY.advantagesNo,
      fact: rules.advantages,
    },
  ];
  if (rules.negativePoints.value)
    lines.push({ text: COPY.minusPointsYes, fact: rules.negativePoints });
  return (
    <>
      <table className="ru-table">
        <tbody>
          {SCORE_ACTIONS.map((action) => {
            const fact = rules.scoring[action];
            if (fact === undefined) return null;
            return (
              <tr key={action}>
                <th scope="row">{scoreActionName(org, action)}</th>
                <td className="k-num">{COPY.points(fact.value)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <SourceLine src={SCORING_SRC[org]} />
      <ul className="ru-facts">
        {lines.map(({ text, fact }) => (
          <li key={text}>
            {text}
            <SourceLine src={fact.src} />
          </li>
        ))}
      </ul>
    </>
  );
}

function Legal({ org, profile, year }: { org: OrgId; profile: RulesProfile | null; year: number }) {
  const rules = ORG_RULES[org];
  const [view, setView] = useState<'you' | 'all'>(profile === null ? 'all' : 'you');
  const shown = profile === null ? 'all' : view;
  return (
    <>
      {profile !== null && (
        <SegmentedControl
          ariaLabel={COPY.legal}
          options={[
            { value: 'you', label: COPY.forYourDivision },
            { value: 'all', label: COPY.allDivisions },
          ]}
          value={view}
          onChange={setView}
        />
      )}
      {shown === 'you' && profile !== null ? (
        bucketsFor(org, profile, year).map(({ bucket, attires }) => (
          <div key={bucket} className="ru-legal-you">
            <p className="ru-hint">
              {BUCKET_NAME[org][bucket]} · {attires.map((a) => ATTIRE_NAME[a]).join(' & ')}
            </p>
            <ul className="ru-verdict-list">
              {forYou(org, bucket).map((entry) => (
                <VerdictRow key={entry.tech} entry={entry} />
              ))}
            </ul>
          </div>
        ))
      ) : (
        <div className="ru-scroll" role="region" aria-label={COPY.allDivisions} tabIndex={0}>
          <table className="ru-table ru-matrix">
            <thead>
              <tr>
                <th scope="col">
                  <span className="k-visually-hidden">{COPY.technique}</span>
                </th>
                {rules.buckets.map((b) => (
                  <th key={b} scope="col">
                    {BUCKET_SHORT[org][b]}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rules.legality.map((row) => (
                <tr key={row.tech}>
                  <th scope="row">{TECH_NAME[row.tech]}</th>
                  {rules.buckets.map((b) => (
                    <td key={b}>
                      <VerdictBadge
                        consequence={
                          (row.cells as Readonly<Record<string, Consequence>>)[b] ?? null
                        }
                      />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <SourceLine src={LEGAL_CHART_SRC[org]} />
      {org === 'adcc' && (
        <>
          <h3 className="ru-subhead">{COPY.adccAlsoBanned}</h3>
          <ul className="ru-facts">
            {ADCC_EUROPE_ALSO.map((line) => (
              <li key={line.text}>
                {line.text}
                <SourceLine src={line.src} />
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}

function Penalties({ org }: { org: OrgId }) {
  const rules = ORG_RULES[org];
  return (
    <>
      {rules.ladder === null ? (
        <p className="ru-fact">{COPY.minusPoints}</p>
      ) : (
        <>
          <h3 className="ru-subhead">{COPY.ladder}</h3>
          <ol className="ru-steps">
            {rules.ladder.value.map((step, i) => (
              <li key={step}>
                <strong>{COPY.ladderStep(i + 1)}:</strong> {LADDER_STEP_NAME[step]}
              </li>
            ))}
          </ol>
          <SourceLine src={rules.ladder.src} />
        </>
      )}
      <h3 className="ru-subhead">{COPY.fouls}</h3>
      <ul className="ru-facts">
        {rules.fouls.map((foul) => (
          <li key={foul.foul}>
            <strong>{FOUL_NAME[foul.foul]}:</strong> {FOUL_COST_NAME[foul.cost]}
            {foul.countSeconds !== undefined && COPY.afterCount(foul.countSeconds)}
            <SourceLine src={foul.src} />
          </li>
        ))}
      </ul>
    </>
  );
}

function Match({ org }: { org: OrgId }) {
  const rules = ORG_RULES[org];
  return (
    <>
      {org === 'ibjjf' && (
        <table className="ru-table">
          <caption>{COPY.matchLengths}</caption>
          <thead>
            <tr>
              <th scope="col">
                <span className="k-visually-hidden">{COPY.belt}</span>
              </th>
              <th scope="col">{COPY.adult}</th>
              <th scope="col">{COPY.master1}</th>
              <th scope="col">{COPY.masters2plus}</th>
            </tr>
          </thead>
          <tbody>
            {BELTS.map((belt) => (
              <tr key={belt}>
                <th scope="row">{BELT_NAME[belt]}</th>
                <td className="k-num">{IBJJF_DURATIONS.adult[belt].value}</td>
                <td className="k-num">{IBJJF_DURATIONS.master1[belt].value}</td>
                <td className="k-num">{IBJJF_DURATIONS.masters2plus.value}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {org === 'ibjjf' && <SourceLine src={IBJJF_DURATIONS.masters2plus.src} />}
      {org === 'adcc' && (
        <ul className="ru-facts">
          <li>
            <strong>{COPY.adccClockBeginners}:</strong> {clockLine(ADCC_OPEN_CLOCK.beg.value)}
            <SourceLine src={ADCC_OPEN_CLOCK.beg.src} />
          </li>
          <li>
            <strong>{COPY.adccClockOthers}:</strong> {clockLine(ADCC_OPEN_CLOCK.ai.value)}
            <SourceLine src={ADCC_OPEN_CLOCK.ai.src} />
          </li>
          <li>
            {COPY.clockUnclear}
            <SourceLine src={ADCC_OPEN_CLOCK.beg.src} />
            <SourceLine src={ADCC_OPEN_CLOCK.ai.src} />
          </li>
          {ADCC_EUROPE_MATCH.map((line) => (
            <li key={line.text}>
              {line.text}
              <SourceLine src={line.src} />
            </li>
          ))}
        </ul>
      )}
      {org === 'grappling' && (
        <p className="ru-fact">
          {clockLine(GRAPPLING_CLOCK.value)}
          <SourceLine src={GRAPPLING_CLOCK.src} />
        </p>
      )}
      <h3 className="ru-subhead">{COPY.howATieIsDecided}</h3>
      <ol className="ru-steps">
        {rules.decision.value.map((step) => (
          <li key={step}>{DECISION_STEP_NAME[step]}</li>
        ))}
      </ol>
      <SourceLine src={rules.decision.src} />
      {org === 'adcc' && (
        <>
          <h3 className="ru-subhead">{COPY.adccPro}</h3>
          <ul className="ru-facts">
            {ADCC_PRO.map((line) => (
              <li key={line.text}>
                {line.text}
                <SourceLine src={line.src} />
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}

export function FederationPage({ org, data, year, onEditDivision }: FederationPageProps) {
  const id = useId();
  const sectionId = (s: SectionId): string => `${id}-${s}`;
  const jump = (s: SectionId): void => {
    document.getElementById(sectionId(s))?.scrollIntoView({ block: 'start' });
  };
  const { profile } = data;
  return (
    <>
      <p className="ru-meta">
        {ORG_RULESET[org]} · {COPY.checkedOn(fullDay(RULES_CHECKED))}
      </p>
      {org === 'adcc' && (
        <Callout role="note" className="ru-callout">
          <p>{COPY.adccRegion}</p>
          <SourceLine src={ADCC_REGION_SRC} />
          <SourceLine src={ADCC_AMERICAS_SRC} />
          <p>{ADCC_LEVELS.text}</p>
          <SourceLine src={ADCC_LEVELS.src} />
        </Callout>
      )}
      <nav className="ru-jump" aria-label={COPY.sections}>
        <div className="k-chips">
          {SECTIONS.map((s) => (
            <button key={s} type="button" className="ru-jump__btn" onClick={() => jump(s)}>
              {SECTION_NAME[s]}
            </button>
          ))}
        </div>
      </nav>
      <Section id={sectionId('you')} title={COPY.forYou}>
        {profile === null ? (
          <>
            <p className="ru-hint">{COPY.divisionAsk}</p>
            <Button variant="secondary" onClick={onEditDivision}>
              {COPY.divisionTitle}
            </Button>
          </>
        ) : (
          <ForYou org={org} profile={profile} year={year} />
        )}
      </Section>
      <Section id={sectionId('scoring')} title={COPY.scoring}>
        <Scoring org={org} />
      </Section>
      <Section id={sectionId('legal')} title={COPY.legal}>
        <Legal org={org} profile={profile} year={year} />
      </Section>
      <Section id={sectionId('penalties')} title={COPY.penalties}>
        <Penalties org={org} />
      </Section>
      <Section id={sectionId('match')} title={COPY.match}>
        <Match org={org} />
      </Section>
    </>
  );
}
