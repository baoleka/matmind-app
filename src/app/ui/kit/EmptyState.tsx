/** Empty state: what this place holds (its picture), what is missing, what to do next. */
import type { ReactNode } from 'react';
import { Illustration, type LucideIcon } from '../icons';

export interface EmptyStateProps {
  /**
   * The picture of what would stand here, decorative. Required: a default once drew an inbox
   * over a missing technique and an empty map.
   */
  icon: LucideIcon;
  title: string;
  body?: ReactNode;
  action?: ReactNode;
}

export function EmptyState({ icon, title, body, action }: EmptyStateProps) {
  return (
    <div className="k-empty">
      <div className="k-empty__icon">
        <Illustration icon={icon} />
      </div>
      <h2 className="k-empty__title">{title}</h2>
      {body !== undefined && <div className="k-empty__body">{body}</div>}
      {action}
    </div>
  );
}
