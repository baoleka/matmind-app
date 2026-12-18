/**
 * What's fading (SPEC §7 Today): the positions whose reviewed techniques have
 * slipped the most, with how well they still hold as a bar and a number. A
 * position of this week's theme offers a five-minute rescue; outside it the
 * row is the score (§7 "Weekly theme"), and its name opens the position.
 */
import { Link } from 'react-router';
import { libraryPositionPath } from '../../nav';
import { haptic } from '../../pwa/haptics';
import { Meter } from '../../ui/kit/Meter';
import { TextLink } from '../../ui/kit/TextLink';
import { TitledCard } from '../../ui/kit/TitledCard';
import { TODAY_COPY as COPY, type FadingArea } from './todayLogic';

export function FadingCard({ areas }: { areas: readonly FadingArea[] }) {
  return (
    <TitledCard title={COPY.fadingTitle}>
      {areas.length === 0 ? (
        <p className="td-quiet">{COPY.fadingOk}</p>
      ) : (
        <ul className="td-fading">
          {areas.map((area) => (
            <li key={area.positionId} className="td-fade">
              <Link
                className="td-fade__name"
                to={libraryPositionPath(area.positionId)}
                onClick={() => haptic('tick')}
              >
                {area.name}
              </Link>
              <span className="td-fade__score k-num">
                <Meter value={area.meanR} />
                {COPY.fadingScore(area.meanR)}
              </span>
              <span className="td-fade__counts k-num">{COPY.fadingCounts(area)}</span>
              {area.rescueHref !== null && (
                <TextLink
                  className="td-fade__rescue"
                  to={area.rescueHref}
                  ariaLabel={`${COPY.rescue}: ${area.name}`}
                >
                  {COPY.rescue}
                </TextLink>
              )}
            </li>
          ))}
        </ul>
      )}
    </TitledCard>
  );
}
