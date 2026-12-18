/**
 * app/db/rules.ts — the Rules answer writer (SPEC §3 rule_review_log, §7
 * "Rules"): the push schema's own checks before any write, one transaction
 * (mirror row + outbox op), the advance gate at the question's current rev,
 * one sync nudge per answer.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { setDbForTesting, type MatMindDb } from '../src/app/db/dexie';
import { assertRuleAnswer, loadRuleAnswers, recordRuleAnswer } from '../src/app/db/rules';
import { setSyncEngineForTesting, type SyncEngine } from '../src/app/sync/engine';
import { ruleReviewLogMutationRowSchema } from '../src/shared/schemas';
import { buildRuleItems } from '../src/shared/rules/questions';
import type { OutboxEntry } from '../src/shared/types';
import { memorySyncDb, type MemorySyncTable } from './helpers/memorySyncDb';

const Q = 'ibjjf.legal.knee_bar.c4';
let tables: Record<string, MemorySyncTable>;
let notified = 0;

const engine: SyncEngine = {
  triggerSync: () => undefined,
  syncNow: () => Promise.resolve(),
  bootstrap: () => Promise.resolve(),
  signIn: () => Promise.resolve('resumed' as const),
  discardFailed: () => Promise.resolve(),
  noteLocalMutation: () => {
    notified += 1;
  },
  getStatus: () => ({ state: 'idle', pending: 0, deadLettered: 0 }),
  subscribe: () => () => undefined,
  start: () => undefined,
  stop: () => undefined,
};

beforeEach(() => {
  const memory = memorySyncDb();
  tables = memory.tables;
  setDbForTesting(memory.db as MatMindDb);
  setSyncEngineForTesting(engine);
  notified = 0;
});

afterEach(() => {
  setDbForTesting(null);
  setSyncEngineForTesting(null);
});

const outbox = async (): Promise<OutboxEntry[]> =>
  (await tables.outbox?.toArray()) as unknown as OutboxEntry[];

describe('recordRuleAnswer', () => {
  it('writes the mirror row and its outbox op together, and nudges sync once', async () => {
    const result = await recordRuleAnswer(
      { itemId: Q, rev: 1, quality: 4, answer: 'dq' },
      new Date('2026-10-27T18:00:00.000Z'),
    );
    expect(result.advanced).toBe(true);
    const rows = await loadRuleAnswers();
    expect(rows).toEqual([
      {
        id: result.id,
        item_id: Q,
        item_rev: 1,
        quality: 4,
        advances: 1,
        answer: 'dq',
        reviewed_at: '2026-10-27T18:00:00.000Z',
      },
    ]);
    const ops = await outbox();
    expect(ops).toHaveLength(1);
    expect(ops[0]).toMatchObject({ table: 'rule_review_log', pk: result.id, baseUpdatedAt: null });
    expect(notified).toBe(1);
  });

  it('a second answer the same day is logged only; the next day advances again', async () => {
    // Local days, whatever the runner's time zone (tests/srs.test.ts).
    await recordRuleAnswer(
      { itemId: Q, rev: 1, quality: 4, answer: 'dq' },
      new Date(2026, 9, 27, 9, 0, 0),
    );
    const again = await recordRuleAnswer(
      { itemId: Q, rev: 1, quality: 4, answer: 'dq' },
      new Date(2026, 9, 27, 20, 0, 0),
    );
    expect(again.advanced).toBe(false);
    const tomorrow = await recordRuleAnswer(
      { itemId: Q, rev: 1, quality: 4, answer: 'dq' },
      new Date(2026, 9, 28, 10, 0, 0),
    );
    expect(tomorrow.advanced).toBe(true);
    expect((await loadRuleAnswers()).map((r) => r.advances)).toEqual([1, 0, 1]);
  });

  it('an answer to the old rev earlier today does not block the first answer to the new rev', async () => {
    await recordRuleAnswer(
      { itemId: Q, rev: 1, quality: 4, answer: 'dq' },
      new Date('2026-10-27T09:00:00.000Z'),
    );
    const bumped = await recordRuleAnswer(
      { itemId: Q, rev: 2, quality: 4, answer: 'dq' },
      new Date('2026-10-27T10:00:00.000Z'),
    );
    expect(bumped.advanced).toBe(true);
  });

  it('refuses — before writing anything — what the push schema would refuse', async () => {
    const bad = [
      { itemId: 'Knee Bar', rev: 1, quality: 4, answer: 'dq' },
      { itemId: Q, rev: 0, quality: 4, answer: 'dq' },
      { itemId: Q, rev: 1, quality: 7, answer: 'dq' },
      { itemId: Q, rev: 1, quality: 4, answer: 'not a code' },
    ];
    for (const input of bad) {
      await expect(recordRuleAnswer(input), JSON.stringify(input)).rejects.toThrow(RangeError);
    }
    expect(await loadRuleAnswers()).toEqual([]);
    expect(await outbox()).toEqual([]);
    expect(notified).toBe(0);
  });

  it('every question of the bank, with every option, passes the strict push schema', () => {
    for (const item of buildRuleItems()) {
      const answers = item.kind === 'explain' ? [null] : item.options;
      for (const code of answers) {
        const input = { itemId: item.id, rev: 1, quality: 4, answer: code };
        expect(() => assertRuleAnswer(input), item.id).not.toThrow();
        const row = {
          id: '01JRULESWRITER000000000001',
          item_id: item.id,
          item_rev: 1,
          quality: 4,
          advances: 1,
          answer: code,
          reviewed_at: '2026-10-27T09:00:00.000Z',
        };
        expect(
          ruleReviewLogMutationRowSchema.safeParse(row).success,
          `${item.id} ${String(code)}`,
        ).toBe(true);
      }
    }
  });
});
