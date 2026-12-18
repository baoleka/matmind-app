/**
 * The route of a path preview (Phase 2 spec §4.4, REQ-preview-*) — PURE.
 *
 * `previewRoute` is the chain route from the first node's position to the
 * second's, over the shared `buildChainRoute` (Dijkstra, A-game preferred);
 * when no forward route exists the reverse is tried (the skeleton is a DAG, so
 * one direction usually exists); two nodes in the same position are `adjacent`.
 *
 * Apart from learn/focus.ts, which draws a preview: only the lazy focus slice
 * plans one.
 *
 * No React, no React Flow, no DOM.
 */
import { buildChainRoute, type ChainStep } from '../graphLogic';
import type { GraphView } from '../graphData';

export type PreviewRoute =
  | { kind: 'ok'; steps: ChainStep[]; reverse: boolean }
  /**
   * Both ends share a position — no technique lies between them. `edgeId` is
   * the collapsed skeleton edge between the two positions when one exists
   * (`me_<a>__<b>`, else `me_<b>__<a>`), null otherwise (the same position).
   */
  | { kind: 'adjacent'; edgeId: string | null }
  | { kind: 'none' };

/** The position a node stands for: itself, or a technique's parent; null when unknown. */
export function positionOf(view: GraphView, id: string): string | null {
  const node = view.nodes.get(id);
  if (node !== undefined) return node.kind === 'position' ? id : node.parent;
  return view.positionIds.includes(id) ? id : null; // implicit leads_to target
}

function metaEdgeBetween(view: GraphView, a: string, b: string): string | null {
  const ids = new Set(view.metaEdges.map((e) => e.data.id));
  if (ids.has(`me_${a}__${b}`)) return `me_${a}__${b}`;
  if (ids.has(`me_${b}__${a}`)) return `me_${b}__${a}`;
  return null;
}

/** The route a preview from `fromId` to `toId` would play (forward, else reversed). */
export function previewRoute(view: GraphView, fromId: string, toId: string): PreviewRoute {
  const a = positionOf(view, fromId);
  const b = positionOf(view, toId);
  if (a === null || b === null) return { kind: 'none' };
  const forward = buildChainRoute(a, b, view.elements, view.nodes);
  if (forward.kind === 'ok') return { kind: 'ok', steps: forward.steps, reverse: false };
  if (forward.kind === 'adjacent') return { kind: 'adjacent', edgeId: metaEdgeBetween(view, a, b) };
  const backward = buildChainRoute(b, a, view.elements, view.nodes);
  if (backward.kind === 'ok') return { kind: 'ok', steps: backward.steps, reverse: true };
  return { kind: 'none' };
}
