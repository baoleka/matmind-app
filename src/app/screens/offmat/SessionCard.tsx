/**
 * One off-mat session of the week (SPEC §7 "Off the mat", Week): an
 * accordion card, a heading button that opens it and a done box beside it.
 * Open, it starts with what to do next: "Start timer" and "Mark done", then
 * the session's steps, the HIIT moves, where it lands in the week and why it
 * is in the plan. Once done it starts with its log, and the session folds
 * under it. Ticking it files the day it was done (today in the current week,
 * the planned day in another) and its default RPE.
 */
import { useEffect, useRef, type ReactNode } from 'react';
import { clearSessionDone, markSessionDone } from '../../db/offmat';
import { haptic } from '../../pwa/haptics';
import {
  ChevronDown,
  Dumbbell,
  Footprints,
  Icon,
  Timer,
  Zap,
  type LucideIcon,
} from '../../ui/icons';
import { Badge } from '../../ui/kit/Badge';
import { Button } from '../../ui/kit/Button';
import { Disclosure } from '../../ui/kit/Disclosure';
import { TextLink } from '../../ui/kit/TextLink';
import {
  FORCE_EXERCISES,
  HIIT_MOVE_IDS,
  hrZone,
  runStartAfterClub,
  weekdayOf,
  type ExerciseCode,
  type OffmatProfile,
  type PlannedSession,
  type SessionKind,
  type WeekContext,
} from '../../../shared/offmatWeek';
import { OFFMAT_WEEK_COPY as COPY } from './offmatCopy';
import { clockLabel, dayLabel, slotLabel, weekdayName } from './offmatFormat';
import { cardKey, setCardOpen } from './offmatPrefs';
import { FORCE_EXERCISE, HIIT_MOVES, SESSION_NAME, STATUS_REASON } from './researchCopy';
import { useOptimisticValue } from './useOptimisticValue';
import { addDays, weekKey } from '../../../shared/day';

const KIND_ICON: Readonly<Record<SessionKind, LucideIcon>> = {
  run: Footprints,
  hiit: Zap,
  force: Dumbbell,
};

export interface SessionCardProps {
  session: PlannedSession;
  ctx: WeekContext;
  profile: OffmatProfile;
  todayKey: string;
  open: boolean;
  /** The session the week opens on: its "Start timer" is the view's one filled button. */
  lead: boolean;
  onWhy: (code: ExerciseCode) => void;
  onStartTimer: (session: PlannedSession) => void;
  /** The log once the session is done (section-level component). */
  log?: ReactNode;
}

/**
 * The meta line: "35 min · Tue 27 · D-9" (the name already holds the "#1").
 * A done session counts its D-n from the day it was done, as the planner.
 */
function metaParts(s: PlannedSession, monday: string): string[] {
  const parts: string[] = [COPY.minutes(s.minutes)];
  const doneDay = s.done ? s.doneDay : null;
  parts.push(
    doneDay !== null ? COPY.doneOn(dayLabel(addDays(monday, doneDay))) : dayLabel(s.dayKey),
  );
  if (s.phase !== 'normal' && s.daysToComp !== null) {
    parts.push(COPY.untilComp(s.daysToComp + (doneDay === null ? 0 : s.day - doneDay)));
  }
  return parts;
}

function Steps({ s, profile }: { s: PlannedSession; profile: OffmatProfile }) {
  if (s.session.kind === 'run') {
    const zone = hrZone(profile);
    return (
      <ol className="om-steps">
        <li>
          <strong>{COPY.runWarmUp}</strong>: {COPY.runWarmUpText}
        </li>
        <li>
          <strong>{COPY.runIntervals(s.dose.rounds)}</strong>{' '}
          {COPY.runIntervalsText(zone === null ? null : `${zone.low}–${zone.high} bpm`)}
        </li>
        <li>
          <strong>{COPY.runRecovery}</strong> {COPY.runRecoveryText}
        </li>
        <li>{COPY.runLog}</li>
      </ol>
    );
  }
  if (s.session.kind === 'hiit') {
    return (
      <ol className="om-steps">
        <li>
          <strong>{COPY.hiitInPlace}</strong>, {COPY.hiitInPlaceText}
        </li>
        <li>
          <strong>{COPY.hiitBlocks(s.dose.blocks)}</strong>
          {COPY.hiitBlocksText(s.dose.blocks)}
        </li>
        <li>{COPY.hiitOrder}</li>
        <li>{COPY.hiitProgress}</li>
      </ol>
    );
  }
  return (
    <ol className="om-steps">
      {FORCE_EXERCISES.map(({ id }) => (
        <li key={id}>
          <strong>{FORCE_EXERCISE[id].name}</strong>. {FORCE_EXERCISE[id].cue}
        </li>
      ))}
    </ol>
  );
}

/** "Suggested: Tuesday, a day off the mat. Never a 4×4 the day before your Saturday sparring." */
function placement(s: PlannedSession, ctx: WeekContext): string {
  const day = weekdayName(s.day);
  const p = ctx.placement;
  if (s.session.kind === 'hiit') return COPY.placeHiit(day, slotLabel(p.shortest));
  if (s.session.kind === 'force') return COPY.placeForce(day);
  let text: string;
  if (s.sameDayAsClub) {
    const from = runStartAfterClub(p, s.day);
    text = from === null ? COPY.placeRunLate(day) : COPY.placeRunFrom(day, clockLabel(from));
  } else {
    text = COPY.placeRunFree(day);
  }
  return `${text}${COPY.placeRunNever(weekdayName(p.spar.day))}`;
}

export function SessionCard({
  session: s,
  ctx,
  profile,
  todayKey,
  open,
  lead,
  onWhy,
  onStartTimer,
  log,
}: SessionCardProps) {
  const id = s.session.id;
  const name = SESSION_NAME[id];
  const key = cardKey(ctx.monday, id);
  const done = useOptimisticValue(s.done);
  const off = s.status === 'off' && !done.value;
  const headId = `om-sess-head-${id}`;
  const bodyId = `om-sess-body-${id}`;
  const isCurrentWeek = weekKey(todayKey) === ctx.monday;

  /**
   * "Mark done" goes as its tap lands (the log takes its place): focus moves on
   * to the log's title, as `?open=` and "Log to my week" give it (review
   * 2026-12-17). The box in the head stays, and so does its focus.
   */
  const toLog = useRef(false);
  useEffect(() => {
    if (!done.value || !toLog.current) return;
    toLog.current = false;
    document.getElementById(`om-log-${id}`)?.focus();
  }, [done.value, id]);

  const onDone = (checked: boolean): void => {
    if (checked) setCardOpen(key, true);
    done.run(checked, () =>
      checked
        ? markSessionDone(
            ctx.monday,
            id,
            isCurrentWeek ? weekdayOf(todayKey) : s.day,
            s.session.defaultRpe,
          )
        : clearSessionDone(ctx.monday, id),
    );
  };

  const startTimer = (
    <Button variant={lead && !done.value ? 'primary' : 'secondary'} onClick={() => onStartTimer(s)}>
      <Icon icon={Timer} size={16} />
      {COPY.startTimer}
    </Button>
  );
  const why = (
    <div>
      <TextLink onClick={() => onWhy(s.session.exercise)}>{COPY.why}</TextLink>
    </div>
  );
  /** What the session is: its steps, its moves, where it lands in the week. */
  const plan = (
    <>
      {s.session.kind === 'force' && (
        <p className="om-sess__intro">{COPY.forceIntro(s.dose.tours)}</p>
      )}
      <Steps s={s} profile={profile} />
      {s.session.kind === 'hiit' && (
        <dl className="om-moves" aria-label={COPY.hiitMovesLabel}>
          {HIIT_MOVE_IDS.map((move) => (
            <div key={move} className="om-moves__row">
              <dt>{HIIT_MOVES[move].name}</dt>
              <dd>{HIIT_MOVES[move].how}</dd>
            </div>
          ))}
        </dl>
      )}
      <p className="om-place">
        <strong>{COPY.suggested}</strong> {placement(s, ctx)}
      </p>
    </>
  );

  return (
    <article
      className={['k-box om-sess', done.value ? 'is-done' : '', off ? 'is-off' : '']
        .filter(Boolean)
        .join(' ')}
      id={`om-sess-${id}`}
    >
      <div className="om-sess__head">
        <span className="om-sess__tab" aria-hidden="true">
          <Icon icon={KIND_ICON[s.session.kind]} size={20} />
        </span>
        <h3 className="om-sess__heading">
          <button
            type="button"
            id={headId}
            className="om-sess__toggle"
            aria-expanded={open}
            aria-controls={bodyId}
            onClick={() => setCardOpen(key, !open)}
          >
            <span className="om-sess__text">
              <span className="om-sess__title">{name}</span>
              <span className="om-sess__meta">{metaParts(s, ctx.monday).join(' · ')}</span>
            </span>
            <Icon icon={ChevronDown} size={20} className="om-sess__chev" />
          </button>
        </h3>
        <label className="om-check">
          <input
            type="checkbox"
            className="om-check__box"
            checked={done.value}
            aria-label={COPY.sessionDoneLabel(name)}
            onChange={(e) => {
              haptic('tick');
              onDone(e.target.checked);
            }}
          />
        </label>
      </div>
      <div
        className="om-sess__body"
        id={bodyId}
        role="region"
        aria-labelledby={headId}
        hidden={!open}
      >
        {s.reason !== null && (
          <p>
            <Badge variant={s.status === 'off' ? 'warning' : 'info'}>
              {STATUS_REASON[s.reason]}
            </Badge>
          </p>
        )}
        {done.value ? (
          <>
            {log}
            <Disclosure label={COPY.theSession}>
              <div className="om-sess__plan">
                {plan}
                <div className="om-sess__actions">{startTimer}</div>
                {why}
              </div>
            </Disclosure>
          </>
        ) : (
          <>
            <div className="om-sess__actions">
              {startTimer}
              <Button
                variant="secondary"
                onClick={() => {
                  toLog.current = true;
                  onDone(true);
                }}
              >
                {COPY.markDone}
              </Button>
            </div>
            {plan}
            {why}
          </>
        )}
      </div>
    </article>
  );
}
