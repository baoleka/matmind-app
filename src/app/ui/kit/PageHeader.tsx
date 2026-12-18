/**
 * PageHeader — the one back pattern (plan §1.4 / §3.2). The back control is
 * always a 48px icon button (or router Link) on the LEFT, pulled into the
 * gutter so the chevron aligns with the content edge; the title sits beside
 * it, the `right` slot at the end. The title is a sign: the display tier at
 * --fw-sign, with an optional `eyebrow` over it (Today's date) and a quiet
 * subtitle under it, whose figures are tabular (the counters live
 * there). `variant="crumb"` renders the title as a
 * small muted context line for pages whose content carries its own heading
 * (the technique page). `Screen` delegates its header here.
 *
 * The magnifier is every header's last control, so the search (SPEC §7
 * "Search") is always in the same corner; `search={false}` where the page has
 * a search field of its own.
 */
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { openSearch } from '../../search/searchStore';
import { ChevronLeft, Icon, Search } from '../icons';
import { IconButton } from './IconButton';

export interface PageHeaderBack {
  /** Router destination — rendered as a Link (needs a Router). */
  to?: string;
  /** Handler for history-based back (`navigate(-1)`); also fires on a Link. */
  onBack?: () => void;
  /** Accessible name (default "Back"). */
  label?: string;
}

export interface PageHeaderProps {
  title: ReactNode;
  /** Small line over the title ('title' variant only). */
  eyebrow?: ReactNode;
  subtitle?: ReactNode;
  back?: PageHeaderBack;
  right?: ReactNode;
  /** The magnifier at the end (default true). */
  search?: boolean;
  /**
   * 'title' (default) = the page's sign, an h1 · 'crumb' = small muted context line.
   */
  variant?: 'title' | 'crumb';
  className?: string;
}

function BackControl({ to, onBack, label = 'Back' }: PageHeaderBack) {
  const glyph = <Icon icon={ChevronLeft} size={24} />;
  if (to !== undefined) {
    return (
      <Link to={to} className="k-iconbtn k-pagehead__back" aria-label={label} onClick={onBack}>
        {glyph}
      </Link>
    );
  }
  return (
    <button
      type="button"
      className="k-iconbtn k-pagehead__back"
      aria-label={label}
      onClick={onBack}
    >
      {glyph}
    </button>
  );
}

export function PageHeader({
  title,
  eyebrow,
  subtitle,
  back,
  right,
  search = true,
  variant = 'title',
  className,
}: PageHeaderProps) {
  const classes = ['k-pagehead', variant === 'crumb' ? 'k-pagehead--crumb' : '', className ?? '']
    .filter(Boolean)
    .join(' ');
  return (
    <header className={classes}>
      {back !== undefined && <BackControl {...back} />}
      <div className="k-pagehead__body">
        {variant === 'crumb' ? (
          <p className="k-pagehead__crumb">{title}</p>
        ) : (
          <>
            {eyebrow !== undefined && <p className="k-pagehead__eyebrow">{eyebrow}</p>}
            <h1 className="k-pagehead__title">{title}</h1>
          </>
        )}
        {subtitle !== undefined && <p className="k-pagehead__subtitle">{subtitle}</p>}
      </div>
      {(right !== undefined || search) && (
        <div className="k-pagehead__right">
          {right}
          {search && <IconButton icon={Search} label="Search" onClick={() => openSearch()} />}
        </div>
      )}
    </header>
  );
}
