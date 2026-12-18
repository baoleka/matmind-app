/**
 * Quick-nav "Gaps" (Phase 2 spec §3.11, REQ-gaps-*, plan P13) — PURE.
 *
 * Three actionable holes in the gameplan map:
 * - `noOutgoing`: positions with no technique at all — including IMPLICIT
 *   ones (a leads-to target with no position row: "not in library", the
 *   strongest gap) — most-arrived-at first (hubs with nothing to do), then
 *   by name;
 * - `noLeadsTo`: techniques that lead nowhere, EXCEPT submissions (a finish
 *   is not a gap, DEC-18) — A-game first (priority ascending, unset last),
 *   then by name;
 * - `neverReviewedAGame`: priority-1 techniques never reviewed (the New tab
 *   already lists every never-reviewed technique; this is the A-game subset,
 *   DEC-19), by name.
 *
 * No React, no React Flow, no DOM.
 */
import type { GraphNodeInfo, GraphView } from '../graphData';

export interface GapPosition {
  id: string;
  name: string;
  /** A leads-to target with no position row (dashed station, "not in library"). */
  implicit: boolean;
  /** Techniques leading here. */
  inDegree: number;
}

export interface GapItems {
  noOutgoing: GapPosition[];
  noLeadsTo: GraphNodeInfo[];
  neverReviewedAGame: GraphNodeInfo[];
}

const byName = (a: { name: string; id: string }, b: { name: string; id: string }): number =>
  a.name.localeCompare(b.name) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

export function gapItems(view: GraphView): GapItems {
  const inDegree = new Map<string, number>();
  const labels = new Map<string, string>();
  for (const element of view.elements) {
    const data = element.data;
    if ('source' in data) {
      if (data.kind === 'leads') inDegree.set(data.target, (inDegree.get(data.target) ?? 0) + 1);
    } else if (data.kind === 'position') {
      labels.set(data.id, data.label);
    }
  }

  const noOutgoing: GapPosition[] = [];
  for (const id of view.positionIds) {
    const node = view.nodes.get(id);
    if (node !== undefined && node.children.length > 0) continue;
    noOutgoing.push({
      id,
      name: node?.name ?? labels.get(id) ?? id,
      implicit: node === undefined,
      inDegree: inDegree.get(id) ?? 0,
    });
  }
  noOutgoing.sort((a, b) => b.inDegree - a.inDegree || byName(a, b));

  const techniques = [...view.nodes.values()].filter((n) => n.kind === 'option');
  const noLeadsTo = techniques
    .filter((t) => t.children.length === 0 && t.type !== 'submission')
    .sort((a, b) => (a.priority ?? Infinity) - (b.priority ?? Infinity) || byName(a, b));
  const neverReviewedAGame = techniques
    .filter((t) => t.priority === 1 && (t.srs === null || t.srs.status === 'new'))
    .sort(byName);

  return { noOutgoing, noLeadsTo, neverReviewedAGame };
}
