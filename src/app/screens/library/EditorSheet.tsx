/**
 * [F7] Full-height editor sheet shared by the technique and position editors
 * (SPEC §7: "editors as routes or full-screen sheets" — these are full-height
 * sheets driven by search params, so they are linkable routes too). A
 * non-draggable kit `Sheet` variant (modal, full detent, header = Cancel /
 * title / Save): an accidental drag must not throw away a half-written form,
 * and the focus contract, scroll lock, native <dialog> and exit animation are
 * the Sheet's. LibraryScreen keeps a closed editor until that has played.
 *
 * `EditorLoading` stands in while the card is still being read: nothing at
 * first, so that the editor comes in once, as one sheet, and the sheet with a
 * spinner only when the read takes long.
 */
import { useCallback, useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { Button } from '../../ui/kit/Button';
import { Callout } from '../../ui/kit/Callout';
import { ArmedFuse, useArmed } from '../../ui/kit/ConfirmButton';
import { pressesSave } from '../../ui/kit/enterKey';
import { Sheet, type SheetCloseReason } from '../../ui/kit/Sheet';
import { Spinner } from '../../ui/kit/Spinner';
import { haptic } from '../../pwa/haptics';
import './library.css';

export interface EditorSheetProps {
  title: string;
  onClose: () => void;
  /**
   * Unsaved edits in the hosted form. When true, Escape/Cancel arm a two-step
   * discard confirm (the kit ConfirmButton's `useArmed`) instead of throwing
   * the draft away on the first press.
   */
  isDirty?: boolean;
  /** Omit where there is nothing to save — hides the save action. */
  onSave?: () => void;
  saveLabel?: string;
  saving?: boolean;
  canSave?: boolean;
  children: ReactNode;
}

export function EditorSheet({
  title,
  onClose,
  isDirty = false,
  onSave,
  saveLabel = 'Save',
  saving = false,
  canSave = true,
  children,
}: EditorSheetProps) {
  // Two-step discard (the kit ConfirmButton's arm): a dirty form arms for 5s
  // on the first Escape/Cancel; a second discard action within the window
  // actually closes. Clean forms close immediately.
  const [discardArmed, setDiscardArmed] = useArmed<'escape' | 'cancel'>();

  const requestClose = useCallback(
    (source: 'escape' | 'cancel') => {
      if (!isDirty || discardArmed !== null) {
        onClose();
        return;
      }
      haptic('warn');
      setDiscardArmed(source);
    },
    [isDirty, discardArmed, setDiscardArmed, onClose],
  );

  // Escape (armed confirm when dirty) and the scrim tap both go through the Sheet.
  const onSheetClose = useCallback(
    (reason: SheetCloseReason) => requestClose(reason === 'escape' ? 'escape' : 'cancel'),
    [requestClose],
  );

  return (
    <>
      <EditorCover />
      <Sheet
        open
        onClose={onSheetClose}
        title={title}
        modal
        initialSnap="full"
        draggable={false}
        wide
        header={
          <>
            <CancelButton armed={discardArmed !== null} onClick={() => requestClose('cancel')} />
            <h1 className="k-sheet__heading lb-sheet__title">{title}</h1>
            {onSave !== undefined && (
              <Button onClick={onSave} loading={saving} disabled={!canSave} ariaLabel={saveLabel}>
                {saveLabel}
              </Button>
            )}
          </>
        }
      >
        {/* Always mounted, so that the question is heard as it is asked. */}
        <div role="status">
          {discardArmed === 'escape' && (
            <Callout tone="warning" className="lb-sheet__discard">
              Once more to discard your changes
            </Callout>
          )}
        </div>
        {/* Ctrl / ⌘ + Enter from any of its fields: the Save of its header. A video's own
          form, inside it, keeps the key for its own button. */}
        <div
          className="lb-sheet__keys"
          onKeyDown={(event) => {
            if (onSave === undefined || !pressesSave(event)) return;
            event.preventDefault();
            if (canSave && !saving) onSave();
          }}
        >
          {children}
        </div>
      </Sheet>
    </>
  );
}

/**
 * Nothing to see, and the page takes no taps, from the moment an editor is
 * asked for: the second tap of a double tap fell on the row that had come
 * under the finger. It stays under the sheet, which is drawn an instant
 * before its dialog is open over everything.
 */
export function EditorCover() {
  return <div className="lb-sheet__cover" />;
}

/** Most cards are read in less: their editor opens whole. */
export const EDITOR_WAIT_MS = 150;

export function EditorLoading({ title, onClose }: Pick<EditorSheetProps, 'title' | 'onClose'>) {
  const [isLate, setLate] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setLate(true), EDITOR_WAIT_MS);
    return () => clearTimeout(timer);
  }, []);
  if (!isLate) return <EditorCover />;
  return (
    <EditorSheet title={title} onClose={onClose}>
      <Spinner />
    </EditorSheet>
  );
}

/**
 * The header's Cancel: on a dirty editor the first tap arms the discard
 * ("Tap again to discard"), and the kit fuse runs over the armed window like
 * every two-step confirm (`ArmedFuse`, owner decision 2026-10-09). Its words
 * are its name: called "Cancel" throughout, it never told a screen reader that
 * it asks again.
 */
export function CancelButton({ armed, onClick }: { armed: boolean; onClick: () => void }) {
  return (
    <ArmedFuse armed={armed}>
      <Button variant="ghost" onClick={onClick}>
        {armed ? 'Tap again to discard' : 'Cancel'}
      </Button>
    </ArmedFuse>
  );
}
