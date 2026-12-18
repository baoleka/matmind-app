-- MatMind D1 schema (SPEC §3). Owned by F2.
-- Sync columns: updated_at (client clock, LWW input) + updated_seq (server-assigned
-- monotonic int). Soft delete via deleted_at tombstones (§4 — no delete op).

CREATE TABLE positions (
  id TEXT PRIMARY KEY, name TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'position',          -- 'position' (graph) | 'thematic' (notes-only)
  type TEXT, notes_md TEXT NOT NULL DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  updated_seq INTEGER NOT NULL, deleted_at TEXT
);

CREATE TABLE techniques (
  id TEXT PRIMARY KEY, position_id TEXT NOT NULL REFERENCES positions(id),
  name TEXT NOT NULL, type TEXT, leads_to TEXT, trigger TEXT,
  priority INTEGER, cue TEXT, gi_only INTEGER NOT NULL DEFAULT 0,
  in_gameplan INTEGER NOT NULL DEFAULT 1, notes_md TEXT NOT NULL DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  updated_seq INTEGER NOT NULL, deleted_at TEXT
);

CREATE TABLE concepts (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, layer INTEGER NOT NULL,
  universal INTEGER NOT NULL DEFAULT 0, description TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL, updated_seq INTEGER NOT NULL, deleted_at TEXT
);

CREATE TABLE technique_concepts (
  technique_id TEXT NOT NULL, concept_id TEXT NOT NULL,
  updated_at TEXT NOT NULL, updated_seq INTEGER NOT NULL, deleted_at TEXT,
  PRIMARY KEY (technique_id, concept_id)
);

-- DERIVED CACHE (§4.7) — recomputed by folding SM-2 over review_log.
-- Never LWW-merged; clients may not write it directly.
CREATE TABLE srs_state (
  technique_id TEXT PRIMARY KEY,
  ease_factor REAL NOT NULL DEFAULT 2.5, interval_days INTEGER NOT NULL DEFAULT 0,
  repetitions INTEGER NOT NULL DEFAULT 0,
  next_review TEXT NOT NULL, last_review TEXT,
  updated_at TEXT NOT NULL, updated_seq INTEGER NOT NULL
);

-- Append-only, SOURCE OF TRUTH for SRS.
CREATE TABLE review_log (
  id TEXT PRIMARY KEY, technique_id TEXT NOT NULL, quality INTEGER NOT NULL,
  advances INTEGER NOT NULL DEFAULT 1,            -- 0 = logged-only (same-day self-test, §7)
  recalled_text TEXT, ai_suggested_quality INTEGER,
  reviewed_at TEXT NOT NULL, updated_seq INTEGER NOT NULL
);

CREATE TABLE rehearsal_log (
  id TEXT PRIMARY KEY, technique_id TEXT, mode TEXT NOT NULL,  -- 'timer' | 'chain'
  duration_s INTEGER NOT NULL, completed_at TEXT NOT NULL, updated_seq INTEGER NOT NULL
);

CREATE TABLE inbox_items (
  id TEXT PRIMARY KEY, raw_text TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'typed',           -- typed | share | import
  status TEXT NOT NULL DEFAULT 'pending',         -- pending | proposed | merged | discarded
  proposal_json TEXT,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  updated_seq INTEGER NOT NULL, deleted_at TEXT
);

-- Server-only, NOT synced: LWW losers land here.
CREATE TABLE revisions (
  id INTEGER PRIMARY KEY AUTOINCREMENT, entity_table TEXT NOT NULL, entity_id TEXT NOT NULL,
  content_json TEXT NOT NULL, replaced_at TEXT NOT NULL
);

CREATE TABLE applied_ops (op_id TEXT PRIMARY KEY, applied_at TEXT NOT NULL); -- sync idempotency

CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);  -- change_seq, schema_version

-- Indexes (§3): techniques(position_id), review_log(technique_id, reviewed_at),
-- each synced table on (updated_seq).
CREATE INDEX idx_techniques_position_id ON techniques(position_id);
CREATE INDEX idx_review_log_technique_reviewed ON review_log(technique_id, reviewed_at);
CREATE INDEX idx_positions_updated_seq ON positions(updated_seq);
CREATE INDEX idx_techniques_updated_seq ON techniques(updated_seq);
CREATE INDEX idx_concepts_updated_seq ON concepts(updated_seq);
CREATE INDEX idx_technique_concepts_updated_seq ON technique_concepts(updated_seq);
CREATE INDEX idx_srs_state_updated_seq ON srs_state(updated_seq);
CREATE INDEX idx_review_log_updated_seq ON review_log(updated_seq);
CREATE INDEX idx_rehearsal_log_updated_seq ON rehearsal_log(updated_seq);
CREATE INDEX idx_inbox_items_updated_seq ON inbox_items(updated_seq);

-- Seed meta.
INSERT INTO meta (key, value) VALUES ('change_seq', '0');
INSERT INTO meta (key, value) VALUES ('schema_version', '1');
