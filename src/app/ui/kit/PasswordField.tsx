/**
 * Masked input with a show/hide toggle (§5 auth screens). Uncontrolled
 * visibility, controlled value — pair with autoComplete="current-password" /
 * "new-password" so mobile password managers offer save & autofill. Never
 * disabled while its form waits: that drops the cursor and the keyboard.
 */
import { useId, useState } from 'react';
import { Eye, EyeOff, Icon } from '../icons';

export interface PasswordFieldProps {
  value: string;
  onChange: (value: string) => void;
  label: string;
  placeholder?: string;
  autoComplete: 'current-password' | 'new-password' | 'off';
  autoFocus?: boolean;
}

export function PasswordField({
  value,
  onChange,
  label,
  placeholder,
  autoComplete,
  autoFocus,
}: PasswordFieldProps) {
  const [visible, setVisible] = useState(false);
  const id = useId();
  return (
    <div className="k-passwrap">
      <input
        id={id}
        className="k-input"
        type={visible ? 'text' : 'password'}
        autoComplete={autoComplete}
        autoCapitalize="off"
        autoCorrect="off"
        spellCheck={false}
        placeholder={placeholder ?? label}
        aria-label={label}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        autoFocus={autoFocus}
      />
      <button
        type="button"
        className="k-iconbtn k-passwrap__eye"
        aria-label={visible ? `Hide ${label.toLowerCase()}` : `Show ${label.toLowerCase()}`}
        aria-pressed={visible}
        onClick={() => setVisible((v) => !v)}
        tabIndex={-1}
      >
        <Icon icon={visible ? EyeOff : Eye} />
      </button>
    </div>
  );
}
