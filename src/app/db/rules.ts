/**
 * Rules on this device (SPEC §3 `rule_review_log`, §7 "Rules"): the answer
 * writer and the loaders. A module of its own, loaded only with the Rules
 * screen and Today's Rules card: repo.ts is on the graph's budgeted load path
 * (§13).
 *
 * Every row is checked with the strict push schema's own predicates
 * (shared/rules/answer.ts, `isQuality`) BEFORE anything is written, so a
 * queued answer can never dead-letter. Whether an answer advances the
 * question's schedule is decided in the same transaction from the answers
 * already here, at the question's current rev (`canAdvanceItem`).
 */
import { isRuleAnswerCode, isRuleItemId, isRuleItemRev } from '../../shared/rules/answer';
import { canAdvanceItem } from '../../shared/rules/progress';
import { isQuality } from '../../shared/srs';
import type { MutationRow, RuleReviewLogRow } from '../../shared/types';
import { notifyLocalMutation } from '../sync/engine';
import { getDb } from './dexie';
import { newUlid, queueInTxn } from './repo';

export interface RuleAnswerInput {
  itemId: string;
  /** The question's current rev (`itemRev`). */
  rev: number;
  /** 0–5: one-tap answers write 4 (right) or 1 (wrong); "explain it" the learner's grade. */
  quality: number;
  /** The option code chosen; null for an "explain it" self-grade. */
  answer: string | null;
}

export interface RecordedRuleAnswer {
  id: string;
  /** False: logged only (answered again the same day, not due) — the schedule is unchanged. */
  advanced: boolean;
}

/** Throws a RangeError — before any write — when the push schema would refuse the row. */
export function assertRuleAnswer(input: RuleAnswerInput): void {
  if (!isRuleItemId(input.itemId)) throw new RangeError(`rules: bad question id ${input.itemId}`);
  if (!isRuleItemRev(input.rev)) throw new RangeError(`rules: bad rev ${String(input.rev)}`);
  if (!isQuality(input.quality)) throw new RangeError(`rules: bad grade ${String(input.quality)}`);
  if (!isRuleAnswerCode(input.answer))
    throw new RangeError(`rules: bad answer ${String(input.answer)}`);
}

/** Record one answer: the mirror row and its outbox op in one transaction. */
export async function recordRuleAnswer(
  input: RuleAnswerInput,
  now: Date = new Date(),
): Promise<RecordedRuleAnswer> {
  assertRuleAnswer(input);
  const db = getDb();
  const at = now.toISOString();
  const id = newUlid();
  let advanced = false;
  await db.transaction('rw', [db.rule_review_log, db.outbox], async () => {
    const answers = await db.rule_review_log.where('item_id').equals(input.itemId).toArray();
    advanced = canAdvanceItem(answers, input.rev, at);
    const row: MutationRow<'rule_review_log'> = {
      id,
      item_id: input.itemId,
      item_rev: input.rev,
      quality: input.quality,
      advances: advanced ? 1 : 0,
      answer: input.answer,
      reviewed_at: at,
    };
    await queueInTxn(db, 'rule_review_log', id, row, at);
  });
  notifyLocalMutation();
  return { id, advanced };
}

/** Every answer on this device (the log stays small: hundreds of rows a year). */
export function loadRuleAnswers(): Promise<RuleReviewLogRow[]> {
  return getDb().rule_review_log.toArray();
}
