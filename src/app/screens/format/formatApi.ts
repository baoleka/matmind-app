/**
 * Check formatting's AI call (SPEC §6 `POST /api/ai/format`, §7 Library →
 * Fix with AI): one card's notes with their advice applied. Kept out of
 * api/client.ts so the word rule and these schemas load with the format
 * check's lazy sheet, never in the app's entry chunk (§13).
 */
import { apiJson, isApiError, isSignInRejection } from '../../api/client';
import {
  formatResponseSchema,
  type FormatRequest,
  type FormatResponse,
} from '../../../shared/notesFix';

/** The card's notes, fixed by the AI under the word rule (the Worker checked it). */
export function apiAiFormat(body: FormatRequest, signal?: AbortSignal): Promise<FormatResponse> {
  return apiJson('/api/ai/format', formatResponseSchema, {
    method: 'POST',
    body,
    ...(signal ? { signal } : {}),
  });
}

/** Why a fix did not come back, in the terms the sheet speaks. */
export type FixFailure =
  /** A 401: the shell asks for the password; nothing to say on the card. */
  | 'signed-out'
  | 'refusal'
  | 'cut-off'
  | 'changed-words'
  /** The words kept, not their shape (a title, a bold, a step). */
  | 'changed-shape'
  | 'no-gain'
  /** Offline, a server error, no key, an answer of the wrong shape. */
  | 'unreachable';

/** The failure a call ended in (the Worker's `code`, else what kind of error it is). */
export function fixFailureOf(error: unknown): FixFailure {
  if (isSignInRejection(error)) return 'signed-out';
  if (!isApiError(error)) return 'unreachable';
  let code: unknown = null;
  try {
    const body: unknown = JSON.parse(error.body ?? '');
    if (typeof body === 'object' && body !== null && 'code' in body) {
      code = (body as { code: unknown }).code;
    }
  } catch {
    return 'unreachable';
  }
  switch (code) {
    case 'refusal':
    case 'cut-off':
    case 'changed-words':
    case 'changed-shape':
    case 'no-gain':
      return code;
    // The Worker read the notes as having nothing it fixes: no better version.
    case 'nothing-to-fix':
      return 'no-gain';
    default:
      return 'unreachable';
  }
}
