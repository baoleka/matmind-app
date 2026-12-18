/**
 * Rules (SPEC §7 "Rules") — progress: what the learner's answers say about
 * each question, and which questions a drill session asks.
 *
 * - An item's schedule is `foldSrs` over its answers AT ITS CURRENT REV — the
 *   same SM-2 as technique cards (§9), never a copy. Answers to an older rev
 *   belong to a rule that has changed since: they no longer count, and the
 *   item reads `updated` until it is answered again. Answers to a newer rev
 *   (written by a newer bundle on another device) are ignored here.
 * - New = no answer at the current rev. Due = answered at the current rev and
 *   the fold's next review has come (Review's own rule). `srsStatus` only
 *   labels: it would call a missed item "new" (a miss resets repetitions to
 *   0), and a missed question must come back, not vanish among the new ones.
 * - `canAdvanceItem` passes the SAME current-rev rows to the fold and to
 *   `canAdvanceSrs`, so an old-rev answer from earlier today cannot turn the
 *   first answer to the changed rule into "logged only".
 *
 * Pure and light (sm2 / srs only): Today's card imports it with the
 * generated item index, never the content.
 */
import { foldSrs } from '../sm2';
import { canAdvanceSrs, MASTERY_RETRIEVAL_DAYS, srsStatus } from '../srs';
import type { BoolInt, SrsStatus } from '../types';

/** One recorded answer: the columns of `rule_review_log` this module reads. */
export interface RuleAnswer {
  id: string;
  item_id: string;
  item_rev: number;
  quality: number;
  advances: BoolInt;
  reviewed_at: string;
}

/** A question as the planner sees it (from the item index). */
export interface PlanItem {
  id: string;
  rev: number;
  /** Interleaving key: a session alternates between groups (federations). */
  group: string;
  /** Curriculum order: new questions are introduced in this order. */
  order: number;
}

export interface ItemProgress {
  /** No answer at the current rev. */
  isNew: boolean;
  /** Answered at the current rev, and the next review has come. */
  isDue: boolean;
  /** Not answered at the current rev, but at an older one: the rule changed. */
  updated: boolean;
  /** The fold's next review; null for a new item. */
  nextReview: string | null;
  repetitions: number;
  intervalDays: number;
  /** A label only (see the header): due, learning, reviewing, mastered or new. */
  status: SrsStatus;
}

/** An item's answers, keyed by item id (one pass over the log). */
export function answersByItem(
  log: readonly RuleAnswer[],
): ReadonlyMap<string, readonly RuleAnswer[]> {
  const out = new Map<string, RuleAnswer[]>();
  for (const row of log) {
    const list = out.get(row.item_id);
    if (list === undefined) out.set(row.item_id, [row]);
    else list.push(row);
  }
  return out;
}

/** The answers that count for an item at `rev`. */
export function currentAnswers(rows: readonly RuleAnswer[] | undefined, rev: number): RuleAnswer[] {
  return (rows ?? []).filter((row) => row.item_rev === rev);
}

const NEW_ITEM: Omit<ItemProgress, 'updated'> = {
  isNew: true,
  isDue: false,
  nextReview: null,
  repetitions: 0,
  intervalDays: 0,
  status: 'new',
};

/** What an item's answers say at `rev`, at `nowIso`. */
export function itemProgress(
  rows: readonly RuleAnswer[] | undefined,
  rev: number,
  nowIso: string,
): ItemProgress {
  const current = currentAnswers(rows, rev);
  if (current.length === 0) {
    const updated = (rows ?? []).some((row) => row.item_rev < rev);
    return { ...NEW_ITEM, updated };
  }
  const fold = foldSrs(current);
  const isDue = fold.nextReview <= nowIso;
  let status: SrsStatus;
  if (isDue) status = 'due';
  else if (fold.repetitions === 0) status = 'learning';
  else {
    status = srsStatus(
      {
        repetitions: fold.repetitions,
        next_review: fold.nextReview,
        interval_days: fold.intervalDays,
      },
      nowIso,
    );
  }
  return {
    isNew: false,
    isDue,
    updated: false,
    nextReview: fold.nextReview,
    repetitions: fold.repetitions,
    intervalDays: fold.intervalDays,
    status,
  };
}

/**
 * Whether an answer given now advances the item's schedule (§7 grade
 * semantics, `canAdvanceSrs`): never on a Paris day that already advanced the
 * item (the fold's day); else a new item always does, otherwise when due or
 * on its first answer of the local day — counting current-rev answers only.
 */
export function canAdvanceItem(
  rows: readonly RuleAnswer[] | undefined,
  rev: number,
  nowIso: string,
): boolean {
  const current = currentAnswers(rows, rev);
  const state = current.length === 0 ? undefined : { next_review: foldSrs(current).nextReview };
  return canAdvanceSrs(state, current, nowIso);
}

/**
 * Round-robin over the groups of `list` (in order of first appearance),
 * keeping each group's own order — a session alternates federations instead
 * of asking ten IBJJF questions in a row.
 */
export function interleaveBy<T>(list: readonly T[], key: (item: T) => string): T[] {
  const groups = new Map<string, T[]>();
  for (const item of list) {
    const k = key(item);
    const group = groups.get(k);
    if (group === undefined) groups.set(k, [item]);
    else group.push(item);
  }
  const queues = [...groups.values()];
  const out: T[] = [];
  for (let i = 0; out.length < list.length; i += 1) {
    for (const queue of queues) {
      const item = queue[i];
      if (item !== undefined) out.push(item);
    }
  }
  return out;
}

export interface PlanOptions {
  /** New questions introduced at most (the screen offers 0, 5 and 10). */
  newLimit: number;
  /** Questions in the session at most (due ones first). */
  cap: number;
}

export const DEFAULT_PLAN: PlanOptions = { newLimit: 5, cap: 20 };

/**
 * A drill session, as item ids: the due questions (the longest overdue
 * first), then the questions whose rule changed (answered before, at an
 * older rev: relearned whatever the new-question setting), then up to
 * `newLimit` new ones — each group's next in curriculum order, alternating
 * groups — each part interleaved by group, capped at `cap`. Focus (one
 * federation) is the caller's filter on `items`.
 */
export function planSession(
  items: readonly PlanItem[],
  answers: ReadonlyMap<string, readonly RuleAnswer[]>,
  nowIso: string,
  options: PlanOptions = DEFAULT_PLAN,
): string[] {
  const due: { item: PlanItem; next: string }[] = [];
  const updated: PlanItem[] = [];
  const fresh: PlanItem[] = [];
  for (const item of items) {
    const progress = itemProgress(answers.get(item.id), item.rev, nowIso);
    if (progress.isDue && progress.nextReview !== null) {
      due.push({ item, next: progress.nextReview });
    } else if (progress.updated) updated.push(item);
    else if (progress.isNew) fresh.push(item);
  }
  due.sort((a, b) => (a.next < b.next ? -1 : a.next > b.next ? 1 : a.item.order - b.item.order));
  updated.sort((a, b) => a.order - b.order);
  fresh.sort((a, b) => a.order - b.order);
  const dueItems = interleaveBy(
    due.map((d) => d.item),
    (item) => item.group,
  );
  const updatedItems = interleaveBy(updated, (item) => item.group);
  // Interleave first, then take the limit: each federation's next question in
  // its curriculum order, alternating — not the first N of one federation.
  const newItems = interleaveBy(fresh, (item) => item.group).slice(
    0,
    Math.max(0, options.newLimit),
  );
  return [...dueItems, ...updatedItems, ...newItems]
    .slice(0, Math.max(0, options.cap))
    .map((item) => item.id);
}

export interface RulesSummary {
  /** Questions due now. */
  due: number;
  /** Questions never answered, at any rev: new. */
  fresh: number;
  /** Answered before, but only at an older rev: the rule has changed (asked with the due ones). */
  updated: number;
  /** Questions answered at their current rev (started). */
  started: number;
  /** Started questions with a full mastery streak (P12, `masteryProgress`). */
  mastered: number;
}

/**
 * Counts over `items` — ONE function for the hub, the federation cards and
 * Today's card, so they can never disagree.
 */
export function rulesSummary(
  items: readonly Pick<PlanItem, 'id' | 'rev'>[],
  answers: ReadonlyMap<string, readonly RuleAnswer[]>,
  nowIso: string,
): RulesSummary {
  const summary: RulesSummary = { due: 0, fresh: 0, updated: 0, started: 0, mastered: 0 };
  for (const item of items) {
    const progress = itemProgress(answers.get(item.id), item.rev, nowIso);
    if (progress.isNew) {
      if (progress.updated) summary.updated += 1;
      else summary.fresh += 1;
      continue;
    }
    summary.started += 1;
    if (progress.isDue) summary.due += 1;
    if (progress.repetitions >= MASTERY_RETRIEVAL_DAYS) summary.mastered += 1;
  }
  return summary;
}

/**
 * The next instant a started question comes due, strictly after `nowIso`
 * (null: none scheduled) — what Today's Rules card wakes its clock for.
 */
export function nextDueAt(
  items: readonly Pick<PlanItem, 'id' | 'rev'>[],
  answers: ReadonlyMap<string, readonly RuleAnswer[]>,
  nowIso: string,
): string | null {
  let next: string | null = null;
  for (const item of items) {
    const progress = itemProgress(answers.get(item.id), item.rev, nowIso);
    const at = progress.nextReview;
    if (progress.isNew || at === null || at <= nowIso) continue;
    if (next === null || at < next) next = at;
  }
  return next;
}
