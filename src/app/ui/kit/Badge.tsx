/**
 * Badge — a small status pill. Neutral by default (--elevated on --text-1):
 * a count is information, not an alarm, so counts never take the danger
 * tint unless a caller asks for it explicitly. `star` is the A-game marker:
 * the same neutral ink plus a filled Lucide star — deliberately NOT the
 * warning amber, which says a condition (SPEC §8, "badges only for critical
 * info").
 *
 * `PriorityBadge` is THE priority notation (plan §3.1, Phase 3 item 4): every
 * surface that marks a technique's priority — the technique header, the Flow
 * tab's siblings, the Library rows, the Review card's back, Today's drill —
 * renders it, so priority reads the same everywhere: "★ A-game" (the star
 * Badge) for priority 1, a neutral "B-game" Badge for priority 2, nothing
 * otherwise. The words are visible AND are the accessible name (no digit
 * "1" / "2", no lone "A").
 *
 * `StarredName` is a name in a list of techniques (the Library's, the map's
 * side panel): the A-game star alone follows it, since the badge would push
 * the name onto a second line. The star is named, never a bare shape, and it
 * goes to the next line with the last word, never alone.
 */
import type { ReactNode } from 'react';
import { Icon, ICON_STROKE, Star } from '../icons';

export type BadgeVariant =
  'neutral' | 'accent' | 'positive' | 'warning' | 'danger' | 'info' | 'star';
export type BadgeSize = 'sm' | 'md';

export interface BadgeProps {
  children?: ReactNode;
  /** Default neutral. */
  variant?: BadgeVariant;
  /** md = 22px (default) · sm = 18px. */
  size?: BadgeSize;
  /** Numeric badge (tabular figures, 99+ cap). 0 with no children renders nothing. */
  count?: number;
  /** Accessible name when the visible text is not self-explanatory (count-only badges). */
  label?: string;
  className?: string;
}

/** Counts above 99 read as "99+" — the exact number stops mattering there. */
export function formatBadgeCount(count: number): string {
  return count > 99 ? '99+' : String(Math.max(0, Math.trunc(count)));
}

export function Badge({
  children,
  variant = 'neutral',
  size = 'md',
  count,
  label,
  className,
}: BadgeProps) {
  if (count !== undefined && count <= 0 && children === undefined) return null;
  const classes = ['k-badge', `k-badge--${variant}`, `k-badge--${size}`, className ?? '']
    .filter(Boolean)
    .join(' ');
  return (
    <span className={classes} role={label !== undefined ? 'img' : undefined} aria-label={label}>
      {variant === 'star' && (
        <Star
          className="k-badge__icon"
          size={size === 'sm' ? 12 : 14}
          strokeWidth={ICON_STROKE}
          fill="currentColor"
          aria-hidden="true"
        />
      )}
      {count !== undefined && <span className="k-badge__count">{formatBadgeCount(count)}</span>}
      {children}
    </span>
  );
}

/** The one name per priority level — the visible text and the accessible name. */
export const PRIORITY_NAMES = { 1: 'A-game', 2: 'B-game' } as const;

export interface StarredNameProps {
  name: string;
  priority: number | null | undefined;
}

/** The name, with ★ after it when the technique is A-game. */
export function StarredName({ name, priority }: StarredNameProps) {
  if (priority !== 1) return <>{name}</>;
  const last = name.lastIndexOf(' ') + 1;
  return (
    <>
      {name.slice(0, last)}
      <span className="k-starred">
        {name.slice(last)}
        <Icon icon={Star} size={16} label={PRIORITY_NAMES[1]} className="k-starred__star" />
      </span>
    </>
  );
}

export interface PriorityBadgeProps {
  /** The technique's priority (1 = A-game, 2 = B-game); anything else renders nothing. */
  priority: number | null | undefined;
  /** sm (default) in rows, md in a header. */
  size?: BadgeSize;
  /** A screen's hook class (never a colour — the notation is the kit's). */
  className?: string;
}

/** Priority, one notation everywhere: ★ A-game · B-game · nothing. */
export function PriorityBadge({ priority, size = 'sm', className }: PriorityBadgeProps) {
  if (priority === 1) {
    return (
      <Badge variant="star" size={size} className={className}>
        {PRIORITY_NAMES[1]}
      </Badge>
    );
  }
  if (priority !== 2) return null;
  return (
    <Badge size={size} className={className}>
      {PRIORITY_NAMES[2]}
    </Badge>
  );
}
