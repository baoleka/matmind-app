/**
 * Paste-a-link add form (SPEC §7 Video): one field, until it holds a link;
 * then the time it should start at, and Add. A timed link (YouTube's "Start at", a Drive `?t=`, a file's
 * `#t=`) fills the "Start at" box unless the user typed in it; the box takes
 * 1:30, 90 or 1m30s (12.30 too, for keyboards without ":"), and it is off
 * for a link that can't start at a time. The line under the form says what
 * the link is and where it plays. Writes through addMedia; keeps the input
 * on error so the user can fix a typo instead of re-pasting.
 *
 * `noValidate`: the parser takes a scheme-less paste ("youtu.be/…") that the
 * browser's own url check would block before the form saw it.
 */
import { useId, useState } from 'react';
import { addMedia, type MediaOwner } from '../../db/repo';
import { haptic } from '../../pwa/haptics';
import { toast } from '../kit/Toast';
import { VIDEO_COPY } from './videoCopy';
import {
  addedMessage,
  addFormLine,
  nextStartBox,
  planAdd,
  startBoxEnabled,
  type StartBox,
} from './videoUiLogic';
import './video.css';

export function AddVideoField({ owner }: { owner: MediaOwner }) {
  const id = useId();
  const startId = `${id}-start`;
  const lineId = `${id}-line`;
  const [link, setLink] = useState('');
  const [box, setBox] = useState<StartBox>({ text: '', fromUser: false });
  const [error, setError] = useState<{ field: 'link' | 'start'; message: string } | null>(null);
  const typed = link.trim() !== '';
  const startEnabled = startBoxEnabled(link);
  const line = addFormLine(link, startEnabled ? box.text : '');

  const submit = () => {
    const plan = planAdd(link, startEnabled ? box.text : '');
    if (!plan.ok) {
      setError({ field: plan.field, message: plan.message });
      haptic('warn');
      return;
    }
    setLink('');
    setBox({ text: '', fromUser: false });
    setError(null);
    addMedia(owner, plan.video)
      .then(() => {
        haptic('success');
        toast(addedMessage(plan.video), { kind: 'success' });
      })
      .catch(() => {
        toast(VIDEO_COPY.addFailed, { kind: 'error' });
      });
  };

  return (
    <form
      className="v-add"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <input
        className="k-input"
        type="url"
        inputMode="url"
        placeholder={VIDEO_COPY.linkPlaceholder}
        aria-label="Video link"
        aria-describedby={lineId}
        aria-invalid={error?.field === 'link' || undefined}
        value={link}
        onChange={(event) => {
          const next = event.target.value;
          setLink(next);
          setBox((previous) => nextStartBox(previous, next));
          if (error !== null) setError(null);
        }}
      />
      {typed && (
        <div className="v-add__row">
          <label className="v-add__label" htmlFor={startId}>
            Start at
          </label>
          <input
            id={startId}
            className="k-input v-add__start"
            type="text"
            autoComplete="off"
            placeholder="0:00"
            aria-describedby={lineId}
            aria-invalid={error?.field === 'start' || undefined}
            disabled={!startEnabled}
            value={box.text}
            onChange={(event) => {
              setBox({ text: event.target.value, fromUser: true });
              if (error !== null) setError(null);
            }}
          />
          <button type="submit" className="k-btn k-btn--secondary" aria-label="Add video">
            Add
          </button>
        </div>
      )}
      {error !== null ? (
        <div className="v-add__error" role="alert" id={lineId}>
          {error.message}
        </div>
      ) : line !== null ? (
        <div className="v-add__line" id={lineId}>
          {line}
        </div>
      ) : null}
    </form>
  );
}
