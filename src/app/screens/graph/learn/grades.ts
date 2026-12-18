/**
 * Graph grading vocabulary (Phase 2 spec §4.7, §6) — PURE.
 *
 * The canonical grade-preview layer lives in `src/shared/srs.ts` (`Quality`,
 * `isQuality`, `PreviewSrs`, `GradePreview`, `previewGrade` — the same
 * contract Phase 3 §2.1 builds on); this module only re-exports it and adds
 * what is graph-local:
 * - the binary map every one-tap surface uses (`BINARY_QUALITY`, `qualityFor`,
 *   defined in shared/srs.ts and re-exported here): Got it → 4, Missed → 1;
 *   a GradeRow override (0–5) wins when valid;
 * - `previewGradeFor`, the `NodeSrsInfo → PreviewSrs` adapter (camelCase →
 *   snake_case) — the ONLY grade logic the graph owns;
 * - the reporting lines: `outcomeText` (the self-test's `reviewFeedback`),
 *   `sessionLine` (the recall HUD) and the optional Sure / Unsure
 *   calibration (session-only, never written).
 *
 * Nothing here decides `advances`: every grade goes through
 * `repo.recordReview`, whose `canAdvanceSrs` is the truth the preview is
 * always replaced by. No React, no React Flow, no DOM, no Dexie.
 */
import {
  BINARY_QUALITY,
  isQuality,
  previewGrade,
  qualityFor,
  type GradePreview,
  type PreviewSrs,
  type Quality,
} from '../../../../shared/srs';
import { reviewFeedback } from '../../technique/techniqueLogic';
import type { NodeSrsInfo } from '../graphData';

// The binary map and `qualityFor` live in shared/srs.ts since the Rules
// drill grades the same way; re-exported so every graph caller keeps its import.
export { BINARY_QUALITY, isQuality, previewGrade, qualityFor };
export type { GradePreview, PreviewSrs, Quality };

/**
 * The graph's projection of an srs_state row, back as the row columns the
 * shared preview reads. No row yet (`nextReview === null`, or no SRS at all)
 * is `undefined` — a new card, which always advances.
 */
export function toPreviewSrs(srs: NodeSrsInfo | null): PreviewSrs | undefined {
  if (srs === null || srs.nextReview === null) return undefined;
  return {
    ease_factor: srs.easeFactor,
    interval_days: srs.intervalDays,
    repetitions: srs.repetitions,
    next_review: srs.nextReview,
    last_review: srs.lastReview,
  };
}

/** `previewGrade` over a graph node's SRS info (a labelled preview, never a gate). */
export function previewGradeFor(srs: NodeSrsInfo | null, q: Quality, nowIso: string): GradePreview {
  return previewGrade(toPreviewSrs(srs), q, nowIso);
}

// ─── Outcomes (what recordReview really did) ─────────────────────────────────

/** One recorded grade, as `recordReview` reported it (`review/recorded`). */
export interface GradeOutcome {
  quality: Quality;
  advanced: boolean;
  nextReview: string | null;
}

/** The self-test's feedback line for a recorded grade — one wording app-wide. */
export function outcomeText(o: GradeOutcome, nowIso: string): string {
  return reviewFeedback(o.quality, o.advanced, o.nextReview, nowIso);
}

const countOf = (
  outcomes: ReadonlyMap<string, GradeOutcome>,
  is: (o: GradeOutcome) => boolean,
): number => [...outcomes.values()].filter(is).length;

/**
 * The session so far, as the bar over the map says it: `Recall · 12 graded · 9
 * got it` (one entry per technique — the map keeps each technique's latest
 * grade). "Got it" counts grades ≥ 3.
 */
export function sessionTally(outcomes: ReadonlyMap<string, GradeOutcome>): string {
  const hits = countOf(outcomes, (o) => o.quality >= 3);
  const tally = `Recall · ${outcomes.size} graded`;
  return hits > 0 ? `${tally} · ${hits} got it` : tally;
}

/**
 * The same once it is over: `… · 3 logged only, schedule unchanged` counts the
 * grades `canAdvanceSrs` refused (already reviewed today, not due), each of
 * which said so in its turn (`outcomeText`).
 */
export function sessionLine(outcomes: ReadonlyMap<string, GradeOutcome>): string {
  const logged = countOf(outcomes, (o) => !o.advanced);
  const tally = sessionTally(outcomes);
  return logged > 0 ? `${tally} · ${logged} logged only, schedule unchanged` : tally;
}

// ─── Calibration (optional Sure / Unsure, session-only) ─────────────────────

/** The learner's call before revealing (plan P8); `null` = not stated. */
export type Confidence = 'sure' | 'unsure' | null;

export interface Calibration {
  sureHit: number;
  sureMiss: number;
  unsureHit: number;
  unsureMiss: number;
}

export const CALIBRATION_ZERO: Calibration = {
  sureHit: 0,
  sureMiss: 0,
  unsureHit: 0,
  unsureMiss: 0,
};

/** Counts one graded card against its stated confidence; unstated → `c` itself. */
export function calibration(c: Calibration, confidence: Confidence, hit: boolean): Calibration {
  if (confidence === null) return c;
  if (confidence === 'sure') {
    return hit ? { ...c, sureHit: c.sureHit + 1 } : { ...c, sureMiss: c.sureMiss + 1 };
  }
  return hit ? { ...c, unsureHit: c.unsureHit + 1 } : { ...c, unsureMiss: c.unsureMiss + 1 };
}

/**
 * `Sure: 4/5 right · Unsure: 1/3 right` for the session toast — only the
 * sides that were used; null when no confidence was ever stated.
 */
export function calibrationLine(c: Calibration): string | null {
  const parts: string[] = [];
  const sure = c.sureHit + c.sureMiss;
  const unsure = c.unsureHit + c.unsureMiss;
  if (sure > 0) parts.push(`Sure: ${c.sureHit}/${sure} right`);
  if (unsure > 0) parts.push(`Unsure: ${c.unsureHit}/${unsure} right`);
  return parts.length === 0 ? null : parts.join(' · ');
}
