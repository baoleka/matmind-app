/** Small pill chip (type chips, focus areas, filters). */
import type { ReactNode } from 'react';
import { haptic } from '../../pwa/haptics';
import { Icon, X } from '../icons';

export interface ChipProps {
  children: ReactNode;
  /** Override background (pass a CSS var like `var(--cat-position)`). */
  color?: string;
  textColor?: string;
  selected?: boolean;
  onClick?: () => void;
  /**
   * The chip is a filter that is on, and a tap takes it off: this is what it is
   * called ("Remove the filter Closed Guard"). Drawn selected, with a cross; an
   * action, so it has no pressed state.
   */
  removes?: string;
  /** Trailing count badge (e.g. due count on focus chips). */
  count?: number;
}

export function Chip({
  children,
  color,
  textColor,
  selected = false,
  onClick,
  removes,
  count,
}: ChipProps) {
  const on = selected || removes !== undefined;
  const classes = ['k-chip', onClick ? 'k-chip--tappable' : '', on ? 'k-chip--selected' : '']
    .filter(Boolean)
    .join(' ');
  const style =
    color !== undefined || textColor !== undefined
      ? { background: color, color: textColor }
      : undefined;
  const content = (
    <>
      {children}
      {count !== undefined && count > 0 && <span className="k-chip__count">{count}</span>}
      {removes !== undefined && <Icon icon={X} size={16} />}
    </>
  );
  if (onClick) {
    return (
      <button
        type="button"
        className={classes}
        style={style}
        aria-pressed={removes === undefined ? selected : undefined}
        aria-label={removes}
        onClick={() => {
          haptic('tick');
          onClick();
        }}
      >
        {content}
      </button>
    );
  }
  return (
    <span className={classes} style={style}>
      {content}
    </span>
  );
}
