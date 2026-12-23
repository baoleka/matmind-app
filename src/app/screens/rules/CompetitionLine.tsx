/**
 * Rules (SPEC §7 "Rules") — the technique page's competition line: what the
 * technique's rule (`techClassOf`, from its name) costs the athlete in each
 * federation, in words and glyphs (never colour alone) — "In competition ·
 * Blue · Adult: IBJJF DQ · ADCC Legal · Grappling Ind. DQ" — gi and no-gi
 * apart only where they differ (a gi-only technique: gi alone, ADCC "No-gi
 * only"), then "The rules" (the hard call that explains it, else the hub).
 * No division yet: a line asking for it.
 *
 * Loaded lazily by TechniqueDetail, and only for a name that maps to a rule,
 * so opening a technique (the graph sheet's tap) never waits for the rules
 * model. Its own live query: the off-mat rows from this week on (the profile
 * and the competitions) — the division counts in the next competition's
 * year, as on the hub (review s3).
 */
import { useLiveQuery } from 'dexie-react-hooks';
import { useInRouterContext, useNavigate } from 'react-router';
import { localDayKey, weekKey } from '../../../shared/day';
import { foldOffmat } from '../../../shared/offmatWeek';
import { hasExplainer, TECH_TOPIC } from '../../../shared/rules/curriculum';
import { entersMasters, orgAttires } from '../../../shared/rules/division';
import { readRulesProfile } from '../../../shared/rules/profile';
import { ORG_IDS, type TechClass } from '../../../shared/rules/types';
import { loadOffmatRowsFrom } from '../../db/offmat';
import { BELT_NAME } from '../../ui/belts';
import { Button } from '../../ui/kit/Button';
import { ATTIRE_NAME, ORG_SHORT, TECH_NAME } from './content/labels';
import { RULES_COPY as COPY } from './rulesCopy';
import { canI, divisionYear, nextCompetition } from './rulesModel';
import { VerdictBadge } from './RulesBits';
import './competitionLine.css';

export interface CompetitionLineProps {
  tech: TechClass;
  /** A gi-only technique: the gi verdicts alone (ADCC has no gi division). */
  giOnly?: boolean;
}

/** The rows from this week on (the profile and the competitions), never throwing: a failed read shows the "set your division" line. */
const readRows = (monday: string) =>
  Promise.resolve()
    .then(() => loadOffmatRowsFrom(monday))
    .catch(() => []);

/** "The rules" — only inside a router (the technique page and the graph sheet are). */
function RulesLink({ to, label }: { to: string; label: string }) {
  const navigate = useNavigate();
  return (
    <Button variant="ghost" onClick={() => void navigate(to)}>
      {label}
    </Button>
  );
}

export default function CompetitionLine({ tech, giOnly = false }: CompetitionLineProps) {
  const inRouter = useInRouterContext();
  const todayKey = localDayKey(new Date());
  const monday = weekKey(todayKey);
  const rows = useLiveQuery(() => readRows(monday), [monday]);
  // The room TechniqueDetail held while the chunk loaded, kept until the profile is read.
  if (rows === undefined) return <div className="t-competition__placeholder" aria-hidden="true" />;
  const profile = readRulesProfile(rows);
  const topic = TECH_TOPIC[tech];
  const link = (to: string, label: string) =>
    inRouter ? <RulesLink to={to} label={label} /> : null;

  if (profile === null) {
    return (
      <section className="ru-line" aria-label={COPY.lineTitle}>
        <p className="ru-line__ask">{COPY.lineAsk}</p>
        {link('/rules', COPY.lineSetDivision)}
      </section>
    );
  }

  const year = divisionYear(nextCompetition(foldOffmat(rows), todayKey), todayKey);
  const division = `${BELT_NAME[profile.belt]} · ${
    entersMasters(profile, year) ? COPY.mastersShort : COPY.adult
  }`;
  const gi = canI(tech, profile, 'gi', year);
  const nogi = canI(tech, profile, 'nogi', year);
  return (
    <section className="ru-line" aria-label={`${COPY.lineTitle}: ${TECH_NAME[tech]}`}>
      <p className="ru-line__head">
        {COPY.lineTitle} · {division}
      </p>
      <ul className="ru-line__list">
        {ORG_IDS.map((org, i) => {
          const inGi = gi[i]?.consequence ?? null;
          const inNogi = nogi[i]?.consequence ?? null;
          const both = orgAttires(org).length === 2;
          return (
            <li key={org} className="ru-line__item">
              <span className="ru-line__org">{ORG_SHORT[org]}</span>
              {giOnly ? (
                <VerdictBadge consequence={inGi} naLabel={COPY.nogiOnly} />
              ) : !both || inGi === inNogi ? (
                <VerdictBadge consequence={both ? inGi : inNogi} />
              ) : (
                <>
                  <VerdictBadge consequence={inGi} />
                  <span className="ru-line__attire">{ATTIRE_NAME.gi}</span>
                  <VerdictBadge consequence={inNogi} />
                  <span className="ru-line__attire">{ATTIRE_NAME.nogi}</span>
                </>
              )}
            </li>
          );
        })}
      </ul>
      {link(hasExplainer(topic) ? `/rules/topic/${topic}` : '/rules', COPY.lineRules)}
    </section>
  );
}
