/**
 * MasteryGlyph — one card's mark: a stop, filled by how well the card is
 * known (SPEC §8 "how full a shape is = how well you know it"). The level is
 * the fill, so it reads in greyscale; the colour only says due, and the
 * accessible name is always "Mastery: <status>". The same stop draws a
 * position's cards (MasteryMarks) and the discs of the map.
 *
 * A due card keeps its level when the caller knows it (`level`, from
 * shared/srs.ts `masteryLevel`): "due" says when, never how well. Without it
 * a due stop is full.
 */
import type { MasteryLevel } from '../../../shared/srs';
import type { SrsStatus } from '../../../shared/types';

/** The fill a status stands for when the caller gives no level. */
export const STATUS_LEVEL: Readonly<Record<SrsStatus, MasteryLevel>> = {
  new: 0,
  learning: 1,
  reviewing: 2,
  mastered: 3,
  due: 3,
};

export type MasteryGlyphSize = 16 | 20;

export interface MasteryGlyphProps {
  status: SrsStatus;
  /** How well a due card is known (`masteryLevel`); other statuses carry their own. */
  level?: MasteryLevel;
  /** 16 inline with text (default) · 20 as a row's own mark. */
  size?: MasteryGlyphSize;
  /** Also print the status word next to the stop. */
  label?: boolean;
  /** Looping attention pulse — due only, stops under reduced motion. Default off. */
  pulse?: boolean;
  className?: string;
}

export function MasteryGlyph({
  status,
  level,
  size = 16,
  label = false,
  pulse = false,
  className,
}: MasteryGlyphProps) {
  const classes = [
    'k-mastery',
    `k-mastery--${status}`,
    size === 20 ? 'k-mastery--20' : '',
    pulse && status === 'due' ? 'k-mastery--pulse' : '',
    className ?? '',
  ]
    .filter(Boolean)
    .join(' ');
  const fill = status === 'due' ? (level ?? STATUS_LEVEL.due) : STATUS_LEVEL[status];
  return (
    <span className={classes} role="img" aria-label={`Mastery: ${status}`}>
      <i className="k-stop" data-level={fill} aria-hidden="true" />
      {label && <span className="k-mastery__label">{status}</span>}
    </span>
  );
}
