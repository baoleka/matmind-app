/**
 * Fill-in-the-map quiz plan (Phase 2 spec §4.8, REQ-quiz-*, plans P1/P3/P9) — PURE.
 *
 * "Where does <technique> lead?" — the learner picks the position. The pool
 * is every technique with a leads-to; it is ranked by need — due first (most
 * overdue first), then reviewed techniques by ease ascending (weakest
 * first), new ones last — and then interleaved greedily so two consecutive
 * questions never share a starting position when that can be avoided
 * (confusables apart, P9). At most `max` questions; deterministic for a
 * fixed `nowIso` (ties by id).
 *
 * No React, no React Flow, no DOM.
 */
import type { GraphNodeInfo, GraphView } from '../graphData';

export interface QuizQuestion {
  /** The technique asked about (its name is the cue). */
  tech: string;
  /** Its position (interleaving key). */
  pos: string;
  /** Where it leads — the position to pick. */
  answer: string;
}

const byId = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** 0 due · 1 reviewed · 2 new, then the within-bucket key. */
function rank(node: GraphNodeInfo, nowIso: string): { bucket: 0 | 1 | 2; key: string | number } {
  const srs = node.srs;
  if (srs === null || srs.repetitions === 0) return { bucket: 2, key: 0 };
  if (srs.nextReview !== null && srs.nextReview <= nowIso)
    return { bucket: 0, key: srs.nextReview };
  return { bucket: 1, key: srs.easeFactor };
}

export function planQuiz(view: GraphView, nowIso: string, max = 10): QuizQuestion[] {
  const ranked: { q: QuizQuestion; bucket: number; key: string | number }[] = [];
  for (const node of view.nodes.values()) {
    const answer = node.children[0];
    if (node.kind !== 'option' || answer === undefined || node.parent === null) continue;
    ranked.push({ q: { tech: node.id, pos: node.parent, answer }, ...rank(node, nowIso) });
  }
  ranked.sort((a, b) => {
    if (a.bucket !== b.bucket) return a.bucket - b.bucket;
    if (a.key !== b.key) {
      if (typeof a.key === 'number' && typeof b.key === 'number') return a.key - b.key;
      return byId(String(a.key), String(b.key));
    }
    return byId(a.q.tech, b.q.tech);
  });

  const pool = ranked.map((r) => r.q);
  const out: QuizQuestion[] = [];
  while (out.length < max && pool.length > 0) {
    const prev = out[out.length - 1];
    const i = prev === undefined ? 0 : pool.findIndex((q) => q.pos !== prev.pos);
    const [picked] = pool.splice(i === -1 ? 0 : i, 1);
    if (picked !== undefined) out.push(picked);
  }
  return out;
}
