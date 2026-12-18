/**
 * [F6b] Flow tab (SPEC §7): where this technique sits on the map, drawn as
 * the map draws it — one line with its stations: the position it starts from,
 * this technique ("you are here"), the position it leads to; then the other
 * techniques from the same position as rows, sorted by priority, each with
 * its trigger. A position is a tap to it; "leads nowhere" is said in words.
 * Priority is the kit `PriorityBadge` (plan §3.1 one notation), the same
 * Badge as the header, the Library rows, the Review card and Today.
 */
import { whenLine } from '../../../shared/trigger';
import { haptic } from '../../pwa/haptics';
import { categoryTone } from '../../ui/category';
import { PriorityBadge } from '../../ui/kit/Badge';
import { Card } from '../../ui/kit/Card';
import { CategoryAvatar } from '../../ui/kit/CategoryAvatar';
import { ListRow } from '../../ui/kit/ListRow';
import { SectionLabel } from '../../ui/kit/SectionLabel';
import {
  DEFAULT_TECHNIQUE_TYPE,
  type FlowModel,
  type FlowPill,
  type TechniqueNavTarget,
} from './techniqueLogic';

export interface FlowTabProps {
  model: FlowModel;
  onNavigate: (target: TechniqueNavTarget) => void;
}

/** A station of the line: a position, one tap away. */
function Station({
  pill,
  caption,
  onNavigate,
}: {
  pill: FlowPill;
  caption: string;
  onNavigate: (target: TechniqueNavTarget) => void;
}) {
  return (
    <li className="t-line__item">
      <button
        type="button"
        className="t-line__stop t-line__stop--tap"
        onClick={() => {
          haptic('tick');
          onNavigate({ kind: 'position', id: pill.id });
        }}
      >
        <span className="t-line__station" aria-hidden="true" />
        <span className="t-line__text">
          <span className="t-line__caption">{caption}</span>
          <span className="t-line__name">{pill.name}</span>
        </span>
      </button>
    </li>
  );
}

export function FlowTab({ model, onNavigate }: FlowTabProps) {
  const { parent, self, leadsTo, siblings } = model;
  const type = self.type ?? DEFAULT_TECHNIQUE_TYPE;

  return (
    <div className="t-flow">
      <ol className="t-line" data-tone={categoryTone(type)} aria-label="The line of this technique">
        <Station pill={parent} caption="From" onNavigate={onNavigate} />
        <li className="t-line__item">
          <div className="t-line__stop" aria-current="step">
            <CategoryAvatar type={type} size={28} className="t-line__here" />
            <span className="t-line__text">
              <span className="t-line__name">{self.name}</span>
            </span>
          </div>
        </li>
        {leadsTo !== null ? (
          <Station pill={leadsTo} caption="Leads to" onNavigate={onNavigate} />
        ) : (
          <li className="t-line__item">
            <div className="t-line__stop">
              <span className="t-line__end" aria-hidden="true" />
              <span className="t-line__text">
                <span className="t-line__caption">Leads to no position yet</span>
              </span>
            </div>
          </li>
        )}
      </ol>

      {siblings.length > 0 && (
        <section className="t-also">
          <SectionLabel>Also from {parent.name}</SectionLabel>
          <Card padding="none" className="k-list--wrap">
            {siblings.map((sibling) => (
              <ListRow
                key={sibling.id}
                leading={<CategoryAvatar type={sibling.type ?? DEFAULT_TECHNIQUE_TYPE} size={28} />}
                primary={sibling.name}
                secondary={sibling.trigger !== null ? whenLine(sibling.trigger) : undefined}
                trailing={
                  sibling.priority !== null ? (
                    <PriorityBadge priority={sibling.priority} />
                  ) : undefined
                }
                onClick={() => onNavigate({ kind: 'technique', id: sibling.id })}
              />
            ))}
          </Card>
        </section>
      )}
    </div>
  );
}
