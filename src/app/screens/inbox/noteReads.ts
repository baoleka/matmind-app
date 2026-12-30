/**
 * The notes the AI is reading (SPEC §7 Inbox). A read goes on when its note is
 * left: the list says so on its row, the note when it is opened again, and
 * asking once more meanwhile asks nothing — the same read would be paid twice.
 * One that failed waits here with why, until the next try. In memory: a reload
 * ends the request itself.
 */
import { useSyncExternalStore } from 'react';
import type { InboxItemRow } from '../../../shared/types';
import { aiFailureKind, apiAiStructure, isSignInRejection } from '../../api/client';
import { proposeInboxItem } from '../../db/repo';
import { syncBeforeAi } from '../../sync/syncBeforeAi';

/** Why a read gave nothing; null for a reason the server did not name. */
export type ReadFailure = ReturnType<typeof aiFailureKind>;

export type NoteRead = { status: 'reading' } | { status: 'failed'; why: ReadFailure };

/** How a read ended. Stopped: by the caller, or by a sign-in, which says why itself (§5 "401"). */
export type ReadEnd =
  { status: 'stored' } | { status: 'stopped' } | { status: 'failed'; why: ReadFailure };

const reads = new Map<string, NoteRead>();
const listeners = new Set<() => void>();

function put(id: string, read: NoteRead | null): void {
  if (read === null) reads.delete(id);
  else reads.set(id, read);
  for (const fn of listeners) fn();
}

function subscribe(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

export function useNoteRead(id: string): NoteRead | null {
  return useSyncExternalStore(
    subscribe,
    () => reads.get(id) ?? null,
    () => null,
  );
}

/**
 * Has the AI read `note` and stores what it proposes. Never rejects. `signal`
 * stops it: nothing is stored after it, except by a write already under way,
 * and the note is free at once, not when what it waited for has come.
 */
export async function readNote(
  note: Pick<InboxItemRow, 'id' | 'raw_text'>,
  signal?: AbortSignal,
): Promise<ReadEnd> {
  if (reads.get(note.id)?.status === 'reading') return { status: 'stopped' };
  const isStopped = (): boolean => signal?.aborted === true;
  const mine: NoteRead = { status: 'reading' };
  /** This read is over; a later one of the same note is not. */
  const over = (failure: NoteRead | null): void => {
    if (reads.get(note.id) === mine) put(note.id, failure);
  };
  const stop = (): void => over(null);
  put(note.id, mine);
  signal?.addEventListener('abort', stop);
  let end: ReadEnd = { status: 'stopped' };
  try {
    // The AI's index is read from D1: this device's new cards go first.
    await syncBeforeAi();
    if (isStopped()) return end;
    const proposal = await apiAiStructure({ rawText: note.raw_text }, signal);
    if (isStopped()) return end;
    await proposeInboxItem(note.id, JSON.stringify(proposal));
    if (!isStopped()) end = { status: 'stored' };
  } catch (error) {
    if (!isStopped() && !isSignInRejection(error)) {
      end = { status: 'failed', why: aiFailureKind(error) };
    }
  } finally {
    signal?.removeEventListener('abort', stop);
    over(end.status === 'failed' ? end : null);
  }
  return end;
}
