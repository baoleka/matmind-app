/**
 * What both editors are made of (SPEC §7 Library): a group of fields under its
 * heading, and the notes, written on one side and read on the other. On a
 * phone everything is one column; from 840 px short fields pair up and the
 * notes have their preview beside them.
 */
import type { ReactNode } from 'react';
import { Disclosure } from '../../ui/kit/Disclosure';
import '../dedup/dedup.css';
import { EDITOR_COPY } from './editorCopy';
import type { AsideText } from './editorDraft';
import './library.css';

/**
 * What an editor is writing. Once that is done its sheet leaves: only a
 * failure clears it, so nothing in the form can be pressed a second time.
 */
export type EditorWork = 'save' | 'delete' | null;

/** Over the fields: what the form opened with, when that is not the card as it stands. */
export function EditorLine({ children }: { children: string | null }) {
  if (children === null) return null;
  return (
    <p className="dd-status lb-ed__line" role="status">
      {children}
    </p>
  );
}

/** Under that line: what was typed in the fields it says were left as they are, to read or copy. */
export function EditorAside({
  texts,
  label,
}: {
  texts: readonly AsideText[];
  label: (field: string) => string;
}) {
  if (texts.length === 0) return null;
  return (
    <Disclosure label={EDITOR_COPY.draftAside} className="lb-ed__aside">
      <dl className="lb-ed__typed">
        {texts.map(({ field, text }, i) => (
          <div key={i}>
            <dt>{label(field)}</dt>
            <dd>{text}</dd>
          </div>
        ))}
      </dl>
    </Disclosure>
  );
}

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
