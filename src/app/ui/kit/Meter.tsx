/**
 * Meter — how much of something there is, as a short bar (SPEC §8): Today's
 * "What's fading". A fraction, not steps: what goes stop by stop is a
 * ProgressTrack. The number always stands beside it, so the bar itself is
 * silent.
 */
import type { CSSProperties } from 'react';

export interface MeterProps {
  /** 0..1; anything else is brought inside. */
  value: number;
  className?: string;
}

export function Meter({ value, className }: MeterProps) {
  const share = Number.isFinite(value) ? Math.min(Math.max(0, value), 1) : 0;
  return (
    <span
      className={['k-meter', className ?? ''].filter(Boolean).join(' ')}
      aria-hidden="true"
      style={{ '--v': share } as CSSProperties}
    />
  );
}
