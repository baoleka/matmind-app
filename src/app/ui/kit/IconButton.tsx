/**
 * IconButton — a 48 px round action drawn by its icon alone (SPEC §8). The
 * name is not optional: it is what a screen reader says and what a pointer
 * shows (`title`). Use it only where the glyph is one everybody knows (a
 * cross, a pencil, a gear); anything else gets its word (Button, ActionBar).
 */
import { Link } from 'react-router';
import { haptic } from '../../pwa/haptics';
import { Icon, type LucideIcon } from '../icons';

export interface IconButtonProps {
  icon: LucideIcon;
  /** The accessible name. */
  label: string;
  onClick?: () => void;
  /** A route: the control is a link. */
  to?: string;
  pressed?: boolean;
  disabled?: boolean;
  className?: string;
}

export function IconButton({
  icon,
  label,
  onClick,
  to,
  pressed,
  disabled = false,
  className,
}: IconButtonProps) {
  const classes = ['k-iconbtn', className ?? ''].filter(Boolean).join(' ');
  const glyph = <Icon icon={icon} size={24} />;
  const tap = (): void => {
    haptic('tick');
    onClick?.();
  };
  if (to !== undefined) {
    return (
      <Link to={to} className={classes} aria-label={label} title={label} onClick={tap}>
        {glyph}
      </Link>
    );
  }
  return (
    <button
      type="button"
      className={classes}
      aria-label={label}
      title={label}
      aria-pressed={pressed}
      disabled={disabled}
      onClick={tap}
    >
      {glyph}
    </button>
  );
}
