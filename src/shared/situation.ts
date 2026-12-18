/**
 * The situation layer (Phase 3 spec §2.2): how a technique is ASKED about and
 * how it is DRILLED, shared by Review (card front, session summary) and Today
 * (drill card). Pure, IO-free, no React.
 *
 * - `situationFor` — the question side: "When <trigger>" (situation first,
 *   plan §2 P8; the name is the answer, so it is never there), or, without a
 *   trigger, "Key points of <name>?" — the card asked BY NAME, the one
 *   documented exception to "the name is never on the front" (D3).
 * - `CARD_COPY` — every line the question side asks, in one table under the
 *   copy lint (tests/copy-lint.test.ts).
 * - `hasTrigger` — whether a technique has a situation to ask at all (the
 *   same blank-trigger rule as `situationFor`).
 *
 * Trigger-less cards (owner decision 2026-09-28, docs/SPEC.md §7 Review): a
 * card with no trigger has no situation to ask, and a "which technique?"
 * front shared by its trigger-less siblings could not say which card is
 * asked. So it is asked by name and graded on its key points; the Review
 * summary still lists it ("Give these a situation", with a link to the
 * editor), so each trigger added turns it situation-first.
 * - `drillHrefs` — every link a drill surface offers, in one place.
 * - `REFERENCE_TYPE`, `isReference`, `isReviewCard` — which techniques are
 *   asked at all: a reference page (`type = 'reference'`) is never a card.
 *   Defined in the import-free `./reviewCard` (the entry chunk's due count
 *   and the graph's material read it from there) and re-exported here.
 */
import { whenLine } from './trigger';
import type { TechniqueRow } from './types';

export { REFERENCE_TYPE, isReference, isReviewCard } from './reviewCard';

/**
 * Every line a card's question side asks — the situation, the name-first
 * fallback, the type hint and the ask under each — in one table, so the copy
 * lint (tests/copy-lint.test.ts) lints it with the Today and summary tables.
 */
export const CARD_COPY = {
  /** A trigger-less card, asked by name (the one D3 exception). */
  keyPoints: (name: string): string => `Key points of ${name}?`,
  /** Before a name-first card's type hint: "Type: sweep". */
  typeHint: 'Type:',
  /** The ask under a situation, and the recall line's placeholder. */
  ask: 'What do you do?',
  askPlaceholder: 'One line: what do you do?',
  /** The ask under a name-first question, and its placeholder. */
  askKeyPoints: 'What makes it work?',
  keyPointsPlaceholder: 'One line: the key points',
} as const;

export interface Situation {
  /** 'trigger' when the technique has a non-blank trigger, else 'fallback' (asked by name). */
  kind: 'trigger' | 'fallback';
  /** The trimmed trigger; null on the fallback. */
  when: string | null;
  /** The line the card front shows. */
  text: string;
  /** Fallback only: the technique type, shown under the name when set. */
  hint: string | null;
}

/** A trimmed string, or null when it is missing or blank. */
function nonBlank(value: string | null | undefined): string | null {
  const trimmed = value?.trim() ?? '';
  return trimmed === '' ? null : trimmed;
}

/** Whether the technique has a situation to ask: a non-blank trigger. */
export function hasTrigger(t: Pick<TechniqueRow, 'trigger'>): boolean {
  return nonBlank(t.trigger) !== null;
}

/**
 * The question a card asks. A blank trigger (whitespace only) is no trigger:
 * the card is then asked by name — "Key points of <name>?" — since there is
 * no situation to ask and every trigger-less sibling would otherwise share
 * one "which technique?" front (the learner could not know which card a
 * grade lands on). The fallback `hint` is the type when set — a blank type
 * string is treated as unset, so the screen never renders an empty hint line.
 */
export function situationFor(t: Pick<TechniqueRow, 'trigger' | 'type' | 'name'>): Situation {
  const when = nonBlank(t.trigger);
  if (when !== null) {
    return { kind: 'trigger', when, text: whenLine(when), hint: null };
  }
  return {
    kind: 'fallback',
    when: null,
    text: CARD_COPY.keyPoints(t.name.trim()),
    hint: nonBlank(t.type),
  };
}

export interface DrillHrefs {
  /** The 4-phase visualization timer for this technique. */
  rehearseHref: string;
  /** `/graph#<id>` (raw, '%' escaped) — the graph focused on the technique (Review summary, R-11). */
  graphHref: string;
  /**
   * `/graph?nav=tonight#<id>` — the same focus with the Quick-nav Tonight
   * tab open (Today's drill card only, T-5; plan §11).
   */
  tonightHref: string;
  /** The standalone technique route (self-test, notes). */
  techniqueHref: string;
  /**
   * The technique route opened IN its self-test, every step veiled
   * (`?test=1`, app/nav `techniqueSelfTestPath`) — Rehearse's "Grade what
   * you recalled" (plan §2 P1: ask before you show).
   */
  selfTestHref: string;
}

/**
 * The links of a drill surface. Path segments are percent-encoded; the graph
 * hash carries the RAW id, '%' alone escaped (SPEC §7 URL safety — the graph
 * decodes `#<id>`, which turned an id holding '%30' into another). `?nav=tonight` only opens the Quick-nav Tonight tab and carries
 * no node id, so it composes with the hash instead of replacing it
 * (`parseDeepLink` reads both). Only Today's drill card is Tonight-origin and
 * uses `tonightHref`; the Review summary keeps `graphHref`.
 */
export function drillHrefs(techniqueId: string): DrillHrefs {
  const encoded = encodeURIComponent(techniqueId);
  // Raw, '%' escaped: the graph decodes its hash (src/app/nav.ts `graphHashId`).
  const hashId = techniqueId.replaceAll('%', '%25');
  return {
    rehearseHref: `/rehearse/${encoded}`,
    graphHref: `/graph#${hashId}`,
    tonightHref: `/graph?nav=tonight#${hashId}`,
    techniqueHref: `/technique/${encoded}`,
    selfTestHref: `/technique/${encoded}?test=1`,
  };
}
