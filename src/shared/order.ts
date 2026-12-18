/**
 * Canonical technique ordering (SPEC §7/§8): priority (1 = A-game first,
 * null last) → sort_order → name. Every sibling list — Library rows, the
 * technique swipe ring, and the Flow tab — must sort with THIS comparator;
 * per-screen copies drifted (one dropped the sort_order tiebreak, reordering
 * equal-priority siblings).
 */
import type { TechniqueRow } from './types';

export function compareTechniqueOrder(a: TechniqueRow, b: TechniqueRow): number {
  const pa = a.priority ?? Number.MAX_SAFE_INTEGER;
  const pb = b.priority ?? Number.MAX_SAFE_INTEGER;
  if (pa !== pb) return pa - pb;
  if (a.sort_order !== b.sort_order) return a.sort_order - b.sort_order;
  return a.name.localeCompare(b.name);
}
