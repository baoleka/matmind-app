/**
 * What both editors are made of (SPEC §7 Library): a group of fields under its
 * heading, and the notes, written on one side and read on the other. On a
 * phone everything is one column; from 840 px short fields pair up and the
 * notes have their preview beside them.
 */
import type { ReactNode } from 'react';
import { EDITOR_COPY } from './editorCopy';
import './library.css';

export function EditorGroup({
  title,
  titleHidden = false,
  children,
}: {
  title: string;
  /** The first group: the sheet's own title says what it is. */
  titleHidden?: boolean;
  children: ReactNode;
}) {
  return (
    <section className="lb-ed__group">
      <h2 className={titleHidden ? 'k-visually-hidden' : 'lb-ed__title'}>{title}</h2>
      {children}
    </section>
  );
}

export function EditorNotes({
  id,
  label,
  value,
  onChange,
  placeholder,
  hint,
  children,
}: {
  id: string;
  /** The box's accessible name. */
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  /** How to write them, under the box. */
  hint?: string;
  /** The same notes as the card shows them, live. */
  children: ReactNode;
}) {
  const hintId = `${id}-hint`;
  return (
    <div className="lb-ed__notes">
      <div className="lb-ed__write">
        <textarea
          id={id}
          className="k-input k-textarea"
          aria-label={label}
          aria-describedby={hint !== undefined ? hintId : undefined}
          placeholder={placeholder}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          rows={8}
        />
        {hint !== undefined && (
          <p id={hintId} className="lb-ed__hint">
            {hint}
          </p>
        )}
      </div>
      <div className="k-box lb-ed__read">
        <p className="lb-ed__tag">{EDITOR_COPY.preview}</p>
        {children}
      </div>
    </div>
  );
}
