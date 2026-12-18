-- §9 fold base: srs_state gains immutable seed_* columns — the state foldSrs
-- starts from. Defaults for app-created techniques; the verbatim imported
-- legacy state for migrated ones. Without this, the first §4.7 recompute after
-- migration refolds from defaults and silently erases the imported history
-- (legacy has srs_state but zero review_log rows to rebuild it from).
ALTER TABLE srs_state ADD COLUMN seed_ease_factor REAL NOT NULL DEFAULT 2.5;
ALTER TABLE srs_state ADD COLUMN seed_interval_days INTEGER NOT NULL DEFAULT 0;
ALTER TABLE srs_state ADD COLUMN seed_repetitions INTEGER NOT NULL DEFAULT 0;
ALTER TABLE srs_state ADD COLUMN seed_next_review TEXT;
ALTER TABLE srs_state ADD COLUMN seed_last_review TEXT;

-- Backfill. A technique with NO advancing reviews still carries its original
-- state (imported or default-created) — freeze that as the seed. A technique
-- that HAS been reviewed already had its state recomputed from defaults (any
-- imported values are already gone), so defaults ARE its correct fold base.
UPDATE srs_state
SET seed_ease_factor = ease_factor,
    seed_interval_days = interval_days,
    seed_repetitions = repetitions,
    seed_next_review = next_review,
    seed_last_review = last_review
WHERE technique_id NOT IN (
  SELECT DISTINCT technique_id FROM review_log WHERE advances = 1
);
