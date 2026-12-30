/**
 * [F8] Capture pure logic (SPEC §7 Capture, §11 share_target).
 *
 * Share-target GET params merge EXACTLY per spec rule:
 *   [title, text, url].filter(nonEmpty, dedupeSubstring).join('\n')
 * dedupe-substring: a part is dropped when it is a substring of another
 * surviving part (an Android share often repeats the title inside the text,
 * or the url inside the text — naive joining duplicates content).
 *
 * The query string is stripped via history.replaceState once the note that
 * took it in is on the device (captureDraft.ts), else at save or clear: a
 * refresh before saving brings it back either way.
 */
import { CAPTURE_TEXT_MAX_BYTES } from '../../../shared/constants';
import type { InboxSource } from '../../../shared/types';

// ─── Share-target params (§11 share_target: title / text / url) ─────────────

export interface ShareParams {
  title: string | null;
  text: string | null;
  url: string | null;
}

/** Parse ?title=&text=&url= from a location.search string; null if absent. */
export function readShareParams(search: string): ShareParams | null {
  const params = new URLSearchParams(search);
  const title = params.get('title');
  const text = params.get('text');
  const url = params.get('url');
  if (title === null && text === null && url === null) return null;
  return { title, text, url };
}

/**
 * Spec merge rule: [title, text, url] → nonEmpty → dedupe-substring → join
 * with newline. Order is preserved for survivors; when a later part contains
 * an earlier one, the shorter earlier part is dropped (superseded).
 */
export function mergeShareText(params: ShareParams): string {
  const raw = [params.title, params.text, params.url];
  const parts = raw.map((part) => (part ?? '').trim()).filter((part) => part !== '');
  const kept: string[] = [];
  for (const part of parts) {
    if (kept.some((existing) => existing.includes(part))) continue; // duplicate or substring
    // This part supersedes any shorter kept part it contains.
    const survivors = kept.filter((existing) => !part.includes(existing));
    survivors.push(part);
    kept.length = 0;
    kept.push(...survivors);
  }
  return kept.join('\n');
}

/**
 * Merge incoming text (share params, imported file) into the current draft
 * without duplicating: substring in either direction collapses to the longer
 * text. Idempotent — safe under StrictMode double-effects.
 */
export function mergeIntoDraft(draft: string, incoming: string): string {
  const add = incoming.trim();
  if (add === '') return draft;
  // trimEnd strips what `\s` matches, in one pass: a `\s+$` search re-read a
  // long run of spaces from each of its spaces (quadratic).
  const base = draft.trimEnd();
  if (base === '') return add;
  if (base.includes(add)) return draft;
  if (add.includes(base.trim())) return add;
  return `${base}\n${add}`;
}

// ─── File import (§7: .md / .txt / .docx via mammoth) ───────────────────────

export type ImportKind = 'text' | 'docx';

/** Map a picked file name to how we read it; null = unsupported. */
export function importKind(fileName: string): ImportKind | null {
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.md') || lower.endsWith('.txt')) return 'text';
  if (lower.endsWith('.docx')) return 'docx';
  return null;
}

// ─── Size (§7: a note must fit its inbox row) ───────────────────────────────

/**
 * Whether a note is past CAPTURE_TEXT_MAX_BYTES of UTF-8 — half of D1's row
 * limit, a margin for the AI proposal stored on the same inbox row. Capture
 * refuses it up front: past D1's own limit the note's write could never sync
 * (SPEC §4.3). UTF-8 needs at most 3 bytes per UTF-16 unit, so a usual note
 * is never encoded.
 */
export function captureTooLong(text: string): boolean {
  if (text.length * 3 <= CAPTURE_TEXT_MAX_BYTES) return false;
  return new TextEncoder().encode(text).length > CAPTURE_TEXT_MAX_BYTES;
}

// ─── Inbox source resolution (§3: typed | share | import) ───────────────────

/** Most-specific contributor wins: import > share > typed. */
export function resolveSource(hadShare: boolean, hadImport: boolean): InboxSource {
  if (hadImport) return 'import';
  if (hadShare) return 'share';
  return 'typed';
}
