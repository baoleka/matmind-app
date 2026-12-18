/**
 * Editing an attached video's label and start (SPEC §7 Video). A module of
 * its own, loaded with the video UI only: repo.ts sits in a chunk the graph
 * loads (§13).
 *
 * The start lives inside the stored url (shared/video.ts), so a start edit
 * takes the url, provider and provider_id from the parser, fed the stored
 * url; a label edit keeps the url verbatim. Each edit is ONE transaction over
 * media and the outbox, written at an instant strictly after the row as this
 * device holds it: never older than, or tied with, what it replaced here.
 * Against the server, plain last-write-wins: an edit the other device stored
 * with a later instant wins (this one goes to revisions, with a conflict
 * toast), one stored with an earlier instant loses to it (max review run 2,
 * media.ts:9).
 *
 * Pending edits are NOT coalesced (unlike off-mat entries): media keeps
 * revisions (§4), and a coalesced op's base would be a url the server never
 * stored — a false conflict, and an "edit overwritten" toast.
 */
import { instantAfter } from '../../shared/instant';
import type { MediaRow, MutationRow } from '../../shared/types';
import { canStart, normalizeStart, parseVideoUrl } from '../../shared/video';
import { notifyLocalMutation } from '../sync/engine';
import { getDb } from './dexie';
import { queueInTxn } from './repo';

export interface MediaEdit {
  /** The label, trimmed; '' shows the site's default label. */
  title?: string;
  /** Whole seconds; null or 0 = from the beginning. */
  startSeconds?: number | null;
}

/** 'gone': no live row with that id; 'unchanged': nothing to write. */
export type MediaEditResult = 'saved' | 'unchanged' | 'gone';

function withoutSeq(row: MediaRow): MutationRow<'media'> {
  const copy: MediaRow = { ...row };
  delete copy.updated_seq;
  return copy;
}

/**
 * The row an edit writes, or null when it changes nothing. Throws a
 * RangeError, before anything is written, for a start the link can't hold:
 * an Instagram or other link, a url this version can't read, or a start that
 * would make the url too long.
 */
export function planMediaEdit(
  existing: MediaRow,
  edit: MediaEdit,
  at: string,
): MutationRow<'media'> | null {
  let next = { url: existing.url, provider: existing.provider, providerId: existing.provider_id };
  if (edit.startSeconds !== undefined) {
    const start = normalizeStart(edit.startSeconds);
    const current = parseVideoUrl(existing.url);
    if (current === null || !canStart(current.provider)) {
      if (start !== null) throw new RangeError('this link cannot start at a time');
    } else if (start !== current.startSeconds) {
      const timed = parseVideoUrl(existing.url, { start });
      if (timed === null) throw new RangeError('this start makes the link too long');
      next = { url: timed.canonicalUrl, provider: timed.provider, providerId: timed.providerId };
    }
  }
  const title = edit.title === undefined ? existing.title : edit.title.trim();
  if (next.url === existing.url && title === existing.title) return null;
  return {
    ...withoutSeq(existing),
    url: next.url,
    provider: next.provider,
    provider_id: next.providerId,
    title,
    updated_at: at,
  };
}

const nowIso = (): string => new Date().toISOString();

/** Edit one video's label and/or start (a RangeError rejects a start it can't hold). */
export async function editMedia(
  id: string,
  edit: MediaEdit,
  clock: () => string = nowIso,
): Promise<MediaEditResult> {
  const db = getDb();
  const result = await db.transaction(
    'rw',
    [db.media, db.outbox],
    async (): Promise<MediaEditResult> => {
      const existing = await db.media.get(id);
      if (existing === undefined || existing.deleted_at !== null) return 'gone';
      const at = instantAfter(clock(), existing.updated_at);
      const row = planMediaEdit(existing, edit, at);
      if (row === null) return 'unchanged';
      await queueInTxn(db, 'media', id, row, at);
      return 'saved';
    },
  );
  if (result === 'saved') notifyLocalMutation();
  return result;
}
