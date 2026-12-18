/**
 * "Mastered" bloom candidates (Phase 2 spec §3.10, REQ-bloom-*) — PURE.
 *
 * A technique blooms ONCE ever, the first time the graph sees it at mastery
 * level 3 (interval ≥ 22 d: several spaced successful retrievals, plan P12).
 * The `graph_marks` Dexie table (learn/marksRepo.ts) remembers who bloomed;
 * marks are never deleted, so dropping below 3 and regaining it never
 * blooms again.
 *
 * - Unseeded marks (first run on this device): every current level-3
 *   technique is returned SILENT — marked without animation, so an existing
 *   user never sees a burst of blooms on first open.
 * - More than `BLOOM.bulk` candidates in one bake (an import, a sync of many
 *   reviews): all silent.
 * - Otherwise at most `BLOOM.cap` bloom now; the rest are returned by the
 *   next call (once the first ones are marked or in flight).
 *
 * No React, no React Flow, no DOM.
 */
import { masteryLevel } from '../encoding';
import type { GraphView } from '../graphData';

export const BLOOM = {
  /** Ring radius from / to, flow px. */
  r0: 14,
  r1: 42,
  ms: 700,
  staggerMs: 200,
  /** Concurrent blooms. */
  cap: 3,
  /** More candidates than this in one bake → all silent. */
  bulk: 6,
} as const;

export interface BloomMarks {
  ids: ReadonlySet<string>;
  seeded: boolean;
}

/** Techniques to bloom now (`ids`, ≤ cap) and to mark without a bloom (`silent`), by id. */
export function bloomCandidates(
  view: GraphView,
  marks: BloomMarks,
  blooms: ReadonlySet<string>,
): { ids: string[]; silent: string[] } {
  const mastered: string[] = [];
  for (const node of view.nodes.values()) {
    if (node.kind !== 'option' || masteryLevel(node.srs) !== 3) continue;
    if (marks.ids.has(node.id) || blooms.has(node.id)) continue;
    mastered.push(node.id);
  }
  mastered.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  if (!marks.seeded || mastered.length > BLOOM.bulk) return { ids: [], silent: mastered };
  return { ids: mastered.slice(0, BLOOM.cap), silent: [] };
}
