/**
 * Edit one video's label and start (SPEC §7 Video), on its card or in the
 * Library editor's video list. Save writes at once (editMedia), like the
 * paste-to-add field; Escape and Cancel leave without writing.
 *
 * A box the user hasn't typed in shows the LIVE value — a start set by
 * "Start here" while the form stands open, a label pulled from the other
 * device — and Save writes only the boxes typed in, when they differ from the
 * live row: what the form shows is what the row holds, and what the user
 * typed is what gets written.
 */
import { useId, useState, type KeyboardEvent } from 'react';
import type { MediaRow } from '../../../shared/types';
import { formatTime, parseTimeText } from '../../../shared/videoTime';
import { editMedia, type MediaEdit } from '../../db/media';
import { haptic } from '../../pwa/haptics';
import { Button } from '../kit/Button';
import { pressesSave } from '../kit/enterKey';
import { Field, fieldHintId } from '../kit/Field';
import { toast } from '../kit/Toast';
import { VIDEO_COPY } from './videoCopy';
import { startTextError, type VideoCardModel } from './videoUiLogic';

export function VideoEditForm({
  media,
  model,
  onDone,
}: {
  media: MediaRow;
  model: VideoCardModel;
  /** Called when the form closes (saved, cancelled or nothing changed). */
  onDone: () => void;
}) {
  const id = useId();
  const titleId = `${id}-title`;
  const startId = `${id}-start`;
  // What the user typed; null = untouched, the box shows the live value.
  const [typedTitle, setTypedTitle] = useState<string | null>(null);
  const [typedStart, setTypedStart] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const title = typedTitle ?? media.title;
  const startText = typedStart ?? (model.start === null ? '' : formatTime(model.start));

  const save = () => {
    const edit: MediaEdit = {};
    if (typedTitle !== null && typedTitle.trim() !== media.title.trim()) edit.title = typedTitle;
    if (model.canStart && typedStart !== null) {
      const message = startTextError(typedStart);
      if (message !== null) {
        setError(message);
        haptic('warn');
        return;
      }
      const seconds = typedStart.trim() === '' ? 0 : (parseTimeText(typedStart) ?? 0);
      const start = seconds === 0 ? null : seconds;
      if (start !== model.start) edit.startSeconds = start;
    }
    if (edit.title === undefined && edit.startSeconds === undefined) {
      onDone(); // nothing changed: nothing to write
      return;
    }
    setSaving(true);
    editMedia(media.id, edit)
      .then((result) => {
        if (result === 'saved') toast(VIDEO_COPY.updated, { kind: 'success' });
        onDone();
      })
      .catch(() => {
        setSaving(false);
        setError(VIDEO_COPY.updateFailed);
        haptic('warn');
      });
  };

  const onKeyDown = (event: KeyboardEvent<HTMLFormElement>) => {
    if (event.key === 'Escape') {
      // The form's own Escape: the sheet around it stays open.
      event.preventDefault();
      event.stopPropagation();
      onDone();
    } else if (pressesSave(event)) {
      // And its own Save, not that of the editor around it.
      event.preventDefault();
      event.stopPropagation();
      if (!saving) save();
    }
  };

  return (
    <form
      className="v-edit"
      noValidate
      onKeyDown={onKeyDown}
      onSubmit={(event) => {
        event.preventDefault();
        save();
      }}
    >
      <Field
        label="Label"
        htmlFor={titleId}
        error={model.canStart ? undefined : (error ?? undefined)}
      >
        <input
          id={titleId}
          className="k-input"
          value={title}
          placeholder={model.defaultLabel}
          autoComplete="off"
          // Opened by the Edit button: the label is where the user is going.
          autoFocus
          onChange={(event) => setTypedTitle(event.target.value)}
        />
      </Field>
      {model.canStart && (
        <Field
          label="Start at"
          htmlFor={startId}
          hint={VIDEO_COPY.startHint}
          hintId={fieldHintId(startId)}
          error={error ?? undefined}
        >
          <input
            id={startId}
            className="k-input v-edit__start"
            type="text"
            autoComplete="off"
            placeholder="0:00"
            aria-describedby={fieldHintId(startId)}
            value={startText}
            onChange={(event) => {
              setTypedStart(event.target.value);
              if (error !== null) setError(null);
            }}
          />
        </Field>
      )}
      <div className="v-edit__actions">
        <Button variant="ghost" onClick={onDone}>
          Cancel
        </Button>
        <Button variant="secondary" type="submit" loading={saving}>
          Save
        </Button>
      </div>
    </form>
  );
}
