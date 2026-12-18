/**
 * The effects only a lazy mode slice asks for (Phase 2 spec §5.5): grades and
 * rehearsals on their way to the repo, the grade ripple, the bloom marks, the
 * toast of a rehearsal that offers something.
 *
 * They are the other half of `createEffectRunner` (effects.ts), apart from it so
 * that none of it weighs on the map's first load: store/modeSlices.ts registers
 * it together with the slices, so whatever can ask for one has brought it along.
 *
 * Grades go through `repo.recordReview` ONLY (one `review/recorded` per write,
 * stamped with its `gradeSeq`; a batch is sequential with one `reviews/recorded`
 * after each write), rehearsals through `repo.recordRehearsal('chain', …)`. A
 * grade the repo refuses (`NotAReviewCardError`: no longer a review card, SPEC
 * §3) is reported as `refused`, never as a failed write. Every answer from a
 * write is dispatched from a promise reaction — never inside the `dispatch` that
 * asked for it, even when the write throws synchronously. The ripple is purely
 * visual: skipped under reduced motion or while three blooms play ("bloom
 * wins", spec §5.3).
 */
import { getDb } from '../../../db/dexie';
import { NotAReviewCardError, recordRehearsal, recordReview } from '../../../db/repo';
import type { ToastOptions } from '../../../ui/kit/Toast';
import type { EffectDeps, EffectRoot, EffectTimers } from '../effects';
import type { GraphEffect } from '../graphStore';
import { BLOOM } from '../learn/bloom';
import { putMarks } from '../learn/marksRepo';
import { rippleSchedule } from '../learn/ripple';
import { runRipple } from '../motion/ripple';

export type ModeEffect = Extract<
  GraphEffect,
  {
    kind:
      | 'recordRehearsal'
      | 'recordReview'
      | 'recordReviews'
      | 'ripple'
      | 'persistMarks'
      | 'toastAction';
  }
>;

/** What the runner lends: its dependencies, and what `dispose()` ends. */
export interface EffectHost {
  deps: EffectDeps;
  timers: EffectTimers;
  toast(message: string, options?: ToastOptions): void;
  root(): EffectRoot | null;
  disposed(): boolean;
  /** A timer `dispose()` clears. */
  later(fn: () => void, ms: number): void;
}

/**
 * Call `write` now, turning a synchronous throw into a rejection: whatever it
 * answers is then always handled in a promise reaction, after the `dispatch`
 * that asked for it has returned.
 */
function attempt<T>(write: () => Promise<T>): Promise<T> {
  try {
    return write();
  } catch (error) {
    return Promise.reject(error instanceof Error ? error : new Error(String(error)));
  }
}

export function runModeEffect(effect: ModeEffect, host: EffectHost): void {
  const { deps, timers, toast, disposed } = host;
  const review = deps.recordReview ?? recordReview;
  switch (effect.kind) {
    case 'recordRehearsal': {
      const { durationS, techniqueId = null } = effect;
      const log = (): Promise<unknown> =>
        deps.recordRehearsal === undefined
          ? recordRehearsal('chain', durationS, techniqueId)
          : deps.recordRehearsal(durationS, techniqueId);
      void attempt(log).then(
        () => {
          if (!disposed()) toast('Rehearsal logged');
        },
        () => {
          if (!disposed()) toast('Could not log the rehearsal', { kind: 'error' });
        },
      );
      return;
    }

    case 'recordReview': {
      const { seq, techniqueId, quality } = effect;
      // Two-argument `then`: a throw inside the success dispatch must not be
      // reported as a failed write.
      void attempt(() => review(techniqueId, quality)).then(
        (outcome) => {
          if (disposed()) return;
          deps.dispatch({
            type: 'review/recorded',
            seq,
            id: techniqueId,
            ok: true,
            quality,
            advanced: outcome.advanced,
            nextReview: outcome.nextReview,
          });
        },
        (error: unknown) => {
          if (disposed()) return;
          // A refusal (no longer a review card, SPEC §3) is not a failed write.
          const refused = error instanceof NotAReviewCardError;
          deps.dispatch({ type: 'review/recorded', seq, id: techniqueId, ok: false, refused });
        },
      );
      return;
    }

    case 'recordReviews': {
      const { seq, items } = effect;
      // Sequential, one report per write, in step order: the summary shows
      // progress ("3 / 5") and a failure never stops the rest of the batch.
      void (async () => {
        let done = 0;
        let advanced = 0;
        let failed = 0;
        let refused = 0;
        for (const item of items) {
          let ok = true;
          try {
            const outcome = await attempt(() => review(item.techniqueId, item.quality));
            if (outcome.advanced) advanced += 1;
          } catch (error) {
            // A refusal (no longer a review card, SPEC §3) is counted apart from a failure.
            if (error instanceof NotAReviewCardError) refused += 1;
            else failed += 1;
            ok = false;
          }
          done += 1;
          if (disposed()) continue;
          deps.dispatch({
            type: 'reviews/recorded',
            seq,
            done,
            total: items.length,
            advanced,
            failed,
            refused,
            lastId: item.techniqueId,
            lastOk: ok,
          });
        }
      })();
      return;
    }

    case 'ripple': {
      if (deps.reduced() || deps.getState().blooms.size >= BLOOM.cap) return;
      const { waves, tone } = effect;
      host.later(() => {
        const root = host.root();
        const ring = deps.runRipple ?? runRipple;
        if (root !== null) ring(root, rippleSchedule(waves, false), tone, timers);
      }, effect.delayMs ?? 0);
      return;
    }

    case 'persistMarks': {
      const { ids, seeded } = effect;
      const put = (): Promise<void> =>
        deps.marks === undefined
          ? putMarks(ids, seeded, deps.db ?? getDb(), deps.nowIso())
          : deps.marks.put(ids, seeded);
      // The next bake retries a failure.
      void attempt(put).catch(() => undefined);
      return;
    }

    case 'toastAction': {
      const { action } = effect;
      toast(effect.message, {
        actionLabel: effect.label,
        onAction: () => {
          if (!disposed()) deps.dispatch(action);
        },
        duration: effect.ms,
      });
      return;
    }
  }
}
