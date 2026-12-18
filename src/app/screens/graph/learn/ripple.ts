/**
 * Grade ripple waves (Phase 2 spec §3.10 / §4.6, REQ-ripple-*) — PURE.
 *
 * After a grade is RECORDED from a graph surface (never optimistically), a
 * ring runs forward along the chain from the graded node: wave 0 is the node
 * itself; each next wave follows a technique to its leads-to position and a
 * position to its A-game (priority-1) techniques — forward only, each node
 * once, at most `maxHops` hops (60 ms per hop, 260 ms per ring: ≤ 500 ms).
 * Reduced motion schedules nothing.
 *
 * No React, no React Flow, no DOM.
 */
import type { GraphView } from '../graphData';

export const RIPPLE = {
  hopMs: 60,
  ringMs: 260,
  maxHops: 4,
  /** Batch grading (tour summary): at most 5 ripples, 120 ms apart. */
  batchCap: 5,
  batchStaggerMs: 120,
  /** The ring class is removed after this long. */
  cleanupMs: 600,
} as const;

/** Waves of node ids from `from`: `[[from], [its targets], …]`, ≤ `maxHops + 1` waves. */
export function rippleHops(
  view: GraphView,
  from: string,
  maxHops: number = RIPPLE.maxHops,
): string[][] {
  const waves: string[][] = [[from]];
  const seen = new Set<string>([from]);
  for (let hop = 0; hop < maxHops; hop++) {
    const wave: string[] = [];
    for (const id of waves[waves.length - 1] ?? []) {
      const node = view.nodes.get(id);
      if (node === undefined) continue;
      const next =
        node.kind === 'option'
          ? node.children
          : node.children.filter((c) => view.nodes.get(c)?.priority === 1);
      for (const n of next) {
        if (seen.has(n)) continue;
        seen.add(n);
        wave.push(n);
      }
    }
    if (wave.length === 0) break;
    waves.push(wave);
  }
  return waves;
}

/** Flatten waves into `{ id, hop }` (hop = wave index, the CSS `--hop`); `[]` under reduced motion. */
export function rippleSchedule(
  waves: readonly (readonly string[])[],
  reduced: boolean,
): { id: string; hop: number }[] {
  if (reduced) return [];
  return waves.flatMap((wave, hop) => wave.map((id) => ({ id, hop })));
}
