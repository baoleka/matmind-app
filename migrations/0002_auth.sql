-- Auth sessions (SPEC §5, in-app password): server stores only the SHA-256 of
-- each session token. Sliding expiry runs off last_seen_at; expired rows are
-- purged lazily during login / logout-all. The password verifier itself lives
-- in meta (key 'auth_password'), login failures in meta (key 'auth_failures').
CREATE TABLE sessions (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  label TEXT,
  created_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL
);
CREATE INDEX idx_sessions_last_seen ON sessions(last_seen_at);
