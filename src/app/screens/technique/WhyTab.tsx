/**
 * [F6b] Why tab (SPEC §7): concept cards grouped by layer with descriptions;
 * universal concepts folded under "Fundamentals" (kit Disclosure); tapping a
 * card asks the host to highlight the concept on the graph. The AI "suggest
 * concepts" button intentionally does NOT live here — spec places it in the
 * edit context only (F7's technique editor).
 * A concept's layer is said in words ("Physics"), on a neutral badge: a hue
 * would read as a category of move (SPEC §8, one colour, one meaning). The
 * chevron says the card leads somewhere, as a list row's does.
 */
import type { ConceptRow } from '../../../shared/types';
import { haptic } from '../../pwa/haptics';
import { ChevronRight, Icon } from '../../ui/icons';
import { Badge } from '../../ui/kit/Badge';
import { Disclosure } from '../../ui/kit/Disclosure';
import {
  conceptSummary,
  groupConcepts,
  layerName,
  type TechniqueNavTarget,
} from './techniqueLogic';

export interface WhyTabProps {
  concepts: readonly ConceptRow[];
  onNavigate: (target: TechniqueNavTarget) => void;
}

function ConceptCard({
  concept,
  onNavigate,
}: {
  concept: ConceptRow;
  onNavigate: (target: TechniqueNavTarget) => void;
}) {
  const summary = conceptSummary(concept.description);
  return (
    <button
      type="button"
      className="t-concept t-concept--tappable"
      onClick={() => {
        haptic('tick');
        onNavigate({ kind: 'concept', id: concept.id });
      }}
    >
      <span className="t-concept__head">
        <span className="t-concept__name">{concept.name}</span>
        <Badge size="sm">{layerName(concept.layer)}</Badge>
        <Icon icon={ChevronRight} size={16} className="t-concept__go" />
      </span>
      {summary !== '' && <span className="t-concept__desc">{summary}</span>}
      <span className="k-visually-hidden">. See on the map</span>
    </button>
  );
}

export function WhyTab({ concepts, onNavigate }: WhyTabProps) {
  const { specific, universal } = groupConcepts(concepts);

  if (specific.length === 0 && universal.length === 0) {
    return <p className="t-no-notes">No concepts mapped.</p>;
  }

  return (
    <div className="t-concepts">
      {specific.map((concept) => (
        <ConceptCard key={concept.id} concept={concept} onNavigate={onNavigate} />
      ))}
      {specific.length === 0 && (
        <p className="t-no-notes">No specific concepts. The fundamentals below still apply.</p>
      )}
      {universal.length > 0 && (
        <Disclosure label="Fundamentals" meta={universal.length}>
          <div className="t-concepts">
            {universal.map((concept) => (
              <ConceptCard key={concept.id} concept={concept} onNavigate={onNavigate} />
            ))}
          </div>
        </Disclosure>
      )}
    </div>
  );
}
