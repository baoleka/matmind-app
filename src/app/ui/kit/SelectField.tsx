/**
 * SelectField — a labelled native `<select>` styled like `.k-input`, with a
 * chevron affordance (phase4 spec §1.1). Promoted verbatim-in-behaviour from
 * `screens/library/EditorSheet.tsx` so the Inbox and the editors share one
 * control and cannot disagree about the same column (§3.3 I-6): the value is
 * the option's string, `''` is the placeholder ("none") option, and a
 * `disabled` option stays visible while selected but cannot be re-picked.
 *
 * The label is a real `<label for>` (kit `Field`), so it names the control
 * and a tap on it focuses the select; the hint sits under it and does not
 * vanish on focus the way a placeholder does, and the select is
 * `aria-describedby` it, so a screen reader reads it after the name and value.
 */
import type { ChangeEvent, ReactNode } from 'react';
import { ChevronDown, Icon } from '../icons';
import { Field, fieldHintId } from './Field';

export interface SelectOption {
  value: string;
  label: string;
  /** Visible while selected but not re-selectable (e.g. an implicit leads_to target). */
  disabled?: boolean;
}

export interface SelectFieldProps {
  /** The select's id — the label's `for`. */
  id: string;
  label: ReactNode;
  value: string;
  onChange: (value: string) => void;
  options: readonly SelectOption[];
  hint?: ReactNode;
  /** Why it cannot stay as it is (kit `Field`: in the hint's place, announced). */
  error?: ReactNode;
  /** Label of the leading `''` option ("—", "None"); omitted = no empty option. */
  placeholder?: string;
  disabled?: boolean;
}

export function SelectField({
  id,
  label,
  value,
  onChange,
  options,
  hint,
  error,
  placeholder,
  disabled = false,
}: SelectFieldProps) {
  const hintId = hint !== undefined ? fieldHintId(id) : undefined;
  return (
    <Field label={label} hint={hint} hintId={hintId} error={error} htmlFor={id}>
      <div className="k-select-wrap">
        <select
          id={id}
          className="k-input k-select"
          aria-describedby={error === undefined ? hintId : undefined}
          aria-invalid={error !== undefined || undefined}
          value={value}
          disabled={disabled}
          onChange={(e: ChangeEvent<HTMLSelectElement>) => onChange(e.target.value)}
        >
          {placeholder !== undefined && <option value="">{placeholder}</option>}
          {options.map((opt) => (
            <option key={opt.value} value={opt.value} disabled={opt.disabled === true}>
              {opt.label}
            </option>
          ))}
        </select>
        <Icon icon={ChevronDown} size={20} className="k-select__chevron" />
      </div>
    </Field>
  );
}
