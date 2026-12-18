/**
 * Card — the section surface (design plan §3.2 "Cards/sections"): --surface
 * on the page background, hairline border, --r-md, 16px padding. `elevated`
 * steps the surface up to --elevated; a Card nested inside a Card does the
 * same automatically (tokens.css), so hierarchy reads without shadows.
 */
import type { CSSProperties, ReactNode } from 'react';

export interface CardProps {
  children: ReactNode;
  /** md = 16px (default) · lg = 24px · none = flush (rows draw their own insets). */
  padding?: 'md' | 'lg' | 'none';
  /** Surface step up (--elevated): highlighted blocks, cards on a card. */
  elevated?: boolean;
  as?: 'div' | 'section' | 'article';
  className?: string;
  style?: CSSProperties;
}

export function Card({
  children,
  padding = 'md',
  elevated = false,
  as: Tag = 'div',
  className,
  style,
}: CardProps) {
  const classes = [
    'k-card',
    padding === 'lg' ? 'k-card--lg' : padding === 'none' ? 'k-card--flush' : '',
    elevated ? 'k-card--elevated' : '',
    className ?? '',
  ]
    .filter(Boolean)
    .join(' ');
  return (
    <Tag className={classes} style={style}>
      {children}
    </Tag>
  );
}
