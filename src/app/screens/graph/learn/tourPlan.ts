/**
 * Flow rehearsal ("tour") route planning (Phase 2 spec §4.5, REQ-tour-*,
 * plan §4.6 follow-up B5) — PURE.
 *
 * Where a tour goes, as opposed to how it is drawn (learn/tour.ts): the
 * branch splice a tap on an alternative plays, the "A-game finish" a
 * Tonight tour aims at, the chain that drills one technique, and "rehearse
 * from here" from any node. The reducer (store/tour.ts) and the surfaces
 * that offer a tour (a sheet's "Rehearse from here", Tonight's "Rehearse
 * chain") read them; the render path never does.
 *
 * No React, no React Flow, no DOM.
 */
import type { GraphElement } from '../../../../shared/graph';
import type { GraphView } from '../graphData';
import { buildChainRoute, type ChainStep } from '../graphLogic';

const byId = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/**
 * Replace step `i` with `techId` and re-route from where it leads:
 * `steps[0..i-1]` + the new step + `buildChainRoute(newStep.next, target)`.
 * A technique with no leads-to (a finish or a dead end) and one that lands
 * on the target end the tour there; a leads-to position with no route on to
 * the target ends it there too, `truncated` ("ended at a dead end").
 */
export function tourBranch(
  view: GraphView,
  steps: readonly ChainStep[],
  i: number,
  techId: string,
  target: string,
): { steps: ChainStep[]; truncated: boolean } {
  const prefix = steps.slice(0, i);
  const pos = steps[i]?.pos ?? view.nodes.get(techId)?.parent ?? null;
  const next = view.nodes.get(techId)?.children[0] ?? null;
  const step: ChainStep = { pos, tech: techId, next };
  if (next === null) return { steps: [...prefix, step], truncated: false };
  const onward = buildChainRoute(next, target, view.elements, view.nodes);
  if (onward.kind === 'ok') return { steps: [...prefix, step, ...onward.steps], truncated: false };
  if (onward.kind === 'adjacent') return { steps: [...prefix, step], truncated: false };
  return { steps: [...prefix, step], truncated: true };
}

/**
 * Route cost from `from` to every reachable node — the same Dijkstra and
 * weights as the shared `findChain` (directed parent + leads edges, meta
 * excluded, priority 1 → 1 else 2), so "cheapest" means what a tour would
 * actually play.
 */
function routeCosts(from: string, elements: readonly GraphElement[]): Map<string, number> {
  const adjacency = new Map<string, { target: string; weight: number }[]>();
  for (const element of elements) {
    const data = element.data;
    if (!('source' in data) || data.kind === 'meta') continue;
    const weight = data.priority === 1 ? 1 : 2;
    const list = adjacency.get(data.source);
    if (list !== undefined) list.push({ target: data.target, weight });
    else adjacency.set(data.source, [{ target: data.target, weight }]);
  }
  const dist = new Map<string, number>([[from, 0]]);
  const done = new Set<string>();
  for (;;) {
    let current: string | null = null;
    let best = Infinity;
    for (const [node, d] of dist) {
      if (!done.has(node) && d < best) {
        best = d;
        current = node;
      }
    }
    if (current === null) return dist;
    done.add(current);
    for (const edge of adjacency.get(current) ?? []) {
      const candidate = best + edge.weight;
      const known = dist.get(edge.target);
      if (known === undefined || candidate < known) dist.set(edge.target, candidate);
    }
  }
}

/**
 * "To an A-game finish" (REQ-tour-18): among the positions reachable from
 * `fromPos` (not itself — unless `includeFrom`, for a chain that already
 * arrived there), the cheapest one holding a priority-1 submission; else the
 * cheapest holding any submission; else the cheapest sink (no technique of
 * it leads anywhere); null when nothing is reachable. Ties go to the smaller
 * id.
 */
export function pickFinish(view: GraphView, fromPos: string, includeFrom = false): string | null {
  const costs = routeCosts(fromPos, view.elements);
  const reachable = view.positionIds
    .filter((id) => (includeFrom || id !== fromPos) && costs.has(id))
    .sort((a, b) => (costs.get(a) ?? 0) - (costs.get(b) ?? 0) || byId(a, b));
  const techniques = (id: string) =>
    (view.nodes.get(id)?.children ?? []).flatMap((t) => {
      const node = view.nodes.get(t);
      return node === undefined ? [] : [node];
    });
  const aGameFinish = reachable.find((id) =>
    techniques(id).some((t) => t.type === 'submission' && t.priority === 1),
  );
  if (aGameFinish !== undefined) return aGameFinish;
  const anyFinish = reachable.find((id) => techniques(id).some((t) => t.type === 'submission'));
  if (anyFinish !== undefined) return anyFinish;
  const sink = reachable.find((id) => techniques(id).every((t) => t.children.length === 0));
  return sink ?? null;
}

/** A chain that rehearses one technique: `tour/start`'s start, target and explicit steps. */
export interface DrillRoute {
  startId: string;
  targetId: string;
  steps: ChainStep[];
}

/**
 * A chain that rehearses `techId` ITSELF — Tonight's "Rehearse chain" (the
 * quiz's drill pins the same first step): its own step first (its position →
 * it → where it leads), then the cheapest route on from there to `target`
 * (default: the A-game finish reachable from where it leads, that position
 * itself included — `pickFinish(…, true)` — else where it leads). The splice
 * is `tourBranch`'s at step 0. `tour/start` with no `steps` would ask
 * `buildChainRoute(position, target)` for the CHEAPEST route, which can open
 * with a sibling technique or skip the drilled one entirely — and a drill's
 * rehearsal logs `steps[0].tech` as its technique. Null for a technique off
 * the map, without a position, or without a leads-to (a finish has no chain
 * to rehearse from it).
 */
export function drillRoute(view: GraphView, techId: string, target?: string): DrillRoute | null {
  const node = view.nodes.get(techId);
  const next = node?.children[0];
  if (node === undefined || node.kind !== 'option' || node.parent === null || next === undefined) {
    return null;
  }
  const wanted = target ?? pickFinish(view, next, true) ?? next;
  const b = tourBranch(view, [], 0, techId, wanted);
  // A truncated splice ends where its last step leads, not at the target.
  const last = b.steps[b.steps.length - 1];
  const targetId = b.truncated ? (last?.next ?? next) : wanted;
  return { startId: node.parent, targetId, steps: b.steps };
}

/**
 * "From here to an A-game finish" (plan §4.6 Flow rehearsal, follow-up B5)
 * from ANY node, not only from Tonight or a quiz miss:
 * - a position: the cheapest route (`tour/start` builds it) to
 *   `pickFinish(view, id)` — origin 'here', nothing logged against a
 *   technique (the chain has no single drilled one);
 * - a technique: `drillRoute` — its own step first, then on to the finish —
 *   a drill (origin 'drill': the rehearsal logs the drilled technique, as
 *   Tonight's "Rehearse chain" and the quiz's drill do).
 * Null when nothing leads anywhere from it (a finish, a dead end, an id off
 * the map): the caller says "No chain from … yet".
 */
export interface RehearseRoute {
  startId: string;
  targetId: string;
  steps?: ChainStep[];
  origin: 'here' | 'drill';
}

export function rehearseFrom(view: GraphView, id: string): RehearseRoute | null {
  const node = view.nodes.get(id);
  if (node?.kind === 'position') {
    const finish = pickFinish(view, id);
    return finish === null ? null : { startId: id, targetId: finish, origin: 'here' };
  }
  const drill = drillRoute(view, id);
  return drill === null ? null : { ...drill, origin: 'drill' };
}
