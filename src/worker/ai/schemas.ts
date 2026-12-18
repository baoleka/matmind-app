/**
 * AI response validation (SPEC §6). The zod contracts live in shared/schemas;
 * this module re-exports them and adds:
 *  - the JSON-schema payloads sent via output_config (additionalProperties:
 *    false + required on every object node, no recursion, no min/max),
 *  - stop_reason / first-text-block guards (checked BEFORE content),
 *  - the hallucinated-concept-id filter.
 * Everything here is pure (no SDK import) so it unit-tests without network.
 */
import type { ConceptSuggestion } from '../../shared/types';

export {
  structureProposalSchema,
  conceptSuggestionsResponseSchema,
  recallGradeSchema,
  structureRequestSchema,
  conceptsRequestSchema,
  recallGradeRequestSchema,
  askRequestSchema,
} from '../../shared/schemas';

// ─── output_config JSON schemas ──────────────────────────────────────────────

type JsonSchema = Record<string, unknown>;

const STRUCTURE_SCHEMA: JsonSchema = {
  type: 'object',
  properties: {
    targets: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          positionId: {
            type: 'string',
            description: 'Existing position id — omit when proposing newPosition',
          },
          newPosition: {
            type: 'object',
            properties: {
              name: { type: 'string' },
              kind: { type: 'string', enum: ['position', 'thematic'] },
              type: { type: 'string' },
            },
            required: ['name', 'kind'],
            additionalProperties: false,
          },
          entries: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                action: { type: 'string', enum: ['new', 'append', 'update'] },
                techniqueId: {
                  type: 'string',
                  description: 'Required for append/update — the existing technique id',
                },
                name: { type: 'string' },
                notesMd: { type: 'string' },
                metadata: {
                  type: 'object',
                  properties: {
                    type: { type: 'string' },
                    leadsTo: { type: 'string' },
                    trigger: { type: 'string' },
                    priority: { type: 'integer', enum: [1, 2] },
                    cue: { type: 'string' },
                    giOnly: { type: 'boolean' },
                  },
                  required: [],
                  additionalProperties: false,
                },
                maybeSameAs: {
                  type: 'string',
                  description:
                    'Only for action "new": the id of an existing technique this entry may repeat, when unsure',
                },
                reason: {
                  type: 'string',
                  description:
                    'One short sentence for the user, only when the entry relates to an existing technique',
                },
              },
              required: ['action', 'name', 'notesMd'],
              additionalProperties: false,
            },
          },
        },
        required: ['entries'],
        additionalProperties: false,
      },
    },
    summary: { type: 'string' },
  },
  required: ['targets', 'summary'],
  additionalProperties: false,
};

const CONCEPTS_SCHEMA: JsonSchema = {
  type: 'object',
  properties: {
    suggestions: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          conceptId: { type: 'string' },
          confidence: { type: 'string', enum: ['high', 'medium', 'low'] },
          reason: { type: 'string' },
        },
        required: ['conceptId', 'confidence', 'reason'],
        additionalProperties: false,
      },
    },
  },
  required: ['suggestions'],
  additionalProperties: false,
};

const RECALL_GRADE_SCHEMA: JsonSchema = {
  type: 'object',
  properties: {
    suggestedQuality: { type: 'integer', enum: [0, 1, 2, 3, 4, 5] },
    missedPoints: { type: 'array', items: { type: 'string' } },
    gotPoints: { type: 'array', items: { type: 'string' } },
    comment: { type: 'string' },
  },
  required: ['suggestedQuality', 'missedPoints', 'gotPoints', 'comment'],
  additionalProperties: false,
};

/** JSON schema for output_config, per endpoint. */
export function jsonSchemaFor(
  endpoint: 'structure' | 'concepts' | 'recall-grade',
): Record<string, unknown> {
  switch (endpoint) {
    case 'structure':
      return STRUCTURE_SCHEMA;
    case 'concepts':
      return CONCEPTS_SCHEMA;
    case 'recall-grade':
      return RECALL_GRADE_SCHEMA;
  }
}

// ─── Response guards ─────────────────────────────────────────────────────────

/** Structural subset of Anthropic.Messages.Message — keeps this module SDK-free. */
export interface AiMessageLike {
  stop_reason: string | null;
  content: ReadonlyArray<{ type: string; text?: string }>;
}

export type AiJsonResult =
  | { ok: true; value: unknown }
  | {
      ok: false;
      status: 422 | 502;
      message: string;
      /** The two the client names in the user's words: a refusal, a cut-off answer. */
      code?: 'refusal' | 'cut-off';
    };

/**
 * §6: check stop_reason BEFORE reading content — `refusal` → 422 with a
 * friendly message, `max_tokens` → 502. Then parse the first text block.
 */
export function extractJson(message: AiMessageLike): AiJsonResult {
  if (message.stop_reason === 'refusal') {
    return {
      ok: false,
      status: 422,
      message: 'The AI declined this request. Try rephrasing, or use the manual path.',
      code: 'refusal',
    };
  }
  if (message.stop_reason === 'max_tokens') {
    return {
      ok: false,
      status: 502,
      message: 'The AI response was cut off. Try again with shorter input.',
      code: 'cut-off',
    };
  }
  const text = message.content.find(
    (block) => block.type === 'text' && typeof block.text === 'string',
  )?.text;
  if (!text) {
    return { ok: false, status: 502, message: 'The AI returned no text content.' };
  }
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch {
    return { ok: false, status: 502, message: 'The AI returned malformed JSON.' };
  }
}

// ─── Concept suggestion filter (§6) ──────────────────────────────────────────

/**
 * Drop hallucinated concept ids (not in the D1 taxonomy), universal concepts,
 * already-tagged concepts, and duplicates; cap at 6.
 */
export function filterConceptSuggestions(
  suggestions: readonly ConceptSuggestion[],
  validIds: ReadonlySet<string>,
  universalIds: ReadonlySet<string>,
  existing: readonly string[],
): ConceptSuggestion[] {
  const excluded = new Set(existing);
  const seen = new Set<string>();
  const kept: ConceptSuggestion[] = [];
  for (const suggestion of suggestions) {
    const id = suggestion.conceptId;
    if (!validIds.has(id) || universalIds.has(id) || excluded.has(id) || seen.has(id)) continue;
    seen.add(id);
    kept.push(suggestion);
    if (kept.length === 6) break;
  }
  return kept;
}
