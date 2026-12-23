/**
 * Today's Off the mat card (SPEC §7 Today, "Off the mat"): the entry to the
 * off-mat planner, always shown once its data is in. Its title is the way to
 * the week, the week's belt beside it; then what today holds (planned, done,
 * the week complete, rest before the big sparring, a club day, nothing), a
 * competition or lighter-week line, and secondary or ghost actions only
 * (Today's one filled button stays "Review N cards"): "Start timer" and "Mark
 * done" for a session planned today (its notice offers "Log it"), "Add your
 * log" once done. Links PUSH
 * (`/offmat/timer?session=`, `/offmat?open=`), so Back returns to Today.
 *
 * "Mark done" names its session when two are planned today, and holds a
 * moment after a tap ("Ticked"): once the tick lands, the next session takes
 * the button's place, so the second tap of a double tap must tick nothing
 * (review of section 6).
 */
import { useEffect, useState } from 'react';
import type { OffSessionId } from '../../../shared/offmatEntry';
import { markSessionDone } from '../../db/offmat';
import { Button } from '../../ui/kit/Button';
import { TextLink } from '../../ui/kit/TextLink';
import { TitledCard } from '../../ui/kit/TitledCard';
import { toast } from '../../ui/kit/Toast';
import { Belt } from './Belt';
import { SESSION_NAME } from './offmatNames';
import { OFFMAT_TODAY_COPY as COPY, offmatTodayModel } from './offmatTodayModel';
import { runOffmatWrite } from './offmatWrite';
import { useOffmatToday } from './useOffmatToday';

export interface OffmatTodayCardProps {
  /** Today's wall clock (one `now` for the whole screen). */
  now: Date;
  onNavigate: (to: string) => void;
}

/** How long "Mark done" holds after a tap. */
const TICK_HOLD_MS = 1200;

export function OffmatTodayCard({ now, onNavigate }: OffmatTodayCardProps) {
  const today = useOffmatToday(now);
  /** The session a tap just ticked, while its button holds. */
  const [held, setHeld] = useState<OffSessionId | null>(null);
  useEffect(() => {
    if (held === null) return;
    const id = setTimeout(() => setHeld(null), TICK_HOLD_MS);
    return () => clearTimeout(id);
  }, [held]);
  if (today === undefined) return null;
  const model = offmatTodayModel(today);
  const session = model.session;
  const planned = model.state === 'planned' && session !== null;
  const markDone = (): void => {
    if (session === null || held !== null) return;
    setHeld(session.session.id);
    runOffmatWrite(
      markSessionDone(
        today.monday,
        session.session.id,
        today.weekday,
        session.session.defaultRpe,
      ).then(() =>
        // Its log is one tap away while it is fresh, even when the card moves
        // on to the next session.
        toast(COPY.ticked(SESSION_NAME[session.session.id]), {
          actionLabel: COPY.logIt,
          onAction: () => onNavigate(`/offmat?open=${session.session.id}`),
        }),
      ),
    );
  };
  return (
    <TitledCard
      title={
        <TextLink to="/offmat" className="td-offmat__week">
          {COPY.title}
        </TextLink>
      }
      aside={<Belt belt={today.belt} tapes={today.tapes} compact />}
      className="td-offmat"
    >
      <div>
        <p className="td-offmat__headline">{model.headline}</p>
        {model.detail !== null && <p className="td-offmat__detail">{model.detail}</p>}
        {model.context !== null && <p className="td-offmat__context">{model.context}</p>}
      </div>
      {(planned || held !== null || model.state === 'done') && (
        <div className="td-actions">
          {planned && (
            <Button
              variant="secondary"
              onClick={() => onNavigate(`/offmat/timer?session=${session.session.id}`)}
            >
              {COPY.startTimer}
            </Button>
          )}
          {model.state === 'done' && session !== null && (
            <Button
              variant="secondary"
              onClick={() => onNavigate(`/offmat?open=${session.session.id}`)}
            >
              {COPY.addLog}
            </Button>
          )}
          {/* One place for it whatever the state, so a hold keeps its focus. */}
          {(planned || held !== null) && (
            <Button variant="ghost" ariaDisabled={held !== null} onClick={markDone}>
              {held !== null
                ? COPY.held
                : today.planned.length > 1 && session !== null
                  ? COPY.markDoneOf(SESSION_NAME[session.session.id])
                  : COPY.markDone}
            </Button>
          )}
        </div>
      )}
    </TitledCard>
  );
}
