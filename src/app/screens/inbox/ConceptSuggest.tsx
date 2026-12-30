/**
 * After Apply (SPEC §7 Inbox): the ideas the AI sees behind each new card, to
 * tag with a tap. Each tag is saved as it is tapped; Done, or Back, leaves
 * the rest for the card's own editor.
 */
import { useEffect, useMemo, useState } from 'react';
import type { ConceptSuggestion } from '../../../shared/types';
import { apiAiConcepts } from '../../api/client';
import { setTechniqueConcept, useConcepts } from '../../db/repo';
import { Button } from '../../ui/kit/Button';
import { Card } from '../../ui/kit/Card';
import { Dock } from '../../ui/kit/Dock';
import { Spinner } from '../../ui/kit/Spinner';
import { Stack } from '../../ui/kit/Stack';
import { toast } from '../../ui/kit/Toast';
import { EDITOR_COPY } from '../library/editorCopy';
import { SuggestionList } from '../library/SuggestionList';
import { INBOX_COPY } from './inboxCopy';

/** A card this apply made. */
export interface CreatedTechniqueRef {
  id: string;
  name: string;
  notesMd: string;
  trigger: string | null;
}

type SuggestionState = 'loading' | 'error' | ConceptSuggestion[];

/** What the answers come to, once they are all in: heard, as each shows in its card. */
export function suggestionsHeard(states: readonly SuggestionState[]): string {
  if (states.includes('loading')) return '';
  const found = states.reduce((n, state) => n + (Array.isArray(state) ? state.length : 0), 0);
  if (found > 0) return EDITOR_COPY.suggested(found);
  return states.includes('error') ? INBOX_COPY.suggestionsFailed : EDITOR_COPY.nothingToAdd;
}

const tagKey = (techniqueId: string, conceptId: string): string =>
  `${techniqueId}\u0000${conceptId}`;

export function ConceptSuggest({
  created,
  onDone,
}: {
  created: readonly CreatedTechniqueRef[];
  onDone: () => void;
}) {
  const concepts = useConcepts();
  const conceptById = useMemo(
    () => new Map((concepts ?? []).map((concept) => [concept.id, concept])),
    [concepts],
  );
  // `created` is set once before this mounts, so seeding the loading
  // placeholders in the initializer (not the effect) is faithful.
  const [results, setResults] = useState<Record<string, SuggestionState>>(() =>
    Object.fromEntries(created.map((ref) => [ref.id, 'loading' as const])),
  );
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());

  useEffect(() => {
    let cancelled = false;
    // The per-technique requests are independent — run them concurrently.
    // Serial awaits stacked a 4-technique merge ~4 opus round-trips deep
    // before the last card's suggestions appeared.
    for (const ref of created) {
      void apiAiConcepts({
        name: ref.name,
        notesMd: ref.notesMd,
        ...(ref.trigger !== null ? { trigger: ref.trigger } : {}),
        existing: [],
      })
        .then((response) => {
          if (!cancelled) setResults((prev) => ({ ...prev, [ref.id]: response.suggestions }));
        })
        .catch(() => {
          if (!cancelled) setResults((prev) => ({ ...prev, [ref.id]: 'error' }));
        });
    }
    return () => {
      cancelled = true;
    };
  }, [created]);

  const tag = (techniqueId: string, conceptId: string, on: boolean): void => {
    const show = (shown: boolean): void =>
      setChosen((prev) => {
        const next = new Set(prev);
        if (shown) next.add(tagKey(techniqueId, conceptId));
        else next.delete(tagKey(techniqueId, conceptId));
        return next;
      });
    show(on);
    void setTechniqueConcept(techniqueId, conceptId, on).catch(() => {
      show(!on);
      toast(INBOX_COPY.tagFailed, { kind: 'error' });
    });
  };

  return (
    <>
      <p className="k-visually-hidden" role="status">
        {suggestionsHeard(created.map((ref) => results[ref.id] ?? 'loading'))}
      </p>
      <Stack gap={4}>
        <p className="ib-summary">{INBOX_COPY.tagNew}</p>
        {created.map((ref) => {
          const state = results[ref.id] ?? 'loading';
          return (
            <Card key={ref.id} as="section">
              <h2 className="ib-name">{ref.name}</h2>
              {state === 'loading' && <Spinner size={20} />}
              {state === 'error' && <p className="ib-quiet">{INBOX_COPY.suggestionsFailed}</p>}
              {Array.isArray(state) &&
                (state.length === 0 ? (
                  <p className="ib-quiet">{INBOX_COPY.noSuggestions}</p>
                ) : (
                  <SuggestionList
                    suggestions={state}
                    concepts={conceptById}
                    added={(conceptId) => chosen.has(tagKey(ref.id, conceptId))}
                    onToggle={(conceptId, on) => tag(ref.id, conceptId, on)}
                  />
                ))}
            </Card>
          );
        })}
      </Stack>
      <Dock>
        <Button size="lg" full onClick={onDone}>
          {INBOX_COPY.done}
        </Button>
      </Dock>
    </>
  );
}
