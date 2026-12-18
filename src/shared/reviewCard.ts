/**
 * Review cards and reference pages (SPEC §3 "the reference sentinel", §7).
 *
 * A technique row is a REVIEW CARD unless its `type` is the sentinel
 * `'reference'`: a reference page (General Principles, Belt Progression
 * Reference, a gameplan write-up …) is notes to read, not a technique to
 * recall. It keeps its row, its notes, its videos, its Library place and
 * its `srs_state` row (every live technique has one, §3), but it is never
 * listed, counted, scheduled, suggested or graded as a card: the Review
 * queue, the due counts (Today's ring, the tab-bar badge, the Library),
 * Rehearse, the suggestion, the Settings stats, Today's fading / focus /
 * yesterday panels and the graph's material all read `isReviewCard`.
 *
 * Storage: `type` is a free nullable string on both sides (D1 and Dexie; no
 * CHECK, no enum in the zod row schemas), so the sentinel needs no schema
 * change — a new NOT NULL column would make an old bundle's pushes
 * dead-letter or silently revert. `'reference'` is deliberately NOT a
 * category: it stays out of TYPE_GLYPHS / CATEGORY_TYPES / TECHNIQUE_TYPES
 * (ui/category.ts paints it neutral with a book). The match is exact — the
 * editor's "Review card" toggle and the 0006 content fill write exactly
 * this string.
 *
 * Import-free on purpose: the tab bar's due count (`screens/today/dueCount.ts`,
 * entry chunk) and the graph's material (`shared/graph.ts`, graph load path)
 * read it without pulling the situation layer in. `shared/situation.ts`
 * re-exports all three.
 */

/** The `techniques.type` value that marks a reference page (not a review card). */
export const REFERENCE_TYPE = 'reference';

/** The one field the sentinel reads: a technique row or any row-shaped view of one. */
export interface HasType {
  readonly type?: string | null;
}

/** Whether a technique is a reference page: its type is exactly `REFERENCE_TYPE`. */
export function isReference(t: HasType): boolean {
  return t.type === REFERENCE_TYPE;
}

/** Whether a technique is a review card: anything but a reference page. */
export function isReviewCard(t: HasType): boolean {
  return !isReference(t);
}

/** A form's type write: what it showed when it opened, and what it would write now. */
export interface TypeWrite {
  /** The type the form started from (untouched, it writes exactly this). */
  readonly shown: string | null;
  /** The type the form writes now (the learner's pick, or the AI's proposal). */
  readonly written: string | null;
}

/**
 * THE rule for writing `type` over a row that may have moved since a form
 * showed it (the Inbox apply, the technique editor's save), against `base`:
 * the type stored at write time (the live row, or an earlier write of the
 * same apply).
 * - Untouched (`written === shown`): `base` — the form never reverts a
 *   change made elsewhere since it opened (a Review-card switch flipped on
 *   another device, an earlier entry's pick in the same apply).
 * - The row became a reference page since the form showed a review card:
 *   it stays one — the learner never saw the page, so no pick of theirs is
 *   meant to switch it back.
 * - Otherwise `written`: the learner's pick (or the AI's type) wins.
 */
export function resolveTypeWrite(write: TypeWrite, base: string | null): string | null {
  if (write.written === write.shown) return base;
  if (isReference({ type: base }) && !isReference({ type: write.shown })) return base;
  return write.written;
}

/**
 * The neutral notice of a grade `recordReview` refused outside Review (the
 * graph's recall card, quiz and tour, the technique self-test): the technique
 * stopped being a review card (made a reference page, deleted) since it was
 * asked. Nothing was written, and nothing is worth retrying, so it is not an
 * error toast. Review's own skip toast is `SESSION_COPY.skipped`.
 */
export const NOT_GRADED_NOTICE = 'No longer a review card, so not graded';
