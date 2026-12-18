-- 0008 Standing takedowns: three owner rows retyped (docs/SPEC.md §12, §14).
-- Owner decision 2026-10-09: Ankle Pick, Foot Sweep and Single Leg are takedowns.
-- The legacy notes typed all three sweep, so the takedown colour and filter of
-- the graph covered 2 of the 5 Standing takedowns (the 0006 fill only fills
-- blanks and could never retype an owner row).
-- Hand-written. Its pure mirror is applyRetag in scripts/content/retag-2026-10.ts,
-- and tests/standing-retag.test.ts runs the two against each other on D1.
-- Never edit this file after a remote apply (SPEC §14): a fix-up is a new 0009.
--
-- Safe blind (production data is not read first): one guarded UPDATE per row.
-- * Live rows only (deleted_at IS NULL): a tombstone stays a tombstone.
-- * The row must still carry its name, its position and the type sweep. A row
--   the owner retyped, renamed or moved since is left as it is.
--
-- Sync (SPEC §4, §12), as the 0006 fill:
-- * Each written row takes its own updated_seq above the change counter
--   (max(change_seq, max techniques.updated_seq) + 1: consecutive, distinct), and the
--   counter is raised to the highest written seq LAST, so a row is written before the
--   counter covers it. Every device pulls the rows (updated_seq > cursor).
-- * updated_at is left untouched and no revisions row is written. A device with a
--   pending edit of one of these rows (made before it pulled the retag) still wins the
--   server LWW, and that row keeps the type sweep: retype it in the editor.
-- * Idempotent: a re-apply matches no row and leaves the counter. On an empty
--   database (a fresh migrations apply, before the seed) it is a no-op, so the file
--   runs again after every seed (npm run content:fill:local, README).

UPDATE techniques
SET type = 'takedown',
  updated_seq = MAX(COALESCE((SELECT CAST(value AS INTEGER) FROM meta WHERE key = 'change_seq'), 0), (SELECT COALESCE(MAX(updated_seq), 0) FROM techniques)) + 1
WHERE id = 'ankle_pick'
  AND deleted_at IS NULL
  AND name = 'Ankle Pick'
  AND position_id = 'standing'
  AND type = 'sweep';

UPDATE techniques
SET type = 'takedown',
  updated_seq = MAX(COALESCE((SELECT CAST(value AS INTEGER) FROM meta WHERE key = 'change_seq'), 0), (SELECT COALESCE(MAX(updated_seq), 0) FROM techniques)) + 1
WHERE id = 'foot_sweep'
  AND deleted_at IS NULL
  AND name = 'Foot Sweep'
  AND position_id = 'standing'
  AND type = 'sweep';

UPDATE techniques
SET type = 'takedown',
  updated_seq = MAX(COALESCE((SELECT CAST(value AS INTEGER) FROM meta WHERE key = 'change_seq'), 0), (SELECT COALESCE(MAX(updated_seq), 0) FROM techniques)) + 1
WHERE id = 'single_leg'
  AND deleted_at IS NULL
  AND name = 'Single Leg'
  AND position_id = 'standing'
  AND type = 'sweep';

-- The counter last: every row above is written before it moves past it.
UPDATE meta
SET value = CAST(MAX(CAST(value AS INTEGER), (SELECT COALESCE(MAX(updated_seq), 0) FROM techniques)) AS TEXT)
WHERE key = 'change_seq';
