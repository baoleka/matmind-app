/**
 * Rules (SPEC §7 "Rules"; owner request 2026-10-26: review and learn the
 * IBJJF, ADCC and Grappling Industries rulesets) — the screen host for
 * `/rules` (the hub), `/rules/:view` (`ibjjf`, `adcc`, `grappling`,
 * `compare`, `drill`) and `/rules/topic/:topicId` (the hard calls explained).
 * One keyed page that stays mounted across its views (the shell restores
 * scroll on Back, as /library ↔ /library/:positionId) — so it holds what must
 * outlive a view: the drill session under way (review s36). Each hard call's
 * page is keyed by its topic, so "Next hard call" starts its own "Check
 * yourself". One <main> and one h1 in every state; ONE live query
 * (useRulesData). Back: to the hub from a rulebook, out of Rules from the hub
 * (useSmartBack).
 */
import { useState } from 'react';
import { Navigate, useLocation, useNavigate, useParams, useSearchParams } from 'react-router';
import { localDayKey } from '../../../shared/day';
import { EXPLAINER_TOPICS, type ExplainerTopic } from '../../../shared/rules/curriculum';
import { isOrgId, type Attire, type Belt, type OrgId } from '../../../shared/rules/types';
import { CAN_I_PARAM, DRILL_START_PARAM } from '../../nav';
import { useSmartBack } from '../../ui/hooks/useSmartBack';
import { Screen } from '../../ui/kit/Screen';
import { SessionBar } from '../../ui/kit/SessionBar';
import { Sheet } from '../../ui/kit/Sheet';
import { Spinner } from '../../ui/kit/Spinner';
import { useWallClock } from '../../ui/useWallClock';
import { ORG_NAME, TOPIC_NAME } from './content/labels';
import { ComparePage } from './ComparePage';
import { DivisionForm } from './DivisionForm';
import { DrillPage, drillRunning, sessionHere, type DrillSession } from './DrillPage';
import { dropDrillStart } from './drillStartUrl';
import { FederationPage } from './FederationPage';
import { RulesHub } from './RulesHub';
import { TopicPage } from './TopicPage';
import { RULES_COPY as COPY } from './rulesCopy';
import { divisionYear, nextCompetition } from './rulesModel';
import { attireToStore, rulesAttire } from './rulesPrefs';
import { useRulesData } from './useRulesData';
import './rules.css';

export type RulesView = 'hub' | 'compare' | 'drill' | OrgId | { topic: ExplainerTopic };

/** The view `/rules/:view` or `/rules/topic/:topicId` names (null: none we know). */
export function viewOf(param: string | undefined, topicId?: string): RulesView | null {
  if (topicId !== undefined) {
    return (EXPLAINER_TOPICS as readonly string[]).includes(topicId)
      ? { topic: topicId as ExplainerTopic }
      : null;
  }
  if (param === undefined) return 'hub';
  if (param === 'compare' || param === 'drill' || isOrgId(param)) return param;
  return null;
}

export default function RulesScreen() {
  const params = useParams();
  const view = viewOf(params.view, params.topicId);
  const navigate = useNavigate();
  const location = useLocation();
  const onBack = useSmartBack(view === 'hub' ? '/' : '/rules');
  const now = useWallClock();
  const data = useRulesData();
  const storedAttire = rulesAttire.use();
  const [divisionOpen, setDivisionOpen] = useState(false);
  /** The belt "Can I…?" was answered for, with no division yet: the form starts on it. */
  const [pickedBelt, setPickedBelt] = useState<Belt | null>(null);
  const editDivision = (picked?: Belt): void => {
    setPickedBelt(picked ?? null);
    setDivisionOpen(true);
  };
  const [session, setSession] = useState<DrillSession | null>(null);
  const [searchParams, setSearchParams] = useSearchParams();
  /**
   * The history entry whose `?start=1` was followed: the summary's way back stops on the
   * choices. The param also leaves that entry's address (dropDrillStart), which is what a
   * remount on it reads; the router's location keeps it until the next navigation.
   */
  const [startedKey, setStartedKey] = useState<string | null>(null);
  const focusParam = searchParams.get('focus');
  const focus: OrgId | null = focusParam !== null && isOrgId(focusParam) ? focusParam : null;
  // The drill's focus lives in the address (replaced, never stacked).
  const setFocus = (org: OrgId | null): void => {
    setSearchParams(org === null ? {} : { focus: org }, { replace: true });
  };

  if (view === null) return <Navigate to="/rules" replace />;

  const todayKey = localDayKey(now);
  const next = data === undefined ? null : nextCompetition(data.offmat, todayKey);
  // Divisions count in the next competition's year (one rule with Today and the technique line).
  const year = divisionYear(next, todayKey);
  const follows: Attire = next?.attire ?? 'gi';
  const attire: Attire = storedAttire ?? follows;
  // Picking the attire the screen follows anyway goes back to following it.
  const chooseAttire = (picked: Attire): void => rulesAttire.set(attireToStore(picked, follows));
  const title =
    typeof view === 'object'
      ? TOPIC_NAME[view.topic]
      : view === 'hub'
        ? COPY.title
        : view === 'compare'
          ? COPY.compareTitle
          : view === 'drill'
            ? COPY.drillTitle
            : ORG_NAME[view];

  const drill = view === 'drill' ? sessionHere(session, location.key) : null;
  const running = drillRunning(drill);

  return (
    <Screen
      title={running ? undefined : title}
      pageTitle={title}
      subtitle={view === 'hub' ? COPY.subtitle : undefined}
      back={running ? undefined : { onBack }}
      variant={running ? 'session' : 'default'}
      bodyClassName="ru-screen"
    >
      {running && (
        <SessionBar
          title={title}
          onClose={onBack}
          closeLabel={COPY.drillClose}
          done={drill.index}
          total={drill.items.length}
          label={COPY.drillLine}
        />
      )}
      {data === undefined ? (
        <div className="ru-loading">
          <Spinner label={COPY.loading} />
        </div>
      ) : view === 'hub' ? (
        <RulesHub
          data={data}
          asked={searchParams.get(CAN_I_PARAM) ?? ''}
          year={year}
          next={next}
          attire={attire}
          onAttire={chooseAttire}
          onEditDivision={editDivision}
          onNavigate={(to) => void navigate(to)}
        />
      ) : typeof view === 'object' ? (
        <TopicPage
          key={view.topic}
          topic={view.topic}
          data={data}
          year={year}
          attire={attire}
          onAttire={chooseAttire}
          onNavigate={(to) => void navigate(to)}
        />
      ) : view === 'drill' ? (
        <DrillPage
          data={data}
          year={year}
          focus={focus}
          onFocus={setFocus}
          session={session}
          onSession={setSession}
          entryKey={location.key}
          autoStart={searchParams.get(DRILL_START_PARAM) === '1' && startedKey !== location.key}
          onAutoStarted={() => {
            setStartedKey(location.key);
            dropDrillStart(window, location.key);
          }}
          onNavigate={(to) => void navigate(to)}
        />
      ) : view === 'compare' ? (
        <ComparePage data={data} year={year} attire={attire} onAttire={chooseAttire} />
      ) : (
        <FederationPage
          org={view}
          data={data}
          year={year}
          attire={attire}
          onEditDivision={() => editDivision()}
        />
      )}
      <Sheet
        open={divisionOpen}
        onClose={() => setDivisionOpen(false)}
        title={COPY.divisionTitle}
        initialSnap="full"
        historyKey="rules-division"
      >
        {divisionOpen && data !== undefined && (
          <DivisionForm
            profile={data.profile}
            picked={pickedBelt}
            year={year}
            onSaved={() => setDivisionOpen(false)}
          />
        )}
      </Sheet>
    </Screen>
  );
}
