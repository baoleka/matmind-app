/**
 * Pure helpers + tiny hooks for the video components (unit-testable under
 * node). A card is derived from its stored url alone: the parser reads the
 * site, the player and the start out of it again at every render, so a parser
 * fix applies to stored rows, and a provider written by a newer version is
 * never trusted (SPEC §3 media).
 */
import type { MediaRow } from '../../../shared/types';
import {
  canStart,
  checkVideoUrl,
  parseVideoUrl,
  youtubeEmbedUrl,
  type ParsedVideo,
} from '../../../shared/video';
import { formatTime, parseTimeText } from '../../../shared/videoTime';
import { PROBLEM_COPY, sourceName, VIDEO_COPY } from './videoCopy';

/**
 * A touch that belongs to the video, or to the form that adds one: the
 * technique's page and its sheet page to the next technique on a sideways drag.
 */
export function stopTouch(event: { stopPropagation: () => void }): void {
  event.stopPropagation();
}

/**
 * Whether Drive's embedded player (`/preview`) opens at the link's `t=`. It
 * does: the owner's phone and a headless probe (`/preview?t=5` playing on from
 * 5 s), 2026-10-29. So a Drive card plays from its start, and its link reads
 * plain "Open in Drive": on Android that link opens the Drive app, which
 * ignores `t=`, and a link through Chrome (an Android intent) did not open at
 * the time on the owner's phone either (2026-10-29), so none is offered.
 */
export const DRIVE_EMBED_HONOURS_START = true;

/*
 * Drive's player lays itself out by its width (measured with a phone's user
 * agent, 2026-10-29). Below 500 px, its phone layout: big controls anchored to
 * the bottom over a centred picture, its bar up to 440 px wide from 20 px in,
 * so it needs 480 px to keep the bar (fullscreen button included) whole and a
 * player at least 1.83 times as tall as wide to keep the seek bar and pills
 * off a 16:9 picture. From 500 px, its compact layout: the picture clear, the
 * seek bar and one row of controls under it (play, the time from about 556 px,
 * volume, CC, speed, settings, fullscreen; ±10 s only from about 640 px).
 */
/** The square card: Drive's compact layout, 20 px above the time's breakpoint. */
export const DRIVE_COMPACT_WIDTH = 576;
/** A tall frame (our Full screen on a phone): Drive's phone layout, big controls. */
export const DRIVE_PHONE_WIDTH = 480;
/** How much taller than wide a frame must be for the phone layout. */
export const DRIVE_TALL_RATIO = 1.85;

/** The player's own size and the zoom that shows it in its frame. */
export interface DriveFit {
  width: number;
  height: number;
  scale: number;
}

/**
 * How Drive's player fits a `width` × `height` frame: laid out wider and
 * zoomed down to fit. A tall frame (`DRIVE_TALL_RATIO`) gets the phone layout
 * at `DRIVE_PHONE_WIDTH`; any other frame at least as tall as wide (the
 * square card) the compact one at `DRIVE_COMPACT_WIDTH` — the owner's pick
 * over the phone layout's controls on the picture (2026-10-29). null = the
 * player fills the frame: one already that wide, or a wider-than-tall one,
 * where Drive's desktop player or its landscape layout fit. A square rounded
 * up to a pixel wider than tall still counts as square, and the player is
 * never laid out wider than tall: Drive would switch to its landscape layout,
 * play/pause below the edge.
 */
export function driveFit(width: number, height: number): DriveFit | null {
  if (!(width > 0) || height + 1 < width) return null;
  const target = height >= DRIVE_TALL_RATIO * width ? DRIVE_PHONE_WIDTH : DRIVE_COMPACT_WIDTH;
  if (width >= target) return null;
  const scale = width / target;
  return { width: target, height: Math.max(height / scale, target), scale };
}

/** youtube / drive / file play in the card; external opens a new tab; static can't open. */
export type VideoCardKind = 'youtube' | 'drive' | 'file' | 'external' | 'static';

export interface VideoCardModel {
  kind: VideoCardKind;
  /** The stored url as this version reads it; null when it can't. */
  video: ParsedVideo | null;
  /** The stored title, else `defaultLabel`. */
  label: string;
  /** What an untitled card is called: "YouTube video", a file name, a host. */
  defaultLabel: string;
  /** "YouTube", "Google Drive", "Video file", "tiktok.com" ('' for a static card). */
  source: string;
  /** Whole seconds; null = from the beginning. */
  start: number | null;
  /** The link can hold a start (YouTube, Drive, a file). */
  canStart: boolean;
  /** The in-card player reports its time, for "Start here" (YouTube, a file). */
  reportsTime: boolean;
  /** The in-card player opens at `start` (Drive's too: `DRIVE_EMBED_HONOURS_START`). */
  playsFromStart: boolean;
  /** Where the card's "Open" link goes: the stored url, start included. */
  openUrl: string | null;
  /** Playable cards: the open link's words. */
  openLabel: string;
  /** External and static cards: the line under the label. */
  hint: string;
  thumbnailUrl: string | null;
}

/** The last path segment of a file url, decoded ("half guard sweep.mp4"). */
function fileName(video: ParsedVideo): string {
  const path = new URL(video.providerId).pathname;
  const last = path.slice(path.lastIndexOf('/') + 1);
  try {
    return decodeURIComponent(last) || 'Video file';
  } catch {
    return last || 'Video file';
  }
}

function defaultLabelOf(video: ParsedVideo): string {
  switch (video.provider) {
    case 'youtube':
      return 'YouTube video';
    case 'instagram':
      return 'Instagram video';
    case 'drive':
      return 'Google Drive video';
    case 'file':
      return fileName(video);
    case 'link':
      return video.host;
  }
}

function kindOf(video: ParsedVideo): VideoCardKind {
  switch (video.provider) {
    case 'youtube':
    case 'drive':
    case 'file':
      return video.provider;
    default:
      return 'external';
  }
}

function openLabelOf(video: ParsedVideo): string {
  switch (video.provider) {
    case 'youtube':
      return 'Open in YouTube';
    case 'drive':
      return 'Open in Drive';
    default:
      return 'Open file';
  }
}

export function videoCardModel(media: MediaRow): VideoCardModel {
  const video = parseVideoUrl(media.url);
  const title = media.title.trim();
  if (video === null) {
    return {
      kind: 'static',
      video: null,
      label: title !== '' ? title : 'Video link',
      defaultLabel: 'Video link',
      source: '',
      start: null,
      canStart: false,
      reportsTime: false,
      playsFromStart: false,
      openUrl: null,
      openLabel: '',
      hint: VIDEO_COPY.cantOpen,
      thumbnailUrl: null,
    };
  }
  const defaultLabel = defaultLabelOf(video);
  const kind = kindOf(video);
  let hint = '';
  if (video.provider === 'instagram') hint = VIDEO_COPY.opensInInstagram;
  else if (video.provider === 'link') {
    hint = title !== '' ? `${video.host} · opens in a new tab` : VIDEO_COPY.opensInNewTab;
  }
  return {
    kind,
    video,
    label: title !== '' ? title : defaultLabel,
    defaultLabel,
    source: sourceName(video),
    start: video.startSeconds,
    canStart: canStart(video.provider),
    reportsTime: video.provider === 'youtube' || video.provider === 'file',
    playsFromStart:
      video.startSeconds !== null && (video.provider !== 'drive' || DRIVE_EMBED_HONOURS_START),
    openUrl: video.canonicalUrl,
    openLabel: kind === 'external' ? '' : openLabelOf(video),
    hint,
    thumbnailUrl: video.thumbnailUrl,
  };
}

/**
 * The in-card player's src, built when the facade is tapped. YouTube's gets
 * the page origin, which opens its postMessage channel (the time, for "Start
 * here"); null origin = no channel.
 */
export function playerSrc(model: VideoCardModel, origin: string | null): string | null {
  const video = model.video;
  if (video === null) return null;
  switch (model.kind) {
    case 'youtube':
      return youtubeEmbedUrl(video.providerId, {
        start: video.startSeconds,
        jsApiOrigin: origin,
      });
    case 'drive':
      return video.embedUrl;
    case 'file':
      return video.fileUrl;
    default:
      return null;
  }
}

// ─── The add form ────────────────────────────────────────────────────────────

/** null = the link can be added; otherwise the add form's message. */
export function addVideoError(input: string): string | null {
  const check = checkVideoUrl(input);
  return check.ok ? null : PROBLEM_COPY[check.problem];
}

/** null = an empty box or a time; otherwise the message. */
export function startTextError(text: string): string | null {
  return text.trim() === '' || parseTimeText(text) !== null ? null : VIDEO_COPY.timeFormat;
}

/** The "Start at" box: its text, and whether the user typed it (else a pasted link's). */
export interface StartBox {
  text: string;
  fromUser: boolean;
}

/** After the link changes: a timed link fills the box, unless the user typed in it. */
export function nextStartBox(box: StartBox, linkText: string): StartBox {
  if (box.fromUser && box.text.trim() !== '') return box;
  const check = checkVideoUrl(linkText);
  const start = check.ok && canStart(check.video.provider) ? check.video.startSeconds : null;
  return { text: start === null ? '' : formatTime(start), fromUser: false };
}

/** The start box takes text only when the link can hold a start (or isn't read yet). */
export function startBoxEnabled(linkText: string): boolean {
  const check = checkVideoUrl(linkText);
  return !check.ok || canStart(check.video.provider);
}

/** The line under the add form: what the link is and where it plays; null when unread. */
export function addFormLine(linkText: string, startText: string): string | null {
  const check = checkVideoUrl(linkText);
  if (!check.ok) return null;
  const video = check.video;
  if (video.provider === 'instagram') return 'Instagram · opens in Instagram';
  if (video.provider === 'link') return `${video.host} · opens in a new tab`;
  const typed = startText.trim() === '' ? 0 : parseTimeText(startText);
  const source = sourceName(video);
  return typed !== null && typed > 0
    ? `${source} · starts at ${formatTime(typed)}`
    : `${source} · plays here`;
}

export type AddPlan =
  { ok: true; video: ParsedVideo } | { ok: false; field: 'link' | 'start'; message: string };

/** What Add stores: the link with the box's start (a link that can't hold one ignores it). */
export function planAdd(linkText: string, startText: string): AddPlan {
  const check = checkVideoUrl(linkText);
  if (!check.ok) return { ok: false, field: 'link', message: PROBLEM_COPY[check.problem] };
  if (!canStart(check.video.provider)) return { ok: true, video: check.video };
  const trimmed = startText.trim();
  const seconds = trimmed === '' ? 0 : parseTimeText(trimmed);
  if (seconds === null) return { ok: false, field: 'start', message: VIDEO_COPY.timeFormat };
  const video = parseVideoUrl(check.video.canonicalUrl, { start: seconds === 0 ? null : seconds });
  if (video === null) return { ok: false, field: 'link', message: PROBLEM_COPY['too-long'] };
  return { ok: true, video };
}

/** The toast after a link is added or attached. */
export function addedMessage(video: ParsedVideo, base: string = VIDEO_COPY.added): string {
  return video.startSeconds !== null
    ? `${base} · starts at ${formatTime(video.startSeconds)}`
    : base;
}
