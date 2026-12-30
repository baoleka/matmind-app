/**
 * [F7] The concepts behind a technique (SPEC §7), in its editor: the ones it
 * has come first, and a tap takes one off; then what the AI would add (online,
 * with AI on); then a search, and every concept by layer, folded until you ask
 * for them. Picking by hand never waits for the AI: its trouble is one line
 * under its button (§6 degradation).
 */
import { useId, useMemo, useState } from 'react';
import type { ConceptRow, ConceptSuggestion } from '../../../shared/types';
import { apiAiConcepts } from '../../api/client';
import { useOnline } from '../../ui/hooks/useOnline';
import { Icon, X } from '../../ui/icons';
import { Button } from '../../ui/kit/Button';
import { Chip } from '../../ui/kit/Chip';
import { Disclosure } from '../../ui/kit/Disclosure';
import { OfflineNote } from '../../ui/kit/OfflineNote';
import { SearchField } from '../../ui/kit/SearchField';
import { SectionLabel } from '../../ui/kit/SectionLabel';
import { SEARCH_COPY } from '../../search/searchCopy';
import { useAiEnabled } from '../settings/settingsStore';
import { layerName } from '../technique/techniqueLogic';
import { EDITOR_COPY } from './editorCopy';
import { groupConceptsByLayer, type ConceptLayerGroup } from './libraryLogic';
import { SuggestionList } from './SuggestionList';
import './library.css';

export interface ConceptPickerProps {
  /** All live concepts (layer-sorted). */
  concepts: readonly ConceptRow[];
  /** Draft tag set (staged — the editor writes the diff on save). */
  selected: ReadonlySet<string>;
  onToggle: (conceptId: string, tagged: boolean) => void;
  /** Context sent to /api/ai/concepts. */
  techniqueName: string;
  notesMd: string;
  trigger: string;
}

export function ConceptPicker({
  concepts,
  selected,
  onToggle,
  techniqueName,
  notesMd,
  trigger,
}: ConceptPickerProps) {
  const aiEnabled = useAiEnabled();
  const [query, setQuery] = useState('');

  const byId = useMemo(() => new Map(concepts.map((c) => [c.id, c])), [concepts]);
  const chosen = useMemo(
    () =>
      [...selected]
        .map((id) => byId.get(id))
        .filter((c): c is ConceptRow => c !== undefined)
        .sort((a, b) => a.layer - b.layer || a.name.localeCompare(b.name)),
    [selected, byId],
  );
  // Every concept, or those the search finds, one group a layer.
  const groups = useMemo(() => groupConceptsByLayer(concepts, query), [concepts, query]);
  const asked = query.trim() !== '';
  const found = groups.reduce((n, group) => n + group.concepts.length, 0);

  return (
    <div className="lb-cp">
      {/* What it has: a selected chip, and tapping it takes it off (aria-pressed says so). */}
      {chosen.length > 0 && (
        <div className="lb-cp__chips">
          {chosen.map((concept) => (
            <Chip key={concept.id} selected onClick={() => onToggle(concept.id, false)}>
              {concept.name}
              <Icon icon={X} size={16} />
            </Chip>
          ))}
        </div>
      )}

      {aiEnabled && (
        <AiConcepts
          concepts={byId}
          selected={selected}
          onToggle={onToggle}
          techniqueName={techniqueName}
          notesMd={notesMd}
          trigger={trigger}
        />
      )}

      <SearchField label={EDITOR_COPY.searchConcepts} value={query} onChange={setQuery} />
      {/* Always mounted, so that it is heard; seen when it is all there is. */}
      <p className={asked && found === 0 ? 'lb-ed__hint' : 'k-visually-hidden'} role="status">
        {!asked
          ? ''
          : found === 0
            ? EDITOR_COPY.noConceptFound(query.trim())
            : SEARCH_COPY.results(found)}
      </p>
      {asked ? (
        found > 0 && <Layers groups={groups} selected={selected} onToggle={onToggle} />
      ) : concepts.length === 0 ? (
        <p className="lb-ed__hint">{EDITOR_COPY.noConcepts}</p>
      ) : (
        <Disclosure label={EDITOR_COPY.allConcepts} meta={concepts.length}>
          <Layers groups={groups} selected={selected} onToggle={onToggle} />
        </Disclosure>
      )}
    </div>
  );
}

/** One group a layer, each concept a chip that is on or off. */
function Layers({
  groups,
  selected,
  onToggle,
}: Pick<ConceptPickerProps, 'selected' | 'onToggle'> & { groups: readonly ConceptLayerGroup[] }) {
  return (
    // R-6: one layer group per child, so off-screen groups skip layout and paint.
    <div className="lb-cp__groups k-list--virtual">
      {groups.map((group) => (
        <div key={group.layer} className="lb-cp__group">
          <SectionLabel className="lb-cp__layer">{layerName(group.layer)}</SectionLabel>
          <div className="lb-cp__chips">
            {group.concepts.map((concept) => {
              const tagged = selected.has(concept.id);
              return (
                <Chip
                  key={concept.id}
                  selected={tagged}
                  onClick={() => onToggle(concept.id, !tagged)}
                >
                  {concept.name}
                </Chip>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}

/** The AI's ideas for this technique as it is written now, saved or not. */
function AiConcepts({
  concepts,
  selected,
  onToggle,
  techniqueName,
  notesMd,
  trigger,
}: Omit<ConceptPickerProps, 'concepts'> & { concepts: ReadonlyMap<string, ConceptRow> }) {
  const online = useOnline();
  const noteId = useId();
  const [asking, setAsking] = useState(false);
  const [suggestions, setSuggestions] = useState<ConceptSuggestion[]>([]);
  const [answer, setAnswer] = useState<string | null>(null);
  const named = techniqueName.trim() !== '';

  const ask = (): void => {
    setAsking(true);
    setAnswer(null);
    apiAiConcepts({
      name: techniqueName,
      notesMd,
      existing: [...selected],
      ...(trigger.trim() !== '' ? { trigger: trigger.trim() } : {}),
    })
      .then((response) => {
        // The server already drops an id it made up (§6); this keeps the list
        // honest if a concept went away meanwhile.
        const fresh = response.suggestions.filter(
          (one) => concepts.has(one.conceptId) && !selected.has(one.conceptId),
        );
        setSuggestions(fresh);
        if (fresh.length === 0) setAnswer(EDITOR_COPY.nothingToAdd);
      })
      .catch(() => setAnswer(EDITOR_COPY.suggestFailed))
      .finally(() => setAsking(false));
  };

  const note = !named ? EDITOR_COPY.suggestNeedsName : answer;
  return (
    <div className="lb-cp__ai">
      <Button
        variant="secondary"
        full
        loading={asking}
        disabled={!online || !named}
        describedBy={!online || note !== null ? noteId : undefined}
        onClick={ask}
      >
        {EDITOR_COPY.suggest}
      </Button>
      {!online ? (
        <OfflineNote id={noteId}>{EDITOR_COPY.suggestOffline}</OfflineNote>
      ) : (
        // Always mounted, so that it is heard: how many came, or why none did.
        <p
          id={noteId}
          className={note === null ? 'k-visually-hidden' : 'lb-ed__hint'}
          role="status"
        >
          {note ??
            (asking || suggestions.length === 0 ? '' : EDITOR_COPY.suggested(suggestions.length))}
        </p>
      )}
      {suggestions.length > 0 && (
        <SuggestionList
          suggestions={suggestions}
          concepts={concepts}
          added={(conceptId) => selected.has(conceptId)}
          onToggle={onToggle}
        />
      )}
    </div>
  );
}
