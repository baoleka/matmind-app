/**
 * Where a position leads (Phase 2 spec §4.2, REQ-portal-*, plan P5) — PURE.
 * The "Leads to" chips of an open position's card: each names a position its
 * techniques lead to, and a tap (`portal/go`) glides there while this one
 * stays open.
 */
import type { GraphView } from '../graphData';

export interface PortalTarget {
  id: string;
  /** Techniques of the source position leading there. */
  count: number;
  /** Due techniques waiting AT the target (what you would go there for). */
  dueCount: number;
  /** A leads-to target with no position row (dashed station). */
  implicit: boolean;
}

const byId = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/**
 * Distinct leads-to positions of `positionId`'s techniques (never itself),
 * most-travelled first (count desc, then id); with `within` (an active focus
 * set) only targets inside it.
 */
export function portalTargets(
  view: GraphView,
  positionId: string,
  within?: ReadonlySet<string>,
): PortalTarget[] {
  const source = view.nodes.get(positionId);
  if (source === undefined || source.kind !== 'position') return [];
  const counts = new Map<string, number>();
  for (const techId of source.children) {
    const target = view.nodes.get(techId)?.children[0];
    if (target === undefined || target === positionId) continue;
    if (within !== undefined && !within.has(target)) continue;
    counts.set(target, (counts.get(target) ?? 0) + 1);
  }
  return [...counts]
    .map(([id, count]) => {
      const node = view.nodes.get(id);
      const due = (node?.children ?? []).filter((c) => view.nodes.get(c)?.srs?.dueToday === true);
      return { id, count, dueCount: due.length, implicit: node === undefined };
    })
    .sort((a, b) => b.count - a.count || byId(a.id, b.id));
}
