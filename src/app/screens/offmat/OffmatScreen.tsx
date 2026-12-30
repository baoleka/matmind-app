/**
 * Off the mat (SPEC §7 "Off the mat"; owner request 2026-10-26): the
 * "Semainier JJB" off-mat planner, native — the week's bodyweight
 * conditioning (two 4×4 runs, a HIIT 20/10, two strength circuits) placed
 * around the club sessions, logged per input and synced (offmat_entries),
 * and its guided timers.
 *
 * One stable frame in every state (one <main>, one h1 — the crossfade keeps
 * its captured host), the week from the shared wall clock (a midnight
 * rollover moves "this week" with no effect of its own), every view computed
 * from ONE live query of this device's rows. The views share the screen
 * (`/offmat`, `/offmat/timer`: no crossfade between them, state kept); the
 * view switch REPLACES the entry, so Back leaves the screen in one press,
 * while the session card's "Start timer" and "Log to my week" also replace.
 * A session on the timer has the screen to itself (SPEC §8 "A session"): its
 * bar's cross goes back to the week, where the mini bar keeps it in sight.
 */
import { useEffect, useLayoutEffect, useState } from 'react';
import { Navigate, useNavigate, useParams, useSearchParams } from 'react-router';
import { localDayKey, weekKey } from '../../../shared/day';
import {
  lastForce,
  weekContext,
  type ExerciseCode,
  type OffmatData,
  type PlannedSession,
} from '../../../shared/offmatWeek';
import { OFF_SESSION_IDS, type OffSessionId } from '../../../shared/offmatEntry';
import { flushOffmatDrafts } from '../../db/offmat';
import { Icon, Settings } from '../../ui/icons';
import { useSmartBack } from '../../ui/hooks/useSmartBack';
import { Screen } from '../../ui/kit/Screen';
import { SegmentedControl } from '../../ui/kit/SegmentedControl';
import { SessionBar } from '../../ui/kit/SessionBar';
import { Spinner } from '../../ui/kit/Spinner';
import { toast } from '../../ui/kit/Toast';
import { useWallClock } from '../../ui/useWallClock';
import { LazySettingsSheet } from './LazySettingsSheet';
import { LazyWhySheet } from './LazyWhySheet';
import { CompeteView } from './CompeteView';
import { ProgressView } from './ProgressView';
import { OFFMAT_SCREEN_COPY as COPY, OFFMAT_SETTINGS_COPY, OFFMAT_TIMER_COPY } from './offmatCopy';
import { SESSION_NAME } from './offmatNames';
import { cardKey, openCards, setCardOpen } from './offmatPrefs';
import { scrollUnderTabs } from './offmatReveal';
import type { PresetId } from './timerEngine';
import { TimerMiniBar } from './TimerMiniBar';
import { TimerRunner } from './TimerRunner';
import {
  TIMER_VIEW_PATH,
  timer,
  useTimer,
  useTimerInSession,
  type TimerSnapshot,
} from './timerStore';
import { PRESET_NAME, TimerView } from './TimerView';
import { useOffmatData } from './useOffmatData';
import { WeekView } from './WeekView';
import './offmat.css';

export type OffmatView = 'week' | 'timer' | 'progress' | 'compete';
const VIEW_PATH: Readonly<Record<OffmatView, string>> = {
  week: '/offmat',
  timer: TIMER_VIEW_PATH,
  progress: '/offmat/progress',
  compete: '/offmat/compete',
};

/** The view a `/offmat/:view` names (null: none we know). */
export function viewOf(param: string | undefined): OffmatView | null {
  if (param === undefined) return 'week';
  return param === 'timer' || param === 'progress' || param === 'compete' ? param : null;
}

/** How long "Log to my week" waits for the ticked session's log to show. */
const FOCUS_WAIT_MS = 1500;

/** A link's `?open=` / `?session=` value, when it names a session. */
function isSessionId(value: string | null): value is OffSessionId {
  return value !== null && (OFF_SESSION_IDS as readonly string[]).includes(value);
}

/** The programme that runs a session kind. */
const PRESET_FOR: Readonly<Record<PlannedSession['session']['kind'], PresetId>> = {
  run: 'run',
  hiit: 'hiit',
  force: 'force',
};

/** What the timer holds, named: its card's session, else its programme. */
function heldName(snap: TimerSnapshot): string {
  return snap.target === null ? PRESET_NAME[snap.preset] : SESSION_NAME[snap.target.session];
}

/**
 * Another session is paused (leaving Off the mat pauses it): it is kept,
 * and the toast offers to replace it (review of section 6) — never done
 * behind the user's back from Today, a week card or Compete. Each offer is
 * its own toast (keyed by what it offers: the same words would coalesce,
 * and a second card's offer vanish behind the first — review s7).
 */
function offerInstead(offer: string, name: string, replace: () => void): void {
  toast(OFFMAT_TIMER_COPY.heldPaused(heldName(timer.getSnapshot())), {
    actionLabel: OFFMAT_TIMER_COPY.startInstead(name),
    onAction: replace,
    key: `offmat-offer:${offer}`,
  });
}

/**
 * A card's "Start timer" (the week's, or Today's `?session=` link): its
 * programme at the week's dose, for that session — or the session under
 * way, kept (`prepareSession`).
 */
function startSession(s: PlannedSession, monday: string, data: OffmatData): void {
  const input = {
    preset: PRESET_FOR[s.session.kind],
    dose: s.dose,
    target: { monday, session: s.session.id },
    lastForce: lastForce(data, monday),
  };
  const result = timer.prepareSession(input, Date.now());
  if (result === 'running') toast(OFFMAT_TIMER_COPY.pauseFirst);
  if (result !== 'busy') return;
  offerInstead(`${monday}.${s.session.id}`, SESSION_NAME[s.session.id], () => {
    if (timer.prepareSession(input, Date.now(), true) === 'running') {
      toast(OFFMAT_TIMER_COPY.pauseFirst);
    }
  });
}

/** Inside an element that is `hidden` (a closed card's body): not on screen. */
function inHidden(el: HTMLElement): boolean {
  for (let n: HTMLElement | null = el; n; n = n.parentElement) if (n.hidden) return true;
  return false;
}

/** The head of a session on the timer: what runs, and the way back to the week. */
function TimerBar({ onClose }: { onClose: () => void }) {
  const { preset, status } = useTimer();
  // What the cross does to the timer, said as it is (review 2026-12-17).
  const closeLabel =
    status === 'running'
      ? OFFMAT_TIMER_COPY.close
      : status === 'paused'
        ? OFFMAT_TIMER_COPY.closePaused
        : OFFMAT_TIMER_COPY.closeDone;
  return <SessionBar title={PRESET_NAME[preset]} onClose={onClose} closeLabel={closeLabel} />;
}

export default function OffmatScreen() {
  const params = useParams();
  const view = viewOf(params.view);
  const navigate = useNavigate();
  const onBack = useSmartBack('/');
  const now = useWallClock();
  const todayKey = localDayKey(now);
  const currentMonday = weekKey(todayKey);
  const data = useOffmatData();
  const open = openCards.use();
  /** A week picked with the arrows; null = this week (it follows midnight). */
  const [pickedWeek, setPickedWeek] = useState<string | null>(null);
  const [why, setWhy] = useState<ExerciseCode | null>(null);
  const [settings, setSettings] = useState(false);
  const [search, setSearch] = useSearchParams();
  const openParam = search.get('open');
  const sessionParam = search.get('session');
  /**
   * The session whose log comes into view: "Log to my week", or Today's
   * "Add your log" link (`?open=`; the link mounts this screen afresh).
   */
  const [focus, setFocus] = useState<OffSessionId | null>(() =>
    isSessionId(openParam) ? openParam : null,
  );
  const monday = pickedWeek ?? currentMonday;
  /** "See your margins by federation": Compete opens on its weight classes. */
  const [margins, setMargins] = useState(false);
  const inSession = useTimerInSession() && view === 'timer';

  // Today's card links (they PUSH, so Back returns to Today): `?open=<session>`
  // opens that card of this week (its log comes into view: `focus` above) —
  // before the week first paints, so the log is shown when the focus looks
  // for it (review of section 6) —, `?session=<session>` prepares its timer
  // (`startSession`). Read once the data is in, then dropped from the address.
  useLayoutEffect(() => {
    if (data === undefined || openParam === null) return;
    const toOpen = weekContext(data, currentMonday).sessions.find(
      (s) => s.session.id === openParam,
    );
    if (toOpen !== undefined) setCardOpen(cardKey(currentMonday, toOpen.session.id), true);
  }, [data, openParam, currentMonday]);
  useEffect(() => {
    if (data === undefined || (openParam === null && sessionParam === null)) return;
    const toTime =
      sessionParam === null
        ? undefined
        : weekContext(data, currentMonday).sessions.find((s) => s.session.id === sessionParam);
    if (toTime !== undefined) startSession(toTime, currentMonday, data);
    setSearch({}, { replace: true });
  }, [data, openParam, sessionParam, currentMonday, setSearch]);

  useLayoutEffect(() => {
    // Not while `?open=` is still in the address: dropping it is a navigation
    // the shell answers with a scroll to the top (ScrollRestore), which would
    // undo this one; started in that commit, this runs after it (review s7).
    if (focus === null || view !== 'week' || openParam !== null) return;
    // From the next frame (after the shell's scroll reset for the route change),
    // and until the tick lands — a session's log shows once it is done —, at
    // most FOCUS_WAIT_MS; then its card, should the write have failed.
    const until = performance.now() + FOCUS_WAIT_MS;
    let frame = 0;
    const attempt = (): void => {
      const found = document.getElementById(`om-log-${focus}`);
      // Not there yet — or still in a closed card's body: wait (review s6).
      const log = found !== null && !inHidden(found) ? found : null;
      if (log === null && performance.now() < until) {
        frame = requestAnimationFrame(attempt);
        return;
      }
      // The whole card: the session's name first, its log under it.
      const target = document.getElementById(`om-sess-${focus}`);
      if (target !== null) scrollUnderTabs(target);
      log?.focus({ preventScroll: true });
      setFocus(null);
    };
    frame = requestAnimationFrame(attempt);
    return () => cancelAnimationFrame(frame);
  }, [focus, view, openParam]);

  if (view === null) return <Navigate to="/offmat" replace />;

  const show = (next: OffmatView): void => {
    void flushOffmatDrafts();
    setMargins(false);
    void navigate(VIEW_PATH[next], { replace: true });
  };

  const onWeek = (next: string): void => {
    // Typed text is filed under the week it was typed in, before the view moves.
    void flushOffmatDrafts();
    setPickedWeek(next === currentMonday ? null : next);
  };

  const onStartTimer = (s: PlannedSession): void => {
    if (data === undefined) return;
    startSession(s, monday, data);
    show('timer');
  };

  /** Compete's "Breathing 4/6 on the timer": never over a session under way. */
  const onBreathing = (): void => {
    const snap = timer.getSnapshot();
    if (snap.status === 'paused' && snap.preset !== 'breath') {
      offerInstead('breath', PRESET_NAME.breath, () => {
        if (!timer.selectPreset('breath', Date.now())) toast(OFFMAT_TIMER_COPY.pauseToSwitch);
      });
      show('timer');
      return;
    }
    if (!timer.selectPreset('breath', Date.now())) {
      toast(OFFMAT_TIMER_COPY.pauseToSwitch);
      return;
    }
    show('timer');
  };

  /** "Log to my week" landed: the week it was filed in, on that session's log (review s5). */
  const onLogged = (session: OffSessionId, filedIn: string): void => {
    setPickedWeek(filedIn === currentMonday ? null : filedIn);
    setCardOpen(cardKey(filedIn, session), true);
    setFocus(session);
    show('week');
  };

  return (
    <Screen
      title={inSession ? undefined : COPY.title}
      pageTitle={COPY.title}
      subtitle={inSession ? undefined : COPY.subtitle}
      back={inSession ? undefined : { onBack }}
      variant={inSession ? 'session' : 'default'}
      headerRight={
        <button
          type="button"
          className="k-iconbtn"
          aria-label={OFFMAT_SETTINGS_COPY.open}
          aria-haspopup="dialog"
          disabled={data === undefined}
          onClick={() => setSettings(true)}
        >
          <Icon icon={Settings} size={24} />
        </button>
      }
      bodyClassName="om-screen"
    >
      {inSession ? (
        <TimerBar onClose={() => show('week')} />
      ) : (
        <div className="om-tabs">
          <SegmentedControl
            ariaLabel={COPY.views}
            options={[
              { value: 'week', label: COPY.week },
              { value: 'timer', label: COPY.timer },
              { value: 'progress', label: COPY.progress },
              { value: 'compete', label: COPY.compete },
            ]}
            value={view}
            onChange={show}
          />
          {view !== 'timer' && data !== undefined && (
            <TimerMiniBar profile={data.profile} onOpen={() => show('timer')} />
          )}
        </div>
      )}
      {data === undefined ? (
        <div className="om-loading">
          <Spinner label={COPY.loading} />
        </div>
      ) : view === 'week' ? (
        <WeekView
          data={data}
          monday={monday}
          todayKey={todayKey}
          openCards={open}
          onWeek={onWeek}
          onWhy={setWhy}
          onStartTimer={onStartTimer}
          onMargins={() => {
            show('compete');
            setMargins(true);
          }}
        />
      ) : view === 'timer' ? (
        <TimerView data={data} inSession={inSession} todayKey={todayKey} onLogged={onLogged} />
      ) : view === 'progress' ? (
        <ProgressView
          data={data}
          monday={currentMonday}
          onFillWeek={() => {
            setPickedWeek(null);
            show('week');
          }}
        />
      ) : (
        <CompeteView
          data={data}
          todayKey={todayKey}
          margins={margins}
          onBreathing={onBreathing}
          onRules={(org) => void navigate(`/rules/${org}`)}
        />
      )}
      <TimerRunner />
      <LazyWhySheet code={why} onClose={() => setWhy(null)} />
      {data !== undefined && (
        <LazySettingsSheet
          open={settings}
          profile={data.profile}
          onClose={() => setSettings(false)}
        />
      )}
    </Screen>
  );
}
