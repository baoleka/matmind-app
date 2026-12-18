/**
 * Field — label + control + hint/error, promoted from the library editors
 * (plan §1.4 "Field trapped in library"). Pass `htmlFor` with the control's
 * id so the label focuses it; an `error` replaces the hint and is announced.
 * Pass `hintId` to give the hint an id the control can be `aria-describedby`
 * (kit `SelectField` does), so a screen reader reads the hint with the control.
 * `action` stands at the end of the label's line ("Edit", "Suggest").
 */
import type { ReactNode } from 'react';

export interface FieldProps {
  label: ReactNode;
  /** Helper text under the control. */
  hint?: ReactNode;
  /** The hint's id, for the control's `aria-describedby` (`fieldHintId`). */
  hintId?: string;
  /** Validation message — replaces the hint, tints the control's border. */
  error?: ReactNode;
  /** id of the control inside, so the label is a real <label>. */
  htmlFor?: string;
  /** At the end of the label's line: a quiet way to do more with the field. */
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}

/** The id of the hint under the control `controlId` (its `aria-describedby` target). */
export function fieldHintId(controlId: string): string {
  return `${controlId}-hint`;
}

export function Field({
  label,
  hint,
  hintId,
  error,
  htmlFor,
  action,
  children,
  className,
}: FieldProps) {
  const hasError = error !== undefined && error !== null && error !== false && error !== '';
  const classes = ['k-field', hasError ? 'k-field--error' : '', className ?? '']
    .filter(Boolean)
    .join(' ');
  const name =
    htmlFor !== undefined ? (
      <label className="k-field__label" htmlFor={htmlFor}>
        {label}
      </label>
    ) : (
      <div className="k-field__label">{label}</div>
    );
  return (
    <div className={classes}>
      {action === undefined ? (
        name
      ) : (
        <div className="k-field__head">
          {name}
          {action}
        </div>
      )}
      {children}
      {hasError ? (
        <p className="k-field__error" role="alert">
          {error}
        </p>
      ) : hint !== undefined ? (
        <p className="k-field__hint" id={hintId}>
          {hint}
        </p>
      ) : null}
    </div>
  );
}
