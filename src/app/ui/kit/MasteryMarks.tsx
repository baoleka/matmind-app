/**
 * MasteryMarks — a position's cards on one short line: one stop per card,
 * filled by how well it is known, the due ones in the accent (SPEC §8). It
 * says at a glance what "6 techniques · 1 due" says in words, so the words
 * always stand beside it.
 *
 * Best known first, due ones last (shared/srs.ts `sortMarks`). A position with
 * more cards than the line holds keeps its picture: every due one while they
 * fit, since they are counted in words beside it, and the others in their
 * shares. The line's name counts them all.
 */
import type { MasteryMark } from '../../../shared/srs';

/** More stops than this crowd a card's head; a list's row gives its own `max`. */
export const MARKS_MAX = 12;

export interface MasteryMarksProps {
  marks: readonly MasteryMark[];
  /** The most stops to draw (default `MARKS_MAX`). */
  max?: number;
  /** sm = in a list row (default) · md = on a card's own head. */
  size?: 'sm' | 'md';
  className?: string;
}

/** "5 of 12 mastered, 2 due" — the line's accessible name. */
export function marksName(marks: readonly MasteryMark[]): string {
  const mastered = marks.filter((m) => m.level === 3).length;
  const due = marks.filter((m) => m.due).length;
  const known = `${mastered} of ${marks.length} mastered`;
  return due > 0 ? `${known}, ${due} due` : known;
}

/** `n` of `marks`, evenly spread from the first to the last. */
function spread(marks: readonly MasteryMark[], n: number): readonly MasteryMark[] {
  if (marks.length <= n) return marks;
  const step = n > 1 ? (marks.length - 1) / (n - 1) : 0;
  const picked = new Set(Array.from({ length: n }, (_, i) => Math.round(i * step)));
  return marks.filter((_, i) => picked.has(i));
}

/** At most `max` of sorted `marks`: the due ones while they fit, then the others in their shares. */
export function thinMarks(marks: readonly MasteryMark[], max: number): readonly MasteryMark[] {
  if (marks.length <= max) return marks;
  const due = marks.filter((mark) => mark.due);
  const others = marks.filter((mark) => !mark.due);
  const room = Math.min(due.length, others.length > 0 ? max - 1 : max);
  return [...spread(others, max - room), ...spread(due, room)];
}

export function MasteryMarks({
  marks,
  max = MARKS_MAX,
  size = 'sm',
  className,
}: MasteryMarksProps) {
  if (marks.length === 0) return null;
  return (
    <span
      className={['k-marks', size === 'md' ? 'k-marks--md' : '', className ?? '']
        .filter(Boolean)
        .join(' ')}
      role="img"
      aria-label={marksName(marks)}
    >
      {thinMarks(marks, max).map((mark, i) => (
        <i key={i} className={mark.due ? 'k-stop is-due' : 'k-stop'} data-level={mark.level} />
      ))}
    </span>
  );
}
