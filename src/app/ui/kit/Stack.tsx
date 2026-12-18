/**
 * Stack — flex column (default) or row on the 4px grid. Replaces the
 * `style={{ display: 'flex', gap: 'var(--sp-N)' }}` blocks: every axis is
 * a class in tokens.css, so screens carry no layout styles of their own.
 */
import type { CSSProperties, ReactNode } from 'react';

/** Gap steps map onto --sp-N (4 / 8 / 12 / 16 / 24 / 32 px). */
export type StackGap = 1 | 2 | 3 | 4 | 6 | 8;

export interface StackProps {
  children: ReactNode;
  direction?: 'column' | 'row';
  /** Default 3 (12px). */
  gap?: StackGap;
  align?: 'start' | 'center' | 'end' | 'stretch' | 'baseline';
  justify?: 'start' | 'center' | 'end' | 'between';
  wrap?: boolean;
  as?: 'div' | 'section' | 'ul' | 'ol' | 'nav';
  className?: string;
  style?: CSSProperties;
}

export function Stack({
  children,
  direction = 'column',
  gap = 3,
  align,
  justify,
  wrap = false,
  as: Tag = 'div',
  className,
  style,
}: StackProps) {
  const classes = [
    'k-stack',
    direction === 'row' ? 'k-stack--row' : '',
    `k-stack--gap-${gap}`,
    align !== undefined ? `k-stack--align-${align}` : '',
    justify !== undefined ? `k-stack--justify-${justify}` : '',
    wrap ? 'k-stack--wrap' : '',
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
