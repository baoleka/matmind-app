/**
 * React Flow wiring for the map (Phase 1 spec §5.1) — module scope on
 * purpose: `nodeTypes` / `proOptions` / `snapGrid` handed to `<ReactFlow>` as
 * fresh objects remount every node and warn (error002, facts-reactflow §9.1),
 * so they live here as constants and are never inlined in JSX.
 *
 * React Flow has the nodes, the camera and the gestures. It has no edges: the
 * lines are one drawing under the nodes (lines/LinesLayer.tsx), because a line
 * is shared by several techniques and goes around what is in its way.
 *
 * The node `data` shapes are the contract between `useGraphModel` (which
 * bakes every visual channel once per view) and the components (which only
 * render tokens — spec §4.2). They are `type` aliases, not interfaces,
 * because React Flow's `Node<Data>` requires `Data extends Record<string,
 * unknown>` and only type aliases satisfy an index signature.
 *
 * Node components import ONLY types from this module, so the
 * flowTypes → components → flowTypes cycle is erased at build time.
 */
import type { Node, NodeTypes } from '@xyflow/react';
import type { TechniqueTypeName, TypeGlyphName } from '../../../shared/constants';
import type { MasteryLevel } from './encoding';
import type { GraphAction } from './graphStore';
import { GRID } from './layout/grid';
import type { Place } from './lines/names';
import { PositionNode } from './nodes/PositionNode';
import { TechniqueNode } from './nodes/TechniqueNode';

/** Node boxes: a station, and a stop's disc (its node is its whole row, layout/strip.ts). */
export const SIZES = {
  position: { w: 120, h: 56 },
  technique: { w: 28, h: 28 },
} as const;

/** Explicit layers (`zIndexMode="manual"`, G8) — no React Flow +1000 fights. */
export const Z = { position: 3, technique: 4 } as const;

/**
 * Centres everywhere (G9): dagre output, persisted layout rows, drag
 * positions, the lattice and the lines' ends all agree.
 */
export const NODE_ORIGIN: [number, number] = [0.5, 0.5];

export type PositionNodeData = {
  label: string;
  childCount: number;
  /** Mean child mastery level (0..3, fractional) → the station's fill class. */
  meanLevel: number;
  dueCount: number;
  expanded: boolean;
  selected: boolean;
  /** The selected technique leads here, or a chain being picked starts here. */
  goal: boolean;
  dimmed: boolean;
  /** A `leads_to` target with no position row: a dashed station. */
  implicit: boolean;
  /** The overview: which side of the station its name is on, and its count's corner (lines/names.ts). */
  side: Place;
  // ── Phase 2 mode flags (spec §3.0; baked by useGraphModel, idle = POSITION_FLAGS_IDLE) ──
  /** Tour: the you-are-here station (`steps[i].pos`) — static accent rim + halo. */
  here: boolean;
  /** Focus mode: this station is the focus node — static ring. */
  focus: boolean;
  /** Quiz: the correct answer after a wrong pick — `--positive` ring. */
  answer: boolean;
  /** Quiz: the station the learner picked for the current question. */
  pick: 'ok' | 'bad' | null;
  /** One dim ladder (learn/dim.ts): the strength this station keeps, null = full. */
  dim: number | null;
};

export type TechniqueNodeData = {
  label: string;
  type: string;
  /** Known type name (or `other`) → the `--cat-*` token via ui/category.ts. */
  hue: TechniqueTypeName;
  /** The lucide glyph name paired with the hue (legend / sheet / debug). */
  glyph: TypeGlyphName;
  level: MasteryLevel;
  /** Retrievability → `--alpha` (already includes the dim floor). */
  alpha: number;
  /** Ease factor → ring width in px (Detail tier only). */
  ring: number;
  due: boolean;
  /** One of the ≤ 3 most overdue cards: adds the pulse. */
  pulse: boolean;
  aGame: boolean;
  gi: boolean;
  video: boolean;
  selected: boolean;
  dimmed: boolean;
  /** Parent position id = the emergence cluster. */
  clusterId: string;
  /** Its place in the strip's reading order (drives the stagger). */
  index: number;
  /** The side its name is on, away from its line. */
  side: -1 | 1;
  /** How far down its track it slides as the strip opens, flow px. */
  drop: number;
  /** Where it leads: the name of another station, or null (it ends here). */
  to: string | null;
  /** A quiz asks where techniques of this station lead: `to` is the question. */
  toHidden: boolean;
  /**
   * Its trigger, while it is selected at Detail tier: "When …" under its name
   * (plan P13). It is the CUE, not the answer: recall mode keeps it.
   */
  when: string | null;
  /**
   * Trigger / cue for assistive tech, as the disc's `aria-description` (the
   * pointer gets the hover card, overlays/HoverCard). Null while the disc is
   * masked or ghosted: the tour asks for the step's cue before its reveal.
   * Never a native `title` — that was a second, OS-animated hover surface
   * that showed the cue through every mode (plan §4.5 / §4.6).
   */
  description?: string | null;
  /** Display name of the parent position — the masked button reads "Hidden technique in <it>". */
  positionLabel: string;
  // ── Phase 2 mode flags (spec §3.0; baked by useGraphModel, idle = TECHNIQUE_FLAGS_IDLE) ──
  /** Recall (not yet revealed) or the tour's ask-phase step: the name is blurred. */
  masked: boolean;
  /** Tour ask-phase step technique: faded to 0.6 until revealed. */
  ghost: boolean;
  /** Tour: a sibling of the step technique — a branch choice (dim 0.5, label kept). */
  alt: boolean;
  /** Quiz: the technique the current question asks about — static ring. */
  question: boolean;
  /** Focus mode: this disc is the focus node — static ring. */
  focus: boolean;
  /**
   * Concept overlay (plan §4.6, REQ-concept-2): a concept filter is active
   * and this technique is tagged with one of the selected concepts (and not
   * dimmed by the rest of the filter) — a dashed ring.
   */
  concept: boolean;
  /** One dim ladder (learn/dim.ts): the opacity cap for this disc, null = full. */
  dim: number | null;
};

/**
 * The idle values of the Phase 2 flags — what every node carries while no
 * Phase 2 mode is on. useGraphModel spreads them and overrides the ones a mode
 * sets (spec §3.0), so a new flag never needs a default at every call site.
 */
export const POSITION_FLAGS_IDLE = {
  here: false,
  focus: false,
  answer: false,
  pick: null,
  dim: null,
} as const satisfies Pick<PositionNodeData, 'here' | 'focus' | 'answer' | 'pick' | 'dim'>;

export const TECHNIQUE_FLAGS_IDLE = {
  masked: false,
  ghost: false,
  alt: false,
  question: false,
  focus: false,
  concept: false,
  dim: null,
} as const satisfies Pick<
  TechniqueNodeData,
  'masked' | 'ghost' | 'alt' | 'question' | 'focus' | 'concept' | 'dim'
>;

export type PositionFlowNode = Node<PositionNodeData, 'position'>;
export type TechniqueFlowNode = Node<TechniqueNodeData, 'technique'>;
export type AppNode = PositionFlowNode | TechniqueFlowNode;

export const nodeTypes = { position: PositionNode, technique: TechniqueNode } satisfies NodeTypes;

/** MIT licence allows it; React Flow logs a dev notice (facts §9.13). */
export const PRO_OPTIONS = { hideAttribution: true } as const;

/** A dragged station moves from lattice point to lattice point: it lands where it is seen. */
export const SNAP_GRID: [number, number] = [GRID, GRID];

/**
 * The one action a node raises by itself: a long press on a position OR a
 * technique (Phase 2: the technique's opens focus / path preview).
 *
 * React Flow gives a node component only its `data`, and putting callbacks in
 * `data` would break the model's identity cache (facts §7.9). The long press
 * has no React Flow event to ride on, so it goes through this module-scope
 * sink, which the screen wires to `dispatch` in an effect — the same pattern
 * as the cluster and move registries. Off by default, so a node rendered in a
 * test is inert.
 */
export type NodeAction = Extract<GraphAction, { type: 'node/longPress' }>;

let nodeActionSink: ((action: NodeAction) => void) | null = null;

/** `dispatch` fits; pass `null` on unmount. */
export function setNodeActionSink(sink: ((action: NodeAction) => void) | null): void {
  nodeActionSink = sink;
}

export function emitNodeAction(action: NodeAction): void {
  nodeActionSink?.(action);
}
