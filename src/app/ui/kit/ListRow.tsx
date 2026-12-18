/**
 * List row — full-width touch target, ellipsized text (plan §3.2 "List rows
 * 56px … inset separators"; phase4 spec §1.2 / §3.2 R-1..R-7).
 *
 * Without the Phase 4 props the markup is exactly what it always was:
 * `button.k-row.k-row--tappable` with `onClick`, `div.k-row` without.
 * - `secondaryAction` next to `onClick`: TWO controls in one row, never
 *   nested — `div.k-row.k-row--split` holding `button.k-row__main` (the row's
 *   tap) and `span.k-row__action` (e.g. an edit `k-iconbtn`).
 * - `indent={1}` (`k-row--indent`): a child row under a parent row.
 * - `strong` (`k-row--strong`): a heavier primary line (a parent row).
 * - `separator`: `inset` (the default — the hairline starts under the text
 *   column, drawn by `.k-row` itself; passing it explicitly adds
 *   `k-row--sep-inset`), `full` or `none`.
 * - `current` (`k-row--current` + `aria-current="page"`): the row whose
 *   detail is open beside the list (the two-pane Library, R-7).
 * - `expanded`: the tap opens a block right under the row, which the list
 *   draws (a concept's definition in the search): `aria-expanded`, and a
 *   chevron that points down, then up.
 *
 * `RowGlyph` is the `leading` of a thing that is neither a technique nor a
 * position (a concept, a rule, a tool): a quiet glyph in the avatar's column,
 * so every name of a list starts on one line.
 */
import type { ReactNode } from 'react';
import { ChevronDown, ChevronRight, Icon, type LucideIcon } from '../icons';

export interface ListRowProps {
  primary: ReactNode;
  secondary?: ReactNode;
  leading?: ReactNode;
  trailing?: ReactNode;
  onClick?: () => void;
  /** Show a chevron when tappable (default true). */
  chevron?: boolean;
  /** A second control at the row's end (with `onClick`: a split row, two buttons). */
  secondaryAction?: ReactNode;
  /** 1 = a child row, indented one step. */
  indent?: 0 | 1;
  /** Heavier primary text (a parent row). */
  strong?: boolean;
  /** Separator under the row (default inset). */
  separator?: 'inset' | 'full' | 'none';
  /** The row whose detail is open (aria-current="page"). */
  current?: boolean;
  /** The tap opens a block under the row: whether it is open. */
  expanded?: boolean;
}

export function RowGlyph({ icon }: { icon: LucideIcon }) {
  return (
    <span className="k-row__glyph">
      <Icon icon={icon} size={24} />
    </span>
  );
}

export function ListRow({
  primary,
  secondary,
  leading,
  trailing,
  onClick,
  chevron = true,
  secondaryAction,
  indent = 0,
  strong = false,
  separator,
  current = false,
  expanded,
}: ListRowProps) {
  const body = (
    <>
      {leading}
      <div className="k-row__body">
        <div className="k-row__primary">{primary}</div>
        {secondary !== undefined && <div className="k-row__secondary">{secondary}</div>}
      </div>
      {trailing}
      {onClick && chevron ? (
        <Icon
          icon={expanded === undefined ? ChevronRight : ChevronDown}
          size={16}
          className="k-row__chevron"
        />
      ) : null}
    </>
  );
  const modifiers = [
    indent === 1 ? 'k-row--indent' : '',
    strong ? 'k-row--strong' : '',
    separator !== undefined ? `k-row--sep-${separator}` : '',
    current ? 'k-row--current' : '',
  ].filter(Boolean);
  const classes = (base: string): string => [base, ...modifiers].join(' ');
  const ariaCurrent = current ? 'page' : undefined;
  const action =
    secondaryAction !== undefined ? <span className="k-row__action">{secondaryAction}</span> : null;

  if (onClick && action !== null) {
    return (
      <div className={classes('k-row k-row--split')}>
        <button type="button" className="k-row__main" onClick={onClick} aria-current={ariaCurrent}>
          {body}
        </button>
        {action}
      </div>
    );
  }
  if (onClick) {
    return (
      <button
        type="button"
        className={classes('k-row k-row--tappable')}
        onClick={onClick}
        aria-current={ariaCurrent}
        aria-expanded={expanded}
      >
        {body}
      </button>
    );
  }
  return (
    <div className={classes('k-row')} aria-current={ariaCurrent}>
      {body}
      {action}
    </div>
  );
}
