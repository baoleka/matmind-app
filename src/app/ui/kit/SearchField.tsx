/**
 * SearchField — the one field you search with (SPEC §8): the glass, the words,
 * and a cross that empties it and keeps the keyboard up. The browser's own
 * cross is hidden: it has no 44px target and cannot be styled.
 *
 * `label` says what it searches, to a screen reader and as the placeholder
 * unless another is given. `disabled`: it cannot be asked now (the map in recall
 * mode, where an answer would name what is hidden), and the placeholder says why.
 */
import { useLayoutEffect, useRef, type KeyboardEvent, type RefObject } from 'react';
import { Icon, Search, X } from '../icons';

export interface SearchFieldProps {
  value: string;
  onChange: (value: string) => void;
  /** What it searches: the accessible name. */
  label: string;
  placeholder?: string;
  autoFocus?: boolean;
  disabled?: boolean;
  onKeyDown?: (event: KeyboardEvent<HTMLInputElement>) => void;
  /** Ties the field to what it filters (`aria-controls`). */
  controls?: string;
  className?: string;
  ref?: RefObject<HTMLInputElement | null>;
}

export function SearchField({
  value,
  onChange,
  label,
  placeholder = label,
  autoFocus = false,
  disabled = false,
  onKeyDown,
  controls,
  className,
  ref,
}: SearchFieldProps) {
  const own = useRef<HTMLInputElement | null>(null);
  const input = ref ?? own;
  // A dialog gives the focus, when it opens, to what carries the attribute.
  // React never writes it: its `autoFocus` calls focus() at mount, when a
  // sheet's dialog is still closed and nothing in it can take the focus.
  useLayoutEffect(() => {
    if (autoFocus) input.current?.setAttribute('autofocus', '');
  }, [autoFocus, input]);
  return (
    <div className={['k-search', className ?? ''].filter(Boolean).join(' ')}>
      <Icon icon={Search} size={20} className="k-search__icon" />
      <input
        ref={input}
        type="search"
        className="k-input k-search__input"
        aria-label={label}
        aria-controls={controls}
        placeholder={placeholder}
        disabled={disabled}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={onKeyDown}
        autoComplete="off"
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        enterKeyHint="search"
      />
      {value !== '' && !disabled && (
        <button
          type="button"
          className="k-search__clear"
          aria-label="Clear the search"
          onClick={() => {
            onChange('');
            input.current?.focus();
          }}
        >
          <Icon icon={X} size={20} />
        </button>
      )}
    </div>
  );
}
