/**
 * [F7] Full-height editor sheet shared by the technique and position editors
 * (SPEC §7: "editors as routes or full-screen sheets" — these are full-height
 * sheets driven by search params, so they are linkable routes too). A
 * non-draggable kit `Sheet` variant (modal, full detent, header = Cancel /
 * title / Save): an accidental drag must not throw away a half-written form,
 * and the focus contract, scroll lock, native <dialog> and exit animation are
 * the Sheet's.
 */
import { useCallback } from 'react';
import type { ReactNode } from 'react';
import { Button } from '../../ui/kit/Button';
import { Callout } from '../../ui/kit/Callout';
import { ArmedFuse, useArmed } from '../../ui/kit/ConfirmButton';
import { Sheet, type SheetCloseReason } from '../../ui/kit/Sheet';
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
  /** Omit while loading — hides the save action. */
  onSave?: () => void;
  saveLabel?: string;
  saving?: boolean;
  canSave?: boolean;
  /** Keep mounted with open={false} to play the exit animation (default true). */
  open?: boolean;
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
  open = true,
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
    <Sheet
      open={open}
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
      {discardArmed === 'escape' && (
        <Callout tone="warning" role="status" className="lb-sheet__discard">
          Press Escape again to discard
        </Callout>
      )}
      {children}
    </Sheet>
  );
}

/**
 * The header's Cancel: on a dirty editor the first tap arms the discard
 * ("Tap again to discard"), and the kit fuse runs over the armed window like
 * every two-step confirm (`ArmedFuse`, owner decision 2026-10-09).
 */
export function CancelButton({ armed, onClick }: { armed: boolean; onClick: () => void }) {
  return (
    <ArmedFuse armed={armed}>
      <Button variant="ghost" onClick={onClick} ariaLabel="Cancel">
        {armed ? 'Tap again to discard' : 'Cancel'}
      </Button>
    </ArmedFuse>
  );
}
