/**
 * Video link parsing (SPEC §3 media). Pure and dependency-free (its one
 * import, videoUrl.ts, is too) — used by the client UI: paste, share-target
 * detection, card rendering, the media edit writer. The Worker checks
 * stored urls with videoUrl.ts's rule alone.
 *
 * Only the canonical url is meaningful in storage (`provider` / `provider_id`
 * are informational). The url CARRIES the start time — YouTube `&t=`, Drive
 * `t=`, a file's `#t=` media fragment — and every card derives its player and
 * start from it again at render time, so a parser fix applies retroactively
 * to stored rows.
 *
 * Providers: youtube, drive and file play in the card; instagram and any
 * other http(s) `link` open in a new tab. A known site's broken form (a
 * cut-off YouTube id, say) is still a `link` here, so what can be stored never
 * depends on id formats; `checkVideoUrl` names the problem for the add form.
 *
 * Compatibility: the accept rule (videoUrl.ts: an http(s) url on a DNS host,
 * without credentials, at most VIDEO_URL_MAX characters) may never narrow.
 * Every version re-pushes stored rows when it reorders, deletes or merges
 * them.
 */
import { toVideoUrl, VIDEO_URL_MAX } from './videoUrl';

export { VIDEO_URL_MAX };

export const VIDEO_PROVIDERS = ['youtube', 'instagram', 'drive', 'file', 'link'] as const;
export type VideoProvider = (typeof VIDEO_PROVIDERS)[number];

/** The latest start a link can hold: 23:59:59. */
export const START_MAX_SECONDS = 86_399;

/** Direct video files the browser's own player is asked to play. */
export const VIDEO_FILE_EXTENSIONS = ['mp4', 'm4v', 'webm', 'mov', 'ogv'] as const;

export interface ParsedVideo {
  provider: VideoProvider;
  /**
   * The video whatever its start: YouTube id, Instagram shortcode, Drive file
   * id, or (file / link) the url without its start.
   */
  providerId: string;
  /** Normalized url: what gets stored (media.url) and opened; carries the start. */
  canonicalUrl: string;
  /** Whole seconds ≥ 1; null = from the beginning, or the site can't start at a time. */
  startSeconds: number | null;
  /** Lowercase host without a leading `www.` / `m.` ("tiktok.com"). */
  host: string;
  /** In-card iframe player: youtube-nocookie (with its start) or Drive /preview. */
  embedUrl: string | null;
  /** In-card `<video>` src (file only): the canonical url, its `#t=` a media fragment. */
  fileUrl: string | null;
  /** i.ytimg.com thumbnail (YouTube only). */
  thumbnailUrl: string | null;
}

/** `start`: a number sets it, null clears it, leaving it out keeps the link's own. */
export interface VideoParseOptions {
  start?: number | null;
}

export type VideoUrlProblem =
  'empty' | 'not-a-link' | 'too-long' | 'youtube-id' | 'instagram-code' | 'drive-id';

export type VideoUrlCheck =
  { ok: true; video: ParsedVideo } | { ok: false; problem: VideoUrlProblem };

// ─── Provider rules ──────────────────────────────────────────────────────────

const YT_HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'music.youtube.com',
  'youtube-nocookie.com',
  'www.youtube-nocookie.com',
]);

/** Path prefixes whose next segment is the video id: /shorts/<id> etc. */
const YT_PATH_KINDS = new Set(['shorts', 'embed', 'live', 'v']);

const YT_ID_RE = /^[A-Za-z0-9_-]{11}$/;

const IG_HOSTS = new Set(['instagram.com', 'www.instagram.com', 'm.instagram.com']);

/** Post kinds; 'reels' is normalized to 'reel' in the canonical URL. */
const IG_PATH_KINDS = new Set(['reel', 'reels', 'p', 'tv']);

const IG_CODE_RE = /^[A-Za-z0-9_-]+$/;

const DRIVE_HOSTS = new Set(['drive.google.com', 'docs.google.com']);

const DRIVE_ID_RE = /^[A-Za-z0-9_-]{20,128}$/;

/** Older Drive files need their `resourcekey` to open at all, so it is kept. */
const RESOURCE_KEY_RE = /^[A-Za-z0-9_-]{1,256}$/;

const FILE_PATH_RE = new RegExp(`\\.(?:${VIDEO_FILE_EXTENSIONS.join('|')})$`, 'i');

/**
 * Hosts whose links are pages (a share page, a player), not the file itself,
 * plus the sites parsed above. A file link on any of them is a plain link.
 */
const NOT_FILE_HOSTS = [
  'dropbox.com',
  'onedrive.live.com',
  '1drv.ms',
  'sharepoint.com',
  'github.com',
  'gitlab.com',
  'box.com',
  'icloud.com',
  'google.com',
  'youtube.com',
  'youtu.be',
  'youtube-nocookie.com',
  'instagram.com',
];

// ─── Start times ─────────────────────────────────────────────────────────────

/** The sites whose player can open at a time (the "Start at" box). */
export function canStart(provider: string): boolean {
  return provider === 'youtube' || provider === 'drive' || provider === 'file';
}

/** Whole seconds 1..START_MAX_SECONDS, else null ("from the beginning"). */
export function normalizeStart(seconds: number | null | undefined): number | null {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds)) return null;
  const whole = Math.floor(seconds);
  return whole >= 1 && whole <= START_MAX_SECONDS ? whole : null;
}

const UNITS_RE = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+(?:\.\d+)?)s?)?$/;
const CLOCK_RE = /^(\d+):(\d{1,2})(?::(\d{1,2}))?(?:\.\d+)?$/;

/** m:ss or h:mm:ss as seconds; null when a minutes or seconds field is 60+. */
function clockSeconds(
  first: string | undefined,
  second: string | undefined,
  third: string | undefined,
): number | null {
  if (first === undefined || second === undefined) return null;
  const a = Number(first);
  const b = Number(second);
  if (third === undefined) return b < 60 ? a * 60 + b : null;
  const c = Number(third);
  return b < 60 && c < 60 ? a * 3600 + b * 60 + c : null;
}

/**
 * A start written in a link: 90 · 90s · 90.7 · 1m30 · 1m30s · 1h2m3s · 1:30 ·
 * 01:02:03 · npt:90 · a media-fragment range "90,120" (its start).
 */
export function parseStartParam(value: string): number | null {
  let text = value.trim().toLowerCase();
  if (text.startsWith('npt:')) text = text.slice(4);
  const comma = text.indexOf(',');
  if (comma !== -1) text = text.slice(0, comma);
  if (text === '') return null;
  const clock = CLOCK_RE.exec(text);
  if (clock !== null) return normalizeStart(clockSeconds(clock[1], clock[2], clock[3]));
  const units = UNITS_RE.exec(text);
  if (units === null) return null;
  const [, hours, minutes, seconds] = units;
  return normalizeStart(
    Number(hours ?? 0) * 3600 + Number(minutes ?? 0) * 60 + Number(seconds ?? 0),
  );
}

/** The options' start when given (null clears), else the link's own. */
function resolveStart(
  options: VideoParseOptions | undefined,
  fromLink: () => number | null,
): number | null {
  if (options?.start !== undefined) return normalizeStart(options.start);
  return fromLink();
}

function queryStart(url: URL, ...keys: string[]): number | null {
  for (const key of keys) {
    const value = url.searchParams.get(key);
    if (value !== null) return parseStartParam(value);
  }
  return null;
}

function fragmentStart(url: URL): number | null {
  if (url.hash.length <= 1) return null;
  const value = new URLSearchParams(url.hash.slice(1)).get('t');
  return value === null ? null : parseStartParam(value);
}

// ─── Derivation (render-time; never persisted) ───────────────────────────────

export function youtubeEmbedUrl(
  videoId: string,
  options: { start?: number | null; jsApiOrigin?: string | null } = {},
): string {
  let url = `https://www.youtube-nocookie.com/embed/${videoId}?autoplay=1&playsinline=1&rel=0`;
  const start = normalizeStart(options.start);
  if (start !== null) url += `&start=${start}`;
  // The page's origin turns on the iframe's postMessage channel (the time).
  const origin = options.jsApiOrigin ?? null;
  if (origin !== null && origin !== '') {
    url += `&enablejsapi=1&origin=${encodeURIComponent(origin)}`;
  }
  return url;
}

export function youtubeThumbnailUrl(videoId: string): string {
  return `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
}

function driveQuery(resourceKey: string | null, start: number | null): string {
  const params: string[] = [];
  if (resourceKey !== null) params.push(`resourcekey=${resourceKey}`);
  if (start !== null) params.push(`t=${start}`);
  return params.length === 0 ? '' : `?${params.join('&')}`;
}

/** Drive's embedded player; `t=` rides along whether or not Drive honours it. */
export function driveEmbedUrl(
  fileId: string,
  options: { resourceKey?: string | null; start?: number | null } = {},
): string {
  const query = driveQuery(options.resourceKey ?? null, normalizeStart(options.start));
  return `https://drive.google.com/file/d/${fileId}/preview${query}`;
}

function displayHost(hostname: string): string {
  return hostname.replace(/^(?:www|m)\./, '');
}

function youtubeVideo(videoId: string, start: number | null): ParsedVideo {
  return {
    provider: 'youtube',
    providerId: videoId,
    canonicalUrl: `https://www.youtube.com/watch?v=${videoId}${start === null ? '' : `&t=${start}`}`,
    startSeconds: start,
    host: 'youtube.com',
    embedUrl: youtubeEmbedUrl(videoId, { start }),
    fileUrl: null,
    thumbnailUrl: youtubeThumbnailUrl(videoId),
  };
}

function instagramVideo(kind: string, code: string): ParsedVideo {
  const canonicalKind = kind === 'reels' ? 'reel' : kind;
  return {
    provider: 'instagram',
    providerId: code,
    canonicalUrl: `https://www.instagram.com/${canonicalKind}/${code}/`,
    startSeconds: null,
    host: 'instagram.com',
    embedUrl: null,
    fileUrl: null,
    thumbnailUrl: null,
  };
}

function driveVideo(fileId: string, resourceKey: string | null, start: number | null): ParsedVideo {
  return {
    provider: 'drive',
    providerId: fileId,
    canonicalUrl: `https://drive.google.com/file/d/${fileId}/view${driveQuery(resourceKey, start)}`,
    startSeconds: start,
    host: 'drive.google.com',
    embedUrl: driveEmbedUrl(fileId, { resourceKey, start }),
    fileUrl: null,
    thumbnailUrl: null,
  };
}

function linkVideo(url: URL): ParsedVideo {
  return {
    provider: 'link',
    providerId: url.href,
    canonicalUrl: url.href,
    startSeconds: null,
    host: displayHost(url.hostname),
    embedUrl: null,
    fileUrl: null,
    thumbnailUrl: null,
  };
}

// ─── Recognition ─────────────────────────────────────────────────────────────

/** A known site's video, a known site's broken form, or not this site (null). */
type Recognized = { video: ParsedVideo } | { problem: VideoUrlProblem } | null;

function recognizeYoutube(
  url: URL,
  segments: readonly string[],
  options: VideoParseOptions | undefined,
): Recognized {
  const [first, second] = segments;
  let videoId: string | undefined;
  if (url.hostname === 'youtu.be') {
    if (first === undefined) return null;
    videoId = first;
  } else if (YT_HOSTS.has(url.hostname)) {
    if (first === 'watch') {
      const v = url.searchParams.get('v');
      if (v === null) return null; // a playlist page: a plain link
      videoId = v;
    } else if (first !== undefined && YT_PATH_KINDS.has(first)) {
      videoId = second;
    } else {
      return null; // a channel, the home page…: a plain link
    }
  } else {
    return null;
  }
  if (videoId === undefined || !YT_ID_RE.test(videoId)) return { problem: 'youtube-id' };
  const start = resolveStart(options, () => {
    return queryStart(url, 't', 'start', 'time_continue') ?? fragmentStart(url);
  });
  return { video: youtubeVideo(videoId, start) };
}

function recognizeInstagram(url: URL, segments: readonly string[]): Recognized {
  if (!IG_HOSTS.has(url.hostname)) return null;
  // Both bare (/reel/<code>) and user-scoped (/<user>/reel/<code>) forms.
  for (let i = 0; i <= 1; i += 1) {
    const kind = segments[i];
    if (kind === undefined || !IG_PATH_KINDS.has(kind)) continue;
    const code = segments[i + 1];
    if (code === undefined || !IG_CODE_RE.test(code)) return { problem: 'instagram-code' };
    return { video: instagramVideo(kind, code) };
  }
  return null; // a profile, stories…: a plain link
}

/** Drops leading `a/<domain>/` and `u/<n>/` account prefixes. */
function skipAccountPrefixes(segments: readonly string[]): readonly string[] {
  let i = 0;
  while ((segments[i] === 'a' || segments[i] === 'u') && segments[i + 1] !== undefined) i += 2;
  return segments.slice(i);
}

/** undefined = not a Drive file link; null = a file form without its id. */
function driveFileId(url: URL, segments: readonly string[]): string | null | undefined {
  const rest = skipAccountPrefixes(segments);
  const [first] = rest;
  if (url.hostname === 'drive.usercontent.google.com') {
    return first === 'download' || first === 'uc' ? url.searchParams.get('id') : undefined;
  }
  if (!DRIVE_HOSTS.has(url.hostname)) return undefined;
  if (first === 'file') {
    const afterFile = skipAccountPrefixes(rest.slice(1)); // file/u/<n>/d/<id>
    return afterFile[0] === 'd' ? (afterFile[1] ?? null) : null;
  }
  if (first === 'open' || first === 'uc') return url.searchParams.get('id');
  return undefined; // folders, Docs, the Drive home…: a plain link
}

function recognizeDrive(
  url: URL,
  segments: readonly string[],
  options: VideoParseOptions | undefined,
): Recognized {
  const fileId = driveFileId(url, segments);
  if (fileId === undefined) return null;
  if (fileId === null || !DRIVE_ID_RE.test(fileId)) return { problem: 'drive-id' };
  const key = url.searchParams.get('resourcekey');
  const resourceKey = key !== null && RESOURCE_KEY_RE.test(key) ? key : null;
  const start = resolveStart(options, () => queryStart(url, 't'));
  return { video: driveVideo(fileId, resourceKey, start) };
}

function onHost(hostname: string, domain: string): boolean {
  return hostname === domain || hostname.endsWith(`.${domain}`);
}

/** An https link whose path ends in a video file extension, off the page hosts. */
function fileVideo(url: URL, options: VideoParseOptions | undefined): ParsedVideo | null {
  if (url.protocol !== 'https:' || !FILE_PATH_RE.test(url.pathname)) return null;
  if (NOT_FILE_HOSTS.some((domain) => onHost(url.hostname, domain))) return null;
  const base = new URL(url.href);
  base.hash = '';
  const start = resolveStart(options, () => fragmentStart(url));
  const canonicalUrl = start === null ? base.href : `${base.href}#t=${start}`;
  return {
    provider: 'file',
    providerId: base.href,
    canonicalUrl,
    startSeconds: start,
    host: displayHost(url.hostname),
    embedUrl: null,
    fileUrl: canonicalUrl,
    thumbnailUrl: null,
  };
}

// ─── Parsing ─────────────────────────────────────────────────────────────────

interface Analysis {
  /** What a stored row gets (a broken known form is a plain link). */
  video: ParsedVideo | null;
  /** Why the add form refuses it; null when it is fine to add. */
  problem: VideoUrlProblem | null;
}

function analyse(raw: string, options: VideoParseOptions | undefined): Analysis {
  const trimmed = raw.trim();
  if (trimmed === '') return { video: null, problem: 'empty' };
  if (trimmed.length > VIDEO_URL_MAX) return { video: null, problem: 'too-long' };
  const url = toVideoUrl(trimmed);
  if (url === null) return { video: null, problem: 'not-a-link' };
  const segments = url.pathname.split('/').filter((s) => s !== '');
  const known =
    recognizeYoutube(url, segments, options) ??
    recognizeInstagram(url, segments) ??
    recognizeDrive(url, segments, options);
  let video: ParsedVideo;
  let problem: VideoUrlProblem | null = null;
  if (known === null) {
    video = fileVideo(url, options) ?? linkVideo(url);
  } else if ('problem' in known) {
    video = linkVideo(url);
    problem = known.problem;
  } else {
    video = known.video;
  }
  if (video.canonicalUrl.length > VIDEO_URL_MAX) return { video: null, problem: 'too-long' };
  return { video, problem };
}

/**
 * Parse one pasted or stored url. null only for what can never be stored:
 * empty, not http(s), credentials, an IP or single-label host, or longer
 * than VIDEO_URL_MAX (raw or canonical). Anything else is at least a `link`.
 */
export function parseVideoUrl(raw: string, options?: VideoParseOptions): ParsedVideo | null {
  return analyse(raw, options).video;
}

/** The add form's check: parseVideoUrl, plus a refusal for a known site's broken form. */
export function checkVideoUrl(raw: string, options?: VideoParseOptions): VideoUrlCheck {
  const { video, problem } = analyse(raw, options);
  if (problem !== null) return { ok: false, problem };
  return video === null ? { ok: false, problem: 'not-a-link' } : { ok: true, video };
}

// ─── Free text (share target, Capture) ───────────────────────────────────────

/** A stretch of text a link can span: a link ends at whitespace and at `<>"'`. */
const LINK_RUN_RE = /[^\s<>"']+/g;
/** A link with a scheme, and something after it. */
const SCHEME_RE = /https?:\/\/[^\s<>"']/i;
/** A video site's own host written without a scheme, its `/`, and something after it. */
const SITE_RE =
  /(?:youtube(?:-nocookie)?\.com|youtu\.be|instagram\.com|drive\.google\.com|docs\.google\.com|drive\.usercontent\.google\.com)\/[^\s<>"']/i;
/** A character of a host name's label. */
const LABEL_CHAR_RE = /[a-zA-Z0-9-]/;

/**
 * Where the first link in a run starts, or -1: a scheme, or a video site with
 * the subdomains written before it (`www.`, `m.`). The link runs to the end of
 * the run. The site is found first, then the labels before it are walked back
 * over: a few passes over the run, in linear time. The single regex this
 * replaces led with `(?:[a-zA-Z0-9-]+\.)*`, which re-read the rest of a long
 * word from each of its letters: quadratic, over a second per keystroke in
 * Capture on a 40,000-character token.
 */
function linkStart(run: string): number {
  const scheme = run.search(SCHEME_RE);
  let start = run.search(SITE_RE);
  if (start < 0) return scheme;
  while (start >= 2 && run[start - 1] === '.' && LABEL_CHAR_RE.test(run[start - 2] ?? '')) {
    start -= 2;
    while (start > 0 && LABEL_CHAR_RE.test(run[start - 1] ?? '')) start -= 1;
  }
  return scheme >= 0 && scheme < start ? scheme : start;
}

/** One mark that may end a sentence after a link (see below), as a regex source. */
const SENTENCE_MARK = String.raw`(?![#%&/@\\])[\p{Pe}\p{Pf}\p{Pi}\p{Po}]`;

/**
 * Sentence punctuation after a link, in any script: every closing bracket
 * (Pe), every quotation mark (Pf, and Pi — German and Polish quotes close
 * with „…“, reversed guillemets with »…«) and every other mark (Po: stops,
 * commas, colons, question marks, the ellipsis, the danda, the Arabic comma,
 * a markdown `**`…) — except the Po marks links use, `# % & / @ \`. Left on
 * the token, it would end up in the id or in the start (`?t=90”`). Dashes and
 * `_` (Pd, Pc) are never stripped: a YouTube id may end with them. Tried only
 * where a run of these marks starts (the lookbehind), so a long run inside a
 * token is not re-read from each of its marks.
 */
const TRAILING_PUNCTUATION_RE = new RegExp(`(?<!${SENTENCE_MARK})(?:${SENTENCE_MARK})+$`, 'u');

/**
 * What Capture offers to attach: a video it can name. Never a plain link,
 * or every pasted link would raise the banner.
 */
export const DETECTED_PROVIDERS: ReadonlySet<VideoProvider> = new Set<VideoProvider>([
  'youtube',
  'instagram',
  'drive',
  'file',
]);

export interface VideoMatch {
  parsed: ParsedVideo;
  /** The exact substring that parsed — lets callers excise it from the text. */
  token: string;
  /** Where the token starts in the text (an earlier copy may sit inside another link). */
  index: number;
}

/**
 * The detected video urls inside free text (share-target title/text/url
 * blobs), in their order. Trailing sentence punctuation is stripped before
 * parsing.
 */
export function* videoMatches(text: string): Generator<VideoMatch, void> {
  for (const run of text.matchAll(LINK_RUN_RE)) {
    const start = linkStart(run[0]);
    if (start < 0) continue;
    const token = run[0].slice(start).replace(TRAILING_PUNCTUATION_RE, '');
    const parsed = parseVideoUrl(token);
    if (parsed !== null && DETECTED_PROVIDERS.has(parsed.provider)) {
      yield { parsed, token, index: run.index + start };
    }
  }
}

/** The first of them: nothing after it is read. */
export function extractVideoMatch(text: string): VideoMatch | null {
  const [first] = videoMatches(text);
  return first ?? null;
}

export function extractVideoUrl(text: string): ParsedVideo | null {
  return extractVideoMatch(text)?.parsed ?? null;
}
