-- Media attachments (SPEC §3): video links owned by a position or technique.
-- Polymorphic owner (no FK — SQLite cannot reference two tables; reads are
-- always owner-scoped through a live owner row, so orphans stay invisible).
-- Only the canonical URL is stored; embed/thumbnail URLs are derived
-- client-side from provider_id at render time.
CREATE TABLE media (
  id TEXT PRIMARY KEY,                    -- ULID
  owner_kind TEXT NOT NULL,               -- 'position' | 'technique'
  owner_id TEXT NOT NULL,
  provider TEXT NOT NULL,                 -- 'youtube' | 'instagram'
  provider_id TEXT NOT NULL,              -- YT video id (11 chars) / IG shortcode
  url TEXT NOT NULL,                      -- canonical URL (parser output, never raw paste)
  title TEXT NOT NULL DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  updated_seq INTEGER NOT NULL,
  deleted_at TEXT
);

CREATE INDEX idx_media_owner ON media(owner_kind, owner_id);
CREATE INDEX idx_media_updated_seq ON media(updated_seq);
