/**
 * The deck check's calls (SPEC §6 `POST /api/ai/dedup`, §5 `/api/dedup/keep`):
 * the AI judge of "Find duplicates" and the owner's "Keep both" pairs. Kept
 * out of api/client.ts so the matcher and these schemas load with the deck
 * check's lazy sheet, never in the app's entry chunk.
 */
import { apiJson } from '../../api/client';
import {
  deckResponseSchema,
  keepPairsResponseSchema,
  type DeckRequest,
  type DeckResponse,
  type KeepPair,
  type KeepPairsPatch,
} from '../../../shared/deckCheck';
import { loadKeptPairsCache, saveKeptPairsCache } from './deckMemory';

/** One verdict per pair of cards that look alike. */
export function apiAiDedupDeck(body: DeckRequest, signal?: AbortSignal): Promise<DeckResponse> {
  return apiJson('/api/ai/dedup', deckResponseSchema, {
    method: 'POST',
    body,
    ...(signal ? { signal } : {}),
  });
}

/** The pairs the owner kept apart: never asked again. */
export async function apiGetKeepPairs(signal?: AbortSignal): Promise<KeepPair[]> {
  const body = await apiJson('/api/dedup/keep', keepPairsResponseSchema, {
    ...(signal ? { signal } : {}),
  });
  return body.pairs;
}

/** Add or remove kept pairs; returns the pairs as stored now (and keeps them on the device). */
export async function apiPatchKeepPairs(patch: KeepPairsPatch): Promise<KeepPair[]> {
  const body = await apiJson('/api/dedup/keep', keepPairsResponseSchema, {
    method: 'PUT',
    body: patch,
  });
  saveKeptPairsCache(body.pairs);
  return body.pairs;
}

/** How long a check waits for the kept pairs before it uses the ones on the device. */
export const KEEP_PAIRS_WAIT_MS = 8_000;

/**
 * The kept pairs for a check: the server's (kept on the device too), or,
 * when it cannot be reached within `KEEP_PAIRS_WAIT_MS` (a gym's hanging
 * network), the ones it last sent. An abort of `signal` still throws.
 */
export async function keptPairsForCheck(signal?: AbortSignal): Promise<KeepPair[]> {
  // Read when asked: an abort lands while the request is out.
  const aborted = (): boolean => signal?.aborted === true;
  if (aborted()) throw signal?.reason ?? new Error('aborted');
  const controller = new AbortController();
  const stop = (): void => controller.abort();
  const timer = setTimeout(stop, KEEP_PAIRS_WAIT_MS);
  signal?.addEventListener('abort', stop, { once: true });
  try {
    const pairs = await apiGetKeepPairs(controller.signal);
    saveKeptPairsCache(pairs);
    return pairs;
  } catch (error) {
    if (aborted()) throw error;
    return loadKeptPairsCache();
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', stop);
  }
}
