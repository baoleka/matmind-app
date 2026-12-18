/**
 * Situation — the one way a trigger is shown (SPEC §8): the amber "When" tag
 * (amber = a condition) and the situation in ink beside it. Today's drill,
 * the technique header, the self-test, Review, the map's cards: the same
 * shape, so "when" is recognised before it is read.
 *
 * `size="sign"` is Review's question: the situation is the screen's one
 * moment, the tag above it. A trigger typed with its own "When" does not say
 * it twice (`bareTrigger`).
 */
import type { ReactNode } from 'react';
import { bareTrigger } from '../../../shared/trigger';

export interface SituationProps {
  children: ReactNode;
  as?: 'p' | 'div';
  size?: 'text' | 'sign';
  /** The tag's word (default "When"). */
  tag?: string;
  className?: string;
}

export function Situation({
  children,
  as: Tag = 'p',
  size = 'text',
  tag = 'When',
  className,
}: SituationProps) {
  const classes = ['k-when', size === 'sign' ? 'k-when--sign' : '', className ?? '']
    .filter(Boolean)
    .join(' ');
  const text = typeof children === 'string' ? bareTrigger(children) : children;
  return (
    <Tag className={classes}>
      <span className="k-when__tag">{tag}</span> <span className="k-when__text">{text}</span>
    </Tag>
  );
}
