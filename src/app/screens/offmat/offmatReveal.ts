/**
 * Bringing a part of a view under the sticky view switch (SPEC §7 "Off the
 * mat"): a tile's card, a session's log, a fold of Compete. Placed by hand
 * rather than with `scrollIntoView`, which knows nothing of what is stuck at
 * the top.
 */

/** The room left between the view switch and what comes under it. */
const GAP_PX = 12;

/** Scroll `target` to the top of the free part of the screen. */
export function scrollUnderTabs(target: Element): void {
  // Under the switch once it sticks: its `top` plus its height, not where it
  // sits before the page scrolls (review s4).
  const tabs = document.querySelector<HTMLElement>('.om-tabs');
  const under =
    tabs === null ? 0 : (Number.parseFloat(getComputedStyle(tabs).top) || 0) + tabs.offsetHeight;
  const top = window.scrollY + target.getBoundingClientRect().top - under - GAP_PX;
  window.scrollTo({ top: Math.max(0, top), left: 0, behavior: 'instant' });
}

/** Bring the element of this id into view and move focus to it, on the next frame. */
export function revealById(id: string): void {
  requestAnimationFrame(() => {
    const target = document.getElementById(id);
    if (target === null) return;
    scrollUnderTabs(target);
    target.focus({ preventScroll: true });
  });
}
