/**
 * AI endpoints (SPEC §6): /api/ai/structure (haiku, JSON), /api/ai/concepts +
 * /api/ai/recall-grade + /api/ai/dedup (opus + adaptive thinking, JSON; the
 * deck check's judge at high effort), /api/ai/format (Opus 5.5, JSON: Check
 * formatting's "Fix with AI", the word rule checked here), /api/ai/ask (opus,
 * streamed as SSE `data:` events — the client's apiSse parser requires SSE
 * framing; bare streamText chunks would be dropped by its data-line filter.
 *
 * The Anthropic call is injected via AiDeps so handlers are testable without
 * network; `liveAiDeps` is the production implementation.
 */
import Anthropic from '@anthropic-ai/sdk';
import { Hono } from 'hono';
import { streamSSE } from 'hono/streaming';
import { z } from 'zod';
import { deckRequestSchema, type DeckResponse } from '../../shared/deckCheck';
import { formatProposalNotes, type Finding } from '../../shared/notesFormat';
import {
  aiAdvice,
  fixesAdvice,
  formatRequestSchema,
  formatResponseSchema,
  keepsWords,
  ruleBreak,
  tidyForFix,
  type FormatFailureCode,
  type FormatResponse,
  type WordCheck,
} from '../../shared/notesFix';
import { conceptSuggestionSchema } from '../../shared/schemas';
import type { ConceptRow, ConceptSuggestionsResponse } from '../../shared/types';
import {
  AI_MAX_TOKENS,
  CAPTURE_EFFORT,
  CAPTURE_MAX_TOKENS,
  createAiClient,
  MODEL_CAPTURE,
  MODEL_NOTES,
  MODEL_REASONING,
  NOTES_EFFORT,
  NOTES_FALLBACK_BETA,
} from '../ai/client';
import {
  buildDedupDeckSystem,
  checkDeckRequest,
  DEDUP_DECK_SCHEMA,
  DEDUP_MAX_TOKENS,
  filterDeckVerdicts,
  formatDeckRequest,
} from '../ai/dedupJudge';
import {
  buildFormatSystem,
  FORMAT_MAX_TOKENS,
  FORMAT_SCHEMA,
  formatRequestText,
  retryRequestText,
} from '../ai/formatFix';
import {
  buildAskSystem,
  buildConceptsSystem,
  buildRecallGradeSystem,
  buildStructureSystem,
  formatCaptureIndex,
  rankTopNotes,
  type NoteDoc,
} from '../ai/prompts';
import {
  askRequestSchema,
  conceptsRequestSchema,
  extractJson,
  filterConceptSuggestions,
  jsonSchemaFor,
  recallGradeRequestSchema,
  recallGradeSchema,
  structureProposalSchema,
  structureRequestSchema,
} from '../ai/schemas';

type CreateParams = Anthropic.Messages.MessageCreateParamsNonStreaming;
type AiMessage = Anthropic.Messages.Message;
type BetaCreateParams = Anthropic.Beta.Messages.MessageCreateParamsNonStreaming;
type BetaMessage = Anthropic.Beta.Messages.BetaMessage;

export interface AiDeps {
  createMessage(env: Env, params: CreateParams): Promise<AiMessage>;
  streamMessage(
    env: Env,
    params: CreateParams,
    onText: (chunk: string) => Promise<void>,
    signal?: AbortSignal,
  ): Promise<AiMessage>;
  /**
   * The beta surface (the server-side refusal fallback of /api/ai/format).
   * Optional: a test double may leave it out, and the route then makes the
   * same call without the fallback.
   */
  createBetaMessage?(
    env: Env,
    params: BetaCreateParams,
    signal?: AbortSignal,
  ): Promise<BetaMessage>;
}

/** Production deps — the only place that actually talks to Anthropic. */
export const liveAiDeps: AiDeps = {
  async createMessage(env, params) {
    return createAiClient(env).messages.create(params);
  },
  async createBetaMessage(env, params, signal) {
    return createAiClient(env).beta.messages.create(params, signal ? { signal } : undefined);
  },
  async streamMessage(env, params, onText, signal) {
    // The signal (client disconnect) aborts the upstream Anthropic stream so
    // opus output tokens stop being billed for nobody.
    const stream = createAiClient(env).messages.stream(params, signal ? { signal } : undefined);
    for await (const event of stream) {
      if (event.type === 'content_block_delta' && event.delta.type === 'text_delta') {
        await onText(event.delta.text);
      }
    }
    return stream.finalMessage();
  },
};

/** System block with prompt caching on the stable big context (§6). */
function cachedSystem(text: string): Anthropic.Messages.TextBlockParam[] {
  return [{ type: 'text', text, cache_control: { type: 'ephemeral' } }];
}

// ─── D1 context loaders ──────────────────────────────────────────────────────

interface IndexTechnique {
  id: string;
  name: string;
  position_id: string;
  type: string | null;
  leads_to: string | null;
  trigger: string | null;
  cue: string | null;
  notes_md: string;
}
interface IndexPosition {
  id: string;
  name: string;
  kind: string;
  notes_md: string;
}

async function loadIndexRows(
  db: D1Database,
): Promise<{ positions: IndexPosition[]; techniques: IndexTechnique[] }> {
  const positions = (
    await db
      .prepare(
        'SELECT id, name, kind, notes_md FROM positions WHERE deleted_at IS NULL ORDER BY sort_order, id',
      )
      .all<IndexPosition>()
  ).results;
  const techniques = (
    await db
      .prepare(
        `SELECT id, name, position_id, type, leads_to, trigger, cue, notes_md FROM techniques
         WHERE deleted_at IS NULL ORDER BY sort_order, id`,
      )
      .all<IndexTechnique>()
  ).results;
  return { positions, techniques };
}

function formatIndex(
  positions: readonly IndexPosition[],
  techniques: readonly IndexTechnique[],
): string {
  const lines: string[] = [];
  for (const p of positions) {
    lines.push(`${p.id} — ${p.name}${p.kind === 'thematic' ? ' (thematic)' : ''}`);
    for (const t of techniques) {
      if (t.position_id === p.id) lines.push(`  ${t.id} — ${t.name}`);
    }
  }
  return lines.join('\n');
}

async function loadConcepts(db: D1Database): Promise<ConceptRow[]> {
  return (
    await db
      .prepare('SELECT * FROM concepts WHERE deleted_at IS NULL ORDER BY layer, id')
      .all<ConceptRow>()
  ).results;
}

function formatTaxonomy(concepts: readonly ConceptRow[]): string {
  return concepts
    .map((c) => {
      const flags = c.universal === 1 ? ' [universal]' : '';
      const description = c.description.trim() ? `: ${c.description.trim()}` : '';
      return `${c.id} — ${c.name} (layer ${c.layer})${flags}${description}`;
    })
    .join('\n');
}

// ─── Routes ──────────────────────────────────────────────────────────────────

/** The codes a client names in the user's words: a refusal, a cut-off answer, a fix not made. */
type AiFailureCode = 'refusal' | 'cut-off' | FormatFailureCode;

/** An AI failure's body: its message, and the code the client names. */
function aiErrorBody(failure: { message: string; code?: AiFailureCode }): {
  error: string;
  code?: AiFailureCode;
} {
  return failure.code === undefined
    ? { error: failure.message }
    : { error: failure.message, code: failure.code };
}

/** The model's fix, judged: tidied, its words checked, the advice it left, its gain. */
interface FixAnswer {
  kind: 'answer';
  /** What the model wrote (shown to it again on a retry). */
  raw: string;
  /** In the house format. */
  text: string;
  check: WordCheck;
  /** The AI-fixable advice it left. */
  left: Finding[];
  gain: boolean;
}

type FixAttempt =
  FixAnswer | { kind: 'failed'; status: 422 | 502; body: { error: string; code?: AiFailureCode } };

export function createAiRoutes(deps: AiDeps = liveAiDeps): Hono<{ Bindings: Env }> {
  const routes = new Hono<{ Bindings: Env }>();

  routes.use('*', async (c, next) => {
    if (!c.env.ANTHROPIC_API_KEY) {
      return c.json(
        { error: 'AI is not configured on this server (missing ANTHROPIC_API_KEY).' },
        503,
      );
    }
    await next();
  });

  routes.post('/structure', async (c) => {
    const parsed = structureRequestSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: 'body must be {rawText, hint?}' }, 400);
    const { rawText, hint } = parsed.data;

    const { positions, techniques } = await loadIndexRows(c.env.DB);
    const userText = hint
      ? `Hint from the user: ${hint}\n\nRaw notes to structure:\n${rawText}`
      : rawText;
    let message: AiMessage;
    try {
      message = await deps.createMessage(c.env, {
        model: MODEL_CAPTURE,
        max_tokens: CAPTURE_MAX_TOKENS,
        system: cachedSystem(buildStructureSystem(formatCaptureIndex(positions, techniques))),
        messages: [{ role: 'user', content: userText }],
        output_config: {
          format: { type: 'json_schema', schema: jsonSchemaFor('structure') },
          effort: CAPTURE_EFFORT,
        },
      });
    } catch {
      return c.json({ error: 'AI request failed — try again or convert manually.' }, 502);
    }
    const extracted = extractJson(message);
    if (!extracted.ok) return c.json(aiErrorBody(extracted), extracted.status);
    const proposal = structureProposalSchema.safeParse(extracted.value);
    if (!proposal.success) return c.json({ error: 'AI returned an invalid proposal shape.' }, 502);
    // Every capture comes back in the house format (SPEC §6, §10): layout
    // only, the duplicate checker's reading of each note unchanged — so both
    // devices, old bundles included, store what the Inbox showed.
    return c.json(formatProposalNotes(proposal.data));
  });

  routes.post('/concepts', async (c) => {
    const parsed = conceptsRequestSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success)
      return c.json({ error: 'body must be {name, notesMd, trigger?, existing}' }, 400);
    const { name, notesMd, trigger, existing } = parsed.data;

    const concepts = await loadConcepts(c.env.DB);
    const validIds = new Set(concepts.map((concept) => concept.id));
    const universalIds = new Set(
      concepts.filter((concept) => concept.universal === 1).map((concept) => concept.id),
    );

    const userText = [
      `Technique: ${name}`,
      trigger ? `Trigger: ${trigger}` : null,
      existing.length > 0 ? `Already tagged (never suggest these): ${existing.join(', ')}` : null,
      `Notes:\n${notesMd}`,
    ]
      .filter((line): line is string => line !== null)
      .join('\n');

    let message: AiMessage;
    try {
      message = await deps.createMessage(c.env, {
        model: MODEL_REASONING,
        max_tokens: AI_MAX_TOKENS,
        thinking: { type: 'adaptive' },
        system: cachedSystem(buildConceptsSystem(formatTaxonomy(concepts))),
        messages: [{ role: 'user', content: userText }],
        output_config: { format: { type: 'json_schema', schema: jsonSchemaFor('concepts') } },
      });
    } catch {
      return c.json({ error: 'AI request failed — tag concepts manually for now.' }, 502);
    }
    const extracted = extractJson(message);
    if (!extracted.ok) return c.json(aiErrorBody(extracted), extracted.status);
    // Lax length validation here (no .max) — the filter below enforces the cap,
    // so an over-eager model degrades to "keep the first 6" instead of a 502.
    const lax = z
      .object({ suggestions: z.array(conceptSuggestionSchema) })
      .safeParse(extracted.value);
    if (!lax.success) return c.json({ error: 'AI returned an invalid suggestions shape.' }, 502);
    const body: ConceptSuggestionsResponse = {
      suggestions: filterConceptSuggestions(lax.data.suggestions, validIds, universalIds, existing),
    };
    return c.json(body);
  });

  routes.post('/recall-grade', async (c) => {
    const parsed = recallGradeRequestSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return c.json({ error: 'body must be {techniqueName, notesMd, cue?, recalledText}' }, 400);
    }
    const { techniqueName, notesMd, cue, recalledText } = parsed.data;
    const userText = [
      `Technique: ${techniqueName}`,
      cue ? `Cue: ${cue}` : null,
      `Reference notes:\n${notesMd}`,
      `The user's recall attempt:\n${recalledText}`,
    ]
      .filter((line): line is string => line !== null)
      .join('\n\n');

    let message: AiMessage;
    try {
      message = await deps.createMessage(c.env, {
        model: MODEL_REASONING,
        max_tokens: AI_MAX_TOKENS,
        thinking: { type: 'adaptive' },
        system: cachedSystem(buildRecallGradeSystem()),
        messages: [{ role: 'user', content: userText }],
        output_config: { format: { type: 'json_schema', schema: jsonSchemaFor('recall-grade') } },
      });
    } catch {
      return c.json({ error: 'AI request failed — grade yourself 0-5 manually.' }, 502);
    }
    const extracted = extractJson(message);
    if (!extracted.ok) return c.json(aiErrorBody(extracted), extracted.status);
    const grade = recallGradeSchema.safeParse(extracted.value);
    if (!grade.success) return c.json({ error: 'AI returned an invalid grade shape.' }, 502);
    return c.json(grade.data);
  });

  // The deck check's judge (§7 Library "Find duplicates"): pairs of existing
  // cards that look alike, one verdict each, made safe by filterDeckVerdicts
  // (the owner's position rule wins whatever the model says).
  routes.post('/dedup', async (c) => {
    const parsed = deckRequestSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return c.json({ error: 'body must be {positions, cards, pairs}: at most 25 pairs' }, 400);
    }
    const request = parsed.data;
    const problem = checkDeckRequest(request);
    if (problem !== null) return c.json({ error: problem }, 400);
    let message: AiMessage;
    try {
      message = await deps.createMessage(c.env, {
        model: MODEL_REASONING,
        max_tokens: DEDUP_MAX_TOKENS,
        thinking: { type: 'adaptive' },
        system: cachedSystem(buildDedupDeckSystem()),
        messages: [{ role: 'user', content: formatDeckRequest(request) }],
        output_config: {
          effort: 'high',
          format: { type: 'json_schema', schema: DEDUP_DECK_SCHEMA },
        },
      });
    } catch {
      return c.json({ error: 'AI request failed — only the certain repeats were checked.' }, 502);
    }
    const extracted = extractJson(message);
    if (!extracted.ok) return c.json(aiErrorBody(extracted), extracted.status);
    const body: DeckResponse = { verdicts: filterDeckVerdicts(extracted.value, request) };
    return c.json(body);
  });

  // Check formatting's "Fix with AI" (§7 Library, §10): Claude applies a
  // card's format advice. Its version is kept only under the word rule — every
  // word, in its order (shared/notesFix.ts) — and only when it fixes advice;
  // one fresh retry says what failed, and the best version wins. The notes are
  // tidied before and after the model without the matcher's net (tidyForFix):
  // the model only has to get the judgement right, the layout is made right
  // here.
  routes.post('/format', async (c) => {
    const parsed = formatRequestSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return c.json({ error: 'body must be {name, notesMd}: notes up to 8,000 characters' }, 400);
    }
    const { name, notesMd } = parsed.data;
    const start = tidyForFix(notesMd, name);
    const todo = aiAdvice(start.advice);
    if (todo.length === 0) {
      return c.json(
        aiErrorBody({
          message: 'Nothing in these notes for the AI to fix.',
          code: 'nothing-to-fix',
        }),
        422,
      );
    }
    // Best effort: a client gone (Stop, the sheet closed) may stop the upstream
    // call too — `request.signal` fires on a disconnect only with the
    // `enable_request_signal` compatibility flag (the default from 2026-11-17;
    // wrangler.jsonc pins an earlier date). The client never writes an answer
    // it stopped waiting for either way.
    const signal = c.req.raw.signal;
    const system = cachedSystem(buildFormatSystem());

    const attempt = async (userText: string): Promise<FixAttempt> => {
      const params: CreateParams = {
        model: MODEL_NOTES,
        max_tokens: FORMAT_MAX_TOKENS,
        // Always on for Opus 5.5; sent so the fallback model thinks too.
        thinking: { type: 'adaptive' },
        system,
        messages: [{ role: 'user', content: userText }],
        output_config: {
          effort: NOTES_EFFORT,
          format: { type: 'json_schema', schema: FORMAT_SCHEMA },
        },
      };
      let message: AiMessage | BetaMessage;
      try {
        message =
          deps.createBetaMessage === undefined
            ? await deps.createMessage(c.env, params)
            : await deps.createBetaMessage(
                c.env,
                {
                  ...params,
                  betas: [NOTES_FALLBACK_BETA],
                  fallbacks: [{ model: MODEL_REASONING }],
                },
                signal,
              );
      } catch {
        return {
          kind: 'failed',
          status: 502,
          body: { error: 'AI request failed — try again, or edit the card by hand.' },
        };
      }
      const extracted = extractJson(message);
      if (!extracted.ok) {
        return { kind: 'failed', status: extracted.status, body: aiErrorBody(extracted) };
      }
      const answer = formatResponseSchema.safeParse(extracted.value);
      if (!answer.success) {
        return {
          kind: 'failed',
          status: 502,
          body: { error: 'AI returned an invalid notes shape.' },
        };
      }
      const fixed = tidyForFix(answer.data.notesMd, name);
      return {
        kind: 'answer',
        raw: answer.data.notesMd,
        text: fixed.text,
        check: keepsWords(start.text, fixed.text, name),
        left: aiAdvice(fixed.advice),
        gain: fixesAdvice(start.advice, fixed.advice),
      };
    };
    const fixedBody = (text: string): FormatResponse => ({ notesMd: text });

    const first = await attempt(formatRequestText(name, start.text, todo));
    if (first.kind === 'failed') return c.json(first.body, first.status);
    if (first.check.ok && first.gain && first.left.length === 0)
      return c.json(fixedBody(first.text));
    const second = await attempt(
      retryRequestText(name, start.text, todo, first.raw, first.check, first.left),
    );
    const answers = second.kind === 'answer' ? [first, second] : [first];
    // The version that keeps the rule and fixes the most; a tie goes to the retry.
    let best: FixAnswer | null = null;
    for (const answer of answers) {
      if (
        answer.check.ok &&
        answer.gain &&
        (best === null || answer.left.length <= best.left.length)
      ) {
        best = answer;
      }
    }
    if (best !== null) return c.json(fixedBody(best.text));
    if (answers.some((answer) => answer.check.ok)) {
      return c.json(
        aiErrorBody({ message: "The AI's version did not apply the advice.", code: 'no-gain' }),
        422,
      );
    }
    // Every version kept the words but not their shape (a title, a bold, a step).
    if (answers.every((answer) => ruleBreak(answer.check) === 'shape')) {
      return c.json(
        aiErrorBody({
          message: "The AI's version kept the words but not their shape, so it was not used.",
          code: 'changed-shape',
        }),
        422,
      );
    }
    return c.json(
      aiErrorBody({
        message: "The AI's version changed the notes' words, so it was not used.",
        code: 'changed-words',
      }),
      422,
    );
  });

  routes.post('/ask', async (c) => {
    const parsed = askRequestSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: 'body must be {question}' }, 400);
    const { question } = parsed.data;

    const { positions, techniques } = await loadIndexRows(c.env.DB);
    const positionName = new Map(positions.map((p) => [p.id, p.name]));
    const docs: NoteDoc[] = [
      ...positions
        .filter((p) => p.notes_md.trim() !== '')
        .map((p) => ({ id: p.id, title: p.name, text: p.notes_md })),
      ...techniques.map((t) => ({
        id: t.id,
        title: `${positionName.get(t.position_id) ?? t.position_id} / ${t.name}`,
        text: [t.trigger, t.cue, t.notes_md].filter((s): s is string => !!s).join('\n'),
      })),
    ];
    const top = rankTopNotes(question, docs, 8);
    const excerpts =
      top.length > 0
        ? top.map((doc) => `### ${doc.title}\n${doc.text}`).join('\n\n')
        : '(no notes matched the question keywords)';

    const params: CreateParams = {
      model: MODEL_REASONING,
      max_tokens: AI_MAX_TOKENS,
      thinking: { type: 'adaptive' },
      system: cachedSystem(buildAskSystem(formatIndex(positions, techniques))),
      messages: [
        {
          role: 'user',
          content: `Relevant excerpts from my notes:\n\n${excerpts}\n\nQuestion: ${question}`,
        },
      ],
    };

    return streamSSE(c, async (stream) => {
      // Client disconnect (locked phone, closed tab) → abort the upstream
      // Anthropic stream immediately instead of consuming it into a dead pipe.
      const controller = new AbortController();
      stream.onAbort(() => controller.abort());
      try {
        const final = await deps.streamMessage(
          c.env,
          params,
          async (chunk) => {
            await stream.writeSSE({ data: chunk });
          },
          controller.signal,
        );
        if (final.stop_reason === 'refusal') {
          await stream.writeSSE({ data: '\n\n[The AI declined this question — try rephrasing.]' });
        } else if (final.stop_reason === 'max_tokens') {
          await stream.writeSSE({ data: '\n\n[Answer truncated — ask a narrower question.]' });
        }
      } catch {
        // Never write to a dead stream — that would throw a second, unhandled
        // error out of the streaming callback.
        if (stream.aborted || controller.signal.aborted) return;
        try {
          await stream.writeSSE({ data: '\n\n[AI error — check your connection and try again.]' });
        } catch {
          /* stream already closed — nothing left to tell the client */
        }
      }
    });
  });

  return routes;
}

export const aiRoutes = createAiRoutes();
