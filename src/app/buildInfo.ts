/**
 * Which build this bundle is, for Settings → About ("am I on the latest?").
 *
 * `vite.config.ts` stamps it at build time (`define: { __APP_BUILD__ }`): the
 * git short sha (`-dirty` when the tree had uncommitted changes) and that
 * commit's date. The COMMIT date, not the build time: the same commit always
 * builds the same bytes, so a rebuild with no code change never makes the
 * service worker offer a "New version ready" that changes nothing.
 *
 * Read through `typeof`, so a bundle without the stamp (a build outside git)
 * still renders: the stamp itself says `unknown` then.
 */
import { COPY_LOCALE } from '../shared/when';

export interface BuildInfo {
  /** Git short sha, `-dirty` for an uncommitted tree; `unknown` outside git. */
  readonly sha: string;
  /** The commit's date (ISO 8601), or null outside git. */
  readonly committedAt: string | null;
}

declare const __APP_BUILD__: BuildInfo;

export const BUILD: BuildInfo =
  typeof __APP_BUILD__ !== 'undefined' ? __APP_BUILD__ : { sha: 'unknown', committedAt: null };

/** "29 Sept 2026, 21:37" in the device's time zone; null without a date. */
export function buildDateLabel(iso: string | null): string | null {
  if (iso === null) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleString(COPY_LOCALE, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}
