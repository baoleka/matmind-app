/**
 * Discarding a note and bringing it back (SPEC §7 Inbox): nothing is lost
 * either way, so neither asks first. Discard says it with an Undo; the note
 * also waits in the Inbox's "Discarded" list, with the AI's proposal if it had
 * one. Each answers whether it was saved, and says so when it was not.
 */
import { discardInboxItem, restoreInboxItem } from '../../db/repo';
import { toast } from '../../ui/kit/Toast';
import { INBOX_COPY } from './inboxCopy';

/** Long enough to read the list and see what left it. */
const UNDO_MS = 8000;

async function saved(write: Promise<void>): Promise<boolean> {
  try {
    await write;
    return true;
  } catch {
    toast(INBOX_COPY.saveFailed, { kind: 'error' });
    return false;
  }
}

export async function restoreNote(id: string): Promise<boolean> {
  const done = await saved(restoreInboxItem(id));
  if (done) toast(INBOX_COPY.restored, { kind: 'success' });
  return done;
}

export async function discardNote(id: string): Promise<boolean> {
  const done = await saved(discardInboxItem(id));
  if (done) {
    toast(INBOX_COPY.discardedToast, {
      // Two notes discarded in a row: each its own Undo.
      key: `discard:${id}`,
      duration: UNDO_MS,
      actionLabel: INBOX_COPY.undo,
      onAction: () => void restoreNote(id),
    });
  }
  return done;
}
