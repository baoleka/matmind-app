/**
 * The one definition of "the tour asks about this technique right now", read
 * by every surface that masks the asked step: the canvas (`useGraphModel`),
 * the live region (GraphKeys `nameMasked`), the URL (`selectionHidden`) and
 * the wedges. PURE — no React, no DOM.
 */
import type { ChainUi, TourUi } from './graphStore';

/**
 * The asked step's technique while a tour plays and asks it, or null. A tour
 * finished while it asks (the loop row's Finish, the 10-minute nudge's) keeps
 * its phase at 'ask' under its summary, which asks nothing: every surface names
 * the step there (adversarial review round 8: they masked it while a sheet
 * opened on it named it).
 */
export function askedTech(s: {
  tour: Pick<TourUi, 'phase' | 'summary'> | null;
  chain: Pick<ChainUi, 'mode' | 'steps' | 'index'>;
}): string | null {
  const tour = s.chain.mode === 'playing' ? s.tour : null;
  if (tour === null || tour.phase !== 'ask' || tour.summary) return null;
  return s.chain.steps[s.chain.index]?.tech ?? null;
}
