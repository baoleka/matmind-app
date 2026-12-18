/**
 * Which lines the map has (SPEC §7) — PURE, main thread. One line per
 * (position, destination, category): "the sweeps from Single Leg X to Half
 * Guard Top". While a position is open its lines leave from its strip's
 * bottom instead, one per (track, destination): a category whose stops are
 * shared out over both columns has two tracks.
 */
import { categoryTone, type CategoryTone } from '../../../ui/category';
import type { GraphNodeInfo, GraphView } from '../graphData';
import { destinationOf, stripOf } from '../layout/strip';

export interface MapLink {
  id: string;
  a: string;
  b: string;
  tone: CategoryTone;
  /** The techniques that take it, in the deck's order. */
  techniques: readonly string[];
  /** The strip's track it carries on, or null: it leaves the station itself. */
  track: number | null;
}

/** The lines a set of techniques makes. */
function linksFrom(
  view: GraphView,
  a: string,
  techniques: readonly string[],
  track: number | null,
): MapLink[] {
  const links = new Map<string, { link: Omit<MapLink, 'techniques'>; techniques: string[] }>();
  for (const id of techniques) {
    const info: GraphNodeInfo | undefined = view.nodes.get(id);
    const b = info === undefined ? null : destinationOf(view, info);
    if (info === undefined || b === null) continue;
    const tone = categoryTone(info.type);
    const key = `${a}|${b}|${tone}${track === null ? '' : `|${track}`}`;
    const known = links.get(key);
    if (known !== undefined) known.techniques.push(id);
    else links.set(key, { link: { id: key, a, b, tone, track }, techniques: [id] });
  }
  return [...links.values()].map((entry) => ({ ...entry.link, techniques: entry.techniques }));
}

const closedLinks = new WeakMap<GraphView, readonly MapLink[]>();
const stripLinks = new WeakMap<GraphView, Map<string, readonly MapLink[]>>();

/** Every line of the closed map. */
export function linksOf(view: GraphView): readonly MapLink[] {
  let links = closedLinks.get(view);
  if (links === undefined) {
    links = view.positionIds.flatMap((id) =>
      linksFrom(view, id, view.nodes.get(id)?.children ?? [], null),
    );
    closedLinks.set(view, links);
  }
  return links;
}

/** The line by which a technique leaves the open strip it is in; null when it leads nowhere. */
export function wayIdOf(view: GraphView, technique: string): string | null {
  const info = view.nodes.get(technique);
  const position = info?.parent ?? null;
  const to = info === undefined ? null : destinationOf(view, info);
  if (position === null || to === null) return null;
  const stop = stripOf(view, position).stops.get(technique);
  return stop === undefined ? null : `${position}|${to}|${stop.tone}|${stop.track}`;
}

/** The lines that leave the strip of an open position. */
export function stripLinksOf(view: GraphView, id: string): readonly MapLink[] {
  let byId = stripLinks.get(view);
  if (byId === undefined) {
    byId = new Map();
    stripLinks.set(view, byId);
  }
  let links = byId.get(id);
  if (links === undefined) {
    links = stripOf(view, id).tracks.flatMap((track, k) => linksFrom(view, id, track.stops, k));
    byId.set(id, links);
  }
  return links;
}
