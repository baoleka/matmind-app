/**
 * TextLink — a way on, in words (SPEC §8): ink, 600, a 48 px target and a
 * chevron that says it goes somewhere. Links are ink, never the accent: the
 * accent says "needs you now", and a link is only ever an offer.
 *
 * A router Link with `to`, else a button with `onClick` (a tap that must do
 * something before it goes). `quiet` drops the chevron, for a link inside a
 * line of text, and for one that opens the rest of a text where it stands
 * (`expanded` says whether it is open).
 */
import type { ReactNode } from 'react';
import { Link, type To } from 'react-router';
import { haptic } from '../../pwa/haptics';
import { ChevronRight, Icon } from '../icons';

export interface TextLinkProps {
  children: ReactNode;
  to?: To;
  onClick?: () => void;
  ariaLabel?: string;
  quiet?: boolean;
  /** Set on a button that opens something in place: `aria-expanded`. */
  expanded?: boolean;
  className?: string;
}

export function TextLink({
  children,
  to,
  onClick,
  ariaLabel,
  quiet = false,
  expanded,
  className,
}: TextLinkProps) {
  const classes = ['k-link', className ?? ''].filter(Boolean).join(' ');
  const body = (
    <>
      <span className="k-link__text">{children}</span>
      {!quiet && <Icon icon={ChevronRight} size={16} className="k-link__go" />}
    </>
  );
  const tap = (): void => {
    haptic('tick');
    onClick?.();
  };
  if (to !== undefined) {
    return (
      <Link to={to} className={classes} aria-label={ariaLabel} onClick={tap}>
        {body}
      </Link>
    );
  }
  return (
    <button
      type="button"
      className={classes}
      aria-label={ariaLabel}
      aria-expanded={expanded}
      onClick={tap}
    >
      {body}
    </button>
  );
}
