/**
 * Settings stats pure logic (SPEC §7: legacy --stats parity + count by SRS
 * status, avg ease, 5 hardest by ease). The status classifier is injectable
 * so unit tests do not depend on F1's shared srs.ts implementation.
 */
import { SM2_DEFAULT_EASE } from '../../../shared/constants';
import { isReviewCard } from '../../../shared/reviewCard';
import { masteryLevel, srsStatus, type MasteryLevel } from '../../../shared/srs';
import type {
  PositionRow,
  ReviewLogRow,
  SrsStateRow,
  SrsStatus,
  TechniqueRow,
} from '../../../shared/types';

export type StatusClassifier = (state: SrsStateRow | undefined, nowIso: string) => SrsStatus;

export interface HardestEntry {
  techniqueId: string;
  name: string;
  ease: number;
  status: SrsStatus;
  /** How well it is known, due or not. */
  level: MasteryLevel;
}

export interface SrsStats {
  /** Total live review cards (legacy "Total cards"; reference pages excluded). */
  totalCards: number;
  /** Legacy "Reviewed at least once". */
  reviewedAtLeastOnce: number;
  /** Legacy "Total reviews logged". */
  totalReviews: number;
  /** Legacy "Average quality" (null when no reviews). */
  avgQuality: number | null;
  avgEase: number | null;
  byStatus: Record<SrsStatus, number>;
  /** 5 lowest ease factors — the techniques that keep escaping you. */
  hardest: HardestEntry[];
}

export function computeSrsStats(
  positions: readonly PositionRow[],
  techniques: readonly TechniqueRow[],
  srsStates: readonly SrsStateRow[],
  reviews: readonly ReviewLogRow[],
  nowIso: string,
  statusOf: StatusClassifier = srsStatus,
): SrsStats {
  const deadPositions = new Set(positions.filter((p) => p.deleted_at !== null).map((p) => p.id));
  // Review cards only: a reference page is not a card, so neither it nor its
  // old review history counts (shared/reviewCard.ts).
  const alive = techniques.filter(
    (t) => t.deleted_at === null && !deadPositions.has(t.position_id) && isReviewCard(t),
  );
  const aliveIds = new Set(alive.map((t) => t.id));
  const srsByTech = new Map(srsStates.map((s) => [s.technique_id, s]));
  const liveReviews = reviews.filter((r) => aliveIds.has(r.technique_id));

  const byStatus: Record<SrsStatus, number> = {
    new: 0,
    due: 0,
    mastered: 0,
    reviewing: 0,
    learning: 0,
  };
  let easeSum = 0;
  const hardestPool: HardestEntry[] = [];
  let reviewedAtLeastOnce = 0;

  for (const t of alive) {
    const state = srsByTech.get(t.id);
    const status = statusOf(state, nowIso);
    byStatus[status] += 1;
    const ease = state?.ease_factor ?? SM2_DEFAULT_EASE;
    easeSum += ease;
    if (state?.last_review != null) reviewedAtLeastOnce += 1;
    hardestPool.push({ techniqueId: t.id, name: t.name, ease, status, level: masteryLevel(state) });
  }

  hardestPool.sort((a, b) => (a.ease !== b.ease ? a.ease - b.ease : a.name.localeCompare(b.name)));

  const qualitySum = liveReviews.reduce((sum, r) => sum + r.quality, 0);

  return {
    totalCards: alive.length,
    reviewedAtLeastOnce,
    totalReviews: liveReviews.length,
    avgQuality: liveReviews.length > 0 ? qualitySum / liveReviews.length : null,
    avgEase: alive.length > 0 ? easeSum / alive.length : null,
    byStatus,
    hardest: hardestPool.slice(0, 5),
  };
}

/** Human formatting for the storage estimate row. */
export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}
