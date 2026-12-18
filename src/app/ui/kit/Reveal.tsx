/**
 * Reveal — the shared hide-then-show surface for the review card and the
 * self-test veil (plan §3.2 "Reveal"). Hidden: the content stays in the DOM
 * for layout but is aria-hidden + inert, masked with blur(14px) + contrast
 * crush (unreadable, unselectable, untappable), under a full-size "Reveal"
 * button. Revealed: the content enters with opacity + blur(8px) → 0 over
 * --dur-base on the decel curve; reduced motion (OS or in-app toggle, via
 * MotionConfig) keeps the opacity fade only. No 3D flip.
 *
 * Phase 3 (additive): `compact` (.k-reveal--compact, a 56 px floor instead
 * of 96 px — one self-test step per veil) and `ariaLabel` (the veil's
 * accessible name when several veils share the visible "Reveal", e.g.
 * "Reveal step 2"). Without them the markup is unchanged.
 *
 * Focus (follow-up A4): the veil leaves the DOM when it is pressed, so a
 * veil that HAD focus (a keyboard press, or a click that focused it) hands
 * focus to the content it uncovered — `tabIndex -1` (script-focusable, no
 * tab stop), `preventScroll` (it sits where the veil was) — instead of
 * dropping it to <body>. A screen reader then reads the revealed step, and
 * Tab continues to the next veil. A focus that later lands elsewhere in the
 * same commit (a GradeRow's `autoFocus`, mounted after the last step) wins,
 * as its effect runs after this one. Without a focused veil nothing moves.
 */
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { motion, useReducedMotionConfig } from 'motion/react';
import { haptic } from '../../pwa/haptics';
import { tween } from '../motion';

/** Mask strength of the hidden state, px (7px could be read through). */
export const REVEAL_MASK_BLUR = 14;
/** Blur the revealed content enters from, px. */
export const REVEAL_ENTER_BLUR = 8;

/** Focus the uncovered content without scrolling (it takes the veil's place). */
export function focusRevealed(content: { focus(options?: FocusOptions): void } | null): void {
  content?.focus({ preventScroll: true });
}

/** The veil held focus when pressed: it (or a node inside it) is the active element. */
export function veilHadFocus(
  veil: { contains(other: Node | null): boolean },
  active: Element | null,
): boolean {
  return active !== null && veil.contains(active);
}

export interface RevealProps {
  revealed: boolean;
  onReveal?: () => void;
  /** Veil button text (default "Reveal"). */
  label?: string;
  children: ReactNode;
  /** Mask blur in px (default 14). */
  blur?: number;
  className?: string;
  /** Accessible name of the veil button (default: its visible label). */
  ariaLabel?: string;
  /** Short blocks: `.k-reveal--compact` (56 px floor instead of 96 px). */
  compact?: boolean;
}

export function Reveal({
  revealed,
  onReveal,
  label = 'Reveal',
  children,
  blur = REVEAL_MASK_BLUR,
  className,
  ariaLabel,
  compact = false,
}: RevealProps) {
  const reduced = useReducedMotionConfig() === true;
  // A4: the veil that is pressed leaves the DOM — if it had focus, the content takes it.
  const [takeFocus, setTakeFocus] = useState(false);
  const contentRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (revealed && takeFocus) focusRevealed(contentRef.current);
  }, [revealed, takeFocus]);
  const classes = [
    'k-reveal',
    revealed ? 'k-reveal--shown' : 'k-reveal--hidden',
    compact ? 'k-reveal--compact' : '',
    className ?? '',
  ]
    .filter(Boolean)
    .join(' ');

  if (!revealed) {
    // Custom property so tokens.css owns the filter recipe; only the strength varies.
    const maskStyle = { '--reveal-blur': `${blur}px` } as CSSProperties;
    return (
      <div className={classes}>
        <div
          className="k-reveal__content k-reveal__content--masked"
          style={maskStyle}
          aria-hidden="true"
          inert
        >
          {children}
        </div>
        <button
          type="button"
          className="k-reveal__veil"
          aria-label={ariaLabel}
          onClick={(e) => {
            setTakeFocus(veilHadFocus(e.currentTarget, document.activeElement));
            haptic('tick');
            onReveal?.();
          }}
        >
          <span className="k-reveal__cta">{label}</span>
        </button>
      </div>
    );
  }

  return (
    <div className={classes}>
      <motion.div
        ref={contentRef}
        className="k-reveal__content"
        tabIndex={takeFocus ? -1 : undefined}
        initial={reduced ? { opacity: 0 } : { opacity: 0, filter: `blur(${REVEAL_ENTER_BLUR}px)` }}
        animate={reduced ? { opacity: 1 } : { opacity: 1, filter: 'blur(0px)' }}
        transition={tween('base', 'decel')}
      >
        {children}
      </motion.div>
    </div>
  );
}
