/**
 * Button — 48px min touch target (SPEC §8). Instant pressed feedback via
 * CSS :active transform (composited, 60fps).
 */
import type { ReactNode } from 'react';
import { haptic } from '../../pwa/haptics';
import { Spinner } from './Spinner';

export interface ButtonProps {
  children: ReactNode;
  onClick?: () => void;
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
  disabled?: boolean;
  type?: 'button' | 'submit';
  /** Stretch to container width. */
  full?: boolean;
  /** 56px hero size. */
  size?: 'md' | 'lg';
  /**
   * At work: an inline spinner, and a tap (or a second Enter in its form) does
   * nothing. It keeps its focus, as `ariaDisabled` does.
   */
  loading?: boolean;
  ariaLabel?: string;
  /** Id of the line that says more than the label (`aria-describedby`), as on Toggle. */
  describedBy?: string;
  /**
   * Looks and reads disabled (`aria-disabled`) but keeps its focus, and a tap
   * does nothing: for a button that is back in a moment (the timer's "Set
   * done" during a transition), where `disabled` would drop focus to <body>.
   */
  ariaDisabled?: boolean;
}

export function Button({
  children,
  onClick,
  variant = 'primary',
  disabled = false,
  type = 'button',
  full = false,
  size = 'md',
  loading = false,
  ariaLabel,
  describedBy,
  ariaDisabled = false,
}: ButtonProps) {
  const classes = [
    'k-btn',
    `k-btn--${variant}`,
    full ? 'k-btn--full' : '',
    size === 'lg' ? 'k-btn--lg' : '',
  ]
    .filter(Boolean)
    .join(' ');
  return (
    <button
      type={type}
      className={classes}
      disabled={disabled}
      aria-label={ariaLabel}
      aria-describedby={describedBy}
      aria-busy={loading || undefined}
      aria-disabled={ariaDisabled || loading || undefined}
      onClick={(event) => {
        // Enter in a field presses its form's button: this holds that back too.
        if (loading) event.preventDefault();
        if (ariaDisabled || loading) return;
        haptic('tick');
        onClick?.();
      }}
    >
      {loading ? <Spinner size={18} inline /> : null}
      {children}
    </button>
  );
}
