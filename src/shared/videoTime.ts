/**
 * A video start typed by hand (the "Start at" box, SPEC §7 Video). Pure.
 *
 * Kept apart from video.ts, whose grammar reads starts written in links: this
 * one reads what people type, and only the UI needs it (video.ts sits in the
 * entry chunk; this file never does). It imports video.ts, never the reverse.
 */
import { START_MAX_SECONDS } from './video';

/** 1:30 · 01:02:03 · 90:00 — minutes and seconds after the first field stay under 60. */
const COLON_RE = /^(\d+):(\d{1,2})(?::(\d{1,2}))?$/;

/**
 * 12.30 · 12,30 · "12 30" · 1.02.03 — for keyboards without ":" (Android's
 * number pads). Exactly two digits after each separator, so "1.5" (a minute
 * and a half?) is refused rather than guessed.
 */
const SEPARATOR_RE = /^(\d+)([., ])(\d{2})(?:\2(\d{2}))?$/;

/** 90s · 1m · 1m30s · 1h · 1h30m · 1h2m3s, every number with its unit. */
const UNITS_RE = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/;

/**
 * A trailing number without a unit takes the next one down: "1h30" is an hour
 * and a half (as the owner writes it, in French), "1m30" a minute and a half.
 */
function withLastUnit(compact: string): string {
  const last = /([hm])(\d+)$/.exec(compact);
  if (last === null) return compact;
  return `${compact}${last[1] === 'h' ? 'm' : 's'}`;
}

function fromFields(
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

function inRange(seconds: number | null): number | null {
  return seconds !== null && seconds >= 0 && seconds <= START_MAX_SECONDS ? seconds : null;
}

/**
 * Whole seconds 0..START_MAX_SECONDS, or null when the text is not a time.
 * A bare number is seconds (90 = 1:30), as in a YouTube `t=` link; the add
 * form shows how it read the text ("starts at 1:30"), so "12" meant as
 * minutes is caught on screen.
 */
export function parseTimeText(text: string): number | null {
  const trimmed = text.trim().toLowerCase();
  if (trimmed === '') return null;
  if (/^\d+$/.test(trimmed)) return inRange(Number(trimmed));
  const colon = COLON_RE.exec(trimmed);
  if (colon !== null) return inRange(fromFields(colon[1], colon[2], colon[3]));
  const separated = SEPARATOR_RE.exec(trimmed);
  if (separated !== null) return inRange(fromFields(separated[1], separated[3], separated[4]));
  if (!/[hms]/.test(trimmed)) return null;
  const units = UNITS_RE.exec(withLastUnit(trimmed.replace(/\s+/g, '')));
  if (units === null) return null;
  const [, hours, minutes, seconds] = units;
  if (hours === undefined && minutes === undefined && seconds === undefined) return null;
  return inRange(Number(hours ?? 0) * 3600 + Number(minutes ?? 0) * 60 + Number(seconds ?? 0));
}

/** 0:00 · 12:30 · 1:02:05 — the form every start is shown in. */
export function formatTime(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(whole / 3600);
  const minutes = Math.floor((whole % 3600) / 60);
  const secs = String(whole % 60).padStart(2, '0');
  return hours > 0 ? `${hours}:${String(minutes).padStart(2, '0')}:${secs}` : `${minutes}:${secs}`;
}
