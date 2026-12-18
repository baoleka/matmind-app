/**
 * Plate — the station sign (SPEC §8): white on enamel blue inside a white
 * keyline. One per screen at most, and it names where you are: Today's theme
 * of the week. The rule set re-declares the tokens its content reads
 * (--text-1, --raise, --track-*…), so a button, a track or a quiet line
 * inside it needs no variant of its own.
 */
import type { ReactNode } from 'react';

export interface PlateProps {
  children: ReactNode;
  as?: 'div' | 'section';
  labelledBy?: string;
  /** Its name, when that is not a heading inside it. */
  label?: string;
  className?: string;
}

export function Plate({ children, as: Tag = 'div', labelledBy, label, className }: PlateProps) {
  return (
    <Tag
      className={['k-plate', className ?? ''].filter(Boolean).join(' ')}
      aria-labelledby={labelledBy}
      aria-label={label}
    >
      {children}
    </Tag>
  );
}
