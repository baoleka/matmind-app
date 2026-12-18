/**
 * Circular progress ring (due-count on Today, review summary, rehearse
 * countdown). Pure SVG ring (the one hand-drawn SVG in the kit); the arc
 * animates via CSS stroke-dashoffset transition. The zero-due checkmark is a
 * Lucide glyph.
 *
 * Phase 3 (additive, existing call sites unchanged):
 * - `label` is a ReactNode (a `<CountUp>`, a `.k-numeral` span, a
 *   countdown clock). The accessible name is `ariaLabel`, else the label
 *   when it is a string — a caller passing a node MUST pass `ariaLabel`.
 * - `stroke` overrides the arc width (default `max(6, round(size / 15))`;
 *   the 280 px countdown asks for 6).
 * - `labelClassName` hands the label's type to a class: the inline
 *   `fontSize: size / 4.2` is dropped and the class joins `.k-ring__label`.
 * - `className` joins `.k-ring` (a screen's hook, e.g. `.rh-ring .k-ring__arc`).
 */
import type { ReactNode } from 'react';
import { haptic } from '../../pwa/haptics';
import { Check, Illustration } from '../icons';

export interface StatRingProps {
  /** 0..1 */
  progress: number;
  /** The centre: text or a node (then pass `ariaLabel`). */
  label: ReactNode;
  sublabel?: string;
  size?: number;
  onClick?: () => void;
  /** Arc color (CSS color/var). Defaults to the progress line's. */
  color?: string;
  /** Render a checkmark instead of the label (zero-due state, §7). */
  complete?: boolean;
  /** Accessible name; defaults to `label` when it is a string. */
  ariaLabel?: string;
  /** Arc + track width in px (default `max(6, round(size / 15))`). */
  stroke?: number;
  /** Class for the label; replaces the size-derived inline font size. */
  labelClassName?: string;
  /** Extra class on the ring root (`.k-ring`). */
  className?: string;
}

/** The default arc width for a ring of `size` px. */
export function ringStroke(size: number): number {
  return Math.max(6, Math.round(size / 15));
}

export function StatRing({
  progress,
  label,
  sublabel,
  size = 120,
  onClick,
  color = 'var(--track-done)',
  complete = false,
  ariaLabel,
  stroke = ringStroke(size),
  labelClassName,
  className,
}: StatRingProps) {
  const r = size / 2 - stroke;
  const c = 2 * Math.PI * r;
  const clamped = Math.min(1, Math.max(0, progress));
  const check = Math.round(size * 0.34);
  const name = ariaLabel ?? (typeof label === 'string' ? label : '');
  const labelClasses = labelClassName ? `k-ring__label ${labelClassName}` : 'k-ring__label';
  const rootClass = (base: string): string => (className ? `${base} ${className}` : base);

  const inner = (
    <>
      <svg width={size} height={size} aria-hidden="true">
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke="var(--track-rest)"
          strokeWidth={stroke}
        />
        <circle
          className="k-ring__arc"
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke={complete ? 'var(--positive)' : color}
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={c}
          strokeDashoffset={c * (1 - clamped)}
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
        />
      </svg>
      <div className="k-ring__center">
        {complete ? (
          <Illustration
            icon={Check}
            size={check}
            strokeWidth={2.6}
            style={{ color: 'var(--positive)' }}
          />
        ) : labelClassName ? (
          <span className={labelClasses}>{label}</span>
        ) : (
          <span className={labelClasses} style={{ fontSize: size / 4.2 }}>
            {label}
          </span>
        )}
        {sublabel !== undefined && <span className="k-ring__sublabel">{sublabel}</span>}
      </div>
    </>
  );

  if (onClick) {
    return (
      <button
        type="button"
        className={rootClass('k-ring k-ring--tappable')}
        style={{
          width: size,
          height: size,
          background: 'none',
          border: 'none',
          padding: 0,
          color: 'inherit',
        }}
        aria-label={name}
        onClick={() => {
          haptic('tick');
          onClick();
        }}
      >
        {inner}
      </button>
    );
  }
  return (
    <div
      className={rootClass('k-ring')}
      style={{ width: size, height: size }}
      role="img"
      aria-label={name}
    >
      {inner}
    </div>
  );
}
