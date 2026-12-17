-- Private Writers' Room schema (Cloudflare D1 / SQLite)

CREATE TABLE IF NOT EXISTS members (
  github_login TEXT PRIMARY KEY,
  display_name TEXT NOT NULL DEFAULT '',
  role TEXT NOT NULL CHECK (role IN ('admin', 'editor', 'contributor', 'reader')),
  added_by TEXT NOT NULL,
  added_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS events (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  scope TEXT NOT NULL,
  target_id TEXT NOT NULL,
  action TEXT NOT NULL,
  actor TEXT NOT NULL,
  role TEXT NOT NULL,
  created_at TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  git_commit_sha TEXT
);

CREATE INDEX IF NOT EXISTS idx_events_scope_target ON events (scope, target_id, seq);
CREATE INDEX IF NOT EXISTS idx_events_unsynced ON events (git_commit_sha, seq);
CREATE INDEX IF NOT EXISTS idx_events_actor_time ON events (actor, created_at);
