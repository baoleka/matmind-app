-- Graph skeleton layout (SPEC §3, §4; plan §6 Phase 5): one row per position.
-- Coordinates are node CENTRES in React Flow flow space (nodeOrigin [0.5, 0.5]).
-- Promoted from the Phase 1 Dexie-local store to a synced LWW table so a hand
-- arranged map travels between the two devices.
-- No FK to positions(id): a layout row may legitimately arrive before/without
-- its position, and a constraint failure would dead-letter the op (SPEC §4).
-- No tombstone: liveness follows the position row (same rule as srs_state) —
-- reads are position-scoped, so an orphan row is invisible.
-- No CHECK on `source`: zod validates it on both sides; a CHECK would add only
-- dead-letter risk.
CREATE TABLE graph_layout (
  position_id TEXT PRIMARY KEY,
  x REAL NOT NULL,            -- centre, flow space (snap8 → multiples of 8; skeleton rounds to 0.5)
  y REAL NOT NULL,
  source TEXT NOT NULL,       -- 'auto' (skeleton/placement) | 'user' (dragged)
  updated_at TEXT NOT NULL,   -- drag-stop / auto-arrange instant (LWW input)
  updated_seq INTEGER NOT NULL
);

CREATE INDEX idx_graph_layout_updated_seq ON graph_layout(updated_seq);
