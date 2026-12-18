/**
 * The concepts the AI sees behind a card (SPEC §7), one a line: which one, how
 * sure it is and why, and Add at the end. Added, the button says so, and takes
 * it back. The technique editor and the Inbox, after Apply, share it.
 */
import type { ConceptConfidence, ConceptRow, ConceptSuggestion } from '../../../shared/types';
import { Check, Icon } from '../../ui/icons';
import { Chip } from '../../ui/kit/Chip';
import { layerName } from '../technique/techniqueLogic';
import './library.css';

const CONFIDENCE: Readonly<Record<ConceptConfidence, string>> = {
  high: 'A clear match',
  medium: 'A likely match',
  low: 'A possible match',
};

export interface SuggestionListProps {
  suggestions: readonly ConceptSuggestion[];
  /** The live concepts, by id: one the AI made up has no row to show. */
  concepts: ReadonlyMap<string, ConceptRow>;
  added: (conceptId: string) => boolean;
  onToggle: (conceptId: string, added: boolean) => void;
}

export function SuggestionList({ suggestions, concepts, added, onToggle }: SuggestionListProps) {
  return (
    <ul className="lb-sugg">
      {suggestions.map(({ conceptId, confidence, reason }) => {
        const concept = concepts.get(conceptId);
        if (concept === undefined) return null;
        const on = added(conceptId);
        return (
          <li key={conceptId} className="lb-sugg__row">
            <div className="lb-sugg__body">
              <p className="lb-sugg__name">{concept.name}</p>
              <p className="lb-sugg__meta">
                {CONFIDENCE[confidence]} · {layerName(concept.layer)}
              </p>
              {reason.trim() !== '' && <p className="lb-sugg__why">{reason}</p>}
            </div>
            <Chip selected={on} onClick={() => onToggle(conceptId, !on)}>
              {on && <Icon icon={Check} size={16} />}
              {on ? 'Added' : 'Add'}
              <span className="k-visually-hidden"> {concept.name}</span>
            </Chip>
          </li>
        );
      })}
    </ul>
  );
}
