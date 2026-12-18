/**
 * Focus (DOI ego view, Phase 2 spec §4.4, REQ-focus-*) — PURE.
 *
 * `focusSet` is what a focus keeps lit: all that is within `degree` STEPS, a
 * step being one technique with the position it starts from and the one it
 * leads to. It is followed forwards (what can come next) and backwards (what
 * brings you there), never there and back: how else one gets to a neighbour,
 * or what else a technique's own position offers, is not on the way. An edge
 * belongs to the set iff both of its ends do.
 *
 * What a path preview draws is here too (`previewEdges`); its route is worked
 * out in learn/pathPreview.ts, which only the focus slice needs.
 *
 * No React, no React Flow, no DOM.
 */
import type { GraphView } from '../graphData';
import type { GraphUi, PathPreview } from '../graphStore';
import { routeEdges } from './tour';

export type FocusDegree = 1 | 2;

export interface FocusSet {
  nodes: ReadonlySet<string>;
  edges: ReadonlySet<string>;
}

/** The parent (`pe_`) and leads (`le_`) edges, never the collapsed `me_` skeleton. */
interface Adjacency {
  next: ReadonlyMap<string, readonly string[]>;
  before: ReadonlyMap<string, readonly string[]>;
  edges: readonly { id: string; a: string; b: string }[];
}

const adjacencies = new WeakMap<GraphView, Adjacency>();

function adjacency(view: GraphView): Adjacency {
  const cached = adjacencies.get(view);
  if (cached !== undefined) return cached;
  const next = new Map<string, string[]>();
  const before = new Map<string, string[]>();
  const edges: { id: string; a: string; b: string }[] = [];
  const link = (map: Map<string, string[]>, from: string, to: string): void => {
    const list = map.get(from);
    if (list !== undefined) list.push(to);
    else map.set(from, [to]);
  };
  for (const { data } of view.elements) {
    if (!('source' in data) || data.kind === 'meta') continue;
    edges.push({ id: data.id, a: data.source, b: data.target });
    link(next, data.source, data.target);
    link(before, data.target, data.source);
  }
  const made = { next, before, edges };
  adjacencies.set(view, made);
  return made;
}

const byId = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/**
 * Nodes within `degree` steps of `id`, both ways (positions included), and the
 * element edges whose two ends are both in that set. Sorted by id, so the
 * result is identical for any element order.
 */
export function focusSet(view: GraphView, id: string, degree: FocusDegree): FocusSet {
  const { next, before, edges } = adjacency(view);
  const seen = new Set<string>([id]);
  // A step is two edges; a technique stands in the middle of its own.
  const hops = 2 * degree - (view.nodes.get(id)?.kind === 'option' ? 1 : 0);
  for (const way of [next, before]) {
    const walked = new Set<string>([id]);
    let frontier = [id];
    for (let hop = 0; hop < hops; hop += 1) {
      frontier = frontier.flatMap((node) => way.get(node) ?? []).filter((n) => !walked.has(n));
      for (const n of frontier) walked.add(n);
    }
    for (const n of walked) seen.add(n);
  }
  const edgeIds = edges.filter((e) => seen.has(e.a) && seen.has(e.b)).map((e) => e.id);
  return { nodes: new Set([...seen].sort(byId)), edges: new Set(edgeIds.sort(byId)) };
}

/** The focus set of the current focus (null without focus). */
export function selectFocusSet(s: Pick<GraphUi, 'focus'>, view: GraphView): FocusSet | null {
  return s.focus === null ? null : focusSet(view, s.focus.id, s.focus.degree);
}

/** The edges a preview draws: its route, or the adjacent `me_` edge. */
export function previewEdges(p: PathPreview, view: GraphView): string[] {
  if (p.steps.length === 0) return p.adjacentEdge === null ? [] : [p.adjacentEdge];
  const from = p.reverse ? p.to : p.from;
  const node = view.nodes.get(from);
  return routeEdges(node?.kind === 'option' ? (node.parent ?? from) : from, p.steps);
}
