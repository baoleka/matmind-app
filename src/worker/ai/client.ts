/**
 * Anthropic client factory + model constants (SPEC §6).
 * Facts verified against the API reference — do not "correct" from memory:
 * opus: no temperature/top_p/top_k/budget_tokens; thinking {type:'adaptive'}.
 * haiku 5.5: adaptive thinking on by default — no budget_tokens, no
 * non-default sampling parameters, no assistant prefill (each a 400).
 */
import Anthropic from '@anthropic-ai/sdk';

/**
 * Capture structuring (fast, cheap). Haiku 5.5 since the dedup eval
 * (2026-10-21: 59/60 cases right against Haiku 4.5's 55/60).
 */
export const MODEL_CAPTURE = 'claude-haiku-5-5';
/** Concept suggestions, recall grading, ask (reasoning). */
export const MODEL_REASONING = 'claude-opus-4-8';

/** max_tokens for the three JSON endpoints (§6). */
export const AI_MAX_TOKENS = 4096;

/** max_tokens for capture structuring: room for Haiku 5.5's thinking and the JSON. */
export const CAPTURE_MAX_TOKENS = 16_000;

/** Capture structuring's effort: what the dedup eval measured (Haiku 5.5's default), pinned. */
export const CAPTURE_EFFORT = 'medium' as const;

/**
 * Check formatting's "Fix with AI" (`/api/ai/format`; owner decision
 * 2026-11-03). Opus 5.5: thinking is always on — `{type: 'disabled'}` and
 * `budget_tokens` are 400s, and so is a sampling parameter — so effort is the
 * control. Its default is 'medium' (Opus 5's was 'high'), pinned here; the
 * eval (`npm run eval:format -- --effort high`) measures the level above.
 */
export const MODEL_NOTES = 'claude-opus-5-5';
export const NOTES_EFFORT = 'medium' as const;

/**
 * The server-side refusal fallback (beta, the array form the SDK types): a
 * fix the model declines is run again on `MODEL_REASONING` inside the same
 * call, which runs without Opus 5.5's thinking blocks (they bind to it).
 */
export const NOTES_FALLBACK_BETA = 'server-side-fallback-2026-06-01';

export function createAiClient(env: Env): Anthropic {
  return new Anthropic({ apiKey: env.ANTHROPIC_API_KEY, maxRetries: 1 });
}
