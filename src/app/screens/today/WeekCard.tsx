/**
 * The week's sign (SPEC §7 Today): what Review asks this week. The theme's
 * positions stand as a station's name, each the way to its Library page with
 * what it has due; then the week's cards as one line, how the weeks go, and
 * the screen's one filled button. The theme is on this screen once, and so is
 * Change.
 *
 * Its region keeps one name ("Today's reviews") in every state, the first
 * pick's prompt included: the browser scripts wait on it.
 */
import { Link } from 'react-router';
import { libraryPositionPath } from '../../nav';
import { haptic } from '../../pwa/haptics';
import { Check, Icon } from '../../ui/icons';
import { Button } from '../../ui/kit/Button';
import { Plate } from '../../ui/kit/Plate';
import { ProgressTrack } from '../../ui/kit/ProgressTrack';
import { SectionLabel } from '../../ui/kit/SectionLabel';
import {
  TODAY_COPY as COPY,
  type FocusAreaModel,
  type TodayModel,
  type TodayTheme,
} from './todayLogic';

/** As many names as the sign holds at its own size; more would take the whole screen. */
export const SIGN_NAMES = 3;

export interface WeekCardProps {
  model: Pick<
    TodayModel,
    'theme' | 'focusAreas' | 'queueCount' | 'reviewedTodayCount' | 'weekLine'
  >;
  onNavigate: (to: string) => void;
  /** Opens the weekly theme picker (the first pick, and Change). */
  onPickTheme: () => void;
  /** Keeps the carried theme for this week (writes this week's row). */
  onKeepTheme: () => void;
}

function ThemeNames({ areas }: { areas: readonly FocusAreaModel[] }) {
  return (
    <ul className={areas.length > SIGN_NAMES ? 'td-theme td-theme--many' : 'td-theme'}>
      {areas.map((area) => (
        <li key={area.positionId}>
          <Link
            className="td-theme__stop"
            to={libraryPositionPath(area.positionId)}
            onClick={() => haptic('tick')}
          >
            <span className="td-theme__name">{area.name}</span>
            {area.dueCount > 0 && (
              <>
                {' '}
                <span className="td-theme__due k-num">{COPY.dueCount(area.dueCount)}</span>
              </>
            )}
          </Link>
        </li>
      ))}
    </ul>
  );
}

/** The week's cards as one line: how many were asked, how many of them today. */
function WeekProgress({ theme, today }: { theme: TodayTheme; today: number }) {
  if (theme.total === 0) return <p className="td-week__line">{COPY.noCards}</p>;
  return (
    <div>
      <ProgressTrack done={theme.asked} total={theme.total} label={COPY.trackLabel} />
      <p className="td-week__nums k-num">
        {theme.asked >= theme.total ? (
          <span className="td-week__all">
            <Icon icon={Check} size={16} />
            {COPY.allDone(theme.total)}
          </span>
        ) : (
          <span>
            <strong>{theme.asked}</strong> of <strong>{theme.total}</strong> done
          </span>
        )}
        {today > 0 && <span>{COPY.doneToday(today)}</span>}
      </p>
    </div>
  );
}

export function WeekCard({ model, onNavigate, onPickTheme, onKeepTheme }: WeekCardProps) {
  const { theme, queueCount } = model;
  if (theme === null) {
    return (
      <Plate as="section" label={COPY.hero} className="td-week">
        <h2 className="td-week__pick">{COPY.pickTitle}</h2>
        <p className="td-week__line">{COPY.pickBody}</p>
        <p className="td-week__line">{model.weekLine}</p>
        <Button full size="lg" onClick={onPickTheme}>
          {COPY.pickAction}
        </Button>
      </Plate>
    );
  }
  const change = (
    <Button variant="ghost" onClick={onPickTheme}>
      {COPY.changeTheme}
    </Button>
  );
  const empty = queueCount === 0;
  return (
    <Plate as="section" label={COPY.hero} className="td-week">
      <div className="td-week__head">
        <SectionLabel as="h2">{theme.carried ? COPY.newWeek : COPY.week}</SectionLabel>
        {!theme.carried && change}
      </div>
      <ThemeNames areas={model.focusAreas} />
      {theme.carried && (
        <div className="td-week__keep">
          <p className="td-week__line">{COPY.keepAsk}</p>
          <div className="td-week__answers">
            <Button variant="secondary" onClick={onKeepTheme}>
              {COPY.keepTheme}
            </Button>
            {change}
          </div>
        </div>
      )}
      <WeekProgress theme={theme} today={model.reviewedTodayCount} />
      <p className="td-week__line">{model.weekLine}</p>
      {theme.total > 0 && (
        <Button
          full
          size="lg"
          variant={empty ? 'secondary' : 'primary'}
          onClick={() => onNavigate(empty ? '/review?all=1' : '/review')}
        >
          {empty ? COPY.reviewAhead : COPY.reviewQueue(queueCount)}
        </Button>
      )}
    </Plate>
  );
}
