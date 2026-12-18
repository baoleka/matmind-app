/**
 * Every off-mat write from the screen goes through here: it runs, and a
 * failure says so in a toast (and lets the control drop its optimistic value)
 * instead of failing silently — drafts flushed from the screen as well.
 */
import { registerOffmatFlushReporter } from '../../db/offmat';
import { toast } from '../../ui/kit/Toast';

export const SAVE_FAILED = 'Not saved. Try again.';
/** A typed draft its rule refused (dropped): in practice text past the field's limit. */
export const SAVE_REFUSED = 'Not saved: too long for this field.';

// The drafts' reporter: every flush that did not save says so, awaited or not
// — the rest timer, a field going away, a week change, the page hiding (max
// review run 2, offmat.ts:298). Registered once this module loads, which every
// field that drafts imports: a draft outlives its screen, so must its toast.
registerOffmatFlushReporter((failure) => {
  toast(failure === 'refused' ? SAVE_REFUSED : SAVE_FAILED, { kind: 'error' });
});

export function runOffmatWrite(write: Promise<unknown>, onError?: () => void): void {
  write.catch((error: unknown) => {
    console.warn('off-mat write failed', error);
    onError?.();
    toast(SAVE_FAILED, { kind: 'error' });
  });
}

/**
 * A drafts flush from the screen (a blur, a field going away). Its toast is
 * the reporter's above, like every flush's — the draft is kept and tries
 * again by itself (db/offmat.ts).
 */
export function runOffmatFlush(flush: Promise<boolean>): void {
  void flush;
}
