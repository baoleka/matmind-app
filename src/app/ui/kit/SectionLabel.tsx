/**
 * SectionLabel — the heading over a group of rows or cards, in sentence case
 * (SPEC §8: label size / 600 / --text-2, never capitals). Screens
 * render this instead of a bare `div.k-section-label`, so the danger tone
 * and the right-hand slot (a count, a small action) have one spelling.
 *
 * Without the optional props the markup is exactly the hand-written one:
 * `<div class="k-section-label">…</div>`. A screen that needs other spacing
 * passes a `className` that sets margins only (the quick-nav drawer's
 * `.g-qn-group-title`, the notes' `.t-subhead`): the type, weight and tier
 * stay the kit's, so every section title reads the same.
 */
import type { ReactNode } from 'react';

export interface SectionLabelProps {
  children: ReactNode;
  /**
   * A heading tag when the label heads a real document section (default a
   * `div`): `h2`, `h3` one level down, or `h4` under that (a notes `###
   * subhead` under a section of a pane — DecisionTree's `subheadLevel`).
   */
  as?: 'div' | 'h2' | 'h3' | 'h4';
  /** `danger` = the destructive-zone heading (`.k-section-label--danger`). */
  tone?: 'default' | 'danger';
  /** Trailing slot on the same line (`.k-section-label__right`). */
  right?: ReactNode;
  id?: string;
  className?: string;
}

export function SectionLabel({
  children,
  as: Tag = 'div',
  tone = 'default',
  right,
  id,
  className,
}: SectionLabelProps) {
  const split = right !== undefined && right !== null && right !== false;
  const classes = [
    'k-section-label',
    tone === 'danger' ? 'k-section-label--danger' : '',
    split ? 'k-section-label--split' : '',
    className ?? '',
  ]
    .filter(Boolean)
    .join(' ');
  return (
    <Tag id={id} className={classes}>
      {children}
      {split && <span className="k-section-label__right">{right}</span>}
    </Tag>
  );
}
