/**
 * Capture (SPEC §7): the note has the screen, from the head to the dock, and
 * the keyboard opens on it. Everything that can happen to it stands in the
 * dock, above Save, so the text never moves: what was just saved and what to
 * do next with it, a video link to attach, an error. The dock stays above the
 * tab bar and, with the viewport's `interactive-widget=resizes-content`, above
 * the keyboard, which takes the tab bar's place (useWritingMode). Ctrl/⌘ +
 * Enter saves.
 *
 * The note is kept on the device until it is saved or cleared
 * (captureDraft.ts). What another app shares is merged into it (its query is
 * stripped only once the note is stored, saved or cleared, so a refresh brings
 * it back), and so is a .md, .txt or .docx file (docx through mammoth, loaded
 * when it is needed). Saving works offline; Clear can be undone.
 */
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from 'react';
import { useLocation, useNavigate } from 'react-router';
import { createInboxItem, useOpenInboxCount, type MediaOwner } from '../../db/repo';
import { libraryPositionPath, techniquePath } from '../../nav';
import { haptic } from '../../pwa/haptics';
import { useFinePointer } from '../../ui/hooks/useFinePointer';
import { useWritingMode } from '../../ui/hooks/useWritingMode';
import { CircleCheck, FileUp, Icon, Video, X } from '../../ui/icons';
import { Button } from '../../ui/kit/Button';
import { Dock } from '../../ui/kit/Dock';
import { IconButton } from '../../ui/kit/IconButton';
import { OfflineNote } from '../../ui/kit/OfflineNote';
import { pressesSave, saveChordLabel } from '../../ui/kit/enterKey';
import { Screen } from '../../ui/kit/Screen';
import { sheetHistoryKey } from '../../ui/kit/Sheet';
import { toast } from '../../ui/kit/Toast';
import { useOnline } from '../../ui/hooks/useOnline';
import { captureBannerTitle } from '../../ui/video/videoCopy';
import { useAiEnabled } from '../settings/settingsStore';
import { DEDUP_COPY } from '../dedup/dedupCopy';
import { INBOX_COPY } from '../inbox/inboxCopy';
import { previewText } from '../inbox/inboxLogic';
import { readNote } from '../inbox/noteReads';
import { AttachVideoSheet } from './AttachVideoSheet';
import { draftAfterAttach, noteVideo } from './attachLogic';
import { CAPTURE_COPY } from './captureCopy';
import {
  captureDraft,
  typedAfter,
  useCaretAtEnd,
  useKeptDraft,
  type CaptureDraft,
} from './captureDraft';
import type { InboxItemRow } from '../../../shared/types';
import {
  captureTooLong,
  importKind,
  mergeIntoDraft,
  mergeShareText,
  readShareParams,
  resolveSource,
} from './captureLogic';
import './capture.css';

/**
 * Strip share-target query params, keeping path + hash (SPEC §7). The entry's
 * history state is spread, never replaced by `null` (C-8, SR-6): react-router
 * keeps `{ usr, key, idx }` there, and losing them collapses the entry onto
 * `key: 'default'` (no scroll restoration), makes smart back read index 0 and
 * breaks the router's index arithmetic for the rest of the session.
 */
export function stripShareQuery(): void {
  if (window.location.search !== '') {
    window.history.replaceState(
      { ...window.history.state },
      '',
      window.location.pathname + window.location.hash,
    );
  }
}

/**
 * Run `then` once the current history entry is a plain router entry — one no
 * sheet marked (`sheetHistoryKey` null): at once when it already is, else on
 * the popstate that lands on one. A Sheet pops its own entry when it unmounts
 * while that entry is current, and the Sheet's stale-entry skipper steps over
 * any leftover, so the wait is one traversal. `fallbackMs` later `then` runs
 * anyway — a pop that never comes must not strand the user. Returns a
 * canceller (the screen unmounted first). `then` runs at most once.
 *
 * Why wait (C-8 follow-up): `stripShareQuery()` rewrites the CURRENT entry.
 * While the attach sheet is open that is the sheet's entry, pushed over the
 * share landing `/capture?url=…`; stripping it would leave the landing's
 * query in place, and Back from the owner screen would skip the stale sheet
 * entry straight onto the share URL, which prefills the same link again.
 */
export function afterSheetEntryPopped(then: () => void, fallbackMs = 1000): () => void {
  if (sheetHistoryKey(window.history.state) === null) {
    then();
    return () => undefined;
  }
  let pending = true;
  const stop = (): void => {
    pending = false;
    window.removeEventListener('popstate', onPop);
    clearTimeout(timer);
  };
  const finish = (): void => {
    if (!pending) return;
    stop();
    then();
  };
  const onPop = (): void => {
    if (sheetHistoryKey(window.history.state) === null) finish();
  };
  const timer = setTimeout(finish, fallbackMs);
  window.addEventListener('popstate', onPop);
  return stop;
}

function InboxLink() {
  const navigate = useNavigate();
  // Open = pending + proposed, matching what the Inbox list actually shows.
  const open = useOpenInboxCount();
  return (
    <Button variant="ghost" onClick={() => void navigate('/inbox')}>
      {CAPTURE_COPY.inbox(open ?? 0)}
    </Button>
  );
}

export interface SavedPanelProps {
  item: InboxItemRow;
  onDismiss: () => void;
  /** The next note has begun: what the panel still has to say fits one line. */
  writing?: boolean;
  /**
   * The panel still has something to say — its Structure now running, the
   * failure it ended in, or a success that landed while the next note was
   * typed — so it stays while the next note is typed (review 2026-12-17).
   */
  onHold?: (hold: boolean) => void;
}

/**
 * What was just saved, and what to do next with it: structure it (online, AI
 * on), see it in the Inbox, or close this and write on. Mounted keyed by the
 * note: each has its own panel.
 */
export function SavedPanel({ item, onDismiss, writing = false, onHold }: SavedPanelProps) {
  const navigate = useNavigate();
  const online = useOnline();
  const aiEnabled = useAiEnabled();
  const [structuring, setStructuring] = useState(false);
  /** What went wrong, and what to do next: a refusal is not tried again. */
  const [failed, setFailed] = useState<{ title: string; next: string } | null>(null);
  /** Structured while the next note was typed: it waits in the Inbox, Capture stays. */
  const [structured, setStructured] = useState(false);
  const itemPath = `/inbox?item=${encodeURIComponent(item.id)}`;
  /** The running Structure now; leaving the panel cancels it, unless for the note itself. */
  const runRef = useRef<AbortController | null>(null);
  /** Read when the answer lands: is a note being typed under the panel? */
  const writingRef = useRef(writing);
  useEffect(() => {
    writingRef.current = writing;
  }, [writing]);
  const hold = structuring || failed !== null || structured;
  const holdRef = useRef(onHold);
  useEffect(() => {
    holdRef.current = onHold;
  });
  useEffect(() => {
    holdRef.current?.(hold);
  }, [hold]);
  // The next note begun while the answer is to come, or to be read: one line,
  // so the dock never covers what is typed (review 2026-12-17).
  const compact = writing && hold;

  // Close, the next save (a new panel) and leaving Capture all unmount this
  // panel: its structuring stops there. Its answer used to navigate to the
  // Inbox anyway, pulling the owner off the note they had started meanwhile.
  useEffect(() => () => runRef.current?.abort(), []);

  const structureNow = async (): Promise<void> => {
    const run = new AbortController();
    runRef.current = run;
    setStructuring(true);
    setFailed(null);
    // Cancelled: the note stays in the inbox, nothing to say. (A cancel that
    // lands while the proposal is being written lets that write finish; it
    // still never navigates.)
    const end = await readNote(item, run.signal);
    if (runRef.current !== run) return; // the note's own page has it now
    if (end.status === 'stored' && !writingRef.current) {
      void navigate(itemPath);
      return;
    }
    // A note is being typed under the panel: Capture stays, and the panel says
    // where this one waits (review 2026-12-17).
    if (end.status === 'stored') setStructured(true);
    if (end.status === 'failed') {
      setFailed(
        end.why === 'refusal'
          ? { title: INBOX_COPY.aiRefusal.title, next: CAPTURE_COPY.refusedNext }
          : {
              title: end.why === 'cut-off' ? INBOX_COPY.aiCutOff.title : INBOX_COPY.aiFailed.title,
              next: CAPTURE_COPY.retry,
            },
      );
    }
    // Ready again after a failure or a cancel: a panel hidden by a sign-in
    // comes back with the shell (ui/layout/SignedInShell.tsx).
    setStructuring(false);
  };

  /** To the note itself: its read goes on there, and never pulls anyone back to it. */
  const view = (): void => {
    runRef.current = null;
    void navigate(itemPath);
  };

  return (
    <section
      className={compact ? 'k-box cp-note cp-note--compact' : 'k-box cp-note'}
      aria-label={CAPTURE_COPY.saved}
    >
      <div className="cp-note__head">
        <Icon icon={CircleCheck} size={20} className="cp-note__icon cp-note__icon--done" />
        <div className="cp-note__body">
          <strong className="cp-note__title">{CAPTURE_COPY.saved}</strong>
          <p className="cp-note__text">{previewText(item.raw_text)}</p>
        </div>
        <IconButton icon={X} label={CAPTURE_COPY.dismiss} onClick={onDismiss} />
      </div>
      {/* Always mounted, so the line is announced when it fills. */}
      <p className="cp-quiet" role="status">
        {structuring ? DEDUP_COPY.structuringDeck : structured ? CAPTURE_COPY.structured : ''}
      </p>
      {failed !== null && (
        <p className="cp-error" role="alert">
          {failed.title}. {failed.next}
        </p>
      )}
      {aiEnabled && !online && <OfflineNote>{CAPTURE_COPY.structureOffline}</OfflineNote>}
      {/* Secondary, both: "Save to inbox" is the screen's one filled button in
          every state (SPEC §8, owner decision O4). */}
      <div className="cp-note__acts">
        {aiEnabled && !structured && (
          <Button
            variant="secondary"
            loading={structuring}
            disabled={!online}
            onClick={() => void structureNow()}
          >
            {CAPTURE_COPY.structureNow}
          </Button>
        )}
        <Button variant="secondary" onClick={view}>
          {CAPTURE_COPY.view}
        </Button>
      </div>
    </section>
  );
}

const CAPTURE_PATH = '/capture';
/** One "Draft cleared." at a time: the newest Clear's Undo. */
const CLEARED_TOAST = 'capture-cleared';

/** The Capture on screen takes a cleared draft back with this; null while none is. */
let takeBack: ((was: CaptureDraft) => void) | null = null;
/**
 * A Clear undone with no Capture on screen (the toast follows to every
 * screen): the next Capture opens with it, once (review 2026-12-17).
 */
let undone: CaptureDraft | null = null;

export default function CaptureScreen() {
  const location = useLocation();
  const navigate = useNavigate();
  const online = useOnline();
  const finePointer = useFinePointer();
  // The note as it was left, when it was never saved (captureDraft.ts).
  const [opened] = useState(() => captureDraft.get());
  const [draft, setDraft] = useState(opened.text);
  const [share, setShare] = useState(opened.share);
  const [hadImport, setHadImport] = useState(opened.hadImport);
  /** How many shares the note took in since Capture opened. */
  const [landed, setLanded] = useState(0);
  const [attachOpen, setAttachOpen] = useState(false);
  const [saved, setSaved] = useState<InboxItemRow | null>(null);
  /** The note whose panel still has something to say: typing on does not close it. */
  const savedHeld = useRef<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [importing, setImporting] = useState(false);
  const [barError, setBarError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  /** Cancels a pending post-attach departure (afterSheetEntryPopped). */
  const leaveRef = useRef<(() => void) | null>(null);

  useEffect(() => () => leaveRef.current?.(), []);
  /** The note as another Capture left it: gone on with there, or saved. */
  const takeKept = useCallback((now: CaptureDraft): void => {
    setDraft(now.text);
    setShare(now.share);
    setHadImport(now.hadImport);
    setAttachOpen(false);
    setBarError(null);
  }, []);
  const { hold, letGo } = useKeptDraft(
    { text: draft, share, hadImport },
    landed,
    stripShareQuery,
    takeKept,
  );
  useCaretAtEnd(textareaRef);
  useWritingMode();

  // A Clear's Undo lands here while this Capture is on screen. One undone
  // with none on screen — left for another, or hidden under a sign-in — is
  // taken as it shows, once, before the paint (review 2026-12-17).
  useLayoutEffect(() => {
    const take = (was: CaptureDraft): void => {
      setDraft((current) => mergeIntoDraft(was.text, current));
      setShare(was.share);
      setHadImport(was.hadImport);
    };
    if (undone !== null) {
      take(undone);
      undone = null;
    }
    takeBack = take;
    return () => {
      takeBack = null;
    };
  }, []);

  // Share-target landing (§11): merge params into the draft. Idempotent
  // (mergeIntoDraft dedupes), so StrictMode double-effects are safe. The
  // query stays in the URL until the note that took it in is stored
  // (useKeptDraft) or, without a storage, until save/clear — a refresh brings
  // it back either way. It is stripped by hand (stripShareQuery), unseen by
  // the router: a re-run over the same query — the shell shown again after a
  // sign-in, ui/layout/SignedInShell.tsx — merges nothing, so a saved or
  // cleared share never comes back.
  const mergedShareRef = useRef<string | null>(null);
  useEffect(() => {
    if (mergedShareRef.current === location.search) return;
    mergedShareRef.current = location.search;
    const params = readShareParams(location.search);
    if (params === null) return;
    const incoming = mergeShareText(params);
    if (incoming === '') return;
    setDraft((current) => mergeIntoDraft(current, incoming));
    setShare({ title: params.title ?? '', text: incoming });
    setLanded((n) => n + 1);
    setSaved((panel) => (savedHeld.current === panel?.id ? panel : null));
  }, [location.search]);

  /** `note` was saved, cleared or attached: it goes, and what was typed after it stays. */
  const resetDraft = (note: CaptureDraft): void => {
    letGo(note);
    setDraft((now) => typedAfter(now, note.text));
    setShare((now) => (now === note.share ? null : now));
    setHadImport((now) => now && !note.hadImport);
    setBarError(null);
  };

  // Video detection covers BOTH the share target and a manually pasted link.
  const video = useMemo(() => noteVideo(draft, share), [draft, share]);
  const hasDraft = draft.trim() !== '';

  const onVideoAttached = (owner: MediaOwner): void => {
    setAttachOpen(false);
    const remaining = video !== null ? draftAfterAttach(draft, video.match) : draft.trim();
    if (remaining === '') {
      // Pure link share: nothing left to capture — jump to where it landed.
      // Closing the sheet pops its history entry first, so the strip lands
      // on the share entry itself and the owner is pushed over a clean
      // /capture: Back returns to an empty Capture, not to the share URL.
      resetDraft(hold());
      leaveRef.current?.();
      leaveRef.current = afterSheetEntryPopped(() => {
        leaveRef.current = null;
        stripShareQuery();
        void navigate(
          owner.kind === 'technique' ? techniquePath(owner.id) : libraryPositionPath(owner.id),
        );
      });
    } else {
      // Mixed share/notes: keep the rest of the draft for a normal capture.
      setDraft(remaining);
    }
  };

  const save = async (): Promise<void> => {
    const text = draft.trim();
    if (text === '' || saving) return;
    if (captureTooLong(text)) {
      // Half of D1's row limit (room for the AI proposal on the same row);
      // past D1's own limit the write could never sync (§4.3).
      setBarError(CAPTURE_COPY.tooLong);
      return;
    }
    setSaving(true);
    setBarError(null);
    const note = hold();
    try {
      const row = await createInboxItem(text, resolveSource(share !== null, hadImport));
      stripShareQuery();
      resetDraft(note);
      setSaved(row);
      // Save has nothing left to save and drops the focus: the next note can
      // be typed. Not under a finger, where it would open the keyboard.
      if (finePointer) textareaRef.current?.focus();
    } catch {
      setBarError(CAPTURE_COPY.saveFailed);
    } finally {
      setSaving(false);
    }
  };

  // C-3: the chord runs the Save button's own handler. The Button ticks on
  // a tap; the chord confirms, and only when there is something to save.
  const onDraftKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>): void => {
    if (!pressesSave(event)) return;
    event.preventDefault();
    if (!hasDraft || saving) return;
    haptic('confirm');
    void save();
  };

  // Clear stands beside Save, under the same thumb: what it took comes back,
  // over whatever was typed since — on Capture, from any screen the toast
  // followed to.
  const clear = (): void => {
    const was = hold();
    resetDraft(was);
    stripShareQuery();
    textareaRef.current?.focus();
    toast(CAPTURE_COPY.cleared, {
      // A second Clear takes the first one's place: its Undo brings back the
      // draft it took, not an older one (review 2026-12-17).
      key: CLEARED_TOAST,
      replace: true,
      actionLabel: CAPTURE_COPY.undo,
      onAction: () => {
        if (takeBack !== null) {
          takeBack(was);
          return;
        }
        undone = was;
        // Hidden under a sign-in, Capture is still the page: it takes the
        // draft as it shows, and its history entry stays as it was.
        if (window.location.pathname !== CAPTURE_PATH) void navigate(CAPTURE_PATH);
      },
    });
  };

  const handleFile = async (files: FileList | null): Promise<void> => {
    const file = files?.[0];
    if (!file) return;
    setBarError(null);
    const kind = importKind(file.name);
    if (kind === null) {
      setBarError(CAPTURE_COPY.wrongKind);
      return;
    }
    setImporting(true);
    try {
      let text: string;
      if (kind === 'docx') {
        // mammoth is lazy-loaded: it only weighs the bundle when used (§7).
        const { default: mammoth } = await import('mammoth');
        const result = await mammoth.extractRawText({ arrayBuffer: await file.arrayBuffer() });
        text = result.value;
      } else {
        text = await file.text();
      }
      if (text.trim() === '') {
        setBarError(CAPTURE_COPY.emptyFile);
        return;
      }
      if (captureTooLong(text)) {
        setBarError(CAPTURE_COPY.longFile);
        return;
      }
      setDraft((current) => mergeIntoDraft(current, text));
      setHadImport(true);
      // The next note begun, as by typing: a panel that structures stays.
      setSaved((panel) => (savedHeld.current === panel?.id ? panel : null));
    } catch {
      setBarError(CAPTURE_COPY.unreadable);
    } finally {
      setImporting(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  return (
    <Screen
      title={CAPTURE_COPY.title}
      subtitle={online ? CAPTURE_COPY.subtitle : CAPTURE_COPY.subtitleOffline}
      headerRight={
        <>
          <IconButton
            icon={FileUp}
            label={CAPTURE_COPY.importFile}
            disabled={importing}
            onClick={() => fileRef.current?.click()}
          />
          <InboxLink />
        </>
      }
    >
      {/* `autoFocus` is the one focus mechanism on mount. */}
      <textarea
        ref={textareaRef}
        className="k-input cp-draft"
        value={draft}
        onChange={(event) => {
          const next = event.target.value;
          setDraft(next);
          setBarError(null);
          // The next note begun: the last one's panel goes, as it scrolled away
          // above the text before; it no longer covers what is typed (review
          // 2026-12-17). One with something still to say stays, on one line.
          if (saved !== null && next.trim() !== '' && savedHeld.current !== saved.id) {
            setSaved(null);
          }
        }}
        onKeyDown={onDraftKeyDown}
        placeholder={CAPTURE_COPY.placeholder}
        aria-label={CAPTURE_COPY.label}
        autoCapitalize="sentences"
        spellCheck
        autoComplete="off"
        autoFocus
      />
      <input
        ref={fileRef}
        className="cp-file"
        type="file"
        accept=".md,.txt,.docx,text/markdown,text/plain"
        aria-hidden="true"
        tabIndex={-1}
        onChange={(event) => void handleFile(event.target.files)}
      />

      <Dock className="cp-dock">
        {saved !== null && (
          <SavedPanel
            key={saved.id}
            item={saved}
            onDismiss={() => setSaved(null)}
            writing={hasDraft}
            onHold={(on) => {
              // A panel gone settles late: it never clears the next one's hold.
              if (on) savedHeld.current = saved.id;
              else if (savedHeld.current === saved.id) savedHeld.current = null;
            }}
          />
        )}
        {video !== null && (
          <div className="k-box cp-note">
            <div className="cp-note__head">
              <Icon icon={Video} size={20} className="cp-note__icon" />
              <div className="cp-note__body">
                <strong className="cp-note__title">{captureBannerTitle(video.match.parsed)}</strong>
                <p className="cp-quiet">{CAPTURE_COPY.videoHint}</p>
              </div>
              <Button variant="secondary" onClick={() => setAttachOpen(true)}>
                {CAPTURE_COPY.attach}
              </Button>
            </div>
          </div>
        )}
        <p className="cp-quiet" role="status">
          {importing ? CAPTURE_COPY.reading : ''}
        </p>
        {barError !== null && (
          <p role="alert" className="cp-error">
            {barError}
          </p>
        )}
        <div className="cp-save">
          {hasDraft && (
            <Button
              variant="secondary"
              size="lg"
              onClick={clear}
              ariaLabel={CAPTURE_COPY.clearLabel}
            >
              {CAPTURE_COPY.clear}
            </Button>
          )}
          <Button size="lg" full loading={saving} disabled={!hasDraft} onClick={() => void save()}>
            {CAPTURE_COPY.save}
          </Button>
        </div>
        {finePointer && (
          <p className="cp-quiet cp-save__hint">
            <kbd className="k-badge k-badge--neutral k-badge--sm">
              {saveChordLabel(typeof navigator === 'undefined' ? '' : navigator.userAgent)}
            </kbd>{' '}
            {CAPTURE_COPY.saveHint}
          </p>
        )}
      </Dock>

      {attachOpen && video !== null && (
        <AttachVideoSheet
          parsed={video.match.parsed}
          title={video.title}
          onClose={() => setAttachOpen(false)}
          onAttached={onVideoAttached}
        />
      )}
    </Screen>
  );
}
