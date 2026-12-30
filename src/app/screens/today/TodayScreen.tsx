/**
 * Today (SPEC §7): what to do now, then the rest of the day.
 *
 * - The week's sign (`WeekCard`): the theme's positions, its cards as one
 *   line, the weeks on track and the one filled button ("Review N cards"). With
 *   no theme ever chosen it asks for the first (owner decision 2026-10-08: the
 *   theme is the only review).
 * - The drill (`DrillCard`): pickSuggestion's technique, the moment that calls
 *   for it and its cue; "See on the map" opens the graph's Tonight list AND
 *   focuses that technique (drillHrefs().tonightHref carries both).
 * - Off the mat, then the ways to what waits elsewhere (a competition's rules,
 *   rule questions due, the Inbox), each its own small live query.
 * - "What's fading": the positions whose REVIEWED techniques decayed most
 *   (retrievability), a 5-minute rescue each inside the theme.
 * - "Yesterday's captures": mornings only, when there are any.
 *
 * One column in that order; two from 1024 px, the week and its drill first.
 *
 * The container owns the IO (one live query + the wall clock + the weekly
 * target); `TodayView` is the presentational seam the markup tests render.
 * Every time-derived value comes from ONE `now` (useWallClock), so the
 * screen and the tab bar's Review badge re-evaluate at local midnight.
 * The header (`TodayFrame`) is ONE element across loading, the empty
 * gameplan and the data (B17): an answer swaps the body under it, so the
 * page crossfade never sees a frame replaced 20–120 ms in.
 * Styles live in today.css (td-*; zero inline styles).
 */
import { useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router';
import { useLiveQuery } from 'dexie-react-hooks';
import { longDate } from '../../../shared/when';
import { getDb } from '../../db/dexie';
import { setWeeklyTheme } from '../../db/repo';
import { BookOpen, Settings } from '../../ui/icons';
import { Button } from '../../ui/kit/Button';
import { EmptyState } from '../../ui/kit/EmptyState';
import { IconButton } from '../../ui/kit/IconButton';
import { LinkCards } from '../../ui/kit/LinkCard';
import { Screen } from '../../ui/kit/Screen';
import { Spinner } from '../../ui/kit/Spinner';
import { toast } from '../../ui/kit/Toast';
import { useWallClock } from '../../ui/useWallClock';
import { InboxTodayCard } from '../inbox/InboxTodayCard';
import { OffmatTodayCard } from '../offmat/OffmatTodayCard';
import { RulesTodayCard } from '../rules/RulesTodayCard';
import { weeklyTarget } from '../settings/settingsStore';
import { LazyWeeklyThemePicker } from '../weekly/LazyWeeklyThemePicker';
import { DrillCard } from './DrillCard';
import { FadingCard } from './FadingCard';
import { SyncPill } from './SyncPill';
import { WeekCard } from './WeekCard';
import { YesterdayCard } from './YesterdayCard';
import {
  activityWindowStart,
  buildTodayModel,
  isTrainingDay,
  TODAY_COPY,
  type TodayInputs,
  type TodayModel,
} from './todayLogic';
import './today.css';

/** Captures older than this cannot be yesterday's; yesterdaysCaptures makes the local-day cut. */
const INBOX_WINDOW_MS = 2 * 24 * 60 * 60 * 1000;

/**
 * One live query for the whole screen. The logs are read from
 * activityWindowStart (the Monday 52 weeks before this week's), exactly the
 * weeks weeksOnTrack evaluates — the Review summary's useWeekProgress reads
 * the same window, so both week lines agree. The windows are computed when
 * the query runs; if the tab outlives a day without a write they only start
 * EARLIER than needed (a superset), and every derived value still cuts by
 * the wall-clock `now`.
 */
async function loadTodayInputs(): Promise<TodayInputs> {
  const db = getDb();
  const now = new Date();
  const logsSince = activityWindowStart(now).toISOString();
  const inboxSince = new Date(now.getTime() - INBOX_WINDOW_MS).toISOString();
  const [positions, techniques, srsStates, reviews, rehearsals, inbox, weeklyThemes] =
    await Promise.all([
      db.positions.toArray(),
      db.techniques.toArray(),
      db.srs_state.toArray(),
      db.review_log.where('reviewed_at').aboveOrEqual(logsSince).toArray(),
      db.rehearsal_log.where('completed_at').aboveOrEqual(logsSince).toArray(),
      db.inbox_items.where('created_at').aboveOrEqual(inboxSince).toArray(),
      // The weekly theme (§7): every row — this week's, or the one carried on.
      // The 52-week reviews above already hold this week's "asked" rows.
      db.weekly_themes.toArray(),
    ]);
  return { positions, techniques, srsStates, reviews, rehearsals, inbox, weeklyThemes };
}

/**
 * Where focus lands after a pick removed the button that opened the picker —
 * the first pick swaps the sign's prompt for the theme: the sign's action
 * ("Review N cards", or "Review ahead"). Scoped to the routed page, so a
 * button of the hidden graph never wins.
 */
function todayFocusTarget(): HTMLElement | null {
  return document.querySelector<HTMLElement>('.k-page .td-week > .k-btn');
}

// ─── Frame (header shared by every state) ────────────────────────────────────

interface TodayFrameProps {
  now: Date;
  /** The page's title, in every state, so it never changes as data lands. */
  training: boolean;
  onNavigate: (to: string) => void;
  children: ReactNode;
}

function TodayFrame({ now, training, onNavigate, children }: TodayFrameProps) {
  return (
    <Screen
      variant="columns"
      eyebrow={longDate(now)}
      title={training ? TODAY_COPY.trainingDay : TODAY_COPY.restDay}
      pageTitle={TODAY_COPY.page}
      subtitle={<SyncPill onNavigate={onNavigate} />}
      headerRight={
        <IconButton icon={Settings} label="Settings" onClick={() => onNavigate('/settings')} />
      }
    >
      {children}
    </Screen>
  );
}

// ─── View ────────────────────────────────────────────────────────────────────

/** The cards whose data is their own, in the order of the day. */
export interface TodaySlots {
  /** The Off the mat card (SPEC §7), after the drill. */
  offmat?: ReactNode;
  /** The ways to the Rules (SPEC §7): only when something is due or a competition is near. */
  rules?: ReactNode;
  /** The way to the Inbox (SPEC §7): only when a note waits. */
  inbox?: ReactNode;
}

export interface TodayViewProps extends TodaySlots {
  model: TodayModel;
  /** The wall clock the model was built with (the date line). */
  now: Date;
  training: boolean;
  onNavigate: (to: string) => void;
  /** Opens the weekly theme picker (the first pick, and Change). */
  onPickTheme?: () => void;
  /** Keeps the carried theme for this week (writes this week's row). */
  onKeepTheme?: () => void;
}

const noop = (): void => undefined;

/**
 * Today with data: the frame and the body, as the screen renders them (the
 * container handles loading and the empty gameplan, in the same frame).
 */
export function TodayView({ now, training, onNavigate, ...body }: TodayViewProps) {
  return (
    <TodayFrame now={now} training={training} onNavigate={onNavigate}>
      <TodayBody training={training} onNavigate={onNavigate} {...body} />
    </TodayFrame>
  );
}

/** Off the mat, then what waits elsewhere. */
function ElsewhereCards({ offmat, rules, inbox }: TodaySlots) {
  return (
    <>
      {offmat}
      <LinkCards label={TODAY_COPY.waiting}>
        {rules}
        {inbox}
      </LinkCards>
    </>
  );
}

/**
 * The data state's body. One filled button (SPEC §8): the sign's "Review N
 * cards" — or, with no theme yet, "Pick a theme" — is the body's only one; an
 * empty queue turns it secondary.
 */
function TodayBody({
  model,
  training,
  onNavigate,
  onPickTheme = noop,
  onKeepTheme = noop,
  ...slots
}: Omit<TodayViewProps, 'now'>) {
  return (
    <div className="td-cols">
      <div className="td-col">
        <WeekCard
          model={model}
          onNavigate={onNavigate}
          onPickTheme={onPickTheme}
          onKeepTheme={onKeepTheme}
        />
        {model.drill !== null && (
          <DrillCard
            title={training ? TODAY_COPY.drillTraining : TODAY_COPY.drillRest}
            drill={model.drill}
            // Tonight-origin: opens the Tonight list AND keeps the technique in the hash.
            mapHref={model.drill.hrefs.tonightHref}
            onNavigate={onNavigate}
          />
        )}
      </div>
      <div className="td-col">
        <ElsewhereCards {...slots} />
        {model.fading.evaluated > 0 && <FadingCard areas={model.fading.areas} />}
        {model.yesterday !== null && (
          <YesterdayCard yesterday={model.yesterday} onNavigate={onNavigate} />
        )}
      </div>
    </div>
  );
}

// ─── Container ───────────────────────────────────────────────────────────────

/** No technique yet: how to start one (the frame stays the screen's). */
function EmptyGameplan({ onNavigate, ...slots }: TodaySlots & Pick<TodayViewProps, 'onNavigate'>) {
  return (
    <>
      <EmptyState
        icon={BookOpen}
        title={TODAY_COPY.emptyTitle}
        body={TODAY_COPY.emptyBody}
        action={<Button onClick={() => onNavigate('/capture')}>{TODAY_COPY.emptyAction}</Button>}
      />
      <div className="td-col">
        <ElsewhereCards {...slots} />
      </div>
    </>
  );
}

export default function TodayScreen() {
  const navigate = useNavigate();
  const inputs = useLiveQuery(loadTodayInputs, []);
  const now = useWallClock();
  const target = weeklyTarget.use();
  const [pickerOpen, setPickerOpen] = useState(false);
  const onNavigate = (to: string): void => {
    void navigate(to);
  };
  const training = isTrainingDay(now);

  // Each its own live query, so this screen keeps its one.
  const slots: TodaySlots = {
    offmat: <OffmatTodayCard now={now} onNavigate={onNavigate} />,
    rules: <RulesTodayCard now={now} />,
    inbox: <InboxTodayCard />,
  };
  let body: ReactNode;
  if (inputs === undefined) {
    body = <Spinner />;
  } else {
    const model = buildTodayModel(inputs, now, target);
    // Keep (a new week, no pick yet): this week's row with the carried theme's
    // live positions — the same ids, so a running Review session is kept —
    // stamped weak, so the other device's real pick of the week wins.
    const keepTheme = (): void => {
      if (model.theme === null) return;
      setWeeklyTheme(model.theme.positionIds, new Date(), { keep: true }).catch(() => {
        toast(TODAY_COPY.keepFailed, { kind: 'error' });
      });
    };
    body =
      model.totalTechniques === 0 ? (
        <EmptyGameplan onNavigate={onNavigate} {...slots} />
      ) : (
        <TodayBody
          model={model}
          training={training}
          onNavigate={onNavigate}
          onPickTheme={() => setPickerOpen(true)}
          onKeepTheme={keepTheme}
          {...slots}
        />
      );
  }

  // ONE frame whatever the state (B17): the answer swaps the body only.
  return (
    <>
      <TodayFrame now={now} training={training} onNavigate={onNavigate}>
        {body}
      </TodayFrame>
      <LazyWeeklyThemePicker
        open={pickerOpen}
        onClose={() => setPickerOpen(false)}
        returnFocus={todayFocusTarget}
      />
    </>
  );
}
