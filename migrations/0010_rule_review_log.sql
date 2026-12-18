-- Rules (SPEC §3, §4, §7 "Rules"; owner request 2026-10-26: review and learn the
-- IBJJF, ADCC and Grappling Industries rulesets): one row per answer to a rules
-- question in the drill or an explainer's "Check yourself".
-- APPEND-ONLY like review_log and rehearsal_log: INSERT OR IGNORE by id, never
-- updated, never deleted — two devices answering offline merge by union. The
-- schedule of a question is derived on the client by folding SM-2 over its
-- answers at the question's current revision (shared/rules/progress.ts); there
-- is no server-side state table.
-- item_id  = a question id (shared/rules/questions.ts), e.g.
--            'ibjjf.legal.heel_hook.c4' — not a content id, never sanitizeId'd;
-- item_rev = the question's revision when answered (answers to an older rev
--            stop counting once the rule changes);
-- answer   = the option code chosen, NULL for an "explain it" self-grade.
-- No FK and no CHECK: zod validates every column (strict on push, lenient on
-- pull), and a constraint failure would dead-letter the op (SPEC §4).
CREATE TABLE rule_review_log (
  id TEXT PRIMARY KEY,                  -- ULID
  item_id TEXT NOT NULL,
  item_rev INTEGER NOT NULL,
  quality INTEGER NOT NULL,             -- SM-2 0–5
  advances INTEGER NOT NULL DEFAULT 1,  -- 0 = logged only (same day, not due)
  answer TEXT,
  reviewed_at TEXT NOT NULL,
  updated_seq INTEGER NOT NULL
);

CREATE INDEX idx_rule_review_log_updated_seq ON rule_review_log(updated_seq);
