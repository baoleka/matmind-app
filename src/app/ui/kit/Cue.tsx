/**
 * Cue — the one way a cue is shown (SPEC §8): your own words for the move,
 * quiet, under a quiet tag. It shares the Situation's grid, so a When and the
 * Cue under it line up.
 */
import type { ReactNode } from 'react';

export interface CueProps {
  children: ReactNode;
  as?: 'p' | 'div';
  className?: string;
}

export function Cue({ children, as: Tag = 'p', className }: CueProps) {
  return (
    <Tag className={['k-cue', className ?? ''].filter(Boolean).join(' ')}>
      <span className="k-cue__tag">Cue</span> <span className="k-cue__text">{children}</span>
    </Tag>
  );
}
