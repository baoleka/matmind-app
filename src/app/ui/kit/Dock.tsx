/**
 * Dock — the screen's main action, always under the thumb (SPEC §8): a bar
 * that sticks to the bottom of the screen, above the tab bar, while a long
 * page scrolls behind it. One per screen: Review's grades, a form's Save, a
 * session's Next.
 *
 * `plain` has no ground of its own: for a screen whose content never reaches
 * it (a question and its Reveal).
 *
 * A notice comes in above it, never over the next tap (`liftToasts`), and
 * the focus is never under it: the page's scroll padding holds its height
 * (WCAG 2.4.11; review 2026-12-17).
 */
import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { liftToasts } from './Toast';

/** Each dock on the page and its height: a screen coming in as another goes holds two. */
const docks = new Map<HTMLElement, number>();

/**
 * What the docks keep clear: the notices stand on the tallest, and Tab
 * scrolls a control out from under it (the page's `scroll-padding-bottom`,
 * above the tab bar's). Written on <html> as its own property, which nothing
 * inherits; with no dock left, the stylesheet's rule again (tokens.css).
 */
function keepClear(): void {
  const tallest = Math.max(0, ...docks.values());
  liftToasts(tallest);
  const root = document.documentElement.style;
  if (tallest === 0) root.removeProperty('scroll-padding-bottom');
  else {
    root.setProperty('scroll-padding-bottom', `calc(var(--bar-h) + ${tallest}px + var(--sp-2))`);
  }
}

export interface DockProps {
  children: ReactNode;
  plain?: boolean;
  className?: string;
}

export function Dock({ children, plain = false, className }: DockProps) {
  const ref = useRef<HTMLDivElement>(null);

  // The observer reports once when it starts, then each time the dock grows
  // (a line, a panel) or shrinks.
  useLayoutEffect(() => {
    const dock = ref.current;
    if (dock === null || typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(() => {
      docks.set(dock, dock.offsetHeight);
      keepClear();
    });
    observer.observe(dock);
    return () => {
      observer.disconnect();
      docks.delete(dock);
      keepClear();
    };
  }, []);

  return (
    <div
      ref={ref}
      className={['k-dock', plain ? 'k-dock--plain' : '', className ?? '']
        .filter(Boolean)
        .join(' ')}
    >
      {children}
    </div>
  );
}
