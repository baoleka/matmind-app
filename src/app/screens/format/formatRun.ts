/**
 * Check formatting's AI runs (SPEC §7 Library → Fix with AI): one card's fix
 * — asked, checked again here (the word rule: a Worker of another version can
 * only make a fix refused, never written wrong), written through the tidy
 * writer over the card as it is now — and the two-wide pool "Fix all with AI"
 * runs them in.
 *
 * Learning note — bounded concurrency with an AbortController: two lanes take
 * the next card while the signal holds; Stop, closing the sheet and turning
 * AI off all end in the one `abort()`, and a lane never starts a card after it.
 */
import {
  appliedSummary,
  keepsWords,
  ruleBreak,
  type FormatRequest,
  type FormatResponse,
} from '../../../shared/notesFix';
import { tidyNotes, type Finding } from '../../../shared/notesFormat';
import type { TidyResult, TidySnapshot, TidyTarget } from '../../db/tidy';
import { fixFailureOf } from './formatApi';
import { aiBase, type FixError, type FormatItem } from './formatCheckLogic';

/** How many cards "Fix all with AI" sends at once. */
export const FIX_LANES = 2;

/**
 * Run `task` over `inputs`, at most `limit` at a time, starting none once
 * `signal` is aborted (those in flight finish). Resolves when every lane is
 * done; a task's rejection is its own to report, never the pool's.
 */
export async function runPool<T>(
  inputs: readonly T[],
  limit: number,
  task: (input: T) => Promise<void>,
  signal: AbortSignal,
): Promise<void> {
  let next = 0;
  const lane = async (): Promise<void> => {
    while (!signal.aborted) {
      const input = inputs[next];
      next += 1;
      if (input === undefined) return;
      await task(input).catch(() => undefined);
    }
  };
  await Promise.all(Array.from({ length: Math.max(0, Math.min(limit, inputs.length)) }, lane));
}

export type FixOutcome =
  | { kind: 'fixed'; written: TidySnapshot; remaining: Finding[]; applied: string }
  | { kind: 'failed'; error: FixError }
  /** Aborted (Stop, the sheet closed, AI turned off): nothing written, nothing to say. */
  | { kind: 'stopped' }
  /** A 401: the shell asks for the password; a run stops. */
  | { kind: 'signed-out' };

export interface FixDeps {
  ask: (body: FormatRequest, signal: AbortSignal) => Promise<FormatResponse>;
  write: (targets: readonly TidyTarget[]) => Promise<TidyResult>;
}

/** One card's fix, from the card as it is now to its written version (or why not). */
export async function fixCard(
  item: FormatItem,
  deps: FixDeps,
  signal: AbortSignal,
): Promise<FixOutcome> {
  const base = aiBase(item);
  let answer: FormatResponse;
  try {
    answer = await deps.ask({ name: item.name, notesMd: base.text }, signal);
  } catch (error) {
    if (signal.aborted) return { kind: 'stopped' };
    const failure = fixFailureOf(error);
    return failure === 'signed-out' ? { kind: 'signed-out' } : { kind: 'failed', error: failure };
  }
  // An answer that lands after a Stop is never written.
  if (signal.aborted) return { kind: 'stopped' };
  const after = answer.notesMd;
  const check = keepsWords(base.text, after, item.name);
  if (!check.ok) {
    const error = ruleBreak(check) === 'shape' ? 'changed-shape' : 'changed-words';
    return { kind: 'failed', error };
  }
  if (after === base.text) return { kind: 'failed', error: 'no-gain' };
  let result: TidyResult;
  try {
    result = await deps.write([{ id: item.key, readAt: base.readAt, before: base.text, after }]);
  } catch {
    return { kind: 'failed', error: 'stale' };
  }
  const written = result.done[0];
  if (written === undefined) return { kind: 'failed', error: 'stale' };
  const remaining = tidyNotes(after, { reviewCard: true, titles: [item.name] }).advice;
  return { kind: 'fixed', written, remaining, applied: appliedSummary(item.advice, remaining) };
}
