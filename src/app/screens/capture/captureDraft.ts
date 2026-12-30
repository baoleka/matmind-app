/**
 * The note in Capture, kept on this device until it is saved or cleared
 * (SPEC §7 Capture). It lived only while Capture was on screen: a look at
 * another screen, a reload or a phone that closes the app lost it. It is
 * written once the typing rests and as the screen goes, and read once, as
 * Capture opens.
 *
 * What another app shares rides in the page's address until the note is saved,
 * so that a reload brings it again. Once the note that took it in is stored,
 * the address lets go of it: a reload brings the note, and a shared text that
 * was changed since never comes in a second time beside itself.
 *
 * More than one Capture can show it: a share opens a page of its own over the
 * one that was there, which Back brings back as it stood; a save can land once
 * Capture is open again; and there are other windows. Each shows the note as it
 * is gone on with in another, and lets go of it with them, or it would be saved
 * twice. But no screen gives up a word for a note that has not got it: another
 * note written in its place leaves this one where it stands.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { createSetting } from '../settings/settingsStore';

/** What another app shared: its title names the video attached from its link. */
export interface SharedIn {
  title: string;
  /** All of it, as it was merged into the note. */
  text: string;
}

export interface CaptureDraft {
  text: string;
  /** The last share the note took in. The saved note's `source` is read from these two. */
  share: SharedIn | null;
  hadImport: boolean;
}

export const EMPTY_DRAFT: CaptureDraft = { text: '', share: null, hadImport: false };

export const CAPTURE_DRAFT_KEY = 'matmind.capture-draft';

/** Typing never waits on the storage, and little is lost to a crash. */
export const DRAFT_REST_MS = 700;

const isBlank = (draft: CaptureDraft): boolean => draft.text.trim() === '';

/** Blank is blank: the first space of a note is not another note yet. */
const isSame = (a: CaptureDraft, b: CaptureDraft): boolean =>
  isBlank(a)
    ? isBlank(b)
    : a.text === b.text &&
      a.hadImport === b.hadImport &&
      a.share?.title === b.share?.title &&
      a.share?.text === b.share?.text;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

function parseDraft(raw: string | null): CaptureDraft {
  if (raw === null || raw === '') return EMPTY_DRAFT;
  try {
    const kept: unknown = JSON.parse(raw);
    if (!isRecord(kept) || typeof kept.text !== 'string' || kept.text.trim() === '') {
      return EMPTY_DRAFT;
    }
    const { text, share, hadImport } = kept;
    return {
      text,
      share:
        isRecord(share) && typeof share.title === 'string' && typeof share.text === 'string'
          ? { title: share.title, text: share.text }
          : null,
      hadImport: hadImport === true,
    };
  } catch {
    return EMPTY_DRAFT;
  }
}

/** Nothing written is nothing kept: no spaces, no source without its note. */
const serializeDraft = (draft: CaptureDraft): string =>
  isBlank(draft) ? '' : JSON.stringify(draft);

/** The kept note; `EMPTY_DRAFT` when there is none. */
export const captureDraft = createSetting<CaptureDraft>(
  CAPTURE_DRAFT_KEY,
  parseDraft,
  serializeDraft,
);

/** Is this note on the device, and not only in this page's memory (a full or refused storage)? */
function isStored(draft: CaptureDraft): boolean {
  try {
    return isSame(parseDraft(localStorage.getItem(CAPTURE_DRAFT_KEY)), draft);
  } catch {
    return false;
  }
}

/** The note a Capture here is letting go of, while it tells the others: in memory alone, it is theirs too. */
let lettingGo: CaptureDraft | null = null;

/** What a note just saved leaves on screen: what was written after it, or all of a note changed since. */
export const typedAfter = (now: string, saved: string): string =>
  now.startsWith(saved) ? now.slice(saved.length).trimStart() : now;

/**
 * Keeps `draft`, the note on screen, which opened as `captureDraft.get()`.
 * `landed` counts the shares it has taken in: at each one the note is stored
 * at once and, if that held, `onShareKept` takes the share out of the address.
 * `onElsewhere` is given the note as another Capture left it, to show instead.
 *
 * `hold` stores the note as it stands and hands it over: it is about to be
 * saved, cleared or attached. `letGo` is told once it was: the kept note goes,
 * unless it is another by now.
 */
export function useKeptDraft(
  draft: CaptureDraft,
  landed: number,
  onShareKept: () => void,
  onElsewhere: (now: CaptureDraft) => void,
): { hold: () => CaptureDraft; letGo: (note: CaptureDraft) => void } {
  const { text, share, hadImport } = draft;
  /** The note on screen, and as this screen last stored it, took it or opened with it. */
  const held = useRef(draft);
  const kept = useRef(draft);
  const settled = useRef(landed);
  /** The device has this note still, as far as this screen has seen. */
  const [opensOnIt] = useState(() => isStored(draft));
  const isOurs = useRef(opensOnIt);

  // Only what changed here: a second window left open on an older note never
  // writes it over a newer one, nor brings back one saved in the other.
  const keep = useCallback((): void => {
    const was = kept.current;
    if (isSame(held.current, was)) return;
    kept.current = held.current;
    // Emptied here, this note goes: never the one another window wrote in its place.
    if (isBlank(held.current) && !isSame(captureDraft.get(), was)) return;
    captureDraft.set(held.current);
    isOurs.current = isStored(held.current);
  }, []);

  useEffect(() => {
    held.current = { text, share, hadImport };
    if (landed !== settled.current) {
      settled.current = landed;
      keep();
      if (isStored(held.current)) onShareKept();
      return undefined;
    }
    if (isBlank(held.current)) {
      keep();
      return undefined;
    }
    const rest = setTimeout(keep, DRAFT_REST_MS);
    return () => clearTimeout(rest);
  }, [text, share, hadImport, landed, keep, onShareKept]);

  /** The device had this note as the page went: what came over the page opened with it. */
  const wentWithIt = useRef(false);

  useEffect(() => {
    const onVisibility = (): void => {
      if (document.visibilityState === 'hidden') keep();
    };
    const onHide = (): void => {
      keep();
      wentWithIt.current = isOurs.current;
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', onHide);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', onHide);
      keep();
    };
  }, [keep]);

  useEffect(() => {
    /** Nothing typed here since: a note that has all of this one can take its place. */
    const isUntouched = (): boolean => isSame(held.current, kept.current);
    const take = (now: CaptureDraft): void => {
      held.current = now;
      kept.current = now;
      isOurs.current = true;
      onElsewhere(now);
    };
    /** Another Capture wrote: this note gone on with, or let go of; or a note of its own. */
    const onKept = (): void => {
      const now = captureDraft.get();
      const mine = kept.current;
      const wasOurs = isOurs.current;
      isOurs.current = isSame(now, mine) && isStored(now);
      if (isSame(now, mine) || !isUntouched()) return;
      const isGone = wasOurs || (lettingGo !== null && isSame(lettingGo, mine));
      if (isBlank(now) ? isGone : isBlank(mine) || now.text.startsWith(mine.text)) take(now);
    };
    /** Brought back whole by Back: if what came over it opened with its note, it went on with it. */
    const onShow = (event: PageTransitionEvent): void => {
      if (!event.persisted || !wentWithIt.current || !isUntouched()) return;
      const now = captureDraft.get();
      if (!isSame(now, kept.current)) take(now);
    };
    // Hidden under a sign-in, it heard nothing: it catches up as it shows again.
    onKept();
    const stop = captureDraft.subscribe(onKept);
    window.addEventListener('pageshow', onShow);
    return () => {
      stop();
      window.removeEventListener('pageshow', onShow);
    };
  }, [onElsewhere]);

  const hold = useCallback((): CaptureDraft => {
    // With another window's note in its place, that one stays.
    if (isSame(captureDraft.get(), kept.current)) keep();
    return held.current;
  }, [keep]);

  // By hand, not through the next render: the save may land, or the page be
  // left, before there is one. By the note, too: what was typed since stays.
  const letGo = useCallback((note: CaptureDraft): void => {
    const isKept = isSame(captureDraft.get(), note);
    if (isSame(held.current, note)) held.current = EMPTY_DRAFT;
    if (isSame(kept.current, note)) kept.current = EMPTY_DRAFT;
    if (!isKept) return;
    lettingGo = note;
    captureDraft.set(EMPTY_DRAFT);
    lettingGo = null;
  }, []);

  return { hold, letGo };
}

/** A note that opens with its text is gone on with: the caret waits after it, not before. */
export function useCaretAtEnd(field: RefObject<HTMLTextAreaElement | null>): void {
  useLayoutEffect(() => {
    const note = field.current;
    if (note === null || note.value === '') return;
    note.setSelectionRange(note.value.length, note.value.length);
  }, [field]);
}
