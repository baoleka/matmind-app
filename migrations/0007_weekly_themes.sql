-- Weekly review theme (SPEC §3, §4, §7 "Weekly theme"; owner decision 2026-10-08):
-- one row per local week, keyed by its Monday. The theme is the ONLY review
-- queue: the week's positions plus the cards that lead into them.
-- A re-pick in the same week is an LWW update of that row (last pick wins, no
-- revisions); a week without a row carries the latest earlier row's theme, so
-- the history is the table itself.
-- No FK to positions(id) and no CHECK: zod validates both columns on both
-- sides (strict on push, lenient on pull), and a constraint failure would
-- dead-letter the op (SPEC §4). No tombstone: a week's theme is replaced,
-- never deleted; positions that die are filtered out at read time.
CREATE TABLE weekly_themes (
  week_start TEXT PRIMARY KEY,  -- local Monday 'YYYY-MM-DD' of the device that picked
  position_ids TEXT NOT NULL,   -- canonical JSON array: 1..12 distinct ids, sorted
  updated_at TEXT NOT NULL,     -- pick instant (LWW input)
  updated_seq INTEGER NOT NULL
);

CREATE INDEX idx_weekly_themes_updated_seq ON weekly_themes(updated_seq);
