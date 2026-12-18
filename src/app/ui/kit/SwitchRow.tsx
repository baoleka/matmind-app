/**
 * SwitchRow — something that is on or off, on a list's row (SPEC §8): its
 * name, what it does, and the switch. The row is the switch's label, so a tap
 * anywhere on it flips it, and a screen reader hears what it does after its
 * name and state.
 */
import { useId, type ReactNode } from 'react';
import { Toggle } from './Toggle';

export interface SwitchRowProps {
  label: string;
  /** What it does, or why it is off for good. */
  hint?: ReactNode;
  on: boolean;
  onChange: (on: boolean) => void;
  disabled?: boolean;
}

export function SwitchRow({ label, hint, on, onChange, disabled }: SwitchRowProps) {
  const hintId = useId();
  return (
    <label className="k-row k-row--switch">
      <span className="k-row__body">
        <span className="k-row__primary">{label}</span>
        {hint !== undefined && (
          <span id={hintId} className="k-row__secondary">
            {hint}
          </span>
        )}
      </span>
      <Toggle
        on={on}
        onChange={onChange}
        ariaLabel={label}
        describedBy={hint !== undefined ? hintId : undefined}
        disabled={disabled}
      />
    </label>
  );
}
