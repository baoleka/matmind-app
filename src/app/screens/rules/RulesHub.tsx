/**
 * Rules (SPEC §7 "Rules") — the hub `/rules`. First "Can I…?", with the
 * division it answers for: yours, or the belt picked there while none is set
 * (a sheet sets it). Then the drill, one tap from its first question; the
 * next competition a rulebook applies to, with the way to your plan for it;
 * the hard calls; the three rulebooks and the comparison. `/rules?q=` opens
 * it with "Can I…?" already asked: where the app's search sends a technique
 * the rules name.
 */
import { useEffect, useId, useRef, useState } from 'react';
import { DEFAULT_BELT } from '../../../shared/offmatEntry';
import { EXPLAINER_TOPICS } from '../../../shared/rules/curriculum';
import { appliesTo, entersMasters, itemBuckets } from '../../../shared/rules/division';
import { itemRev } from '../../../shared/rules/itemRevs';
import { buildRuleItems } from '../../../shared/rules/questions';
import {
  ORG_IDS,
  TECH_CLASSES,
  type Attire,
  type Belt,
  type RulesProfile,
  type TechClass,
} from '../../../shared/rules/types';
import { BELT_NAME, BELT_OPTIONS } from '../../ui/belts';
import { ArrowLeftRight, BookOpen, Icon, Info } from '../../ui/icons';
import { Button } from '../../ui/kit/Button';
import { Card } from '../../ui/kit/Card';
import { Chip } from '../../ui/kit/Chip';
import { Disclosure } from '../../ui/kit/Disclosure';
import { InlineSelect } from '../../ui/kit/InlineSelect';
import { ListRow } from '../../ui/kit/ListRow';
import { SearchField } from '../../ui/kit/SearchField';
import { SectionLabel } from '../../ui/kit/SectionLabel';
import { SegmentedControl } from '../../ui/kit/SegmentedControl';
import { TextLink } from '../../ui/kit/TextLink';
import { RULES_CHECKED } from './content/docs';
import {
  ATTIRE_NAME,
  CONSEQUENCE_LABEL,
  GRADED_CASE_NAME,
  ORG_NAME,
  ORG_RULESET,
  ORG_SHORT,
  TECH_NAME,
  TOPIC_NAME,
} from './content/labels';
import { VerdictBadge } from './RulesBits';
import { RULES_COPY as COPY } from './rulesCopy';
import {
  canI,
  DRILL_MAX,
  drillCounts,
  drillItems,
  searchTechniques,
  type NextComp,
} from './rulesModel';
import { rulesDrillPath } from '../../nav';
import { rulesNewPerSession } from './rulesPrefs';
import { rulesSummary } from '../../../shared/rules/progress';
import { fullDay } from '../../../shared/when';
import type { RulesData } from './useRulesData';

export interface RulesHubProps {
  data: RulesData;
  /** What "Can I…?" opens asked (`/rules?q=`); nothing by default. */
  asked?: string;
  year: number;
  next: NextComp | null;
  attire: Attire;
  onAttire: (attire: Attire) => void;
  /** Opens the division form; with no division yet, on the belt "Can I…?" was answered for. */
  onEditDivision: (picked?: Belt) => void;
  onNavigate: (to: string) => void;
}

/**
 * "Blue · Adult · born 1993". With no year of birth (a belt picked in Settings
 * alone) "Adult" is only what it takes you for, and masters has other rules: it
 * says so, beside the way to the sheet that asks for it.
 */
export function divisionLine(profile: RulesProfile, year: number): string {
  return [
    BELT_NAME[profile.belt],
    entersMasters(profile, year) ? COPY.mastersShort : COPY.adult,
    profile.born === null ? COPY.bornNotSet : COPY.bornIn(profile.born),
  ].join(' · ');
}

export function AttireSwitch({
  value,
  onChange,
}: {
  value: Attire;
  onChange: (a: Attire) => void;
}) {
  return (
    <SegmentedControl
      ariaLabel={COPY.attire}
      options={[
        { value: 'gi', label: ATTIRE_NAME.gi },
        { value: 'nogi', label: ATTIRE_NAME.nogi },
      ]}
      value={value}
      onChange={onChange}
    />
  );
}

/** What people ask about first, while nothing is typed. */
const ASKED_OFTEN: readonly TechClass[] = [
  'heel_hook',
  'knee_bar',
  'toe_hold',
  'slam',
  'wrist_lock',
  'knee_reaping',
];

/** One technique's verdicts: a federation a row, the cases that change it under its verdict. */
function Verdicts({
  tech,
  profile,
  attire,
  year,
}: {
  tech: TechClass;
  profile: RulesProfile;
  attire: Attire;
  year: number;
}) {
  return (
    <dl className="ru-verdicts">
      {canI(tech, profile, attire, year).map((v) => (
        <div key={v.org} className="ru-verdicts__item">
          <dt>{ORG_SHORT[v.org]}</dt>
          <dd>
            <VerdictBadge consequence={v.consequence} naLabel={COPY.nogiOnly} />
            {/* The cases that change it (the saddle past their far hip: a DQ). */}
            {v.graded.length > 0 && (
              <ul className="ru-graded">
                {v.graded.map((g) => (
                  <li key={`${g.case}.${g.consequence}`}>
                    {GRADED_CASE_NAME[g.case] ?? g.case} → {CONSEQUENCE_LABEL[g.consequence]}
                  </li>
                ))}
              </ul>
            )}
          </dd>
        </div>
      ))}
    </dl>
  );
}

function CanI({
  profile,
  attire,
  year,
  asked,
  onAttire,
  onEditDivision,
}: {
  /** null: no division set yet. The question is answered all the same, for the belt picked here. */
  profile: RulesProfile | null;
  attire: Attire;
  year: number;
  /** The question the page was opened with ('' for none). */
  asked: string;
  onAttire: (a: Attire) => void;
  onEditDivision: (picked?: Belt) => void;
}) {
  const id = useId();
  const [query, setQuery] = useState(asked);
  const [belt, setBelt] = useState<Belt>(DEFAULT_BELT);
  const asking = query.trim() !== '';
  const techs = asking ? searchTechniques(query) : [];
  const athlete: RulesProfile = profile ?? { belt, born: null, masters: false };
  /** A suggestion tapped is gone from the page: its answer has the focus, in view. */
  const answerRef = useRef<HTMLDivElement>(null);
  const [picks, setPicks] = useState(0);
  useEffect(() => {
    if (picks === 0) return;
    answerRef.current?.focus({ preventScroll: true });
    // As little as it takes: under the keyboard the answer was cut, or gone.
    answerRef.current?.scrollIntoView({ block: 'nearest' });
  }, [picks]);
  const ask = (tech: TechClass): void => {
    setQuery(TECH_NAME[tech]);
    setPicks((n) => n + 1);
  };
  return (
    <section className="ru-section" aria-labelledby={`${id}-title`}>
      <h2 className="ru-card__title" id={`${id}-title`}>
        {COPY.canI}
      </h2>
      <SearchField
        label={COPY.canIHint}
        placeholder={COPY.canIPlaceholder}
        value={query}
        onChange={setQuery}
      />
      <AttireSwitch value={attire} onChange={onAttire} />
      <div className="ru-division">
        {profile === null ? (
          <>
            <p className="ru-division__line">
              <InlineSelect
                label={COPY.belt}
                value={belt}
                onChange={setBelt}
                options={BELT_OPTIONS}
              />{' '}
              · {COPY.adult}
            </p>
            <TextLink onClick={() => onEditDivision(belt)}>{COPY.lineSetDivision}</TextLink>
          </>
        ) : (
          <>
            <p className="ru-division__line">{divisionLine(profile, year)}</p>
            <TextLink ariaLabel={COPY.editDivisionLong} onClick={() => onEditDivision()}>
              {COPY.editDivision}
            </TextLink>
          </>
        )}
      </div>
      {/* Always in the page, so "no technique" is announced when it appears (review s36). */}
      <p className="ru-hint" aria-live="polite">
        {asking && techs.length === 0 ? COPY.canIEmpty : ''}
      </p>
      <div ref={answerRef} tabIndex={-1} className="ru-answer">
        {techs.length > 0 && (
          <ul className="k-card ru-cani">
            {techs.map((tech) => (
              <li key={tech} className="ru-cani__row">
                <p className="ru-cani__name">{TECH_NAME[tech]}</p>
                <Verdicts tech={tech} profile={athlete} attire={attire} year={year} />
              </li>
            ))}
          </ul>
        )}
      </div>
      {techs.length === 0 && (
        <div className="ru-ask">
          <div className="ru-ask__often">
            {ASKED_OFTEN.map((tech) => (
              <Chip key={tech} onClick={() => ask(tech)}>
                {TECH_NAME[tech]}
              </Chip>
            ))}
          </div>
          <Disclosure label={COPY.canIAll(TECH_CLASSES.length)}>
            <div className="k-list k-list--wrap">
              {TECH_CLASSES.map((tech) => (
                <ListRow key={tech} primary={TECH_NAME[tech]} chevron onClick={() => ask(tech)} />
              ))}
            </div>
          </Disclosure>
        </div>
      )}
    </section>
  );
}

function DrillCard({
  data,
  year,
  onNavigate,
}: {
  data: RulesData;
  year: number;
  onNavigate: (to: string) => void;
}) {
  const newLimit = rulesNewPerSession.use();
  const counts = drillCounts(
    drillItems(data.profile, year, null),
    data.answers,
    new Date().toISOString(),
    newLimit,
  );
  const total = counts.due + counts.fresh;
  return (
    <Card as="section" className="ru-card">
      <h2 className="ru-card__title">{COPY.drill}</h2>
      <p className="ru-hint">{COPY.drillHint}</p>
      <p className="ru-division__line">{COPY.drillCounts(counts.due, counts.fresh)}</p>
      {counts.updated > 0 && <p className="ru-hint">{COPY.rulesUpdated(counts.updated)}</p>}
      {total > 0 && (
        <Button full onClick={() => onNavigate(rulesDrillPath())}>
          {COPY.drillStart(Math.min(total, DRILL_MAX))}
        </Button>
      )}
      <div>
        <TextLink to="/rules/drill">{COPY.drillChoose}</TextLink>
      </div>
    </Card>
  );
}

export function RulesHub({
  data,
  asked = '',
  year,
  next,
  attire,
  onAttire,
  onEditDivision,
  onNavigate,
}: RulesHubProps) {
  const id = useId();
  const { profile } = data;
  return (
    <>
      {/* Another question is another page: the field starts on it. */}
      <CanI
        key={asked}
        asked={asked}
        profile={profile}
        attire={attire}
        year={year}
        onAttire={onAttire}
        onEditDivision={onEditDivision}
      />

      <DrillCard data={data} year={year} onNavigate={onNavigate} />

      {next !== null && (
        <Card as="section" className="ru-card">
          <h2 className="ru-card__title">{COPY.nextComp}</h2>
          <p className="ru-division__line">
            {next.name ?? ORG_NAME[next.org]} · {COPY.compIn(next.days)} ·{' '}
            {ATTIRE_NAME[next.attire]}
          </p>
          <Button variant="secondary" full onClick={() => onNavigate(`/rules/${next.org}`)}>
            {COPY.compRules}
          </Button>
          <div className="ru-links">
            <TextLink to={rulesDrillPath(next.org)}>{COPY.drillThisRuleset}</TextLink>
            <TextLink to="/offmat/compete">{COPY.compPlan}</TextLink>
          </div>
        </Card>
      )}

      <section className="ru-section" aria-labelledby={`${id}-calls`}>
        <SectionLabel as="h2" id={`${id}-calls`}>
          {COPY.hardCalls}
        </SectionLabel>
        <div className="k-list k-list--wrap">
          {EXPLAINER_TOPICS.map((topic) => {
            const buckets = itemBuckets(profile, year);
            const items = buildRuleItems()
              .filter((item) => item.topic === topic && appliesTo(item, buckets))
              .map((item) => ({ id: item.id, rev: itemRev(item.id) }));
            const summary = rulesSummary(items, data.answers, new Date().toISOString());
            return (
              <ListRow
                key={topic}
                leading={<Icon icon={Info} size={24} />}
                primary={TOPIC_NAME[topic]}
                secondary={COPY.topicProgress(summary.started, items.length)}
                chevron
                onClick={() => onNavigate(`/rules/topic/${topic}`)}
              />
            );
          })}
        </div>
      </section>

      <section className="ru-section" aria-labelledby={`${id}-books`}>
        <SectionLabel as="h2" id={`${id}-books`}>
          {COPY.rulebooks}
        </SectionLabel>
        <div className="k-list k-list--wrap">
          {ORG_IDS.map((org) => (
            <ListRow
              key={org}
              leading={<Icon icon={BookOpen} size={24} />}
              primary={ORG_NAME[org]}
              secondary={ORG_RULESET[org]}
              chevron
              onClick={() => onNavigate(`/rules/${org}`)}
            />
          ))}
          <ListRow
            leading={<Icon icon={ArrowLeftRight} size={24} />}
            primary={COPY.compare}
            secondary={COPY.compareHint}
            chevron
            onClick={() => onNavigate('/rules/compare')}
          />
        </div>
        <p className="ru-hint">{COPY.checkedOn(fullDay(RULES_CHECKED))}</p>
      </section>
    </>
  );
}
