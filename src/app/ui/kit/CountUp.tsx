/**
 * CountUp — a numeral that counts from where it is to `value` (phase3 spec
 * §4 "Count-up", D17): the review summary's "n reviewed" inside its ring.
 *
 * Driven by a MotionValue: `animate()` tweens it and `useTransform(Math.round)`
 * hands whole numbers to a `motion.span`, which writes the text node
 * directly — no React state, no re-render per frame. Duration grows with
 * the count and caps at 600 ms (`min(0.6, 0.12 + n · 0.03)` s) on the decel
 * curve, so a big session never makes the learner wait.
 *
 * Reduced motion (OS or the in-app toggle, via `<MotionConfig>`): the value
 * is set at once. `animate()` on a bare MotionValue does not read
 * MotionConfig, hence the explicit `useReducedMotionConfig()` branch.
 *
 * Decorative for assistive tech: callers put the final count in an
 * accessible name (StatRing `ariaLabel`), never in the ticking text.
 */
import { useEffect } from 'react';
import {
  animate,
  motion,
  useMotionValue,
  useReducedMotionConfig,
  useTransform,
} from 'motion/react';
import { easings } from '../motion';

export interface CountUpProps {
  value: number;
  /** Seconds; default `countUpDuration(value)`. */
  durationS?: number;
  className?: string;
}

/** Longest count-up, seconds (the summary never waits longer). */
export const COUNT_UP_MAX_S = 0.6;

/** `min(0.6, 0.12 + |n| · 0.03)` seconds. */
export function countUpDuration(value: number): number {
  return Math.min(COUNT_UP_MAX_S, 0.12 + Math.abs(value) * 0.03);
}

export function CountUp({ value, durationS, className }: CountUpProps) {
  const reduced = useReducedMotionConfig() === true;
  // Reduced motion starts (and stays) at the value; otherwise from 0.
  const count = useMotionValue(reduced ? value : 0);
  const shown = useTransform(count, (v) => Math.round(v));

  useEffect(() => {
    if (reduced) {
      count.jump(value);
      return;
    }
    const controls = animate(count, value, {
      duration: durationS ?? countUpDuration(value),
      ease: easings.decel,
    });
    return () => controls.stop();
  }, [count, value, durationS, reduced]);

  return <motion.span className={className}>{shown}</motion.span>;
}
