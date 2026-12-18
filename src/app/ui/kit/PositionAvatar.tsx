/**
 * PositionAvatar — a position as the map draws it (SPEC §8): the station's
 * rounded sign in ink, never a hue. A guard / top / bottom type gives it its
 * glyph, a thematic section the book, anything else a plain circle — never
 * the `other` yellow, which is a technique category. The Library's rows, a
 * position's sheet and the search results share it.
 *
 * `positionKindLabel` (ui/category.ts) is the same thing in words.
 */
import type { PositionRow } from '../../../shared/types';
import { hasPositionType } from '../category';
import { BookOpen, Circle } from '../icons';
import { CategoryAvatar, type CategoryAvatarProps } from './CategoryAvatar';

export interface PositionAvatarProps {
  position: Pick<PositionRow, 'kind' | 'type'>;
  size?: CategoryAvatarProps['size'];
}

export function PositionAvatar({ position, size }: PositionAvatarProps) {
  if (position.kind !== 'thematic' && hasPositionType(position.type)) {
    return <CategoryAvatar type={position.type} size={size} />;
  }
  return (
    <CategoryAvatar
      type="guard"
      size={size}
      icon={position.kind === 'thematic' ? BookOpen : Circle}
    />
  );
}
