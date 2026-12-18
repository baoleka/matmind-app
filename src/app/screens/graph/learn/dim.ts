/**
 * The one dim ladder (Phase 2 spec §4.9, plan §3.1) — PURE.
 *
 * Every Phase 2 mode that fades the rest of the map (filters, focus, a tour
 * route, the quiz) feeds ONE opacity channel. Each active source proposes a
 * level for a node or edge and the lowest wins, so modes compose without
 * fighting (focus inside a filtered map dims the union of both). `null`
 * means "full" — nothing active dims this id.
 *
 * Levels: out-of-set nodes 0.15 and edges 0.10 (`DIM.node` / `DIM.edge`),
 * tour alternatives 0.5 (`DIM.alt`, visible and tappable — they are the
 * branch choices). `DIM.ghost` (0.6) is the tour's ghosted step technique,
 * painted by its own class, not by this ladder.
 *
 * No React, no React Flow, no DOM.
 */

export const DIM = { node: 0.15, edge: 0.1, alt: 0.5, ghost: 0.6 } as const;

export type DimKind = 'position' | 'technique' | 'edge';

export interface DimCtx {
  /**
   * Ids (nodes AND edges) the Phase 1 filter channel dims — the model's own
   * `dimmed` flags (position aggregate, edge ends), NOT `selectDimIds`'s
   * lit set. `null` = no filter active.
   */
  filter: ReadonlySet<string> | null;
  /**
   * What a focus shows: the path from it while there is one, else what is around
   * it (`focusSet(view, focus.id, focus.degree)`); null = no focus.
   */
  focus: { nodes: ReadonlySet<string>; edges: ReadonlySet<string> } | null;
  /** The tour's route (`routeEdges` + its nodes) and the current step's alternatives. */
  route: {
    nodes: ReadonlySet<string>;
    edges: ReadonlySet<string>;
    alts: ReadonlySet<string>;
  } | null;
  /** The quiz's current question technique. */
  quiz: { tech: string } | null;
}

/** An idle context: nothing dims. */
export const DIM_IDLE: DimCtx = {
  filter: null,
  focus: null,
  route: null,
  quiz: null,
};

/** `pe_<pos>__<tech>` / `le_<tech>__<next>` belong to `tech`; `me_` skeleton edges to no technique. */
function edgeOfTechnique(edgeId: string, tech: string): boolean {
  return (
    edgeId.startsWith(`le_${tech}__`) || (edgeId.startsWith('pe_') && edgeId.endsWith(`__${tech}`))
  );
}

/** The opacity `id` takes under `d` (the lowest active proposal), or null for full. */
export function dimLevel(id: string, kind: DimKind, d: DimCtx): number | null {
  const edge = kind === 'edge';
  const out = edge ? DIM.edge : DIM.node;
  let level = Infinity;

  if (d.filter !== null && d.filter.has(id)) level = Math.min(level, out);

  if (d.focus !== null) {
    const shown = edge ? d.focus.edges : d.focus.nodes;
    if (!shown.has(id)) level = Math.min(level, out);
  }

  if (d.route !== null) {
    if (edge) {
      if (!d.route.edges.has(id)) level = Math.min(level, DIM.edge);
    } else if (d.route.alts.has(id)) {
      level = Math.min(level, DIM.alt);
    } else if (!d.route.nodes.has(id)) {
      level = Math.min(level, DIM.node);
    }
  }

  if (d.quiz !== null) {
    // Positions stay lit: they are the answers.
    if (kind === 'technique' && id !== d.quiz.tech) level = Math.min(level, DIM.node);
    if (edge && !id.startsWith('me_') && !edgeOfTechnique(id, d.quiz.tech)) {
      level = Math.min(level, DIM.edge);
    }
  }

  return level === Infinity ? null : level;
}
