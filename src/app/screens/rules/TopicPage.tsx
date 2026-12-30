/**
 * Rules (SPEC §7 "Rules") — one hard call explained, `/rules/topic/<id>`.
 * Built for learning: the sentence to remember first, why the rule exists,
 * the rule step by step per federation (the official wording quoted under
 * it), the leg tangles read against the test (reaping), what applies to
 * your division (computed from the charts), the common mistakes, what it
 * means for your game, then "Check yourself": the topic's questions for
 * your division, one at a time, recorded like the drill's (retrieval right
 * after reading, then spaced by the drill).
 */
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { DEFAULT_BELT } from '../../../shared/offmatEntry';
import { appliesTo, bucketFor, itemBuckets } from '../../../shared/rules/division';
import { ENTANGLEMENT_ROWS } from '../../../shared/rules/entanglements';
import { EXPLAINER_TOPICS, type ExplainerTopic } from '../../../shared/rules/curriculum';
import { itemRev } from '../../../shared/rules/itemRevs';
import { gradedConsequence } from '../../../shared/rules/legality';
import { buildRuleItems, type RuleItem } from '../../../shared/rules/questions';
import type { Attire, OrgId, RulesProfile } from '../../../shared/rules/types';
import { recordRuleAnswer } from '../../db/rules';
import { Badge } from '../../ui/kit/Badge';
import { Button } from '../../ui/kit/Button';
import { Card } from '../../ui/kit/Card';
import { SectionLabel } from '../../ui/kit/SectionLabel';
import { toast } from '../../ui/kit/Toast';
import { ENTANGLEMENT_TEXT, EXPLAINERS } from './content/explainers';
import {
  ATTIRE_NAME,
  CONSEQUENCE_LABEL,
  ENTANGLEMENT_NAME,
  GRADED_CASE_NAME,
  ORG_NAME,
  ORG_SHORT,
  TECH_NAME,
  TOPIC_NAME,
} from './content/labels';
import { QuestionCard } from './QuestionCard';
import { AttireSwitch } from './RulesHub';
import { SourceLine, VerdictBadge } from './RulesBits';
import { RULES_COPY as COPY } from './rulesCopy';
import { canI } from './rulesModel';
import type { RulesData } from './useRulesData';

/** Check yourself asks at most this many of the topic's questions. */
const CHECK_MAX = 6;
/** The kinds that make the best quick checks, best first. */
const CHECK_KINDS: readonly RuleItem['kind'][] = [
  'graded',
  'scenario',
  'contrast',
  'legal',
  'points',
  'foul',
];

/** The topic's questions for this athlete, best kinds first, at most CHECK_MAX. */
export function checkItems(
  topic: ExplainerTopic,
  profile: RulesProfile | null,
  year: number,
): RuleItem[] {
  const buckets = itemBuckets(profile, year);
  const rank = (item: RuleItem): number => {
    const i = CHECK_KINDS.indexOf(item.kind);
    return i === -1 ? CHECK_KINDS.length : i;
  };
  return buildRuleItems()
    .filter((item) => item.topic === topic && item.kind !== 'explain' && appliesTo(item, buckets))
    .map((item, i) => ({ item, i }))
    .sort((a, b) => rank(a.item) - rank(b.item) || a.i - b.i)
    .slice(0, CHECK_MAX)
    .map(({ item }) => item);
}

/** Whose rule it is, then its title — once: most titles open with the federation's name. */
export function ruleTitle(org: OrgId | null, title: string): string {
  return org === null || title.startsWith(ORG_NAME[org]) ? title : `${ORG_NAME[org]} — ${title}`;
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  const id = useId();
  return (
    <section className="ru-section" aria-labelledby={id}>
      <SectionLabel as="h2" id={id}>
        {title}
      </SectionLabel>
      {children}
    </section>
  );
}

function Entanglements({
  profile,
  year,
  attire,
}: {
  profile: RulesProfile | null;
  year: number;
  attire: Attire;
}) {
  // The IBJJF bucket that decides what a tangle's case costs — in the attire
  // picked (adult brown/black: legal in no-gi), and said (review s36). With no
  // division yet, an adult of the default belt, as in "Can I…?".
  const athlete = profile ?? { belt: DEFAULT_BELT, born: null, masters: false };
  const bucket = bucketFor('ibjjf', athlete, attire, year);
  const ibjjf = COPY.ibjjfIn(ATTIRE_NAME[attire].toLowerCase());
  return (
    <ul className="ru-verdict-list">
      {ENTANGLEMENT_ROWS.map((row) => {
        const becomes =
          row.becomes === undefined
            ? null
            : gradedConsequence('ibjjf', 'knee_reaping', bucket, row.becomes);
        return (
          <li key={row.position} className="ru-verdict-row">
            <div className="ru-verdict-row__head">
              <span className="ru-verdict-row__name">{ENTANGLEMENT_NAME[row.position]}</span>
              <Badge
                variant={
                  row.reading === 'yes' ? 'warning' : row.reading === 'no' ? 'positive' : 'neutral'
                }
                className="ru-verdict"
              >
                {row.reading === 'yes'
                  ? COPY.isReap
                  : row.reading === 'no'
                    ? COPY.notReap
                    : COPY.unclear}
              </Badge>
            </div>
            <p className="ru-hint">
              {row.status === 'secondary' && <strong>{COPY.commonlyRead}. </strong>}
              {ENTANGLEMENT_TEXT[row.position]}
            </p>
            {row.becomes !== undefined && becomes !== null && (
              <p className="ru-hint">
                {row.reading === 'yes'
                  ? (GRADED_CASE_NAME[row.becomes] ?? row.becomes)
                  : COPY.becomesReap(GRADED_CASE_NAME[row.becomes] ?? row.becomes)}{' '}
                — {ibjjf}: {CONSEQUENCE_LABEL[becomes]}
              </p>
            )}
            <SourceLine src={row.src} />
          </li>
        );
      })}
    </ul>
  );
}

function WhoItAppliesTo({
  topic,
  profile,
  year,
  attire,
  onAttire,
}: {
  topic: ExplainerTopic;
  profile: RulesProfile;
  year: number;
  attire: Attire;
  onAttire: (a: Attire) => void;
}) {
  const techs = EXPLAINERS[topic].techs ?? [];
  return (
    <>
      <AttireSwitch value={attire} onChange={onAttire} />
      <ul className="k-card ru-cani">
        {techs.map((tech) => (
          <li key={tech} className="ru-cani__row">
            <p className="ru-cani__name">{TECH_NAME[tech]}</p>
            <dl className="ru-verdicts">
              {canI(tech, profile, attire, year).map((v) => (
                <div key={v.org} className="ru-verdicts__item">
                  <dt>{ORG_SHORT[v.org]}</dt>
                  <dd>
                    <VerdictBadge consequence={v.consequence} naLabel={COPY.nogiOnly} />
                  </dd>
                </div>
              ))}
            </dl>
          </li>
        ))}
      </ul>
      <p className="ru-hint">
        {ATTIRE_NAME[attire]} · {COPY.whoItAppliesTo}
      </p>
    </>
  );
}

/** The score, in the last question's place and with the focus it had (as the drill's summary). */
function CheckDone({ right, of }: { right: number; of: number }) {
  const ref = useRef<HTMLParagraphElement>(null);
  useEffect(() => ref.current?.focus(), []);
  return (
    <Card className="ru-card">
      <p className="ru-fact" ref={ref} tabIndex={-1}>
        {COPY.checkDone(right, of)}
      </p>
    </Card>
  );
}

/**
 * The topic's own questions, one at a time. No "Learn more": every one of
 * them is taught on this very page (review s36). Keyed by its topic (the
 * page is), so "Next hard call" starts the next topic's from its first.
 */
function CheckYourself({ items }: { items: readonly RuleItem[] }) {
  const [index, setIndex] = useState(0);
  const [right, setRight] = useState(0);
  const item = items[index];
  if (items.length === 0) return null;
  if (item === undefined) return <CheckDone right={right} of={items.length} />;
  return (
    <>
      <p className="ru-hint" aria-live="polite">
        {COPY.questionOf(index + 1, items.length)}
      </p>
      <QuestionCard
        key={item.id}
        item={item}
        headingLevel={3}
        autoFocus={index > 0}
        onAnswered={(a) => {
          if (a.right === true) setRight((n) => n + 1);
          recordRuleAnswer({
            itemId: item.id,
            rev: itemRev(item.id),
            quality: a.quality,
            answer: a.answer,
          }).catch(() => toast(COPY.answerFailed, { kind: 'error' }));
        }}
        onNext={() => setIndex((i) => i + 1)}
      />
    </>
  );
}

export interface TopicPageProps {
  topic: ExplainerTopic;
  data: RulesData;
  year: number;
  attire: Attire;
  onAttire: (a: Attire) => void;
  onNavigate: (to: string) => void;
}

export function TopicPage({ topic, data, year, attire, onAttire, onNavigate }: TopicPageProps) {
  const ex = EXPLAINERS[topic];
  const { profile } = data;
  const items = useMemo(() => checkItems(topic, profile, year), [topic, profile, year]);
  const next = EXPLAINER_TOPICS[EXPLAINER_TOPICS.indexOf(topic) + 1];
  return (
    <>
      <Card className="ru-card ru-lead">
        <p className="ru-eyebrow">{COPY.oneSentence}</p>
        <p className="ru-lead__text">{ex.oneLine}</p>
      </Card>
      <Section title={COPY.why}>
        <p className="ru-fact">{ex.why}</p>
      </Section>
      <Section title={COPY.theRule}>
        {ex.rules.map((rule) => (
          <Card key={`${rule.org ?? 'all'}.${rule.title}`} className="ru-card">
            <h3 className="ru-card__title">{ruleTitle(rule.org, rule.title)}</h3>
            <ol className="ru-steps">
              {rule.steps.map((step) => (
                <li key={step}>{step}</li>
              ))}
            </ol>
            {rule.quote !== undefined && (
              <figure className="ru-quote">
                <figcaption className="ru-eyebrow">{COPY.quoteLabel}</figcaption>
                <blockquote>
                  <p>{rule.quote.text}</p>
                </blockquote>
              </figure>
            )}
            <SourceLine src={rule.src} />
          </Card>
        ))}
      </Section>
      {topic === 'reaping' && (
        <Section title={COPY.positions}>
          <Entanglements profile={profile} year={year} attire={attire} />
        </Section>
      )}
      {ex.techs !== undefined && profile !== null && (
        <Section title={COPY.whoItAppliesTo}>
          <WhoItAppliesTo
            topic={topic}
            profile={profile}
            year={year}
            attire={attire}
            onAttire={onAttire}
          />
        </Section>
      )}
      <Section title={COPY.mistakes}>
        <ul className="ru-facts">
          {ex.mistakes.map((m) => (
            <li key={m}>{m}</li>
          ))}
        </ul>
      </Section>
      <Section title={COPY.forYourGame}>
        <ul className="ru-facts">
          {ex.forYourGame.map((m) => (
            <li key={m}>{m}</li>
          ))}
        </ul>
      </Section>
      {items.length > 0 && (
        <Section title={COPY.checkYourself}>
          <CheckYourself items={items} />
        </Section>
      )}
      {next !== undefined && (
        <Button variant="secondary" full onClick={() => onNavigate(`/rules/topic/${next}`)}>
          {COPY.nextTopic}: {TOPIC_NAME[next]}
        </Button>
      )}
    </>
  );
}
