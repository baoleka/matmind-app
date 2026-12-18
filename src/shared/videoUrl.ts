/**
 * The url rule every stored video link meets (SPEC §3 media): an http(s)
 * url on a DNS host, without credentials, at most VIDEO_URL_MAX characters.
 *
 * The Worker checks every pushed media row with it (`worker/db.ts`
 * `serverRuleProblem`, and the seed import); the shared push schema checks
 * a row's shape only, so an older client never refuses its own write of a
 * newer, wider row. The parser (video.ts) builds on `toVideoUrl`. On a
 * stored url — the parser's canonical output — the rule agrees with
 * `parseVideoUrl(url) !== null` (pinned by tests/video.test.ts).
 *
 * The rule may widen (the Worker is always the newest version) but never
 * narrow: every version re-pushes the rows it reorders, deletes or merges.
 */

/** The longest raw paste AND canonical url accepted. May never narrow. */
export const VIDEO_URL_MAX = 4096;

const SCHEME_RE = /^[a-zA-Z][a-zA-Z0-9+.-]*:/;
const IPV4_RE = /^\d+\.\d+\.\d+\.\d+$/;

/**
 * A dotted DNS name whose last label has a letter: never an IP literal or a
 * single label. The URL parser reads a time typed in the link box ("1.30",
 * "90") as an IPv4 address, so this is also what keeps it from being stored.
 */
function isDnsHost(hostname: string): boolean {
  if (hostname.startsWith('[') || IPV4_RE.test(hostname)) return false;
  const labels = hostname.replace(/\.$/, '').split('.');
  const tld = labels[labels.length - 1] ?? '';
  return labels.length >= 2 && labels.every((label) => label !== '') && /[a-z]/.test(tld);
}

/**
 * A trimmed paste as a URL this app can hold, or null. Scheme-less input
 * ("youtu.be/…") gets https; only http(s) gets through.
 */
export function toVideoUrl(trimmed: string): URL | null {
  const withScheme = SCHEME_RE.test(trimmed) ? trimmed : `https://${trimmed}`;
  let url: URL;
  try {
    url = new URL(withScheme);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  if (url.username !== '' || url.password !== '') return null;
  return isDnsHost(url.hostname) ? url : null;
}

/** Whether a media row's url can be stored (the Worker's check). */
export function isStorableVideoUrl(raw: string): boolean {
  const trimmed = raw.trim();
  if (trimmed === '' || trimmed.length > VIDEO_URL_MAX) return false;
  const url = toVideoUrl(trimmed);
  return url !== null && url.href.length <= VIDEO_URL_MAX;
}
