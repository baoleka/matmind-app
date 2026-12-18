/**
 * ProgressTrack — progress as a line with one stop per step and a "you are
 * here" (SPEC §8): the week's theme, a Review or Rehearse session, a Rules
 * drill. Every progress of the app is this one drawing.
 *
 * Above TRACK_MAX_STOPS the stops would touch on a phone, so only the line
 * and "you are here" are drawn, at the true fraction — never a rounded count.
 * The numbers stand beside it in words; `label` is its accessible name.
 */
import type { CSSProperties } from 'react';

/** A stop needs ~11 px to stand apart on the narrowest line (a session's bar, 250 px). */
export const TRACK_MAX_STOPS = 22;

export interface ProgressTrackProps {
  done: number;
  total: number;
  /** What the line measures ("Cards of the week"), read before "9 of 17". */
  label: string;
  className?: string;
}

export function ProgressTrack({ done, total, label, className }: ProgressTrackProps) {
  if (total <= 0) return null;
  const at = Math.min(Math.max(0, done), total);
  const plain = total > TRACK_MAX_STOPS;
  const finished = at >= total;
  return (
    <div
      className={['k-track', plain ? 'k-track--plain' : '', className ?? '']
        .filter(Boolean)
        .join(' ')}
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={total}
      aria-valuenow={at}
      aria-valuetext={`${at} of ${total}`}
      style={{ '--n': total, '--d': at } as CSSProperties}
    >
      {plain
        ? !finished && <i className="k-track__stop is-here" />
        : Array.from({ length: total }, (_, i) => (
            <i
              key={i}
              className={
                i < at
                  ? 'k-track__stop is-done'
                  : i === at
                    ? 'k-track__stop is-here'
                    : 'k-track__stop'
              }
            />
          ))}
    </div>
  );
}
