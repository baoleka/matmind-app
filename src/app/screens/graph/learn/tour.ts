/**
 * Flow rehearsal ("tour") helpers (Phase 2 spec §4.5, REQ-tour-*) — PURE.
 *
 * A tour walks a chain route one step at a time (`ChainStep { pos, tech,
 * next }`): "what comes next from here?" → reveal → next. These helpers are
 * what the reducer (store/tour.ts) and the render model (`useGraphModel`)
 * share: the step's alternatives (sibling techniques you could branch into) and
 * the edges drawn so far.
 *
 * What only the reducer and the rehearsal's own surfaces need, never the render
 * path, is apart: the clock and the pace in learn/tourClock.ts, the route's
 * PLANNING (the branch splice, the "A-game finish" a Tonight tour aims at, the
 * drill and "rehearse from here" routes) in learn/tourPlan.ts.
 *
 * No React, no React Flow, no DOM.
 */
import type { GraphView } from '../graphData';
import { chainHighlight, type ChainStep } from '../graphLogic';

const byId = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** The other techniques of the step's position — the branches a tap can take, sorted by id. */
export function tourAlternatives(view: GraphView, step: ChainStep): string[] {
  if (step.pos === null) return [];
  const children = view.nodes.get(step.pos)?.children ?? [];
  return children.filter((id) => id !== step.tech).sort(byId);
}

function stepEdges(step: ChainStep): string[] {
  const ids: string[] = [];
  if (step.pos !== null) ids.push(`pe_${step.pos}__${step.tech}`);
  if (step.next !== null) ids.push(`le_${step.tech}__${step.next}`);
  return ids;
}

/**
 * Whether route step `i` is out — its name shown, its edges drawn: every
 * step up to the pass's high-water mark (`TourUi.shownTo`), whatever the
 * current index. Prev never hides a step the learner revealed, and Next
 * back onto it never asks it again (A10).
 */
export const stepShown = (i: number, shownTo: number): boolean => i <= shownTo;

/** Route edges drawn so far: the `pe_` / `le_` of every step shown (`stepShown`). */
export function drawnEdges(steps: readonly ChainStep[], shownTo: number): ReadonlySet<string> {
  const ids = new Set<string>();
  steps.forEach((step, i) => {
    if (stepShown(i, shownTo)) for (const id of stepEdges(step)) ids.add(id);
  });
  return ids;
}

/** Every edge id of the route (= `chainHighlight(startId, steps).edgeIds`). */
export function routeEdges(startId: string, steps: readonly ChainStep[]): string[] {
  return chainHighlight(startId, steps).edgeIds;
}
