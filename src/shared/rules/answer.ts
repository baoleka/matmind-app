/**
 * Rules (SPEC §3 `rule_review_log`) — THE answer-row contract: what an item
 * id, a revision and an answer code may look like. Shared by the strict push
 * schema (`schemas.ts`, so this file sits in the entry chunk — keep it tiny
 * and import-free) and the writer (`app/db/rules.ts`), which checks every row
 * with the same predicate before writing: a queued answer can never
 * dead-letter.
 */

/** A question id: dotted lowercase segments (`ibjjf.legal.heel_hook.c4`). */
export const RULE_ITEM_ID_RE = /^[a-z0-9_]+(?:\.[a-z0-9_]+){1,5}$/;
export const RULE_ITEM_ID_MAX = 96;
/** An option code (`dq`, `7`, `adcc`, `penaltyPlusTwo`…). */
export const RULE_ANSWER_RE = /^[A-Za-z0-9_.]+$/;
export const RULE_ANSWER_MAX = 64;

export function isRuleItemId(value: unknown): value is string {
  return (
    typeof value === 'string' && value.length <= RULE_ITEM_ID_MAX && RULE_ITEM_ID_RE.test(value)
  );
}

export function isRuleItemRev(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 9999;
}

/** An option code, or null for an "explain it" self-grade. */
export function isRuleAnswerCode(value: unknown): value is string | null {
  return (
    value === null ||
    (typeof value === 'string' && value.length <= RULE_ANSWER_MAX && RULE_ANSWER_RE.test(value))
  );
}
