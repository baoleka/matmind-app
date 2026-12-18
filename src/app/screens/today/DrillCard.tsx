/**
 * Something to drill (SPEC §7): the moment that calls for it, the technique,
 * its cue, and the two ways on. Today's suggestion and the card a Review
 * session ends on are the same card, drawn here once.
 *
 * The name opens the technique. Where the map goes is the caller's: Today
 * opens it on the Tonight list, Review on the technique alone, or not at all
 * when the map does not show it.
 */
import { Link } from 'react-router';
import { haptic } from '../../pwa/haptics';
import { StarredName } from '../../ui/kit/Badge';
import { Button } from '../../ui/kit/Button';
import { CategoryAvatar } from '../../ui/kit/CategoryAvatar';
import { Cue } from '../../ui/kit/Cue';
import { Situation } from '../../ui/kit/Situation';
import { TextLink } from '../../ui/kit/TextLink';
import { TitledCard } from '../../ui/kit/TitledCard';
import { DEFAULT_TECHNIQUE_TYPE } from '../technique/techniqueLogic';
import { DRILL_COPY as COPY, type DrillPlan } from './drillPlan';
import './drill.css';

export interface DrillCardProps {
  title: string;
  /** The title's level: an h2 on a page, an h3 under another title. */
  titleAs?: 'h2' | 'h3';
  drill: DrillPlan;
  /** The technique on the map; null = the map does not show it. */
  mapHref: string | null;
  onNavigate: (to: string) => void;
}

export function DrillCard({ title, titleAs, drill, mapHref, onNavigate }: DrillCardProps) {
  return (
    <TitledCard title={title} titleAs={titleAs}>
      <Situation tag={drill.moment.tag}>{drill.moment.text}</Situation>
      <Link className="td-drill" to={drill.hrefs.techniqueHref} onClick={() => haptic('tick')}>
        <CategoryAvatar type={drill.type ?? DEFAULT_TECHNIQUE_TYPE} size={28} />
        <span className="td-drill__name">
          <StarredName name={drill.name} priority={drill.priority} />
          {drill.due && (
            <>
              {' '}
              <span className="td-drill__due">{COPY.due}</span>
            </>
          )}
        </span>
      </Link>
      {drill.cue !== null && <Cue>{drill.cue}</Cue>}
      <div className="td-drill__go">
        <Button variant="secondary" onClick={() => onNavigate(drill.hrefs.rehearseHref)}>
          {COPY.rehearse}
        </Button>
        {mapHref !== null && <TextLink to={mapHref}>{COPY.seeOnMap}</TextLink>}
      </div>
    </TitledCard>
  );
}
