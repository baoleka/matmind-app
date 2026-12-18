-- Off the mat (SPEC §3, §4, §7 "Off the mat"; owner request 2026-10-26: the
-- Semainier JJB off-mat conditioning planner, native in the app):
-- one row per user input. A week's logs, the club slots and each competition
-- are many small rows, so two devices editing different inputs of the same
-- week never overwrite each other under last-writer-wins.
-- scope = a week's local Monday 'YYYY-MM-DD' | 'profile' | 'comp:<ULID>';
-- key   = one input of that scope (shared/offmatEntry.ts, the registry);
-- value = the canonical JSON text of one scalar; 'null' clears the input.
-- An edit is an LWW update of its row (the later edit wins, no revisions).
-- No FK and no CHECK: zod validates every column on both sides (strict on
-- push, lenient on pull), and a constraint failure would dead-letter the op
-- (SPEC §4). No tombstone: clearing writes the JSON null, rows are never
-- deleted.
CREATE TABLE offmat_entries (
  scope TEXT NOT NULL,          -- week Monday | 'profile' | 'comp:<ULID>'
  key TEXT NOT NULL,            -- e.g. 'done.run1', 'rpe.s2', 'dist.run1.0', 'notes'
  value TEXT NOT NULL,          -- canonical JSON of one scalar, or 'null'
  updated_at TEXT NOT NULL,     -- edit instant (LWW input)
  updated_seq INTEGER NOT NULL,
  PRIMARY KEY (scope, key)
);

CREATE INDEX idx_offmat_entries_updated_seq ON offmat_entries(updated_seq);
