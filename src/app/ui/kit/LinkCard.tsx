/**
 * LinkCard — the way to another place (SPEC §8): its glyph on a plate, its
 * name, and the one fact that makes you go ("2 notes to file"). A real link,
 * so it opens in a tab like any other.
 *
 * Two stand side by side (`LinkCards`), one alone takes the row, and a `wide`
 * one always does (a competition's name is no short word). The card looks at
 * its own width (a container query): with the room for it, it shows the arrow
 * of a row.
 */
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { ChevronRight, Icon, type LucideIcon } from '../icons';

export interface LinkCardProps {
  to: string;
  icon: LucideIcon;
  title: ReactNode;
  /** What is there, now. */
  hint?: ReactNode;
  /** A row of its own among cards side by side. */
  wide?: boolean;
}

export function LinkCard({ to, icon, title, hint, wide = false }: LinkCardProps) {
  return (
    <Link to={to} className={wide ? 'k-linkcard k-linkcard--wide' : 'k-linkcard'}>
      <span className="k-linkcard__in">
        <span className="k-linkcard__plate">
          <Icon icon={icon} size={20} />
        </span>
        <span className="k-linkcard__body">
          <span className="k-linkcard__title">{title}</span>
          {hint !== undefined && <span className="k-linkcard__hint">{hint}</span>}
        </span>
        <Icon icon={ChevronRight} size={16} className="k-linkcard__go" />
      </span>
    </Link>
  );
}

/**
 * Cards side by side while each keeps its words, under each other when they do
 * not. With none to show (each decides for itself) it is not there at all.
 */
export function LinkCards({ children, label }: { children: ReactNode; label: string }) {
  return (
    <nav className="k-linkcards" aria-label={label}>
      {children}
    </nav>
  );
}
