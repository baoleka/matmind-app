/**
 * CategoryAvatar — what kind of thing a row is about, as the map draws it
 * (SPEC §8): a technique is a round stop in its line's colour with its glyph
 * on it, a position a station — a rounded sign in ink with its kind inside.
 * The glyph is the second channel: a category is never colour alone.
 *
 * The colour comes from `data-tone` (tokens.css `[data-tone]`), so the kit
 * holds no inline style for it. `null` or an unknown type is `other`.
 * Decorative next to the row's text: aria-hidden unless `ariaLabel` names it.
 */
import { categoryGlyph, categoryTone } from '../category';
import { Icon, type LucideIcon } from '../icons';

export interface CategoryAvatarProps {
  /** Technique / position type; `null` = uncategorised (`other`). */
  type: string | null;
  /** 36 (list rows, default) · 28 (dense rows, a card's subject) · 20 (in a chip or a line). */
  size?: 20 | 28 | 36;
  /** Another glyph on the same sign (a thematic position's book). */
  icon?: LucideIcon;
  /** Accessible name — omit when the row's text already says it. */
  ariaLabel?: string;
  className?: string;
}

/** Glyph px per disc size: the disc's own proportion, not an IconSize step. */
const GLYPH_PX = { 20: 12, 28: 16, 36: 20 } as const;

export function CategoryAvatar({
  type,
  size = 36,
  icon,
  ariaLabel,
  className,
}: CategoryAvatarProps) {
  const category = type ?? 'other';
  const labelled = ariaLabel !== undefined;
  const classes = ['k-catav', `k-catav--${size}`, className ?? ''].filter(Boolean).join(' ');
  return (
    <span
      className={classes}
      data-tone={categoryTone(category)}
      role={labelled ? 'img' : undefined}
      aria-label={ariaLabel}
      aria-hidden={labelled ? undefined : true}
    >
      <Icon icon={icon ?? categoryGlyph(category)} size={GLYPH_PX[size]} strokeWidth={2} />
    </span>
  );
}
