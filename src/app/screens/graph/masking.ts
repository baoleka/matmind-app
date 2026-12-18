/**
 * Whether the canvas masks a technique's name right now, for the surfaces
 * that read a name out beside it: the live region (GraphKeys `announce`) and
 * the wedges' labels (adversarial review round 9: the wedges kept a rule of
 * their own, which masked a step the tour had shown). The canvas's `masked`
 * flag (useGraphModel) applies the same rule from the sets it builds once per
 * model (`tourShown`, `asking`), and tests/graph-model.test.ts holds the two
 * together; the URL masks only the selection (`selectionHidden`). PURE — no
 * React, no DOM; read by the lazy surfaces only, so the store's static
 * imports stay as they are.
 */
import { askedTech } from './askedTech';
import type { GraphView } from './graphData';
import type { GraphUi } from './graphStore';
import { stepShown } from './learn/tour';

/** What a hidden name reads as, wherever it would be written. */
export const HIDDEN_NAME = 'Hidden technique';

/**
 * Recall hides the technique and no tour step shows it (a step shows its
 * technique by `drawnEdges`' rule, `stepShown`), or it is the tour's ask step
 * (`askedTech`). Whatever reads a name out says "hidden" exactly then.
 */
export function nameMasked(
  s: Pick<GraphUi, 'recall' | 'tour' | 'chain'>,
  id: string,
  view: GraphView,
): boolean {
  if (view.nodes.get(id)?.kind !== 'option') return false;
  const tour = s.chain.mode === 'playing' ? s.tour : null;
  if (askedTech(s) === id) return true;
  if (!s.recall.on || s.recall.revealed.has(id)) return false;
  if (tour === null) return true;
  return !s.chain.steps.some((step, i) => step.tech === id && stepShown(i, tour.shownTo));
}
