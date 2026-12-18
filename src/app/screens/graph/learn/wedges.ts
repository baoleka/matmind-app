/**
 * The edge arrows + "back to focus" (Phase 2 spec §4.3, REQ-wedge-*) — PURE.
 *
 * When something the learner is working with (the tour's next position, the
 * node you are on or being asked about, the focus, the preview target, due
 * work) sits outside the free rect — under the sheet, behind the toolbar or
 * simply off-screen — a small chip on the free rect's edge points at it.
 * Due work is pointed at only while it is in what the map shows: not what a
 * filter or a focus has dimmed, nothing while a step or a path is on, and
 * nothing behind a phone's sheet, where the arrows would stand on the few names
 * that are left.
 * Targets are chosen on discrete state changes (`selectWedgeTargets`); the
 * per-frame part is plain arithmetic (`flowToScreen` → `wedgeGeometry` →
 * `stackWedges`) the overlay applies imperatively, with zero React renders.
 *
 * `free` is the camera's `freeRect` (motion/camera.ts), which already insets
 * the sheet with `sheetInsetPx` — the kit's `sheetVisibleHeight` twin, parity
 * pinned in tests/graph-camera.test.ts; the kit itself is never imported here.
 *
 * No React, no React Flow, no DOM.
 */
import type { Rect, XY } from '../geometry';
import type { GraphView } from '../graphData';
import { selectDimIds, type ChainUi, type GraphUi } from '../graphStore';
import type { Tier } from '../tiers';
import { selectFocusSet } from './focus';

/** `margin`: half a chip, its count on the corner, and air to the screen's edge. */
export const WEDGE = { margin: 24, chipPx: 28, stackPx: 34, cap: 5 } as const;

/** Priority order: tour → here → focus → preview → due. */
export type WedgeKind = 'tour' | 'here' | 'focus' | 'preview' | 'due';

export interface WedgeTarget {
  id: string;
  kind: WedgeKind;
  /** Due count shown on the chip (> 1 only for Map-tier positions); 1 otherwise. */
  count: number;
}

/** The slice of the graph state wedges read (`GraphUi` satisfies it from P2-T2 on). */
export interface WedgeUiInput extends Pick<
  GraphUi,
  'filters' | 'focus' | 'found' | 'isDesktop' | 'quickNav'
> {
  chain: ChainUi;
  tour: { phase: 'ask' | 'shown' } | null;
  pathPreview: { to: string } | null;
  quiz: { questions: readonly { tech: string }[]; index: number } | null;
  recall: { pending: { id: string } | null };
  tier: Tier;
  /** Positions whose strips are mounted (techniques exist in the DOM). */
  mounted: ReadonlySet<string>;
  sheet: unknown;
}

/**
 * Up to `WEDGE.cap` targets in priority order, each id once (its highest
 * priority wins). During a quiz only the question technique is hinted — the
 * answer never is. Due work: at Map tier the positions with due techniques
 * (most due first; techniques are hidden there), else the due techniques of
 * mounted strips, most overdue first. Due wedges stay in recall mode (they
 * carry no name).
 */
export function selectWedgeTargets(ui: WedgeUiInput, view: GraphView): WedgeTarget[] {
  const out: WedgeTarget[] = [];
  const seen = new Set<string>();
  const add = (id: string | null | undefined, kind: WedgeKind, count = 1): void => {
    if (id === null || id === undefined || seen.has(id) || out.length >= WEDGE.cap) return;
    seen.add(id);
    out.push({ id, kind, count });
  };

  if (ui.quiz !== null) {
    add(ui.quiz.questions[ui.quiz.index]?.tech, 'here');
    return out;
  }

  if (ui.tour !== null && ui.chain.mode === 'playing') {
    const step = ui.chain.steps[ui.chain.index];
    add(step?.next, 'tour');
    add(step?.pos, 'here');
  }
  add(ui.recall.pending?.id, 'here');
  add(ui.focus?.id, 'focus');
  add(ui.pathPreview?.to, 'preview');
  if (ui.tour !== null || ui.pathPreview !== null) return out;
  if (!ui.isDesktop && (ui.sheet !== null || ui.quickNav)) return out;

  const match = selectDimIds(ui, view);
  const near = selectFocusSet(ui, view)?.nodes ?? null;
  const isDue = (id: string): boolean =>
    view.nodes.get(id)?.srs?.dueToday === true &&
    (match === null || match.has(id)) &&
    (near === null || near.has(id));
  if (ui.tier === 'map') {
    const positions: { id: string; due: number }[] = [];
    for (const node of view.nodes.values()) {
      if (node.kind !== 'position') continue;
      const due = node.children.filter(isDue).length;
      if (due > 0) positions.push({ id: node.id, due });
    }
    positions.sort((a, b) => b.due - a.due || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    for (const p of positions) add(p.id, 'due', p.due);
  } else {
    const due: { id: string; next: string }[] = [];
    for (const node of view.nodes.values()) {
      if (node.kind !== 'option' || node.parent === null || !ui.mounted.has(node.parent)) continue;
      if (isDue(node.id)) due.push({ id: node.id, next: node.srs?.nextReview ?? '' });
    }
    due.sort((a, b) =>
      a.next !== b.next ? (a.next < b.next ? -1 : 1) : a.id < b.id ? -1 : a.id > b.id ? 1 : 0,
    );
    for (const d of due) add(d.id, 'due');
  }
  return out;
}

/** Flow point → stage px under React Flow's `transform` `[tx, ty, zoom]`. */
export function flowToScreen(p: XY, t: readonly [number, number, number]): XY {
  return { x: p.x * t[2] + t[0], y: p.y * t[2] + t[1] };
}

/**
 * Where the wedge for a target whose screen centre is `c` sits: `null` while
 * `c` is in the free rect, which is to say in sight; otherwise the nearest
 * point of that rect inset by `margin` (a corner when `c` is out on both axes)
 * and the angle from it towards `c` (degrees, +y down: 0 right, 90 down, −90
 * up, 180 left).
 */
export function wedgeGeometry(
  c: XY,
  free: Rect,
  margin: number = WEDGE.margin,
): { x: number; y: number; angleDeg: number } | null {
  const inSight =
    c.x >= free.x && c.x <= free.x + free.w && c.y >= free.y && c.y <= free.y + free.h;
  if (inSight) return null;
  const x0 = free.x + margin;
  const y0 = free.y + margin;
  const x1 = free.x + free.w - margin;
  const y1 = free.y + free.h - margin;
  const x = Math.min(Math.max(c.x, x0), Math.max(x0, x1));
  const y = Math.min(Math.max(c.y, y0), Math.max(y0, y1));
  return { x, y, angleDeg: (Math.atan2(c.y - y, c.x - x) * 180) / Math.PI };
}

/**
 * Wedges closer than `minPx` to one already placed shift `minPx` clockwise
 * along their edge (top → right, right → down, bottom → left, left → up —
 * the tangent of the outward angle), in order, until clear.
 */
export function stackWedges<T extends { id: string; x: number; y: number; angleDeg: number }>(
  items: readonly T[],
  minPx: number = WEDGE.stackPx,
): T[] {
  const placed: T[] = [];
  for (const item of items) {
    const t = (item.angleDeg * Math.PI) / 180;
    const dx = -Math.sin(t) * minPx;
    const dy = Math.cos(t) * minPx;
    let next = item;
    for (let tries = 0; tries <= items.length; tries++) {
      const hit = placed.some((p) => Math.hypot(p.x - next.x, p.y - next.y) < minPx - 1e-9);
      if (!hit) break;
      next = { ...next, x: next.x + dx, y: next.y + dy };
    }
    placed.push(next);
  }
  return placed;
}

/** "Back to focus / step" shows once the node's screen rect is ENTIRELY outside the free rect. */
export function backToFocusVisible(nodeRect: Rect, free: Rect): boolean {
  return (
    nodeRect.x + nodeRect.w <= free.x ||
    nodeRect.x >= free.x + free.w ||
    nodeRect.y + nodeRect.h <= free.y ||
    nodeRect.y >= free.y + free.h
  );
}
